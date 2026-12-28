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
  authorizeAiRole,
  DEFAULT_RAZORPAY_TIMEOUT_MS,
  deriveRazorpayWebhookEventId,
  extractFirestoreField,
  hashClientKey,
  isAuthorizedAnnouncementAdmin,
  isFetchTimeoutError,
  isOnlinePaymentAllowed,
  isValidRazorpayWebhookSecret,
  normalizeEnquiryDedupKey,
  normalizeIntakeDedupKey,
  resolveRateLimitSalt,
  validateAuthoritativePayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  type AuthoritativeFeeAccount,
  type TrustedProfileSnapshot,
} from './server/security.ts';
import {
  consumeDurableRateLimit,
  createPaymentOrderRecord,
  DurableStoreUnavailableError,
  getAdminFirestoreIfConfigured,
  getPaymentOrderRecord,
  PaymentLedgerError,
  probeDurableStore,
  recordAdmissionApplicationWithDedup,
  recordCapturedPaymentTx,
  recordEnquiryWithDedup,
  recordPendingAuthorizedPaymentTx,
  recordWaitingListWithDedup,
  recordWebhookFailureTx,
  recordWebhookRefundTx,
} from './server/durableStore.ts';
import {
  buildPublicHealthResponse,
  isPayloadWithinLimit,
  publicAdmissionSchema,
  publicEnquirySchema,
  publicWaitingListSchema,
} from './server/intakeValidation.ts';
import { logStructured } from './server/logger.ts';
import {
  buildEnquiryAckEmailContent,
  createUnsubscribeToken,
  getEmailConfigStatus,
  isValidEmailAddress,
  isValidWebhookSecret,
  maskEmail,
  normalizeEmail,
  resolveAnnouncementSecrets,
  sendEmailWithResend,
  verifyResendWebhookSignature,
  verifyUnsubscribeToken,
} from './server/emailService.ts';
import {
  applyUnsubscribeRecord,
  cancelAnnouncementDraft,
  computeEligiblePreview,
  createAnnouncementDraft,
  dispatchAnnouncementSend,
  isEmailSuppressed,
  listAnnouncementDeliveries,
  listAnnouncements,
  readUnsubscribeStatus,
  recordEmailWebhookEvent,
  recoverAbandonedAnnouncementLock,
  retryFailedAnnouncementDeliveries,
} from './server/announcementStore.ts';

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
  if (
    !acceptEncoding.includes('gzip') ||
    req.path.startsWith('/api/payments/razorpay/webhook') ||
    req.path.startsWith('/api/webhooks/email')
  ) {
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

// Public identifiers that must NEVER be reused as unsubscribe HMAC secrets, suppression salts, or rate-limit salts
const DISALLOWED_SECRET_VALUES = [firebaseConfig.projectId];
// Persistent salted hash seed for distributed rate limit keys (never falls back to public projectId)
const RATE_LIMIT_SALT = resolveRateLimitSalt(process.env, DISALLOWED_SECRET_VALUES);
function getAnnouncementSecrets() {
  return resolveAnnouncementSecrets(process.env, DISALLOWED_SECRET_VALUES);
}

async function enforceDistributedRateLimit(
  res: Response,
  checks: Array<{ scope: string; identifier: string; windowMs: number; maxRequests: number }>,
  exceededMessage: string,
): Promise<boolean> {
  if (!RATE_LIMIT_SALT) {
    logStructured('error', 'rate_limit_salt_missing');
    res.status(503).json({
      error: 'Request protection service is not fully configured on the backend.',
      code: 'RATE_LIMIT_SALT_NOT_CONFIGURED',
    });
    return false;
  }
  try {
    for (const check of checks) {
      const result = await consumeDurableRateLimit(adminApp, {
        ...check,
        salt: RATE_LIMIT_SALT,
      });
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        res.status(429).json({ error: exceededMessage, retryAfterSeconds: result.retryAfterSeconds });
        return false;
      }
    }
    return true;
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      logStructured('error', 'distributed_rate_limit_unavailable', { reason: err.message });
      res.status(503).json({
        error: 'Request protection service is temporarily unavailable. Please try again shortly.',
        code: 'DURABLE_STORE_UNAVAILABLE',
      });
      return false;
    }
    throw err;
  }
}

/**
 * CRITICAL: Register Razorpay webhook with express.raw() BEFORE express.json()
 * so signature verification runs strictly on the original raw request bytes.
 */
app.post(
  '/api/payments/razorpay/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  async (req: Request, res: Response) => {
    const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    if (!isValidRazorpayWebhookSecret(webhookSecret, DISALLOWED_SECRET_VALUES, process.env)) {
      res.status(503).json({ error: 'Webhook secret is not properly configured.' });
      return;
    }

    if (!RATE_LIMIT_SALT) {
      logStructured('error', 'razorpay_webhook_rate_limit_salt_missing');
      res.status(503).json({
        error: 'Request protection service is not fully configured on the backend.',
        code: 'RATE_LIMIT_SALT_NOT_CONFIGURED',
      });
      return;
    }
    const clientKey = hashClientKey(String(req.ip || req.headers['x-forwarded-for'] || 'anon'), RATE_LIMIT_SALT);
    const webhookAllowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'rzp_wh_min', identifier: clientKey, windowMs: 60_000, maxRequests: 120 }],
      'Too many webhook requests. Please retry shortly.',
    );
    if (!webhookAllowed) return;

    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      res.status(400).json({ error: 'Expected raw JSON payload.' });
      return;
    }

    const signature = String(req.headers['x-razorpay-signature'] || '');
    if (!verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
      logStructured('warn', 'razorpay_webhook_invalid_signature');
      res.status(400).json({ error: 'Invalid webhook signature.' });
      return;
    }

    let parsed: {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            amount?: number;
            currency?: string;
            status?: string;
          };
        };
        refund?: {
          entity?: {
            id?: string;
            payment_id?: string;
            amount?: number;
          };
        };
      };
    };
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({ error: 'Malformed webhook JSON.' });
      return;
    }

    const eventType = String(parsed.event || 'unknown');
    const paymentEntity = parsed.payload?.payment?.entity;
    const refundEntity = parsed.payload?.refund?.entity;
    const eventId = deriveRazorpayWebhookEventId(
      req.headers['x-razorpay-event-id'],
      eventType,
      paymentEntity?.id || refundEntity?.id,
      rawBody,
    );

    try {
      if (eventType === 'payment.captured' && paymentEntity?.id && paymentEntity.order_id && paymentEntity.status === 'captured') {
        const result = await recordCapturedPaymentTx(adminApp, {
          orderId: paymentEntity.order_id,
          paymentId: paymentEntity.id,
          amountPaise: Number(paymentEntity.amount || 0),
          currency: String(paymentEntity.currency || ''),
          webhookEventId: eventId,
        });
        logStructured('info', 'razorpay_webhook_captured', {
          eventType,
          duplicate: result.duplicate,
          orderId: paymentEntity.order_id,
          paymentId: paymentEntity.id,
        });
        res.status(200).json({ received: true, duplicate: result.duplicate, event: eventType });
        return;
      }

      if (eventType === 'payment.failed') {
        const result = await recordWebhookFailureTx(adminApp, {
          webhookEventId: eventId,
          orderId: paymentEntity?.order_id,
          paymentId: paymentEntity?.id,
        });
        logStructured('info', 'razorpay_webhook_failed', { eventType, duplicate: result.duplicate });
        res.status(200).json({ received: true, duplicate: result.duplicate, event: eventType });
        return;
      }

      if (
        (eventType === 'payment.refunded' || eventType === 'refund.processed') &&
        (refundEntity?.payment_id || paymentEntity?.id)
      ) {
        const paymentId = String(refundEntity?.payment_id || paymentEntity?.id);
        const result = await recordWebhookRefundTx(adminApp, {
          webhookEventId: eventId,
          orderId: paymentEntity?.order_id,
          paymentId,
          refundAmountPaise: refundEntity?.amount,
        });
        logStructured('info', 'razorpay_webhook_refund', { eventType, duplicate: result.duplicate, paymentId });
        res.status(200).json({ received: true, duplicate: result.duplicate, event: eventType });
        return;
      }

      logStructured('info', 'razorpay_webhook_ignored', { eventType });
      res.status(200).json({ received: true, duplicate: false, event: eventType });
    } catch (err) {
      if (err instanceof DurableStoreUnavailableError) {
        logStructured('error', 'razorpay_webhook_store_unavailable', { eventType, reason: err.message });
        res.status(503).json({ error: 'Durable payment ledger is not configured.' });
        return;
      }
      if (err instanceof PaymentLedgerError) {
        logStructured('warn', 'razorpay_webhook_ledger_rejected', { eventType, status: err.statusCode, reason: err.message });
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      logStructured('error', 'razorpay_webhook_error', {
        eventType,
        reason: err instanceof Error ? err.message : 'unknown',
      });
      res.status(500).json({ error: 'Webhook processing failed. Please retry.' });
    }
  },
);

