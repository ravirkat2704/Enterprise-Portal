import mongoose from 'mongoose'
import { ActivityEventModel } from '../models/ActivityEvent.js'
import { AttachmentModel } from '../models/Attachment.js'
import { AuditLogModel } from '../models/AuditLog.js'
import { CommentModel } from '../models/Comment.js'
import { CourseRequestModel } from '../models/CourseRequest.js'
import { DepartmentModel } from '../models/Department.js'
import { DiscussionMessageModel } from '../models/DiscussionMessage.js'
import { ExportJobModel } from '../models/ExportJob.js'
import { InvitationModel } from '../models/Invitation.js'
import { MembershipModel } from '../models/Membership.js'
import { MonthlyReportRunModel } from '../models/MonthlyReportRun.js'
import { OrganizationModel } from '../models/Organization.js'
import { NotificationModel } from '../models/Notification.js'
import { PasswordResetOtpModel } from '../models/PasswordResetOtp.js'
import { PlanModel } from '../models/Plan.js'
import { PlatformSettingsModel } from '../models/PlatformSettings.js'
import { ProjectMemberModel } from '../models/ProjectMember.js'
import { ProjectModel } from '../models/Project.js'
import { RefreshSessionModel } from '../models/RefreshSession.js'
import { SubscriptionModel } from '../models/Subscription.js'
import { TaskDependencyModel } from '../models/TaskDependency.js'
import { TaskModel } from '../models/Task.js'
import { TeamModel } from '../models/Team.js'
import { UserModel } from '../models/User.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { slugify, toObjectId } from '../utils/validation.js'
import {
  disconnectUserSockets,
  emitOrganizationEvent,
  emitPlatformEvent,
  emitUserEvent,
  recordActivityEvent,
  recordAuditLog,
} from './auditService.js'
import { createInvitation } from './invitationService.js'
import { revokeAllUserSessions } from './sessionService.js'

interface RequestMeta {
  requestId?: string
  ipAddress?: string
  userAgent?: string
}

export async function getPlatformOverview() {
  const [organizations, people, activeAccounts, restrictedAccounts, recentActivity] =
    await Promise.all([
      OrganizationModel.countDocuments({ status: { $ne: 'archived' } }),
      UserModel.countDocuments({ isSuperadmin: false, deletedAt: { $exists: false } }),
      UserModel.countDocuments({
        isSuperadmin: false,
        accountStatus: 'active',
        deletedAt: { $exists: false },
      }),
      UserModel.countDocuments({
        isSuperadmin: false,
        accountStatus: { $in: ['restricted', 'blocked', 'suspended'] },
        deletedAt: { $exists: false },
      }),
      ActivityEventModel.find().sort({ createdAt: -1 }).limit(15).lean(),
    ])

  return {
    organizations,
    people,
    activeAccounts,
    restrictedAccounts,
    activity: recentActivity.map((item) => ({
      id: item._id.toString(),
      action: item.action,
      actor: item.actorName,
      summary: item.summary,
      organizationId: item.organizationId?.toString(),
      occurredAt: item.createdAt,
    })),
  }
}

