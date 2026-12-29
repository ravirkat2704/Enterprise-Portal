import mongoose from 'mongoose'
import { ActivityEventModel } from '../models/ActivityEvent.js'
import { CourseModel } from '../models/Course.js'
import { CourseRequestModel } from '../models/CourseRequest.js'
import { DepartmentModel } from '../models/Department.js'
import { InvitationModel } from '../models/Invitation.js'
import { MembershipModel, type OrgRole } from '../models/Membership.js'
import { OrganizationModel, type OrganizationSettings } from '../models/Organization.js'
import { ProjectMemberModel } from '../models/ProjectMember.js'
import { ProjectModel } from '../models/Project.js'
import { TaskModel } from '../models/Task.js'
import { TeamModel } from '../models/Team.js'
import { UserModel } from '../models/User.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { toObjectId } from '../utils/validation.js'
import {
  emitOrganizationEvent,
  emitPlatformEvent,
  emitUserEvent,
  recordActivityEvent,
  recordAuditLog,
} from './auditService.js'
import { revokeAllUserSessions } from './sessionService.js'

interface RequestMeta {
  requestId?: string
  ipAddress?: string
  userAgent?: string
}

export async function listOrganizationMembers(
  organizationId: string,
  actor: AuthContext,
  query: Record<string, unknown>,
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const { page, limit, skip, sortBy, sortOrder } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'role', 'status'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = {
    organizationId: orgObjectId,
    status: { $ne: 'removed' },
  }

  // Managers see direct reports and themselves unless filtered further
  if (!actor.isSuperadmin && actor.membership?.role === 'manager') {
    filter.$or = [
      { managerMembershipId: actor.membership._id },
      { _id: actor.membership._id },
    ]
  } else if (!actor.isSuperadmin && actor.membership?.role === 'employee') {
    filter._id = actor.membership._id
  }

  if (typeof query.role === 'string' && ['admin', 'manager', 'employee'].includes(query.role)) {
    filter.role = query.role
  }
  if (typeof query.status === 'string' && ['active', 'restricted', 'blocked'].includes(query.status)) {
    filter.status = query.status
  }
  if (typeof query.departmentId === 'string' && mongoose.Types.ObjectId.isValid(query.departmentId)) {
    filter.departmentId = new mongoose.Types.ObjectId(query.departmentId)
  }

  const search = typeof query.q === 'string' ? query.q.trim() : ''
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(escaped, 'i')
    const [matchingUsers, matchingDepts] = await Promise.all([
      UserModel.find({ $or: [{ fullName: regex }, { email: regex }] }).distinct('_id'),
      DepartmentModel.find({ organizationId: orgObjectId, name: regex }).distinct('_id'),
    ])
    const searchClause = {
      $or: [
        { designation: regex },
        { userId: { $in: matchingUsers } },
        { departmentId: { $in: matchingDepts } },
      ],
    }
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, searchClause]
      delete filter.$or
    } else {
      Object.assign(filter, searchClause)
    }
  }

  const [memberships, total] = await Promise.all([
    MembershipModel.find(filter)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .populate<{ userId: { _id: mongoose.Types.ObjectId; fullName: string; email: string; phone?: string; avatarUrl?: string } }>(
        'userId',
        'fullName email phone avatarUrl',
      )
      .populate<{ departmentId?: { _id: mongoose.Types.ObjectId; name: string } }>('departmentId', 'name')
      .populate<{ teamId?: { _id: mongoose.Types.ObjectId; name: string } }>('teamId', 'name')
      .lean(),
    MembershipModel.countDocuments(filter),
  ])

  const items = memberships.map((m) => ({
    membershipId: m._id.toString(),
    userId: m.userId?._id?.toString(),
    fullName: m.userId?.fullName ?? '',
    email: m.userId?.email ?? '',
    phone: m.userId?.phone,
    avatarUrl: m.userId?.avatarUrl,
    role: m.role,
    designation: m.designation,
    courseDomains: m.courseDomains ?? [],
    departmentId: m.departmentId?._id?.toString(),
    departmentName: m.departmentId?.name,
    teamId: m.teamId?._id?.toString(),
    teamName: m.teamId?.name,
    managerMembershipId: m.managerMembershipId?.toString(),
    status: m.status,
    restrictionReason: m.restrictionReason,
    joinedAt: m.joinedAt,
  }))

  return {
    items,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function updateOrganizationMember(
  actor: AuthContext,
  organizationId: string,
  membershipId: string,
  input: {
    fullName?: string
    role?: OrgRole
    designation?: string
    courseDomains?: import('../models/Course.js').CourseDomain[]
    departmentId?: string | null
    teamId?: string | null
    managerMembershipId?: string | null
  },
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const target = await MembershipModel.findOne({
    _id: toObjectId(membershipId, 'membershipId'),
    organizationId: orgObjectId,
    status: { $ne: 'removed' },
  })
  if (!target) {
    throw new AppError(404, 'Organization member not found.', 'NOT_FOUND')
  }

  // Prevent self-promotion or altering own role
  if (!actor.isSuperadmin && actor.membership?._id.toString() === target._id.toString() && input.role) {
    throw new AppError(403, 'You cannot change your own organization role.', 'SELF_PROMOTION_FORBIDDEN')
  }

  if (input.departmentId !== undefined) {
    if (input.departmentId === null) {
      target.departmentId = undefined
    } else {
      const dept = await DepartmentModel.findOne({
        _id: toObjectId(input.departmentId, 'departmentId'),
        organizationId: orgObjectId,
        status: 'active',
      })
      if (!dept) throw new AppError(400, 'Invalid department for this organization.', 'INVALID_DEPARTMENT')
      target.departmentId = dept._id
    }
  }

  if (input.teamId !== undefined) {
    if (input.teamId === null) {
      target.teamId = undefined
    } else {
      const team = await TeamModel.findOne({
        _id: toObjectId(input.teamId, 'teamId'),
        organizationId: orgObjectId,
        status: 'active',
      })
      if (!team) throw new AppError(400, 'Invalid team for this organization.', 'INVALID_TEAM')
      target.teamId = team._id
    }
  }

  if (input.managerMembershipId !== undefined) {
    if (input.managerMembershipId === null) {
      target.managerMembershipId = undefined
    } else {
      const managerId = toObjectId(input.managerMembershipId, 'managerMembershipId')
      if (managerId.toString() === target._id.toString()) {
        throw new AppError(400, 'A member cannot report to themselves.', 'INVALID_MANAGER')
      }
      const manager = await MembershipModel.findOne({
        _id: managerId,
        organizationId: orgObjectId,
        role: { $in: ['admin', 'manager'] },
        status: 'active',
      })
      if (!manager) throw new AppError(400, 'Invalid reporting manager for this organization.', 'INVALID_MANAGER')
      const visited = new Set<string>([target._id.toString()])
      let current: typeof manager | null = manager
      while (current) {
        const id = current._id.toString()
        if (visited.has(id)) throw new AppError(400, 'This assignment would create a reporting cycle.', 'INVALID_MANAGER')
        visited.add(id)
        if (!current.managerMembershipId) break
        current = await MembershipModel.findOne({ _id: current.managerMembershipId, organizationId: orgObjectId })
      }
      target.managerMembershipId = manager._id
    }
  }

  const roleChanged = input.role !== undefined && input.role !== target.role
  if (input.role === 'admin') {
    throw new AppError(403, 'Only a platform superadmin can assign the organization admin role.', 'FORBIDDEN_ROLE_CHANGE')
  }
  const resultingRole = input.role ?? target.role
  if (input.courseDomains !== undefined && resultingRole !== 'manager' && input.courseDomains.length > 0) {
    throw new AppError(400, 'Course domains can only be assigned to managers.', 'INVALID_COURSE_DOMAINS')
  }
  if (input.courseDomains?.length && resultingRole === 'manager') {
    const validDomains = await CourseModel.distinct('code', { code: { $in: input.courseDomains } })
    if (validDomains.length !== new Set(input.courseDomains).size) {
      throw new AppError(400, 'Select course domains from the course catalog.', 'INVALID_COURSE_DOMAINS')
    }
  }
  if (input.role !== undefined) target.role = input.role
  if (input.role !== undefined && input.role !== 'manager') target.courseDomains = []
  if (input.designation !== undefined) target.designation = input.designation.trim()
  if (input.courseDomains !== undefined) target.courseDomains = resultingRole === 'manager' ? input.courseDomains : []
  await target.save()

  let updatedFullName: string | undefined
  if (input.fullName !== undefined) {
    const trimmed = input.fullName.trim()
    const parts = trimmed.split(/\s+/).filter(Boolean)
    const userDoc = await UserModel.findById(target.userId)
    if (userDoc) {
      userDoc.fullName = trimmed
      userDoc.firstName = parts[0] || trimmed
      userDoc.lastName = parts.slice(1).join(' ')
      await userDoc.save()
      updatedFullName = userDoc.fullName
    }
  }

  if (roleChanged) {
    if (resultingRole !== 'manager') {
      await Promise.all([
        ProjectModel.updateMany(
          { organizationId: orgObjectId, managerMembershipId: target._id },
          { $unset: { managerMembershipId: 1 } },
        ),
        TaskModel.updateMany(
          { organizationId: orgObjectId, reviewerMembershipId: target._id },
          { $unset: { reviewerMembershipId: 1 } },
        ),
        DepartmentModel.updateMany(
          { organizationId: orgObjectId, leadMembershipId: target._id },
          { $unset: { leadMembershipId: 1 } },
        ),
        TeamModel.updateMany(
          { organizationId: orgObjectId, leadMembershipId: target._id },
          { $unset: { leadMembershipId: 1 } },
        ),
        MembershipModel.updateMany(
          { organizationId: orgObjectId, managerMembershipId: target._id },
          { $unset: { managerMembershipId: 1 } },
        ),
        CourseRequestModel.updateMany(
          { organizationId: orgObjectId, assignedManagerMembershipId: target._id, status: 'pending_manager' },
          { $set: { status: 'pending_routing' }, $unset: { assignedManagerMembershipId: 1 } },
        ),
      ])
    }
    await revokeAllUserSessions(target.userId, 'role_changed')
  } else if (input.courseDomains !== undefined && resultingRole === 'manager') {
    const allowedCourses = await CourseModel.find({ code: { $in: target.courseDomains ?? [] } }).distinct('_id')
    await CourseRequestModel.updateMany(
      {
        organizationId: orgObjectId,
        assignedManagerMembershipId: target._id,
        status: 'pending_manager',
        courseId: { $nin: allowedCourses },
      },
      { $set: { status: 'pending_routing' }, $unset: { assignedManagerMembershipId: 1 } },
    )
  }

  const memberPayload = {
    organizationId: orgObjectId.toString(),
    membershipId: target._id.toString(),
    userId: target.userId.toString(),
    role: target.role,
  }
  emitOrganizationEvent(orgObjectId.toString(), 'member:updated', memberPayload)
  emitUserEvent(target.userId.toString(), 'member:updated', memberPayload)
  emitPlatformEvent('member:updated', memberPayload)

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'member.updated',
    targetType: 'membership',
    targetId: target._id.toString(),
    metadata: { role: target.role, roleChanged },
    ...meta,
  })

  return {
    membershipId: target._id.toString(),
    ...(updatedFullName ? { fullName: updatedFullName } : {}),
    role: target.role,
    designation: target.designation,
    courseDomains: target.courseDomains ?? [],
    departmentId: target.departmentId?.toString(),
    teamId: target.teamId?.toString(),
    managerMembershipId: target.managerMembershipId?.toString(),
    status: target.status,
  }
}

