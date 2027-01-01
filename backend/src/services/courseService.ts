import { COURSE_DEFINITIONS, CourseModel, type CourseDomain } from '../models/Course.js'
import { courseEndDate, courseProgress, courseToday } from '../utils/courseDates.js'
import { CourseRequestModel, type CourseRequestDocument, type CourseRequestStatus } from '../models/CourseRequest.js'
import { MembershipModel } from '../models/Membership.js'
import { OrganizationModel } from '../models/Organization.js'
import { UserModel } from '../models/User.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { toObjectId } from '../utils/validation.js'
import {
  createNotification,
  emitPlatformEvent,
  emitUserEvent,
  emitWorkspaceEvent,
  recordActivityEvent,
  recordAuditLog,
} from './auditService.js'

const ACTIVE_REQUEST_STATUSES: CourseRequestStatus[] = ['pending_routing', 'pending_manager']

function emitCourseRequestUpdate(request: CourseRequestDocument): void {
  const payload = {
    id: request._id.toString(),
    organizationId: request.organizationId?.toString(),
    employeeUserId: request.employeeUserId.toString(),
    status: request.status,
    updatedAt: request.updatedAt,
  }
  if (request.organizationId) {
    emitWorkspaceEvent(request.organizationId.toString(), undefined, 'course_request:updated', payload)
  } else {
    emitPlatformEvent('course_request:updated', payload)
  }
  emitUserEvent(request.employeeUserId.toString(), 'course_request:updated', payload)
}

export async function ensureDefaultCourses(): Promise<void> {
  await Promise.all(
    COURSE_DEFINITIONS.map((course) =>
      CourseModel.updateOne(
        { code: course.code },
        { $setOnInsert: { ...course, priceAmount: null, currency: 'INR', isActive: true } },
        { upsert: true },
      ),
    ),
  )
}

export async function listCourses(includeInactive = false) {
  await ensureDefaultCourses()
  const courses = await CourseModel.find(includeInactive ? {} : { isActive: true, priceAmount: { $ne: null } }).sort({ sortOrder: 1 }).lean()
  return courses.map((course) => ({
    id: course._id.toString(),
    code: course.code,
    name: course.name,
    description: course.description,
    priceAmount: course.priceAmount,
    currency: course.currency,
    isActive: course.isActive,
    sortOrder: course.sortOrder,
  }))
}

export async function createCourse(
  actor: AuthContext,
  input: { name: string; description?: string; priceAmount: number },
) {
  const code = input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 120)
  if (!code) throw new AppError(400, 'Enter a course name containing letters or numbers.', 'INVALID_COURSE_NAME')
  if (await CourseModel.exists({ code })) throw new AppError(409, 'A course with this name already exists.', 'COURSE_EXISTS')
  const lastCourse = await CourseModel.findOne().sort({ sortOrder: -1 }).select('sortOrder').lean()
  let course
  try {
    course = await CourseModel.create({
      code,
      name: input.name.trim(),
      description: input.description?.trim(),
      priceAmount: input.priceAmount,
      currency: 'INR',
      isActive: true,
      sortOrder: (lastCourse?.sortOrder ?? 0) + 1,
    })
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'A course with this name already exists.', 'COURSE_EXISTS')
    }
    throw error
  }

  await recordAuditLog({
    scope: 'platform', actorUserId: actor.userId, actorEmail: actor.email, actorRole: actor.role,
    action: 'course.created', targetType: 'course', targetId: course._id.toString(),
    metadata: { code: course.code, name: course.name, priceAmount: course.priceAmount },
  })
  return {
    id: course._id.toString(), code: course.code, name: course.name, description: course.description,
    priceAmount: course.priceAmount, currency: course.currency, isActive: course.isActive, sortOrder: course.sortOrder,
  }
}

