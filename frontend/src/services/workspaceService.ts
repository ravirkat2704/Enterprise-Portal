import { apiRequest } from './apiClient'
import type { CourseDomain } from '../types/courses'
import type { PaginationMeta } from './superadminService'

export type ExportFormat = 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT'

export type TaskStatus =
  | 'todo'
  | 'in_progress'
  | 'review'
  | 'changes_requested'
  | 'completed'
  | 'cancelled'

export type TaskPriority = 'low' | 'medium' | 'high' | 'critical'

export type OrgMember = {
  membershipId: string
  userId?: string
  fullName: string
  email: string
  phone?: string
  avatarUrl?: string
  role: 'admin' | 'manager' | 'employee'
  designation?: string
  courseDomains?: CourseDomain[]
  departmentId?: string
  departmentName?: string
  teamId?: string
  teamName?: string
  managerMembershipId?: string
  status: 'active' | 'restricted' | 'blocked' | 'removed'
  restrictionReason?: string
  joinedAt: string
}

export type DepartmentRecord = {
  id: string
  name: string
  description?: string
  leadMembershipId?: string
  status: 'active' | 'archived'
}

export type TeamRecord = {
  id: string
  departmentId?: string
  name: string
  description?: string
  leadMembershipId?: string
  status: 'active' | 'archived'
}

export type ProjectRecord = {
  id: string
  organizationId?: string
  name: string
  description?: string
  startDate?: string
  endDate?: string
  priority: TaskPriority
  status: 'planned' | 'active' | 'on_hold' | 'completed' | 'archived'
  managerMembershipId?: string
  totalTasks?: number
  completedTasks?: number
  progressPercent?: number
}

export type TaskRecord = {
  id: string
  organizationId?: string
  projectId: string
  title: string
  description?: string
  assigneeMembershipId?: string
  reviewerMembershipId?: string
  priority: TaskPriority
  deadline?: string
  status: TaskStatus
  parentTaskId?: string
  reviewDecision?: string
  reviewComment?: string
  createdAt?: string
  updatedAt?: string
}

export type TaskHistoryRecord = {
  id: string
  action: string
  actorRole: string
  reason?: string
  createdAt: string
}

export type TaskRelationRecord = {
  parent: { id: string; title: string; status: TaskStatus } | null
  subtasks: Array<{ id: string; title: string; status: TaskStatus; assigneeMembershipId?: string }>
  dependencies: Array<{ id: string; title: string; status: TaskStatus }>
}

export type OrgInvitation = {
  id: string
  email: string
  intendedFirstName?: string
  intendedLastName?: string
  role: 'admin' | 'manager' | 'employee'
  designation?: string
  status: 'pending' | 'accepted' | 'revoked' | 'expired'
  expiresAt: string
  createdAt?: string
}

export type ActivityItem = {
  id: string
  action: string
  entityType?: string
  entityId?: string
  summary: string
  actorName?: string
  actorRole?: string
  createdAt: string
}

export type TaskComment = {
  id: string
  taskId: string
  authorMembershipId?: string
  authorName: string
  body: string
  createdAt: string
}

export type TaskAttachmentRecord = {
  id: string
  taskId: string
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt?: string
}

export type ProjectDiscussionMessage = {
  id: string
  projectId: string
  authorMembershipId: string
  authorName: string
  authorRole?: string
  authorDesignation?: string
  authorAvatarUrl?: string
  body: string
  createdAt: string
}

export type NotificationRecord = {
  id: string
  title: string
  message: string
  type: string
  organizationId?: string
  entityType?: string
  entityId?: string
  readAt?: string
  createdAt: string
}

export type NotificationPreferences = {
  tasks: boolean
  projects: boolean
  team: boolean
  learning: boolean
  other: boolean
}

export type TaskMetrics = {
  totalTasks: number
  activeTasks: number
  pendingReview: number
  overdueTasks: number
  completedTasks: number
  cancelledTasks: number
  completionRatePercent: number
  onTimeRatePercent: number
  averageCycleTimeHours: number
}

export type EmployeeProfile = {
  id: string
  fullName: string
  firstName: string
  lastName: string
  email: string
  phone?: string
  avatarUrl?: string
  alternateEmail?: string
  address?: string
  city?: string
  state?: string
  postalCode?: string
  role: string
  designation?: string
  organizationId?: string
}

async function loadAllPages<T>(path: string): Promise<{ items: T[]; pagination: PaginationMeta }> {
  const separator = path.includes('?') ? '&' : '?'
  const first = await apiRequest<{ items: T[]; pagination: PaginationMeta }>(`${path}${separator}limit=100&page=1`)
  const items = [...first.items]
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const next = await apiRequest<{ items: T[]; pagination: PaginationMeta }>(`${path}${separator}limit=100&page=${page}`)
    items.push(...next.items)
  }
  return { items, pagination: first.pagination }
}