export async function changeMemberAccess(
  actor: AuthContext,
  organizationId: string,
  membershipId: string,
  action: 'restrict' | 'unrestrict' | 'block' | 'unblock' | 'remove',
  reason?: string,
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const target = await MembershipModel.findOne({
    _id: toObjectId(membershipId, 'membershipId'),
    organizationId: orgObjectId,
    status: { $ne: 'removed' },
  })
  if (!target) {
    throw new AppError(404, 'Organization member not found.', 'NOT_FOUND')
  }

  if (!actor.isSuperadmin && actor.membership?._id.toString() === target._id.toString()) {
    throw new AppError(403, 'You cannot restrict or remove your own membership.', 'FORBIDDEN')
  }

  // Manager policy: may only restrict/unrestrict direct-report employees
  if (!actor.isSuperadmin && actor.membership?.role === 'manager') {
    if (
      target.role !== 'employee' ||
      target.managerMembershipId?.toString() !== actor.membership._id.toString()
    ) {
      throw new AppError(
        403,
        'Managers can only adjust access for their direct-report employees.',
        'FORBIDDEN',
      )
    }
    if (action === 'block' || action === 'unblock' || action === 'remove') {
      throw new AppError(
        403,
        'Only Organization Admins can block, unblock, or remove memberships.',
        'FORBIDDEN',
      )
    }
  }

  const now = new Date()
  if (action === 'restrict') {
    target.status = 'restricted'
    target.restrictionReason = reason
    target.restrictedAt = now
    target.restrictedBy = toObjectId(actor.userId, 'actorUserId')
  } else if (action === 'block') {
    target.status = 'blocked'
    target.restrictionReason = reason
    target.restrictedAt = now
    target.restrictedBy = toObjectId(actor.userId, 'actorUserId')
  } else if (action === 'remove') {
    target.status = 'removed'
    target.restrictionReason = reason
    target.restrictedAt = now
    target.restrictedBy = toObjectId(actor.userId, 'actorUserId')
  } else {
    target.status = 'active'
    target.restrictionReason = undefined
    target.restrictedAt = undefined
    target.restrictedBy = undefined
  }

  await target.save()

  if (action === 'block' || action === 'remove') {
    await Promise.all([
      ProjectModel.updateMany(
        { organizationId: orgObjectId, managerMembershipId: target._id },
        { $unset: { managerMembershipId: 1 } },
      ),
      ProjectMemberModel.deleteMany({ organizationId: orgObjectId, membershipId: target._id }),
      TaskModel.updateMany(
        { organizationId: orgObjectId, assigneeMembershipId: target._id, status: { $nin: ['completed', 'cancelled'] } },
        { $unset: { assigneeMembershipId: 1 } },
      ),
      TaskModel.updateMany(
        { organizationId: orgObjectId, reviewerMembershipId: target._id },
        { $unset: { reviewerMembershipId: 1 } },
      ),
      DepartmentModel.updateMany(
        { organizationId: orgObjectId, leadMembershipId: target._id },
        { $unset: { leadMembershipId: 1 } },
      ),
      TeamModel.updateMany(
        { organizationId: orgObjectId, leadMembershipId: target._id },
        { $unset: { leadMembershipId: 1 } },
      ),
      MembershipModel.updateMany(
        { organizationId: orgObjectId, managerMembershipId: target._id },
        { $unset: { managerMembershipId: 1 } },
      ),
      CourseRequestModel.updateMany(
        { organizationId: orgObjectId, assignedManagerMembershipId: target._id, status: 'pending_manager' },
        { $set: { status: 'pending_routing' }, $unset: { assignedManagerMembershipId: 1 } },
      ),
    ])
  }

  if (action === 'restrict' || action === 'block' || action === 'remove') {
    await revokeAllUserSessions(target.userId, `membership_${action}`)
  }

  const accessPayload = {
    organizationId: orgObjectId.toString(),
    membershipId: target._id.toString(),
    userId: target.userId.toString(),
    status: target.status,
  }
  emitOrganizationEvent(orgObjectId.toString(), 'member:updated', accessPayload)
  emitUserEvent(target.userId.toString(), 'member:updated', accessPayload)
  emitPlatformEvent('member:updated', accessPayload)

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: `member.${action}`,
    targetType: 'membership',
    targetId: target._id.toString(),
    reason,
    ...meta,
  })

  return {
    membershipId: target._id.toString(),
    status: target.status,
    restrictionReason: target.restrictionReason,
  }
}

