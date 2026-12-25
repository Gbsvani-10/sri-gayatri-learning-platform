import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';
import { RESPONSIVE_MEDIA } from './lib/constants';
import { usePageMeta } from './lib/usePageMeta';
import { HomePage } from './pages/HomePage';

// Route-level code splitting for secondary public pages and all four portals
const CoursesPage = lazy(() => import('./pages/CoursesPage').then((m) => ({ default: m.CoursesPage })));
const AboutPage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.AboutPage })));
const ContactPage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.ContactPage })));
const TopicShowcasePage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.TopicShowcasePage })));
const EnquiryPage = lazy(() => import('./pages/EnquiryPage').then((m) => ({ default: m.EnquiryPage })));
const GetStartedPage = lazy(() => import('./pages/GetStartedPage').then((m) => ({ default: m.GetStartedPage })));
const RoleAuthPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.RoleAuthPage })));
const PendingApprovalPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.PendingApprovalPage })));

const HeadPortal = lazy(() => import('./pages/portals/HeadPortal').then((m) => ({ default: m.HeadPortal })));
const StudentPortal = lazy(() => import('./pages/portals/StudentPortal').then((m) => ({ default: m.StudentPortal })));
const TeacherPortal = lazy(() => import('./pages/portals/TeacherPortal').then((m) => ({ default: m.TeacherPortal })));
const ParentPortal = lazy(() => import('./pages/portals/ParentPortal').then((m) => ({ default: m.ParentPortal })));

function RouteFallback() {
  return (
    <div className="min-h-[60vh] bg-[#F8FAFC] flex items-center justify-center p-6">
      <p className="text-sm text-slate-600">Loading page...</p>
    </div>
  );
}

function NoIndexWrapper({ title, children }: { title: string; children: React.ReactNode }) {
  usePageMeta({
    title: `${title} — Sri Gayatri Tuition Center`,
    description: 'Private authenticated portal for Sri Gayatri Tuition Center.',
    noindex: true,
  });
  return <>{children}</>;
}

