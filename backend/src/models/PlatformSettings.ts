import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface PlatformSettingsDocument extends Document {
  key: 'default'
  organizationSignup: 'invite-only' | 'open'
  defaultAccountStatus: 'active' | 'pending'
  sessionDurationHours: number
  auditRetentionMonths: number
  updatedByUserId?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const platformSettingsSchema = new Schema<PlatformSettingsDocument>(
  {
    key: { type: String, enum: ['default'], default: 'default', unique: true, required: true },
    organizationSignup: {
      type: String,
      enum: ['invite-only', 'open'],
      default: 'invite-only',
      required: true,
    },
    defaultAccountStatus: {
      type: String,
      enum: ['active', 'pending'],
      default: 'active',
      required: true,
    },
    sessionDurationHours: { type: Number, default: 24, min: 1, max: 720, required: true },
    auditRetentionMonths: { type: Number, default: 12, min: 1, max: 120, required: true },
    updatedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
)

export const PlatformSettingsModel: Model<PlatformSettingsDocument> =
  mongoose.models.PlatformSettings ||
  mongoose.model<PlatformSettingsDocument>('PlatformSettings', platformSettingsSchema)

