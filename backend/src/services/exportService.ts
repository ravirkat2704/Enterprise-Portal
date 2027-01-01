import { randomUUID } from 'node:crypto'
import {
  AlignmentType,
  BorderStyle,
  Document as DocxDocument,
  ExternalHyperlink,
  Footer,
  Header,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx'
import ExcelJS from 'exceljs'
import mongoose from 'mongoose'
import PDFDocument from 'pdfkit'
import { getEnv } from '../config/env.js'
import { AttachmentModel } from '../models/Attachment.js'
import { ExportJobModel, type ExportFormat } from '../models/ExportJob.js'
import { MembershipModel } from '../models/Membership.js'
import { OrganizationModel } from '../models/Organization.js'
import { ProjectModel } from '../models/Project.js'
import { TaskModel } from '../models/Task.js'
import { UserModel } from '../models/User.js'
import type { AuthContext } from '../types/express.js'
import { getEnterpriseLogoPng } from '../utils/brandLogoPng.js'
import { constantTimeStringEqual, generateOpaqueToken, sha256Hex } from '../utils/crypto.js'
import { AppError } from '../utils/errors.js'
import { readPrivateObject, storePrivateObject } from './privateStorageService.js'
import { escapeCsvField, escapeSpreadsheetCell } from '../utils/sanitize.js'
import { toObjectId } from '../utils/validation.js'
import { recordAuditLog } from './auditService.js'
import { courseReportRows } from './courseService.js'

type ReportFilters = { from?: string; to?: string; employeeId?: string; courseId?: string; organizationId?: string; managerId?: string; courseStatus?: string }

const MIME_BY_FORMAT: Record<ExportFormat, { mime: string; ext: string }> = {
  PDF: { mime: 'application/pdf', ext: 'pdf' },
  CSV: { mime: 'text/csv; charset=utf-8', ext: 'csv' },
  Excel: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
  },
  Word: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: 'docx',
  },
  TXT: { mime: 'text/plain; charset=utf-8', ext: 'txt' },
}

const MAX_EXPORT_RECORDS = 10_000

function assertExportRecordLimit(label: string, count: number): void {
  if (count > MAX_EXPORT_RECORDS) {
    throw new AppError(413, `This report exceeds the ${MAX_EXPORT_RECORDS.toLocaleString()} ${label} limit. Narrow the date range and try again.`, 'REPORT_TOO_LARGE')
  }
}

interface ReportLink {
  label: string
  url: string
}

type ReportCell = string | { text: string; links?: ReportLink[] }

interface ReportTableData {
  title: string
  headers: string[]
  rows: ReportCell[][]
  summary?: Array<{ label: string; value: string }>
}

function cellText(cell: ReportCell): string {
  if (typeof cell === 'string') return cell
  if (!cell.links?.length) return cell.text
  return [cell.text, ...cell.links.map((l) => `${l.label}: ${l.url}`)].filter(Boolean).join(' | ')
}

function cellLinks(cell: ReportCell): ReportLink[] {
  return typeof cell === 'string' ? [] : cell.links ?? []
}

function formatDateShort(date?: Date): string {
  return date ? date.toISOString().slice(0, 10) : '—'
}

async function resolveMembershipNames(membershipIds: Array<mongoose.Types.ObjectId | undefined>) {
  const uniqueIds = [...new Set(membershipIds.filter(Boolean).map((id) => id!.toString()))]
  if (!uniqueIds.length) return new Map<string, string>()
  const memberships = await MembershipModel.find({ _id: { $in: uniqueIds } })
    .select('_id userId role designation')
    .lean()
  const userIds = [...new Set(memberships.map((m) => m.userId.toString()))]
  const users = userIds.length
    ? await UserModel.find({ _id: { $in: userIds } })
        .select('_id fullName')
        .lean()
    : []
  const userMap = new Map(users.map((u) => [u._id.toString(), u.fullName]))
  return new Map(
    memberships.map((m) => [
      m._id.toString(),
      userMap.get(m.userId.toString()) || m.role,
    ]),
  )
}

function parseReportFilters(filters: ReportFilters = {}) {
  const parse = (value: string | undefined, field: 'from' | 'to') => {
    if (!value) return undefined
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) {
      throw new AppError(400, `Invalid ${field} date.`, 'INVALID_REPORT_DATE')
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      if (field === 'to') date.setUTCHours(23, 59, 59, 999)
      else date.setUTCHours(0, 0, 0, 0)
    }
    return date
  }
  const from = parse(filters.from, 'from')
  const to = parse(filters.to, 'to')
  if (from && to && from > to) {
    throw new AppError(400, 'The report start date must be on or before the end date.', 'INVALID_REPORT_DATE_RANGE')
  }
  const dateFilter: Record<string, Date> = {}
  if (from) dateFilter.$gte = from
  if (to) dateFilter.$lte = to
  return {
    normalized: { ...filters, from: filters.from, to: filters.to },
    dateFilter,
    hasDateFilter: Object.keys(dateFilter).length > 0,
    endOfWindow: to ?? new Date(),
  }
}

