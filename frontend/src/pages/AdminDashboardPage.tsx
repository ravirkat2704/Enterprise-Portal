import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Ban,
  BriefcaseBusiness,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileBarChart2,
  GraduationCap,
  LayoutDashboard,
  Mail,
  MessagesSquare,
  Network,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react'
import {
  CommandAvatar,
  CommandCard,
  CommandCheckingScreen,
  CommandDeniedScreen,
  CommandEmptyBlock,
  CommandMetricCard,
  CommandModal,
  CommandProgressBar,
  CommandShell,
  CommandStatusPill,
  MeridianMark,
} from '../components/dashboard/CommandPrimitives'
import {
  GlassActivityTimeline,
  GlassBarChart,
  GlassDonutChart,
} from '../components/dashboard/DashboardCharts'
import { TaskStructurePanel } from '../components/dashboard/TaskStructurePanel'
import { AccountProfileCard } from '../components/dashboard/AccountProfileCard'
import { UserProfilePreviewModal, type ProfileInspectTarget } from '../components/dashboard/UserProfilePreviewModal'
import { ActivityLedgerPanel } from '../components/dashboard/ActivityLedgerPanel'
import { KanbanBoard, type KanbanLaneKey } from '../components/dashboard/KanbanBoard'
import { ProjectDocumentsModal } from '../components/dashboard/ProjectDocumentsModal'
import { ProjectDiscussionPanel } from '../components/dashboard/ProjectDiscussionPanel'
import { CourseApprovalHistory } from '../components/dashboard/CourseApprovalHistory'
import { CourseReportControls } from '../components/dashboard/CourseProgressReports'
import { subscribeToRealtime } from '../lib/realtime'
import { resolveBackendDownloadUrl } from '../services/apiClient'
import { authService } from '../services/authService'
import { courseService, getCourseDomainLabel } from '../services/courseService'
import type { CourseDomain, CourseRecord, CourseReportFilters, CourseRequestRecord } from '../types/courses'
import {
  workspaceService,
  type ActivityItem,
  type DepartmentRecord,
  type ExportFormat,
  type OrgInvitation,
  type OrgMember,
  type ProjectRecord,
  type TaskMetrics,
  type TaskRecord,
  type TaskPriority,
  type TeamRecord,
} from '../services/workspaceService'
import type { AuthUser } from '../types/auth'
import './SuperadminRevamp.css'

type AdminSection =
  | 'Overview'
  | 'People'
  | 'Departments & Teams'
  | 'Projects'
  | 'Tasks'
  | 'Invitations'
  | 'Course requests'
  | 'Reports'
  | 'Organization Settings'
  | 'Activity'

const adminNav: { name: AdminSection; label: string; shortLabel: string; group: string; icon: typeof LayoutDashboard }[] = [
  { name: 'Overview', label: 'Overview', shortLabel: 'Overview', group: 'Workspace', icon: LayoutDashboard },
  { name: 'Departments & Teams', label: 'Teams & Depts', shortLabel: 'Teams', group: 'People & Access', icon: Network },
  { name: 'Invitations', label: 'Invites', shortLabel: 'Invites', group: 'People & Access', icon: Mail },
  { name: 'Course requests', label: 'Course Requests', shortLabel: 'Courses', group: 'People & Access', icon: GraduationCap },
  { name: 'Reports', label: 'Reports', shortLabel: 'Reports', group: 'Insights & Settings', icon: FileBarChart2 },
  { name: 'Activity', label: 'Activity Log', shortLabel: 'Activity', group: 'Insights & Settings', icon: ClipboardList },
  { name: 'Organization Settings', label: 'Settings', shortLabel: 'Settings', group: 'Insights & Settings', icon: Settings2 },
]

const primaryMobileTabs: AdminSection[] = ['Overview', 'Departments & Teams', 'Course requests', 'Reports']

