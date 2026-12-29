import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface RefreshSessionDocument extends Document {
  userId: mongoose.Types.ObjectId
  tokenHash: string
  accessTokenJti: string
  familyId: string
  expiresAt: Date
  absoluteExpiresAt: Date
  revokedAt?: Date
  familyRevokedAt?: Date
  revokedReason?: string
  replacedByTokenHash?: string
  ipAddress?: string
  userAgent?: string
  createdAt: Date
  updatedAt: Date
}

const refreshSessionSchema = new Schema<RefreshSessionDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, select: false },
    accessTokenJti: { type: String, required: true, select: false },
    familyId: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
    absoluteExpiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    familyRevokedAt: { type: Date },
    revokedReason: { type: String, trim: true, maxlength: 120 },
    replacedByTokenHash: { type: String, select: false },
    ipAddress: { type: String, trim: true, maxlength: 64 },
    userAgent: { type: String, trim: true, maxlength: 255 },
  },
  { timestamps: true },
)

refreshSessionSchema.index({ userId: 1, revokedAt: 1, expiresAt: 1 })
refreshSessionSchema.index({ accessTokenJti: 1 }, { unique: true, sparse: true })
refreshSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const RefreshSessionModel: Model<RefreshSessionDocument> =
  mongoose.models.RefreshSession ||
  mongoose.model<RefreshSessionDocument>('RefreshSession', refreshSessionSchema)

