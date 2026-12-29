import mongoose from 'mongoose'
import { ActivityEventModel } from '../models/ActivityEvent.js'
import { DepartmentModel } from '../models/Department.js'
import { MembershipModel } from '../models/Membership.js'
import { ProjectModel } from '../models/Project.js'
import { TaskModel } from '../models/Task.js'
import type { AuthContext } from '../types/express.js'
import { AppError } from '../utils/errors.js'
import { toObjectId } from '../utils/validation.js'

function parseDateRange(from?: unknown, to?: unknown): { start?: Date; end?: Date } {
  const start = typeof from === 'string' && !Number.isNaN(Date.parse(from)) ? new Date(from) : undefined
  const end = typeof to === 'string' && !Number.isNaN(Date.parse(to)) ? new Date(to) : undefined
  return { start, end }
}

async function summarizeTasks(match: Record<string, unknown>) {
  const now = new Date()
  const isCompleted = { $eq: ['$status', 'completed'] }
  const hasCompletedAt = { $ne: [{ $ifNull: ['$completedAt', null] }, null] }
  const hasDeadline = { $ne: [{ $ifNull: ['$deadline', null] }, null] }
  const [summary] = await TaskModel.aggregate<{
    totalTasks: number
    todo: number
    inProgress: number
    review: number
    changesRequested: number
    completed: number
    cancelled: number
    overdue: number
    completedWithDeadline: number
    completedOnTime: number
    cycleSumHours: number
    cycleCount: number
  }>([
    { $match: { ...match, deletedAt: { $exists: false } } },
    {
      $group: {
        _id: null,
        totalTasks: { $sum: 1 },
        todo: { $sum: { $cond: [{ $eq: ['$status', 'todo'] }, 1, 0] } },
        inProgress: { $sum: { $cond: [{ $eq: ['$status', 'in_progress'] }, 1, 0] } },
        review: { $sum: { $cond: [{ $eq: ['$status', 'review'] }, 1, 0] } },
        changesRequested: { $sum: { $cond: [{ $eq: ['$status', 'changes_requested'] }, 1, 0] } },
        completed: { $sum: { $cond: [isCompleted, 1, 0] } },
        cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
        overdue: {
          $sum: {
            $cond: [
              { $and: [hasDeadline, { $lt: ['$deadline', now] }, { $not: [isCompleted] }, { $ne: ['$status', 'cancelled'] }] },
              1,
              0,
            ],
          },
        },
        completedWithDeadline: {
          $sum: { $cond: [{ $and: [isCompleted, hasDeadline, hasCompletedAt] }, 1, 0] },
        },
        completedOnTime: {
          $sum: {
            $cond: [{ $and: [isCompleted, hasDeadline, hasCompletedAt, { $lte: ['$completedAt', '$deadline'] }] }, 1, 0],
          },
        },
        cycleSumHours: {
          $sum: {
            $cond: [
              { $and: [isCompleted, hasCompletedAt] },
              { $max: [0, { $divide: [{ $subtract: ['$completedAt', { $ifNull: ['$startedAt', '$createdAt'] }] }, 3_600_000] }] },
              0,
            ],
          },
        },
        cycleCount: { $sum: { $cond: [{ $and: [isCompleted, hasCompletedAt] }, 1, 0] } },
      },
    },
  ])

  const totalTasks = summary?.totalTasks ?? 0
  const todo = summary?.todo ?? 0
  const inProgress = summary?.inProgress ?? 0
  const review = summary?.review ?? 0
  const changesRequested = summary?.changesRequested ?? 0
  const completed = summary?.completed ?? 0
  const cancelled = summary?.cancelled ?? 0
  const activeTotal = totalTasks - cancelled
  const cycleCount = summary?.cycleCount ?? 0
  return {
    totalTasks,
    activeTasks: todo + inProgress + review + changesRequested,
    pendingReview: review,
    overdueTasks: summary?.overdue ?? 0,
    completedTasks: completed,
    cancelledTasks: cancelled,
    completionRatePercent: activeTotal > 0 ? Math.round((completed / activeTotal) * 100) : 0,
    onTimeRatePercent:
      (summary?.completedWithDeadline ?? 0) > 0
        ? Math.round(((summary?.completedOnTime ?? 0) / (summary?.completedWithDeadline ?? 1)) * 100)
        : 100,
    averageCycleTimeHours:
      cycleCount > 0 ? Number(((summary?.cycleSumHours ?? 0) / cycleCount).toFixed(1)) : 0,
  }
}

