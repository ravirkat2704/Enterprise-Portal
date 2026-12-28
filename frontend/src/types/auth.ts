export type UserRole = 'admin' | 'manager' | 'employee' | 'superadmin'

export interface AuthUser {
  id: string
  fullName: string
  firstName?: string
  lastName?: string
  email: string
  role: UserRole
  accountStatus?: 'active' | 'restricted' | 'blocked' | 'suspended' | 'deleted'
  membershipStatus?: 'active' | 'restricted' | 'blocked' | 'removed'
  organizationId?: string
  organizationName?: string
  membershipId?: string
  designation?: string
  phone?: string
  avatarUrl?: string
  courseDomains?: import('./courses').CourseDomain[]
}

export interface AuthResult {
  user?: AuthUser
  message?: string
}

export interface RegisterInput {
  fullName: string
  email: string
  password: string
  website?: string
}