/**
 * CRITICAL: Register Resend / Svix email webhook with express.raw() BEFORE express.json()
 * so HMAC-SHA256 signature verification runs strictly on the original raw request bytes.
 */
app.post(
  '/api/webhooks/email',
  express.raw({ type: 'application/json', limit: '1mb' }),
  async (req: Request, res: Response) => {
    const webhookSecret = (process.env.EMAIL_WEBHOOK_SECRET || '').trim();
    if (!isValidWebhookSecret(webhookSecret, DISALLOWED_SECRET_VALUES, process.env)) {
      res.status(503).json({ error: 'Email webhook secret is not properly configured.' });
      return;
    }

    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      res.status(400).json({ error: 'Expected raw JSON webhook payload.' });
      return;
    }

    const svixId = String(req.headers['svix-id'] || '');
    const svixTimestamp = String(req.headers['svix-timestamp'] || '');
    const svixSignature = String(req.headers['svix-signature'] || '');
    const valid = verifyResendWebhookSignature(
      rawBody,
      { svixId, svixTimestamp, svixSignature },
      webhookSecret,
    );
    if (!valid) {
      logStructured('warn', 'email_webhook_invalid_signature');
      res.status(400).json({ error: 'Invalid email webhook signature.' });
      return;
    }

    let payload: {
      type?: string;
      data?: {
        email_id?: string;
        to?: string[] | string;
      };
    };
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({ error: 'Malformed email webhook JSON.' });
      return;
    }

    const eventType = String(payload.type || 'unknown');
    const providerMessageId = String(payload.data?.email_id || '').trim();
    const toRaw = payload.data?.to;
    const recipientEmail = Array.isArray(toRaw)
      ? typeof toRaw[0] === 'string'
        ? toRaw[0]
        : undefined
      : typeof toRaw === 'string'
        ? toRaw
        : undefined;

    const handledTypes = new Set([
      'email.delivered',
      'email.bounced',
      'email.complained',
      'email.failed',
      'email.delivery_delayed',
    ]);
    if (!handledTypes.has(eventType)) {
      res.status(200).json({ received: true, ignored: true, event: eventType });
      return;
    }

    const secrets = getAnnouncementSecrets();
    if (!secrets.suppressionSalt) {
      logStructured('error', 'email_webhook_suppression_salt_missing', { eventType });
      res.status(503).json({
        error: 'EMAIL_SUPPRESSION_SALT is not configured on the backend.',
        code: 'SUPPRESSION_SALT_NOT_CONFIGURED',
      });
      return;
    }

    try {
      const result = await recordEmailWebhookEvent(adminApp, {
        eventId: svixId || `${eventType}_${providerMessageId}`,
        eventType,
        providerMessageId,
        recipientEmail,
        suppressionSalt: secrets.suppressionSalt,
        disallowedSalts: DISALLOWED_SECRET_VALUES,
      });
      logStructured('info', 'email_webhook_processed', {
        eventType,
        duplicate: result.duplicate,
        updated: result.updated,
      });
      res.status(200).json({
        received: true,
        duplicate: result.duplicate,
        updated: result.updated,
        event: eventType,
      });
    } catch (err) {
      if (err instanceof DurableStoreUnavailableError) {
        logStructured('error', 'email_webhook_store_unavailable', { eventType, reason: err.message });
        res.status(503).json({ error: 'Durable announcement store is unavailable.' });
        return;
      }
      logStructured('error', 'email_webhook_error', {
        eventType,
        reason: err instanceof Error ? err.message : 'unknown',
      });
      res.status(500).json({ error: 'Email webhook processing failed.' });
    }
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

