import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/authenticate.js'
import { requireOrganizationAccess } from '../middleware/authorize.js'
import { csrfProtection } from '../middleware/csrf.js'
import { uploadRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import {
  addProjectMember,
  assertProjectReadableByActor,
  deleteProjectAttachment,
  listProjectAttachments,
  listProjectMembers,
  softDeleteProject,
  uploadProjectAttachment,
  updateProject,
} from '../services/projectService.js'
import { createTask, listProjectTasks } from '../services/taskService.js'
import { createProjectDiscussionMessage, listProjectDiscussion } from '../services/discussionService.js'
import { createUploadMiddleware } from '../services/uploadService.js'
import { AppError, asyncHandler } from '../utils/errors.js'
import { objectIdSchema } from '../utils/validation.js'

const router = Router()
const upload = createUploadMiddleware()

router.use(csrfProtection)
router.use(requireAuth)
router.use(requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }))

const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(140).optional(),
    description: z.string().trim().max(4000).optional(),
    startDate: z.coerce.date().nullable().optional(),
    endDate: z.coerce.date().nullable().optional(),
    priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    status: z.enum(['planned', 'active', 'on_hold', 'completed', 'archived']).optional(),
    managerMembershipId: objectIdSchema.nullable().optional(),
  })
  .strict()

const addProjectMemberSchema = z
  .object({
    membershipId: objectIdSchema,
    assignmentRole: z.enum(['lead', 'contributor', 'reviewer', 'observer']).default('contributor'),
  })
  .strict()

const createTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(8000).optional(),
    assigneeMembershipId: objectIdSchema.optional(),
    reviewerMembershipId: objectIdSchema.optional(),
    priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    deadline: z.coerce.date().optional(),
    parentTaskId: objectIdSchema.optional(),
  })
  .strict()

const discussionMessageSchema = z.object({ body: z.string().trim().min(1).max(4000) }).strict()

router.get(
  '/:projectId/attachments',
  asyncHandler(async (request, response) => {
    const result = await listProjectAttachments(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
    )
    response.json(result)
  }),
)

router.post(
  '/:projectId/attachments',
  uploadRateLimiter,
  upload.single('file'),
  asyncHandler(async (request, response) => {
    if (!request.file) throw new AppError(400, 'A file is required.', 'FILE_REQUIRED')
    const attachment = await uploadProjectAttachment(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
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

router.delete(
  '/:projectId/attachments/:attachmentId',
  asyncHandler(async (request, response) => {
    const result = await deleteProjectAttachment(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      String(request.params.attachmentId),
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json(result)
  }),
)

router.get(
  '/:projectId',
  asyncHandler(async (request, response) => {
    const project = await assertProjectReadableByActor(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
    )
    response.json({
      project: {
        id: project._id.toString(),
        organizationId: project.organizationId.toString(),
        name: project.name,
        description: project.description,
        startDate: project.startDate,
        endDate: project.endDate,
        priority: project.priority,
        status: project.status,
        managerMembershipId: project.managerMembershipId?.toString(),
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      },
    })
  }),
)

router.patch(
  '/:projectId',
  validateBody(updateProjectSchema),
  asyncHandler(async (request, response) => {
    const project = await updateProject(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ project })
  }),
)

router.delete(
  '/:projectId',
  asyncHandler(async (request, response) => {
    const result = await softDeleteProject(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json(result)
  }),
)

router.get(
  '/:projectId/members',
  asyncHandler(async (request, response) => {
    const items = await listProjectMembers(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
    )
    response.json({ items })
  }),
)

router.post(
  '/:projectId/members',
  validateBody(addProjectMemberSchema),
  asyncHandler(async (request, response) => {
    const member = await addProjectMember(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      request.body.membershipId,
      request.body.assignmentRole,
    )
    response.status(201).json({ member })
  }),
)

router.get(
  '/:projectId/tasks',
  asyncHandler(async (request, response) => {
    const result = await listProjectTasks(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      request.query,
    )
    response.json(result)
  }),
)

router.get(
  '/:projectId/discussion',
  asyncHandler(async (request, response) => {
    const result = await listProjectDiscussion(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      request.query,
    )
    response.json(result)
  }),
)

router.post(
  '/:projectId/discussion',
  validateBody(discussionMessageSchema),
  asyncHandler(async (request, response) => {
    const message = await createProjectDiscussionMessage(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      request.body.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ message })
  }),
)

router.post(
  '/:projectId/tasks',
  validateBody(createTaskSchema),
  asyncHandler(async (request, response) => {
    const task = await createTask(
      request.auth!,
      request.orgContext!.organization._id.toString(),
      String(request.params.projectId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ task })
  }),
)

export default router

