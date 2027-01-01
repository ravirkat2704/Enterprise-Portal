import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  Activity,
  ArrowRight,
  Ban,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  Clock,
  FileBarChart2,
  LayoutDashboard,
  MessagesSquare,
  GraduationCap,
  Paperclip,
  Plus,
  Search,
  UserRound,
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
  ReportExportCard,
} from '../components/dashboard/CommandPrimitives'
import { GlassBarChart, GlassDonutChart } from '../components/dashboard/DashboardCharts'
import { AccountProfileCard } from '../components/dashboard/AccountProfileCard'
import { ActivityLedgerPanel } from '../components/dashboard/ActivityLedgerPanel'
import { UserProfilePreviewModal, type ProfileInspectTarget } from '../components/dashboard/UserProfilePreviewModal'
import { KanbanBoard, type KanbanLaneKey } from '../components/dashboard/KanbanBoard'
import { ProjectDocumentsModal } from '../components/dashboard/ProjectDocumentsModal'
import { ProjectDiscussionPanel } from '../components/dashboard/ProjectDiscussionPanel'
import { CourseApprovalHistory } from '../components/dashboard/CourseApprovalHistory'
import { TaskStructurePanel } from '../components/dashboard/TaskStructurePanel'
import { subscribeToRealtime } from '../lib/realtime'
import { resolveBackendDownloadUrl } from '../services/apiClient'
import { authService } from '../services/authService'
import { courseService, getCourseDomainLabel } from '../services/courseService'
import type { CourseReportFilters, CourseRequestRecord } from '../types/courses'
import {
  workspaceService,
  type ActivityItem,
  type ExportFormat,
  type ProjectRecord,
  type TaskMetrics,
  type TaskPriority,
  type TaskRecord,
} from '../services/workspaceService'
import type { AuthUser } from '../types/auth'
import './SuperadminRevamp.css'

type View =
  | 'Overview'
  | 'Projects'
  | 'Tasks'
  | 'Course requests'
  | 'Reports'
  | 'Activity'
  | 'My profile'

type DirectReport = {
  membershipId: string
  fullName: string
  email: string
  phone?: string
  avatarUrl?: string
  role: string
  designation?: string
  status: string
  productivity: TaskMetrics
}

const menu: { name: View; label: string; shortLabel: string; group: string; icon: typeof LayoutDashboard }[] = [
  { name: 'Overview', label: 'Overview', shortLabel: 'Overview', group: 'Workspace', icon: LayoutDashboard },
  { name: 'Projects', label: 'Projects', shortLabel: 'Projects', group: 'Workspace', icon: BriefcaseBusiness },
  { name: 'Tasks', label: 'Tasks', shortLabel: 'Tasks', group: 'Workspace', icon: ClipboardList },
  { name: 'Course requests', label: 'Course Requests', shortLabel: 'Courses', group: 'Operations', icon: GraduationCap },
  { name: 'Reports', label: 'Reports', shortLabel: 'Reports', group: 'Insights & Profile', icon: FileBarChart2 },
  { name: 'Activity', label: 'Activity Log', shortLabel: 'Activity', group: 'Insights & Profile', icon: Activity },
  { name: 'My profile', label: 'Profile', shortLabel: 'Profile', group: 'Insights & Profile', icon: UserRound },
]

const primaryMobileTabs: View[] = ['Overview', 'Projects', 'Tasks', 'Course requests']

