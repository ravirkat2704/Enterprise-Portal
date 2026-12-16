import { Router } from 'express'
import { requireAuth } from '../middleware/authenticate.js'
import { csrfProtection } from '../middleware/csrf.js'
import { NotificationModel } from '../models/Notification.js'
import { AppError, asyncHandler } from '../utils/errors.js'
import { parsePagination } from '../utils/pagination.js'
import { toObjectId } from '../utils/validation.js'

const router = Router()

router.use(csrfProtection)
router.use(requireAuth)

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const { page, limit, skip } = parsePagination(request.query, {
      allowedSortFields: ['createdAt'],
      defaultSortBy: 'createdAt',
    })
    const filter: Record<string, unknown> = {
      recipientUserId: toObjectId(request.auth!.userId, 'userId'),
    }
    if (request.query.unread === 'true') {
      filter.readAt = { $exists: false }
    }

    const [items, total] = await Promise.all([
      NotificationModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      NotificationModel.countDocuments(filter),
    ])

    response.json({
      items: items.map((n) => ({
        id: n._id.toString(),
        organizationId: n.organizationId?.toString(),
        type: n.type,
        title: n.title,
        message: n.message,
        entityType: n.entityType,
        entityId: n.entityId,
        readAt: n.readAt,
        createdAt: n.createdAt,
      })),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    })
  }),
)

router.patch(
  '/:notificationId/read',
  asyncHandler(async (request, response) => {
    const updated = await NotificationModel.findOneAndUpdate(
      {
        _id: toObjectId(String(request.params.notificationId), 'notificationId'),
        recipientUserId: toObjectId(request.auth!.userId, 'userId'),
      },
      { $set: { readAt: new Date() } },
      { returnDocument: 'after' },
    )
    if (!updated) {
      throw new AppError(404, 'Notification not found.', 'NOT_FOUND')
    }
    response.json({ id: updated._id.toString(), readAt: updated.readAt })
  }),
)

export default router

