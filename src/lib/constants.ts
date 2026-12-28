import type { CentreSettings, EducationLevel } from './types';

export const BOOTSTRAPPED_HEAD_EMAIL = 'gslk7880@gmail.com';

export interface ResponsiveImageAsset {
  name: string;
  maxWidth: number;
  width: number;
  height: number;
  jpg: string;
  webpSrcSet: string;
  avifSrcSet: string;
  sizes?: string;
}

export const RESPONSIVE_MEDIA: Record<string, ResponsiveImageAsset> = {
  heroCampus: {
    name: 'hero-campus',
    maxWidth: 1200,
    width: 1200,
    height: 670,
    jpg: '/images/hero-campus.jpg',
    webpSrcSet:
      '/images/hero-campus-480.webp 480w, /images/hero-campus-800.webp 800w, /images/hero-campus-1200.webp 1200w',
    avifSrcSet:
      '/images/hero-campus-480.avif 480w, /images/hero-campus-800.avif 800w, /images/hero-campus-1200.avif 1200w',
    sizes: '(max-width: 639px) calc(100vw - 40px), (max-width: 1023px) calc(100vw - 64px), 50vw',
  },
  individualMentorship: {
    name: 'individual-mentorship',
    maxWidth: 960,
    width: 960,
    height: 717,
    jpg: '/images/individual-mentorship.jpg',
    webpSrcSet:
      '/images/individual-mentorship-480.webp 480w, /images/individual-mentorship-800.webp 800w, /images/individual-mentorship-960.webp 960w',
    avifSrcSet:
      '/images/individual-mentorship-480.avif 480w, /images/individual-mentorship-800.avif 800w, /images/individual-mentorship-960.avif 960w',
    sizes: '(max-width: 639px) calc(100vw - 40px), (max-width: 1023px) calc(100vw - 64px), 58vw',
  },
  groupSeminar: {
    name: 'group-seminar',
    maxWidth: 960,
    width: 960,
    height: 717,
    jpg: '/images/group-seminar.jpg',
    webpSrcSet:
      '/images/group-seminar-480.webp 480w, /images/group-seminar-800.webp 800w, /images/group-seminar-960.webp 960w',
    avifSrcSet:
      '/images/group-seminar-480.avif 480w, /images/group-seminar-800.avif 800w, /images/group-seminar-960.avif 960w',
    sizes: '(max-width: 639px) calc(100vw - 40px), (max-width: 1023px) calc(100vw - 64px), 42vw',
  },
  academicLibrary: {
    name: 'academic-library',
    maxWidth: 960,
    width: 960,
    height: 717,
    jpg: '/images/academic-library.jpg',
    webpSrcSet:
      '/images/academic-library-480.webp 480w, /images/academic-library-800.webp 800w, /images/academic-library-960.webp 960w',
    avifSrcSet:
      '/images/academic-library-480.avif 480w, /images/academic-library-800.avif 800w, /images/academic-library-960.avif 960w',
    sizes: '(max-width: 639px) calc(100vw - 40px), (max-width: 1023px) calc(100vw - 64px), 50vw',
  },
  scienceFoundation: {
    name: 'science-foundation',
    maxWidth: 960,
    width: 960,
    height: 717,
    jpg: '/images/science-foundation.jpg',
    webpSrcSet:
      '/images/science-foundation-480.webp 480w, /images/science-foundation-800.webp 800w, /images/science-foundation-960.webp 960w',
    avifSrcSet:
      '/images/science-foundation-480.avif 480w, /images/science-foundation-800.avif 800w, /images/science-foundation-960.avif 960w',
    sizes: '(max-width: 767px) calc(100vw - 40px), 28vw',
  },
};

export const MEDIA_ASSETS = {
  heroCampus: RESPONSIVE_MEDIA.heroCampus.jpg,
  individualMentorship: RESPONSIVE_MEDIA.individualMentorship.jpg,
  groupSeminar: RESPONSIVE_MEDIA.groupSeminar.jpg,
  academicLibrary: RESPONSIVE_MEDIA.academicLibrary.jpg,
  scienceFoundation: RESPONSIVE_MEDIA.scienceFoundation.jpg,
} as const;

