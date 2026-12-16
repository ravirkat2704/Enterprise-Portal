import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface AuditLogDocument extends Document {
  scope: 'platform' | 'organization'
  organizationId?: mongoose.Types.ObjectId
  actorUserId?: mongoose.Types.ObjectId
  actorEmail?: string
  actorRole: string
  action: string
  targetType: string
  targetId?: string
  reason?: string
  metadata?: Record<string, unknown>
  requestId?: string
  ipAddress?: string
  userAgent?: string
  createdAt: Date
}

const auditLogSchema = new Schema<AuditLogDocument>(
  {
    scope: { type: String, enum: ['platform', 'organization'], required: true, index: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', index: true },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorEmail: { type: String, lowercase: true, trim: true, maxlength: 254 },
    actorRole: { type: String, required: true, trim: true, maxlength: 40 },
    action: { type: String, required: true, trim: true, maxlength: 100, index: true },
    targetType: { type: String, required: true, trim: true, maxlength: 60 },
    targetId: { type: String, trim: true, maxlength: 64 },
    reason: { type: String, trim: true, maxlength: 500 },
    metadata: { type: Schema.Types.Mixed },
    requestId: { type: String, trim: true, maxlength: 80 },
    ipAddress: { type: String, trim: true, maxlength: 64 },
    userAgent: { type: String, trim: true, maxlength: 255 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    strict: true,
  },
)

auditLogSchema.index({ scope: 1, createdAt: -1 })
auditLogSchema.index({ organizationId: 1, createdAt: -1 })
auditLogSchema.index({ actorUserId: 1, createdAt: -1 })

export const AuditLogModel: Model<AuditLogDocument> =
  mongoose.models.AuditLog || mongoose.model<AuditLogDocument>('AuditLog', auditLogSchema)