function ProtectedPortal({
  allowedRole,
  title,
  children,
}: {
  allowedRole: 'head' | 'student' | 'teacher' | 'parent';
  title: string;
  children: React.ReactNode;
}) {
  const { user, emailVerified, profile, isAdmin, authReady, profileLoading, ensureAuthInitialized } = useAuth();

  useEffect(() => {
    void ensureAuthInitialized();
  }, [ensureAuthInitialized]);

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <p className="text-sm text-slate-600">Verifying your session...</p>
      </div>
    );
  }

  if (!user) {
    return <Navigate to={`/login/${allowedRole}`} replace />;
  }

  if (!emailVerified) {
    return <Navigate to="/pending" replace />;
  }

  if (allowedRole === 'head') {
    return isAdmin ? <NoIndexWrapper title={title}>{children}</NoIndexWrapper> : <Navigate to="/pending" replace />;
  }

  if (isAdmin) {
    return <NoIndexWrapper title={title}>{children}</NoIndexWrapper>;
  }

  if (!profile || profile.status !== 'approved' || profile.role !== allowedRole) {
    return <Navigate to="/pending" replace />;
  }

  return <NoIndexWrapper title={title}>{children}</NoIndexWrapper>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              {/* Public Website Routes */}
              <Route path="/" element={<HomePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/courses" element={<CoursesPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/enquiry" element={<EnquiryPage mode="interest" />} />
              <Route path="/apply" element={<EnquiryPage mode="application" />} />
              <Route path="/waiting-list" element={<EnquiryPage mode="waitlist" />} />
              <Route path="/get-started" element={<GetStartedPage />} />

              <Route
                path="/programs/kindergarten"
                element={
                  <TopicShowcasePage
                    kicker="Kindergarten Education"
                    courseCode="SG-KG-01"
                    title="Gentle early learning foundations for LKG and UKG."
                    description="Historically offered early childhood guidance focused on curiosity, basic English and language development, number recognition, shapes, colours, patterns, and reading and writing readiness in a calm, supportive setting."
                    asset={RESPONSIVE_MEDIA.individualMentorship}
                    imageAlt="Calm individual early learning guidance session"
                    gradeInfo="LKG and UKG (age eligibility not specified; discussed upon enquiry if operations resume)"
                    canonicalPath="/programs/kindergarten"
                    subjects={[
                      'Early learning foundations',
                      'Basic English and language development',
                      'Number recognition and basic mathematics',
                      'Shapes, colours, patterns, and activities',
                      'Foundational reading and writing readiness',
                    ]}
                    objectives={[
                      'Build comfort with spoken English, listening, and early vocabulary.',
                      'Develop confident number sense, counting, and pattern recognition.',
                      'Encourage fine-motor control and readiness for early reading and writing.',
                      'Nurture curiosity and positive learning habits without pressure.',
                    ]}
                    methodology={[
                      'Individual attention paced to each young learner.',
                      'Activity-based learning using shapes, colours, patterns, and repetition.',
                      'Age-appropriate, patient guidance encouraging questions and confidence.',
                      'Clear parent communication regarding foundational progress.',
                    ]}
                    highlights={[
                      { num: '01', heading: 'LKG & UKG Focus', body: 'Structured early foundations preparing young learners gently for primary school.' },
                      { num: '02', heading: 'Individual Attention', body: 'Every child learns at a comfortable pace with attentive one-on-one support.' },
                      { num: '03', heading: 'Activity-Led Readiness', body: 'Shapes, colours, patterns, phonics, and basic numbers reinforced naturally.' },
                    ]}
                  />
                }
              />
              <Route
                path="/programs/primary"
                element={
                  <TopicShowcasePage
                    kicker="Primary Education"
                    courseCode="SG-PRI-01"
                    title="Strong foundational skills across Classes 1–5."
                    description="Historically offered primary-level instruction supporting steady conceptual growth in Mathematics, English, Telugu, Environmental Studies (EVS), and Basic Science through individual and small-group learning."
                    asset={RESPONSIVE_MEDIA.academicLibrary}
                    imageAlt="Study desk and reference books supporting primary learners"
                    gradeInfo="Classes 1–5 (CBSE, ICSE, and State Board learners supported historically)"
                    canonicalPath="/programs/primary"
                    subjects={[
                      'Mathematics',
                      'English',
                      'Telugu',
                      'Environmental Studies (EVS)',
                      'Basic Science',
                    ]}
                    objectives={[
                      'Establish clear understanding of arithmetic operations and everyday problem-solving.',
                      'Strengthen reading comprehension, writing clarity, and communication in English and Telugu.',
                      'Cultivate observation and curiosity through EVS and Basic Science concepts.',
                      'Build disciplined homework and revision routines early.',
                    ]}
                    methodology={[
                      'Individual and small-group learning options matched to student needs.',
                      'Concept-first explanations paired with guided practice and regular review.',
                      'Balanced attention to language fluency, numeracy, and written expression.',
                      'Supportive feedback shared with linked parents through the Parent Portal.',
                    ]}
                    highlights={[
                      { num: '01', heading: 'Core Subjects Covered', body: 'Mathematics, English, Telugu, Environmental Studies (EVS), and Basic Science.' },
                      { num: '02', heading: 'Language & Numeracy', body: 'Reading, writing, communication, and foundational problem-solving taught clearly.' },
                      { num: '03', heading: 'Small-Group & 1:1', body: 'Calm individual attention or intimate small-group sessions when operating.' },
                    ]}
                  />
                }
              />
              <Route
                path="/programs/school"
                element={
                  <TopicShowcasePage
                    kicker="School Education · Classes 6–10"
                    courseCode="SG-SCH-01"
                    title="Strong fundamentals before high-stakes board years."
                    description="Structured concept lessons in Mathematics, Physical Science, Biology, and English across CBSE, ICSE, and State Board curricula (available subject to centre reopening)."
                    asset={RESPONSIVE_MEDIA.heroCampus}
                    imageAlt="School students studying quietly in sunlit hall"
                    gradeInfo="Classes 6–10"
                    canonicalPath="/programs/school"
                    highlights={[
                      { num: '01', heading: 'Core Concept Clarity', body: 'Step-by-step mastery of arithmetic, algebra, geometry, and foundational sciences (historically offered).' },
                      { num: '02', heading: 'Guided Practice & Reviews', body: 'Proposed future approach: diagnostic check-ins and practice exercises to spot gaps early if reopened.' },
                      { num: '03', heading: 'Parent Visibility (If Reopened)', body: 'Linked parents would view attendance, marks, and assignment progress through the Parent Portal.' },
                    ]}
                  />
                }
              />
              <Route
                path="/programs/intermediate"
                element={
                  <TopicShowcasePage
                    kicker="Intermediate Education · Classes 11–12"
                    courseCode="SG-INT-MPC / SG-INT-BIPC"
                    title="Disciplined mentorship for MPC & BiPC learners."
                    description="Historically offered guidance balancing board syllabus understanding with analytical problem solving, derivations, and dedicated doubt clearing in English and Telugu."
                    asset={RESPONSIVE_MEDIA.scienceFoundation}
                    imageAlt="Illustrative mathematics notebook and calculus books"
                    gradeInfo="Classes 11–12 (MPC & BiPC)"
                    canonicalPath="/programs/intermediate"
                    highlights={[
                      { num: '01', heading: 'MPC Analytical Rigor', body: 'Calculus, vectors, mechanics, electromagnetism, and organic chemistry taught methodically.' },
                      { num: '02', heading: 'BiPC Conceptual Depth', body: 'Clear, diagram-supported instruction in Botany, Zoology, Physics, and Chemistry.' },
                      { num: '03', heading: 'Structured Feedback (If Reopened)', body: 'Proposed future approach: review assessments and individual feedback once confirmed.' },
                    ]}
                  />
                }
              />
              <Route
                path="/programs/undergraduate"
                element={
                  <TopicShowcasePage
                    kicker="Undergraduate Education"
                    courseCode="SG-UG-CS"
                    title="University mentorship in sciences, math & computing."
                    description="Historically offered support for degree students seeking clarity across core university subjects, mathematics, and computing concepts (subject to reopening)."
                    asset={RESPONSIVE_MEDIA.groupSeminar}
                    imageAlt="Illustrative university students in a small seminar"
                    gradeInfo="B.Sc., B.Tech., BCA & Degree Programs"
                    canonicalPath="/programs/undergraduate"
                    highlights={[
                      { num: '01', heading: 'Syllabus Alignment', body: 'Sessions guided by the student’s university syllabus topics and academic goals.' },
                      { num: '02', heading: 'Concept & Logic Focus', body: 'Step-by-step walkthroughs of foundational mathematics, algorithms, and core papers.' },
                      { num: '03', heading: '1:1 or Group Format', body: 'Historically offered as individual mentorship or small group tuition.' },
                    ]}
                  />
                }
              />
              <Route
                path="/programs/postgraduate"
                element={
                  <TopicShowcasePage
                    kicker="Postgraduate Education"
                    courseCode="SG-PG-01"
                    title="Focused academic guidance for advanced scholars."
                    description="Historically offered through M.Tech., supporting postgraduate learners in core theory papers, mathematical proofs, and structured academic study (subject to reopening)."
                    asset={RESPONSIVE_MEDIA.academicLibrary}
                    imageAlt="Illustrative quiet postgraduate reading lounge"
                    gradeInfo="M.Sc., M.Tech., MCA, M.Com. & M.A."
                    canonicalPath="/programs/postgraduate"
                    highlights={[
                      { num: '01', heading: 'Advanced Theory Support', body: 'Calm walkthroughs of postgraduate proofs, models, and core concepts.' },
                      { num: '02', heading: 'Flexible Approach (If Reopened)', body: 'Proposed future scheduling coordinated directly with the Head upon reopening.' },
                      { num: '03', heading: 'Conceptual Clarity', body: 'Individual attention focused on resolving doubts thoroughly before moving ahead.' },
                    ]}
                  />
                }
              />
              <Route
                path="/methodology"
                element={
                  <TopicShowcasePage
                    kicker="Teaching Methodology"
                    title="A calm, repeatable cycle from doubt to mastery."
                    description="Historically grounded in individual attention, bilingual English & Telugu explanations, and patient doubt clearing. Digital portal features represent our proposed future platform if reopened."
                    asset={RESPONSIVE_MEDIA.individualMentorship}
                    imageAlt="Illustrative mentor guiding student through proof"
                    highlights={[
                      { num: '01', heading: 'Diagnose First', body: 'Identify prerequisite gaps patiently before layering new chapters.' },
                      { num: '02', heading: 'English & Telugu', body: 'Explain ideas naturally in both English and Telugu to deepen comprehension.' },
                      { num: '03', heading: 'Portal Tracking (If Reopened)', body: 'Proposed future platform: timely marks, notes, and parent visibility inside portals.' },
                    ]}
                  />
                }
              />
              <Route
                path="/individual-learning"
                element={
                  <TopicShowcasePage
                    kicker="Individual Learning"
                    title="One mentor, one student, completely tailored pacing."
                    description="Historically offered for learners seeking undivided attention and rapid strengthening of specific chapters (subject to reopening)."
                    asset={RESPONSIVE_MEDIA.individualMentorship}
                    imageAlt="Illustrative individual mentorship session"
                    highlights={[
                      { num: '01', heading: 'Personal Syllabus Pace', body: 'Spend extra time on tough concepts and move steadily through strengths.' },
                      { num: '02', heading: 'Private Doubt Space', body: 'Students ask questions freely without hesitation.' },
                      { num: '03', heading: 'Session Logging (If Reopened)', body: 'Proposed future platform: completed classes tracked inside the portal.' },
                    ]}
                  />
                }
              />
              <Route
                path="/group-learning"
                element={
                  <TopicShowcasePage
                    kicker="Group Learning"
                    title="Small seminar batches built for active discussion."
                    description="Historically offered in small groups to preserve individual accountability while letting learners benefit from peer questions (subject to reopening)."
                    asset={RESPONSIVE_MEDIA.groupSeminar}
                    imageAlt="Illustrative small seminar batch around wooden table"
                    highlights={[
                      { num: '01', heading: 'Focused Group Size', body: 'Small groups where learners receive genuine attention.' },
                      { num: '02', heading: 'Schedules Subject to Reopening', body: 'Batch timings and calendars will only be published if operations resume.' },
                      { num: '03', heading: 'Peer Reasoning', body: 'Discussing concepts together deepens understanding and confidence.' },
                    ]}
                  />
                }
              />
              <Route
                path="/doubt-clearing"
                element={
                  <TopicShowcasePage
                    kicker="Doubt Clearing"
                    title="Resolve every question before it becomes a gap."
                    description="Doubt clearing was a core historical speciality of Sri Gayatri Tuition Center. Optional digital AI study assistance is prepared as a proposed feature for approved portal members if reopened."
                    asset={RESPONSIVE_MEDIA.scienceFoundation}
                    imageAlt="Illustrative study tools and open mathematics notebook"
                    highlights={[
                      { num: '01', heading: 'Patient Doubt Clearing', body: 'Historically the centre’s speciality: resolving questions before progressing.' },
                      { num: '02', heading: 'Optional AI Support (If Reopened)', body: 'Proposed future tool for approved portal users seeking step-by-step revision hints.' },
                      { num: '03', heading: 'English & Telugu', body: 'Clear conceptual phrasing tailored to each learner’s comfort.' },
                    ]}
                  />
                }
              />

              {/* Authentication & Approval Gate (noindex) */}
              <Route
                path="/login/:role"
                element={
                  <NoIndexWrapper title="Portal Sign In">
                    <RoleAuthPage />
                  </NoIndexWrapper>
                }
              />
              <Route
                path="/pending"
                element={
                  <NoIndexWrapper title="Account Status">
                    <PendingApprovalPage />
                  </NoIndexWrapper>
                }
              />

              {/* Four Role-Protected Portals (noindex) */}
              <Route
                path="/portal/head"
                element={
                  <ProtectedPortal allowedRole="head" title="Head Administration">
                    <HeadPortal />
                  </ProtectedPortal>
                }
              />
              <Route
                path="/portal/student"
                element={
                  <ProtectedPortal allowedRole="student" title="Student Portal">
                    <StudentPortal />
                  </ProtectedPortal>
                }
              />
              <Route
                path="/portal/teacher"
                element={
                  <ProtectedPortal allowedRole="teacher" title="Teacher Portal">
                    <TeacherPortal />
                  </ProtectedPortal>
                }
              />
              <Route
                path="/portal/parent"
                element={
                  <ProtectedPortal allowedRole="parent" title="Parent Portal">
                    <ParentPortal />
                  </ProtectedPortal>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
