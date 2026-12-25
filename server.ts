import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Baseline security headers (no X-Frame-Options so AI Studio preview iframe works)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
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

interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email?: string;
    emailVerified?: boolean;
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
      emailVerified: decoded.email_verified,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
  }
}

// Per-user in-memory sliding-window rate limiter for AI endpoints
const aiRateBuckets = new Map<string, number[]>();
const AI_WINDOW_MS = 60_000;
const AI_MAX_PER_WINDOW = 25;

function checkAiRateLimit(uid: string): boolean {
  const now = Date.now();
  const timestamps = (aiRateBuckets.get(uid) ?? []).filter((ts) => now - ts < AI_WINDOW_MS);
  if (timestamps.length >= AI_MAX_PER_WINDOW) {
    aiRateBuckets.set(uid, timestamps);
    return false;
  }
  timestamps.push(now);
  aiRateBuckets.set(uid, timestamps);
  return true;
}

const chatSchema = z.object({
  subject: z.string().trim().min(1).max(80).default('General Studies'),
  portalRole: z.enum(['student', 'teacher', 'head', 'admin']).default('student'),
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
  const uid = req.user!.uid;
  if (!checkAiRateLimit(uid)) {
    res.status(429).json({
      error: 'You have reached the hourly pace limit for AI tutoring requests. Please wait a minute and try again.',
    });
    return;
  }

  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid academic question (up to 4,000 characters).' });
    return;
  }

  if (!process.env.GEMINI_API_KEY || !geminiClient) {
    res.status(503).json({
      error: 'The AI assistant is not configured yet. Please ensure GEMINI_API_KEY is available in Settings > Secrets.',
    });
    return;
  }

  const { subject, portalRole, language, message, history } = parsed.data;

  const langRule =
    language === 'te'
      ? 'Respond primarily in clear, natural Telugu (with standard English mathematical/scientific terms in parentheses where helpful).'
      : 'Respond in crisp, clear, encouraging English suitable for Indian school, intermediate, undergraduate, and postgraduate learners.';

  const roleInstruction =
    portalRole === 'teacher'
      ? `You are the Sri Gayatri Tuition Center AI Teaching Assistant helping a faculty mentor prepare lessons, structured assignments, quizzes with answer keys, and differentiated explanations for ${subject}.`
      : `You are the Sri Gayatri Tuition Center AI Learning Assistant helping a student build genuine conceptual understanding in ${subject}. Break down solutions step-by-step, explain the underlying principle, highlight common mistakes, and finish with one short practice check question.`;

  const systemInstruction = `${roleInstruction} ${langRule} Keep formatting clean using plain headings, short paragraphs, numbered steps, and concise examples. Never fabricate institutional announcements, fee amounts, or grades.`;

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
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Upstream AI error';
    console.error('[Gemini AI Error]', errMsg);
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

// Razorpay status endpoint (never exposes secret)
app.get('/api/payments/razorpay/config', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  const configured = Boolean(keyId && keySecret);
  res.json({
    configured,
    keyId: configured ? keyId : null,
  });
});

const createOrderSchema = z.object({
  amountInr: z.number().positive().max(1_000_000),
  feeAccountId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  receiptNumber: z.string().min(3).max(60),
});

app.post('/api/payments/razorpay/create-order', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keyId || !keySecret) {
    res.status(503).json({
      configured: false,
      error: 'Online Razorpay checkout is not configured yet. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Settings > Secrets, or submit an offline UPI / Bank Transfer / Cash payment for Head verification.',
    });
    return;
  }

  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment amount or fee account reference.' });
    return;
  }

  try {
    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const rzResp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(parsed.data.amountInr * 100),
        currency: 'INR',
        receipt: parsed.data.receiptNumber.slice(0, 40),
        notes: {
          feeAccountId: parsed.data.feeAccountId,
          payerUid: req.user!.uid,
        },
      }),
    });

    const data = (await rzResp.json()) as { id?: string; amount?: number; currency?: string; error?: { description?: string } };
    if (!rzResp.ok || !data.id) {
      res.status(502).json({ error: data.error?.description || 'Failed to create Razorpay order.' });
      return;
    }

    res.json({
      orderId: data.id,
      amount: data.amount,
      currency: data.currency || 'INR',
      keyId,
    });
  } catch (err) {
    console.error('[Razorpay Order Error]', err);
    res.status(502).json({ error: 'Could not communicate with Razorpay. Please try again later.' });
  }
});

const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1).max(128),
  razorpay_payment_id: z.string().min(1).max(128),
  razorpay_signature: z.string().min(1).max(256),
});

app.post('/api/payments/razorpay/verify', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keySecret) {
    res.status(503).json({ error: 'Razorpay verification secret is not configured.' });
    return;
  }

  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing payment verification fields.' });
    return;
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(razorpay_signature, 'utf8');
  const valid =
    expectedBuf.length === receivedBuf.length && crypto.timingSafeEqual(expectedBuf, receivedBuf);

  if (!valid) {
    res.status(400).json({ verified: false, error: 'Payment signature verification failed.' });
    return;
  }

  res.json({
    verified: true,
    paymentId: razorpay_payment_id,
    orderId: razorpay_order_id,
  });
});

// Razorpay webhook verification endpoint
app.post('/api/payments/razorpay/webhook', (req: Request, res: Response) => {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
  if (!webhookSecret) {
    res.status(503).json({ error: 'Webhook secret is not configured.' });
    return;
  }
  const signature = String(req.headers['x-razorpay-signature'] || '');
  const payload = JSON.stringify(req.body ?? {});
  const expected = crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');
  const valid =
    signature.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(signature, 'utf8'), Buffer.from(expected, 'utf8'));
  if (!valid) {
    res.status(400).json({ error: 'Invalid webhook signature.' });
    return;
  }
  res.json({ received: true, event: req.body?.event ?? 'unknown' });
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
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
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
