import { getEnv } from '../config/env.js'
import {
  createMailer,
  isSmtpConfigured,
  sendSmtpMessage,
  sendPasswordChangedEmail,
  sendPasswordResetOtpEmail,
} from '../config/mailer.js'
import { PasswordResetOtpModel } from '../models/PasswordResetOtp.js'
import { PlatformSettingsModel } from '../models/PlatformSettings.js'
import { UserModel } from '../models/User.js'
import {
  resolveAuthContextForUser,
  toPublicAuthUser,
  type PublicAuthUserDto,
} from '../middleware/authenticate.js'
import {
  constantTimeStringEqual,
  generateNumericOtp,
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../utils/crypto.js'
import { AppError } from '../utils/errors.js'
import { normalizeEmail } from '../utils/validation.js'
import { recordAuditLog } from './auditService.js'
import { acceptInvitation } from './invitationService.js'
import {
  createRefreshSession,
  revokeAllUserSessions,
  revokeRefreshFamily,
  revokeRefreshToken,
  rotateRefreshSession,
  type IssuedSession,
  type SessionMetadata,
} from './sessionService.js'

const OTP_DURATION_MS = 10 * 60 * 1000
const RESET_TOKEN_DURATION_MS = 15 * 60 * 1000
const MAX_OTP_ATTEMPTS = 5

export async function registerEmployeeAccount(
  input: {
    fullName: string
    email: string
    password: string
    temporaryPassword?: string
    website?: string
    invitationToken?: string
  },
  meta: SessionMetadata & { requestId?: string } = {},
) {
  if (typeof input.website === 'string' && input.website.trim()) {
    throw new AppError(400, 'We could not process that request.', 'BOT_DETECTED')
  }

  if (input.invitationToken) {
    return acceptInvitation(
      {
        token: input.invitationToken,
        temporaryPassword: input.temporaryPassword ?? '',
        fullName: input.fullName,
        password: input.password,
        expectedEmail: input.email,
      },
      meta,
    )
  }

  const settings = await PlatformSettingsModel.findOne({ key: 'default' })
  const signupPolicy = settings?.organizationSignup ?? getEnv().DEFAULT_ORGANIZATION_SIGNUP
  if (signupPolicy !== 'open') {
    throw new AppError(
      403,
      'Public registration is disabled. Please use an organization invitation link.',
      'INVITE_ONLY',
    )
  }

  const mailer = createMailer()
  if (!mailer) {
    throw new AppError(503, 'SMTP must be configured to send the registration email.', 'SMTP_UNAVAILABLE')
  }

  const email = normalizeEmail(input.email)
  if (await UserModel.exists({ email })) {
    throw new AppError(409, 'An account with that email already exists.', 'DUPLICATE_EMAIL')
  }

  const passwordHash = await hashPassword(input.password)
  const parts = input.fullName.trim().split(/\s+/)
  const firstName = parts[0] || input.fullName.trim()
  const lastName = parts.slice(1).join(' ')

  const user = await UserModel.create({
    fullName: input.fullName.trim(),
    firstName,
    lastName,
    email,
    passwordHash,
    verified: true,
    isSuperadmin: false,
    accountStatus: settings?.defaultAccountStatus === 'pending' ? 'restricted' : 'active',
  })

  try {
    await sendSmtpMessage(mailer, {
      from: process.env.SMTP_FROM,
      to: user.email,
      subject: 'Your Enterprise Project employee account',
      text: `Hello ${user.fullName}, your employee account has been created. Sign in to Enterprise Project once an administrator assigns you to an organization.`,
      html: '<p>Hello,</p><p>Your employee account has been created. You can now sign in to Enterprise Project.</p>',
    })
  } catch (error) {
    await UserModel.deleteOne({ _id: user._id })
    throw error
  }

  await recordAuditLog({
    scope: 'platform',
    actorUserId: user._id,
    actorEmail: user.email,
    actorRole: 'employee',
    action: 'auth.employee_registered',
    targetType: 'user',
    targetId: user._id.toString(),
    ...meta,
  })

  return {
    message: 'Your employee account has been created. You can now sign in.',
  }
}

export async function loginWithPassword(
  input: { email: string; password: string },
  meta: SessionMetadata & { requestId?: string } = {},
): Promise<{ user: PublicAuthUserDto; session: IssuedSession }> {
  const email = normalizeEmail(input.email)
  const user = await UserModel.findOne({ email }).select('+passwordHash')

  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new AppError(401, 'The email or password is incorrect.', 'INVALID_CREDENTIALS')
  }

  const auth = await resolveAuthContextForUser(user)
  const session = await createRefreshSession(user._id, auth.isSuperadmin, meta)

  await recordAuditLog({
    scope: auth.isSuperadmin ? 'platform' : 'organization',
    organizationId: auth.organizationId,
    actorUserId: user._id,
    actorEmail: user.email,
    actorRole: auth.role,
    action: 'auth.login',
    targetType: 'user',
    targetId: user._id.toString(),
    ...meta,
  })

  return {
    user: toPublicAuthUser(auth),
    session,
  }
}

