import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type AccountStatus = 'active' | 'restricted' | 'blocked' | 'suspended' | 'deleted'

export interface UserDocument extends Document {
  fullName: string
  firstName: string
  lastName: string
  email: string
  passwordHash: string
  verified: boolean
  isSuperadmin: boolean
  phone?: string
  alternateEmail?: string
  address?: string
  city?: string
  state?: string
  postalCode?: string
  profileImageKey?: string
  avatarUrl?: string
  notificationPreferences: {
    tasks: boolean
    projects: boolean
    team: boolean
    learning: boolean
    other: boolean
  }
  accountStatus: AccountStatus
  statusReason?: string
  restrictedAt?: Date
  restrictedBy?: mongoose.Types.ObjectId
  deletedAt?: Date
  deletedBy?: mongoose.Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

const userSchema = new Schema<UserDocument>(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    firstName: { type: String, required: true, trim: true, maxlength: 60 },
    lastName: { type: String, default: '', trim: true, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    verified: { type: Boolean, default: false },
    isSuperadmin: { type: Boolean, default: false, index: true },
    phone: { type: String, trim: true, maxlength: 32 },
    alternateEmail: { type: String, lowercase: true, trim: true, maxlength: 254 },
    address: { type: String, trim: true, maxlength: 250 },
    city: { type: String, trim: true, maxlength: 80 },
    state: { type: String, trim: true, maxlength: 80 },
    postalCode: { type: String, trim: true, maxlength: 24 },
    profileImageKey: { type: String, trim: true, maxlength: 255, select: false },
    avatarUrl: { type: String, trim: true, maxlength: 150000 },
    notificationPreferences: {
      tasks: { type: Boolean, default: true },
      projects: { type: Boolean, default: true },
      team: { type: Boolean, default: true },
      learning: { type: Boolean, default: true },
      other: { type: Boolean, default: true },
    },
    accountStatus: {
      type: String,
      enum: ['active', 'restricted', 'blocked', 'suspended', 'deleted'],
      default: 'active',
      required: true,
      index: true,
    },
    statusReason: { type: String, trim: true, maxlength: 500 },
    restrictedAt: { type: Date },
    restrictedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    deletedAt: { type: Date },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
)

userSchema.index({ accountStatus: 1, createdAt: -1 })
userSchema.index({ isSuperadmin: 1, deletedAt: 1, createdAt: -1 })

export const UserModel: Model<UserDocument> =
  mongoose.models.User || mongoose.model<UserDocument>('User', userSchema)

