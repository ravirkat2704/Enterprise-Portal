import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface TaskDependencyDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  projectId: mongoose.Types.ObjectId
  predecessorTaskId: mongoose.Types.ObjectId
  dependentTaskId: mongoose.Types.ObjectId
  createdByMembershipId?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const taskDependencySchema = new Schema<TaskDependencyDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    predecessorTaskId: { type: Schema.Types.ObjectId, ref: 'Task', required: true },
    dependentTaskId: { type: Schema.Types.ObjectId, ref: 'Task', required: true },
    createdByMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
  },
  { timestamps: true },
)

taskDependencySchema.index({ predecessorTaskId: 1, dependentTaskId: 1 }, { unique: true })
taskDependencySchema.index({ organizationId: 1, dependentTaskId: 1 })

export const TaskDependencyModel: Model<TaskDependencyDocument> =
  mongoose.models.TaskDependency ||
  mongoose.model<TaskDependencyDocument>('TaskDependency', taskDependencySchema)