export async function refreshUserSession(
  rawRefreshToken: string,
  meta: SessionMetadata = {},
): Promise<{ user: PublicAuthUserDto; session: IssuedSession }> {
  let resolvedAuth: Awaited<ReturnType<typeof resolveAuthContextForUser>> | null = null

  const rotated = await rotateRefreshSession(
    rawRefreshToken,
    async (userId) => {
      const user = await UserModel.findById(userId)
      if (!user) {
        throw new AppError(401, 'Your session is no longer valid.', 'USER_NOT_FOUND')
      }
      resolvedAuth = await resolveAuthContextForUser(user)
      return resolvedAuth.isSuperadmin
    },
    meta,
  )

  if (!resolvedAuth) {
    const user = await UserModel.findById(rotated.userId)
    if (!user) {
      throw new AppError(401, 'Your session is no longer valid.', 'USER_NOT_FOUND')
    }
    resolvedAuth = await resolveAuthContextForUser(user)
  }

  return {
    user: toPublicAuthUser(resolvedAuth),
    session: rotated.session,
  }
}

export async function logoutSession(
  rawRefreshToken?: string,
  actor?: {
    userId: string
    email: string
    role: string
    organizationId?: string
    sessionFamilyId?: string
  },
  meta: SessionMetadata & { requestId?: string } = {},
): Promise<void> {
  let familyId: string | undefined
  if (rawRefreshToken) {
    familyId = await revokeRefreshToken(rawRefreshToken, 'logout')
  }
  if (!familyId && actor?.sessionFamilyId) {
    await revokeRefreshFamily(actor.sessionFamilyId, 'logout')
  }
  if (actor) {
    await recordAuditLog({
      scope: actor.role === 'superadmin' ? 'platform' : 'organization',
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'auth.logout',
      targetType: 'user',
      targetId: actor.userId,
      ...meta,
    })
  }
}

export async function requestPasswordResetOtp(input: { email: string; website?: string }) {
  if (typeof input.website === 'string' && input.website.trim()) {
    throw new AppError(400, 'We could not process that request.', 'BOT_DETECTED')
  }

  const email = normalizeEmail(input.email)
  const smtpReady = isSmtpConfigured()
  const responseMessage =
    smtpReady || process.env.NODE_ENV === 'production'
      ? 'If an account matches that email, a six-digit reset code will be sent shortly.'
      : 'If an account matches that email, a code will be generated. SMTP is not configured, so in development the code appears in the backend terminal.'

  const user = await UserModel.findOne({ email })
  if (!user || user.accountStatus === 'deleted' || user.deletedAt) {
    return { message: responseMessage }
  }

  const code = generateNumericOtp(6)
  const otpHash = sha256Hex(`${email}:${code}`)

  await PasswordResetOtpModel.updateMany(
    { userId: user._id, consumedAt: { $exists: false } },
    { $set: { consumedAt: new Date() } },
  )

  await PasswordResetOtpModel.create({
    userId: user._id,
    email,
    otpHash,
    attempts: 0,
    maxAttempts: MAX_OTP_ATTEMPTS,
    expiresAt: new Date(Date.now() + OTP_DURATION_MS),
  })

  await sendPasswordResetOtpEmail({ to: email, code })

  return {
    message: responseMessage,
    ...(process.env.NODE_ENV === 'test' ? { devOtp: code } : {}),
  }
}

