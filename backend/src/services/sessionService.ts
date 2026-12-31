import type { Response } from 'express'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { getAccessSecret, getEnv } from '../config/env.js'
import { RefreshSessionModel } from '../models/RefreshSession.js'
import { PlatformSettingsModel } from '../models/PlatformSettings.js'
import { generateOpaqueToken, sha256Hex } from '../utils/crypto.js'
import { AppError } from '../utils/errors.js'
import { disconnectSessionFamilySockets, disconnectUserSockets } from './auditService.js'

export interface SessionMetadata {
  ipAddress?: string
  userAgent?: string
}

export interface IssuedSession {
  accessToken: string
  refreshToken: string
  refreshExpiresAt: Date
}

export function signAccessToken(
  userId: string,
  isSuperadmin: boolean,
  familyId: string,
): { token: string; jti: string } {
  const env = getEnv()
  const jti = generateOpaqueToken(12)
  const token = jwt.sign(
    {
      sub: userId,
      jti,
      isSuperadmin,
      sid: familyId,
    },
    getAccessSecret(),
    {
      algorithm: 'HS256',
      expiresIn: env.ACCESS_TOKEN_TTL as jwt.SignOptions['expiresIn'],
    },
  )
  return { token, jti }
}

async function getSessionExpiry(): Promise<Date> {
  const settings = await PlatformSettingsModel.findOne({ key: 'default' }).select('sessionDurationHours').lean()
  const hours = settings?.sessionDurationHours ?? getEnv().REFRESH_TOKEN_TTL_DAYS * 24
  return new Date(Date.now() + hours * 60 * 60 * 1000)
}

export function setAuthCookies(response: Response, session: IssuedSession): void {
  const isProd = process.env.NODE_ENV === 'production'
  const decodedAccessToken = jwt.decode(session.accessToken)
  const accessTokenExpiresAt =
    decodedAccessToken && typeof decodedAccessToken === 'object' && typeof decodedAccessToken.exp === 'number'
      ? decodedAccessToken.exp * 1000
      : Date.now()
  response.cookie('accessToken', session.accessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: Math.max(0, accessTokenExpiresAt - Date.now()),
    path: '/',
  })
  response.cookie('refreshToken', session.refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    expires: session.refreshExpiresAt,
    path: '/api/auth',
  })
}

export function clearAuthCookies(response: Response): void {
  const isProd = process.env.NODE_ENV === 'production'
  response.clearCookie('accessToken', {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  })
  response.clearCookie('refreshToken', {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/api/auth',
  })
}

export async function createRefreshSession(
  userId: mongoose.Types.ObjectId,
  isSuperadmin: boolean,
  meta: SessionMetadata = {},
  familyId = generateOpaqueToken(16),
): Promise<IssuedSession> {
  const rawRefresh = generateOpaqueToken(48)
  const refreshExpiresAt = await getSessionExpiry()
  const absoluteExpiresAt = refreshExpiresAt
  const accessToken = signAccessToken(userId.toString(), isSuperadmin, familyId)

  await RefreshSessionModel.create({
    userId,
    tokenHash: sha256Hex(rawRefresh),
    accessTokenJti: accessToken.jti,
    familyId,
    expiresAt: refreshExpiresAt,
    absoluteExpiresAt,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent?.slice(0, 255),
  })

  return {
    accessToken: accessToken.token,
    refreshToken: rawRefresh,
    refreshExpiresAt,
  }
}

export async function isSessionFamilyActive(
  userId: string | mongoose.Types.ObjectId,
  familyId: string,
  now = new Date(),
): Promise<boolean> {
  const legacyCutoff = new Date(now.getTime() - getEnv().REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000)
  const [activeSession, familyRevoked] = await Promise.all([
    RefreshSessionModel.exists({
      userId,
      familyId,
      revokedAt: { $exists: false },
      familyRevokedAt: { $exists: false },
      expiresAt: { $gt: now },
      $or: [
        { absoluteExpiresAt: { $gt: now } },
        { absoluteExpiresAt: { $exists: false }, createdAt: { $gt: legacyCutoff } },
      ],
    }),
    RefreshSessionModel.exists({
      userId,
      familyId,
      familyRevokedAt: { $exists: true },
    }),
  ])
  return Boolean(activeSession) && !familyRevoked
}

