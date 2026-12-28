import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface PasswordResetOtpDocument extends Document {
  userId: mongoose.Types.ObjectId
  email: string
  otpHash: string
  attempts: number
  maxAttempts: number
  expiresAt: Date
  verifiedAt?: Date
  resetTokenHash?: string
  resetTokenExpiresAt?: Date
  consumedAt?: Date
  createdAt: Date
  updatedAt: Date
}

const passwordResetOtpSchema = new Schema<PasswordResetOtpDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254, index: true },
    otpHash: { type: String, required: true, select: false },
    attempts: { type: Number, default: 0, required: true },
    maxAttempts: { type: Number, default: 5, required: true },
    expiresAt: { type: Date, required: true, index: true },
    verifiedAt: { type: Date },
    resetTokenHash: { type: String, index: true, select: false },
    resetTokenExpiresAt: { type: Date },
    consumedAt: { type: Date },
  },
  { timestamps: true },
)

passwordResetOtpSchema.index({ email: 1, consumedAt: 1, expiresAt: -1 })
passwordResetOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const PasswordResetOtpModel: Model<PasswordResetOtpDocument> =
  mongoose.models.PasswordResetOtp ||
  mongoose.model<PasswordResetOtpDocument>('PasswordResetOtp', passwordResetOtpSchema)