export async function listOrganizations(query: Record<string, unknown>) {
  const { page, limit, skip, sortBy, sortOrder } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'name', 'status'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = {}
  if (typeof query.status === 'string' && ['active', 'inactive', 'archived'].includes(query.status)) {
    filter.status = query.status
  }
  if (typeof query.q === 'string' && query.q.trim()) {
    const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.name = { $regex: escaped, $options: 'i' }
  }

  const [orgs, total] = await Promise.all([
    OrganizationModel.find(filter)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    OrganizationModel.countDocuments(filter),
  ])

  const orgIds = orgs.map((o) => o._id)
  const counts = await MembershipModel.aggregate<{
    _id: { organizationId: mongoose.Types.ObjectId; role: string }
    count: number
  }>([
    { $match: { organizationId: { $in: orgIds }, status: { $ne: 'removed' } } },
    { $group: { _id: { organizationId: '$organizationId', role: '$role' }, count: { $sum: 1 } } },
  ])

  const countMap = new Map<string, { adminCount: number; managerCount: number; employeeCount: number }>()
  for (const row of counts) {
    const key = row._id.organizationId.toString()
    const current = countMap.get(key) ?? { adminCount: 0, managerCount: 0, employeeCount: 0 }
    if (row._id.role === 'admin') current.adminCount = row.count
    if (row._id.role === 'manager') current.managerCount = row.count
    if (row._id.role === 'employee') current.employeeCount = row.count
    countMap.set(key, current)
  }

  return {
    items: orgs.map((org) => {
      const c = countMap.get(org._id.toString()) ?? {
        adminCount: 0,
        managerCount: 0,
        employeeCount: 0,
      }
      return {
        id: org._id.toString(),
        name: org.name,
        slug: org.slug,
        status: org.status,
        contactEmail: org.contactEmail,
        contactPhone: org.contactPhone,
        website: org.website,
        ...c,
        createdAt: org.createdAt,
        updatedAt: org.updatedAt,
      }
    }),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function createOrganization(
  actor: AuthContext,
  input: {
    name: string
    contactEmail?: string
    contactPhone?: string
    website?: string
    address?: string
    adminEmail?: string
    adminFirstName?: string
    adminLastName?: string
    planId?: string
  },
  meta: RequestMeta = {},
) {
  const baseSlug = slugify(input.name) || 'org'
  let slug = baseSlug
  let suffix = 1
  while (await OrganizationModel.exists({ slug })) {
    suffix += 1
    slug = `${baseSlug}-${suffix}`
  }

  const selectedPlan = input.planId
    ? await PlanModel.findById(toObjectId(input.planId, 'planId'))
    : null
  if (input.planId && (!selectedPlan || !selectedPlan.isActive)) {
    throw new AppError(400, 'Selected plan is unavailable.', 'INVALID_PLAN')
  }

  const org = await OrganizationModel.create({
    name: input.name.trim(),
    slug,
    contactEmail: input.contactEmail,
    contactPhone: input.contactPhone,
    website: input.website,
    address: input.address,
    status: 'active',
  })

  if (selectedPlan) {
    const sub = await SubscriptionModel.create({
      organizationId: org._id,
      planId: selectedPlan._id,
      status: 'active',
    })
    org.subscriptionId = sub._id
    await org.save()
  }

  let invitation = null
  if (input.adminEmail) {
    invitation = await createInvitation(
      actor,
      {
        organizationId: org._id.toString(),
        email: input.adminEmail,
        firstName: input.adminFirstName,
        lastName: input.adminLastName,
        role: 'admin',
        designation: 'Organization Admin',
      },
      meta,
    )
  }

  await recordAuditLog({
    scope: 'platform',
    organizationId: org._id,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: 'platform.organization_created',
    targetType: 'organization',
    targetId: org._id.toString(),
    metadata: { name: org.name, slug: org.slug },
    ...meta,
  })

  await recordActivityEvent({
    scope: 'platform',
    organizationId: org._id,
    actorUserId: actor.userId,
    actorName: actor.fullName,
    action: 'organization.created',
    entityType: 'organization',
    entityId: org._id.toString(),
    summary: `Organization "${org.name}" was created`,
  })

  return {
    organization: {
      id: org._id.toString(),
      name: org.name,
      slug: org.slug,
      status: org.status,
      createdAt: org.createdAt,
    },
    ...(invitation ? { adminInvitation: invitation } : {}),
  }
}

export async function updateOrganization(
  actor: AuthContext,
  organizationId: string,
  input: {
    name?: string
    status?: 'active' | 'inactive' | 'archived'
    contactEmail?: string
    contactPhone?: string
    website?: string
    address?: string
  },
  meta: RequestMeta = {},
) {
  const org = await OrganizationModel.findById(toObjectId(organizationId, 'organizationId'))
  if (!org) {
    throw new AppError(404, 'Organization not found.', 'NOT_FOUND')
  }

  if (input.name !== undefined) org.name = input.name.trim()
  if (input.contactEmail !== undefined) org.contactEmail = input.contactEmail
  if (input.contactPhone !== undefined) org.contactPhone = input.contactPhone
  if (input.website !== undefined) org.website = input.website
  if (input.address !== undefined) org.address = input.address
  if (input.status !== undefined) {
    org.status = input.status
    if (input.status === 'archived') {
      org.archivedAt = new Date()
      org.archivedBy = toObjectId(actor.userId, 'actorUserId')
    } else {
      org.archivedAt = undefined
      org.archivedBy = undefined
    }
  }
  await org.save()

  if (input.status === 'archived') {
    const memberUserIds = await MembershipModel.find({
      organizationId: org._id,
      status: { $ne: 'removed' },
    }).distinct('userId')
    await Promise.all(memberUserIds.map((uid) => revokeAllUserSessions(uid, 'organization_archived')))
  }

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
    scope: 'platform',
    organizationId: org._id,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: 'platform.organization_updated',
    targetType: 'organization',
    targetId: org._id.toString(),
    metadata: { status: org.status, name: org.name },
    ...meta,
  })

  return {
    id: org._id.toString(),
    name: org.name,
    slug: org.slug,
    status: org.status,
    updatedAt: org.updatedAt,
  }
}

