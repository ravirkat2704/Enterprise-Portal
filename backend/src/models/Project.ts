import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type ProjectPriority = 'low' | 'medium' | 'high' | 'critical'
export type ProjectStatus = 'planned' | 'active' | 'on_hold' | 'completed' | 'archived'

export interface ProjectDocumentMetadata {
  attachmentId: mongoose.Types.ObjectId
  title: string
  addedAt: Date
}

export interface ProjectDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  name: string
  description?: string
  startDate?: Date
  endDate?: Date
  priority: ProjectPriority
  status: ProjectStatus
  managerMembershipId?: mongoose.Types.ObjectId
  createdByMembershipId?: mongoose.Types.ObjectId
  documents: ProjectDocumentMetadata[]
  archivedAt?: Date
  deletedAt?: Date
  deletedBy?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const projectSchema = new Schema<ProjectDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, trim: true, maxlength: 4000 },
    startDate: { type: Date },
    endDate: { type: Date },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
      required: true,
    },
    status: {
      type: String,
      enum: ['planned', 'active', 'on_hold', 'completed', 'archived'],
      default: 'active',
      required: true,
    },
    managerMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    createdByMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    documents: [
      {
        attachmentId: { type: Schema.Types.ObjectId, ref: 'Attachment', required: true },
        title: { type: String, required: true, trim: true, maxlength: 140 },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    archivedAt: { type: Date },
    deletedAt: { type: Date },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
)

projectSchema.index({ organizationId: 1, status: 1, deletedAt: 1, createdAt: -1 })
projectSchema.index({ organizationId: 1, managerMembershipId: 1, deletedAt: 1 })

export const ProjectModel: Model<ProjectDocument> =
  mongoose.models.Project || mongoose.model<ProjectDocument>('Project', projectSchema)

