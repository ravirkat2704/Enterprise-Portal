import mongoose, { Schema, type Document, type Model } from 'mongoose'
import type { OrgRole } from './Membership.js'
import type { CourseDomain } from './Course.js'

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired'

export interface InvitationDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  email: string
  intendedFirstName?: string
  intendedLastName?: string
  role: OrgRole
  designation?: string
  courseDomains: CourseDomain[]
  inviterUserId: mongoose.Types.ObjectId
  inviterMembershipId?: mongoose.Types.ObjectId
  departmentId?: mongoose.Types.ObjectId
  teamId?: mongoose.Types.ObjectId
  managerMembershipId?: mongoose.Types.ObjectId
  tokenHash: string
  temporaryPasswordHash: string
  expiresAt: Date
  acceptedAt?: Date
  acceptedByUserId?: mongoose.Types.ObjectId
  revokedAt?: Date
  revokedByUserId?: mongoose.Types.ObjectId
  status: InvitationStatus
  createdAt: Date
  updatedAt: Date
}

const invitationSchema = new Schema<InvitationDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    intendedFirstName: { type: String, trim: true, maxlength: 60 },
    intendedLastName: { type: String, trim: true, maxlength: 60 },
    role: { type: String, enum: ['admin', 'manager', 'employee'], required: true },
    designation: { type: String, trim: true, maxlength: 100 },
    courseDomains: {
      type: [String],
      default: [],
    },
    inviterUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    inviterMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team' },
    managerMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    tokenHash: { type: String, required: true, unique: true, select: false },
    temporaryPasswordHash: { type: String, select: false },
    expiresAt: { type: Date, required: true, index: true },
    acceptedAt: { type: Date },
    acceptedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    revokedAt: { type: Date },
    revokedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'revoked', 'expired'],
      default: 'pending',
      required: true,
    },
  },
  { timestamps: true },
)

invitationSchema.index({ organizationId: 1, email: 1, status: 1 })
invitationSchema.index({ organizationId: 1, status: 1, createdAt: -1 })

export const InvitationModel: Model<InvitationDocument> =
  mongoose.models.Invitation || mongoose.model<InvitationDocument>('Invitation', invitationSchema)