export async function deleteOrganization(
  actor: AuthContext,
  organizationId: string,
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const org = await OrganizationModel.findById(orgObjectId)
  if (!org) {
    throw new AppError(404, 'Organization not found.', 'NOT_FOUND')
  }

  const now = new Date()
  const affectedMemberships = await MembershipModel.find({
    organizationId: orgObjectId,
    status: { $ne: 'removed' },
  })
    .select('userId')
    .lean()

  // Unassign all memberships while keeping User accounts intact so their emails cannot be re-registered
  await MembershipModel.updateMany(
    { organizationId: orgObjectId, status: { $ne: 'removed' } },
    {
      $set: {
        status: 'removed',
        restrictionReason: `Organization "${org.name}" deleted`,
        restrictedAt: now,
        restrictedBy: toObjectId(actor.userId, 'actorUserId'),
      },
      $unset: {
        departmentId: 1,
        teamId: 1,
        managerMembershipId: 1,
        courseDomains: 1,
      },
    },
  )

  await Promise.all([
    DepartmentModel.deleteMany({ organizationId: orgObjectId }),
    TeamModel.deleteMany({ organizationId: orgObjectId }),
    ProjectModel.deleteMany({ organizationId: orgObjectId }),
    ProjectMemberModel.deleteMany({ organizationId: orgObjectId }),
    TaskModel.deleteMany({ organizationId: orgObjectId }),
    TaskDependencyModel.deleteMany({ organizationId: orgObjectId }),
    CommentModel.deleteMany({ organizationId: orgObjectId }),
    AttachmentModel.deleteMany({ organizationId: orgObjectId }),
    DiscussionMessageModel.deleteMany({ organizationId: orgObjectId }),
    InvitationModel.deleteMany({ organizationId: orgObjectId }),
    CourseRequestModel.deleteMany({ organizationId: orgObjectId }),
    SubscriptionModel.deleteMany({ organizationId: orgObjectId }),
    ActivityEventModel.deleteMany({ organizationId: orgObjectId }),
    NotificationModel.deleteMany({ organizationId: orgObjectId }),
    MonthlyReportRunModel.deleteMany({ organizationId: orgObjectId }),
    ExportJobModel.deleteMany({ organizationId: orgObjectId }),
  ])

  await OrganizationModel.deleteOne({ _id: orgObjectId })

  await Promise.all(
    affectedMemberships.map((m) =>
      revokeAllUserSessions(m.userId, 'organization_deleted').catch(() => undefined),
    ),
  )

  emitOrganizationEvent(orgObjectId.toString(), 'org:deleted', {
    organizationId: orgObjectId.toString(),
  })
  emitPlatformEvent('org:deleted', {
    organizationId: orgObjectId.toString(),
    name: org.name,
  })

  await recordAuditLog({
    scope: 'platform',
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: 'platform.organization_deleted',
    targetType: 'organization',
    targetId: orgObjectId.toString(),
    metadata: { name: org.name, unassignedMembers: affectedMemberships.length },
    ...meta,
  })

  return {
    message: `Organization "${org.name}" deleted. All members were unassigned while keeping their email accounts locked.`,
  }
}

