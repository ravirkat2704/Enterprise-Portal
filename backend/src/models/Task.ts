import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type TaskStatus =
  | 'todo'
  | 'in_progress'
  | 'review'
  | 'changes_requested'
  | 'completed'
  | 'cancelled'

export type TaskPriority = 'low' | 'medium' | 'high' | 'critical'

export interface TaskDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  projectId: mongoose.Types.ObjectId
  title: string
  description?: string
  assigneeMembershipId?: mongoose.Types.ObjectId
  creatorMembershipId?: mongoose.Types.ObjectId
  reviewerMembershipId?: mongoose.Types.ObjectId
  priority: TaskPriority
  deadline?: Date
  status: TaskStatus
  parentTaskId?: mongoose.Types.ObjectId
  reviewDecision?: 'approved' | 'changes_requested'
  reviewComment?: string
  reviewedAt?: Date
  reviewedByMembershipId?: mongoose.Types.ObjectId
  submittedForReviewAt?: Date
  startedAt?: Date
  completedAt?: Date
  cancelledAt?: Date
  cancelReason?: string
  cancelledByMembershipId?: mongoose.Types.ObjectId
  deletedAt?: Date
  deletedBy?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const taskSchema = new Schema<TaskDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 8000 },
    assigneeMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    creatorMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    reviewerMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
      required: true,
    },
    deadline: { type: Date },
    status: {
      type: String,
      enum: ['todo', 'in_progress', 'review', 'changes_requested', 'completed', 'cancelled'],
      default: 'todo',
      required: true,
    },
    parentTaskId: { type: Schema.Types.ObjectId, ref: 'Task' },
    reviewDecision: { type: String, enum: ['approved', 'changes_requested'] },
    reviewComment: { type: String, trim: true, maxlength: 2000 },
    reviewedAt: { type: Date },
    reviewedByMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    submittedForReviewAt: { type: Date },
    startedAt: { type: Date },
    completedAt: { type: Date },
    cancelledAt: { type: Date },
    cancelReason: { type: String, trim: true, maxlength: 500 },
    cancelledByMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    deletedAt: { type: Date },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
)

taskSchema.index({ organizationId: 1, projectId: 1, status: 1, deletedAt: 1 })
taskSchema.index({ organizationId: 1, projectId: 1, deletedAt: 1, createdAt: -1 })
taskSchema.index({ organizationId: 1, assigneeMembershipId: 1, status: 1, deletedAt: 1 })
taskSchema.index({ organizationId: 1, deadline: 1, status: 1 })
taskSchema.index({ organizationId: 1, parentTaskId: 1 })

export const TaskModel: Model<TaskDocument> =
  mongoose.models.Task || mongoose.model<TaskDocument>('Task', taskSchema)

