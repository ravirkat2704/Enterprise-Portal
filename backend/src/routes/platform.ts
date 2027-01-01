import { Router } from 'express'
import { z } from 'zod'
import { verifySmtpConnection } from '../config/mailer.js'
import { requireAuth } from '../middleware/authenticate.js'
import { requireSuperadmin } from '../middleware/authorize.js'
import { csrfProtection } from '../middleware/csrf.js'
import { exportRateLimiter, invitationRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import { createExportJob } from '../services/exportService.js'
import {
  listPlatformProjects,
  listPlatformTasks,
  updatePlatformProjectStatus,
  updatePlatformTaskStatus,
  createPlatformProject,
  editPlatformProject,
  deletePlatformProject,
  createPlatformTask,
  editPlatformTask,
  deletePlatformTask,
} from '../services/platformWorkService.js'
import {
  createCourse,
  declinePlatformCourseRequest,
  listCourses,
  listPlatformCourseRequests,
  routeCourseRequestToOrganization,
  updateCourse,
} from '../services/courseService.js'
import { createInvitation, resendInvitation, revokeInvitation } from '../services/invitationService.js'
import {
  assignOrganizationSubscription,
  changePlatformUserAccess,
  createOrganization,
  createPlan,
  deleteOrganization,
  getPlatformHierarchy,
  getPlatformOverview,
  getPlatformSettings,
  listOrganizations,
  listPlans,
  listPlatformAuditLogs,
  listPlatformInvitations,
  listPlatformUsers,
  updateOrganization,
  updatePlatformSettings,
  updatePlatformUser,
} from '../services/platformService.js'
import { asyncHandler } from '../utils/errors.js'
import { emailSchema, objectIdSchema } from '../utils/validation.js'

const router = Router()

router.use(csrfProtection)
router.use(requireAuth, requireSuperadmin)

router.get(
  '/email-status',
  asyncHandler(async (_request, response) => {
    const smtp = await verifySmtpConnection()
    response.status(smtp.reachable ? 200 : 503).json({
      configured: smtp.configured,
      reachable: smtp.reachable,
      status: !smtp.configured ? 'not_configured' : smtp.reachable ? 'ready' : 'connection_failed',
      message: !smtp.configured
        ? 'Email is not configured. Add the SMTP settings to the backend environment and restart it.'
        : smtp.reachable
          ? 'The backend can authenticate with the SMTP server.'
          : smtp.hint ?? 'The SMTP server could not be reached or rejected authentication. Check SMTP settings.',
    })
  }),
)

const createOrgSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    contactEmail: emailSchema.optional(),
    contactPhone: z.string().trim().max(32).optional(),
    website: z.string().trim().max(255).optional(),
    address: z.string().trim().max(250).optional(),
    adminEmail: emailSchema.optional(),
    adminFirstName: z.string().trim().max(60).optional(),
    adminLastName: z.string().trim().max(60).optional(),
    planId: objectIdSchema.optional(),
  })
  .strict()

const updateOrgSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
    contactEmail: emailSchema.optional(),
    contactPhone: z.string().trim().max(32).optional(),
    website: z.string().trim().max(255).optional(),
    address: z.string().trim().max(250).optional(),
  })
  .strict()

const inviteAdminSchema = z
  .object({
    email: emailSchema,
    firstName: z.string().trim().min(1).max(60).optional(),
    lastName: z.string().trim().max(60).optional(),
    designation: z.string().trim().max(100).optional(),
  })
  .strict()

