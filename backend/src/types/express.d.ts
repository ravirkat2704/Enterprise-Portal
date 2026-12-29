import type { MembershipDocument, OrgRole } from '../models/Membership.js'
import type { OrganizationDocument } from '../models/Organization.js'
import type { UserDocument } from '../models/User.js'

export type EffectiveRole = 'superadmin' | OrgRole

export interface AuthContext {
  userId: string
  fullName: string
  email: string
  role: EffectiveRole
  organizationId?: string
  organizationName?: string
  membershipId?: string
  sessionFamilyId?: string
  accessTokenExpiresAt?: Date
  isSuperadmin: boolean
  user?: UserDocument
  membership?: MembershipDocument
}

export interface OrganizationScopeContext {
  organization: OrganizationDocument
  membership?: MembershipDocument
  isSuperadmin: boolean
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string
      auth?: AuthContext
      orgContext?: OrganizationScopeContext
      validatedQuery?: unknown
    }
  }
}

