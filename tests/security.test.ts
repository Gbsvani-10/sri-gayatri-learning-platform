import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  authorizeAiRole,
  computeRateLimitBucketKey,
  computeRazorpayPaymentSignature,
  DEFAULT_RAZORPAY_TIMEOUT_MS,
  deriveRazorpayWebhookEventId,
  extractFirestoreField,
  hashClientKey,
  IdempotencyLedger,
  isFetchTimeoutError,
  isOnlinePaymentAllowed,
  isPaymentTransitionAllowed,
  isValidRazorpayWebhookSecret,
  normalizeEnquiryDedupKey,
  normalizeIntakeDedupKey,
  resolveRateLimitSalt,
  safeTimingEqualHex,
  SlidingWindowRateLimiter,
  validateAuthoritativePayment,
  validatePaymentOwnership,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../server/security.ts';
import {
  buildPublicHealthResponse,
  isAdmissionStatusOpen,
  isPayloadWithinLimit,
  isWaitingListOpen,
  publicAdmissionSchema,
  publicEnquirySchema,
  publicWaitingListSchema,
} from '../server/intakeValidation.ts';
import { sanitizeLogMeta, scrubSensitiveText } from '../server/logger.ts';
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
  computeFeeAccountBalances,
  computeSubmissionFingerprint,
  generateOfflineStudentId,
  generateReferenceCode,
  getAdmissionBadgeMeta,
  isTeacherProfilePubliclyEligible,
  normalizeLevelMap,
  reconcileCounters,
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
  assert.match(rules, /match \/enquiries\/\{enquiryId\}[\s\S]*?allow create: if isValidId\(enquiryId\) &&[\s\S]*?isAdmin\(\)/);
  assert.match(rules, /match \/admissionApplications\/\{applicationId\}[\s\S]*?allow create: if isValidId\(applicationId\) &&[\s\S]*?isAdmin\(\) &&[\s\S]*?isAdmissionOpen\(\)/);
  assert.match(rules, /match \/waitingList\/\{entryId\}[\s\S]*?allow create: if isValidId\(entryId\) &&[\s\S]*?isAdmin\(\) &&[\s\S]*?isWaitingListEnabled\(\)/);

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
  assert.match(serverSource, /enforceDistributedRateLimit/);
  assert.match(serverSource, /consumeDurableRateLimit/);
  assert.doesNotMatch(serverSource, /new SlidingWindowRateLimiter/);
  assert.match(serverSource, /candidate\.startsWith\(distPath \+ path\.sep\)/);

  const headAdm = fs.readFileSync('src/components/head/HeadAdmissionsTab.tsx', 'utf8');
  assert.match(headAdm, /canEnrollApplicationStatus\(app\.status\)/);
  assert.match(headAdm, /canEnrollApplicationStatus\(latestApp\.status\)/);
  assert.match(headAdm, /runTransaction/);
});

test('reconcileCounters separates unique active students from batch/course enrollments and detects discrepancies', () => {
  const result = reconcileCounters({
    studentRecords: [
      { studentId: 'S1', educationLevel: 'school', status: 'active' },
      { studentId: 'S1', educationLevel: 'school', status: 'active' }, // duplicate ID ignored
      { studentId: 'S2', educationLevel: 'intermediate', status: 'active' },
      { studentId: 'S3', educationLevel: 'school', status: 'withdrawn' },
    ],
    classes: [
      { id: 'c1', name: 'Maths', courseId: 'SG-SCH-01', enrolledCount: 5 },
      { id: 'c2', name: 'Physics', courseId: 'SG-INT-MPC', enrolledCount: 1 },
    ],
    enrollments: [
      { classId: 'c1', courseId: 'SG-SCH-01', studentId: 'S1', status: 'active' },
      { classId: 'c2', courseId: 'SG-INT-MPC', studentId: 'S1', status: 'active' },
      { classId: 'c2', courseId: 'SG-INT-MPC', studentId: 'S2', status: 'active' },
      { classId: 'c1', courseId: 'SG-SCH-01', studentId: 'S3', status: 'withdrawn' },
      { classId: 'c1', courseId: 'SG-SCH-01', studentId: 'S1', status: 'active' }, // duplicate enrollment ignored
    ],
    waitingList: [
      { status: 'waiting' },
      { status: 'waiting' },
      { status: 'converted' },
    ],
    storedSettings: {
      enrolledCount: 99,
      waitingListCount: 0,
      levelEnrolledCounts: { kindergarten: 0, primary: 0, school: 3, intermediate: 1, undergraduate: 0, postgraduate: 0 },
      courseEnrolledCounts: { 'SG-SCH-01': 1, 'SG-INT-MPC': 0 },
    },
  });

  assert.equal(result.actualTotalActiveStudents, 2);
  assert.equal(result.actualLevelActiveStudents.school, 1);
  assert.equal(result.actualLevelActiveStudents.intermediate, 1);
  assert.equal(result.actualCourseActiveEnrollments['SG-SCH-01'], 1);
  assert.equal(result.actualCourseActiveEnrollments['SG-INT-MPC'], 2);
  assert.equal(result.actualBatchCounts.c1, 1);
  assert.equal(result.actualBatchCounts.c2, 2);
  assert.equal(result.actualWaitingListCount, 2);
  assert.ok(result.discrepancies.some((d) => d.scope === 'total_students'));
  assert.ok(result.discrepancies.some((d) => d.scope === 'level_students' && d.key === 'school'));
  assert.ok(result.discrepancies.some((d) => d.scope === 'course_enrollments' && d.key === 'SG-INT-MPC'));
  assert.ok(result.discrepancies.some((d) => d.scope === 'waiting_list'));
  assert.ok(result.discrepancies.some((d) => d.scope === 'batch_enrollments'));
});