function summarizeTaskMetrics(tasks: Array<{
  status: string
  deadline?: Date
  completedAt?: Date
  cancelledAt?: Date
}>, asOf: Date = new Date()) {
  let cancelled = 0
  let completed = 0
  let overdue = 0
  let completedWithDeadline = 0
  let completedOnTime = 0
  for (const task of tasks) {
    const cancelledByWindowEnd =
      task.status === 'cancelled' && (!task.cancelledAt || task.cancelledAt <= asOf)
    const completedByWindowEnd =
      task.status === 'completed' && (!task.completedAt || task.completedAt <= asOf)
    if (cancelledByWindowEnd) cancelled += 1
    if (completedByWindowEnd) {
      completed += 1
      if (task.deadline && task.completedAt) {
        completedWithDeadline += 1
        if (task.completedAt <= task.deadline) completedOnTime += 1
      }
    } else if (
      !cancelledByWindowEnd &&
      task.deadline &&
      task.deadline < asOf
    ) {
      overdue += 1
    }
  }
  const activeTotal = tasks.length - cancelled
  return [
    { label: 'Completion rate', value: `${activeTotal ? Math.round((completed / activeTotal) * 100) : 0}%` },
    { label: 'Overdue tasks', value: String(overdue) },
    { label: 'On-time rate', value: `${completedWithDeadline ? Math.round((completedOnTime / completedWithDeadline) * 100) : 100}%` },
  ]
}

