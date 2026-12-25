import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Users, HelpCircle, Calendar, ChevronDown, GraduationCap } from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { PublicLayout } from '../components/PublicLayout';
import { SmartImage } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import {
  computeAvailableSeats,
  getAdmissionBadgeMeta,
  isTeacherProfilePubliclyEligible,
  resolveAdmissionStatus,
} from '../lib/admissions';
import { CATALOG_FALLBACK_COURSES, LEVEL_LABELS, RESPONSIVE_MEDIA, formatCourseFee } from '../lib/constants';
import { usePageMeta } from '../lib/usePageMeta';
import type { EducationLevel } from '../lib/types';

const LEVELS = [
  {
    key: 'kindergarten',
    number: '01',
    title: 'Kindergarten',
    subtitle: 'LKG – UKG · Early Learning Foundations',
    summary: 'Calm, age-appropriate guidance covering basic English, number recognition, shapes, colours, patterns, and early reading and writing readiness.',
    to: '/programs/kindergarten',
  },
  {
    key: 'primary',
    number: '02',
    title: 'Primary Education',
    subtitle: 'Classes 1 – 5 · Foundational Concepts',
    summary: 'Clear foundations in Mathematics, English, Telugu, Environmental Studies (EVS), and Basic Science through individual and small-group learning.',
    to: '/programs/primary',
  },
  {
    key: 'school',
    number: '03',
    title: 'School Education',
    subtitle: 'Classes 6 – 10 · CBSE, ICSE & State Boards',
    summary: 'Foundational clarity in Mathematics, Sciences, English, Telugu, and all school subjects built through patient daily practice.',
    to: '/programs/school',
  },
  {
    key: 'intermediate',
    number: '04',
    title: 'Intermediate Education',
    subtitle: 'Classes 11 – 12 · MPC & BiPC Tracks',
    summary: 'Analytical preparation balancing board curriculum mastery with calm, methodical doubt resolution in English and Telugu.',
    to: '/programs/intermediate',
  },
  {
    key: 'undergraduate',
    number: '05',
    title: 'Undergraduate Education',
    subtitle: 'B.Sc., B.Tech., BCA & Degree Programs',
    summary: 'Focused mentorship for calculus, linear algebra, programming, data structures, and core university subjects.',
    to: '/programs/undergraduate',
  },
  {
    key: 'postgraduate',
    number: '06',
    title: 'Postgraduate Education',
    subtitle: 'M.Sc., M.Tech., MCA, M.Com. & M.A.',
    summary: 'Individual academic guidance historically spanning through M.Tech., supporting core theory papers, proofs, and structured study.',
    to: '/programs/postgraduate',
  },
];

const FAQS = [
  {
    q: 'Is Sri Gayatri Tuition Center currently open for classes?',
    a: 'No. Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh (approximately 1995–2012). Admissions and classes are not currently active unless officially updated by the Head on this page.',
  },
  {
    q: 'Does registering interest guarantee admission or require a fee?',
    a: 'No. Registering your interest is free, does not create a login account, and does not confirm admission. It lets the centre notify you if reopening is announced.',
  },
  {
    q: 'Which subjects and languages were taught historically?',
    a: 'Historically, all subjects were taught across Kindergarten through M.Tech. levels, using both English and Telugu according to each student’s comfort.',
  },
  {
    q: 'Do young children need their own login account or email?',
    a: 'No. Students enrolled offline (such as Kindergarten, Primary, or School learners) do not need an email address or account. Parents can track attendance, marks, assignments, and fees through the Parent Portal if classes reopen.',
  },
  {
    q: 'How are fees and batch schedules determined?',
    a: 'No fees, payment methods, or batch timings are active while the centre is closed. If operations resume, official schedules and fee details will be announced directly by the Tuition Center Head.',
  },
];

interface PublicTeacherCard {
  id: string;
  displayName: string;
  photoUrl?: string;
  qualifications: string;
  experience: string;
  subjects: string[];
  educationLevels: EducationLevel[];
  methodology: string;
}