test('computeFeeAccountBalances handles free courses, waivers, partial payments, and prevents negative dues', () => {
  assert.deepEqual(computeFeeAccountBalances({ totalFee: 0, paidAmount: 0, isFreeCourse: true }), {
    totalFee: 0,
    paidAmount: 0,
    waivedAmount: 0,
    dueAmount: 0,
    status: 'free',
  });
  assert.deepEqual(computeFeeAccountBalances({ totalFee: 5000, paidAmount: 0, waivedAmount: 5000 }), {
    totalFee: 5000,
    paidAmount: 0,
    waivedAmount: 5000,
    dueAmount: 0,
    status: 'waived',
  });
  assert.deepEqual(computeFeeAccountBalances({ totalFee: 5000, paidAmount: 2000, waivedAmount: 1000 }), {
    totalFee: 5000,
    paidAmount: 2000,
    waivedAmount: 1000,
    dueAmount: 2000,
    status: 'partial',
  });
  assert.deepEqual(computeFeeAccountBalances({ totalFee: 5000, paidAmount: 3000, waivedAmount: 2000 }), {
    totalFee: 5000,
    paidAmount: 3000,
    waivedAmount: 2000,
    dueAmount: 0,
    status: 'paid',
  });
  assert.equal(computeFeeAccountBalances({ totalFee: 1000, paidAmount: 1500, waivedAmount: 0 }).dueAmount, 0);
});

test('payment ownership, linked student IDs, waivers/free courses, and state transitions are enforced', () => {
  assert.equal(validatePaymentOwnership('S1', 'S1').valid, true);
  assert.equal(validatePaymentOwnership('S1', 'S2').valid, false);
  assert.equal(validatePaymentOwnership('', 'S1').valid, false);

  const freeAcc = {
    id: 'f_free',
    studentId: 'STU-100',
    studentName: 'Student',
    courseTitle: 'Free Course',
    totalFee: 0,
    paidAmount: 0,
    dueAmount: 0,
    isFreeCourse: true,
    status: 'free',
  };
  assert.equal(validateAuthoritativePayment(freeAcc, 'uid_stu', false, false, 'STU-100').allowed, false);

  const waivedAcc = {
    id: 'f_waiv',
    studentId: 'STU-100',
    studentName: 'Student',
    courseTitle: 'Waived Course',
    totalFee: 4000,
    paidAmount: 1000,
    waivedAmount: 1500,
    dueAmount: 1500,
    status: 'partial',
  };
  assert.deepEqual(validateAuthoritativePayment(waivedAcc, 'uid_stu', false, false, 'STU-100'), {
    allowed: true,
    amountInr: 1500,
  });
  assert.equal(validateAuthoritativePayment(waivedAcc, 'uid_other', false, false, 'STU-999').allowed, false);

  assert.equal(isPaymentTransitionAllowed('pending_verification', 'verified'), true);
  assert.equal(isPaymentTransitionAllowed('authorized', 'verified'), true);
  assert.equal(isPaymentTransitionAllowed('authorized', 'failed'), true);
  assert.equal(isPaymentTransitionAllowed('verified', 'refunded'), true);
  assert.equal(isPaymentTransitionAllowed('verified', 'verified'), false);
  assert.equal(isPaymentTransitionAllowed('failed', 'verified'), false);
  assert.equal(isPaymentTransitionAllowed('refunded', 'verified'), false);
});

