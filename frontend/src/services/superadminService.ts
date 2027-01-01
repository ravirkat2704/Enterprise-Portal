import { apiRequest } from './apiClient'
import { authService } from './authService'

export type PaginationMeta = {
  page: number
  limit: number
  total: number
  totalPages: number
}

async function loadAllPlatformPages<T>(path: string, query = ''): Promise<{ items: T[]; pagination: PaginationMeta }> {
  const separator = query ? '&' : ''
  const first = await apiRequest<{ items: T[]; pagination: PaginationMeta }>(
    `${path}?${query}${separator}page=1`,
  )
  const items = [...first.items]
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const next = await apiRequest<{ items: T[]; pagination: PaginationMeta }>(
      `${path}?${query}${separator}page=${page}`,
    )
    items.push(...next.items)
  }
  return { items, pagination: first.pagination }
}

export type OverviewResponse = {
  organizations: number
  people: number
  activeAccounts: number
  restrictedAccounts: number
  activity: Array<{
    id: string
    action: string
    actor: string
    summary: string
    organizationId?: string
    occurredAt: string
  }>
}

export type OrganizationRecord = {
  id: string
  name: string
  slug: string
  status: 'active' | 'inactive' | 'archived'
  contactEmail?: string
  contactPhone?: string
  website?: string
  adminCount: number
  managerCount: number
  employeeCount: number
  createdAt: string
  updatedAt: string
}

export type PlatformUserRecord = {
  id: string
  fullName: string
  email: string
  phone?: string
  avatarUrl?: string
  accountStatus: 'active' | 'restricted' | 'blocked' | 'suspended' | 'deleted'
  role: 'admin' | 'manager' | 'employee'
  designation?: string
  organizationId?: string
  organizationName?: string
  membershipStatus?: 'active' | 'restricted' | 'blocked' | 'removed'
  createdAt: string
}

export type PlatformProjectRecord = {
  id: string
  organizationId: string
  organizationName: string
  name: string
  status: 'planned' | 'active' | 'on_hold' | 'completed' | 'archived'
  priority: string
  endDate?: string
}

export type PlatformTaskRecord = {
  id: string
  organizationId: string
  projectId: string
  organizationName: string
  projectName: string
  title: string
  status: 'todo' | 'in_progress' | 'review' | 'changes_requested' | 'completed' | 'cancelled'
  priority: string
  deadline?: string
}

export type PlatformHierarchyOrg = {
  organizationId: string
  organizationName: string
  status: string
  members: Array<{
    membershipId: string
    userId?: string
    fullName?: string
    email?: string
    phone?: string
    avatarUrl?: string
    role: 'admin' | 'manager' | 'employee'
    designation?: string
    departmentId?: string
    departmentName?: string
    managerMembershipId?: string
    status: string
  }>
}

export type PlatformInvitationRecord = {
  id: string
  email: string
  role: 'admin' | 'manager' | 'employee'
  organizationId?: string
  organizationName?: string
  status: 'pending' | 'accepted' | 'revoked' | 'expired'
  expiresAt: string
  createdAt: string
}

export type AuditLogRecord = {
  id: string
  scope: 'platform' | 'organization'
  organizationId?: string
  actorUserId?: string
  actorEmail?: string
  actorRole: string
  action: string
  targetType: string
  targetId?: string
  reason?: string
  createdAt: string
}

export type PlatformSettings = {
  organizationSignup: 'invite-only' | 'open'
  defaultAccountStatus: 'active' | 'pending'
  sessionDurationHours: number
  auditRetentionMonths: number
}

export type PlanRecord = {
  id: string
  code: string
  name: string
  description?: string
  maxUsers: number
  maxProjects: number
  maxStorageMb: number
  features: string[]
  isActive: boolean
}