const accessActionSchema = z
  .object({
    action: z.enum(['block', 'unblock', 'restrict', 'unrestrict', 'suspend', 'delete']),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()

const platformProjectStatusSchema = z.object({
  status: z.enum(['planned', 'active', 'on_hold', 'completed', 'archived']),
}).strict()

const platformTaskStatusSchema = z.object({
  status: z.enum(['todo', 'in_progress', 'review', 'changes_requested', 'completed', 'cancelled']),
  reason: z.string().trim().max(500).optional(),
}).strict()

const platformProjectCreateSchema = z.object({
  organizationId: objectIdSchema,
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(8000).optional(),
  startDate: z.coerce.date().optional(), endDate: z.coerce.date().optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  status: z.enum(['planned', 'active', 'on_hold', 'completed', 'archived']).optional(),
  managerMembershipId: objectIdSchema.optional(), participantMembershipIds: z.array(objectIdSchema).max(500).optional(),
}).strict()
const platformProjectUpdateSchema = platformProjectCreateSchema.omit({ organizationId: true, participantMembershipIds: true }).partial().strict()
const platformTaskCreateSchema = z.object({
  organizationId: objectIdSchema, projectId: objectIdSchema,
  title: z.string().trim().min(1).max(200), description: z.string().trim().max(8000).optional(),
  assigneeMembershipId: objectIdSchema.optional(), reviewerMembershipId: objectIdSchema.optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional(), deadline: z.coerce.date().optional(), parentTaskId: objectIdSchema.optional(),
}).strict()
const platformTaskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(8000).optional(),
  assigneeMembershipId: objectIdSchema.nullable().optional(), priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  deadline: z.coerce.date().nullable().optional(),
}).strict()

const settingsSchema = z
  .object({
    organizationSignup: z.enum(['invite-only', 'open']).optional(),
    defaultAccountStatus: z.enum(['active', 'pending']).optional(),
    sessionDurationHours: z.number().int().min(1).max(720).optional(),
    auditRetentionMonths: z.number().int().min(1).max(120).optional(),
  })
  .strict()

const updatePlatformUserSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    organizationId: objectIdSchema.nullable().optional(),
    role: z.enum(['admin', 'manager', 'employee']).optional(),
    designation: z.string().trim().max(100).optional(),
    departmentId: objectIdSchema.nullable().optional(),
  })
  .strict()

const createPlanSchema = z
  .object({
    code: z.string().trim().min(2).max(40),
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).optional(),
    maxUsers: z.number().int().min(1),
    maxProjects: z.number().int().min(1),
    maxStorageMb: z.number().int().min(1),
    features: z.array(z.string().trim().max(80)).optional(),
  })
  .strict()

const subscriptionSchema = z
  .object({
    planId: objectIdSchema,
    status: z.enum(['trial', 'active', 'past_due', 'suspended', 'cancelled']).default('active'),
  })
  .strict()

const exportReportSchema = z
  .object({
    type: z.enum(['organizations', 'users', 'courses']).default('organizations'),
    from: z.string().optional(),
    to: z.string().optional(),
    employeeId: z.string().optional(), courseId: z.string().optional(), organizationId: z.string().optional(), managerId: z.string().optional(),
    courseStatus: z.enum(['upcoming', 'active', 'completed']).optional(),
    format: z.enum(['PDF', 'CSV', 'Excel', 'Word', 'TXT']).default('PDF'),
  })
  .strict()

const createCourseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional(),
  priceAmount: z.number().min(0).max(10000000),
}).strict()

const updateCourseSchema = z.object({
  priceAmount: z.number().min(0).max(10000000).optional(),
  isActive: z.boolean().optional(),
  description: z.string().trim().max(1000).optional(),
}).strict()

const routeCourseRequestSchema = z.object({ organizationId: objectIdSchema }).strict()
const declineCourseRequestSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict()

router.get(
  '/overview',
  asyncHandler(async (_request, response) => {
    response.json(await getPlatformOverview())
  }),
)

router.get(
  '/organizations',
  asyncHandler(async (request, response) => {
    response.json(await listOrganizations(request.query))
  }),
)

router.post(
  '/organizations',
  validateBody(createOrgSchema),
  asyncHandler(async (request, response) => {
    const result = await createOrganization(request.auth!, request.body, {
      requestId: request.requestId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    })
    response.status(201).json(result)
  }),
)

router.patch(
  '/organizations/:organizationId',
  validateBody(updateOrgSchema),
  asyncHandler(async (request, response) => {
    const updated = await updateOrganization(
      request.auth!,
      String(request.params.organizationId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ organization: updated })
  }),
)