async function gatherReportData(
  scope: 'platform' | 'organization',
  organizationId: string | undefined,
  reportType: string,
  filters: ReportFilters = {},
  actor?: AuthContext,
): Promise<ReportTableData> {
  const { dateFilter, hasDateFilter, endOfWindow } = parseReportFilters(filters)

  if (reportType === 'courses') {
    if (!actor) throw new AppError(400, 'A report requester is required.', 'REPORT_REQUESTER_REQUIRED')
    const rows = await courseReportRows(actor, scope, organizationId, filters)
    return {
      title: 'Course Progress Report',
      headers: ['Employee', 'Employee ID', 'Email', 'Organization', 'Manager', 'Course', 'Months', 'Registration', 'Start', 'End', 'Total days', 'Days left', 'Elapsed %', 'Remaining %', 'Status'],
      rows: rows.map((r) => [r.employee.fullName, r.employee.membershipId ?? r.employee.userId, r.employee.email,
        r.organization?.name ?? '', r.manager?.fullName ?? '', r.course?.name ?? '', String(r.durationMonths),
        r.registrationDate ?? '', r.dates?.startDate ?? '', r.dates?.endDate ?? '', String(r.dates?.totalDays ?? ''), String(r.dates?.daysLeft ?? ''),
        r.dates ? String(r.dates.progressPercent) : '', r.dates ? String(100 - r.dates.progressPercent) : '', r.dates?.status ?? 'Dates pending']),
    }
  }

  if (scope === 'platform') {
    if (reportType === 'users') {
      const users = await UserModel.find({
        isSuperadmin: false,
        deletedAt: { $exists: false },
        ...(hasDateFilter ? { createdAt: dateFilter } : {}),
      })
        .sort({ createdAt: -1 })
        .limit(MAX_EXPORT_RECORDS + 1)
        .lean()
      assertExportRecordLimit('user', users.length)
      return {
        title: 'Platform Users Report',
        headers: ['ID', 'Full Name', 'Email', 'Account Status', 'Created At'],
        rows: users.map((u) => [
          u._id.toString(),
          u.fullName,
          u.email,
          u.accountStatus,
          u.createdAt.toISOString(),
        ]),
      }
    }

    const orgs = await OrganizationModel.find(
      hasDateFilter ? { createdAt: dateFilter } : {},
    )
      .sort({ createdAt: -1 })
      .limit(MAX_EXPORT_RECORDS + 1)
      .lean()
    assertExportRecordLimit('organization', orgs.length)
    return {
      title: 'Platform Organizations Report',
      headers: ['ID', 'Name', 'Slug', 'Status', 'Created At'],
      rows: orgs.map((o) => [
        o._id.toString(),
        o.name,
        o.slug,
        o.status,
        o.createdAt.toISOString(),
      ]),
    }
  }

  const orgObjectId = toObjectId(organizationId ?? '', 'organizationId')
  const frontendOrigin = (getEnv().BACKEND_PUBLIC_URL ?? getEnv().FRONTEND_URL).replace(/\/+$/, '')

  if (reportType === 'projects') {
    const filter: Record<string, unknown> = {
      organizationId: orgObjectId,
      deletedAt: { $exists: false },
      ...(hasDateFilter ? { createdAt: dateFilter } : {}),
    }
    if (actor && !actor.isSuperadmin && actor.membership?.role === 'manager') {
      filter.managerMembershipId = actor.membership._id
    }
    const projects = await ProjectModel.find(filter)
      .sort({ createdAt: -1 })
      .limit(MAX_EXPORT_RECORDS + 1)
      .lean()
    assertExportRecordLimit('project', projects.length)
    const projectIds = projects.map((p) => p._id)
    const attachments = projectIds.length
      ? await AttachmentModel.find({
          organizationId: orgObjectId,
          projectId: { $in: projectIds },
          taskId: { $exists: false },
          deletedAt: { $exists: false },
        })
          .sort({ createdAt: -1 })
          .limit(MAX_EXPORT_RECORDS + 1)
          .lean()
      : []
    assertExportRecordLimit('attachment', attachments.length)

    const nameMap = await resolveMembershipNames([
      ...projects.map((p) => p.managerMembershipId),
      ...attachments.map((a) => a.uploaderMembershipId),
    ])

    const attByProject = new Map<string, typeof attachments>()
    for (const att of attachments) {
      const pid = att.projectId.toString()
      const list = attByProject.get(pid) ?? []
      list.push(att)
      attByProject.set(pid, list)
    }

    return {
      title: 'Organization Projects Report',
      headers: ['Project Name', 'Manager', 'Priority', 'Status', 'Due Date', 'Documents & Uploaded By'],
      rows: projects.map((p) => {
        const docs = attByProject.get(p._id.toString()) ?? []
        const docCell: ReportCell = docs.length
          ? {
              text: '',
              links: docs.map((d) => ({
                label: `${d.originalName} (by ${nameMap.get(d.uploaderMembershipId.toString()) ?? 'Member'})`,
                url: `${frontendOrigin}/api/attachments/${d._id.toString()}/download?inline=true`,
              })),
            }
          : 'None'
        return [
          p.name,
          p.managerMembershipId ? (nameMap.get(p.managerMembershipId.toString()) ?? 'Unassigned') : 'Unassigned',
          p.priority,
          p.status,
          formatDateShort(p.endDate),
          docCell,
        ]
      }),
      summary: summarizeTaskMetrics(await TaskModel.find({
        organizationId: orgObjectId,
        projectId: { $in: projectIds },
        deletedAt: { $exists: false },
        ...(hasDateFilter ? { createdAt: dateFilter } : {}),
      }).select('status deadline completedAt cancelledAt').lean(), endOfWindow),
    }
  }

  const taskFilter: Record<string, unknown> = {
    organizationId: orgObjectId,
    deletedAt: { $exists: false },
    ...(hasDateFilter ? { createdAt: dateFilter } : {}),
  }
  if (actor && !actor.isSuperadmin && actor.membership?.role === 'employee') {
    taskFilter.assigneeMembershipId = actor.membership._id
  } else if (actor && !actor.isSuperadmin && actor.membership?.role === 'manager') {
    const managedProjectIds = await ProjectModel.distinct('_id', {
      organizationId: orgObjectId,
      managerMembershipId: actor.membership._id,
      deletedAt: { $exists: false },
    })
    taskFilter.projectId = { $in: managedProjectIds }
  }

  const tasks = await TaskModel.find(taskFilter)
    .sort({ createdAt: -1 })
    .limit(MAX_EXPORT_RECORDS + 1)
    .select('projectId title status priority deadline assigneeMembershipId reviewedByMembershipId reviewDecision reviewedAt completedAt cancelledAt createdAt')
    .lean()
  assertExportRecordLimit('task', tasks.length)

  const taskIds = tasks.map((t) => t._id)
  const taskProjectIds = [...new Set(tasks.map((t) => t.projectId.toString()))]
  const [taskProjects, taskAttachments] = await Promise.all([
    taskProjectIds.length
      ? ProjectModel.find({ _id: { $in: taskProjectIds } }).select('_id name').lean()
      : Promise.resolve([]),
    taskIds.length
      ? AttachmentModel.find({
          organizationId: orgObjectId,
          taskId: { $in: taskIds },
          deletedAt: { $exists: false },
        })
          .sort({ createdAt: -1 })
          .limit(MAX_EXPORT_RECORDS + 1)
          .lean()
      : Promise.resolve([]),
  ])
  assertExportRecordLimit('attachment', taskAttachments.length)

  const projectMap = new Map(taskProjects.map((p) => [p._id.toString(), p.name]))
  const memberNameMap = await resolveMembershipNames([
    ...tasks.map((t) => t.assigneeMembershipId),
    ...tasks.map((t) => t.reviewedByMembershipId),
    ...taskAttachments.map((a) => a.uploaderMembershipId),
  ])

  const attByTask = new Map<string, typeof taskAttachments>()
  for (const att of taskAttachments) {
    if (!att.taskId) continue
    const tid = att.taskId.toString()
    const list = attByTask.get(tid) ?? []
    list.push(att)
    attByTask.set(tid, list)
  }

  return {
    title: 'Tasks & Performance Report',
    headers: [
      'Task',
      'Project',
      'Assignee',
      'Status',
      'Priority',
      'Deadline',
      'Uploaded By & Documents',
      'Reviewed / Checked By',
      'Completed At',
    ],
    rows: tasks.map((t) => {
      const docs = attByTask.get(t._id.toString()) ?? []
      const docCell: ReportCell = docs.length
        ? {
            text: '',
            links: docs.map((d) => ({
              label: `${d.originalName} (by ${memberNameMap.get(d.uploaderMembershipId.toString()) ?? 'Member'})`,
              url: `${frontendOrigin}/api/attachments/${d._id.toString()}/download?inline=true`,
            })),
          }
        : 'None'
      const reviewerName = t.reviewedByMembershipId
        ? memberNameMap.get(t.reviewedByMembershipId.toString())
        : undefined
      const reviewSummary = reviewerName
        ? `${reviewerName}${t.reviewDecision ? ` (${t.reviewDecision.replaceAll('_', ' ')})` : ''}${t.reviewedAt ? ` · ${formatDateShort(t.reviewedAt)}` : ''}`
        : t.status === 'review'
          ? 'Pending review'
          : '—'
      return [
        t.title,
        projectMap.get(t.projectId.toString()) ?? 'Project',
        t.assigneeMembershipId ? (memberNameMap.get(t.assigneeMembershipId.toString()) ?? 'Unassigned') : 'Unassigned',
        t.status.replaceAll('_', ' '),
        t.priority,
        formatDateShort(t.deadline),
        docCell,
        reviewSummary,
        formatDateShort(t.completedAt),
      ]
    }),
    summary: summarizeTaskMetrics(tasks, endOfWindow),
  }
}

