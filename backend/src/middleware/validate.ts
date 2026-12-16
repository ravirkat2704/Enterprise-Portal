import type { NextFunction, Request, Response } from 'express'
import type { ZodTypeAny } from 'zod'

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    request.body = schema.parse(request.body ?? {})
    next()
  }
}

export function validateQuery<T extends ZodTypeAny>(schema: T) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    const parsed = schema.parse(request.query)
    request.validatedQuery = parsed
    next()
  }
}

export function validateParams<T extends ZodTypeAny>(schema: T) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    const parsed = schema.parse(request.params)
    request.params = parsed as Request['params']
    next()
  }
}