export async function listDepartments(organizationId: string) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const depts = await DepartmentModel.find({
    organizationId: orgObjectId,
    status: { $ne: 'archived' },
  })
    .sort({ name: 1 })
    .lean()

  return depts.map((d) => ({
    id: d._id.toString(),
    name: d.name,
    description: d.description,
    leadMembershipId: d.leadMembershipId?.toString(),
    status: d.status,
    createdAt: d.createdAt,
  }))
}

export async function createDepartment(
  actor: AuthContext,
  organizationId: string,
  input: { name: string; description?: string; leadMembershipId?: string },
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  let leadObjectId: mongoose.Types.ObjectId | undefined
  if (input.leadMembershipId) {
    leadObjectId = toObjectId(input.leadMembershipId, 'leadMembershipId')
    const lead = await MembershipModel.findOne({
      _id: leadObjectId,
      organizationId: orgObjectId,
      status: 'active',
    })
    if (!lead) throw new AppError(400, 'Department lead must be an active member.', 'INVALID_LEAD')
  }

  const dept = await DepartmentModel.create({
    organizationId: orgObjectId,
    name: input.name.trim(),
    description: input.description?.trim(),
    leadMembershipId: leadObjectId,
    status: 'active',
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'department.created',
    targetType: 'department',
    targetId: dept._id.toString(),
    ...meta,
  })

  await recordActivityEvent({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id as mongoose.Types.ObjectId | undefined,
    actorName: actor.fullName,
    action: 'department.created',
    entityType: 'department',
    entityId: dept._id.toString(),
    summary: `Department "${dept.name}" was created`,
  })

  return {
    id: dept._id.toString(),
    name: dept.name,
    description: dept.description,
    leadMembershipId: dept.leadMembershipId?.toString(),
    status: dept.status,
  }
}

