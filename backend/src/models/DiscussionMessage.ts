import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface DiscussionMessageDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  projectId: mongoose.Types.ObjectId
  authorMembershipId: mongoose.Types.ObjectId
  authorName: string
  body: string
  createdAt: Date
  updatedAt: Date
}

const discussionMessageSchema = new Schema<DiscussionMessageDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    authorMembershipId: { type: Schema.Types.ObjectId, ref: 'Membership', required: true },
    authorName: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
  },
  { timestamps: true },
)

discussionMessageSchema.index({ organizationId: 1, projectId: 1, createdAt: -1 })

export const DiscussionMessageModel: Model<DiscussionMessageDocument> =
  mongoose.models.DiscussionMessage ||
  mongoose.model<DiscussionMessageDocument>('DiscussionMessage', discussionMessageSchema)