async function requireHeadOrAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  try {
    const resolved = await resolveTrustedCallerRole(user);
    const isAuthorized = isAuthorizedAnnouncementAdmin(resolved, user.emailVerified);
    if (!isAuthorized) {
      res.status(403).json({ error: 'Only an authorized Tuition Center Head or Admin can manage official announcements.' });
      return;
    }
    next();
  } catch (err) {
    logStructured('warn', 'head_role_resolution_failed', {
      uid: user.uid,
      reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
    res.status(503).json({ error: 'Unable to verify administrator privileges right now.' });
  }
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

  const aiAllowed = await enforceDistributedRateLimit(
    res,
    [
      { scope: 'ai_min', identifier: user.uid, windowMs: 60_000, maxRequests: 15 },
      { scope: 'ai_day', identifier: user.uid, windowMs: 24 * 60 * 60 * 1000, maxRequests: 120 },
    ],
    'You have reached the usage limit for AI tutoring requests. Please wait before asking again.',
  );
  if (!aiAllowed) return;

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
    'Verified business facts: Historically, Sri Gayatri Tuition Center provided tuition in Visweswarayapuram, Andhra Pradesh (approx. 1995–2012), founded by the owner’s father and mother, from school level through M.Tech., with teaching support in English and Telugu and both individual and group tuition. Kindergarten (LKG–UKG) is only a proposed future category if the centre reopens.',
    `Live operational status: admissionStatus=${liveStatus.admissionStatus}, classesRunning=${liveStatus.classesRunning}. "${liveStatus.statusMessage}" ${seatsContext}`,
    'Strict truthfulness rules: Never promise or predict reopening dates. Never invent teacher names, qualifications, fees, schedules, batch timings, contact numbers, addresses, or available seats. Never confirm admission or collect/request payments. If the centre is closed, direct users to "Register Your Interest" (/enquiry).',
  ].join(' ');

  const langRule =
    language === 'te'
      ? 'Respond primarily in clear, natural Telugu (with standard English mathematical/scientific terms in parentheses where helpful).'
      : 'Respond in crisp, clear, encouraging English suitable for school, intermediate, undergraduate, and postgraduate learners (and early learners if proposed programs reopen).';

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

// Public Interest Enquiry endpoint with 32 KB limit, strict Zod schema, server-side rate limiting, honeypot, normalization & dedup
app.post('/api/enquiries', async (req: Request, res: Response) => {
  if (!isPayloadWithinLimit(req.body, req.headers['content-length'])) {
    res.status(413).json({ error: 'Submission payload is too large.' });
    return;
  }
  if (!RATE_LIMIT_SALT) {
    res.status(503).json({
      error: 'Request protection service is not fully configured on the backend.',
      code: 'RATE_LIMIT_SALT_NOT_CONFIGURED',
    });
    return;
  }
  const clientKey = hashClientKey(String(req.ip || req.headers['x-forwarded-for'] || 'anon'), RATE_LIMIT_SALT);
  const allowed = await enforceDistributedRateLimit(
    res,
    [
      { scope: 'enq_min', identifier: clientKey, windowMs: 60_000, maxRequests: 5 },
      { scope: 'enq_hr', identifier: clientKey, windowMs: 60 * 60 * 1000, maxRequests: 20 },
    ],
    'Too many enquiry submissions from this network. Please wait before submitting again.',
  );
  if (!allowed) return;

  const parsed = publicEnquirySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please check your details and try again.' });
    return;
  }

  // Honeypot triggered: return synthetic success without persisting anything
  if (parsed.data.website.trim().length > 0) {
    res.status(200).json({
      accepted: true,
      enquiryCode: parsed.data.enquiryCode || `SGT-ENQ-${new Date().getFullYear()}-BOT`,
    });
    return;
  }

  const d = parsed.data;
  const normalizedEmail = d.email ? normalizeEmail(d.email) : '';
  const dedupKey = normalizeEnquiryDedupKey({
    fullName: d.fullName,
    phone: d.phone,
    educationLevel: d.educationLevel,
    subject: d.subject,
  });

  const code = d.enquiryCode || `SGT-ENQ-${new Date().getFullYear()}-${Date.now().toString(36).slice(-5).toUpperCase()}`;

  try {
    const result = await recordEnquiryWithDedup(adminApp, {
      dedupKey,
      cooldownMs: 10 * 60 * 1000,
      enquiryDoc: {
        enquiryCode: code,
        fullName: d.fullName,
        ...(d.parentName ? { parentName: d.parentName } : {}),
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        phone: d.phone,
        educationLevel: d.educationLevel,
        ...(d.currentClass ? { currentClass: d.currentClass } : {}),
        subject: d.subject,
        preferredLanguage: d.preferredLanguage,
        learningMode: d.learningMode,
        learningMethod: d.learningMethod,
        emailConsent: Boolean(d.emailConsent && normalizedEmail),
        emailUnsubscribed: false,
        message: d.message || 'Interest registration submitted via website.',
      },
    });
    if (result.interestDisabled) {
      res.status(403).json({
        error: 'Interest registration is currently paused by the Tuition Center Head.',
      });
      return;
    }
    if (result.duplicate) {
      res.status(429).json({
        error: 'A similar enquiry was already received recently. Please wait a few minutes before submitting again.',
      });
      return;
    }

    let emailAckQueued = false;
    const emailCfg = getEmailConfigStatus(process.env, DISALLOWED_SECRET_VALUES);
    const secrets = getAnnouncementSecrets();
    if (
      d.emailConsent &&
      normalizedEmail &&
      result.id &&
      emailCfg.configured &&
      secrets.unsubscribeSecret &&
      secrets.suppressionSalt
    ) {
      let suppressed = false;
      try {
        suppressed = await isEmailSuppressed(adminApp, normalizedEmail, secrets.suppressionSalt, {
          disallowedSalts: DISALLOWED_SECRET_VALUES,
        });
      } catch {
        // Fail closed on ack email if suppression lookup fails
        suppressed = true;
      }
      if (!suppressed) {
        emailAckQueued = true;
        const unsubToken = createUnsubscribeToken(result.id, normalizedEmail, secrets.unsubscribeSecret);
        const unsubscribeUrl = `${emailCfg.publicAppUrl}/unsubscribe?token=${encodeURIComponent(unsubToken)}`;
        const ack = buildEnquiryAckEmailContent({
          studentName: d.fullName,
          enquiryCode: code,
          unsubscribeUrl,
          publicAppUrl: emailCfg.publicAppUrl,
        });
        void sendEmailWithResend({
          to: normalizedEmail,
          subject: ack.subject,
          html: ack.html,
          text: ack.text,
          unsubscribeUrl,
          idempotencyKey: `enq_ack_${result.id}`,
          tags: [{ name: 'kind', value: 'enquiry_ack' }],
          disallowedSalts: DISALLOWED_SECRET_VALUES,
        })
          .then((ackRes) => {
            if (!ackRes.ok) {
              logStructured('warn', 'enquiry_ack_email_failed', {
                enquiryId: result.id,
                errorCode: ackRes.errorCode || 'unknown',
              });
            }
          })
          .catch(() => {
            logStructured('warn', 'enquiry_ack_email_error', { enquiryId: result.id });
          });
      }
    }

    res.status(201).json({ accepted: true, id: result.id, enquiryCode: code, emailAckQueued });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      res.status(503).json({
        error: 'Server-side enquiry protection is temporarily unavailable. Your submission was not saved — please try again shortly.',
        code: 'DURABLE_STORE_UNAVAILABLE',
      });
      return;
    }
    logStructured('error', 'enquiry_create_error', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    res.status(500).json({ error: 'Unable to submit enquiry right now. Please try again later.' });
  }
});

// Public Admission Application endpoint (strict schema, durable rate limit, dedup & authoritative open check)
app.post('/api/admissions', async (req: Request, res: Response) => {
  if (!isPayloadWithinLimit(req.body, req.headers['content-length'])) {
    res.status(413).json({ error: 'Submission payload is too large.' });
    return;
  }
  if (!RATE_LIMIT_SALT) {
    res.status(503).json({
      error: 'Request protection service is not fully configured on the backend.',
      code: 'RATE_LIMIT_SALT_NOT_CONFIGURED',
    });
    return;
  }
  const clientKey = hashClientKey(String(req.ip || req.headers['x-forwarded-for'] || 'anon'), RATE_LIMIT_SALT);
  const allowed = await enforceDistributedRateLimit(
    res,
    [
      { scope: 'adm_min', identifier: clientKey, windowMs: 60_000, maxRequests: 5 },
      { scope: 'adm_hr', identifier: clientKey, windowMs: 60 * 60 * 1000, maxRequests: 15 },
    ],
    'Too many admission application attempts from this network. Please wait before submitting again.',
  );
  if (!allowed) return;

  // Optional verified Firebase ID token so signed-in parents/students link their own UID safely
  let verifiedUid: string | undefined;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      verifiedUid = decoded.uid;
    } catch {
      res.status(401).json({ error: 'Your session has expired. Please sign in again or submit without signing in.' });
      return;
    }
  }

  const parsed = publicAdmissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please check your application details and try again.' });
    return;
  }

  // Honeypot triggered: return synthetic success without persisting anything
  if (parsed.data.website.trim().length > 0) {
    res.status(200).json({
      accepted: true,
      applicationCode: parsed.data.applicationCode || `SGT-APP-${new Date().getFullYear()}-BOT`,
    });
    return;
  }

  const d = parsed.data;
  const normalizedEmail = d.email ? normalizeEmail(d.email) : '';
  const dedupKey = normalizeIntakeDedupKey('admission', {
    studentName: d.studentName,
    contactPhone: d.contactPhone,
    educationLevel: d.educationLevel,
    currentClass: d.currentClass,
  });
  const code = d.applicationCode || `SGT-APP-${new Date().getFullYear()}-${Date.now().toString(36).slice(-5).toUpperCase()}`;

  try {
    const result = await recordAdmissionApplicationWithDedup(adminApp, {
      dedupKey,
      cooldownMs: 10 * 60 * 1000,
      submittedByUid: verifiedUid,
      applicationDoc: {
        applicationCode: code,
        studentName: d.studentName,
        parentName: d.parentName,
        contactPhone: d.contactPhone,
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        educationLevel: d.educationLevel,
        currentClass: d.currentClass,
        subjectsInterested: d.subjectsInterested,
        preferredLanguage: d.preferredLanguage,
        learningMode: d.learningMode,
        learningMethod: d.learningMethod,
        ...(d.message ? { message: d.message } : {}),
      },
    });
    if (result.admissionsClosed) {
      res.status(403).json({
        error: 'Formal admissions are currently closed. You may register your interest instead.',
      });
      return;
    }
    if (result.duplicate) {
      res.status(429).json({
        error: 'A similar admission application was already received recently. Please wait before submitting again.',
      });
      return;
    }
    res.status(201).json({ accepted: true, id: result.id, applicationCode: code });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      res.status(503).json({
        error: 'Server-side admission protection is temporarily unavailable. Your application was not saved — please try again shortly.',
        code: 'DURABLE_STORE_UNAVAILABLE',
      });
      return;
    }
    logStructured('error', 'admission_create_error', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    res.status(500).json({ error: 'Unable to submit admission application right now. Please try again later.' });
  }
});