export async function updateDepartment(
  actor: AuthContext,
  organizationId: string,
  departmentId: string,
  input: { name?: string; description?: string; leadMembershipId?: string | null; status?: 'active' | 'archived' },
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const dept = await DepartmentModel.findOne({
    _id: toObjectId(departmentId, 'departmentId'),
    organizationId: orgObjectId,
  })
  if (!dept) throw new AppError(404, 'Department not found.', 'NOT_FOUND')

  if (input.name !== undefined) dept.name = input.name.trim()
  if (input.description !== undefined) dept.description = input.description.trim()
  if (input.status !== undefined) dept.status = input.status
  if (input.leadMembershipId !== undefined) {
    if (input.leadMembershipId === null) {
      dept.leadMembershipId = undefined
    } else {
      const leadId = toObjectId(input.leadMembershipId, 'leadMembershipId')
      const lead = await MembershipModel.findOne({
        _id: leadId,
        organizationId: orgObjectId,
        status: 'active',
      })
      if (!lead) throw new AppError(400, 'Department lead must be an active member.', 'INVALID_LEAD')
      dept.leadMembershipId = lead._id
    }
  }
  await dept.save()

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'department.updated',
    targetType: 'department',
    targetId: dept._id.toString(),
    ...meta,
  })

  return {
    id: dept._id.toString(),
    name: dept.name,
    description: dept.description,
    leadMembershipId: dept.leadMembershipId?.toString(),
    status: dept.status,
  }
}

