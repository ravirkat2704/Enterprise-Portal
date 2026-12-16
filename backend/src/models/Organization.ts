import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type OrganizationStatus = 'active' | 'inactive' | 'archived'

export interface OrganizationSettings {
  defaultTaskPriority: 'low' | 'medium' | 'high' | 'critical'
  allowEmployeeComments: boolean
  allowEmployeeAttachments: boolean
  timezone: string
  workingDays: number[]
  monthlyPerformanceReportsEnabled: boolean
}

export interface OrganizationDocument extends Document {
  name: string
  slug: string
  logoKey?: string
  contactEmail?: string
  contactPhone?: string
  website?: string
  address?: string
  status: OrganizationStatus
  settings: OrganizationSettings
  subscriptionId?: mongoose.Types.ObjectId
  archivedAt?: Date
  archivedBy?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const organizationSchema = new Schema<OrganizationDocument>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 90 },
    logoKey: { type: String, trim: true, maxlength: 255, select: false },
    contactEmail: { type: String, lowercase: true, trim: true, maxlength: 254 },
    contactPhone: { type: String, trim: true, maxlength: 32 },
    website: { type: String, trim: true, maxlength: 255 },
    address: { type: String, trim: true, maxlength: 250 },
    status: {
      type: String,
      enum: ['active', 'inactive', 'archived'],
      default: 'active',
      required: true,
      index: true,
    },
    settings: {
      defaultTaskPriority: {
        type: String,
        enum: ['low', 'medium', 'high', 'critical'],
        default: 'medium',
      },
      allowEmployeeComments: { type: Boolean, default: true },
      allowEmployeeAttachments: { type: Boolean, default: true },
      timezone: { type: String, default: 'UTC', trim: true, maxlength: 64 },
      workingDays: { type: [Number], default: [1, 2, 3, 4, 5] },
      monthlyPerformanceReportsEnabled: { type: Boolean, default: false },
    },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription' },
    archivedAt: { type: Date },
    archivedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
)

organizationSchema.index({ status: 1, createdAt: -1 })

export const OrganizationModel: Model<OrganizationDocument> =
  mongoose.models.Organization ||
  mongoose.model<OrganizationDocument>('Organization', organizationSchema)