test('enquiry dedup key normalization, client key hashing, and structured log redaction work safely', () => {
  const k1 = normalizeEnquiryDedupKey({
    fullName: '  Ravi  Kumar ',
    phone: '+91 98765-43210',
    educationLevel: 'School',
    subject: 'Mathematics ',
  });
  const k2 = normalizeEnquiryDedupKey({
    fullName: 'ravi kumar',
    phone: '919876543210',
    educationLevel: 'school',
    subject: 'mathematics',
  });
  const k3 = normalizeEnquiryDedupKey({
    fullName: 'ravi kumar',
    phone: '919876543210',
    educationLevel: 'school',
    subject: 'science',
  });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.equal(k1.length, 32);

  assert.equal(hashClientKey('127.0.0.1'), hashClientKey('127.0.0.1'));
  assert.notEqual(hashClientKey('127.0.0.1'), hashClientKey('10.0.0.1'));
  assert.doesNotMatch(hashClientKey('192.168.1.5'), /192\.168/);

  const redacted = sanitizeLogMeta({
    orderId: 'order_123',
    secret: 'super_secret',
    razorpay_signature: 'deadbeef',
    idToken: 'eyJ...',
    email: 'parent@example.com',
    phone: '+919999999999',
    message: 'private message',
    nested: { apiKey: 'AIzaSy123', safe: 'ok' },
  });
  assert.equal(redacted.orderId, 'order_123');
  assert.equal(redacted.secret, '[REDACTED]');
  assert.equal(redacted.razorpay_signature, '[REDACTED]');
  assert.equal(redacted.idToken, '[REDACTED]');
  assert.equal(redacted.email, '[REDACTED]');
  assert.equal(redacted.phone, '[REDACTED]');
  assert.equal(redacted.message, '[REDACTED]');
  assert.deepEqual(redacted.nested, { apiKey: '[REDACTED]', safe: 'ok' });
});

