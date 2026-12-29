import mongoose from 'mongoose'
import { assertSameOrganization } from '../middleware/authorize.js'
import { AttachmentModel } from '../models/Attachment.js'
import { MembershipModel } from '../models/Membership.js'
import { ProjectModel, type ProjectDocument, type ProjectPriority, type ProjectStatus } from '../models/Project.js'
import { ProjectMemberModel, type ProjectAssignmentRole } from '../models/ProjectMember.js'
import { TaskModel } from '../models/Task.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { toObjectId } from '../utils/validation.js'
import { createNotification, emitWorkspaceEvent, recordActivityEvent, recordAuditLog } from './auditService.js'
import { deletePrivateUpload, savePrivateUpload } from './uploadService.js'

interface RequestMeta {
  requestId?: string
  ipAddress?: string
  userAgent?: string
}

async function computeProjectProgressMap(
  organizationId: mongoose.Types.ObjectId,
  projectIds: mongoose.Types.ObjectId[],
) {
  if (projectIds.length === 0) return new Map<string, { totalTasks: number; completedTasks: number; progressPercent: number }>()

  const rows = await TaskModel.aggregate<{
    _id: { projectId: mongoose.Types.ObjectId; status: string }
    count: number
  }>([
    {
      $match: {
        organizationId,
        projectId: { $in: projectIds },
        deletedAt: { $exists: false },
        status: { $ne: 'cancelled' },
      },
    },
    { $group: { _id: { projectId: '$projectId', status: '$status' }, count: { $sum: 1 } } },
  ])

  const map = new Map<string, { totalTasks: number; completedTasks: number; progressPercent: number }>()
  for (const row of rows) {
    const key = row._id.projectId.toString()
    const current = map.get(key) ?? { totalTasks: 0, completedTasks: 0, progressPercent: 0 }
    current.totalTasks += row.count
    if (row._id.status === 'completed') {
      current.completedTasks += row.count
    }
    map.set(key, current)
  }

  for (const [, stat] of map) {
    stat.progressPercent =
      stat.totalTasks > 0 ? Math.round((stat.completedTasks / stat.totalTasks) * 100) : 0
  }
  return map
}

export async function assertProjectReadableByActor(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const projObjectId = toObjectId(projectId, 'projectId')

  const project = await ProjectModel.findOne({
    _id: projObjectId,
    deletedAt: { $exists: false },
  })
  if (!project) {
    throw new AppError(404, 'Project not found.', 'NOT_FOUND')
  }
  assertSameOrganization(project.organizationId, orgObjectId, 'project')

  if (actor.isSuperadmin || actor.membership?.role === 'admin') {
    return project
  }

  const membershipId = actor.membership?._id
  if (!membershipId) {
    throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')
  }

  if (project.managerMembershipId?.toString() === membershipId.toString()) {
    return project
  }

  const participant = await ProjectMemberModel.exists({
    organizationId: orgObjectId,
    projectId: project._id,
    membershipId,
  })
  if (!participant) {
    // Also allow if employee has an assigned task in this project
    const assignedTask = await TaskModel.exists({
      organizationId: orgObjectId,
      projectId: project._id,
      assigneeMembershipId: membershipId,
      deletedAt: { $exists: false },
    })
    if (!assignedTask) {
      throw new AppError(403, 'You do not have access to this project.', 'FORBIDDEN')
    }
  }

  return project
}

