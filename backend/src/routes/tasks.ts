import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/authenticate.js'
import { requireOrganizationAccess } from '../middleware/authorize.js'
import { csrfProtection } from '../middleware/csrf.js'
import { uploadRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import {
  addTaskComment,
  addTaskDependency,
  assertTaskReadableByActor,
  getTaskHistory,
  getTaskRelationships,
  listTaskAttachments,
  listTaskComments,
  softDeleteTask,
  transitionTaskStatus,
  updateTaskFields,
  uploadTaskAttachment,
} from '../services/taskService.js'
import { createUploadMiddleware } from '../services/uploadService.js'
import { AppError, asyncHandler } from '../utils/errors.js'
import { objectIdSchema } from '../utils/validation.js'

const router = Router()
const upload = createUploadMiddleware()

router.use(csrfProtection)
router.use(requireAuth)
router.use(requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }))

const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(8000).optional(),
    assigneeMembershipId: objectIdSchema.nullable().optional(),
    priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    deadline: z.coerce.date().nullable().optional(),
  })
  .strict()

const statusSchema = z
  .object({
    status: z.enum([
      'todo',
      'in_progress',
      'review',
      'changes_requested',
      'completed',
      'cancelled',
    ]),
    comment: z.string().trim().max(2000).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()

const dependencySchema = z
  .object({
    predecessorTaskId: objectIdSchema,
  })
  .strict()

const commentSchema = z
  .object({
    body: z.string().trim().min(1, 'Comment cannot be empty.').max(4000),
  })
  .strict()

router.get(
  '/:taskId',
  asyncHandler(async (request, response) => {
    const { task } = await assertTaskReadableByActor(request.auth!, String(request.params.taskId))
    response.json({
      task: {
        id: task._id.toString(),
        organizationId: task.organizationId.toString(),
        projectId: task.projectId.toString(),
        title: task.title,
        description: task.description,
        assigneeMembershipId: task.assigneeMembershipId?.toString(),
        reviewerMembershipId: task.reviewerMembershipId?.toString(),
        priority: task.priority,
        deadline: task.deadline,
        status: task.status,
        parentTaskId: task.parentTaskId?.toString(),
        reviewDecision: task.reviewDecision,
        reviewComment: task.reviewComment,
        reviewedAt: task.reviewedAt,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      },
    })
  }),
)

router.patch(
  '/:taskId',
  validateBody(updateTaskSchema),
  asyncHandler(async (request, response) => {
    const task = await updateTaskFields(
      request.auth!,
      String(request.params.taskId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ task })
  }),
)

router.delete(
  '/:taskId',
  asyncHandler(async (request, response) => {
    const result = await softDeleteTask(request.auth!, String(request.params.taskId), {
      requestId: request.requestId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    })
    response.json(result)
  }),
)

router.patch(
  '/:taskId/status',
  validateBody(statusSchema),
  asyncHandler(async (request, response) => {
    const task = await transitionTaskStatus(
      request.auth!,
      String(request.params.taskId),
      request.body.status,
      { comment: request.body.comment, reason: request.body.reason },
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ task })
  }),
)

router.post(
  '/:taskId/status',
  validateBody(statusSchema),
  asyncHandler(async (request, response) => {
    const task = await transitionTaskStatus(
      request.auth!,
      String(request.params.taskId),
      request.body.status,
      { comment: request.body.comment, reason: request.body.reason },
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ task })
  }),
)

router.post(
  '/:taskId/dependencies',
  validateBody(dependencySchema),
  asyncHandler(async (request, response) => {
    const dependency = await addTaskDependency(
      request.auth!,
      String(request.params.taskId),
      request.body.predecessorTaskId,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ dependency })
  }),
)

router.get(
  '/:taskId/comments',
  asyncHandler(async (request, response) => {
    const items = await listTaskComments(request.auth!, String(request.params.taskId))
    response.json({ items })
  }),
)

router.post(
  '/:taskId/comments',
  validateBody(commentSchema),
  asyncHandler(async (request, response) => {
    const comment = await addTaskComment(
      request.auth!,
      String(request.params.taskId),
      request.body.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ comment })
  }),
)

router.get(
  '/:taskId/attachments',
  asyncHandler(async (request, response) => {
    const items = await listTaskAttachments(request.auth!, String(request.params.taskId))
    response.json({ items })
  }),
)

router.post(
  '/:taskId/attachments',
  uploadRateLimiter,
  upload.single('file'),
  asyncHandler(async (request, response) => {
    if (!request.file) {
      throw new AppError(400, 'Attach a file under the "file" form field.', 'MISSING_FILE')
    }
    const attachment = await uploadTaskAttachment(
      request.auth!,
      String(request.params.taskId),
      request.file,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ attachment })
  }),
)

router.get(
  '/:taskId/history',
  asyncHandler(async (request, response) => {
    const result = await getTaskHistory(request.auth!, String(request.params.taskId), request.query)
    response.json(result)
  }),
)

router.get(
  '/:taskId/relationships',
  asyncHandler(async (request, response) => {
    response.json(await getTaskRelationships(request.auth!, String(request.params.taskId)))
  }),
)

export default router

