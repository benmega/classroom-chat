import React, { useEffect, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { Toaster, ToastBar } from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import useAuthStore from './store/useAuthStore';
import { isSigningOut } from './hooks/useLogout';
import useMediaQuery from './hooks/useMediaQuery';
import { SidebarProvider } from './context/SidebarContext';
import ConfirmDialog from './components/common/ConfirmDialog';
import ErrorBoundary from './components/common/ErrorBoundary';


import Layout from './components/Layout/Layout';
import AdminLayout from './components/Layout/AdminLayout';

// --- Core pages: lazily loaded to reduce main bundle size ---
const Login = React.lazy(() => import('./pages/Auth/Login'));
const Signup = React.lazy(() => import('./pages/Auth/Signup'));
const ForgotPassword = React.lazy(() => import('./pages/Auth/ForgotPassword'));
const DeleteAccount = React.lazy(() => import('./pages/Auth/DeleteAccount'));
const ResetPassword = React.lazy(() => import('./pages/Auth/ResetPassword'));
const Landing = React.lazy(() => import('./pages/General/Landing'));
const Chat = React.lazy(() => import('./pages/Chat/Chat'));
const Profile = React.lazy(() => import('./pages/Profile/index'));
const NotFound = React.lazy(() => import('./pages/Error/NotFound'));
import AccessDenied from './pages/Error/AccessDenied';
import ServerOffline from './pages/Error/ServerOffline';

// --- Student pages: lazily loaded ---
const Achievements = React.lazy(() => import('./pages/General/Achievements'));
const BitShift = React.lazy(() => import('./pages/General/BitShift'));

const Activity = React.lazy(() => import('./pages/General/Activity'));
const CourseProgressTree = React.lazy(() => import('./pages/General/CourseProgressTree'));
const CourseLevelBreakdown = React.lazy(() => import('./pages/General/CourseLevelBreakdown'));
const Shop = React.lazy(() => import('./pages/General/Shop'));
const ProjectInfo = React.lazy(() => import('./pages/General/ProjectInfo'));
const EditProfile = React.lazy(() => import('./pages/User/EditProfile'));
const ManageProject = React.lazy(() => import('./pages/User/ManageProject'));
const TestList = React.lazy(() => import('./pages/Tests/TestList'));
const TakeTest = React.lazy(() => import('./pages/Tests/TakeTest'));
const TestResult = React.lazy(() => import('./pages/Tests/TestResult'));

// --- Admin pages: lazily loaded (students never need these) ---
const ToReview = React.lazy(() => import('./pages/Admin/ToReview'));
const AdminDashboard = React.lazy(() => import('./pages/Admin/AdminDashboard'));
const AdminAssignProject = React.lazy(() => import('./pages/Admin/AdminAssignProject'));
const AdminLibrary = React.lazy(() => import('./pages/Admin/AdminLibrary'));
const AdminSubmissions = React.lazy(() => import('./pages/Admin/AdminSubmissions'));
const Users = React.lazy(() => import('./pages/Admin/Users'));
const Classes = React.lazy(() => import('./pages/Admin/Classes'));
const AdminUserDashboard = React.lazy(() => import('./pages/Admin/AdminUserDashboard'));
const AdminClassDashboard = React.lazy(() => import('./pages/Admin/AdminClassDashboard'));
const AdvancedPanel = React.lazy(() => import('./pages/Admin/AdvancedPanel'));
const DuckTransactions = React.lazy(() => import('./pages/Admin/DuckTransactions'));
const AdminStudentActivity = React.lazy(() => import('./pages/Admin/AdminStudentActivity'));
const AdminCRUD = React.lazy(() => import('./admin/AdminPanel'));
const KioskUpload = React.lazy(() => import('./pages/Admin/KioskUpload'));
const AdminTests = React.lazy(() => import('./pages/Admin/AdminTests'));
const AdminTestNew = React.lazy(() => import('./pages/Admin/AdminTestNew'));

// --- Parent & Observer pages: lazily loaded (students never need these) ---
const ParentDashboard = React.lazy(() => import('./pages/Parent/ParentDashboard'));
const ParentReportCard = React.lazy(() => import('./pages/Parent/ParentReportCard'));
const ConnectChild = React.lazy(() => import('./pages/Parent/ConnectChild'));
const ObserverDashboard = React.lazy(() => import('./pages/Observer/ObserverDashboard'));
const JoinClassroomLink = React.lazy(() => import('./pages/General/JoinClassroomLink'));

// Development-only shortcut page — Vite's tree-shaking removes this module
// from production builds because it is only referenced inside the DEV guard below.
import DevLogin from './pages/Auth/DevLogin';

/**
 * Resets the boundary on route change so a page that crashed does not stay stuck on the
 * error screen after the user navigates elsewhere. Must render inside <Router>.
 */
const RouteAwareBoundary = ({ children }) => {
  const location = useLocation();
  return <ErrorBoundary resetKeys={[location.pathname]}>{children}</ErrorBoundary>;
};

// Fallback spinner shown while lazy chunks are loading
const PageLoader = () => (
  <div className="app-loader" style={{
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    height: '100vh',
    background: 'var(--bg-primary)',
  }}>
    <Loader2 style={{ animation: 'spin 1s linear infinite', color: 'var(--blue-600)' }} size={40} strokeWidth={1.5} />
  </div>
);


// Printed student cards and QR codes link to /user/profile/:slug (the API path),
// which is not a page. Send those scans to the public profile page.
const LegacyProfileRedirect = () => {
  const { slug } = useParams();
  return <Navigate to={`/profile/${encodeURIComponent(slug)}`} replace />;
};

// Full-page loader shown while the first auth check is still running
const AuthLoader = () => (
  <div className="app-loader" style={{
    display: 'flex',
    flexDirection: 'column',
    gap: '1.5rem',
    justifyContent: 'center',
    alignItems: 'center',
    height: '100vh',
    background: 'var(--bg-primary)',
    color: 'var(--text-primary)',
  }}>
      <Loader2 style={{ animation: 'spin 1s linear infinite', color: 'var(--blue-600)' }} size={64} strokeWidth={1.5} />
      <div style={{ textAlign: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 'var(--font-2xl)', fontWeight: 'bold', letterSpacing: '-0.025em' }}>Classroom Chat</h2>
        <p className="app-loader__sub" style={{ margin: '0.25rem 0 0 0', opacity: 0.7, fontSize: 'var(--font-sm)' }}>Preparing your workspace...</p>
      </div>
  </div>
);

const ProtectedRoute = ({ children, adminOnly = false, parentOnly = false }) => {
  const { isAuthenticated, user, isLoading } = useAuthStore();
  const location = useLocation();

  if (isLoading) return <AuthLoader />;
  if (!isAuthenticated) {
    // replace: Back must not return to the page that just bounced the user.
    // from: Login sends them back here once they have signed in again. Not after a deliberate sign-out.
    const from = location.pathname + location.search + location.hash;
    return <Navigate to="/login" replace state={isSigningOut() ? null : { from }} />;
  }
  if (adminOnly && user?.role !== 'admin') return <AccessDenied />;

  if (user?.role === 'parent' && 
      !location.pathname.startsWith('/parent/') && 
      !location.pathname.startsWith('/profile') && 
      !location.pathname.startsWith('/settings') &&
      !location.pathname.startsWith('/join-class')) {
    return <Navigate to="/parent/dashboard" replace />;
  }

  if (user?.role === 'observer' &&
      !location.pathname.startsWith('/observer/') &&
      !location.pathname.startsWith('/parent/') &&
      !location.pathname.startsWith('/profile') &&
      !location.pathname.startsWith('/settings') &&
      !location.pathname.startsWith('/project-info/')) {
    return <Navigate to="/observer/dashboard" replace />;
  }

  if (user?.role === 'observer' && location.pathname === '/parent/dashboard') {
    return <Navigate to="/observer/dashboard" replace />;
  }

  if (user?.role === 'parent' && location.pathname.startsWith('/observer/')) {
    return <Navigate to="/parent/dashboard" replace />;
  }

  if (parentOnly && user?.role !== 'parent' && user?.role !== 'observer') {
    return <Navigate to="/chat" replace />;
  }

  return children;
};

// Layout routes: the guard and the page chrome are declared once for a group of routes, and each
// route renders only its page into <Outlet />. The guard stays outside the layout, so the chrome
// is never drawn for a visitor who is being sent to /login.
const ProtectedLayout = ({ parentOnly = false }) => (
  <ProtectedRoute parentOnly={parentOnly}>
    <Layout>
      <Outlet />
    </Layout>
  </ProtectedRoute>
);

// Pages that open without signing in but still sit in the page chrome
const PublicLayout = () => (
  <Layout>
    <Outlet />
  </Layout>
);

const TOAST_POSITION = 'top-right';

// react-hot-toast announces every toast politely (role="status"). Errors should interrupt the screen
// reader instead, so they are rendered as an assertive alert; the bar, its styling and animation are unchanged.
const renderToast = (t) => (
  <ToastBar
    toast={t.type === 'error' ? { ...t, ariaProps: { role: 'alert', 'aria-live': 'assertive' } } : t}
    position={t.position || TOAST_POSITION}
  />
);

// Sign-in and sign-up pages are for signed-out users. Once signed in, go where ProtectedRoute (or a
// join link) came from, else to the user's home page. Deciding that here keeps the destination
// fixed instead of racing Login's own navigation.
const GuestRoute = ({ redirectTo, children }) => {
  const { isAuthenticated } = useAuthStore();
  const location = useLocation();

  if (isAuthenticated) return <Navigate to={location.state?.from || redirectTo} replace />;
  return children;
};

function App() {
  const { checkAuth, isServerOffline, user } = useAuthStore();
  const isPhone = useMediaQuery('(max-width: 800px)');

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  // The deletion page says so itself: Play links to it, so it has to stay readable
  if (isServerOffline && !window.location.pathname.startsWith('/delete-account')) {
    return <ServerOffline />;
  }

  let authRedirect = '/chat';
  if (user?.role === 'parent') {
    authRedirect = '/parent/dashboard';
  } else if (user?.role === 'observer') {
    authRedirect = '/observer/dashboard';
  } else if (user?.role === 'admin') {
    authRedirect = '/admin/dashboard';
  } else if (user?.role === 'student' && user?.slug) {
    authRedirect = `/course-progress/${user.slug}`;
  }

  return (
    <Router>
      <SidebarProvider>
        <Toaster 
            position={isPhone ? 'top-center' : TOAST_POSITION}
            gutter={12}
            // On phones: inside the screen with 12px margins, above the Modal (10000) and ConfirmDialog (10001) overlays
            containerStyle={isPhone ? { top: 'calc(12px + env(safe-area-inset-top))', left: 12, right: 12, zIndex: 10002 } : {
                top: 24,
                right: 24,
            }}
            toastOptions={{
                duration: 4500,
                style: {
                    background: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                    borderRadius: 'var(--radius-lg)',
                    padding: isPhone ? '12px 16px' : '14px 20px',
                    boxShadow: 'var(--shadow-xl)',
                    fontSize: isPhone ? 'var(--font-md)' : 'var(--font-sm)',
                    fontWeight: '600',
                    maxWidth: isPhone ? '100%' : '420px',
                    border: '1px solid var(--border-subtle)',
                    fontFamily: 'var(--font-body)',
                },
                success: {
                    style: {
                        borderLeft: '4px solid var(--success-color)',
                    },
                    iconTheme: {
                        primary: 'var(--success-color)',
                        secondary: 'var(--bg-primary)',
                    },
                },
                error: {
                    style: {
                        borderLeft: '4px solid var(--error-color)',
                    },
                    iconTheme: {
                        primary: 'var(--error-color)',
                        secondary: 'var(--bg-primary)',
                    },
                },
            }}
        >
            {renderToast}
        </Toaster>
        <ConfirmDialog />
      <RouteAwareBoundary>
      <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/login" element={<GuestRoute redirectTo={authRedirect}><Login /></GuestRoute>} />
        <Route path="/signup" element={<GuestRoute redirectTo={authRedirect}><Signup /></GuestRoute>} />
        <Route path="/forgot-password" element={<GuestRoute redirectTo={authRedirect}><ForgotPassword /></GuestRoute>} />
        <Route path="/reset-password" element={<GuestRoute redirectTo={authRedirect}><ResetPassword /></GuestRoute>} />


        {/* Development-only shortcut — guarded so browsers in production never see this route */}
        {import.meta.env.DEV && (
          <Route path="/dev-login" element={<DevLogin />} />
        )}


        <Route path="/" element={<Landing />} />
        <Route path="/delete-account" element={<DeleteAccount />} />

        <Route element={<ProtectedLayout />}>
          <Route path="/chat" element={<Chat />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/course-progress/:slug" element={<CourseProgressTree />} />
          <Route path="/course-progress/:slug/breakdown" element={<CourseLevelBreakdown />} />
          <Route path="/project-info/:projectId" element={<ProjectInfo />} />
          <Route path="/achievements" element={<Achievements />} />
          <Route path="/bit-shift" element={<BitShift />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/settings" element={<EditProfile />} />
          <Route path="/project/new" element={<ManageProject />} />
          <Route path="/project/edit/:projectId" element={<ManageProject />} />
          <Route path="/tests" element={<TestList />} />
          <Route path="/tests/results/:attemptId" element={<TestResult />} />
          <Route path="/tests/:slug" element={<TakeTest />} />
        </Route>

        <Route element={<PublicLayout />}>
          <Route path="/profile/:slug" element={<Profile />} />
          <Route path="/parent/connect" element={<ConnectChild />} />
        </Route>

        <Route path="/admin/classes/:classId/kiosk" element={
          <ProtectedRoute adminOnly={true}>
            <KioskUpload />
          </ProtectedRoute>
        } />

        <Route path="/admin/advanced-crud/*" element={
          <ProtectedRoute adminOnly={true}>
            <AdminLayout>
              <AdminCRUD />
            </AdminLayout>
          </ProtectedRoute>
        } />

        <Route path="/admin/*" element={
          <ProtectedRoute adminOnly={true}>
            <AdminLayout>
              <Routes>
                <Route index element={<AdminDashboard />} />
                <Route path="dashboard" element={<AdminDashboard />} />
                <Route path="to-review" element={<ToReview />} />
                <Route path="assign-project" element={<AdminAssignProject />} />
                <Route path="library" element={<AdminLibrary />} />
                <Route path="users" element={<Users />} />
                <Route path="students" element={<Navigate to="/admin/users?role=student" replace />} />
                <Route path="parents" element={<Navigate to="/admin/users?role=parent" replace />} />
                <Route path="classes" element={<Classes />} />
                <Route path="classes/:classId" element={<AdminClassDashboard />} />
                <Route path="users/:userId" element={<AdminUserDashboard />} />
                <Route path="connections" element={<Navigate to="/admin/users?role=parent" replace />} />
                <Route path="analytics" element={<Navigate to="/admin/dashboard" replace />} />
                <Route path="submissions" element={<AdminSubmissions />} />
                <Route path="projects" element={<Navigate to="/admin/to-review" replace />} />
                <Route path="certificates" element={<Navigate to="/admin/to-review" replace />} />
                <Route path="pending-trades" element={<Navigate to="/admin/to-review" replace />} />
                <Route path="pending-users" element={<Navigate to="/admin/to-review" replace />} />
                <Route path="standard-projects" element={<Navigate to="/admin/library" replace />} />
                <Route path="add-achievement" element={<Navigate to="/admin/library" replace />} />
                <Route path="add-challenges" element={<Navigate to="/admin/library" replace />} />
                <Route path="documents" element={<Navigate to="/admin/library" replace />} />
                <Route path="advanced" element={<AdvancedPanel />} />
                <Route path="transactions" element={<DuckTransactions />} />
                <Route path="student-activity" element={<AdminStudentActivity />} />
                <Route path="tests" element={<AdminTests />} />
                <Route path="tests/new" element={<AdminTestNew />} />
                <Route path="tests/results/:attemptId" element={<TestResult />} />
                <Route path="review" element={<Navigate to="/admin/to-review" replace />} />
                <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
              </Routes>
            </AdminLayout>
          </ProtectedRoute>
        } />

        <Route element={<ProtectedLayout parentOnly />}>
          <Route path="/observer/dashboard" element={<ObserverDashboard />} />
          <Route path="/parent/dashboard" element={<ParentDashboard />} />
          <Route path="/parent/report/:studentId" element={<ParentReportCard />} />
          <Route path="/parent/tests/results/:attemptId" element={<TestResult />} />
          <Route path="/parent/course-progress/:slug" element={<CourseProgressTree />} />
          <Route path="/parent/course-progress/:slug/breakdown" element={<CourseLevelBreakdown />} />
        </Route>
        <Route path="/join-class" element={<JoinClassroomLink />} />

        <Route path="/user/profile/:slug" element={<LegacyProfileRedirect />} />

        {/* Addresses the app or the backend used before; anything else unknown says so */}
        <Route path="/edit-profile" element={<Navigate to="/settings" replace />} />
        <Route path="/submit-work" element={<Navigate to="/" replace />} />
        <Route path="/challenges/submit" element={<Navigate to="/" replace />} />

        <Route path="*" element={<NotFound homeTo={user ? authRedirect : '/'} homeLabel="Home" />} />
      </Routes>
      </Suspense>
      </RouteAwareBoundary>
      </SidebarProvider>
    </Router>
  );
}

export default App;