export async function updateCourse(
  actor: AuthContext,
  courseId: string,
  input: { priceAmount?: number; isActive?: boolean; description?: string },
) {
  const current = await CourseModel.findById(toObjectId(courseId, 'courseId'))
  if (!current) throw new AppError(404, 'Course not found.', 'COURSE_NOT_FOUND')
  if (input.isActive === true && input.priceAmount === undefined && current.priceAmount === null) {
    throw new AppError(400, 'Set a course price before publishing it.', 'COURSE_PRICE_REQUIRED')
  }
  const course = await CourseModel.findByIdAndUpdate(toObjectId(courseId, 'courseId'), { $set: input }, { new: true, runValidators: true })
  if (!course) throw new AppError(404, 'Course not found.', 'COURSE_NOT_FOUND')
  await recordAuditLog({
    scope: 'platform', actorUserId: actor.userId, actorEmail: actor.email, actorRole: actor.role,
    action: 'course.updated', targetType: 'course', targetId: course._id.toString(),
    metadata: { priceAmount: course.priceAmount, isActive: course.isActive },
  })
  return {
    id: course._id.toString(),
    code: course.code,
    name: course.name,
    description: course.description,
    priceAmount: course.priceAmount,
    currency: course.currency,
    isActive: course.isActive,
    sortOrder: course.sortOrder,
  }
}

async function serializeRequests(requests: CourseRequestDocument[]) {
  const courseIds = [...new Set(requests.map((request) => request.courseId.toString()))]
  const userIds = [...new Set(requests.map((request) => request.employeeUserId.toString()))]
  const orgIds = [...new Set(requests.flatMap((request) => request.organizationId ? [request.organizationId.toString()] : []))]
  const managerIds = [...new Set(requests.flatMap((request) => request.assignedManagerMembershipId ? [request.assignedManagerMembershipId.toString()] : []))]
  const [courses, users, organizations, managers] = await Promise.all([
    CourseModel.find({ _id: { $in: courseIds } }).lean(),
    UserModel.find({ _id: { $in: userIds } }).select('fullName email createdAt').lean(),
    OrganizationModel.find({ _id: { $in: orgIds } }).select('name settings.timezone').lean(),
    MembershipModel.find({ _id: { $in: managerIds } }).populate<{ userId: { fullName: string } }>('userId', 'fullName').lean(),
  ])
  const courseById = new Map(courses.map((course) => [course._id.toString(), course]))
  const userById = new Map(users.map((user) => [user._id.toString(), user]))
  const orgById = new Map(organizations.map((organization) => [organization._id.toString(), organization]))
  const managerById = new Map(managers.map((manager) => [manager._id.toString(), manager]))

  const updates = []
  for (const request of requests) {
    if (request.status !== 'approved') continue
    const employee = userById.get(request.employeeUserId.toString())
    const organization = request.organizationId ? orgById.get(request.organizationId.toString()) : undefined
    if (!employee?.createdAt) continue
    const timezone = organization?.settings?.timezone
    const registrationDate = courseToday(timezone, employee.createdAt)
    const autoApprovedDate = request.decidedAt ? courseToday(timezone, request.decidedAt) : undefined
    const hasConfirmedStart = Boolean(request.courseStartDate &&
      (!request.courseDateSource || (request.courseDateSource === 'confirmed' && request.courseStartDate !== autoApprovedDate)))
    if (hasConfirmedStart) {
      if (!request.courseEndDate && request.courseStartDate) {
        const end = courseEndDate(request.courseStartDate, request.durationMonths || 1)
        updates.push({ updateOne: { filter: { _id: request._id, courseDateSource: request.courseDateSource ?? { $exists: false } },
          update: { $set: { courseEndDate: end, courseDateSource: 'confirmed' as const } } } })
        request.courseEndDate = end
        request.courseDateSource = 'confirmed'
      }
      continue
    }
    const needsRegistrationDate = !request.courseStartDate || !request.courseEndDate ||
      request.courseDateSource === 'login_estimate' ||
      (request.courseDateSource === 'confirmed' && request.courseStartDate === autoApprovedDate)
    if (!needsRegistrationDate) continue
    const start = registrationDate
    const end = courseEndDate(start, request.durationMonths || 1)
    updates.push({ updateOne: { filter: { _id: request._id, courseDateSource: request.courseDateSource ?? { $exists: false } },
      update: { $set: { courseStartDate: start, courseEndDate: end, courseDateSource: 'registration' as const } } } })
    request.courseStartDate = start
    request.courseEndDate = end
    request.courseDateSource = 'registration'
  }
  if (updates.length) await CourseRequestModel.bulkWrite(updates)

  return requests.map((request) => {
    const course = courseById.get(request.courseId.toString())
    const employee = userById.get(request.employeeUserId.toString())
    const organization = request.organizationId ? orgById.get(request.organizationId.toString()) : undefined
    const manager = request.assignedManagerMembershipId
      ? managerById.get(request.assignedManagerMembershipId.toString())
      : undefined
    const today = courseToday(organization?.settings?.timezone)
    const dates = request.courseStartDate && request.courseEndDate ? {
      startDate: request.courseStartDate,
      endDate: request.courseEndDate,
      source: request.courseDateSource,
      ...courseProgress(request.courseStartDate, request.courseEndDate, today),
    } : null
    return {
      id: request._id.toString(),
      status: request.status,
      course: course ? {
        id: course._id.toString(),
        code: course.code,
        name: course.name,
        priceAmount: course.priceAmount,
        currency: course.currency,
      } : null,
      employee: {
        userId: request.employeeUserId.toString(),
        membershipId: request.employeeMembershipId?.toString(),
        fullName: employee?.fullName ?? '',
        email: employee?.email ?? '',
      },
      organization: organization ? {
        id: request.organizationId!.toString(),
        name: organization.name,
      } : null,
      manager: manager ? {
        membershipId: manager._id.toString(),
        fullName: manager.userId?.fullName ?? '',
      } : null,
      managerIsAssignable: Boolean(
        manager && manager.role === 'manager' && manager.status === 'active' && course &&
        request.organizationId && manager.organizationId.toString() === request.organizationId.toString() &&
        manager.courseDomains?.includes(course.code),
      ),
      priceAmountAtRequest: request.priceAmountAtRequest,
      durationMonths: request.durationMonths ?? 1,
      registrationDate: employee?.createdAt ? courseToday(organization?.settings?.timezone, employee.createdAt) : null,
      dates,
      today,
      currency: request.currency,
      requestedAt: request.requestedAt,
      assignedAt: request.assignedAt,
      decidedAt: request.decidedAt,
      decisionReason: request.decisionReason,
    }
  })
}

