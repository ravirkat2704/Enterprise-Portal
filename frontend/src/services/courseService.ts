import { apiRequest } from './apiClient'
import type { CourseDomain, CourseDurationMonths, CourseRecord, CourseRequestRecord } from '../types/courses'

type RequestPage = { items: CourseRequestRecord[]; pagination: { page: number; limit: number; total: number; totalPages: number } }

async function loadRequestPages(path: string): Promise<RequestPage> {
  const first = await apiRequest<RequestPage>(`${path}?limit=100&page=1`)
  const items = [...first.items]
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const result = await apiRequest<RequestPage>(`${path}?limit=100&page=${page}`)
    items.push(...result.items)
  }
  return { items, pagination: first.pagination }
}

export const courseService = {
  catalog: () => apiRequest<{ items: CourseRecord[] }>('/courses'),
  myRequests: () => apiRequest<{ items: CourseRequestRecord[]; today: string; registrationDate: string | null }>('/courses/my-requests'),
  request: (courseId: string, durationMonths: CourseDurationMonths) =>
    apiRequest<{ request: CourseRequestRecord }>('/courses/requests', {
      method: 'POST',
      body: { courseId, durationMonths },
    }),
  platformCatalog: () => apiRequest<{ items: CourseRecord[] }>('/platform/courses'),
  createCourse: (input: { name: string; description: string; priceAmount: number }) =>
    apiRequest<{ course: CourseRecord }>('/platform/courses', { method: 'POST', body: input }),
  updateCourse: (courseId: string, input: { priceAmount?: number; isActive?: boolean }) =>
    apiRequest<{ course: CourseRecord }>(`/platform/courses/${encodeURIComponent(courseId)}`, {
      method: 'PATCH',
      body: input,
    }),
  platformRequests: () => loadRequestPages('/platform/course-requests'),
  routeToOrganization: (requestId: string, organizationId: string) =>
    apiRequest<{ request: CourseRequestRecord }>(
      `/platform/course-requests/${encodeURIComponent(requestId)}/route`,
      { method: 'POST', body: { organizationId } },
    ),
  declinePlatformRequest: (requestId: string, reason?: string) =>
    apiRequest<{ request: CourseRequestRecord }>(
      `/platform/course-requests/${encodeURIComponent(requestId)}/decline`,
      { method: 'POST', body: reason ? { reason } : {} },
    ),
  organizationRequests: (organizationId: string) =>
    loadRequestPages(`/organizations/${encodeURIComponent(organizationId)}/course-requests`),
  assignManager: (organizationId: string, requestId: string, managerMembershipId: string) =>
    apiRequest<{ request: CourseRequestRecord }>(
      `/organizations/${encodeURIComponent(organizationId)}/course-requests/${encodeURIComponent(requestId)}/assign-manager`,
      { method: 'POST', body: { managerMembershipId } },
    ),
  declineOrganizationRequest: (organizationId: string, requestId: string, reason?: string) =>
    apiRequest<{ request: CourseRequestRecord }>(
      `/organizations/${encodeURIComponent(organizationId)}/course-requests/${encodeURIComponent(requestId)}/decline`,
      { method: 'POST', body: reason ? { reason } : {} },
    ),
  managerRequests: () => apiRequest<{ items: CourseRequestRecord[] }>('/manager/course-requests'),
  decide: (requestId: string, decision: 'approve' | 'reject', reason?: string) =>
    apiRequest<{ request: CourseRequestRecord }>(
      `/manager/course-requests/${encodeURIComponent(requestId)}/decision`,
      { method: 'POST', body: { decision, ...(reason ? { reason } : {}) } },
    ),
}

export function getCourseDomainLabel(domain: CourseDomain): string {
  return domain
    .split('_')
    .map((part) => part.length ? part[0].toUpperCase() + part.slice(1) : part)
    .join(' ')
}
