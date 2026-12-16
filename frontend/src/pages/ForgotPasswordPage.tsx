import { useState, type FormEvent } from 'react'
import { ArrowRight, KeyRound, Mail, RotateCcw } from 'lucide-react'
import AuthLayout, {
  AuthFooterCard,
  AuthNotice,
  authInputClass,
  authPrimaryButtonClass,
} from '../components/AuthLayout'
import { authService } from '../services/authService'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [website, setWebsite] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (!codeSent) {
        const result = await authService.forgotPassword(email.trim(), website)
        setCodeSent(true)
        setMessage(result.message || 'If an account matches that email, a six-digit code will be sent shortly.')
        return
      }

      await authService.verifyResetCode(email.trim(), code.trim())
      window.location.assign('/reset-password')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not verify the reset code.')
    } finally {
      setBusy(false)
    }
  }

  function useDifferentEmail() {
    setCode('')
    setCodeSent(false)
    setError('')
    setMessage('')
  }

  async function resendCode() {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await authService.forgotPassword(email.trim(), website)
      setCode('')
      setMessage(result.message || 'If an account matches that email, a new code will be sent shortly.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not send a new code.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Forgot your password?"
      description="Enter your account email and we’ll send you a six-digit code to verify before you reset your password."
      footer={
        <AuthFooterCard
          title="Remember your password?"
          href="/login"
          ctaLabel="Back to sign in"
        />
      }
    >
      <form className="space-y-4" onSubmit={handleSubmit}>
        <div className="hidden" aria-hidden="true">
          <label htmlFor="recovery-website">Website</label>
          <input
            id="recovery-website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </div>

        {/* Recovery step bar */}
        <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-bg p-1 text-[11px] font-medium">
          <div
            className={`rounded-md px-2.5 py-1.5 text-center transition ${
              !codeSent ? 'bg-surface text-text shadow-2xs' : 'text-green-600 dark:text-green-400'
            }`}
          >
            1. Enter email
          </div>
          <div
            className={`rounded-md px-2.5 py-1.5 text-center transition ${
              codeSent ? 'bg-surface text-primary shadow-2xs' : 'text-muted'
            }`}
          >
            2. Verify 6-digit code
          </div>
        </div>

        {error && <AuthNotice variant="error">{error}</AuthNotice>}
        {message && <AuthNotice variant="success">{message}</AuthNotice>}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-medium text-text" htmlFor="recovery-email">
              Work email
            </label>
            {codeSent && (
              <button
                className="text-[11px] font-medium text-primary transition hover:text-primary-hover"
                type="button"
                onClick={useDifferentEmail}
              >
                Use a different email
              </button>
            )}
          </div>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              id="recovery-email"
              className={`${authInputClass} pl-10`}
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={codeSent}
            />
          </div>
        </div>

        {codeSent && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-text" htmlFor="recovery-code">
              Six-digit verification code
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                id="recovery-code"
                className={`${authInputClass} pl-10 text-center text-base font-bold tracking-[0.38em]`}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                required
              />
            </div>
          </div>
        )}

        <button className={authPrimaryButtonClass} type="submit" disabled={busy}>
          <span>
            {busy
              ? codeSent
                ? 'Verifying code…'
                : 'Sending code…'
              : codeSent
                ? 'Verify code'
                : 'Send verification code'}
          </span>
          <ArrowRight className="size-4" />
        </button>

        {codeSent && (
          <button
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold text-teal-700 transition hover:bg-teal-50 hover:text-purple-700 disabled:opacity-50"
            type="button"
            disabled={busy}
            onClick={resendCode}
          >
            <RotateCcw className="size-3.5" />
            Send a new code
          </button>
        )}
      </form>
    </AuthLayout>
  )
}
