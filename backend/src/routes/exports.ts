import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/authenticate.js'
import { csrfProtection } from '../middleware/csrf.js'
import { exportRateLimiter } from '../middleware/rateLimiters.js'
import { validateBody } from '../middleware/validate.js'
import { ExportJobModel } from '../models/ExportJob.js'
import { createExportJob, downloadExportJob } from '../services/exportService.js'
import { asyncHandler } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'

const router = Router()

router.use(csrfProtection)
router.use(requireAuth)

const createExportSchema = z
  .object({
    reportType: z.enum(['tasks', 'projects', 'organizations', 'users']).default('tasks'),
    format: z.enum(['PDF', 'CSV', 'Excel', 'Word', 'TXT']).default('PDF'),
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .strict()

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const { page, limit, skip } = parsePagination(request.query, {
      allowedSortFields: ['createdAt'],
      defaultSortBy: 'createdAt',
    })
    const filter: Record<string, unknown> = request.auth!.isSuperadmin
      ? {}
      : {
          organizationId: request.auth!.organizationId,
          ...(request.auth!.role === 'employee'
            ? { requestedByUserId: request.auth!.userId }
            : {}),
        }

    const [items, total] = await Promise.all([
      ExportJobModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ExportJobModel.countDocuments(filter),
    ])

    response.json({
      items: items.map((job) => ({
        id: job._id.toString(),
        scope: job.scope,
        organizationId: job.organizationId?.toString(),
        reportType: job.reportType,
        format: job.format,
        status: job.status,
        fileName: job.fileName,
        sizeBytes: job.sizeBytes,
        expiresAt: job.expiresAt,
        createdAt: job.createdAt,
      })),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    })
  }),
)

router.post(
  '/',
  exportRateLimiter,
  validateBody(createExportSchema),
  asyncHandler(async (request, response) => {
    const scope = request.auth!.isSuperadmin ? 'platform' : 'organization'
    const job = await createExportJob(
      request.auth!,
      {
        scope,
        organizationId: request.auth!.organizationId,
        reportType: request.body.reportType,
        format: request.body.format,
        filters: { from: request.body.from, to: request.body.to },
      },
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    )
    response.status(201).json(job)
  }),
)

router.get(
  '/:exportJobId/download',
  asyncHandler(async (request, response) => {
    const token = typeof request.query.token === 'string' ? request.query.token : undefined
    const file = await downloadExportJob(
      request.auth!,
      String(request.params.exportJobId),
      token,
    )
    response.setHeader('Content-Type', file.mimeType)
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.fileName.replace(/"/g, '')}"`,
    )
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.send(file.buffer)
  }),
)

export default router

