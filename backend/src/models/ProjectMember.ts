import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type ProjectAssignmentRole = 'lead' | 'contributor' | 'reviewer' | 'observer'

export interface ProjectMemberDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  projectId: mongoose.Types.ObjectId
  membershipId: mongoose.Types.ObjectId
  assignmentRole: ProjectAssignmentRole
  addedByMembershipId?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const projectMemberSchema = new Schema<ProjectMemberDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    membershipId: { type: Schema.Types.ObjectId, ref: 'Membership', required: true, index: true },
    assignmentRole: {
      type: String,
      enum: ['lead', 'contributor', 'reviewer', 'observer'],
      default: 'contributor',
      required: true,
    },
    addedByMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
  },
  { timestamps: true },
)

projectMemberSchema.index({ projectId: 1, membershipId: 1 }, { unique: true })
projectMemberSchema.index({ organizationId: 1, membershipId: 1 })

export const ProjectMemberModel: Model<ProjectMemberDocument> =
  mongoose.models.ProjectMember ||
  mongoose.model<ProjectMemberDocument>('ProjectMember', projectMemberSchema)