export default function AdminDashboardPage() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking')
  const [section, setSection] = useState<AdminSection>('Overview')
  const [drillPanel, setDrillPanel] = useState<'people' | 'managers' | 'projects' | 'tasks' | null>(null)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('All roles')
  const [dialog, setDialog] = useState<'invite' | 'department' | 'team' | 'project' | 'domains' | 'task' | null>(null)
  const [editingManager, setEditingManager] = useState<OrgMember | null>(null)
  const [editingMember, setEditingMember] = useState<OrgMember | null>(null)
  const [editingDepartment, setEditingDepartment] = useState<DepartmentRecord | null>(null)
  const [editingTeam, setEditingTeam] = useState<TeamRecord | null>(null)
  const [decliningCourseRequest, setDecliningCourseRequest] = useState<CourseRequestRecord | null>(null)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [documentsProject, setDocumentsProject] = useState<ProjectRecord | null>(null)
  const [discussionProject, setDiscussionProject] = useState<ProjectRecord | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const noticeTimerRef = useRef<number | null>(null)

  const [members, setMembers] = useState<OrgMember[]>([])
  const [departments, setDepartments] = useState<DepartmentRecord[]>([])
  const [teams, setTeams] = useState<TeamRecord[]>([])
  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [invitations, setInvitations] = useState<OrgInvitation[]>([])
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [taskMetrics, setTaskMetrics] = useState<TaskMetrics | null>(null)
  const [orgSettings, setOrgSettings] = useState<{
    name: string
    contactEmail?: string
    website?: string
    settings?: { monthlyPerformanceReportsEnabled?: boolean }
  } | null>(null)
  const [courseRequests, setCourseRequests] = useState<CourseRequestRecord[]>([])
  const selectedTask = useMemo(
    () => (selectedTaskId ? tasks.find((task) => task.id === selectedTaskId) ?? null : null),
    [selectedTaskId, tasks],
  )
  const [courseCatalog, setCourseCatalog] = useState<CourseRecord[]>([])

  function showNotice(msg: string) {
    setNotice(msg)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(''), 6000)
  }

  const loadOrganization = useCallback(async (orgId: string, announce = false) => {
    setBusy(true)
    try {
      const results = await Promise.allSettled([
        workspaceService.orgAnalytics(orgId).then((data) => setTaskMetrics(data.tasks)),
        workspaceService.orgMembers(orgId).then((data) => setMembers(data.items)),
        workspaceService.orgDepartments(orgId).then((data) => setDepartments(data.items)),
        workspaceService.orgTeams(orgId).then((data) => setTeams(data.items)),
        workspaceService.orgProjects(orgId).then((data) => setProjects(data.items)),
        workspaceService.orgInvitations(orgId).then((data) => setInvitations(data.items)),
        workspaceService.orgActivity(orgId).then((data) => setActivity(data.items)),
        workspaceService.orgSettings(orgId).then((data) => setOrgSettings({ name: data.name, contactEmail: data.contactEmail, website: data.website, settings: data.settings })),
        courseService.organizationRequests(orgId).then((data) => setCourseRequests(data.items)),
        courseService.catalog().then((data) => setCourseCatalog(data.items)),
        workspaceService.orgTasks(orgId).then((data) => setTasks(data.items)),
      ])
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') showNotice(failed.reason instanceof Error ? failed.reason.message : 'Some organization data could not be loaded.')
      else if (announce) showNotice('Organization data synced.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to load organization data.')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    let current = true
    authService
      .currentUser()
      .then((account) => {
        if (!current) return
        if (account.role !== 'admin' || !account.organizationId) {
          setAccess('denied')
          return
        }
        setUser(account)
        setAccess('allowed')
        void loadOrganization(account.organizationId, false)
      })
      .catch(() => window.location.replace('/login'))
    return () => {
      current = false
    }
  }, [loadOrganization])

  useEffect(() => {
    if (access !== 'allowed' || !user?.organizationId) return
    const orgId = user.organizationId
    let timer: number | undefined
    const unsubscribe = subscribeToRealtime({
      onWorkspaceEvent: (event) => {
        if (event === 'discussion:message') return
        if (timer) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          void loadOrganization(orgId, false)
          if (['org:updated', 'org:deleted', 'member:updated'].includes(event)) {
            void authService
              .currentUser(true)
              .then((account) => {
                setUser(account)
                if (account.role !== 'admin' || !account.organizationId) {
                  setAccess('denied')
                }
              })
              .catch(() => window.location.replace('/login'))
          }
        }, 400)
      },
    })
    return () => {
      if (timer) window.clearTimeout(timer)
      unsubscribe()
    }
  }, [access, loadOrganization, user?.organizationId])

  useEffect(() => {
    const openRelatedItem = (event: Event) => {
      const item = (event as CustomEvent<{ entityType?: string; entityId?: string }>).detail
      if (!item?.entityId) return
      if (item.entityType === 'task') {
        setSection('Tasks')
        setSelectedTaskId(item.entityId)
      } else if (item.entityType === 'project') {
        const project = projects.find((candidate) => candidate.id === item.entityId)
        if (project) {
          setSection('Projects')
          setDiscussionProject(project)
        }
      }
    }
    window.addEventListener('workspace:notification-open', openRelatedItem)
    return () => window.removeEventListener('workspace:notification-open', openRelatedItem)
  }, [projects])

  const deferredQuery = useDeferredValue(query)

  const filteredMembers = useMemo(
    () =>
      members.filter((member) => {
        const matches = [
          member.fullName,
          member.email,
          member.departmentName ?? '',
          member.designation ?? '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(deferredQuery.toLowerCase())
        return matches && (roleFilter === 'All roles' || member.role === roleFilter.toLowerCase())
      }),
    [members, deferredQuery, roleFilter],
  )

  const managers = useMemo(
    () => members.filter((m) => (m.role === 'manager' || m.role === 'admin') && m.status === 'active'),
    [members],
  )

  const orgId = user?.organizationId ?? ''

  useEffect(() => {
    if (access !== 'allowed' || !orgId || section !== 'Course requests') return
    const syncCourseUpdates = () => {
      if (document.visibilityState !== 'visible') return
      void Promise.all([courseService.organizationRequests(orgId), courseService.catalog()])
        .then(([requests, catalog]) => {
          setCourseRequests(requests.items)
          setCourseCatalog(catalog.items)
        })
        .catch(() => undefined)
    }
    const timer = window.setInterval(syncCourseUpdates, 20_000)
    return () => window.clearInterval(timer)
  }, [access, orgId, section])

  async function handleUpdateMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!orgId || !editingMember) return
    const form = new FormData(event.currentTarget)
    const fullName = String(form.get('fullName') || '').trim()
    const designation = String(form.get('designation') || '').trim()
    const departmentId = String(form.get('departmentId') || '').trim()
    const teamId = String(form.get('teamId') || '').trim()
    const managerMembershipId = String(form.get('managerMembershipId') || '').trim()
    const role = String(form.get('role') || editingMember.role) as 'manager' | 'employee'
    if (!fullName) return
    setBusy(true)
    try {
      await workspaceService.updateOrgMember(orgId, editingMember.membershipId, {
        fullName,
        designation,
        departmentId: departmentId || null,
        teamId: teamId || null,
        managerMembershipId: managerMembershipId || null,
        ...(editingMember.role !== 'admin' ? { role } : {}),
      })
      setEditingMember(null)
      showNotice(`Updated ${fullName}.`)
      await loadOrganization(orgId, false)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update member.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdateDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!orgId || !editingDepartment) return
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const description = String(form.get('description') || '').trim()
    if (!name) return
    setBusy(true)
    try {
      await workspaceService.updateDepartment(orgId, editingDepartment.id, { name, description })
      setEditingDepartment(null)
      showNotice(`Updated department "${name}".`)
      await loadOrganization(orgId, false)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update department.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdateTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!orgId || !editingTeam) return
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const departmentId = String(form.get('departmentId') || '').trim()
    if (!name) return
    setBusy(true)
    try {
      await workspaceService.updateTeam(orgId, editingTeam.id, {
        name,
        departmentId: departmentId || null,
      })
      setEditingTeam(null)
      showNotice(`Updated team "${name}".`)
      await loadOrganization(orgId, false)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update team.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    try {
      await authService.logout()
    } finally {
      window.location.assign('/login')
    }
  }

  async function handleInviteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') || '').trim()
    const firstName = String(form.get('firstName') || '').trim()
    const lastName = String(form.get('lastName') || '').trim()
    const designation = String(form.get('designation') || '').trim()
    const courseDomains = form.getAll('courseDomains').map(String) as CourseDomain[]
    const departmentId = String(form.get('departmentId') || '')
    const managerMembershipId = String(form.get('managerMembershipId') || '')

    if (!courseDomains.length) {
      showNotice('Choose at least one course domain for the manager.')
      return
    }

    setBusy(true)
    try {
      await workspaceService.inviteOrgMember(orgId, {
        email,
        role: 'manager',
        courseDomains,
        ...(firstName ? { firstName } : {}),
        ...(lastName ? { lastName } : {}),
        ...(designation ? { designation } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(managerMembershipId ? { managerMembershipId } : {}),
      })
      setDialog(null)
      showNotice(`Invitation sent for ${email}.`)
      await Promise.all([
        workspaceService.orgInvitations(orgId).then((r) => setInvitations(r.items)),
        workspaceService.orgActivity(orgId).then((r) => setActivity(r.items)),
      ])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to send invitation.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const description = String(form.get('description') || '').trim()
    const leadMembershipId = String(form.get('leadMembershipId') || '')
    setBusy(true)
    try {
      await workspaceService.createDepartment(orgId, {
        name,
        ...(description ? { description } : {}),
        ...(leadMembershipId ? { leadMembershipId } : {}),
      })
      setDialog(null)
      showNotice(`Department "${name}" created.`)
      await Promise.all([
        workspaceService.orgDepartments(orgId).then((r) => setDepartments(r.items)),
        workspaceService.orgActivity(orgId).then((r) => setActivity(r.items)),
      ])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to create department.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const departmentId = String(form.get('departmentId') || '')
    const leadMembershipId = String(form.get('leadMembershipId') || '')
    setBusy(true)
    try {
      await workspaceService.createTeam(orgId, {
        name,
        ...(departmentId ? { departmentId } : {}),
        ...(leadMembershipId ? { leadMembershipId } : {}),
      })
      setDialog(null)
      showNotice(`Team "${name}" created.`)
      await workspaceService.orgTeams(orgId).then((r) => setTeams(r.items))
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to create team.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const description = String(form.get('description') || '').trim()
    const priority = String(form.get('priority') || 'medium') as 'low' | 'medium' | 'high' | 'critical'
    const endDate = String(form.get('endDate') || '')
    const managerMembershipId = String(form.get('managerMembershipId') || '')
    setBusy(true)
    try {
      await workspaceService.createProject(orgId, {
        name,
        priority,
        ...(description ? { description } : {}),
        ...(endDate ? { endDate } : {}),
        ...(managerMembershipId ? { managerMembershipId } : {}),
      })
      setDialog(null)
      showNotice(`Project "${name}" created.`)
      await Promise.all([
        workspaceService.orgProjects(orgId).then((r) => setProjects(r.items)),
        workspaceService.orgActivity(orgId).then((r) => setActivity(r.items)),
      ])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to create project.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const projectId = String(form.get('projectId') ?? '')
    const title = String(form.get('title') ?? '').trim()
    const assigneeMembershipId = String(form.get('assigneeMembershipId') ?? '')
    const priority = String(form.get('priority') ?? 'medium') as TaskPriority
    const deadline = String(form.get('deadline') ?? '')
    if (!projectId || !title) return
    setBusy(true)
    try {
      await workspaceService.createTask(projectId, {
        title,
        priority,
        ...(assigneeMembershipId ? { assigneeMembershipId } : {}),
        ...(deadline ? { deadline } : {}),
      })
      setDialog(null)
      showNotice(`Task "${title}" created.`)
      const taskList = await workspaceService.orgTasks(orgId)
      setTasks(taskList.items)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not create the task.')
    } finally {
      setBusy(false)
    }
  }

  async function handleMemberAccess(
    member: OrgMember,
    action: 'restrict' | 'unrestrict' | 'remove',
  ) {
    if (!window.confirm(`Confirm ${action} for ${member.fullName}?`)) return
    try {
      await workspaceService.changeMemberAccess(orgId, member.membershipId, action, 'Updated by Admin')
      showNotice(`Member ${member.fullName}: ${action}.`)
      await Promise.all([
        workspaceService.orgMembers(orgId).then((r) => setMembers(r.items)),
        courseService.organizationRequests(orgId).then((r) => setCourseRequests(r.items)),
      ])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to update member access.')
    }
  }

  async function handleInvitationAction(inv: OrgInvitation, action: 'resend' | 'revoke') {
    try {
      if (action === 'resend') {
        await workspaceService.resendOrgInvitation(orgId, inv.id)
        showNotice(`Invitation resent to ${inv.email}.`)
      } else {
        await workspaceService.revokeOrgInvitation(orgId, inv.id)
        showNotice('Invitation revoked.')
      }
      await workspaceService.orgInvitations(orgId).then((r) => setInvitations(r.items))
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : `Failed to ${action} invitation.`)
    }
  }

  async function handleAssignCourseManager(request: CourseRequestRecord, managerMembershipId: string) {
    try {
      await courseService.assignManager(orgId, request.id, managerMembershipId)
      showNotice(`Matching manager assigned for ${request.course?.name ?? 'course request'}.`)
      await courseService.organizationRequests(orgId).then((result) => setCourseRequests(result.items))
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not assign a course manager.')
    }
  }

  async function handleDeclineCourseRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!decliningCourseRequest) return
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    setBusy(true)
    try {
      await courseService.declineOrganizationRequest(orgId, decliningCourseRequest.id, reason || undefined)
      setDecliningCourseRequest(null)
      showNotice(`Declined course request from ${decliningCourseRequest.employee.fullName}.`)
      await courseService.organizationRequests(orgId).then((result) => setCourseRequests(result.items))
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not decline course request.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdateManagerDomains(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingManager) return
    const form = new FormData(event.currentTarget)
    const courseDomains = form.getAll('courseDomains').map(String) as CourseDomain[]
    if (!courseDomains.length) {
      showNotice('Choose at least one course domain for the manager.')
      return
    }
    setBusy(true)
    try {
      await workspaceService.updateOrgMember(orgId, editingManager.membershipId, { courseDomains })
      showNotice(`Course domains updated for ${editingManager.fullName}.`)
      setDialog(null)
      setEditingManager(null)
      await Promise.all([
        workspaceService.orgMembers(orgId).then((result) => setMembers(result.items)),
        courseService.organizationRequests(orgId).then((result) => setCourseRequests(result.items)),
      ])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update manager domains.')
    } finally {
      setBusy(false)
    }
  }

  async function handleExport(
    reportType: 'tasks' | 'projects',
    format: ExportFormat,
    range?: { from?: string; to?: string },
  ) {
    setBusy(true)
    try {
      const job = await workspaceService.exportOrgReport(orgId, reportType, format, range)
      window.open(resolveBackendDownloadUrl(job.downloadUrl), '_blank', 'noopener,noreferrer')
      showNotice(`${format} ${reportType} report generated.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to generate report.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCourseExport(format: ExportFormat, filters: CourseReportFilters) {
    setBusy(true)
    try {
      const job = await workspaceService.exportOrgReport(orgId, 'courses', format, filters)
      window.open(resolveBackendDownloadUrl(job.downloadUrl), '_blank', 'noopener,noreferrer')
      showNotice(`${format} course report generated.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Course report failed.')
    } finally { setBusy(false) }
  }

  async function handleUpdateSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const contactEmail = String(form.get('contactEmail') || '').trim()
    const website = String(form.get('website') || '').trim()
    const monthlyPerformanceReportsEnabled = form.get('monthlyPerformanceReportsEnabled') === 'on'
    setBusy(true)
    try {
      await workspaceService.updateOrgSettings(orgId, {
        ...(name ? { name } : {}),
        contactEmail,
        website,
        settings: { monthlyPerformanceReportsEnabled },
      })
      showNotice('Organization settings updated.')
      await workspaceService.orgSettings(orgId).then((cfg) =>
        setOrgSettings({ name: cfg.name, contactEmail: cfg.contactEmail, website: cfg.website, settings: cfg.settings }),
      )
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to update settings.')
    } finally {
      setBusy(false)
    }
  }

  if (access === 'checking') {
    return (
      <CommandCheckingScreen
        title="Loading Organization Workspace"
        subtitle="Verifying Admin permissions…"
      />
    )
  }
  if (access === 'denied') {
    return (
      <CommandDeniedScreen
        title="Admin access required"
        description="This workspace is available to your organization Admin only."
      />
    )
  }

  const pendingInvitesCount = invitations.filter((i) => i.status === 'pending').length
  const navItems = adminNav.map((item) => ({
    ...item,
    ...(item.name === 'Invitations' ? { badge: pendingInvitesCount } : {}),
    ...(item.name === 'Course requests' ? { badge: courseRequests.filter((request) => request.status === 'pending_routing').length } : {}),
  }))

  return (
    <>
      <CommandShell
        brandTitle={orgSettings?.name || 'Enterprise'}
        brandSubtitle="Organization Admin"
        brandIcon={Building2}
        scopeBadge="Tenant Scope"
        scopeHint="Your organization members, teams & projects"
        scopeMeta={`${members.length} members`}
        navLabel="Admin navigation"
        navItems={navItems}
        primaryMobileTabs={primaryMobileTabs}
        activeSection={section}
        onSelectSection={(next) => {
          setSection(next)
          setQuery('')
        }}
        breadcrumbRoot="Organization"
        user={user}
        fallbackUserLabel="Organization Admin"
        roleLabel="Organization Admin"
        busy={busy}
        onRefresh={() => void loadOrganization(orgId, true)}
        primaryAction={section === 'Course requests' ? undefined : {
          label:
            section === 'Tasks'
              ? 'Create task'
              : section === 'Projects'
              ? 'New project'
              : section === 'Departments & Teams'
                ? 'New department'
                : 'Invite a manager',
          mobileLabel: 'New',
          icon: Plus,
          onClick: () =>
            setDialog(
              section === 'Projects'
                ? 'project'
                : section === 'Tasks'
                  ? 'task'
                : section === 'Departments & Teams'
                  ? 'department'
                  : 'invite',
            ),
        }}
        notice={notice}
        onDismissNotice={() => setNotice('')}
        onSignOut={() => void signOut()}
        quickSheetActions={[
          {
            label: 'New Project',
            icon: Plus,
            primary: true,
            onClick: () => setDialog('project'),
          },
          {
            label: 'Invite Manager',
            icon: UserPlus,
            onClick: () => setDialog('invite'),
          },
        ]}
      >
        {section === 'Overview' && (
          <AdminOverview
            orgName={orgSettings?.name || 'Organization'}
            members={members}
            departments={departments}
            projects={projects}
            activity={activity}
            taskMetrics={taskMetrics}
            invitations={invitations}
            drillPanel={drillPanel}
            go={setSection}
            onToggleDrillPanel={(panel) => {
              if (panel === 'managers') {
                setRoleFilter('Manager')
              } else if (panel === 'people') {
                setRoleFilter('All roles')
              }
              setDrillPanel((prev) => (prev === panel ? null : panel))
            }}
            drillContent={
              drillPanel ? (
                <div className="space-y-4 rounded-2xl border border-primary/25 bg-surface/80 p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-mono-meta text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
                        Nested Workspace View
                      </p>
                      <h3 className="text-sm font-semibold text-text">
                        {drillPanel === 'people' && 'Workforce Directory'}
                        {drillPanel === 'managers' && 'Active Managers'}
                        {drillPanel === 'projects' && 'Project Portfolio'}
                        {drillPanel === 'tasks' && 'Task Management'}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDrillPanel(null)}
                      className="sr-btn-glass rounded-lg px-3 py-1.5 text-xs font-semibold text-text"
                    >
                      Close
                    </button>
                  </div>
                  {(drillPanel === 'people' || drillPanel === 'managers') && (
                    <Members
                      query={query}
                      setQuery={setQuery}
                      role={roleFilter}
                      setRole={setRoleFilter}
                      members={filteredMembers}
                      onAccess={handleMemberAccess}
                      onEditMember={setEditingMember}
                      onInvite={() => setDialog('invite')}
                      onEditDomains={(member) => { setEditingManager(member); setDialog('domains') }}
                    />
                  )}
                  {drillPanel === 'projects' && (
                    <Projects
                      projects={projects}
                      members={members}
                      onCreateProject={() => setDialog('project')}
                      onOpenDocuments={setDocumentsProject}
                      onOpenDiscussion={setDiscussionProject}
                    />
                  )}
                  {drillPanel === 'tasks' && (
                    <AdminTaskManagement
                      tasks={tasks}
                      projects={projects}
                      members={members}
                      onOpen={(task) => setSelectedTaskId(task.id)}
                      onCreate={() => setDialog('task')}
                      onMoveTask={async (task, target) => {
                        setBusy(true)
                        try {
                          await workspaceService.transitionTaskStatus(task.id, target)
                          showNotice(`Moved "${task.title}" to ${target.replaceAll('_', ' ')}.`)
                          if (orgId) await loadOrganization(orgId, false)
                        } catch (cause) {
                          showNotice(cause instanceof Error ? cause.message : 'Could not update task status.')
                        } finally {
                          setBusy(false)
                        }
                      }}
                    />
                  )}
                </div>
              ) : null
            }
            onOpenDialog={setDialog}
          />
        )}
        {section === 'People' && (
          <Members
            query={query}
            setQuery={setQuery}
            role={roleFilter}
            setRole={setRoleFilter}
            members={filteredMembers}
            onAccess={handleMemberAccess}
            onEditMember={setEditingMember}
            onInvite={() => setDialog('invite')}
            onEditDomains={(member) => { setEditingManager(member); setDialog('domains') }}
          />
        )}
        {section === 'Departments & Teams' && (
          <DepartmentsAndTeams
            departments={departments}
            teams={teams}
            onAddDepartment={() => setDialog('department')}
            onAddTeam={() => setDialog('team')}
            onEditDepartment={setEditingDepartment}
            onEditTeam={setEditingTeam}
          />
        )}
        {section === 'Projects' && (
          <Projects
            projects={projects}
            members={members}
            onCreateProject={() => setDialog('project')}
            onOpenDocuments={setDocumentsProject}
            onOpenDiscussion={setDiscussionProject}
          />
        )}
        {section === 'Tasks' && (
          <AdminTaskManagement
            tasks={tasks}
            projects={projects}
            members={members}
            onOpen={(task) => setSelectedTaskId(task.id)}
            onCreate={() => setDialog('task')}
            onMoveTask={async (task, target) => {
              setBusy(true)
              try {
                await workspaceService.transitionTaskStatus(task.id, target)
                showNotice(`Moved "${task.title}" to ${target.replaceAll('_', ' ')}.`)
                if (orgId) await loadOrganization(orgId, false)
              } catch (cause) {
                showNotice(cause instanceof Error ? cause.message : 'Could not update task status.')
              } finally {
                setBusy(false)
              }
            }}
          />
        )}
        {section === 'Invitations' && (
          <Invitations
            list={invitations}
            onAction={handleInvitationAction}
            onInvite={() => setDialog('invite')}
          />
        )}
        {section === 'Course requests' && (
          <div className="space-y-5">
          <OrganizationCourseRequestsView
            requests={courseRequests}
            managers={members.filter((member) => member.role === 'manager' && member.status === 'active')}
            onAssign={handleAssignCourseManager}
            onDecline={setDecliningCourseRequest}
          />
          <CourseApprovalHistory requests={courseRequests} />
          </div>
        )}
        {section === 'Reports' && <div className="space-y-5">
          <AdminReports busy={busy} onExport={handleExport} courseRequests={courseRequests} onCourseExport={handleCourseExport} />
        </div>}
        {section === 'Organization Settings' && (
          <div className="space-y-5">
            <AccountProfileCard
              user={user}
              onUpdated={setUser}
              onNotice={showNotice}
              title="Admin Profile"
              subtitle="Upload your profile image, 10-digit phone number, and designation"
            />
            <OrgSettings settings={orgSettings} busy={busy} onSubmit={handleUpdateSettings} />
          </div>
        )}
        {section === 'Activity' && <AdminActivity activity={activity} />}
      </CommandShell>

      {decliningCourseRequest && (
        <CommandModal
          eyebrow="Course Request Decision"
          title={`Decline ${decliningCourseRequest.course?.name ?? 'Course Request'}`}
          titleId="admin-decline-course-title"
          subtitle={`${decliningCourseRequest.employee.fullName} · ${decliningCourseRequest.employee.email}`}
          onClose={() => setDecliningCourseRequest(null)}
        >
          <form onSubmit={(e) => void handleDeclineCourseRequest(e)} className="mt-4 space-y-4">
            <label className="block text-[11px] font-semibold text-text">
              Reason (optional, visible to the employee)
              <textarea
                name="reason"
                rows={3}
                maxLength={500}
                placeholder="e.g. No active manager available for this track right now."
                className="sr-input mt-1.5 block w-full rounded-xl border border-border p-3 text-xs"
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setDecliningCourseRequest(null)}
                className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {busy ? 'Declining…' : 'Decline request'}
              </button>
            </div>
          </form>
        </CommandModal>
      )}

      {dialog && (
        <AdminDialog
          kind={dialog}
          departments={departments}
          managers={managers}
          projects={projects}
          taskMembers={members.filter((member) => member.status === 'active')}
          courseCatalog={courseCatalog}
          busy={busy}
          close={() => setDialog(null)}
          onInvite={handleInviteSubmit}
          onDepartment={handleCreateDepartment}
          onTeam={handleCreateTeam}
          onProject={handleCreateProject}
          onTask={handleCreateTask}
          editingManager={editingManager}
          onUpdateManagerDomains={handleUpdateManagerDomains}
        />
      )}

      {editingMember && (
        <CommandModal
          eyebrow="Member Details"
          title={`Edit ${editingMember.fullName}`}
          titleId="admin-edit-member-title"
          onClose={() => setEditingMember(null)}
        >
          <form onSubmit={(e) => void handleUpdateMember(e)} className="mt-5 space-y-4">
            <label className="block text-[11px] font-semibold text-text">
              Full name
              <input
                name="fullName"
                defaultValue={editingMember.fullName}
                required
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-[11px] font-semibold text-text">
                Designation
                <input
                  name="designation"
                  defaultValue={editingMember.designation ?? ''}
                  placeholder="e.g. Engineering Manager"
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                />
              </label>
              {editingMember.role !== 'admin' && (
                <label className="block text-[11px] font-semibold text-text">
                  Role
                  <select
                    name="role"
                    defaultValue={editingMember.role}
                    className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                  >
                    <option value="manager">Manager</option>
                    <option value="employee">Employee</option>
                  </select>
                </label>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-[11px] font-semibold text-text">
                Department
                <select
                  name="departmentId"
                  defaultValue={editingMember.departmentId ?? ''}
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                >
                  <option value="">None</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[11px] font-semibold text-text">
                Team
                <select
                  name="teamId"
                  defaultValue={editingMember.teamId ?? ''}
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                >
                  <option value="">None</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block text-[11px] font-semibold text-text">
              Reporting manager
              <select
                name="managerMembershipId"
                defaultValue={editingMember.managerMembershipId ?? ''}
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              >
                <option value="">None</option>
                {managers
                  .filter((m) => m.membershipId !== editingMember.membershipId)
                  .map((m) => (
                    <option key={m.membershipId} value={m.membershipId}>
                      {m.fullName}
                    </option>
                  ))}
              </select>
            </label>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="sr-btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
              >
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </CommandModal>
      )}

      {editingDepartment && (
        <CommandModal
          eyebrow="Department"
          title={`Edit ${editingDepartment.name}`}
          titleId="admin-edit-dept-title"
          onClose={() => setEditingDepartment(null)}
        >
          <form onSubmit={(e) => void handleUpdateDepartment(e)} className="mt-5 space-y-4">
            <label className="block text-[11px] font-semibold text-text">
              Department name
              <input
                name="name"
                defaultValue={editingDepartment.name}
                required
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              />
            </label>
            <label className="block text-[11px] font-semibold text-text">
              Description
              <input
                name="description"
                defaultValue={editingDepartment.description ?? ''}
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setEditingDepartment(null)}
                className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="sr-btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
              >
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </CommandModal>
      )}

      {editingTeam && (
        <CommandModal
          eyebrow="Team"
          title={`Edit ${editingTeam.name}`}
          titleId="admin-edit-team-title"
          onClose={() => setEditingTeam(null)}
        >
          <form onSubmit={(e) => void handleUpdateTeam(e)} className="mt-5 space-y-4">
            <label className="block text-[11px] font-semibold text-text">
              Team name
              <input
                name="name"
                defaultValue={editingTeam.name}
                required
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              />
            </label>
            <label className="block text-[11px] font-semibold text-text">
              Department
              <select
                name="departmentId"
                defaultValue={editingTeam.departmentId ?? ''}
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              >
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setEditingTeam(null)}
                className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="sr-btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
              >
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </CommandModal>
      )}

      {selectedTask && (
        <CommandModal
          eyebrow={projects.find((project) => project.id === selectedTask.projectId)?.name ?? 'Project task'}
          title={selectedTask.title}
          subtitle={selectedTask.description}
          titleId="admin-task-details-title"
          maxWidthClass="max-w-2xl max-h-[90svh] overflow-y-auto"
          onClose={() => setSelectedTaskId(null)}
        >
          <div className="mt-3 flex flex-wrap gap-3 text-[10px] text-muted">
            <span>Status: {selectedTask.status.replaceAll('_', ' ')}</span>
            <span>Priority: {selectedTask.priority}</span>
            {selectedTask.deadline && <span>Due: {new Date(selectedTask.deadline).toLocaleDateString()}</span>}
          </div>
          <TaskStructurePanel
            task={selectedTask}
            candidateTasks={tasks.filter((task) => task.projectId === selectedTask.projectId)}
            members={members.filter((member) => member.status === 'active').map((member) => ({ membershipId: member.membershipId, fullName: member.fullName }))}
            canManage
            memberName={(membershipId) => members.find((member) => member.membershipId === membershipId)?.fullName ?? 'Unassigned'}
            onChanged={() => void loadOrganization(orgId, false)}
          />
        </CommandModal>
      )}
      <ProjectDocumentsModal
        project={documentsProject}
        onClose={() => setDocumentsProject(null)}
        onNotice={showNotice}
      />
      {discussionProject && (
        <ProjectDiscussionPanel
          projectId={discussionProject.id}
          projectName={discussionProject.name}
          currentUser={user}
          onClose={() => setDiscussionProject(null)}
        />
      )}
    </>
  )
}