async function renderReportBuffer(data: ReportTableData, format: ExportFormat): Promise<Buffer> {
  if (data.title === 'Course Progress Report' && (format === 'PDF' || format === 'Word')) {
    const groups = [
      ['Employee', [0, 1, 2]], ['Organization / Manager', [3, 4]], ['Course / Months', [5, 6]],
      ['Registration / Dates', [7, 8, 9]], ['Days', [10, 11]], ['Time %', [12, 13]], ['Status', [14]],
    ] as const
    data = { ...data, headers: groups.map(([label]) => label), rows: data.rows.map((row) =>
      groups.map(([, indexes]) => indexes.map((i) => row[i] ? cellText(row[i]!) : '').filter(Boolean).join('\n'))) }
  }
  if (format === 'CSV') {
    const lines = [
      'Enterprise — Project & Team Management Platform',
      'Plan | Assign | Collaborate | Deliver',
      '',
      ...(data.summary?.length
        ? ['Performance metrics', ...data.summary.map((item) => `${escapeCsvField(item.label)},${escapeCsvField(item.value)}`), '']
        : []),
      data.headers.map(escapeCsvField).join(','),
      ...data.rows.map((row) => row.map((cell) => escapeCsvField(cellText(cell))).join(',')),
    ]
    return Buffer.from(lines.join('\r\n'), 'utf8')
  }

  if (format === 'TXT') {
    const lines = [
      '====================================================================================================',
      'ENTERPRISE — Project & Team Management Platform',
      'Plan  |  Assign  |  Collaborate  |  Deliver',
      '====================================================================================================',
      data.title,
      `Generated: ${new Date().toISOString()}`,
      ...(data.summary?.length ? ['', 'Performance metrics', ...data.summary.map((item) => `${item.label}: ${item.value}`)] : []),
      '',
      data.headers.join(' | '),
      '-'.repeat(100),
      ...data.rows.map((r) => r.map((cell) => cellText(cell)).join(' | ')),
      '',
      '----------------------------------------------------------------------------------------------------',
      'Enterprise Project & Team Management Platform  ·  support@enterprise-ptm.com  ·  www.enterprise-ptm.com',
    ]
    return Buffer.from(lines.join('\n'), 'utf8')
  }

  if (format === 'Excel') {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Report')
    const logoPng = getEnterpriseLogoPng()
    const logoId = workbook.addImage({
      buffer: logoPng as unknown as ExcelJS.Buffer,
      extension: 'png',
    })

    const brandRow1 = sheet.addRow(['', 'Enterprise — Project & Team Management Platform'])
    brandRow1.height = 24
    brandRow1.getCell(2).font = { bold: true, size: 14, color: { argb: 'FF09152B' } }
    brandRow1.getCell(2).alignment = { vertical: 'middle' }

    const brandRow2 = sheet.addRow(['', 'Plan  |  Assign  |  Collaborate  |  Deliver'])
    brandRow2.height = 18
    brandRow2.getCell(2).font = { bold: true, size: 10, color: { argb: 'FF4F46E5' } }
    brandRow2.getCell(2).alignment = { vertical: 'middle' }

    sheet.addImage(logoId, {
      tl: { col: 0.15, row: 0.1 },
      ext: { width: 40, height: 40 },
    })

    sheet.addRow([])
    const titleRow = sheet.addRow([data.title])
    titleRow.font = { bold: true, size: 13, color: { argb: 'FF09152B' } }
    sheet.addRow([`Generated: ${new Date().toISOString()}`])
    if (data.summary?.length) {
      sheet.addRow([])
      const sumTitle = sheet.addRow(['Performance Metrics'])
      sumTitle.font = { bold: true }
      for (const item of data.summary) sheet.addRow([item.label, item.value])
    }
    sheet.addRow([])
    const headerRow = sheet.addRow(data.headers.map(escapeSpreadsheetCell))
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } }
      cell.alignment = { vertical: 'middle', wrapText: true }
    })

    for (const row of data.rows) {
      const excelRow = sheet.addRow(row.map((cell) => escapeSpreadsheetCell(cellText(cell))))
      row.forEach((cell, idx) => {
        const links = cellLinks(cell)
        const target = excelRow.getCell(idx + 1)
        target.alignment = { vertical: 'top', wrapText: true }
        const firstLink = links[0]
        if (firstLink) {
          target.value = {
            text: escapeSpreadsheetCell(links.map((l) => l.label).join('\n')),
            hyperlink: firstLink.url,
            tooltip: 'Open document in browser',
          }
          target.font = { color: { argb: 'FF2563EB' }, underline: true }
        }
      })
    }

    sheet.addRow([])
    const footerRow = sheet.addRow([
      'Enterprise Project & Team Management Platform  ·  support@enterprise-ptm.com  ·  www.enterprise-ptm.com',
    ])
    footerRow.font = { italic: true, size: 9, color: { argb: 'FF64748B' } }

    sheet.columns.forEach((col, idx) => {
      col.width = idx === 0 ? 28 : idx >= data.headers.length - 3 ? 36 : 18
    })
    const arrayBuffer = await workbook.xlsx.writeBuffer()
    return Buffer.from(arrayBuffer)
  }

  if (format === 'Word') {
    const logoPng = getEnterpriseLogoPng()
    const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
    const noCellBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder }

    const tableRows = [
      new TableRow({
        tableHeader: true,
        children: data.headers.map(
          (h) =>
            new TableCell({
              shading: { type: ShadingType.CLEAR, color: 'auto', fill: '1D4ED8' },
              children: [
                new Paragraph({
                  children: [new TextRun({ text: h, bold: true, color: 'FFFFFF', size: 18, font: 'Calibri' })],
                }),
              ],
            }),
        ),
      }),
      ...data.rows.map(
        (row) =>
          new TableRow({
            children: row.map((cell) => {
              const links = cellLinks(cell)
              if (links.length > 0) {
                return new TableCell({
                  children: links.map(
                    (l) =>
                      new Paragraph({
                        children: [
                          new ExternalHyperlink({
                            link: l.url,
                            children: [
                              new TextRun({
                                text: l.label,
                                color: '2563EB',
                                underline: {},
                                size: 17,
                                font: 'Calibri',
                              }),
                            ],
                          }),
                        ],
                      }),
                  ),
                })
              }
              return new TableCell({
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: cellText(cell), size: 17, font: 'Calibri', color: '0F172A' })],
                  }),
                ],
              })
            }),
          }),
      ),
    ]
    const doc = new DocxDocument({
      sections: [
        {
          properties: {
            page: {
              size: { orientation: PageOrientation.LANDSCAPE },
              margin: { top: 720, bottom: 720, left: 720, right: 720 },
            },
          },
          headers: {
            default: new Header({
              children: [
                new Table({
                  width: { size: 100, type: WidthType.PERCENTAGE },
                  borders: {
                    top: noBorder,
                    left: noBorder,
                    right: noBorder,
                    insideHorizontal: noBorder,
                    insideVertical: noBorder,
                    bottom: { style: BorderStyle.SINGLE, size: 8, color: 'CBD5E1' },
                  },
                  rows: [
                    new TableRow({
                      children: [
                        new TableCell({
                          width: { size: 8, type: WidthType.PERCENTAGE },
                          verticalAlign: VerticalAlign.CENTER,
                          borders: noCellBorders,
                          children: [
                            new Paragraph({
                              children: [
                                new ImageRun({
                                  data: logoPng,
                                  transformation: { width: 34, height: 34 },
                                  type: 'png',
                                }),
                              ],
                            }),
                          ],
                        }),
                        new TableCell({
                          width: { size: 52, type: WidthType.PERCENTAGE },
                          verticalAlign: VerticalAlign.CENTER,
                          borders: noCellBorders,
                          children: [
                            new Paragraph({
                              children: [
                                new TextRun({ text: 'Enterprise', bold: true, size: 30, color: '09152B', font: 'Calibri' }),
                              ],
                            }),
                            new Paragraph({
                              children: [
                                new TextRun({
                                  text: 'Project & Team Management Platform',
                                  size: 18,
                                  color: '475569',
                                  font: 'Calibri',
                                }),
                              ],
                            }),
                          ],
                        }),
                        new TableCell({
                          width: { size: 40, type: WidthType.PERCENTAGE },
                          verticalAlign: VerticalAlign.CENTER,
                          borders: noCellBorders,
                          children: [
                            new Paragraph({
                              alignment: AlignmentType.RIGHT,
                              children: [
                                new TextRun({
                                  text: 'Plan   |   Assign   |   Collaborate   |   Deliver',
                                  bold: true,
                                  size: 17,
                                  color: '4F46E5',
                                  font: 'Calibri',
                                }),
                              ],
                            }),
                          ],
                        }),
                      ],
                    }),
                  ],
                }),
                new Paragraph({ text: '' }),
              ],
            }),
          },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  border: { top: { color: '4F46E5', space: 4, style: BorderStyle.SINGLE, size: 10 } },
                  children: [
                    new TextRun({
                      text: 'Enterprise Project & Team Management Platform   ·   support@enterprise-ptm.com   ·   www.enterprise-ptm.com',
                      size: 16,
                      color: '475569',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
          },
          children: [
            new Paragraph({
              children: [new TextRun({ text: data.title, bold: true, size: 30, color: '09152B', font: 'Calibri' })],
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: `Generated: ${new Date().toISOString()}`,
                  size: 18,
                  color: '64748B',
                  font: 'Calibri',
                }),
              ],
            }),
            ...(data.summary ?? []).map(
              (item) =>
                new Paragraph({
                  children: [
                    new TextRun({
                      text: `${item.label}: ${item.value}`,
                      bold: true,
                      size: 20,
                      color: '1E293B',
                      font: 'Calibri',
                    }),
                  ],
                }),
            ),
            new Paragraph({ text: '' }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: tableRows,
            }),
          ],
        },
      ],
    })
    return Packer.toBuffer(doc)
  }

  // PDF (Landscape A4 with Enterprise Letterhead Template & clickable document links)
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' })
    const chunks: Buffer[] = []
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const drawEnterpriseMark = (x: number, y: number, size: number, opacity = 1) => {
      const s = size / 64
      doc.save()
      doc.translate(x, y).scale(s).fillOpacity(opacity)
      doc
        .path('M32 4L56 17.8V26.2L47 21L32 12.5L17 21V31.5L39 19.2L47 23.8L17 40.5V43.2L32 51.8L54.5 38.8C51.2 46.8 42.5 55.2 32 60L8 46.2V17.8L32 4Z')
        .fill('#2563EB')
      doc.roundedRect(27, 38, 5, 9, 1.5).fill('#38BDF8')
      doc.roundedRect(35, 33, 5, 14, 1.5).fill('#2563EB')
      doc.roundedRect(43, 27, 5, 19, 1.5).fill('#4F46E5')
      doc
        .path('M23 48.5C33.5 48.5 44.5 43.2 52.5 33.5C47.5 44 37.5 51.2 24.5 51.5L23 48.5Z')
        .fill('#4F46E5')
      doc.restore()
    }

    let pageNum = 1
    const drawLetterhead = (pageIndex: number) => {
      const w = doc.page.width
      const h = doc.page.height
      const prevBottom = doc.page.margins.bottom
      doc.page.margins.bottom = 0

      // Top-right curved accent ribbon
      doc.save()
      doc
        .moveTo(w * 0.62, 0)
        .bezierCurveTo(w * 0.78, 22, w * 0.9, 6, w, 46)
        .lineTo(w, 0)
        .closePath()
        .fill('#4F46E5')
      doc
        .moveTo(w * 0.76, 0)
        .bezierCurveTo(w * 0.88, 12, w * 0.95, 22, w, 62)
        .lineTo(w, 0)
        .closePath()
        .fill('#09152B')
      doc.restore()

      // Top-left Enterprise brand lockup
      drawEnterpriseMark(36, 20, 32, 1)
      doc.moveTo(74, 22).lineTo(74, 50).strokeColor('#CBD5E1').lineWidth(1).stroke()
      doc.fillColor('#09152B').fontSize(15).font('Helvetica-Bold').text('Enterprise', 82, 22, { lineBreak: false })
      doc.fillColor('#475569').fontSize(8).font('Helvetica').text('Project & Team Management Platform', 82, 40, { lineBreak: false })

      // Top-right tagline
      doc
        .fillColor('#334155')
        .fontSize(8)
        .font('Helvetica')
        .text('Plan   |   Assign   |   Collaborate   |   Deliver', w - 260, 36, {
          width: 224,
          align: 'right',
          lineBreak: false,
        })

      // Header separator
      doc.moveTo(36, 58).lineTo(w - 36, 58).strokeColor('#E2E8F0').lineWidth(0.8).stroke()

      // Subtle centered background watermark
      drawEnterpriseMark(w / 2 - 90, h / 2 - 90, 180, 0.045)

      // Bottom curved footer ribbon
      doc.save()
      doc
        .moveTo(0, h - 22)
        .bezierCurveTo(w * 0.35, h - 38, w * 0.65, h - 8, w, h - 34)
        .lineTo(w, h)
        .lineTo(0, h)
        .closePath()
        .fill('#4F46E5')
      doc
        .moveTo(0, h - 14)
        .bezierCurveTo(w * 0.4, h - 28, w * 0.72, h - 4, w, h - 22)
        .lineTo(w, h)
        .lineTo(0, h)
        .closePath()
        .fill('#09152B')
      doc.restore()

      // Footer text above wave
      doc.moveTo(36, h - 48).lineTo(w - 36, h - 48).strokeColor('#E2E8F0').lineWidth(0.6).stroke()
      doc
        .fillColor('#475569')
        .fontSize(7.5)
        .font('Helvetica')
        .text(
          'Enterprise Project & Team Management Platform   ·   support@enterprise-ptm.com   ·   www.enterprise-ptm.com',
          36,
          h - 42,
          { lineBreak: false },
        )
      doc
        .fillColor('#1E293B')
        .fontSize(7.5)
        .font('Helvetica-Bold')
        .text(`Page ${pageIndex}`, w - 100, h - 42, { width: 64, align: 'right', lineBreak: false })

      doc.page.margins.bottom = prevBottom
    }

    drawLetterhead(pageNum)

    doc.fillColor('#09152B').fontSize(14).font('Helvetica-Bold').text(data.title, 36, 70)
    doc.fillColor('#64748B').fontSize(8.5).font('Helvetica').text(`Generated: ${new Date().toISOString()}`, 36, 87)

    let y = 104
    if (data.summary?.length) {
      doc.fillColor('#0F172A').fontSize(9).font('Helvetica-Bold').text('Performance Summary:', 36, y)
      y += 13
      doc.fontSize(8.5).font('Helvetica').fillColor('#334155').text(
        data.summary.map((item) => `${item.label}: ${item.value}`).join('   |   '),
        36,
        y,
      )
      y += 18
    }

    const usableW = doc.page.width - 72
    const colW = usableW / data.headers.length

    const drawHeader = (topY: number) => {
      doc.rect(36, topY, usableW, 22).fill('#1D4ED8')
      data.headers.forEach((h, i) => {
        doc.fillColor('#FFFFFF').fontSize(8).font('Helvetica-Bold').text(h, 40 + i * colW, topY + 7, {
          width: colW - 8,
          ellipsis: true,
        })
      })
      return topY + 24
    }

    y = drawHeader(y)

    data.rows.forEach((row, rIdx) => {
      const estimatedLines = Math.max(
        1,
        ...row.map((cell) => {
          const links = cellLinks(cell)
            return links.length ? links.length * 2 : cellText(cell).split('\n').reduce((lines, line) =>
              lines + Math.max(1, Math.ceil(line.length / Math.max(12, Math.floor(colW / 5)))), 0)
        }),
      )
      const rowH = Math.max(22, Math.min(90, estimatedLines * 11 + 8))

      if (y + rowH > doc.page.height - 58) {
        doc.addPage({ margin: 36, size: 'A4', layout: 'landscape' })
        pageNum += 1
        drawLetterhead(pageNum)
        y = drawHeader(68)
      }

      if (rIdx % 2 === 1) {
        doc.rect(36, y, usableW, rowH).fill('#F8FAFC')
      }
      doc.moveTo(36, y + rowH).lineTo(36 + usableW, y + rowH).strokeColor('#E2E8F0').lineWidth(0.5).stroke()

      row.forEach((cell, i) => {
        const x = 40 + i * colW
        const links = cellLinks(cell)
        if (links.length > 0) {
          let linkY = y + 5
          for (const l of links) {
            if (linkY > y + rowH - 10) break
            doc.fillColor('#2563EB').fontSize(7.5).font('Helvetica').text(l.label, x, linkY, {
              width: colW - 8,
              link: l.url,
              underline: true,
              ellipsis: true,
            })
            linkY += 12
          }
        } else {
          doc.fillColor('#0F172A').fontSize(8).font('Helvetica').text(cellText(cell), x, y + 5, {
            width: colW - 8,
            height: rowH - 8,
            ellipsis: true,
          })
        }
      })

      y += rowH
    })

    doc.end()
  })
}