export async function listTeams(organizationId: string) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const teams = await TeamModel.find({
    organizationId: orgObjectId,
    status: { $ne: 'archived' },
  })
    .sort({ name: 1 })
    .lean()

  return teams.map((t) => ({
    id: t._id.toString(),
    departmentId: t.departmentId?.toString(),
    name: t.name,
    description: t.description,
    leadMembershipId: t.leadMembershipId?.toString(),
    status: t.status,
  }))
}

export async function createTeam(
  actor: AuthContext,
  organizationId: string,
  input: { name: string; description?: string; departmentId?: string; leadMembershipId?: string },
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  let departmentObjectId: mongoose.Types.ObjectId | undefined
  if (input.departmentId) {
    departmentObjectId = toObjectId(input.departmentId, 'departmentId')
    const dept = await DepartmentModel.findOne({
      _id: departmentObjectId,
      organizationId: orgObjectId,
      status: 'active',
    })
    if (!dept) throw new AppError(400, 'Invalid department for this organization.', 'INVALID_DEPARTMENT')
  }

  let leadObjectId: mongoose.Types.ObjectId | undefined
  if (input.leadMembershipId) {
    leadObjectId = toObjectId(input.leadMembershipId, 'leadMembershipId')
    const lead = await MembershipModel.findOne({
      _id: leadObjectId,
      organizationId: orgObjectId,
      status: 'active',
    })
    if (!lead) throw new AppError(400, 'Team lead must be an active member.', 'INVALID_LEAD')
  }

  const team = await TeamModel.create({
    organizationId: orgObjectId,
    departmentId: departmentObjectId,
    name: input.name.trim(),
    description: input.description?.trim(),
    leadMembershipId: leadObjectId,
    status: 'active',
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'team.created',
    targetType: 'team',
    targetId: team._id.toString(),
    ...meta,
  })

  return {
    id: team._id.toString(),
    departmentId: team.departmentId?.toString(),
    name: team.name,
    description: team.description,
    leadMembershipId: team.leadMembershipId?.toString(),
    status: team.status,
  }
}

