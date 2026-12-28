import crypto from 'node:crypto';
import { safeTimingEqualHex } from './security.ts';

export type AnnouncementType =
  | 'admissions_reopening'
  | 'admissions_open'
  | 'important_update'
  | 'admission_deadline'
  | 'general_announcement';

export type AnnouncementTargetMode = 'all' | 'education_level' | 'selected';

export interface EmailConfigStatus {
  configured: boolean;
  provider: string;
  apiKeyConfigured: boolean;
  fromConfigured: boolean;
  fromName: string;
  webhookConfigured: boolean;
  unsubscribeConfigured: boolean;
  suppressionSaltConfigured: boolean;
  batchSize: number;
  rateLimitPerSec: number;
  publicAppUrl: string;
  warnings: string[];
}

export interface AnnouncementSecretsResult {
  unsubscribeSecret: string | null;
  suppressionSalt: string | null;
  unsubscribeConfigured: boolean;
  suppressionSaltConfigured: boolean;
  warnings: string[];
}

export interface EligibleEnquiryCandidate {
  id: string;
  fullName: string;
  parentName?: string;
  email?: string;
  educationLevel: string;
  consentToContact?: boolean;
  emailConsent?: boolean;
  emailUnsubscribed?: boolean;
  emailSuppressed?: boolean;
}

export interface RecipientTargetFilter {
  targetMode: AnnouncementTargetMode;
  targetLevels?: string[];
  selectedEnquiryIds?: string[];
}