// Public Waiting-List endpoint (strict schema, durable rate limit, dedup & authoritative enabled check)
app.post('/api/waiting-list', async (req: Request, res: Response) => {
  if (!isPayloadWithinLimit(req.body, req.headers['content-length'])) {
    res.status(413).json({ error: 'Submission payload is too large.' });
    return;
  }
  if (!RATE_LIMIT_SALT) {
    res.status(503).json({
      error: 'Request protection service is not fully configured on the backend.',
      code: 'RATE_LIMIT_SALT_NOT_CONFIGURED',
    });
    return;
  }
  const clientKey = hashClientKey(String(req.ip || req.headers['x-forwarded-for'] || 'anon'), RATE_LIMIT_SALT);
  const allowed = await enforceDistributedRateLimit(
    res,
    [
      { scope: 'wl_min', identifier: clientKey, windowMs: 60_000, maxRequests: 5 },
      { scope: 'wl_hr', identifier: clientKey, windowMs: 60 * 60 * 1000, maxRequests: 15 },
    ],
    'Too many waiting-list requests from this network. Please wait before submitting again.',
  );
  if (!allowed) return;

  const parsed = publicWaitingListSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please check your waiting-list details and try again.' });
    return;
  }

  // Honeypot triggered: return synthetic success without persisting anything
  if (parsed.data.website.trim().length > 0) {
    res.status(200).json({
      accepted: true,
      waitlistCode: parsed.data.waitlistCode || `SGT-WL-${new Date().getFullYear()}-BOT`,
    });
    return;
  }

  const d = parsed.data;
  const normalizedEmail = d.email ? normalizeEmail(d.email) : '';
  const dedupKey = normalizeIntakeDedupKey('waiting_list', {
    studentName: d.studentName,
    contactPhone: d.contactPhone,
    educationLevel: d.educationLevel,
    currentClass: d.currentClass,
  });
  const code = d.waitlistCode || `SGT-WL-${new Date().getFullYear()}-${Date.now().toString(36).slice(-5).toUpperCase()}`;

  try {
    const result = await recordWaitingListWithDedup(adminApp, {
      dedupKey,
      cooldownMs: 10 * 60 * 1000,
      entryDoc: {
        waitlistCode: code,
        studentName: d.studentName,
        parentName: d.parentName,
        contactPhone: d.contactPhone,
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        educationLevel: d.educationLevel,
        ...(d.currentClass ? { currentClass: d.currentClass } : {}),
        ...(d.subjectsInterested ? { subjectsInterested: d.subjectsInterested } : {}),
        preferredLanguage: d.preferredLanguage,
        learningMode: d.learningMode,
        learningMethod: d.learningMethod,
        ...(d.message ? { message: d.message } : {}),
      },
    });
    if (result.waitlistDisabled) {
      res.status(403).json({
        error: 'The waiting list is currently closed.',
      });
      return;
    }
    if (result.duplicate) {
      res.status(429).json({
        error: 'A similar waiting-list request was already received recently. Please wait before submitting again.',
      });
      return;
    }
    res.status(201).json({ accepted: true, id: result.id, waitlistCode: code });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      res.status(503).json({
        error: 'Server-side waiting-list protection is temporarily unavailable. Your request was not saved — please try again shortly.',
        code: 'DURABLE_STORE_UNAVAILABLE',
      });
      return;
    }
    logStructured('error', 'waiting_list_create_error', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    res.status(500).json({ error: 'Unable to submit waiting-list request right now. Please try again later.' });
  }
});

// ---------------------------------------------------------------------------
// Public Signed Unsubscribe Endpoints (supports browser + RFC 8058 One-Click)
// ---------------------------------------------------------------------------
app.get('/api/announcements/unsubscribe', async (req: Request, res: Response) => {
  if (!RATE_LIMIT_SALT) {
    res.status(503).json({
      error: 'Request protection service is not fully configured on the backend.',
      code: 'RATE_LIMIT_SALT_NOT_CONFIGURED',
    });
    return;
  }
  const clientKey = hashClientKey(String(req.ip || req.headers['x-forwarded-for'] || 'anon'), RATE_LIMIT_SALT);
  const allowed = await enforceDistributedRateLimit(
    res,
    [{ scope: 'unsub_get', identifier: clientKey, windowMs: 60_000, maxRequests: 20 }],
    'Too many unsubscribe status requests. Please wait a moment.',
  );
  if (!allowed) return;

  const secrets = getAnnouncementSecrets();
  if (!secrets.unsubscribeSecret) {
    res.status(503).json({
      valid: false,
      error: 'Unsubscribe verification is not configured on the backend.',
      code: 'UNSUBSCRIBE_SECRET_NOT_CONFIGURED',
    });
    return;
  }
  if (!secrets.suppressionSalt) {
    res.status(503).json({
      valid: false,
      error: 'Email suppression secret is not configured on the backend.',
      code: 'SUPPRESSION_SALT_NOT_CONFIGURED',
    });
    return;
  }

  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const verified = verifyUnsubscribeToken(token, secrets.unsubscribeSecret);
  if (!verified.valid || !verified.enquiryId || !verified.email) {
    res.status(400).json({ valid: false, error: 'Invalid or corrupted unsubscribe link.' });
    return;
  }

  try {
    const status = await readUnsubscribeStatus(adminApp, {
      enquiryId: verified.enquiryId,
      email: verified.email,
      suppressionSalt: secrets.suppressionSalt,
      disallowedSalts: DISALLOWED_SECRET_VALUES,
    });
    if (!status.found) {
      res.status(404).json({ valid: false, error: 'Subscription record not found.' });
      return;
    }
    res.status(200).json({
      valid: true,
      maskedEmail: maskEmail(verified.email),
      alreadyUnsubscribed: status.alreadyUnsubscribed,
    });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      res.status(503).json({
        error: 'Unsubscribe service is temporarily unavailable. Please try again later.',
        code: 'DURABLE_STORE_UNAVAILABLE',
      });
      return;
    }
    logStructured('error', 'unsubscribe_status_error', {
      reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
    res.status(500).json({ error: 'Unable to check subscription status right now.' });
  }
});

app.post(
  '/api/announcements/unsubscribe',
  express.urlencoded({ extended: false }),
  async (req: Request, res: Response) => {
    if (!RATE_LIMIT_SALT) {
      res.status(503).json({
        error: 'Request protection service is not fully configured on the backend.',
        code: 'RATE_LIMIT_SALT_NOT_CONFIGURED',
      });
      return;
    }
    const clientKey = hashClientKey(String(req.ip || req.headers['x-forwarded-for'] || 'anon'), RATE_LIMIT_SALT);
    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'unsub_post', identifier: clientKey, windowMs: 60_000, maxRequests: 20 }],
      'Too many unsubscribe requests. Please wait a moment.',
    );
    if (!allowed) return;

    const secrets = getAnnouncementSecrets();
    if (!secrets.unsubscribeSecret) {
      res.status(503).json({
        error: 'Unsubscribe verification is not configured on the backend.',
        code: 'UNSUBSCRIBE_SECRET_NOT_CONFIGURED',
      });
      return;
    }
    if (!secrets.suppressionSalt) {
      res.status(503).json({
        error: 'Email suppression secret is not configured on the backend.',
        code: 'SUPPRESSION_SALT_NOT_CONFIGURED',
      });
      return;
    }

    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    const bodyToken =
      req.body && typeof (req.body as Record<string, unknown>).token === 'string'
        ? String((req.body as Record<string, unknown>).token)
        : '';
    const token = bodyToken || queryToken;

    const verified = verifyUnsubscribeToken(token, secrets.unsubscribeSecret);
    if (!verified.valid || !verified.enquiryId || !verified.email) {
      res.status(400).json({ error: 'Invalid or corrupted unsubscribe link.' });
      return;
    }

    try {
      const result = await applyUnsubscribeRecord(adminApp, {
        enquiryId: verified.enquiryId,
        email: verified.email,
        suppressionSalt: secrets.suppressionSalt,
        disallowedSalts: DISALLOWED_SECRET_VALUES,
      });
      if (!result.found) {
        res.status(404).json({ error: 'Subscription record not found.' });
        return;
      }
      res.status(200).json({
        unsubscribed: true,
        alreadyUnsubscribed: result.alreadyUnsubscribed,
        maskedEmail: maskEmail(verified.email),
      });
    } catch (err) {
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Unsubscribe service is temporarily unavailable. Please try again later.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'unsubscribe_apply_error', {
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Unable to process unsubscribe request right now.' });
    }
  },
);

