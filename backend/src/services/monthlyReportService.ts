import { getEnv } from '../config/env.js'
import { logger } from '../config/logger.js'
import { sendMailOrFail } from '../config/mailer.js'
import { MembershipModel } from '../models/Membership.js'
import { MonthlyReportRunModel } from '../models/MonthlyReportRun.js'
import { OrganizationModel } from '../models/Organization.js'
import { ProjectModel } from '../models/Project.js'
import { TaskModel } from '../models/Task.js'
import { getOrganizationAnalytics } from './analyticsService.js'

let timer: NodeJS.Timeout | undefined

export async function dispatchMonthlyPerformanceReports(now = new Date()): Promise<void> {
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999))
  const periodKey = periodStart.toISOString().slice(0, 7)
  const organizations = await OrganizationModel.find({
    status: 'active',
    'settings.monthlyPerformanceReportsEnabled': true,
  }).select('_id name').lean()

  for (const organization of organizations) {
    const organizationId = organization._id
    let run = await MonthlyReportRunModel.findOne({ organizationId, periodKey })
    if (!run) {
      try {
        run = await MonthlyReportRunModel.create({
          organizationId,
          periodKey,
          status: 'failed',
          lockExpiresAt: new Date(0),
        })
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error
        run = await MonthlyReportRunModel.findOne({ organizationId, periodKey })
      }
    }
    if (!run || run.status === 'sent') continue

    const claimed = await MonthlyReportRunModel.updateOne(
      { _id: run._id, status: { $ne: 'sent' }, lockExpiresAt: { $lte: now } },
      { $set: { status: 'processing', lockExpiresAt: new Date(now.getTime() + 10 * 60_000) } },
    )
    if (claimed.modifiedCount !== 1) continue

    try {
      const admins = await MembershipModel.find({
        organizationId,
        role: 'admin',
        status: 'active',
      }).populate<{ userId: { email: string } }>('userId', 'email').lean()
      const recipients = [...new Set(admins.map((admin) => admin.userId?.email).filter((email): email is string => Boolean(email)))]
      if (!recipients.length) throw new Error('No active organization administrator email is available.')

      const report = await getOrganizationAnalytics(organizationId.toString(), {
        from: periodStart.toISOString(),
        to: periodEnd.toISOString(),
      })
      const stats = report.tasks
      const projectsCreated = await ProjectModel.countDocuments({
        organizationId, deletedAt: { $exists: false }, createdAt: { $gte: periodStart, $lte: periodEnd },
      })
      const employees = await MembershipModel.find({ organizationId, role: 'employee', status: 'active' })
        .populate<{ userId: { email: string; fullName?: string } }>('userId', 'email fullName').lean()
      const employeeIds = employees.map((member) => member._id)
      const employeeTasks = await TaskModel.find({
        organizationId, assigneeMembershipId: { $in: employeeIds },
        createdAt: { $gte: periodStart, $lte: periodEnd }, deletedAt: { $exists: false },
      }).select('assigneeMembershipId status deadline completedAt').lean()
      const tasksByEmployee = new Map<string, typeof employeeTasks>()
      for (const task of employeeTasks) {
        const key = task.assigneeMembershipId?.toString()
        if (!key) continue
        const list = tasksByEmployee.get(key) ?? []
        list.push(task)
        tasksByEmployee.set(key, list)
      }
      const performance = employees.map((member) => {
        const assigned = tasksByEmployee.get(member._id.toString()) ?? []
        const completed = assigned.filter((task) => task.status === 'completed').length
        const overdue = assigned.filter((task) => task.status !== 'completed' && task.status !== 'cancelled' && task.deadline && task.deadline < periodEnd).length
        const name = member.userId?.fullName?.trim() || member.userId?.email || 'Employee'
        return { name, email: member.userId?.email ?? '', assigned: assigned.length, completed, open: assigned.filter((task) => task.status !== 'completed' && task.status !== 'cancelled').length, overdue }
      }).filter((item) => item.assigned > 0)
      const periodLabel = periodStart.toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      const frontendUrl = getEnv().FRONTEND_URL.replace(/\/+$/, '')
      const text = [
        `${organization.name} monthly performance report — ${periodLabel}`,
        `Projects created: ${projectsCreated}`,
        `Tasks created in period: ${stats.totalTasks}`,
        `Completed: ${stats.completedTasks}`,
        `Completion rate: ${stats.completionRatePercent}%`,
        `On-time rate: ${stats.onTimeRatePercent}%`,
        `Overdue: ${stats.overdueTasks}`,
        `Average cycle time: ${stats.averageCycleTimeHours} hours`,
        '',
        'Employee performance (tasks created during this period):',
        ...(performance.length ? performance.map((employee) => `${employee.name} (${employee.email}) — assigned ${employee.assigned}, completed ${employee.completed}, open ${employee.open}, overdue ${employee.overdue}`) : ['No employee tasks were created during this period.']),
        `Open dashboard: ${frontendUrl}/admin-dashboard`,
      ].join('\n')
      const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
      const employeeRows = performance.map((employee) => `<tr><td>${escape(employee.name)}</td><td>${escape(employee.email)}</td><td>${employee.assigned}</td><td>${employee.completed}</td><td>${employee.open}</td><td>${employee.overdue}</td></tr>`).join('')
      const html = `<h2>${escape(organization.name)} monthly performance report</h2><p>${periodLabel}</p><ul><li>Projects created: ${projectsCreated}</li><li>Tasks created in period: ${stats.totalTasks}</li><li>Completed: ${stats.completedTasks}</li><li>Completion rate: ${stats.completionRatePercent}%</li><li>On-time rate: ${stats.onTimeRatePercent}%</li><li>Overdue: ${stats.overdueTasks}</li><li>Average cycle time: ${stats.averageCycleTimeHours} hours</li></ul><h3>Employee performance</h3><table><thead><tr><th>Employee</th><th>Email</th><th>Assigned</th><th>Completed</th><th>Open</th><th>Overdue</th></tr></thead><tbody>${employeeRows || '<tr><td colspan="6">No employee tasks were created during this period.</td></tr>'}</tbody></table><p><a href="${frontendUrl}/admin-dashboard">Open dashboard</a></p>`
      await sendMailOrFail({
        to: recipients[0]!,
        ...(recipients.length > 1 ? { bcc: recipients.slice(1) } : {}),
        subject: `${organization.name}: monthly performance report for ${periodLabel}`,
        text,
        html,
      })
      await MonthlyReportRunModel.updateOne({ _id: run._id }, {
        $set: { status: 'sent', sentAt: new Date(), recipientCount: recipients.length, errorMessage: undefined },
      })
      logger.info('Monthly performance report sent', { organizationId: organizationId.toString(), periodKey, recipientCount: recipients.length })
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 280) : 'Report email failed.'
      await MonthlyReportRunModel.updateOne({ _id: run._id }, {
        $set: { status: 'failed', errorMessage: message, lockExpiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000) },
      })
      logger.error('Monthly performance report delivery failed', { organizationId: organizationId.toString(), periodKey, error })
    }
  }
}

export function startMonthlyPerformanceReportScheduler(): void {
  if (timer) return
  void dispatchMonthlyPerformanceReports().catch((error) => logger.error('Monthly performance report check failed', { error }))
  timer = setInterval(() => {
    void dispatchMonthlyPerformanceReports().catch((error) => logger.error('Monthly performance report check failed', { error }))
  }, 60 * 60 * 1000)
  timer.unref()
}

export function stopMonthlyPerformanceReportScheduler(): void {
  if (timer) clearInterval(timer)
  timer = undefined
}
