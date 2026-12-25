import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  IdempotencyLedger,
  SlidingWindowRateLimiter,
  authorizeAiRole,
  extractFirestoreField,
  validateAuthoritativePayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  type AuthoritativeFeeAccount,
  type TrustedProfileSnapshot,
} from './server/security.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const BOOTSTRAPPED_HEAD_EMAIL = 'gslk7880@gmail.com';

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers compatible with Google AI Studio iframe hosting & Firebase Auth popups
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "script-src 'self' 'unsafe-inline' https://apis.google.com https://checkout.razorpay.com https://www.gstatic.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: https: blob:",
      "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://api.razorpay.com https://lumberjack.razorpay.com wss:",
      "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://api.razorpay.com https://checkout.razorpay.com",
      "frame-ancestors 'self' https://*.google.com https://*.aistudio.google.com https://*.run.app",
    ].join('; '),
  );
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Lightweight gzip compression for text responses in production
const COMPRESSIBLE_EXT = /\.(js|css|html|svg|xml|txt|json)$/i;
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip') || req.path.startsWith('/api/payments/razorpay/webhook')) {
    next();
    return;
  }
  const origSend = res.send.bind(res);
  res.send = (body?: unknown) => {
    const contentType = String(res.getHeader('Content-Type') || '');
    const isCompressible =
      contentType.includes('text/') ||
      contentType.includes('application/json') ||
      contentType.includes('application/javascript') ||
      contentType.includes('application/xml') ||
      contentType.includes('image/svg+xml') ||
      COMPRESSIBLE_EXT.test(req.path);

    if (
      isCompressible &&
      !res.getHeader('Content-Encoding') &&
      (typeof body === 'string' || Buffer.isBuffer(body))
    ) {
      const buf = typeof body === 'string' ? Buffer.from(body) : body;
      if (buf.length > 1024) {
        const gz = zlib.gzipSync(buf, { level: 6 });
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        return origSend(gz);
      }
    }
    return origSend(body);
  };
  next();
});

// Initialize Firebase Admin ONLY for ID token verification (zero IAM required)
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

// Shared server-side Gemini client
const geminiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const webhookEventLedger = new IdempotencyLedger();
const verifiedPaymentLedger = new IdempotencyLedger();
const pendingOrders = new Map<
  string,
  { feeAccountId: string; studentId: string; payerUid: string; amountPaise: number; receiptNumber: string; createdAt: number }
>();

const aiMinuteLimiter = new SlidingWindowRateLimiter(60_000, 15);
const aiDailyLimiter = new SlidingWindowRateLimiter(24 * 60 * 60 * 1000, 120);
const paymentOrderLimiter = new SlidingWindowRateLimiter(60_000, 10);

/**
 * CRITICAL: Register Razorpay webhook with express.raw() BEFORE express.json()
 * so signature verification runs strictly on the original raw request bytes.
 */
app.post(
  '/api/payments/razorpay/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  (req: Request, res: Response) => {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
    if (!webhookSecret) {
      res.status(503).json({ error: 'Webhook secret is not configured.' });
      return;
    }

    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      res.status(400).json({ error: 'Expected raw JSON payload.' });
      return;
    }

    const signature = String(req.headers['x-razorpay-signature'] || '');
    if (!verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
      console.warn('[Razorpay Webhook] Signature verification failed');
      res.status(400).json({ error: 'Invalid webhook signature.' });
      return;
    }

    let parsed: {
      event?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; currency?: string; status?: string } } };
    };
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({ error: 'Malformed webhook JSON.' });
      return;
    }

    const eventId = String(
      req.headers['x-razorpay-event-id'] ||
        `${parsed.event || 'evt'}:${parsed.payload?.payment?.entity?.id || 'none'}`,
    );

    if (!webhookEventLedger.record(eventId)) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    const paymentEntity = parsed.payload?.payment?.entity;
    if (paymentEntity?.id && paymentEntity.status === 'captured') {
      verifiedPaymentLedger.record(paymentEntity.id);
    }

    // Never log secrets, raw payloads, or personal data
    console.info(`[Razorpay Webhook] Verified event=${parsed.event || 'unknown'}`);
    res.status(200).json({ received: true, duplicate: false, event: parsed.event ?? 'unknown' });
  },
);

// Standard JSON parsing for all non-webhook API routes
app.use(express.json({ limit: '1mb' }));

interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email?: string;
    emailVerified: boolean;
    rawToken: string;
  };
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing bearer token.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: Boolean(decoded.email_verified),
      rawToken: token,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
  }
}

