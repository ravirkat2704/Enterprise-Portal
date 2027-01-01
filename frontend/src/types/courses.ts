export type CourseDomain = string
export type CourseDurationMonths = 1 | 2 | 3 | 4 | 5 | 6

export type CourseRecord = {
  id: string
  code: string
  name: string
  description?: string
  priceAmount: number | null
  currency: 'INR'
  isActive: boolean
  sortOrder: number
}

export type CourseRequestRecord = {
  id: string
  status: 'pending_routing' | 'pending_manager' | 'approved' | 'rejected'
  course: {
    id: string
    code: string
    name: string
    priceAmount: number | null
    currency: 'INR'
  } | null
  employee: {
    userId: string
    membershipId?: string
    fullName: string
    email: string
  }
  organization: { id: string; name: string } | null
  manager: { membershipId: string; fullName: string } | null
  managerIsAssignable?: boolean
  priceAmountAtRequest: number | null
  durationMonths: CourseDurationMonths
  today?: string
  dates?: {
    startDate: string
    endDate: string
    source?: 'confirmed' | 'login_estimate'
    totalDays: number
    daysLeft: number
    progressPercent: number
    status: 'upcoming' | 'active' | 'completed'
  } | null
  currency: 'INR'
  requestedAt: string
  assignedAt?: string
  decidedAt?: string
  decisionReason?: string
}