export async function rotateRefreshSession(
  rawRefreshToken: string,
  isSuperadminResolver: (userId: mongoose.Types.ObjectId) => Promise<boolean>,
  meta: SessionMetadata = {},
): Promise<{ userId: mongoose.Types.ObjectId; session: IssuedSession }> {
  const tokenHash = sha256Hex(rawRefreshToken)
  const existing = await RefreshSessionModel.findOne({ tokenHash }).select('+tokenHash')

  if (!existing) {
    throw new AppError(401, 'Your session has expired. Please sign in again.', 'INVALID_REFRESH_TOKEN')
  }

  const familyRevoked = await RefreshSessionModel.exists({
    familyId: existing.familyId,
    familyRevokedAt: { $exists: true },
  })
  if (familyRevoked) {
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'SESSION_REVOKED')
  }

  if (existing.revokedAt) {
    await revokeRefreshFamily(existing.familyId, 'refresh_reuse_detected')
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'TOKEN_REUSE')
  }

  const now = new Date()
  const absoluteExpiresAt =
    existing.absoluteExpiresAt ??
    new Date(existing.createdAt.getTime() + getEnv().REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000)
  if (existing.expiresAt <= now || absoluteExpiresAt <= now) {
    await RefreshSessionModel.updateOne(
      { _id: existing._id },
      { $set: { revokedAt: new Date(), revokedReason: 'expired' } },
    )
    throw new AppError(401, 'Your session has expired. Please sign in again.', 'SESSION_EXPIRED')
  }

  const isSuperadmin = await isSuperadminResolver(existing.userId)
  const nextRawRefresh = generateOpaqueToken(48)
  const nextHash = sha256Hex(nextRawRefresh)
  const env = getEnv()
  const refreshExpiresAt = new Date(
    Math.min(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000, absoluteExpiresAt.getTime()),
  )

  const rotated = await RefreshSessionModel.findOneAndUpdate(
    { _id: existing._id, revokedAt: { $exists: false }, familyRevokedAt: { $exists: false } },
    {
      $set: {
        revokedAt: new Date(),
        revokedReason: 'rotated',
        replacedByTokenHash: nextHash,
      },
    },
    { returnDocument: 'after' },
  )

  if (!rotated) {
    await revokeRefreshFamily(existing.familyId, 'refresh_reuse_detected')
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'SESSION_CONFLICT')
  }

  const accessToken = signAccessToken(existing.userId.toString(), isSuperadmin, existing.familyId)

  await RefreshSessionModel.create({
    userId: existing.userId,
    tokenHash: nextHash,
    accessTokenJti: accessToken.jti,
    familyId: existing.familyId,
    expiresAt: refreshExpiresAt,
    absoluteExpiresAt,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent?.slice(0, 255),
  })

  const familyRevokedDuringRotation = await RefreshSessionModel.exists({
    familyId: existing.familyId,
    familyRevokedAt: { $exists: true },
  })
  if (familyRevokedDuringRotation) {
    await revokeRefreshFamily(existing.familyId, 'family_revoked')
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'SESSION_REVOKED')
  }

  return {
    userId: existing.userId,
    session: {
      accessToken: accessToken.token,
      refreshToken: nextRawRefresh,
      refreshExpiresAt,
    },
  }
}

export async function revokeRefreshFamily(familyId: string, reason = 'logout'): Promise<void> {
  const now = new Date()
  await RefreshSessionModel.updateMany(
    { familyId },
    { $set: { familyRevokedAt: now } },
  )
  await RefreshSessionModel.updateMany(
    { familyId, revokedAt: { $exists: false } },
    { $set: { revokedAt: now, revokedReason: reason } },
  )
  disconnectSessionFamilySockets(familyId)
}

export async function revokeRefreshToken(
  rawRefreshToken: string,
  reason = 'logout',
): Promise<string | undefined> {
  if (!rawRefreshToken) return undefined
  const session = await RefreshSessionModel.findOne({ tokenHash: sha256Hex(rawRefreshToken) })
    .select('familyId')
    .lean()
  if (!session) return undefined
  await revokeRefreshFamily(session.familyId, reason)
  return session.familyId
}

export async function revokeAllUserSessions(
  userId: string | mongoose.Types.ObjectId,
  reason: string,
): Promise<void> {
  const now = new Date()
  await RefreshSessionModel.updateMany(
    { userId },
    { $set: { familyRevokedAt: now } },
  )
  await RefreshSessionModel.updateMany(
    { userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: now, revokedReason: reason } },
  )
  disconnectUserSockets(userId.toString())
}

