import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Building2, Loader2, Shield, User } from 'lucide-react'
import AuthLayout, {
  AuthFooterCard,
  AuthNotice,
  AuthPasswordField,
  authInputClass,
  authPrimaryButtonClass,
} from '../components/AuthLayout'
import AuthLink from '../components/AuthLink'
import { authService, type InvitationDetails } from '../services/authService'

export default function AcceptInvitationPage() {
  const token = new URLSearchParams(window.location.search).get('token') ?? ''
  const [invitation, setInvitation] = useState<InvitationDetails | null>(null)
  const [loading, setLoading] = useState(Boolean(token))
  const [fullName, setFullName] = useState('')
  const [temporaryPassword, setTemporaryPassword] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(token ? '' : 'This invitation link is missing a token.')

  const passwordValid = password.length >= 8 && new TextEncoder().encode(password).length <= 72
  const passwordsMatch = password.length > 0 && password === confirmPassword

  useEffect(() => {
    if (!token) return
    let active = true
    authService
      .verifyInvitation(token)
      .then((res) => {
        if (!active) return
        setInvitation(res.invitation)
        const suggestedName = [res.invitation.intendedFirstName, res.invitation.intendedLastName]
          .filter(Boolean)
          .join(' ')
          .trim()
        if (suggestedName) setFullName(suggestedName)
      })
      .catch((cause) => {
        if (!active) return
        setError(cause instanceof Error ? cause.message : 'This invitation link is invalid or expired.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [token])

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
      await authService.acceptInvitation({
        token,
        fullName: fullName.trim(),
        temporaryPassword,
        password,
      })
      sessionStorage.setItem(
        'passwordResetNotice',
        'Your invitation was accepted. Sign in with your email and new password.',
      )
      window.location.assign('/login')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not accept invitation.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title={invitation ? `Join ${invitation.organizationName}` : 'Accept invitation'}
      description={
        invitation
          ? `Use the temporary password sent to ${invitation.email}, then choose a new password.`
          : 'Verify your single-use setup link and change the temporary password.'
      }
      footer={
        <AuthFooterCard
          title="Already set up?"
          href="/login"
          ctaLabel="Sign in"
        />
      }
    >
      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2.5 py-8 text-xs text-muted">
          <Loader2 className="size-5 animate-spin text-primary" />
          <span>Verifying invitation link…</span>
        </div>
      ) : !invitation ? (
        <div className="space-y-4">
          <AuthNotice variant="error">
            {error || 'This invitation link is invalid or has expired.'}
          </AuthNotice>
          <AuthLink className={authPrimaryButtonClass} href="/login">
            <span>Return to sign in</span>
            <ArrowRight className="size-4" />
          </AuthLink>
        </div>
      ) : (
        <form className="space-y-3.5" onSubmit={handleSubmit}>
          {error && <AuthNotice variant="error">{error}</AuthNotice>}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3.5 py-2.5 text-xs text-text">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Building2 className="size-3.5 text-primary" />
              {invitation.organizationName}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold capitalize text-primary">
              <Shield className="size-3" />
              {invitation.role}
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-text" htmlFor="invite-name">
              Full name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                id="invite-name"
                className={`${authInputClass} pl-10`}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full name"
                required
              />
            </div>
          </div>

          <AuthPasswordField
            id="invite-temp-password"
            label="Temporary password from email"
            value={temporaryPassword}
            onChange={(e) => setTemporaryPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="Paste temporary password"
            required
          />

          <AuthPasswordField
            id="invite-password"
            label="New password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            placeholder="At least 8 characters"
            validHighlight={passwordValid}
            required
          />

          <AuthPasswordField
            id="invite-confirm"
            label="Confirm password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            placeholder="Repeat password"
            validHighlight={passwordsMatch}
            required
          />

          <button className={authPrimaryButtonClass} type="submit" disabled={busy}>
            <span>{busy ? 'Activating account…' : 'Change password and join'}</span>
            <ArrowRight className="size-4" />
          </button>
        </form>
      )}
    </AuthLayout>
  )
}
