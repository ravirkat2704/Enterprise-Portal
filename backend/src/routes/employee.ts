import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/authenticate.js'
import { requireOrganizationAccess } from '../middleware/authorize.js'
import { csrfProtection } from '../middleware/csrf.js'
import { exportRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import { ActivityEventModel } from '../models/ActivityEvent.js'
import { ProjectModel } from '../models/Project.js'
import { ProjectMemberModel } from '../models/ProjectMember.js'
import { TaskModel } from '../models/Task.js'
import { UserModel } from '../models/User.js'
import { getEmployeeDashboardAnalytics } from '../services/analyticsService.js'
import { createExportJob } from '../services/exportService.js'
import { AppError, asyncHandler } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'

const router = Router()

router.use(csrfProtection)
router.use(requireAuth)
router.use(requireOrganizationAccess({ allowedOrgRoles: ['employee', 'manager', 'admin'] }))

const profileUpdateSchema = z
  .object({
    firstName: z.string().trim().min(1).max(60).optional(),
    lastName: z.string().trim().max(60).optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\d{10}$/, 'Phone number must be exactly 10 digits.')
      .or(z.literal(''))
      .optional(),
    avatarUrl: z
      .string()
      .trim()
      .max(150000)
      .refine(
        (val) => val === '' || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val),
        'Profile image must be a valid PNG, JPEG, or WEBP image.',
      )
      .optional(),
    alternateEmail: z.string().trim().toLowerCase().email().max(254).optional(),
    address: z.string().trim().max(250).optional(),
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
    postalCode: z.string().trim().max(24).optional(),
  })
  .strict()

const exportSchema = z
  .object({
    format: z.enum(['PDF', 'CSV', 'Excel', 'Word', 'TXT']).default('PDF'),
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .strict()

router.get(
  '/dashboard',
  asyncHandler(async (request, response) => {
    response.json(await getEmployeeDashboardAnalytics(request.auth!, request.query))
  }),
)

router.get(
  '/tasks',
  asyncHandler(async (request, response) => {
    const orgId = request.orgContext!.organization._id
    const membershipId = request.auth!.membership!._id
    const { page, limit, skip } = parsePagination(request.query, {
      allowedSortFields: ['createdAt', 'deadline', 'priority', 'status'],
      defaultSortBy: 'deadline',
    })

    const activeProjectIds = await ProjectModel.distinct('_id', {
      organizationId: orgId, deletedAt: { $exists: false },
    })
    const filter: Record<string, unknown> = {
      organizationId: orgId,
      assigneeMembershipId: membershipId,
      projectId: { $in: activeProjectIds },
      deletedAt: { $exists: false },
    }
    if (typeof request.query.status === 'string') {
      filter.status = request.query.status
    }

    const [tasks, total] = await Promise.all([
      TaskModel.find(filter).sort({ deadline: 1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      TaskModel.countDocuments(filter),
    ])

    response.json({
      items: tasks.map((t) => ({
        id: t._id.toString(),
        projectId: t.projectId.toString(),
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        deadline: t.deadline,
        parentTaskId: t.parentTaskId?.toString(),
        assigneeMembershipId: t.assigneeMembershipId?.toString(),
        reviewDecision: t.reviewDecision,
        reviewComment: t.reviewComment,
      })),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    })
  }),
)

router.get(
  '/projects',
  asyncHandler(async (request, response) => {
    const orgId = request.orgContext!.organization._id
    const membershipId = request.auth!.membership!._id

    const [memberProjectIds, taskProjectIds] = await Promise.all([
      ProjectMemberModel.distinct('projectId', { organizationId: orgId, membershipId }),
      TaskModel.distinct('projectId', {
        organizationId: orgId,
        assigneeMembershipId: membershipId,
        deletedAt: { $exists: false },
      }),
    ])

    const projects = await ProjectModel.find({
      organizationId: orgId,
      _id: { $in: [...memberProjectIds, ...taskProjectIds] },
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
  '/reports',
  asyncHandler(async (request, response) => {
    response.json(await getEmployeeDashboardAnalytics(request.auth!, request.query))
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
        reportType: 'tasks',
        format: request.body.format,
        filters: { from: request.body.from, to: request.body.to },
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
    const events = await ActivityEventModel.find({
      organizationId: request.orgContext!.organization._id,
      actorUserId: request.auth!.userId,
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()

    response.json({
      items: events.map((e) => ({
        id: e._id.toString(),
        action: e.action,
        summary: e.summary,
        createdAt: e.createdAt,
      })),
    })
  }),
)

router.get(
  '/profile',
  asyncHandler(async (request, response) => {
    const user = await UserModel.findById(request.auth!.userId).lean()
    if (!user) throw new AppError(404, 'Profile not found.', 'NOT_FOUND')
    response.json({
      profile: {
        id: user._id.toString(),
        fullName: user.fullName,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        avatarUrl: user.avatarUrl,
        alternateEmail: user.alternateEmail,
        address: user.address,
        city: user.city,
        state: user.state,
        postalCode: user.postalCode,
        role: request.auth!.role,
        designation: request.auth!.membership?.designation,
        organizationId: request.auth!.organizationId,
      },
    })
  }),
)

router.patch(
  '/profile',
  validateBody(profileUpdateSchema),
  asyncHandler(async (request, response) => {
    const user = await UserModel.findById(request.auth!.userId)
    if (!user) throw new AppError(404, 'Profile not found.', 'NOT_FOUND')

    const { firstName, lastName, phone, avatarUrl, alternateEmail, address, city, state, postalCode } =
      request.body
    if (firstName !== undefined) user.firstName = firstName
    if (lastName !== undefined) user.lastName = lastName
    if (firstName !== undefined || lastName !== undefined) {
      user.fullName = `${user.firstName} ${user.lastName}`.trim()
    }
    if (phone !== undefined) user.phone = phone || undefined
    if (avatarUrl !== undefined) user.avatarUrl = avatarUrl || undefined
    if (alternateEmail !== undefined) user.alternateEmail = alternateEmail
    if (address !== undefined) user.address = address
    if (city !== undefined) user.city = city
    if (state !== undefined) user.state = state
    if (postalCode !== undefined) user.postalCode = postalCode
    await user.save()

    response.json({
      profile: {
        id: user._id.toString(),
        fullName: user.fullName,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        avatarUrl: user.avatarUrl,
        alternateEmail: user.alternateEmail,
        address: user.address,
        city: user.city,
        state: user.state,
        postalCode: user.postalCode,
      },
    })
  }),
)

export default router

