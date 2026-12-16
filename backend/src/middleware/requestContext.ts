import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { logger } from '../config/logger.js'

export function requestContext(request: Request, response: Response, next: NextFunction): void {
  const incomingId = request.get('x-request-id')
  const requestId =
    typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(incomingId)
      ? incomingId
      : randomUUID()

  request.requestId = requestId
  response.setHeader('X-Request-Id', requestId)

  const startedAt = Date.now()
  response.on('finish', () => {
    logger.debug('HTTP request completed', {
      requestId,
      method: request.method,
      path: request.originalUrl,
      statusCode: response.statusCode,
      durationMs: Date.now() - startedAt,
    })
  })

  next()
}

