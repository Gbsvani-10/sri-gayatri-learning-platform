import crypto from 'node:crypto';

export type EffectivePortalRole = 'student' | 'teacher' | 'head' | 'admin';

export interface TrustedProfileSnapshot {
  role: string;
  status: string;
  displayName?: string;
}

export interface AuthoritativeFeeAccount {
  id: string;
  studentId: string;
  studentName: string;
  courseTitle: string;
  totalFee: number;
  paidAmount: number;
  dueAmount: number;
  status: string;
}

export function safeTimingEqualHex(expectedHex: string, receivedHex: string): boolean {
  if (!expectedHex || !receivedHex) return false;
  const expected = Buffer.from(expectedHex, 'utf8');
  const received = Buffer.from(receivedHex, 'utf8');
  if (expected.length !== received.length) return false;
  return crypto.timingSafeEqual(expected, received);
}

export function computeRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  keySecret: string,
): string {
  return crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export function verifyRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
): boolean {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = computeRazorpayPaymentSignature(orderId, paymentId, keySecret);
  return safeTimingEqualHex(expected, signature);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  signature: string,
  webhookSecret: string,
): boolean {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || !signature || !webhookSecret) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  return safeTimingEqualHex(expected, signature);
}

export function authorizeAiRole(
  profile: TrustedProfileSnapshot | null,
  isBootstrappedHead: boolean,
  isAdminDoc: boolean,
  emailVerified: boolean,
): { allowed: boolean; effectiveRole: EffectivePortalRole | null; reason?: string } {
  if (!emailVerified) {
    return {
      allowed: false,
      effectiveRole: null,
      reason: 'Please verify your email address before accessing the AI assistant.',
    };
  }
  if (isBootstrappedHead) {
    return { allowed: true, effectiveRole: 'head' };
  }
  if (isAdminDoc) {
    return { allowed: true, effectiveRole: 'admin' };
  }
  if (!profile) {
    return {
      allowed: false,
      effectiveRole: null,
      reason: 'Account profile not found. Complete registration and await approval.',
    };
  }
  if (profile.status !== 'approved') {
    return {
      allowed: false,
      effectiveRole: null,
      reason: `Your account is currently ${profile.status}. Only approved accounts may use the AI assistant.`,
    };
  }
  if (profile.role === 'head' || profile.role === 'admin') {
    return { allowed: true, effectiveRole: profile.role };
  }
  if (profile.role === 'student' || profile.role === 'teacher') {
    return { allowed: true, effectiveRole: profile.role };
  }
  return {
    allowed: false,
    effectiveRole: null,
    reason: 'The AI assistant is available only to approved students, faculty mentors, and administrators.',
  };
}

export function validateAuthoritativePayment(
  feeAccount: AuthoritativeFeeAccount,
  payerUid: string,
  isAdmin: boolean,
  isLinkedParent: boolean,
): { allowed: boolean; amountInr: number; reason?: string } {
  const isOwnerStudent = feeAccount.studentId === payerUid;
  if (!isOwnerStudent && !isAdmin && !isLinkedParent) {
    return {
      allowed: false,
      amountInr: 0,
      reason: 'You are not authorized to pay this fee account.',
    };
  }

  const computedDue = Math.max(0, Number(feeAccount.totalFee) - Number(feeAccount.paidAmount));
  const storedDue = Number(feeAccount.dueAmount);
  const authoritativeDue =
    Number.isFinite(storedDue) && storedDue > 0
      ? Math.min(storedDue, computedDue > 0 ? computedDue : storedDue)
      : computedDue;

  if (!Number.isFinite(authoritativeDue) || authoritativeDue <= 0) {
    return {
      allowed: false,
      amountInr: 0,
      reason: 'No outstanding fee balance remains on this account.',
    };
  }

  if (authoritativeDue > 1_000_000) {
    return {
      allowed: false,
      amountInr: 0,
      reason: 'Amount exceeds single online transaction limit. Please contact the centre office.',
    };
  }

  return {
    allowed: true,
    amountInr: Math.round(authoritativeDue * 100) / 100,
  };
}

export class IdempotencyLedger {
  private readonly seen = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(
    ttlMs: number = 24 * 60 * 60 * 1000,
    maxEntries: number = 10_000,
  ) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  private prune(now: number) {
    if (this.seen.size <= this.maxEntries) return;
    for (const [k, ts] of this.seen) {
      if (now - ts > this.ttlMs) this.seen.delete(k);
    }
    if (this.seen.size > this.maxEntries) {
      const oldestKey = this.seen.keys().next().value;
      if (oldestKey) this.seen.delete(oldestKey);
    }
  }

  has(key: string): boolean {
    const ts = this.seen.get(key);
    if (!ts) return false;
    if (Date.now() - ts > this.ttlMs) {
      this.seen.delete(key);
      return false;
    }
    return true;
  }

  record(key: string): boolean {
    const now = Date.now();
    if (this.has(key)) return false;
    this.prune(now);
    this.seen.set(key, now);
    return true;
  }
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;

  constructor(windowMs: number, maxRequests: number) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
  }

  allow(key: string, now: number = Date.now()): boolean {
    const recent = (this.buckets.get(key) ?? []).filter((ts) => now - ts < this.windowMs);
    if (recent.length >= this.maxRequests) {
      this.buckets.set(key, recent);
      return false;
    }
    recent.push(now);
    this.buckets.set(key, recent);
    return true;
  }
}

// Helper to parse Firestore REST document fields safely without extra dependencies
type FirestoreRestValue = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
};

export function extractFirestoreField(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string,
): string | number | boolean | null {
  const val = fields?.[key];
  if (!val) return null;
  if (typeof val.stringValue === 'string') return val.stringValue;
  if (typeof val.integerValue === 'string') return Number(val.integerValue);
  if (typeof val.doubleValue === 'number') return val.doubleValue;
  if (typeof val.booleanValue === 'boolean') return val.booleanValue;
  return null;
}
