import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/authenticate.js'
import { requireOrganizationAccess } from '../middleware/authorize.js'
import { csrfProtection } from '../middleware/csrf.js'
import { exportRateLimiter, invitationRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import { ProjectModel } from '../models/Project.js'
import { ProjectMemberModel } from '../models/ProjectMember.js'
import { TaskModel } from '../models/Task.js'
import { getOrganizationAnalytics } from '../services/analyticsService.js'
import { createExportJob } from '../services/exportService.js'
import { createInvitation, resendInvitation, revokeInvitation } from '../services/invitationService.js'
import {
  assignCourseRequestManager,
  declineOrganizationCourseRequest,
  listOrganizationCourseRequests,
} from '../services/courseService.js'
import {
  changeMemberAccess,
  createDepartment,
  createTeam,
  getOrganizationSettings,
  listDepartments,
  listOrganizationActivity,
  listOrganizationInvitations,
  listOrganizationMembers,
  listTeams,
  updateDepartment,
  updateOrganizationMember,
  updateOrganizationSettings,
  updateTeam,
} from '../services/organizationService.js'
import { createProject, listOrganizationProjects } from '../services/projectService.js'
import { asyncHandler } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { emailSchema, objectIdSchema, toObjectId } from '../utils/validation.js'

const router = Router({ mergeParams: true })

router.use(csrfProtection)
router.use(requireAuth)

const inviteMemberSchema = z
  .object({
    email: emailSchema,
    firstName: z.string().trim().max(60).optional(),
    lastName: z.string().trim().max(60).optional(),
    role: z.literal('manager'),
    designation: z.string().trim().max(100).optional(),
    courseDomains: z.array(z.string().regex(/^[a-z0-9_]+$/).max(120)).min(1).max(100),
    departmentId: objectIdSchema.optional(),
    teamId: objectIdSchema.optional(),
    managerMembershipId: objectIdSchema.optional(),
  })
  .strict()

const updateMemberSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    role: z.enum(['manager', 'employee']).optional(),
    designation: z.string().trim().max(100).optional(),
    courseDomains: z.array(z.string().regex(/^[a-z0-9_]+$/).max(120)).max(100).optional(),
    departmentId: objectIdSchema.nullable().optional(),
    teamId: objectIdSchema.nullable().optional(),
    managerMembershipId: objectIdSchema.nullable().optional(),
  })
  .strict()

const memberAccessSchema = z
  .object({
    action: z.enum(['restrict', 'unrestrict', 'block', 'unblock', 'remove']),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()

const departmentSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).optional(),
    leadMembershipId: objectIdSchema.optional(),
  })
  .strict()

const updateDepartmentSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).optional(),
    leadMembershipId: objectIdSchema.nullable().optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .strict()

const teamSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).optional(),
    departmentId: objectIdSchema.optional(),
    leadMembershipId: objectIdSchema.optional(),
  })
  .strict()

const updateTeamSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).optional(),
    departmentId: objectIdSchema.nullable().optional(),
    leadMembershipId: objectIdSchema.nullable().optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .strict()

const createProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(140),
    description: z.string().trim().max(4000).optional(),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    status: z.enum(['planned', 'active', 'on_hold', 'completed', 'archived']).optional(),
    managerMembershipId: objectIdSchema.optional(),
    participantMembershipIds: z.array(objectIdSchema).max(100).optional(),
  })
  .strict()

const orgSettingsSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    contactEmail: emailSchema.optional(),
    contactPhone: z.string().trim().max(32).optional(),
    website: z.string().trim().max(255).optional(),
    address: z.string().trim().max(250).optional(),
    settings: z
      .object({
        defaultTaskPriority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
        allowEmployeeComments: z.boolean().optional(),
        allowEmployeeAttachments: z.boolean().optional(),
        monthlyPerformanceReportsEnabled: z.boolean().optional(),
        timezone: z.string().trim().max(64).optional(),
        workingDays: z.array(z.number().int().min(0).max(6)).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()

const orgExportSchema = z
  .object({
    reportType: z.enum(['tasks', 'projects', 'courses']).default('tasks'),
    format: z.enum(['PDF', 'CSV', 'Excel', 'Word', 'TXT']).default('PDF'),
    from: z.string().optional(),
    to: z.string().optional(),
    employeeId: z.string().optional(), courseId: z.string().optional(), managerId: z.string().optional(),
    courseStatus: z.enum(['upcoming', 'active', 'completed']).optional(),
  })
  .strict()

const assignCourseManagerSchema = z.object({ managerMembershipId: objectIdSchema }).strict()

router.get(
  '/:organizationId/members',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }),
  asyncHandler(async (request, response) => {
    const result = await listOrganizationMembers(
      String(request.params.organizationId),
      request.auth!,
      request.query,
    )
    response.json(result)
  }),
)

