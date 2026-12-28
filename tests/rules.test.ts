import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';

/**
 * Genuine Firestore Emulator Authorization Test Suite.
 *
 * IMPORTANT:
 * - This suite executes REAL Firestore client reads/writes against the local Firestore Emulator.
 * - It NEVER skips when the emulator is missing or unreachable; it FAILS explicitly so a missing
 *   emulator can never be misrepresented as a passed authorization test.
 * - Run via: `npm run test:rules:emulator` (requires Java Runtime + Firebase CLI).
 */

const PROJECT_ID = 'sri-gayatri-rules-test';
const HEAD_EMAIL = 'gslk7880@gmail.com';

const HEAD_UID = 'uid_head';
const ADMIN_UID = 'uid_admin';
const TEACHER_A = 'uid_teacher_a';
const TEACHER_B = 'uid_teacher_b';
const STUDENT_A = 'uid_student_a';
const STUDENT_B = 'uid_student_b';
const STUDENT_OFFLINE_LINKED_UID = 'uid_student_linked';
const OFFLINE_STUDENT_ID = 'STU-OFFLINE-100';
const PENDING_STUDENT = 'uid_pending_student';
const PARENT_OF_A = 'uid_parent_a';
const PARENT_UNRELATED = 'uid_parent_other';

const CLASS_ACTIVE_A = 'cls_active_a';
const CLASS_ACTIVE_B = 'cls_active_b';
const CLASS_ARCHIVED_A = 'cls_archived_a';

