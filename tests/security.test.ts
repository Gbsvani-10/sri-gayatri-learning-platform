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
import {
  buildCsvDocument,
  canEnrollApplicationStatus,
  checkCapacityAllowsEnrollment,
  computeAvailableSeats,
  computeSubmissionFingerprint,
  generateOfflineStudentId,
  generateReferenceCode,
  getAdmissionBadgeMeta,
  isTeacherProfilePubliclyEligible,
  normalizeLevelMap,
  resolveAdmissionStatus,
  sanitizeCsvCell,
} from '../src/lib/admissions.ts';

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
  assert.equal(DEFAULT_CENTRE_SETTINGS.admissionStatus, 'closed');
  assert.equal(DEFAULT_CENTRE_SETTINGS.classesRunning, false);
  assert.equal(DEFAULT_CENTRE_SETTINGS.offlinePaymentsEnabled, false);
  assert.equal(DEFAULT_CENTRE_SETTINGS.onlinePaymentsEnabled, false);
  assert.equal(DEFAULT_CENTRE_SETTINGS.waitingListEnabled, false);
  assert.equal(DEFAULT_CENTRE_SETTINGS.intakeCapacityTotal, 0);
  assert.match(DEFAULT_CENTRE_SETTINGS.statusMessage, /Visweswarayapuram, Andhra Pradesh/);
  assert.match(DEFAULT_CENTRE_SETTINGS.statusMessage, /not currently active/i);
  assert.doesNotMatch(DEFAULT_CENTRE_SETTINGS.address, /Hyderabad/i);
  assert.doesNotMatch(DEFAULT_CENTRE_SETTINGS.phone, /\d{5}/);
  assert.doesNotMatch(DEFAULT_CENTRE_SETTINGS.email, /@/);

  for (const course of CATALOG_FALLBACK_COURSES) {
    assert.equal(course.monthlyFee, 0);
    assert.equal(formatCourseFee(course.monthlyFee), 'Upon enquiry');
  }
});

