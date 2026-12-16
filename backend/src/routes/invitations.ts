import { Router } from 'express'
import { z } from 'zod'
import { csrfProtection } from '../middleware/csrf.js'
import { invitationRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody, validateQuery } from '../middleware/validate.js'
import { acceptInvitation, verifyInvitationToken } from '../services/invitationService.js'
import { asyncHandler } from '../utils/errors.js'

const router = Router()
router.use(csrfProtection)

const verifyQuerySchema = z.object({
  token: z.string().trim().length(64, 'Invalid invitation token.'),
})

const acceptBodySchema = z
  .object({
    token: z.string().trim().length(64, 'Invalid invitation token.'),
    temporaryPassword: z.string().min(8).max(72),
    fullName: z.string().trim().min(1).max(120).optional(),
    firstName: z.string().trim().min(1).max(60).optional(),
    lastName: z.string().trim().max(60).optional(),
    password: z.string().min(8).max(200),
  })
  .strict()

router.get(
  '/verify',
  invitationRateLimiter,
  validateQuery(verifyQuerySchema),
  asyncHandler(async (request, response) => {
    const query = request.validatedQuery as z.infer<typeof verifyQuerySchema>
    const result = await verifyInvitationToken(query.token)
    response.json({ invitation: result })
  }),
)

router.post(
  '/accept',
  invitationRateLimiter,
  validateBody(acceptBodySchema),
  asyncHandler(async (request, response) => {
    const result = await acceptInvitation(request.body, {
      requestId: request.requestId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    })
    response.status(201).json(result)
  }),
)

export default router