export async function submitCourseRequest(actor: AuthContext, courseId: string, durationMonths: 1 | 2 | 3 | 4 | 5 | 6) {
  if (actor.role !== 'employee' || actor.isSuperadmin) {
    throw new AppError(403, 'Only employees can request a course.', 'EMPLOYEE_REQUIRED')
  }
  const course = await CourseModel.findOne({ _id: toObjectId(courseId, 'courseId'), isActive: true })
  if (!course) throw new AppError(404, 'Course not found or unavailable.', 'COURSE_NOT_FOUND')
  if (course.priceAmount === null) throw new AppError(409, 'This course is not published yet.', 'COURSE_PRICE_REQUIRED')

  const existing = await CourseRequestModel.findOne({
    employeeUserId: toObjectId(actor.userId, 'userId'),
    status: { $in: ACTIVE_REQUEST_STATUSES },
  })
  if (existing) throw new AppError(409, 'You already have a course request awaiting a decision.', 'ACTIVE_COURSE_REQUEST_EXISTS')

  const approved = await CourseRequestModel.find({ employeeUserId: toObjectId(actor.userId, 'userId'), status: 'approved' })
  const assignments = await serializeRequests(approved)
  if (assignments.some((assignment) => !assignment.dates || assignment.dates.status !== 'completed')) {
    throw new AppError(409, 'You already have an active course assignment.', 'ACTIVE_COURSE_EXISTS')
  }

  // Older approved requests may still hold the unique pending-request slot.
  await CourseRequestModel.updateMany(
    { employeeUserId: toObjectId(actor.userId, 'userId'), status: 'approved' },
    { $unset: { activeEmployeeUserId: 1 } },
  )

  let request
  try {
    request = await CourseRequestModel.create({
      courseId: course._id,
      employeeUserId: toObjectId(actor.userId, 'userId'),
      activeEmployeeUserId: toObjectId(actor.userId, 'userId'),
      organizationId: actor.organizationId ? toObjectId(actor.organizationId, 'organizationId') : undefined,
      employeeMembershipId: actor.membership?._id,
      status: 'pending_routing',
      priceAmountAtRequest: course.priceAmount,
      durationMonths,
      currency: course.currency,
    })
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      throw new AppError(409, 'You already have a course request awaiting a decision.', 'ACTIVE_COURSE_REQUEST_EXISTS')
    }
    throw error
  }

  emitCourseRequestUpdate(request)

  await recordAuditLog({
    scope: actor.organizationId ? 'organization' : 'platform',
    organizationId: actor.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'course.requested',
    targetType: 'course_request',
    targetId: request._id.toString(),
    metadata: { courseId: course._id.toString(), courseCode: course.code },
  })

  if (actor.organizationId) {
    await recordActivityEvent({
      scope: 'organization',
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorMembershipId: actor.membership?._id,
      actorName: actor.fullName,
      action: 'course.requested',
      entityType: 'course_request',
      entityId: request._id.toString(),
      summary: `${actor.fullName} requested ${course.name}`,
    })
    const admins = await MembershipModel.find({ organizationId: actor.organizationId, role: 'admin', status: 'active' }).select('userId').lean()
    await Promise.all(admins.map((admin) => createNotification({
      organizationId: actor.organizationId,
      recipientUserId: admin.userId,
      recipientMembershipId: admin._id,
      type: 'course.requested',
      title: 'New course request',
      message: `${actor.fullName} requested ${course.name}. Assign a manager with a matching course domain.`,
      entityType: 'course_request',
      entityId: request._id.toString(),
    })))
  } else {
    const superadmins = await UserModel.find({ isSuperadmin: true, accountStatus: 'active' }).select('_id').lean()
    await Promise.all(superadmins.map((superadmin) => createNotification({
      recipientUserId: superadmin._id,
      type: 'course.requested',
      title: 'Unrouted course request',
      message: `${actor.fullName} requested ${course.name}. Route the employee to an organization.`,
      entityType: 'course_request',
      entityId: request._id.toString(),
    })))
  }
  return (await serializeRequests([request]))[0]
}