export interface SendEmailResult {
  ok: boolean;
  status: 'accepted' | 'failed';
  providerMessageId?: string;
  statusCode?: number;
  retryable: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export const ANNOUNCEMENT_TYPE_LABELS: Record<AnnouncementType, string> = {
  admissions_reopening: 'Admissions Reopening',
  admissions_open: 'Admissions Open',
  important_update: 'Important Centre Update',
  admission_deadline: 'Admission Deadline',
  general_announcement: 'General Announcement',
};

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/**
 * Strips CR, LF, NUL and control characters to block email header injection.
 */
export function sanitizeHeaderValue(raw: string, maxLen = 180): string {
  return String(raw || '')
    .replace(/[\r\n\0\x01-\x1F\x7F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Escapes untrusted text before interpolating into HTML email markup.
 */
export function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeEmail(raw: string | undefined | null): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmailAddress(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  if (/[\r\n\0]/.test(raw)) return false;
  const trimmed = raw.trim();
  if (trimmed.length < 5 || trimmed.length > 180) return false;
  return EMAIL_REGEX.test(trimmed);
}

export function maskEmail(raw: string | undefined | null): string {
  const email = normalizeEmail(raw);
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visible = local.length <= 2 ? local[0] || '*' : `${local.slice(0, 2)}***`;
  return `${visible}@${domain}`;
}

export function hashEmailForSuppression(email: string, salt: string): string {
  return crypto
    .createHash('sha256')
    .update(`sg_suppress:${salt}:${normalizeEmail(email)}`)
    .digest('hex')
    .slice(0, 48);
}

export function validateSafeHttpUrl(rawUrl: string | undefined | null, fallbackUrl: string): string {
  const candidate = String(rawUrl || '').trim();
  if (!candidate) return fallbackUrl;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.toString();
    }
    return fallbackUrl;
  } catch {
    return fallbackUrl;
  }
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function resolveAnnouncementSecrets(
  env: NodeJS.ProcessEnv = process.env,
  disallowedSalts: string[] = [],
): AnnouncementSecretsResult {
  const isProd = (env.NODE_ENV || '').toLowerCase() === 'production';
  const minLen = isProd ? 32 : 16;
  const disallowed = new Set(disallowedSalts.map((s) => s.trim()).filter(Boolean));

  const rawUnsub = (env.UNSUBSCRIBE_TOKEN_SECRET || '').trim();
  const rawSalt = (env.EMAIL_SUPPRESSION_SALT || '').trim();

  const warnings: string[] = [];
  let unsubscribeSecret: string | null = null;
  let suppressionSalt: string | null = null;

  if (!rawUnsub) {
    warnings.push('UNSUBSCRIBE_TOKEN_SECRET is not configured in backend environment variables.');
  } else if (rawUnsub.length < minLen) {
    warnings.push(`UNSUBSCRIBE_TOKEN_SECRET must be at least ${minLen} characters.`);
  } else if (disallowed.has(rawUnsub)) {
    warnings.push('UNSUBSCRIBE_TOKEN_SECRET must not reuse public identifiers such as the Firebase project ID.');
  } else {
    unsubscribeSecret = rawUnsub;
  }

  if (!rawSalt) {
    warnings.push('EMAIL_SUPPRESSION_SALT is not configured in backend environment variables.');
  } else if (rawSalt.length < minLen) {
    warnings.push(`EMAIL_SUPPRESSION_SALT must be at least ${minLen} characters.`);
  } else if (disallowed.has(rawSalt)) {
    warnings.push('EMAIL_SUPPRESSION_SALT must not use the Firebase project ID or other public identifier.');
  } else {
    suppressionSalt = rawSalt;
  }

  return {
    unsubscribeSecret,
    suppressionSalt,
    unsubscribeConfigured: Boolean(unsubscribeSecret),
    suppressionSaltConfigured: Boolean(suppressionSalt),
    warnings,
  };
}

const STRICT_BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MIN_WHSEC_BYTES_PROD = 24;
const MAX_WHSEC_BYTES_PROD = 64;
const MIN_WHSEC_BYTES_DEV = 16;

export function isValidWebhookSecret(
  rawSecret: string | undefined | null,
  disallowedValues: string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const secret = String(rawSecret || '').trim();
  if (!secret) return false;
  const disallowed = new Set(disallowedValues.map((s) => s.trim()).filter(Boolean));
  if (disallowed.has(secret)) return false;
  const isProd = (env.NODE_ENV || '').toLowerCase() === 'production';
  if (secret.startsWith('whsec_')) {
    const keyPart = secret.slice('whsec_'.length);
    if (!keyPart || !STRICT_BASE64_REGEX.test(keyPart)) return false;
    try {
      const decoded = Buffer.from(keyPart, 'base64');
      if (isProd) {
        return decoded.length >= MIN_WHSEC_BYTES_PROD && decoded.length <= MAX_WHSEC_BYTES_PROD;
      }
      return decoded.length >= MIN_WHSEC_BYTES_DEV;
    } catch {
      return false;
    }
  }
  return secret.length >= (isProd ? 32 : 16);
}

export function getEmailConfigStatus(
  env: NodeJS.ProcessEnv = process.env,
  disallowedSalts: string[] = [],
): EmailConfigStatus {
  const provider = (env.EMAIL_PROVIDER || 'resend').trim().toLowerCase();
  const apiKey = (env.EMAIL_API_KEY || '').trim();
  const fromEmail = (env.EMAIL_FROM_EMAIL || '').trim();
  const fromName = sanitizeHeaderValue(env.EMAIL_FROM_NAME || 'Sri Gayatri Tuition Center', 80) || 'Sri Gayatri Tuition Center';
  const webhookSecret = (env.EMAIL_WEBHOOK_SECRET || '').trim();
  const publicAppUrl = validateSafeHttpUrl(
    env.PUBLIC_APP_URL || env.APP_URL,
    'https://srigayatrilearning.ai.studio',
  ).replace(/\/+$/, '');
  const batchSize = clampInt(env.EMAIL_BATCH_SIZE, 25, 1, 100);
  const rateLimitPerSec = clampInt(env.EMAIL_RATE_LIMIT, 5, 1, 50);

  const apiKeyConfigured = Boolean(apiKey);
  const fromConfigured = isValidEmailAddress(fromEmail);
  const webhookConfigured = isValidWebhookSecret(webhookSecret, disallowedSalts, env);
  const secrets = resolveAnnouncementSecrets(env, disallowedSalts);

  const warnings: string[] = [];
  if (provider !== 'resend') {
    warnings.push(`Unsupported EMAIL_PROVIDER "${provider}". Supported value: resend.`);
  }
  if (!apiKeyConfigured) {
    warnings.push('EMAIL_API_KEY is not configured in backend environment variables.');
  }
  if (!fromConfigured) {
    warnings.push('EMAIL_FROM_EMAIL must be set to a valid verified sender address.');
  }
  if (!webhookConfigured) {
    warnings.push('EMAIL_WEBHOOK_SECRET is required (valid whsec_ signing key or >=32-char secret in production) so delivery, bounce, and complaint webhooks can be verified.');
  }
  warnings.push(...secrets.warnings);

  // Sending is strictly disabled unless API key, verified sender, AND webhook signing secret are all configured.
  const configured =
    provider === 'resend' && apiKeyConfigured && fromConfigured && webhookConfigured;

  return {
    configured,
    provider,
    apiKeyConfigured,
    fromConfigured,
    fromName,
    webhookConfigured,
    unsubscribeConfigured: secrets.unsubscribeConfigured,
    suppressionSaltConfigured: secrets.suppressionSaltConfigured,
    batchSize,
    rateLimitPerSec,
    publicAppUrl,
    warnings,
  };
}

/**
 * Generates an HMAC-SHA256 signed unsubscribe token bound to (enquiryId, email).
 */
export function createUnsubscribeToken(
  enquiryId: string,
  email: string,
  secret: string,
): string {
  const payload = JSON.stringify({
    eid: enquiryId,
    em: normalizeEmail(email),
    v: 1,
  });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string | undefined | null,
  secret: string,
): { valid: boolean; enquiryId?: string; email?: string } {
  if (!token || typeof token !== 'string' || !secret) return { valid: false };
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return { valid: false };
  const encoded = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);
  if (!encoded || !providedSig) return { valid: false };

  const expectedHex = crypto.createHmac('sha256', secret).update(encoded).digest('hex');
  let providedHex = '';
  try {
    providedHex = Buffer.from(providedSig, 'base64url').toString('hex');
  } catch {
    return { valid: false };
  }
  if (!safeTimingEqualHex(expectedHex, providedHex)) {
    return { valid: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      eid?: unknown;
      em?: unknown;
      v?: unknown;
    };
    if (
      parsed.v !== 1 ||
      typeof parsed.eid !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(parsed.eid) ||
      typeof parsed.em !== 'string' ||
      !isValidEmailAddress(parsed.em)
    ) {
      return { valid: false };
    }
    return { valid: true, enquiryId: parsed.eid, email: normalizeEmail(parsed.em) };
  } catch {
    return { valid: false };
  }
}

/**
 * Verifies Resend / Svix webhook signatures strictly against the raw request body.
 * Enforces timestamp tolerance (5 minutes) to reject replay attacks.
 */
export function verifyResendWebhookSignature(
  rawBody: Buffer,
  headers: {
    svixId?: string;
    svixTimestamp?: string;
    svixSignature?: string;
  },
  webhookSecret: string,
  nowMs: number = Date.now(),
  maxSkewSeconds = 300,
): boolean {
  const id = String(headers.svixId || '').trim();
  const timestamp = String(headers.svixTimestamp || '').trim();
  const sigHeader = String(headers.svixSignature || '').trim();
  const normalizedSecret = String(webhookSecret || '').trim();
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || !id || !timestamp || !sigHeader || !normalizedSecret) {
    return false;
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(nowMs / 1000) - tsNum) > maxSkewSeconds) {
    return false;
  }