export async function verifyPasswordResetOtp(input: { email: string; code: string }) {
  const email = normalizeEmail(input.email)
  const now = new Date()

  const otpDoc = await PasswordResetOtpModel.findOne({
    email,
    consumedAt: { $exists: false },
    verifiedAt: { $exists: false },
    expiresAt: { $gt: now },
    attempts: { $lt: MAX_OTP_ATTEMPTS },
  })
    .sort({ createdAt: -1 })
    .select('+otpHash')

  const expectedHash = sha256Hex(`${email}:${input.code}`)
  if (!otpDoc || !constantTimeStringEqual(otpDoc.otpHash, expectedHash)) {
    if (otpDoc) {
      await PasswordResetOtpModel.updateOne(
        {
          _id: otpDoc._id,
          consumedAt: { $exists: false },
          attempts: { $lt: MAX_OTP_ATTEMPTS },
        },
        { $inc: { attempts: 1 } },
      )
    }
    throw new AppError(
      400,
      'The code is invalid or expired. Request a new code and try again.',
      'INVALID_OTP',
    )
  }

  const resetToken = generateOpaqueToken(32)
  const updated = await PasswordResetOtpModel.findOneAndUpdate(
    {
      _id: otpDoc._id,
      otpHash: expectedHash,
      verifiedAt: { $exists: false },
      consumedAt: { $exists: false },
      expiresAt: { $gt: now },
      attempts: { $lt: MAX_OTP_ATTEMPTS },
    },
    {
      $set: {
        verifiedAt: now,
        resetTokenHash: sha256Hex(resetToken),
        resetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_DURATION_MS),
      },
    },
    { returnDocument: 'after' },
  )

  if (!updated) {
    throw new AppError(
      400,
      'The code is invalid or expired. Request a new code and try again.',
      'INVALID_OTP',
    )
  }

  return { resetToken }
}

export async function completePasswordReset(
  input: { token: string; password: string },
  meta: SessionMetadata & { requestId?: string } = {},
) {
  if (!isSmtpConfigured() && process.env.NODE_ENV === 'production') {
    throw new AppError(
      503,
      'SMTP must be configured to send the password reset confirmation email.',
      'SMTP_UNAVAILABLE',
    )
  }

  const passwordHash = await hashPassword(input.password)
  const now = new Date()

  const otpDoc = await PasswordResetOtpModel.findOneAndUpdate(
    {
      resetTokenHash: sha256Hex(input.token),
      resetTokenExpiresAt: { $gt: now },
      consumedAt: { $exists: false },
    },
    {
      $set: { consumedAt: now },
    },
    { returnDocument: 'after' },
  )

  if (!otpDoc) {
    throw new AppError(
      400,
      'This reset link is invalid or has expired. Request a new one.',
      'INVALID_RESET_TOKEN',
    )
  }

  const user = await UserModel.findByIdAndUpdate(
    otpDoc.userId,
    { $set: { passwordHash } },
    { returnDocument: 'after' },
  )

  if (!user) {
    throw new AppError(404, 'Account not found.', 'USER_NOT_FOUND')
  }

  await revokeAllUserSessions(user._id, 'password_reset')

  await recordAuditLog({
    scope: user.isSuperadmin ? 'platform' : 'organization',
    actorUserId: user._id,
    actorEmail: user.email,
    actorRole: user.isSuperadmin ? 'superadmin' : 'user',
    action: 'auth.password_reset',
    targetType: 'user',
    targetId: user._id.toString(),
    ...meta,
  })

  try {
    const emailResult = await sendPasswordChangedEmail(user.email)
    if (!emailResult.delivered) {
      return {
        message:
          'Your password has been updated. SMTP is not configured, so a confirmation email could not be sent.',
      }
    }
    return { message: 'Your password has been updated. A confirmation email was sent.' }
  } catch {
    return {
      message:
        'Your password has been updated, but the confirmation email could not be sent. Please contact support if needed.',
    }
  }
}

