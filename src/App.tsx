import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';
import { HomePage } from './pages/HomePage';
import { CoursesPage } from './pages/CoursesPage';
import { AboutPage, ContactPage, TopicShowcasePage } from './pages/InfoPages';
import { EnquiryPage } from './pages/EnquiryPage';
import { GetStartedPage } from './pages/GetStartedPage';
import { PendingApprovalPage, RoleAuthPage } from './pages/AuthPages';
import { HeadPortal } from './pages/portals/HeadPortal';
import { StudentPortal } from './pages/portals/StudentPortal';
import { TeacherPortal } from './pages/portals/TeacherPortal';
import { ParentPortal } from './pages/portals/ParentPortal';
import { MEDIA_ASSETS } from './lib/constants';

function ProtectedPortal({
  allowedRole,
  children,
}: {
  allowedRole: 'head' | 'student' | 'teacher' | 'parent';
  children: React.ReactNode;
}) {
  const { user, profile, isAdmin, authReady, profileLoading } = useAuth();

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <p className="text-sm text-slate-500">Verifying your session...</p>
      </div>
    );
  }

  if (!user) {
    return <Navigate to={`/login/${allowedRole}`} replace />;
  }

  if (allowedRole === 'head') {
    return isAdmin ? <>{children}</> : <Navigate to="/pending" replace />;
  }

  if (isAdmin) {
    return <>{children}</>;
  }

  if (!profile || profile.status !== 'approved' || profile.role !== allowedRole) {
    return <Navigate to="/pending" replace />;
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Website Routes */}
            <Route path="/" element={<HomePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/courses" element={<CoursesPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/enquiry" element={<EnquiryPage />} />
            <Route path="/get-started" element={<GetStartedPage />} />

            <Route
              path="/programs/school"
              element={
                <TopicShowcasePage
                  kicker="School Education · Classes 6–10"
                  title="Strong fundamentals before high-stakes board years."
                  description="We support CBSE, ICSE, and State Board students with structured concept lessons in Mathematics, Physical Science, Biology, and English, ensuring calm confidence before Class 10 board exams."
                  image={MEDIA_ASSETS.heroCampus}
                  imageAlt="School students studying quietly in sunlit hall"
                  highlights={[
                    { num: '01', heading: 'Core Concept Clarity', body: 'Step-by-step mastery of arithmetic, algebra, geometry, and foundational sciences.' },
                    { num: '02', heading: 'Regular Practice Reviews', body: 'Weekly worksheets and diagnostic check-ins spot learning gaps early.' },
                    { num: '03', heading: 'Parent Visibility', body: 'Linked parents stay informed on attendance, marks, and assignment progress.' },
                  ]}
                />
              }
            />
            <Route
              path="/programs/intermediate"
              element={
                <TopicShowcasePage
                  kicker="Intermediate Education · Classes 11–12"
                  title="Disciplined mentorship for MPC & BiPC learners."
                  description="Our Intermediate program balances thorough board syllabus completion with analytical problem solving, clear derivations, and dedicated doubt-clearing reviews."
                  image={MEDIA_ASSETS.scienceFoundation}
                  imageAlt="Mathematics notebook and calculus books"
                  highlights={[
                    { num: '01', heading: 'MPC Analytical Rigor', body: 'Calculus, vectors, mechanics, electromagnetism, and organic chemistry taught methodically.' },
                    { num: '02', heading: 'BiPC Conceptual Depth', body: 'Visual, diagram-anchored instruction in Botany, Zoology, Physics, and Chemistry.' },
                    { num: '03', heading: 'Exam Readiness', body: 'Structured mock papers, grading rubrics, and individual feedback.' },
                  ]}
                />
              }
            />
            <Route
              path="/programs/undergraduate"
              element={
                <TopicShowcasePage
                  kicker="Undergraduate Education"
                  title="University mentorship in sciences, math & computing."
                  description="Designed for B.Sc., B.Tech., BCA, and degree students seeking clarity in core semester papers such as Discrete Mathematics, Linear Algebra, Data Structures, DBMS, and Programming."
                  image={MEDIA_ASSETS.groupSeminar}
                  imageAlt="University students in a small seminar"
                  highlights={[
                    { num: '01', heading: 'Semester Paper Alignment', body: 'Guided sessions mapped directly to university syllabus modules.' },
                    { num: '02', heading: 'Programming & Logic', body: 'Hands-on code walkthroughs in Python, C, and foundational algorithms.' },
                    { num: '03', heading: '1:1 or Micro-Batch', body: 'Choose focused individual mentorship or a small collaborative peer group.' },
                  ]}
                />
              }
            />
            <Route
              path="/programs/postgraduate"
              element={
                <TopicShowcasePage
                  kicker="Postgraduate Education"
                  title="Focused academic guidance for advanced scholars."
                  description="Individualized mentorship for M.Sc., MCA, M.Com., and M.A. candidates preparing core theory papers, mathematical proofs, technical seminars, and research writing."
                  image={MEDIA_ASSETS.academicLibrary}
                  imageAlt="Quiet postgraduate reading lounge"
                  highlights={[
                    { num: '01', heading: 'Advanced Theory Support', body: 'Calm walkthroughs of graduate-level proofs, models, and econometrics.' },
                    { num: '02', heading: 'Flexible 1:1 Scheduling', body: 'Tailored study hours coordinated directly with faculty mentors.' },
                    { num: '03', heading: 'Research Clarity', body: 'Structured critique on problem statements, citations, and analytical rigor.' },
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
                  description="Every subject follows four clear stages: conceptual introduction, guided examples, independent practice, and faculty review. Nothing moves ahead until core understanding is solid."
                  image={MEDIA_ASSETS.individualMentorship}
                  imageAlt="Mentor guiding student through proof"
                  highlights={[
                    { num: '01', heading: 'Diagnose First', body: 'Identify prerequisite gaps before layering new chapters.' },
                    { num: '02', heading: 'Structured Practice', body: 'Balanced assignments focusing on reasoning rather than rote drilling.' },
                    { num: '03', heading: 'Continuous Feedback', body: 'Timely marks, written comments, and parent progress visibility.' },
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
                  description="Ideal for learners who want undivided attention, customized scheduling, or rapid strengthening of specific chapters without waiting on a larger classroom."
                  image={MEDIA_ASSETS.individualMentorship}
                  imageAlt="Individual mentorship session"
                  highlights={[
                    { num: '01', heading: 'Personal Syllabus Pace', body: 'Spend extra time on tough concepts and move swiftly through strengths.' },
                    { num: '02', heading: 'Private Doubt Space', body: 'Students ask questions freely without hesitation.' },
                    { num: '03', heading: 'Session Transparency', body: 'Every completed class is logged inside the portal.' },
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
                  description="Limited-size batches preserve individual accountability while letting students learn from peer questions, healthy pacing, and collaborative problem solving."
                  image={MEDIA_ASSETS.groupSeminar}
                  imageAlt="Small seminar batch around wooden table"
                  highlights={[
                    { num: '01', heading: 'Small Table Size', body: 'Intimate batches where every learner participates directly.' },
                    { num: '02', heading: 'Structured Timetables', body: 'Predictable weekly sessions and assessment milestones.' },
                    { num: '03', heading: 'Peer Reasoning', body: 'Explaining concepts aloud deepens long-term retention.' },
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
                  description="Regular faculty review windows are paired with our private Gemini AI learning assistant—available in English and Telugu—for step-by-step explanations between classes."
                  image={MEDIA_ASSETS.scienceFoundation}
                  imageAlt="Study tools and open mathematics notebook"
                  highlights={[
                    { num: '01', heading: 'Faculty Review Hours', body: 'Bring textbook problems, lab doubts, or exam mistakes directly to mentors.' },
                    { num: '02', heading: 'AI Study Support', body: 'Approved students get step-by-step hints and practice checks anytime.' },
                    { num: '03', heading: 'English & Telugu', body: 'Clear conceptual phrasing tailored to the learner’s comfort.' },
                  ]}
                />
              }
            />

            {/* Authentication & Approval Gate */}
            <Route path="/login/:role" element={<RoleAuthPage />} />
            <Route path="/pending" element={<PendingApprovalPage />} />

            {/* Four Role-Protected Portals */}
            <Route
              path="/portal/head"
              element={
                <ProtectedPortal allowedRole="head">
                  <HeadPortal />
                </ProtectedPortal>
              }
            />
            <Route
              path="/portal/student"
              element={
                <ProtectedPortal allowedRole="student">
                  <StudentPortal />
                </ProtectedPortal>
              }
            />
            <Route
              path="/portal/teacher"
              element={
                <ProtectedPortal allowedRole="teacher">
                  <TeacherPortal />
                </ProtectedPortal>
              }
            />
            <Route
              path="/portal/parent"
              element={
                <ProtectedPortal allowedRole="parent">
                  <ParentPortal />
                </ProtectedPortal>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
