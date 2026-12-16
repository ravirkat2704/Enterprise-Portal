import mongoose, { Schema, type Document, type Model } from 'mongoose'

export const COURSE_DEFINITIONS = [
  { code: 'full_stack_development', name: 'Full Stack Development', sortOrder: 1 },
  { code: 'application_development', name: 'Application Development', sortOrder: 2 },
  { code: 'data_analytics', name: 'Data Analytics', sortOrder: 3 },
  { code: 'ui_ux_design', name: 'UI/UX Design', sortOrder: 4 },
  { code: 'cloud_devops', name: 'Cloud & DevOps', sortOrder: 5 },
] as const

export type CourseDomain = string

export interface CourseDocument extends Document {
  code: CourseDomain
  name: string
  description?: string
  priceAmount: number | null
  currency: 'INR'
  isActive: boolean
  sortOrder: number
  createdAt: Date
  updatedAt: Date
}

const courseSchema = new Schema<CourseDocument>(
  {
    code: { type: String, trim: true, maxlength: 120, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 1000 },
    priceAmount: { type: Number, min: 0, default: null },
    currency: { type: String, enum: ['INR'], default: 'INR', required: true },
    isActive: { type: Boolean, default: true, required: true },
    sortOrder: { type: Number, default: 0, required: true },
  },
  { timestamps: true },
)

export const CourseModel: Model<CourseDocument> =
  mongoose.models.Course || mongoose.model<CourseDocument>('Course', courseSchema)