export const EMPTY_LEVEL_COUNTS = {
  kindergarten: 0,
  primary: 0,
  school: 0,
  intermediate: 0,
  undergraduate: 0,
  postgraduate: 0,
} as const;

/**
 * Accurate business defaults:
 * Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh
 * (approximately 1995–2012), founded by the owner's father and mother.
 * It is NOT currently operating, and reopening has not been decided.
 * Do not insert fictional phone numbers, email addresses, fees, schedules, or teacher names.
 */
export const DEFAULT_CENTRE_SETTINGS: CentreSettings = {
  admissionsOpen: false,
  classesRunning: false,
  admissionStatus: 'closed',
  interestRegistrationEnabled: true,
  waitingListEnabled: false,
  offlinePaymentsEnabled: false,
  onlinePaymentsEnabled: false,
  intakeCapacityTotal: 0,
  enrolledCount: 0,
  waitingListCount: 0,
  levelCapacities: { ...EMPTY_LEVEL_COUNTS },
  levelEnrolledCounts: { ...EMPTY_LEVEL_COUNTS },
  statusLabel: 'Currently Closed',
  statusMessage:
    'Classes and admissions are not currently active. Reopening has not yet been decided. You can register your interest to receive an update if the centre reopens. (Historically operated in Visweswarayapuram, Andhra Pradesh, approx. 1995–2012.)',
  academicYear: 'Enquiry Only',
  phone: 'Not published while closed (use enquiry form)',
  email: 'Not published while closed (use enquiry form)',
  address: 'Historically operated in Visweswarayapuram, Andhra Pradesh (currently closed)',
  hours: 'Currently closed · Online interest registration available',
};

export const EDUCATION_LEVEL_ORDER: EducationLevel[] = [
  'kindergarten',
  'primary',
  'school',
  'intermediate',
  'undergraduate',
  'postgraduate',
];

export const LEVEL_LABELS: Record<EducationLevel, string> = {
  kindergarten: 'Kindergarten (LKG–UKG)',
  primary: 'Primary Education (Classes 1–5)',
  school: 'School Education (Classes 6–10)',
  intermediate: 'Intermediate Education (Classes 11–12)',
  undergraduate: 'Undergraduate Education',
  postgraduate: 'Postgraduate Education',
};

