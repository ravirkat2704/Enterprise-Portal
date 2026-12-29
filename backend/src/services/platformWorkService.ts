import mongoose from 'mongoose'
import { ProjectModel } from '../models/Project.js'
import { TaskModel, type TaskStatus } from '../models/Task.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { toObjectId } from '../utils/validation.js'
import { emitWorkspaceEvent, recordAuditLog } from './auditService.js'
import { transitionTaskStatus, createTask, updateTaskFields, softDeleteTask } from './taskService.js'
import { createProject, updateProject, softDeleteProject } from './projectService.js'

export async function listPlatformProjects(query: Record<string, unknown>) {
  const { page, limit, skip, sortBy, sortOrder } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'endDate', 'priority', 'name', 'status'],
    defaultSortBy: 'createdAt',
  })
  const filter: Record<string, unknown> = { deletedAt: { $exists: false } }
  if (typeof query.status === 'string') filter.status = query.status
  if (typeof query.q === 'string' && query.q.trim()) {
    const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.name = { $regex: escaped, $options: 'i' }
  }
  const [projects, total] = await Promise.all([
    ProjectModel.find(filter)
      .populate<{ organizationId: { _id: mongoose.Types.ObjectId; name: string } }>('organizationId', 'name')
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    ProjectModel.countDocuments(filter),
  ])
  return {
    items: projects.map((project) => ({
      id: project._id.toString(),
      organizationId: project.organizationId?._id.toString(),
      organizationName: project.organizationId?.name ?? 'Unknown organization',
      name: project.name,
      status: project.status,
      priority: project.priority,
      endDate: project.endDate,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function listPlatformTasks(query: Record<string, unknown>) {
  const { page, limit, skip, sortBy, sortOrder } = parsePagination(query, {
    allowedSortFields: ['createdAt', 'deadline', 'priority', 'status', 'title'],
    defaultSortBy: 'createdAt',
  })
  const filter: Record<string, unknown> = { deletedAt: { $exists: false } }
  const deletedProjectIds = await ProjectModel.distinct('_id', { deletedAt: { $exists: true } })
  if (deletedProjectIds.length) filter.projectId = { $nin: deletedProjectIds }
  if (typeof query.status === 'string') filter.status = query.status
  if (typeof query.q === 'string' && query.q.trim()) {
    const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.title = { $regex: escaped, $options: 'i' }
  }
  const [tasks, total] = await Promise.all([
    TaskModel.find(filter)
      .populate<{ organizationId: { _id: mongoose.Types.ObjectId; name: string } }>('organizationId', 'name')
      .populate<{ projectId: { _id: mongoose.Types.ObjectId; name: string } }>('projectId', 'name')
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean(),
    TaskModel.countDocuments(filter),
  ])
  return {
    items: tasks.map((task) => ({
      id: task._id.toString(),
      taskId: task._id.toString(),
      projectId: task.projectId?._id.toString(),
      organizationId: task.organizationId?._id.toString(),
      organizationName: task.organizationId?.name ?? 'Unknown organization',
      projectName: task.projectId?.name ?? 'Unknown project',
      title: task.title,
      status: task.status,
      priority: task.priority,
      deadline: task.deadline,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function updatePlatformProjectStatus(
  actor: AuthContext,
  projectId: string,
  status: 'planned' | 'active' | 'on_hold' | 'completed' | 'archived',
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const project = await ProjectModel.findOne({
    _id: toObjectId(projectId, 'projectId'),
    deletedAt: { $exists: false },
  })
  if (!project) throw new AppError(404, 'Project not found.', 'NOT_FOUND')
  const previousStatus = project.status
  project.status = status
  await project.save()
  emitWorkspaceEvent(project.organizationId.toString(), project._id.toString(), 'project:updated', {
    id: project._id.toString(), status: project.status,
  })
  await recordAuditLog({
    scope: 'platform', actorUserId: actor.userId, actorEmail: actor.email, actorRole: actor.role,
    action: 'platform.project_status_updated', targetType: 'project', targetId: project._id.toString(),
    metadata: { organizationId: project.organizationId.toString(), previousStatus, status }, ...meta,
  })
  return { id: project._id.toString(), status: project.status }
}

export async function updatePlatformTaskStatus(
  actor: AuthContext,
  taskId: string,
  status: TaskStatus,
  reason?: string,
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const task = await TaskModel.findOne({ _id: toObjectId(taskId, 'taskId'), deletedAt: { $exists: false } })
  if (!task) throw new AppError(404, 'Task not found.', 'NOT_FOUND')
  const result = await transitionTaskStatus(actor, task._id.toString(), status, {
    ...(reason ? { comment: reason, reason } : {}),
  }, meta)
  return result
}

export async function createPlatformProject(actor: AuthContext, organizationId: string, input: Parameters<typeof createProject>[2], meta = {}) {
  return createProject(actor, organizationId, input, meta)
}

export async function editPlatformProject(actor: AuthContext, projectId: string, input: {
  name?: string; description?: string; startDate?: Date | null; endDate?: Date | null;
  priority?: 'low' | 'medium' | 'high' | 'critical'; status?: 'planned' | 'active' | 'on_hold' | 'completed' | 'archived'; managerMembershipId?: string | null
}, meta = {}) {
  const project = await ProjectModel.findOne({ _id: toObjectId(projectId, 'projectId'), deletedAt: { $exists: false } }).select('organizationId')
  if (!project) throw new AppError(404, 'Project not found.', 'NOT_FOUND')
  return updateProject(actor, project.organizationId.toString(), projectId, input, meta)
}

export async function deletePlatformProject(actor: AuthContext, projectId: string, meta = {}) {
  const project = await ProjectModel.findOne({ _id: toObjectId(projectId, 'projectId'), deletedAt: { $exists: false } }).select('organizationId')
  if (!project) throw new AppError(404, 'Project not found.', 'NOT_FOUND')
  return softDeleteProject(actor, project.organizationId.toString(), projectId, meta)
}

export async function createPlatformTask(actor: AuthContext, organizationId: string, projectId: string, input: Parameters<typeof createTask>[3], meta = {}) {
  return createTask(actor, organizationId, projectId, input, meta)
}

export async function editPlatformTask(actor: AuthContext, taskId: string, input: Parameters<typeof updateTaskFields>[2], meta = {}) {
  return updateTaskFields(actor, taskId, input, meta)
}

export async function deletePlatformTask(actor: AuthContext, taskId: string, meta = {}) {
  return softDeleteTask(actor, taskId, meta)
}
