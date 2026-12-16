import type { NextFunction, Request, Response } from 'express'
import multer from 'multer'
import { ZodError } from 'zod'
import { logger } from '../config/logger.js'
import { AppError } from '../utils/errors.js'

export function notFoundHandler(_request: Request, response: Response): void {
  response.status(404).json({ message: 'Route not found.' })
}

export function errorHandler(
  error: unknown,
  request: Request,
  response: Response,
  _next: NextFunction,
): void {
  if (response.headersSent) {
    return
  }

  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      message: error.message,
      code: error.code,
      ...(error.details ? { details: error.details } : {}),
    })
    return
  }

  if (error instanceof ZodError) {
    const firstIssue = error.issues[0]
    response.status(400).json({
      message: firstIssue?.message || 'The request contains invalid data.',
      code: 'VALIDATION_ERROR',
      details: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    })
    return
  }

  if (error instanceof multer.MulterError) {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400
    response.status(status).json({
      message:
        error.code === 'LIMIT_FILE_SIZE'
          ? 'Uploaded file exceeds the maximum allowed size.'
          : 'Invalid file upload request.',
      code: error.code,
    })
    return
  }

  const errObj = error as {
    type?: string
    code?: number
    name?: string
    status?: number
    statusCode?: number
    message?: string
    keyPattern?: Record<string, unknown>
  }

  if (errObj?.type === 'entity.parse.failed') {
    response.status(400).json({ message: 'Request body must be valid JSON.', code: 'INVALID_JSON' })
    return
  }

  if (errObj?.code === 11000) {
    const duplicateFields = errObj.keyPattern ? Object.keys(errObj.keyPattern) : []
    const message = duplicateFields.includes('email')
      ? 'An account or record with that email already exists.'
      : 'A conflicting record already exists.'
    response.status(409).json({ message, code: 'DUPLICATE_KEY' })
    return
  }

  if (errObj?.name === 'ValidationError' || errObj?.name === 'CastError') {
    response.status(400).json({ message: 'The request contains invalid data.', code: 'BAD_REQUEST' })
    return
  }

  if (errObj?.status === 429) {
    response.status(429).json({ message: 'Too many attempts. Please try again later.', code: 'RATE_LIMITED' })
    return
  }

  if (errObj?.message === 'This origin is not allowed by CORS.') {
    response.status(403).json({ message: errObj.message, code: 'CORS_FORBIDDEN' })
    return
  }

  logger.error('Unhandled request error', {
    requestId: request.requestId,
    method: request.method,
    path: request.originalUrl,
    error,
  })

  const statusCode =
    typeof errObj?.statusCode === 'number' && errObj.statusCode >= 400 && errObj.statusCode < 600
      ? errObj.statusCode
      : 500
  response.status(statusCode).json({
    message: statusCode < 500 && errObj?.message ? errObj.message : 'An unexpected server error occurred.',
    code: 'INTERNAL_ERROR',
  })
}