export async function createExportJob(
  actor: AuthContext,
  input: {
    scope: 'platform' | 'organization'
    organizationId?: string
    reportType: string
    format: ExportFormat
    filters?: ReportFilters
  },
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const reportFilters = parseReportFilters(input.filters)
  if (input.scope === 'platform' && !actor.isSuperadmin) {
    throw new AppError(403, 'Platform exports require superadmin access.', 'FORBIDDEN')
  }
  if (input.scope === 'organization') {
    if (!input.organizationId) {
      throw new AppError(400, 'organizationId is required for organization exports.', 'ORG_REQUIRED')
    }
    if (!actor.isSuperadmin && actor.organizationId !== input.organizationId) {
      throw new AppError(403, 'Cross-tenant exports are forbidden.', 'CROSS_TENANT_DENIED')
    }
  }

  const formatMeta = MIME_BY_FORMAT[input.format]
  const rawDownloadToken = generateOpaqueToken(24)
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)

  const job = await ExportJobModel.create({
    scope: input.scope,
    organizationId: input.organizationId ? new mongoose.Types.ObjectId(input.organizationId) : undefined,
    requestedByUserId: toObjectId(actor.userId, 'actorUserId'),
    reportType: input.reportType,
    format: input.format,
    filters: reportFilters.normalized,
    status: 'processing',
    downloadTokenHash: sha256Hex(rawDownloadToken),
    expiresAt,
  })

  try {
    const data = await gatherReportData(
      input.scope,
      input.organizationId,
      input.reportType,
      reportFilters.normalized,
      actor,
    )
    const buffer = await renderReportBuffer(data, input.format)
    const storageKey = `${randomUUID()}.${formatMeta.ext}`
    await storePrivateObject('exports', storageKey, buffer, formatMeta.mime)

    job.status = 'ready'
    job.storageKey = storageKey
    job.fileName = `${input.reportType}-report-${job._id.toString().slice(-6)}.${formatMeta.ext}`
    job.mimeType = formatMeta.mime
    job.sizeBytes = buffer.length
    await job.save()
  } catch (error) {
    job.status = 'failed'
    job.errorMessage = error instanceof Error ? error.message.slice(0, 280) : 'Export failed'
    await job.save()
    throw error
  }

  await recordAuditLog({
    scope: input.scope,
    organizationId: job.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'export.generated',
    targetType: 'exportJob',
    targetId: job._id.toString(),
    metadata: { reportType: input.reportType, format: input.format },
    ...meta,
  })

  return {
    id: job._id.toString(),
    status: job.status,
    format: job.format,
    fileName: job.fileName,
    sizeBytes: job.sizeBytes,
    expiresAt: job.expiresAt,
    downloadUrl: `/api/exports/${job._id.toString()}/download?token=${rawDownloadToken}`,
  }
}

