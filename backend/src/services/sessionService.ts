import type { Response } from 'express'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { getAccessSecret, getEnv } from '../config/env.js'
import { RefreshSessionModel } from '../models/RefreshSession.js'
import { PlatformSettingsModel } from '../models/PlatformSettings.js'
import { generateOpaqueToken, sha256Hex } from '../utils/crypto.js'
import { disconnectUserSockets } from './auditService.js'
import { AppError } from '../utils/errors.js'

export interface SessionMetadata {
  ipAddress?: string
  userAgent?: string
}

export interface IssuedSession {
  accessToken: string
  refreshToken: string
  refreshExpiresAt: Date
}

export function signAccessToken(userId: string, isSuperadmin: boolean): { token: string; jti: string } {
  const env = getEnv()
  const jti = generateOpaqueToken(12)
  const token = jwt.sign(
    {
      sub: userId,
      jti,
      isSuperadmin,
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
  const accessToken = signAccessToken(userId.toString(), isSuperadmin)

  await RefreshSessionModel.create({
    userId,
    tokenHash: sha256Hex(rawRefresh),
    accessTokenJti: accessToken.jti,
    familyId,
    expiresAt: refreshExpiresAt,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent?.slice(0, 255),
  })

  return {
    accessToken: accessToken.token,
    refreshToken: rawRefresh,
    refreshExpiresAt,
  }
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

  if (existing.revokedAt) {
    await RefreshSessionModel.updateMany(
      { familyId: existing.familyId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date(), revokedReason: 'refresh_reuse_detected' } },
    )
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'TOKEN_REUSE')
  }

  if (existing.expiresAt <= new Date()) {
    await RefreshSessionModel.updateOne(
      { _id: existing._id },
      { $set: { revokedAt: new Date(), revokedReason: 'expired' } },
    )
    throw new AppError(401, 'Your session has expired. Please sign in again.', 'SESSION_EXPIRED')
  }

  const isSuperadmin = await isSuperadminResolver(existing.userId)
  const nextRawRefresh = generateOpaqueToken(48)
  const nextHash = sha256Hex(nextRawRefresh)
  const refreshExpiresAt = existing.expiresAt
  const accessToken = signAccessToken(existing.userId.toString(), isSuperadmin)

  const rotated = await RefreshSessionModel.findOneAndUpdate(
    { _id: existing._id, revokedAt: { $exists: false } },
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
    throw new AppError(401, 'Your session is no longer valid. Please sign in again.', 'SESSION_CONFLICT')
  }

  await RefreshSessionModel.create({
    userId: existing.userId,
    tokenHash: nextHash,
    accessTokenJti: accessToken.jti,
    familyId: existing.familyId,
    expiresAt: refreshExpiresAt,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent?.slice(0, 255),
  })

  return {
    userId: existing.userId,
    session: {
      accessToken: accessToken.token,
      refreshToken: nextRawRefresh,
      refreshExpiresAt,
    },
  }
}

export async function revokeRefreshToken(rawRefreshToken: string, reason = 'logout'): Promise<void> {
  if (!rawRefreshToken) return
  await RefreshSessionModel.updateOne(
    { tokenHash: sha256Hex(rawRefreshToken), revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  )
}

export async function revokeAllUserSessions(
  userId: string | mongoose.Types.ObjectId,
  reason: string,
): Promise<void> {
  await RefreshSessionModel.updateMany(
    { userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  )
  disconnectUserSockets(userId.toString())
}

