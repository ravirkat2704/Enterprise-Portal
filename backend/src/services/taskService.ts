import mongoose from 'mongoose'
import { assertSameOrganization } from '../middleware/authorize.js'
import { AttachmentModel } from '../models/Attachment.js'
import { AuditLogModel } from '../models/AuditLog.js'
import { CommentModel } from '../models/Comment.js'
import { MembershipModel } from '../models/Membership.js'
import { OrganizationModel } from '../models/Organization.js'
import { ProjectModel } from '../models/Project.js'
import { TaskModel, type TaskPriority, type TaskStatus } from '../models/Task.js'
import { TaskDependencyModel } from '../models/TaskDependency.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { sanitizePlainText } from '../utils/sanitize.js'
import { toObjectId } from '../utils/validation.js'
import {
  createNotification,
  emitProjectEvent,
  emitWorkspaceEvent,
  recordActivityEvent,
  recordAuditLog,
} from './auditService.js'
import { assertProjectReadableByActor } from './projectService.js'
import { deletePrivateUpload, readPrivateUpload, savePrivateUpload } from './uploadService.js'

interface RequestMeta {
  requestId?: string
  ipAddress?: string
  userAgent?: string
}

const ALLOWED_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  todo: ['in_progress', 'cancelled'],
  in_progress: ['review', 'cancelled'],
  review: ['completed', 'changes_requested', 'cancelled'],
  changes_requested: ['in_progress', 'cancelled'],
  completed: [],
  cancelled: [],
}

function serializeTask(task: {
  _id: mongoose.Types.ObjectId
  organizationId: mongoose.Types.ObjectId
  projectId: mongoose.Types.ObjectId
  title: string
  description?: string
  assigneeMembershipId?: mongoose.Types.ObjectId
  creatorMembershipId?: mongoose.Types.ObjectId
  reviewerMembershipId?: mongoose.Types.ObjectId
  priority: TaskPriority
  deadline?: Date
  status: TaskStatus
  parentTaskId?: mongoose.Types.ObjectId
  reviewDecision?: string
  reviewComment?: string
  reviewedAt?: Date
  submittedForReviewAt?: Date
  startedAt?: Date
  completedAt?: Date
  cancelledAt?: Date
  cancelReason?: string
  createdAt: Date
  updatedAt: Date
}) {
  return {
    id: task._id.toString(),
    organizationId: task.organizationId.toString(),
    projectId: task.projectId.toString(),
    title: task.title,
    description: task.description,
    assigneeMembershipId: task.assigneeMembershipId?.toString(),
    creatorMembershipId: task.creatorMembershipId?.toString(),
    reviewerMembershipId: task.reviewerMembershipId?.toString(),
    priority: task.priority,
    deadline: task.deadline,
    status: task.status,
    parentTaskId: task.parentTaskId?.toString(),
    reviewDecision: task.reviewDecision,
    reviewComment: task.reviewComment,
    reviewedAt: task.reviewedAt,
    submittedForReviewAt: task.submittedForReviewAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    cancelledAt: task.cancelledAt,
    cancelReason: task.cancelReason,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  }
}

export async function assertTaskReadableByActor(actor: AuthContext, taskId: string) {
  const orgId = actor.organizationId
  const taskObjectId = toObjectId(taskId, 'taskId')
  const task = await TaskModel.findOne({ _id: taskObjectId, deletedAt: { $exists: false } })
  if (!task) {
    throw new AppError(404, 'Task not found.', 'NOT_FOUND')
  }
  if (!actor.isSuperadmin) {
    if (!orgId) throw new AppError(403, 'Organization scope is required.', 'FORBIDDEN')
    assertSameOrganization(task.organizationId, orgId, 'task')
  }

  const project = await assertProjectReadableByActor(
    actor,
    task.organizationId.toString(),
    task.projectId.toString(),
  )

  if (!actor.isSuperadmin && actor.membership?.role === 'employee') {
    const isAssignee =
      task.assigneeMembershipId?.toString() === actor.membership._id.toString()
    if (!isAssignee) {
      throw new AppError(403, 'Employees can only access their own assigned tasks.', 'FORBIDDEN')
    }
  }

  return { task, project }
}