// Unverified sample pricing intentionally set to 0 ("Upon enquiry")
export const CATALOG_FALLBACK_COURSES: Array<{
  id: string;
  code: string;
  title: string;
  level: EducationLevel;
  teachingMode: 'individual' | 'group' | 'both';
  summary: string;
  subjects: string[];
  monthlyFee: number;
  duration: string;
}> = [
  {
    id: 'kg-foundations',
    code: 'SG-KG-01',
    title: 'Kindergarten Education (LKG–UKG · Proposed)',
    level: 'kindergarten',
    teachingMode: 'both',
    summary:
      'Proposed future early-learning category (subject to reopening, not part of the verified historical school-to-M.Tech. record) covering basic English, number recognition, shapes, colours, patterns, and reading and writing readiness.',
    subjects: [
      'Early Learning Foundations',
      'Basic English & Language',
      'Number Recognition & Basic Math',
      'Shapes, Colours & Patterns',
      'Reading & Writing Readiness',
    ],
    monthlyFee: 0,
    duration: 'Subject to reopening',
  },
  {
    id: 'pri-foundations',
    code: 'SG-PRI-01',
    title: 'Primary Education (Classes 1–5)',
    level: 'primary',
    teachingMode: 'both',
    summary:
      'Foundational instruction for Classes 1–5 focusing on clear concepts, problem-solving, reading, writing, and communication skills through individual and small-group learning.',
    subjects: ['Mathematics', 'English', 'Telugu', 'Environmental Studies (EVS)', 'Basic Science'],
    monthlyFee: 0,
    duration: 'Subject to reopening',
  },
  {
    id: 'sch-foundation',
    code: 'SG-SCH-01',
    title: 'School Education (Classes 6–10)',
    level: 'school',
    teachingMode: 'both',
    summary:
      'Strong conceptual groundwork in Mathematics, Physics, Chemistry, Biology, and English across CBSE, ICSE, and State Board curricula.',
    subjects: ['Mathematics', 'Physical Science', 'Biological Science', 'English'],
    monthlyFee: 0,
    duration: 'Subject to reopening',
  },
  {
    id: 'int-mpc',
    code: 'SG-INT-MPC',
    title: 'Intermediate MPC',
    level: 'intermediate',
    teachingMode: 'both',
    summary:
      'Deep analytical preparation for Class 11 & 12 Mathematics, Physics, and Chemistry with structured doubt-clearing sessions and board exam rigor.',
    subjects: ['Mathematics IA/IB/IIA/IIB', 'Physics', 'Chemistry'],
    monthlyFee: 0,
    duration: 'Subject to reopening',
  },
  {
    id: 'int-bipc',
    code: 'SG-INT-BIPC',
    title: 'Intermediate BiPC',
    level: 'intermediate',
    teachingMode: 'group',
    summary:
      'Diagram-driven conceptual teaching for Botany, Zoology, Physics, and Chemistry with personal mentorship and weekly diagnostic reviews.',
    subjects: ['Botany', 'Zoology', 'Physics', 'Chemistry'],
    monthlyFee: 0,
    duration: 'Subject to reopening',
  },
  {
    id: 'ug-cs-math',
    code: 'SG-UG-CS',
    title: 'Undergraduate Education',
    level: 'undergraduate',
    teachingMode: 'individual',
    summary:
      'One-on-one and small-batch support for B.Sc., B.Tech., and BCA students covering Data Structures, Discrete Math, DBMS, Calculus, and Programming.',
    subjects: ['Calculus & Linear Algebra', 'Data Structures', 'Python & C', 'DBMS'],
    monthlyFee: 0,
    duration: 'Subject to reopening',
  },
  {
    id: 'pg-research',
    code: 'SG-PG-01',
    title: 'Postgraduate Education',
    level: 'postgraduate',
    teachingMode: 'individual',
    summary:
      'Tailored individual instruction for M.Sc., MCA, M.Com., and M.A. scholars focusing on core theory papers, derivations, and technical writing.',
    subjects: ['Advanced Analysis', 'Algorithms', 'Econometrics', 'Research Methods'],
    monthlyFee: 0,
    duration: 'Subject to reopening',
  },
];

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function formatCourseFee(amount: number): string {
  return amount > 0 ? `${formatINR(amount)} / mo` : 'Upon enquiry';
}

export function generateReceiptNumber(): string {
  const year = new Date().getFullYear();
  const token = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `SGT-${year}-${token}`;
}

export function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'id';
}

export function computeGrade(obtained: number, max: number): string {
  const pct = max > 0 ? (obtained / max) * 100 : 0;
  if (pct >= 90) return 'A+';
  if (pct >= 80) return 'A';
  if (pct >= 70) return 'B+';
  if (pct >= 60) return 'B';
  if (pct >= 50) return 'C';
  if (pct >= 40) return 'D';
  return 'F';
}

export function formatTimestampDate(ts?: { toDate?: () => Date } | string | null): string {
  if (!ts) return '—';
  if (typeof ts === 'string') return ts;
  if (typeof ts.toDate === 'function') {
    return ts.toDate().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
  return '—';
}

export const ANNOUNCEMENT_TYPE_OPTIONS = [
  { value: 'admissions_reopening', label: 'Admissions Reopening' },
  { value: 'admissions_open', label: 'Admissions Open' },
  { value: 'important_update', label: 'Important Centre Update' },
  { value: 'admission_deadline', label: 'Admission Deadline' },
  { value: 'general_announcement', label: 'General Announcement' },
] as const;

export const REOPENING_ANNOUNCEMENT_TEMPLATE = {
  type: 'admissions_reopening' as const,
  subject: 'Official Announcement: Admissions Reopening – Sri Gayatri Tuition Center',
  body: `Dear Parent/Guardian,

Thank you for registering your interest in Sri Gayatri Tuition Center.

We are pleased to inform you that admissions are now officially open.

Parents and students who wish to enroll can submit an admission application through our official website using the link below:

[Application Link]

Please note that submitting an interest registration earlier does not automatically confirm admission or reserve a seat. Please submit the official admission application if you would like to proceed.

Our team will review all submitted applications and contact families regarding the next steps.

Thank you for your patience and interest.

Warm regards,
Sri Gayatri Tuition Center`,
};
