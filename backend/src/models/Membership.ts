import mongoose, { Schema, type Document, type Model } from 'mongoose'
import type { CourseDomain } from './Course.js'

export type OrgRole = 'admin' | 'manager' | 'employee'
export type MembershipStatus = 'active' | 'restricted' | 'blocked' | 'removed'

export interface MembershipDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  role: OrgRole
  designation?: string
  courseDomains: CourseDomain[]
  departmentId?: mongoose.Types.ObjectId
  teamId?: mongoose.Types.ObjectId
  managerMembershipId?: mongoose.Types.ObjectId
  status: MembershipStatus
  restrictionReason?: string
  restrictedAt?: Date
  restrictedBy?: mongoose.Types.ObjectId
  joinedAt: Date
  createdAt: Date
  updatedAt: Date
}

const membershipSchema = new Schema<MembershipDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ['admin', 'manager', 'employee'], required: true },
    designation: { type: String, trim: true, maxlength: 100 },
    courseDomains: {
      type: [String],
      default: [],
    },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team' },
    managerMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    status: {
      type: String,
      enum: ['active', 'restricted', 'blocked', 'removed'],
      default: 'active',
      required: true,
    },
    restrictionReason: { type: String, trim: true, maxlength: 500 },
    restrictedAt: { type: Date },
    restrictedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    joinedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
)

membershipSchema.index({ organizationId: 1, userId: 1 }, { unique: true })
membershipSchema.index({ userId: 1, status: 1, createdAt: 1 })
membershipSchema.index({ organizationId: 1, role: 1, status: 1 })
membershipSchema.index({ organizationId: 1, managerMembershipId: 1, status: 1 })
membershipSchema.index({ organizationId: 1, departmentId: 1, status: 1 })

export const MembershipModel: Model<MembershipDocument> =
  mongoose.models.Membership || mongoose.model<MembershipDocument>('Membership', membershipSchema)