export async function listProjectTasks(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  query: Record<string, unknown>,
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  const { page, limit, skip, sortBy, sortOrder } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'deadline', 'priority', 'status'],
    defaultSortBy: 'createdAt',
  })

  const filter: Record<string, unknown> = {
    organizationId: project.organizationId,
    projectId: project._id,
    deletedAt: { $exists: false },
  }

  if (
    typeof query.status === 'string' &&
    ['todo', 'in_progress', 'review', 'changes_requested', 'completed', 'cancelled'].includes(query.status)
  ) {
    filter.status = query.status
  }
  if (typeof query.priority === 'string' && ['low', 'medium', 'high', 'critical'].includes(query.priority)) {
    filter.priority = query.priority
  }
  if (
    !actor.isSuperadmin &&
    actor.membership?.role === 'employee'
  ) {
    filter.assigneeMembershipId = actor.membership._id
  }

  const [items, total] = await Promise.all([
    TaskModel.find(filter)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    TaskModel.countDocuments(filter),
  ])

  return {
    items: items.map(serializeTask),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function createTask(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  input: {
    title: string
    description?: string
    assigneeMembershipId?: string
    reviewerMembershipId?: string
    priority?: TaskPriority
    deadline?: Date
    parentTaskId?: string
  },
  meta: RequestMeta = {},
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  const orgObjectId = project.organizationId

  const isAdmin = actor.isSuperadmin || actor.membership?.role === 'admin'
  const isProjectManager =
    actor.membership?.role === 'manager' &&
    project.managerMembershipId?.toString() === actor.membership._id.toString()

  if (!isAdmin && !isProjectManager) {
    throw new AppError(403, 'Only Admins or the assigned Project Manager can create tasks.', 'FORBIDDEN')
  }

  let assigneeObjectId: mongoose.Types.ObjectId | undefined
  let assigneeMember = null
  if (input.assigneeMembershipId) {
    assigneeObjectId = toObjectId(input.assigneeMembershipId, 'assigneeMembershipId')
    assigneeMember = await MembershipModel.findOne({
      _id: assigneeObjectId,
      organizationId: orgObjectId,
      status: 'active',
    })
    if (!assigneeMember) {
      throw new AppError(400, 'Task assignee does not belong to this organization.', 'INVALID_ASSIGNEE')
    }
    if (
      isProjectManager &&
      assigneeMember.role === 'employee' &&
      assigneeMember.managerMembershipId &&
      assigneeMember.managerMembershipId.toString() !== actor.membership?._id.toString()
    ) {
      throw new AppError(
        403,
        'Managers can only assign tasks to employees reporting to them or unassigned within their scope.',
        'FORBIDDEN_ASSIGNEE',
      )
    }
  }

  let reviewerObjectId: mongoose.Types.ObjectId | undefined = project.managerMembershipId
  if (input.reviewerMembershipId) {
    reviewerObjectId = toObjectId(input.reviewerMembershipId, 'reviewerMembershipId')
    const reviewer = await MembershipModel.findOne({
      _id: reviewerObjectId,
      organizationId: orgObjectId,
      role: { $in: ['admin', 'manager'] },
      status: 'active',
    })
    if (!reviewer) {
      throw new AppError(400, 'Reviewer must be an active Admin or Manager in this organization.', 'INVALID_REVIEWER')
    }
  }

  let parentTaskObjectId: mongoose.Types.ObjectId | undefined
  if (input.parentTaskId) {
    parentTaskObjectId = toObjectId(input.parentTaskId, 'parentTaskId')
    const parent = await TaskModel.findOne({
      _id: parentTaskObjectId,
      organizationId: orgObjectId,
      projectId: project._id,
      deletedAt: { $exists: false },
    })
    if (!parent) {
      throw new AppError(400, 'Parent task must belong to the same project.', 'INVALID_PARENT_TASK')
    }
  }

  const defaultPriority = input.priority
    ? input.priority
    : (await OrganizationModel.findById(orgObjectId).select('settings.defaultTaskPriority').lean())
        ?.settings?.defaultTaskPriority ?? 'medium'

  const task = await TaskModel.create({
    organizationId: orgObjectId,
    projectId: project._id,
    title: sanitizePlainText(input.title),
    description: input.description ? sanitizePlainText(input.description) : undefined,
    assigneeMembershipId: assigneeObjectId,
    creatorMembershipId: actor.membership?._id,
    reviewerMembershipId: reviewerObjectId,
    priority: defaultPriority,
    deadline: input.deadline,
    status: 'todo',
    parentTaskId: parentTaskObjectId,
  })

  if (assigneeMember) {
    await createNotification({
      organizationId: orgObjectId,
      recipientUserId: assigneeMember.userId,
      recipientMembershipId: assigneeMember._id as mongoose.Types.ObjectId,
      type: 'task.assigned',
      title: 'New task assigned',
      message: `You were assigned "${task.title}" in project "${project.name}".`,
      entityType: 'task',
      entityId: task._id.toString(),
    })
  }

  const dto = serializeTask(task)
  emitWorkspaceEvent(orgObjectId.toString(), project._id.toString(), 'task:created', dto)

  await recordAuditLog({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'task.created',
    targetType: 'task',
    targetId: task._id.toString(),
    metadata: { projectId: project._id.toString() },
    ...meta,
  })

  await recordActivityEvent({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id as mongoose.Types.ObjectId | undefined,
    actorName: actor.fullName,
    action: 'task.created',
    entityType: 'task',
    entityId: task._id.toString(),
    summary: `${actor.fullName} created task "${task.title}"`,
  })

  return dto
}

export async function updateTaskFields(
  actor: AuthContext,
  taskId: string,
  input: {
    title?: string
    description?: string
    assigneeMembershipId?: string | null
    priority?: TaskPriority
    deadline?: Date | null
  },
  meta: RequestMeta = {},
) {
  const { task, project } = await assertTaskReadableByActor(actor, taskId)
  const isAdmin = actor.isSuperadmin || actor.membership?.role === 'admin'
  const isProjectManager =
    actor.membership?.role === 'manager' &&
    project.managerMembershipId?.toString() === actor.membership._id.toString()

  if (!isAdmin && !isProjectManager) {
    // Employees cannot change assignee, deadline, priority, or project ownership
    if (
      input.assigneeMembershipId !== undefined ||
      input.deadline !== undefined ||
      input.priority !== undefined
    ) {
      throw new AppError(
        403,
        'Employees cannot change task assignee, deadline, or priority.',
        'FORBIDDEN',
      )
    }
    if (task.assigneeMembershipId?.toString() !== actor.membership?._id.toString()) {
      throw new AppError(403, 'You can only edit permitted fields on your own assigned task.', 'FORBIDDEN')
    }
  }

  if (input.title !== undefined) task.title = sanitizePlainText(input.title)
  if (input.description !== undefined) task.description = sanitizePlainText(input.description)

  if (input.priority !== undefined) task.priority = input.priority
  if (input.deadline !== undefined) task.deadline = input.deadline ?? undefined

  if (input.assigneeMembershipId !== undefined) {
    if (input.assigneeMembershipId === null) {
      task.assigneeMembershipId = undefined
    } else {
      const assigneeId = toObjectId(input.assigneeMembershipId, 'assigneeMembershipId')
      const member = await MembershipModel.findOne({
        _id: assigneeId,
        organizationId: task.organizationId,
        status: 'active',
      })
      if (!member) {
        throw new AppError(400, 'Task assignee must belong to this organization.', 'INVALID_ASSIGNEE')
      }
      if (
        actor.membership?.role === 'manager' &&
        member.role === 'employee' &&
        member.managerMembershipId &&
        member.managerMembershipId.toString() !== actor.membership._id.toString()
      ) {
        throw new AppError(
          403,
          'Managers can only assign tasks to their own direct reports or unassigned employees.',
          'FORBIDDEN',
        )
      }
      task.assigneeMembershipId = member._id
    }
  }

  await task.save()
  const dto = serializeTask(task)
  emitWorkspaceEvent(task.organizationId.toString(), task.projectId.toString(), 'task:updated', dto)

  await recordAuditLog({
    scope: 'organization',
    organizationId: task.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'task.updated',
    targetType: 'task',
    targetId: task._id.toString(),
    ...meta,
  })

  return dto
}

export async function transitionTaskStatus(
  actor: AuthContext,
  taskId: string,
  nextStatus: TaskStatus,
  options: { comment?: string; reason?: string } = {},
  meta: RequestMeta = {},
) {
  const { task, project } = await assertTaskReadableByActor(actor, taskId)
  const allowedNext = ALLOWED_TRANSITIONS[task.status] ?? []
  if (!allowedNext.includes(nextStatus)) {
    throw new AppError(
      400,
      `Transition from "${task.status}" to "${nextStatus}" is not allowed.`,
      'INVALID_TASK_TRANSITION',
    )
  }

  const membershipIdStr = actor.membership?._id.toString()
  const isAdmin = actor.isSuperadmin || actor.membership?.role === 'admin'
  const isProjectManager =
    actor.membership?.role === 'manager' &&
    project.managerMembershipId?.toString() === membershipIdStr
  const isAssignedReviewer = Boolean(
    membershipIdStr && task.reviewerMembershipId?.toString() === membershipIdStr,
  )
  const isAssignee = Boolean(
    membershipIdStr && task.assigneeMembershipId?.toString() === membershipIdStr,
  )
  const canReview = isAdmin || isProjectManager || isAssignedReviewer

  if (nextStatus === 'completed' || nextStatus === 'changes_requested') {
    if (!canReview) {
      throw new AppError(
        403,
        'Only the assigned Manager, Reviewer, or Admin can approve or request changes.',
        'REVIEWER_REQUIRED',
      )
    }
  } else if (nextStatus === 'cancelled') {
    if (!isAdmin && !isProjectManager) {
      throw new AppError(403, 'Only Admins or the Project Manager can cancel tasks.', 'FORBIDDEN')
    }
    if (!options.reason || !options.reason.trim()) {
      throw new AppError(400, 'A cancellation reason is required.', 'CANCEL_REASON_REQUIRED')
    }
  } else {
    if (!isAssignee && !canReview) {
      throw new AppError(
        403,
        'Only the assigned employee or a project reviewer can advance this task.',
        'FORBIDDEN',
      )
    }
  }

  // Check predecessor dependencies before moving into in_progress or completed
  if (nextStatus === 'in_progress' || nextStatus === 'completed') {
    const deps = await TaskDependencyModel.find({
      organizationId: task.organizationId,
      dependentTaskId: task._id,
    }).lean()
    if (deps.length > 0) {
      const predecessorIds = [...new Set(deps.map((d) => d.predecessorTaskId.toString()))]
      const completedPredecessors = await TaskModel.countDocuments({
        _id: { $in: predecessorIds },
        organizationId: task.organizationId,
        deletedAt: { $exists: false },
        status: 'completed',
      })
      if (completedPredecessors !== predecessorIds.length) {
        throw new AppError(
          409,
          'Cannot proceed until all predecessor dependencies are completed.',
          'DEPENDENCY_BLOCKED',
        )
      }
    }
  }

  const now = new Date()
  const previousStatus = task.status
  task.status = nextStatus

  if (nextStatus === 'in_progress' && !task.startedAt) {
    task.startedAt = now
  } else if (nextStatus === 'review') {
    task.submittedForReviewAt = now
  } else if (nextStatus === 'completed') {
    task.reviewDecision = 'approved'
    task.reviewComment = options.comment ? sanitizePlainText(options.comment) : undefined
    task.reviewedAt = now
    task.reviewedByMembershipId = actor.membership?._id
    task.completedAt = now
  } else if (nextStatus === 'changes_requested') {
    task.reviewDecision = 'changes_requested'
    task.reviewComment = options.comment ? sanitizePlainText(options.comment) : 'Changes requested.'
    task.reviewedAt = now
    task.reviewedByMembershipId = actor.membership?._id
  } else if (nextStatus === 'cancelled') {
    task.cancelledAt = now
    task.cancelReason = sanitizePlainText(options.reason!)
    task.cancelledByMembershipId = actor.membership?._id
  }

  await task.save()

  // Notify assignee or reviewer
  if (nextStatus === 'review' && task.reviewerMembershipId) {
    const reviewer = await MembershipModel.findById(task.reviewerMembershipId)
    if (reviewer) {
      await createNotification({
        organizationId: task.organizationId,
        recipientUserId: reviewer.userId,
        recipientMembershipId: reviewer._id as mongoose.Types.ObjectId,
        type: 'task.review_requested',
        title: 'Task submitted for review',
        message: `"${task.title}" is ready for your review.`,
        entityType: 'task',
        entityId: task._id.toString(),
      })
    }
  } else if (
    (nextStatus === 'completed' || nextStatus === 'changes_requested') &&
    task.assigneeMembershipId
  ) {
    const assignee = await MembershipModel.findById(task.assigneeMembershipId)
    if (assignee) {
      await createNotification({
        organizationId: task.organizationId,
        recipientUserId: assignee.userId,
        recipientMembershipId: assignee._id as mongoose.Types.ObjectId,
        type: `task.${nextStatus}`,
        title: nextStatus === 'completed' ? 'Task approved' : 'Changes requested',
        message:
          nextStatus === 'completed'
            ? `"${task.title}" was approved and completed.`
            : `Changes requested on "${task.title}": ${task.reviewComment ?? ''}`,
        entityType: 'task',
        entityId: task._id.toString(),
      })
    }
  }

  const dto = serializeTask(task)
  emitWorkspaceEvent(task.organizationId.toString(), task.projectId.toString(), 'task:updated', dto)
  emitProjectEvent(task.projectId.toString(), 'task:status_changed', {
    taskId: task._id.toString(),
    previousStatus,
    status: nextStatus,
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: task.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'task.status_changed',
    targetType: 'task',
    targetId: task._id.toString(),
    reason: options.reason ?? options.comment,
    metadata: { previousStatus, nextStatus },
    ...meta,
  })

  await recordActivityEvent({
    scope: 'organization',
    organizationId: task.organizationId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id as mongoose.Types.ObjectId | undefined,
    actorName: actor.fullName,
    action: 'task.status_changed',
    entityType: 'task',
    entityId: task._id.toString(),
    summary: `${actor.fullName} moved "${task.title}" from ${previousStatus} to ${nextStatus}`,
  })

  return dto
}

export async function addTaskDependency(
  actor: AuthContext,
  dependentTaskId: string,
  predecessorTaskId: string,
  meta: RequestMeta = {},
) {
  const { task: dependentTask, project } = await assertTaskReadableByActor(actor, dependentTaskId)
  const isAdmin = actor.isSuperadmin || actor.membership?.role === 'admin'
  const isProjectManager =
    actor.membership?.role === 'manager' &&
    project.managerMembershipId?.toString() === actor.membership._id.toString()

  if (!isAdmin && !isProjectManager) {
    throw new AppError(403, 'Only Admins or the Project Manager can manage task dependencies.', 'FORBIDDEN')
  }

  const predObjectId = toObjectId(predecessorTaskId, 'predecessorTaskId')
  if (predObjectId.toString() === dependentTask._id.toString()) {
    throw new AppError(400, 'A task cannot depend on itself.', 'DEPENDENCY_CYCLE')
  }

  const predecessor = await TaskModel.findOne({
    _id: predObjectId,
    organizationId: dependentTask.organizationId,
    projectId: dependentTask.projectId,
    deletedAt: { $exists: false },
  })
  if (!predecessor) {
    throw new AppError(
      400,
      'Predecessor task must belong to the same project and organization.',
      'INVALID_PREDECESSOR',
    )
  }

  // BFS cycle detection: ensure dependentTask is NOT already an ancestor/predecessor of predecessor
  const projectDeps = await TaskDependencyModel.find({
    organizationId: dependentTask.organizationId,
    projectId: dependentTask.projectId,
  }).lean()

  const adjacency = new Map<string, string[]>()
  for (const dep of projectDeps) {
    const from = dep.predecessorTaskId.toString()
    const to = dep.dependentTaskId.toString()
    const list = adjacency.get(from) ?? []
    list.push(to)
    adjacency.set(from, list)
  }

  const queue: string[] = [dependentTask._id.toString()]
  const visited = new Set<string>()
  while (queue.length > 0) {
    const current = queue.shift()!
    if (current === predecessor._id.toString()) {
      throw new AppError(400, 'Adding this dependency would create a cycle.', 'DEPENDENCY_CYCLE')
    }
    if (visited.has(current)) continue
    visited.add(current)
    for (const next of adjacency.get(current) ?? []) {
      if (!visited.has(next)) queue.push(next)
    }
  }

  const created = await TaskDependencyModel.create({
    organizationId: dependentTask.organizationId,
    projectId: dependentTask.projectId,
    predecessorTaskId: predecessor._id,
    dependentTaskId: dependentTask._id,
    createdByMembershipId: actor.membership?._id,
  })

  emitWorkspaceEvent(dependentTask.organizationId.toString(), dependentTask.projectId.toString(), 'task:updated', {
    ...serializeTask(dependentTask),
    dependency: {
      id: created._id.toString(),
      predecessorTaskId: predecessor._id.toString(),
      dependentTaskId: dependentTask._id.toString(),
    },
  })

  await recordAuditLog({
    scope: 'organization',
    organizationId: dependentTask.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'task.dependency_added',
    targetType: 'taskDependency',
    targetId: created._id.toString(),
    metadata: {
      predecessorTaskId: predecessor._id.toString(),
      dependentTaskId: dependentTask._id.toString(),
    },
    ...meta,
  })

  return {
    id: created._id.toString(),
    predecessorTaskId: predecessor._id.toString(),
    dependentTaskId: dependentTask._id.toString(),
  }
}

export async function getTaskRelationships(actor: AuthContext, taskId: string) {
  const { task } = await assertTaskReadableByActor(actor, taskId)
  const employeeMembershipId = !actor.isSuperadmin && actor.membership?.role === 'employee'
    ? actor.membership._id
    : undefined
  const visibleTaskFilter = {
    organizationId: task.organizationId,
    projectId: task.projectId,
    deletedAt: { $exists: false },
    ...(employeeMembershipId ? { assigneeMembershipId: employeeMembershipId } : {}),
  }
  const [parent, subtasks, dependencies] = await Promise.all([
    task.parentTaskId
      ? TaskModel.findOne({ _id: task.parentTaskId, ...visibleTaskFilter }).select('_id title status').lean()
      : null,
    TaskModel.find({ parentTaskId: task._id, ...visibleTaskFilter }).sort({ createdAt: 1 }).select('_id title status assigneeMembershipId').lean(),
    TaskDependencyModel.find({ organizationId: task.organizationId, dependentTaskId: task._id }).lean(),
  ])
  const predecessorIds = dependencies.map((dependency) => dependency.predecessorTaskId)
  const predecessors = predecessorIds.length
    ? await TaskModel.find({ _id: { $in: predecessorIds }, ...visibleTaskFilter }).select('_id title status').lean()
    : []
  const predecessorById = new Map(predecessors.map((predecessor) => [predecessor._id.toString(), predecessor]))
  return {
    parent: parent ? { id: parent._id.toString(), title: parent.title, status: parent.status } : null,
    subtasks: subtasks.map((subtask) => ({
      id: subtask._id.toString(), title: subtask.title, status: subtask.status,
      assigneeMembershipId: subtask.assigneeMembershipId?.toString(),
    })),
    dependencies: dependencies.flatMap((dependency) => {
      const predecessor = predecessorById.get(dependency.predecessorTaskId.toString())
      return predecessor ? [{ id: predecessor._id.toString(), title: predecessor.title, status: predecessor.status }] : []
    }),
  }
}

export async function addTaskComment(
  actor: AuthContext,
  taskId: string,
  body: string,
  meta: RequestMeta = {},
) {
  const { task } = await assertTaskReadableByActor(actor, taskId)
  if (!actor.membership) {
    throw new AppError(403, 'Organization membership is required to comment.', 'FORBIDDEN')
  }
  if (actor.membership.role === 'employee') {
    const org = await OrganizationModel.findById(task.organizationId)
      .select('settings.allowEmployeeComments')
      .lean()
    if (org?.settings?.allowEmployeeComments === false) {
      throw new AppError(403, 'Employee comments are disabled by organization settings.', 'COMMENTS_DISABLED')
    }
  }

  const comment = await CommentModel.create({
    organizationId: task.organizationId,
    projectId: task.projectId,
    taskId: task._id,
    authorMembershipId: actor.membership._id,
    body: sanitizePlainText(body),
  })

  const payload = {
    id: comment._id.toString(),
    taskId: task._id.toString(),
    authorMembershipId: actor.membership._id.toString(),
    authorName: actor.fullName,
    body: comment.body,
    createdAt: comment.createdAt,
  }
  emitWorkspaceEvent(task.organizationId.toString(), task.projectId.toString(), 'task:commented', payload)

  await recordAuditLog({
    scope: 'organization',
    organizationId: task.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'task.comment_added',
    targetType: 'comment',
    targetId: comment._id.toString(),
    metadata: { taskId: task._id.toString() },
    ...meta,
  })

  return payload
}

export async function listTaskComments(actor: AuthContext, taskId: string) {
  const { task } = await assertTaskReadableByActor(actor, taskId)
  const comments = await CommentModel.find({
    organizationId: task.organizationId,
    taskId: task._id,
    deletedAt: { $exists: false },
  })
    .sort({ createdAt: 1 })
    .populate<{
      authorMembershipId: {
        _id: mongoose.Types.ObjectId
        userId: { _id: mongoose.Types.ObjectId; fullName: string }
      }
    }>({
      path: 'authorMembershipId',
      populate: { path: 'userId', select: 'fullName' },
    })
    .lean()

  return comments.map((c) => ({
    id: c._id.toString(),
    taskId: task._id.toString(),
    authorMembershipId: c.authorMembershipId?._id?.toString(),
    authorName: c.authorMembershipId?.userId?.fullName ?? 'Member',
    body: c.body,
    editedAt: c.editedAt,
    createdAt: c.createdAt,
  }))
}

export async function listTaskAttachments(actor: AuthContext, taskId: string) {
  const { task } = await assertTaskReadableByActor(actor, taskId)
  const items = await AttachmentModel.find({
    taskId: task._id,
    deletedAt: { $exists: false },
  })
    .sort({ createdAt: -1 })
    .lean()

  return items.map((item) => ({
    id: item._id.toString(),
    taskId: task._id.toString(),
    originalName: item.originalName,
    mimeType: item.mimeType,
    sizeBytes: item.sizeBytes,
    scanStatus: item.scanStatus,
    createdAt: item.createdAt,
  }))
}

export async function uploadTaskAttachment(
  actor: AuthContext,
  taskId: string,
  file: Express.Multer.File,
  meta: RequestMeta = {},
) {
  const { task } = await assertTaskReadableByActor(actor, taskId)
  if (!actor.membership) {
    throw new AppError(403, 'Organization membership is required to upload attachments.', 'FORBIDDEN')
  }
  if (actor.membership.role === 'employee') {
    const org = await OrganizationModel.findById(task.organizationId)
      .select('settings.allowEmployeeAttachments')
      .lean()
    if (org?.settings?.allowEmployeeAttachments === false) {
      throw new AppError(403, 'Employee attachments are disabled by organization settings.', 'ATTACHMENTS_DISABLED')
    }
  }

  const stored = await savePrivateUpload(file)
  let attachment
  try {
    attachment = await AttachmentModel.create({
      organizationId: task.organizationId,
      projectId: task.projectId,
      taskId: task._id,
      uploaderMembershipId: actor.membership._id,
      storageKey: stored.storageKey,
      originalName: stored.originalName,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      scanStatus: 'clean',
    })
  } catch (error) {
    await deletePrivateUpload(stored.storageKey).catch(() => undefined)
    throw error
  }

  await recordAuditLog({
    scope: 'organization',
    organizationId: task.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'task.attachment_uploaded',
    targetType: 'attachment',
    targetId: attachment._id.toString(),
    metadata: { taskId: task._id.toString(), mimeType: attachment.mimeType, sizeBytes: attachment.sizeBytes },
    ...meta,
  })

  emitWorkspaceEvent(task.organizationId.toString(), task.projectId.toString(), 'task:updated', {
    id: task._id.toString(),
    projectId: task.projectId.toString(),
  })

  return {
    id: attachment._id.toString(),
    taskId: task._id.toString(),
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    scanStatus: attachment.scanStatus,
    createdAt: attachment.createdAt,
  }
}

export async function downloadAuthorizedAttachment(actor: AuthContext, attachmentId: string) {
  const attachment = await AttachmentModel.findOne({
    _id: toObjectId(attachmentId, 'attachmentId'),
    deletedAt: { $exists: false },
  }).select('+storageKey')

  if (!attachment) {
    throw new AppError(404, 'Attachment not found.', 'NOT_FOUND')
  }

  if (!actor.isSuperadmin) {
    if (!actor.organizationId) throw new AppError(403, 'Organization scope is required.', 'FORBIDDEN')
    assertSameOrganization(attachment.organizationId, actor.organizationId, 'attachment')
  }

  if (attachment.taskId) {
    await assertTaskReadableByActor(actor, attachment.taskId.toString())
  } else {
    await assertProjectReadableByActor(
      actor,
      attachment.organizationId.toString(),
      attachment.projectId.toString(),
    )
  }

  if (attachment.scanStatus === 'quarantined') {
    throw new AppError(403, 'This attachment is quarantined and cannot be downloaded.', 'QUARANTINED')
  }

  const buffer = await readPrivateUpload(attachment.storageKey)

  return {
    buffer,
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
  }
}

export async function getTaskHistory(actor: AuthContext, taskId: string, query: Record<string, unknown> = {}) {
  const { task } = await assertTaskReadableByActor(actor, taskId)
  const { page, limit, skip } = parsePagination(query, { allowedSortFields: ['createdAt'], defaultLimit: 100 })
  const filter = {
    organizationId: task.organizationId,
    $or: [
      { targetType: 'task', targetId: task._id.toString() },
      { targetType: 'comment', 'metadata.taskId': task._id.toString() },
      { targetType: 'taskDependency', 'metadata.dependentTaskId': task._id.toString() },
    ],
  }
  const [logs, total] = await Promise.all([
    AuditLogModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    AuditLogModel.countDocuments(filter),
  ])

  const items = logs.map((l) => ({
    id: l._id.toString(),
    action: l.action,
    actorRole: l.actorRole,
    actorEmail: l.actorEmail,
    reason: l.reason,
    metadata: l.metadata,
    createdAt: l.createdAt,
  }))
  return { items, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } }
}

export async function softDeleteTask(
  actor: AuthContext,
  taskId: string,
  meta: RequestMeta = {},
) {
  const { task, project } = await assertTaskReadableByActor(actor, taskId)
  const isAdmin = actor.isSuperadmin || actor.membership?.role === 'admin'
  const isProjectManager =
    actor.membership?.role === 'manager' &&
    project.managerMembershipId?.toString() === actor.membership._id.toString()

  if (!isAdmin && !isProjectManager) {
    throw new AppError(403, 'Only Admins or the Project Manager can delete tasks.', 'FORBIDDEN')
  }

  task.deletedAt = new Date()
  task.deletedBy = toObjectId(actor.userId, 'actorUserId')
  await task.save()

  emitWorkspaceEvent(task.organizationId.toString(), task.projectId.toString(), 'task:updated', {
    ...serializeTask(task),
    deletedAt: task.deletedAt,
  })

  await ProjectModel.updateOne({ _id: project._id }, { $currentDate: { updatedAt: true } })

  await recordAuditLog({
    scope: 'organization',
    organizationId: task.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'task.deleted',
    targetType: 'task',
    targetId: task._id.toString(),
    ...meta,
  })

  return { message: 'Task deleted.' }
}