// ---------------------------------------------------------------------------
// Head/Admin Official Announcements API (strict server-side authorization)
// ---------------------------------------------------------------------------
const announcementTypeSchema = z.enum([
  'admissions_reopening',
  'admissions_open',
  'important_update',
  'admission_deadline',
  'general_announcement',
]);

const announcementTargetModeSchema = z.enum(['all', 'education_level', 'selected']);

const educationLevelEnumSchema = z.enum([
  'kindergarten',
  'primary',
  'school',
  'intermediate',
  'undergraduate',
  'postgraduate',
]);

const eligiblePreviewSchema = z.object({
  targetMode: announcementTargetModeSchema.default('all'),
  targetLevels: z.array(educationLevelEnumSchema).max(6).optional().default([]),
  selectedEnquiryIds: z
    .array(z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/))
    .max(500)
    .optional()
    .default([]),
  previewLimit: z.number().int().min(1).max(500).optional(),
  cursor: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).nullable().optional(),
});

const createAnnouncementSchema = z.object({
  type: announcementTypeSchema,
  title: z.string().trim().min(5).max(180),
  body: z.string().trim().min(20).max(6000),
  applicationUrl: z.string().trim().max(300).optional().default(''),
  targetMode: announcementTargetModeSchema.default('all'),
  targetLevels: z.array(educationLevelEnumSchema).max(6).optional().default([]),
  selectedEnquiryIds: z
    .array(z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/))
    .max(500)
    .optional()
    .default([]),
  notifyInApp: z.boolean().optional().default(true),
});

const sendAnnouncementSchema = z.object({
  confirmed: z.literal(true),
});

const announcementIdParamSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);

app.get('/api/announcements/status', requireAuth, requireHeadOrAdmin, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const allowed = await enforceDistributedRateLimit(
    res,
    [{ scope: 'ann_status_min', identifier: user.uid, windowMs: 60_000, maxRequests: 60 }],
    'Too many announcement status requests. Please wait a moment.',
  );
  if (!allowed) return;
  const emailCfg = getEmailConfigStatus(process.env, DISALLOWED_SECRET_VALUES);
  const storeStatus = await probeDurableStore(adminApp);
  res.status(200).json({
    ...emailCfg,
    durableStoreAvailable: storeStatus.available,
  });
});

app.get('/api/announcements', requireAuth, requireHeadOrAdmin, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const allowed = await enforceDistributedRateLimit(
    res,
    [{ scope: 'ann_list_min', identifier: user.uid, windowMs: 60_000, maxRequests: 60 }],
    'Too many announcement list requests. Please wait a moment.',
  );
  if (!allowed) return;
  try {
    const items = await listAnnouncements(adminApp, 50);
    res.status(200).json({ announcements: items });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      res.status(503).json({
        error: 'Durable announcement storage is unavailable in this environment.',
        code: 'DURABLE_STORE_UNAVAILABLE',
      });
      return;
    }
    logStructured('error', 'announcements_list_error', {
      reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
    res.status(500).json({ error: 'Unable to load announcements right now.' });
  }
});

app.post(
  '/api/announcements/eligible-preview',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'ann_preview_min', identifier: user.uid, windowMs: 60_000, maxRequests: 60 }],
      'Too many recipient preview requests. Please wait a moment.',
    );
    if (!allowed) return;
    const parsed = eligiblePreviewSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid recipient filter.' });
      return;
    }
    const secrets = getAnnouncementSecrets();
    if (!secrets.suppressionSalt) {
      res.status(503).json({
        error: 'EMAIL_SUPPRESSION_SALT is not configured on the backend.',
        code: 'SUPPRESSION_SALT_NOT_CONFIGURED',
      });
      return;
    }
    try {
      const preview = await computeEligiblePreview(
        adminApp,
        {
          targetMode: parsed.data.targetMode,
          targetLevels: parsed.data.targetLevels,
          selectedEnquiryIds: parsed.data.selectedEnquiryIds,
        },
        secrets.suppressionSalt,
        {
          previewLimit: parsed.data.previewLimit,
          cursor: parsed.data.cursor,
          disallowedSalts: DISALLOWED_SECRET_VALUES,
        },
      );
      res.status(200).json(preview);
    } catch (err) {
      if (err instanceof Error && err.message === 'SECRETS_NOT_CONFIGURED') {
        res.status(503).json({
          error: 'EMAIL_SUPPRESSION_SALT is not properly configured on the backend.',
          code: 'SECRETS_NOT_CONFIGURED',
        });
        return;
      }
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Durable enquiry storage is unavailable in this environment.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'announcements_preview_error', {
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Unable to compute eligible recipients right now.' });
    }
  },
);

app.post(
  '/api/announcements',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'ann_create_hr', identifier: user.uid, windowMs: 60 * 60 * 1000, maxRequests: 30 }],
      'Too many announcement drafts created in the past hour. Please wait before creating another.',
    );
    if (!allowed) return;
    const parsed = createAnnouncementSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please complete all announcement fields.' });
      return;
    }
    const secrets = getAnnouncementSecrets();
    if (!secrets.suppressionSalt) {
      res.status(503).json({
        error: 'EMAIL_SUPPRESSION_SALT is not configured on the backend.',
        code: 'SUPPRESSION_SALT_NOT_CONFIGURED',
      });
      return;
    }
    try {
      const created = await createAnnouncementDraft(adminApp, {
        ...parsed.data,
        actorUid: user.uid,
        actorEmail: user.email || user.uid,
        suppressionSalt: secrets.suppressionSalt,
        disallowedSalts: DISALLOWED_SECRET_VALUES,
      });
      res.status(201).json(created);
    } catch (err) {
      if (err instanceof Error && err.message === 'SECRETS_NOT_CONFIGURED') {
        res.status(503).json({
          error: 'EMAIL_SUPPRESSION_SALT is not properly configured on the backend.',
          code: 'SECRETS_NOT_CONFIGURED',
        });
        return;
      }
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Durable announcement storage is unavailable in this environment.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'announcement_create_error', {
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Unable to save announcement draft.' });
    }
  },
);