export async function listEmployeeCourseRequests(actor: AuthContext) {
  const organization = actor.organizationId
    ? await OrganizationModel.findById(actor.organizationId).select('settings.timezone').lean()
    : null
  const employee = await UserModel.findById(actor.userId).select('createdAt').lean()
  const registrationDate = employee?.createdAt ? courseToday(organization?.settings?.timezone, employee.createdAt) : null
  const requests = await CourseRequestModel.find({ employeeUserId: toObjectId(actor.userId, 'userId') })
    .sort({ createdAt: -1 })
  return { items: await serializeRequests(requests), today: courseToday(organization?.settings?.timezone), registrationDate }
}

export async function courseReportRows(
  actor: AuthContext,
  scope: 'platform' | 'organization',
  organizationId: string | undefined,
  filters: { from?: string; to?: string; employeeId?: string; courseId?: string; organizationId?: string; managerId?: string; courseStatus?: string },
) {
  const query: Record<string, unknown> = { status: 'approved' }
  if (scope === 'organization') query.organizationId = toObjectId(organizationId ?? '', 'organizationId')
  else if (filters.organizationId) query.organizationId = toObjectId(filters.organizationId, 'organizationId')
  if (actor.membership?.role === 'manager' && !actor.isSuperadmin) query.assignedManagerMembershipId = actor.membership._id
  if (filters.employeeId) query.employeeUserId = toObjectId(filters.employeeId, 'employeeId')
  if (filters.courseId) query.courseId = toObjectId(filters.courseId, 'courseId')
  if (filters.managerId && actor.membership?.role !== 'manager') query.assignedManagerMembershipId = toObjectId(filters.managerId, 'managerId')
  const requests = await CourseRequestModel.find(query).sort({ decidedAt: -1 }).limit(10001)
  if (requests.length > 10000) throw new AppError(413, 'Narrow the course report scope.', 'REPORT_TOO_LARGE')
  const rows = await serializeRequests(requests)
  return rows.filter((row) => (!filters.courseStatus || row.dates?.status === filters.courseStatus) &&
    (!filters.from || (row.dates && row.dates.endDate >= filters.from)) &&
    (!filters.to || (row.dates && row.dates.startDate <= filters.to)))
}