export const workspaceService = {
  // Organization Admin endpoints
  orgAnalytics: (orgId: string) =>
    apiRequest<{
      organizationId: string
      members: number
      departments: number
      projects: number
      tasks: TaskMetrics
      recentActivity: ActivityItem[]
    }>(`/organizations/${encodeURIComponent(orgId)}/reports`),
  orgMembers: (orgId: string) =>
    loadAllPages<OrgMember>(`/organizations/${encodeURIComponent(orgId)}/members`),
  updateOrgMember: (
    orgId: string,
    membershipId: string,
    input: {
      fullName?: string
      role?: 'manager' | 'employee'
      designation?: string
      courseDomains?: CourseDomain[]
      departmentId?: string | null
      teamId?: string | null
      managerMembershipId?: string | null
    },
  ) =>
    apiRequest<{ member: OrgMember }>(
      `/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(membershipId)}`,
      { method: 'PATCH', body: input },
    ),
  changeMemberAccess: (
    orgId: string,
    membershipId: string,
    action: 'restrict' | 'unrestrict' | 'block' | 'unblock' | 'remove',
    reason?: string,
  ) =>
    apiRequest<{ membershipId: string; status: string }>(
      `/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(membershipId)}/access`,
      { method: 'POST', body: { action, ...(reason ? { reason } : {}) } },
    ),
  orgDepartments: (orgId: string) =>
    apiRequest<{ items: DepartmentRecord[] }>(
      `/organizations/${encodeURIComponent(orgId)}/departments`,
    ),
  createDepartment: (
    orgId: string,
    input: { name: string; description?: string; leadMembershipId?: string },
  ) =>
    apiRequest<{ department: DepartmentRecord }>(
      `/organizations/${encodeURIComponent(orgId)}/departments`,
      { method: 'POST', body: input },
    ),
  updateDepartment: (
    orgId: string,
    departmentId: string,
    input: { name?: string; description?: string; leadMembershipId?: string | null; status?: 'active' | 'archived' },
  ) =>
    apiRequest<{ department: DepartmentRecord }>(
      `/organizations/${encodeURIComponent(orgId)}/departments/${encodeURIComponent(departmentId)}`,
      { method: 'PATCH', body: input },
    ),
  orgTeams: (orgId: string) =>
    apiRequest<{ items: TeamRecord[] }>(`/organizations/${encodeURIComponent(orgId)}/teams`),
  createTeam: (
    orgId: string,
    input: { name: string; description?: string; departmentId?: string; leadMembershipId?: string },
  ) =>
    apiRequest<{ team: TeamRecord }>(`/organizations/${encodeURIComponent(orgId)}/teams`, {
      method: 'POST',
      body: input,
    }),
  updateTeam: (
    orgId: string,
    teamId: string,
    input: { name?: string; description?: string; departmentId?: string | null; leadMembershipId?: string | null; status?: 'active' | 'archived' },
  ) =>
    apiRequest<{ team: TeamRecord }>(
      `/organizations/${encodeURIComponent(orgId)}/teams/${encodeURIComponent(teamId)}`,
      { method: 'PATCH', body: input },
    ),
  orgProjects: (orgId: string) =>
    loadAllPages<ProjectRecord>(`/organizations/${encodeURIComponent(orgId)}/projects`),
  orgTasks: (orgId: string) =>
    loadAllPages<TaskRecord>(`/organizations/${encodeURIComponent(orgId)}/tasks`),
  projectTasks: (projectId: string) =>
    loadAllPages<TaskRecord>(`/projects/${encodeURIComponent(projectId)}/tasks`),
  projectDiscussion: (projectId: string, page = 1) =>
    apiRequest<{ items: ProjectDiscussionMessage[]; pagination: PaginationMeta }>(`/projects/${encodeURIComponent(projectId)}/discussion?limit=100&page=${page}`),
  postProjectDiscussion: (projectId: string, body: string) =>
    apiRequest<{ message: ProjectDiscussionMessage }>(`/projects/${encodeURIComponent(projectId)}/discussion`, {
      method: 'POST', body: { body },
    }),
  createProject: (
    orgId: string,
    input: {
      name: string
      description?: string
      priority?: TaskPriority
      endDate?: string
      managerMembershipId?: string
    },
  ) =>
    apiRequest<{ project: ProjectRecord }>(
      `/organizations/${encodeURIComponent(orgId)}/projects`,
      { method: 'POST', body: input },
    ),
  updateProject: (
    projectId: string,
    input: Partial<{
      name: string
      description: string
      priority: TaskPriority
      status: ProjectRecord['status']
      endDate: string | null
    }>,
  ) =>
    apiRequest<{ project: ProjectRecord }>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: input,
    }),
  orgInvitations: (orgId: string) =>
    loadAllPages<OrgInvitation>(`/organizations/${encodeURIComponent(orgId)}/invitations`),
  inviteOrgMember: (
    orgId: string,
    input: {
      email: string
      firstName?: string
      lastName?: string
      role: 'manager'
      designation?: string
      courseDomains?: CourseDomain[]
      departmentId?: string
      managerMembershipId?: string
    },
  ) =>
    apiRequest<{ invitation: OrgInvitation }>(
      `/organizations/${encodeURIComponent(orgId)}/invitations`,
      { method: 'POST', body: input },
    ),
  resendOrgInvitation: (orgId: string, invitationId: string) =>
    apiRequest<{ message: string }>(
      `/organizations/${encodeURIComponent(orgId)}/invitations/${encodeURIComponent(invitationId)}/resend`,
      { method: 'POST' },
    ),
  revokeOrgInvitation: (orgId: string, invitationId: string) =>
    apiRequest<{ message: string }>(
      `/organizations/${encodeURIComponent(orgId)}/invitations/${encodeURIComponent(invitationId)}/revoke`,
      { method: 'POST' },
    ),
  orgSettings: (orgId: string) =>
    apiRequest<{
      id: string
      name: string
      contactEmail?: string
      contactPhone?: string
      website?: string
      address?: string
      settings: {
        defaultTaskPriority: TaskPriority
        allowEmployeeComments: boolean
        allowEmployeeAttachments: boolean
        monthlyPerformanceReportsEnabled: boolean
        timezone: string
      }
    }>(`/organizations/${encodeURIComponent(orgId)}/settings`),
  updateOrgSettings: (
    orgId: string,
    input: {
      name?: string
      contactEmail?: string
      contactPhone?: string
      website?: string
      address?: string
      settings?: Partial<{
        defaultTaskPriority: TaskPriority
        allowEmployeeComments: boolean
        allowEmployeeAttachments: boolean
        monthlyPerformanceReportsEnabled?: boolean
        timezone: string
      }>
    },
  ) =>
    apiRequest<{ id: string; name: string }>(
      `/organizations/${encodeURIComponent(orgId)}/settings`,
      { method: 'PATCH', body: input },
    ),
  orgActivity: (orgId: string) =>
    apiRequest<{ items: ActivityItem[] }>(
      `/organizations/${encodeURIComponent(orgId)}/activity?limit=30`,
    ),
  exportOrgReport: (
    orgId: string,
    reportType: 'tasks' | 'projects',
    format: ExportFormat,
    range?: { from?: string; to?: string },
  ) =>
    apiRequest<{ downloadUrl: string; fileName?: string }>(
      `/organizations/${encodeURIComponent(orgId)}/reports`,
      { method: 'POST', body: { reportType, format, ...(range?.from ? { from: range.from } : {}), ...(range?.to ? { to: range.to } : {}) } },
    ),

  // Manager endpoints
  managerDashboard: () =>
    apiRequest<{
      organizationId: string
      directReportCount: number
      assignedProjectCount: number
      tasks: TaskMetrics
      directReports: Array<{
        membershipId: string
        fullName: string
        email: string
        role: string
        designation?: string
        status: string
        productivity: TaskMetrics
      }>
    }>('/manager/dashboard'),
  managerProjects: () => apiRequest<{ items: ProjectRecord[] }>('/manager/projects'),
  managerTasks: () => loadAllPages<TaskRecord>('/manager/tasks'),
  managerActivity: () => apiRequest<{ items: ActivityItem[] }>('/manager/activity'),
  managerRestrictEmployee: (
    membershipId: string,
    action: 'restrict' | 'unrestrict',
    reason?: string,
  ) =>
    apiRequest<{ membershipId: string; status: string }>(
      `/manager/team/${encodeURIComponent(membershipId)}/access`,
      { method: 'POST', body: { action, ...(reason ? { reason } : {}) } },
    ),
  managerExportReport: (
    reportType: 'tasks' | 'projects',
    format: ExportFormat,
    range?: { from?: string; to?: string },
  ) =>
    apiRequest<{ downloadUrl: string; fileName?: string }>('/manager/reports', {
      method: 'POST',
      body: { reportType, format, ...(range?.from ? { from: range.from } : {}), ...(range?.to ? { to: range.to } : {}) },
    }),

  // Project documents / attachments (backend-ready)
  projectAttachments: (projectId: string) =>
    apiRequest<{
      items: Array<{ id: string; originalName: string; mimeType: string; sizeBytes: number; createdAt?: string }>
    }>(`/projects/${encodeURIComponent(projectId)}/attachments`),
  uploadProjectAttachment: (projectId: string, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return apiRequest<{
      attachment: { id: string; originalName: string; mimeType: string; sizeBytes: number; createdAt?: string }
    }>(`/projects/${encodeURIComponent(projectId)}/attachments`, {
      method: 'POST',
      formData,
    })
  },
  deleteProjectAttachment: (projectId: string, attachmentId: string) =>
    apiRequest<{ ok: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(attachmentId)}`,
      { method: 'DELETE' },
    ),

  // Project tasks & task actions
  createTask: (
    projectId: string,
    input: {
      title: string
      description?: string
      assigneeMembershipId?: string
      priority?: TaskPriority
      deadline?: string
      parentTaskId?: string
    },
  ) =>
    apiRequest<{ task: TaskRecord }>(`/projects/${encodeURIComponent(projectId)}/tasks`, {
      method: 'POST',
      body: input,
    }),
  transitionTaskStatus: (
    taskId: string,
    status: TaskStatus,
    options: { comment?: string; reason?: string } = {},
  ) =>
    apiRequest<{ task: TaskRecord }>(`/tasks/${encodeURIComponent(taskId)}/status`, {
      method: 'PATCH',
      body: { status, ...options },
    }),
  taskHistory: (taskId: string) =>
    loadAllPages<TaskHistoryRecord>(`/tasks/${encodeURIComponent(taskId)}/history`),
  taskRelationships: (taskId: string) =>
    apiRequest<TaskRelationRecord>(`/tasks/${encodeURIComponent(taskId)}/relationships`),
  addTaskDependency: (taskId: string, predecessorTaskId: string) =>
    apiRequest<{ dependency: { id: string; predecessorTaskId: string; dependentTaskId: string } }>(
      `/tasks/${encodeURIComponent(taskId)}/dependencies`,
      { method: 'POST', body: { predecessorTaskId } },
    ),
  taskComments: (taskId: string) =>
    apiRequest<{ items: TaskComment[] }>(`/tasks/${encodeURIComponent(taskId)}/comments`),
  addTaskComment: (taskId: string, body: string) =>
    apiRequest<{ comment: TaskComment }>(`/tasks/${encodeURIComponent(taskId)}/comments`, {
      method: 'POST',
      body: { body },
    }),
  taskAttachments: (taskId: string) =>
    apiRequest<{ items: TaskAttachmentRecord[] }>(`/tasks/${encodeURIComponent(taskId)}/attachments`),
  uploadTaskAttachment: (taskId: string, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return apiRequest<{
      attachment: { id: string; originalName: string; mimeType: string; sizeBytes: number }
    }>(`/tasks/${encodeURIComponent(taskId)}/attachments`, {
      method: 'POST',
      formData,
    })
  },

  // Employee endpoints
  employeeDashboard: () =>
    apiRequest<{
      organizationId: string
      tasks: TaskMetrics
    }>('/employee/dashboard'),
  employeeTasks: () =>
    loadAllPages<TaskRecord>('/employee/tasks'),
  employeeProjects: () => apiRequest<{ items: ProjectRecord[] }>('/employee/projects'),
  employeeActivity: () => apiRequest<{ items: ActivityItem[] }>('/employee/activity'),
  employeeProfile: () => apiRequest<{ profile: EmployeeProfile }>('/employee/profile'),
  updateEmployeeProfile: (input: Partial<EmployeeProfile>) =>
    apiRequest<{ profile: EmployeeProfile }>('/employee/profile', {
      method: 'PATCH',
      body: input,
    }),
  employeeExportReport: (format: ExportFormat, range?: { from?: string; to?: string }) =>
    apiRequest<{ downloadUrl: string; fileName?: string }>('/employee/reports', {
      method: 'POST',
      body: { format, ...(range?.from ? { from: range.from } : {}), ...(range?.to ? { to: range.to } : {}) },
    }),

  // Notifications
  notifications: (unread = false) =>
    loadAllPages<NotificationRecord>('/notifications' + (unread ? '?unread=true' : '')),
  notificationPreferences: () =>
    apiRequest<{ preferences: NotificationPreferences }>('/notifications/preferences'),
  updateNotificationPreferences: (preferences: Partial<NotificationPreferences>) =>
    apiRequest<{ preferences: NotificationPreferences }>('/notifications/preferences', {
      method: 'PATCH',
      body: preferences,
    }),
  markNotificationRead: (id: string) =>
    apiRequest<{ id: string; readAt: string }>(`/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),
  markAllNotificationsRead: () =>
    apiRequest<{ updatedCount: number }>('/notifications/read-all', { method: 'PATCH' }),
}

