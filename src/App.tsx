import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';
import { usePageMeta } from './lib/usePageMeta';
import { HomePage } from './pages/HomePage';

// Route-level code splitting for secondary public pages and all four portals
const CoursesPage = lazy(() => import('./pages/CoursesPage').then((m) => ({ default: m.CoursesPage })));
const AboutPage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.AboutPage })));
const ContactPage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.ContactPage })));
const TopicRoutePage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.TopicRoutePage })));
const EnquiryPage = lazy(() => import('./pages/EnquiryPage').then((m) => ({ default: m.EnquiryPage })));
const GetStartedPage = lazy(() => import('./pages/GetStartedPage').then((m) => ({ default: m.GetStartedPage })));
const RoleAuthPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.RoleAuthPage })));
const PendingApprovalPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.PendingApprovalPage })));
const UnsubscribePage = lazy(() => import('./pages/UnsubscribePage').then((m) => ({ default: m.UnsubscribePage })));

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
              <Route path="/unsubscribe" element={<UnsubscribePage />} />

              <Route path="/programs/kindergarten" element={<TopicRoutePage slug="kindergarten" />} />
              <Route path="/programs/primary" element={<TopicRoutePage slug="primary" />} />
              <Route path="/programs/school" element={<TopicRoutePage slug="school" />} />
              <Route path="/programs/intermediate" element={<TopicRoutePage slug="intermediate" />} />
              <Route path="/programs/undergraduate" element={<TopicRoutePage slug="undergraduate" />} />
              <Route path="/programs/postgraduate" element={<TopicRoutePage slug="postgraduate" />} />
              <Route path="/methodology" element={<TopicRoutePage slug="methodology" />} />
              <Route path="/individual-learning" element={<TopicRoutePage slug="individual-learning" />} />
              <Route path="/group-learning" element={<TopicRoutePage slug="group-learning" />} />
              <Route path="/doubt-clearing" element={<TopicRoutePage slug="doubt-clearing" />} />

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
