import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { getAccessSecret } from '../config/env.js'
import { MembershipModel } from '../models/Membership.js'
import { OrganizationModel } from '../models/Organization.js'
import { RefreshSessionModel } from '../models/RefreshSession.js'
import { UserModel, type UserDocument } from '../models/User.js'
import { clearAuthCookies, isSessionFamilyActive } from '../services/sessionService.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'

export interface PublicAuthUserDto {
  id: string
  fullName: string
  firstName?: string
  lastName?: string
  email: string
  role: 'superadmin' | 'admin' | 'manager' | 'employee'
  accountStatus?: 'active' | 'restricted' | 'blocked' | 'suspended' | 'deleted'
  membershipStatus?: 'active' | 'restricted' | 'blocked' | 'removed'
  organizationId?: string
  organizationName?: string
  membershipId?: string
  designation?: string
  phone?: string
  avatarUrl?: string
  courseDomains?: string[]
}

export function toPublicAuthUser(auth: AuthContext): PublicAuthUserDto {
  return {
    id: auth.userId,
    fullName: auth.fullName,
    ...(auth.user?.firstName ? { firstName: auth.user.firstName } : {}),
    ...(auth.user?.lastName !== undefined ? { lastName: auth.user.lastName } : {}),
    email: auth.email,
    role: auth.role,
    ...(auth.user?.accountStatus ? { accountStatus: auth.user.accountStatus } : {}),
    ...(auth.membership?.status ? { membershipStatus: auth.membership.status } : {}),
    ...(auth.organizationId ? { organizationId: auth.organizationId } : {}),
    ...(auth.organizationName ? { organizationName: auth.organizationName } : {}),
    ...(auth.membership?._id ? { membershipId: auth.membership._id.toString() } : {}),
    ...(auth.membership?.designation ? { designation: auth.membership.designation } : {}),
    ...(auth.user?.phone ? { phone: auth.user.phone } : {}),
    ...(auth.user?.avatarUrl ? { avatarUrl: auth.user.avatarUrl } : {}),
    ...(auth.membership?.role === 'manager' ? { courseDomains: auth.membership.courseDomains ?? [] } : {}),
  }
}

export function extractAccessToken(request: Request): string | undefined {
  const authorization = request.get('authorization')
  if (typeof authorization === 'string') {
    const match = authorization.match(/^Bearer\s+(\S+)$/i)
    if (match?.[1]) return match[1]
  }
  const cookieToken = request.cookies?.accessToken
  return typeof cookieToken === 'string' && cookieToken ? cookieToken : undefined
}

export async function resolveAuthContextForUser(
  user: UserDocument,
  requestedOrgId?: string,
): Promise<AuthContext> {
  if (user.accountStatus === 'blocked' || user.accountStatus === 'suspended' || user.deletedAt) {
    throw new AppError(
      403,
      `Your account is currently ${user.deletedAt ? 'deleted' : user.accountStatus}. Contact your administrator.`,
      user.accountStatus === 'blocked' ? 'ACCOUNT_BLOCKED' : 'ACCOUNT_UNAVAILABLE',
    )
  }

  if (user.isSuperadmin) {
    return {
      userId: user._id.toString(),
      fullName: user.fullName,
      email: user.email,
      role: 'superadmin',
      isSuperadmin: true,
      user,
    }
  }

  const memberships = await MembershipModel.find({
    userId: user._id,
    status: { $ne: 'removed' },
  }).sort({ createdAt: 1 })

  if (memberships.length === 0) {
    return {
      userId: user._id.toString(),
      fullName: user.fullName,
      email: user.email,
      role: 'employee',
      isSuperadmin: false,
      user,
    }
  }

  const availableMemberships = memberships.filter((m) => m.status === 'active' || m.status === 'restricted')
  if (availableMemberships.length === 0) {
    throw new AppError(
      403,
      'Your organization access is currently restricted or blocked.',
      'MEMBERSHIP_RESTRICTED',
    )
  }

  let selected = availableMemberships.find((m) => m.status === 'active') ?? availableMemberships[0]!
  if (requestedOrgId && mongoose.Types.ObjectId.isValid(requestedOrgId)) {
    const matching = availableMemberships.find((m) => m.organizationId.toString() === requestedOrgId)
    if (matching) {
      selected = matching
    }
  }

  const org = await OrganizationModel.findById(selected.organizationId)
  if (!org || org.status !== 'active') {
    throw new AppError(
      403,
      'Your organization is currently inactive or archived.',
      'ORGANIZATION_INACTIVE',
    )
  }

  return {
    userId: user._id.toString(),
    fullName: user.fullName,
    email: user.email,
    role: selected.role,
    organizationId: selected.organizationId.toString(),
    organizationName: org.name,
    membershipId: selected._id.toString(),
    isSuperadmin: false,
    user,
    membership: selected,
  }
}