export async function listPlatformCourseRequests(query: Record<string, unknown>) {
  const { page, limit, skip } = parsePagination(query, { allowedSortFields: ['createdAt'], defaultSortBy: 'createdAt' })
  const filter: Record<string, unknown> = {}
  if (typeof query.status === 'string' && ['pending_routing', 'pending_manager', 'approved', 'rejected'].includes(query.status)) {
    filter.status = query.status
  }
  const [requests, total] = await Promise.all([
    CourseRequestModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    CourseRequestModel.countDocuments(filter),
  ])
  return {
    items: await serializeRequests(requests),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function routeCourseRequestToOrganization(
  actor: AuthContext,
  requestId: string,
  organizationId: string,
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const request = await CourseRequestModel.findById(toObjectId(requestId, 'requestId'))
  if (!request) throw new AppError(404, 'Course request not found.', 'NOT_FOUND')
  if (request.status !== 'pending_routing') {
    throw new AppError(409, 'Only pending course requests can be routed.', 'INVALID_STATUS')
  }
  const organization = await OrganizationModel.findOne({
    _id: toObjectId(organizationId, 'organizationId'),
    status: 'active',
  })
  if (!organization) throw new AppError(404, 'Active organization not found.', 'ORGANIZATION_NOT_FOUND')
  if (request.organizationId) throw new AppError(409, 'This course request has already been routed.', 'ALREADY_ROUTED')

  const user = await UserModel.findById(request.employeeUserId)
  if (!user || user.isSuperadmin || user.accountStatus !== 'active' || user.deletedAt) {
    throw new AppError(409, 'This employee account cannot be routed.', 'INVALID_EMPLOYEE')
  }

  const memberships = await MembershipModel.find({ userId: user._id })
  const existingInOrganization = memberships.find((membership) => membership.organizationId.toString() === organization._id.toString())
  if (memberships.some((membership) => membership.status !== 'removed' && membership.organizationId.toString() !== organization._id.toString())) {
    throw new AppError(409, 'This employee already belongs to another organization.', 'EMPLOYEE_ORGANIZATION_CONFLICT')
  }

  let membership = existingInOrganization
  if (membership) {
    if (membership.role !== 'employee') throw new AppError(409, 'Only employee accounts can be routed to a course request.', 'INVALID_EMPLOYEE_ROLE')
    if (membership.status === 'removed') {
      membership.status = 'active'
      membership.joinedAt = new Date()
      await membership.save()
    } else if (membership.status !== 'active') {
      throw new AppError(409, 'This employee has restricted organization access and cannot receive course requests.', 'MEMBERSHIP_RESTRICTED')
    }
  } else {
    membership = await MembershipModel.create({
      organizationId: organization._id,
      userId: user._id,
      role: 'employee',
      status: 'active',
    })
  }

  request.organizationId = organization._id
  request.employeeMembershipId = membership._id
  request.routedAt = new Date()
  await request.save()
  emitCourseRequestUpdate(request)

  await recordAuditLog({
    scope: 'platform',
    organizationId: organization._id,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'course.request_routed',
    targetType: 'course_request',
    targetId: request._id.toString(),
    metadata: { organizationId: organization._id.toString(), employeeUserId: user._id.toString() },
    ...meta,
  })
  await recordActivityEvent({
    scope: 'organization',
    organizationId: organization._id,
    actorUserId: actor.userId,
    actorName: actor.fullName,
    action: 'course.request_routed',
    entityType: 'course_request',
    entityId: request._id.toString(),
    summary: `Course request for ${user.fullName} was routed to ${organization.name}`,
  })

  const admins = await MembershipModel.find({ organizationId: organization._id, role: 'admin', status: 'active' }).select('userId').lean()
  const course = await CourseModel.findById(request.courseId).select('name').lean()
  await Promise.all(admins.map((admin) => createNotification({
    organizationId: organization._id,
    recipientUserId: admin.userId,
    recipientMembershipId: admin._id,
    type: 'course.request_routed',
    title: 'New course request',
    message: `${user.fullName} requested ${course?.name ?? 'a course'}. Assign a matching manager.`,
    entityType: 'course_request',
    entityId: request._id.toString(),
  })))
  return (await serializeRequests([request]))[0]
}

export async function declinePlatformCourseRequest(
  actor: AuthContext,
  requestId: string,
  reason?: string,
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const request = await CourseRequestModel.findById(toObjectId(requestId, 'requestId'))
  if (!request) throw new AppError(404, 'Course request not found.', 'NOT_FOUND')
  if (request.status !== 'pending_routing' && request.status !== 'pending_manager') {
    throw new AppError(409, 'Only pending course requests can be declined.', 'INVALID_STATUS')
  }

  const course = await CourseModel.findById(request.courseId).select('name').lean()
  const decisionReason = reason?.trim() || undefined
  request.status = 'rejected'
  request.activeEmployeeUserId = undefined
  request.decidedAt = new Date()
  request.decisionReason = decisionReason
  await request.save()
  emitCourseRequestUpdate(request)

  await createNotification({
    ...(request.organizationId ? { organizationId: request.organizationId } : {}),
    recipientUserId: request.employeeUserId,
    ...(request.employeeMembershipId ? { recipientMembershipId: request.employeeMembershipId } : {}),
    type: 'course.rejected',
    title: 'Course request declined',
    message: decisionReason || `Your ${course?.name ?? 'course'} request was declined by the platform administrator.`,
    entityType: 'course_request',
    entityId: request._id.toString(),
  })
  await recordAuditLog({
    scope: 'platform',
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'course.request_rejected',
    targetType: 'course_request',
    targetId: request._id.toString(),
    reason: decisionReason,
    metadata: {
      employeeUserId: request.employeeUserId.toString(),
      organizationId: request.organizationId?.toString(),
    },
    ...meta,
  })
  await recordActivityEvent({
    scope: 'platform',
    actorUserId: actor.userId,
    actorName: actor.fullName,
    action: 'course.request_rejected',
    entityType: 'course_request',
    entityId: request._id.toString(),
    summary: `${actor.fullName} declined a ${course?.name ?? 'course'} request for ${request.employeeUserId.toString()}`,
    ...(request.organizationId ? { organizationId: request.organizationId } : {}),
  })
  return (await serializeRequests([request]))[0]
}

export async function listOrganizationCourseRequests(organizationId: string, query: Record<string, unknown>) {
  const orgId = toObjectId(organizationId, 'organizationId')
  const { page, limit, skip } = parsePagination(query, { allowedSortFields: ['createdAt'], defaultSortBy: 'createdAt' })
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (typeof query.status === 'string' && ['pending_routing', 'pending_manager', 'approved', 'rejected'].includes(query.status)) {
    filter.status = query.status
  }
  const [requests, total] = await Promise.all([
    CourseRequestModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    CourseRequestModel.countDocuments(filter),
  ])
  return { items: await serializeRequests(requests), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } }
}

export async function assignCourseRequestManager(
  actor: AuthContext,
  organizationId: string,
  requestId: string,
  managerMembershipId: string,
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  if (actor.membership?.role !== 'admin') throw new AppError(403, 'Only organization admins can assign a course manager.', 'FORBIDDEN')
  const orgId = toObjectId(organizationId, 'organizationId')
  const request = await CourseRequestModel.findOne({ _id: toObjectId(requestId, 'requestId'), organizationId: orgId })
  if (!request) throw new AppError(404, 'Course request not found in this organization.', 'NOT_FOUND')
  if (!['pending_routing', 'pending_manager'].includes(request.status)) {
    throw new AppError(409, 'This request is not awaiting manager assignment.', 'INVALID_STATUS')
  }
  const isReassignment = request.status === 'pending_manager'
  const course = await CourseModel.findById(request.courseId)
  if (!course) throw new AppError(404, 'Course not found.', 'COURSE_NOT_FOUND')
  if (isReassignment) {
    const current = request.assignedManagerMembershipId
      ? await MembershipModel.findById(request.assignedManagerMembershipId)
      : null
    const assignmentIsValid = Boolean(
      current && current.organizationId.toString() === orgId.toString() && current.role === 'manager' &&
      current.status === 'active' && current.courseDomains.includes(course.code),
    )
    if (assignmentIsValid) {
      throw new AppError(409, 'The current manager still matches this course. Reassignment is not needed.', 'MANAGER_ASSIGNMENT_VALID')
    }
  }
  const manager = await MembershipModel.findOne({
    _id: toObjectId(managerMembershipId, 'managerMembershipId'),
    organizationId: orgId,
    role: 'manager',
    status: 'active',
    courseDomains: course.code as CourseDomain,
  })
  if (!manager) throw new AppError(400, 'Choose an active manager in this organization with a matching course domain.', 'DOMAIN_MANAGER_REQUIRED')

  request.assignedManagerMembershipId = manager._id
  request.status = 'pending_manager'
  request.assignedAt = new Date()
  await request.save()
  emitCourseRequestUpdate(request)
  await MembershipModel.updateOne(
    { _id: request.employeeMembershipId, organizationId: orgId, userId: request.employeeUserId, role: 'employee' },
    { $set: { managerMembershipId: manager._id } },
  )
  await createNotification({
    organizationId: orgId,
    recipientUserId: manager.userId,
    recipientMembershipId: manager._id,
    type: isReassignment ? 'course.request_reassigned' : 'course.request_assigned',
    title: isReassignment ? 'Course request reassigned' : 'Course request assigned',
    message: `${isReassignment ? 'A reassigned' : 'A'} ${course.name} request is ready for your review.`,
    entityType: 'course_request',
    entityId: request._id.toString(),
  })
  await recordAuditLog({
    scope: 'organization', organizationId: orgId, actorUserId: actor.userId, actorEmail: actor.email,
    actorRole: actor.role, action: isReassignment ? 'course.request_manager_reassigned' : 'course.request_manager_assigned', targetType: 'course_request',
    targetId: request._id.toString(), metadata: { managerMembershipId: manager._id.toString() }, ...meta,
  })
  await recordActivityEvent({
    scope: 'organization', organizationId: orgId, actorUserId: actor.userId,
    actorMembershipId: actor.membership._id, actorName: actor.fullName,
    action: isReassignment ? 'course.request_manager_reassigned' : 'course.request_manager_assigned', entityType: 'course_request', entityId: request._id.toString(),
    summary: `${actor.fullName} ${isReassignment ? 'reassigned' : 'assigned'} a ${course.name} request to a matching manager`,
  })
  return (await serializeRequests([request]))[0]
}

export async function listManagerCourseRequests(actor: AuthContext) {
  const requests = await CourseRequestModel.find({
    organizationId: toObjectId(actor.organizationId!, 'organizationId'),
    assignedManagerMembershipId: actor.membership!._id,
  }).sort({ createdAt: -1 })
  const domains = actor.membership?.courseDomains ?? []
  const courses = await CourseModel.find({ _id: { $in: requests.map((request) => request.courseId) } }).select('_id code').lean()
  const matchingCourseIds = new Set(courses.filter((course) => domains.includes(course.code)).map((course) => course._id.toString()))
  return { items: await serializeRequests(requests.filter((request) =>
    request.status !== 'pending_manager' || matchingCourseIds.has(request.courseId.toString()),
  )) }
}

export async function decideCourseRequest(
  actor: AuthContext,
  requestId: string,
  decision: 'approve' | 'reject',
  reason?: string,
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const request = await CourseRequestModel.findOne({
    _id: toObjectId(requestId, 'requestId'),
    organizationId: toObjectId(actor.organizationId!, 'organizationId'),
    assignedManagerMembershipId: actor.membership!._id,
    status: 'pending_manager',
  })
  if (!request) throw new AppError(404, 'Assigned course request not found.', 'NOT_FOUND')
  const course = await CourseModel.findById(request.courseId).select('name code').lean()
  const manager = await MembershipModel.findOne({
    _id: actor.membership!._id,
    organizationId: request.organizationId,
    role: 'manager',
    status: 'active',
    courseDomains: course?.code,
  })
  if (!course || !manager) throw new AppError(403, 'This request must be reassigned by your organization admin.', 'MANAGER_DOMAIN_MISMATCH')
  request.status = decision === 'approve' ? 'approved' : 'rejected'
  request.activeEmployeeUserId = undefined
  request.decidedAt = new Date()
  if (decision === 'approve' && !request.courseStartDate) {
    const organization = await OrganizationModel.findById(request.organizationId).select('settings.timezone').lean()
    const employee = await UserModel.findById(request.employeeUserId).select('createdAt').lean()
    if (employee?.createdAt) {
      request.courseStartDate = courseToday(organization?.settings?.timezone, employee.createdAt)
      request.courseEndDate = courseEndDate(request.courseStartDate, request.durationMonths)
      request.courseDateSource = 'registration'
    }
  }
  request.decisionReason = reason?.trim()
  await request.save()
  emitCourseRequestUpdate(request)

  await createNotification({
    organizationId: request.organizationId,
    recipientUserId: request.employeeUserId,
    recipientMembershipId: request.employeeMembershipId,
    type: `course.${request.status}`,
    title: decision === 'approve' ? 'Course request approved' : 'Course request declined',
    message: decision === 'approve'
      ? 'Your course request was approved and assigned.'
      : (reason?.trim() || 'Your course request was declined.'),
    entityType: 'course_request',
    entityId: request._id.toString(),
  })
  await recordAuditLog({
    scope: 'organization', organizationId: request.organizationId, actorUserId: actor.userId,
    actorEmail: actor.email, actorRole: actor.role, action: `course.request_${request.status}`,
    targetType: 'course_request', targetId: request._id.toString(), reason, ...meta,
  })
  await recordActivityEvent({
    scope: 'organization', organizationId: request.organizationId, actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id, actorName: actor.fullName,
    action: `course.request_${request.status}`, entityType: 'course_request',
    entityId: request._id.toString(), summary: `${actor.fullName} ${decision === 'approve' ? 'approved' : 'declined'} a course request`,
  })
  return (await serializeRequests([request]))[0]
}

export async function declineOrganizationCourseRequest(
  actor: AuthContext,
  organizationId: string,
  requestId: string,
  reason?: string,
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const request = await CourseRequestModel.findOne({
    _id: toObjectId(requestId, 'requestId'),
    organizationId: orgObjectId,
  })
  if (!request) throw new AppError(404, 'Course request not found.', 'NOT_FOUND')
  if (request.status === 'approved' || request.status === 'rejected') {
    throw new AppError(409, 'This course request has already been decided.', 'ALREADY_DECIDED')
  }

  request.status = 'rejected'
  request.activeEmployeeUserId = undefined
  request.decidedAt = new Date()
  request.decisionReason = reason?.trim() || undefined
  await request.save()
  emitCourseRequestUpdate(request)

  await createNotification({
    organizationId: orgObjectId,
    recipientUserId: request.employeeUserId,
    ...(request.employeeMembershipId ? { recipientMembershipId: request.employeeMembershipId } : {}),
    type: 'course.rejected',
    title: 'Course request declined',
    message: request.decisionReason || 'Your course request was declined.',
    entityType: 'course_request',
    entityId: request._id.toString(),
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'course.request_rejected',
    targetType: 'course_request',
    targetId: request._id.toString(),
    reason: request.decisionReason,
    ...meta,
  })

  await recordActivityEvent({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id,
    actorName: actor.fullName,
    action: 'course.request_rejected',
    entityType: 'course_request',
    entityId: request._id.toString(),
    summary: `${actor.fullName} declined a course request`,
  })

  return (await serializeRequests([request]))[0]
}
