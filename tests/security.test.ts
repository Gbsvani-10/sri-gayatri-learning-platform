import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  authorizeAiRole,
  computeRazorpayPaymentSignature,
  extractFirestoreField,
  IdempotencyLedger,
  safeTimingEqualHex,
  SlidingWindowRateLimiter,
  validateAuthoritativePayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../server/security.ts';
import {
  DEFAULT_CENTRE_SETTINGS,
  CATALOG_FALLBACK_COURSES,
  EDUCATION_LEVEL_ORDER,
  formatCourseFee,
} from '../src/lib/constants.ts';
import {
  evaluatePasswordPolicy,
  formatFriendlyAuthError,
  isResetNonEnumeratingCode,
  isValidEmailFormat,
} from '../src/lib/authHelpers.ts';

test('safeTimingEqualHex rejects mismatched lengths, empty values, and tampered hex', () => {
  const valid = crypto.createHash('sha256').update('sample').digest('hex');
  assert.equal(safeTimingEqualHex(valid, valid), true);
  assert.equal(safeTimingEqualHex('', valid), false);
  assert.equal(safeTimingEqualHex(valid, ''), false);
  assert.equal(safeTimingEqualHex(valid, valid.slice(0, -1)), false);
  const flipped = valid.slice(0, -1) + (valid.endsWith('0') ? '1' : '0');
  assert.equal(safeTimingEqualHex(valid, flipped), false);
});

test('Razorpay payment signature verification accepts valid HMAC and rejects tampering', () => {
  const secret = 'test_razorpay_secret_value';
  const orderId = 'order_SG123456';
  const paymentId = 'pay_SG987654';
  const sig = computeRazorpayPaymentSignature(orderId, paymentId, secret);

  assert.equal(verifyRazorpayPaymentSignature(orderId, paymentId, sig, secret), true);
  assert.equal(verifyRazorpayPaymentSignature(orderId, 'pay_TAMPERED', sig, secret), false);
  assert.equal(verifyRazorpayPaymentSignature('order_OTHER', paymentId, sig, secret), false);
  assert.equal(verifyRazorpayPaymentSignature(orderId, paymentId, sig, 'wrong_secret'), false);
  assert.equal(verifyRazorpayPaymentSignature('', paymentId, sig, secret), false);
});

test('Razorpay webhook HMAC verification enforces exact raw body bytes', () => {
  const webhookSecret = 'whsec_test_raw_body_only';
  const rawString = '{"event":"payment.captured",  "payload":{"payment":{"entity":{"id":"pay_123"}}}}';
  const rawBody = Buffer.from(rawString, 'utf8');
  const expectedSig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');

  // Exact raw bytes pass
  assert.equal(verifyRazorpayWebhookSignature(rawBody, expectedSig, webhookSecret), true);

  // Re-serialized JSON (whitespace stripped by JSON.stringify(req.body)) MUST fail
  const reserialized = Buffer.from(JSON.stringify(JSON.parse(rawString)), 'utf8');
  assert.equal(verifyRazorpayWebhookSignature(reserialized, expectedSig, webhookSecret), false);

  // Empty buffer or wrong secret fails
  assert.equal(verifyRazorpayWebhookSignature(Buffer.alloc(0), expectedSig, webhookSecret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, expectedSig, 'wrong_secret'), false);
});

test('IdempotencyLedger deduplicates replay events cleanly', () => {
  const ledger = new IdempotencyLedger(60_000, 100);
  assert.equal(ledger.record('evt_001'), true);
  assert.equal(ledger.has('evt_001'), true);
  assert.equal(ledger.record('evt_001'), false);
  assert.equal(ledger.record('evt_002'), true);
});

test('SlidingWindowRateLimiter throttles per UID and resets after window expires', () => {
  const limiter = new SlidingWindowRateLimiter(1_000, 3);
  const t0 = 10_000;
  assert.equal(limiter.allow('uid_a', t0), true);
  assert.equal(limiter.allow('uid_a', t0 + 100), true);
  assert.equal(limiter.allow('uid_a', t0 + 200), true);
  assert.equal(limiter.allow('uid_a', t0 + 300), false);
  // Independent bucket for another user
  assert.equal(limiter.allow('uid_b', t0 + 300), true);
  // Window expiry restores quota
  assert.equal(limiter.allow('uid_a', t0 + 1_100), true);
});