  const secretBytes = normalizedSecret.startsWith('whsec_')
    ? Buffer.from(normalizedSecret.slice('whsec_'.length), 'base64')
    : Buffer.from(normalizedSecret, 'utf8');
  if (secretBytes.length === 0) return false;

  const signedContent = `${id}.${timestamp}.${rawBody.toString('utf8')}`;
  const expectedHex = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('hex');

  const candidates = sigHeader.split(/\s+/).filter(Boolean);
  for (const part of candidates) {
    const [version, b64Sig] = part.split(',');
    if (version !== 'v1' || !b64Sig) continue;
    try {
      const providedHex = Buffer.from(b64Sig, 'base64').toString('hex');
      if (safeTimingEqualHex(expectedHex, providedHex)) {
        return true;
      }
    } catch {
      // Ignore malformed candidate signature
    }
  }
  return false;
}

export function classifyProviderError(
  statusCode: number | undefined,
  message?: string,
): { retryable: boolean; errorCode: string } {
  if (statusCode === 429) {
    return { retryable: true, errorCode: 'RATE_LIMITED' };
  }
  if (statusCode !== undefined && statusCode >= 500) {
    return { retryable: true, errorCode: `PROVIDER_${statusCode}` };
  }
  if (statusCode === undefined) {
    return { retryable: true, errorCode: 'NETWORK_ERROR' };
  }
  if (statusCode === 401 || statusCode === 403) {
    return { retryable: false, errorCode: 'PROVIDER_AUTH_ERROR' };
  }
  if (statusCode === 422 || statusCode === 400) {
    const lower = String(message || '').toLowerCase();
    if (lower.includes('suppress') || lower.includes('bounce')) {
      return { retryable: false, errorCode: 'RECIPIENT_SUPPRESSED' };
    }
    return { retryable: false, errorCode: 'INVALID_REQUEST' };
  }
  return { retryable: false, errorCode: `PROVIDER_${statusCode}` };
}

