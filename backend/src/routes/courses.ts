import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/authenticate.js'
import { csrfProtection } from '../middleware/csrf.js'
import { validateBody } from '../middleware/validate.js'
import { listCourses, listEmployeeCourseRequests, submitCourseRequest } from '../services/courseService.js'
import { asyncHandler } from '../utils/errors.js'
import { objectIdSchema } from '../utils/validation.js'

const router = Router()
const requestSchema = z.object({
  courseId: objectIdSchema,
  durationMonths: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]),
}).strict()

router.use(csrfProtection, requireAuth)

router.get('/', asyncHandler(async (_request, response) => {
  response.json({ items: await listCourses() })
}))

router.get('/my-requests', asyncHandler(async (request, response) => {
  response.json(await listEmployeeCourseRequests(request.auth!))
}))

router.post('/requests', validateBody(requestSchema), asyncHandler(async (request, response) => {
  const courseRequest = await submitCourseRequest(request.auth!, request.body.courseId, request.body.durationMonths)
  response.status(201).json({ request: courseRequest })
}))

export default router
