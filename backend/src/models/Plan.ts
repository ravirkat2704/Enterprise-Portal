import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface PlanDocument extends Document {
  code: string
  name: string
  description?: string
  maxUsers: number
  maxProjects: number
  maxStorageMb: number
  features: string[]
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

const planSchema = new Schema<PlanDocument>(
  {
    code: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 300 },
    maxUsers: { type: Number, required: true, min: 1 },
    maxProjects: { type: Number, required: true, min: 1 },
    maxStorageMb: { type: Number, required: true, min: 1 },
    features: { type: [String], default: [] },
    isActive: { type: Boolean, default: true, required: true },
  },
  { timestamps: true },
)

export const PlanModel: Model<PlanDocument> =
  mongoose.models.Plan || mongoose.model<PlanDocument>('Plan', planSchema)

