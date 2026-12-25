import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Users, MessageSquare, HelpCircle, Calendar } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { SmartImage } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import { CATALOG_FALLBACK_COURSES, LEVEL_LABELS, RESPONSIVE_MEDIA, formatCourseFee } from '../lib/constants';
import { usePageMeta } from '../lib/usePageMeta';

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
    summary: 'Foundational clarity in Mathematics, Sciences, and English built through patience and guided daily practice.',
    to: '/programs/school',
  },
  {
    key: 'intermediate',
    number: '04',
    title: 'Intermediate Education',
    subtitle: 'Classes 11 – 12 · MPC & BiPC Tracks',
    summary: 'Rigorous analytical preparation balancing board curriculum mastery with calm, methodical doubt resolution.',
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
    subtitle: 'M.Sc., MCA, M.Com. & M.A. Scholars',
    summary: 'Individual seminar support for advanced theory papers, mathematical proofs, and structured academic writing.',
    to: '/programs/postgraduate',
  },
];

export function HomePage() {
  const { settings } = useAuth();

  usePageMeta({
    title: 'Sri Gayatri Tuition Center | Visweswarayapuram, Andhra Pradesh',
    description:
      'Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh, supporting kindergarten, primary, school, intermediate, undergraduate, and postgraduate learners. Historically offered programs – Subject to reopening.',
    canonicalPath: '/',
  });

  return (
    <PublicLayout>
      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 pt-10 pb-14 lg:pt-14 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#8A6A1E] mb-4">
              {settings.admissionsOpen ? 'Admissions Open' : 'Not Currently Operating · Admissions Closed'}
              {' · '}
              {settings.academicYear}
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[52px] font-semibold tracking-tight text-[#0B1F3A] leading-[1.12] [text-wrap:balance]">
              Individual attention for lasting conceptual mastery.
            </h1>
            <p className="mt-6 text-base text-slate-600 leading-relaxed max-w-xl">
              Sri Gayatri Tuition Center historically served learners in Visweswarayapuram, Andhra Pradesh across kindergarten, primary, school, intermediate, undergraduate, and postgraduate education through personal mentorship, small group seminars, and doubt-clearing support.
            </p>

            {/* Configurable Operational Notice */}
            <div className="mt-7 p-4 bg-white border border-slate-200 rounded-xl max-w-xl">
              <p className="text-xs font-semibold text-[#0B1F3A] mb-1">
                {settings.statusLabel}
                {' · '}
                {settings.classesRunning ? 'Classes in session' : 'Classes not currently in session'}
              </p>
              <p className="text-sm text-slate-600 leading-relaxed">
                {settings.statusMessage}
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to="/get-started"
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] transition-colors whitespace-nowrap"
              >
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/enquiry"
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium text-[#0B1F3A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <Calendar className="w-4 h-4 text-[#8A6A1E]" />
                <span>Submit Enquiry</span>
              </Link>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[340px] lg:min-h-[480px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
              <SmartImage
                asset={RESPONSIVE_MEDIA.heroCampus}
                priority
                alt="Sunlit study hall at Sri Gayatri Tuition Center with oak desks and navy paneling"
                fallbackTitle="Sri Gayatri Tuition Center Study Hall"
                className="w-full h-full object-cover"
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
              Every learner’s pace, strengths, and concept gaps guide their personal study plan.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-1.5">02</p>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Strong Foundations</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Emphasis on first-principles reasoning instead of rote memorization or shortcuts.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-1.5">03</p>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Dedicated Doubt Clearing</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Structured review windows with faculty so no question goes unresolved before exams.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-1.5">04</p>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Connected Portals</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Dedicated role-based workspaces for Students, Teachers, Parents, and the Head.
            </p>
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

      {/* Teaching Methodology — Asymmetric Editorial Split */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 py-20">
        <div className="mb-12 max-w-2xl">
          <p className="text-xs font-medium text-[#8A6A1E] mb-2">Teaching Methodology</p>
          <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
            Personal instruction paired with calm peer collaboration.
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="h-72 overflow-hidden">
              <SmartImage
                asset={RESPONSIVE_MEDIA.individualMentorship}
                alt="One-on-one mathematics mentorship at Sri Gayatri Tuition Center"
                fallbackTitle="Individual Mentorship"
              />
            </div>
            <div className="p-7 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
                  <BookOpen className="w-3.5 h-3.5 text-[#8A6A1E]" />
                  <span>Individual Learning</span>
                </div>
                <h3 className="font-display text-2xl font-semibold text-[#0B1F3A]">
                  One-on-One Personal Mentorship
                </h3>
                <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                  Students who benefit from focused pacing work directly with an assigned mentor who diagnoses gaps, adapts lesson speed, and reviews every problem step by step.
                </p>
              </div>
              <Link
                to="/individual-learning"
                className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A]"
              >
                <span>Learn about individual tracks</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="h-72 overflow-hidden">
              <SmartImage
                asset={RESPONSIVE_MEDIA.groupSeminar}
                alt="Small group physics seminar with instructor"
                fallbackTitle="Small Group Seminar"
              />
            </div>
            <div className="p-7 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
                  <Users className="w-3.5 h-3.5 text-[#8A6A1E]" />
                  <span>Group Learning</span>
                </div>
                <h3 className="font-display text-2xl font-semibold text-[#0B1F3A]">
                  Focused Small Batches
                </h3>
                <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                  Collaborative seminar tables encourage structured problem discussion, peer explanation, and disciplined exam habits without overcrowded classrooms.
                </p>
              </div>
              <Link
                to="/group-learning"
                className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A]"
              >
                <span>Explore group batches</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#0B1F3A] text-white rounded-2xl p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#C8A24A] mb-3">
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Doubt Clearing</span>
              </div>
              <h3 className="font-display text-2xl font-semibold">
                Every Question Receives a Clear Explanation
              </h3>
              <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                Dedicated faculty review hours let students revisit derivations, numerical problems, and tricky board concepts until understanding feels effortless.
              </p>
            </div>
            <Link
              to="/doubt-clearing"
              className="mt-8 inline-flex items-center gap-1.5 text-sm font-medium text-[#C8A24A] hover:text-white transition-colors"
            >
              <span>How doubt clearing works</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            <div className="md:col-span-7">
              <div className="flex items-center gap-2 text-xs text-slate-500 mb-3">
                <MessageSquare className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>AI Learning Assistant</span>
              </div>
              <h3 className="font-display text-2xl font-semibold text-[#0B1F3A]">
                Private AI Study Support in English & Telugu
              </h3>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                Approved students get guided step-by-step explanations, practice checks, and revision plans. Approved faculty can generate lesson plans and conceptual quizzes securely inside their portal.
              </p>
              <Link
                to="/get-started"
                className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#0B1F3A]"
              >
                <span>Access via Student or Teacher Portal</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
            <div className="md:col-span-5 h-48 rounded-xl overflow-hidden border border-slate-200">
              <SmartImage
                asset={RESPONSIVE_MEDIA.scienceFoundation}
                alt="Mathematics notebook, brass compass, and textbooks"
                fallbackTitle="Guided Study Practice"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Representative Courses Preview */}
      <section className="bg-white border-t border-slate-200 py-20">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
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

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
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
        </div>
      </section>

      {/* Quiet Conversion Callout */}
      <section className="max-w-7xl mx-auto px-5 sm:px-8 pt-16">
        <div className="bg-[#0B1F3A] text-white rounded-2xl p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8">
            <h2 className="font-display text-3xl sm:text-4xl font-semibold [text-wrap:balance]">
              Register your academic interest or open your portal.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
              Submit an enquiry to hear directly from Sri Gayatri Tuition Center when new batches open, or sign into the Head, Student, Teacher, or Parent portal.
            </p>
          </div>
          <div className="lg:col-span-4 flex flex-wrap lg:justify-end gap-3">
            <Link
              to="/enquiry"
              className="px-5 py-3 text-sm font-medium bg-[#C8A24A] text-[#0B1F3A] rounded-lg hover:bg-[#D4B15C] transition-colors whitespace-nowrap"
            >
              Submit Enquiry
            </Link>
            <Link
              to="/get-started"
              className="px-5 py-3 text-sm font-medium bg-white/10 text-white border border-white/20 rounded-lg hover:bg-white/20 transition-colors whitespace-nowrap"
            >
              Get Started
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
