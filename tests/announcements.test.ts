import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  buildAnnouncementEmailContent,
  buildAnnouncementIdempotencyKey,
  buildEnquiryAckEmailContent,
  classifyProviderError,
  createUnsubscribeToken,
  escapeHtml,
  evaluateEnquiryEligibility,
  getEmailConfigStatus,
  hashEmailForSuppression,
  isValidEmailAddress,
  isValidWebhookSecret,
  maskEmail,
  resolveAnnouncementSecrets,
  sanitizeHeaderValue,
  sendEmailWithResend,
  validateSafeHttpUrl,
  verifyResendWebhookSignature,
  verifyUnsubscribeToken,
  type EligibleEnquiryCandidate,
} from '../server/emailService.ts';
import {
  applyUnsubscribeRecordWithDb,
  assertValidStoreSecrets,
  computeEligiblePreviewWithDb,
  createAnnouncementDraft,
  dispatchAnnouncementSendWithDb,
  isDeliveryWebhookTransitionAllowed,
  listAnnouncementDeliveriesWithDb,
  readUnsubscribeStatusWithDb,
  recordEmailWebhookEventWithDb,
  recoverAbandonedAnnouncementLockWithDb,
  retryFailedAnnouncementDeliveriesWithDb,
} from '../server/announcementStore.ts';
import { isAuthorizedAnnouncementAdmin } from '../server/security.ts';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';

function readText(relPath: string): string {
  return fs.readFileSync(relPath, 'utf8');
}

describe('Email validation, header injection & HTML escaping', () => {
  it('validates real email formats and rejects malformed or CRLF-injected values', () => {
    assert.equal(isValidEmailAddress('parent@example.com'), true);
    assert.equal(isValidEmailAddress('family.name+tag@sub.domain.org'), true);
    assert.equal(isValidEmailAddress(''), false);
    assert.equal(isValidEmailAddress('not-an-email'), false);
    assert.equal(isValidEmailAddress('a@b'), false);
    assert.equal(isValidEmailAddress('parent@example.com\r\nBcc:evil@x.com'), false);
    assert.equal(isValidEmailAddress('parent@example.com\0'), false);
  });

  it('strips CR/LF/control characters from header values and escapes HTML in email bodies', () => {
    assert.equal(sanitizeHeaderValue('Hello\r\nBcc: evil@test.com\nWorld'), 'Hello Bcc: evil@test.com World');
    const escaped = escapeHtml('<script>alert("x")</script> & \'test\'');
    assert.equal(escaped.includes('<script>'), false);
    assert.equal(escaped.includes('&lt;script&gt;'), true);
    assert.equal(escaped.includes('&amp;'), true);
    assert.equal(escaped.includes('&#39;'), true);
  });

  it('restricts announcement links to safe https (or localhost http) URLs', () => {
    const fallback = 'https://srigayatrilearning.ai.studio/apply';
    assert.equal(validateSafeHttpUrl('https://srigayatrilearning.ai.studio/apply', fallback), fallback);
    assert.equal(validateSafeHttpUrl('javascript:alert(1)', fallback), fallback);
    assert.equal(validateSafeHttpUrl('data:text/html,hi', fallback), fallback);
    assert.equal(validateSafeHttpUrl('http://insecure.example.com/apply', fallback), fallback);
    assert.equal(validateSafeHttpUrl('http://localhost:3000/apply', fallback), 'http://localhost:3000/apply');
  });

  it('builds escaped announcement and enquiry acknowledgement emails with unsubscribe links', () => {
    const content = buildAnnouncementEmailContent({
      announcementType: 'admissions_reopening',
      title: 'Admissions Open <script>alert(1)</script>\r\nBcc:x@y.com',
      body: 'Dear Parent,\n\nVisit [Application Link] for <b>details</b>.',
      applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
      unsubscribeUrl: 'https://srigayatrilearning.ai.studio/unsubscribe?token=abc.def',
      publicAppUrl: 'https://srigayatrilearning.ai.studio',
    });
    assert.equal(content.subject.includes('\r'), false);
    assert.equal(content.subject.includes('\n'), false);
    assert.equal(content.html.includes('<script>'), false);
    assert.equal(content.html.includes('&lt;script&gt;'), true);
    assert.equal(content.html.includes('<b>details</b>'), false);
    assert.equal(content.html.includes('https://srigayatrilearning.ai.studio/apply'), true);
    assert.equal(content.html.includes('https://srigayatrilearning.ai.studio/unsubscribe?token=abc.def'), true);
    assert.equal(content.text.includes('Unsubscribe from announcements'), true);

    const ack = buildEnquiryAckEmailContent({
      studentName: 'Aarav <img>',
      enquiryCode: 'SGT-ENQ-2026-12345',
      unsubscribeUrl: 'https://srigayatrilearning.ai.studio/unsubscribe?token=xyz',
      publicAppUrl: 'https://srigayatrilearning.ai.studio',
    });
    assert.equal(ack.html.includes('<img>'), false);
    assert.equal(ack.html.includes('SGT-ENQ-2026-12345'), true);
  });

  it('masks email addresses safely for UI logs and preview', () => {
    assert.equal(maskEmail('parent@example.com'), 'pa***@example.com');
    assert.equal(maskEmail('a@example.com'), 'a@example.com');
    assert.equal(maskEmail('invalid'), '***');
  });
});

describe('Recipient eligibility & suppression rules', () => {
  const salt = 'test-suppression-salt';
  const baseCandidates: EligibleEnquiryCandidate[] = [
    {
      id: 'enq_eligible_school',
      fullName: 'Student A',
      email: 'a@example.com',
      educationLevel: 'school',
      emailConsent: true,
      emailUnsubscribed: false,
      emailSuppressed: false,
    },
    {
      id: 'enq_no_consent',
      fullName: 'Student B',
      email: 'b@example.com',
      educationLevel: 'school',
      emailConsent: false,
    },
    {
      id: 'enq_no_email',
      fullName: 'Student C',
      email: '',
      educationLevel: 'primary',
      emailConsent: true,
    },
    {
      id: 'enq_unsubscribed',
      fullName: 'Student D',
      email: 'd@example.com',
      educationLevel: 'kindergarten',
      emailConsent: true,
      emailUnsubscribed: true,
    },
    {
      id: 'enq_suppressed_flag',
      fullName: 'Student E',
      email: 'e@example.com',
      educationLevel: 'intermediate',
      emailConsent: true,
      emailSuppressed: true,
    },
    {
      id: 'enq_suppressed_list',
      fullName: 'Student F',
      email: 'f@example.com',
      educationLevel: 'undergraduate',
      emailConsent: true,
    },
  ];
  const suppressionSet = new Set([hashEmailForSuppression('f@example.com', salt)]);

  it('includes only valid, consented, non-unsubscribed, non-suppressed recipients', () => {
    const allowed = baseCandidates.filter(
      (c) => evaluateEnquiryEligibility(c, { targetMode: 'all' }, suppressionSet, salt).eligible,
    );
    assert.deepEqual(allowed.map((c) => c.id), ['enq_eligible_school']);
  });

  it('reports exact exclusion reasons for ineligible records', () => {
    assert.equal(evaluateEnquiryEligibility(baseCandidates[1], { targetMode: 'all' }, suppressionSet, salt).reason, 'no_email_consent');
    assert.equal(evaluateEnquiryEligibility(baseCandidates[2], { targetMode: 'all' }, suppressionSet, salt).reason, 'missing_or_invalid_email');
    assert.equal(evaluateEnquiryEligibility(baseCandidates[3], { targetMode: 'all' }, suppressionSet, salt).reason, 'unsubscribed');
    assert.equal(evaluateEnquiryEligibility(baseCandidates[4], { targetMode: 'all' }, suppressionSet, salt).reason, 'suppressed');
    assert.equal(evaluateEnquiryEligibility(baseCandidates[5], { targetMode: 'all' }, suppressionSet, salt).reason, 'suppressed_list');
  });

  it('filters eligible recipients accurately by education level and explicit selection', () => {
    const primaryHit = evaluateEnquiryEligibility(
      baseCandidates[0],
      { targetMode: 'education_level', targetLevels: ['primary'] },
      suppressionSet,
      salt,
    );
    assert.equal(primaryHit.eligible, false);
    assert.equal(primaryHit.reason, 'education_level_mismatch');

    const schoolHit = evaluateEnquiryEligibility(
      baseCandidates[0],
      { targetMode: 'education_level', targetLevels: ['school', 'intermediate'] },
      suppressionSet,
      salt,
    );
    assert.equal(schoolHit.eligible, true);

    const selectedMiss = evaluateEnquiryEligibility(
      baseCandidates[0],
      { targetMode: 'selected', selectedEnquiryIds: ['other_id'] },
      suppressionSet,
      salt,
    );
    assert.equal(selectedMiss.eligible, false);
    assert.equal(selectedMiss.reason, 'not_selected');
  });
});

describe('HMAC unsubscribe tokens & Resend/Svix webhook verification', () => {
  const secret = 'test_unsub_secret_12345';

  it('creates and verifies signed unsubscribe tokens and rejects tampered payloads', () => {
    const token = createUnsubscribeToken('enq_abc_1', 'Parent@Example.com', secret);
    const ok = verifyUnsubscribeToken(token, secret);
    assert.equal(ok.valid, true);
    assert.equal(ok.enquiryId, 'enq_abc_1');
    assert.equal(ok.email, 'parent@example.com');

    assert.equal(verifyUnsubscribeToken(token, 'wrong_secret').valid, false);
    assert.equal(verifyUnsubscribeToken(`${token}x`, secret).valid, false);
    assert.equal(verifyUnsubscribeToken('invalid-token', secret).valid, false);

    const [encoded, sig] = token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ eid: 'enq_other', em: 'victim@example.com', v: 1 }), 'utf8').toString('base64url');
    assert.equal(verifyUnsubscribeToken(`${forgedPayload}.${sig}`, secret).valid, false);
    assert.ok(encoded.length > 0);
  });

  it('verifies valid Svix webhook signatures and blocks tampering or stale replays', () => {
    const rawKey = Buffer.from('super-secret-webhook-bytes-32len');
    const whsec = `whsec_${rawKey.toString('base64')}`;
    const body = Buffer.from(JSON.stringify({ type: 'email.delivered', data: { email_id: 'msg_123' } }), 'utf8');
    const nowSec = Math.floor(Date.now() / 1000);
    const id = 'svix_msg_001';
    const ts = String(nowSec);
    const sigB64 = crypto
      .createHmac('sha256', rawKey)
      .update(`${id}.${ts}.${body.toString('utf8')}`)
      .digest('base64');

    assert.equal(
      verifyResendWebhookSignature(body, { svixId: id, svixTimestamp: ts, svixSignature: `v1,${sigB64}` }, whsec, nowSec * 1000),
      true,
    );
    // Tampered body rejected
    assert.equal(
      verifyResendWebhookSignature(
        Buffer.from(JSON.stringify({ type: 'email.bounced', data: { email_id: 'msg_123' } }), 'utf8'),
        { svixId: id, svixTimestamp: ts, svixSignature: `v1,${sigB64}` },
        whsec,
        nowSec * 1000,
      ),
      false,
    );
    // Stale replay (>5 min old) rejected
    assert.equal(
      verifyResendWebhookSignature(body, { svixId: id, svixTimestamp: ts, svixSignature: `v1,${sigB64}` }, whsec, (nowSec + 600) * 1000),
      false,
    );
  });
});

