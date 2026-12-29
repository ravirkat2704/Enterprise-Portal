import rateLimit from 'express-rate-limit'

function createLimiter(windowMs: number, limit: number) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => process.env.DISABLE_RATE_LIMIT === 'true',
    message: { message: 'Too many attempts. Please try again later.', code: 'RATE_LIMITED' },
  })
}

export const authRateLimiter = createLimiter(15 * 60 * 1000, 20)
export const otpRateLimiter = createLimiter(15 * 60 * 1000, 10)
export const invitationRateLimiter = createLimiter(15 * 60 * 1000, 30)
export const exportRateLimiter = createLimiter(15 * 60 * 1000, 20)
export const uploadRateLimiter = createLimiter(15 * 60 * 1000, 40)
export const apiRateLimiter = createLimiter(15 * 60 * 1000, 300)