app.post(
  '/api/announcements/:id/send',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const idCheck = announcementIdParamSchema.safeParse(req.params.id);
    if (!idCheck.success) {
      res.status(400).json({ error: 'Invalid announcement ID.' });
      return;
    }
    const bodyCheck = sendAnnouncementSchema.safeParse(req.body);
    if (!bodyCheck.success) {
      res.status(400).json({ error: 'Explicit confirmation is required before sending bulk announcement emails.' });
      return;
    }

    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'ann_send_hr', identifier: user.uid, windowMs: 60 * 60 * 1000, maxRequests: 10 }],
      'Too many announcement send requests in the past hour. Please wait before sending again.',
    );
    if (!allowed) return;

    const secrets = getAnnouncementSecrets();
    if (!secrets.unsubscribeSecret || !secrets.suppressionSalt) {
      res.status(503).json({
        error: 'Persistent UNSUBSCRIBE_TOKEN_SECRET and EMAIL_SUPPRESSION_SALT must be configured on the backend before sending.',
        code: 'SECRETS_NOT_CONFIGURED',
      });
      return;
    }

    try {
      const result = await dispatchAnnouncementSend(adminApp, {
        announcementId: idCheck.data,
        actorUid: user.uid,
        actorEmail: user.email || user.uid,
        unsubscribeSecret: secrets.unsubscribeSecret,
        suppressionSalt: secrets.suppressionSalt,
        disallowedSalts: DISALLOWED_SECRET_VALUES,
      });
      if (result.notFound) {
        res.status(404).json({ error: 'Announcement not found.' });
        return;
      }
      if (result.cancelled) {
        res.status(409).json({ error: 'This announcement draft was cancelled and cannot be sent.' });
        return;
      }
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof Error && err.message === 'SECRETS_NOT_CONFIGURED') {
        res.status(503).json({
          error: 'Persistent UNSUBSCRIBE_TOKEN_SECRET and EMAIL_SUPPRESSION_SALT must be configured before sending.',
          code: 'SECRETS_NOT_CONFIGURED',
        });
        return;
      }
      if (err instanceof Error && err.message === 'EMAIL_NOT_CONFIGURED') {
        res.status(503).json({
          error: 'Email provider credentials are not fully configured on the backend. Set EMAIL_API_KEY, EMAIL_FROM_EMAIL, and EMAIL_WEBHOOK_SECRET before sending.',
          code: 'EMAIL_NOT_CONFIGURED',
        });
        return;
      }
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Durable announcement storage is unavailable in this environment.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'announcement_send_error', {
        announcementId: idCheck.data,
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Failed to dispatch announcement emails.' });
    }
  },
);

app.post(
  '/api/announcements/:id/retry',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const idCheck = announcementIdParamSchema.safeParse(req.params.id);
    if (!idCheck.success) {
      res.status(400).json({ error: 'Invalid announcement ID.' });
      return;
    }

    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'ann_retry_hr', identifier: user.uid, windowMs: 60 * 60 * 1000, maxRequests: 10 }],
      'Too many retry requests in the past hour. Please wait before retrying.',
    );
    if (!allowed) return;

    const secrets = getAnnouncementSecrets();
    if (!secrets.unsubscribeSecret || !secrets.suppressionSalt) {
      res.status(503).json({
        error: 'Persistent UNSUBSCRIBE_TOKEN_SECRET and EMAIL_SUPPRESSION_SALT must be configured on the backend before retrying.',
        code: 'SECRETS_NOT_CONFIGURED',
      });
      return;
    }

    try {
      const outcome = await retryFailedAnnouncementDeliveries(adminApp, {
        announcementId: idCheck.data,
        actorUid: user.uid,
        actorEmail: user.email || user.uid,
        unsubscribeSecret: secrets.unsubscribeSecret,
        suppressionSalt: secrets.suppressionSalt,
        disallowedSalts: DISALLOWED_SECRET_VALUES,
      });
      res.status(200).json(outcome);
    } catch (err) {
      if (err instanceof Error && err.message === 'SECRETS_NOT_CONFIGURED') {
        res.status(503).json({
          error: 'Persistent UNSUBSCRIBE_TOKEN_SECRET and EMAIL_SUPPRESSION_SALT must be configured before retrying.',
          code: 'SECRETS_NOT_CONFIGURED',
        });
        return;
      }
      if (err instanceof Error && err.message === 'EMAIL_NOT_CONFIGURED') {
        res.status(503).json({
          error: 'Email provider credentials are not fully configured on the backend. Set EMAIL_API_KEY, EMAIL_FROM_EMAIL, and EMAIL_WEBHOOK_SECRET before retrying.',
          code: 'EMAIL_NOT_CONFIGURED',
        });
        return;
      }
      if (err instanceof Error && err.message === 'ACTIVE_SEND_IN_PROGRESS') {
        res.status(409).json({
          error: 'This announcement is currently sending or recovering. Wait for completion or recover an expired lock first.',
          code: 'ACTIVE_SEND_IN_PROGRESS',
        });
        return;
      }
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Announcement not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'CANCELLED') {
        res.status(409).json({ error: 'Cancelled announcements cannot be retried.' });
        return;
      }
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Durable announcement storage is unavailable in this environment.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'announcement_retry_error', {
        announcementId: idCheck.data,
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Unable to retry failed deliveries right now.' });
    }
  },
);

app.post(
  '/api/announcements/:id/cancel',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const idCheck = announcementIdParamSchema.safeParse(req.params.id);
    if (!idCheck.success) {
      res.status(400).json({ error: 'Invalid announcement ID.' });
      return;
    }
    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'ann_cancel_hr', identifier: user.uid, windowMs: 60 * 60 * 1000, maxRequests: 30 }],
      'Too many announcement cancel requests in the past hour. Please wait before trying again.',
    );
    if (!allowed) return;
    try {
      const outcome = await cancelAnnouncementDraft(adminApp, {
        announcementId: idCheck.data,
        actorUid: user.uid,
        actorEmail: user.email || user.uid,
      });
      if (!outcome.ok) {
        res.status(outcome.reason === 'not_found' ? 404 : 409).json({
          error:
            outcome.reason === 'not_found'
              ? 'Announcement not found.'
              : 'This announcement has already started sending or completed and cannot be cancelled.',
        });
        return;
      }
      res.status(200).json({ cancelled: true });
    } catch (err) {
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Durable announcement storage is unavailable in this environment.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'announcement_cancel_error', {
        announcementId: idCheck.data,
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Unable to cancel announcement right now.' });
    }
  },
);

app.post(
  '/api/announcements/:id/recover',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const idCheck = announcementIdParamSchema.safeParse(req.params.id);
    if (!idCheck.success) {
      res.status(400).json({ error: 'Invalid announcement ID.' });
      return;
    }
    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'ann_recover_hr', identifier: user.uid, windowMs: 60 * 60 * 1000, maxRequests: 20 }],
      'Too many send recovery requests in the past hour. Please wait before trying again.',
    );
    if (!allowed) return;
    try {
      const outcome = await recoverAbandonedAnnouncementLock(adminApp, {
        announcementId: idCheck.data,
        actorUid: user.uid,
        actorEmail: user.email || user.uid,
      });
      if (!outcome.recovered) {
        if (outcome.reason === 'not_found') {
          res.status(404).json({ error: 'Announcement not found.' });
          return;
        }
        const message =
          outcome.reason === 'lease_active'
            ? 'This send or recovery lease is still active and cannot be recovered until it expires.'
            : outcome.reason === 'lease_lost'
              ? 'Another operation took ownership of this announcement during recovery. Please refresh and check its status.'
              : 'This announcement is not currently in a recoverable sending or recovering state.';
        res.status(409).json({ error: message, reason: outcome.reason });
        return;
      }
      res.status(200).json(outcome);
    } catch (err) {
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Durable announcement storage is unavailable in this environment.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'announcement_recover_error', {
        announcementId: idCheck.data,
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Unable to recover announcement send right now.' });
    }
  },
);

