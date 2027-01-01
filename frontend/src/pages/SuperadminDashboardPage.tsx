import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Activity,
  ArrowUpRight,
  Ban,
  Building2,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock,
  Download,
  FileBarChart2,
  GraduationCap,
  Globe2,
  Layers,
  LayoutDashboard,
  Lock,
  Mail,
  Network,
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
  CommandShell,
  CommandStatusPill,
  MeridianMark,
} from '../components/dashboard/CommandPrimitives'
import {
  GlassActivityTimeline,
  GlassAreaChart,
  GlassDonutChart,
} from '../components/dashboard/DashboardCharts'
import { subscribeToRealtime } from '../lib/realtime'
import { PlatformWorkView } from '../components/dashboard/PlatformWorkView'
import { UserProfilePreviewModal, type ProfileInspectTarget } from '../components/dashboard/UserProfilePreviewModal'
import { resolveBackendDownloadUrl } from '../services/apiClient'
import { authService } from '../services/authService'
import { courseService } from '../services/courseService'
import { CourseApprovalHistory } from '../components/dashboard/CourseApprovalHistory'
import { CourseReportControls } from '../components/dashboard/CourseProgressReports'
import type { CourseRecord, CourseReportFilters, CourseRequestRecord } from '../types/courses'
import {
  superadminService,
  type AuditLogRecord,
  type OrganizationRecord,
  type OverviewResponse,
  type PlanRecord,
  type PlatformHierarchyOrg,
  type PlatformInvitationRecord,
  type PlatformSettings,
  type PlatformUserRecord,
  type PlatformProjectRecord,
  type PlatformTaskRecord,
} from '../services/superadminService'
import type { AuthUser } from '../types/auth'
import './SuperadminRevamp.css'

type Section =
  | 'Overview'
  | 'Organizations'
  | 'People & Access'
  | 'Projects & Tasks'
  | 'Hierarchy'
  | 'Invitations'
  | 'Courses & Requests'
  | 'Audit Log'
  | 'Reports'
  | 'Platform Settings'

const navigation: { name: Section; label: string; shortLabel: string; group: string; icon: typeof LayoutDashboard }[] = [
  { name: 'Overview', label: 'Overview', shortLabel: 'Overview', group: 'Platform', icon: LayoutDashboard },
  { name: 'Projects & Tasks', label: 'Projects & Tasks', shortLabel: 'Work', group: 'Operations', icon: BriefcaseBusiness },
  { name: 'Hierarchy', label: 'Org Structure', shortLabel: 'Structure', group: 'Operations', icon: Network },
  { name: 'Invitations', label: 'Invites', shortLabel: 'Invites', group: 'Operations', icon: Mail },
  { name: 'Courses & Requests', label: 'Courses', shortLabel: 'Courses', group: 'Operations', icon: GraduationCap },
  { name: 'Audit Log', label: 'Activity Log', shortLabel: 'Activity', group: 'Governance', icon: ClipboardList },
  { name: 'Reports', label: 'Reports', shortLabel: 'Reports', group: 'Governance', icon: FileBarChart2 },
  { name: 'Platform Settings', label: 'Settings', shortLabel: 'Settings', group: 'Governance', icon: Settings2 },
]

const primaryMobileTabs: Section[] = ['Overview', 'Projects & Tasks', 'Courses & Requests', 'Audit Log']

