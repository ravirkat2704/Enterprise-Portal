import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface CommentDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  projectId: mongoose.Types.ObjectId
  taskId?: mongoose.Types.ObjectId
  authorMembershipId: mongoose.Types.ObjectId
  body: string
  editedAt?: Date
  deletedAt?: Date
  deletedBy?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const commentSchema = new Schema<CommentDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', index: true },
    authorMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership', required: true },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    editedAt: { type: Date },
    deletedAt: { type: Date },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
)

commentSchema.index({ organizationId: 1, taskId: 1, deletedAt: 1, createdAt: 1 })
commentSchema.index({ organizationId: 1, projectId: 1, deletedAt: 1, createdAt: -1 })

export const CommentModel: Model<CommentDocument> =
  mongoose.models.Comment || mongoose.model<CommentDocument>('Comment', commentSchema)

