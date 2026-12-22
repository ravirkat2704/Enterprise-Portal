import { Router } from 'express'
import { requireAuth } from '../middleware/authenticate.js'
import { downloadAuthorizedAttachment } from '../services/taskService.js'
import { asyncHandler } from '../utils/errors.js'

const router = Router()

router.use(requireAuth)

const SAFE_INLINE_IMAGES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const SANDBOXED_INLINE_DOCS = new Set(['application/pdf', 'text/plain', 'text/csv'])

router.get(
  '/:attachmentId/download',
  asyncHandler(async (request, response) => {
    const file = await downloadAuthorizedAttachment(
      request.auth!,
      String(request.params.attachmentId),
    )
    const wantsInline = request.query.inline === 'true' || request.query.inline === '1'
    const allowInline =
      wantsInline && (SAFE_INLINE_IMAGES.has(file.mimeType) || SANDBOXED_INLINE_DOCS.has(file.mimeType))
    response.setHeader('Content-Type', file.mimeType)
    response.setHeader(
      'Content-Disposition',
      `${allowInline ? 'inline' : 'attachment'}; filename="${file.originalName.replace(/"/g, '')}"`,
    )
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (allowInline && SANDBOXED_INLINE_DOCS.has(file.mimeType)) {
      response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    }
    response.send(file.buffer)
  }),
)

export default router

