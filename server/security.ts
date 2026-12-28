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
  waivedAmount?: number;
  dueAmount: number;
  isFreeCourse?: boolean;
  status: string;
}

export function validatePaymentOwnership(
  paymentStudentId: string,
  feeAccountStudentId: string,
): { valid: boolean; reason?: string } {
  if (!paymentStudentId || !feeAccountStudentId || paymentStudentId !== feeAccountStudentId) {
    return {
      valid: false,
      reason: 'Payment student does not match fee account owner.',
    };
  }
  return { valid: true };
}

export function validateAuthoritativePayment(
  feeAccount: AuthoritativeFeeAccount,
  payerUid: string,
  isAdmin: boolean,
  isLinkedParent: boolean,
  linkedStudentId?: string | null,
): { allowed: boolean; amountInr: number; reason?: string } {
  const isOwnerStudent =
    feeAccount.studentId === payerUid ||
    (Boolean(linkedStudentId) && feeAccount.studentId === linkedStudentId);
  if (!isOwnerStudent && !isAdmin && !isLinkedParent) {
    return {
      allowed: false,
      amountInr: 0,
      reason: 'You are not authorized to pay this fee account.',
    };
  }

  if (feeAccount.isFreeCourse && Number(feeAccount.totalFee) === 0) {
    return {
      allowed: false,
      amountInr: 0,
      reason: 'This course is designated as free. No payment is required.',
    };
  }

  const waived = Math.max(0, Number(feeAccount.waivedAmount ?? 0) || 0);
  const computedDue = Math.max(0, Math.round((Number(feeAccount.totalFee) - Number(feeAccount.paidAmount) - waived) * 100) / 100);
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

export function safeTimingEqualHex(a: string, b: string): boolean {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length % 2 !== 0) return false;
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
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

export const DEFAULT_RAZORPAY_TIMEOUT_MS = 15_000;

export function isFetchTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError';
}

export function isValidRazorpayWebhookSecret(
  rawSecret: string | undefined | null,
  disallowedValues: string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const secret = String(rawSecret || '').trim();
  if (!secret) return false;
  const disallowed = new Set(disallowedValues.map((s) => s.trim()).filter(Boolean));
  if (disallowed.has(secret)) return false;
  const isProd = (env.NODE_ENV || '').toLowerCase() === 'production';
  return secret.length >= (isProd ? 32 : 16);
}

export function deriveRazorpayWebhookEventId(
  headerEventId: unknown,
  eventType: string,
  entityId: string | undefined,
  rawBody: Buffer,
): string {
  const rawHeader = typeof headerEventId === 'string' ? headerEventId.trim() : '';
  if (rawHeader) {
    const cleaned = rawHeader.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140);
    if (cleaned) return cleaned;
  }
  const safeEvent = String(eventType || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const safeEntity = String(entityId || 'body').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const digest = crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24);
  return `${safeEvent}_${safeEntity}_${digest}`.slice(0, 140);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  signature: string,
  webhookSecret: string,
): boolean {
  const normalizedSecret = String(webhookSecret || '').trim();
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || !signature || !normalizedSecret) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', normalizedSecret)
    .update(rawBody)
    .digest('hex');
  return safeTimingEqualHex(expected, signature);
}

export function authorizeAiRole(
  profile: TrustedProfileSnapshot | null,
  isBootstrappedHead: boolean,
  isAdminDoc: boolean,
  emailVerified: boolean,
): { allowed: boolean; effectiveRole?: EffectivePortalRole; reason?: string } {
  if (!emailVerified) {
    return {
      allowed: false,
      reason: 'Please verify your email address before using the AI assistant.',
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
      reason: 'Account profile not found. Please wait for approval.',
    };
  }
  if (profile.status !== 'approved') {
    return {
      allowed: false,
      reason: 'Your account must be approved by the Tuition Center Head before using the AI assistant.',
    };
  }
  if (profile.role === 'student') {
    return { allowed: true, effectiveRole: 'student' };
  }
  if (profile.role === 'teacher') {
    return { allowed: true, effectiveRole: 'teacher' };
  }
  if (profile.role === 'head' || profile.role === 'admin') {
    return { allowed: true, effectiveRole: profile.role };
  }
  return {
    allowed: false,
    reason: 'The AI assistant is restricted to approved students, teachers, and administrators.',
  };
}

