import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface ActivityEventDocument extends Document {
  scope: 'platform' | 'organization'
  organizationId?: mongoose.Types.ObjectId
  actorUserId?: mongoose.Types.ObjectId
  actorMembershipId?: mongoose.Types.ObjectId
  actorName: string
  action: string
  entityType: string
  entityId?: string
  summary: string
  metadata?: Record<string, unknown>
  createdAt: Date
  updatedAt: Date
}

const activityEventSchema = new Schema<ActivityEventDocument>(
  {
    scope: { type: String, enum: ['platform', 'organization'], required: true, index: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', index: true },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    actorName: { type: String, required: true, trim: true, maxlength: 120 },
    action: { type: String, required: true, trim: true, maxlength: 80 },
    entityType: { type: String, required: true, trim: true, maxlength: 60 },
    entityId: { type: String, trim: true, maxlength: 64 },
    summary: { type: String, required: true, trim: true, maxlength: 300 },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
)

activityEventSchema.index({ organizationId: 1, createdAt: -1 })
activityEventSchema.index({ scope: 1, createdAt: -1 })
activityEventSchema.index({ createdAt: -1 })

export const ActivityEventModel: Model<ActivityEventDocument> =
  mongoose.models.ActivityEvent ||
  mongoose.model<ActivityEventDocument>('ActivityEvent', activityEventSchema)