router.post(
  '/organizations/:organizationId/archive',
  asyncHandler(async (request, response) => {
    const updated = await updateOrganization(
      request.auth!,
      String(request.params.organizationId),
      { status: 'archived' },
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ message: 'Organization archived.', organization: updated })
  }),
)

router.post(
  '/organizations/:organizationId/reactivate',
  asyncHandler(async (request, response) => {
    const updated = await updateOrganization(
      request.auth!,
      String(request.params.organizationId),
      { status: 'active' },
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ message: 'Organization reactivated.', organization: updated })
  }),
)

router.delete(
  '/organizations/:organizationId',
  asyncHandler(async (request, response) => {
    const result = await deleteOrganization(
      request.auth!,
      String(request.params.organizationId),
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json(result)
  }),
)

router.post(
  '/organizations/:organizationId/admin-invitations',
  invitationRateLimiter,
  validateBody(inviteAdminSchema),
  asyncHandler(async (request, response) => {
    const invitation = await createInvitation(
      request.auth!,
      {
        organizationId: String(request.params.organizationId),
        email: request.body.email,
        firstName: request.body.firstName,
        lastName: request.body.lastName,
        role: 'admin',
        designation: request.body.designation ?? 'Organization Admin',
      },
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ invitation })
  }),
)

router.get(
  '/users',
  asyncHandler(async (request, response) => {
    response.json(await listPlatformUsers(request.query))
  }),
)

router.get('/projects', asyncHandler(async (request, response) => {
  response.json(await listPlatformProjects(request.query))
}))

