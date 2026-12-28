const REDACTED_KEYS = new Set([
  'password',
  'secret',
  'keysecret',
  'webhooksecret',
  'authorization',
  'token',
  'idtoken',
  'signature',
  'razorpay_signature',
  'email',
  'phone',
  'contactphone',
  'guardianphone',
  'message',
  'rawbody',
  'apikey',
]);

const SECRET_VALUE_PATTERNS: Array<[RegExp, string]> = [
  [/\bre_[A-Za-z0-9_]{12,}\b/g, 're_[REDACTED]'],
  [/\bwhsec_[A-Za-z0-9+/=]{12,}\b/g, 'whsec_[REDACTED]'],
  [/\bAIza[A-Za-z0-9_-]{20,}\b/g, 'AIza[REDACTED]'],
  [/\bsk-[A-Za-z0-9]{16,}\b/g, 'sk-[REDACTED]'],
  [/([?&]token=)[^&\s"']+/gi, '$1[REDACTED]'],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]'],
];

export function scrubSensitiveText(value: string): string {
  let out = value;
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out.length > 240 ? `${out.slice(0, 240)}…` : out;
}

export function sanitizeLogMeta(input: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const lower = k.toLowerCase();
    if (REDACTED_KEYS.has(lower) || lower.includes('secret') || lower.includes('password') || lower.includes('token') || lower.includes('signature')) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = sanitizeLogMeta(v as Record<string, unknown>);
    } else if (typeof v === 'string') {
      out[k] = scrubSensitiveText(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function logStructured(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta?: Record<string, unknown>,
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? sanitizeLogMeta(meta) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}