export async function updateTeam(
  actor: AuthContext,
  organizationId: string,
  teamId: string,
  input: {
    name?: string
    description?: string
    departmentId?: string | null
    leadMembershipId?: string | null
    status?: 'active' | 'archived'
  },
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const team = await TeamModel.findOne({
    _id: toObjectId(teamId, 'teamId'),
    organizationId: orgObjectId,
  })
  if (!team) throw new AppError(404, 'Team not found.', 'NOT_FOUND')

  if (input.name !== undefined) team.name = input.name.trim()
  if (input.description !== undefined) team.description = input.description.trim()
  if (input.status !== undefined) team.status = input.status
  if (input.departmentId !== undefined) {
    if (input.departmentId === null) {
      team.departmentId = undefined
    } else {
      const dept = await DepartmentModel.findOne({
        _id: toObjectId(input.departmentId, 'departmentId'),
        organizationId: orgObjectId,
        status: 'active',
      })
      if (!dept) throw new AppError(400, 'Invalid department for this organization.', 'INVALID_DEPARTMENT')
      team.departmentId = dept._id
    }
  }
  if (input.leadMembershipId !== undefined) {
    if (input.leadMembershipId === null) {
      team.leadMembershipId = undefined
    } else {
      const lead = await MembershipModel.findOne({
        _id: toObjectId(input.leadMembershipId, 'leadMembershipId'),
        organizationId: orgObjectId,
        status: 'active',
      })
      if (!lead) throw new AppError(400, 'Team lead must be an active member.', 'INVALID_LEAD')
      team.leadMembershipId = lead._id
    }
  }
  await team.save()

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'team.updated',
    targetType: 'team',
    targetId: team._id.toString(),
    ...meta,
  })

  return {
    id: team._id.toString(),
    departmentId: team.departmentId?.toString(),
    name: team.name,
    description: team.description,
    leadMembershipId: team.leadMembershipId?.toString(),
    status: team.status,
  }
}