router.post('/projects', validateBody(platformProjectCreateSchema), asyncHandler(async (request, response) => {
  const { organizationId, ...input } = request.body
  const project = await createPlatformProject(request.auth!, organizationId, input, { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') })
  response.status(201).json({ project })
}))

router.patch('/projects/:projectId', validateBody(platformProjectUpdateSchema), asyncHandler(async (request, response) => {
  response.json({ project: await editPlatformProject(request.auth!, String(request.params.projectId), request.body, { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') }) })
}))
router.delete('/projects/:projectId', asyncHandler(async (request, response) => {
  response.json(await deletePlatformProject(request.auth!, String(request.params.projectId), { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') }))
}))

router.patch('/projects/:projectId/status', validateBody(platformProjectStatusSchema), asyncHandler(async (request, response) => {
  response.json(await updatePlatformProjectStatus(request.auth!, String(request.params.projectId), request.body.status, {
    requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent'),
  }))
}))

router.get('/tasks', asyncHandler(async (request, response) => {
  response.json(await listPlatformTasks(request.query))
}))
router.post('/tasks', validateBody(platformTaskCreateSchema), asyncHandler(async (request, response) => {
  const { organizationId, projectId, ...input } = request.body
  const task = await createPlatformTask(request.auth!, organizationId, projectId, input, { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') })
  response.status(201).json({ task })
}))
router.patch('/tasks/:taskId', validateBody(platformTaskUpdateSchema), asyncHandler(async (request, response) => {
  response.json({ task: await editPlatformTask(request.auth!, String(request.params.taskId), request.body, { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') }) })
}))
router.delete('/tasks/:taskId', asyncHandler(async (request, response) => {
  response.json(await deletePlatformTask(request.auth!, String(request.params.taskId), { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') }))
}))

router.patch('/tasks/:taskId/status', validateBody(platformTaskStatusSchema), asyncHandler(async (request, response) => {
  response.json(await updatePlatformTaskStatus(
    request.auth!,
    String(request.params.taskId),
    request.body.status,
    request.body.reason,
    { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') },
  ))
}))

router.post(
  '/users/:userId/access',
  validateBody(accessActionSchema),
  asyncHandler(async (request, response) => {
    const result = await changePlatformUserAccess(
      request.auth!,
      String(request.params.userId),
      request.body.action,
      request.body.reason,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json(result)
  }),
)

router.patch(
  '/users/:userId',
  validateBody(updatePlatformUserSchema),
  asyncHandler(async (request, response) => {
    const user = await updatePlatformUser(
      request.auth!,
      String(request.params.userId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ user })
  }),
)

router.delete(
  '/users/:userId',
  asyncHandler(async (request, response) => {
    const result = await changePlatformUserAccess(
      request.auth!,
      String(request.params.userId),
      'delete',
      'Deleted by platform superadmin',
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
  '/hierarchy',
  asyncHandler(async (_request, response) => {
    response.json({ organizations: await getPlatformHierarchy() })
  }),
)

router.get(
  '/invitations',
  asyncHandler(async (request, response) => {
    response.json(await listPlatformInvitations(request.query))
  }),
)

router.post(
  '/invitations/:organizationId/:invitationId/resend',
  invitationRateLimiter,
  asyncHandler(async (request, response) => {
    const result = await resendInvitation(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.invitationId),
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json(result)
  }),
)

router.post(
  '/invitations/:organizationId/:invitationId/revoke',
  asyncHandler(async (request, response) => {
    const result = await revokeInvitation(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.invitationId),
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
  '/audit-logs',
  asyncHandler(async (request, response) => {
    response.json(await listPlatformAuditLogs(request.query))
  }),
)

router.get(
  '/audit',
  asyncHandler(async (request, response) => {
    response.json(await listPlatformAuditLogs(request.query))
  }),
)

router.get(
  '/settings',
  asyncHandler(async (_request, response) => {
    response.json(await getPlatformSettings())
  }),
)

router.patch(
  '/settings',
  validateBody(settingsSchema),
  asyncHandler(async (request, response) => {
    response.json(
      await updatePlatformSettings(request.auth!, request.body, {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      }),
    )
  }),
)

router.get(
  '/plans',
  asyncHandler(async (_request, response) => {
    response.json({ items: await listPlans() })
  }),
)

router.get('/courses', asyncHandler(async (_request, response) => {
  response.json({ items: await listCourses(true) })
}))

router.post('/courses', validateBody(createCourseSchema), asyncHandler(async (request, response) => {
  const course = await createCourse(request.auth!, request.body)
  response.status(201).json({ course })
}))

router.patch(
  '/courses/:courseId',
  validateBody(updateCourseSchema),
  asyncHandler(async (request, response) => {
    const course = await updateCourse(request.auth!, String(request.params.courseId), request.body)
    response.json({ course })
  }),
)

router.get('/course-requests', asyncHandler(async (request, response) => {
  response.json(await listPlatformCourseRequests(request.query))
}))

router.post(
  '/course-requests/:requestId/route',
  validateBody(routeCourseRequestSchema),
  asyncHandler(async (request, response) => {
    const courseRequest = await routeCourseRequestToOrganization(
      request.auth!,
      String(request.params.requestId),
      request.body.organizationId,
      { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') },
    )
    response.json({ request: courseRequest })
  }),
)

router.post(
  '/course-requests/:requestId/decline',
  validateBody(declineCourseRequestSchema),
  asyncHandler(async (request, response) => {
    const courseRequest = await declinePlatformCourseRequest(
      request.auth!,
      String(request.params.requestId),
      request.body.reason,
      { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') },
    )
    response.json({ request: courseRequest })
  }),
)

router.post(
  '/plans',
  validateBody(createPlanSchema),
  asyncHandler(async (request, response) => {
    const plan = await createPlan(request.auth!, request.body, {
      requestId: request.requestId,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    })
    response.status(201).json({ plan })
  }),
)

router.put(
  '/organizations/:organizationId/subscription',
  validateBody(subscriptionSchema),
  asyncHandler(async (request, response) => {
    const subscription = await assignOrganizationSubscription(
      request.auth!,
      String(request.params.organizationId),
      request.body.planId,
      request.body.status,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ subscription })
  }),
)

router.post(
  '/reports',
  exportRateLimiter,
  validateBody(exportReportSchema),
  asyncHandler(async (request, response) => {
    const job = await createExportJob(
      request.auth!,
      {
        scope: 'platform',
        reportType: request.body.type,
        format: request.body.format,
          filters: { from: request.body.from, to: request.body.to, employeeId: request.body.employeeId, courseId: request.body.courseId, organizationId: request.body.organizationId, managerId: request.body.managerId, courseStatus: request.body.courseStatus },
      },
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json(job)
  }),
)

export default router

