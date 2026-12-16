import { lazy, Suspense, useEffect, useState } from 'react'

const LoginPage = lazy(() => import('./pages/LoginPage'))
const RegisterPage = lazy(() => import('./pages/RegisterPage'))
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'))
const AcceptInvitationPage = lazy(() => import('./pages/AcceptInvitationPage'))
const SuperadminDashboardPage = lazy(() => import('./pages/SuperadminDashboardPage'))
const EmployeeDashboardPage = lazy(() => import('./pages/EmployeeDashboardPage'))
const ManagerDashboardPage = lazy(() => import('./pages/ManagerDashboardPage'))
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage'))

function App() {
  const [path, setPath] = useState(window.location.pathname)

  useEffect(() => {
    const syncPath = () => setPath(window.location.pathname)
    window.addEventListener('popstate', syncPath)
    return () => window.removeEventListener('popstate', syncPath)
  }, [])

  const page = path === '/register'
    ? <RegisterPage />
    : path === '/forgot-password'
      ? <ForgotPasswordPage />
      : path === '/reset-password'
        ? <ResetPasswordPage />
        : path === '/accept-invitation'
          ? <AcceptInvitationPage />
          : path === '/superadmin-dashboard'
            ? <SuperadminDashboardPage />
            : path === '/admin-dashboard'
              ? <AdminDashboardPage />
              : path === '/manager-dashboard'
                ? <ManagerDashboardPage />
                : path === '/employee-dashboard'
                  ? <EmployeeDashboardPage />
                  : <LoginPage />

  return (
    <div className="route-transition" key={path}>
      <Suspense fallback={<div className="grid min-h-screen place-items-center text-sm text-muted">Loading workspace…</div>}>
        {page}
      </Suspense>
    </div>
  )
}

export default App