export default function ManagerDashboardPage() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking')
  const [view, setView] = useState<View>('Overview')
  const [members, setMembers] = useState<DirectReport[]>([])
  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [metrics, setMetrics] = useState<TaskMetrics | null>(null)
  const [search, setSearch] = useState('')
  const [taskFocus, setTaskFocus] = useState<'all' | 'open' | 'high_priority'>('all')
  const [nestedPanel, setNestedPanel] = useState<'team' | 'open_tasks' | 'review_queue' | 'high_priority' | null>(null)
  const [inspectedPerson, setInspectedPerson] = useState<ProfileInspectTarget | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<'task' | null>(null)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [documentsProject, setDocumentsProject] = useState<ProjectRecord | null>(null)
  const [discussionProject, setDiscussionProject] = useState<ProjectRecord | null>(null)
  const [courseRequests, setCourseRequests] = useState<CourseRequestRecord[]>([])
  const noticeTimerRef = useRef<number | null>(null)

  const selectedTask = useMemo(
    () => (selectedTaskId ? tasks.find((task) => task.id === selectedTaskId) ?? null : null),
    [selectedTaskId, tasks],
  )

  function announce(text: string) {
    setNotice(text)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(''), 6000)
  }

  const loadData = useCallback(async (showToast = false) => {
    setBusy(true)
    try {
      const results = await Promise.allSettled([
        workspaceService.managerDashboard().then((data) => { setMembers(data.directReports); setMetrics(data.tasks) }),
        workspaceService.managerProjects().then((data) => setProjects(data.items)),
        workspaceService.managerTasks().then((data) => setTasks(data.items)),
        workspaceService.managerActivity().then((data) => setActivity(data.items)),
        courseService.managerRequests().then((data) => setCourseRequests(data.items)),
      ])
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') announce(failed.reason instanceof Error ? failed.reason.message : 'Some workspace data could not be loaded.')
      else if (showToast) announce('Manager workspace synced.')
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Failed to load manager workspace.')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    authService
      .currentUser()
      .then((account) => {
        if (!active) return
        if (account.role !== 'manager') {
          setAccess('denied')
          return
        }
        setUser(account)
        setAccess('allowed')
        void loadData(false)
      })
      .catch(() => window.location.replace('/login'))
    return () => {
      active = false
    }
  }, [loadData])

  useEffect(() => {
    if (access !== 'allowed') return
    let timer: number | undefined
    const unsubscribe = subscribeToRealtime({
      onWorkspaceEvent: (event) => {
        if (event === 'discussion:message') return
        if (timer) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          void loadData(false)
          if (['org:updated', 'org:deleted', 'member:updated'].includes(event)) {
            void authService
              .currentUser(true)
              .then((account) => {
                setUser(account)
                if ((account.role !== 'manager' && account.role !== 'admin') || !account.organizationId) {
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
  }, [access, loadData])

  useEffect(() => {
    const openRelatedItem = (event: Event) => {
      const item = (event as CustomEvent<{ entityType?: string; entityId?: string; type?: string }>).detail
      if (!item?.entityId) return
      if (item.entityType === 'task') {
        setView(item.type?.includes('review') ? 'Overview' : 'Tasks')
        setSelectedTaskId(item.entityId)
      } else if (item.entityType === 'project') {
        const project = projects.find((candidate) => candidate.id === item.entityId)
        if (project) {
          setView('Projects')
          setDiscussionProject(project)
        }
      }
    }
    window.addEventListener('workspace:notification-open', openRelatedItem)
    return () => window.removeEventListener('workspace:notification-open', openRelatedItem)
  }, [projects])

  useEffect(() => {
    if (access !== 'allowed' || view !== 'Course requests') return
    const syncCourseRequests = () => {
      if (document.visibilityState !== 'visible') return
      void courseService.managerRequests().then((result) => setCourseRequests(result.items)).catch(() => undefined)
    }
    const timer = window.setInterval(syncCourseRequests, 20_000)
    return () => window.clearInterval(timer)
  }, [access, view])

  const deferredSearch = useDeferredValue(search)

  const filteredMembers = useMemo(
    () =>
      members.filter((member) =>
        [member.fullName, member.email, member.designation ?? '']
          .join(' ')
          .toLowerCase()
          .includes(deferredSearch.toLowerCase()),
      ),
    [members, deferredSearch],
  )

  const reviewTasks = tasks.filter((task) => task.status === 'review')

  async function moveTask(task: TaskRecord, target: KanbanLaneKey) {
    setBusy(true)
    try {
      await workspaceService.transitionTaskStatus(task.id, target)
      announce(`Moved "${task.title}" to ${target.replaceAll('_', ' ')}.`)
      await loadData(false)
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Could not move task.')
    } finally {
      setBusy(false)
    }
  }

  async function decide(id: string, approve: boolean) {
    setBusy(true)
    try {
      await workspaceService.transitionTaskStatus(
        id,
        approve ? 'completed' : 'changes_requested',
        approve ? { comment: 'Approved by Manager' } : { comment: 'Please review requested updates' },
      )
      announce(approve ? 'Task approved and completed.' : 'Changes requested from employee.')
      await loadData(false)
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Could not update task review.')
    } finally {
      setBusy(false)
    }
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title') || '').trim()
    const projectId = String(form.get('projectId') || '')
    const assigneeMembershipId = String(form.get('assigneeMembershipId') || '')
    const priority = String(form.get('priority') || 'medium') as TaskPriority
    const deadline = String(form.get('deadline') || '')
    if (!title || !projectId) return

    setBusy(true)
    try {
      await workspaceService.createTask(projectId, {
        title,
        priority,
        ...(assigneeMembershipId ? { assigneeMembershipId } : {}),
        ...(deadline ? { deadline } : {}),
      })
      setDialog(null)
      announce('Task created.')
      await loadData(false)
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Failed to create task.')
    } finally {
      setBusy(false)
    }
  }

  async function toggleMemberRestriction(member: DirectReport) {
    const nextAction = member.status === 'restricted' ? 'unrestrict' : 'restrict'
    if (!window.confirm(`Confirm ${nextAction} for ${member.fullName}?`)) return
    try {
      await workspaceService.managerRestrictEmployee(member.membershipId, nextAction, 'Manager action')
      announce(`${member.fullName}: ${nextAction}.`)
      await loadData(false)
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Failed to update employee access.')
    }
  }

  async function handleExport(format: ExportFormat, range?: { from?: string; to?: string }) {
    setBusy(true)
    try {
      const job = await workspaceService.managerExportReport('tasks', format, range)
      window.open(resolveBackendDownloadUrl(job.downloadUrl), '_blank', 'noopener,noreferrer')
      announce(`${format} team report downloaded.`)
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Export failed.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCourseExport(format: ExportFormat, filters: CourseReportFilters) {
    setBusy(true)
    try {
      const job = await workspaceService.managerExportReport('courses', format, filters)
      window.open(resolveBackendDownloadUrl(job.downloadUrl), '_blank', 'noopener,noreferrer')
      announce(`${format} course report generated.`)
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Course report failed.')
    } finally { setBusy(false) }
  }

  async function decideCourseRequest(request: CourseRequestRecord, decision: 'approve' | 'reject') {
    setBusy(true)
    try {
      await courseService.decide(request.id, decision)
      announce(decision === 'approve' ? `${request.course?.name ?? 'Course'} assigned to ${request.employee.fullName}.` : 'Course request declined.')
      await loadData(false)
    } catch (cause) {
      announce(cause instanceof Error ? cause.message : 'Could not update course request.')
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

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? 'Project'
  const memberName = (id?: string) =>
    members.find((m) => m.membershipId === id)?.fullName ?? 'Unassigned'

  if (access === 'checking') {
    return (
      <CommandCheckingScreen
        title="Loading Manager Workspace"
        subtitle="Verifying team scope…"
      />
    )
  }
  if (access === 'denied') {
    return (
      <CommandDeniedScreen
        title="Manager access required"
        description="Sign in with an account assigned to the Manager role."
      />
    )
  }

  const navItems = menu.map((item) => ({
    ...item,
    ...(item.name === 'Overview' && reviewTasks.length > 0 ? { badge: reviewTasks.length } : {}),
    ...(item.name === 'Course requests' ? { badge: courseRequests.filter((r) => r.status === 'pending_manager').length } : {}),
  }))

  return (
    <>
      <CommandShell
        brandTitle={user?.organizationName || 'Enterprise'}
        brandSubtitle="Team Manager"
        brandIcon={BriefcaseBusiness}
        scopeBadge="Team Scope"
        scopeHint="Assigned projects & direct reports"
        scopeMeta={`${members.length} reports`}
        navLabel="Manager navigation"
        navItems={navItems}
        primaryMobileTabs={primaryMobileTabs}
        activeSection={view}
        onSelectSection={(next) => {
          setView(next)
          setSearch('')
        }}
        breadcrumbRoot="Manager workspace"
        user={user}
        fallbackUserLabel="Manager"
        roleLabel="Manager"
        busy={busy}
        onRefresh={() => void loadData(true)}
        primaryAction={{
          label: 'Create task',
          mobileLabel: 'New',
          icon: Plus,
          onClick: () => setDialog('task'),
        }}
        notice={notice}
        onDismissNotice={() => setNotice('')}
        onSignOut={() => void signOut()}
        quickSheetActions={[
          {
            label: 'Create Task',
            icon: Plus,
            primary: true,
            onClick: () => setDialog('task'),
          },
        ]}
      >
        {view === 'Overview' && (
          <Overview
            user={user}
            members={members}
            filteredMembers={filteredMembers}
            projects={projects}
            tasks={tasks}
            reviewTasks={reviewTasks}
            search={search}
            setSearch={setSearch}
            taskFocus={taskFocus}
            setTaskFocus={setTaskFocus}
            nestedPanel={nestedPanel}
            setNestedPanel={setNestedPanel}
            projectName={projectName}
            memberName={memberName}
            review={decide}
            onOpenTask={(task) => setSelectedTaskId(task.id)}
            onMoveTask={(task, target) => void moveTask(task, target)}
            onToggleRestrict={toggleMemberRestriction}
            onInspectPerson={setInspectedPerson}
            onOpenDialog={setDialog}
          />
        )}
        {view === 'Projects' && (
          <Projects projects={projects} tasks={tasks} onOpenDocuments={setDocumentsProject} onOpenDiscussion={setDiscussionProject} />
        )}
        {view === 'Tasks' && (
          <TaskBoard
            tasks={tasks}
            taskFocus={taskFocus}
            setTaskFocus={setTaskFocus}
            projectName={projectName}
            memberName={memberName}
            create={() => setDialog('task')}
            onOpen={(task) => setSelectedTaskId(task.id)}
            onMoveTask={(task, target) => void moveTask(task, target)}
          />
        )}
        {view === 'Course requests' && (
          <div className="space-y-5">
          <CourseRequestsView
            requests={courseRequests}
            domains={user?.courseDomains ?? []}
            busy={busy}
            onDecision={decideCourseRequest}
          />
          <CourseApprovalHistory requests={courseRequests} />
          </div>
        )}
        {view === 'Reports' && (
          <div className="space-y-5">
          <Reports
            members={members}
            tasks={tasks}
            metrics={metrics}
            busy={busy}
            onExport={handleExport}
            courseRequests={courseRequests}
            onCourseExport={handleCourseExport}
          />
          </div>
        )}
        {view === 'Activity' && <ActivityFeed activity={activity} />}
        {view === 'My profile' && (
          <AccountProfileCard
            user={user}
            onUpdated={setUser}
            onNotice={announce}
            title="Manager Profile"
            subtitle="Upload your profile image, 10-digit phone number, and designation"
          />
        )}
      </CommandShell>

      {dialog && (
        <ManagerDialog
          kind={dialog}
          projects={projects}
          members={members}
          busy={busy}
          close={() => setDialog(null)}
          createTask={createTask}
        />
      )}

      {selectedTask && (
        <CommandModal
          eyebrow={projectName(selectedTask.projectId)}
          title={selectedTask.title}
          subtitle={selectedTask.description}
          titleId="manager-task-details-title"
          maxWidthClass="max-w-2xl max-h-[90svh] overflow-y-auto"
          onClose={() => setSelectedTaskId(null)}
        >
          <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-2xl border border-border bg-slate-50/80 p-3.5 text-xs sm:grid-cols-4">
            <span>
              <small className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Status</small>
              <b className="capitalize text-[#0f172a]">{selectedTask.status.replaceAll('_', ' ')}</b>
            </span>
            <span>
              <small className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Assignee</small>
              <b className="text-[#0f172a]">{memberName(selectedTask.assigneeMembershipId)}</b>
            </span>
            <span>
              <small className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Priority</small>
              <b className="capitalize text-[#0f172a]">{selectedTask.priority}</b>
            </span>
            <span>
              <small className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Due date</small>
              <b className="text-[#0f172a]">
                {selectedTask.deadline ? new Date(selectedTask.deadline).toLocaleDateString() : 'Not set'}
              </b>
            </span>
          </div>

          {selectedTask.status === 'review' && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-[#eff6ff] px-4 py-3">
              <span className="text-xs font-semibold text-[#1e3a8a]">
                Ready for Manager decision — inspect posts &amp; files below.
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide(selectedTask.id, false)}
                  className="sr-btn-glass rounded-xl px-3.5 py-2 text-xs font-semibold text-text disabled:opacity-50"
                >
                  Request changes
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide(selectedTask.id, true)}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  Approve &amp; complete
                </button>
              </div>
            </div>
          )}

          <TaskStructurePanel
            task={selectedTask}
            candidateTasks={tasks.filter((task) => task.projectId === selectedTask.projectId)}
            members={members.map((member) => ({ membershipId: member.membershipId, fullName: member.fullName }))}
            canManage={selectedTask.status !== 'completed'}
            memberName={memberName}
            showSubmissions
            readOnlyHistoryOnly={selectedTask.status === 'completed'}
            onChanged={() => void loadData(false)}
          />
        </CommandModal>
      )}
      <ProjectDocumentsModal
        project={documentsProject}
        onClose={() => setDocumentsProject(null)}
        onNotice={announce}
      />
      {discussionProject && (
        <ProjectDiscussionPanel
          projectId={discussionProject.id}
          projectName={discussionProject.name}
          currentUser={user}
          onClose={() => setDiscussionProject(null)}
        />
      )}
      <UserProfilePreviewModal person={inspectedPerson} onClose={() => setInspectedPerson(null)} />
    </>
  )
}

function Overview({
  user,
  members,
  filteredMembers,
  projects,
  tasks,
  reviewTasks,
  search,
  setSearch,
  taskFocus,
  setTaskFocus,
  nestedPanel,
  setNestedPanel,
  projectName,
  memberName,
  review,
  onOpenTask,
  onMoveTask,
  onToggleRestrict,
  onInspectPerson,
  onOpenDialog,
}: {
  user: AuthUser | null
  members: DirectReport[]
  filteredMembers: DirectReport[]
  projects: ProjectRecord[]
  tasks: TaskRecord[]
  reviewTasks: TaskRecord[]
  search: string
  setSearch: (value: string) => void
  taskFocus: 'all' | 'open' | 'high_priority'
  setTaskFocus: (value: 'all' | 'open' | 'high_priority') => void
  nestedPanel: 'team' | 'open_tasks' | 'review_queue' | 'high_priority' | null
  setNestedPanel: (value: 'team' | 'open_tasks' | 'review_queue' | 'high_priority' | null) => void
  projectName: (id: string) => string
  memberName: (id?: string) => string
  review: (id: string, approve: boolean) => void
  onOpenTask: (task: TaskRecord) => void
  onMoveTask: (task: TaskRecord, target: KanbanLaneKey) => void
  onToggleRestrict: (member: DirectReport) => void
  onInspectPerson: (person: ProfileInspectTarget) => void
  onOpenDialog: (kind: 'task') => void
}) {
  const pending = tasks.filter((task) => task.status === 'review')
  const openCount = tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled').length
  const highCount = tasks.filter(
    (t) => (t.priority === 'high' || t.priority === 'critical') && t.status !== 'completed' && t.status !== 'cancelled',
  ).length

  const togglePanel = (panel: 'team' | 'open_tasks' | 'review_queue' | 'high_priority') => {
    if (nestedPanel === panel) {
      setNestedPanel(null)
      return
    }
    if (panel === 'open_tasks') setTaskFocus('open')
    if (panel === 'high_priority') setTaskFocus('high_priority')
    setNestedPanel(panel)
  }

  return (
    <div className="space-y-6">
      <section className="sr-hero-banner pb-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <span className="font-mono-meta inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              <MeridianMark className="size-3" />
              Operations Leadership
            </span>
            <h2 className="font-display mt-2 text-2xl font-medium tracking-tight text-text sm:text-[1.85rem]">
              Keep your team moving, {user?.fullName?.split(' ')[0] || 'Manager'}
            </h2>
            <p className="mt-1.5 max-w-xl text-xs leading-5 text-muted">
              Coordinating <b className="font-semibold text-text">{projects.length} projects</b> and{' '}
              <b className="font-semibold text-text">{members.length} direct reports</b> ·{' '}
              <b className="font-semibold text-text">{pending.length} items</b> awaiting your review.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onOpenDialog('task')}
              className="sr-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs"
            >
              <Plus className="size-3.5" />
              Create task
            </button>
          </div>
        </div>
      </section>

      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <CommandMetricCard
          label="Direct reports"
          value={members.length}
          hint="Assigned to your team"
          icon={Users}
          accentClass="bg-primary-soft text-primary ring-teal-400/30"
          barClass="bg-[#0284c7]"
          onClick={() => togglePanel('team')}
          actionLabel={nestedPanel === 'team' ? 'Hide' : 'Open here'}
        />
        <CommandMetricCard
          label="Open tasks"
          value={openCount}
          hint="Across managed projects"
          icon={ClipboardList}
          accentClass="bg-bg text-text ring-indigo-400/30"
          barClass="bg-indigo-600"
          onClick={() => togglePanel('open_tasks')}
          actionLabel={nestedPanel === 'open_tasks' ? 'Hide' : 'Open here'}
        />
        <CommandMetricCard
          label="Waiting for review"
          value={pending.length}
          hint="Needs your decision"
          icon={Check}
          accentClass="bg-emerald-400/15 text-emerald-300 ring-emerald-400/30"
          barClass="bg-emerald-600"
          onClick={() => togglePanel('review_queue')}
          actionLabel={nestedPanel === 'review_queue' ? 'Hide' : 'Open here'}
        />
        <CommandMetricCard
          label="High priority"
          value={highCount}
          hint="Open priority tasks"
          icon={CircleAlert}
          accentClass="bg-amber-400/15 text-amber-300 ring-amber-400/30"
          barClass="bg-amber-500"
          onClick={() => togglePanel('high_priority')}
          actionLabel={nestedPanel === 'high_priority' ? 'Hide' : 'Open here'}
        />
      </div>

      {nestedPanel === 'team' && (
        <CommandCard
          title="Direct Reports"
          subtitle="Click any member photo to view contact details"
          action={
            <button type="button" onClick={() => setNestedPanel(null)} className="sr-btn-glass rounded-xl px-3 py-1.5 text-xs font-semibold text-text">
              Close
            </button>
          }
          padded
        >
          <Team
            members={filteredMembers}
            tasks={tasks}
            query={search}
            setQuery={setSearch}
            onToggleRestrict={onToggleRestrict}
            onInspectPerson={onInspectPerson}
          />
        </CommandCard>
      )}

      {(nestedPanel === 'open_tasks' || nestedPanel === 'high_priority') && (
        <CommandCard
          title={nestedPanel === 'high_priority' ? 'High Priority Tasks' : 'Open Team Tasks'}
          subtitle="Nested task board — drag cards or click any task to review details"
          action={
            <button type="button" onClick={() => setNestedPanel(null)} className="sr-btn-glass rounded-xl px-3 py-1.5 text-xs font-semibold text-text">
              Close
            </button>
          }
          padded
        >
          <TaskBoard
            tasks={tasks}
            taskFocus={taskFocus}
            setTaskFocus={setTaskFocus}
            projectName={projectName}
            memberName={memberName}
            create={() => onOpenDialog('task')}
            onOpen={onOpenTask}
            onMoveTask={onMoveTask}
          />
        </CommandCard>
      )}

      {nestedPanel === 'review_queue' && (
        <CommandCard
          title="Approval Queue"
          subtitle="Review submitted employee work right inside Overview"
          action={
            <button type="button" onClick={() => setNestedPanel(null)} className="sr-btn-glass rounded-xl px-3 py-1.5 text-xs font-semibold text-text">
              Close
            </button>
          }
          padded
        >
          <ReviewQueue
            tasks={reviewTasks}
            projectName={projectName}
            memberName={memberName}
            decide={review}
            onOpen={onOpenTask}
          />
        </CommandCard>
      )}

      {/* 8/4 Chart Split */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <CommandCard title="Workload per Employee" subtitle="Assigned tasks per direct report" padded>
            <GlassBarChart
              items={members.slice(0, 6).map((member) => ({
                label: member.fullName,
                value: tasks.filter((t) => t.assigneeMembershipId === member.membershipId).length,
              }))}
            />
          </CommandCard>
        </div>

        <div className="lg:col-span-4">
          <CommandCard title="Team Task Breakdown" subtitle="Status across managed projects" padded>
            <GlassDonutChart
              centerValue={tasks.length}
              centerLabel="tasks"
              segments={[
                { label: 'Completed', value: tasks.filter((t) => t.status === 'completed').length, color: '#10b981' },
                { label: 'In Progress', value: tasks.filter((t) => t.status === 'in_progress').length, color: '#2563eb' },
                { label: 'Review', value: tasks.filter((t) => t.status === 'review').length, color: '#6366f1' },
                { label: 'To Do', value: tasks.filter((t) => t.status === 'todo').length, color: '#64748b' },
              ]}
            />
          </CommandCard>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.2fr_.8fr]">
        <CommandCard
          title="Review Queue"
          subtitle="Submitted work from your team"
          action={
            <button
              onClick={() => togglePanel('review_queue')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
            >
              Open queue <ArrowRight className="size-3.5" />
            </button>
          }
          padded
        >
          <div className="divide-y divide-border">
            {pending.length ? (
              pending.map((task) => (
                <div key={task.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="min-w-[170px] flex-1">
                    <b className="block text-xs font-semibold text-text">{task.title}</b>
                    <small className="text-[11px] text-muted">
                      {memberName(task.assigneeMembershipId)} · {projectName(task.projectId)}
                    </small>
                  </span>
                  <button
                    onClick={() => review(task.id, false)}
                    className="sr-btn-glass rounded-lg px-2.5 py-1.5 text-xs font-semibold text-text"
                  >
                    Request changes
                  </button>
                  <button
                    onClick={() => review(task.id, true)}
                    className="rounded-lg bg-green-100 px-2.5 py-1.5 text-xs font-semibold text-green-800 transition hover:bg-green-200"
                  >
                    Approve
                  </button>
                </div>
              ))
            ) : (
              <CommandEmptyBlock text="No work is waiting for review." />
            )}
          </div>
        </CommandCard>

        <CommandCard
          title="Team Workload"
          subtitle="Open assignments by direct report"
          action={
            <button
              onClick={() => togglePanel('team')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
            >
              View team <ArrowRight className="size-3.5" />
            </button>
          }
          padded
        >
          <div className="space-y-2.5">
            {members.map((member) => (
              <div
                key={member.membershipId}
                className="flex items-center gap-3 rounded-lg px-2 py-1.5 transition hover:bg-bg"
              >
                <CommandAvatar
                  name={member.fullName}
                  avatarUrl={member.avatarUrl}
                  onClick={() =>
                    onInspectPerson({
                      fullName: member.fullName,
                      email: member.email,
                      phone: member.phone,
                      designation: member.designation,
                      role: member.role,
                      avatarUrl: member.avatarUrl,
                    })
                  }
                />
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-xs font-semibold text-text">{member.fullName}</b>
                  <small className="text-[11px] text-muted">{member.designation ?? member.role}</small>
                </span>
                <span className="rounded-full border border-border bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-text tabular-nums">
                  {
                    tasks.filter(
                      (task) =>
                        task.assigneeMembershipId === member.membershipId &&
                        task.status !== 'completed' &&
                        task.status !== 'cancelled',
                    ).length
                  }{' '}
                  open
                </span>
              </div>
            ))}
            {members.length === 0 && <CommandEmptyBlock text="No direct reports assigned yet." />}
          </div>
        </CommandCard>
      </div>
      <Projects projects={projects} tasks={tasks} />
    </div>
  )
}

function Team({
  members,
  tasks,
  query,
  setQuery,
  onToggleRestrict,
  onInspectPerson,
}: {
  members: DirectReport[]
  tasks: TaskRecord[]
  query: string
  setQuery: (value: string) => void
  onToggleRestrict: (m: DirectReport) => void
  onInspectPerson: (person: ProfileInspectTarget) => void
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search your team…"
            className="sr-input h-10 w-full rounded-xl border border-border pl-10 pr-3 text-xs shadow-xs"
          />
        </label>
      </div>

      <CommandCard title="My Direct Reports" subtitle="Only employees reporting to you appear here">
        <div className="divide-y divide-border md:hidden">
          {members.map((member) => {
            const openTasks = tasks.filter(
              (task) =>
                task.assigneeMembershipId === member.membershipId &&
                task.status !== 'completed' &&
                task.status !== 'cancelled',
            ).length
            return (
              <div key={member.membershipId} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CommandAvatar
                      name={member.fullName}
                      avatarUrl={member.avatarUrl}
                      onClick={() =>
                        onInspectPerson({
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
                <div className="flex items-center justify-between text-[11px] text-text">
                  <span>{member.designation ?? '—'} · {openTasks} open · {member.productivity.completedTasks} completed · {member.productivity.onTimeRatePercent}% on time</span>
                  <button
                    onClick={() => onToggleRestrict(member)}
                    className="sr-btn-glass inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[10px] font-semibold"
                  >
                    {member.status === 'restricted' ? (
                      <>
                        <CheckCircle2 className="size-3 text-emerald-300" /> Unrestrict
                      </>
                    ) : (
                      <>
                        <Ban className="size-3 text-amber-300" /> Restrict
                      </>
                    )}
                  </button>
                </div>
              </div>
            )
          })}
          {!members.length && <CommandEmptyBlock text="No direct reports found." />}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[620px] text-left text-xs">
            <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
              <tr>
                {['Employee', 'Designation', 'Status', 'Open', 'Completed', 'On time', 'Access'].map((item) => (
                  <th key={item} className="px-5 py-3.5 font-semibold">
                    {item}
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
                          onInspectPerson({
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
                        <b className="block text-text">{member.fullName}</b>
                        <small className="text-muted">{member.email}</small>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">{member.designation ?? '—'}</td>
                  <td className="px-5 py-3.5">
                    <CommandStatusPill value={member.status} />
                  </td>
                  <td className="px-5 py-3.5 tabular-nums">
                    {
                      tasks.filter(
                        (task) =>
                          task.assigneeMembershipId === member.membershipId &&
                          task.status !== 'completed' &&
                          task.status !== 'cancelled',
                      ).length
                    }
                  </td>
                  <td className="px-5 py-3.5 tabular-nums">{member.productivity.completedTasks}</td>
                  <td className="px-5 py-3.5 tabular-nums">{member.productivity.onTimeRatePercent}%</td>
                  <td className="px-5 py-3.5">
                    <button
                      onClick={() => onToggleRestrict(member)}
                      className="sr-btn-glass inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[10px] font-semibold text-text"
                    >
                      {member.status === 'restricted' ? (
                        <>
                          <CheckCircle2 className="size-3 text-emerald-300" />
                          Unrestrict
                        </>
                      ) : (
                        <>
                          <Ban className="size-3 text-amber-300" />
                          Restrict
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!members.length && <CommandEmptyBlock text="No direct reports found." />}
        </div>
      </CommandCard>
    </div>
  )
}

function Projects({
  projects,
  tasks,
  onOpenDocuments,
  onOpenDiscussion,
}: {
  projects: ProjectRecord[]
  tasks: TaskRecord[]
  onOpenDocuments?: (project: ProjectRecord) => void
  onOpenDiscussion?: (project: ProjectRecord) => void
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {projects.map((p) => {
        const related = tasks.filter((t) => t.projectId === p.id && t.status !== 'cancelled')
        const done = related.filter((t) => t.status === 'completed').length
        const open = related.length - done
        const progress = related.length ? Math.round((done / related.length) * 100) : 0
        return (
          <CommandCard key={p.id} title={p.name} subtitle="Assigned project workspace" padded>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-muted">Project completion</span>
              <b className="font-bold text-[#1d4ed8] tabular-nums">{progress}%</b>
            </div>
            <div className="mt-2.5">
              <CommandProgressBar percent={progress} heightClass="h-2" />
            </div>
            <div className="mt-3.5 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="rounded-full bg-[#eff6ff] px-2.5 py-0.5 font-semibold text-[#1d4ed8] tabular-nums">
                {related.length} tasks
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700 tabular-nums">
                {open} open
              </span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700 tabular-nums">
                {done} done
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {onOpenDocuments && (
                <button
                  type="button"
                  onClick={() => onOpenDocuments(p)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-primary transition hover:bg-primary-soft"
                >
                  <Paperclip className="size-3.5" /> Documents
                </button>
              )}
              {onOpenDiscussion && (
                <button
                  type="button"
                  onClick={() => onOpenDiscussion(p)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#bfdbfe] bg-[#eff6ff]/80 px-3 py-2 text-xs font-semibold text-[#1d4ed8] transition hover:bg-[#dbeafe]"
                >
                  <MessagesSquare className="size-3.5" /> Discuss
                </button>
              )}
            </div>
          </CommandCard>
        )
      })}
      {projects.length === 0 && (
        <CommandCard title="Assigned Projects" subtitle="Projects" padded>
          <CommandEmptyBlock text="No projects assigned yet." />
        </CommandCard>
      )}
    </div>
  )
}

function TaskBoard({
  tasks,
  taskFocus,
  setTaskFocus,
  projectName,
  memberName,
  create,
  onOpen,
  onMoveTask,
}: {
  tasks: TaskRecord[]
  taskFocus: 'all' | 'open' | 'high_priority'
  setTaskFocus: (value: 'all' | 'open' | 'high_priority') => void
  projectName: (id: string) => string
  memberName: (id?: string) => string
  create: () => void
  onOpen: (task: TaskRecord) => void
  onMoveTask: (task: TaskRecord, target: KanbanLaneKey) => void
}) {
  const focusedTasks = useMemo(() => {
    if (taskFocus === 'open') return tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled')
    if (taskFocus === 'high_priority') {
      return tasks.filter(
        (t) =>
          (t.priority === 'high' || t.priority === 'critical') &&
          t.status !== 'completed' &&
          t.status !== 'cancelled',
      )
    }
    return tasks
  }, [tasks, taskFocus])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All tasks'],
              ['open', 'Open tasks'],
              ['high_priority', 'High priority'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTaskFocus(key)}
              className={
                'rounded-full px-3 py-1.5 text-xs font-semibold transition ' +
                (taskFocus === key
                  ? 'bg-[#09152b] text-sky-200 shadow-xs'
                  : 'border border-border bg-white text-muted hover:text-text')
              }
            >
              {label}
            </button>
          ))}
        </div>
        <button
          onClick={create}
          className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
        >
          <Plus className="size-3.5" />
          Add task
        </button>
      </div>
      <KanbanBoard
        tasks={focusedTasks}
        projectName={projectName}
        assigneeName={memberName}
        canMoveTo={(task, target) => task.status !== target}
        onMoveTask={onMoveTask}
        onOpenTask={onOpen}
      />
    </div>
  )
}

function ReviewQueue({
  tasks,
  projectName,
  memberName,
  decide,
  onOpen,
}: {
  tasks: TaskRecord[]
  projectName: (id: string) => string
  memberName: (id?: string) => string
  decide: (id: string, approve: boolean) => void
  onOpen: (task: TaskRecord) => void
}) {
  return (
    <CommandCard title="Submissions for Review" subtitle="Inspect submitted posts and files, then approve or request changes" padded>
      {tasks.length ? (
        <div className="divide-y divide-border">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="flex flex-wrap items-center gap-3 py-4 first:pt-0 last:pb-0"
            >
              <button type="button" onClick={() => onOpen(task)} className="min-w-[190px] flex-1 text-left">
                <b className="block text-xs text-[#0f172a] hover:text-[#2563eb]">{task.title}</b>
                <small className="text-[11px] text-muted">
                  {memberName(task.assigneeMembershipId)} · {projectName(task.projectId)}
                </small>
              </button>
              <button
                type="button"
                onClick={() => onOpen(task)}
                className="rounded-xl border border-border bg-white px-3 py-2 text-[11px] font-semibold text-[#1d4ed8] transition hover:bg-[#eff6ff]"
              >
                Inspect work &amp; files
              </button>
              <button
                type="button"
                onClick={() => decide(task.id, false)}
                className="sr-btn-glass rounded-xl px-3 py-2 text-[11px] font-semibold text-text"
              >
                Request changes
              </button>
              <button
                type="button"
                onClick={() => decide(task.id, true)}
                className="rounded-xl bg-emerald-600 px-3.5 py-2 text-[11px] font-semibold text-white transition hover:bg-emerald-700"
              >
                Approve &amp; complete
              </button>
            </div>
          ))}
        </div>
      ) : (
        <CommandEmptyBlock text="Your review queue is clear." />
      )}
    </CommandCard>
  )
}

function Reports({
  members,
  tasks,
  metrics,
  busy,
  onExport,
  courseRequests,
  onCourseExport,
}: {
  members: DirectReport[]
  tasks: TaskRecord[]
  metrics: TaskMetrics | null
  busy: boolean
  onExport: (format: ExportFormat, range?: { from?: string; to?: string }) => void
  courseRequests: CourseRequestRecord[]
  onCourseExport: (format: ExportFormat, filters: CourseReportFilters) => void
}) {
  return (
    <div className="space-y-5">
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <CommandMetricCard
          label="Team members"
          value={members.length}
          hint="Direct reports"
          icon={Users}
          accentClass="bg-primary-soft text-primary ring-teal-400/30"
          barClass="bg-[#0284c7]"
        />
        <CommandMetricCard
          label="Open work"
          value={metrics?.activeTasks ?? tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled').length}
          hint="Active tasks"
          icon={ClipboardList}
          accentClass="bg-bg text-text ring-indigo-400/30"
          barClass="bg-indigo-600"
        />
        <CommandMetricCard
          label="Waiting for review"
          value={metrics?.pendingReview ?? 0}
          hint="In review"
          icon={Check}
          accentClass="bg-emerald-400/15 text-emerald-300 ring-emerald-400/30"
          barClass="bg-emerald-600"
        />
        <CommandMetricCard
          label="On-time rate %"
          value={metrics?.onTimeRatePercent ?? 100}
          hint="UTC deadline compliance"
          icon={BriefcaseBusiness}
          accentClass="bg-sky-50 text-sky-700 ring-sky-300/40"
          barClass="bg-[#0284c7]"
          progressPercent={metrics?.onTimeRatePercent ?? 100}
        />
      </div>
      <ReportExportCard
        title="Monthly Performance & Team Exports"
        subtitle="Filter by month or date range and download reports"
        busy={busy}
        onExport={onExport}
        courseRequests={courseRequests}
        onCourseExport={onCourseExport}
      />
    </div>
  )
}

function ActivityFeed({ activity }: { activity: ActivityItem[] }) {
  return (
    <ActivityLedgerPanel
      activity={activity}
      title="Activity Log"
      subtitle="Recent manager and employee activity in your workspace"
      emptyText="No activity yet."
      roleOptions={['all', 'manager', 'employee']}
    />
  )
}

function CourseRequestsView({
  requests,
  domains,
  busy,
  onDecision,
}: {
  requests: CourseRequestRecord[]
  domains: NonNullable<AuthUser['courseDomains']>
  busy: boolean
  onDecision: (request: CourseRequestRecord, decision: 'approve' | 'reject') => void
}) {
  return (
    <div className="space-y-5">
      <CommandCard title="Your Course Domains" subtitle="Requests are routed by organization and matching course domain." padded>
        <div className="flex flex-wrap gap-2">
          {domains.map((domain) => (
            <span key={domain} className="rounded-full border border-border bg-primary-soft px-3 py-1.5 text-[11px] font-semibold text-primary">
              {getCourseDomainLabel(domain)}
            </span>
          ))}
          {domains.length === 0 && <p className="text-xs text-muted">Ask your organization admin to assign your course domains.</p>}
        </div>
      </CommandCard>
      <div className="apple-glass-stage">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1">
          <div>
            <h3 className="text-sm font-bold tracking-tight text-[#0f172a]">Course Requests</h3>
            <p className="mt-0.5 text-xs text-[#475569]">{requests.length} request{requests.length === 1 ? '' : 's'} assigned to you</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="apple-glass-pill text-amber-700">
              {requests.filter((r) => r.status === 'pending_manager').length} Pending Review
            </span>
            <span className="apple-glass-pill text-emerald-700">
              {requests.filter((r) => r.status === 'approved').length} Assigned
            </span>
          </div>
        </div>
        <div className="space-y-3">
          {requests.map((request) => {
            const pending = request.status === 'pending_manager'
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
                  'apple-glass flex flex-col gap-3.5 rounded-2xl p-4 sm:flex-row sm:items-center ' +
                  (pending ? 'apple-glass-highlight' : '')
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
                    </div>
                    <p className="mt-1 text-xs font-medium text-[#334155]">
                      {request.employee.fullName} <span className="text-[#64748b]">· {request.employee.email}</span>
                    </p>
                    <span className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-white/75 px-2.5 py-1 text-[11px] font-medium text-[#475569]">
                      Requested {new Date(request.requestedAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
                {pending ? (
                  <div className="flex shrink-0 gap-2">
                    <button disabled={busy} onClick={() => onDecision(request, 'reject')} className="sr-btn-glass rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50">Decline</button>
                    <button disabled={busy} onClick={() => onDecision(request, 'approve')} className="sr-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50">Assign course</button>
                  </div>
                ) : (
                  <div className="shrink-0">
                    <CommandStatusPill value={request.status} />
                  </div>
                )}
              </div>
            )
          })}
          {!requests.length && <CommandEmptyBlock text="No course requests are assigned to you." />}
        </div>
      </div>
    </div>
  )
}

function ManagerDialog({
  projects,
  members,
  busy,
  close,
  createTask,
}: {
  kind: 'task'
  projects: ProjectRecord[]
  members: DirectReport[]
  busy: boolean
  close: () => void
  createTask: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <CommandModal
      eyebrow="Manager workspace"
      title="Create a team task"
      subtitle="Assign work in a project you manage."
      titleId="manager-dialog-title"
      onClose={close}
    >
      <form onSubmit={createTask} className="mt-5 space-y-3.5">
        <label className="block text-[11px] font-semibold text-text">
              Task title
              <input
                name="title"
                required
                maxLength={140}
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[11px] font-semibold text-text">
                Project
                <select
                  name="projectId"
                  required
                  disabled={projects.length === 0}
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs disabled:opacity-60"
                >
                  {projects.length === 0 ? (
                    <option value="">No projects assigned</option>
                  ) : (
                    projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))
                  )}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-text">
                Assignee
                <select
                  name="assigneeMembershipId"
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                >
                  <option value="">Unassigned</option>
                  {members.map((member) => (
                    <option key={member.membershipId} value={member.membershipId}>
                      {member.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-text">
                Priority
                <select
                  name="priority"
                  defaultValue="medium"
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
              <label className="text-[11px] font-semibold text-text">
                Due date
                <input
                  name="deadline"
                  type="date"
                  className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
                />
              </label>
            </div>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button type="button" onClick={close} className="sr-btn-glass rounded-xl px-4 py-2.5 text-xs font-semibold text-text">
            Cancel
          </button>
          <button
            disabled={busy || projects.length === 0}
            className="sr-btn-primary rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Create task'}
          </button>
        </div>
      </form>
    </CommandModal>
  )
}
