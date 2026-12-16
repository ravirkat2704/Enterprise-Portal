import { Router } from 'express'
import { requireAuth } from '../middleware/authenticate.js'
import { requireOrganizationAccess } from '../middleware/authorize.js'
import { downloadAuthorizedAttachment } from '../services/taskService.js'
import { asyncHandler } from '../utils/errors.js'

const router = Router()

router.use(requireAuth)
router.use(requireOrganizationAccess({ allowedOrgRoles: ['admin', 'manager', 'employee'] }))

router.get(
  '/:attachmentId/download',
  asyncHandler(async (request, response) => {
    const file = await downloadAuthorizedAttachment(
      request.auth!,
      String(request.params.attachmentId),
    )
    response.setHeader('Content-Type', file.mimeType)
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.originalName.replace(/"/g, '')}"`,
    )
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.send(file.buffer)
  }),
)

export default router

