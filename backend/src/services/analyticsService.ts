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

/**
 * Computes scoped task metrics without cross-employee ranking.
 * Formulas:
 * - completionRate = completed / (totalActive - cancelled) * 100
 * - onTimeRate = completedOnOrBeforeDeadline / completedWithDeadline * 100
 * - averageCycleTimeHours = mean((completedAt - (startedAt ?? createdAt)) in hours)
 */
function summarizeTaskDocuments(
  tasks: Array<{
    status: string
    deadline?: Date
    startedAt?: Date
    completedAt?: Date
    createdAt: Date
  }>,
) {
  const now = new Date()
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

  for (const t of tasks) {
    if (t.status === 'todo') todo += 1
    else if (t.status === 'in_progress') inProgress += 1
    else if (t.status === 'review') review += 1
    else if (t.status === 'changes_requested') changesRequested += 1
    else if (t.status === 'completed') completed += 1
    else if (t.status === 'cancelled') cancelled += 1

    if (
      t.deadline &&
      t.deadline < now &&
      t.status !== 'completed' &&
      t.status !== 'cancelled'
    ) {
      overdue += 1
    }

    if (t.status === 'completed') {
      if (t.deadline && t.completedAt) {
        completedWithDeadline += 1
        if (t.completedAt <= t.deadline) completedOnTime += 1
      }
      if (t.completedAt) {
        const start = t.startedAt ?? t.createdAt
        const hours = Math.max(0, (t.completedAt.getTime() - start.getTime()) / (1000 * 60 * 60))
        cycleSumHours += hours
        cycleCount += 1
      }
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
    onTimeRatePercent:
      completedWithDeadline > 0 ? Math.round((completedOnTime / completedWithDeadline) * 100) : 100,
    averageCycleTimeHours: cycleCount > 0 ? Number((cycleSumHours / cycleCount).toFixed(1)) : 0,
  }
}

async function summarizeTasks(match: Record<string, unknown>) {
  const tasks = await TaskModel.find({ ...match, deletedAt: { $exists: false } })
    .select('status deadline startedAt completedAt createdAt')
    .lean()
  return summarizeTaskDocuments(tasks)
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