router.patch(
  '/:organizationId/members/:membershipId',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(updateMemberSchema),
  asyncHandler(async (request, response) => {
    const updated = await updateOrganizationMember(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.membershipId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ member: updated })
  }),
)

router.post(
  '/:organizationId/members/:membershipId/access',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager'] }),
  validateBody(memberAccessSchema),
  asyncHandler(async (request, response) => {
    const result = await changeMemberAccess(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.membershipId),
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

router.get(
  '/:organizationId/departments',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }),
  asyncHandler(async (request, response) => {
    response.json({ items: await listDepartments(String(request.params.organizationId)) })
  }),
)

router.post(
  '/:organizationId/departments',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(departmentSchema),
  asyncHandler(async (request, response) => {
    const dept = await createDepartment(
      request.auth!,
      String(request.params.organizationId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ department: dept })
  }),
)

router.patch(
  '/:organizationId/departments/:departmentId',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(updateDepartmentSchema),
  asyncHandler(async (request, response) => {
    const dept = await updateDepartment(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.departmentId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ department: dept })
  }),
)

router.get(
  '/:organizationId/teams',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }),
  asyncHandler(async (request, response) => {
    response.json({ items: await listTeams(String(request.params.organizationId)) })
  }),
)

router.post(
  '/:organizationId/teams',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(teamSchema),
  asyncHandler(async (request, response) => {
    const team = await createTeam(
      request.auth!,
      String(request.params.organizationId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ team })
  }),
)

router.patch(
  '/:organizationId/teams/:teamId',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(updateTeamSchema),
  asyncHandler(async (request, response) => {
    const team = await updateTeam(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.teamId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.json({ team })
  }),
)

router.get(
  '/:organizationId/projects',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }),
  asyncHandler(async (request, response) => {
    response.json(
      await listOrganizationProjects(
        request.auth!,
        String(request.params.organizationId),
        request.query,
      ),
    )
  }),
)

router.post(
  '/:organizationId/projects',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager'] }),
  validateBody(createProjectSchema),
  asyncHandler(async (request, response) => {
    const project = await createProject(
      request.auth!,
      String(request.params.organizationId),
      request.body,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json({ project })
  }),
)

router.get(
  '/:organizationId/tasks',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }),
  asyncHandler(async (request, response) => {
    const orgObjectId = toObjectId(String(request.params.organizationId), 'organizationId')
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(request.query, {
      allowedSortFields: ['createdAt', 'deadline', 'priority', 'status'],
      defaultSortBy: 'createdAt',
    })
    const filter: Record<string, unknown> = {
      organizationId: orgObjectId,
      deletedAt: { $exists: false },
    }
    const membership = request.orgContext?.membership
    if (membership?.role === 'manager') {
      const [managedIds, memberProjectIds] = await Promise.all([
        ProjectModel.find({
          organizationId: orgObjectId,
          managerMembershipId: membership._id,
          deletedAt: { $exists: false },
        }).distinct('_id'),
        ProjectMemberModel.find({
          organizationId: orgObjectId,
          membershipId: membership._id,
          status: 'active',
        }).distinct('projectId'),
      ])
      filter.projectId = { $in: [...managedIds, ...memberProjectIds] }
    } else {
      const activeProjectIds = await ProjectModel.distinct('_id', {
        organizationId: orgObjectId,
        deletedAt: { $exists: false },
      })
      filter.projectId = { $in: activeProjectIds }
      if (membership?.role === 'employee') {
        filter.assigneeMembershipId = membership._id
      }
    }
    if (typeof request.query.status === 'string') {
      filter.status = request.query.status
    }
    const [items, total] = await Promise.all([
      TaskModel.find(filter)
        .sort({ [sortBy]: sortOrder })
        .skip(skip)
        .limit(limit)
        .lean(),
      TaskModel.countDocuments(filter),
    ])
    response.json({
      items: items.map((t) => ({
        id: t._id.toString(),
        organizationId: t.organizationId.toString(),
        projectId: t.projectId.toString(),
        title: t.title,
        status: t.status,
        priority: t.priority,
        deadline: t.deadline,
        assigneeMembershipId: t.assigneeMembershipId?.toString(),
        parentTaskId: t.parentTaskId?.toString(),
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      })),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    })
  }),
)