app.get(
  '/api/announcements/:id/deliveries',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'ann_deliveries_min', identifier: user.uid, windowMs: 60_000, maxRequests: 60 }],
      'Too many delivery history requests. Please wait a moment.',
    );
    if (!allowed) return;
    const idCheck = announcementIdParamSchema.safeParse(req.params.id);
    if (!idCheck.success) {
      res.status(400).json({ error: 'Invalid announcement ID.' });
      return;
    }
    const rawCursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;
    if (rawCursor && !/^[a-zA-Z0-9_-]{1,128}$/.test(rawCursor)) {
      res.status(400).json({ error: 'Invalid delivery cursor.' });
      return;
    }
    const rawLimit = Number(req.query.limit);
    const limitVal = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 100;
    try {
      const page = await listAnnouncementDeliveries(adminApp, idCheck.data, {
        limit: limitVal,
        cursor: rawCursor,
      });
      res.status(200).json(page);
    } catch (err) {
      if (err instanceof DurableStoreUnavailableError) {
        res.status(503).json({
          error: 'Durable announcement storage is unavailable in this environment.',
          code: 'DURABLE_STORE_UNAVAILABLE',
        });
        return;
      }
      logStructured('error', 'announcement_deliveries_error', {
        announcementId: idCheck.data,
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
      res.status(500).json({ error: 'Unable to load delivery history right now.' });
    }
  },
);

// Razorpay status endpoint (never exposes secrets)
app.get('/api/payments/razorpay/config', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const webhookConfigured = isValidRazorpayWebhookSecret(webhookSecret, DISALLOWED_SECRET_VALUES, process.env);
  const storeStatus = await probeDurableStore(adminApp);
  const configured = Boolean(keyId && keySecret && webhookConfigured && storeStatus.available);
  res.json({
    configured,
    keyId: keyId && keySecret ? keyId : null,
    durableStoreAvailable: storeStatus.available,
    webhookConfigured,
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

  // Fail closed if durable Firestore Admin ledger is unavailable (never pretend in-memory Map is durable)
  const storeStatus = await probeDurableStore(adminApp);
  if (!storeStatus.available) {
    res.status(503).json({
      configured: false,
      error:
        'Online Razorpay checkout requires durable server-side Firestore Admin storage, which is not configured in this environment. Use offline payment submission while disabled.',
    });
    return;
  }

  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid fee account reference.' });
    return;
  }

  const user = req.user!;
  const payAllowed = await enforceDistributedRateLimit(
    res,
    [{ scope: 'pay_order_min', identifier: user.uid, windowMs: 60_000, maxRequests: 10 }],
    'Too many payment attempts. Please wait a minute before retrying.',
  );
  if (!payAllowed) return;
  const feeAccountId = parsed.data.feeAccountId;

  let feeAccount: AuthoritativeFeeAccount | null = null;
  let isAdmin = false;
  let isLinkedParent = false;
  let linkedStudentId: string | null = null;

  try {
    const [feeDoc, roleInfo, settingsDoc, studentLinkDoc] = await Promise.all([
      fetchFirestoreDocAsUser(`feeAccounts/${encodeURIComponent(feeAccountId)}`, user.rawToken),
      resolveTrustedCallerRole(user),
      fetchFirestoreDocAsUser('settings/public', user.rawToken),
      fetchFirestoreDocAsUser(`studentAccountLinks/${encodeURIComponent(user.uid)}`, user.rawToken),
    ]);

    isAdmin = roleInfo.isBootstrappedHead || roleInfo.isAdminDoc;
    linkedStudentId = studentLinkDoc.exists
      ? String(extractFirestoreField(studentLinkDoc.fields as never, 'studentId') || '') || null
      : null;

    const onlinePaymentsEnabled = settingsDoc.exists && settingsDoc.fields
      ? Boolean(extractFirestoreField(settingsDoc.fields as never, 'onlinePaymentsEnabled'))
      : false;
    const allowAdminPaymentTest = process.env.ALLOW_ADMIN_PAYMENT_TEST === 'true';
    if (!isOnlinePaymentAllowed(onlinePaymentsEnabled, isAdmin, allowAdminPaymentTest)) {
      res.status(403).json({ error: 'Online payments are currently disabled by the Tuition Center Head.' });
      return;
    }

    if (!feeDoc.exists || !feeDoc.fields) {
      res.status(404).json({ error: 'Fee account not found or you are not authorized to access it.' });
      return;
    }

    const f = feeDoc.fields as never;
    const studentId = String(extractFirestoreField(f, 'studentId') || '');
    if (studentId && studentId !== user.uid && studentId !== linkedStudentId && !isAdmin) {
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
      waivedAmount: Number(extractFirestoreField(f, 'waivedAmount') || 0),
      dueAmount: Number(extractFirestoreField(f, 'dueAmount') || 0),
      isFreeCourse: Boolean(extractFirestoreField(f, 'isFreeCourse')),
      status: String(extractFirestoreField(f, 'status') || 'pending'),
    };
  } catch (err) {
    logStructured('error', 'fee_account_lookup_error', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    res.status(503).json({ error: 'Unable to verify fee balance right now. Please try again.' });
    return;
  }

  const check = validateAuthoritativePayment(feeAccount, user.uid, isAdmin, isLinkedParent, linkedStudentId);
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
      signal: AbortSignal.timeout(DEFAULT_RAZORPAY_TIMEOUT_MS),
    });

    const data = (await rzResp.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      currency?: string;
      error?: { code?: string };
    };
    if (!rzResp.ok || !data.id) {
      logStructured('warn', 'razorpay_order_upstream_rejected', {
        status: rzResp.status,
        errorCode: data.error?.code || 'unknown',
      });
      res.status(502).json({ error: 'Failed to create Razorpay order. Please try again later.' });
      return;
    }

    await createPaymentOrderRecord(adminApp, {
      orderId: data.id,
      feeAccountId,
      studentId: feeAccount.studentId,
      studentName: feeAccount.studentName,
      payerUid: user.uid,
      amountPaise,
      amountInr: check.amountInr,
      currency: 'INR',
      receiptNumber,
    });

    logStructured('info', 'razorpay_order_created', { orderId: data.id, feeAccountId, amountInr: check.amountInr });
    res.json({
      orderId: data.id,
      amount: amountPaise,
      amountInr: check.amountInr,
      currency: 'INR',
      receiptNumber,
      keyId,
    });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      res.status(503).json({ error: err.message });
      return;
    }
    if (isFetchTimeoutError(err)) {
      logStructured('warn', 'razorpay_order_timeout', { feeAccountId });
      res.status(504).json({ error: 'Payment gateway request timed out. Please try again later.' });
      return;
    }
    logStructured('error', 'razorpay_order_error', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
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

  const user = req.user!;
  const verifyAllowed = await enforceDistributedRateLimit(
    res,
    [{ scope: 'rzp_verify_min', identifier: user.uid, windowMs: 60_000, maxRequests: 20 }],
    'Too many payment verification attempts. Please wait a minute before retrying.',
  );
  if (!verifyAllowed) return;

  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing payment verification fields.' });
    return;
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;

  // 1. Constant-time HMAC-SHA256 signature verification
  if (!verifyRazorpayPaymentSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature, keySecret)) {
    logStructured('warn', 'razorpay_verify_invalid_signature', { orderId: razorpay_order_id });
    res.status(400).json({ verified: false, error: 'Payment signature verification failed.' });
    return;
  }

  // 2. Load authoritative order from durable Firestore Admin store & verify with Razorpay API
  try {
    const storedOrder = await getPaymentOrderRecord(adminApp, razorpay_order_id);
    if (!storedOrder) {
      res.status(404).json({ verified: false, error: 'Payment order not found in authoritative ledger.' });
      return;
    }
    if (storedOrder.payerUid !== user.uid) {
      res.status(403).json({ verified: false, error: 'Payment order does not belong to the signed-in account.' });
      return;
    }

    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const [orderResp, paymentResp] = await Promise.all([
      fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpay_order_id)}`, {
        headers: { Authorization: `Basic ${authHeader}` },
        signal: AbortSignal.timeout(DEFAULT_RAZORPAY_TIMEOUT_MS),
      }),
      fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`, {
        headers: { Authorization: `Basic ${authHeader}` },
        signal: AbortSignal.timeout(DEFAULT_RAZORPAY_TIMEOUT_MS),
      }),
    ]);

    if (!orderResp.ok || !paymentResp.ok) {
      logStructured('warn', 'razorpay_verify_upstream_rejected', {
        orderId: razorpay_order_id,
        orderStatus: orderResp.status,
        paymentStatus: paymentResp.status,
      });
      res.status(502).json({ verified: false, error: 'Could not verify transaction details with Razorpay.' });
      return;
    }

    const orderData = (await orderResp.json()) as {
      id?: string;
      amount?: number;
      currency?: string;
    };
    const paymentData = (await paymentResp.json()) as {
      id?: string;
      order_id?: string;
      amount?: number;
      currency?: string;
      status?: string;
    };

    if (
      paymentData.order_id !== razorpay_order_id ||
      paymentData.currency !== 'INR' ||
      orderData.currency !== 'INR' ||
      paymentData.amount !== orderData.amount ||
      paymentData.amount !== storedOrder.amountPaise
    ) {
      res.status(400).json({ verified: false, error: 'Payment amount or currency mismatch.' });
      return;
    }

    // Strict settlement rule: ONLY `captured` credits the fee ledger. `authorized` stays pending!
    if (paymentData.status === 'authorized') {
      const pending = await recordPendingAuthorizedPaymentTx(adminApp, {
        orderId: razorpay_order_id,
        paymentId: razorpay_payment_id,
        payerUid: req.user!.uid,
        amountPaise: paymentData.amount,
      });
      res.json({
        verified: false,
        pendingCapture: true,
        duplicate: pending.duplicate,
        paymentId: razorpay_payment_id,
        orderId: razorpay_order_id,
        feeAccountId: pending.feeAccountId,
        amountInr: paymentData.amount / 100,
        currency: 'INR',
        status: 'authorized',
        receiptNumber: pending.receiptNumber,
      });
      return;
    }

    if (paymentData.status !== 'captured') {
      res.status(400).json({
        verified: false,
        error: `Payment is in "${paymentData.status || 'unknown'}" status and cannot be credited.`,
      });
      return;
    }

    const settled = await recordCapturedPaymentTx(adminApp, {
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      amountPaise: paymentData.amount,
      currency: 'INR',
      payerUid: req.user!.uid,
    });

    logStructured('info', 'razorpay_verify_captured', {
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      duplicate: settled.duplicate,
    });
    res.json({
      verified: true,
      pendingCapture: false,
      duplicate: settled.duplicate,
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      feeAccountId: settled.feeAccountId,
      amountInr: settled.amountInr,
      currency: 'INR',
      status: 'captured',
      receiptNumber: settled.receiptNumber,
    });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) {
      res.status(503).json({ verified: false, error: err.message });
      return;
    }
    if (err instanceof PaymentLedgerError) {
      res.status(err.statusCode).json({ verified: false, error: err.message });
      return;
    }
    if (isFetchTimeoutError(err)) {
      logStructured('warn', 'razorpay_verify_timeout', { orderId: razorpay_order_id });
      res.status(504).json({ verified: false, error: 'Payment verification request timed out. Please retry shortly.' });
      return;
    }
    logStructured('error', 'razorpay_verify_error', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    res.status(502).json({ verified: false, error: 'Payment verification service temporarily unavailable.' });
  }
});