function summarizeTaskDocuments(
  tasks: Array<{
    status: string
    deadline?: Date
    startedAt?: Date
    completedAt?: Date
    createdAt: Date
  }>,
) {
  const now = Date.now()
  let todo = 0
  let inProgress = 0
  let review = 0
  let changesRequested = 0
  let completed = 0
  let cancelled = 0
  let overdue = 0
  let completedWithDeadline = 0
  let completedOnTime = 0
  let cycleSumHours = 0
  let cycleCount = 0
  for (const task of tasks) {
    if (task.status === 'todo') todo += 1
    else if (task.status === 'in_progress') inProgress += 1
    else if (task.status === 'review') review += 1
    else if (task.status === 'changes_requested') changesRequested += 1
    else if (task.status === 'completed') completed += 1
    else if (task.status === 'cancelled') cancelled += 1
    if (task.deadline && task.deadline.getTime() < now && !['completed', 'cancelled'].includes(task.status)) overdue += 1
    if (task.status !== 'completed') continue
    if (task.deadline && task.completedAt) {
      completedWithDeadline += 1
      if (task.completedAt <= task.deadline) completedOnTime += 1
    }
    if (task.completedAt) {
      cycleSumHours += Math.max(0, (task.completedAt.getTime() - (task.startedAt ?? task.createdAt).getTime()) / 3_600_000)
      cycleCount += 1
    }
  }
  const activeTotal = tasks.length - cancelled
  return {
    totalTasks: tasks.length,
    activeTasks: todo + inProgress + review + changesRequested,
    pendingReview: review,
    overdueTasks: overdue,
    completedTasks: completed,
    cancelledTasks: cancelled,
    completionRatePercent: activeTotal > 0 ? Math.round((completed / activeTotal) * 100) : 0,
    onTimeRatePercent: completedWithDeadline > 0 ? Math.round((completedOnTime / completedWithDeadline) * 100) : 100,
    averageCycleTimeHours: cycleCount > 0 ? Number((cycleSumHours / cycleCount).toFixed(1)) : 0,
  }
}

export async function getOrganizationAnalytics(
  organizationId: string,
  query: Record<string, unknown> = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const { start, end } = parseDateRange(query.from, query.to)

  const taskMatch: Record<string, unknown> = { organizationId: orgObjectId }
  if (start || end) {
    taskMatch.createdAt = {
      ...(start ? { $gte: start } : {}),
      ...(end ? { $lte: end } : {}),
    }
  }

  const [memberCount, departmentCount, projectCount, taskSummary, recentActivity] =
    await Promise.all([
      MembershipModel.countDocuments({ organizationId: orgObjectId, status: 'active' }),
      DepartmentModel.countDocuments({ organizationId: orgObjectId, status: 'active' }),
      ProjectModel.countDocuments({
        organizationId: orgObjectId,
        deletedAt: { $exists: false },
        status: { $ne: 'archived' },
      }),
      summarizeTasks(taskMatch),
      ActivityEventModel.find({ organizationId: orgObjectId }).sort({ createdAt: -1 }).limit(10).lean(),
    ])

  return {
    organizationId,
    timezoneRule: 'UTC ISO-8601',
    members: memberCount,
    departments: departmentCount,
    projects: projectCount,
    tasks: taskSummary,
    recentActivity: recentActivity.map((a) => ({
      id: a._id.toString(),
      action: a.action,
      summary: a.summary,
      actorName: a.actorName,
      createdAt: a.createdAt,
    })),
  }
}