router.get(
  '/:organizationId/invitations',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  asyncHandler(async (request, response) => {
    response.json(
      await listOrganizationInvitations(
        String(request.params.organizationId),
        request.auth!,
        request.query,
      ),
    )
  }),
)

router.post(
  '/:organizationId/invitations',
  invitationRateLimiter,
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(inviteMemberSchema),
  asyncHandler(async (request, response) => {
    const invitation = await createInvitation(
      request.auth!,
      {
        organizationId: String(request.params.organizationId),
        ...request.body,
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
  '/:organizationId/course-requests',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  asyncHandler(async (request, response) => {
    response.json(await listOrganizationCourseRequests(String(request.params.organizationId), request.query))
  }),
)

router.post(
  '/:organizationId/course-requests/:requestId/assign-manager',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(assignCourseManagerSchema),
  asyncHandler(async (request, response) => {
    const courseRequest = await assignCourseRequestManager(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.requestId),
      request.body.managerMembershipId,
      { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') },
    )
    response.json({ request: courseRequest })
  }),
)

router.post(
  '/:organizationId/course-requests/:requestId/decline',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(z.object({ reason: z.string().trim().max(500).optional() }).strict()),
  asyncHandler(async (request, response) => {
    const courseRequest = await declineOrganizationCourseRequest(
      request.auth!,
      String(request.params.organizationId),
      String(request.params.requestId),
      request.body.reason,
      { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') },
    )
    response.json({ request: courseRequest })
  }),
)

router.post(
  '/:organizationId/invitations/:invitationId/resend',
  invitationRateLimiter,
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  asyncHandler(async (request, response) => {
    response.json(
      await resendInvitation(
        request.auth!,
        String(request.params.organizationId),
        String(request.params.invitationId),
        {
          requestId: request.requestId,
          ipAddress: request.ip,
          userAgent: request.get('user-agent'),
        },
      ),
    )
  }),
)

router.post(
  '/:organizationId/invitations/:invitationId/revoke',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  asyncHandler(async (request, response) => {
    response.json(
      await revokeInvitation(
        request.auth!,
        String(request.params.organizationId),
        String(request.params.invitationId),
        {
          requestId: request.requestId,
          ipAddress: request.ip,
          userAgent: request.get('user-agent'),
        },
      ),
    )
  }),
)

router.get(
  '/:organizationId/reports',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager'] }),
  asyncHandler(async (request, response) => {
    response.json(
      await getOrganizationAnalytics(String(request.params.organizationId), request.query),
    )
  }),
)

router.post(
  '/:organizationId/reports',
  exportRateLimiter,
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager'] }),
  validateBody(orgExportSchema),
  asyncHandler(async (request, response) => {
    const job = await createExportJob(
      request.auth!,
      {
        scope: 'organization',
        organizationId: String(request.params.organizationId),
        reportType: request.body.reportType,
        format: request.body.format,
        filters: { from: request.body.from, to: request.body.to, employeeId: request.body.employeeId, courseId: request.body.courseId, managerId: request.body.managerId, courseStatus: request.body.courseStatus },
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

router.get(
  '/:organizationId/settings',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  asyncHandler(async (request, response) => {
    response.json(await getOrganizationSettings(String(request.params.organizationId)))
  }),
)

router.patch(
  '/:organizationId/settings',
  requireOrganizationAccess({ allowedOrgRoles: ['admin'] }),
  validateBody(orgSettingsSchema),
  asyncHandler(async (request, response) => {
    response.json(
      await updateOrganizationSettings(
        request.auth!,
        String(request.params.organizationId),
        request.body,
        {
          requestId: request.requestId,
          ipAddress: request.ip,
          userAgent: request.get('user-agent'),
        },
      ),
    )
  }),
)

router.get(
  '/:organizationId/activity',
  requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager'] }),
  asyncHandler(async (request, response) => {
    response.json(
      await listOrganizationActivity(String(request.params.organizationId), request.query),
    )
  }),
)

export default router