export async function listOrganizationProjects(
  actor: AuthContext,
  organizationId: string,
  query: Record<string, unknown>,
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const { page, limit, skip, sortBy, sortOrder } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'endDate', 'priority', 'name', 'status'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = {
    organizationId: orgObjectId,
    deletedAt: { $exists: false },
  }

  if (typeof query.status === 'string' && ['planned', 'active', 'on_hold', 'completed', 'archived'].includes(query.status)) {
    filter.status = query.status
  }
  if (typeof query.priority === 'string' && ['low', 'medium', 'high', 'critical'].includes(query.priority)) {
    filter.priority = query.priority
  }
  if (typeof query.q === 'string' && query.q.trim()) {
    const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.name = { $regex: escaped, $options: 'i' }
  }

  if (!actor.isSuperadmin && actor.membership?.role !== 'admin') {
    const membershipId = actor.membership?._id
    if (!membershipId) {
      throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')
    }
    const [memberProjectIds, taskProjectIds] = await Promise.all([
      ProjectMemberModel.distinct('projectId', {
        organizationId: orgObjectId,
        membershipId,
      }),
      TaskModel.distinct('projectId', {
        organizationId: orgObjectId,
        assigneeMembershipId: membershipId,
        deletedAt: { $exists: false },
      }),
    ])
    filter.$or = [
      { managerMembershipId: membershipId },
      { _id: { $in: [...memberProjectIds, ...taskProjectIds] } },
    ]
  }

  const [projects, total] = await Promise.all([
    ProjectModel.find(filter)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    ProjectModel.countDocuments(filter),
  ])

  const progressMap = await computeProjectProgressMap(
    orgObjectId,
    projects.map((p) => p._id),
  )

  return {
    items: projects.map((p) => {
      const progress = progressMap.get(p._id.toString()) ?? {
        totalTasks: 0,
        completedTasks: 0,
        progressPercent: 0,
      }
      return {
        id: p._id.toString(),
        organizationId: p.organizationId.toString(),
        name: p.name,
        description: p.description,
        startDate: p.startDate,
        endDate: p.endDate,
        priority: p.priority,
        status: p.status,
        managerMembershipId: p.managerMembershipId?.toString(),
        ...progress,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      }
    }),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function createProject(
  actor: AuthContext,
  organizationId: string,
  input: {
    name: string
    description?: string
    startDate?: Date
    endDate?: Date
    priority?: ProjectPriority
    status?: ProjectStatus
    managerMembershipId?: string
    participantMembershipIds?: string[]
  },
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  if (!actor.isSuperadmin && actor.membership?.role === 'employee') {
    throw new AppError(403, 'Employees cannot create projects.', 'FORBIDDEN')
  }

  let managerMembershipObjectId: mongoose.Types.ObjectId | undefined
  if (actor.membership?.role === 'manager') {
    managerMembershipObjectId = actor.membership._id as mongoose.Types.ObjectId
  } else if (input.managerMembershipId) {
    managerMembershipObjectId = toObjectId(input.managerMembershipId, 'managerMembershipId')
    const manager = await MembershipModel.findOne({
      _id: managerMembershipObjectId,
      organizationId: orgObjectId,
      role: { $in: ['admin', 'manager'] },
      status: 'active',
    })
    if (!manager) {
      throw new AppError(400, 'Project manager must be an active Admin or Manager in this organization.', 'INVALID_MANAGER')
    }
  }

  const participantIds = [...new Set(input.participantMembershipIds ?? [])].map((id) =>
    toObjectId(id, 'participantMembershipId'),
  )
  const validMembers = participantIds.length
    ? await MembershipModel.find({ _id: { $in: participantIds }, organizationId: orgObjectId, status: 'active' })
    : []
  if (validMembers.length !== participantIds.length) {
    throw new AppError(400, 'All project participants must belong to this organization.', 'INVALID_PARTICIPANT')
  }

  const project = await ProjectModel.create({
    organizationId: orgObjectId,
    name: input.name.trim(),
    description: input.description?.trim(),
    startDate: input.startDate,
    endDate: input.endDate,
    priority: input.priority ?? 'medium',
    status: input.status ?? 'active',
    managerMembershipId: managerMembershipObjectId,
    createdByMembershipId: actor.membership?._id,
  })

  emitWorkspaceEvent(orgObjectId.toString(), project._id.toString(), 'project:updated', {
    id: project._id.toString(),
    organizationId: orgObjectId.toString(),
    change: 'created',
    updatedAt: project.updatedAt,
  })

  if (managerMembershipObjectId) {
    await ProjectMemberModel.updateOne(
      { projectId: project._id, membershipId: managerMembershipObjectId },
      {
        $setOnInsert: {
          organizationId: orgObjectId,
          projectId: project._id,
          membershipId: managerMembershipObjectId,
          assignmentRole: 'lead',
          addedByMembershipId: actor.membership?._id,
        },
      },
      { upsert: true },
    )
  }

  if (validMembers.length > 0) {
    for (const member of validMembers) {
      await ProjectMemberModel.updateOne(
        { projectId: project._id, membershipId: member._id },
        {
          $setOnInsert: {
            organizationId: orgObjectId,
            projectId: project._id,
            membershipId: member._id,
            assignmentRole: 'contributor',
            addedByMembershipId: actor.membership?._id,
          },
        },
        { upsert: true },
      )
      await createNotification({
        organizationId: orgObjectId,
        recipientUserId: member.userId,
        recipientMembershipId: member._id as mongoose.Types.ObjectId,
        type: 'project.assigned',
        title: 'Added to project',
        message: `You have been added to project "${project.name}".`,
        entityType: 'project',
        entityId: project._id.toString(),
      })
    }
  }

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'project.created',
    targetType: 'project',
    targetId: project._id.toString(),
    ...meta,
  })

  await recordActivityEvent({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id as mongoose.Types.ObjectId | undefined,
    actorName: actor.fullName,
    action: 'project.created',
    entityType: 'project',
    entityId: project._id.toString(),
    summary: `${actor.fullName} created project "${project.name}"`,
  })

  return {
    id: project._id.toString(),
    organizationId: project.organizationId.toString(),
    name: project.name,
    description: project.description,
    startDate: project.startDate,
    endDate: project.endDate,
    priority: project.priority,
    status: project.status,
    managerMembershipId: project.managerMembershipId?.toString(),
    totalTasks: 0,
    completedTasks: 0,
    progressPercent: 0,
    createdAt: project.createdAt,
  }
}