export async function authenticateTokenString(token: string): Promise<AuthContext> {
  let payload: jwt.JwtPayload
  try {
    const decoded = jwt.verify(token, getAccessSecret(), { algorithms: ['HS256'] })
    if (typeof decoded !== 'object' || typeof decoded.sub !== 'string') {
      throw new Error('Invalid token payload')
    }
    payload = decoded
  } catch {
    throw new AppError(401, 'Your session has expired. Please sign in again.', 'INVALID_TOKEN')
  }

  if (!mongoose.Types.ObjectId.isValid(payload.sub!)) {
    throw new AppError(401, 'Your session is invalid. Please sign in again.', 'INVALID_TOKEN')
  }
  if (typeof payload.exp !== 'number') {
    throw new AppError(401, 'Your session is invalid. Please sign in again.', 'INVALID_TOKEN')
  }
  if (typeof payload.sid !== 'string' || !payload.sid) {
    throw new AppError(401, 'Your session must be refreshed. Please try again.', 'SESSION_UPGRADE_REQUIRED')
  }

  if (typeof payload.jti !== 'string') {
    throw new AppError(401, 'Your session is invalid. Please sign in again.', 'INVALID_TOKEN')
  }
  const activeJtiSession = await RefreshSessionModel.exists({
    userId: payload.sub,
    accessTokenJti: payload.jti,
    revokedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  })
  if (!activeJtiSession) {
    throw new AppError(401, 'Your session has been revoked. Please sign in again.', 'SESSION_REVOKED')
  }

  const user = await UserModel.findById(payload.sub)
  if (!user) {
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'USER_NOT_FOUND')
  }

  const activeSession = await isSessionFamilyActive(user._id, payload.sid)
  if (!activeSession) {
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'SESSION_REVOKED')
  }

  const auth = await resolveAuthContextForUser(user)
  return {
    ...auth,
    sessionFamilyId: payload.sid,
    accessTokenExpiresAt: new Date(payload.exp * 1000),
  }
}

export async function requireAuth(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractAccessToken(request)
  if (!token) {
    response.status(401).json({ message: 'You are not signed in.', code: 'UNAUTHENTICATED' })
    return
  }

  try {
    const auth = await authenticateTokenString(token)
    const isReadOnly = auth.user?.accountStatus === 'restricted' || auth.membership?.status === 'restricted'
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())
    if (isReadOnly && isMutation) {
      throw new AppError(403, 'This account has read-only access while restricted.', 'READ_ONLY_ACCESS')
    }
    request.auth = auth
    next()
  } catch (error) {
    if (error instanceof AppError) {
      if (error.code !== 'READ_ONLY_ACCESS' && error.code !== 'SESSION_UPGRADE_REQUIRED') {
        clearAuthCookies(response)
      }
      response.status(error.statusCode).json({ message: error.message, code: error.code })
      return
    }
    clearAuthCookies(response)
    response.status(401).json({ message: 'Your session is invalid. Please sign in again.' })
  }
}

