import type { AuthResult, AuthUser, RegisterInput } from '../types/auth'
import { ApiError, apiRequest } from './apiClient'

function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== 'object' || value === null) return false

  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'fullName' in value &&
    typeof value.fullName === 'string' &&
    'email' in value &&
    typeof value.email === 'string' &&
    'role' in value &&
    (value.role === 'admin' ||
      value.role === 'manager' ||
      value.role === 'employee' ||
      value.role === 'superadmin') &&
    (!('accountStatus' in value) ||
      value.accountStatus === undefined ||
      ['active', 'restricted', 'blocked', 'suspended', 'deleted'].includes(String(value.accountStatus))) &&
    (!('membershipStatus' in value) ||
      value.membershipStatus === undefined ||
      ['active', 'restricted', 'blocked', 'removed'].includes(String(value.membershipStatus))) &&
    (!('organizationId' in value) ||
      value.organizationId === undefined ||
      value.organizationId === null ||
      typeof value.organizationId === 'string') &&
    (!('courseDomains' in value) ||
      value.courseDomains === undefined ||
      value.courseDomains === null ||
      (Array.isArray(value.courseDomains) && value.courseDomains.every((domain) => typeof domain === 'string')))
  )
}

export interface InvitationDetails {
  email: string
  organizationId: string
  organizationName: string
  role: 'admin' | 'manager' | 'employee'
  designation?: string
  courseDomains?: import('../types/courses').CourseDomain[]
  intendedFirstName?: string
  intendedLastName?: string
  expiresAt: string
}

let cachedUser: { user: AuthUser; expiresAt: number } | null = null

function setCachedUser(user: AuthUser | null) {
  cachedUser = user ? { user, expiresAt: Date.now() + 10_000 } : null
}

export const authService = {
  async currentUser(forceRefresh = false): Promise<AuthUser> {
    if (!forceRefresh && cachedUser && cachedUser.expiresAt > Date.now()) {
      return cachedUser.user
    }
    let data: { user?: unknown }
    try {
      data = await apiRequest<{ user?: unknown }>('/auth/me')
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setCachedUser(null)
        throw new Error('You are not signed in.', { cause: error })
      }
      throw error
    }
    if (!isAuthUser(data.user)) {
      setCachedUser(null)
      throw new Error('You are not signed in.')
    }
    setCachedUser(data.user)
    return data.user
  },
  async login(email: string, password: string) {
    const result = await apiRequest<AuthResult>('/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthRefresh: true,
    })
    if (isAuthUser(result.user)) setCachedUser(result.user)
    return result
  },
  logout() {
    setCachedUser(null)
    return apiRequest<{ message?: string }>('/auth/logout', {
      method: 'POST',
      body: {},
      skipAuthRefresh: true,
    })
  },
  async register(input: RegisterInput & { invitationToken?: string }) {
    const result = await apiRequest<AuthResult>('/auth/register', {
      method: 'POST',
      body: input,
      skipAuthRefresh: true,
    })
    if (isAuthUser(result.user)) setCachedUser(result.user)
    return result
  },
  forgotPassword(email: string, website = '') {
    return apiRequest<{ message?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: { email, website },
      skipAuthRefresh: true,
    })
  },
  async verifyResetCode(email: string, code: string) {
    const result = await apiRequest<{ resetToken: string }>('/auth/verify-reset-code', {
      method: 'POST',
      body: { email, code },
      skipAuthRefresh: true,
    })
    sessionStorage.setItem('pendingResetToken', result.resetToken)
    return result
  },
  async resetPassword(token: string, password: string) {
    const result = await apiRequest<{ message?: string }>('/auth/reset-password', {
      method: 'POST',
      body: { token, password },
      skipAuthRefresh: true,
    })
    sessionStorage.removeItem('pendingResetToken')
    return result
  },
  verifyInvitation(token: string) {
    return apiRequest<{ invitation: InvitationDetails }>(
      `/invitations/verify?token=${encodeURIComponent(token)}`,
      { skipAuthRefresh: true },
    )
  },
  acceptInvitation(input: { token: string; fullName: string; temporaryPassword: string; password: string }) {
    return apiRequest<AuthResult>('/invitations/accept', {
      method: 'POST',
      body: input,
      skipAuthRefresh: true,
    })
  },
  async updateProfile(input: {
    firstName?: string
    lastName?: string
    phone?: string
    designation?: string
    avatarUrl?: string
  }) {
    const result = await apiRequest<{ user: AuthUser }>('/auth/profile', {
      method: 'PATCH',
      body: input,
    })
    if (isAuthUser(result.user)) setCachedUser(result.user)
    return result
  },
}