test('authorizeAiRole derives privileges strictly from verified backend state', () => {
  // Unverified email always denied even for bootstrapped head
  assert.equal(authorizeAiRole({ role: 'head', status: 'approved' }, true, true, false).allowed, false);

  // Bootstrapped head allowed
  assert.deepEqual(authorizeAiRole(null, true, false, true), { allowed: true, effectiveRole: 'head' });

  // Sub-admin doc allowed
  assert.deepEqual(authorizeAiRole(null, false, true, true), { allowed: true, effectiveRole: 'admin' });

  // Missing, pending, rejected, suspended profiles denied
  assert.equal(authorizeAiRole(null, false, false, true).allowed, false);
  assert.equal(authorizeAiRole({ role: 'student', status: 'pending' }, false, false, true).allowed, false);
  assert.equal(authorizeAiRole({ role: 'teacher', status: 'rejected' }, false, false, true).allowed, false);
  assert.equal(authorizeAiRole({ role: 'student', status: 'suspended' }, false, false, true).allowed, false);

  // Parents denied AI assistant access
  assert.equal(authorizeAiRole({ role: 'parent', status: 'approved' }, false, false, true).allowed, false);

  // Approved student and teacher allowed with trusted role
  assert.deepEqual(authorizeAiRole({ role: 'student', status: 'approved' }, false, false, true), {
    allowed: true,
    effectiveRole: 'student',
  });
  assert.deepEqual(authorizeAiRole({ role: 'teacher', status: 'approved' }, false, false, true), {
    allowed: true,
    effectiveRole: 'teacher',
  });
});

test('validateAuthoritativePayment enforces ownership and computes true due amount', () => {
  const account = {
    id: 'fee_1',
    studentId: 'student_alice',
    studentName: 'Alice',
    courseTitle: 'Intermediate MPC',
    totalFee: 15000,
    paidAmount: 5000,
    dueAmount: 10000,
    status: 'partial',
  };

  // Cross-student attack blocked
  assert.equal(validateAuthoritativePayment(account, 'student_bob', false, false).allowed, false);

  // Owner student, linked parent, and admin allowed with authoritative amount
  assert.deepEqual(validateAuthoritativePayment(account, 'student_alice', false, false), {
    allowed: true,
    amountInr: 10000,
  });
  assert.deepEqual(validateAuthoritativePayment(account, 'parent_of_alice', false, true), {
    allowed: true,
    amountInr: 10000,
  });
  assert.deepEqual(validateAuthoritativePayment(account, 'admin_uid', true, false), {
    allowed: true,
    amountInr: 10000,
  });

  // Tampered stored dueAmount exceeding (totalFee - paidAmount) is capped by computedDue
  const tamperedAccount = { ...account, dueAmount: 999999 };
  assert.equal(validateAuthoritativePayment(tamperedAccount, 'student_alice', false, false).amountInr, 10000);

  // Fully paid account rejected
  const paidAccount = { ...account, paidAmount: 15000, dueAmount: 0, status: 'paid' };
  assert.equal(validateAuthoritativePayment(paidAccount, 'student_alice', false, false).allowed, false);
});

test('extractFirestoreField parses typed Firestore REST fields safely', () => {
  const fields = {
    role: { stringValue: 'student' },
    dueAmount: { integerValue: '4500' },
    partialFee: { doubleValue: 125.5 },
    active: { booleanValue: true },
    empty: { nullValue: null },
  };
  assert.equal(extractFirestoreField(fields, 'role'), 'student');
  assert.equal(extractFirestoreField(fields, 'dueAmount'), 4500);
  assert.equal(extractFirestoreField(fields, 'partialFee'), 125.5);
  assert.equal(extractFirestoreField(fields, 'active'), true);
  assert.equal(extractFirestoreField(fields, 'empty'), null);
  assert.equal(extractFirestoreField(fields, 'missing'), null);
});