test('rules, portals, and server enforce Master Prompt 2 isolation, durable store fail-closed, and zero-enrollment guards', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /match \/studentAccountLinks\/\{accountUid\}/);
  assert.match(rules, /match \/classAccess\/\{accessId\}/);
  assert.match(rules, /match \/paymentOrders\/\{orderId\}/);
  assert.match(rules, /match \/webhookEvents\/\{eventId\}/);
  assert.match(rules, /match \/enquiryDedup\/\{dedupId\}/);
  assert.match(rules, /function isTeacherAssignedToClass\(/);
  assert.match(rules, /function isStudentEnrolledInClass\(/);
  assert.match(rules, /get\(\/databases\/\$\(database\)\/documents\/feeAccounts\/\$\(incoming\(\)\.feeAccountId\)\)\.data\.studentId == incoming\(\)\.studentId/);

  const studentPortal = fs.readFileSync('src/pages/portals/StudentPortal.tsx', 'utf8');
  assert.doesNotMatch(studentPortal, /enrolledClassIds\.size === 0 \|\|/);
  assert.match(studentPortal, /studentAccountLinks/);
  assert.match(studentPortal, /openRazorpayCheckout/);

  const parentPortal = fs.readFileSync('src/pages/portals/ParentPortal.tsx', 'utf8');
  assert.doesNotMatch(parentPortal, /enrolledClassIds\.size === 0 \|\|/);
  assert.match(parentPortal, /openRazorpayCheckout/);

  const serverSource = fs.readFileSync('server.ts', 'utf8');
  assert.match(serverSource, /app\.post\('\/api\/enquiries'/);
  assert.match(serverSource, /DurableStoreUnavailableError/);
  assert.match(serverSource, /durablePaymentStoreAvailable/);
  assert.match(serverSource, /pendingCapture:\s*true/);
  assert.match(serverSource, /payment\.failed/);
  assert.match(serverSource, /payment\.refunded/);
  assert.doesNotMatch(serverSource, /new IdempotencyLedger/);

  const durableStore = fs.readFileSync('server/durableStore.ts', 'utf8');
  assert.match(durableStore, /DURABLE_STORE_UNAVAILABLE|DurableStoreUnavailableError/);

  const headPortal = fs.readFileSync('src/pages/portals/HeadPortal.tsx', 'utf8');
  assert.doesNotMatch(headPortal, /catch[\s\S]{0,120}setDoc\(doc\(db,\s*'settings',\s*'public'\)/);
});

test('Master Prompt 3: EnquiryPage removes unsafe fallback, ParentPortal routes via /api/enquiries, and rate limiter keys avoid raw IPs', () => {
  const enquiryPage = fs.readFileSync('src/pages/EnquiryPage.tsx', 'utf8');
  assert.doesNotMatch(enquiryPage, /collection\(db,\s*'enquiries'\)/);
  assert.match(enquiryPage, /fetch\('\/api\/enquiries'/);
  assert.match(enquiryPage, /temporarily unavailable/i);

  const parentPortal = fs.readFileSync('src/pages/portals/ParentPortal.tsx', 'utf8');
  assert.doesNotMatch(parentPortal, /collection\(db,\s*'enquiries'\)/);
  assert.match(parentPortal, /fetch\('\/api\/enquiries'/);

  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /match \/rateLimits\/\{bucketId\}[\s\S]*?allow read, write: if false;/);

  const durableStore = fs.readFileSync('server/durableStore.ts', 'utf8');
  assert.match(durableStore, /export async function consumeDurableRateLimit/);
  assert.match(durableStore, /interestRegistrationEnabled/);

  const now = 1_700_000_000_000;
  const b1 = computeRateLimitBucketKey('enq_min', '203.0.113.42', 'test-salt', 60_000, now);
  const b2 = computeRateLimitBucketKey('enq_min', '203.0.113.42', 'test-salt', 60_000, now + 1000);
  const b3 = computeRateLimitBucketKey('enq_min', '203.0.113.43', 'test-salt', 60_000, now);
  assert.equal(b1.bucketId, b2.bucketId);
  assert.notEqual(b1.bucketId, b3.bucketId);
  assert.doesNotMatch(b1.bucketId, /203\.0\.113/);
  assert.ok(b1.expiresAtMs > b1.windowStartMs);

  const serverSource = fs.readFileSync('server.ts', 'utf8');
  assert.match(serverSource, /distributedRateLimiterAvailable/);
});

test('Regression M5: resolveRateLimitSalt fails closed without reusing projectId', () => {
  const projectId = 'fundamental-effort-rm2sj';
  assert.equal(resolveRateLimitSalt({ NODE_ENV: 'production' }, [projectId]), null);
  assert.equal(resolveRateLimitSalt({ NODE_ENV: 'production', RATE_LIMIT_SALT: 'too_short_salt_123456' }, [projectId]), null);
  assert.equal(resolveRateLimitSalt({ NODE_ENV: 'development', RATE_LIMIT_SALT: projectId }, [projectId]), null);
  assert.equal(resolveRateLimitSalt({ NODE_ENV: 'production', RATE_LIMIT_SALT: 'r'.repeat(40) }, [projectId]), 'r'.repeat(40));

  const serverSource = fs.readFileSync('server.ts', 'utf8');
  assert.equal(serverSource.includes('process.env.RATE_LIMIT_SALT || firebaseConfig.projectId'), false);
  assert.ok(serverSource.includes('resolveRateLimitSalt(process.env, DISALLOWED_SECRET_VALUES)'));
});

test('Regression L3: scrubSensitiveText and sanitizeLogMeta redact embedded tokens and API keys in free-text strings', () => {
  const raw =
    'Request failed with key re_1234567890abcdef whsec_abcdef1234567890 AIzaSyD1234567890abcdefghij sk-1234567890abcdefghij Bearer eyJhbGciOiJIUzI1NiJ9.payload url=https://example.com/unsubscribe?token=abc.def&x=1';
  const scrubbed = scrubSensitiveText(raw);
  assert.equal(scrubbed.includes('re_1234567890abcdef'), false);
  assert.equal(scrubbed.includes('whsec_abcdef1234567890'), false);
  assert.equal(scrubbed.includes('AIzaSyD1234567890abcdefghij'), false);
  assert.equal(scrubbed.includes('sk-1234567890abcdefghij'), false);
  assert.equal(scrubbed.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(scrubbed.includes('abc.def'), false);

  const meta = sanitizeLogMeta({ reason: raw, ok: true });
  assert.equal(meta.ok, true);
  assert.equal(String(meta.reason).includes('re_[REDACTED]'), true);
  assert.equal(String(meta.reason).includes('token=[REDACTED]'), true);
});

test('Regression PL-6: isOnlinePaymentAllowed fails closed when disabled unless explicit admin test mode is enabled', () => {
  // Online payments disabled
  assert.equal(isOnlinePaymentAllowed(false, false, false), false);
  assert.equal(isOnlinePaymentAllowed(false, false, true), false);
  assert.equal(isOnlinePaymentAllowed(false, true, false), false);
  assert.equal(isOnlinePaymentAllowed(false, true, true), true);

  // Online payments enabled
  assert.equal(isOnlinePaymentAllowed(true, false, false), true);
  assert.equal(isOnlinePaymentAllowed(true, false, true), true);
  assert.equal(isOnlinePaymentAllowed(true, true, false), true);
  assert.equal(isOnlinePaymentAllowed(true, true, true), true);

  const serverSource = fs.readFileSync('server.ts', 'utf8');
  assert.match(
    serverSource,
    /const allowAdminPaymentTest = process\.env\.ALLOW_ADMIN_PAYMENT_TEST === 'true';\s*if \(!isOnlinePaymentAllowed\(onlinePaymentsEnabled, isAdmin, allowAdminPaymentTest\)\)/,
  );
  assert.equal(serverSource.includes('if (!onlinePaymentsEnabled && !isAdmin)'), false);

  const envExample = fs.readFileSync('.env.example', 'utf8');
  assert.match(envExample, /ALLOW_ADMIN_PAYMENT_TEST=false/);
});

test('Issue 1: public admission & waiting-list APIs enforce strict schemas, dedup, closed gates, and remove direct browser writes', () => {
  // Valid admission payload accepted
  const validAdm = publicAdmissionSchema.safeParse({
    studentName: 'Test Student',
    parentName: 'Test Parent',
    contactPhone: '9876543210',
    email: 'parent@example.com',
    educationLevel: 'school',
    currentClass: 'Class 9',
    subjectsInterested: 'Mathematics',
    preferredLanguage: 'both',
    learningMode: 'group',
    learningMethod: 'offline',
    message: 'Checking availability',
    consentToContact: true,
    website: '',
  });
  assert.equal(validAdm.success, true);

  // Forged privileged fields MUST be rejected (.strict())
  const baseAdm = {
    studentName: 'Test Student',
    parentName: 'Test Parent',
    contactPhone: '9876543210',
    educationLevel: 'school',
    currentClass: 'Class 9',
    subjectsInterested: 'Mathematics',
    consentToContact: true,
  };
  for (const extra of [
    { status: 'approved' },
    { status: 'enrolled' },
    { reviewNotes: 'self-approved' },
    { assignedBatchId: 'batch_1' },
    { assignedTeacherId: 'tch_1' },
    { linkedStudentRecordId: 'stu_1' },
    { submittedByUid: 'spoofed_uid' },
    { paymentStatus: 'verified' },
    { createdAt: '2026-01-01T00:00:00Z' },
  ]) {
    assert.equal(publicAdmissionSchema.safeParse({ ...baseAdm, ...extra }).success, false);
  }

  // Waiting-list strict schema rejects forged status / privileged fields and requires consent
  const validWl = publicWaitingListSchema.safeParse({
    studentName: 'Test Student',
    parentName: 'Test Parent',
    contactPhone: '9876543210',
    educationLevel: 'school',
    consentToContact: true,
  });
  assert.equal(validWl.success, true);
  assert.equal(
    publicWaitingListSchema.safeParse({
      studentName: 'Test Student',
      parentName: 'Test Parent',
      contactPhone: '9876543210',
      educationLevel: 'school',
      consentToContact: true,
      status: 'converted',
    }).success,
    false,
  );
  assert.equal(
    publicWaitingListSchema.safeParse({
      studentName: 'Test Student',
      parentName: 'Test Parent',
      contactPhone: '9876543210',
      educationLevel: 'school',
      consentToContact: false,
    }).success,
    false,
  );

  // Payload size guard
  assert.equal(isPayloadWithinLimit({ studentName: 'A' }, '128'), true);
  assert.equal(isPayloadWithinLimit({ studentName: 'A' }, '65536'), false);
  assert.equal(isPayloadWithinLimit({ message: 'x'.repeat(40_000) }, undefined), false);

  // Authoritative closed/enabled status checks
  assert.equal(isAdmissionStatusOpen(null), false);
  assert.equal(isAdmissionStatusOpen({ admissionStatus: 'closed', admissionsOpen: true }), false);
  assert.equal(isAdmissionStatusOpen({ admissionStatus: 'full', admissionsOpen: false }), false);
  assert.equal(isAdmissionStatusOpen({ admissionStatus: 'open', admissionsOpen: true }), true);
  assert.equal(isAdmissionStatusOpen({ admissionsOpen: true }), true);
  assert.equal(isWaitingListOpen(null), false);
  assert.equal(isWaitingListOpen({ waitingListEnabled: false }), false);
  assert.equal(isWaitingListOpen({ waitingListEnabled: true }), true);

  // Dedup keys are normalized, kind-separated, and hashed (no raw phone/name)
  const k1 = normalizeIntakeDedupKey('admission', { studentName: '  Ravi Kumar ', contactPhone: '+91 98765 43210', educationLevel: 'school', currentClass: 'Class 8' });
  const k2 = normalizeIntakeDedupKey('admission', { studentName: 'ravi kumar', contactPhone: '919876543210', educationLevel: 'school', currentClass: 'class  8' });
  const kWl = normalizeIntakeDedupKey('waiting_list', { studentName: 'ravi kumar', contactPhone: '919876543210', educationLevel: 'school', currentClass: 'class  8' });
  assert.equal(k1, k2);
  assert.notEqual(k1, kWl);
  assert.match(k1, /^adm_[0-9a-f]{32}$/);
  assert.match(kWl, /^wl_[0-9a-f]{32}$/);
  assert.doesNotMatch(k1, /ravi|98765/i);

  // Frontend EnquiryPage MUST NOT write directly to Firestore
  const enquiryPage = fs.readFileSync('src/pages/EnquiryPage.tsx', 'utf8');
  assert.doesNotMatch(enquiryPage, /from 'firebase\/firestore'/);
  assert.doesNotMatch(enquiryPage, /collection\(db,\s*'admissionApplications'\)/);
  assert.doesNotMatch(enquiryPage, /collection\(db,\s*'waitingList'\)/);
  assert.match(enquiryPage, /fetch\('\/api\/admissions'/);
  assert.match(enquiryPage, /fetch\('\/api\/waiting-list'/);

  // Backend routes enforce rate limits, size limits, dedup, and optional verified UID
  const serverSource = fs.readFileSync('server.ts', 'utf8');
  assert.match(serverSource, /app\.post\('\/api\/admissions'/);
  assert.match(serverSource, /app\.post\('\/api\/waiting-list'/);
  assert.match(serverSource, /recordAdmissionApplicationWithDedup/);
  assert.match(serverSource, /recordWaitingListWithDedup/);
  assert.match(serverSource, /adm_min/);
  assert.match(serverSource, /wl_min/);
  assert.match(serverSource, /adminAuth\.verifyIdToken/);
});

test('Issue 5: public /api/health returns minimal liveness only and /api/admin/diagnostics requires Head/Admin auth + rate limit', () => {
  assert.deepEqual(buildPublicHealthResponse(), { status: 'ok' });

  const serverSource = fs.readFileSync('server.ts', 'utf8');
  const healthStart = serverSource.indexOf("app.get('/api/health'");
  assert.ok(healthStart > -1);
  const healthBlock = serverSource.slice(healthStart, healthStart + 260);
  assert.match(healthBlock, /buildPublicHealthResponse\(\)/);
  assert.match(healthBlock, /Cache-Control', 'no-store'/);
  assert.doesNotMatch(healthBlock, /GEMINI_API_KEY|RAZORPAY_|EMAIL_|configWarnings|durablePaymentStore|RATE_LIMIT_SALT/);

  const diagMatch = serverSource.match(
    /app\.get\(\s*'\/api\/admin\/diagnostics',\s*requireAuth,\s*requireHeadOrAdmin,[\s\S]{0,1600}/,
  );
  assert.ok(diagMatch, 'Expected /api/admin/diagnostics guarded by requireAuth and requireHeadOrAdmin');
  assert.match(diagMatch[0], /enforceDistributedRateLimit/);
  assert.match(diagMatch[0], /adm_diag_min/);
  assert.match(diagMatch[0], /Cache-Control', 'no-store'/);
  assert.doesNotMatch(diagMatch[0], /configWarnings|secretValue|apiKey:/i);
});

test('Issue 3: public pages and AI grounding state historical school-to-M.Tech. range without claiming Kindergarten as historical', () => {
  const home = fs.readFileSync('src/pages/HomePage.tsx', 'utf8');
  const info = fs.readFileSync('src/pages/InfoPages.tsx', 'utf8');
  const html = fs.readFileSync('index.html', 'utf8');
  const serverSource = fs.readFileSync('server.ts', 'utf8');

  assert.doesNotMatch(home, /KG–M\.Tech\./);
  assert.doesNotMatch(home, /from Kindergarten through M\.Tech\./i);
  assert.doesNotMatch(home, /from Kindergarten\/School through M\.Tech\./i);
  assert.doesNotMatch(info, /Across Kindergarten\/School through M\.Tech\./i);
  assert.doesNotMatch(info, /from Kindergarten\/School level through M\.Tech\./i);
  assert.doesNotMatch(serverSource, /from Kindergarten through M\.Tech\./i);
  assert.match(home, /school level through M\.Tech\./i);
  assert.match(info, /school level through M\.Tech\./i);
  assert.match(html, /school level through M\.Tech\./i);
  assert.match(home, /Kindergarten \(Proposed\)/);
});

test('Regression M-1: Razorpay webhook validates secret strength, trims whitespace, rate-limits before HMAC, and prevents event ID collisions', () => {
  const projectId = 'fundamental-effort-rm2sj';
  const devEnv = { NODE_ENV: 'development' } as NodeJS.ProcessEnv;
  const prodEnv = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;

  // Empty, whitespace-only, short, and disallowed secrets rejected
  assert.equal(isValidRazorpayWebhookSecret(undefined, [projectId], devEnv), false);
  assert.equal(isValidRazorpayWebhookSecret('', [projectId], devEnv), false);
  assert.equal(isValidRazorpayWebhookSecret('   \t\n  ', [projectId], devEnv), false);
  assert.equal(isValidRazorpayWebhookSecret('short_secret', [projectId], devEnv), false);
  assert.equal(isValidRazorpayWebhookSecret(projectId, [projectId], devEnv), false);
  assert.equal(isValidRazorpayWebhookSecret(`  ${projectId}  `, [projectId], devEnv), false);

  // Dev requires >= 16 trimmed chars; production requires >= 32 trimmed chars
  assert.equal(isValidRazorpayWebhookSecret('a'.repeat(16), [projectId], devEnv), true);
  assert.equal(isValidRazorpayWebhookSecret(`  ${'a'.repeat(15)}  `, [projectId], devEnv), false);
  assert.equal(isValidRazorpayWebhookSecret('a'.repeat(31), [projectId], prodEnv), false);
  assert.equal(isValidRazorpayWebhookSecret(`  ${'a'.repeat(32)}  `, [projectId], prodEnv), true);

  // Webhook signature verification trims secret and rejects whitespace-only secret
  const paddedSecret = `  ${'w'.repeat(32)}  `;
  const rawBody = Buffer.from('{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_1"}}}}', 'utf8');
  const sig = crypto.createHmac('sha256', 'w'.repeat(32)).update(rawBody).digest('hex');
  assert.equal(verifyRazorpayWebhookSignature(rawBody, sig, paddedSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, sig, '   '), false);

  // Event ID derivation honors sanitized header and avoids *_none collisions via SHA-256 fallback
  assert.equal(
    deriveRazorpayWebhookEventId('  evt_rzp:123/456  ', 'payment.captured', 'pay_1', rawBody),
    'evt_rzp_123_456',
  );
  const bodyA = Buffer.from('{"event":"payment.failed","seq":1}', 'utf8');
  const bodyB = Buffer.from('{"event":"payment.failed","seq":2}', 'utf8');
  const idA1 = deriveRazorpayWebhookEventId(undefined, 'payment.failed', undefined, bodyA);
  const idA2 = deriveRazorpayWebhookEventId('', 'payment.failed', undefined, bodyA);
  const idB = deriveRazorpayWebhookEventId(undefined, 'payment.failed', undefined, bodyB);
  assert.equal(idA1, idA2); // Identical retry deduplicates
  assert.notEqual(idA1, idB); // Distinct events never collide
  assert.doesNotMatch(idA1, /_none$/);
  assert.match(idA1, /^payment_failed_body_[0-9a-f]{24}$/);

  // server.ts validates secret, checks rate limit salt, rate-limits BEFORE HMAC, and uses event ID helper
  const serverSource = fs.readFileSync('server.ts', 'utf8');
  const whStart = serverSource.indexOf("'/api/payments/razorpay/webhook'");
  assert.ok(whStart > -1);
  const whEnd = serverSource.indexOf('app.use(express.json(', whStart);
  assert.ok(whEnd > whStart);
  const whBlock = serverSource.slice(whStart, whEnd);

  assert.match(whBlock, /isValidRazorpayWebhookSecret\(webhookSecret, DISALLOWED_SECRET_VALUES, process\.env\)/);
  assert.match(whBlock, /status\(503\)/);
  assert.match(whBlock, /if \(!RATE_LIMIT_SALT\)/);
  assert.match(whBlock, /RATE_LIMIT_SALT_NOT_CONFIGURED/);
  const rlIdx = whBlock.indexOf("scope: 'rzp_wh_min'");
  const hmacIdx = whBlock.indexOf('verifyRazorpayWebhookSignature(');
  assert.ok(rlIdx > -1 && hmacIdx > -1 && rlIdx < hmacIdx, 'Webhook rate limit must run before HMAC verification');
  assert.match(whBlock, /deriveRazorpayWebhookEventId\(/);
  assert.match(whBlock, /recordCapturedPaymentTx/);
  assert.match(whBlock, /recordWebhookFailureTx/);
  assert.match(whBlock, /recordWebhookRefundTx/);
});

test('Regression M-2: Razorpay verify rate-limits requests and all Razorpay fetch calls enforce timeouts with safe errors', () => {
  assert.equal(DEFAULT_RAZORPAY_TIMEOUT_MS, 15_000);

  const timeoutErr = new Error('The operation timed out.');
  timeoutErr.name = 'TimeoutError';
  const abortErr = new Error('The operation was aborted.');
  abortErr.name = 'AbortError';
  assert.equal(isFetchTimeoutError(timeoutErr), true);
  assert.equal(isFetchTimeoutError(abortErr), true);
  assert.equal(isFetchTimeoutError(new Error('network reset')), false);
  assert.equal(isFetchTimeoutError('TimeoutError'), false);

  const serverSource = fs.readFileSync('server.ts', 'utf8');

  // create-order uses timeout, returns 504 on timeout, and avoids echoing upstream error description
  const coStart = serverSource.indexOf("app.post('/api/payments/razorpay/create-order'");
  const verifyStart = serverSource.indexOf("app.post('/api/payments/razorpay/verify'");
  assert.ok(coStart > -1 && verifyStart > coStart);
  const coBlock = serverSource.slice(coStart, verifyStart);
  assert.match(coBlock, /signal:\s*AbortSignal\.timeout\(DEFAULT_RAZORPAY_TIMEOUT_MS\)/);
  assert.match(coBlock, /if \(isFetchTimeoutError\(err\)\)[\s\S]{0,120}status\(504\)/);
  assert.doesNotMatch(coBlock, /res\.status\(502\)\.json\(\{\s*error:\s*data\.error\?\.description/);

  // verify applies distributed rate limit per user UID, timeouts on both upstream fetches, 504 handling, and captured-only credit
  const verifyEnd = serverSource.indexOf("app.get('/api/public-teachers'", verifyStart);
  assert.ok(verifyEnd > verifyStart);
  const verifyBlock = serverSource.slice(verifyStart, verifyEnd);
  const vRlIdx = verifyBlock.indexOf("scope: 'rzp_verify_min'");
  const vHmacIdx = verifyBlock.indexOf('verifyRazorpayPaymentSignature(');
  assert.ok(vRlIdx > -1 && vHmacIdx > -1 && vRlIdx < vHmacIdx, 'Verify rate limit must run before HMAC verification');
  const timeoutMatches = verifyBlock.match(/AbortSignal\.timeout\(DEFAULT_RAZORPAY_TIMEOUT_MS\)/g) || [];
  assert.equal(timeoutMatches.length, 2, 'Both Razorpay order and payment GET fetches must enforce timeout');
  assert.match(verifyBlock, /if \(isFetchTimeoutError\(err\)\)[\s\S]{0,120}status\(504\)/);
  assert.match(verifyBlock, /if \(paymentData\.status === 'authorized'\)/);
  assert.match(verifyBlock, /recordPendingAuthorizedPaymentTx/);
  assert.match(verifyBlock, /pendingCapture:\s*true/);
  assert.match(verifyBlock, /if \(paymentData\.status !== 'captured'\)/);
});

test('Regression M-3: public /api/enquiries enforces 32 KB payload limit and strict Zod schema rejecting forged fields', () => {
  const validEnquiry = {
    enquiryCode: 'SGT-ENQ-2026-AB12',
    fullName: 'Ravi Kumar',
    parentName: 'Suresh Kumar',
    email: 'parent@example.com',
    phone: '9876543210',
    educationLevel: 'school',
    currentClass: 'Class 9',
    subject: 'Mathematics',
    preferredLanguage: 'both',
    learningMode: 'group',
    learningMethod: 'offline',
    message: 'Interested in future updates.',
    consentToContact: true,
    emailConsent: true,
    website: '',
  };
  assert.equal(publicEnquirySchema.safeParse(validEnquiry).success, true);

  // emailConsent=true requires valid email
  assert.equal(publicEnquirySchema.safeParse({ ...validEnquiry, email: '' }).success, false);
  assert.equal(publicEnquirySchema.safeParse({ ...validEnquiry, email: '', emailConsent: false }).success, true);

  // Unexpected/privileged fields rejected by .strict()
  for (const extra of [
    { status: 'resolved' },
    { emailSuppressed: true },
    { emailUnsubscribed: true },
    { role: 'head' },
    { createdAt: '2026-01-01T00:00:00Z' },
    { submittedByUid: 'spoofed' },
  ]) {
    assert.equal(publicEnquirySchema.safeParse({ ...validEnquiry, ...extra }).success, false);
  }

  // Size limit guard catches >32 KB header or body
  assert.equal(isPayloadWithinLimit(validEnquiry, '512'), true);
  assert.equal(isPayloadWithinLimit(validEnquiry, '32769'), false);
  assert.equal(isPayloadWithinLimit({ ...validEnquiry, message: 'x'.repeat(35_000) }, undefined), false);

  // server.ts wires size check (413) and strict schema in /api/enquiries
  const serverSource = fs.readFileSync('server.ts', 'utf8');
  const enqStart = serverSource.indexOf("app.post('/api/enquiries'");
  assert.ok(enqStart > -1);
  const enqBlock = serverSource.slice(enqStart, enqStart + 1800);
  assert.match(enqBlock, /isPayloadWithinLimit\(req\.body, req\.headers\['content-length'\]\)[\s\S]{0,120}status\(413\)/);
  assert.match(enqBlock, /publicEnquirySchema\.safeParse\(req\.body\)/);
});

test('Regression L-1: README documents actual announcement retry route and blocked transitive lifecycle scripts', () => {
  const readme = fs.readFileSync('README.md', 'utf8');
  assert.match(readme, /\/api\/announcements\/:id\/retry`/);
  assert.doesNotMatch(readme, /\/api\/announcements\/:id\/retry-failed/);
  assert.match(readme, /protobufjs@7\.6\.6/);
  assert.match(readme, /@firebase\/util@1\.15\.4/);
  assert.match(readme, /intentionally \*\*not\*\* auto-trusted or executed by default/i);
});
