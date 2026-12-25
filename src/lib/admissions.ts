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
