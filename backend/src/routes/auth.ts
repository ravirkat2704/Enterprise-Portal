import { Router } from 'express'
import { z } from 'zod'
import {
  authenticateTokenString,
  extractAccessToken,
  requireAuth,
  toPublicAuthUser,
} from '../middleware/authenticate.js'
import { csrfProtection, issueCsrfToken } from '../middleware/csrf.js'
import { MembershipModel } from '../models/Membership.js'
import { UserModel } from '../models/User.js'
import { authRateLimiter, otpRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import {
  completePasswordReset,
  loginWithPassword,
  logoutSession,
  refreshUserSession,
  registerEmployeeAccount,
  requestPasswordResetOtp,
  verifyPasswordResetOtp,
} from '../services/authService.js'
import { clearAuthCookies, setAuthCookies } from '../services/sessionService.js'
import { asyncHandler } from '../utils/errors.js'
import { emailSchema } from '../utils/validation.js'

const router = Router()

router.use(csrfProtection)

const registerSchema = z
  .object({
    fullName: z.string().trim().min(1, 'Provide your full name.').max(120),
    email: emailSchema,
    password: z.string().min(8).max(200),
    website: z.string().max(200).optional(),
    invitationToken: z.string().trim().length(64).optional(),
    temporaryPassword: z.string().min(8).max(72).optional(),
  })
  .strict()

const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Enter a valid email and password.').max(200),
  })
  .strict()

const forgotPasswordSchema = z
  .object({
    email: emailSchema,
    website: z.string().max(200).optional(),
  })
  .strict()

const verifyResetCodeSchema = z
  .object({
    email: emailSchema,
    code: z.string().regex(/^\d{6}$/, 'Enter a valid email address and six-digit code.'),
  })
  .strict()

const resetPasswordSchema = z
  .object({
    token: z.string().length(64, 'Provide a valid reset token.'),
    password: z.string().min(8).max(200),
  })
  .strict()

const refreshSchema = z
  .object({
    refreshToken: z.string().min(16).optional(),
  })
  .strict()

router.get('/csrf-token', (_request, response) => {
  const csrfToken = issueCsrfToken(response)
  response.json({ csrfToken })
})

router.post(
  '/register',
  authRateLimiter,
  validateBody(registerSchema),
  asyncHandler(async (request, response) => {
    const result = await registerEmployeeAccount(request.body, {
      requestId: request.requestId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    })
    response.status(201).json(result)
  }),
)

router.post(
  '/login',
  authRateLimiter,
  validateBody(loginSchema),
  asyncHandler(async (request, response) => {
    const result = await loginWithPassword(request.body, {
      requestId: request.requestId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    })
    setAuthCookies(response, result.session)
    response.json({ user: result.user })
  }),
)

router.post(
  '/refresh',
  authRateLimiter,
  validateBody(refreshSchema),
  asyncHandler(async (request, response) => {
    const rawRefresh =
      (typeof request.cookies?.refreshToken === 'string' && request.cookies.refreshToken) ||
      request.body?.refreshToken
    if (!rawRefresh) {
      clearAuthCookies(response)
      response.status(401).json({ message: 'Refresh token is missing.', code: 'MISSING_REFRESH_TOKEN' })
      return
    }
    try {
      const result = await refreshUserSession(rawRefresh, {
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      })
      setAuthCookies(response, result.session)
      response.json({ user: result.user })
    } catch (error) {
      clearAuthCookies(response)
      throw error
    }
  }),
)

router.post(
  '/forgot-password',
  otpRateLimiter,
  validateBody(forgotPasswordSchema),
  asyncHandler(async (request, response) => {
    const result = await requestPasswordResetOtp(request.body)
    response.json({ message: result.message })
  }),
)

router.post(
  '/verify-reset-code',
  otpRateLimiter,
  validateBody(verifyResetCodeSchema),
  asyncHandler(async (request, response) => {
    const result = await verifyPasswordResetOtp(request.body)
    response.json(result)
  }),
)

router.post(
  '/reset-password',
  otpRateLimiter,
  validateBody(resetPasswordSchema),
  asyncHandler(async (request, response) => {
    const result = await completePasswordReset(request.body, {
      requestId: request.requestId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    })
    clearAuthCookies(response)
    response.json(result)
  }),
)

const updateAccountProfileSchema = z
  .object({
    firstName: z.string().trim().min(1).max(60).optional(),
    lastName: z.string().trim().max(60).optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\d{10}$/, 'Phone number must be exactly 10 digits.')
      .or(z.literal(''))
      .optional(),
    designation: z.string().trim().max(80).optional(),
    avatarUrl: z
      .string()
      .trim()
      .max(150000)
      .refine(
        (val) => val === '' || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val),
        'Profile image must be a valid PNG, JPEG, or WEBP image.',
      )
      .optional(),
  })
  .strict()

router.get('/me', requireAuth, (request, response) => {
  response.json({ user: toPublicAuthUser(request.auth!) })
})

router.patch(
  '/profile',
  requireAuth,
  validateBody(updateAccountProfileSchema),
  asyncHandler(async (request, response) => {
    const user = await UserModel.findById(request.auth!.userId)
    if (!user) {
      response.status(404).json({ message: 'User not found.' })
      return
    }
    const { firstName, lastName, phone, designation, avatarUrl } = request.body
    if (firstName !== undefined) user.firstName = firstName
    if (lastName !== undefined) user.lastName = lastName
    if (firstName !== undefined || lastName !== undefined) {
      user.fullName = `${user.firstName} ${user.lastName}`.trim()
    }
    if (phone !== undefined) user.phone = phone || undefined
    if (avatarUrl !== undefined) user.avatarUrl = avatarUrl || undefined
    await user.save()

    if (designation !== undefined && request.auth!.membership) {
      await MembershipModel.updateOne(
        { _id: request.auth!.membership._id },
        { $set: { designation: designation || undefined } },
      )
      request.auth!.membership.designation = designation || undefined
    }

    request.auth!.user = user
    request.auth!.fullName = user.fullName
    response.json({ user: toPublicAuthUser(request.auth!) })
  }),
)

router.post(
  '/logout',
  asyncHandler(async (request, response) => {
    const rawRefresh =
      typeof request.cookies?.refreshToken === 'string' ? request.cookies.refreshToken : undefined
    const rawAccess = extractAccessToken(request)
    let actor = request.auth
    if (!actor && rawAccess) {
      actor = await authenticateTokenString(rawAccess).catch(() => undefined)
    }
    await logoutSession(
      rawRefresh,
      actor
        ? {
            userId: actor.userId,
            email: actor.email,
            role: actor.role,
            organizationId: actor.organizationId,
            sessionFamilyId: actor.sessionFamilyId,
          }
        : undefined,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    clearAuthCookies(response)
    response.json({ message: 'You have been signed out.' })
  }),
)

export default router

