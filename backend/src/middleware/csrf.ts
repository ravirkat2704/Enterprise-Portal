import type { NextFunction, Request, Response } from 'express'
import { constantTimeStringEqual, generateOpaqueToken } from '../utils/crypto.js'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function issueCsrfToken(response: Response): string {
  const csrfToken = generateOpaqueToken(32)
  response.cookie('csrfToken', csrfToken, {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 2 * 60 * 60 * 1000,
    path: '/',
  })
  return csrfToken
}

export function csrfProtection(request: Request, response: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(request.method)) {
    next()
    return
  }

  const origin = request.get('origin')
  const referer = request.get('referer')
  if (!origin && !referer) {
    next()
    return
  }

  const headerToken = request.get('x-csrf-token')
  const cookieToken = request.cookies?.csrfToken

  if (
    typeof headerToken !== 'string' ||
    typeof cookieToken !== 'string' ||
    !headerToken ||
    !constantTimeStringEqual(headerToken, cookieToken)
  ) {
    response.status(403).json({
      message: 'Your session request could not be verified. Refresh and try again.',
      code: 'CSRF_MISMATCH',
    })
    return
  }

  next()
}

