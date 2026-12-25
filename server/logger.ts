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

export function sanitizeLogMeta(input: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const lower = k.toLowerCase();
    if (REDACTED_KEYS.has(lower) || lower.includes('secret') || lower.includes('password') || lower.includes('token') || lower.includes('signature')) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = sanitizeLogMeta(v as Record<string, unknown>);
    } else if (typeof v === 'string' && v.length > 240) {
      out[k] = `${v.slice(0, 240)}…`;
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