export async function downloadExportJob(
  actor: AuthContext,
  jobId: string,
  rawToken?: string,
) {
  const job = await ExportJobModel.findById(toObjectId(jobId, 'exportJobId')).select(
    '+storageKey +downloadTokenHash',
  )
  if (!job || job.status !== 'ready' || !job.storageKey) {
    throw new AppError(404, 'Export file not found.', 'NOT_FOUND')
  }
  if (job.expiresAt <= new Date()) {
    throw new AppError(410, 'This export link has expired.', 'EXPORT_EXPIRED')
  }

  if (job.scope === 'platform' && !actor.isSuperadmin) {
    throw new AppError(403, 'You do not have permission to download this platform export.', 'FORBIDDEN')
  }
  if (job.scope === 'organization') {
    if (!actor.isSuperadmin) {
      if (!actor.organizationId || job.organizationId?.toString() !== actor.organizationId) {
        throw new AppError(403, 'Cross-tenant export access is forbidden.', 'CROSS_TENANT_DENIED')
      }
      if (
        actor.membership?.role === 'employee' &&
        job.requestedByUserId.toString() !== actor.userId
      ) {
        throw new AppError(403, 'Employees can only download their own export jobs.', 'FORBIDDEN')
      }
    }
  }

  if (job.downloadTokenHash) {
    if (!rawToken || !constantTimeStringEqual(sha256Hex(rawToken), job.downloadTokenHash)) {
      throw new AppError(403, 'Invalid export download token.', 'INVALID_EXPORT_TOKEN')
    }
  }

  return {
    buffer: await readPrivateObject('exports', job.storageKey),
    fileName: job.fileName ?? `report.${MIME_BY_FORMAT[job.format].ext}`,
    mimeType: job.mimeType ?? MIME_BY_FORMAT[job.format].mime,
  }
}