test('business info accurately reflects historical Visweswarayapuram status with no fictional fees or contacts', () => {
  assert.equal(DEFAULT_CENTRE_SETTINGS.admissionsOpen, false);
  assert.equal(DEFAULT_CENTRE_SETTINGS.classesRunning, false);
  assert.match(DEFAULT_CENTRE_SETTINGS.statusMessage, /Visweswarayapuram, Andhra Pradesh/);
  assert.match(DEFAULT_CENTRE_SETTINGS.statusMessage, /not currently running/i);
  assert.doesNotMatch(DEFAULT_CENTRE_SETTINGS.address, /Hyderabad/i);
  assert.doesNotMatch(DEFAULT_CENTRE_SETTINGS.phone, /\d{5}/);
  assert.doesNotMatch(DEFAULT_CENTRE_SETTINGS.email, /@/);

  for (const course of CATALOG_FALLBACK_COURSES) {
    assert.equal(course.monthlyFee, 0);
    assert.equal(formatCourseFee(course.monthlyFee), 'Upon enquiry');
  }
});

test('server.ts mounts raw webhook parser before express.json() and strips client role trust', () => {
  const serverSource = fs.readFileSync('server.ts', 'utf8');
  const rawIdx = serverSource.indexOf("express.raw({ type: 'application/json'");
  const jsonIdx = serverSource.indexOf('app.use(express.json(');
  assert.ok(rawIdx > -1, 'Expected express.raw() middleware for webhook route');
  assert.ok(jsonIdx > -1, 'Expected express.json() middleware');
  assert.ok(rawIdx < jsonIdx, 'express.raw() webhook route must be mounted BEFORE express.json()');

  const aiPanel = fs.readFileSync('src/components/AiAssistantPanel.tsx', 'utf8');
  assert.doesNotMatch(aiPanel, /body:\s*JSON\.stringify\([^)]*portalRole/);

  const studentPortal = fs.readFileSync('src/pages/portals/StudentPortal.tsx', 'utf8');
  assert.doesNotMatch(studentPortal, /amountInr:\s*Number/);
});

test('catalog defines all 6 education levels in exact order, 7 exact course codes, and rules permit kindergarten & primary', () => {
  assert.deepEqual(EDUCATION_LEVEL_ORDER, [
    'kindergarten',
    'primary',
    'school',
    'intermediate',
    'undergraduate',
    'postgraduate',
  ]);

  assert.deepEqual(
    CATALOG_FALLBACK_COURSES.map((c) => c.code),
    [
      'SG-KG-01',
      'SG-PRI-01',
      'SG-SCH-01',
      'SG-INT-MPC',
      'SG-INT-BIPC',
      'SG-UG-CS',
      'SG-PG-01',
    ],
  );

  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /'kindergarten'/);
  assert.match(rules, /'primary'/);
});

test('authHelpers enforces email format, strong password policy, and friendly non-leaking errors', () => {
  assert.equal(isValidEmailFormat('student@example.com'), true);
  assert.equal(isValidEmailFormat('bad-email'), false);
  assert.equal(isValidEmailFormat('missing@domain'), false);
  assert.equal(isValidEmailFormat(''), false);

  assert.equal(evaluatePasswordPolicy('short1A').valid, false);
  assert.equal(evaluatePasswordPolicy('alllowercase1').valid, false);
  assert.equal(evaluatePasswordPolicy('ALLUPPERCASE1').valid, false);
  assert.equal(evaluatePasswordPolicy('NoNumbersHere').valid, false);
  assert.equal(evaluatePasswordPolicy('StrongPass1').valid, true);

  assert.match(formatFriendlyAuthError({ code: 'auth/invalid-email' }, 'login'), /valid email/i);
  assert.match(formatFriendlyAuthError({ code: 'auth/wrong-password' }, 'login'), /incorrect email or password/i);
  assert.match(formatFriendlyAuthError({ code: 'auth/user-not-found' }, 'login'), /incorrect email or password/i);
  assert.match(formatFriendlyAuthError({ code: 'auth/email-already-in-use' }, 'signup'), /already exists/i);
  assert.match(formatFriendlyAuthError({ code: 'auth/weak-password' }, 'signup'), /8 characters/i);
  assert.match(formatFriendlyAuthError({ code: 'auth/user-disabled' }, 'login'), /disabled/i);
  assert.match(formatFriendlyAuthError({ code: 'auth/network-request-failed' }, 'login'), /network/i);
  assert.match(formatFriendlyAuthError({ code: 'auth/operation-not-allowed' }, 'login'), /Firebase Console/i);

  assert.equal(isResetNonEnumeratingCode({ code: 'auth/user-not-found' }), true);
  assert.equal(isResetNonEnumeratingCode({ code: 'auth/invalid-credential' }), true);
  assert.equal(isResetNonEnumeratingCode({ code: 'auth/network-request-failed' }), false);
});


