import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface DepartmentDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  name: string
  description?: string
  leadMembershipId?: mongoose.Types.ObjectId
  status: 'active' | 'archived'
  createdAt: Date
  updatedAt: Date
}

const departmentSchema = new Schema<DepartmentDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 500 },
    leadMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    status: { type: String, enum: ['active', 'archived'], default: 'active', required: true },
  },
  { timestamps: true },
)

departmentSchema.index({ organizationId: 1, name: 1 }, { unique: true })
departmentSchema.index({ organizationId: 1, status: 1 })

export const DepartmentModel: Model<DepartmentDocument> =
  mongoose.models.Department || mongoose.model<DepartmentDocument>('Department', departmentSchema)