export default function SuperadminDashboardPage() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking')
  const [section, setSection] = useState<Section>('Overview')
  const [drillPanel, setDrillPanel] = useState<'organizations' | 'people' | 'active_accounts' | 'access_reviews' | null>(null)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('All roles')
  const [orgFilter, setOrgFilter] = useState('All organizations')
  const [statusFilter, setStatusFilter] = useState('All statuses')
  const [orgStatusFilter, setOrgStatusFilter] = useState<'all' | 'active' | 'archived'>('all')
  const [inviteStatusFilter, setInviteStatusFilter] = useState<string>('all')
  const [auditScopeFilter, setAuditScopeFilter] = useState<'all' | 'platform' | 'organization'>('all')
  const [dialog, setDialog] = useState<'organization' | 'invite' | 'plan' | null>(null)
  const [decliningRequest, setDecliningRequest] = useState<CourseRequestRecord | null>(null)
  const [editingOrg, setEditingOrg] = useState<OrganizationRecord | null>(null)
  const [deletingOrg, setDeletingOrg] = useState<OrganizationRecord | null>(null)
  const [editingPerson, setEditingPerson] = useState<{
    id: string
    fullName: string
    role: 'admin' | 'manager' | 'employee'
    designation?: string
    organizationId?: string
    departmentId?: string
  } | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [format, setFormat] = useState<'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT'>('PDF')
  const [reportType, setReportType] = useState<'organizations' | 'users' | 'courses'>('organizations')

  const [overview, setOverview] = useState<OverviewResponse | null>(null)
  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([])
  const [people, setPeople] = useState<PlatformUserRecord[]>([])
  const [hierarchy, setHierarchy] = useState<PlatformHierarchyOrg[]>([])
  const [invitations, setInvitations] = useState<PlatformInvitationRecord[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([])
  const [settings, setSettings] = useState<PlatformSettings | null>(null)
  const [plans, setPlans] = useState<PlanRecord[]>([])
  const [courses, setCourses] = useState<CourseRecord[]>([])
  const [courseRequests, setCourseRequests] = useState<CourseRequestRecord[]>([])
  const [platformProjects, setPlatformProjects] = useState<PlatformProjectRecord[]>([])
  const [platformTasks, setPlatformTasks] = useState<PlatformTaskRecord[]>([])
  const [platformWorkMode, setPlatformWorkMode] = useState<'projects' | 'tasks'>('projects')
  const [platformWorkPage, setPlatformWorkPage] = useState(1)
  const [platformWorkTotalPages, setPlatformWorkTotalPages] = useState(1)
  const [platformWorkTotal, setPlatformWorkTotal] = useState(0)
  const [platformWorkLoading, setPlatformWorkLoading] = useState(false)
  const [platformWorkSearch, setPlatformWorkSearch] = useState('')
  const [platformWorkRevision, setPlatformWorkRevision] = useState(0)
  const [routeOrganizationIds, setRouteOrganizationIds] = useState<Record<string, string>>({})

  const noticeTimerRef = useRef<number | null>(null)

  function showNotice(msg: string) {
    setNotice(msg)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(''), 6000)
  }

  const loadOverviewData = useCallback(async () => {
    try {
      const [ov, orgs, ppl, invs] = await Promise.all([
        superadminService.overview(),
        superadminService.organizations('limit=100'),
        superadminService.people('limit=100'),
        superadminService.invitations('limit=100'),
      ])
      setOverview(ov)
      setOrganizations(orgs.items)
      setPeople(ppl.items)
      setInvitations(invs.items)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to load platform overview.')
    }
  }, [])

  const loadAll = useCallback(async (announce = false) => {
    setBusy(true)
    try {
      const [ov, orgs, ppl, hier, invs, logs, cfg, pl, crs, requests] = await Promise.all([
        superadminService.overview(),
        superadminService.organizations('limit=100'),
        superadminService.people('limit=100'),
        superadminService.hierarchy(),
        superadminService.invitations('limit=100'),
        superadminService.auditLogs('limit=100'),
        superadminService.settings(),
        superadminService.plans(),
        courseService.platformCatalog(),
        courseService.platformRequests(),
      ])
      setOverview(ov)
      setOrganizations(orgs.items)
      setPeople(ppl.items)
      setHierarchy(hier.organizations)
      setInvitations(invs.items)
      setAuditLogs(logs.items)
      setSettings(cfg)
      setPlans(pl.items)
      setCourses(crs.items)
      setCourseRequests(requests.items)
      if (announce) showNotice('Platform data synced.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to load platform data.')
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
        if (account.role !== 'superadmin') {
          setAccess('denied')
          return
        }
        setUser(account)
        setAccess('allowed')
        void loadOverviewData()
      })
      .catch(() => window.location.replace('/login'))
    return () => {
      current = false
    }
  }, [loadOverviewData])

  useEffect(() => {
    if (access !== 'allowed') return
    return subscribeToRealtime({
      onWorkspaceEvent: (event) => {
        if (section === 'Courses & Requests' && event === 'course_request:updated') {
          void courseService.platformRequests().then((result) => setCourseRequests(result.items)).catch(() => undefined)
        }
        if (section === 'Overview' && event === 'activity:new') void loadOverviewData()
        if (['org:updated', 'org:deleted', 'member:updated'].includes(event)) {
          void loadOverviewData()
          void superadminService.hierarchy().then((res) => setHierarchy(res.organizations)).catch(() => undefined)
          void courseService.platformRequests().then((res) => setCourseRequests(res.items)).catch(() => undefined)
        }
        if (event === 'course_request:updated') {
          void courseService.platformRequests().then((res) => setCourseRequests(res.items)).catch(() => undefined)
        }
        if (section === 'Projects & Tasks' && ['task:created', 'task:updated', 'project:updated', 'org:deleted'].includes(event)) {
          setPlatformWorkRevision((value) => value + 1)
        }
      },
    })
  }, [access, loadOverviewData, section])

  useEffect(() => {
    if (access !== 'allowed') return
    let current = true
    const load = async () => {
      try {
        if (section === 'Hierarchy' || section === 'Projects & Tasks') {
          const result = await superadminService.hierarchy()
          if (current) setHierarchy(result.organizations)
        }
        if (section === 'Audit Log') {
          const result = await superadminService.auditLogs('limit=100')
          if (current) setAuditLogs(result.items)
        } else if (section === 'Platform Settings') {
          const [cfg, result] = await Promise.all([superadminService.settings(), superadminService.plans()])
          if (current) { setSettings(cfg); setPlans(result.items) }
        } else if (section === 'Courses & Requests') {
          const [catalog, requests] = await Promise.all([courseService.platformCatalog(), courseService.platformRequests()])
          if (current) { setCourses(catalog.items); setCourseRequests(requests.items) }
        } else if (section === 'Invitations') {
          const result = await superadminService.invitations('limit=100')
          if (current) setInvitations(result.items)
        }
      } catch (cause) {
        if (current) showNotice(cause instanceof Error ? cause.message : 'Could not load this section.')
      }
    }
    void load()
    return () => { current = false }
  }, [access, section])

  useEffect(() => {
    if (access !== 'allowed' || section !== 'Courses & Requests') return
    const syncCourseRequests = () => {
      if (document.visibilityState !== 'visible') return
      void courseService.platformRequests().then((result) => setCourseRequests(result.items)).catch(() => undefined)
    }
    const timer = window.setInterval(syncCourseRequests, 20_000)
    return () => window.clearInterval(timer)
  }, [access, section])

  useEffect(() => {
    if (access !== 'allowed' || section !== 'Projects & Tasks') return
    let current = true
    const params = new URLSearchParams({ page: String(platformWorkPage), limit: '50' })
    if (platformWorkSearch) params.set('q', platformWorkSearch)
    void Promise.resolve().then(() => {
      if (current) setPlatformWorkLoading(true)
    })
    Promise.all([superadminService.workProjects(params.toString()), superadminService.workTasks(params.toString())])
      .then(([projectsResult, tasksResult]) => {
        if (!current) return
        setPlatformProjects(projectsResult.items)
        setPlatformTasks(tasksResult.items)
        const pageMeta = platformWorkMode === 'projects' ? projectsResult.pagination : tasksResult.pagination
        setPlatformWorkTotal(pageMeta.total)
        setPlatformWorkTotalPages(pageMeta.totalPages)
      })
      .catch((cause) => {
        if (current) showNotice(cause instanceof Error ? cause.message : 'Could not load platform work items.')
      })
      .finally(() => { if (current) setPlatformWorkLoading(false) })
    return () => { current = false }
  }, [access, section, platformWorkPage, platformWorkSearch, platformWorkMode, platformWorkRevision])

  const deferredQuery = useDeferredValue(query)

  const filteredPeople = useMemo(
    () =>
      people.filter((person) => {
        const matchesText =
          !deferredQuery ||
          [person.fullName, person.email, person.organizationName ?? '', person.designation ?? '']
            .join(' ')
            .toLowerCase()
            .includes(deferredQuery.toLowerCase())
        return (
          matchesText &&
          (roleFilter === 'All roles' || person.role === roleFilter.toLowerCase()) &&
          (orgFilter === 'All organizations' || person.organizationName === orgFilter) &&
          (statusFilter === 'All statuses' || person.accountStatus === statusFilter.toLowerCase())
        )
      }),
    [people, deferredQuery, roleFilter, orgFilter, statusFilter],
  )

  const filteredOrgs = useMemo(
    () =>
      organizations.filter((org) => {
        const matchesQuery = [org.name, org.slug, org.contactEmail ?? '']
          .join(' ')
          .toLowerCase()
          .includes(deferredQuery.toLowerCase())
        const matchesStatus = orgStatusFilter === 'all' || org.status === orgStatusFilter
        return matchesQuery && matchesStatus
      }),
    [organizations, deferredQuery, orgStatusFilter],
  )

  const filteredInvitations = useMemo(
    () =>
      invitations.filter(
        (inv) => inviteStatusFilter === 'all' || inv.status === inviteStatusFilter,
      ),
    [invitations, inviteStatusFilter],
  )

  const filteredLogs = useMemo(
    () =>
      auditLogs.filter((log) => auditScopeFilter === 'all' || log.scope === auditScopeFilter),
    [auditLogs, auditScopeFilter],
  )

  async function signOut() {
    try {
      await superadminService.logout()
    } finally {
      window.location.assign('/login')
    }
  }

  async function refreshSlices(slices: Array<'overview' | 'orgs' | 'people' | 'hierarchy' | 'invites' | 'logs' | 'plans' | 'courses' | 'courseRequests'>) {
    const tasks: Promise<void>[] = []
    if (slices.includes('overview')) tasks.push(superadminService.overview().then(setOverview))
    if (slices.includes('orgs')) tasks.push(superadminService.organizations('limit=100').then((r) => setOrganizations(r.items)))
    if (slices.includes('people')) tasks.push(superadminService.people('limit=100').then((r) => setPeople(r.items)))
    if (slices.includes('hierarchy')) tasks.push(superadminService.hierarchy().then((r) => setHierarchy(r.organizations)))
    if (slices.includes('invites')) tasks.push(superadminService.invitations('limit=100').then((r) => setInvitations(r.items)))
    if (slices.includes('logs')) tasks.push(superadminService.auditLogs('limit=100').then((r) => setAuditLogs(r.items)))
    if (slices.includes('plans')) tasks.push(superadminService.plans().then((r) => setPlans(r.items)))
    if (slices.includes('courses')) tasks.push(courseService.platformCatalog().then((r) => setCourses(r.items)))
    if (slices.includes('courseRequests')) tasks.push(courseService.platformRequests().then((r) => setCourseRequests(r.items)))
    try {
      await Promise.all(tasks)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not refresh platform data.')
    }
  }

  async function handleUpdateOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingOrg) return
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    if (!name) return
    setBusy(true)
    try {
      await superadminService.updateOrganization(editingOrg.id, { name })
      setEditingOrg(null)
      showNotice(`Updated organization "${name}".`)
      void refreshSlices(['overview', 'orgs', 'hierarchy', 'people', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update organization.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdatePerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingPerson) return
    const form = new FormData(event.currentTarget)
    const fullName = String(form.get('fullName') || '').trim()
    const organizationId = String(form.get('organizationId') || '').trim()
    const role = String(form.get('role') || editingPerson.role) as 'admin' | 'manager' | 'employee'
    const designation = String(form.get('designation') || '').trim()
    if (!fullName) return
    setBusy(true)
    try {
      await superadminService.updateUser(editingPerson.id, {
        fullName,
        organizationId: organizationId || null,
        ...(organizationId ? { role, designation } : {}),
      })
      setEditingPerson(null)
      showNotice(`Updated ${fullName}.`)
      void refreshSlices(['overview', 'orgs', 'hierarchy', 'people', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update user.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const adminEmail = String(form.get('adminEmail') || '').trim()
    const adminFirstName = String(form.get('adminFirstName') || '').trim()
    const adminLastName = String(form.get('adminLastName') || '').trim()
    if (!name) return

    setBusy(true)
    try {
      const result = await superadminService.createOrganization({
        name,
        ...(adminEmail ? { adminEmail } : {}),
        ...(adminFirstName ? { adminFirstName } : {}),
        ...(adminLastName ? { adminLastName } : {}),
      })
      setDialog(null)
      showNotice(
        result.adminInvitation
          ? `Organization "${result.organization.name}" created and Admin invitation prepared (${result.adminInvitation.deliveredVia}).`
          : `Organization "${result.organization.name}" created.`,
      )
      void refreshSlices(['overview', 'orgs', 'hierarchy', 'invites', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to create organization.')
    } finally {
      setBusy(false)
    }
  }

  async function handleInviteAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const organizationId = String(form.get('organizationId') || '')
    const email = String(form.get('email') || '').trim()
    const firstName = String(form.get('firstName') || '').trim()
    const lastName = String(form.get('lastName') || '').trim()
    const designation = String(form.get('designation') || '').trim()
    if (!organizationId || !email) return

    setBusy(true)
    try {
      const res = await superadminService.inviteAdmin(organizationId, {
        email,
        ...(firstName ? { firstName } : {}),
        ...(lastName ? { lastName } : {}),
        ...(designation ? { designation } : {}),
      })
      setDialog(null)
      showNotice(`Admin invitation created for ${res.invitation.email} (${res.invitation.deliveredVia}).`)
      void refreshSlices(['invites', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to send invitation.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreatePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      await superadminService.createPlan({
        code: String(form.get('code') || '').trim(),
        name: String(form.get('name') || '').trim(),
        maxUsers: Number(form.get('maxUsers') || 50),
        maxProjects: Number(form.get('maxProjects') || 25),
        maxStorageMb: Number(form.get('maxStorageMb') || 2048),
      })
      setDialog(null)
      showNotice('Plan created.')
      void refreshSlices(['plans', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to create plan.')
    } finally {
      setBusy(false)
    }
  }

  async function handleOrgToggleArchive(org: OrganizationRecord) {
    const isArchived = org.status === 'archived'
    if (!window.confirm(`${isArchived ? 'Reactivate' : 'Archive'} "${org.name}"?`)) return
    try {
      if (isArchived) await superadminService.reactivateOrganization(org.id)
      else await superadminService.archiveOrganization(org.id)
      showNotice(`Organization "${org.name}" ${isArchived ? 'reactivated' : 'archived'}.`)
      void refreshSlices(['overview', 'orgs', 'hierarchy', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to update organization.')
    }
  }

  async function handleDeleteOrganization() {
    if (!deletingOrg) return
    setBusy(true)
    try {
      const result = await superadminService.deleteOrganization(deletingOrg.id)
      const deletedName = deletingOrg.name
      setDeletingOrg(null)
      showNotice(
        `Deleted "${deletedName}". ${result.unassignedCount} member(s) unassigned with emails preserved.`,
      )
      void refreshSlices(['overview', 'orgs', 'people', 'hierarchy', 'invites', 'courseRequests', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not delete organization.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUserAccess(
    person: PlatformUserRecord,
    action: 'restrict' | 'unrestrict' | 'block' | 'unblock' | 'delete',
  ) {
    const confirmation = action === 'delete'
      ? `Permanently delete ${person.fullName} (${person.email})? Their account and sign-in will be removed. This cannot be undone.`
      : `Confirm ${action} for ${person.fullName} (${person.email})?`
    if (!window.confirm(confirmation)) return
    try {
      if (action === 'delete') {
        await superadminService.deletePerson(person.id)
      } else {
        await superadminService.changeAccess(person.id, action, 'Updated by superadmin')
      }
      showNotice(`Updated ${person.fullName}: ${action}.`)
      void refreshSlices(['overview', 'people', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to update access.')
    }
  }

  async function handleInvitationAction(
    inv: PlatformInvitationRecord,
    action: 'resend' | 'revoke',
  ) {
    if (!inv.organizationId) return
    try {
      if (action === 'resend') {
        const res = await superadminService.resendInvitation(inv.organizationId, inv.id)
        showNotice(`Invitation resent (${res.deliveredVia ?? 'ok'}).`)
      } else {
        await superadminService.revokeInvitation(inv.organizationId, inv.id)
        showNotice('Invitation revoked.')
      }
      void refreshSlices(['invites', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : `Failed to ${action} invitation.`)
    }
  }

  async function handleGenerateReport() {
    if (reportType === 'courses') return
    setBusy(true)
    try {
      const job = await superadminService.generateReport({ type: reportType, format })
      const url = resolveBackendDownloadUrl(job.downloadUrl)
      window.open(url, '_blank', 'noopener,noreferrer')
      showNotice(`${format} report generated (${job.fileName ?? 'ready'}).`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to generate report.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCourseExport(format: 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT', filters: CourseReportFilters) {
    setBusy(true)
    try {
      const job = await superadminService.generateReport({ type: 'courses', format, ...filters })
      window.open(resolveBackendDownloadUrl(job.downloadUrl), '_blank', 'noopener,noreferrer')
      showNotice(`${format} course report generated.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Course report failed.')
    } finally { setBusy(false) }
  }

  async function handlePlatformProjectStatus(id: string, status: PlatformProjectRecord['status']) {
    try {
      await superadminService.setProjectStatus(id, status)
      setPlatformProjects((items) => items.map((item) => item.id === id ? { ...item, status } : item))
      showNotice('Project status updated.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update project status.')
    }
  }

  async function handlePlatformTaskStatus(id: string, status: PlatformTaskRecord['status']) {
    const reason = status === 'cancelled' ? window.prompt('Reason for cancelling this task:')?.trim() : undefined
    if (status === 'cancelled' && !reason) return
    try {
      await superadminService.setTaskStatus(id, status, reason)
      setPlatformTasks((items) => items.map((item) => item.id === id ? { ...item, status } : item))
      showNotice('Task status updated.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update task status.')
    }
  }

  async function handlePlatformWorkAction(action: 'createProject' | 'editProject' | 'deleteProject' | 'createTask' | 'editTask' | 'deleteTask', record?: PlatformProjectRecord | PlatformTaskRecord) {
    try {
      if (action === 'createProject') {
        const org = window.prompt(`Organization ID to create the project in:\n${organizations.map((item) => `${item.name}: ${item.id}`).join('\n')}`)
        const name = org && window.prompt('Project name:')
        if (!org || !name?.trim()) return
        await superadminService.createWorkProject({ organizationId: org.trim(), name: name.trim() })
      } else if (action === 'createTask') {
        const project = record as PlatformProjectRecord
        const title = window.prompt(`New task for ${project.name}:`)
        if (!title?.trim()) return
        const directory = hierarchy.flatMap((org) => org.members.filter((member) => member.status === 'active').map((member) => `${org.organizationName}: ${member.fullName ?? member.email} (${member.role}) — ${member.membershipId}`)).join('\n')
        const assigneeMembershipId = window.prompt(`Assignee membership ID (leave blank to assign later):\n${directory}`)?.trim()
        await superadminService.createWorkTask({ organizationId: project.organizationId, projectId: project.id, title: title.trim(), ...(assigneeMembershipId ? { assigneeMembershipId } : {}) })
      } else if (action === 'editProject') {
        const project = record as PlatformProjectRecord
        const name = window.prompt('Project name:', project.name)
        if (!name?.trim()) return
        const directory = hierarchy.flatMap((org) => org.members.filter((member) => member.status === 'active' && ['admin', 'manager'].includes(member.role)).map((member) => `${org.organizationName}: ${member.fullName ?? member.email} (${member.role}) — ${member.membershipId}`)).join('\n')
        const managerMembershipId = window.prompt(`Project manager membership ID (leave blank to keep current):\n${directory}`)?.trim()
        await superadminService.editWorkProject(project.id, { name: name.trim(), ...(managerMembershipId ? { managerMembershipId } : {}) })
      } else if (action === 'editTask') {
        const task = record as PlatformTaskRecord
        const title = window.prompt('Task title:', task.title)
        if (!title?.trim()) return
        const directory = hierarchy.flatMap((org) => org.members.filter((member) => member.status === 'active').map((member) => `${org.organizationName}: ${member.fullName ?? member.email} (${member.role}) — ${member.membershipId}`)).join('\n')
        const assigneeMembershipId = window.prompt(`Assignee membership ID (blank clears assignment):\n${directory}`)
        await superadminService.editWorkTask(task.id, { title: title.trim(), assigneeMembershipId: assigneeMembershipId?.trim() || null })
      } else {
        const id = record!.id
        if (!window.confirm(`Delete this ${action === 'deleteProject' ? 'project and its work visibility' : 'task'}?`)) return
        if (action === 'deleteProject') await superadminService.deleteWorkProject(id)
        else await superadminService.deleteWorkTask(id)
      }
      showNotice('Work item saved.')
      setPlatformWorkRevision((value) => value + 1)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not save this work item.')
    }
  }

  async function handleSaveSettings(patch: Partial<PlatformSettings>) {
    try {
      const updated = await superadminService.updateSettings(patch)
      setSettings(updated)
      showNotice('Platform settings saved.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to update settings.')
    }
  }

  async function handleCoursePrice(courseId: string, priceAmount: number | null) {
    setBusy(true)
    try {
      if (priceAmount === null || !Number.isFinite(priceAmount)) {
        showNotice('Enter a course price before saving it.')
        return
      }
      const result = await courseService.updateCourse(courseId, { priceAmount })
      setCourses((current) => current.map((course) => course.id === courseId ? result.course : course))
      showNotice(`${result.course.name} price saved.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not save the course price.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const name = String(form.get('name') ?? '').trim()
    const description = String(form.get('description') ?? '').trim()
    const priceAmount = Number(form.get('priceAmount'))
    if (!name || !Number.isFinite(priceAmount) || priceAmount < 0) return
    setBusy(true)
    try {
      const result = await courseService.createCourse({ name, description, priceAmount })
      setCourses((current) => [...current, result.course].sort((a, b) => a.sortOrder - b.sortOrder))
      formElement.reset()
      showNotice(`${result.course.name} was added to the employee catalog.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not create the course.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCourseActive(course: CourseRecord) {
    setBusy(true)
    try {
      const result = await courseService.updateCourse(course.id, { isActive: !course.isActive })
      setCourses((current) => current.map((item) => item.id === course.id ? result.course : item))
      showNotice(`${course.name} ${result.course.isActive ? 'is visible' : 'was hidden'} in the employee catalog.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update course availability.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRouteCourseRequest(request: CourseRequestRecord) {
    const organizationId = routeOrganizationIds[request.id]
    if (!organizationId) return
    setBusy(true)
    try {
      await courseService.routeToOrganization(request.id, organizationId)
      showNotice(`Course request routed to ${organizations.find((organization) => organization.id === organizationId)?.name ?? 'organization'}.`)
      void refreshSlices(['courseRequests', 'people', 'hierarchy', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not route course request.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDeclineCourseRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!decliningRequest) return
    const request = decliningRequest
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    setBusy(true)
    try {
      const result = await courseService.declinePlatformRequest(request.id, reason || undefined)
      setCourseRequests((current) => current.map((item) => item.id === request.id ? result.request : item))
      setDecliningRequest(null)
      showNotice(`Course request from ${request.employee.fullName} declined.`)
      await refreshSlices(['courseRequests', 'logs'])
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not decline course request.')
    } finally {
      setBusy(false)
    }
  }

  if (access === 'checking') {
    return (
      <CommandCheckingScreen
        title="Initializing Platform Command"
        subtitle="Verifying Superadmin credentials…"
      />
    )
  }

  if (access === 'denied') {
    return (
      <CommandDeniedScreen
        title="Platform access required"
        description="This command center is available to the Superadmin account only."
      />
    )
  }

  const pendingInvitesCount = invitations.filter((i) => i.status === 'pending').length
  const navItems = navigation.map((item) => ({
    ...item,
    ...(item.name === 'Invitations' ? { badge: pendingInvitesCount } : {}),
    ...(item.name === 'Courses & Requests' ? { badge: courseRequests.filter((request) => !request.organization && request.status === 'pending_routing').length } : {}),
  }))

  return (
    <>
      <CommandShell
        brandTitle="Enterprise"
        brandSubtitle="Platform Command"
        brandIcon={Globe2}
        scopeBadge="Live Scope"
        scopeHint="Multi-tenant governance, identity & audit trail"
        scopeMeta={`${organizations.length} orgs`}
        navLabel="Superadmin navigation"
        navItems={navItems}
        primaryMobileTabs={primaryMobileTabs}
        activeSection={section}
        onSelectSection={(next) => {
          setSection(next)
          setQuery('')
        }}
        breadcrumbRoot="Platform Command"
        user={user}
        fallbackUserLabel="Superadmin"
        roleLabel="Superadmin"
        busy={busy}
        onRefresh={() => void loadAll(true)}
        primaryAction={section === 'Courses & Requests' ? undefined : {
          label: section === 'Organizations' ? 'New organization' : 'Invite Admin',
          mobileLabel: 'New',
          icon: Plus,
          onClick: () => setDialog(section === 'Organizations' ? 'organization' : 'invite'),
        }}
        notice={notice}
        onDismissNotice={() => setNotice('')}
        onSignOut={() => void signOut()}
        quickSheetActions={[
          {
            label: 'New Org',
            icon: Plus,
            primary: true,
            onClick: () => setDialog('organization'),
          },
          {
            label: 'Invite Admin',
            icon: UserPlus,
            onClick: () => setDialog('invite'),
          },
        ]}
      >
        {section === 'Overview' && (
          <OverviewView
            user={user}
            overview={overview}
            organizations={organizations}
            people={people}
            pendingInvitesCount={pendingInvitesCount}
            drillPanel={drillPanel}
            onToggleDrillPanel={(panel) => {
              if (panel === 'active_accounts') {
                setStatusFilter('Active')
              } else if (panel === 'access_reviews') {
                setStatusFilter('Restricted')
              } else if (panel === 'people') {
                setStatusFilter('All statuses')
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
                        {drillPanel === 'organizations' && 'Organizations'}
                        {drillPanel === 'people' && 'People & Access Directory'}
                        {drillPanel === 'active_accounts' && 'Active Accounts'}
                        {drillPanel === 'access_reviews' && 'Access Reviews'}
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
                  {drillPanel === 'organizations' && (
                    <OrganizationsView
                      search={query}
                      setSearch={setQuery}
                      statusFilter={orgStatusFilter}
                      setStatusFilter={setOrgStatusFilter}
                      list={filteredOrgs}
                      onEditOrg={setEditingOrg}
                      onToggleArchive={handleOrgToggleArchive}
                      onDeleteOrg={setDeletingOrg}
                      onNewOrg={() => setDialog('organization')}
                    />
                  )}
                  {(drillPanel === 'people' || drillPanel === 'active_accounts' || drillPanel === 'access_reviews') && (
                    <PeopleView
                      search={query}
                      setSearch={setQuery}
                      role={roleFilter}
                      setRole={setRoleFilter}
                      org={orgFilter}
                      setOrg={setOrgFilter}
                      status={statusFilter}
                      setStatus={setStatusFilter}
                      organizations={organizations}
                      list={filteredPeople}
                      onEditPerson={(p) =>
                        setEditingPerson({
                          id: p.id,
                          fullName: p.fullName,
                          role: p.role,
                          designation: p.designation,
                          organizationId: p.organizationId,
                        })
                      }
                      onAction={handleUserAccess}
                    />
                  )}
                </div>
              ) : null
            }
            go={(next) => {
              setSection(next)
              setQuery('')
            }}
            onOpenDialog={setDialog}
          />
        )}
        {section === 'Organizations' && (
          <OrganizationsView
            search={query}
            setSearch={setQuery}
            statusFilter={orgStatusFilter}
            setStatusFilter={setOrgStatusFilter}
            list={filteredOrgs}
            onEditOrg={setEditingOrg}
            onToggleArchive={handleOrgToggleArchive}
            onDeleteOrg={setDeletingOrg}
            onNewOrg={() => setDialog('organization')}
          />
        )}
        {section === 'People & Access' && (
          <PeopleView
            search={query}
            setSearch={setQuery}
            role={roleFilter}
            setRole={setRoleFilter}
            org={orgFilter}
            setOrg={setOrgFilter}
            status={statusFilter}
            setStatus={setStatusFilter}
            organizations={organizations}
            list={filteredPeople}
            onEditPerson={(p) =>
              setEditingPerson({
                id: p.id,
                fullName: p.fullName,
                role: p.role,
                designation: p.designation,
                organizationId: p.organizationId,
              })
            }
            onAction={handleUserAccess}
          />
        )}
        {section === 'Projects & Tasks' && (
          <PlatformWorkView
            mode={platformWorkMode}
            onMode={(mode) => { setPlatformWorkMode(mode); setPlatformWorkPage(1) }}
            projects={platformProjects}
            tasks={platformTasks}
            page={platformWorkPage}
            totalPages={platformWorkTotalPages}
            total={platformWorkTotal}
            loading={platformWorkLoading}
            onPage={setPlatformWorkPage}
            onSearch={(value) => { setPlatformWorkSearch(value); setPlatformWorkPage(1) }}
            onProjectStatus={(id, status) => void handlePlatformProjectStatus(id, status)}
            onTaskStatus={(id, status) => void handlePlatformTaskStatus(id, status)}
            onWorkAction={(action, record) => void handlePlatformWorkAction(action, record)}
          />
        )}
        {section === 'Hierarchy' && (
          <HierarchyView
            hierarchy={hierarchy}
            onEditMember={(orgId, member) => {
              if (!member.userId) return
              setEditingPerson({
                id: member.userId,
                fullName: member.fullName || '',
                role: member.role,
                designation: member.designation,
                organizationId: orgId,
                departmentId: member.departmentId,
              })
            }}
          />
        )}
        {section === 'Invitations' && (
          <InvitationsView
            list={filteredInvitations}
            statusFilter={inviteStatusFilter}
            setStatusFilter={setInviteStatusFilter}
            onAction={handleInvitationAction}
            onInviteAdmin={() => setDialog('invite')}
          />
        )}
        {section === 'Audit Log' && (
          <AuditLogView
            logs={filteredLogs}
            scopeFilter={auditScopeFilter}
            setScopeFilter={setAuditScopeFilter}
          />
        )}
        {section === 'Reports' && (
          <ReportsView
            reportType={reportType}
            setReportType={setReportType}
            format={format}
            setFormat={setFormat}
            busy={busy}
            onGenerate={handleGenerateReport}
            courseRequests={courseRequests}
            onCourseExport={handleCourseExport}
          />
        )}
        {section === 'Platform Settings' && (
          <SettingsView
            settings={settings}
            plans={plans}
            onSave={handleSaveSettings}
            onCreatePlan={() => setDialog('plan')}
          />
        )}
        {section === 'Courses & Requests' && (
          <div className="space-y-5">
          <CoursesAndRequestsView
            courses={courses}
            requests={courseRequests}
            organizations={organizations.filter((organization) => organization.status === 'active')}
            selectedOrganizations={routeOrganizationIds}
            busy={busy}
            onSelectOrganization={(requestId, organizationId) => setRouteOrganizationIds((current) => ({ ...current, [requestId]: organizationId }))}
            onRoute={handleRouteCourseRequest}
            onDecline={setDecliningRequest}
            onSavePrice={handleCoursePrice}
            onCreateCourse={handleCreateCourse}
            onToggleActive={handleCourseActive}
          />
          <CourseApprovalHistory requests={courseRequests} />
          </div>
        )}
      </CommandShell>

      {decliningRequest && (
        <CommandModal
          eyebrow="Course Request Decision"
          title={`Decline ${decliningRequest.course?.name ?? 'Course Request'}`}
          titleId="superadmin-decline-course-title"
          subtitle={`${decliningRequest.employee.fullName} · ${decliningRequest.employee.email}`}
          onClose={() => setDecliningRequest(null)}
        >
          <form onSubmit={(e) => void handleDeclineCourseRequest(e)} className="mt-4 space-y-4">
            <label className="block text-[11px] font-semibold text-text">
              Reason (optional, visible to the employee)
              <textarea
                name="reason"
                rows={3}
                maxLength={500}
                placeholder="e.g. No open seat for this course cycle — please select another track."
                className="sr-input mt-1.5 block w-full rounded-xl border border-border p-3 text-xs"
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setDecliningRequest(null)}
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
        <CommandModalForm
          kind={dialog}
          organizations={organizations}
          busy={busy}
          close={() => setDialog(null)}
          onCreateOrg={handleCreateOrganization}
          onInviteAdmin={handleInviteAdmin}
          onCreatePlan={handleCreatePlan}
        />
      )}

      {editingOrg && (
        <CommandModal
          eyebrow="Organization Settings"
          title={`Edit ${editingOrg.name}`}
          titleId="edit-org-title"
          onClose={() => setEditingOrg(null)}
        >
          <form onSubmit={(e) => void handleUpdateOrganization(e)} className="mt-5 space-y-4">
            <ModalField
              label="Organization name"
              name="name"
              defaultValue={editingOrg.name}
              placeholder="Organization name"
              required
            />
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setEditingOrg(null)}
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

      {editingPerson && (
        <CommandModal
          eyebrow="User & Membership"
          title={`Edit ${editingPerson.fullName || 'Member'}`}
          titleId="edit-person-title"
          onClose={() => setEditingPerson(null)}
        >
          <form onSubmit={(e) => void handleUpdatePerson(e)} className="mt-5 space-y-4">
            <ModalField
              label="Full name"
              name="fullName"
              defaultValue={editingPerson.fullName}
              placeholder="e.g. Aarav Mehta"
              required
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-[11px] font-semibold text-text">
                Organization
                <select
                  name="organizationId"
                  defaultValue={editingPerson.organizationId ?? ''}
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs text-text"
                >
                  <option value="">Unassigned</option>
                  {organizations
                    .filter((o) => o.status !== 'archived' || o.id === editingPerson.organizationId)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block text-[11px] font-semibold text-text">
                Role
                <select
                  name="role"
                  defaultValue={editingPerson.role}
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs text-text"
                >
                  <option value="admin">Admin</option>
                  <option value="manager">Manager</option>
                  <option value="employee">Employee</option>
                </select>
              </label>
            </div>
            <ModalField
              label="Designation"
              name="designation"
              defaultValue={editingPerson.designation ?? ''}
              placeholder="e.g. Engineering Manager"
            />
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setEditingPerson(null)}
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

      {deletingOrg && (
        <CommandModal
          eyebrow="Destructive Action"
          title={`Delete ${deletingOrg.name}`}
          titleId="delete-org-modal-title"
          onClose={() => setDeletingOrg(null)}
        >
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-text">
              Deleting <b>{deletingOrg.name}</b> will permanently remove the organization and its projects,
              tasks, departments, teams, invitations, and organization audit logs.
            </p>
            <p className="rounded-xl border border-amber-200 bg-[#fdf8ed] px-3.5 py-2.5 text-xs text-[#7a5a1e]">
              All assigned Admins, Managers, and Employees will be moved to <b>Unassigned</b>. Their user
              accounts and email addresses remain preserved so no one can re-register with their emails.
            </p>
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setDeletingOrg(null)}
                className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteOrganization()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                <Trash2 className="size-3.5" />
                {busy ? 'Deleting…' : 'Delete organization'}
              </button>
            </div>
          </div>
        </CommandModal>
      )}
    </>
  )
}

function OverviewView({
  user,
  overview,
  organizations,
  people,
  pendingInvitesCount,
  drillPanel,
  onToggleDrillPanel,
  drillContent,
  go,
  onOpenDialog,
}: {
  user: AuthUser | null
  overview: OverviewResponse | null
  organizations: OrganizationRecord[]
  people: PlatformUserRecord[]
  pendingInvitesCount: number
  drillPanel: 'organizations' | 'people' | 'active_accounts' | 'access_reviews' | null
  onToggleDrillPanel: (panel: 'organizations' | 'people' | 'active_accounts' | 'access_reviews') => void
  drillContent: ReactNode
  go: (s: Section) => void
  onOpenDialog: (kind: 'organization' | 'invite' | 'plan') => void
}) {
  const adminCount = people.filter((p) => p.role === 'admin').length
  const managerCount = people.filter((p) => p.role === 'manager').length
  const employeeCount = people.filter((p) => p.role === 'employee').length

  return (
    <div className="space-y-6">
      {/* Compact Editorial Masthead */}
      <section className="sr-hero-banner pb-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <span className="font-mono-meta inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              <MeridianMark className="size-3" />
              Platform Governance
            </span>
            <h2 className="font-display mt-2 text-2xl font-medium tracking-tight text-text sm:text-[1.85rem]">
              Welcome back, {user?.fullName?.split(' ')[0] || 'Superadmin'}
            </h2>
            <p className="mt-1.5 max-w-xl text-xs leading-5 text-muted">
              Monitoring{' '}
              <b className="font-semibold text-text">{overview?.organizations ?? 0} workspaces</b>,{' '}
              <b className="font-semibold text-text">{overview?.people ?? 0} people</b>, and{' '}
              <b className="font-semibold text-text">{pendingInvitesCount} pending invitations</b> across the platform.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onOpenDialog('organization')}
              className="sr-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs"
            >
              <Plus className="size-3.5" />
              Create organization
            </button>
            <button
              onClick={() => onOpenDialog('invite')}
              className="sr-btn-glass inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium"
            >
              <UserPlus className="size-3.5 text-primary" />
              Invite Admin
            </button>
            <button
              onClick={() => go('Reports')}
              className="sr-btn-glass inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium"
            >
              <FileBarChart2 className="size-3.5 text-muted" />
              Reports
            </button>
          </div>
        </div>
      </section>

      {/* 4 Bento KPI Cards */}
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <CommandMetricCard
          label="Organizations"
          value={overview?.organizations ?? 0}
          hint="Active platform tenants"
          icon={Building2}
          accentClass="bg-primary-soft text-primary ring-teal-400/30"
          barClass="bg-[#0284c7]"
          onClick={() => onToggleDrillPanel('organizations')}
          actionLabel={drillPanel === 'organizations' ? 'Hide orgs' : 'View orgs'}
        />
        <CommandMetricCard
          label="Total People"
          value={overview?.people ?? 0}
          hint="Registered non-superadmin users"
          icon={Users}
          accentClass="bg-bg text-text ring-indigo-400/30"
          barClass="bg-indigo-600"
          onClick={() => onToggleDrillPanel('people')}
          actionLabel={drillPanel === 'people' ? 'Hide directory' : 'View directory'}
        />
        <CommandMetricCard
          label="Active Accounts"
          value={overview?.activeAccounts ?? 0}
          hint="Verified & unrestricted"
          icon={ShieldCheck}
          accentClass="bg-[#e6f1eb] text-[#24593d] ring-emerald-400/30"
          barClass="bg-emerald-600"
          progressPercent={overview?.people ? Math.round(((overview.activeAccounts ?? 0) / overview.people) * 100) : undefined}
          onClick={() => onToggleDrillPanel('active_accounts')}
          actionLabel={drillPanel === 'active_accounts' ? 'Hide accounts' : 'View accounts'}
        />
        <CommandMetricCard
          label="Access Reviews"
          value={overview?.restrictedAccounts ?? 0}
          hint="Restricted, blocked or suspended"
          icon={Activity}
          accentClass="bg-[#f5eaea] text-[#7a2e2e] ring-rose-400/30"
          barClass="bg-rose-500"
          onClick={() => onToggleDrillPanel('access_reviews')}
          actionLabel={drillPanel === 'access_reviews' ? 'Hide reviews' : 'Review access'}
        />
      </div>

      {drillContent}

      {/* 8/4 Column Chart Split */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <CommandCard
            title="Organization Workforce Growth"
            subtitle="Headcount across active organizations"
            padded
          >
            <GlassAreaChart
              data={organizations.slice(0, 6).map((o) => ({
                label: o.name.slice(0, 12),
                value: o.adminCount + o.managerCount + o.employeeCount,
              }))}
            />
          </CommandCard>
        </div>

        <div className="lg:col-span-4">
          <CommandCard
            title="Workforce Mix"
            subtitle="Role distribution across tenants"
            action={
              <button
                onClick={() => go('People & Access')}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
              >
                People <ArrowUpRight className="size-3.5" />
              </button>
            }
            padded
          >
            <GlassDonutChart
              centerValue={people.length}
              centerLabel="accounts"
              segments={[
                { label: 'Admins', value: adminCount, color: '#1e3a8a' },
                { label: 'Managers', value: managerCount, color: '#0d9488' },
                { label: 'Employees', value: employeeCount, color: '#38bdf8' },
              ]}
            />
          </CommandCard>
        </div>
      </div>

      {/* Tenant Workspaces + Recent Audit List */}
      <div className="grid gap-5 xl:grid-cols-[1.25fr_0.95fr]">
        <CommandCard
          title="Tenant Workspaces"
          subtitle="Recent organizations & role distribution"
          action={
            <button
              onClick={() => go('Organizations')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
            >
              View all <ArrowUpRight className="size-3.5" />
            </button>
          }
        >
          <div className="space-y-3 p-4 sm:p-5">
            {organizations.slice(0, 5).map((org) => {
              const total = Math.max(1, org.adminCount + org.managerCount + org.employeeCount)
              const aW = Math.round((org.adminCount / total) * 100)
              const mW = Math.round((org.managerCount / total) * 100)
              return (
                <div
                  key={org.id}
                  className="rounded-xl border border-border bg-surface p-3.5 transition hover:border-primary/40"
                >
                  <div className="flex items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                      <Building2 className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <b className="truncate text-xs font-semibold text-text">{org.name}</b>
                        <span className="hidden text-[11px] text-muted sm:inline">/{org.slug}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted tabular-nums">
                        {org.adminCount} admin · {org.managerCount} manager · {org.employeeCount} employee
                      </p>
                    </div>
                    <CommandStatusPill value={org.status} />
                  </div>
                  <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-bg">
                    <div className="bg-[#1e3a8a]" style={{ width: `${aW}%` }} />
                    <div className="bg-[#0d9488]" style={{ width: `${mW}%` }} />
                    <div
                      className="bg-[#38bdf8]"
                      style={{ width: `${Math.max(0, 100 - aW - mW)}%` }}
                    />
                  </div>
                </div>
              )
            })}
            {organizations.length === 0 && <CommandEmptyBlock text="No organizations created yet." />}
          </div>
        </CommandCard>

        <CommandCard
          title="Platform Activity Feed"
          subtitle="Latest cross-tenant events"
          action={
            <button
              onClick={() => go('Audit Log')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
            >
              Audit log <ArrowUpRight className="size-3.5" />
            </button>
          }
          padded
        >
          <GlassActivityTimeline
            items={(overview?.activity ?? []).slice(0, 6).map((ev) => ({
              id: ev.id,
              title: ev.summary,
              subtitle: `${ev.action} · by ${ev.actor}`,
              timestamp: ev.occurredAt,
            }))}
            emptyText="No platform activity yet."
          />
        </CommandCard>
      </div>
    </div>
  )
}

function OrganizationsView({
  search,
  setSearch,
  statusFilter,
  setStatusFilter,
  list,
  onEditOrg,
  onToggleArchive,
  onDeleteOrg,
  onNewOrg,
}: {
  search: string
  setSearch: (s: string) => void
  statusFilter: 'all' | 'active' | 'archived'
  setStatusFilter: (v: 'all' | 'active' | 'archived') => void
  list: OrganizationRecord[]
  onEditOrg: (org: OrganizationRecord) => void
  onToggleArchive: (org: OrganizationRecord) => void
  onDeleteOrg: (org: OrganizationRecord) => void
  onNewOrg: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput value={search} set={setSearch} placeholder="Search organizations by name, slug, email…" />
        <div className="flex items-center gap-1 rounded-xl border border-border bg-surface p-1">
          {(['all', 'active', 'archived'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setStatusFilter(tab)}
              className={
                'rounded-lg px-3 py-1.5 text-[11px] font-semibold capitalize transition ' +
                (statusFilter === tab
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-text hover:bg-bg')
              }
            >
              {tab}
            </button>
          ))}
        </div>
        <button
          onClick={onNewOrg}
          className="sr-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
        >
          <Plus className="size-3.5" />
          New organization
        </button>
      </div>

      <CommandCard title="Organizations Directory" subtitle={`${list.length} matching organizations`}>
        <div className="divide-y divide-border md:hidden">
          {list.map((o) => (
            <div key={o.id} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <b className="block truncate text-sm text-text">{o.name}</b>
                  <small className="text-[11px] text-muted">/{o.slug}</small>
                </div>
                <CommandStatusPill value={o.status} />
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface p-2.5 text-center text-[10px]">
                <div>
                  <b className="block text-xs text-text">{o.adminCount}</b>
                  <span className="text-muted">Admins</span>
                </div>
                <div>
                  <b className="block text-xs text-text">{o.managerCount}</b>
                  <span className="text-muted">Managers</span>
                </div>
                <div>
                  <b className="block text-xs text-text">{o.employeeCount}</b>
                  <span className="text-muted">Employees</span>
                </div>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[10px] text-muted">
                  Updated {new Date(o.updatedAt).toLocaleDateString()}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onEditOrg(o)}
                    className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-primary"
                  >
                    <Pencil className="size-3" /> Edit
                  </button>
                  <button
                    onClick={() => onToggleArchive(o)}
                    className="sr-btn-glass rounded-lg px-3 py-1.5 text-[11px] font-semibold text-text"
                  >
                    {o.status === 'archived' ? 'Reactivate' : 'Archive'}
                  </button>
                  <button
                    onClick={() => onDeleteOrg(o)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-[#f5eaea] px-2.5 py-1.5 text-[11px] font-semibold text-[#7a2e2e]"
                  >
                    <Trash2 className="size-3" /> Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
          {!list.length && <CommandEmptyBlock text="No organizations found." />}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
              <tr>
                {['Organization', 'Admins', 'Managers', 'Employees', 'Status', 'Updated', 'Actions'].map(
                  (x) => (
                    <th key={x} className="px-5 py-3.5 font-semibold">
                      {x}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} className="sr-table-row border-b border-border last:border-0">
                  <td className="px-5 py-4">
                    <b className="text-text">{o.name}</b>
                    <small className="ml-2 text-muted">/{o.slug}</small>
                  </td>
                  <td className="px-5 py-4 tabular-nums">{o.adminCount}</td>
                  <td className="px-5 py-4 tabular-nums">{o.managerCount}</td>
                  <td className="px-5 py-4 tabular-nums">{o.employeeCount}</td>
                  <td className="px-5 py-4">
                    <CommandStatusPill value={o.status} />
                  </td>
                  <td className="px-5 py-4 text-muted">
                    {new Date(o.updatedAt).toLocaleDateString()}
                  </td>
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onEditOrg(o)}
                        className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-primary"
                      >
                        <Pencil className="size-3" /> Edit
                      </button>
                      <button
                        onClick={() => onToggleArchive(o)}
                        className="sr-btn-glass rounded-lg px-3 py-1.5 text-[11px] font-semibold text-text"
                      >
                        {o.status === 'archived' ? 'Reactivate' : 'Archive'}
                      </button>
                      <button
                        onClick={() => onDeleteOrg(o)}
                        title="Delete organization"
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-[#f5eaea] px-2.5 py-1.5 text-[11px] font-semibold text-[#7a2e2e] transition hover:bg-rose-100"
                      >
                        <Trash2 className="size-3" /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <CommandEmptyBlock text="No organizations found." />}
        </div>
      </CommandCard>
    </div>
  )
}

function PeopleView({
  search,
  setSearch,
  role,
  setRole,
  org,
  setOrg,
  status,
  setStatus,
  organizations,
  list,
  onEditPerson,
  onAction,
}: {
  search: string
  setSearch: (s: string) => void
  role: string
  setRole: (s: string) => void
  org: string
  setOrg: (s: string) => void
  status: string
  setStatus: (s: string) => void
  organizations: OrganizationRecord[]
  list: PlatformUserRecord[]
  onEditPerson: (person: PlatformUserRecord) => void
  onAction: (
    person: PlatformUserRecord,
    action: 'restrict' | 'unrestrict' | 'block' | 'unblock' | 'delete',
  ) => void
}) {
  const [inspectPerson, setInspectPerson] = useState<ProfileInspectTarget | null>(null)

  return (
    <div className="space-y-4">
      <UserProfilePreviewModal person={inspectPerson} onClose={() => setInspectPerson(null)} />
      <div className="flex flex-col gap-3">
        <SearchInput value={search} set={setSearch} placeholder="Search name, email, organization, designation…" />
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
          <select
            aria-label="Filter by role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="sr-input h-10 rounded-xl border border-border px-3 text-xs shadow-xs"
          >
            <option>All roles</option>
            <option>Admin</option>
            <option>Manager</option>
            <option>Employee</option>
          </select>
          <select
            aria-label="Filter by organization"
            value={org}
            onChange={(e) => setOrg(e.target.value)}
            className="sr-input h-10 rounded-xl border border-border px-3 text-xs shadow-xs"
          >
            <option>All organizations</option>
            {organizations.map((o) => (
              <option key={o.id}>{o.name}</option>
            ))}
          </select>
          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="sr-input h-10 rounded-xl border border-border px-3 text-xs shadow-xs"
          >
            <option>All statuses</option>
            <option>Active</option>
            <option>Restricted</option>
            <option>Blocked</option>
          </select>
        </div>
      </div>

      <CommandCard title="People & Access Control" subtitle={`${list.length} matching accounts`}>
        <div className="divide-y divide-border md:hidden">
          {list.map((p) => (
            <div key={p.id} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <CommandAvatar
                    name={p.fullName}
                    avatarUrl={p.avatarUrl}
                    onClick={() =>
                      setInspectPerson({
                        fullName: p.fullName,
                        email: p.email,
                        phone: p.phone,
                        designation: p.designation,
                        role: p.role,
                        avatarUrl: p.avatarUrl,
                      })
                    }
                  />
                  <div className="min-w-0">
                    <b className="block truncate text-sm text-text">{p.fullName}</b>
                    <small className="block truncate text-[11px] text-muted">{p.email}</small>
                  </div>
                </div>
                <CommandStatusPill value={p.accountStatus} />
              </div>
              <div className="flex flex-wrap gap-2 text-[10px]">
                <span className="rounded-full bg-bg px-2.5 py-1 font-semibold capitalize text-text ring-1 ring-purple-200/70">
                  {p.role}
                </span>
                <span className="rounded-full bg-bg px-2.5 py-1 text-text">
                  {p.organizationName ?? 'Unassigned'}
                </span>
                {p.designation && (
                  <span className="rounded-full bg-bg px-2.5 py-1 text-text">
                    {p.designation}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() => onEditPerson(p)}
                  className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-primary"
                >
                  <Pencil className="size-3" /> Edit
                </button>
                <button
                  onClick={() =>
                    onAction(p, p.accountStatus === 'restricted' ? 'unrestrict' : 'restrict')
                  }
                  className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-text"
                >
                  {p.accountStatus === 'restricted' ? (
                    <>
                      <CheckCircle2 className="size-3.5 text-[#24593d]" /> Unrestrict
                    </>
                  ) : (
                    <>
                      <Ban className="size-3.5 text-[#7a5a1e]" /> Restrict
                    </>
                  )}
                </button>
                <button
                  onClick={() => onAction(p, p.accountStatus === 'blocked' ? 'unblock' : 'block')}
                  className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-text"
                >
                  <ShieldCheck className="size-3.5 text-primary" />
                  {p.accountStatus === 'blocked' ? 'Unblock' : 'Block'}
                </button>
                <button
                  onClick={() => onAction(p, 'delete')}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-[#f5eaea] px-2.5 py-1.5 text-[11px] font-medium text-[#7a2e2e]"
                >
                  <Trash2 className="size-3.5" /> Delete
                </button>
              </div>
            </div>
          ))}
          {!list.length && <CommandEmptyBlock text="No people match these filters." />}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
              <tr>
                {['Person', 'Role', 'Organization', 'Designation', 'Status', 'Actions'].map((x) => (
                  <th key={x} className="px-5 py-3.5 font-semibold">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} className="sr-table-row border-b border-border last:border-0">
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <CommandAvatar
                        name={p.fullName}
                        avatarUrl={p.avatarUrl}
                        onClick={() =>
                          setInspectPerson({
                            fullName: p.fullName,
                            email: p.email,
                            phone: p.phone,
                            designation: p.designation,
                            role: p.role,
                            avatarUrl: p.avatarUrl,
                          })
                        }
                      />
                      <div>
                        <b className="block text-text">{p.fullName}</b>
                        <small className="text-muted">{p.email}</small>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 capitalize">{p.role}</td>
                  <td className="px-5 py-3.5">{p.organizationName ?? 'Unassigned'}</td>
                  <td className="px-5 py-3.5 text-muted">{p.designation ?? '—'}</td>
                  <td className="px-5 py-3.5">
                    <CommandStatusPill value={p.accountStatus} />
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex gap-1.5">
                      <button
                        title="Edit user details"
                        onClick={() => onEditPerson(p)}
                        className="rounded-lg p-1.5 text-primary transition hover:bg-primary-soft"
                      >
                        <Pencil className="size-4" />
                      </button>
                      <button
                        title={p.accountStatus === 'restricted' ? 'Unrestrict' : 'Restrict'}
                        onClick={() =>
                          onAction(p, p.accountStatus === 'restricted' ? 'unrestrict' : 'restrict')
                        }
                        className="rounded-lg p-1.5 text-[#7a5a1e] transition hover:bg-[#f4efe3]"
                      >
                        {p.accountStatus === 'restricted' ? (
                          <CheckCircle2 className="size-4 text-[#24593d]" />
                        ) : (
                          <Ban className="size-4" />
                        )}
                      </button>
                      <button
                        title={p.accountStatus === 'blocked' ? 'Unblock' : 'Block'}
                        onClick={() =>
                          onAction(p, p.accountStatus === 'blocked' ? 'unblock' : 'block')
                        }
                        className="rounded-lg p-1.5 text-primary transition hover:bg-primary-soft"
                      >
                        <ShieldCheck className="size-4" />
                      </button>
                      <button
                        title="Permanently delete account"
                        onClick={() => onAction(p, 'delete')}
                        className="rounded-lg p-1.5 text-rose-600 transition hover:bg-[#f5eaea]"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <CommandEmptyBlock text="No people match these filters." />}
        </div>
      </CommandCard>
    </div>
  )
}

function HierarchyView({
  hierarchy,
  onEditMember,
}: {
  hierarchy: PlatformHierarchyOrg[]
  onEditMember: (organizationId: string, member: PlatformHierarchyOrg['members'][number]) => void
}) {
  const [selectedOrgId, setSelectedOrgId] = useState<string | null | undefined>(undefined)
  const openOrgId = selectedOrgId === undefined ? (hierarchy[0]?.organizationId ?? null) : selectedOrgId
  const setOpenOrgId = (next: string | null) => setSelectedOrgId(next)

  return (
    <div className="grid gap-5 xl:grid-cols-[1.25fr_0.75fr]">
      <CommandCard title="Organization Hierarchy" subtitle="Interactive tenant membership tree">
        <div className="space-y-3 p-4 sm:p-5">
          {hierarchy.map((org) => {
            const isOpen = openOrgId === org.organizationId
            return (
              <div
                key={org.organizationId}
                className="overflow-hidden rounded-2xl border border-border bg-surface"
              >
                <button
                  type="button"
                  onClick={() => setOpenOrgId(isOpen ? null : org.organizationId)}
                  className="flex w-full items-center gap-3 p-4 text-left transition hover:bg-surface/70"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                    <Building2 className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-xs text-text">{org.organizationName}</b>
                    <small className="text-[10px] text-muted">
                      {org.members.length} active/assigned members
                    </small>
                  </span>
                  <ChevronDown
                    className={
                      'size-4 text-muted transition-transform duration-200 ' +
                      (isOpen ? 'rotate-180 text-primary' : '')
                    }
                  />
                </button>
                {isOpen && (
                  <div className="sr-enter overflow-hidden border-t border-border">
                    <div className="ml-3 border-l-2 border-border py-2 pl-3 pr-2 sm:ml-6 sm:pl-4 sm:pr-3">
                      {org.members.length === 0 ? (
                        <p className="py-2 text-xs text-muted">No members assigned yet.</p>
                      ) : (
                        org.members.map((m) => (
                          <div
                            key={m.membershipId}
                            className="my-1.5 flex flex-wrap items-center gap-2.5 rounded-xl px-2 py-2 transition hover:bg-surface sm:flex-nowrap sm:gap-3 sm:px-2.5"
                          >
                            <CommandAvatar
                              name={m.fullName || m.email || 'U'}
                              avatarUrl={m.avatarUrl}
                            />
                            <div className="min-w-0 flex-1">
                              <b className="block truncate text-xs text-text">
                                {m.fullName || m.email}
                              </b>
                              <small className="block truncate text-[10px] capitalize text-muted">
                                {m.role}
                                {m.designation ? ` · ${m.designation}` : ''}
                                {m.departmentName ? ` · ${m.departmentName}` : ''}
                              </small>
                            </div>
                            {m.userId && (
                              <button
                                type="button"
                                title="Edit member"
                                onClick={() => onEditMember(org.organizationId, m)}
                                className="rounded-lg p-1.5 text-primary transition hover:bg-primary-soft"
                              >
                                <Pencil className="size-3.5" />
                              </button>
                            )}
                            <CommandStatusPill value={m.status} />
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
          {hierarchy.length === 0 && <CommandEmptyBlock text="No active organizations." />}
        </div>
      </CommandCard>

      <CommandCard title="RBAC Boundaries" subtitle="Server-enforced isolation layers">
        <div className="space-y-2.5 p-4 sm:p-5">
          {[
            ['Superadmin', 'Platform-wide governance with mandatory audit logging', 'bg-bg text-text'],
            ['Organization Admin', 'Scoped strictly to their own organization tenant', 'bg-primary-soft text-primary'],
            ['Manager', 'Assigned projects & direct-report employees only', 'bg-[#e6f1eb] text-[#24593d]'],
            ['Employee', 'Personal profile & directly assigned tasks only', 'bg-[#f4efe3] text-[#7a5a1e]'],
          ].map(([roleTitle, desc, tone]) => (
            <div
              key={roleTitle}
              className="flex items-start gap-3 rounded-2xl border border-border bg-surface p-3.5"
            >
              <span className={`grid size-8 shrink-0 place-items-center rounded-xl ${tone}`}>
                <Lock className="size-3.5" />
              </span>
              <div>
                <b className="block text-xs text-text">{roleTitle}</b>
                <small className="mt-0.5 block text-[10px] leading-4 text-muted">{desc}</small>
              </div>
            </div>
          ))}
        </div>
      </CommandCard>
    </div>
  )
}

function InvitationsView({
  list,
  statusFilter,
  setStatusFilter,
  onAction,
  onInviteAdmin,
}: {
  list: PlatformInvitationRecord[]
  statusFilter: string
  setStatusFilter: (v: string) => void
  onAction: (inv: PlatformInvitationRecord, action: 'resend' | 'revoke') => void
  onInviteAdmin: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full items-center gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1 sm:w-auto">
          {['all', 'pending', 'accepted', 'revoked', 'expired'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={
                'shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] font-semibold capitalize transition ' +
                (statusFilter === st
                  ? 'bg-primary text-white shadow-xs'
                  : 'text-text hover:bg-bg')
              }
            >
              {st}
            </button>
          ))}
        </div>
        <button
          onClick={onInviteAdmin}
          className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
        >
          <UserPlus className="size-3.5" />
          Invite Admin
        </button>
      </div>

      <CommandCard
        title="Invitation Activity"
        subtitle="Single-use setup links paired with temporary passwords"
      >
        <div className="divide-y divide-border md:hidden">
          {list.map((i) => (
            <div key={i.id} className="space-y-2.5 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <b className="block truncate text-xs text-text">{i.email}</b>
                  <small className="text-[10px] capitalize text-muted">
                    {i.role} · {i.organizationName ?? '—'}
                  </small>
                </div>
                <CommandStatusPill value={i.status} />
              </div>
              <div className="flex items-center justify-between text-[10px] text-muted">
                <span>Expires {new Date(i.expiresAt).toLocaleString()}</span>
                {i.status === 'pending' && i.organizationId && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => onAction(i, 'resend')}
                      className="font-semibold text-primary"
                    >
                      Resend
                    </button>
                    <button onClick={() => onAction(i, 'revoke')} className="text-text">
                      Revoke
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
          {list.length === 0 && <CommandEmptyBlock text="No invitations recorded yet." />}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
              <tr>
                {['Invitee', 'Role', 'Organization', 'Expires', 'Status', 'Actions'].map((x) => (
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
                    <b className="text-text">{i.email}</b>
                  </td>
                  <td className="px-5 py-4 capitalize">{i.role}</td>
                  <td className="px-5 py-4">{i.organizationName ?? '—'}</td>
                  <td className="px-5 py-4 text-muted">
                    {new Date(i.expiresAt).toLocaleString()}
                  </td>
                  <td className="px-5 py-4">
                    <CommandStatusPill value={i.status} />
                  </td>
                  <td className="px-5 py-4">
                    {i.status === 'pending' && i.organizationId && (
                      <div className="flex gap-3">
                        <button
                          onClick={() => onAction(i, 'resend')}
                          className="text-[11px] font-semibold text-primary hover:underline"
                        >
                          Resend
                        </button>
                        <button
                          onClick={() => onAction(i, 'revoke')}
                          className="text-[11px] font-medium text-muted hover:text-rose-600 hover:underline"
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
          {list.length === 0 && <CommandEmptyBlock text="No invitations recorded yet." />}
        </div>
      </CommandCard>
    </div>
  )
}

function formatAuditAction(action: string): string {
  return action
    .replace(/[._]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function toLocalDateKey(value: string): string {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function AuditLogView({
  logs,
  scopeFilter,
  setScopeFilter,
}: {
  logs: AuditLogRecord[]
  scopeFilter: 'all' | 'platform' | 'organization'
  setScopeFilter: (v: 'all' | 'platform' | 'organization') => void
}) {
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'manager' | 'employee' | 'superadmin'>('all')
  const [selectedDate, setSelectedDate] = useState('')
  const [page, setPage] = useState(1)
  const [prevFilterKey, setPrevFilterKey] = useState(`${scopeFilter}|${roleFilter}|${selectedDate}`)
  const pageSize = 10

  const filterKey = `${scopeFilter}|${roleFilter}|${selectedDate}`
  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey)
    setPage(1)
  }

  const dateFilteredLogs = useMemo(() => {
    return logs.filter((log) => {
      if (roleFilter !== 'all' && log.actorRole !== roleFilter) return false
      if (selectedDate && toLocalDateKey(log.createdAt) !== selectedDate) return false
      return true
    })
  }, [logs, roleFilter, selectedDate])

  const totalPages = Math.max(1, Math.ceil(dateFilteredLogs.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pagedLogs = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return dateFilteredLogs.slice(start, start + pageSize)
  }, [dateFilteredLogs, currentPage])

  const rangeStart = dateFilteredLogs.length === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const rangeEnd = Math.min(currentPage * pageSize, dateFilteredLogs.length)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex w-full items-center gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1 sm:w-auto">
            {(['all', 'platform', 'organization'] as const).map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => setScopeFilter(sc)}
                className={
                  'shrink-0 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold capitalize transition ' +
                  (scopeFilter === sc
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-text hover:bg-bg')
                }
              >
                {sc}
              </button>
            ))}
          </div>
          <div className="flex w-full items-center gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1 sm:w-auto">
            {(['all', 'admin', 'manager', 'employee', 'superadmin'] as const).map((rl) => (
              <button
                key={rl}
                type="button"
                onClick={() => setRoleFilter(rl)}
                className={
                  'shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ' +
                  (roleFilter === rl
                    ? 'bg-[#09152b] text-sky-200 shadow-xs'
                    : 'text-text hover:bg-bg')
                }
              >
                {rl === 'all' ? 'All roles' : rl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text">
            <span className="text-muted">Date</span>
            <input
              type="date"
              aria-label="Filter audit trail by date"
              value={selectedDate}
              onChange={(event) => setSelectedDate(event.target.value)}
              className="bg-transparent text-xs font-semibold text-text outline-none"
            />
          </label>
          {selectedDate && (
            <button
              type="button"
              onClick={() => setSelectedDate('')}
              className="sr-btn-glass rounded-xl px-3 py-1.5 text-xs font-semibold text-text"
            >
              Show all dates
            </button>
          )}
          <span className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted tabular-nums">
            {dateFilteredLogs.length === 0
              ? '0 events'
              : `${rangeStart}–${rangeEnd} of ${dateFilteredLogs.length} events`}
          </span>
        </div>
      </div>

      <CommandCard
        title="Security & Audit Log"
        subtitle={
          selectedDate
            ? `Showing trail for ${new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' })}`
            : 'Append-only administrative trail · All dates'
        }
      >
        <div className="divide-y divide-border px-4 sm:px-6">
          {pagedLogs.map((log) => (
            <div
              key={log.id}
              className="flex flex-col gap-2.5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                  <ClipboardList className="size-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="truncate text-sm font-semibold text-text">
                      {formatAuditAction(log.action)}
                    </b>
                    <span className="rounded-full bg-bg px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-text">
                      {log.scope}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-muted">
                    {log.actorEmail ?? log.actorRole}
                    {' · '}
                    <span className="capitalize">{log.targetType}</span>
                    {log.reason ? ` · ${log.reason}` : ''}
                  </p>
                </div>
              </div>
              <time className="pl-13 text-xs font-medium text-muted sm:shrink-0 sm:pl-0 tabular-nums">
                {new Date(log.createdAt).toLocaleString(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </time>
            </div>
          ))}
          {pagedLogs.length === 0 && (
            <CommandEmptyBlock
              text={
                selectedDate
                  ? 'No audit events recorded on this date.'
                  : 'No audit events recorded yet.'
              }
            />
          )}
        </div>

        {dateFilteredLogs.length > pageSize && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-slate-50/60 px-4 py-3 sm:px-6">
            <span className="text-xs font-medium text-muted tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="sr-btn-glass rounded-xl px-3.5 py-1.5 text-xs font-semibold text-text disabled:opacity-45"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="sr-btn-glass rounded-xl px-3.5 py-1.5 text-xs font-semibold text-text disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </CommandCard>
    </div>
  )
}

function ReportsView({
  reportType,
  setReportType,
  format,
  setFormat,
  busy,
  onGenerate,
  courseRequests,
  onCourseExport,
}: {
  reportType: 'organizations' | 'users' | 'courses'
  setReportType: (v: 'organizations' | 'users' | 'courses') => void
  format: 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT'
  setFormat: (s: 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT') => void
  busy: boolean
  onGenerate: () => void
  courseRequests: CourseRequestRecord[]
  onCourseExport: (format: 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT', filters: CourseReportFilters) => void
}) {
  return (
    <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
      <CommandCard title="Build Platform Report" subtitle="Select dataset & export file format" padded>
        <div className="space-y-5">
          <div>
            <p className="mb-2.5 text-[11px] font-semibold text-text">1. Choose dataset</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['organizations', 'Organizations Directory', 'Status, slugs & creation dates', Building2],
                  ['users', 'Platform Users', 'Accounts, emails & access states', Users],
                  ['courses', 'Course Progress', 'Employee courses and remaining days', GraduationCap],
                ] as const
              ).map(([key, label, desc, Icon]) => {
                const selected = reportType === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReportType(key)}
                    className={
                      'flex items-start gap-3 rounded-2xl border p-4 text-left transition ' +
                      (selected
                        ? 'border-teal-500/60 bg-primary-soft shadow-xs'
                        : 'border-border bg-surface hover:bg-surface')
                    }
                  >
                    <span
                      className={
                        'grid size-9 shrink-0 place-items-center rounded-xl ' +
                        (selected ? 'bg-teal-700 text-text' : 'bg-bg text-text')
                      }
                    >
                      <Icon className="size-4" />
                    </span>
                    <div>
                      <b className="block text-xs text-text">{label}</b>
                      <small className="mt-0.5 block text-[10px] text-muted">{desc}</small>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {reportType === 'courses' ? <CourseReportControls requests={courseRequests} showOrganizations busy={busy} onExport={onCourseExport} /> : <>
          <div>
            <p className="mb-2.5 text-[11px] font-semibold text-text">2. Choose export format</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {(['PDF', 'CSV', 'Excel', 'Word', 'TXT'] as const).map((f) => {
                const active = format === f
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFormat(f)}
                    className={
                      'rounded-xl border py-2.5 text-xs font-semibold transition ' +
                      (active
                        ? 'border-primary bg-primary-soft text-text shadow-2xs ring-1 ring-teal-200'
                        : 'border-border bg-surface text-text hover:bg-surface')
                    }
                  >
                    {f}
                  </button>
                )
              })}
            </div>
          </div>

          <button
            disabled={busy}
            onClick={onGenerate}
            className="sr-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold text-text disabled:opacity-60"
          >
            <Download className="size-4" />
            Generate &amp; download {format} report
          </button>
          </>}
        </div>
      </CommandCard>

      <CommandCard title="Export Safeguards" subtitle="Built-in security protections" padded>
        <div className="space-y-3">
          {[
            ['Formula injection neutralization', 'CSV & Excel cells prefix leading =, +, -, @ characters'],
            ['Time-limited download links', 'Signed download tokens expire automatically after 1 hour'],
            ['Mandatory audit logging', 'Every export generation is written to the platform audit trail'],
          ].map(([title, desc]) => (
            <div
              key={title}
              className="flex items-start gap-3 rounded-2xl border border-border bg-surface p-3.5"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#e6f1eb] text-[#24593d]">
                <ShieldCheck className="size-4" />
              </span>
              <div>
                <b className="block text-xs text-text">{title}</b>
                <small className="mt-0.5 block text-[10px] leading-4 text-muted">{desc}</small>
              </div>
            </div>
          ))}
        </div>
      </CommandCard>
    </div>
  )
}

function SettingsView({
  settings,
  plans,
  onSave,
  onCreatePlan,
}: {
  settings: PlatformSettings | null
  plans: PlanRecord[]
  onSave: (patch: Partial<PlatformSettings>) => void
  onCreatePlan: () => void
}) {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <CommandCard title="Platform Policy Controls" subtitle="Persisted in PlatformSettings">
        <div className="divide-y divide-border px-5">
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <b className="block text-xs text-text">Organization sign-up policy</b>
              <small className="text-[11px] text-muted">
                Current: <span className="font-semibold text-primary">{settings?.organizationSignup ?? 'open'}</span>
              </small>
            </div>
            <button
              onClick={() =>
                onSave({
                  organizationSignup:
                    settings?.organizationSignup === 'open' ? 'invite-only' : 'open',
                })
              }
              className="sr-btn-glass shrink-0 rounded-xl px-3.5 py-2 text-[11px] font-semibold text-text"
            >
              {settings?.organizationSignup === 'open' ? 'Set invite-only' : 'Set open'}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <b className="block text-xs text-text">Default account status</b>
              <small className="text-[11px] text-muted">
                Current: <span className="font-semibold text-primary">{settings?.defaultAccountStatus ?? 'active'}</span>
              </small>
            </div>
            <button
              onClick={() =>
                onSave({
                  defaultAccountStatus:
                    settings?.defaultAccountStatus === 'pending' ? 'active' : 'pending',
                })
              }
              className="sr-btn-glass shrink-0 rounded-xl px-3.5 py-2 text-[11px] font-semibold text-text"
            >
              Toggle
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <b className="block text-xs text-text">Audit retention window</b>
              <small className="text-[11px] text-muted">
                Current: <span className="font-semibold text-primary">{settings?.auditRetentionMonths ?? 12} months</span>
              </small>
            </div>
            <button
              onClick={() =>
                onSave({
                  auditRetentionMonths: (settings?.auditRetentionMonths ?? 12) === 12 ? 24 : 12,
                })
              }
              className="sr-btn-glass shrink-0 rounded-xl px-3.5 py-2 text-[11px] font-semibold text-text"
            >
              Switch 12/24m
            </button>
          </div>
        </div>
      </CommandCard>

      <CommandCard
        title="Subscription Plans & Quotas"
        subtitle={`${plans.length} configured plans`}
        action={
          <button
            onClick={onCreatePlan}
            className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-[11px] font-semibold text-text transition hover:bg-slate-800"
          >
            <Plus className="size-3" />
            New plan
          </button>
        }
        padded
      >
        <div className="space-y-3">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className="rounded-2xl border border-border bg-surface p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="size-4 text-primary" />
                  <b className="text-xs text-text">{plan.name}</b>
                </div>
                <span className="rounded-full border border-border bg-bg px-2.5 py-0.5 text-[10px] font-semibold text-text">
                  {plan.code}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[10px]">
                <div className="rounded-lg bg-surface p-2">
                  <b className="block text-xs text-text">{plan.maxUsers}</b>
                  <span className="text-muted">Max users</span>
                </div>
                <div className="rounded-lg bg-surface p-2">
                  <b className="block text-xs text-text">{plan.maxProjects}</b>
                  <span className="text-muted">Projects</span>
                </div>
                <div className="rounded-lg bg-surface p-2">
                  <b className="block text-xs text-text">{plan.maxStorageMb} MB</b>
                  <span className="text-muted">Storage</span>
                </div>
              </div>
            </div>
          ))}
          {plans.length === 0 && <CommandEmptyBlock text="No plans created yet." />}
        </div>
      </CommandCard>
    </div>
  )
}

function CoursesAndRequestsView({
  courses,
  requests,
  organizations,
  selectedOrganizations,
  busy,
  onSelectOrganization,
  onRoute,
  onDecline,
  onSavePrice,
  onCreateCourse,
  onToggleActive,
}: {
  courses: CourseRecord[]
  requests: CourseRequestRecord[]
  organizations: OrganizationRecord[]
  selectedOrganizations: Record<string, string>
  busy: boolean
  onSelectOrganization: (requestId: string, organizationId: string) => void
  onRoute: (request: CourseRequestRecord) => void
  onDecline: (request: CourseRequestRecord) => void
  onSavePrice: (courseId: string, priceAmount: number | null) => void
  onCreateCourse: (event: FormEvent<HTMLFormElement>) => void
  onToggleActive: (course: CourseRecord) => void
}) {
  const [requestQuery, setRequestQuery] = useState('')
  const [requestFilter, setRequestFilter] = useState<'all' | CourseRequestRecord['status']>('all')
  const [requestPage, setRequestPage] = useState(1)
  const pageSize = 6

  const formatPrice = (course: CourseRecord) => course.priceAmount === null
    ? 'Price required'
    : course.priceAmount === 0
      ? 'Free'
      : new Intl.NumberFormat('en-IN', { style: 'currency', currency: course.currency, maximumFractionDigits: 2 }).format(course.priceAmount)

  const activeCoursesCount = courses.filter((c) => c.isActive).length
  const unpricedCoursesCount = courses.filter((c) => c.priceAmount === null).length

  const pendingRoutingCount = requests.filter((r) => r.status === 'pending_routing').length
  const pendingManagerCount = requests.filter((r) => r.status === 'pending_manager').length
  const approvedCount = requests.filter((r) => r.status === 'approved').length
  const rejectedCount = requests.filter((r) => r.status === 'rejected').length

  const filteredRequests = requests.filter((r) => {
    if (requestFilter !== 'all' && r.status !== requestFilter) return false
    const q = requestQuery.trim().toLowerCase()
    if (!q) return true
    return (
      (r.course?.name ?? '').toLowerCase().includes(q) ||
      requestMatchesQuery(r, q)
    )
  })

  function requestMatchesQuery(r: CourseRequestRecord, q: string) {
    return (
      r.employee.fullName.toLowerCase().includes(q) ||
      r.employee.email.toLowerCase().includes(q) ||
      (r.organization?.name ?? '').toLowerCase().includes(q)
    )
  }

  const totalPages = Math.max(1, Math.ceil(filteredRequests.length / pageSize))
  const safePage = Math.min(requestPage, totalPages)
  const paginatedRequests = filteredRequests.slice((safePage - 1) * pageSize, safePage * pageSize)

  return (
    <div className="space-y-6">
      <CommandCard
        title="Course Catalog & Prices"
        subtitle="Add priced courses for employees. Price edits affect new requests; submitted requests keep their original price. No payments are processed."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span className="apple-glass-pill">{courses.length} Total</span>
            <span className="apple-glass-pill text-emerald-700">{activeCoursesCount} Active</span>
            {unpricedCoursesCount > 0 && (
              <span className="apple-glass-pill text-amber-700">{unpricedCoursesCount} Need Price</span>
            )}
          </div>
        }
      >
        <form onSubmit={onCreateCourse} className="grid gap-3 border-b border-border bg-slate-50/70 p-4 sm:grid-cols-2 xl:grid-cols-4">
          <label className="text-[11px] font-semibold text-text">Course name
            <input name="name" required minLength={2} maxLength={120} className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="e.g. Cybersecurity" />
          </label>
          <label className="text-[11px] font-semibold text-text">Description
            <input name="description" maxLength={1000} className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="Course overview" />
          </label>
          <label className="text-[11px] font-semibold text-text">Price (INR)
            <input name="priceAmount" type="number" required min="0" max="10000000" step="0.01" className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs" placeholder="Enter price" />
          </label>
          <button disabled={busy} className="sr-btn-primary mt-auto inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50">
            <Plus className="size-3.5" /> Add course
          </button>
        </form>
        <div className="apple-glass-stage m-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {courses.map((course) => (
              <div
                key={course.id}
                className={
                  'apple-glass flex flex-col justify-between rounded-2xl p-4 ' +
                  (course.priceAmount === null ? 'apple-glass-highlight' : '')
                }
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={
                            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ' +
                            (course.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700')
                          }
                        >
                          <span className={'size-1.5 rounded-full ' + (course.isActive ? 'bg-emerald-600' : 'bg-slate-500')} />
                          {course.isActive ? 'Active' : 'Inactive'}
                        </span>
                        <span className="rounded-full bg-[#3b82f6]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1d4ed8]">
                          {course.code}
                        </span>
                      </div>
                      <b className="mt-2 block truncate text-sm font-bold text-[#0f172a]">{course.name}</b>
                    </div>
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#3b82f6]/15 to-[#0284c7]/20 text-[#1d4ed8]">
                      <GraduationCap className="size-4" />
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 min-h-[32px] text-[11px] leading-4 text-[#475569]">
                    {course.description || 'Enterprise training track available for organization routing.'}
                  </p>
                  <div className="mt-3 flex items-center justify-between rounded-xl border border-white/80 bg-white/65 px-3 py-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Current Price</span>
                    <b className="text-sm font-extrabold text-[#0f172a] tabular-nums">{formatPrice(course)}</b>
                  </div>
                </div>

                <div className="mt-3 border-t border-white/60 pt-3">
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      const value = String(new FormData(event.currentTarget).get('priceAmount') ?? '').trim()
                      if (value !== '') onSavePrice(course.id, Number(value))
                    }}
                    className="flex items-end gap-2"
                  >
                    <label className="min-w-0 flex-1 text-[10px] font-semibold text-[#0f172a]">
                      Update Price (INR)
                      <input
                        name="priceAmount"
                        type="number"
                        required
                        min="0"
                        step="0.01"
                        defaultValue={course.priceAmount ?? ''}
                        placeholder="Enter price"
                        className="sr-input mt-1 block h-9 w-full rounded-xl border px-3 text-xs"
                      />
                    </label>
                    <button disabled={busy} className="sr-btn-primary h-9 shrink-0 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50">
                      Save
                    </button>
                  </form>
                  <button
                    type="button"
                    disabled={busy || (course.priceAmount === null && !course.isActive)}
                    onClick={() => onToggleActive(course)}
                    className="sr-btn-glass mt-2.5 w-full rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    {course.isActive ? 'Deactivate course' : 'Activate course'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </CommandCard>

      <CommandCard
        title="Employee Course Requests"
        subtitle="Unassigned employees need an organization route before tenant admins and managers can act."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span className="apple-glass-pill text-amber-700">{pendingRoutingCount} Needs Routing</span>
            <span className="apple-glass-pill text-[#1d4ed8]">{pendingManagerCount} With Manager</span>
            <span className="apple-glass-pill text-emerald-700">{approvedCount} Assigned</span>
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-slate-50/60 px-4 py-3">
          <div className="relative w-full min-w-0 sm:min-w-[220px] sm:flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <input
              value={requestQuery}
              onChange={(event) => {
                setRequestQuery(event.target.value)
                setRequestPage(1)
              }}
              placeholder="Search employee, course, or org..."
              className="sr-input h-9 w-full rounded-xl border border-border pl-9 pr-3 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ['all', `All (${requests.length})`],
              ['pending_routing', `Needs Routing (${pendingRoutingCount})`],
              ['pending_manager', `With Manager (${pendingManagerCount})`],
              ['approved', `Assigned (${approvedCount})`],
              ['rejected', `Declined (${rejectedCount})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setRequestFilter(key)
                  setRequestPage(1)
                }}
                className={
                  'rounded-full px-3 py-1.5 text-[11px] font-semibold transition ' +
                  (requestFilter === key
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
              const needsRoute = !request.organization && request.status === 'pending_routing'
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
                    (needsRoute ? 'apple-glass-highlight' : '')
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
                        {request.priceAmountAtRequest !== null && (
                          <span className="apple-glass-pill tabular-nums">
                            {request.priceAmountAtRequest === 0
                              ? 'Free'
                              : new Intl.NumberFormat('en-IN', { style: 'currency', currency: request.currency, maximumFractionDigits: 0 }).format(request.priceAmountAtRequest)}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-medium text-[#334155]">
                        {request.employee.fullName} <span className="text-[#64748b]">· {request.employee.email}</span>
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1 rounded-lg bg-white/75 px-2.5 py-1 font-medium text-[#1e293b]">
                          <Building2 className="size-3 text-[#3b82f6]" />
                          {request.organization?.name ?? 'Unassigned organization'}
                        </span>
                        {request.manager?.fullName && (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] px-2.5 py-1 font-semibold text-[#1d4ed8]">
                            Manager: {request.manager.fullName}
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
                  {needsRoute ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <select
                        aria-label={`Organization for ${request.employee.fullName}`}
                        value={selectedOrganizations[request.id] ?? ''}
                        onChange={(event) => onSelectOrganization(request.id, event.target.value)}
                        className="sr-input h-10 w-full rounded-xl border px-3 text-xs sm:w-auto sm:min-w-52"
                      >
                        <option value="">Route to organization</option>
                        {organizations.map((organization) => (
                          <option key={organization.id} value={organization.id}>{organization.name}</option>
                        ))}
                      </select>
                      <button
                        disabled={busy || !selectedOrganizations[request.id]}
                        onClick={() => onRoute(request)}
                        className="sr-btn-primary h-10 shrink-0 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                      >
                        Route request
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onDecline(request)}
                        className="h-10 shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                      >
                        Decline
                      </button>
                    </div>
                  ) : (
                    <div className="shrink-0">
                      <CommandStatusPill value={request.status === 'rejected' ? 'declined' : request.status.replaceAll('_', ' ')} />
                    </div>
                  )}
                </div>
              )
            })}
            {!filteredRequests.length && (
              <CommandEmptyBlock
                text={requests.length ? 'No course requests match this filter.' : 'No employee course requests yet.'}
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
                  onClick={() => setRequestPage((p) => Math.max(1, p - 1))}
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
                  onClick={() => setRequestPage((p) => Math.min(totalPages, p + 1))}
                  className="sr-btn-glass rounded-lg px-3 py-1.5 text-xs font-semibold text-text disabled:opacity-45"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </CommandCard>
    </div>
  )
}

function SearchInput({
  value,
  set,
  placeholder,
}: {
  value: string
  set: (s: string) => void
  placeholder: string
}) {
  return (
    <div className="relative w-full min-w-0 sm:min-w-[220px] sm:flex-1">
      <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <input
        aria-label={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder}
        className="sr-input h-10 w-full rounded-xl border border-border pl-10 pr-3 text-xs shadow-xs"
      />
    </div>
  )
}

function ModalField({
  label,
  name,
  placeholder,
  type = 'text',
  required = false,
  defaultValue,
}: {
  label: string
  name: string
  placeholder: string
  type?: string
  required?: boolean
  defaultValue?: string | number
}) {
  return (
    <label className="block text-[11px] font-semibold text-text">
      {label}
      <input
        name={name}
        required={required}
        type={type}
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs font-normal text-text"
      />
    </label>
  )
}

function CommandModalForm({
  kind,
  organizations,
  busy,
  close,
  onCreateOrg,
  onInviteAdmin,
  onCreatePlan,
}: {
  kind: 'organization' | 'invite' | 'plan'
  organizations: OrganizationRecord[]
  busy: boolean
  close: () => void
  onCreateOrg: (event: FormEvent<HTMLFormElement>) => void
  onInviteAdmin: (event: FormEvent<HTMLFormElement>) => void
  onCreatePlan: (event: FormEvent<HTMLFormElement>) => void
}) {
  const title =
    kind === 'organization'
      ? 'Create organization'
      : kind === 'plan'
        ? 'Create subscription plan'
        : 'Invite Organization Admin'

  return (
    <CommandModal
      eyebrow="Platform Administration"
      title={title}
      titleId="dialog-title"
      onClose={close}
    >
      <form
        onSubmit={
          kind === 'organization'
            ? onCreateOrg
            : kind === 'plan'
              ? onCreatePlan
              : onInviteAdmin
        }
        className="mt-5 space-y-4"
      >
        {kind === 'organization' ? (
          <>
            <ModalField
              label="Organization name"
              name="name"
              placeholder="Northstar Studio"
              required
            />
            <ModalField
              label="Initial Admin email (optional)"
              name="adminEmail"
              placeholder="admin@organization.com"
              type="email"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <ModalField label="Admin first name" name="adminFirstName" placeholder="First name" />
              <ModalField label="Admin last name" name="adminLastName" placeholder="Last name" />
            </div>
          </>
        ) : kind === 'plan' ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <ModalField label="Plan code" name="code" placeholder="enterprise-pro" required />
              <ModalField label="Plan name" name="name" placeholder="Enterprise Pro" required />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <ModalField label="Max users" name="maxUsers" type="number" defaultValue={100} placeholder="100" required />
              <ModalField label="Max projects" name="maxProjects" type="number" defaultValue={50} placeholder="50" required />
              <ModalField label="Storage (MB)" name="maxStorageMb" type="number" defaultValue={5120} placeholder="5120" required />
            </div>
          </>
        ) : (() => {
          const activeOrgs = organizations.filter((o) => o.status === 'active')
          return (
            <>
              <label className="block text-[11px] font-semibold text-text">
                Organization
                <select
                  name="organizationId"
                  required
                  disabled={activeOrgs.length === 0}
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs text-text disabled:opacity-60"
                >
                  {activeOrgs.length === 0 ? (
                    <option value="">No active organizations available</option>
                  ) : (
                    activeOrgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))
                  )}
                </select>
              </label>
              {activeOrgs.length === 0 && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-medium text-amber-900">
                  Create or activate an organization first before inviting an Organization Admin.
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <ModalField label="First name" name="firstName" placeholder="First name" />
                <ModalField label="Last name" name="lastName" placeholder="Last name" />
              </div>
              <ModalField
                label="Work email"
                name="email"
                placeholder="admin@organization.com"
                type="email"
                required
              />
              <ModalField
                label="Designation"
                name="designation"
                placeholder="Organization Admin"
                defaultValue="Organization Admin"
              />
              <p className="rounded-xl border border-border bg-primary-soft p-3 text-[10px] leading-4 text-text">
                The backend emails a temporary password and a single-use setup link. The invitee chooses a new password during onboarding.
              </p>
            </>
          )
        })()}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={close}
            className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || (kind === 'invite' && organizations.filter((o) => o.status === 'active').length === 0)}
            className="sr-btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
          >
            {busy
              ? 'Saving…'
              : kind === 'organization'
                ? 'Create organization'
                : kind === 'plan'
                  ? 'Create plan'
                  : 'Send invitation'}
          </button>
        </div>
      </form>
    </CommandModal>
  )
}
