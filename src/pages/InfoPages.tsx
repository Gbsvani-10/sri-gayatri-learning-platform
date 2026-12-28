import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, Phone, Mail, Clock } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { SmartImage } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import { getAdmissionBadgeMeta, resolveAdmissionStatus } from '../lib/admissions';
import { RESPONSIVE_MEDIA, type ResponsiveImageAsset } from '../lib/constants';
import { usePageMeta } from '../lib/usePageMeta';

export function AboutPage() {
  usePageMeta({
    title: 'About | Sri Gayatri Tuition Center',
    description:
      'Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh. Learn about its teaching philosophy and current operational status.',
    canonicalPath: '/about',
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14 space-y-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">About Sri Gayatri Tuition Center · Approx. 1995–2012</p>
            <h1 className="font-display text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
              Built on patient teaching and genuine academic care.
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed">
              Historically, Sri Gayatri Tuition Center provided tuition from school level through M.Tech., with teaching support in English and Telugu. Founded by my father and mother in Visweswarayapuram, Andhra Pradesh (approximately 1995–2012), it offered both individual and group tuition with special emphasis on personal attention and doubt clearing.
            </p>
            <p className="mt-4 text-base text-slate-600 leading-relaxed">
              The centre is currently closed, admissions and classes are not active, and reopening has not yet been decided. This website honours that family heritage and preserves a structured platform should classes resume in the future.
            </p>
          </div>
          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-200">
              <SmartImage
                asset={RESPONSIVE_MEDIA.academicLibrary}
                alt="Illustrative reference library and reading lounge representing Sri Gayatri Tuition Center"
                fallbackTitle="Academic Reading Lounge"
                caption="Illustrative educational image — not an actual photograph of the centre."
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-10 border-t border-slate-200">
          <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-3">
            <p className="text-xs font-semibold text-[#8A6A1E]">Historical Facts (Approx. 1995–2012)</p>
            <h2 className="font-display text-2xl font-semibold text-[#0B1F3A]">What Sri Gayatri Tuition Center practised</h2>
            <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
              <li>Located in Visweswarayapuram, Andhra Pradesh, founded by the owner’s father and mother.</li>
              <li>Provided tuition from school level through M.Tech.</li>
              <li>Instruction delivered in both English and Telugu.</li>
              <li>Offered both individual (1:1) and group tuition with emphasis on individual attention and doubt clearing.</li>
            </ul>
          </div>
          <div className="bg-[#0B1F3A] text-white rounded-2xl p-7 space-y-3">
            <p className="text-xs font-semibold text-[#C8A24A]">Proposed Future Platform (If Reopened)</p>
            <h2 className="font-display text-2xl font-semibold">Prepared for structured digital support</h2>
            <ul className="space-y-2 text-sm text-slate-300 list-disc pl-5">
              <li>Formal admission workflows, capacity tracking, and waiting-list management controlled by the Head.</li>
              <li>Separate portals for Head, Teachers, Parents, and optional Student accounts.</li>
              <li>Attendance, marks, assignments, and verified fee receipts recorded transparently if classes resume.</li>
              <li>Optional bilingual AI study assistance for approved portal members.</li>
            </ul>
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}

interface TopicPageProps {
  kicker: string;
  title: string;
  description: string;
  asset: ResponsiveImageAsset;
  imageAlt: string;
  courseCode?: string;
  gradeInfo?: string;
  subjects?: string[];
  objectives?: string[];
  methodology?: string[];
  canonicalPath?: string;
  highlights: Array<{ num: string; heading: string; body: string }>;
}

export function TopicShowcasePage({
  kicker,
  title,
  description,
  asset,
  imageAlt,
  courseCode,
  gradeInfo,
  subjects,
  objectives,
  methodology,
  canonicalPath,
  highlights,
}: TopicPageProps) {
  const { settings } = useAuth();
  const admissionMeta = getAdmissionBadgeMeta(
    resolveAdmissionStatus(settings),
    Boolean(settings.waitingListEnabled),
  );
  usePageMeta({
    title: `${title} | Sri Gayatri Tuition Center`,
    description,
    canonicalPath,
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14 space-y-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">
              {kicker}
              {courseCode ? ` · ${courseCode}` : ''}
            </p>
            <h1 className="font-display text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
              {title}
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed">{description}</p>
            <div className="mt-5 p-3.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-600 leading-relaxed">
              <strong className="text-[#0B1F3A]">Historically offered programs – Subject to reopening.</strong>{' '}
              Current status: {admissionMeta.label}. No fees or classes are active unless officially announced.
            </div>
            {gradeInfo && (
              <p className="mt-4 text-sm text-slate-700">
                <span className="font-semibold text-[#0B1F3A]">Level / Grades:</span> {gradeInfo}
              </p>
            )}
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                to={admissionMeta.ctaHref}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] transition-colors"
              >
                <span>{admissionMeta.ctaLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/courses"
                className="inline-flex items-center px-5 py-2.5 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                View All Courses
              </Link>
            </div>
          </div>
          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-200">
              <SmartImage
                asset={asset}
                alt={imageAlt}
                fallbackTitle={title}
                caption="Illustrative educational image — not an actual photograph of the centre."
              />
            </div>
          </div>
        </div>

        {(subjects?.length || objectives?.length || methodology?.length) ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-8 border-t border-slate-200">
            {subjects && subjects.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-3">
                  Subjects &amp; Areas Covered
                </h2>
                <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
                  {subjects.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
            {objectives && objectives.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-3">
                  Learning Objectives
                </h2>
                <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
                  {objectives.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
            {methodology && methodology.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-3">
                  Teaching Methodology
                </h2>
                <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
                  {methodology.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        ) : null}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-8 border-t border-slate-200">
          {highlights.map((h) => (
            <div key={h.num} className="bg-white border border-slate-200 rounded-xl p-6">
              <p className="font-mono text-xs text-[#8A6A1E] mb-2">{h.num}</p>
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">{h.heading}</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">{h.body}</p>
            </div>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}

export function ContactPage() {
  const { settings } = useAuth();
  const admissionStatus = resolveAdmissionStatus(settings);
  const admissionMeta = getAdmissionBadgeMeta(admissionStatus, Boolean(settings.waitingListEnabled));
  usePageMeta({
    title: 'Contact | Sri Gayatri Tuition Center',
    description:
      'Operational status and enquiry contact details for Sri Gayatri Tuition Center (historically in Visweswarayapuram, Andhra Pradesh).',
    canonicalPath: '/contact',
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
        <div className="max-w-2xl mb-10">
          <div className="flex flex-wrap items-center gap-2.5 mb-3">
            <span className={`text-xs font-medium px-2.5 py-1 rounded-md border ${admissionMeta.toneClass}`}>
              {admissionMeta.label}
            </span>
            <span className="text-xs font-medium text-[#8A6A1E]">Contact &amp; Status</span>
          </div>
          <h1 className="font-display text-4xl font-semibold text-[#0B1F3A]">
            Reach Sri Gayatri Tuition Center.
          </h1>
          <p className="mt-4 text-base text-slate-600 leading-relaxed">
            {admissionStatus === 'closed'
              ? 'The centre is currently closed and reopening has not yet been decided. Please use the online enquiry / interest registration form below until verified phone, email, and address details are published.'
              : settings.statusMessage}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-12">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <MapPin className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Address</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{settings.address}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <Phone className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Phone</h2>
            <p className="text-sm font-mono text-slate-600">{settings.phone}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <Mail className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Email</h2>
            <p className="text-sm text-slate-600 break-all">{settings.email}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <Clock className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Operational Status</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{settings.hours}</p>
          </div>
        </div>

        <div className="bg-[#0B1F3A] text-white rounded-2xl p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div>
            <h2 className="font-display text-2xl font-semibold">Have a question or want reopening updates?</h2>
            <p className="text-sm text-slate-300 mt-1.5">
              Use the online enquiry form below — no payment is collected and no account is created.
            </p>
          </div>
          <Link
            to={admissionMeta.ctaHref}
            className="px-5 py-2.5 text-sm font-medium bg-[#C8A24A] text-[#0B1F3A] rounded-lg hover:bg-[#D4B15C] transition-colors whitespace-nowrap"
          >
            {admissionMeta.ctaLabel}
          </Link>
        </div>
      </div>
    </PublicLayout>
  );
}

export type TopicRouteSlug =
  | 'kindergarten'
  | 'primary'
  | 'school'
  | 'intermediate'
  | 'undergraduate'
  | 'postgraduate'
  | 'methodology'
  | 'individual-learning'
  | 'group-learning'
  | 'doubt-clearing';

const TOPIC_ROUTE_CONFIGS: Record<TopicRouteSlug, TopicPageProps> = {
  kindergarten: {
    kicker: 'Kindergarten Education · Proposed Future Category',
    courseCode: 'SG-KG-01',
    title: 'Proposed early learning foundations for LKG and UKG.',
    description:
      'Proposed future programme category (not part of the verified historical school-to-M.Tech. record, subject to official reopening). Focused on basic English and language development, number recognition, shapes, colours, patterns, and reading and writing readiness.',
    asset: RESPONSIVE_MEDIA.individualMentorship,
    imageAlt: 'Calm individual early learning guidance session',
    gradeInfo: 'LKG and UKG (proposed future offering; subject to reopening)',
    canonicalPath: '/programs/kindergarten',
    subjects: [
      'Early learning foundations',
      'Basic English and language development',
      'Number recognition and basic mathematics',
      'Shapes, colours, patterns, and activities',
      'Foundational reading and writing readiness',
    ],
    objectives: [
      'Build comfort with spoken English, listening, and early vocabulary.',
      'Develop confident number sense, counting, and pattern recognition.',
      'Encourage fine-motor control and readiness for early reading and writing.',
      'Nurture curiosity and positive learning habits without pressure.',
    ],
    methodology: [
      'Individual attention paced to each young learner.',
      'Activity-based learning using shapes, colours, patterns, and repetition.',
      'Age-appropriate, patient guidance encouraging questions and confidence.',
      'Clear parent communication regarding foundational progress.',
    ],
    highlights: [
      { num: '01', heading: 'LKG & UKG Focus', body: 'Structured early foundations preparing young learners gently for primary school.' },
      { num: '02', heading: 'Individual Attention', body: 'Every child learns at a comfortable pace with attentive one-on-one support.' },
      { num: '03', heading: 'Activity-Led Readiness', body: 'Shapes, colours, patterns, phonics, and basic numbers reinforced naturally.' },
    ],
  },
  primary: {
    kicker: 'Primary Education',
    courseCode: 'SG-PRI-01',
    title: 'Strong foundational skills across Classes 1–5.',
    description:
      'Historically offered primary-level instruction supporting steady conceptual growth in Mathematics, English, Telugu, Environmental Studies (EVS), and Basic Science through individual and small-group learning.',
    asset: RESPONSIVE_MEDIA.academicLibrary,
    imageAlt: 'Study desk and reference books supporting primary learners',
    gradeInfo: 'Classes 1–5 (CBSE, ICSE, and State Board learners supported historically)',
    canonicalPath: '/programs/primary',
    subjects: [
      'Mathematics',
      'English',
      'Telugu',
      'Environmental Studies (EVS)',
      'Basic Science',
    ],
    objectives: [
      'Establish clear understanding of arithmetic operations and everyday problem-solving.',
      'Strengthen reading comprehension, writing clarity, and communication in English and Telugu.',
      'Cultivate observation and curiosity through EVS and Basic Science concepts.',
      'Build disciplined homework and revision routines early.',
    ],
    methodology: [
      'Individual and small-group learning options matched to student needs.',
      'Concept-first explanations paired with guided practice and regular review.',
      'Balanced attention to language fluency, numeracy, and written expression.',
      'Supportive feedback shared with linked parents through the Parent Portal.',
    ],
    highlights: [
      { num: '01', heading: 'Core Subjects Covered', body: 'Mathematics, English, Telugu, Environmental Studies (EVS), and Basic Science.' },
      { num: '02', heading: 'Language & Numeracy', body: 'Reading, writing, communication, and foundational problem-solving taught clearly.' },
      { num: '03', heading: 'Small-Group & 1:1', body: 'Calm individual attention or intimate small-group sessions when operating.' },
    ],
  },
  school: {
    kicker: 'School Education · Classes 6–10',
    courseCode: 'SG-SCH-01',
    title: 'Strong fundamentals before high-stakes board years.',
    description:
      'Structured concept lessons in Mathematics, Physical Science, Biology, and English across CBSE, ICSE, and State Board curricula (available subject to centre reopening).',
    asset: RESPONSIVE_MEDIA.heroCampus,
    imageAlt: 'School students studying quietly in sunlit hall',
    gradeInfo: 'Classes 6–10',
    canonicalPath: '/programs/school',
    highlights: [
      { num: '01', heading: 'Core Concept Clarity', body: 'Step-by-step mastery of arithmetic, algebra, geometry, and foundational sciences (historically offered).' },
      { num: '02', heading: 'Guided Practice & Reviews', body: 'Proposed future approach: diagnostic check-ins and practice exercises to spot gaps early if reopened.' },
      { num: '03', heading: 'Parent Visibility (If Reopened)', body: 'Linked parents would view attendance, marks, and assignment progress through the Parent Portal.' },
    ],
  },
  intermediate: {
    kicker: 'Intermediate Education · Classes 11–12',
    courseCode: 'SG-INT-MPC / SG-INT-BIPC',
    title: 'Disciplined mentorship for MPC & BiPC learners.',
    description:
      'Historically offered guidance balancing board syllabus understanding with analytical problem solving, derivations, and dedicated doubt clearing in English and Telugu.',
    asset: RESPONSIVE_MEDIA.scienceFoundation,
    imageAlt: 'Illustrative mathematics notebook and calculus books',
    gradeInfo: 'Classes 11–12 (MPC & BiPC)',
    canonicalPath: '/programs/intermediate',
    highlights: [
      { num: '01', heading: 'MPC Analytical Rigor', body: 'Calculus, vectors, mechanics, electromagnetism, and organic chemistry taught methodically.' },
      { num: '02', heading: 'BiPC Conceptual Depth', body: 'Clear, diagram-supported instruction in Botany, Zoology, Physics, and Chemistry.' },
      { num: '03', heading: 'Structured Feedback (If Reopened)', body: 'Proposed future approach: review assessments and individual feedback once confirmed.' },
    ],
  },
  undergraduate: {
    kicker: 'Undergraduate Education',
    courseCode: 'SG-UG-CS',
    title: 'University mentorship in sciences, math & computing.',
    description:
      'Historically offered support for degree students seeking clarity across core university subjects, mathematics, and computing concepts (subject to reopening).',
    asset: RESPONSIVE_MEDIA.groupSeminar,
    imageAlt: 'Illustrative university students in a small seminar',
    gradeInfo: 'B.Sc., B.Tech., BCA & Degree Programs',
    canonicalPath: '/programs/undergraduate',
    highlights: [
      { num: '01', heading: 'Syllabus Alignment', body: 'Sessions guided by the student’s university syllabus topics and academic goals.' },
      { num: '02', heading: 'Concept & Logic Focus', body: 'Step-by-step walkthroughs of foundational mathematics, algorithms, and core papers.' },
      { num: '03', heading: '1:1 or Group Format', body: 'Historically offered as individual mentorship or small group tuition.' },
    ],
  },
  postgraduate: {
    kicker: 'Postgraduate Education',
    courseCode: 'SG-PG-01',
    title: 'Focused academic guidance for advanced scholars.',
    description:
      'Historically offered through M.Tech., supporting postgraduate learners in core theory papers, mathematical proofs, and structured academic study (subject to reopening).',
    asset: RESPONSIVE_MEDIA.academicLibrary,
    imageAlt: 'Illustrative quiet postgraduate reading lounge',
    gradeInfo: 'M.Sc., M.Tech., MCA, M.Com. & M.A.',
    canonicalPath: '/programs/postgraduate',
    highlights: [
      { num: '01', heading: 'Advanced Theory Support', body: 'Calm walkthroughs of postgraduate proofs, models, and core concepts.' },
      { num: '02', heading: 'Flexible Approach (If Reopened)', body: 'Proposed future scheduling coordinated directly with the Head upon reopening.' },
      { num: '03', heading: 'Conceptual Clarity', body: 'Individual attention focused on resolving doubts thoroughly before moving ahead.' },
    ],
  },
  methodology: {
    kicker: 'Teaching Methodology',
    title: 'A calm, repeatable cycle from doubt to mastery.',
    description:
      'Historically grounded in individual attention, bilingual English & Telugu explanations, and patient doubt clearing. Digital portal features represent our proposed future platform if reopened.',
    asset: RESPONSIVE_MEDIA.individualMentorship,
    imageAlt: 'Illustrative mentor guiding student through proof',
    highlights: [
      { num: '01', heading: 'Diagnose First', body: 'Identify prerequisite gaps patiently before layering new chapters.' },
      { num: '02', heading: 'English & Telugu', body: 'Explain ideas naturally in both English and Telugu to deepen comprehension.' },
      { num: '03', heading: 'Portal Tracking (If Reopened)', body: 'Proposed future platform: timely marks, notes, and parent visibility inside portals.' },
    ],
  },
  'individual-learning': {
    kicker: 'Individual Learning',
    title: 'One mentor, one student, completely tailored pacing.',
    description:
      'Historically offered for learners seeking undivided attention and rapid strengthening of specific chapters (subject to reopening).',
    asset: RESPONSIVE_MEDIA.individualMentorship,
    imageAlt: 'Illustrative individual mentorship session',
    highlights: [
      { num: '01', heading: 'Personal Syllabus Pace', body: 'Spend extra time on tough concepts and move steadily through strengths.' },
      { num: '02', heading: 'Private Doubt Space', body: 'Students ask questions freely without hesitation.' },
      { num: '03', heading: 'Session Logging (If Reopened)', body: 'Proposed future platform: completed classes tracked inside the portal.' },
    ],
  },
  'group-learning': {
    kicker: 'Group Learning',
    title: 'Small seminar batches built for active discussion.',
    description:
      'Historically offered in small groups to preserve individual accountability while letting learners benefit from peer questions (subject to reopening).',
    asset: RESPONSIVE_MEDIA.groupSeminar,
    imageAlt: 'Illustrative small seminar batch around wooden table',
    highlights: [
      { num: '01', heading: 'Focused Group Size', body: 'Small groups where learners receive genuine attention.' },
      { num: '02', heading: 'Schedules Subject to Reopening', body: 'Batch timings and calendars will only be published if operations resume.' },
      { num: '03', heading: 'Peer Reasoning', body: 'Discussing concepts together deepens understanding and confidence.' },
    ],
  },
  'doubt-clearing': {
    kicker: 'Doubt Clearing',
    title: 'Resolve every question before it becomes a gap.',
    description:
      'Doubt clearing was a core historical speciality of Sri Gayatri Tuition Center. Optional digital AI study assistance is prepared as a proposed feature for approved portal members if reopened.',
    asset: RESPONSIVE_MEDIA.scienceFoundation,
    imageAlt: 'Illustrative study tools and open mathematics notebook',
    highlights: [
      { num: '01', heading: 'Patient Doubt Clearing', body: 'Historically the centre’s speciality: resolving questions before progressing.' },
      { num: '02', heading: 'Optional AI Support (If Reopened)', body: 'Proposed future tool for approved portal users seeking step-by-step revision hints.' },
      { num: '03', heading: 'English & Telugu', body: 'Clear conceptual phrasing tailored to each learner’s comfort.' },
    ],
  },
};

export function TopicRoutePage({ slug }: { slug: TopicRouteSlug }) {
  return <TopicShowcasePage {...TOPIC_ROUTE_CONFIGS[slug]} />;
}

