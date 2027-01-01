import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/authenticate.js'
import { requireOrganizationAccess } from '../middleware/authorize.js'
import { csrfProtection } from '../middleware/csrf.js'
import { exportRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import { ActivityEventModel } from '../models/ActivityEvent.js'
import { MembershipModel } from '../models/Membership.js'
import { ProjectModel } from '../models/Project.js'
import { TaskModel } from '../models/Task.js'
import { getManagerDashboardAnalytics } from '../services/analyticsService.js'
import { createExportJob } from '../services/exportService.js'
import { decideCourseRequest, listManagerCourseRequests } from '../services/courseService.js'
import { changeMemberAccess } from '../services/organizationService.js'
import { asyncHandler } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'

const router = Router()

router.use(csrfProtection)
router.use(requireAuth)
router.use(requireOrganizationAccess({ allowedOrgRoles: ['manager', 'admin'] }))

const restrictSchema = z
  .object({
    action: z.enum(['restrict', 'unrestrict']),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()

const exportSchema = z
  .object({
    reportType: z.enum(['tasks', 'projects', 'courses']).default('tasks'),
    format: z.enum(['PDF', 'CSV', 'Excel', 'Word', 'TXT']).default('PDF'),
    from: z.string().optional(),
    to: z.string().optional(),
    employeeId: z.string().optional(), courseId: z.string().optional(), managerId: z.string().optional(),
    courseStatus: z.enum(['upcoming', 'active', 'completed']).optional(),
  })
  .strict()

const courseDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  reason: z.string().trim().max(500).optional(),
}).strict()

router.get(
  '/dashboard',
  asyncHandler(async (request, response) => {
    response.json(await getManagerDashboardAnalytics(request.auth!, request.query))
  }),
)

router.get(
  '/team',
  asyncHandler(async (request, response) => {
    const members = await MembershipModel.find({
      organizationId: request.orgContext!.organization._id,
      managerMembershipId: request.auth!.membership!._id,
      status: { $ne: 'removed' },
    })
      .populate<{ userId: { fullName: string; email: string; phone?: string; avatarUrl?: string } }>(
        'userId',
        'fullName email phone avatarUrl',
      )
      .lean()

    response.json({
      items: members.map((m) => ({
        membershipId: m._id.toString(),
        fullName: m.userId?.fullName ?? '',
        email: m.userId?.email ?? '',
        phone: m.userId?.phone,
        avatarUrl: m.userId?.avatarUrl,
        role: m.role,
        designation: m.designation,
        status: m.status,
        restrictionReason: m.restrictionReason,
      })),
    })
  }),
)

router.get('/course-requests', requireOrganizationAccess({ allowedOrgRoles: ['manager'] }), asyncHandler(async (request, response) => {
  response.json(await listManagerCourseRequests(request.auth!))
}))

router.post(
  '/course-requests/:requestId/decision',
  requireOrganizationAccess({ allowedOrgRoles: ['manager'] }),
  validateBody(courseDecisionSchema),
  asyncHandler(async (request, response) => {
    const courseRequest = await decideCourseRequest(
      request.auth!,
      String(request.params.requestId),
      request.body.decision,
      request.body.reason,
      { requestId: request.requestId, ipAddress: request.ip, userAgent: request.get('user-agent') },
    )
    response.json({ request: courseRequest })
  }),
)

router.post(
  '/team/:membershipId/access',
  validateBody(restrictSchema),
  asyncHandler(async (request, response) => {
    const result = await changeMemberAccess(
      request.auth!,
      request.orgContext!.organization._id.toString(),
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
  '/projects',
  asyncHandler(async (request, response) => {
    const projects = await ProjectModel.find({
      organizationId: request.orgContext!.organization._id,
      managerMembershipId: request.auth!.membership!._id,
      deletedAt: { $exists: false },
    })
      .sort({ createdAt: -1 })
      .lean()

    response.json({
      items: projects.map((p) => ({
        id: p._id.toString(),
        name: p.name,
        description: p.description,
        priority: p.priority,
        status: p.status,
        startDate: p.startDate,
        endDate: p.endDate,
      })),
    })
  }),
)

router.get(
  '/tasks',
  asyncHandler(async (request, response) => {
    const orgId = request.orgContext!.organization._id
    const managedProjects = await ProjectModel.distinct('_id', {
      organizationId: orgId,
      managerMembershipId: request.auth!.membership!._id,
      deletedAt: { $exists: false },
    })
    const { page, limit, skip } = parsePagination(request.query, {
      allowedSortFields: ['createdAt', 'deadline', 'priority', 'status'],
      defaultSortBy: 'createdAt',
    })
    const filter: Record<string, unknown> = {
      organizationId: orgId,
      projectId: { $in: managedProjects },
      deletedAt: { $exists: false },
    }
    if (typeof request.query.status === 'string') {
      filter.status = request.query.status
    }
    const [tasks, total] = await Promise.all([
      TaskModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      TaskModel.countDocuments(filter),
    ])

    response.json({
      items: tasks.map((t) => ({
        id: t._id.toString(),
        projectId: t.projectId.toString(),
        title: t.title,
        status: t.status,
        priority: t.priority,
        deadline: t.deadline,
        parentTaskId: t.parentTaskId?.toString(),
        assigneeMembershipId: t.assigneeMembershipId?.toString(),
      })),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    })
  }),
)

router.get(
  '/reports',
  asyncHandler(async (request, response) => {
    response.json(await getManagerDashboardAnalytics(request.auth!, request.query))
  }),
)

router.post(
  '/reports',
  exportRateLimiter,
  validateBody(exportSchema),
  asyncHandler(async (request, response) => {
    const job = await createExportJob(
      request.auth!,
      {
        scope: 'organization',
        organizationId: request.orgContext!.organization._id.toString(),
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
  '/activity',
  asyncHandler(async (request, response) => {
    const orgId = request.orgContext!.organization._id
    const managerMembershipId = request.auth!.membership!._id
    const [directReportIds, managedProjectIds] = await Promise.all([
      MembershipModel.distinct('_id', {
        organizationId: orgId,
        managerMembershipId,
        status: { $ne: 'removed' },
      }),
      ProjectModel.distinct('_id', {
        organizationId: orgId,
        managerMembershipId,
        deletedAt: { $exists: false },
      }),
    ])
    const managedTaskIds = managedProjectIds.length
      ? await TaskModel.distinct('_id', {
          organizationId: orgId,
          projectId: { $in: managedProjectIds },
          deletedAt: { $exists: false },
        })
      : []
    const events = await ActivityEventModel.find({
      organizationId: orgId,
      $or: [
        { actorMembershipId: { $in: [managerMembershipId, ...directReportIds] } },
        { entityType: 'project', entityId: { $in: managedProjectIds.map((id) => id.toString()) } },
        { entityType: 'task', entityId: { $in: managedTaskIds.map((id) => id.toString()) } },
      ],
    })
      .populate<{ actorMembershipId: { role?: string } | null }>('actorMembershipId', 'role')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()
    const visible = events.filter((e) => e.actorMembershipId?.role !== 'admin')
    response.json({
      items: visible.map((e) => ({
        id: e._id.toString(),
        action: e.action,
        summary: e.summary,
        actorName: e.actorName,
        actorRole: e.actorMembershipId?.role,
        createdAt: e.createdAt,
      })),
    })
  }),
)

export default router