export async function listOrganizationInvitations(
  organizationId: string,
  actor: AuthContext,
  query: Record<string, unknown>,
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const { page, limit, skip } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'expiresAt'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = { organizationId: orgObjectId }
  if (!actor.isSuperadmin && actor.membership?.role === 'manager') {
    filter.inviterMembershipId = actor.membership._id
  }
  if (typeof query.status === 'string' && ['pending', 'accepted', 'revoked', 'expired'].includes(query.status)) {
    filter.status = query.status
  }

  const [items, total] = await Promise.all([
    InvitationModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    InvitationModel.countDocuments(filter),
  ])

  return {
    items: items.map((inv) => ({
      id: inv._id.toString(),
      email: inv.email,
      intendedFirstName: inv.intendedFirstName,
      intendedLastName: inv.intendedLastName,
      role: inv.role,
      designation: inv.designation,
      status: inv.status,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function getOrganizationSettings(organizationId: string) {
  const org = await OrganizationModel.findById(toObjectId(organizationId, 'organizationId')).lean()
  if (!org) throw new AppError(404, 'Organization not found.', 'NOT_FOUND')
  return {
    id: org._id.toString(),
    name: org.name,
    contactEmail: org.contactEmail,
    contactPhone: org.contactPhone,
    website: org.website,
    address: org.address,
    settings: org.settings,
  }
}

export async function updateOrganizationSettings(
  actor: AuthContext,
  organizationId: string,
  input: {
    name?: string
    contactEmail?: string
    contactPhone?: string
    website?: string
    address?: string
    settings?: Partial<OrganizationSettings>
  },
  meta: RequestMeta = {},
) {
  const org = await OrganizationModel.findById(toObjectId(organizationId, 'organizationId'))
  if (!org) throw new AppError(404, 'Organization not found.', 'NOT_FOUND')

  if (input.name !== undefined) org.name = input.name.trim()
  if (input.contactEmail !== undefined) org.contactEmail = input.contactEmail
  if (input.contactPhone !== undefined) org.contactPhone = input.contactPhone
  if (input.website !== undefined) org.website = input.website
  if (input.address !== undefined) org.address = input.address
  if (input.settings) {
    org.settings = { ...org.settings, ...input.settings }
  }
  await org.save()

  emitOrganizationEvent(org._id.toString(), 'org:updated', {
    organizationId: org._id.toString(),
    name: org.name,
    status: org.status,
  })
  emitPlatformEvent('org:updated', {
    organizationId: org._id.toString(),
    name: org.name,
    status: org.status,
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: org._id,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'organization.settings_updated',
    targetType: 'organization',
    targetId: org._id.toString(),
    ...meta,
  })

  return {
    id: org._id.toString(),
    name: org.name,
    settings: org.settings,
  }
}

export async function listOrganizationActivity(organizationId: string, query: Record<string, unknown>) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const { page, limit, skip } = parsePagination(query, {
    allowedSortFields: ['createdAt'],
    defaultSortBy: 'createdAt',
  })

  const [items, total] = await Promise.all([
    ActivityEventModel.find({ organizationId: orgObjectId })
      .populate<{ actorMembershipId: { role?: string } | null }>('actorMembershipId', 'role')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    ActivityEventModel.countDocuments({ organizationId: orgObjectId }),
  ])

  return {
    items: items.map((e) => ({
      id: e._id.toString(),
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      summary: e.summary,
      actorName: e.actorName,
      actorRole: e.actorMembershipId?.role,
      createdAt: e.createdAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