export async function listPlatformUsers(query: Record<string, unknown>) {
  const { page, limit, skip, sortBy, sortOrder } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'fullName', 'email', 'accountStatus'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = {
    isSuperadmin: false,
    deletedAt: { $exists: false },
  }
  if (
    typeof query.status === 'string' &&
    ['active', 'restricted', 'blocked', 'suspended'].includes(query.status)
  ) {
    filter.accountStatus = query.status
  }
  if (typeof query.q === 'string' && query.q.trim()) {
    const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.$or = [
      { fullName: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
    ]
  }

  if (
    (typeof query.organizationId === 'string' && mongoose.Types.ObjectId.isValid(query.organizationId)) ||
    (typeof query.role === 'string' && ['admin', 'manager', 'employee'].includes(query.role))
  ) {
    const mFilter: Record<string, unknown> = { status: { $ne: 'removed' } }
    if (typeof query.organizationId === 'string' && mongoose.Types.ObjectId.isValid(query.organizationId)) {
      mFilter.organizationId = new mongoose.Types.ObjectId(query.organizationId)
    }
    if (typeof query.role === 'string' && ['admin', 'manager', 'employee'].includes(query.role)) {
      mFilter.role = query.role
    }
    const memberships = await MembershipModel.find(mFilter).select('userId').lean()
    filter._id = { $in: memberships.map((m) => m.userId) }
  }

  const [users, total] = await Promise.all([
    UserModel.find(filter)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    UserModel.countDocuments(filter),
  ])

  const userIds = users.map((u) => u._id)
  const memberships = await MembershipModel.find({
    userId: { $in: userIds },
    status: { $ne: 'removed' },
  })
    .populate<{ organizationId: { _id: mongoose.Types.ObjectId; name: string } }>(
      'organizationId',
      'name',
    )
    .lean()

  const membershipMap = new Map<string, (typeof memberships)[number]>()
  for (const m of memberships) {
    membershipMap.set(m.userId.toString(), m)
  }

  return {
    items: users.map((user) => {
      const m = membershipMap.get(user._id.toString())
      return {
        id: user._id.toString(),
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        avatarUrl: user.avatarUrl,
        accountStatus: user.accountStatus,
        role: m?.role ?? 'employee',
        designation: m?.designation,
        organizationId: m?.organizationId?._id?.toString(),
        organizationName: m?.organizationId?.name,
        membershipStatus: m?.status,
        createdAt: user.createdAt,
      }
    }),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function changePlatformUserAccess(
  actor: AuthContext,
  targetUserId: string,
  action: 'block' | 'unblock' | 'restrict' | 'unrestrict' | 'suspend' | 'delete',
  reason?: string,
  meta: RequestMeta = {},
) {
  const user = await UserModel.findById(toObjectId(targetUserId, 'userId'))
  if (!user || user.isSuperadmin) {
    throw new AppError(404, 'User not found.', 'NOT_FOUND')
  }

  const now = new Date()
  if (action === 'delete') {
    const targetUserId = user._id
    const targetEmail = user.email

    // Preserve memberships as removed so projects, tasks, and discussions keep
    // their historical references, while permanently removing the login identity.
    await MembershipModel.updateMany(
      { userId: targetUserId, status: { $ne: 'removed' } },
      {
        $set: {
          status: 'removed',
          restrictionReason: reason ?? 'Account permanently deleted',
          restrictedAt: now,
          restrictedBy: toObjectId(actor.userId, 'actorUserId'),
        },
      },
    )
    await Promise.all([
      RefreshSessionModel.deleteMany({ userId: targetUserId }),
      PasswordResetOtpModel.deleteMany({ userId: targetUserId }),
      NotificationModel.deleteMany({ recipientUserId: targetUserId }),
    ])
    disconnectUserSockets(targetUserId.toString())

    await recordAuditLog({
      scope: 'platform',
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorRole: 'superadmin',
      action: 'platform.user_delete',
      targetType: 'user',
      targetId: targetUserId.toString(),
      reason,
      metadata: { deletedEmail: targetEmail },
      ...meta,
    })
    await UserModel.deleteOne({ _id: targetUserId })
    return { message: 'User account permanently deleted.', accountStatus: 'deleted' }
  } else if (action === 'block') {
    user.accountStatus = 'blocked'
    user.restrictedAt = now
    user.restrictedBy = toObjectId(actor.userId, 'actorUserId')
    user.statusReason = reason
  } else if (action === 'restrict') {
    user.accountStatus = 'restricted'
    user.restrictedAt = now
    user.restrictedBy = toObjectId(actor.userId, 'actorUserId')
    user.statusReason = reason
  } else if (action === 'suspend') {
    user.accountStatus = 'suspended'
    user.restrictedAt = now
    user.restrictedBy = toObjectId(actor.userId, 'actorUserId')
    user.statusReason = reason
  } else {
    user.accountStatus = 'active'
    user.statusReason = undefined
    user.restrictedAt = undefined
    user.restrictedBy = undefined
  }
  await user.save()

  if (action === 'block' || action === 'restrict' || action === 'suspend') {
    await revokeAllUserSessions(user._id, `platform_${action}`)
  }

  await recordAuditLog({
    scope: 'platform',
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: `platform.user_${action}`,
    targetType: 'user',
    targetId: user._id.toString(),
    reason,
    ...meta,
  })

  return { message: `User account ${action} action completed.`, accountStatus: user.accountStatus }
}

export async function updatePlatformUser(
  actor: AuthContext,
  userId: string,
  input: {
    fullName?: string
    organizationId?: string | null
    role?: 'admin' | 'manager' | 'employee'
    designation?: string
    departmentId?: string | null
  },
  meta: RequestMeta = {},
) {
  const user = await UserModel.findOne({
    _id: toObjectId(userId, 'userId'),
    isSuperadmin: false,
    deletedAt: { $exists: false },
  })
  if (!user) {
    throw new AppError(404, 'User account not found.', 'NOT_FOUND')
  }

  if (input.fullName !== undefined) {
    const trimmed = input.fullName.trim()
    const parts = trimmed.split(/\s+/).filter(Boolean)
    user.fullName = trimmed
    user.firstName = parts[0] || trimmed
    user.lastName = parts.slice(1).join(' ')
    await user.save()
  }

  let membership = await MembershipModel.findOne({
    userId: user._id,
    status: { $ne: 'removed' },
  }).sort({ createdAt: 1 })

  const oldOrgId = membership?.organizationId?.toString()
  const oldRole = membership?.role
  let membershipChanged = false

  const clearOrgReferences = async (targetMembershipId: mongoose.Types.ObjectId, orgId: mongoose.Types.ObjectId) => {
    await Promise.all([
      ProjectModel.updateMany(
        { organizationId: orgId, managerMembershipId: targetMembershipId },
        { $unset: { managerMembershipId: 1 } },
      ),
      ProjectMemberModel.deleteMany({ organizationId: orgId, membershipId: targetMembershipId }),
      TaskModel.updateMany(
        { organizationId: orgId, assigneeMembershipId: targetMembershipId, status: { $nin: ['completed', 'cancelled'] } },
        { $unset: { assigneeMembershipId: 1 } },
      ),
      TaskModel.updateMany(
        { organizationId: orgId, reviewerMembershipId: targetMembershipId },
        { $unset: { reviewerMembershipId: 1 } },
      ),
      DepartmentModel.updateMany(
        { organizationId: orgId, leadMembershipId: targetMembershipId },
        { $unset: { leadMembershipId: 1 } },
      ),
      TeamModel.updateMany(
        { organizationId: orgId, leadMembershipId: targetMembershipId },
        { $unset: { leadMembershipId: 1 } },
      ),
      MembershipModel.updateMany(
        { organizationId: orgId, managerMembershipId: targetMembershipId },
        { $unset: { managerMembershipId: 1 } },
      ),
    ])
  }

  if (input.organizationId === null) {
    if (membership) {
      await clearOrgReferences(membership._id, membership.organizationId)
      await MembershipModel.updateMany(
        { userId: user._id, status: { $ne: 'removed' } },
        {
          $set: { status: 'removed' },
          $unset: { departmentId: 1, teamId: 1, managerMembershipId: 1, courseDomains: 1 },
        },
      )
      await CourseRequestModel.updateMany(
        { employeeUserId: user._id, status: { $in: ['pending_routing', 'pending_manager'] } },
        {
          $set: { status: 'pending_routing' },
          $unset: { organizationId: 1, employeeMembershipId: 1, assignedManagerMembershipId: 1 },
        },
      )
      membership = null
      membershipChanged = true
    }
  } else if (input.organizationId !== undefined) {
    const orgId = toObjectId(input.organizationId, 'organizationId')
    const org = await OrganizationModel.findById(orgId)
    if (!org) {
      throw new AppError(404, 'Target organization not found.', 'NOT_FOUND')
    }
    if (!membership || membership.organizationId.toString() !== org._id.toString()) {
      if (membership) {
        await clearOrgReferences(membership._id, membership.organizationId)
      }
      await MembershipModel.updateMany(
        { userId: user._id, organizationId: { $ne: org._id }, status: { $ne: 'removed' } },
        {
          $set: { status: 'removed' },
          $unset: { departmentId: 1, teamId: 1, managerMembershipId: 1, courseDomains: 1 },
        },
      )
      const existingTarget = await MembershipModel.findOne({
        organizationId: org._id,
        userId: user._id,
      })
      if (existingTarget) {
        existingTarget.status = 'active'
        existingTarget.departmentId = undefined
        existingTarget.teamId = undefined
        existingTarget.managerMembershipId = undefined
        existingTarget.courseDomains = []
        existingTarget.joinedAt = new Date()
        if (input.role !== undefined) existingTarget.role = input.role
        if (input.designation !== undefined) existingTarget.designation = input.designation.trim() || undefined
        membership = await existingTarget.save()
      } else {
        membership = await MembershipModel.create({
          organizationId: org._id,
          userId: user._id,
          role: input.role ?? 'employee',
          designation: input.designation?.trim() || undefined,
          courseDomains: [],
          status: 'active',
        })
      }
      membershipChanged = true
    }
  }

  if (membership) {
    if (input.role !== undefined && membership.role !== input.role) {
      if (membership.role === 'manager' && input.role !== 'manager') {
        await Promise.all([
          ProjectModel.updateMany(
            { organizationId: membership.organizationId, managerMembershipId: membership._id },
            { $unset: { managerMembershipId: 1 } },
          ),
          TaskModel.updateMany(
            { organizationId: membership.organizationId, reviewerMembershipId: membership._id },
            { $unset: { reviewerMembershipId: 1 } },
          ),
          MembershipModel.updateMany(
            { organizationId: membership.organizationId, managerMembershipId: membership._id },
            { $unset: { managerMembershipId: 1 } },
          ),
          CourseRequestModel.updateMany(
            {
              organizationId: membership.organizationId,
              assignedManagerMembershipId: membership._id,
              status: 'pending_manager',
            },
            { $set: { status: 'pending_routing' }, $unset: { assignedManagerMembershipId: 1 } },
          ),
        ])
      }
      membership.role = input.role
      if (input.role !== 'manager') membership.courseDomains = []
      membershipChanged = true
    }
    if (input.designation !== undefined) {
      membership.designation = input.designation.trim() || undefined
    }
    if (input.departmentId === null) {
      membership.departmentId = undefined
    } else if (input.departmentId !== undefined) {
      const dept = await DepartmentModel.findOne({
        _id: toObjectId(input.departmentId, 'departmentId'),
        organizationId: membership.organizationId,
        status: 'active',
      })
      if (!dept) {
        throw new AppError(400, 'Invalid department for the selected organization.', 'INVALID_DEPARTMENT')
      }
      membership.departmentId = dept._id
    }
    await membership.save()

    // Sync any unassigned or previous-org pending course requests for this employee (e.g. EMP 23)
    await CourseRequestModel.updateMany(
      {
        employeeUserId: user._id,
        status: { $in: ['pending_routing', 'pending_manager'] },
        $or: [
          { organizationId: { $exists: false } },
          { organizationId: null },
          { organizationId: { $ne: membership.organizationId } },
        ],
      },
      {
        $set: {
          organizationId: membership.organizationId,
          employeeMembershipId: membership._id,
          status: 'pending_routing',
        },
        $unset: { assignedManagerMembershipId: 1 },
      },
    )
  } else if (input.role !== undefined || input.designation !== undefined || input.departmentId) {
    throw new AppError(400, 'Assign an organization before setting role, designation, or department.', 'ORGANIZATION_REQUIRED')
  }

  if (membershipChanged || oldRole !== membership?.role) {
    await revokeAllUserSessions(user._id, 'platform_membership_updated')
  }

  const updatePayload = {
    userId: user._id.toString(),
    fullName: user.fullName,
    organizationId: membership?.organizationId?.toString(),
    role: membership?.role,
  }
  if (oldOrgId) emitOrganizationEvent(oldOrgId, 'member:updated', updatePayload)
  if (membership?.organizationId && membership.organizationId.toString() !== oldOrgId) {
    emitOrganizationEvent(membership.organizationId.toString(), 'member:updated', updatePayload)
  }
  emitUserEvent(user._id.toString(), 'member:updated', updatePayload)
  emitPlatformEvent('member:updated', updatePayload)

  await recordAuditLog({
    scope: 'platform',
    organizationId: membership?.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: 'platform.user_updated',
    targetType: 'user',
    targetId: user._id.toString(),
    metadata: {
      fullName: user.fullName,
      role: membership?.role,
      organizationId: membership?.organizationId?.toString(),
    },
    ...meta,
  })

  return {
    id: user._id.toString(),
    fullName: user.fullName,
    email: user.email,
    accountStatus: user.accountStatus,
    role: membership?.role ?? 'employee',
    designation: membership?.designation,
    organizationId: membership?.organizationId?.toString(),
  }
}

export async function getPlatformHierarchy() {
  const [orgs, memberships] = await Promise.all([
    OrganizationModel.find({ status: { $ne: 'archived' } }).sort({ name: 1 }).lean(),
    MembershipModel.find({ status: { $ne: 'removed' } })
      .populate<{ userId: { _id: mongoose.Types.ObjectId; fullName: string; email: string; phone?: string; avatarUrl?: string } }>(
        'userId',
        'fullName email phone avatarUrl',
      )
      .populate<{ departmentId: { _id: mongoose.Types.ObjectId; name: string } }>(
        'departmentId',
        'name',
      )
      .lean(),
  ])

  const membersByOrg = new Map<string, typeof memberships>()
  for (const membership of memberships) {
    const key = membership.organizationId.toString()
    const bucket = membersByOrg.get(key)
    if (bucket) bucket.push(membership)
    else membersByOrg.set(key, [membership])
  }

  return orgs.map((org) => {
    const orgMembers = membersByOrg.get(org._id.toString()) ?? []
    return {
      organizationId: org._id.toString(),
      organizationName: org.name,
      status: org.status,
      members: orgMembers.map((m) => ({
        membershipId: m._id.toString(),
        userId: m.userId?._id?.toString(),
        fullName: m.userId?.fullName,
        email: m.userId?.email,
        phone: m.userId?.phone,
        avatarUrl: m.userId?.avatarUrl,
        role: m.role,
        designation: m.designation,
        departmentId: m.departmentId?._id?.toString(),
        departmentName: m.departmentId?.name,
        managerMembershipId: m.managerMembershipId?.toString(),
        status: m.status,
      })),
    }
  })
}

export async function listPlatformAuditLogs(query: Record<string, unknown>) {
  const { page, limit, skip } = parsePagination(query, {
    allowedSortFields: ['createdAt'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = {}
  if (typeof query.scope === 'string' && ['platform', 'organization'].includes(query.scope)) {
    filter.scope = query.scope
  }
  if (typeof query.organizationId === 'string' && mongoose.Types.ObjectId.isValid(query.organizationId)) {
    filter.organizationId = new mongoose.Types.ObjectId(query.organizationId)
  }
  if (typeof query.action === 'string' && query.action.trim()) {
    filter.action = query.action.trim()
  }

  const [items, total] = await Promise.all([
    AuditLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AuditLogModel.countDocuments(filter),
  ])

  return {
    items: items.map((log) => ({
      id: log._id.toString(),
      scope: log.scope,
      organizationId: log.organizationId?.toString(),
      actorUserId: log.actorUserId?.toString(),
      actorEmail: log.actorEmail,
      actorRole: log.actorRole,
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      reason: log.reason,
      metadata: log.metadata,
      requestId: log.requestId,
      createdAt: log.createdAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function getPlatformSettings() {
  const existing = await PlatformSettingsModel.findOne({ key: 'default' })
  if (existing) {
    return {
      organizationSignup: existing.organizationSignup,
      defaultAccountStatus: existing.defaultAccountStatus,
      sessionDurationHours: existing.sessionDurationHours,
      auditRetentionMonths: existing.auditRetentionMonths,
    }
  }
  const created = await PlatformSettingsModel.create({ key: 'default' })
  return {
    organizationSignup: created.organizationSignup,
    defaultAccountStatus: created.defaultAccountStatus,
    sessionDurationHours: created.sessionDurationHours,
    auditRetentionMonths: created.auditRetentionMonths,
  }
}

export async function updatePlatformSettings(
  actor: AuthContext,
  input: Partial<{
    organizationSignup: 'invite-only' | 'open'
    defaultAccountStatus: 'active' | 'pending'
    sessionDurationHours: number
    auditRetentionMonths: number
  }>,
  meta: RequestMeta = {},
) {
  const updated = await PlatformSettingsModel.findOneAndUpdate(
    { key: 'default' },
    {
      $set: {
        ...input,
        updatedByUserId: toObjectId(actor.userId, 'actorUserId'),
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  )

  await recordAuditLog({
    scope: 'platform',
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: 'platform.settings_updated',
    targetType: 'platformSettings',
    targetId: 'default',
    metadata: input as Record<string, unknown>,
    ...meta,
  })

  return {
    organizationSignup: updated.organizationSignup,
    defaultAccountStatus: updated.defaultAccountStatus,
    sessionDurationHours: updated.sessionDurationHours,
    auditRetentionMonths: updated.auditRetentionMonths,
  }
}

export async function listPlans() {
  const plans = await PlanModel.find().sort({ createdAt: 1 }).lean()
  return plans.map((p) => ({
    id: p._id.toString(),
    code: p.code,
    name: p.name,
    description: p.description,
    maxUsers: p.maxUsers,
    maxProjects: p.maxProjects,
    maxStorageMb: p.maxStorageMb,
    features: p.features,
    isActive: p.isActive,
  }))
}

export async function createPlan(
  actor: AuthContext,
  input: {
    code: string
    name: string
    description?: string
    maxUsers: number
    maxProjects: number
    maxStorageMb: number
    features?: string[]
  },
  meta: RequestMeta = {},
) {
  const plan = await PlanModel.create({
    ...input,
    code: input.code.trim().toLowerCase(),
    name: input.name.trim(),
    isActive: true,
  })
  await recordAuditLog({
    scope: 'platform',
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: 'platform.plan_created',
    targetType: 'plan',
    targetId: plan._id.toString(),
    ...meta,
  })
  return {
    id: plan._id.toString(),
    code: plan.code,
    name: plan.name,
    maxUsers: plan.maxUsers,
    maxProjects: plan.maxProjects,
    maxStorageMb: plan.maxStorageMb,
    features: plan.features,
    isActive: plan.isActive,
  }
}

export async function assignOrganizationSubscription(
  actor: AuthContext,
  organizationId: string,
  planId: string,
  status: 'trial' | 'active' | 'past_due' | 'suspended' | 'cancelled' = 'active',
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const planObjectId = toObjectId(planId, 'planId')

  const [org, plan] = await Promise.all([
    OrganizationModel.findById(orgObjectId),
    PlanModel.findById(planObjectId),
  ])
  if (!org) throw new AppError(404, 'Organization not found.', 'NOT_FOUND')
  if (!plan || !plan.isActive) throw new AppError(404, 'Active plan not found.', 'NOT_FOUND')

  const sub = await SubscriptionModel.findOneAndUpdate(
    { organizationId: org._id },
    { $set: { planId: plan._id, status, startsAt: new Date() } },
    { upsert: true, returnDocument: 'after' },
  )
  org.subscriptionId = sub._id
  await org.save()

  await recordAuditLog({
    scope: 'platform',
    organizationId: org._id,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: 'superadmin',
    action: 'platform.subscription_updated',
    targetType: 'subscription',
    targetId: sub._id.toString(),
    metadata: { planId: plan._id.toString(), status },
    ...meta,
  })

  return {
    id: sub._id.toString(),
    organizationId: org._id.toString(),
    planId: plan._id.toString(),
    status: sub.status,
  }
}

export async function listPlatformInvitations(query: Record<string, unknown>) {
  const { page, limit, skip } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'expiresAt'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = {}
  if (typeof query.organizationId === 'string' && mongoose.Types.ObjectId.isValid(query.organizationId)) {
    filter.organizationId = new mongoose.Types.ObjectId(query.organizationId)
  }
  if (typeof query.status === 'string' && ['pending', 'accepted', 'revoked', 'expired'].includes(query.status)) {
    filter.status = query.status
  }

  const [items, total] = await Promise.all([
    InvitationModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate<{ organizationId: { _id: mongoose.Types.ObjectId; name: string } }>('organizationId', 'name')
      .lean(),
    InvitationModel.countDocuments(filter),
  ])

  return {
    items: items.map((inv) => ({
      id: inv._id.toString(),
      email: inv.email,
      role: inv.role,
      organizationId: inv.organizationId?._id?.toString(),
      organizationName: inv.organizationId?.name,
      status: inv.status,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

