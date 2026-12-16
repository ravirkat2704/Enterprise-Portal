import { randomUUID } from 'node:crypto'
import { Document as DocxDocument, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx'
import ExcelJS from 'exceljs'
import mongoose from 'mongoose'
import PDFDocument from 'pdfkit'
import { ExportJobModel, type ExportFormat } from '../models/ExportJob.js'
import { OrganizationModel } from '../models/Organization.js'
import { ProjectModel } from '../models/Project.js'
import { TaskModel } from '../models/Task.js'
import { UserModel } from '../models/User.js'
import type { AuthContext } from '../types/express.js'
import { generateOpaqueToken, sha256Hex } from '../utils/crypto.js'
import { AppError } from '../utils/errors.js'
import { readPrivateObject, storePrivateObject } from './privateStorageService.js'
import { escapeCsvField, escapeSpreadsheetCell } from '../utils/sanitize.js'
import { toObjectId } from '../utils/validation.js'
import { recordAuditLog } from './auditService.js'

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

interface ReportTableData {
  title: string
  headers: string[]
  rows: string[][]
  summary?: Array<{ label: string; value: string }>
}

function parseReportFilters(filters: { from?: string; to?: string } = {}) {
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
    normalized: { from: filters.from, to: filters.to },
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
  filters: { from?: string; to?: string } = {},
  actor?: AuthContext,
): Promise<ReportTableData> {
  const { dateFilter, hasDateFilter, endOfWindow } = parseReportFilters(filters)

  if (scope === 'platform') {
    if (reportType === 'users') {
      const users = await UserModel.find({
        isSuperadmin: false,
        deletedAt: { $exists: false },
        ...(hasDateFilter ? { createdAt: dateFilter } : {}),
      })
        .sort({ createdAt: -1 })
        .limit(500)
        .lean()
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
      .limit(500)
      .lean()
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
  if (reportType === 'projects') {
    const filter: Record<string, unknown> = {
      organizationId: orgObjectId,
      deletedAt: { $exists: false },
      ...(hasDateFilter ? { createdAt: dateFilter } : {}),
    }
    if (actor && !actor.isSuperadmin && actor.membership?.role === 'manager') {
      filter.managerMembershipId = actor.membership._id
    }
    const projects = await ProjectModel.find(filter).sort({ createdAt: -1 }).limit(500).lean()
    return {
      title: 'Organization Projects Report',
      headers: ['ID', 'Project Name', 'Priority', 'Status', 'End Date'],
      rows: projects.map((p) => [
        p._id.toString(),
        p.name,
        p.priority,
        p.status,
        p.endDate ? p.endDate.toISOString() : '',
      ]),
      summary: summarizeTaskMetrics(await TaskModel.find({
        organizationId: orgObjectId,
        projectId: { $in: projects.map((project) => project._id) },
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
    .limit(1000)
    .select('title status priority deadline completedAt cancelledAt createdAt')
    .lean()
  return {
    title: 'Tasks Report',
    headers: ['ID', 'Title', 'Status', 'Priority', 'Deadline', 'Completed At', 'Created At'],
    rows: tasks.map((t) => [
      t._id.toString(),
      t.title,
      t.status,
      t.priority,
      t.deadline ? t.deadline.toISOString() : '',
      t.completedAt ? t.completedAt.toISOString() : '',
      t.createdAt.toISOString(),
    ]),
    summary: summarizeTaskMetrics(tasks, endOfWindow),
  }
}

async function renderReportBuffer(data: ReportTableData, format: ExportFormat): Promise<Buffer> {
  if (format === 'CSV') {
    const lines = [
      ...(data.summary?.length ? ['Performance metrics', ...data.summary.map((item) => `${escapeCsvField(item.label)},${escapeCsvField(item.value)}`), ''] : []),
      data.headers.map(escapeCsvField).join(','),
      ...data.rows.map((row) => row.map(escapeCsvField).join(',')),
    ]
    return Buffer.from(lines.join('\r\n'), 'utf8')
  }

  if (format === 'TXT') {
    const lines = [
      data.title,
      `Generated: ${new Date().toISOString()}`,
      ...(data.summary?.length ? ['', 'Performance metrics', ...data.summary.map((item) => `${item.label}: ${item.value}`)] : []),
      '',
      data.headers.join(' | '),
      '-'.repeat(60),
      ...data.rows.map((r) => r.join(' | ')),
    ]
    return Buffer.from(lines.join('\n'), 'utf8')
  }

  if (format === 'Excel') {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Report')
    sheet.addRow([data.title])
    sheet.addRow([`Generated: ${new Date().toISOString()}`])
    if (data.summary?.length) {
      sheet.addRow([])
      sheet.addRow(['Performance metrics'])
      for (const item of data.summary) sheet.addRow([item.label, item.value])
    }
    sheet.addRow([])
    sheet.addRow(data.headers.map(escapeSpreadsheetCell))
    for (const row of data.rows) {
      sheet.addRow(row.map(escapeSpreadsheetCell))
    }
    const arrayBuffer = await workbook.xlsx.writeBuffer()
    return Buffer.from(arrayBuffer)
  }

  if (format === 'Word') {
    const tableRows = [
      new TableRow({
        children: data.headers.map(
          (h) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })] }),
        ),
      }),
      ...data.rows.map(
        (row) =>
          new TableRow({
            children: row.map((cell) => new TableCell({ children: [new Paragraph(cell)] })),
          }),
      ),
    ]
    const doc = new DocxDocument({
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun({ text: data.title, bold: true, size: 28 })] }),
            new Paragraph(`Generated: ${new Date().toISOString()}`),
            ...(data.summary ?? []).map((item) => new Paragraph(`${item.label}: ${item.value}`)),
            new Table({ rows: tableRows }),
          ],
        },
      ],
    })
    return Packer.toBuffer(doc)
  }

  // PDF
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40 })
    const chunks: Buffer[] = []
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    doc.fontSize(16).text(data.title)
    doc.fontSize(10).text(`Generated: ${new Date().toISOString()}`)
    if (data.summary?.length) {
      doc.moveDown(0.5)
      doc.fontSize(10).text('Performance metrics')
      for (const item of data.summary) doc.fontSize(9).text(`${item.label}: ${item.value}`)
    }
    doc.moveDown()
    doc.fontSize(10).text(data.headers.join(' | '))
    doc.moveDown(0.5)
    for (const row of data.rows) {
      doc.fontSize(9).text(row.join(' | '))
    }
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
    filters?: { from?: string; to?: string }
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

  if (rawToken && job.downloadTokenHash && sha256Hex(rawToken) !== job.downloadTokenHash) {
    throw new AppError(403, 'Invalid export download token.', 'INVALID_EXPORT_TOKEN')
  }

  return {
    buffer: await readPrivateObject('exports', job.storageKey),
    fileName: job.fileName ?? `report.${MIME_BY_FORMAT[job.format].ext}`,
    mimeType: job.mimeType ?? MIME_BY_FORMAT[job.format].mime,
  }
}