describe('Resend provider client, idempotency & error handling', () => {
  it('fails closed with explicit warnings when provider env vars are missing', async () => {
    const status = getEmailConfigStatus({});
    assert.equal(status.configured, false);
    assert.equal(status.webhookConfigured, false);
    assert.ok(status.warnings.length >= 2);

    const res = await sendEmailWithResend({
      to: 'parent@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'key_1',
      env: {},
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'EMAIL_NOT_CONFIGURED');
    assert.equal(res.retryable, false);
  });

  it('marks HTTP 200 provider response as accepted (never delivered before webhook) and sends RFC 8058 headers', async () => {
    let capturedHeaders: Record<string, string> = {};
    const mockFetch: typeof fetch = async (_url, init) => {
      capturedHeaders = (init?.headers || {}) as Record<string, string>;
      return new Response(JSON.stringify({ id: 'resend_msg_42' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const res = await sendEmailWithResend({
      to: 'parent@example.com',
      subject: 'Reopening',
      html: '<p>Open</p>',
      text: 'Open',
      unsubscribeUrl: 'https://srigayatrilearning.ai.studio/unsubscribe?token=t.s',
      idempotencyKey: buildAnnouncementIdempotencyKey('ann1', 'enq1', 1),
      fetchImpl: mockFetch,
      env: {
        EMAIL_PROVIDER: 'resend',
        EMAIL_API_KEY: 're_test_key',
        EMAIL_FROM_EMAIL: 'noreply@example.com',
        EMAIL_FROM_NAME: 'Sri Gayatri Tuition Center',
        EMAIL_WEBHOOK_SECRET: `whsec_${Buffer.from('test-webhook-secret-key-24b').toString('base64')}`,
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'accepted');
    assert.equal(res.providerMessageId, 'resend_msg_42');
    assert.equal(capturedHeaders['Idempotency-Key'], 'sg_ann_ann1_enq1_a1');
    assert.notEqual(
      buildAnnouncementIdempotencyKey('ann1', 'enq1', 1),
      buildAnnouncementIdempotencyKey('ann1', 'enq1', 2),
    );
  });

  it('classifies transient vs permanent provider errors accurately', () => {
    assert.equal(classifyProviderError(429).retryable, true);
    assert.equal(classifyProviderError(503).retryable, true);
    assert.equal(classifyProviderError(undefined).retryable, true);
    assert.equal(classifyProviderError(401).retryable, false);
    assert.equal(classifyProviderError(422, 'recipient suppressed').errorCode, 'RECIPIENT_SUPPRESSED');
    assert.equal(classifyProviderError(422, 'recipient suppressed').retryable, false);
  });
});

describe('Security & architectural invariants for announcements', () => {
  it('registers /api/webhooks/email raw body parser BEFORE express.json()', () => {
    const serverSrc = readText('server.ts');
    const webhookIdx = serverSrc.indexOf("'/api/webhooks/email'");
    const jsonIdx = serverSrc.indexOf('app.use(express.json');
    assert.ok(webhookIdx > 0, 'Email webhook route must exist');
    assert.ok(jsonIdx > webhookIdx, 'Email webhook must be mounted before express.json()');
    assert.ok(serverSrc.includes('requireHeadOrAdmin'), 'Head/Admin guard must protect announcement endpoints');
  });

  it('locks announcements, delivery ledgers, and suppression list in firestore.rules', () => {
    const rules = readText('firestore.rules');
    assert.ok(rules.includes('match /announcements/{announcementId}'));
    assert.ok(rules.includes('match /announcementDeliveries/{deliveryId}'));
    assert.ok(rules.includes('match /emailSuppressionList/{emailHash}'));
    assert.ok(rules.includes("'emailConsent'"));
    assert.ok(rules.includes("'emailUnsubscribed'"));
    assert.ok(rules.includes("'emailSuppressed'"));
  });

  it('uses no dangerouslySetInnerHTML and never auto-sends emails when admissionStatus flips to open', () => {
    const annTab = readText('src/components/head/HeadAnnouncementsTab.tsx');
    const admTab = readText('src/components/head/HeadAdmissionsTab.tsx');
    const enqPage = readText('src/pages/EnquiryPage.tsx');
    assert.equal(annTab.includes('dangerouslySetInnerHTML'), false);
    assert.equal(admTab.includes('/api/announcements/'), false, 'Admission status toggle must never auto-dispatch bulk emails');
    assert.ok(admTab.includes('Open Official Announcements'));
    assert.ok(admTab.includes('Send Later'));
    assert.ok(enqPage.includes('emailConsent'));
    assert.ok(annTab.includes('confirmed: true'));
  });
});

// ---------------------------------------------------------------------------
// Minimal transactional in-memory Firestore mock for concurrency & pagination tests
// ---------------------------------------------------------------------------
function createInMemoryFirestore(seed: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>();
  for (const [k, v] of Object.entries(seed)) {
    store.set(k, structuredClone(v));
  }
  let txLock = Promise.resolve();
  let autoId = 0;

  function applyPatch(target: Record<string, unknown>, patch: Record<string, unknown>) {
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && value.constructor?.name === 'DeleteTransform') {
        delete target[key];
      } else {
        target[key] = structuredClone(value);
      }
    }
  }

  function docRef(path: string) {
    const id = path.split('/').pop() || '';
    return {
      id,
      path,
      async get() {
        const val = store.get(path);
        return { id, exists: val !== undefined, ref: docRef(path), data: () => (val ? structuredClone(val) : undefined) };
      },
      async set(data: Record<string, unknown>) {
        store.set(path, structuredClone(data));
      },
      async update(patch: Record<string, unknown>) {
        const existing = store.get(path);
        if (!existing) throw new Error(`Document not found: ${path}`);
        applyPatch(existing, patch);
      },
    };
  }

  function makeQuery(
    col: string,
    filters: Array<{ field: string; value: unknown }> = [],
    orderByDocId = false,
    afterId: string | null = null,
    limitVal: number | null = null,
  ) {
    const prefix = `${col}/`;
    const queryObj = {
      where(field: string, _op: string, value: unknown) {
        return makeQuery(col, [...filters, { field, value }], orderByDocId, afterId, limitVal);
      },
      orderBy(field: unknown) {
        return makeQuery(col, filters, field === FieldPath.documentId() || field === '__name__', afterId, limitVal);
      },
      startAfter(cursorId: string) {
        return makeQuery(col, filters, orderByDocId, cursorId, limitVal);
      },
      limit(n: number) {
        return makeQuery(col, filters, orderByDocId, afterId, n);
      },
      async get() {
        let entries = Array.from(store.entries())
          .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
          .map(([k, v]) => ({ id: k.slice(prefix.length), path: k, data: v }));

        for (const f of filters) {
          entries = entries.filter((e) => e.data[f.field] === f.value);
        }
        if (orderByDocId) {
          entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        }
        if (afterId !== null) {
          entries = entries.filter((e) => e.id > afterId);
        }
        if (limitVal !== null) {
          entries = entries.slice(0, limitVal);
        }

        const docs = entries.map((e) => ({
          id: e.id,
          exists: true,
          ref: docRef(e.path),
          data: () => structuredClone(e.data),
        }));
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
    return queryObj;
  }

  const db = {
    store,
    doc: (p: string) => docRef(p),
    collection: (name: string) => ({
      doc: (id?: string) => docRef(`${name}/${id || `auto_${++autoId}`}`),
      async add(data: Record<string, unknown>) {
        const ref = docRef(`${name}/auto_${++autoId}`);
        await ref.set(data);
        return ref;
      },
      where: (field: string, op: string, value: unknown) => makeQuery(name, [{ field, value }]),
      orderBy: (field: unknown) => makeQuery(name, [], field === FieldPath.documentId() || field === '__name__'),
      limit: (n: number) => makeQuery(name, [], false, null, n),
      async get() {
        return makeQuery(name).get();
      },
    }),
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: { path: string }, data: Record<string, unknown>) {
          ops.push(() => store.set(ref.path, structuredClone(data)));
        },
        update(ref: { path: string }, patch: Record<string, unknown>) {
          ops.push(() => {
            const existing = store.get(ref.path);
            if (!existing) throw new Error(`Document not found: ${ref.path}`);
            applyPatch(existing, patch);
          });
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const run = txLock.then(async () => {
        const pendingWrites: Array<() => void> = [];
        const tx = {
          async get(target: { get: () => Promise<unknown> }) {
            // Yield microtask to simulate concurrent contention between callers
            await Promise.resolve();
            return target.get();
          },
          set(ref: { path: string }, data: Record<string, unknown>) {
            pendingWrites.push(() => store.set(ref.path, structuredClone(data)));
          },
          update(ref: { path: string }, patch: Record<string, unknown>) {
            pendingWrites.push(() => {
              const existing = store.get(ref.path);
              if (!existing) throw new Error(`Document not found: ${ref.path}`);
              applyPatch(existing, patch);
            });
          },
        };
        const result = await fn(tx);
        for (const w of pendingWrites) w();
        return result;
      });
      txLock = run.then(() => undefined, () => undefined);
      return run;
    },
  };

  return db as unknown as Firestore & { store: Map<string, Record<string, unknown>> };
}

describe('Hardening: mandatory webhook secret & persistent secrets', () => {
  it('disables email sending when EMAIL_WEBHOOK_SECRET is missing', async () => {
    const partialEnv = {
      EMAIL_PROVIDER: 'resend',
      EMAIL_API_KEY: 're_test_key',
      EMAIL_FROM_EMAIL: 'noreply@example.com',
      // EMAIL_WEBHOOK_SECRET intentionally missing
    };
    const cfg = getEmailConfigStatus(partialEnv);
    assert.equal(cfg.configured, false);
    assert.equal(cfg.apiKeyConfigured, true);
    assert.equal(cfg.fromConfigured, true);
    assert.equal(cfg.webhookConfigured, false);
    assert.ok(cfg.warnings.some((w) => w.includes('EMAIL_WEBHOOK_SECRET')));

    const sendRes = await sendEmailWithResend({
      to: 'parent@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'key_missing_wh',
      env: partialEnv,
    });
    assert.equal(sendRes.ok, false);
    assert.equal(sendRes.errorCode, 'EMAIL_NOT_CONFIGURED');
    assert.ok(sendRes.errorMessage?.includes('EMAIL_WEBHOOK_SECRET'));
  });

  it('fails closed when UNSUBSCRIBE_TOKEN_SECRET or EMAIL_SUPPRESSION_SALT are missing, short, or reuse projectId', () => {
    const projectId = 'fundamental-effort-rm2sj';
    const empty = resolveAnnouncementSecrets({ NODE_ENV: 'production' }, [projectId]);
    assert.equal(empty.unsubscribeSecret, null);
    assert.equal(empty.suppressionSalt, null);
    assert.equal(empty.unsubscribeConfigured, false);
    assert.equal(empty.suppressionSaltConfigured, false);

    const short = resolveAnnouncementSecrets(
      {
        NODE_ENV: 'production',
        UNSUBSCRIBE_TOKEN_SECRET: 'too_short_secret_12345',
        EMAIL_SUPPRESSION_SALT: 'short_salt_123456',
      },
      [projectId],
    );
    assert.equal(short.unsubscribeSecret, null);
    assert.equal(short.suppressionSalt, null);

    const reusedProject = resolveAnnouncementSecrets(
      {
        NODE_ENV: 'development',
        UNSUBSCRIBE_TOKEN_SECRET: projectId,
        EMAIL_SUPPRESSION_SALT: projectId,
      },
      [projectId],
    );
    assert.equal(reusedProject.unsubscribeSecret, null);
    assert.equal(reusedProject.suppressionSalt, null);

    const valid = resolveAnnouncementSecrets(
      {
        NODE_ENV: 'production',
        UNSUBSCRIBE_TOKEN_SECRET: 'u'.repeat(40),
        EMAIL_SUPPRESSION_SALT: 's'.repeat(40),
      },
      [projectId],
    );
    assert.equal(valid.unsubscribeConfigured, true);
    assert.equal(valid.suppressionSaltConfigured, true);
    assert.equal(valid.warnings.length, 0);
  });

  it('contains no ephemeral random or projectId fallbacks for announcement secrets in server.ts', () => {
    const serverSrc = readText('server.ts');
    assert.equal(serverSrc.includes('crypto.randomBytes'), false);
    assert.equal(serverSrc.includes('const SUPPRESSION_SALT'), false);
    assert.equal(serverSrc.includes('const UNSUBSCRIBE_SECRET'), false);
    assert.ok(serverSrc.includes('resolveAnnouncementSecrets(process.env, DISALLOWED_SECRET_VALUES)'));
    assert.ok(serverSrc.includes('isAuthorizedAnnouncementAdmin(resolved, user.emailVerified)'));
    assert.ok(serverSrc.includes("'/api/announcements/:id/recover'"));
  });
});

describe('Hardening: Head/Admin authorization alignment', () => {
  it('allows only verified bootstrap Head or verified admins/{uid} docs, ignoring profiles.role', () => {
    assert.equal(
      isAuthorizedAnnouncementAdmin({ isBootstrappedHead: true, isAdminDoc: false }, true),
      true,
    );
    assert.equal(
      isAuthorizedAnnouncementAdmin({ isBootstrappedHead: false, isAdminDoc: true }, true),
      true,
    );
    // Unverified email always denied
    assert.equal(
      isAuthorizedAnnouncementAdmin({ isBootstrappedHead: true, isAdminDoc: true }, false),
      false,
    );
    assert.equal(
      isAuthorizedAnnouncementAdmin({ isBootstrappedHead: false, isAdminDoc: true }, false),
      false,
    );
    // Regular roles or spoofed profiles.role without admins/{uid} doc denied
    assert.equal(
      isAuthorizedAnnouncementAdmin(
        { isBootstrappedHead: false, isAdminDoc: false, profile: { role: 'head', status: 'approved' } },
        true,
      ),
      false,
    );
    assert.equal(
      isAuthorizedAnnouncementAdmin(
        { isBootstrappedHead: false, isAdminDoc: false, profile: { role: 'admin', status: 'approved' } },
        true,
      ),
      false,
    );
    assert.equal(
      isAuthorizedAnnouncementAdmin(
        { isBootstrappedHead: false, isAdminDoc: false, profile: { role: 'teacher', status: 'approved' } },
        true,
      ),
      false,
    );
    assert.equal(
      isAuthorizedAnnouncementAdmin(
        { isBootstrappedHead: false, isAdminDoc: false, profile: { role: 'student', status: 'approved' } },
        true,
      ),
      false,
    );
    assert.equal(
      isAuthorizedAnnouncementAdmin(
        { isBootstrappedHead: false, isAdminDoc: false, profile: { role: 'parent', status: 'approved' } },
        true,
      ),
      false,
    );
    assert.equal(
      isAuthorizedAnnouncementAdmin(
        { isBootstrappedHead: false, isAdminDoc: false, profile: { role: 'pending', status: 'pending' } },
        true,
      ),
      false,
    );
  });
});

describe('Hardening: transactional concurrent webhook deduplication', () => {
  it('processes concurrent duplicate webhook deliveries strictly once', async () => {
    const salt = 's'.repeat(32);
    const db = createInMemoryFirestore({
      'announcements/ann_1': { status: 'completed', eligibleCount: 1 },
      'enquiries/enq_1': { email: 'bounce@example.com', emailConsent: true, emailSuppressed: false },
      'announcementDeliveries/ann_1_enq_1': {
        announcementId: 'ann_1',
        enquiryId: 'enq_1',
        providerMessageId: 'resend_bounce_1',
        recipientEmailHash: hashEmailForSuppression('bounce@example.com', salt),
        status: 'accepted',
        attempts: 1,
      },
    });

    const payload = {
      eventId: 'svix_dup_evt_001',
      eventType: 'email.bounced',
      providerMessageId: 'resend_bounce_1',
      recipientEmail: 'bounce@example.com',
      suppressionSalt: salt,
    };

    const [r1, r2, r3] = await Promise.all([
      recordEmailWebhookEventWithDb(db, payload),
      recordEmailWebhookEventWithDb(db, payload),
      recordEmailWebhookEventWithDb(db, payload),
    ]);

    const processed = [r1, r2, r3].filter((r) => !r.duplicate);
    const duplicates = [r1, r2, r3].filter((r) => r.duplicate);
    assert.equal(processed.length, 1);
    assert.equal(processed[0].updated, true);
    assert.equal(duplicates.length, 2);

    assert.equal(db.store.get('announcementDeliveries/ann_1_enq_1')?.status, 'bounced');
    assert.equal(db.store.get('enquiries/enq_1')?.emailSuppressed, true);
    const emailHash = hashEmailForSuppression('bounce@example.com', salt);
    assert.equal(db.store.get(`emailSuppressionList/${emailHash}`)?.reason, 'hard_bounce');
    const bounceAudits = Array.from(db.store.entries()).filter(
      ([k, v]) => k.startsWith('auditLogs/') && v.action === 'email_webhook_bounce',
    );
    assert.equal(bounceAudits.length, 1, 'Suppression audit log must be written strictly once');
  });
});

describe('Hardening: abandoned send lock recovery', () => {
  it('refuses active leases and recovers expired leases without auto-resending in_flight rows', async () => {
    const nowMs = 1_700_000_000_000;
    const db = createInMemoryFirestore({
      'announcements/ann_active': {
        status: 'sending',
        leaseExpiresAtMs: nowMs + 60_000,
        eligibleCount: 1,
      },
      'announcements/ann_stale': {
        status: 'sending',
        leaseExpiresAtMs: nowMs - 5_000,
        eligibleCount: 3,
        recoveryCount: 0,
      },
      'announcementDeliveries/ann_stale_e1': {
        announcementId: 'ann_stale',
        enquiryId: 'e1',
        status: 'in_flight',
        attempts: 1,
      },
      'announcementDeliveries/ann_stale_e2': {
        announcementId: 'ann_stale',
        enquiryId: 'e2',
        status: 'pending',
        attempts: 0,
      },
      'announcementDeliveries/ann_stale_e3': {
        announcementId: 'ann_stale',
        enquiryId: 'e3',
        status: 'accepted',
        attempts: 1,
      },
    });

    const activeOutcome = await recoverAbandonedAnnouncementLockWithDb(db, {
      announcementId: 'ann_active',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      nowMs,
    });
    assert.equal(activeOutcome.recovered, false);
    assert.equal(activeOutcome.reason, 'lease_active');

    const staleOutcome = await recoverAbandonedAnnouncementLockWithDb(db, {
      announcementId: 'ann_stale',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      nowMs,
    });
    assert.equal(staleOutcome.recovered, true);
    assert.equal(staleOutcome.markedUnknownOutcome, 1);
    assert.equal(staleOutcome.markedRetryablePending, 1);
    assert.equal(staleOutcome.status, 'completed_with_errors');

    const inFlightRow = db.store.get('announcementDeliveries/ann_stale_e1');
    assert.equal(inFlightRow?.status, 'unknown_outcome');
    assert.equal(inFlightRow?.retryable, false);

    const pendingRow = db.store.get('announcementDeliveries/ann_stale_e2');
    assert.equal(pendingRow?.status, 'failed');
    assert.equal(pendingRow?.retryable, true);

    const acceptedRow = db.store.get('announcementDeliveries/ann_stale_e3');
    assert.equal(acceptedRow?.status, 'accepted');

    const ann = db.store.get('announcements/ann_stale');
    assert.equal(ann?.unknownOutcomeCount, 1);
    assert.equal(ann?.failedCount, 1);
    assert.equal(ann?.acceptedCount, 1);
    assert.equal(ann?.recoveryCount, 1);
    assert.equal('leaseExpiresAtMs' in (ann || {}), false);

    const recoveryAudits = Array.from(db.store.entries()).filter(
      ([k, v]) => k.startsWith('auditLogs/') && v.action === 'announcement_lock_recovered',
    );
    assert.equal(recoveryAudits.length, 1);
  });
});

describe('Hardening: cursor pagination beyond 500 enquiries without duplicates', () => {
  it('scans all 605 enquiries accurately and chains preview cursors without duplicate IDs', async () => {
    const salt = 'p'.repeat(32);
    const seed: Record<string, Record<string, unknown>> = {};
    let expectedEligible = 0;
    for (let i = 1; i <= 605; i++) {
      const id = `enq_${String(i).padStart(4, '0')}`;
      const consented = i % 5 !== 0; // 484 consented, 121 without consent
      const unsubscribed = i % 20 === 0; // subset already excluded by no consent
      seed[`enquiries/${id}`] = {
        fullName: `Student ${i}`,
        email: `student${i}@example.com`,
        educationLevel: 'school',
        emailConsent: consented,
        emailUnsubscribed: unsubscribed,
        emailSuppressed: false,
      };
      if (consented && !unsubscribed) expectedEligible += 1;
    }
    const db = createInMemoryFirestore(seed);

    const seenPreviewIds = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    let lastPreview = null as Awaited<ReturnType<typeof computeEligiblePreviewWithDb>> | null;

    do {
      const page = await computeEligiblePreviewWithDb(db, { targetMode: 'all' }, salt, {
        pageSize: 200,
        previewLimit: 150,
        cursor,
      });
      assert.equal(page.totalScanned, 605);
      assert.equal(page.eligibleCount, expectedEligible);
      assert.equal(page.totalExcluded, 605 - expectedEligible);
      for (const r of page.recipients) {
        assert.equal(seenPreviewIds.has(r.id), false, `Duplicate recipient ID in preview: ${r.id}`);
        seenPreviewIds.add(r.id);
      }
      cursor = page.nextCursor;
      lastPreview = page;
      pages += 1;
      assert.ok(pages < 10, 'Pagination loop must terminate');
    } while (cursor);

    assert.equal(lastPreview?.nextCursor, null);
    assert.equal(seenPreviewIds.size, expectedEligible);
  });
});

// ---------------------------------------------------------------------------
// Regression tests for H1–H6, M1, M2, M6, L4, L5
// ---------------------------------------------------------------------------
const VALID_TEST_WHSEC = `whsec_${Buffer.from('regression-webhook-key-24-bytes').toString('base64')}`;
const VALID_TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: 're_regression_test_key_value_123456',
  EMAIL_FROM_EMAIL: 'noreply@example.com',
  EMAIL_FROM_NAME: 'Sri Gayatri Tuition Center',
  EMAIL_WEBHOOK_SECRET: VALID_TEST_WHSEC,
};
const VALID_TEST_UNSUB_SECRET = 'u'.repeat(40);
const VALID_TEST_SUPP_SALT = 's'.repeat(40);

describe('Regression H1: Firestore composite index declaration', () => {
  it('declares (announcementId ASC, __name__ ASC) on announcementDeliveries and wires it in firebase.json', () => {
    const indexesJson = JSON.parse(readText('firestore.indexes.json')) as {
      indexes?: Array<{ collectionGroup?: string; fields?: Array<{ fieldPath?: string; order?: string }> }>;
    };
    const match = (indexesJson.indexes || []).find(
      (idx) =>
        idx.collectionGroup === 'announcementDeliveries' &&
        idx.fields?.length === 2 &&
        idx.fields[0].fieldPath === 'announcementId' &&
        idx.fields[0].order === 'ASCENDING' &&
        idx.fields[1].fieldPath === '__name__' &&
        idx.fields[1].order === 'ASCENDING',
    );
    assert.ok(match, 'firestore.indexes.json must declare composite index for announcementDeliveries');

    const firebaseJson = JSON.parse(readText('firebase.json')) as { firestore?: { indexes?: string } };
    assert.equal(firebaseJson.firestore?.indexes, 'firestore.indexes.json');
  });
});

describe('Regression H2: Lease-owner fencing stops stalled send workers', () => {
  it('does not overwrite unknown_outcome or send further recipients when recovery steals the lease mid-flight', async () => {
    const db = createInMemoryFirestore({
      'announcements/ann_fence': {
        type: 'admissions_reopening',
        title: 'Reopening Notice',
        body: 'Classes may reopen.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        targetMode: 'all',
        targetLevels: [],
        selectedEnquiryIds: [],
        notifyInApp: false,
        status: 'draft',
      },
      'enquiries/enq_1': {
        fullName: 'First Student',
        email: 'first@example.com',
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
        emailSuppressed: false,
      },
      'enquiries/enq_2': {
        fullName: 'Second Student',
        email: 'second@example.com',
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
        emailSuppressed: false,
      },
    });

    const sentTo: string[] = [];
    let currentTimeMs = 1_700_000_000_000;
    const result = await dispatchAnnouncementSendWithDb(db, {
      announcementId: 'ann_fence',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      leaseMs: 30_000,
      env: VALID_TEST_ENV,
      nowFn: () => currentTimeMs,
      skipSpacing: true,
      sendEmailFn: async (p) => {
        sentTo.push(p.to);
        // Simulate worker stall past lease expiry and concurrent recovery taking ownership
        currentTimeMs += 60_000;
        const recovery = await recoverAbandonedAnnouncementLockWithDb(db, {
          announcementId: 'ann_fence',
          actorUid: 'head_uid',
          actorEmail: 'gslk7880@gmail.com',
          nowMs: currentTimeMs,
        });
        assert.equal(recovery.recovered, true);
        assert.equal(recovery.markedUnknownOutcome, 1);
        return { ok: true, status: 'accepted', providerMessageId: 'late_msg_1', retryable: false };
      },
    });

    assert.equal(result.leaseLost, true);
    assert.deepEqual(sentTo, ['first@example.com'], 'Stalled worker must NOT send to second recipient after losing lease');
    assert.equal(
      db.store.get('announcementDeliveries/ann_fence_enq_1')?.status,
      'unknown_outcome',
      'Late worker must NOT overwrite unknown_outcome set by recovery',
    );
    assert.equal(
      db.store.get('announcementDeliveries/ann_fence_enq_2')?.status,
      'failed',
      'Pre-dispatch row stays retryable failed from recovery',
    );
  });
});

describe('Regression H3: Live consent, unsubscribe & suppression re-check at send time', () => {
  it('skips recipients who unsubscribe or are suppressed between pass 1 and pass 2 without calling provider', async () => {
    const db = createInMemoryFirestore({
      'announcements/ann_live': {
        type: 'admissions_reopening',
        title: 'Reopening Notice',
        body: 'Classes may reopen.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        targetMode: 'all',
        targetLevels: [],
        selectedEnquiryIds: [],
        notifyInApp: false,
        status: 'draft',
      },
      'enquiries/enq_1': {
        fullName: 'Active One',
        email: 'one@example.com',
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
        emailSuppressed: false,
      },
      'enquiries/enq_2': {
        fullName: 'Unsub Midflight',
        email: 'two@example.com',
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
        emailSuppressed: false,
      },
      'enquiries/enq_3': {
        fullName: 'Suppressed Midflight',
        email: 'three@example.com',
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
        emailSuppressed: false,
      },
    });

    const sentTo: string[] = [];
    const res = await dispatchAnnouncementSendWithDb(db, {
      announcementId: 'ann_live',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      skipSpacing: true,
      sendEmailFn: async (p) => {
        sentTo.push(p.to);
        // Simulate recipient 2 unsubscribing and recipient 3 bouncing into suppression list mid-dispatch
        await applyUnsubscribeRecordWithDb(db, {
          enquiryId: 'enq_2',
          email: 'two@example.com',
          suppressionSalt: VALID_TEST_SUPP_SALT,
        });
        const h3 = hashEmailForSuppression('three@example.com', VALID_TEST_SUPP_SALT);
        db.store.set(`emailSuppressionList/${h3}`, { reason: 'hard_bounce', eventType: 'email.bounced' });
        return { ok: true, status: 'accepted', providerMessageId: 'msg_one', retryable: false };
      },
    });

    assert.equal(res.status, 'completed_with_errors');
    assert.deepEqual(sentTo, ['one@example.com']);
    assert.equal(db.store.get('announcementDeliveries/ann_live_enq_1')?.status, 'accepted');
    assert.equal(db.store.get('announcementDeliveries/ann_live_enq_2')?.errorCode, 'RECIPIENT_INELIGIBLE_AT_SEND');
    assert.equal(db.store.get('announcementDeliveries/ann_live_enq_2')?.retryable, false);
    assert.equal(db.store.get('announcementDeliveries/ann_live_enq_3')?.errorCode, 'RECIPIENT_INELIGIBLE_AT_SEND');
    assert.equal(db.store.get('announcementDeliveries/ann_live_enq_3')?.retryable, false);
  });
});

describe('Regression H4: Retry lease locking & live suppression check', () => {
  it('acquires a sending lease, blocks concurrent retry, skips suppressed rows, and releases lease', async () => {
    const hSuppressed = hashEmailForSuppression('suppressed@example.com', VALID_TEST_SUPP_SALT);
    const db = createInMemoryFirestore({
      'announcements/ann_retry': {
        type: 'admissions_reopening',
        title: 'Retry Test',
        body: 'Notice body.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        status: 'completed_with_errors',
        eligibleCount: 2,
      },
      'enquiries/enq_ok': {
        fullName: 'Retryable Student',
        email: 'retry@example.com',
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
        emailSuppressed: false,
      },
      'enquiries/enq_sup': {
        fullName: 'Suppressed Later',
        email: 'suppressed@example.com',
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
        emailSuppressed: false,
      },
      [`emailSuppressionList/${hSuppressed}`]: { reason: 'hard_bounce', eventType: 'email.bounced' },
      'announcementDeliveries/ann_retry_enq_ok': {
        announcementId: 'ann_retry',
        enquiryId: 'enq_ok',
        status: 'failed',
        retryable: true,
        attempts: 1,
      },
      'announcementDeliveries/ann_retry_enq_sup': {
        announcementId: 'ann_retry',
        enquiryId: 'enq_sup',
        status: 'failed',
        retryable: true,
        attempts: 1,
      },
    });

    let sawSendingLease = false;
    let concurrentError = '';
    const sentTo: string[] = [];

    const outcome = await retryFailedAnnouncementDeliveriesWithDb(db, {
      announcementId: 'ann_retry',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      skipSpacing: true,
      sendEmailFn: async (p) => {
        sawSendingLease = db.store.get('announcements/ann_retry')?.status === 'sending';
        sentTo.push(p.to);
        try {
          await retryFailedAnnouncementDeliveriesWithDb(db, {
            announcementId: 'ann_retry',
            actorUid: 'head_uid',
            actorEmail: 'gslk7880@gmail.com',
            unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
            suppressionSalt: VALID_TEST_SUPP_SALT,
            env: VALID_TEST_ENV,
            skipSpacing: true,
          });
        } catch (err) {
          concurrentError = err instanceof Error ? err.message : String(err);
        }
        return { ok: true, status: 'accepted', providerMessageId: 'retry_msg_1', retryable: false };
      },
    });

    assert.equal(sawSendingLease, true);
    assert.equal(concurrentError, 'ACTIVE_SEND_IN_PROGRESS');
    assert.deepEqual(sentTo, ['retry@example.com']);
    assert.equal(outcome.accepted, 1);
    assert.equal(outcome.skipped, 1);
    assert.equal(db.store.get('announcementDeliveries/ann_retry_enq_ok')?.status, 'accepted');
    assert.equal(db.store.get('announcementDeliveries/ann_retry_enq_sup')?.retryable, false);
    assert.equal('leaseOwner' in (db.store.get('announcements/ann_retry') || {}), false);
  });
});

describe('Regression H5: Monotonic webhook transitions & active-status preservation', () => {
  it('prevents out-of-order delivered from overwriting bounced/complained and preserves sending status', async () => {
    assert.equal(isDeliveryWebhookTransitionAllowed('bounced', 'delivered'), false);
    assert.equal(isDeliveryWebhookTransitionAllowed('complained', 'bounced'), false);
    assert.equal(isDeliveryWebhookTransitionAllowed('delivered', 'failed'), false);
    assert.equal(isDeliveryWebhookTransitionAllowed('delivered', 'bounced'), true);
    assert.equal(isDeliveryWebhookTransitionAllowed('bounced', 'complained'), true);
    assert.equal(isDeliveryWebhookTransitionAllowed('unknown_outcome', 'delivered'), true);

    const h = hashEmailForSuppression('order@example.com', VALID_TEST_SUPP_SALT);
    const db = createInMemoryFirestore({
      'announcements/ann_wh': { status: 'sending', leaseOwner: 'worker_active', eligibleCount: 1 },
      'enquiries/enq_wh': { email: 'order@example.com', emailConsent: true, emailSuppressed: false },
      'announcementDeliveries/ann_wh_enq_wh': {
        announcementId: 'ann_wh',
        enquiryId: 'enq_wh',
        providerMessageId: 'msg_order_1',
        recipientEmailHash: h,
        status: 'accepted',
        attempts: 1,
      },
    });

    // Spam complaint arrives first while send is still active
    const c1 = await recordEmailWebhookEventWithDb(db, {
      eventId: 'evt_comp',
      eventType: 'email.complained',
      providerMessageId: 'msg_order_1',
      recipientEmail: 'order@example.com',
      suppressionSalt: VALID_TEST_SUPP_SALT,
    });
    assert.equal(c1.updated, true);
    assert.equal(db.store.get('announcementDeliveries/ann_wh_enq_wh')?.status, 'complained');
    assert.equal(db.store.get(`emailSuppressionList/${h}`)?.reason, 'spam_complaint');
    assert.equal(db.store.get('announcements/ann_wh')?.status, 'sending', 'Webhook must preserve active sending status');

    // Out-of-order bounce and delivered arrive later — must NOT downgrade delivery or suppression reason
    const b1 = await recordEmailWebhookEventWithDb(db, {
      eventId: 'evt_bounce_late',
      eventType: 'email.bounced',
      providerMessageId: 'msg_order_1',
      recipientEmail: 'order@example.com',
      suppressionSalt: VALID_TEST_SUPP_SALT,
    });
    assert.equal(b1.updated, false);
    assert.equal(db.store.get('announcementDeliveries/ann_wh_enq_wh')?.status, 'complained');
    assert.equal(db.store.get(`emailSuppressionList/${h}`)?.reason, 'spam_complaint');

    const d1 = await recordEmailWebhookEventWithDb(db, {
      eventId: 'evt_deliv_late',
      eventType: 'email.delivered',
      providerMessageId: 'msg_order_1',
      recipientEmail: 'order@example.com',
      suppressionSalt: VALID_TEST_SUPP_SALT,
    });
    assert.equal(d1.updated, false);
    assert.equal(db.store.get('announcementDeliveries/ann_wh_enq_wh')?.status, 'complained');
  });
});

describe('Regression H6: Email-level unsubscribe covers duplicate enquiries', () => {
  it('adds unsubscribed email to suppression list without downgrading bounce/complaint', async () => {
    const email = 'family@example.com';
    const hash = hashEmailForSuppression(email, VALID_TEST_SUPP_SALT);
    const db = createInMemoryFirestore({
      'enquiries/enq_dup_1': { fullName: 'Sibling 1', email, educationLevel: 'primary', emailConsent: true },
      'enquiries/enq_dup_2': { fullName: 'Sibling 2', email, educationLevel: 'school', emailConsent: true },
    });

    const u1 = await applyUnsubscribeRecordWithDb(db, {
      enquiryId: 'enq_dup_1',
      email,
      suppressionSalt: VALID_TEST_SUPP_SALT,
    });
    assert.equal(u1.found, true);
    assert.equal(u1.alreadyUnsubscribed, false);
    assert.equal(db.store.get(`emailSuppressionList/${hash}`)?.reason, 'unsubscribed');

    // Duplicate enquiry with same email is now excluded by preview
    const preview = await computeEligiblePreviewWithDb(db, { targetMode: 'all' }, VALID_TEST_SUPP_SALT);
    assert.equal(preview.eligibleCount, 0);

    // Existing spam_complaint entry must never be downgraded to unsubscribed
    const compEmail = 'complained@example.com';
    const compHash = hashEmailForSuppression(compEmail, VALID_TEST_SUPP_SALT);
    db.store.set('enquiries/enq_comp', { fullName: 'Comp', email: compEmail, educationLevel: 'school', emailConsent: true });
    db.store.set(`emailSuppressionList/${compHash}`, { reason: 'spam_complaint', eventType: 'email.complained' });
    await applyUnsubscribeRecordWithDb(db, {
      enquiryId: 'enq_comp',
      email: compEmail,
      suppressionSalt: VALID_TEST_SUPP_SALT,
    });
    assert.equal(db.store.get(`emailSuppressionList/${compHash}`)?.reason, 'spam_complaint');
  });
});

describe('Regression M1, M2, M6, L4 & L5', () => {
  it('M1: listAnnouncements orders by createdAt desc', () => {
    const storeSrc = readText('server/announcementStore.ts');
    assert.match(storeSrc, /\.collection\('announcements'\)\s*\.orderBy\('createdAt',\s*'desc'\)/);
  });

  it('M2: sendEmailWithResend passes AbortSignal and maps TimeoutError to non-retryable PROVIDER_TIMEOUT', async () => {
    let sawSignal = false;
    const timeoutRes = await sendEmailWithResend({
      to: 'parent@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'timeout_key_1',
      env: VALID_TEST_ENV,
      timeoutMs: 100,
      fetchImpl: async (_url, init) => {
        sawSignal = Boolean(init?.signal);
        const err = new Error('timed out');
        err.name = 'TimeoutError';
        throw err;
      },
    });
    assert.equal(sawSignal, true);
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.retryable, false);
    assert.equal(timeoutRes.errorCode, 'PROVIDER_TIMEOUT');

    // Verify dispatch maps PROVIDER_TIMEOUT to unknown_outcome (not retryable failed)
    const db = createInMemoryFirestore({
      'announcements/ann_to': {
        type: 'admissions_reopening',
        title: 'Timeout Test',
        body: 'Body.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        targetMode: 'all',
        notifyInApp: false,
        status: 'draft',
      },
      'enquiries/enq_to': {
        fullName: 'Timeout Student',
        email: 'timeout@example.com',
        educationLevel: 'school',
        emailConsent: true,
      },
    });
    await dispatchAnnouncementSendWithDb(db, {
      announcementId: 'ann_to',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      skipSpacing: true,
      sendEmailFn: async () => timeoutRes,
    });
    const deliv = db.store.get('announcementDeliveries/ann_to_enq_to');
    assert.equal(deliv?.status, 'unknown_outcome');
    assert.equal(deliv?.retryable, false);
  });

  it('M6: listAnnouncementDeliveriesWithDb paginates with exact cursor and no duplicates', async () => {
    const seed: Record<string, Record<string, unknown>> = {};
    for (let i = 1; i <= 55; i++) {
      seed[`announcementDeliveries/ann_pg_${String(i).padStart(3, '0')}`] = {
        announcementId: 'ann_pg',
        enquiryId: `e_${i}`,
        status: 'accepted',
      };
    }
    const db = createInMemoryFirestore(seed);
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;

    do {
      const page = await listAnnouncementDeliveriesWithDb(db, 'ann_pg', { limit: 20, cursor });
      for (const row of page.deliveries) {
        const id = String(row.id);
        assert.equal(seen.has(id), false);
        seen.add(id);
      }
      cursor = page.nextCursor;
      pages += 1;
      if (pages < 3) assert.equal(page.truncated, true);
      else assert.equal(page.truncated, false);
    } while (cursor);

    assert.equal(pages, 3);
    assert.equal(seen.size, 55);
  });

  it('L4: isValidWebhookSecret rejects empty, short, invalid whsec_, and disallowed projectId values', () => {
    const projectId = 'fundamental-effort-rm2sj';
    assert.equal(isValidWebhookSecret('', [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret('short', [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret(projectId, [projectId], { NODE_ENV: 'development' }), false);
    assert.equal(isValidWebhookSecret('whsec_short', [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret(VALID_TEST_WHSEC, [projectId], { NODE_ENV: 'production' }), true);
    assert.equal(isValidWebhookSecret('x'.repeat(32), [projectId], { NODE_ENV: 'production' }), true);
  });

  it('L5: store helpers reject short or empty secrets with SECRETS_NOT_CONFIGURED', async () => {
    const db = createInMemoryFirestore({});
    await assert.rejects(
      () =>
        applyUnsubscribeRecordWithDb(db, {
          enquiryId: 'enq_1',
          email: 'a@example.com',
          suppressionSalt: 'short',
        }),
      /SECRETS_NOT_CONFIGURED/,
    );
    await assert.rejects(
      () =>
        recordEmailWebhookEventWithDb(db, {
          eventId: 'evt_1',
          eventType: 'email.delivered',
          providerMessageId: 'msg_1',
          suppressionSalt: '',
        }),
      /SECRETS_NOT_CONFIGURED/,
    );
  });
});

describe('Regression: disallowedSalts pass-through across email send & retry flows', () => {
  const projectId = 'fundamental-effort-rm2sj';
  const longDisallowedProdSecret = 'disallowed-public-identifier-36-chars';

  it('1. sendEmailWithResend rejects disallowed EMAIL_WEBHOOK_SECRET in dev (projectId) and prod (>=32 chars) without calling fetch', async () => {
    let fetchCalled = false;
    const mockFetch: typeof fetch = async () => {
      fetchCalled = true;
      return new Response(JSON.stringify({ id: 'should_not_send' }), { status: 200 });
    };

    const devRes = await sendEmailWithResend({
      to: 'parent@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'disallowed_dev_1',
      fetchImpl: mockFetch,
      disallowedSalts: [projectId],
      env: {
        NODE_ENV: 'development',
        EMAIL_PROVIDER: 'resend',
        EMAIL_API_KEY: 're_test_key_123456',
        EMAIL_FROM_EMAIL: 'noreply@example.com',
        EMAIL_WEBHOOK_SECRET: projectId,
      },
    });
    assert.equal(devRes.ok, false);
    assert.equal(devRes.errorCode, 'EMAIL_NOT_CONFIGURED');
    assert.equal(fetchCalled, false);

    const prodRes = await sendEmailWithResend({
      to: 'parent@example.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
      idempotencyKey: 'disallowed_prod_1',
      fetchImpl: mockFetch,
      disallowedSalts: [projectId, longDisallowedProdSecret],
      env: {
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'resend',
        EMAIL_API_KEY: 're_test_key_123456',
        EMAIL_FROM_EMAIL: 'noreply@example.com',
        EMAIL_WEBHOOK_SECRET: longDisallowedProdSecret,
      },
    });
    assert.equal(prodRes.ok, false);
    assert.equal(prodRes.errorCode, 'EMAIL_NOT_CONFIGURED');
    assert.equal(fetchCalled, false);
  });

  it('2. dispatchAnnouncementSendWithDb rejects disallowed EMAIL_WEBHOOK_SECRET before acquiring lease or calling sendEmailFn', async () => {
    let sendCalled = false;
    const cases: Array<{ label: string; env: NodeJS.ProcessEnv; disallowed: string[] }> = [
      {
        label: 'dev 24-char projectId',
        disallowed: [projectId],
        env: {
          NODE_ENV: 'development',
          EMAIL_PROVIDER: 'resend',
          EMAIL_API_KEY: 're_test_key_123456',
          EMAIL_FROM_EMAIL: 'noreply@example.com',
          EMAIL_WEBHOOK_SECRET: projectId,
        },
      },
      {
        label: 'prod >=32-char disallowed value',
        disallowed: [projectId, longDisallowedProdSecret],
        env: {
          NODE_ENV: 'production',
          EMAIL_PROVIDER: 'resend',
          EMAIL_API_KEY: 're_test_key_123456',
          EMAIL_FROM_EMAIL: 'noreply@example.com',
          EMAIL_WEBHOOK_SECRET: longDisallowedProdSecret,
        },
      },
    ];

    for (const c of cases) {
      const db = createInMemoryFirestore({
        'announcements/ann_disallowed': {
          type: 'admissions_reopening',
          title: 'Notice',
          body: 'Body text for test.',
          applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
          targetMode: 'all',
          notifyInApp: false,
          status: 'draft',
        },
        'enquiries/enq_1': {
          fullName: 'Student One',
          email: 'one@example.com',
          educationLevel: 'school',
          emailConsent: true,
        },
      });

      await assert.rejects(
        () =>
          dispatchAnnouncementSendWithDb(db, {
            announcementId: 'ann_disallowed',
            actorUid: 'head_uid',
            actorEmail: 'gslk7880@gmail.com',
            unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
            suppressionSalt: VALID_TEST_SUPP_SALT,
            env: c.env,
            disallowedSalts: c.disallowed,
            skipSpacing: true,
            sendEmailFn: async () => {
              sendCalled = true;
              return { ok: true, status: 'accepted', providerMessageId: 'msg_bad', retryable: false };
            },
          }),
        /EMAIL_NOT_CONFIGURED/,
        `dispatch must fail closed for ${c.label}`,
      );
      assert.equal(sendCalled, false);
      assert.equal(db.store.get('announcements/ann_disallowed')?.status, 'draft');
      assert.equal('leaseOwner' in (db.store.get('announcements/ann_disallowed') || {}), false);
    }
  });

  it('3. retryFailedAnnouncementDeliveriesWithDb rejects disallowed EMAIL_WEBHOOK_SECRET before acquiring lease or calling sendEmailFn', async () => {
    let sendCalled = false;
    const cases: Array<{ label: string; env: NodeJS.ProcessEnv; disallowed: string[] }> = [
      {
        label: 'dev 24-char projectId',
        disallowed: [projectId],
        env: {
          NODE_ENV: 'development',
          EMAIL_PROVIDER: 'resend',
          EMAIL_API_KEY: 're_test_key_123456',
          EMAIL_FROM_EMAIL: 'noreply@example.com',
          EMAIL_WEBHOOK_SECRET: projectId,
        },
      },
      {
        label: 'prod >=32-char disallowed value',
        disallowed: [projectId, longDisallowedProdSecret],
        env: {
          NODE_ENV: 'production',
          EMAIL_PROVIDER: 'resend',
          EMAIL_API_KEY: 're_test_key_123456',
          EMAIL_FROM_EMAIL: 'noreply@example.com',
          EMAIL_WEBHOOK_SECRET: longDisallowedProdSecret,
        },
      },
    ];

    for (const c of cases) {
      const db = createInMemoryFirestore({
        'announcements/ann_retry_disallowed': {
          type: 'admissions_reopening',
          title: 'Retry Notice',
          body: 'Body text for test.',
          applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
          status: 'completed_with_errors',
          eligibleCount: 1,
        },
        'enquiries/enq_1': {
          fullName: 'Student One',
          email: 'one@example.com',
          educationLevel: 'school',
          emailConsent: true,
        },
        'announcementDeliveries/ann_retry_disallowed_enq_1': {
          announcementId: 'ann_retry_disallowed',
          enquiryId: 'enq_1',
          status: 'failed',
          retryable: true,
          attempts: 1,
        },
      });

      await assert.rejects(
        () =>
          retryFailedAnnouncementDeliveriesWithDb(db, {
            announcementId: 'ann_retry_disallowed',
            actorUid: 'head_uid',
            actorEmail: 'gslk7880@gmail.com',
            unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
            suppressionSalt: VALID_TEST_SUPP_SALT,
            env: c.env,
            disallowedSalts: c.disallowed,
            skipSpacing: true,
            sendEmailFn: async () => {
              sendCalled = true;
              return { ok: true, status: 'accepted', providerMessageId: 'msg_bad', retryable: false };
            },
          }),
        /EMAIL_NOT_CONFIGURED/,
        `retry must fail closed for ${c.label}`,
      );
      assert.equal(sendCalled, false);
      assert.equal(db.store.get('announcements/ann_retry_disallowed')?.status, 'completed_with_errors');
      assert.equal('leaseOwner' in (db.store.get('announcements/ann_retry_disallowed') || {}), false);
    }
  });

  it('4. forwards disallowedSalts through dispatch/retry to sendEmailFn and server.ts passes DISALLOWED_SECRET_VALUES to all four call sites', async () => {
    const serverSrc = readText('server.ts');
    assert.match(serverSrc, /sendEmailWithResend\(\{[\s\S]{0,400}disallowedSalts:\s*DISALLOWED_SECRET_VALUES/);
    assert.match(serverSrc, /createAnnouncementDraft\(adminApp,\s*\{[\s\S]{0,300}disallowedSalts:\s*DISALLOWED_SECRET_VALUES/);
    assert.match(serverSrc, /dispatchAnnouncementSend\(adminApp,\s*\{[\s\S]{0,300}disallowedSalts:\s*DISALLOWED_SECRET_VALUES/);
    assert.match(serverSrc, /retryFailedAnnouncementDeliveries\(adminApp,\s*\{[\s\S]{0,300}disallowedSalts:\s*DISALLOWED_SECRET_VALUES/);

    // Verify runtime forwarding from dispatch and retry into sendEmailFn
    const seenDispatchDisallowed: Array<string[] | undefined> = [];
    const seenRetryDisallowed: Array<string[] | undefined> = [];
    const db = createInMemoryFirestore({
      'announcements/ann_fwd': {
        type: 'admissions_reopening',
        title: 'Forwarding Test',
        body: 'Body text for forwarding test.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        targetMode: 'all',
        notifyInApp: false,
        status: 'draft',
      },
      'enquiries/enq_fwd': {
        fullName: 'Fwd Student',
        email: 'fwd@example.com',
        educationLevel: 'school',
        emailConsent: true,
      },
    });

    await dispatchAnnouncementSendWithDb(db, {
      announcementId: 'ann_fwd',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      disallowedSalts: [projectId],
      skipSpacing: true,
      sendEmailFn: async (p) => {
        seenDispatchDisallowed.push(p.disallowedSalts);
        return { ok: false, status: 'failed', retryable: true, errorCode: 'RATE_LIMITED', errorMessage: '429' };
      },
    });
    assert.deepEqual(seenDispatchDisallowed, [[projectId]]);

    await retryFailedAnnouncementDeliveriesWithDb(db, {
      announcementId: 'ann_fwd',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      disallowedSalts: [projectId],
      skipSpacing: true,
      sendEmailFn: async (p) => {
        seenRetryDisallowed.push(p.disallowedSalts);
        return { ok: true, status: 'accepted', providerMessageId: 'fwd_ok_1', retryable: false };
      },
    });
    assert.deepEqual(seenRetryDisallowed, [[projectId]]);
  });
});

describe('Regression: audit hardening batch A1–A6', () => {
  const projectId = 'fundamental-effort-rm2sj';

  it('A1: assertValidStoreSecrets and direct store helpers enforce prod min-length and disallowedSalts', async () => {
    assert.throws(
      () => assertValidStoreSecrets({ suppressionSalt: 'a'.repeat(24), env: { NODE_ENV: 'production' } }),
      /SECRETS_NOT_CONFIGURED/,
    );
    assert.throws(
      () =>
        assertValidStoreSecrets({
          unsubscribeSecret: projectId,
          disallowedSalts: [projectId],
          env: { NODE_ENV: 'development' },
        }),
      /SECRETS_NOT_CONFIGURED/,
    );
    assert.throws(
      () =>
        assertValidStoreSecrets({
          suppressionSalt: projectId,
          disallowedSalts: [projectId],
          env: { NODE_ENV: 'development' },
        }),
      /SECRETS_NOT_CONFIGURED/,
    );
    assert.doesNotThrow(() =>
      assertValidStoreSecrets({
        unsubscribeSecret: 'u'.repeat(32),
        suppressionSalt: 's'.repeat(32),
        disallowedSalts: [projectId],
        env: { NODE_ENV: 'production' },
      }),
    );

    const db = createInMemoryFirestore({});
    await assert.rejects(
      () =>
        applyUnsubscribeRecordWithDb(db, {
          enquiryId: 'enq_1',
          email: 'a@example.com',
          suppressionSalt: projectId,
          disallowedSalts: [projectId],
          env: { NODE_ENV: 'development' },
        }),
      /SECRETS_NOT_CONFIGURED/,
    );
    await assert.rejects(
      () =>
        recordEmailWebhookEventWithDb(db, {
          eventId: 'evt_a1',
          eventType: 'email.delivered',
          providerMessageId: 'msg_a1',
          suppressionSalt: 'x'.repeat(24),
          env: { NODE_ENV: 'production' },
        }),
      /SECRETS_NOT_CONFIGURED/,
    );
  });

  it('A2: inAppCreatedCount is committed atomically inside recomputeAnnouncementCounters with no unfenced update', async () => {
    const storeSrc = readText('server/announcementStore.ts');
    assert.equal(storeSrc.includes('annRef.update({ inAppCreatedCount'), false);

    const db = createInMemoryFirestore({
      'announcements/ann_a2': {
        type: 'admissions_reopening',
        title: 'In-App Atomic Test',
        body: 'Atomic counter test.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        targetMode: 'all',
        notifyInApp: true,
        status: 'draft',
      },
      'enquiries/enq_1': {
        fullName: 'Student One',
        email: 'one@example.com',
        educationLevel: 'school',
        emailConsent: true,
      },
      'profiles/parent_1': { role: 'parent', status: 'approved' },
      'profiles/student_1': { role: 'student', status: 'approved' },
      'profiles/pending_1': { role: 'student', status: 'pending' },
    });

    const result = await dispatchAnnouncementSendWithDb(db, {
      announcementId: 'ann_a2',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      disallowedSalts: [projectId],
      skipSpacing: true,
      sendEmailFn: async () => ({ ok: true, status: 'accepted', providerMessageId: 'msg_a2', retryable: false }),
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.counters.inAppCreatedCount, 2);
    const annDoc = db.store.get('announcements/ann_a2');
    assert.equal(annDoc?.inAppCreatedCount, 2);
    assert.equal('leaseOwner' in (annDoc || {}), false);
  });

  it('A3: recoverAbandonedAnnouncementLockWithDb uses unique leaseOwner and aborts finalization if lease is stolen', async () => {
    const storeSrc = readText('server/announcementStore.ts');
    assert.match(storeSrc, /const recoverLeaseOwner = generateLeaseOwner\('recover',/);
    assert.match(storeSrc, /expectedLeaseOwner:\s*recoverLeaseOwner/);

    const nowMs = 1_700_000_000_000;
    const db = createInMemoryFirestore({
      'announcements/ann_a3': {
        status: 'sending',
        leaseOwner: 'old_worker',
        leaseExpiresAtMs: nowMs - 10_000,
        eligibleCount: 1,
        recoveryCount: 0,
      },
      'announcementDeliveries/ann_a3_e1': {
        announcementId: 'ann_a3',
        enquiryId: 'e1',
        status: 'in_flight',
        attempts: 1,
      },
    });

    // Wrap db.runTransaction to simulate another operation taking ownership after the recovery lock tx
    const origRunTx = db.runTransaction.bind(db);
    let txCount = 0;
    db.runTransaction = async (fn) => {
      const idx = ++txCount;
      const res = await origRunTx(fn);
      if (idx === 1) {
        const ann = db.store.get('announcements/ann_a3');
        if (ann) {
          ann.status = 'sending';
          ann.leaseOwner = 'newer_worker_owner';
          ann.leaseExpiresAtMs = nowMs + 120_000;
        }
      }
      return res;
    };

    const outcome = await recoverAbandonedAnnouncementLockWithDb(db, {
      announcementId: 'ann_a3',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      nowMs,
    });

    assert.equal(outcome.recovered, false);
    assert.equal(outcome.reason, 'lease_lost');
    assert.equal(db.store.get('announcements/ann_a3')?.leaseOwner, 'newer_worker_owner');
    assert.equal(db.store.get('announcementDeliveries/ann_a3_e1')?.status, 'in_flight');
    const recAudits = Array.from(db.store.entries()).filter(
      ([k, v]) => k.startsWith('auditLogs/') && v.action === 'announcement_lock_recovered',
    );
    assert.equal(recAudits.length, 0);
  });

  it('A4: readUnsubscribeStatusWithDb reflects email-level suppression across duplicate enquiries', async () => {
    const email = 'sharedfamily@example.com';
    const db = createInMemoryFirestore({
      'enquiries/enq_dup_a': { email, emailConsent: true, emailUnsubscribed: false },
      'enquiries/enq_dup_b': { email, emailConsent: true, emailUnsubscribed: false },
    });

    const before = await readUnsubscribeStatusWithDb(db, {
      enquiryId: 'enq_dup_b',
      email,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      disallowedSalts: [projectId],
    });
    assert.equal(before.found, true);
    assert.equal(before.alreadyUnsubscribed, false);

    // Unsubscribe via enquiry A -> adds emailSuppressionList entry
    await applyUnsubscribeRecordWithDb(db, {
      enquiryId: 'enq_dup_a',
      email,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      disallowedSalts: [projectId],
    });

    // Enquiry B still has emailUnsubscribed: false, yet status reports alreadyUnsubscribed: true
    assert.equal(db.store.get('enquiries/enq_dup_b')?.emailUnsubscribed, false);
    const after = await readUnsubscribeStatusWithDb(db, {
      enquiryId: 'enq_dup_b',
      email,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      disallowedSalts: [projectId],
    });
    assert.equal(after.found, true);
    assert.equal(after.alreadyUnsubscribed, true);

    await assert.rejects(
      () =>
        readUnsubscribeStatusWithDb(db, {
          enquiryId: 'enq_dup_b',
          email,
          suppressionSalt: projectId,
          disallowedSalts: [projectId],
        }),
      /SECRETS_NOT_CONFIGURED/,
    );
  });

  it('A5: isValidWebhookSecret rejects malformed Base64 whsec_ payloads while accepting valid keys', () => {
    assert.equal(isValidWebhookSecret(`whsec_!!!!${'a'.repeat(24)}`, [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret('whsec_abcde', [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret('whsec_a===', [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret(`whsec_${'a'.repeat(20)}==bb==`, [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret(`whsec_ab-c_def${'A'.repeat(20)}`, [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret(VALID_TEST_WHSEC, [projectId], { NODE_ENV: 'production' }), true);
    // PL-1: 16-byte whsec_ is accepted in development but rejected in production (Standard Webhooks requires 24-64 bytes).
    const exactly16 = `whsec_${Buffer.from('0123456789abcdef').toString('base64')}`;
    assert.equal(isValidWebhookSecret(exactly16, [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret(exactly16, [projectId], { NODE_ENV: 'development' }), true);
    const bytes23 = `whsec_${Buffer.alloc(23, 0x41).toString('base64')}`;
    const bytes24 = `whsec_${Buffer.alloc(24, 0x42).toString('base64')}`;
    const bytes64 = `whsec_${Buffer.alloc(64, 0x43).toString('base64')}`;
    const bytes65 = `whsec_${Buffer.alloc(65, 0x44).toString('base64')}`;
    assert.equal(isValidWebhookSecret(bytes23, [projectId], { NODE_ENV: 'production' }), false);
    assert.equal(isValidWebhookSecret(bytes24, [projectId], { NODE_ENV: 'production' }), true);
    assert.equal(isValidWebhookSecret(bytes64, [projectId], { NODE_ENV: 'production' }), true);
    assert.equal(isValidWebhookSecret(bytes65, [projectId], { NODE_ENV: 'production' }), false);
    // Non-whsec 32-char prod secret remains supported
    assert.equal(isValidWebhookSecret('z'.repeat(32), [projectId], { NODE_ENV: 'production' }), true);
  });

  it('A6: GET /api/announcements, POST /cancel, and GET /deliveries enforce auth and distributed rate limits', () => {
    const serverSrc = readText('server.ts');
    assert.match(serverSrc, /app\.get\('\/api\/announcements',\s*requireAuth,\s*requireHeadOrAdmin,[\s\S]{0,300}ann_list_min/);
    assert.match(serverSrc, /'\/api\/announcements\/:id\/cancel',\s*requireAuth,\s*requireHeadOrAdmin,[\s\S]{0,450}ann_cancel_hr/);
    assert.match(serverSrc, /'\/api\/announcements\/:id\/deliveries',\s*requireAuth,\s*requireHeadOrAdmin,[\s\S]{0,350}ann_deliveries_min/);
    assert.match(serverSrc, /readUnsubscribeStatus\(adminApp,\s*\{[\s\S]{0,200}suppressionSalt:\s*secrets\.suppressionSalt/);
  });
});

describe('Regression: audit hardening batch F1–F3, F5–F8, I1–I2', () => {
  const projectId = 'fundamental-effort-rm2sj';

  it('F1: recovers expired recovering lock, rejects active recovering lock, fences concurrent/stale recovery, and never auto-resends unknown_outcome', async () => {
    const nowMs = 1_700_100_000_000;

    // 1a. Active 'recovering' lock must be rejected with lease_active
    const activeDb = createInMemoryFirestore({
      'announcements/ann_f1_active': {
        status: 'recovering',
        leaseOwner: 'live_recover_worker',
        leaseExpiresAtMs: nowMs + 30_000,
        recoveryCount: 1,
      },
      'announcementDeliveries/ann_f1_active_e1': {
        announcementId: 'ann_f1_active',
        enquiryId: 'e1',
        status: 'in_flight',
        attempts: 1,
      },
    });
    const activeRes = await recoverAbandonedAnnouncementLockWithDb(activeDb, {
      announcementId: 'ann_f1_active',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      nowMs,
    });
    assert.equal(activeRes.recovered, false);
    assert.equal(activeRes.reason, 'lease_active');
    assert.equal(activeDb.store.get('announcements/ann_f1_active')?.leaseOwner, 'live_recover_worker');

    // 1b. Concurrent recovery of a crashed 'recovering' lock with expired lease: only one succeeds
    const concurrentDb = createInMemoryFirestore({
      'announcements/ann_f1_conc': {
        status: 'recovering',
        leaseOwner: 'crashed_recover_worker',
        leaseExpiresAtMs: nowMs - 5_000,
        recoveryCount: 1,
        eligibleCount: 2,
      },
      'announcementDeliveries/ann_f1_conc_e1': {
        announcementId: 'ann_f1_conc',
        enquiryId: 'e1',
        status: 'in_flight',
        attempts: 1,
      },
      'announcementDeliveries/ann_f1_conc_e2': {
        announcementId: 'ann_f1_conc',
        enquiryId: 'e2',
        status: 'pending',
        attempts: 0,
      },
    });

    const [r1, r2] = await Promise.all([
      recoverAbandonedAnnouncementLockWithDb(concurrentDb, {
        announcementId: 'ann_f1_conc',
        actorUid: 'head_1',
        actorEmail: 'gslk7880@gmail.com',
        nowMs,
      }),
      recoverAbandonedAnnouncementLockWithDb(concurrentDb, {
        announcementId: 'ann_f1_conc',
        actorUid: 'head_2',
        actorEmail: 'gslk7880@gmail.com',
        nowMs,
      }),
    ]);

    const successes = [r1, r2].filter((r) => r.recovered);
    const rejections = [r1, r2].filter((r) => !r.recovered);
    assert.equal(successes.length, 1);
    assert.equal(rejections.length, 1);
    assert.ok(['lease_active', 'not_sending', 'lease_lost'].includes(rejections[0].reason || ''));
    assert.equal(successes[0].markedUnknownOutcome, 1);
    assert.equal(successes[0].markedRetryablePending, 1);
    assert.equal(concurrentDb.store.get('announcementDeliveries/ann_f1_conc_e1')?.status, 'unknown_outcome');
    assert.equal(concurrentDb.store.get('announcementDeliveries/ann_f1_conc_e1')?.retryable, false);
    assert.equal(concurrentDb.store.get('announcementDeliveries/ann_f1_conc_e2')?.status, 'failed');
    assert.equal(concurrentDb.store.get('announcementDeliveries/ann_f1_conc_e2')?.retryable, true);
    assert.equal(concurrentDb.store.get('announcements/ann_f1_conc')?.recoveryCount, 2);

    // Confirm retry never auto-resends the unknown_outcome row
    const sentIds: string[] = [];
    await retryFailedAnnouncementDeliveriesWithDb(concurrentDb, {
      announcementId: 'ann_f1_conc',
      actorUid: 'head_1',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      disallowedSalts: [projectId],
      skipSpacing: true,
      sendEmailFn: async (p) => {
        sentIds.push(p.idempotencyKey);
        return { ok: true, status: 'accepted', providerMessageId: 'retry_msg', retryable: false };
      },
    });
    assert.equal(sentIds.length, 0);
    assert.equal(concurrentDb.store.get('announcementDeliveries/ann_f1_conc_e1')?.status, 'unknown_outcome');

    // 1c. Stale recovery worker cannot overwrite delivery 2 after lease theft mid-recovery
    const staleDb = createInMemoryFirestore({
      'announcements/ann_f1_stale': {
        status: 'recovering',
        leaseOwner: 'crashed_worker',
        leaseExpiresAtMs: nowMs - 1_000,
        recoveryCount: 1,
        eligibleCount: 2,
      },
      'announcementDeliveries/ann_f1_stale_e1': {
        announcementId: 'ann_f1_stale',
        enquiryId: 'e1',
        status: 'in_flight',
        attempts: 1,
      },
      'announcementDeliveries/ann_f1_stale_e2': {
        announcementId: 'ann_f1_stale',
        enquiryId: 'e2',
        status: 'pending',
        attempts: 0,
      },
    });

    const origRunTx = staleDb.runTransaction.bind(staleDb);
    let txStep = 0;
    staleDb.runTransaction = async (fn) => {
      const step = ++txStep;
      const result = await origRunTx(fn);
      // After tx 2 (delivery e1), a newer recovery worker takes ownership
      if (step === 2) {
        const ann = staleDb.store.get('announcements/ann_f1_stale');
        if (ann) {
          ann.status = 'recovering';
          ann.leaseOwner = 'newer_recovery_owner';
          ann.leaseExpiresAtMs = nowMs + 90_000;
        }
      }
      return result;
    };

    const staleOutcome = await recoverAbandonedAnnouncementLockWithDb(staleDb, {
      announcementId: 'ann_f1_stale',
      actorUid: 'stale_head',
      actorEmail: 'gslk7880@gmail.com',
      nowMs,
    });
    assert.equal(staleOutcome.recovered, false);
    assert.equal(staleOutcome.reason, 'lease_lost');
    assert.equal(staleOutcome.markedUnknownOutcome, 1);
    assert.equal(staleOutcome.markedRetryablePending, 0);
    // Delivery 2 must NOT be touched by the stale worker
    assert.equal(staleDb.store.get('announcementDeliveries/ann_f1_stale_e2')?.status, 'pending');
    assert.equal(staleDb.store.get('announcements/ann_f1_stale')?.leaseOwner, 'newer_recovery_owner');
  });

  it('F2: computeEligiblePreviewWithDb and createAnnouncementDraft validate secrets and forward env/disallowedSalts', async () => {
    const db = createInMemoryFirestore({
      'enquiries/enq_f2': {
        fullName: 'Preview Student',
        email: 'preview@example.com',
        educationLevel: 'school',
        emailConsent: true,
      },
    });

    await assert.rejects(
      () =>
        computeEligiblePreviewWithDb(
          db,
          { targetMode: 'all', targetLevels: [], selectedEnquiryIds: [] },
          projectId,
          { disallowedSalts: [projectId], env: { NODE_ENV: 'development' } },
        ),
      /SECRETS_NOT_CONFIGURED/,
    );
    await assert.rejects(
      () =>
        computeEligiblePreviewWithDb(
          db,
          { targetMode: 'all', targetLevels: [], selectedEnquiryIds: [] },
          's'.repeat(24),
          { disallowedSalts: [projectId], env: { NODE_ENV: 'production' } },
        ),
      /SECRETS_NOT_CONFIGURED/,
    );

    const storeSrc = readText('server/announcementStore.ts');
    assert.match(
      storeSrc,
      /export async function createAnnouncementDraft\([\s\S]{0,600}env\?:\s*NodeJS\.ProcessEnv;[\s\S]{0,300}assertValidStoreSecrets\(\{/,
    );
    assert.match(
      storeSrc,
      /getEmailConfigStatus\(params\.env \?\? process\.env,\s*params\.disallowedSalts\)/,
    );

    const serverSrc = readText('server.ts');
    assert.match(
      serverSrc,
      /computeEligiblePreview\([\s\S]{0,600}disallowedSalts:\s*DISALLOWED_SECRET_VALUES/,
    );
  });

  it('F3: GET /api/announcements/unsubscribe fails closed with 503 SUPPRESSION_SALT_NOT_CONFIGURED when salt is unset', () => {
    const serverSrc = readText('server.ts');
    assert.match(
      serverSrc,
      /app\.get\('\/api\/announcements\/unsubscribe',[\s\S]{0,900}if \(!secrets\.suppressionSalt\)[\s\S]{0,250}503[\s\S]{0,200}SUPPRESSION_SALT_NOT_CONFIGURED/,
    );
  });

  it('F5: GET /api/announcements/status enforces auth, Head/Admin guard, and ann_status_min distributed rate limit', () => {
    const serverSrc = readText('server.ts');
    assert.match(
      serverSrc,
      /app\.get\('\/api\/announcements\/status',\s*requireAuth,\s*requireHeadOrAdmin,[\s\S]{0,350}ann_status_min[\s\S]{0,120}maxRequests:\s*60/,
    );
  });

  it('F6: AuthContext aligns isAdmin and isHead strictly with bootstrapped Head or verified /admins/{uid}', () => {
    const authSrc = readText('src/context/AuthContext.tsx');
    assert.match(authSrc, /isHead\s*=\s*isBootstrappedHead \|\| \(emailVerified && isAdminFlag && profile\?\.role === 'head'\);/);
    assert.match(authSrc, /isAdmin\s*=\s*isBootstrappedHead \|\| \(emailVerified && isAdminFlag\);/);
    assert.equal(authSrc.includes("profile?.role === 'admin' || profile?.role === 'head'"), false);
    assert.match(authSrc, /catch\s*\(error\)\s*\{[\s\S]{0,220}setIsAdminFlag\(false\);/);
  });

  it('F7: announcementStore uses crypto.randomUUID() for lease owners with zero Math.random()', () => {
    const storeSrc = readText('server/announcementStore.ts');
    assert.equal(storeSrc.includes('Math.random()'), false);
    assert.match(storeSrc, /crypto\.randomUUID\(\)/);
    assert.match(storeSrc, /crypto\.randomBytes\(16\)\.toString\('hex'\)/);
  });

  it('F8: bounce/complaint webhook prefers stored recipientEmailHash over differing payload email and falls back when absent', async () => {
    const storedEmail = 'stored.real@example.com';
    const spoofedEmail = 'different.payload@example.com';
    const storedHash = hashEmailForSuppression(storedEmail, VALID_TEST_SUPP_SALT);
    const spoofedHash = hashEmailForSuppression(spoofedEmail, VALID_TEST_SUPP_SALT);

    const db = createInMemoryFirestore({
      'announcementDeliveries/deliv_f8_a': {
        announcementId: 'ann_f8',
        enquiryId: 'enq_f8_a',
        status: 'accepted',
        providerMessageId: 'msg_f8_a',
        recipientEmailHash: storedHash,
      },
      'announcementDeliveries/deliv_f8_b': {
        announcementId: 'ann_f8',
        enquiryId: 'enq_f8_b',
        status: 'accepted',
        providerMessageId: 'msg_f8_b',
      },
    });

    await recordEmailWebhookEventWithDb(db, {
      eventId: 'evt_f8_a',
      eventType: 'email.bounced',
      providerMessageId: 'msg_f8_a',
      recipientEmail: spoofedEmail,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      disallowedSalts: [projectId],
    });
    assert.equal(db.store.has(`emailSuppressionList/${storedHash}`), true);
    assert.equal(db.store.has(`emailSuppressionList/${spoofedHash}`), false);

    await recordEmailWebhookEventWithDb(db, {
      eventId: 'evt_f8_b',
      eventType: 'email.complained',
      providerMessageId: 'msg_f8_b',
      recipientEmail: spoofedEmail,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      disallowedSalts: [projectId],
    });
    assert.equal(db.store.has(`emailSuppressionList/${spoofedHash}`), true);
  });

  it('I1: dispatchAnnouncementSendWithDb verifies lease ownership before creating in-app notifications', async () => {
    const db = createInMemoryFirestore({
      'announcements/ann_i1': {
        type: 'admissions_reopening',
        title: 'Lease Check Before In-App',
        body: 'Verify ownership before notifications.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        targetMode: 'all',
        notifyInApp: true,
        status: 'draft',
      },
      'enquiries/enq_i1': {
        fullName: 'Student I1',
        email: 'i1@example.com',
        educationLevel: 'school',
        emailConsent: true,
      },
      'profiles/parent_i1': { role: 'parent', status: 'approved' },
    });

    const result = await dispatchAnnouncementSendWithDb(db, {
      announcementId: 'ann_i1',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: VALID_TEST_UNSUB_SECRET,
      suppressionSalt: VALID_TEST_SUPP_SALT,
      env: VALID_TEST_ENV,
      disallowedSalts: [projectId],
      skipSpacing: true,
      sendEmailFn: async () => {
        // Steal the announcement lease right as email completes, before createInAppAnnouncements runs
        const ann = db.store.get('announcements/ann_i1');
        if (ann) {
          ann.status = 'recovering';
          ann.leaseOwner = 'stolen_before_inapp';
        }
        return { ok: true, status: 'accepted', providerMessageId: 'msg_i1', retryable: false };
      },
    });

    assert.equal(result.leaseLost, true);
    const createdNotifs = Array.from(db.store.keys()).filter((k) => k.startsWith('notifications/'));
    assert.equal(createdNotifs.length, 0);
  });

  it('I2: assertValidStoreSecrets returns trimmed secrets used consistently for hashing and unsubscribe lookups', async () => {
    const trimmedSalt = 't'.repeat(36);
    const paddedSalt = `  ${trimmedSalt}  `;
    const trimmedUnsub = 'u'.repeat(36);
    const paddedUnsub = `\t${trimmedUnsub}\n`;

    const normalized = assertValidStoreSecrets({
      unsubscribeSecret: paddedUnsub,
      suppressionSalt: paddedSalt,
      disallowedSalts: [projectId],
      env: { NODE_ENV: 'production' },
    });
    assert.equal(normalized.unsubscribeSecret, trimmedUnsub);
    assert.equal(normalized.suppressionSalt, trimmedSalt);

    const email = 'trimcheck@example.com';
    const expectedHash = hashEmailForSuppression(email, trimmedSalt);
    const db = createInMemoryFirestore({
      'enquiries/enq_i2': {
        fullName: 'Trim Check',
        email,
        educationLevel: 'school',
        emailConsent: true,
        emailUnsubscribed: false,
      },
    });

    await applyUnsubscribeRecordWithDb(db, {
      enquiryId: 'enq_i2',
      email,
      suppressionSalt: paddedSalt,
      disallowedSalts: [projectId],
      env: { NODE_ENV: 'production' },
    });
    assert.equal(db.store.has(`emailSuppressionList/${expectedHash}`), true);

    const status = await readUnsubscribeStatusWithDb(db, {
      enquiryId: 'enq_i2',
      email,
      suppressionSalt: trimmedSalt,
      disallowedSalts: [projectId],
      env: { NODE_ENV: 'production' },
    });
    assert.equal(status.alreadyUnsubscribed, true);

    const preview = await computeEligiblePreviewWithDb(
      db,
      { targetMode: 'all', targetLevels: [], selectedEnquiryIds: [] },
      paddedSalt,
      { disallowedSalts: [projectId], env: { NODE_ENV: 'production' } },
    );
    assert.equal(preview.eligibleCount, 0);
    assert.equal(preview.totalExcluded, 1);
  });
});

describe('Regression: pre-production completion PL-1..PL-5 & behavioral checks', () => {
  const projectId = 'fundamental-effort-rm2sj';

  it('PL-1 & PL-4: verifyResendWebhookSignature trims padded whsec_ secrets and server passes process.env', () => {
    const rawKey = Buffer.alloc(32, 0x5a);
    const whsec = `whsec_${rawKey.toString('base64')}`;
    const paddedWhsec = `  \t${whsec}\n  `;
    const nowMs = 1_700_200_000_000;
    const timestamp = String(Math.floor(nowMs / 1000));
    const svixId = 'msg_pl4_123';
    const rawBody = Buffer.from(JSON.stringify({ type: 'email.delivered', data: { email_id: 'em_1' } }));
    const sig = crypto
      .createHmac('sha256', rawKey)
      .update(`${svixId}.${timestamp}.${rawBody.toString('utf8')}`)
      .digest('base64');

    assert.equal(
      verifyResendWebhookSignature(
        rawBody,
        { svixId, svixTimestamp: timestamp, svixSignature: `v1,${sig}` },
        paddedWhsec,
        nowMs,
      ),
      true,
    );
    assert.equal(
      verifyResendWebhookSignature(
        rawBody,
        { svixId, svixTimestamp: timestamp, svixSignature: `v1,${sig}` },
        '   ',
        nowMs,
      ),
      false,
    );

    const serverSrc = readText('server.ts');
    assert.match(serverSrc, /isValidWebhookSecret\(webhookSecret,\s*DISALLOWED_SECRET_VALUES,\s*process\.env\)/);
  });

  it('PL-5 & F2 behavioral: createAnnouncementDraft rejects invalid secrets before touching Firestore and routes return 503', async () => {
    await assert.rejects(
      () =>
        createAnnouncementDraft({} as any, {
          type: 'admissions_reopening',
          title: 'Official Reopening',
          body: 'Admissions are reopening soon with full guidance.',
          applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
          targetMode: 'all',
          targetLevels: [],
          selectedEnquiryIds: [],
          notifyInApp: false,
          actorUid: 'head_uid',
          actorEmail: 'gslk7880@gmail.com',
          suppressionSalt: projectId,
          disallowedSalts: [projectId],
          env: { NODE_ENV: 'development' },
        }),
      /SECRETS_NOT_CONFIGURED/,
    );

    await assert.rejects(
      () =>
        createAnnouncementDraft({} as any, {
          type: 'admissions_reopening',
          title: 'Official Reopening',
          body: 'Admissions are reopening soon with full guidance.',
          applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
          targetMode: 'all',
          targetLevels: [],
          selectedEnquiryIds: [],
          notifyInApp: false,
          actorUid: 'head_uid',
          actorEmail: 'gslk7880@gmail.com',
          suppressionSalt: 's'.repeat(24),
          disallowedSalts: [projectId],
          env: { NODE_ENV: 'production' },
        }),
      /SECRETS_NOT_CONFIGURED/,
    );

    const serverSrc = readText('server.ts');
    const previewMatch = serverSrc.match(
      /app\.post\(\s*'\/api\/announcements\/eligible-preview',[\s\S]{0,2400}err\.message === 'SECRETS_NOT_CONFIGURED'[\s\S]{0,200}res\.status\(503\)/,
    );
    const createMatch = serverSrc.match(
      /app\.post\(\s*'\/api\/announcements',[\s\S]{0,2400}err\.message === 'SECRETS_NOT_CONFIGURED'[\s\S]{0,200}res\.status\(503\)/,
    );
    assert.ok(previewMatch, 'Expected eligible-preview route to return 503 for SECRETS_NOT_CONFIGURED');
    assert.ok(createMatch, 'Expected create announcement route to return 503 for SECRETS_NOT_CONFIGURED');
  });

  it('F8 privacy behavioral: hash mismatch warning omits raw email and full hashes while logging deliveryId and prefixes', async () => {
    const storedEmail = 'private.stored@example.com';
    const spoofedEmail = 'private.spoofed@example.com';
    const storedHash = hashEmailForSuppression(storedEmail, VALID_TEST_SUPP_SALT);
    const spoofedHash = hashEmailForSuppression(spoofedEmail, VALID_TEST_SUPP_SALT);

    const db = createInMemoryFirestore({
      'announcementDeliveries/deliv_f8_log': {
        announcementId: 'ann_f8_log',
        enquiryId: 'enq_f8_log',
        status: 'accepted',
        providerMessageId: 'msg_f8_log',
        recipientEmailHash: storedHash,
      },
    });

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map((a) => String(a)).join(' '));
    };
    try {
      await recordEmailWebhookEventWithDb(db, {
        eventId: 'evt_f8_log',
        eventType: 'email.bounced',
        providerMessageId: 'msg_f8_log',
        recipientEmail: spoofedEmail,
        suppressionSalt: VALID_TEST_SUPP_SALT,
        disallowedSalts: [projectId],
      });
    } finally {
      console.warn = origWarn;
    }

    const mismatchLog = warnings.find((w) => w.includes('webhook_recipient_hash_mismatch'));
    assert.ok(mismatchLog, 'Expected webhook_recipient_hash_mismatch warning to be logged');
    assert.equal(mismatchLog.includes(storedEmail), false);
    assert.equal(mismatchLog.includes(spoofedEmail), false);
    assert.equal(mismatchLog.includes(storedHash), false);
    assert.equal(mismatchLog.includes(spoofedHash), false);
    assert.equal(mismatchLog.includes('deliv_f8_log'), true);
    assert.equal(mismatchLog.includes(storedHash.slice(0, 10)), true);
    assert.equal(mismatchLog.includes(spoofedHash.slice(0, 10)), true);
  });

  it('I2 behavioral: dispatch and retry normalize padded unsubscribeSecret and suppressionSalt consistently', async () => {
    const trimmedSalt = 'k'.repeat(36);
    const paddedSalt = `  ${trimmedSalt}  `;
    const trimmedUnsub = 'v'.repeat(36);
    const paddedUnsub = `\t${trimmedUnsub}\n`;
    const email = 'normalized.recipient@example.com';
    const expectedHash = hashEmailForSuppression(email, trimmedSalt);

    const db = createInMemoryFirestore({
      'announcements/ann_i2_norm': {
        type: 'admissions_reopening',
        title: 'Normalized Secrets Test',
        body: 'Testing trimmed secrets across dispatch and retry flows.',
        applicationUrl: 'https://srigayatrilearning.ai.studio/apply',
        targetMode: 'all',
        notifyInApp: false,
        status: 'draft',
      },
      'enquiries/enq_i2_norm': {
        fullName: 'Normalized Student',
        email,
        educationLevel: 'school',
        emailConsent: true,
      },
    });

    const capturedUrls: string[] = [];
    let attempt = 0;
    await dispatchAnnouncementSendWithDb(db, {
      announcementId: 'ann_i2_norm',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: paddedUnsub,
      suppressionSalt: paddedSalt,
      env: VALID_TEST_ENV,
      disallowedSalts: [projectId],
      skipSpacing: true,
      sendEmailFn: async (params) => {
        attempt += 1;
        capturedUrls.push(params.unsubscribeUrl || '');
        if (attempt === 1) {
          return { ok: false, status: 'failed', errorCode: 'PROVIDER_503', errorMessage: 'temp error', retryable: true };
        }
        return { ok: true, status: 'accepted', providerMessageId: 'msg_i2_ok', retryable: false };
      },
    });

    const deliv = db.store.get('announcementDeliveries/ann_i2_norm_enq_i2_norm');
    assert.equal(deliv?.recipientEmailHash, expectedHash);
    assert.equal(deliv?.status, 'failed');
    assert.equal(deliv?.retryable, true);

    await retryFailedAnnouncementDeliveriesWithDb(db, {
      announcementId: 'ann_i2_norm',
      actorUid: 'head_uid',
      actorEmail: 'gslk7880@gmail.com',
      unsubscribeSecret: paddedUnsub,
      suppressionSalt: paddedSalt,
      env: VALID_TEST_ENV,
      disallowedSalts: [projectId],
      skipSpacing: true,
      sendEmailFn: async (params) => {
        capturedUrls.push(params.unsubscribeUrl || '');
        return { ok: true, status: 'accepted', providerMessageId: 'msg_i2_retry_ok', retryable: false };
      },
    });

    assert.equal(capturedUrls.length, 2);
    for (const urlStr of capturedUrls) {
      const parsed = new URL(urlStr);
      const token = parsed.searchParams.get('token');
      assert.ok(token, 'Expected unsubscribe URL to include token query param');
      const verified = verifyUnsubscribeToken(token, trimmedUnsub);
      assert.equal(verified.valid, true);
      assert.equal(verified.enquiryId, 'enq_i2_norm');
      assert.equal(verified.email, email);
    }
    assert.equal(db.store.get('announcementDeliveries/ann_i2_norm_enq_i2_norm')?.status, 'accepted');
    assert.equal(db.store.get('announcementDeliveries/ann_i2_norm_enq_i2_norm')?.recipientEmailHash, expectedHash);
  });

  it('PL-2 & PL-3: AuthContext clears stale admin state across UID switches and dashboard surfaces status errors and filters', () => {
    const authSrc = readText('src/context/AuthContext.tsx');
    assert.match(authSrc, /lastLoadedUidRef/);
    assert.match(authSrc, /profileRequestIdRef/);
    assert.match(authSrc, /setProfile\(null\);\s*setIsAdminFlag\(false\);/);

    const dashSrc = readText('src/components/head/HeadAnnouncementsTab.tsx');
    assert.match(dashSrc, /setStatusError\(/);
    assert.match(dashSrc, /Email Provider Status Unavailable/);
    assert.match(dashSrc, /a\.status === 'sending' \|\| a\.status === 'recovering'/);
    assert.match(dashSrc, /sendSummary\.unknownOutcomeCount/);
    assert.match(dashSrc, /deliveryStatusFilter/);
    assert.match(dashSrc, /Not auto-retried/);
  });
});