type RestValue = {
  stringValue?: string;
  booleanValue?: boolean;
  arrayValue?: { values?: Array<{ stringValue?: string }> };
};

function readRestStrArray(field?: RestValue): string[] {
  return (field?.arrayValue?.values ?? [])
    .map((v) => v.stringValue)
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
}

async function fetchPublicTeachersRest(): Promise<PublicTeacherCard[]> {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents:runQuery`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'teacherProfilesPublic' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              { fieldFilter: { field: { fieldPath: 'isPublic' }, op: 'EQUAL', value: { booleanValue: true } } },
              { fieldFilter: { field: { fieldPath: 'approvalStatus' }, op: 'EQUAL', value: { stringValue: 'approved' } } },
              { fieldFilter: { field: { fieldPath: 'publicationConsent' }, op: 'EQUAL', value: { booleanValue: true } } },
            ],
          },
        },
        limit: 12,
      },
    }),
  });
  if (!resp.ok) return [];
  const rows = (await resp.json()) as Array<{ document?: { name: string; fields?: Record<string, RestValue> } }>;
  return rows
    .filter((r) => r.document?.fields)
    .map((r) => {
      const f = r.document!.fields!;
      const parts = r.document!.name.split('/');
      return {
        id: parts[parts.length - 1] || '',
        isPublic: f.isPublic?.booleanValue === true,
        approvalStatus: f.approvalStatus?.stringValue || '',
        publicationConsent: f.publicationConsent?.booleanValue === true,
        displayName: f.displayName?.stringValue || 'Faculty Member',
        photoUrl: f.photoUrl?.stringValue || undefined,
        qualifications: f.qualifications?.stringValue || '',
        experience: f.experience?.stringValue || '',
        subjects: readRestStrArray(f.subjects),
        educationLevels: readRestStrArray(f.educationLevels) as EducationLevel[],
        methodology: f.methodology?.stringValue || '',
      };
    })
    .filter((t) => t.id.length > 0 && isTeacherProfilePubliclyEligible(t));
}

export function HomePage() {
  const { settings } = useAuth();
  const [teachers, setTeachers] = useState<PublicTeacherCard[]>([]);
  const [teachersLoaded, setTeachersLoaded] = useState(false);

  const admissionStatus = resolveAdmissionStatus(settings);
  const badgeMeta = getAdmissionBadgeMeta(admissionStatus, Boolean(settings.waitingListEnabled));
  const availableSeats =
    admissionStatus === 'open'
      ? computeAvailableSeats(settings.intakeCapacityTotal, settings.enrolledCount)
      : null;

  usePageMeta({
    title: 'Sri Gayatri Tuition Center | Visweswarayapuram, Andhra Pradesh',
    description:
      'Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh (approx. 1995–2012), founded by the owner’s father and mother. English and Telugu instruction from Kindergarten through M.Tech.',
    canonicalPath: '/',
  });

  useEffect(() => {
    let active = true;
    const load = () => {
      void fetchPublicTeachersRest()
        .then((list) => {
          if (active) setTeachers(list);
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) setTeachersLoaded(true);
        });
    };
    const timer = window.setTimeout(load, 800);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <PublicLayout>
      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 pt-10 pb-14 lg:pt-14 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="flex flex-wrap items-center gap-2.5 mb-4">
              <span className={`text-xs font-medium px-2.5 py-1 rounded-md border ${badgeMeta.toneClass}`}>
                {badgeMeta.label}
              </span>
              <span className="text-xs font-medium text-[#8A6A1E]">
                Visweswarayapuram, AP · Est. ~1995–2012
              </span>
              {availableSeats !== null && (
                <span className="text-xs font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                  {availableSeats} seat{availableSeats === 1 ? '' : 's'} left
                </span>
              )}
            </div>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[52px] font-semibold tracking-tight text-[#0B1F3A] leading-[1.12] [text-wrap:balance]">
              Individual attention for lasting conceptual mastery.
            </h1>
            <p className="mt-6 text-base text-slate-600 leading-relaxed max-w-xl">
              Founded by my father and mother in Visweswarayapuram, Andhra Pradesh (approximately 1995–2012), Sri Gayatri Tuition Center taught all subjects from Kindergarten through M.Tech. in English and Telugu, specializing in personal attention and doubt clearing.
            </p>

            {/* Dynamic 3-state Operational Notice */}
            <div className="mt-7 p-4 bg-white border border-slate-200 rounded-xl max-w-xl">
              <p className="text-xs font-semibold text-[#0B1F3A] mb-1">
                {admissionStatus === 'closed' ? 'Currently Closed' : settings.statusLabel}
                {' · '}
                {settings.classesRunning ? 'Classes in session' : 'Classes not currently in session'}
              </p>
              <p className="text-sm text-slate-600 leading-relaxed">
                {admissionStatus === 'closed'
                  ? 'Classes and admissions are not currently active. Reopening has not yet been decided. You can register your interest to receive an update if the centre reopens.'
                  : settings.statusMessage}
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to={badgeMeta.ctaHref}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] transition-colors whitespace-nowrap"
              >
                <Calendar className="w-4 h-4 text-[#C8A24A]" />
                <span>{badgeMeta.ctaLabel}</span>
              </Link>
              <Link
                to="/get-started"
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium text-[#0B1F3A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <span>Portal Sign In</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[340px] lg:min-h-[480px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
              <SmartImage
                asset={RESPONSIVE_MEDIA.heroCampus}
                priority
                alt="Illustrative sunlit study hall representing Sri Gayatri Tuition Center"
                fallbackTitle="Sri Gayatri Tuition Center Study Hall"
                className="w-full h-full object-cover"
                caption="Illustrative educational image — not an actual photograph of the centre."
              />
            </div>
          </div>
        </div>

        {/* Full-width 4-column Philosophy Anchor Strip */}
        <div className="mt-14 pt-10 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-1.5">01</p>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Individual Attention</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Every learner’s pace, strengths, and concept gaps guided personal instruction.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-1.5">02</p>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">English &amp; Telugu</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Clear explanations in both English and Telugu so concepts feel natural.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-1.5">03</p>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Dedicated Doubt Clearing</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Questions were resolved patiently before moving ahead to new chapters.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-1.5">04</p>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">All Subjects, KG–M.Tech.</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Historically supported both individual and group tuition across academic stages.
            </p>
          </div>
        </div>
      </section>

      {/* About / Heritage Section */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 pb-20">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-3">
            <p className="text-xs font-medium text-[#8A6A1E]">Our Heritage · Approx. 1995–2012</p>
            <h2 className="font-display text-3xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
              Built by family values in Visweswarayapuram, Andhra Pradesh.
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Sri Gayatri Tuition Center was founded and led by my father and mother between approximately 1995 and 2012. Their commitment was simple: teach every subject thoroughly, explain calmly in both English and Telugu, and give each student the individual attention needed to clear every doubt.
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              The centre is currently closed and reopening has not yet been decided. This website honours that legacy while providing a structured registration and management platform if classes ever resume.
            </p>
            <Link to="/about" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A] pt-1">
              <span>Read our full story</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="lg:col-span-5 grid grid-cols-2 gap-4 text-sm">
            <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <p className="font-mono text-xs text-[#8A6A1E] mb-1">Period</p>
              <p className="font-display text-lg font-semibold text-[#0B1F3A]">~1995–2012</p>
              <p className="text-xs text-slate-500 mt-0.5">Historical operation</p>
            </div>
            <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <p className="font-mono text-xs text-[#8A6A1E] mb-1">Levels</p>
              <p className="font-display text-lg font-semibold text-[#0B1F3A]">KG–M.Tech.</p>
              <p className="text-xs text-slate-500 mt-0.5">All subjects taught</p>
            </div>
            <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <p className="font-mono text-xs text-[#8A6A1E] mb-1">Languages</p>
              <p className="font-display text-lg font-semibold text-[#0B1F3A]">English &amp; Telugu</p>
              <p className="text-xs text-slate-500 mt-0.5">Bilingual clarity</p>
            </div>
            <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <p className="font-mono text-xs text-[#8A6A1E] mb-1">Formats</p>
              <p className="font-display text-lg font-semibold text-[#0B1F3A]">1:1 &amp; Group</p>
              <p className="text-xs text-slate-500 mt-0.5">Individual attention</p>
            </div>
          </div>
        </div>
      </section>

      {/* Education Levels */}
      <section className="bg-white border-y border-slate-200 py-20">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div>
              <p className="text-xs font-medium text-[#8A6A1E] mb-2">Academic Programs</p>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
                Six stages of academic guidance.
              </h2>
              <p className="mt-2 text-xs font-medium text-[#8A6A1E]">
                Historically offered programs – Subject to reopening.
              </p>
            </div>
            <Link
              to="/courses"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A] whitespace-nowrap"
            >
              <span>View all courses</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {LEVELS.map((lvl) => (
              <Link
                key={lvl.key}
                to={lvl.to}
                className="group bg-[#F8FAFC] border border-slate-200 rounded-xl p-7 hover:border-[#1D4ED8] transition-colors flex flex-col justify-between"
              >
                <div>
                  <p className="text-xs text-slate-500 mb-3">
                    <span className="font-mono text-[#8A6A1E]">{lvl.number}</span>
                    {' · '}
                    <span>{lvl.subtitle}</span>
                  </p>
                  <h3 className="font-display text-2xl font-semibold text-[#0B1F3A] group-hover:text-[#1D4ED8] transition-colors">
                    {lvl.title}
                  </h3>
                  <p className="mt-3 text-sm text-slate-600 leading-relaxed max-w-lg">
                    {lvl.summary}
                  </p>
                </div>
                <span className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-[#0B1F3A]">
                  <span>Explore curriculum</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Teaching Methodology: Historical vs Potential Future Services */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 py-20">
        <div className="mb-10 max-w-2xl">
          <p className="text-xs font-medium text-[#8A6A1E] mb-2">Teaching Methodology</p>
          <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
            Historical practices and potential future services.
          </h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            We clearly distinguish what Sri Gayatri Tuition Center practiced historically from digital tools prepared for potential future reopening.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-7">
            <p className="text-xs font-semibold text-[#8A6A1E] mb-2">Historical Teaching Practice (~1995–2012)</p>
            <h3 className="font-display text-2xl font-semibold text-[#0B1F3A] mb-3">
              In-person individual attention &amp; bilingual clarity
            </h3>
            <ul className="space-y-2.5 text-sm text-slate-600 list-disc pl-5">
              <li>All subjects covered from Kindergarten/School through M.Tech.</li>
              <li>Both English and Telugu used naturally to explain core concepts.</li>
              <li>Both one-on-one individual tuition and small group learning available.</li>
              <li>Special focus on individual attention, homework guidance, and patient doubt clearing.</li>
            </ul>
          </div>
          <div className="bg-[#0B1F3A] text-white rounded-2xl p-7">
            <p className="text-xs font-semibold text-[#C8A24A] mb-2">Potential Future Services (If Reopened)</p>
            <h3 className="font-display text-2xl font-semibold mb-3">
              Modern portal tracking &amp; flexible support
            </h3>
            <ul className="space-y-2.5 text-sm text-slate-300 list-disc pl-5">
              <li>Optional online and hybrid learning formats alongside offline sessions.</li>
              <li>Dedicated Parent Portal to follow attendance, marks, assignments, and fees without requiring student logins for young learners.</li>
              <li>Structured batch rosters, study materials, and optional AI study assistance in English and Telugu.</li>
              <li>Formal admissions, capacity tracking, and verified fee receipts managed by the Head.</li>
            </ul>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="h-64 overflow-hidden">
              <SmartImage
                asset={RESPONSIVE_MEDIA.individualMentorship}
                alt="Illustrative one-on-one mathematics mentorship"
                fallbackTitle="Individual Mentorship"
                caption="Illustrative educational image — not an actual photograph of the centre."
              />
            </div>
            <div className="p-6 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
                  <BookOpen className="w-3.5 h-3.5 text-[#8A6A1E]" />
                  <span>Individual Learning</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-[#0B1F3A]">One-on-One Personal Mentorship</h3>
              </div>
              <Link to="/individual-learning" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A]">
                <span>Learn more</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="h-64 overflow-hidden">
              <SmartImage
                asset={RESPONSIVE_MEDIA.groupSeminar}
                alt="Illustrative small group academic seminar"
                fallbackTitle="Small Group Seminar"
                caption="Illustrative educational image — not an actual photograph of the centre."
              />
            </div>
            <div className="p-6 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
                  <Users className="w-3.5 h-3.5 text-[#8A6A1E]" />
                  <span>Group Learning</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-[#0B1F3A]">Focused Small Batches</h3>
              </div>
              <Link to="/group-learning" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A]">
                <span>Explore group batches</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Meet Our Teachers (Public Approved Profiles Only) */}
      <section className="bg-white border-y border-slate-200 py-20">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
          <div className="max-w-2xl mb-10">
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">Faculty</p>
            <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#0B1F3A]">
              Meet Our Teachers
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Only profiles approved for public display by the Tuition Center Head are shown here. Private contact details are never published.
            </p>
          </div>

          {teachers.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {teachers.map((t) => (
                <div key={t.id} className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-6 space-y-3">
                  <div className="flex items-center gap-4">
                    {t.photoUrl ? (
                      <img
                        src={t.photoUrl}
                        alt={t.displayName}
                        className="w-14 h-14 rounded-full object-cover border border-slate-200 shrink-0"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-full bg-[#0B1F3A] text-[#C8A24A] flex items-center justify-center shrink-0">
                        <GraduationCap className="w-6 h-6" />
                      </div>
                    )}
                    <div>
                      <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">{t.displayName}</h3>
                      {t.qualifications && <p className="text-xs text-slate-600">{t.qualifications}</p>}
                    </div>
                  </div>
                  {t.experience && <p className="text-xs text-slate-600"><strong className="text-[#0B1F3A]">Experience:</strong> {t.experience}</p>}
                  {t.subjects.length > 0 && (
                    <p className="text-xs text-slate-600"><strong className="text-[#0B1F3A]">Subjects:</strong> {t.subjects.join(', ')}</p>
                  )}
                  {t.educationLevels.length > 0 && (
                    <p className="text-xs text-slate-600">
                      <strong className="text-[#0B1F3A]">Levels:</strong>{' '}
                      {t.educationLevels.map((l) => LEVEL_LABELS[l] || l).join(' · ')}
                    </p>
                  )}
                  {t.methodology && <p className="text-sm text-slate-600 leading-relaxed">{t.methodology}</p>}
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
              {teachersLoaded
                ? 'No public teacher profiles have been published yet. Historically, the centre was founded and taught by the owner’s father and mother in Visweswarayapuram (approx. 1995–2012). Faculty details for any future reopening will only be published after official confirmation by the Head.'
                : 'Loading public faculty directory...'}
            </div>
          )}
        </div>
      </section>

      {/* Representative Courses Preview */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 py-20">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
          <div>
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">Course Directory</p>
            <h2 className="font-display text-3xl font-semibold text-[#0B1F3A]">
              Core academic tracks offered historically.
            </h2>
            <p className="mt-1.5 text-xs font-medium text-[#8A6A1E]">
              Historically offered programs – Subject to reopening.
            </p>
          </div>
          <Link to="/courses" className="text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A]">
            Browse full catalog →
          </Link>
        </div>

        <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3.5 px-5">Course</th>
                <th className="py-3.5 px-5">Level</th>
                <th className="py-3.5 px-5">Format</th>
                <th className="py-3.5 px-5 text-right">Fee</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {CATALOG_FALLBACK_COURSES.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-4 px-5">
                    <p className="font-medium text-[#0B1F3A]">
                      {c.title}{' '}
                      <span className="ml-1.5 font-mono text-[11px] font-normal text-[#8A6A1E]">{c.code}</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">{c.subjects.join(' · ')}</p>
                  </td>
                  <td className="py-4 px-5 text-slate-600 whitespace-nowrap">{LEVEL_LABELS[c.level]}</td>
                  <td className="py-4 px-5 text-slate-600 capitalize whitespace-nowrap">
                    {c.teachingMode === 'both' ? 'Individual & Group' : c.teachingMode}
                  </td>
                  <td className="py-4 px-5 text-right font-mono tabular-nums text-[#0B1F3A] whitespace-nowrap">
                    {formatCourseFee(c.monthlyFee)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Parent & Student Portal Experience + FAQs */}
      <section className="bg-white border-t border-slate-200 py-20">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs font-medium text-[#8A6A1E]">Parent &amp; Student Experience</p>
            <h2 className="font-display text-3xl font-semibold text-[#0B1F3A]">
              Designed for families first.
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              If classes reopen, younger and offline students do not need an email address or login account. The Parent Portal serves as the primary place to view attendance, marks, assignments, study materials, fee balances, and updates across one or more children. Older students may optionally receive a Student Portal account.
            </p>
            <div className="flex items-center gap-2 text-xs text-slate-500 pt-2">
              <HelpCircle className="w-4 h-4 text-[#8A6A1E]" />
              <span>Common questions answered on the right.</span>
            </div>
          </div>

          <div className="lg:col-span-7 divide-y divide-slate-200 border border-slate-200 rounded-xl bg-[#F8FAFC]">
            {FAQS.map((item) => (
              <details key={item.q} className="group p-5">
                <summary className="flex items-center justify-between gap-4 cursor-pointer list-none font-medium text-sm text-[#0B1F3A]">
                  <span>{item.q}</span>
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <p className="mt-3 text-sm text-slate-600 leading-relaxed">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Quiet Conversion Callout */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 pt-16">
        <div className="bg-[#0B1F3A] text-white rounded-2xl p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8">
            <h2 className="font-display text-3xl sm:text-4xl font-semibold [text-wrap:balance]">
              {admissionStatus === 'open'
                ? 'Admissions are currently open.'
                : admissionStatus === 'full'
                  ? 'Current intake is full.'
                  : 'Register your interest or open your portal.'}
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
              {admissionStatus === 'open'
                ? 'Submit a formal admission application online or sign in to your portal.'
                : admissionStatus === 'full'
                  ? 'You can join the waiting list (if enabled) or register your interest for future updates.'
                  : 'Share your contact details with no obligation or payment to hear directly from Sri Gayatri Tuition Center if operations resume.'}
            </p>
          </div>
          <div className="lg:col-span-4 flex flex-wrap lg:justify-end gap-3">
            <Link
              to={badgeMeta.ctaHref}
              className="px-5 py-3 text-sm font-medium bg-[#C8A24A] text-[#0B1F3A] rounded-lg hover:bg-[#D4B15C] transition-colors whitespace-nowrap"
            >
              {badgeMeta.ctaLabel}
            </Link>
            <Link
              to="/get-started"
              className="px-5 py-3 text-sm font-medium bg-white/10 text-white border border-white/20 rounded-lg hover:bg-white/20 transition-colors whitespace-nowrap"
            >
              Portal Sign In
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