// Read-only public teacher directory proxy.
// Avoids browser console 403 errors when deployed Firestore rules do not yet permit
// unauthenticated collection queries, and strictly projects only approved public fields.
app.get('/api/public-teachers', async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
  try {
    const storeStatus = await probeDurableStore(adminApp);
    if (!storeStatus.available) {
      res.status(200).json({ teachers: [] });
      return;
    }
    const db = getAdminFirestoreIfConfigured(adminApp);
    if (!db) {
      res.status(200).json({ teachers: [] });
      return;
    }
    const snap = await db
      .collection('teacherProfilesPublic')
      .where('isPublic', '==', true)
      .where('approvalStatus', '==', 'approved')
      .where('publicationConsent', '==', true)
      .limit(12)
      .get();

    const teachers = snap.docs
      .map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        if (d.isPublic !== true || d.approvalStatus !== 'approved' || d.publicationConsent !== true) {
          return null;
        }
        return {
          id: doc.id,
          displayName: typeof d.displayName === 'string' && d.displayName.trim() ? d.displayName : 'Faculty Member',
          photoUrl: typeof d.photoUrl === 'string' && d.photoUrl.startsWith('https://') ? d.photoUrl : undefined,
          qualifications: typeof d.qualifications === 'string' ? d.qualifications : '',
          experience: typeof d.experience === 'string' ? d.experience : '',
          subjects: Array.isArray(d.subjects) ? d.subjects.filter((s): s is string => typeof s === 'string' && s.length > 0) : [],
          educationLevels: Array.isArray(d.educationLevels)
            ? d.educationLevels.filter((l): l is string => typeof l === 'string' && l.length > 0)
            : [],
          methodology: typeof d.methodology === 'string' ? d.methodology : '',
        };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);

    res.status(200).json({ teachers });
  } catch (err) {
    logStructured('warn', 'public_teachers_read_unavailable', {
      reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
    res.status(200).json({ teachers: [] });
  }
});

// Minimal public liveness endpoint for hosting health checks (no secrets, env names, or config diagnostics)
app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(buildPublicHealthResponse());
});

// Authenticated Head/Admin-only configuration diagnostics (never exposes secret values, prefixes, or hashes)
app.get(
  '/api/admin/diagnostics',
  requireAuth,
  requireHeadOrAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const allowed = await enforceDistributedRateLimit(
      res,
      [{ scope: 'adm_diag_min', identifier: user.uid, windowMs: 60_000, maxRequests: 30 }],
      'Too many diagnostic requests. Please wait a moment.',
    );
    if (!allowed) return;

    res.setHeader('Cache-Control', 'no-store');
    const geminiConfigured = Boolean(process.env.GEMINI_API_KEY);
    const razorpayKeysConfigured = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
    const razorpayWebhookConfigured = isValidRazorpayWebhookSecret(
      process.env.RAZORPAY_WEBHOOK_SECRET,
      DISALLOWED_SECRET_VALUES,
      process.env,
    );
    const emailCfg = getEmailConfigStatus(process.env, DISALLOWED_SECRET_VALUES);
    const storeStatus = await probeDurableStore(adminApp);

    res.status(200).json({
      status: 'ok',
      geminiConfigured,
      razorpayConfigured: razorpayKeysConfigured && razorpayWebhookConfigured && storeStatus.available,
      razorpayKeysConfigured,
      razorpayWebhookConfigured,
      emailConfigured: emailCfg.configured,
      emailWebhookConfigured: emailCfg.webhookConfigured,
      unsubscribeSecretConfigured: emailCfg.unsubscribeConfigured,
      suppressionSaltConfigured: emailCfg.suppressionSaltConfigured,
      rateLimitSaltConfigured: Boolean(RATE_LIMIT_SALT),
      durablePaymentStoreConfigured: storeStatus.configured,
      durablePaymentStoreAvailable: storeStatus.available,
      distributedRateLimiterAvailable: storeStatus.available,
      onlinePaymentAdminTestMode: process.env.ALLOW_ADMIN_PAYMENT_TEST === 'true',
      checkedAt: new Date().toISOString(),
    });
  },
);

// Safe global error handler (never leaks stack traces or secrets)
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  logStructured('error', 'unhandled_express_error', { reason: err?.message || 'unknown' });
  if (res.headersSent) return;
  res.status(500).json({ error: 'An unexpected server error occurred.' });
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