/**
 * Authoritative recipient eligibility check executed strictly on the backend.
 */
export function evaluateEnquiryEligibility(
  enquiry: EligibleEnquiryCandidate,
  filter: RecipientTargetFilter,
  suppressedEmailHashes?: Set<string>,
  suppressionSalt = '',
): { eligible: boolean; reason?: string } {
  if (!isValidEmailAddress(enquiry.email)) {
    return { eligible: false, reason: 'missing_or_invalid_email' };
  }
  if (enquiry.emailConsent !== true) {
    return { eligible: false, reason: 'no_email_consent' };
  }
  if (enquiry.emailUnsubscribed === true) {
    return { eligible: false, reason: 'unsubscribed' };
  }
  if (enquiry.emailSuppressed === true) {
    return { eligible: false, reason: 'suppressed' };
  }
  if (suppressedEmailHashes && suppressionSalt) {
    const h = hashEmailForSuppression(enquiry.email!, suppressionSalt);
    if (suppressedEmailHashes.has(h)) {
      return { eligible: false, reason: 'suppressed_list' };
    }
  }

  if (filter.targetMode === 'education_level') {
    const levels = new Set(filter.targetLevels || []);
    if (!levels.has(enquiry.educationLevel)) {
      return { eligible: false, reason: 'education_level_mismatch' };
    }
  } else if (filter.targetMode === 'selected') {
    const selected = new Set(filter.selectedEnquiryIds || []);
    if (!selected.has(enquiry.id)) {
      return { eligible: false, reason: 'not_selected' };
    }
  }

  return { eligible: true };
}

