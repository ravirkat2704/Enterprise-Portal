import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface NotificationDocument extends Document {
  organizationId?: mongoose.Types.ObjectId
  recipientUserId: mongoose.Types.ObjectId
  recipientMembershipId?: mongoose.Types.ObjectId
  type: string
  title: string
  message: string
  entityType?: string
  entityId?: string
  readAt?: Date
  deliveredAt?: Date
  createdAt: Date
  updatedAt: Date
}

const notificationSchema = new Schema<NotificationDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', index: true },
    recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recipientMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    type: { type: String, required: true, trim: true, maxlength: 80 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    entityType: { type: String, trim: true, maxlength: 60 },
    entityId: { type: String, trim: true, maxlength: 64 },
    readAt: { type: Date },
    deliveredAt: { type: Date },
  },
  { timestamps: true },
)

notificationSchema.index({ recipientUserId: 1, readAt: 1, createdAt: -1 })
notificationSchema.index({ organizationId: 1, recipientUserId: 1, createdAt: -1 })

export const NotificationModel: Model<NotificationDocument> =
  mongoose.models.Notification ||
  mongoose.model<NotificationDocument>('Notification', notificationSchema)