export async function getManagerDashboardAnalytics(
  actor: AuthContext,
  query: Record<string, unknown> = {},
) {
  if (!actor.organizationId || !actor.membership) {
    throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')
  }
  const orgObjectId = new mongoose.Types.ObjectId(actor.organizationId)
  const managerMembershipId = actor.membership._id
  const { start, end } = parseDateRange(query.from, query.to)

  const [directReports, assignedProjects] = await Promise.all([
    MembershipModel.find({
      organizationId: orgObjectId,
      managerMembershipId,
      status: { $ne: 'removed' },
    })
      .populate<{ userId: { _id: mongoose.Types.ObjectId; fullName: string; email: string } }>(
        'userId',
        'fullName email',
      )
      .lean(),
    ProjectModel.find({
      organizationId: orgObjectId,
      managerMembershipId,
      deletedAt: { $exists: false },
    }).lean(),
  ])

  const projectIds = assignedProjects.map((p) => p._id)
  const taskMatch: Record<string, unknown> = {
    organizationId: orgObjectId,
    projectId: { $in: projectIds },
  }
  if (start || end) {
    taskMatch.createdAt = {
      ...(start ? { $gte: start } : {}),
      ...(end ? { $lte: end } : {}),
    }
  }

  const [taskSummary, memberTaskRows] = await Promise.all([
    summarizeTasks(taskMatch),
    directReports.length
      ? TaskModel.find({
          ...taskMatch,
          assigneeMembershipId: { $in: directReports.map((member) => member._id) },
          deletedAt: { $exists: false },
        })
          .select('assigneeMembershipId status deadline startedAt completedAt createdAt')
          .lean()
      : Promise.resolve([]),
  ])
  const tasksByMember = new Map<string, typeof memberTaskRows>()
  for (const task of memberTaskRows) {
    const key = task.assigneeMembershipId?.toString()
    if (!key) continue
    const current = tasksByMember.get(key) ?? []
    current.push(task)
    tasksByMember.set(key, current)
  }

  return {
    organizationId: actor.organizationId,
    timezoneRule: 'UTC ISO-8601',
    directReportCount: directReports.length,
    assignedProjectCount: assignedProjects.length,
    tasks: taskSummary,
    directReports: directReports.map((m) => ({
      membershipId: m._id.toString(),
      fullName: m.userId?.fullName ?? '',
      email: m.userId?.email ?? '',
      role: m.role,
      designation: m.designation,
      status: m.status,
      productivity: summarizeTaskDocuments(tasksByMember.get(m._id.toString()) ?? []),
    })),
  }
}

export async function getEmployeeDashboardAnalytics(
  actor: AuthContext,
  query: Record<string, unknown> = {},
) {
  if (!actor.organizationId || !actor.membership) {
    throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')
  }
  const orgObjectId = new mongoose.Types.ObjectId(actor.organizationId)
  const membershipId = actor.membership._id
  const { start, end } = parseDateRange(query.from, query.to)
  const activeProjectIds = await ProjectModel.distinct('_id', {
    organizationId: orgObjectId, deletedAt: { $exists: false },
  })

  const taskMatch: Record<string, unknown> = {
    organizationId: orgObjectId,
    assigneeMembershipId: membershipId,
    projectId: { $in: activeProjectIds },
  }
  if (start || end) {
    taskMatch.createdAt = {
      ...(start ? { $gte: start } : {}),
      ...(end ? { $lte: end } : {}),
    }
  }

  const [taskSummary, recentTasks] = await Promise.all([
    summarizeTasks(taskMatch),
    TaskModel.find({ ...taskMatch, deletedAt: { $exists: false }, status: { $nin: ['completed', 'cancelled'] } })
      .sort({ deadline: 1, createdAt: -1 })
      .limit(10)
      .lean(),
  ])

  return {
    organizationId: actor.organizationId,
    timezoneRule: 'UTC ISO-8601',
    metricsNote: 'Personal work history metrics only; non-ranking.',
    tasks: taskSummary,
    upcomingTasks: recentTasks.map((t) => ({
      id: t._id.toString(),
      projectId: t.projectId.toString(),
      title: t.title,
      status: t.status,
      priority: t.priority,
      deadline: t.deadline,
    })),
  }
}

