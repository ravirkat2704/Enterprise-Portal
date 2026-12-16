import { useState, type FormEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import AuthLayout, {
  AuthFooterCard,
  AuthNotice,
  AuthPasswordField,
  authPrimaryButtonClass,
} from '../components/AuthLayout'
import AuthLink from '../components/AuthLink'
import { authService } from '../services/authService'

export default function ResetPasswordPage() {
  const token = sessionStorage.getItem('pendingResetToken') ?? ''
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(
    token ? '' : 'This reset session is missing its verification token. Request a new code to continue.',
  )
  const [message, setMessage] = useState('')

  const passwordValid = password.length >= 8 && new TextEncoder().encode(password).length <= 72
  const passwordsMatch = password.length > 0 && password === confirmPassword

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setMessage('')
    if (!passwordValid) {
      return setError(
        password.length < 8
          ? 'Choose a password with at least 8 characters.'
          : 'Keep your password to 72 bytes or fewer.',
      )
    }
    if (!passwordsMatch) return setError('The passwords do not match.')

    setBusy(true)
    try {
      const result = await authService.resetPassword(token, password)
      sessionStorage.setItem('passwordResetNotice', result.message || 'Your password has been updated.')
      window.location.assign('/login')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not update your password.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Choose a new password"
      description="Create a new password for your account. Use at least 8 characters."
      footer={
        <AuthFooterCard
          title="Changed your mind?"
          href="/login"
          ctaLabel="Back to sign in"
        />
      }
    >
      <form className="space-y-4" onSubmit={handleSubmit}>
        {error && (
          <AuthNotice variant="error">
            <div>{error}</div>
            {!token && (
              <AuthLink
                className="mt-1.5 inline-flex items-center gap-1 font-semibold underline underline-offset-2"
                href="/forgot-password"
              >
                Request a new reset code <ArrowRight className="size-3.5" />
              </AuthLink>
            )}
          </AuthNotice>
        )}
        {message && <AuthNotice variant="success">{message}</AuthNotice>}

        <AuthPasswordField
          id="new-password"
          label="New password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          minLength={8}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          validHighlight={passwordValid}
          required
          disabled={!token}
          rightSlot={
            <span className={`text-[11px] font-medium ${passwordValid ? 'text-green-600 dark:text-green-400' : 'text-muted'}`}>
              {passwordValid ? 'Length valid' : '8–72 characters'}
            </span>
          }
        />

        <AuthPasswordField
          id="confirm-new-password"
          label="Confirm new password"
          autoComplete="new-password"
          placeholder="Enter it once more"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          validHighlight={passwordsMatch}
          required
          disabled={!token}
        />

        <button
          className={authPrimaryButtonClass}
          type="submit"
          disabled={busy || !token || !passwordValid || !passwordsMatch}
        >
          <span>{busy ? 'Updating password…' : 'Update password'}</span>
          <ArrowRight className="size-4" />
        </button>
      </form>
    </AuthLayout>
  )
}