export const superadminService = {
  overview: () => apiRequest<OverviewResponse>('/platform/overview'),
  organizations: (query = '') =>
    query.includes('page=')
      ? apiRequest<{ items: OrganizationRecord[]; pagination: PaginationMeta }>(
          '/platform/organizations' + (query ? `?${query}` : ''),
        )
      : loadAllPlatformPages<OrganizationRecord>('/platform/organizations', query),
  createOrganization: (input: {
    name: string
    adminEmail?: string
    adminFirstName?: string
    adminLastName?: string
    contactEmail?: string
  }) =>
    apiRequest<{
      organization: { id: string; name: string; slug: string; status: string }
      adminInvitation?: { id: string; email: string; deliveredVia: string }
    }>('/platform/organizations', { method: 'POST', body: input }),
  updateOrganization: (
    id: string,
    input: Partial<{ name: string; status: 'active' | 'inactive' | 'archived' }>,
  ) =>
    apiRequest<{ organization: OrganizationRecord }>(
      `/platform/organizations/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: input },
    ),
  archiveOrganization: (id: string) =>
    apiRequest<{ message: string }>(
      `/platform/organizations/${encodeURIComponent(id)}/archive`,
      { method: 'POST' },
    ),
  reactivateOrganization: (id: string) =>
    apiRequest<{ message: string }>(
      `/platform/organizations/${encodeURIComponent(id)}/reactivate`,
      { method: 'POST' },
    ),
  deleteOrganization: (id: string) =>
    apiRequest<{ message: string; organizationId: string; unassignedCount: number }>(
      `/platform/organizations/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  inviteAdmin: (
    organizationId: string,
    input: { email: string; firstName?: string; lastName?: string; designation?: string },
  ) =>
    apiRequest<{ invitation: { id: string; email: string; deliveredVia: string } }>(
      `/platform/organizations/${encodeURIComponent(organizationId)}/admin-invitations`,
      { method: 'POST', body: input },
    ),
  people: (query = '') =>
    query.includes('page=')
      ? apiRequest<{ items: PlatformUserRecord[]; pagination: PaginationMeta }>(
          '/platform/users' + (query ? `?${query}` : ''),
        )
      : loadAllPlatformPages<PlatformUserRecord>('/platform/users', query),
  workProjects: (query = '') =>
    apiRequest<{ items: PlatformProjectRecord[]; pagination: PaginationMeta }>(
      '/platform/projects' + (query ? `?${query}` : ''),
    ),
  workTasks: (query = '') =>
    apiRequest<{ items: PlatformTaskRecord[]; pagination: PaginationMeta }>(
      '/platform/tasks' + (query ? `?${query}` : ''),
    ),
  setProjectStatus: (id: string, status: PlatformProjectRecord['status']) =>
    apiRequest<{ id: string; status: string }>(`/platform/projects/${encodeURIComponent(id)}/status`, {
      method: 'PATCH', body: { status },
    }),
  setTaskStatus: (id: string, status: PlatformTaskRecord['status'], reason?: string) =>
    apiRequest<{ id: string; status: string }>(`/platform/tasks/${encodeURIComponent(id)}/status`, {
      method: 'PATCH', body: { status, ...(reason ? { reason } : {}) },
    }),
  createWorkProject: (input: { organizationId: string; name: string }) =>
    apiRequest<{ project: unknown }>('/platform/projects', { method: 'POST', body: input }),
  editWorkProject: (id: string, input: { name?: string; managerMembershipId?: string | null }) =>
    apiRequest<{ project: unknown }>(`/platform/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  deleteWorkProject: (id: string) =>
    apiRequest<{ message: string }>(`/platform/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createWorkTask: (input: { organizationId: string; projectId: string; title: string; assigneeMembershipId?: string }) =>
    apiRequest<{ task: unknown }>('/platform/tasks', { method: 'POST', body: input }),
  editWorkTask: (id: string, input: { title?: string; assigneeMembershipId?: string | null }) =>
    apiRequest<{ task: unknown }>(`/platform/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  deleteWorkTask: (id: string) =>
    apiRequest<{ message: string }>(`/platform/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  changeAccess: (
    id: string,
    action: 'block' | 'unblock' | 'restrict' | 'unrestrict' | 'suspend' | 'delete',
    reason?: string,
  ) =>
    apiRequest<{ message: string; accountStatus: string }>(
      `/platform/users/${encodeURIComponent(id)}/access`,
      { method: 'POST', body: { action, ...(reason ? { reason } : {}) } },
    ),
  deletePerson: (id: string) =>
    apiRequest<{ message: string }>(`/platform/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  updateUser: (
    id: string,
    input: {
      fullName?: string
      organizationId?: string | null
      role?: 'admin' | 'manager' | 'employee'
      designation?: string
      departmentId?: string | null
    },
  ) =>
    apiRequest<{ user: PlatformUserRecord }>(`/platform/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
    }),
  hierarchy: () =>
    apiRequest<{ organizations: PlatformHierarchyOrg[] }>('/platform/hierarchy'),
  invitations: (query = '') =>
    query.includes('page=')
      ? apiRequest<{ items: PlatformInvitationRecord[]; pagination: PaginationMeta }>(
          '/platform/invitations' + (query ? `?${query}` : ''),
        )
      : loadAllPlatformPages<PlatformInvitationRecord>('/platform/invitations', query),
  resendInvitation: (organizationId: string, invitationId: string) =>
    apiRequest<{ message: string; deliveredVia?: string }>(
      `/platform/invitations/${encodeURIComponent(organizationId)}/${encodeURIComponent(invitationId)}/resend`,
      { method: 'POST' },
    ),
  revokeInvitation: (organizationId: string, invitationId: string) =>
    apiRequest<{ message: string }>(
      `/platform/invitations/${encodeURIComponent(organizationId)}/${encodeURIComponent(invitationId)}/revoke`,
      { method: 'POST' },
    ),
  auditLogs: (query = '') =>
    query.includes('page=')
      ? apiRequest<{ items: AuditLogRecord[]; pagination: PaginationMeta }>(
          '/platform/audit-logs' + (query ? `?${query}` : ''),
        )
      : loadAllPlatformPages<AuditLogRecord>('/platform/audit-logs', query),
  settings: () => apiRequest<PlatformSettings>('/platform/settings'),
  updateSettings: (input: Partial<PlatformSettings>) =>
    apiRequest<PlatformSettings>('/platform/settings', { method: 'PATCH', body: input }),
  plans: () => apiRequest<{ items: PlanRecord[] }>('/platform/plans'),
  createPlan: (input: {
    code: string
    name: string
    description?: string
    maxUsers: number
    maxProjects: number
    maxStorageMb: number
  }) => apiRequest<{ plan: PlanRecord }>('/platform/plans', { method: 'POST', body: input }),
  generateReport: (input: {
      type: 'organizations' | 'users' | 'courses'
    format: 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT'
    from?: string
    to?: string
      employeeId?: string
      courseId?: string
      organizationId?: string
      managerId?: string
      courseStatus?: 'upcoming' | 'active' | 'completed'
  }) =>
    apiRequest<{ id: string; fileName?: string; downloadUrl: string }>('/platform/reports', {
      method: 'POST',
      body: input,
    }),
  logout: () => authService.logout(),
}