export function isPaymentTransitionAllowed(
  fromStatus: string,
  toStatus: string,
): boolean {
  const allowed: Record<string, string[]> = {
    pending_verification: ['verified', 'failed', 'rejected', 'waived'],
    authorized: ['verified', 'failed', 'rejected'],
    verified: ['refunded'],
    failed: [],
    rejected: [],
    refunded: [],
    waived: [],
  };
  return Boolean(allowed[fromStatus]?.includes(toStatus));
}

export function normalizeEnquiryDedupKey(input: {
  fullName: string;
  phone: string;
  educationLevel: string;
  subject: string;
}): string {
  const normText = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const digits = input.phone.replace(/\D/g, '');
  const payload = `${normText(input.fullName)}|${digits}|${normText(input.educationLevel)}|${normText(input.subject)}`;
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

export function normalizeIntakeDedupKey(
  kind: 'admission' | 'waiting_list',
  input: {
    studentName: string;
    contactPhone: string;
    educationLevel: string;
    currentClass?: string;
  },
): string {
  const normText = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const digits = input.contactPhone.replace(/\D/g, '');
  const prefix = kind === 'admission' ? 'adm' : 'wl';
  const payload = `${prefix}|${normText(input.studentName)}|${digits}|${normText(input.educationLevel)}|${normText(input.currentClass || '')}`;
  const hash = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);
  return `${prefix}_${hash}`;
}

export function hashClientKey(raw: string, salt: string = ''): string {
  const input = salt ? `${salt}:${raw || 'unknown'}` : raw || 'unknown';
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 24);
}

export function resolveRateLimitSalt(
  env: NodeJS.ProcessEnv = process.env,
  disallowedSalts: string[] = [],
): string | null {
  const isProd = (env.NODE_ENV || '').toLowerCase() === 'production';
  const minLen = isProd ? 32 : 16;
  const disallowed = new Set(disallowedSalts.map((s) => s.trim()).filter(Boolean));
  const raw = (env.RATE_LIMIT_SALT || '').trim();
  if (!raw || raw.length < minLen || disallowed.has(raw)) {
    return null;
  }
  return raw;
}

export function computeRateLimitBucketKey(
  scope: string,
  rawIdentifier: string,
  salt: string,
  windowMs: number,
  now: number = Date.now(),
): { bucketId: string; windowStartMs: number; expiresAtMs: number } {
  const safeScope = scope.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const windowStartMs = Math.floor(now / windowMs) * windowMs;
  const expiresAtMs = windowStartMs + windowMs * 2;
  const hashedId = hashClientKey(`${safeScope}|${windowStartMs}|${rawIdentifier || 'unknown'}`, salt);
  return {
    bucketId: `${safeScope}_${hashedId}`,
    windowStartMs,
    expiresAtMs,
  };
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

/**
 * Strictly mirrors firestore.rules `isAdmin()`:
 * ONLY a verified bootstrapped Head account or a verified user present in `/admins/{uid}`
 * is authorized to manage official announcements. A `profiles.role` field alone NEVER grants access.
 */
export function isAuthorizedAnnouncementAdmin(
  resolved: {
    isBootstrappedHead: boolean;
    isAdminDoc: boolean;
    profile?: TrustedProfileSnapshot | null;
  },
  emailVerified: boolean,
): boolean {
  if (!emailVerified) return false;
  return Boolean(resolved.isBootstrappedHead || resolved.isAdminDoc);
}

/**
 * Enforces onlinePaymentsEnabled uniformly unless an explicit backend opt-in flag
 * (ALLOW_ADMIN_PAYMENT_TEST=true) permits an authorized administrator to smoke-test checkout.
 */
export function isOnlinePaymentAllowed(
  onlinePaymentsEnabled: boolean,
  isAdmin: boolean,
  allowAdminTestMode: boolean,
): boolean {
  if (onlinePaymentsEnabled) return true;
  return Boolean(isAdmin && allowAdminTestMode);
}