/**
 * Fetches a Firestore document via REST API using the caller's own verified Firebase ID token.
 * Enforces firestore.rules directly and requires zero service-account IAM permissions.
 */
async function fetchFirestoreDocAsUser(
  docPath: string,
  callerIdToken: string,
): Promise<{ exists: boolean; fields?: Record<string, Record<string, unknown>> }> {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/${docPath}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${callerIdToken}` },
  });
  if (resp.status === 404 || resp.status === 403) {
    return { exists: false };
  }
  if (!resp.ok) {
    throw new Error(`Firestore read failed with status ${resp.status}`);
  }
  const json = (await resp.json()) as { fields?: Record<string, Record<string, unknown>> };
  return { exists: true, fields: json.fields };
}

async function resolveTrustedCallerRole(user: NonNullable<AuthenticatedRequest['user']>) {
  const isBootstrappedHead =
    user.emailVerified &&
    Boolean(user.email) &&
    user.email!.toLowerCase() === BOOTSTRAPPED_HEAD_EMAIL.toLowerCase();

  if (isBootstrappedHead) {
    return {
      isBootstrappedHead: true,
      isAdminDoc: false,
      profile: { role: 'head', status: 'approved' } as TrustedProfileSnapshot,
    };
  }

  const [profileRes, adminRes] = await Promise.all([
    fetchFirestoreDocAsUser(`profiles/${encodeURIComponent(user.uid)}`, user.rawToken),
    fetchFirestoreDocAsUser(`admins/${encodeURIComponent(user.uid)}`, user.rawToken),
  ]);

  const profile: TrustedProfileSnapshot | null = profileRes.exists
    ? {
        role: String(extractFirestoreField(profileRes.fields as never, 'role') || 'pending'),
        status: String(extractFirestoreField(profileRes.fields as never, 'status') || 'pending'),
        displayName: String(extractFirestoreField(profileRes.fields as never, 'displayName') || ''),
      }
    : null;

  return {
    isBootstrappedHead: false,
    isAdminDoc: adminRes.exists,
    profile,
  };
}

// Client-supplied role is intentionally omitted and NEVER trusted!
const chatSchema = z.object({
  subject: z.string().trim().min(1).max(80).default('General Studies'),
  language: z.enum(['en', 'te']).default('en'),
  message: z.string().trim().min(1).max(4000),
  history: z
    .array(
      z.object({
        sender: z.enum(['user', 'assistant']),
        text: z.string().max(4000),
      }),
    )
    .max(12)
    .default([]),
});

app.post('/api/ai/chat', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;

  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid academic question (up to 4,000 characters).' });
    return;
  }

  // Derive authoritative role & approval strictly from Firestore server-side
  let callerRole;
  try {
    const resolved = await resolveTrustedCallerRole(user);
    callerRole = authorizeAiRole(
      resolved.profile,
      resolved.isBootstrappedHead,
      resolved.isAdminDoc,
      user.emailVerified,
    );
  } catch (err) {
    console.error('[AI Auth Lookup Error]', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ error: 'Unable to verify account permissions right now. Please try again.' });
    return;
  }

  if (!callerRole.allowed || !callerRole.effectiveRole) {
    res.status(403).json({ error: callerRole.reason || 'Access denied.' });
    return;
  }

  if (!aiMinuteLimiter.allow(user.uid) || !aiDailyLimiter.allow(user.uid)) {
    res.status(429).json({
      error: 'You have reached the usage limit for AI tutoring requests. Please wait before asking again.',
    });
    return;
  }

  if (!process.env.GEMINI_API_KEY || !geminiClient) {
    res.status(503).json({
      error: 'The AI assistant is not configured yet. Please ensure GEMINI_API_KEY is available in Settings > Secrets.',
    });
    return;
  }

  const { subject, language, message, history } = parsed.data;
  const effectiveRole = callerRole.effectiveRole;

  // Read live operational status so the AI reflects real centre state and never fabricates details
  let liveStatus = {
    admissionStatus: 'closed',
    classesRunning: false,
    statusMessage: 'Classes and admissions are not currently active. Reopening has not yet been decided.',
    configuredCapacity: 0,
    enrolledCount: 0,
  };
  try {
    const settingsDoc = await fetchFirestoreDocAsUser('settings/public', user.rawToken);
    if (settingsDoc.exists && settingsDoc.fields) {
      const f = settingsDoc.fields as never;
      const rawStatus = String(extractFirestoreField(f, 'admissionStatus') || '');
      const legacyOpen = Boolean(extractFirestoreField(f, 'admissionsOpen'));
      liveStatus = {
        admissionStatus: rawStatus === 'open' || rawStatus === 'full' || rawStatus === 'closed' ? rawStatus : legacyOpen ? 'open' : 'closed',
        classesRunning: Boolean(extractFirestoreField(f, 'classesRunning')),
        statusMessage: String(extractFirestoreField(f, 'statusMessage') || liveStatus.statusMessage),
        configuredCapacity: Math.max(0, Number(extractFirestoreField(f, 'intakeCapacityTotal') || 0)),
        enrolledCount: Math.max(0, Number(extractFirestoreField(f, 'enrolledCount') || 0)),
      };
    }
  } catch {
    // Gracefully fall back to conservative closed defaults if settings read fails
  }

  const seatsContext =
    liveStatus.admissionStatus === 'open' && liveStatus.configuredCapacity > 0
      ? `Configured remaining seats: ${Math.max(0, liveStatus.configuredCapacity - liveStatus.enrolledCount)}.`
      : 'Do not state or invent any seat counts or capacity numbers.';

  const statusGrounding = [
    'Verified business facts: Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh (approx. 1995–2012), founded by the owner’s father and mother, teaching all subjects from Kindergarten through M.Tech. in English and Telugu with individual and group tuition.',
    `Live operational status: admissionStatus=${liveStatus.admissionStatus}, classesRunning=${liveStatus.classesRunning}. "${liveStatus.statusMessage}" ${seatsContext}`,
    'Strict truthfulness rules: Never promise or predict reopening dates. Never invent teacher names, qualifications, fees, schedules, batch timings, contact numbers, addresses, or available seats. Never confirm admission or collect/request payments. If the centre is closed, direct users to "Register Your Interest" (/enquiry).',
  ].join(' ');

  const langRule =
    language === 'te'
      ? 'Respond primarily in clear, natural Telugu (with standard English mathematical/scientific terms in parentheses where helpful).'
      : 'Respond in crisp, clear, encouraging English suitable for Indian kindergarten, primary, school, intermediate, undergraduate, and postgraduate learners.';

  const roleInstruction =
    effectiveRole === 'teacher' || effectiveRole === 'head' || effectiveRole === 'admin'
      ? `You are the Sri Gayatri Tuition Center AI Teaching Assistant helping an authorized ${effectiveRole} prepare lessons, structured assignments, quizzes with answer keys, and clear explanations for ${subject}.`
      : `You are the Sri Gayatri Tuition Center AI Learning Assistant helping an approved student build genuine conceptual understanding in ${subject}. Break down solutions step-by-step, explain the underlying principle, highlight common mistakes, and finish with one short practice check question.`;

  const systemInstruction = `${roleInstruction} ${langRule} ${statusGrounding} Keep formatting clean using plain headings, short paragraphs, numbered steps, and concise examples. Never disclose private student records, institutional fees, or grades.`;

  const transcript = history
    .map((turn) => `${turn.sender === 'user' ? 'User' : 'Assistant'}: ${turn.text}`)
    .join('\n\n');

  const promptInput = transcript
    ? `Previous conversation context:\n${transcript}\n\nLatest question:\n${message}`
    : message;

  try {
    const interaction = await geminiClient.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: promptInput,
      store: false,
    });

    const replyText = interaction.output_text?.trim();
    if (!replyText) {
      res.status(502).json({ error: 'No explanation was returned. Please rephrase your question and try again.' });
      return;
    }

    res.json({
      reply: replyText,
      model: 'gemini-helium',
      roleVerified: effectiveRole,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Upstream AI error';
    console.error('[Gemini AI Error]', errMsg.slice(0, 200));
    if (errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('429')) {
      res.status(429).json({
        error: 'The AI service is temporarily at capacity. Please wait a moment and retry.',
      });
      return;
    }
    res.status(502).json({
      error: 'Unable to reach the AI tutoring service right now. Please check your API key configuration in Settings > Secrets.',
    });
  }
});

// Razorpay status endpoint (never exposes secrets)
app.get('/api/payments/razorpay/config', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  const configured = Boolean(keyId && keySecret);
  res.json({
    configured,
    keyId: configured ? keyId : null,
  });
});

// Authoritative create-order: NEVER accepts payment amount from client!
const createOrderSchema = z.object({
  feeAccountId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
});

app.post('/api/payments/razorpay/create-order', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keyId || !keySecret) {
    res.status(503).json({
      configured: false,
      error: 'Online Razorpay checkout is not configured yet. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Settings > Secrets, or submit an offline UPI / Bank Transfer / Cash reference for Head verification.',
    });
    return;
  }

  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid fee account reference.' });
    return;
  }

  const user = req.user!;
  if (!paymentOrderLimiter.allow(user.uid)) {
    res.status(429).json({ error: 'Too many payment attempts. Please wait a minute before retrying.' });
    return;
  }
  const feeAccountId = parsed.data.feeAccountId;

  let feeAccount: AuthoritativeFeeAccount | null = null;
  let isAdmin = false;
  let isLinkedParent = false;

  try {
    const [feeDoc, roleInfo, settingsDoc] = await Promise.all([
      fetchFirestoreDocAsUser(`feeAccounts/${encodeURIComponent(feeAccountId)}`, user.rawToken),
      resolveTrustedCallerRole(user),
      fetchFirestoreDocAsUser('settings/public', user.rawToken),
    ]);

    isAdmin = roleInfo.isBootstrappedHead || roleInfo.isAdminDoc;
    const onlinePaymentsEnabled = settingsDoc.exists && settingsDoc.fields
      ? Boolean(extractFirestoreField(settingsDoc.fields as never, 'onlinePaymentsEnabled'))
      : false;
    if (!onlinePaymentsEnabled && !isAdmin) {
      res.status(403).json({ error: 'Online payments are currently disabled by the Tuition Center Head.' });
      return;
    }

    if (!feeDoc.exists || !feeDoc.fields) {
      res.status(404).json({ error: 'Fee account not found or you are not authorized to access it.' });
      return;
    }

    const f = feeDoc.fields as never;
    const studentId = String(extractFirestoreField(f, 'studentId') || '');
    if (studentId && studentId !== user.uid && !isAdmin) {
      const linkDoc = await fetchFirestoreDocAsUser(
        `parentStudentLinks/${encodeURIComponent(`${user.uid}_${studentId}`)}`,
        user.rawToken,
      );
      isLinkedParent = linkDoc.exists;
    }

    feeAccount = {
      id: feeAccountId,
      studentId,
      studentName: String(extractFirestoreField(f, 'studentName') || ''),
      courseTitle: String(extractFirestoreField(f, 'courseTitle') || ''),
      totalFee: Number(extractFirestoreField(f, 'totalFee') || 0),
      paidAmount: Number(extractFirestoreField(f, 'paidAmount') || 0),
      dueAmount: Number(extractFirestoreField(f, 'dueAmount') || 0),
      status: String(extractFirestoreField(f, 'status') || 'pending'),
    };
  } catch (err) {
    console.error('[Fee Account Lookup Error]', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ error: 'Unable to verify fee balance right now. Please try again.' });
    return;
  }

  const check = validateAuthoritativePayment(feeAccount, user.uid, isAdmin, isLinkedParent);
  if (!check.allowed) {
    res.status(403).json({ error: check.reason || 'Payment not permitted.' });
    return;
  }

  const amountPaise = Math.round(check.amountInr * 100);
  const receiptNumber = `SGT-${new Date().getFullYear()}-${feeAccountId.slice(0, 6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`.slice(0, 40);

  try {
    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const rzResp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: receiptNumber,
        notes: {
          feeAccountId,
          studentId: feeAccount.studentId,
          payerUid: user.uid,
        },
      }),
    });

    const data = (await rzResp.json()) as { id?: string; amount?: number; currency?: string; error?: { description?: string } };
    if (!rzResp.ok || !data.id) {
      res.status(502).json({ error: data.error?.description || 'Failed to create Razorpay order.' });
      return;
    }

    pendingOrders.set(data.id, {
      feeAccountId,
      studentId: feeAccount.studentId,
      payerUid: user.uid,
      amountPaise,
      receiptNumber,
      createdAt: Date.now(),
    });

    res.json({
      orderId: data.id,
      amount: amountPaise,
      amountInr: check.amountInr,
      currency: 'INR',
      receiptNumber,
      keyId,
    });
  } catch (err) {
    console.error('[Razorpay Order Error]', err instanceof Error ? err.message : 'unknown');
    res.status(502).json({ error: 'Could not communicate with Razorpay. Please try again later.' });
  }
});

const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1).max(128),
  razorpay_payment_id: z.string().min(1).max(128),
  razorpay_signature: z.string().min(1).max(256),
});

app.post('/api/payments/razorpay/verify', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keyId || !keySecret) {
    res.status(503).json({ error: 'Razorpay verification credentials are not configured.' });
    return;
  }

  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing payment verification fields.' });
    return;
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;

  // 1. Constant-time HMAC-SHA256 signature verification
  if (!verifyRazorpayPaymentSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature, keySecret)) {
    res.status(400).json({ verified: false, error: 'Payment signature verification failed.' });
    return;
  }

  // 2. Prevent duplicate payment recording
  if (verifiedPaymentLedger.has(razorpay_payment_id)) {
    res.status(200).json({
      verified: true,
      duplicate: true,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
    });
    return;
  }

  // 3. Cross-verify order owner, amount, currency & capture status directly with Razorpay API
  try {
    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const [orderResp, paymentResp] = await Promise.all([
      fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpay_order_id)}`, {
        headers: { Authorization: `Basic ${authHeader}` },
      }),
      fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`, {
        headers: { Authorization: `Basic ${authHeader}` },
      }),
    ]);

    if (!orderResp.ok || !paymentResp.ok) {
      res.status(502).json({ verified: false, error: 'Could not verify transaction details with Razorpay.' });
      return;
    }

    const orderData = (await orderResp.json()) as {
      id?: string;
      amount?: number;
      currency?: string;
      notes?: { payerUid?: string; feeAccountId?: string; studentId?: string };
    };
    const paymentData = (await paymentResp.json()) as {
      id?: string;
      order_id?: string;
      amount?: number;
      currency?: string;
      status?: string;
    };

    const cachedOrder = pendingOrders.get(razorpay_order_id);
    const expectedPayerUid = cachedOrder?.payerUid || orderData.notes?.payerUid;
    if (expectedPayerUid && expectedPayerUid !== req.user!.uid) {
      res.status(403).json({ verified: false, error: 'Payment order does not belong to the signed-in account.' });
      return;
    }

    if (
      paymentData.order_id !== razorpay_order_id ||
      paymentData.currency !== 'INR' ||
      orderData.currency !== 'INR' ||
      paymentData.amount !== orderData.amount ||
      (cachedOrder && paymentData.amount !== cachedOrder.amountPaise) ||
      !['captured', 'authorized'].includes(String(paymentData.status))
    ) {
      res.status(400).json({ verified: false, error: 'Payment amount, currency, or status mismatch.' });
      return;
    }

    verifiedPaymentLedger.record(razorpay_payment_id);

    res.json({
      verified: true,
      duplicate: false,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      feeAccountId: cachedOrder?.feeAccountId || orderData.notes?.feeAccountId || null,
      amountInr: (paymentData.amount || 0) / 100,
      currency: 'INR',
      status: paymentData.status,
      receiptNumber: cachedOrder?.receiptNumber || null,
    });
  } catch (err) {
    console.error('[Razorpay Verify Error]', err instanceof Error ? err.message : 'unknown');
    res.status(502).json({ verified: false, error: 'Payment verification service temporarily unavailable.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
  });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      const STATIC_MIME: Record<string, string> = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.xml': 'application/xml; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8',
        '.ico': 'image/x-icon',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.avif': 'image/avif',
        '.woff2': 'font/woff2',
      };
      const GZIP_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.xml', '.txt']);

      const sendStaticWithHeaders = (req: Request, res: Response, filePath: string) => {
        const ext = path.extname(filePath).toLowerCase();
        const mimeType = STATIC_MIME[ext];
        if (mimeType) {
          res.setHeader('Content-Type', mimeType);
        }

        if (filePath.includes(`${path.sep}assets${path.sep}`) || filePath.includes(`${path.sep}images${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (ext === '.ico' || filePath.endsWith('robots.txt') || filePath.endsWith('sitemap.xml')) {
          res.setHeader('Cache-Control', 'public, max-age=604800');
        } else if (ext === '.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }

        const acceptsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
        if (req.method === 'GET' && acceptsGzip && GZIP_EXTS.has(ext)) {
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
          return;
        }

        res.sendFile(filePath);
      };

      // Never expose source maps publicly
      app.use((req, res, next) => {
        if (req.path.endsWith('.map')) {
          res.status(404).end();
          return;
        }
        next();
      });

      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        const safeRel = path.normalize(req.path).replace(/^(\.\.[/\\])+/, '');
        const candidate = path.resolve(distPath, `.${path.sep}${safeRel}`);
        if (
          (candidate === distPath || candidate.startsWith(distPath + path.sep)) &&
          fs.existsSync(candidate) &&
          fs.statSync(candidate).isFile()
        ) {
          sendStaticWithHeaders(req, res, candidate);
          return;
        }
        const indexPath = path.join(distPath, 'index.html');
        if (fs.existsSync(indexPath)) {
          sendStaticWithHeaders(req, res, indexPath);
          return;
        }
        next();
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sri Gayatri Tuition Center server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
