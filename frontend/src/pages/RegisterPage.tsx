import { useState, type FormEvent } from 'react'
import { ArrowRight, Mail, User } from 'lucide-react'
import AuthLayout, {
  AuthFooterCard,
  AuthNotice,
  AuthPasswordField,
  authInputClass,
  authPrimaryButtonClass,
} from '../components/AuthLayout'
import { authService } from '../services/authService'

export default function RegisterPage() {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [website, setWebsite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const passwordValid = password.length >= 8 && new TextEncoder().encode(password).length <= 72
  const passwordsMatch = password.length > 0 && password === confirmPassword

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (password.length < 8) return setError('Choose a password with at least 8 characters.')
    if (new TextEncoder().encode(password).length > 72) {
      return setError('Keep your password to 72 bytes or fewer.')
    }
    if (password !== confirmPassword) return setError('The passwords do not match.')

    setBusy(true)
    try {
      await authService.register({ fullName: fullName.trim(), email: email.trim(), password, website })
      window.location.assign('/login')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not create your account.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Create account"
      description="Register as an employee to join your organization workspace."
      footer={
        <AuthFooterCard
          title="Already have an account?"
          href="/login"
          ctaLabel="Sign in"
        />
      }
    >
      <form className="space-y-3.5" onSubmit={handleSubmit}>
        <div className="hidden" aria-hidden="true">
          <label htmlFor="register-website">Website</label>
          <input
            id="register-website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </div>

        {error && <AuthNotice variant="error">{error}</AuthNotice>}

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-text" htmlFor="register-name">
            Your name
          </label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              id="register-name"
              className={`${authInputClass} pl-10`}
              autoComplete="name"
              placeholder="e.g. Aanya Sharma"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-text" htmlFor="register-email">
            Work email
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              id="register-email"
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
          id="register-password"
          label="Password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          minLength={8}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          validHighlight={passwordValid}
          required
          rightSlot={
            <span className={`text-[11px] font-medium ${passwordValid ? 'text-green-600 dark:text-green-400' : 'text-muted'}`}>
              {passwordValid ? 'Length valid' : '8–72 characters'}
            </span>
          }
        />

        <AuthPasswordField
          id="confirm-password"
          label="Confirm password"
          autoComplete="new-password"
          placeholder="Enter it once more"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          validHighlight={passwordsMatch}
          required
        />

        <button className={authPrimaryButtonClass} type="submit" disabled={busy}>
          <span>{busy ? 'Creating your account…' : 'Create account'}</span>
          <ArrowRight className="size-4" />
        </button>
      </form>
    </AuthLayout>
  )
}
