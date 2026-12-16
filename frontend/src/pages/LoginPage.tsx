import { useState, type FormEvent } from 'react'
import { ArrowRight, Mail } from 'lucide-react'
import AuthLayout, {
  AuthFooterCard,
  AuthNotice,
  AuthPasswordField,
  authInputClass,
  authPrimaryButtonClass,
} from '../components/AuthLayout'
import AuthLink from '../components/AuthLink'
import { authService } from '../services/authService'

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState(() => {
    const notice = sessionStorage.getItem('passwordResetNotice') ?? ''
    sessionStorage.removeItem('passwordResetNotice')
    return notice
  })

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await authService.login(email.trim(), password)
      if (result.user?.role === 'superadmin') {
        window.location.assign('/superadmin-dashboard')
        return
      }
      if (result.user?.role === 'employee') {
        window.location.assign('/employee-dashboard')
        return
      }
      if (result.user?.role === 'admin') {
        window.location.assign('/admin-dashboard')
        return
      }
      if (result.user?.role === 'manager') {
        window.location.assign('/manager-dashboard')
        return
      }
      setMessage('We could not identify your workspace role. Contact your platform administrator.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign in failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Sign in"
      description="Use your work email and password to open your workspace."
      footer={
        <AuthFooterCard
          title="New to Enterprise?"
          href="/register"
          ctaLabel="Create employee account"
        />
      }
    >
      <form className="space-y-4" onSubmit={handleSubmit}>
        {error && <AuthNotice variant="error">{error}</AuthNotice>}
        {message && <AuthNotice variant="success">{message}</AuthNotice>}

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-text" htmlFor="login-email">
            Work email
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              id="login-email"
              className={`${authInputClass} pl-10`}
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
        </div>

        <AuthPasswordField
          id="login-password"
          label="Password"
          autoComplete="current-password"
          placeholder="Enter your password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          rightSlot={
            <AuthLink
              className="text-[11px] font-medium text-primary transition hover:text-primary-hover"
              href="/forgot-password"
            >
              Forgot password?
            </AuthLink>
          }
        />

        <button className={authPrimaryButtonClass} type="submit" disabled={busy}>
          <span>{busy ? 'Signing in…' : 'Sign in'}</span>
          <ArrowRight className="size-4" />
        </button>
      </form>
    </AuthLayout>
  )
}