function parseEmulatorHost(): { host: string; port: number } {
  const raw = (process.env.FIRESTORE_EMULATOR_HOST || '').trim();
  if (!raw) {
    throw new Error(
      'FIRESTORE_EMULATOR_HOST is not set. Start the Firestore Emulator or run `npm run test:rules:emulator` (requires Java). Refusing to skip authorization tests.',
    );
  }
  const idx = raw.lastIndexOf(':');
  if (idx <= 0) {
    throw new Error(`Invalid FIRESTORE_EMULATOR_HOST "${raw}". Expected "host:port".`);
  }
  const host = raw.slice(0, idx);
  const port = Number(raw.slice(idx + 1));
  if (!host || !Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid FIRESTORE_EMULATOR_HOST "${raw}". Expected valid "host:port".`);
  }
  return { host, port };
}

let testEnv: RulesTestEnvironment;

function ctxHead() {
  return testEnv.authenticatedContext(HEAD_UID, { email: HEAD_EMAIL, email_verified: true });
}
function ctxAdmin() {
  return testEnv.authenticatedContext(ADMIN_UID, { email: 'admin@example.com', email_verified: true });
}
function ctxTeacherA() {
  return testEnv.authenticatedContext(TEACHER_A, { email: 'teachera@example.com', email_verified: true });
}
function ctxTeacherB() {
  return testEnv.authenticatedContext(TEACHER_B, { email: 'teacherb@example.com', email_verified: true });
}
function ctxStudentA() {
  return testEnv.authenticatedContext(STUDENT_A, { email: 'studenta@example.com', email_verified: true });
}
function ctxStudentB() {
  return testEnv.authenticatedContext(STUDENT_B, { email: 'studentb@example.com', email_verified: true });
}
function ctxLinkedStudent() {
  return testEnv.authenticatedContext(STUDENT_OFFLINE_LINKED_UID, {
    email: 'linked@example.com',
    email_verified: true,
  });
}
function ctxPendingStudent() {
  return testEnv.authenticatedContext(PENDING_STUDENT, {
    email: 'pending@example.com',
    email_verified: true,
  });
}
function ctxParentA() {
  return testEnv.authenticatedContext(PARENT_OF_A, { email: 'parenta@example.com', email_verified: true });
}
function ctxParentOther() {
  return testEnv.authenticatedContext(PARENT_UNRELATED, {
    email: 'parentother@example.com',
    email_verified: true,
  });
}
function ctxAnon() {
  return testEnv.unauthenticatedContext();
}

async function seedBaseState(overrides?: {
  admissionStatus?: 'closed' | 'open' | 'full';
  offlinePaymentsEnabled?: boolean;
  waitingListEnabled?: boolean;
}) {
  const now = Timestamp.now();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    await setDoc(doc(db, 'admins', ADMIN_UID), {
      uid: ADMIN_UID,
      email: 'admin@example.com',
      displayName: 'Sub Admin',
      title: 'Coordinator',
      permissions: ['manage'],
      createdAt: now,
    });

    await setDoc(doc(db, 'settings', 'public'), {
      admissionsOpen: overrides?.admissionStatus === 'open',
      classesRunning: false,
      admissionStatus: overrides?.admissionStatus ?? 'closed',
      interestRegistrationEnabled: true,
      waitingListEnabled: overrides?.waitingListEnabled ?? false,
      offlinePaymentsEnabled: overrides?.offlinePaymentsEnabled ?? false,
      onlinePaymentsEnabled: false,
      intakeCapacityTotal: 0,
      enrolledCount: 0,
      waitingListCount: 0,
      statusLabel: 'Currently Closed',
      statusMessage: 'Historically operated in Visweswarayapuram, Andhra Pradesh (1995–2012). Currently closed.',
      academicYear: 'N/A',
      phone: 'Pending',
      email: 'Pending',
      address: 'Visweswarayapuram, Andhra Pradesh',
      hours: 'Closed',
      updatedAt: now,
    });

    const profiles: Array<[string, string, string]> = [
      [TEACHER_A, 'teacher', 'approved'],
      [TEACHER_B, 'teacher', 'approved'],
      [STUDENT_A, 'student', 'approved'],
      [STUDENT_B, 'student', 'approved'],
      [STUDENT_OFFLINE_LINKED_UID, 'student', 'approved'],
      [PENDING_STUDENT, 'pending', 'pending'],
      [PARENT_OF_A, 'parent', 'approved'],
      [PARENT_UNRELATED, 'parent', 'approved'],
    ];
    for (const [uid, role, status] of profiles) {
      await setDoc(doc(db, 'profiles', uid), {
        uid,
        email: `${uid}@example.com`,
        displayName: uid,
        requestedRole: role === 'pending' ? 'student' : role,
        role,
        status,
        createdAt: now,
        updatedAt: now,
      });
    }

    await setDoc(doc(db, 'courses', 'course_1'), {
      title: 'School Tuition',
      code: 'SG-SCH-01',
      level: 'school',
      teachingMode: 'both',
      summary: 'All subjects',
      subjects: ['Mathematics'],
      monthlyFee: 0,
      duration: 'Subject to reopening',
      isActive: true,
      createdAt: now,
    });

    await setDoc(doc(db, 'classes', CLASS_ACTIVE_A), {
      name: 'Class 10 Maths',
      courseId: 'course_1',
      courseTitle: 'School Tuition',
      subject: 'Mathematics',
      level: 'school',
      teacherId: TEACHER_A,
      teacherName: 'Teacher A',
      mode: 'group',
      scheduleText: 'TBD',
      room: 'Room 1',
      academicYear: '2026',
      maxStudents: 10,
      enrolledCount: 2,
      isActive: true,
      isArchived: false,
      createdAt: now,
    });

    await setDoc(doc(db, 'classes', CLASS_ACTIVE_B), {
      name: 'Class 10 Science',
      courseId: 'course_1',
      courseTitle: 'School Tuition',
      subject: 'Science',
      level: 'school',
      teacherId: TEACHER_B,
      teacherName: 'Teacher B',
      mode: 'group',
      scheduleText: 'TBD',
      room: 'Room 2',
      academicYear: '2026',
      maxStudents: 10,
      enrolledCount: 1,
      isActive: true,
      isArchived: false,
      createdAt: now,
    });

    await setDoc(doc(db, 'classes', CLASS_ARCHIVED_A), {
      name: 'Archived Class',
      courseId: 'course_1',
      courseTitle: 'School Tuition',
      subject: 'Maths',
      level: 'school',
      teacherId: TEACHER_A,
      teacherName: 'Teacher A',
      mode: 'group',
      scheduleText: 'TBD',
      room: 'Old',
      academicYear: '2025',
      maxStudents: 10,
      enrolledCount: 0,
      isActive: false,
      isArchived: true,
      createdAt: now,
    });

    // Offline canonical student record linked 1:1 to STUDENT_OFFLINE_LINKED_UID
    await setDoc(doc(db, 'studentRecords', OFFLINE_STUDENT_ID), {
      studentId: OFFLINE_STUDENT_ID,
      fullName: 'Offline Learner',
      educationLevel: 'school',
      subjects: ['Mathematics'],
      preferredLanguage: 'both',
      learningMode: 'individual',
      learningMethod: 'offline',
      hasAuthAccount: true,
      accountUid: STUDENT_OFFLINE_LINKED_UID,
      status: 'active',
      enrollmentSource: 'manual',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'studentAccountLinks', STUDENT_OFFLINE_LINKED_UID), {
      accountUid: STUDENT_OFFLINE_LINKED_UID,
      studentId: OFFLINE_STUDENT_ID,
      linkedBy: HEAD_UID,
      linkedAt: now,
    });

    // Enrollments
    await setDoc(doc(db, 'enrollments', `${CLASS_ACTIVE_A}_${STUDENT_A}`), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      courseId: 'course_1',
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      status: 'active',
      createdAt: now,
    });
    await setDoc(doc(db, 'enrollments', `${CLASS_ACTIVE_A}_${OFFLINE_STUDENT_ID}`), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      courseId: 'course_1',
      studentId: OFFLINE_STUDENT_ID,
      studentName: 'Offline Learner',
      teacherId: TEACHER_A,
      status: 'active',
      createdAt: now,
    });
    await setDoc(doc(db, 'enrollments', `${CLASS_ACTIVE_B}_${STUDENT_B}`), {
      classId: CLASS_ACTIVE_B,
      className: 'Class 10 Science',
      courseId: 'course_1',
      studentId: STUDENT_B,
      studentName: 'Student B',
      teacherId: TEACHER_B,
      status: 'active',
      createdAt: now,
    });

    // Parent-student link (Parent A -> Student A and Offline Student)
    await setDoc(doc(db, 'parentStudentLinks', `${PARENT_OF_A}_${STUDENT_A}`), {
      parentId: PARENT_OF_A,
      parentName: 'Parent A',
      studentId: STUDENT_A,
      studentName: 'Student A',
      relationship: 'Parent',
      createdAt: now,
    });
    await setDoc(doc(db, 'parentStudentLinks', `${PARENT_OF_A}_${OFFLINE_STUDENT_ID}`), {
      parentId: PARENT_OF_A,
      parentName: 'Parent A',
      studentId: OFFLINE_STUDENT_ID,
      studentName: 'Offline Learner',
      relationship: 'Parent',
      createdAt: now,
    });

    // Class access grants
    await setDoc(doc(db, 'classAccess', `${CLASS_ACTIVE_A}_${STUDENT_A}`), {
      classId: CLASS_ACTIVE_A,
      uid: STUDENT_A,
      studentId: STUDENT_A,
      accessType: 'student',
      updatedAt: now,
    });
    await setDoc(doc(db, 'classAccess', `${CLASS_ACTIVE_A}_${PARENT_OF_A}`), {
      classId: CLASS_ACTIVE_A,
      uid: PARENT_OF_A,
      studentId: STUDENT_A,
      accessType: 'parent',
      updatedAt: now,
    });
    await setDoc(doc(db, 'classAccess', `${CLASS_ACTIVE_A}_${STUDENT_OFFLINE_LINKED_UID}`), {
      classId: CLASS_ACTIVE_A,
      uid: STUDENT_OFFLINE_LINKED_UID,
      studentId: OFFLINE_STUDENT_ID,
      accessType: 'student',
      updatedAt: now,
    });

    // Existing academic records
    await setDoc(doc(db, 'attendance', 'att_a1'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      date: '2026-12-01',
      status: 'present',
      createdAt: now,
    });
    await setDoc(doc(db, 'attendance', 'att_b1'), {
      classId: CLASS_ACTIVE_B,
      className: 'Class 10 Science',
      studentId: STUDENT_B,
      studentName: 'Student B',
      teacherId: TEACHER_B,
      date: '2026-12-01',
      status: 'present',
      createdAt: now,
    });
    await setDoc(doc(db, 'marks', 'mark_a1'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      examTitle: 'Unit Test 1',
      subject: 'Mathematics',
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      marksObtained: 85,
      maxMarks: 100,
      grade: 'A',
      examDate: '2026-12-01',
      createdAt: now,
    });
    await setDoc(doc(db, 'marks', 'mark_b1'), {
      classId: CLASS_ACTIVE_B,
      className: 'Class 10 Science',
      examTitle: 'Unit Test 1',
      subject: 'Science',
      studentId: STUDENT_B,
      studentName: 'Student B',
      teacherId: TEACHER_B,
      marksObtained: 72,
      maxMarks: 100,
      grade: 'B+',
      examDate: '2026-12-01',
      createdAt: now,
    });
    await setDoc(doc(db, 'assignments', 'asg_a1'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      subject: 'Mathematics',
      teacherId: TEACHER_A,
      title: 'Algebra Homework',
      description: 'Solve chapter 1 problems.',
      dueDate: '2026-12-20',
      maxMarks: 100,
      createdAt: now,
    });
    await setDoc(doc(db, 'assignments', 'asg_b1'), {
      classId: CLASS_ACTIVE_B,
      className: 'Class 10 Science',
      subject: 'Science',
      teacherId: TEACHER_B,
      title: 'Optics Worksheet',
      description: 'Solve worksheet.',
      dueDate: '2026-12-20',
      maxMarks: 50,
      createdAt: now,
    });
    await setDoc(doc(db, 'studyMaterials', 'mat_a1'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      subject: 'Mathematics',
      teacherId: TEACHER_A,
      title: 'Notes 1',
      description: 'Summary',
      resourceUrl: 'https://example.com/notes.pdf',
      fileType: 'PDF',
      createdAt: now,
    });
    await setDoc(doc(db, 'studyMaterials', 'mat_b1'), {
      classId: CLASS_ACTIVE_B,
      className: 'Class 10 Science',
      subject: 'Science',
      teacherId: TEACHER_B,
      title: 'Science Notes',
      description: 'Summary',
      resourceUrl: 'https://example.com/sci.pdf',
      fileType: 'PDF',
      createdAt: now,
    });

    // Fee accounts
    await setDoc(doc(db, 'feeAccounts', 'fee_a1'), {
      studentId: STUDENT_A,
      studentName: 'Student A',
      courseTitle: 'School Tuition',
      academicYear: '2026',
      totalFee: 5000,
      paidAmount: 0,
      waivedAmount: 0,
      dueAmount: 5000,
      isFreeCourse: false,
      status: 'pending',
      updatedAt: now,
    });
    await setDoc(doc(db, 'feeAccounts', 'fee_b1'), {
      studentId: STUDENT_B,
      studentName: 'Student B',
      courseTitle: 'School Tuition',
      academicYear: '2026',
      totalFee: 5000,
      paidAmount: 0,
      waivedAmount: 0,
      dueAmount: 5000,
      isFreeCourse: false,
      status: 'pending',
      updatedAt: now,
    });
    await setDoc(doc(db, 'feeAccounts', 'fee_offline'), {
      studentId: OFFLINE_STUDENT_ID,
      studentName: 'Offline Learner',
      courseTitle: 'School Tuition',
      academicYear: '2026',
      totalFee: 3000,
      paidAmount: 0,
      waivedAmount: 0,
      dueAmount: 3000,
      isFreeCourse: false,
      status: 'pending',
      updatedAt: now,
    });

    // Server-managed collections
    await setDoc(doc(db, 'enquiries', 'enq_1'), {
      enquiryCode: 'SGT-ENQ-2026-TEST1',
      fullName: 'Existing Enquiry',
      phone: '9000000000',
      educationLevel: 'school',
      subject: 'Maths',
      message: 'Test',
      status: 'new',
      createdAt: now,
    });
    await setDoc(doc(db, 'paymentOrders', 'order_a1'), {
      orderId: 'order_a1',
      feeAccountId: 'fee_a1',
      studentId: STUDENT_A,
      payerUid: STUDENT_A,
      amountPaise: 500000,
      amountInr: 5000,
      currency: 'INR',
      receiptNumber: 'REC-1',
      status: 'created',
    });
    await setDoc(doc(db, 'webhookEvents', 'evt_1'), {
      eventId: 'evt_1',
      eventType: 'payment.captured',
      outcome: 'credited',
    });
    await setDoc(doc(db, 'enquiryDedup', 'dedup_1'), {
      createdAt: now,
    });
    await setDoc(doc(db, 'rateLimits', 'bucket_1'), {
      scope: 'enq_min',
      count: 1,
      windowStartMs: Date.now(),
      expiresAt: now,
    });
  });
}

before(async () => {
  const { host, port } = parseEmulatorHost();
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host, port, rules },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedBaseState();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('enquiries: direct public/non-admin create and unauthorized reads denied; admin allowed', async () => {
  const payload = {
    enquiryCode: 'SGT-ENQ-2026-NEW',
    fullName: 'Test Visitor',
    phone: '9876543210',
    educationLevel: 'school',
    subject: 'Mathematics',
    message: 'Checking availability',
    status: 'new',
    createdAt: serverTimestamp(),
  };

  await assertFails(setDoc(doc(ctxAnon().firestore(), 'enquiries', 'enq_anon'), payload));
  await assertFails(setDoc(doc(ctxStudentA().firestore(), 'enquiries', 'enq_stu'), payload));
  await assertFails(setDoc(doc(ctxParentA().firestore(), 'enquiries', 'enq_par'), payload));
  await assertFails(setDoc(doc(ctxTeacherA().firestore(), 'enquiries', 'enq_tch'), payload));

  await assertFails(getDoc(doc(ctxAnon().firestore(), 'enquiries', 'enq_1')));
  await assertFails(getDoc(doc(ctxStudentA().firestore(), 'enquiries', 'enq_1')));
  await assertFails(getDoc(doc(ctxParentA().firestore(), 'enquiries', 'enq_1')));
  await assertFails(getDoc(doc(ctxTeacherA().firestore(), 'enquiries', 'enq_1')));

  // Admin can read, create, update status, and delete
  await assertSucceeds(getDoc(doc(ctxHead().firestore(), 'enquiries', 'enq_1')));
  await assertSucceeds(getDoc(doc(ctxAdmin().firestore(), 'enquiries', 'enq_1')));
  await assertSucceeds(setDoc(doc(ctxHead().firestore(), 'enquiries', 'enq_adm'), payload));
  await assertSucceeds(updateDoc(doc(ctxAdmin().firestore(), 'enquiries', 'enq_1'), { status: 'contacted' }));
  await assertSucceeds(deleteDoc(doc(ctxHead().firestore(), 'enquiries', 'enq_1')));
});

test('parent access: linked student records allowed, unrelated student records denied', async () => {
  const parentA = ctxParentA().firestore();
  const parentOther = ctxParentOther().firestore();

  // Linked child allowed
  await assertSucceeds(getDoc(doc(parentA, 'studentRecords', OFFLINE_STUDENT_ID)));
  await assertSucceeds(getDoc(doc(parentA, 'attendance', 'att_a1')));
  await assertSucceeds(getDoc(doc(parentA, 'marks', 'mark_a1')));
  await assertSucceeds(getDoc(doc(parentA, 'feeAccounts', 'fee_a1')));
  await assertSucceeds(getDoc(doc(parentA, 'assignments', 'asg_a1')));
  await assertSucceeds(getDoc(doc(parentA, 'studyMaterials', 'mat_a1')));

  // Unrelated child denied for Parent A
  await assertFails(getDoc(doc(parentA, 'attendance', 'att_b1')));
  await assertFails(getDoc(doc(parentA, 'marks', 'mark_b1')));
  await assertFails(getDoc(doc(parentA, 'feeAccounts', 'fee_b1')));
  await assertFails(getDoc(doc(parentA, 'assignments', 'asg_b1')));
  await assertFails(getDoc(doc(parentA, 'studyMaterials', 'mat_b1')));

  // Completely unrelated parent denied on Student A and Offline Student
  await assertFails(getDoc(doc(parentOther, 'studentRecords', OFFLINE_STUDENT_ID)));
  await assertFails(getDoc(doc(parentOther, 'attendance', 'att_a1')));
  await assertFails(getDoc(doc(parentOther, 'feeAccounts', 'fee_a1')));
});

test('student access: own records allowed, unrelated student records denied', async () => {
  const stuA = ctxStudentA().firestore();
  const stuB = ctxStudentB().firestore();

  await assertSucceeds(getDoc(doc(stuA, 'attendance', 'att_a1')));
  await assertSucceeds(getDoc(doc(stuA, 'marks', 'mark_a1')));
  await assertSucceeds(getDoc(doc(stuA, 'feeAccounts', 'fee_a1')));
  await assertSucceeds(getDoc(doc(stuA, 'assignments', 'asg_a1')));
  await assertSucceeds(getDoc(doc(stuA, 'studyMaterials', 'mat_a1')));

  await assertFails(getDoc(doc(stuA, 'attendance', 'att_b1')));
  await assertFails(getDoc(doc(stuA, 'marks', 'mark_b1')));
  await assertFails(getDoc(doc(stuA, 'feeAccounts', 'fee_b1')));
  await assertFails(getDoc(doc(stuA, 'assignments', 'asg_b1')));
  await assertFails(getDoc(doc(stuA, 'studyMaterials', 'mat_b1')));

  await assertFails(getDoc(doc(stuB, 'attendance', 'att_a1')));
  await assertFails(getDoc(doc(stuB, 'feeAccounts', 'fee_a1')));
});

test('offline student account linking: linked UID accesses canonical record, unauthorized linking denied', async () => {
  const linkedDb = ctxLinkedStudent().firestore();
  const stuBDb = ctxStudentB().firestore();
  const headDb = ctxHead().firestore();

  // Linked student reads own canonical offline record & link doc
  await assertSucceeds(getDoc(doc(linkedDb, 'studentAccountLinks', STUDENT_OFFLINE_LINKED_UID)));
  await assertSucceeds(getDoc(doc(linkedDb, 'studentRecords', OFFLINE_STUDENT_ID)));
  await assertSucceeds(getDoc(doc(linkedDb, 'feeAccounts', 'fee_offline')));
  await assertSucceeds(getDoc(doc(linkedDb, 'assignments', 'asg_a1')));

  // Unrelated student denied
  await assertFails(getDoc(doc(stuBDb, 'studentAccountLinks', STUDENT_OFFLINE_LINKED_UID)));
  await assertFails(getDoc(doc(stuBDb, 'studentRecords', OFFLINE_STUDENT_ID)));
  await assertFails(getDoc(doc(stuBDb, 'feeAccounts', 'fee_offline')));

  // Clients cannot self-link or alter link mappings
  await assertFails(
    setDoc(doc(stuBDb, 'studentAccountLinks', STUDENT_B), {
      accountUid: STUDENT_B,
      studentId: OFFLINE_STUDENT_ID,
      linkedBy: STUDENT_B,
      linkedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(headDb, 'studentAccountLinks', STUDENT_OFFLINE_LINKED_UID), {
      studentId: STUDENT_B,
    }),
  );

  // Admin can delete and recreate link
  await assertSucceeds(deleteDoc(doc(headDb, 'studentAccountLinks', STUDENT_OFFLINE_LINKED_UID)));
  await assertSucceeds(
    setDoc(doc(headDb, 'studentAccountLinks', STUDENT_OFFLINE_LINKED_UID), {
      accountUid: STUDENT_OFFLINE_LINKED_UID,
      studentId: OFFLINE_STUDENT_ID,
      linkedBy: HEAD_UID,
      linkedAt: serverTimestamp(),
    }),
  );
});

test('teacher access: assigned active class allowed, unassigned and archived classes denied', async () => {
  const tchA = ctxTeacherA().firestore();
  const tchB = ctxTeacherB().firestore();

  // Teacher A allowed on assigned active class A
  await assertSucceeds(getDoc(doc(tchA, 'classes', CLASS_ACTIVE_A)));
  await assertSucceeds(
    setDoc(doc(tchA, 'attendance', 'att_new'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      date: '2026-12-02',
      status: 'present',
      createdAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    setDoc(doc(tchA, 'marks', 'mark_new'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      examTitle: 'Quiz 2',
      subject: 'Mathematics',
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      marksObtained: 90,
      maxMarks: 100,
      grade: 'A+',
      examDate: '2026-12-02',
      createdAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    setDoc(doc(tchA, 'assignments', 'asg_new'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      subject: 'Mathematics',
      teacherId: TEACHER_A,
      title: 'New HW',
      description: 'Practice',
      dueDate: '2026-12-25',
      maxMarks: 50,
      createdAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    setDoc(doc(tchA, 'studyMaterials', 'mat_new'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      subject: 'Mathematics',
      teacherId: TEACHER_A,
      title: 'Sheet',
      description: 'Practice',
      resourceUrl: 'https://example.com/sheet.pdf',
      fileType: 'PDF',
      createdAt: serverTimestamp(),
    }),
  );

  // Teacher A denied on unassigned class B and archived class
  await assertFails(getDoc(doc(tchA, 'classes', CLASS_ACTIVE_B)));
  await assertFails(
    setDoc(doc(tchA, 'attendance', 'att_bad_cls'), {
      classId: CLASS_ACTIVE_B,
      className: 'Class 10 Science',
      studentId: STUDENT_B,
      studentName: 'Student B',
      teacherId: TEACHER_A,
      date: '2026-12-02',
      status: 'present',
      createdAt: serverTimestamp(),
    }),
  );
  await assertFails(
    setDoc(doc(tchA, 'assignments', 'asg_archived'), {
      classId: CLASS_ARCHIVED_A,
      className: 'Archived Class',
      subject: 'Maths',
      teacherId: TEACHER_A,
      title: 'Old HW',
      description: 'Should fail',
      dueDate: '2026-12-25',
      maxMarks: 50,
      createdAt: serverTimestamp(),
    }),
  );

  // Teacher A denied writing attendance for unenrolled student B inside class A
  await assertFails(
    setDoc(doc(tchA, 'attendance', 'att_unenrolled'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      studentId: STUDENT_B,
      studentName: 'Student B',
      teacherId: TEACHER_A,
      date: '2026-12-02',
      status: 'present',
      createdAt: serverTimestamp(),
    }),
  );

  // Teacher B cannot read/write Teacher A's class
  await assertFails(getDoc(doc(tchB, 'classes', CLASS_ACTIVE_A)));
  await assertFails(getDoc(doc(tchB, 'marks', 'mark_a1')));
});

test('submissions & academic integrity: student submits own work, cannot forge marks or grade self', async () => {
  const stuA = ctxStudentA().firestore();
  const stuB = ctxStudentB().firestore();
  const tchA = ctxTeacherA().firestore();
  const tchB = ctxTeacherB().firestore();

  // Student A cannot forge attendance, marks, assignments, or study materials
  await assertFails(
    setDoc(doc(stuA, 'attendance', 'att_forged'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      date: '2026-12-02',
      status: 'present',
      createdAt: serverTimestamp(),
    }),
  );
  await assertFails(
    setDoc(doc(stuA, 'marks', 'mark_forged'), {
      classId: CLASS_ACTIVE_A,
      className: 'Class 10 Maths',
      examTitle: 'Fake',
      subject: 'Maths',
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      marksObtained: 100,
      maxMarks: 100,
      grade: 'A+',
      examDate: '2026-12-02',
      createdAt: serverTimestamp(),
    }),
  );

  // Student A cannot include marks on submission create
  await assertFails(
    setDoc(doc(stuA, 'submissions', 'sub_cheat'), {
      assignmentId: 'asg_a1',
      assignmentTitle: 'Algebra Homework',
      classId: CLASS_ACTIVE_A,
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      content: 'Answer',
      status: 'submitted',
      marks: 100,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  // Valid submission by enrolled Student A succeeds
  await assertSucceeds(
    setDoc(doc(stuA, 'submissions', 'sub_a1'), {
      assignmentId: 'asg_a1',
      assignmentTitle: 'Algebra Homework',
      classId: CLASS_ACTIVE_A,
      studentId: STUDENT_A,
      studentName: 'Student A',
      teacherId: TEACHER_A,
      content: 'My solution',
      status: 'submitted',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  // Unenrolled Student B cannot submit to class A assignment
  await assertFails(
    setDoc(doc(stuB, 'submissions', 'sub_b_wrong'), {
      assignmentId: 'asg_a1',
      assignmentTitle: 'Algebra Homework',
      classId: CLASS_ACTIVE_A,
      studentId: STUDENT_B,
      studentName: 'Student B',
      teacherId: TEACHER_A,
      content: 'Wrong class',
      status: 'submitted',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  // Enrolled Student A can revise content before grading when supplying serverTimestamp()
  await assertSucceeds(
    updateDoc(doc(stuA, 'submissions', 'sub_a1'), {
      content: 'My revised solution',
      updatedAt: serverTimestamp(),
    }),
  );

  // Student A cannot grade their own submission even with a valid serverTimestamp()
  await assertFails(
    updateDoc(doc(stuA, 'submissions', 'sub_a1'), {
      status: 'graded',
      marks: 100,
      updatedAt: serverTimestamp(),
    }),
  );
  // Unassigned Teacher B cannot grade Teacher A's class submission
  await assertFails(
    updateDoc(doc(tchB, 'submissions', 'sub_a1'), {
      status: 'graded',
      marks: 80,
      feedback: 'Wrong teacher',
      updatedAt: serverTimestamp(),
    }),
  );
  // Stale non-request.time updatedAt remains rejected
  await assertFails(
    updateDoc(doc(tchA, 'submissions', 'sub_a1'), {
      status: 'graded',
      marks: 92,
      feedback: 'Stale timestamp',
      updatedAt: Timestamp.fromMillis(1700000000000),
    }),
  );
  // Assigned Teacher A can grade with serverTimestamp()
  await assertSucceeds(
    updateDoc(doc(tchA, 'submissions', 'sub_a1'), {
      status: 'graded',
      marks: 92,
      feedback: 'Great work',
      updatedAt: serverTimestamp(),
    }),
  );
  // Student cannot edit content after grading even with a valid serverTimestamp()
  await assertFails(
    updateDoc(doc(stuA, 'submissions', 'sub_a1'), {
      content: 'Altered',
      updatedAt: serverTimestamp(),
    }),
  );
});

test('admin-only operations & public teacher privacy enforcement', async () => {
  const stuA = ctxStudentA().firestore();
  const tchA = ctxTeacherA().firestore();
  const pending = ctxPendingStudent().firestore();
  const head = ctxHead().firestore();

  await assertFails(updateDoc(doc(stuA, 'settings', 'public'), { admissionsOpen: true }));
  await assertFails(updateDoc(doc(tchA, 'settings', 'public'), { admissionsOpen: true }));
  await assertFails(updateDoc(doc(pending, 'profiles', PENDING_STUDENT), { role: 'head', status: 'approved' }));
  await assertFails(
    setDoc(doc(tchA, 'teacherRates', TEACHER_A), {
      teacherId: TEACHER_A,
      teacherName: 'Teacher A',
      rateType: 'per_hour',
      rateAmount: 9999,
      effectiveFrom: '2026-12-01',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    setDoc(doc(stuA, 'auditLogs', 'log_fake'), {
      actorId: STUDENT_A,
      actorEmail: 's@example.com',
      action: 'fake',
      targetType: 'settings',
      targetId: 'public',
      details: 'nope',
      createdAt: serverTimestamp(),
    }),
  );

  // Public teacher profile requires approved + consent + isPublic to be readable publicly
  await assertSucceeds(
    setDoc(doc(head, 'teacherProfilesPublic', 't_hidden'), {
      teacherId: 't_hidden',
      displayName: 'Draft Teacher',
      qualifications: 'M.Sc.',
      experience: 'History',
      subjects: ['Physics'],
      educationLevels: ['school'],
      methodology: '1:1',
      isPublic: true,
      approvalStatus: 'pending',
      publicationConsent: false,
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(getDoc(doc(ctxAnon().firestore(), 'teacherProfilesPublic', 't_hidden')));
  await assertSucceeds(getDoc(doc(head, 'teacherProfilesPublic', 't_hidden')));

  // Reject private contact fields like email on public teacher profile
  await assertFails(
    setDoc(doc(head, 'teacherProfilesPublic', 't_leak'), {
      teacherId: 't_leak',
      displayName: 'Leak Teacher',
      email: 'private@example.com',
      qualifications: 'M.Sc.',
      experience: 'History',
      subjects: ['Physics'],
      educationLevels: ['school'],
      methodology: '1:1',
      isPublic: true,
      approvalStatus: 'approved',
      publicationConsent: true,
      updatedAt: serverTimestamp(),
    }),
  );
});

test('fee accounts and payments enforce ownership, offline flag, and deny self-verification', async () => {
  const stuA = ctxStudentA().firestore();
  const stuB = ctxStudentB().firestore();
  const parentA = ctxParentA().firestore();
  const head = ctxHead().firestore();

  // Students/parents cannot modify feeAccounts
  await assertFails(updateDoc(doc(stuA, 'feeAccounts', 'fee_a1'), { paidAmount: 5000, dueAmount: 0 }));
  await assertFails(updateDoc(doc(parentA, 'feeAccounts', 'fee_a1'), { paidAmount: 5000, dueAmount: 0 }));

  const validOfflinePayment = {
    feeAccountId: 'fee_a1',
    studentId: STUDENT_A,
    studentName: 'Student A',
    recordedBy: STUDENT_A,
    amount: 1000,
    method: 'upi',
    referenceId: 'UTR123456',
    status: 'pending_verification',
    receiptNumber: 'SGT-REC-1',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Denied while offlinePaymentsEnabled is false
  await assertFails(setDoc(doc(stuA, 'payments', 'pay_off_disabled'), validOfflinePayment));

  // Enable offline payments as admin requires request.time updatedAt
  await assertFails(
    updateDoc(doc(head, 'settings', 'public'), {
      offlinePaymentsEnabled: true,
      updatedAt: Timestamp.fromMillis(1700000000000),
    }),
  );
  await assertSucceeds(
    updateDoc(doc(head, 'settings', 'public'), {
      offlinePaymentsEnabled: true,
      updatedAt: serverTimestamp(),
    }),
  );

  // Owner student can create pending offline payment
  await assertSucceeds(setDoc(doc(stuA, 'payments', 'pay_ok'), validOfflinePayment));

  // Linked parent can submit pending offline payment for Student A
  await assertSucceeds(
    setDoc(doc(parentA, 'payments', 'pay_par_ok'), {
      ...validOfflinePayment,
      recordedBy: PARENT_OF_A,
    }),
  );

  // Student cannot submit verified status or razorpay method directly
  await assertFails(setDoc(doc(stuA, 'payments', 'pay_verified_cheat'), { ...validOfflinePayment, status: 'verified' }));
  await assertFails(setDoc(doc(stuA, 'payments', 'pay_rzp_cheat'), { ...validOfflinePayment, method: 'razorpay' }));

  // Student A cannot attach Student A's payment to Student B's fee account
  await assertFails(
    setDoc(doc(stuA, 'payments', 'pay_mismatch'), { ...validOfflinePayment, feeAccountId: 'fee_b1' }),
  );
  // Student B cannot pay Student A's fee account
  await assertFails(
    setDoc(doc(stuB, 'payments', 'pay_other_stu'), { ...validOfflinePayment, recordedBy: STUDENT_B }),
  );
});

test('server-only collections deny client writes and restrict reads', async () => {
  const stuA = ctxStudentA().firestore();
  const stuB = ctxStudentB().firestore();
  const head = ctxHead().firestore();
  const anon = ctxAnon().firestore();

  // paymentOrders: owner and admin can read; unrelated denied; ALL client writes denied
  await assertSucceeds(getDoc(doc(stuA, 'paymentOrders', 'order_a1')));
  await assertSucceeds(getDoc(doc(head, 'paymentOrders', 'order_a1')));
  await assertFails(getDoc(doc(stuB, 'paymentOrders', 'order_a1')));
  await assertFails(getDoc(doc(anon, 'paymentOrders', 'order_a1')));
  await assertFails(setDoc(doc(stuA, 'paymentOrders', 'order_new'), { orderId: 'order_new' }));
  await assertFails(setDoc(doc(head, 'paymentOrders', 'order_new'), { orderId: 'order_new' }));

  // webhookEvents, enquiryDedup, rateLimits: NO client reads or writes even for head
  for (const [col, id] of [
    ['webhookEvents', 'evt_1'],
    ['enquiryDedup', 'dedup_1'],
    ['rateLimits', 'bucket_1'],
  ] as const) {
    await assertFails(getDoc(doc(anon, col, id)));
    await assertFails(getDoc(doc(stuA, col, id)));
    await assertFails(getDoc(doc(head, col, id)));
    await assertFails(setDoc(doc(head, col, 'new_doc'), { x: 1 }));
    await assertFails(deleteDoc(doc(head, col, id)));
  }
});

test('admission applications & waiting list: direct non-admin creates denied; admin open/transition gates enforced', async () => {
  const anon = ctxAnon().firestore();
  const stuA = ctxStudentA().firestore();
  const head = ctxHead().firestore();

  const appDoc = {
    applicationCode: 'SGT-APP-2026-1',
    studentName: 'Applicant One',
    parentName: 'Parent One',
    contactPhone: '9876543210',
    educationLevel: 'school',
    currentClass: 'Class 8',
    subjectsInterested: 'Maths',
    preferredLanguage: 'both',
    learningMode: 'group',
    learningMethod: 'offline',
    consentToContact: true,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const waitlistDoc = {
    waitlistCode: 'SGT-WL-2026-1',
    studentName: 'Waitlist One',
    parentName: 'Parent One',
    contactPhone: '9876543210',
    educationLevel: 'school',
    preferredLanguage: 'both',
    learningMode: 'group',
    learningMethod: 'offline',
    consentToContact: true,
    status: 'waiting',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Denied when closed (even for head/admin)
  await assertFails(setDoc(doc(anon, 'admissionApplications', 'app_1'), appDoc));
  await assertFails(setDoc(doc(head, 'admissionApplications', 'app_1'), appDoc));

  // Open admissions requires request.time updatedAt
  await assertFails(
    updateDoc(doc(head, 'settings', 'public'), {
      admissionStatus: 'open',
      admissionsOpen: true,
      waitingListEnabled: true,
      updatedAt: Timestamp.fromMillis(1700000000000),
    }),
  );
  await assertSucceeds(
    updateDoc(doc(head, 'settings', 'public'), {
      admissionStatus: 'open',
      admissionsOpen: true,
      waitingListEnabled: true,
      updatedAt: serverTimestamp(),
    }),
  );

  // Direct browser writes from non-admins MUST fail even when open/enabled
  // (public submissions must go through POST /api/admissions and POST /api/waiting-list)
  await assertFails(setDoc(doc(anon, 'admissionApplications', 'app_1'), appDoc));
  await assertFails(setDoc(doc(stuA, 'admissionApplications', 'app_1'), appDoc));
  await assertFails(setDoc(doc(anon, 'waitingList', 'wl_1'), waitlistDoc));
  await assertFails(setDoc(doc(stuA, 'waitingList', 'wl_1'), waitlistDoc));

  // Admin creates still work when open/enabled
  await assertSucceeds(setDoc(doc(head, 'admissionApplications', 'app_1'), appDoc));
  await assertSucceeds(setDoc(doc(head, 'waitingList', 'wl_1'), waitlistDoc));

  // Cannot skip directly from pending -> enrolled
  await assertFails(updateDoc(doc(head, 'admissionApplications', 'app_1'), { status: 'enrolled', updatedAt: serverTimestamp() }));

  // Approved -> enrolled succeeds
  await assertSucceeds(updateDoc(doc(head, 'admissionApplications', 'app_1'), { status: 'approved', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(head, 'admissionApplications', 'app_1'), { status: 'enrolled', updatedAt: serverTimestamp() }));
});

test('announcements, delivery ledgers, and suppression list: strict read/write isolation', async () => {
  const anon = ctxAnon().firestore();
  const stuA = ctxStudentA().firestore();
  const teacherA = ctxTeacherA().firestore();
  const parentA = ctxParentA().firestore();
  const head = ctxHead().firestore();

  await testEnv.withSecurityRulesDisabled(async (adminCtx) => {
    const db = adminCtx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(db, 'announcements', 'ann_1'), {
      type: 'admissions_reopening',
      title: 'Admissions Reopening',
      body: 'Official notice',
      targetMode: 'all',
      status: 'draft',
      createdByUid: 'head',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'announcementDeliveries', 'ann_1_enq_1'), {
      announcementId: 'ann_1',
      enquiryId: 'enq_1',
      status: 'accepted',
      attempts: 1,
      idempotencyKey: 'sg_ann_ann_1_enq_1_a1',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'emailSuppressionList', 'hash_abc123'), {
      reason: 'hard_bounce',
      eventType: 'email.bounced',
      updatedAt: now,
    });
  });

  // announcements & announcementDeliveries: Head can read, everyone else denied; ALL client writes denied
  // Including an approved user with profiles.role='admin' who lacks an admins/{uid} doc
  const spoofAdminUid = 'uid_spoof_admin';
  await testEnv.withSecurityRulesDisabled(async (adminCtx) => {
    const db = adminCtx.firestore();
    await setDoc(doc(db, 'profiles', spoofAdminUid), {
      uid: spoofAdminUid,
      email: 'spoofadmin@example.com',
      displayName: 'Spoof Admin',
      requestedRole: 'admin',
      role: 'admin',
      status: 'approved',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  });
  const spoofAdmin = testEnv
    .authenticatedContext(spoofAdminUid, { email: 'spoofadmin@example.com', email_verified: true })
    .firestore();

  for (const [col, id] of [
    ['announcements', 'ann_1'],
    ['announcementDeliveries', 'ann_1_enq_1'],
  ] as const) {
    await assertSucceeds(getDoc(doc(head, col, id)));
    await assertFails(getDoc(doc(anon, col, id)));
    await assertFails(getDoc(doc(stuA, col, id)));
    await assertFails(getDoc(doc(teacherA, col, id)));
    await assertFails(getDoc(doc(parentA, col, id)));
    await assertFails(getDoc(doc(spoofAdmin, col, id)));
    await assertFails(setDoc(doc(head, col, 'client_write'), { x: 1 }));
    await assertFails(updateDoc(doc(head, col, id), { status: 'completed' }));
    await assertFails(deleteDoc(doc(head, col, id)));
  }

  // emailSuppressionList: NO client reads or writes even for Head
  await assertFails(getDoc(doc(anon, 'emailSuppressionList', 'hash_abc123')));
  await assertFails(getDoc(doc(stuA, 'emailSuppressionList', 'hash_abc123')));
  await assertFails(getDoc(doc(head, 'emailSuppressionList', 'hash_abc123')));
  await assertFails(setDoc(doc(head, 'emailSuppressionList', 'hash_new'), { reason: 'manual' }));
  await assertFails(deleteDoc(doc(head, 'emailSuppressionList', 'hash_abc123')));
});

test('enquiries: supports emailConsent fields while keeping public writes blocked', async () => {
  const anon = ctxAnon().firestore();
  const head = ctxHead().firestore();
  const enquiryDoc = {
    enquiryCode: 'SGT-ENQ-2026-EC1',
    fullName: 'Consent Student',
    email: 'consent@example.com',
    phone: '9876543210',
    educationLevel: 'primary',
    subject: 'Mathematics',
    consentToContact: true,
    emailConsent: true,
    emailUnsubscribed: false,
    message: 'Interested in reopening updates.',
    status: 'new',
    createdAt: serverTimestamp(),
  };

  await assertFails(setDoc(doc(anon, 'enquiries', 'enq_public_bypass'), enquiryDoc));
  await assertSucceeds(setDoc(doc(head, 'enquiries', 'enq_admin_valid'), enquiryDoc));
  await assertFails(
    setDoc(doc(head, 'enquiries', 'enq_bad_consent_type'), {
      ...enquiryDoc,
      emailConsent: 'yes',
    }),
  );
});

test('Regression M3: approved teachers can create academic notifications only', async () => {
  const teacherA = ctxTeacherA().firestore();
  const baseNotif = {
    recipientId: STUDENT_A,
    title: 'Class Update',
    message: 'Homework posted for tomorrow.',
    isRead: false,
    createdAt: serverTimestamp(),
  };

  await assertSucceeds(setDoc(doc(teacherA, 'notifications', 'n_tch_academic'), { ...baseNotif, category: 'academic' }));
  await assertFails(setDoc(doc(teacherA, 'notifications', 'n_tch_announce'), { ...baseNotif, category: 'announcement' }));
  await assertFails(setDoc(doc(teacherA, 'notifications', 'n_tch_approval'), { ...baseNotif, category: 'approval' }));
  await assertFails(setDoc(doc(teacherA, 'notifications', 'n_tch_fee'), { ...baseNotif, category: 'fee' }));
  await assertFails(setDoc(doc(teacherA, 'notifications', 'n_tch_system'), { ...baseNotif, category: 'system' }));
});

test('Regression M4: only bootstrapped Head can create or update admins/{uid}', async () => {
  const head = ctxHead().firestore();
  const subAdmin = ctxAdmin().firestore();
  const newAdminPayload = {
    uid: 'uid_new_subadmin',
    email: 'newadmin@example.com',
    displayName: 'New Sub Admin',
    title: 'Coordinator',
    permissions: ['manage'],
    createdAt: serverTimestamp(),
  };

  await assertFails(setDoc(doc(subAdmin, 'admins', 'uid_new_subadmin'), newAdminPayload));
  await assertFails(updateDoc(doc(subAdmin, 'admins', ADMIN_UID), { title: 'Escalated' }));
  await assertSucceeds(setDoc(doc(head, 'admins', 'uid_new_subadmin'), newAdminPayload));
  await assertSucceeds(updateDoc(doc(head, 'admins', 'uid_new_subadmin'), { title: 'Senior Coordinator' }));
});


