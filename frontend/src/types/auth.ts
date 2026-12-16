export type UserRole = 'admin' | 'manager' | 'employee' | 'superadmin'

export interface AuthUser {
  id: string
  fullName: string
  email: string
  role: UserRole
  organizationId?: string
  designation?: string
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
