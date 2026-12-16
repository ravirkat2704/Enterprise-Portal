import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface TeamDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  departmentId?: mongoose.Types.ObjectId
  name: string
  description?: string
  leadMembershipId?: mongoose.Types.ObjectId
  status: 'active' | 'archived'
  createdAt: Date
  updatedAt: Date
}

const teamSchema = new Schema<TeamDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 500 },
    leadMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    status: { type: String, enum: ['active', 'archived'], default: 'active', required: true },
  },
  { timestamps: true },
)

teamSchema.index({ organizationId: 1, name: 1 }, { unique: true })
teamSchema.index({ organizationId: 1, departmentId: 1, status: 1 })

export const TeamModel: Model<TeamDocument> =
  mongoose.models.Team || mongoose.model<TeamDocument>('Team', teamSchema)