export async function updateProject(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  input: {
    name?: string
    description?: string
    startDate?: Date | null
    endDate?: Date | null
    priority?: ProjectPriority
    status?: ProjectStatus
    managerMembershipId?: string | null
  },
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  const previousManagerId = project.managerMembershipId?.toString()

  if (
    !actor.isSuperadmin &&
    actor.membership?.role !== 'admin' &&
    project.managerMembershipId?.toString() !== actor.membership?._id.toString()
  ) {
    throw new AppError(403, 'Only Admins or the assigned Project Manager can update this project.', 'FORBIDDEN')
  }

  if (input.name !== undefined) project.name = input.name.trim()
  if (input.description !== undefined) project.description = input.description.trim()
  if (input.startDate !== undefined) project.startDate = input.startDate ?? undefined
  if (input.endDate !== undefined) project.endDate = input.endDate ?? undefined
  if (input.priority !== undefined) project.priority = input.priority
  if (input.status !== undefined) {
    project.status = input.status
    project.archivedAt = input.status === 'archived' ? new Date() : undefined
  }
  if (input.managerMembershipId !== undefined) {
    if (!actor.isSuperadmin && actor.membership?.role !== 'admin') {
      throw new AppError(403, 'Only Organization Admins can reassign the project manager.', 'FORBIDDEN')
    }
    if (input.managerMembershipId === null) {
      project.managerMembershipId = undefined
    } else {
      const mgrId = toObjectId(input.managerMembershipId, 'managerMembershipId')
      const mgr = await MembershipModel.findOne({
        _id: mgrId,
        organizationId: orgObjectId,
        role: { $in: ['admin', 'manager'] },
        status: 'active',
      })
      if (!mgr) throw new AppError(400, 'Invalid project manager for this organization.', 'INVALID_MANAGER')
      project.managerMembershipId = mgr._id
    }
  }
  await project.save()

  if (input.managerMembershipId !== undefined && previousManagerId !== project.managerMembershipId?.toString()) {
    if (previousManagerId) {
      await ProjectMemberModel.deleteOne(
        { projectId: project._id, membershipId: previousManagerId, assignmentRole: 'lead' },
      )
    }
    if (project.managerMembershipId) {
      await ProjectMemberModel.updateOne(
        { projectId: project._id, membershipId: project.managerMembershipId },
        { $set: { assignmentRole: 'lead' }, $setOnInsert: {
          organizationId: orgObjectId, projectId: project._id, membershipId: project.managerMembershipId,
          addedByMembershipId: actor.membership?._id,
        } },
        { upsert: true },
      )
    }
  }

  emitWorkspaceEvent(orgObjectId.toString(), project._id.toString(), 'project:updated', {
    id: project._id.toString(),
    organizationId: orgObjectId.toString(),
    change: 'updated',
    updatedAt: project.updatedAt,
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'project.updated',
    targetType: 'project',
    targetId: project._id.toString(),
    ...meta,
  })

  const progressMap = await computeProjectProgressMap(orgObjectId, [project._id])
  const progress = progressMap.get(project._id.toString()) ?? {
    totalTasks: 0,
    completedTasks: 0,
    progressPercent: 0,
  }

  return {
    id: project._id.toString(),
    organizationId: project.organizationId.toString(),
    name: project.name,
    description: project.description,
    startDate: project.startDate,
    endDate: project.endDate,
    priority: project.priority,
    status: project.status,
    managerMembershipId: project.managerMembershipId?.toString(),
    ...progress,
    updatedAt: project.updatedAt,
  }
}

