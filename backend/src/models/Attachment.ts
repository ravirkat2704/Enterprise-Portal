import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface AttachmentDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  projectId: mongoose.Types.ObjectId
  taskId?: mongoose.Types.ObjectId
  commentId?: mongoose.Types.ObjectId
  uploaderMembershipId: mongoose.Types.ObjectId
  storageKey: string
  originalName: string
  mimeType: string
  sizeBytes: number
  scanStatus: 'pending' | 'clean' | 'quarantined'
  deletedAt?: Date
  createdAt: Date
  updatedAt: Date
}

const attachmentSchema = new Schema<AttachmentDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', index: true },
    commentId: { type: Schema.Types.ObjectId, ref: 'Comment' },
    uploaderMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership', required: true },
    storageKey: { type: String, required: true, select: false },
    originalName: { type: String, required: true, trim: true, maxlength: 255 },
    mimeType: { type: String, required: true, trim: true, maxlength: 120 },
    sizeBytes: { type: Number, required: true, min: 1 },
    scanStatus: {
      type: String,
      enum: ['pending', 'clean', 'quarantined'],
      default: 'clean',
      required: true,
    },
    deletedAt: { type: Date },
  },
  { timestamps: true },
)

attachmentSchema.index({ organizationId: 1, taskId: 1, deletedAt: 1 })
attachmentSchema.index({ organizationId: 1, projectId: 1, deletedAt: 1 })

export const AttachmentModel: Model<AttachmentDocument> =
  mongoose.models.Attachment || mongoose.model<AttachmentDocument>('Attachment', attachmentSchema)

