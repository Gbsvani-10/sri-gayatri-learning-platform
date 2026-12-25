import type { AdmissionStatus, CentreSettings, EducationLevel } from './types';

/**
 * Resolves the effective 3-state admission status safely even on legacy settings documents
 * that only contain the boolean `admissionsOpen` field.
 */
export function resolveAdmissionStatus(settings: Partial<CentreSettings>): AdmissionStatus {
  if (settings.admissionStatus === 'open' || settings.admissionStatus === 'full' || settings.admissionStatus === 'closed') {
    return settings.admissionStatus;
  }
  return settings.admissionsOpen ? 'open' : 'closed';
}

export function getAdmissionBadgeMeta(
  status: AdmissionStatus,
  waitingListEnabled = false,
): {
  label: string;
  ctaLabel: string;
  ctaHref: string;
  toneClass: string;
} {
  if (status === 'open') {
    return {
      label: 'Admissions Open',
      ctaLabel: 'Apply for Admission',
      ctaHref: '/apply',
      toneClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (status === 'full') {
    return waitingListEnabled
      ? {
          label: 'Intake Full',
          ctaLabel: 'Join Waiting List',
          ctaHref: '/waiting-list',
          toneClass: 'bg-amber-50 text-amber-900 border-amber-200',
        }
      : {
          label: 'Intake Full',
          ctaLabel: 'Register Your Interest',
          ctaHref: '/enquiry',
          toneClass: 'bg-amber-50 text-amber-900 border-amber-200',
        };
  }
  return {
    label: 'Currently Closed',
    ctaLabel: 'Register Your Interest',
    ctaHref: '/enquiry',
    toneClass: 'bg-slate-100 text-[#0B1F3A] border-slate-300',
  };
}

/**
 * Only explicitly approved applications may transition to enrolled.
 */
export function canEnrollApplicationStatus(status: string | undefined): boolean {
  return status === 'approved';
}

/**
 * A teacher profile is publicly visible ONLY when Head approved AND teacher consented.
 */
export function isTeacherProfilePubliclyEligible(profile: {
  isPublic?: boolean;
  approvalStatus?: string;
  publicationConsent?: boolean;
}): boolean {
  return Boolean(
    profile.isPublic === true &&
      profile.approvalStatus === 'approved' &&
      profile.publicationConsent === true,
  );
}

/**
 * Returns available seat count strictly when the Head has configured a positive capacity (> 0).
 * Returns null otherwise so unconfigured numbers are never fabricated on the public site.
 */
export function computeAvailableSeats(capacity: number | undefined, enrolled: number | undefined): number | null {
  const cap = Number(capacity ?? 0);
  if (!Number.isFinite(cap) || cap <= 0) return null;
  const used = Math.max(0, Number(enrolled ?? 0));
  return Math.max(0, cap - used);
}

export function checkCapacityAllowsEnrollment(params: {
  totalCapacity?: number;
  totalEnrolled?: number;
  levelCapacity?: number;
  levelEnrolled?: number;
  batchCapacity?: number;
  batchEnrolled?: number;
}): { allowed: boolean; reason?: string } {
  const {
    totalCapacity = 0,
    totalEnrolled = 0,
    levelCapacity = 0,
    levelEnrolled = 0,
    batchCapacity = 0,
    batchEnrolled = 0,
  } = params;

  if (totalCapacity > 0 && totalEnrolled >= totalCapacity) {
    return { allowed: false, reason: 'Overall intake capacity has been reached.' };
  }
  if (levelCapacity > 0 && levelEnrolled >= levelCapacity) {
    return { allowed: false, reason: 'Intake capacity for this education level has been reached.' };
  }
  if (batchCapacity > 0 && batchEnrolled >= batchCapacity) {
    return { allowed: false, reason: 'Selected batch has reached its maximum capacity.' };
  }
  return { allowed: true };
}

export function generateReferenceCode(prefix: 'ENQ' | 'APP' | 'WL' | 'STU'): string {
  const year = new Date().getFullYear();
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  const stamp = Date.now().toString(36).slice(-3).toUpperCase();
  return `SGT-${prefix}-${year}-${rand}${stamp}`;
}

export function generateOfflineStudentId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  return `STU-${stamp}-${rand}`;
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  // Neutralize spreadsheet formula injection characters
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildCsvDocument(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

export function normalizeLevelMap(
  raw: Partial<Record<EducationLevel, number>> | undefined,
): Record<EducationLevel, number> {
  return {
    kindergarten: Math.max(0, Number(raw?.kindergarten ?? 0) || 0),
    primary: Math.max(0, Number(raw?.primary ?? 0) || 0),
    school: Math.max(0, Number(raw?.school ?? 0) || 0),
    intermediate: Math.max(0, Number(raw?.intermediate ?? 0) || 0),
    undergraduate: Math.max(0, Number(raw?.undergraduate ?? 0) || 0),
    postgraduate: Math.max(0, Number(raw?.postgraduate ?? 0) || 0),
  };
}

export function computeSubmissionFingerprint(kind: string, studentName: string, phone: string, level: string): string {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  return `${kind}:${norm(studentName)}:${phone.replace(/\D/g, '')}:${level}`;
}

export interface CounterDiscrepancy {
  scope: 'total_students' | 'level_students' | 'course_enrollments' | 'waiting_list' | 'batch_enrollments';
  key: string;
  stored: number;
  actual: number;
}

export interface ReconciliationResult {
  actualTotalActiveStudents: number;
  actualLevelActiveStudents: Record<EducationLevel, number>;
  actualCourseActiveEnrollments: Record<string, number>;
  actualWaitingListCount: number;
  actualBatchCounts: Record<string, number>;
  discrepancies: CounterDiscrepancy[];
}

/**
 * Computes authoritative unique-active-student counters and per-batch active enrollment counters
 * directly from source records without modifying any data.
 */
export function reconcileCounters(params: {
  studentRecords: Array<{ studentId: string; educationLevel: EducationLevel; status: string }>;
  classes: Array<{ id: string; name: string; courseId: string; enrolledCount?: number }>;
  enrollments: Array<{ classId: string; courseId: string; studentId: string; status: string }>;
  waitingList: Array<{ status: string }>;
  storedSettings: Partial<CentreSettings>;
}): ReconciliationResult {
  const { studentRecords, classes, enrollments, waitingList, storedSettings } = params;

  const uniqueActiveStudents = new Set<string>();
  const actualLevelActiveStudents = normalizeLevelMap(undefined);
  for (const stu of studentRecords) {
    if (stu.status === 'active' && stu.studentId && !uniqueActiveStudents.has(stu.studentId)) {
      uniqueActiveStudents.add(stu.studentId);
      if (stu.educationLevel in actualLevelActiveStudents) {
        actualLevelActiveStudents[stu.educationLevel] += 1;
      }
    }
  }
  const actualTotalActiveStudents = uniqueActiveStudents.size;

  const actualBatchCounts: Record<string, number> = {};
  const actualCourseActiveEnrollments: Record<string, number> = {};
  for (const cls of classes) {
    actualBatchCounts[cls.id] = 0;
  }
  const seenBatchStudent = new Set<string>();
  for (const enr of enrollments) {
    if (enr.status !== 'active') continue;
    const key = `${enr.classId}_${enr.studentId}`;
    if (seenBatchStudent.has(key)) continue;
    seenBatchStudent.add(key);
    actualBatchCounts[enr.classId] = (actualBatchCounts[enr.classId] ?? 0) + 1;
    if (enr.courseId) {
      actualCourseActiveEnrollments[enr.courseId] = (actualCourseActiveEnrollments[enr.courseId] ?? 0) + 1;
    }
  }

  const actualWaitingListCount = waitingList.filter((w) => w.status === 'waiting').length;

  const discrepancies: CounterDiscrepancy[] = [];
  const storedTotal = Number(storedSettings.enrolledCount ?? 0);
  if (storedTotal !== actualTotalActiveStudents) {
    discrepancies.push({
      scope: 'total_students',
      key: 'enrolledCount',
      stored: storedTotal,
      actual: actualTotalActiveStudents,
    });
  }

  const storedLevels = normalizeLevelMap(storedSettings.levelEnrolledCounts);
  for (const lvl of Object.keys(actualLevelActiveStudents) as EducationLevel[]) {
    if (storedLevels[lvl] !== actualLevelActiveStudents[lvl]) {
      discrepancies.push({
        scope: 'level_students',
        key: lvl,
        stored: storedLevels[lvl],
        actual: actualLevelActiveStudents[lvl],
      });
    }
  }

  const storedCourses = storedSettings.courseEnrolledCounts ?? {};
  const allCourseIds = new Set([...Object.keys(storedCourses), ...Object.keys(actualCourseActiveEnrollments)]);
  for (const cid of allCourseIds) {
    const sVal = Math.max(0, Number(storedCourses[cid] ?? 0) || 0);
    const aVal = actualCourseActiveEnrollments[cid] ?? 0;
    if (sVal !== aVal) {
      discrepancies.push({
        scope: 'course_enrollments',
        key: cid,
        stored: sVal,
        actual: aVal,
      });
    }
  }

  const storedWl = Number(storedSettings.waitingListCount ?? 0);
  if (storedWl !== actualWaitingListCount) {
    discrepancies.push({
      scope: 'waiting_list',
      key: 'waitingListCount',
      stored: storedWl,
      actual: actualWaitingListCount,
    });
  }

  for (const cls of classes) {
    const storedBatch = Number(cls.enrolledCount ?? 0);
    const actualBatch = actualBatchCounts[cls.id] ?? 0;
    if (storedBatch !== actualBatch) {
      discrepancies.push({
        scope: 'batch_enrollments',
        key: `${cls.name} (${cls.id})`,
        stored: storedBatch,
        actual: actualBatch,
      });
    }
  }

  return {
    actualTotalActiveStudents,
    actualLevelActiveStudents,
    actualCourseActiveEnrollments,
    actualWaitingListCount,
    actualBatchCounts,
    discrepancies,
  };
}

export function computeFeeAccountBalances(params: {
  totalFee: number;
  paidAmount: number;
  waivedAmount?: number;
  isFreeCourse?: boolean;
}): {
  totalFee: number;
  paidAmount: number;
  waivedAmount: number;
  dueAmount: number;
  status: 'pending' | 'partial' | 'paid' | 'waived' | 'free';
} {
  const totalFee = Math.max(0, Number(params.totalFee) || 0);
  const paidAmount = Math.max(0, Number(params.paidAmount) || 0);
  const waivedAmount = Math.max(0, Number(params.waivedAmount ?? 0) || 0);
  const isFree = Boolean(params.isFreeCourse) && totalFee === 0;
  const dueAmount = Math.max(0, Math.round((totalFee - paidAmount - waivedAmount) * 100) / 100);

  let status: 'pending' | 'partial' | 'paid' | 'waived' | 'free';
  if (isFree) {
    status = 'free';
  } else if (dueAmount === 0 && waivedAmount >= totalFee && totalFee > 0 && paidAmount === 0) {
    status = 'waived';
  } else if (dueAmount === 0 && (paidAmount > 0 || waivedAmount > 0)) {
    status = 'paid';
  } else if (paidAmount > 0 || waivedAmount > 0) {
    status = 'partial';
  } else {
    status = 'pending';
  }

  return { totalFee, paidAmount, waivedAmount, dueAmount, status };
}