function AdminOverview({
  orgName,
  members,
  departments,
  projects,
  activity,
  taskMetrics,
  invitations,
  drillPanel,
  go,
  onToggleDrillPanel,
  drillContent,
  onOpenDialog,
}: {
  orgName: string
  members: OrgMember[]
  departments: DepartmentRecord[]
  projects: ProjectRecord[]
  activity: ActivityItem[]
  taskMetrics: TaskMetrics | null
  invitations: OrgInvitation[]
  drillPanel: 'people' | 'managers' | 'projects' | 'tasks' | null
  go: (section: AdminSection) => void
  onToggleDrillPanel: (panel: 'people' | 'managers' | 'projects' | 'tasks') => void
  drillContent: ReactNode
  onOpenDialog: (kind: 'invite' | 'department' | 'team' | 'project') => void
}) {
  const managerCount = members.filter((m) => m.role === 'manager').length
  const employeeCount = members.filter((m) => m.role === 'employee').length
  const pendingInvites = invitations.filter((i) => i.status === 'pending').length

  return (
    <div className="space-y-6">
      <section className="sr-hero-banner pb-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <span className="font-mono-meta inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              <MeridianMark className="size-3" />
              Organization Administration
            </span>
            <h2 className="font-display mt-2 text-2xl font-medium tracking-tight text-text sm:text-[1.85rem]">
              {orgName}
            </h2>
            <p className="mt-1.5 max-w-xl text-xs leading-5 text-muted">
              Your team, departments, and projects in one clear view —{' '}
              <b className="font-semibold text-text">{members.length} members</b> across{' '}
              <b className="font-semibold text-text">{projects.length} projects</b>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onOpenDialog('invite')}
              className="sr-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs"
            >
              <UserPlus className="size-3.5" />
              Invite member
            </button>
            <button
              onClick={() => onOpenDialog('project')}
              className="sr-btn-glass inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium"
            >
              <Plus className="size-3.5 text-primary" />
              New project
            </button>
          </div>
        </div>
      </section>

      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <CommandMetricCard
          label="Team members"
          value={members.length}
          hint={`${departments.length} departments`}
          icon={Users}
          accentClass="bg-primary-soft text-primary ring-teal-400/30"
          barClass="bg-[#0284c7]"
          progressPercent={members.length ? Math.round((members.filter((m) => m.status === 'active').length / members.length) * 100) : undefined}
          onClick={() => onToggleDrillPanel('people')}
          actionLabel={drillPanel === 'people' ? 'Hide workforce' : 'View workforce'}
        />
        <CommandMetricCard
          label="Managers"
          value={managerCount}
          hint="Active managers"
          icon={ShieldCheck}
          accentClass="bg-bg text-text ring-indigo-400/30"
          barClass="bg-indigo-600"
          onClick={() => onToggleDrillPanel('managers')}
          actionLabel={drillPanel === 'managers' ? 'Hide managers' : 'View managers'}
        />
        <CommandMetricCard
          label="Active projects"
          value={projects.length}
          hint={`${taskMetrics?.overdueTasks ?? 0} overdue tasks`}
          icon={BriefcaseBusiness}
          accentClass="bg-emerald-400/15 text-emerald-300 ring-emerald-400/30"
          barClass="bg-emerald-600"
          onClick={() => onToggleDrillPanel('projects')}
          actionLabel={drillPanel === 'projects' ? 'Hide projects' : 'View projects'}
        />
        <CommandMetricCard
          label="Open tasks"
          value={taskMetrics?.activeTasks ?? 0}
          hint={`${taskMetrics?.pendingReview ?? 0} awaiting review`}
          icon={CalendarClock}
          accentClass="bg-amber-400/15 text-amber-300 ring-amber-400/30"
          barClass="bg-amber-500"
          onClick={() => onToggleDrillPanel('tasks')}
          actionLabel={drillPanel === 'tasks' ? 'Hide board' : 'Open board'}
        />
      </div>

      {drillContent}

      {/* 8/4 Chart Split */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <CommandCard title="Project Completion" subtitle="Progress across active projects" padded>
            <GlassBarChart
              items={projects.slice(0, 5).map((p) => ({
                label: p.name,
                value: p.progressPercent ?? 0,
              }))}
            />
          </CommandCard>
        </div>

        <div className="lg:col-span-4">
          <CommandCard title="Task Status Breakdown" subtitle="Live organization distribution" padded>
            <GlassDonutChart
              centerValue={taskMetrics?.totalTasks ?? 0}
              centerLabel="tasks"
              segments={[
                { label: 'Completed', value: taskMetrics?.completedTasks ?? 0, color: '#10b981' },
                { label: 'Active', value: taskMetrics?.activeTasks ?? 0, color: '#2563eb' },
                { label: 'In Review', value: taskMetrics?.pendingReview ?? 0, color: '#6366f1' },
                { label: 'Overdue', value: taskMetrics?.overdueTasks ?? 0, color: '#e11d48' },
              ]}
            />
          </CommandCard>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        <CommandCard
          title="Project Progress"
          subtitle="Derived from task completion"
          action={
            <button
              onClick={() => onToggleDrillPanel('projects')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
            >
              {drillPanel === 'projects' ? 'Hide projects' : 'View projects'} <ArrowUpRight className="size-3.5" />
            </button>
          }
        >
          <div className="space-y-3 p-5">
            {projects.slice(0, 5).map((project) => {
              const progress = project.progressPercent ?? 0
              return (
                <div key={project.id} className="rounded-xl border border-border bg-surface p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <b className="block truncate text-xs font-semibold text-text">{project.name}</b>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {project.endDate ? `Due ${new Date(project.endDate).toLocaleDateString()}` : 'No due date'}
                      </p>
                    </div>
                    <CommandStatusPill value={project.status} />
                  </div>
                  <div className="mt-3">
                    <CommandProgressBar percent={progress} />
                  </div>
                  <p className="mt-1.5 text-right text-[11px] font-medium text-muted tabular-nums">
                    {progress}% complete
                  </p>
                </div>
              )
            })}
            {projects.length === 0 && <CommandEmptyBlock text="No projects created yet." />}
          </div>
        </CommandCard>

        <CommandCard
          title="Department Snapshot"
          subtitle="Organization departments"
          action={
            <button
              onClick={() => go('Departments & Teams')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
            >
              Manage teams <ArrowUpRight className="size-3.5" />
            </button>
          }
        >
          <div className="space-y-2.5 p-5">
            {departments.slice(0, 5).map((dept) => (
              <div
                key={dept.id}
                className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3 transition hover:border-primary/40"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                  <Network className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-xs font-semibold text-text">{dept.name}</b>
                  <small className="block truncate text-[11px] text-muted">
                    {dept.description || 'Active department'}
                  </small>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted" />
              </div>
            ))}
            {departments.length === 0 && <CommandEmptyBlock text="No departments created yet." />}
          </div>
        </CommandCard>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <CommandCard
          title="Recent Activity"
          subtitle="Changes made in your organization"
          action={
            <button
              onClick={() => go('Activity')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-primary transition hover:bg-primary-soft"
            >
              View activity <ArrowUpRight className="size-3.5" />
            </button>
          }
          padded
        >
          <GlassActivityTimeline
            items={activity.slice(0, 5).map((event) => ({
              id: event.id,
              title: event.summary,
              subtitle: event.actorName,
              timestamp: event.createdAt,
            }))}
            emptyText="No recent activity."
          />
        </CommandCard>
        <CommandCard
          title="People & Access"
          subtitle="Organization role counts"
          action={
            <button
              onClick={() => onToggleDrillPanel('people')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-text transition hover:bg-bg"
            >
              Manage people <ArrowUpRight className="size-3.5" />
            </button>
          }
        >
          <div className="grid grid-cols-1 gap-2.5 p-4 text-center sm:grid-cols-3 sm:gap-3 sm:p-5">
            {[
              ['Managers', String(managerCount)],
              ['Employees', String(employeeCount)],
              ['Pending invites', String(pendingInvites)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-border bg-surface p-3 sm:p-4">
                <b className="block text-2xl font-bold text-text tabular-nums">{value}</b>
                <small className="mt-1 block text-[10px] text-muted">{label}</small>
              </div>
            ))}
          </div>
        </CommandCard>
      </div>
    </div>
  )
}

function Members({
  query,
  setQuery,
  role,
  setRole,
  members,
  onAccess,
  onEditMember,
  onInvite,
  onEditDomains,
}: {
  query: string
  setQuery: (v: string) => void
  role: string
  setRole: (v: string) => void
  members: OrgMember[]
  onAccess: (member: OrgMember, action: 'restrict' | 'unrestrict' | 'remove') => void
  onEditMember: (member: OrgMember) => void
  onInvite: () => void
  onEditDomains: (member: OrgMember) => void
}) {
  const [inspectPerson, setInspectPerson] = useState<ProfileInspectTarget | null>(null)

  return (
    <div className="space-y-4">
      <UserProfilePreviewModal person={inspectPerson} onClose={() => setInspectPerson(null)} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people, department, designation…"
            aria-label="Search people"
            className="sr-input h-10 w-full rounded-xl border border-border pl-10 pr-3 text-xs shadow-xs"
          />
        </div>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          aria-label="Filter by role"
          className="sr-input h-10 rounded-xl border border-border px-3 text-xs shadow-xs"
        >
          <option>All roles</option>
          <option>Admin</option>
          <option>Manager</option>
          <option>Employee</option>
        </select>
        <button
          onClick={onInvite}
          className="sr-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
        >
          <UserPlus className="size-3.5" />
          Invite member
        </button>
      </div>

      <CommandCard title="People in Your Organization" subtitle={`${members.length} matching members`}>
        {/* Mobile Card Stack */}
        <div className="divide-y divide-border md:hidden">
          {members.map((member) => (
            <div key={member.membershipId} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <CommandAvatar
                    name={member.fullName}
                    avatarUrl={member.avatarUrl}
                    onClick={() =>
                      setInspectPerson({
                        fullName: member.fullName,
                        email: member.email,
                        phone: member.phone,
                        designation: member.designation,
                        role: member.role,
                        avatarUrl: member.avatarUrl,
                      })
                    }
                  />
                  <div className="min-w-0">
                    <b className="block truncate text-sm text-text">{member.fullName}</b>
                    <small className="block truncate text-[11px] text-muted">{member.email}</small>
                  </div>
                </div>
                <CommandStatusPill value={member.status} />
              </div>
              <div className="flex flex-wrap gap-2 text-[10px]">
                <span className="rounded-full bg-bg px-2.5 py-1 font-semibold capitalize text-text ring-1 ring-purple-200/70">
                  {member.role}
                </span>
                <span className="rounded-full bg-bg px-2.5 py-1 text-text">
                  {member.departmentName ?? 'No department'}
                </span>
                {member.designation && (
                  <span className="rounded-full bg-bg px-2.5 py-1 text-text">
                    {member.designation}
                  </span>
                )}
                {member.role === 'manager' && (member.courseDomains?.length ?? 0) > 0 && (
                  <span className="w-full text-[10px] text-primary">
                    Domains: {member.courseDomains?.map(getCourseDomainLabel).join(', ')}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() => onEditMember(member)}
                  className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-primary"
                >
                  <Pencil className="size-3" /> Edit
                </button>
                {member.role === 'manager' && (
                  <button onClick={() => onEditDomains(member)} className="sr-btn-glass rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-primary">Course domains</button>
                )}
                <button
                  onClick={() =>
                    onAccess(member, member.status === 'restricted' ? 'unrestrict' : 'restrict')
                  }
                  className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-text"
                >
                  {member.status === 'restricted' ? (
                    <>
                      <CheckCircle2 className="size-3.5 text-emerald-300" /> Unrestrict
                    </>
                  ) : (
                    <>
                      <Ban className="size-3.5 text-amber-300" /> Restrict
                    </>
                  )}
                </button>
                <button
                  onClick={() => onAccess(member, 'remove')}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-medium text-rose-300"
                >
                  <Trash2 className="size-3.5" /> Remove
                </button>
              </div>
            </div>
          ))}
          {!members.length && <CommandEmptyBlock text="No members found." />}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
              <tr>
                {['Name', 'Role', 'Department', 'Designation', 'Status', 'Actions'].map((x) => (
                  <th key={x} className="px-5 py-3.5 font-semibold">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.membershipId} className="sr-table-row border-b border-border last:border-0">
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <CommandAvatar
                        name={member.fullName}
                        avatarUrl={member.avatarUrl}
                        onClick={() =>
                          setInspectPerson({
                            fullName: member.fullName,
                            email: member.email,
                            phone: member.phone,
                            designation: member.designation,
                            role: member.role,
                            avatarUrl: member.avatarUrl,
                          })
                        }
                      />
                      <div>
                        <b className="block text-text">{member.fullName}</b>
                        <small className="text-muted">{member.email}</small>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 capitalize">{member.role}</td>
                  <td className="px-5 py-3.5">{member.departmentName ?? '—'}</td>
                  <td className="px-5 py-3.5 text-muted">
                    <span className="block">{member.designation ?? '—'}</span>
                    {member.role === 'manager' && (member.courseDomains?.length ?? 0) > 0 && <small className="mt-1 block text-primary">{member.courseDomains?.map(getCourseDomainLabel).join(', ')}</small>}
                  </td>
                  <td className="px-5 py-3.5">
                    <CommandStatusPill value={member.status} />
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex gap-1.5">
                      <button
                        title="Edit member"
                        onClick={() => onEditMember(member)}
                        className="rounded-lg p-1.5 text-primary transition hover:bg-primary-soft"
                      >
                        <Pencil className="size-4" />
                      </button>
                      {member.role === 'manager' && (
                        <button title="Edit course domains" onClick={() => onEditDomains(member)} className="rounded-lg px-2 py-1 text-[10px] font-semibold text-primary hover:bg-primary-soft">Domains</button>
                      )}
                      <button
                        title={member.status === 'restricted' ? 'Unrestrict' : 'Restrict'}
                        onClick={() =>
                          onAccess(member, member.status === 'restricted' ? 'unrestrict' : 'restrict')
                        }
                        className="rounded-lg p-1.5 transition hover:bg-bg"
                      >
                        {member.status === 'restricted' ? (
                          <CheckCircle2 className="size-4 text-emerald-300" />
                        ) : (
                          <Ban className="size-4 text-amber-300" />
                        )}
                      </button>
                      <button
                        title="Remove member"
                        onClick={() => onAccess(member, 'remove')}
                        className="rounded-lg p-1.5 transition hover:bg-rose-500/15"
                      >
                        <Trash2 className="size-4 text-rose-600" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!members.length && <CommandEmptyBlock text="No members found." />}
        </div>
      </CommandCard>
    </div>
  )
}

function DepartmentsAndTeams({
  departments,
  teams,
  onAddDepartment,
  onAddTeam,
  onEditDepartment,
  onEditTeam,
}: {
  departments: DepartmentRecord[]
  teams: TeamRecord[]
  onAddDepartment: () => void
  onAddTeam: () => void
  onEditDepartment: (dept: DepartmentRecord) => void
  onEditTeam: (team: TeamRecord) => void
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {departments.map((dept) => {
        const deptTeams = teams.filter((t) => t.departmentId === dept.id)
        return (
          <CommandCard
            key={dept.id}
            title={dept.name}
            subtitle={`${deptTeams.length} teams`}
            action={
              <button
                type="button"
                onClick={() => onEditDepartment(dept)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary-soft"
              >
                <Pencil className="size-3" /> Edit
              </button>
            }
            padded
          >
            <p className="text-xs text-text">{dept.description || 'Organization department'}</p>
            {deptTeams.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {deptTeams.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onEditTeam(t)}
                    title="Click to edit team"
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-bg px-2.5 py-1 text-[10px] font-medium text-text transition hover:border-primary/40 hover:text-primary"
                  >
                    {t.name}
                    <Pencil className="size-2.5 opacity-60" />
                  </button>
                ))}
              </div>
            )}
          </CommandCard>
        )
      })}
      <button
        onClick={onAddDepartment}
        className="grid min-h-40 place-items-center rounded-2xl border border-dashed border-[#cfd8e4] bg-surface/80 text-xs font-semibold text-text transition hover:border-teal-500 hover:bg-surface hover:text-primary"
      >
        <span>
          <Plus className="mx-auto mb-2 size-5" />
          Add department
        </span>
      </button>
      <button
        onClick={onAddTeam}
        className="grid min-h-40 place-items-center rounded-2xl border border-dashed border-[#cfd8e4] bg-surface/80 text-xs font-semibold text-text transition hover:border-purple-500 hover:bg-surface hover:text-text"
      >
        <span>
          <Plus className="mx-auto mb-2 size-5" />
          Add team
        </span>
      </button>
    </div>
  )
}

function Projects({
  projects,
  members,
  onCreateProject,
  onOpenDocuments,
  onOpenDiscussion,
}: {
  projects: ProjectRecord[]
  members: OrgMember[]
  onCreateProject: () => void
  onOpenDocuments: (project: ProjectRecord) => void
  onOpenDiscussion: (project: ProjectRecord) => void
}) {
  const memberName = (id?: string) =>
    members.find((m) => m.membershipId === id)?.fullName ?? 'Unassigned'
  return (
    <CommandCard
      title="Organization Projects"
      subtitle="Projects and managers in your workspace"
      action={
        <button
          onClick={onCreateProject}
          className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[11px] font-semibold text-text"
        >
          <Plus className="size-3.5" /> Create project
        </button>
      }
    >
      {/* Mobile Cards */}
      <div className="divide-y divide-border md:hidden">
        {projects.map((p) => (
          <div key={p.id} className="space-y-2.5 p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <b className="block text-sm text-text">{p.name}</b>
                <small className="text-[11px] text-muted">
                  Manager: {memberName(p.managerMembershipId)}
                </small>
              </div>
              <CommandStatusPill value={p.status} />
            </div>
            <div className="flex items-center gap-2.5">
              <div className="flex-1">
                <CommandProgressBar percent={p.progressPercent ?? 0} heightClass="h-1.5" />
              </div>
              <span className="text-[11px] font-semibold text-text">{p.progressPercent ?? 0}%</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] text-muted">
                Due: {p.endDate ? new Date(p.endDate).toLocaleDateString() : 'Not set'}
              </p>
              <button
                type="button"
                onClick={() => onOpenDocuments(p)}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[10px] font-semibold text-primary hover:bg-primary-soft"
              >
                <Paperclip className="size-3" /> Documents
              </button>
              <button
                type="button"
                onClick={() => onOpenDiscussion(p)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff]/80 px-2.5 py-1 text-[11px] font-semibold text-[#1d4ed8] transition hover:bg-[#dbeafe]"
              >
                <MessagesSquare className="size-3" /> Discuss
              </button>
            </div>
          </div>
        ))}
        {!projects.length && <CommandEmptyBlock text="No projects created yet." />}
      </div>

      {/* Desktop Table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[780px] text-left text-xs">
          <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
            <tr>
              {['Project', 'Manager', 'Progress', 'Due date', 'Status', 'Files & discussion'].map((x) => (
                <th key={x} className="px-5 py-3.5 font-semibold">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id} className="sr-table-row border-b border-border last:border-0">
                <td className="px-5 py-4">
                  <b className="text-text">{p.name}</b>
                </td>
                <td className="px-5 py-4">{memberName(p.managerMembershipId)}</td>
                <td className="px-5 py-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-24">
                      <CommandProgressBar percent={p.progressPercent ?? 0} heightClass="h-1.5" />
                    </div>
                    <span className="text-[11px] font-semibold text-text">
                      {p.progressPercent ?? 0}%
                    </span>
                  </div>
                </td>
                <td className="px-5 py-4 text-muted">
                  {p.endDate ? new Date(p.endDate).toLocaleDateString() : '—'}
                </td>
                <td className="px-5 py-4">
                  <CommandStatusPill value={p.status} />
                </td>
                <td className="px-5 py-4">
                  <button
                    type="button"
                    onClick={() => onOpenDocuments(p)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-primary hover:bg-primary-soft"
                  >
                    <Paperclip className="size-3" /> Docs
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDiscussion(p)}
                    className="ml-2 inline-flex items-center gap-1.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff]/80 px-2.5 py-1.5 text-[11px] font-semibold text-[#1d4ed8] transition hover:bg-[#dbeafe]"
                  >
                    <MessagesSquare className="size-3" /> Discuss
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!projects.length && <CommandEmptyBlock text="No projects created yet." />}
      </div>
    </CommandCard>
  )
}

function AdminTaskManagement({
  tasks,
  projects,
  members,
  onOpen,
  onCreate,
  onMoveTask,
}: {
  tasks: TaskRecord[]
  projects: ProjectRecord[]
  members: OrgMember[]
  onOpen: (task: TaskRecord) => void
  onCreate: () => void
  onMoveTask: (task: TaskRecord, target: KanbanLaneKey) => void
}) {
  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('kanban')
  const projectName = (projectId: string) => projects.find((project) => project.id === projectId)?.name ?? 'Project'
  const memberName = (membershipId?: string) =>
    members.find((m) => m.membershipId === membershipId)?.fullName

  return (
    <CommandCard
      title="Organization Tasks"
      subtitle="Switch between list and drag-and-drop Kanban. Open any task for subtasks, dependencies, and history."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-surface p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={
                'rounded-lg px-2.5 py-1.5 transition ' +
                (viewMode === 'kanban' ? 'bg-[#09152b] text-sky-200' : 'text-muted hover:text-text')
              }
            >
              Kanban
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={
                'rounded-lg px-2.5 py-1.5 transition ' +
                (viewMode === 'list' ? 'bg-[#09152b] text-sky-200' : 'text-muted hover:text-text')
              }
            >
              List
            </button>
          </div>
          <button onClick={onCreate} className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[11px] font-semibold text-text">
            <Plus className="size-3.5" /> Create task
          </button>
        </div>
      }
      padded={viewMode === 'kanban'}
    >
      {viewMode === 'kanban' ? (
        <KanbanBoard
          tasks={tasks}
          projectName={projectName}
          assigneeName={memberName}
          canMoveTo={(task, target) => task.status !== target}
          onMoveTask={onMoveTask}
          onOpenTask={onOpen}
        />
      ) : (
        <div className="divide-y divide-border">
          {tasks.map((task) => (
            <div key={task.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <b className="block truncate text-sm text-text">{task.parentTaskId ? '↳ ' : ''}{task.title}</b>
                <span className="mt-1 block text-[10px] text-muted">{projectName(task.projectId)} · {task.priority} priority{task.deadline ? ` · due ${new Date(task.deadline).toLocaleDateString()}` : ''}</span>
              </div>
              <CommandStatusPill value={task.status.replaceAll('_', ' ')} />
              <button onClick={() => onOpen(task)} className="rounded-xl border border-border px-3 py-2 text-[10px] font-semibold text-primary hover:bg-primary-soft">Details &amp; history</button>
            </div>
          ))}
          {!tasks.length && <CommandEmptyBlock text="No tasks yet. Create the first task for a project." />}
        </div>
      )}
    </CommandCard>
  )
}

function Invitations({
  list,
  onAction,
  onInvite,
}: {
  list: OrgInvitation[]
  onAction: (inv: OrgInvitation, action: 'resend' | 'revoke') => void
  onInvite: () => void
}) {
  return (
    <CommandCard
      title="Organization Invitations"
      subtitle="Invitations include a temporary password; invitees choose a new one during setup."
      action={
        <button
          onClick={onInvite}
          className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[11px] font-semibold text-text"
        >
          <UserPlus className="size-3.5" /> Invite
        </button>
      }
    >
      <div className="divide-y divide-border md:hidden">
        {list.map((i) => (
          <div key={i.id} className="space-y-2.5 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <b className="block truncate text-xs text-text">
                  {[i.intendedFirstName, i.intendedLastName].filter(Boolean).join(' ') || i.email}
                </b>
                <small className="block truncate text-[10px] text-muted">
                  {i.email} · <span className="capitalize">{i.role}</span>
                </small>
              </div>
              <CommandStatusPill value={i.status} />
            </div>
            <div className="flex items-center justify-between text-[10px] text-muted">
              <span>Expires {new Date(i.expiresAt).toLocaleString()}</span>
              {i.status === 'pending' && (
                <div className="flex gap-3">
                  <button className="font-semibold text-primary" onClick={() => onAction(i, 'resend')}>
                    Resend
                  </button>
                  <button className="text-text" onClick={() => onAction(i, 'revoke')}>
                    Revoke
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        {!list.length && <CommandEmptyBlock text="No invitations yet." />}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[650px] text-left text-xs">
          <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
            <tr>
              {['Invitee', 'Role', 'Expires', 'Status', 'Actions'].map((x) => (
                <th key={x} className="px-5 py-3.5 font-semibold">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id} className="sr-table-row border-b border-border last:border-0">
                <td className="px-5 py-4">
                  <b className="block text-text">
                    {[i.intendedFirstName, i.intendedLastName].filter(Boolean).join(' ') || i.email}
                  </b>
                  <small className="text-muted">{i.email}</small>
                </td>
                <td className="px-5 py-4 capitalize">{i.role}</td>
                <td className="px-5 py-4 text-muted">
                  {new Date(i.expiresAt).toLocaleString()}
                </td>
                <td className="px-5 py-4">
                  <CommandStatusPill value={i.status} />
                </td>
                <td className="px-5 py-4">
                  {i.status === 'pending' && (
                    <div className="flex gap-3">
                      <button
                        className="text-[11px] font-semibold text-primary hover:underline"
                        onClick={() => onAction(i, 'resend')}
                      >
                        Resend
                      </button>
                      <button
                        className="text-[11px] text-muted hover:text-rose-600 hover:underline"
                        onClick={() => onAction(i, 'revoke')}
                      >
                        Revoke
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <CommandEmptyBlock text="No invitations yet." />}
      </div>
    </CommandCard>
  )
}

function AdminReports({
  busy,
  onExport,
  courseRequests,
  onCourseExport,
}: {
  busy: boolean
  courseRequests: CourseRequestRecord[]
  onCourseExport: (format: ExportFormat, filters: CourseReportFilters) => void
  onExport: (
    reportType: 'tasks' | 'projects',
    format: ExportFormat,
    range?: { from?: string; to?: string },
  ) => void
}) {
  const [reportType, setReportType] = useState<'tasks' | 'projects' | 'courses'>('tasks')
  const now = new Date()
  const formatLocalDate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const monthStart = formatLocalDate(new Date(now.getFullYear(), now.getMonth(), 1))
  const today = formatLocalDate(now)
  const [fromDate, setFromDate] = useState(monthStart)
  const [toDate, setToDate] = useState(today)

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <CommandCard title="Organization & Monthly Reports" subtitle="Select report scope and date window" padded>
        <div className="space-y-3">
          {(
            [
              ['tasks', 'Task & Monthly Performance', 'Open, overdue, and completed tasks for the selected period'],
              ['projects', 'Project Progress', 'Completion, deadlines, and project status'],
              ['courses', 'Course Progress', 'Employee courses, dates and remaining days'],
            ] as const
          ).map(([key, title, desc]) => (
            <button
              key={key}
              type="button"
              onClick={() => setReportType(key)}
              className={
                'flex w-full items-center gap-3 rounded-2xl border p-4 text-left transition ' +
                (reportType === key
                  ? 'border-primary/60 bg-primary-soft/75 shadow-xs'
                  : 'border-border bg-surface hover:bg-surface')
              }
            >
              <FileBarChart2 className="size-4 text-primary" />
              <span className="flex-1">
                <b className="block text-xs text-text">{title}</b>
                <small className="text-[10px] text-muted">{desc}</small>
              </span>
            </button>
          ))}
        </div>
        {reportType === 'courses' ? <div className="mt-4"><CourseReportControls requests={courseRequests} busy={busy} onExport={onCourseExport} /></div> : <div className="mt-4 grid gap-3 rounded-2xl border border-border bg-bg/60 p-3.5 sm:grid-cols-2">
          <label className="text-[11px] font-semibold text-text">
            From date
            <input
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
              className="sr-input mt-1 block h-9 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
          <label className="text-[11px] font-semibold text-text">
            To date
            <input
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
              className="sr-input mt-1 block h-9 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
        </div>}
      </CommandCard>
      {reportType !== 'courses' && <CommandCard title="Export Format" subtitle="Generates an organization-scoped download for the selected dates" padded>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {(['PDF', 'CSV', 'Excel', 'Word', 'TXT'] as const).map((f) => (
            <button
              key={f}
              disabled={busy}
              onClick={() => onExport(reportType, f, { from: fromDate || undefined, to: toDate || undefined })}
              className="sr-btn-glass inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-3 text-xs font-semibold text-text disabled:opacity-60"
            >
              <Download className="size-3.5 text-primary" />
              {f}
            </button>
          ))}
        </div>
      </CommandCard>}
    </div>
  )
}

function OrgSettings({
  settings,
  busy,
  onSubmit,
}: {
  settings: { name: string; contactEmail?: string; website?: string; settings?: { monthlyPerformanceReportsEnabled?: boolean } } | null
  busy: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <CommandCard title="Organization Profile" subtitle="Settings apply only to this workspace" padded>
        <form
          key={`${settings?.name ?? ''}-${settings?.contactEmail ?? ''}-${settings?.website ?? ''}-${settings?.settings?.monthlyPerformanceReportsEnabled ?? false}`}
          onSubmit={onSubmit}
          className="space-y-4"
        >
          <label className="block text-[11px] font-semibold text-text">
            Organization name
            <input
              name="name"
              defaultValue={settings?.name ?? ''}
              required
              className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
          <label className="flex items-start gap-2 rounded-xl border border-border p-3 text-[11px] text-text">
            <input name="monthlyPerformanceReportsEnabled" type="checkbox" defaultChecked={settings?.settings?.monthlyPerformanceReportsEnabled ?? false} className="mt-0.5 accent-blue-600" />
            <span><b className="block">Email monthly performance reports</b><span className="mt-0.5 block font-normal text-muted">Send the previous month’s task and project summary to active organization admins.</span></span>
          </label>
          <label className="block text-[11px] font-semibold text-text">
            Contact email
            <input
              name="contactEmail"
              type="email"
              defaultValue={settings?.contactEmail ?? ''}
              className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
          <label className="block text-[11px] font-semibold text-text">
            Website
            <input
              name="website"
              defaultValue={settings?.website ?? ''}
              className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="sr-btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </form>
      </CommandCard>
      <CommandCard title="Access Boundary" subtitle="Tenant isolation" padded>
        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-400/12 p-4">
          <ShieldCheck className="size-5 text-emerald-300" />
          <b className="mt-3 block text-sm text-text">Organization-scoped workspace</b>
          <p className="mt-1 text-xs leading-5 text-text">
            Members, projects, tasks, and files are strictly isolated to your organization on the server.
          </p>
        </div>
      </CommandCard>
    </div>
  )
}

function AdminActivity({ activity }: { activity: ActivityItem[] }) {
  return (
    <ActivityLedgerPanel
      activity={activity}
      title="Activity Log"
      subtitle="Recent activity across admins, managers, and employees"
      emptyText="No activity recorded yet."
      roleOptions={['all', 'admin', 'manager', 'employee']}
    />
  )
}

function OrganizationCourseRequestsView({
  requests,
  managers,
  onAssign,
  onDecline,
}: {
  requests: CourseRequestRecord[]
  managers: OrgMember[]
  onAssign: (request: CourseRequestRecord, managerMembershipId: string) => void
  onDecline: (request: CourseRequestRecord) => void
}) {
  const [selectedManagers, setSelectedManagers] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'needs_action' | 'pending_manager' | 'approved' | 'rejected'>('all')
  const [page, setPage] = useState(1)
  const pageSize = 6

  const statusLabel: Record<CourseRequestRecord['status'], string> = {
    pending_routing: 'Needs manager assignment',
    pending_manager: 'With manager',
    approved: 'Assigned',
    rejected: 'Declined',
  }

  const needsAction = (request: CourseRequestRecord) =>
    request.status === 'pending_routing' ||
    (request.status === 'pending_manager' && request.managerIsAssignable === false)

  const needsActionCount = requests.filter(needsAction).length
  const withManagerCount = requests.filter((r) => r.status === 'pending_manager' && r.managerIsAssignable !== false).length
  const approvedCount = requests.filter((r) => r.status === 'approved').length
  const rejectedCount = requests.filter((r) => r.status === 'rejected').length

  const filteredRequests = requests.filter((request) => {
    if (filter === 'needs_action' && !needsAction(request)) return false
    if (filter === 'pending_manager' && (request.status !== 'pending_manager' || request.managerIsAssignable === false)) return false
    if (filter === 'approved' && request.status !== 'approved') return false
    if (filter === 'rejected' && request.status !== 'rejected') return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      (request.course?.name ?? '').toLowerCase().includes(q) ||
      request.employee.fullName.toLowerCase().includes(q) ||
      request.employee.email.toLowerCase().includes(q) ||
      (request.manager?.fullName ?? '').toLowerCase().includes(q)
    )
  })

  const totalPages = Math.max(1, Math.ceil(filteredRequests.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paginatedRequests = filteredRequests.slice((safePage - 1) * pageSize, safePage * pageSize)

  return (
    <CommandCard
      title="Organization Course Requests"
      subtitle="Assign each request to an active manager with the matching course domain."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <span className="apple-glass-pill text-amber-700">{needsActionCount} Needs Action</span>
          <span className="apple-glass-pill text-[#1d4ed8]">{withManagerCount} With Manager</span>
          <span className="apple-glass-pill text-emerald-700">{approvedCount} Assigned</span>
        </div>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-slate-50/60 px-4 py-3">
        <div className="relative w-full min-w-0 sm:min-w-[220px] sm:flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
            placeholder="Search employee, course, or manager..."
            className="sr-input h-9 w-full rounded-xl border border-border pl-9 pr-3 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([
            ['all', `All (${requests.length})`],
            ['needs_action', `Needs Action (${needsActionCount})`],
            ['pending_manager', `With Manager (${withManagerCount})`],
            ['approved', `Assigned (${approvedCount})`],
            ['rejected', `Declined (${rejectedCount})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setFilter(key)
                setPage(1)
              }}
              className={
                'rounded-full px-3 py-1.5 text-[11px] font-semibold transition ' +
                (filter === key
                  ? 'bg-[#09152b] text-sky-200 shadow-xs'
                  : 'border border-border bg-white text-muted hover:text-text')
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="apple-glass-stage m-4">
        <div className="space-y-3">
          {paginatedRequests.map((request) => {
            const courseDomain = request.course?.code
            const matchingManagers = managers.filter((manager) => courseDomain && manager.courseDomains?.includes(courseDomain))
            const requiresAssignment = needsAction(request)
            const initials = request.employee.fullName
              .split(' ')
              .map((p) => p[0])
              .slice(0, 2)
              .join('')
              .toUpperCase()
            return (
              <div
                key={request.id}
                className={
                  'apple-glass flex flex-col gap-3.5 rounded-2xl p-4 lg:flex-row lg:items-center ' +
                  (requiresAssignment ? 'apple-glass-highlight' : '')
                }
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#3b82f6] to-[#1d4ed8] text-xs font-bold text-white shadow-xs">
                    {initials || 'EM'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="text-sm font-bold text-[#0f172a]">{request.course?.name ?? 'Course request'}</b>
                      <span className="apple-glass-pill">
                        <Clock className="size-3 text-[#3b82f6]" />
                        {request.durationMonths} {request.durationMonths === 1 ? 'month' : 'months'}
                      </span>
                      {courseDomain && (
                        <span className="rounded-full bg-[#3b82f6]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1d4ed8]">
                          {courseDomain}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-medium text-[#334155]">
                      {request.employee.fullName} <span className="text-[#64748b]">· {request.employee.email}</span>
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] px-2.5 py-1 font-semibold text-[#1d4ed8]">
                        <GraduationCap className="size-3" />
                        {request.manager ? `Manager: ${request.manager.fullName}` : statusLabel[request.status]}
                      </span>
                      {requiresAssignment && matchingManagers.length === 0 && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100/90 px-2.5 py-1 font-semibold text-amber-800">
                          No active manager has this course domain yet.
                        </span>
                      )}
                      {request.status === 'rejected' && request.decisionReason && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1 font-medium text-rose-700">
                          Reason: {request.decisionReason}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {requiresAssignment ? (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <select
                      aria-label={`Matching manager for ${request.employee.fullName}`}
                      value={selectedManagers[request.id] ?? ''}
                      onChange={(event) => setSelectedManagers((current) => ({ ...current, [request.id]: event.target.value }))}
                      className="sr-input h-10 w-full rounded-xl border px-3 text-xs sm:w-auto sm:min-w-52"
                    >
                      <option value="">{request.status === 'pending_routing' ? 'Choose matching manager' : 'Choose replacement manager'}</option>
                      {matchingManagers.map((manager) => (
                        <option key={manager.membershipId} value={manager.membershipId}>{manager.fullName}</option>
                      ))}
                    </select>
                    <button
                      disabled={!selectedManagers[request.id]}
                      onClick={() => onAssign(request, selectedManagers[request.id]!)}
                      className="sr-btn-primary h-10 shrink-0 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                    >
                      {request.status === 'pending_routing' ? 'Assign manager' : 'Reassign manager'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDecline(request)}
                      className="h-10 shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <div className="shrink-0">
                    <CommandStatusPill value={statusLabel[request.status]} />
                  </div>
                )}
              </div>
            )
          })}
          {!filteredRequests.length && (
            <CommandEmptyBlock
              text={requests.length ? 'No course requests match this filter.' : 'No course requests have been routed to this organization.'}
            />
          )}
        </div>
        {filteredRequests.length > pageSize && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/60 pt-3 text-xs text-muted">
            <span>
              Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredRequests.length)} of {filteredRequests.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="sr-btn-glass rounded-lg px-3 py-1.5 text-xs font-semibold text-text disabled:opacity-45"
              >
                Previous
              </button>
              <span className="font-semibold text-text tabular-nums">
                Page {safePage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="sr-btn-glass rounded-lg px-3 py-1.5 text-xs font-semibold text-text disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </CommandCard>
  )
}

function CourseDomainChoices({ courses, selected = [] }: { courses: CourseRecord[]; selected?: CourseDomain[] }) {
  const options = [
    ...courses.map((course) => ({ code: course.code, label: course.name })),
    ...selected
      .filter((code) => !courses.some((course) => course.code === code))
      .map((code) => ({ code, label: getCourseDomainLabel(code) })),
  ]
  return (
    <fieldset className="rounded-2xl border border-border bg-primary-soft/50 p-4">
      <legend className="px-1 text-[11px] font-semibold text-text">Course domains</legend>
      <p className="mb-3 text-[10px] leading-4 text-muted">Choose the courses this manager can review and assign.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((domain) => (
          <label key={domain.code} className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-[11px] text-text">
            <input type="checkbox" name="courseDomains" value={domain.code} defaultChecked={selected.includes(domain.code)} />
            {domain.label}
          </label>
        ))}
        {!options.length && <p className="text-[10px] text-amber-300">No priced active courses are available to assign as manager domains.</p>}
      </div>
    </fieldset>
  )
}

function AdminDialog({
  kind,
  departments,
  managers,
  projects,
  taskMembers,
  courseCatalog,
  busy,
  close,
  onInvite,
  onDepartment,
  onTeam,
  onProject,
  onTask,
  editingManager,
  onUpdateManagerDomains,
}: {
  kind: 'invite' | 'department' | 'team' | 'project' | 'domains' | 'task'
  departments: DepartmentRecord[]
  managers: OrgMember[]
  projects: ProjectRecord[]
  taskMembers: OrgMember[]
  courseCatalog: CourseRecord[]
  busy: boolean
  close: () => void
  onInvite: (e: FormEvent<HTMLFormElement>) => void
  onDepartment: (e: FormEvent<HTMLFormElement>) => void
  onTeam: (e: FormEvent<HTMLFormElement>) => void
  onProject: (e: FormEvent<HTMLFormElement>) => void
  onTask: (e: FormEvent<HTMLFormElement>) => void
  editingManager: OrgMember | null
  onUpdateManagerDomains: (e: FormEvent<HTMLFormElement>) => void
}) {
  const submit =
    kind === 'invite'
      ? onInvite
      : kind === 'domains'
        ? onUpdateManagerDomains
        : kind === 'department'
          ? onDepartment
          : kind === 'team'
            ? onTeam
            : kind === 'project'
              ? onProject
              : onTask
  const title =
    kind === 'invite'
      ? 'Invite a manager'
      : kind === 'domains'
        ? `Course domains for ${editingManager?.fullName ?? 'manager'}`
        : kind === 'department'
          ? 'Create department'
          : kind === 'team'
            ? 'Create team'
            : kind === 'project'
              ? 'Create project'
              : 'Create task'

  return (
    <CommandModal
      eyebrow="Organization access"
      title={title}
      titleId="invite-title"
      onClose={close}
    >
      <form onSubmit={submit} className="mt-5 space-y-4">
        {kind === 'task' && (
          <>
            <label className="block text-[11px] font-semibold text-text">Task title
              <input name="title" required maxLength={200} className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="Prepare project plan" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[11px] font-semibold text-text">Project
                <select
                  name="projectId"
                  required
                  disabled={projects.length === 0}
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs disabled:opacity-60"
                >
                  {projects.length === 0 ? (
                    <option value="">No projects available</option>
                  ) : (
                    projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)
                  )}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-text">Assignee
                <select name="assigneeMembershipId" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs">
                  <option value="">Unassigned</option>
                  {taskMembers.map((member) => <option key={member.membershipId} value={member.membershipId}>{member.fullName}</option>)}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-text">Priority
                <select name="priority" defaultValue="medium" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs">
                  <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option>
                </select>
              </label>
              <label className="text-[11px] font-semibold text-text">Due date
                <input name="deadline" type="date" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" />
              </label>
            </div>
          </>
        )}

        {kind === 'invite' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[11px] font-semibold text-text">
                First name
                <input name="firstName" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" />
              </label>
              <label className="text-[11px] font-semibold text-text">
                Last name
                <input name="lastName" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" />
              </label>
            </div>
            <label className="block text-[11px] font-semibold text-text">
              Work email
              <input
                name="email"
                required
                type="email"
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                placeholder="name@company.com"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex items-center rounded-xl border border-border bg-primary-soft px-3 text-xs font-semibold text-primary">Role: Manager</div>
              <label className="text-[11px] font-semibold text-text">
                Department
                <select name="departmentId" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs">
                  <option value="">None</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[11px] font-semibold text-text">
                Designation
                <input name="designation" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="e.g. Developer" />
              </label>
              <label className="text-[11px] font-semibold text-text">
                Reporting manager
                <select name="managerMembershipId" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs">
                  <option value="">None</option>
                  {managers.map((m) => (
                    <option key={m.membershipId} value={m.membershipId}>
                      {m.fullName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <CourseDomainChoices courses={courseCatalog} />
          </>
        )}

        {kind === 'domains' && (
          <CourseDomainChoices courses={courseCatalog} selected={editingManager?.courseDomains ?? []} />
        )}

        {kind === 'department' && (
          <>
            <label className="block text-[11px] font-semibold text-text">
              Department name
              <input name="name" required className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="Engineering" />
            </label>
            <label className="block text-[11px] font-semibold text-text">
              Description
              <input name="description" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" />
            </label>
          </>
        )}

        {kind === 'team' && (
          <>
            <label className="block text-[11px] font-semibold text-text">
              Team name
              <input name="name" required className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="Platform Core" />
            </label>
            <label className="block text-[11px] font-semibold text-text">
              Department
              <select name="departmentId" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs">
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}

        {kind === 'project' && (
          <>
            <label className="block text-[11px] font-semibold text-text">
              Project name
              <input name="name" required className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="Client portal refresh" />
            </label>
            <label className="block text-[11px] font-semibold text-text">
              Description
              <input name="description" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" />
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-[11px] font-semibold text-text">
                Priority
                <select name="priority" defaultValue="medium" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
              <label className="text-[11px] font-semibold text-text">
                Due date
                <input name="endDate" type="date" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" />
              </label>
              <label className="text-[11px] font-semibold text-text">
                Manager
                <select name="managerMembershipId" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs">
                  <option value="">Unassigned</option>
                  {managers.map((m) => (
                    <option key={m.membershipId} value={m.membershipId}>
                      {m.fullName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button type="button" onClick={close} className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || (kind === 'task' && projects.length === 0)}
            className="sr-btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </CommandModal>
  )
}
