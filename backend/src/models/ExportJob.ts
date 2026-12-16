import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type ExportFormat = 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT'

export interface ExportJobDocument extends Document {
  scope: 'platform' | 'organization'
  organizationId?: mongoose.Types.ObjectId
  requestedByUserId: mongoose.Types.ObjectId
  reportType: string
  format: ExportFormat
  filters?: Record<string, unknown>
  status: 'pending' | 'processing' | 'ready' | 'failed' | 'expired'
  storageKey?: string
  fileName?: string
  mimeType?: string
  sizeBytes?: number
  downloadTokenHash?: string
  expiresAt: Date
  errorMessage?: string
  createdAt: Date
  updatedAt: Date
}

const exportJobSchema = new Schema<ExportJobDocument>(
  {
    scope: { type: String, enum: ['platform', 'organization'], required: true, index: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', index: true },
    requestedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reportType: { type: String, required: true, trim: true, maxlength: 80 },
    format: { type: String, enum: ['PDF', 'CSV', 'Excel', 'Word', 'TXT'], required: true },
    filters: { type: Schema.Types.Mixed },
    status: {
      type: String,
      enum: ['pending', 'processing', 'ready', 'failed', 'expired'],
      default: 'pending',
      required: true,
    },
    storageKey: { type: String, select: false },
    fileName: { type: String, trim: true, maxlength: 180 },
    mimeType: { type: String, trim: true, maxlength: 120 },
    sizeBytes: { type: Number },
    downloadTokenHash: { type: String, select: false },
    expiresAt: { type: Date, required: true, index: true },
    errorMessage: { type: String, trim: true, maxlength: 300 },
  },
  { timestamps: true },
)

exportJobSchema.index({ requestedByUserId: 1, createdAt: -1 })
exportJobSchema.index({ organizationId: 1, createdAt: -1 })

export const ExportJobModel: Model<ExportJobDocument> =
  mongoose.models.ExportJob || mongoose.model<ExportJobDocument>('ExportJob', exportJobSchema)

