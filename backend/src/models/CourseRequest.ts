import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type CourseRequestStatus = 'pending_routing' | 'pending_manager' | 'approved' | 'rejected'

export interface CourseRequestDocument extends Document {
  courseId: mongoose.Types.ObjectId
  employeeUserId: mongoose.Types.ObjectId
  activeEmployeeUserId?: mongoose.Types.ObjectId
  organizationId?: mongoose.Types.ObjectId
  employeeMembershipId?: mongoose.Types.ObjectId
  assignedManagerMembershipId?: mongoose.Types.ObjectId
  status: CourseRequestStatus
  priceAmountAtRequest: number | null
  durationMonths: 1 | 2 | 3 | 4 | 5 | 6
  currency: 'INR'
  requestedAt: Date
  routedAt?: Date
  assignedAt?: Date
  decidedAt?: Date
  courseStartDate?: string
  courseEndDate?: string
  courseDateSource?: 'confirmed' | 'login_estimate' | 'registration'
  decisionReason?: string
  createdAt: Date
  updatedAt: Date
}

const courseRequestSchema = new Schema<CourseRequestDocument>(
  {
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    employeeUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    activeEmployeeUserId: { type: Schema.Types.ObjectId, ref: 'User', unique: true, sparse: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', index: true },
    employeeMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    assignedManagerMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership' },
    status: {
      type: String,
      enum: ['pending_routing', 'pending_manager', 'approved', 'rejected'],
      default: 'pending_routing',
      required: true,
      index: true,
    },
    priceAmountAtRequest: { type: Number, min: 0, default: null },
    durationMonths: { type: Number, enum: [1, 2, 3, 4, 5, 6], default: 1, required: true },
    currency: { type: String, enum: ['INR'], default: 'INR', required: true },
    requestedAt: { type: Date, default: Date.now, required: true },
    routedAt: { type: Date },
    assignedAt: { type: Date },
    decidedAt: { type: Date },
    courseStartDate: { type: String },
    courseEndDate: { type: String },
    courseDateSource: { type: String, enum: ['confirmed', 'login_estimate', 'registration'] },
    decisionReason: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true },
)

courseRequestSchema.index({ employeeUserId: 1, courseId: 1, createdAt: -1 })
courseRequestSchema.index({ organizationId: 1, status: 1, createdAt: -1 })
courseRequestSchema.index({ assignedManagerMembershipId: 1, status: 1, createdAt: -1 })
courseRequestSchema.index({ employeeUserId: 1, status: 1, createdAt: -1 })

export const CourseRequestModel: Model<CourseRequestDocument> =
  mongoose.models.CourseRequest || mongoose.model<CourseRequestDocument>('CourseRequest', courseRequestSchema)