test('server.ts mounts raw webhook parser before express.json(), gates online payments, and strips client role trust', () => {
  const serverSource = fs.readFileSync('server.ts', 'utf8');
  const rawIdx = serverSource.indexOf("express.raw({ type: 'application/json'");
  const jsonIdx = serverSource.indexOf('app.use(express.json(');
  assert.ok(rawIdx > -1, 'Expected express.raw() middleware for webhook route');
  assert.ok(jsonIdx > -1, 'Expected express.json() middleware');
  assert.ok(rawIdx < jsonIdx, 'express.raw() webhook route must be mounted BEFORE express.json()');
  assert.match(serverSource, /onlinePaymentsEnabled/);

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

test('admissions helpers handle 3-state status, legacy fallback, badge CTAs, and capacity checks', () => {
  assert.equal(resolveAdmissionStatus({ admissionsOpen: false }), 'closed');
  assert.equal(resolveAdmissionStatus({ admissionsOpen: true }), 'open');
  assert.equal(resolveAdmissionStatus({ admissionStatus: 'full', admissionsOpen: true }), 'full');
  assert.equal(resolveAdmissionStatus({ admissionStatus: 'closed', admissionsOpen: true }), 'closed');

  assert.equal(getAdmissionBadgeMeta('closed').ctaHref, '/enquiry');
  assert.equal(getAdmissionBadgeMeta('open').ctaHref, '/apply');
  assert.equal(getAdmissionBadgeMeta('full', false).ctaHref, '/enquiry');
  assert.equal(getAdmissionBadgeMeta('full', false).ctaLabel, 'Register Your Interest');
  assert.equal(getAdmissionBadgeMeta('full', true).ctaHref, '/waiting-list');
  assert.equal(getAdmissionBadgeMeta('full', true).ctaLabel, 'Join Waiting List');

  assert.equal(canEnrollApplicationStatus('pending'), false);
  assert.equal(canEnrollApplicationStatus('rejected'), false);
  assert.equal(canEnrollApplicationStatus('withdrawn'), false);
  assert.equal(canEnrollApplicationStatus('enrolled'), false);
  assert.equal(canEnrollApplicationStatus('approved'), true);

  assert.equal(isTeacherProfilePubliclyEligible({ isPublic: true, approvalStatus: 'pending', publicationConsent: true }), false);
  assert.equal(isTeacherProfilePubliclyEligible({ isPublic: true, approvalStatus: 'approved', publicationConsent: false }), false);
  assert.equal(isTeacherProfilePubliclyEligible({ isPublic: false, approvalStatus: 'approved', publicationConsent: true }), false);
  assert.equal(isTeacherProfilePubliclyEligible({ isPublic: true, approvalStatus: 'approved', publicationConsent: true }), true);

  // Unconfigured capacity returns null so numbers are never fabricated
  assert.equal(computeAvailableSeats(0, 0), null);
  assert.equal(computeAvailableSeats(undefined, 5), null);
  assert.equal(computeAvailableSeats(20, 7), 13);
  assert.equal(computeAvailableSeats(10, 15), 0);

  assert.equal(checkCapacityAllowsEnrollment({ totalCapacity: 0, totalEnrolled: 5 }).allowed, true);
  assert.equal(checkCapacityAllowsEnrollment({ totalCapacity: 10, totalEnrolled: 10 }).allowed, false);
  assert.equal(checkCapacityAllowsEnrollment({ totalCapacity: 20, totalEnrolled: 5, levelCapacity: 4, levelEnrolled: 4 }).allowed, false);
  assert.equal(checkCapacityAllowsEnrollment({ totalCapacity: 20, totalEnrolled: 5, batchCapacity: 8, batchEnrolled: 8 }).allowed, false);
  assert.equal(checkCapacityAllowsEnrollment({ totalCapacity: 20, totalEnrolled: 5, levelCapacity: 10, levelEnrolled: 4, batchCapacity: 8, batchEnrolled: 3 }).allowed, true);
});

test('admissions helpers sanitize CSV formulas, normalize level maps, and generate unique IDs/fingerprints', () => {
  assert.equal(sanitizeCsvCell('=CMD("calc")'), '"\'=CMD(""calc"")"');
  assert.equal(sanitizeCsvCell('+1+1'), '"\'+1+1"');
  assert.equal(sanitizeCsvCell('-100'), '"\'-100"');
  assert.equal(sanitizeCsvCell('@SUM(A1)'), '"\'@SUM(A1)"');
  assert.equal(sanitizeCsvCell('Normal Name'), '"Normal Name"');

  const csv = buildCsvDocument(['Name', 'Note'], [['=evil', 'ok "quoted"']]);
  assert.equal(csv, '"Name","Note"\r\n"\'=evil","ok ""quoted"""');

  assert.deepEqual(normalizeLevelMap({ kindergarten: -2, school: 5 }), {
    kindergarten: 0,
    primary: 0,
    school: 5,
    intermediate: 0,
    undergraduate: 0,
    postgraduate: 0,
  });

  const enqRef = generateReferenceCode('ENQ');
  const appRef = generateReferenceCode('APP');
  const wlRef = generateReferenceCode('WL');
  assert.match(enqRef, /^SGT-ENQ-\d{4}-[A-Z0-9]+$/);
  assert.match(appRef, /^SGT-APP-\d{4}-[A-Z0-9]+$/);
  assert.match(wlRef, /^SGT-WL-\d{4}-[A-Z0-9]+$/);

  const stuId = generateOfflineStudentId();
  assert.match(stuId, /^STU-[A-Z0-9]+-[A-Z0-9]+$/);

  const fp1 = computeSubmissionFingerprint('interest', '  Alice  Kumar ', '+91 90000 11111', 'school');
  const fp2 = computeSubmissionFingerprint('interest', 'alice kumar', '919000011111', 'school');
  const fp3 = computeSubmissionFingerprint('application', 'alice kumar', '919000011111', 'school');
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
});

test('firestore.rules enforces admission gates, new collections, and public teacher privacy', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /match \/admissionApplications\/\{applicationId\}/);
  assert.match(rules, /match \/waitingList\/\{entryId\}/);
  assert.match(rules, /match \/studentRecords\/\{studentId\}/);
  assert.match(rules, /match \/teacherProfilesPublic\/\{teacherId\}/);
  assert.match(rules, /function isAdmissionOpen\(\)/);
  assert.match(rules, /function isWaitingListEnabled\(\)/);
  assert.match(rules, /function isInterestEnabled\(\)/);
  assert.match(rules, /allow create: if[\s\S]*?isInterestEnabled\(\)/);
  assert.match(rules, /allow create: if[\s\S]*?isAdmissionOpen\(\)/);
  assert.match(rules, /allow create: if[\s\S]*?isWaitingListEnabled\(\)/);

  // Extract isValidPublicTeacherProfile block and verify email/phone are not permitted fields
  const fnStart = rules.indexOf('function isValidPublicTeacherProfile');
  assert.ok(fnStart > -1, 'Expected isValidPublicTeacherProfile validator');
  const fnBlock = rules.slice(fnStart, fnStart + 800);
  assert.doesNotMatch(fnBlock, /'email'/);
  assert.doesNotMatch(fnBlock, /'phone'/);

  // Audit hardening assertions on rules
  assert.match(rules, /incoming\(\)\.status != 'enrolled' \|\| existing\(\)\.status == 'approved'/);
  assert.match(rules, /existing\(\)\.approvalStatus == 'approved'/);
  assert.match(rules, /existing\(\)\.publicationConsent == true/);
  assert.match(rules, /function isOfflinePaymentsEnabled\(\)/);
  assert.match(rules, /'waived'/);
  assert.match(rules, /'follow_up'/);
  assert.match(rules, /'converted'/);
  assert.match(rules, /accountUid/);

  // Audit hardening assertions on server.ts and HeadAdmissionsTab.tsx
  const serverSource = fs.readFileSync('server.ts', 'utf8');
  assert.match(serverSource, /fetchFirestoreDocAsUser\('settings\/public'/);
  assert.match(serverSource, /paymentOrderLimiter\.allow/);
  assert.match(serverSource, /candidate\.startsWith\(distPath \+ path\.sep\)/);

  const headAdm = fs.readFileSync('src/components/head/HeadAdmissionsTab.tsx', 'utf8');
  assert.match(headAdm, /canEnrollApplicationStatus\(app\.status\)/);
  assert.match(headAdm, /canEnrollApplicationStatus\(latestApp\.status\)/);
});