export async function softDeleteProject(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  meta: RequestMeta = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  if (!actor.isSuperadmin && actor.membership?.role !== 'admin') {
    throw new AppError(403, 'Only Organization Admins can delete projects.', 'FORBIDDEN')
  }

  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  project.deletedAt = new Date()
  project.deletedBy = toObjectId(actor.userId, 'actorUserId')
  await project.save()

  emitWorkspaceEvent(orgObjectId.toString(), project._id.toString(), 'project:updated', {
    id: project._id.toString(),
    organizationId: orgObjectId.toString(),
    change: 'deleted',
    updatedAt: project.updatedAt,
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'project.deleted',
    targetType: 'project',
    targetId: project._id.toString(),
    ...meta,
  })

  return { message: 'Project archived and removed from active workspace.' }
}

export async function addProjectMember(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  membershipId: string,
  assignmentRole: ProjectAssignmentRole = 'contributor',
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)

  if (
    !actor.isSuperadmin &&
    actor.membership?.role !== 'admin' &&
    project.managerMembershipId?.toString() !== actor.membership?._id.toString()
  ) {
    throw new AppError(403, 'Only Admins or the assigned Project Manager can manage project members.', 'FORBIDDEN')
  }

  const member = await MembershipModel.findOne({
    _id: toObjectId(membershipId, 'membershipId'),
    organizationId: orgObjectId,
    status: 'active',
  })
  if (!member) {
    throw new AppError(400, 'Member does not belong to this organization.', 'INVALID_MEMBER')
  }

  const record = await ProjectMemberModel.findOneAndUpdate(
    { projectId: project._id, membershipId: member._id },
    {
      $set: { assignmentRole },
      $setOnInsert: {
        organizationId: orgObjectId,
        projectId: project._id,
        membershipId: member._id,
        addedByMembershipId: actor.membership?._id,
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  emitWorkspaceEvent(orgObjectId.toString(), project._id.toString(), 'project:updated', {
    id: project._id.toString(),
    organizationId: orgObjectId.toString(),
    change: 'members',
    updatedAt: new Date(),
  })

  return {
    id: record._id.toString(),
    projectId: project._id.toString(),
    membershipId: member._id.toString(),
    assignmentRole: record.assignmentRole,
  }
}

export async function listProjectMembers(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  const members = await ProjectMemberModel.find({
    organizationId: project.organizationId,
    projectId: project._id,
  })
    .populate<{
      membershipId: {
        _id: mongoose.Types.ObjectId
        role: string
        designation?: string
        userId: { _id: mongoose.Types.ObjectId; fullName: string; email: string }
      }
    }>({
      path: 'membershipId',
      populate: { path: 'userId', select: 'fullName email' },
    })
    .lean()

  return members.map((pm) => ({
    id: pm._id.toString(),
    membershipId: pm.membershipId?._id?.toString(),
    fullName: pm.membershipId?.userId?.fullName,
    email: pm.membershipId?.userId?.email,
    orgRole: pm.membershipId?.role,
    designation: pm.membershipId?.designation,
    assignmentRole: pm.assignmentRole,
  }))
}

function assertProjectManagerPermission(actor: AuthContext, project: ProjectDocument): void {
  const isAdmin = actor.isSuperadmin || actor.membership?.role === 'admin'
  const isAssignedManager =
    actor.membership?.role === 'manager' &&
    project.managerMembershipId?.toString() === actor.membership._id.toString()
  if (!isAdmin && !isAssignedManager) {
    throw new AppError(403, 'Only Admins or the assigned Project Manager can manage project documents.', 'FORBIDDEN')
  }
  if (!actor.membership && !actor.isSuperadmin) {
    throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')
  }
}

function serializeProjectAttachment(attachment: {
  _id: mongoose.Types.ObjectId
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt: Date
}) {
  return {
    id: attachment._id.toString(),
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    createdAt: attachment.createdAt,
  }
}

export async function listProjectAttachments(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  const attachments = await AttachmentModel.find({
    organizationId: project.organizationId,
    projectId: project._id,
    taskId: { $exists: false },
    deletedAt: { $exists: false },
  })
    .sort({ createdAt: -1 })
    .lean()
  return { items: attachments.map(serializeProjectAttachment) }
}

export async function uploadProjectAttachment(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  file: Express.Multer.File,
  meta: RequestMeta = {},
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  assertProjectManagerPermission(actor, project)
  if (!actor.membership) throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')

  const stored = await savePrivateUpload(file)
  let attachment
  try {
    attachment = await AttachmentModel.create({
      organizationId: project.organizationId,
      projectId: project._id,
      uploaderMembershipId: actor.membership._id,
      storageKey: stored.storageKey,
      originalName: stored.originalName,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      scanStatus: 'clean',
    })
    project.documents.push({
      attachmentId: attachment._id,
      title: attachment.originalName,
      addedAt: attachment.createdAt,
    })
    await project.save()
  } catch (error) {
    if (attachment) await AttachmentModel.deleteOne({ _id: attachment._id })
    await deletePrivateUpload(stored.storageKey)
    throw error
  }

  const serialized = serializeProjectAttachment(attachment)
  emitWorkspaceEvent(project.organizationId.toString(), project._id.toString(), 'project:updated', {
    id: project._id.toString(),
    organizationId: project.organizationId.toString(),
    change: 'documents',
    attachment: serialized,
    updatedAt: project.updatedAt,
  })
  await recordAuditLog({
    scope: 'organization',
    organizationId: project.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'project.attachment_uploaded',
    targetType: 'attachment',
    targetId: attachment._id.toString(),
    metadata: { projectId: project._id.toString(), mimeType: attachment.mimeType, sizeBytes: attachment.sizeBytes },
    ...meta,
  })
  await recordActivityEvent({
    scope: 'organization',
    organizationId: project.organizationId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership._id,
    actorName: actor.fullName,
    action: 'project.attachment_uploaded',
    entityType: 'project',
    entityId: project._id.toString(),
    summary: `${actor.fullName} uploaded a document to project "${project.name}"`,
    metadata: { attachmentId: attachment._id.toString() },
  })
  return serialized
}

export async function deleteProjectAttachment(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  attachmentId: string,
  meta: RequestMeta = {},
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  assertProjectManagerPermission(actor, project)
  const attachment = await AttachmentModel.findOne({
    _id: toObjectId(attachmentId, 'attachmentId'),
    organizationId: project.organizationId,
    projectId: project._id,
    taskId: { $exists: false },
    deletedAt: { $exists: false },
  }).select('+storageKey')
  if (!attachment) throw new AppError(404, 'Project attachment not found.', 'NOT_FOUND')

  await AttachmentModel.deleteOne({ _id: attachment._id })
  await ProjectModel.updateOne(
    { _id: project._id },
    { $pull: { documents: { attachmentId: attachment._id } } },
  )
  await deletePrivateUpload(attachment.storageKey)

  emitWorkspaceEvent(project.organizationId.toString(), project._id.toString(), 'project:updated', {
    id: project._id.toString(),
    organizationId: project.organizationId.toString(),
    change: 'documents',
    removedAttachmentId: attachment._id.toString(),
    updatedAt: project.updatedAt,
  })
  await recordAuditLog({
    scope: 'organization',
    organizationId: project.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'project.attachment_deleted',
    targetType: 'attachment',
    targetId: attachment._id.toString(),
    metadata: { projectId: project._id.toString() },
    ...meta,
  })
  await recordActivityEvent({
    scope: 'organization',
    organizationId: project.organizationId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id,
    actorName: actor.fullName,
    action: 'project.attachment_deleted',
    entityType: 'project',
    entityId: project._id.toString(),
    summary: `${actor.fullName} removed a document from project "${project.name}"`,
    metadata: { attachmentId: attachment._id.toString() },
  })
  return { ok: true }
}

