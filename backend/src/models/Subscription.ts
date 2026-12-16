import mongoose, { Schema, type Document, type Model } from 'mongoose'

export interface SubscriptionDocument extends Document {
  organizationId: mongoose.Types.ObjectId
  planId: mongoose.Types.ObjectId
  status: 'trial' | 'active' | 'past_due' | 'suspended' | 'cancelled'
  startsAt: Date
  endsAt?: Date
  createdAt: Date
  updatedAt: Date
}

const subscriptionSchema = new Schema<SubscriptionDocument>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, unique: true },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true },
    status: {
      type: String,
      enum: ['trial', 'active', 'past_due', 'suspended', 'cancelled'],
      default: 'active',
      required: true,
    },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date },
  },
  { timestamps: true },
)

export const SubscriptionModel: Model<SubscriptionDocument> =
  mongoose.models.Subscription ||
  mongoose.model<SubscriptionDocument>('Subscription', subscriptionSchema)

