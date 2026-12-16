import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface MonthlyReportRunDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  periodKey: string
  status: 'processing' | 'sent' | 'failed'
  lockExpiresAt: Date
  recipientCount: number
  errorMessage?: string
  sentAt?: Date
  createdAt: Date
  updatedAt: Date
}

const monthlyReportRunSchema = new Schema<MonthlyReportRunDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    periodKey: { type: String, required: true },
    status: { type: String, enum: ['processing', 'sent', 'failed'], required: true },
    lockExpiresAt: { type: Date, required: true, index: true },
    recipientCount: { type: Number, default: 0 },
    errorMessage: { type: String, maxlength: 300 },
    sentAt: { type: Date },
  },
  { timestamps: true },
)

monthlyReportRunSchema.index({ organizationId: 1, periodKey: 1 }, { unique: true })

export const MonthlyReportRunModel: Model<MonthlyReportRunDocument> =
  mongoose.models.MonthlyReportRun ||
  mongoose.model<MonthlyReportRunDocument>('MonthlyReportRun', monthlyReportRunSchema)
