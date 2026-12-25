import type { CentreSettings, EducationLevel } from './types';

export const BOOTSTRAPPED_HEAD_EMAIL = 'gslk7880@gmail.com';

export const MEDIA_ASSETS = {
  heroCampus: '/src/assets/images/hero_tuition_campus_1798172701830.jpg',
  individualMentorship: '/src/assets/images/individual_mentorship_1798172701986.jpg',
  groupSeminar: '/src/assets/images/group_seminar_1798172701379.jpg',
  academicLibrary: '/src/assets/images/academic_library_1798172703059.jpg',
  scienceFoundation: '/src/assets/images/science_foundation_1798172701992.jpg',
} as const;

export const DEFAULT_CENTRE_SETTINGS: CentreSettings = {
  admissionsOpen: false,
  classesRunning: false,
  statusLabel: 'Admissions currently closed',
  statusMessage:
    'Batch schedules and new admissions are not yet open. Please submit an academic enquiry to receive an official update from the Head once enrollment opens.',
  academicYear: '2026–2027',
  phone: '+91 98480 00000',
  email: 'office@srigayatrituition.edu.in',
  address: 'Sri Gayatri Academic Building, Main Road, Hyderabad, Telangana',
  hours: 'Mon – Sat, 6:30 AM – 8:30 PM (by prior appointment while admissions are closed)',
};

export const LEVEL_LABELS: Record<EducationLevel, string> = {
  school: 'School Education',
  intermediate: 'Intermediate Education',
  undergraduate: 'Undergraduate Education',
  postgraduate: 'Postgraduate Education',
};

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
    id: 'sch-foundation',
    code: 'SG-SCH-01',
    title: 'High School Core Mastery (Classes 6–10)',
    level: 'school',
    teachingMode: 'both',
    summary:
      'Strong conceptual groundwork in Mathematics, Physics, Chemistry, Biology, and English across CBSE, ICSE, and State Board curricula.',
    subjects: ['Mathematics', 'Physical Science', 'Biological Science', 'English'],
    monthlyFee: 2500,
    duration: '10 Months',
  },
  {
    id: 'int-mpc',
    code: 'SG-INT-MPC',
    title: 'Intermediate MPC Academic & Concept Track',
    level: 'intermediate',
    teachingMode: 'both',
    summary:
      'Deep analytical preparation for Class 11 & 12 Mathematics, Physics, and Chemistry with structured doubt-clearing sessions and board exam rigor.',
    subjects: ['Mathematics IA/IB/IIA/IIB', 'Physics', 'Chemistry'],
    monthlyFee: 4500,
    duration: '11 Months',
  },
  {
    id: 'int-bipc',
    code: 'SG-INT-BIPC',
    title: 'Intermediate BiPC Foundation Track',
    level: 'intermediate',
    teachingMode: 'group',
    summary:
      'Diagram-driven conceptual teaching for Botany, Zoology, Physics, and Chemistry with personal mentorship and weekly diagnostic reviews.',
    subjects: ['Botany', 'Zoology', 'Physics', 'Chemistry'],
    monthlyFee: 4200,
    duration: '11 Months',
  },
  {
    id: 'ug-cs-math',
    code: 'SG-UG-CS',
    title: 'Undergraduate Mathematics & Computer Science',
    level: 'undergraduate',
    teachingMode: 'individual',
    summary:
      'One-on-one and small-batch support for B.Sc., B.Tech., and BCA students covering Data Structures, Discrete Math, DBMS, Calculus, and Programming.',
    subjects: ['Calculus & Linear Algebra', 'Data Structures', 'Python & C', 'DBMS'],
    monthlyFee: 6000,
    duration: 'Semester',
  },
  {
    id: 'pg-research',
    code: 'SG-PG-01',
    title: 'Postgraduate Subject Mentorship & Seminar Support',
    level: 'postgraduate',
    teachingMode: 'individual',
    summary:
      'Tailored individual instruction for M.Sc., MCA, M.Com., and M.A. scholars focusing on core theory papers, derivations, and technical writing.',
    subjects: ['Advanced Analysis', 'Algorithms', 'Econometrics', 'Research Methods'],
    monthlyFee: 7500,
    duration: 'Semester',
  },
];

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(amount) ? amount : 0);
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