export function buildAnnouncementEmailContent(params: {
  announcementType: AnnouncementType;
  title: string;
  body: string;
  applicationUrl?: string;
  unsubscribeUrl: string;
  publicAppUrl: string;
}): { subject: string; text: string; html: string } {
  const safeSubject = sanitizeHeaderValue(params.title, 180);
  const safeTypeLabel = escapeHtml(ANNOUNCEMENT_TYPE_LABELS[params.announcementType] || 'Official Announcement');
  const safeTitleHtml = escapeHtml(safeSubject);
  const safeAppUrl = params.applicationUrl
    ? validateSafeHttpUrl(params.applicationUrl, `${params.publicAppUrl}/apply`)
    : `${params.publicAppUrl}/apply`;
  const safeUnsubUrl = validateSafeHttpUrl(params.unsubscribeUrl, `${params.publicAppUrl}/unsubscribe`);

  const normalizedBody = String(params.body || '')
    .replace(/\r\n/g, '\n')
    .replace(/\[Application Link\]/g, safeAppUrl)
    .trim();

  const text = [
    normalizedBody,
    '',
    `Official application page: ${safeAppUrl}`,
    '',
    '---',
    'You are receiving this email because you registered interest and consented to official reopening/admission emails from Sri Gayatri Tuition Center.',
    'Note: Registering interest does not guarantee admission or reserve a seat.',
    `Unsubscribe from announcements (your enquiry history will be kept): ${safeUnsubUrl}`,
  ].join('\n');

  const bodyParagraphsHtml = normalizedBody
    .split(/\n{2,}/)
    .map((p) => {
      const escaped = escapeHtml(p).replace(/\n/g, '<br />');
      return `<p style="margin:0 0 14px 0;color:#334155;font-size:15px;line-height:1.6;">${escaped}</p>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F8FAFC;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="background-color:#0B1F3A;padding:24px 28px;border-bottom:3px solid #C8A24A;">
                <p style="margin:0;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:#C8A24A;font-weight:600;">${safeTypeLabel}</p>
                <h1 style="margin:8px 0 0 0;font-size:20px;line-height:1.35;color:#FFFFFF;font-weight:600;">Sri Gayatri Tuition Center</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h2 style="margin:0 0 16px 0;font-size:18px;line-height:1.4;color:#0B1F3A;">${safeTitleHtml}</h2>
                ${bodyParagraphsHtml}
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin:22px 0 12px 0;">
                  <tr>
                    <td style="background-color:#0B1F3A;border-radius:8px;">
                      <a href="${escapeHtml(safeAppUrl)}" style="display:inline-block;padding:12px 22px;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;">Open Official Application Page</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:8px 0 0 0;font-size:12px;color:#64748B;">Direct link: <a href="${escapeHtml(safeAppUrl)}" style="color:#1D4ED8;word-break:break-all;">${escapeHtml(safeAppUrl)}</a></p>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F1F5F9;padding:18px 28px;border-top:1px solid #E2E8F0;">
                <p style="margin:0 0 8px 0;font-size:12px;color:#475569;line-height:1.5;">You are receiving this official email because you registered interest and consented to reopening and admission updates from Sri Gayatri Tuition Center.</p>
                <p style="margin:0 0 8px 0;font-size:12px;color:#475569;line-height:1.5;">Registering interest does not guarantee admission or reserve a seat. All applications are reviewed by the Tuition Center Head.</p>
                <p style="margin:0;font-size:12px;color:#64748B;">Do not want these announcements? <a href="${escapeHtml(safeUnsubUrl)}" style="color:#0B1F3A;text-decoration:underline;">Unsubscribe here</a>. Unsubscribing will not delete your enquiry or admission history.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject: safeSubject, text, html };
}

export function buildEnquiryAckEmailContent(params: {
  studentName: string;
  enquiryCode: string;
  unsubscribeUrl: string;
  publicAppUrl: string;
}): { subject: string; text: string; html: string } {
  const safeStudent = sanitizeHeaderValue(params.studentName, 120);
  const safeCode = sanitizeHeaderValue(params.enquiryCode, 40);
  const safeUnsubUrl = validateSafeHttpUrl(params.unsubscribeUrl, `${params.publicAppUrl}/unsubscribe`);

  const subject = 'Interest Registration Received – Sri Gayatri Tuition Center';
  const text = [
    'Dear Parent/Guardian,',
    '',
    `Thank you for registering interest for ${safeStudent} with Sri Gayatri Tuition Center.`,
    `Your reference code is: ${safeCode}`,
    '',
    'Please note that Sri Gayatri Tuition Center is currently closed unless officially updated on our website. Registering interest does not create an account, collect any fee, or confirm admission.',
    '',
    'Because you opted in to email updates, we will notify you if reopening is officially announced.',
    `To stop receiving announcement emails at any time: ${safeUnsubUrl}`,
    '',
    'Regards,',
    'Sri Gayatri Tuition Center',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F8FAFC;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="background-color:#0B1F3A;padding:22px 28px;border-bottom:3px solid #C8A24A;">
                <h1 style="margin:0;font-size:19px;color:#FFFFFF;font-weight:600;">Sri Gayatri Tuition Center</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 28px;font-size:15px;line-height:1.6;color:#334155;">
                <p style="margin:0 0 12px 0;">Dear Parent/Guardian,</p>
                <p style="margin:0 0 12px 0;">Thank you for registering interest for <strong>${escapeHtml(safeStudent)}</strong>. Your reference code is:</p>
                <p style="margin:0 0 16px 0;display:inline-block;padding:8px 14px;background:#F1F5F9;border:1px solid #CBD5E1;border-radius:6px;font-family:monospace;font-weight:600;color:#0B1F3A;">${escapeHtml(safeCode)}</p>
                <p style="margin:0 0 12px 0;">Please note that registering interest does not create a login account, collect any payment, or reserve a seat. We will notify you by email only if reopening is officially announced.</p>
                <p style="margin:18px 0 0 0;">Regards,<br />Sri Gayatri Tuition Center</p>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F1F5F9;padding:16px 28px;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B;">
                You can <a href="${escapeHtml(safeUnsubUrl)}" style="color:#0B1F3A;text-decoration:underline;">unsubscribe from announcement emails</a> at any time without removing your enquiry record.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export const DEFAULT_RESEND_TIMEOUT_MS = 15_000;

export async function sendEmailWithResend(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl?: string;
  idempotencyKey: string;
  tags?: Array<{ name: string; value: string }>;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  disallowedSalts?: string[];
}): Promise<SendEmailResult> {
  const env = params.env ?? process.env;
  const cfg = getEmailConfigStatus(env, params.disallowedSalts);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 'failed',
      retryable: false,
      errorCode: 'EMAIL_NOT_CONFIGURED',
      errorMessage:
        'Transactional email sending is disabled until EMAIL_API_KEY, EMAIL_FROM_EMAIL, and EMAIL_WEBHOOK_SECRET are configured on the backend.',
    };
  }
  if (!isValidEmailAddress(params.to)) {
    return {
      ok: false,
      status: 'failed',
      retryable: false,
      errorCode: 'INVALID_RECIPIENT',
      errorMessage: 'Recipient email address is invalid.',
    };
  }

  const apiKey = (env.EMAIL_API_KEY || '').trim();
  const fromEmail = (env.EMAIL_FROM_EMAIL || '').trim();
  const from = `${sanitizeHeaderValue(cfg.fromName, 80)} <${sanitizeHeaderValue(fromEmail, 180)}>`;
  const headers: Record<string, string> = {};
  if (params.unsubscribeUrl) {
    const safeUnsub = validateSafeHttpUrl(params.unsubscribeUrl, `${cfg.publicAppUrl}/unsubscribe`);
    headers['List-Unsubscribe'] = `<${safeUnsub}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const timeoutMs = Math.max(100, Math.min(60_000, Math.floor(params.timeoutMs ?? DEFAULT_RESEND_TIMEOUT_MS)));
  const signal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  try {
    const resp = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': sanitizeHeaderValue(params.idempotencyKey, 200),
      },
      body: JSON.stringify({
        from,
        to: [normalizeEmail(params.to)],
        subject: sanitizeHeaderValue(params.subject, 180),
        html: params.html,
        text: params.text,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        ...(params.tags && params.tags.length > 0 ? { tags: params.tags.slice(0, 6) } : {}),
      }),
      ...(signal ? { signal } : {}),
    });

    const bodyText = await resp.text().catch(() => '');
    let parsed: { id?: string; message?: string; name?: string } = {};
    try {
      parsed = bodyText ? (JSON.parse(bodyText) as { id?: string; message?: string; name?: string }) : {};
    } catch {
      parsed = {};
    }

    if (resp.ok && typeof parsed.id === 'string' && parsed.id.length > 0) {
      // Provider accepted the request — NOT yet confirmed delivered until webhook fires!
      return {
        ok: true,
        status: 'accepted',
        providerMessageId: parsed.id,
        statusCode: resp.status,
        retryable: false,
      };
    }

    const msg = sanitizeHeaderValue(parsed.message || parsed.name || `Provider returned HTTP ${resp.status}`, 240);
    const classified = classifyProviderError(resp.status, msg);
    return {
      ok: false,
      status: 'failed',
      statusCode: resp.status,
      retryable: classified.retryable,
      errorCode: classified.errorCode,
      errorMessage: msg,
    };
  } catch (err) {
    const errName = err instanceof Error ? err.name : '';
    if (errName === 'TimeoutError' || errName === 'AbortError') {
      return {
        ok: false,
        status: 'failed',
        retryable: false,
        errorCode: 'PROVIDER_TIMEOUT',
        errorMessage: 'Email provider request timed out; outcome is uncertain and was not auto-retried to avoid duplicate sends.',
      };
    }
    const msg = sanitizeHeaderValue(err instanceof Error ? err.message : 'Network error', 240);
    return {
      ok: false,
      status: 'failed',
      retryable: true,
      errorCode: 'NETWORK_ERROR',
      errorMessage: msg,
    };
  }
}

export async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildAnnouncementIdempotencyKey(
  announcementId: string,
  enquiryId: string,
  attemptNumber = 1,
): string {
  const safeAnn = announcementId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const safeEnq = enquiryId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return `sg_ann_${safeAnn}_${safeEnq}_a${Math.max(1, Math.floor(attemptNumber))}`;
}
