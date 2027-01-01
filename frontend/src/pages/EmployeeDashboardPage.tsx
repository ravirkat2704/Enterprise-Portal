import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  Activity,
  ArrowRight,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  ClipboardList,
  Clock,
  Download,
  FileBarChart2,
  GraduationCap,
  LayoutDashboard,
  MessagesSquare,
  Paperclip,
  Search,
  UserRound,
} from 'lucide-react'
import {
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
import { KanbanBoard } from '../components/dashboard/KanbanBoard'
import { TaskStructurePanel } from '../components/dashboard/TaskStructurePanel'
import { ProjectDiscussionPanel } from '../components/dashboard/ProjectDiscussionPanel'
import { CourseApprovalHistory } from '../components/dashboard/CourseApprovalHistory'
import { CourseTimeBar } from '../components/dashboard/CourseTimeBar'
import { displayCourseDate, inclusiveCourseDays, previewCourseEnd } from '../lib/courseDates'
import { subscribeToRealtime } from '../lib/realtime'
import { resolveBackendDownloadUrl } from '../services/apiClient'
import { authService } from '../services/authService'
import { courseService } from '../services/courseService'
import type { CourseDurationMonths, CourseRecord, CourseRequestRecord } from '../types/courses'
import {
  workspaceService,
  type ActivityItem,
  type EmployeeProfile,
  type ExportFormat,
  type ProjectRecord,
  type TaskComment,
  type TaskMetrics,
  type TaskRecord,
  type TaskStatus,
} from '../services/workspaceService'
import type { AuthUser } from '../types/auth'
import './SuperadminRevamp.css'

type View = 'Courses' | 'Overview' | 'My projects' | 'Activity' | 'Reports' | 'My profile'

const menu: { name: View; label: string; shortLabel: string; group: string; icon: typeof LayoutDashboard }[] = [
  { name: 'Courses', label: 'Courses', shortLabel: 'Courses', group: 'Workspace', icon: GraduationCap },
  { name: 'Overview', label: 'Overview', shortLabel: 'Overview', group: 'Workspace', icon: LayoutDashboard },
  { name: 'My projects', label: 'Projects', shortLabel: 'Projects', group: 'Workspace', icon: BriefcaseBusiness },
  { name: 'Activity', label: 'Activity Log', shortLabel: 'Activity', group: 'Insights & Profile', icon: Activity },
  { name: 'Reports', label: 'Reports', shortLabel: 'Reports', group: 'Insights & Profile', icon: FileBarChart2 },
  { name: 'My profile', label: 'Profile', shortLabel: 'Profile', group: 'Insights & Profile', icon: UserRound },
]

const primaryMobileTabs: View[] = ['Courses', 'Overview', 'My projects', 'Activity']

export default function EmployeeDashboardPage() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking')
  const [view, setView] = useState<View>('Courses')
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [metrics, setMetrics] = useState<TaskMetrics | null>(null)
  const [profile, setProfile] = useState<EmployeeProfile | null>(null)
  const [query, setQuery] = useState('')
  const [taskFocus, setTaskFocus] = useState<'all' | 'open' | 'priority' | 'review' | 'completed'>('all')
  const [nestedOpen, setNestedOpen] = useState(false)
  const [selected, setSelected] = useState<TaskRecord | null>(null)
  const [discussionProject, setDiscussionProject] = useState<ProjectRecord | null>(null)
  const [comment, setComment] = useState('')
  const [comments, setComments] = useState<TaskComment[]>([])
  const [structureRefresh, setStructureRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [courses, setCourses] = useState<CourseRecord[]>([])
  const [courseRequests, setCourseRequests] = useState<CourseRequestRecord[]>([])
  const [registrationDate, setRegistrationDate] = useState<string | null>(null)
  const [uploadedSubmissions, setUploadedSubmissions] = useState<Set<string>>(() => new Set())

  const noticeTimerRef = useRef<number | null>(null)

  function showNotice(msg: string) {
    setNotice(msg)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(''), 6000)
  }

  const loadWorkspace = useCallback(async (announce = false) => {
    setBusy(true)
    try {
      const results = await Promise.allSettled([
        workspaceService.employeeDashboard().then((data) => setMetrics(data.tasks)),
        workspaceService.employeeTasks().then((data) => setTasks(data.items)),
        workspaceService.employeeProjects().then((data) => setProjects(data.items)),
        workspaceService.employeeActivity().then((data) => setActivity(data.items)),
        workspaceService.employeeProfile().then((data) => setProfile(data.profile)),
      ])
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') showNotice(failed.reason instanceof Error ? failed.reason.message : 'Some workspace data could not be loaded.')
      else if (announce) showNotice('Workspace synced.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to load workspace.')
    } finally {
      setBusy(false)
    }
  }, [])

  const loadCourses = useCallback(async (announce = false) => {
    try {
      const [catalog, requests] = await Promise.all([courseService.catalog(), courseService.myRequests()])
      setCourses(catalog.items)
      setCourseRequests(requests.items)
      setRegistrationDate(requests.registrationDate)
      if (announce) showNotice('Course catalog synced.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Failed to load courses.')
    }
  }, [])

  useEffect(() => {
    let active = true
    authService
      .currentUser()
      .then((account) => {
        if (!active) return
        if (account.role !== 'employee') {
          setAccess('denied')
          return
        }
        setUser(account)
        setAccess('allowed')
        setView(account.organizationId ? 'Overview' : 'Courses')
        if (account.organizationId) void loadWorkspace(false)
      })
      .catch(() => window.location.replace('/login'))
    return () => {
      active = false
    }
  }, [loadCourses, loadWorkspace])

  useEffect(() => {
    if (access === 'allowed' && view === 'Courses') {
      void Promise.resolve().then(() => loadCourses(false))
    }
  }, [access, view, loadCourses])

  useEffect(() => {
    if (access !== 'allowed') return
    let timer: number | undefined
    const unsubscribe = subscribeToRealtime({
      onWorkspaceEvent: (event) => {
        if (event === 'discussion:message') return
        if (timer) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          if (view === 'Courses') void loadCourses(false)
          if (['org:updated', 'org:deleted', 'member:updated', 'course_request:updated'].includes(event)) {
            void authService
              .currentUser(true)
              .then((account) => {
                setUser(account)
                if (account.organizationId) void loadWorkspace(false)
              })
              .catch(() => window.location.replace('/login'))
          } else if (user?.organizationId) {
            void loadWorkspace(false)
          }
        }, 400)
      },
    })
    return () => {
      if (timer) window.clearTimeout(timer)
      unsubscribe()
    }
  }, [access, loadCourses, loadWorkspace, user?.organizationId, view])

  useEffect(() => {
    const openRelatedItem = (event: Event) => {
      const item = (event as CustomEvent<{ entityType?: string; entityId?: string }>).detail
      if (!item?.entityId) return
      if (item.entityType === 'task') {
        const task = tasks.find((candidate) => candidate.id === item.entityId)
        if (task) {
          setView('Overview')
          setSelected(task)
        }
      } else if (item.entityType === 'project') {
        const project = projects.find((candidate) => candidate.id === item.entityId)
        if (project) {
          setView('My projects')
          setDiscussionProject(project)
        }
      }
    }
    window.addEventListener('workspace:notification-open', openRelatedItem)
    return () => window.removeEventListener('workspace:notification-open', openRelatedItem)
  }, [projects, tasks])

  useEffect(() => {
    if (access !== 'allowed') return
    const syncCourseUpdates = () => {
      if (document.visibilityState === 'visible') void loadCourses(false)
    }
    void Promise.resolve().then(syncCourseUpdates)
    const timer = window.setInterval(syncCourseUpdates, 20_000)
    return () => window.clearInterval(timer)
  }, [access, loadCourses])

  useEffect(() => {
    if (!selected) return
    let active = true
    workspaceService
      .taskComments(selected.id)
      .then((res) => {
        if (active) setComments(res.items)
      })
      .catch(() => {
        if (active) setComments([])
      })
    return () => {
      active = false
    }
  }, [selected])

  const projectName = useCallback(
    (id: string) => projects.find((p) => p.id === id)?.name ?? 'Project',
    [projects],
  )

  const deferredQuery = useDeferredValue(query)

  const filteredTasks = useMemo(
    () =>
      tasks.filter((task) =>
        [task.title, projectName(task.projectId), task.priority, task.status]
          .join(' ')
          .toLowerCase()
          .includes(deferredQuery.toLowerCase()),
      ),
    [tasks, projectName, deferredQuery],
  )

  function nextAction(task: TaskRecord): TaskStatus | null {
    if (task.status === 'todo' || task.status === 'changes_requested') return 'in_progress'
    if (task.status === 'in_progress') return 'review'
    return null
  }

  async function changeStatus(task: TaskRecord, status: TaskStatus) {
    setBusy(true)
    try {
      const res = await workspaceService.transitionTaskStatus(task.id, status)
      setTasks((cur) => cur.map((t) => (t.id === task.id ? res.task : t)))
      setSelected((cur) => (cur?.id === task.id ? res.task : cur))
      showNotice(`Task moved to ${status.replaceAll('_', ' ')}.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not update task status.')
    } finally {
      setBusy(false)
    }
  }

  async function requestCourse(course: CourseRecord, durationMonths: CourseDurationMonths) {
    setBusy(true)
    try {
      const result = await courseService.request(course.id, durationMonths)
      setCourseRequests((current) => [result.request, ...current])
      showNotice(`Request sent for ${course.name}.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not request this course.')
    } finally {
      setBusy(false)
    }
  }

  async function submitWork(stagedFile?: File, onUploaded?: () => void) {
    if (!selected) return
    const text = comment.trim()
    if (!text && !stagedFile && !uploadedSubmissions.has(selected.id)) return
    if (stagedFile) {
      const allowedExt = /\.(pdf|png|jpe?g|webp|txt|csv|docx?|xlsx?)$/i
      if (!allowedExt.test(stagedFile.name)) {
        showNotice('Unsupported file type. Allowed: PDF, PNG, JPEG, WEBP, TXT, CSV, DOCX, XLSX.')
        return
      }
      if (stagedFile.size > 10 * 1024 * 1024) {
        showNotice('Attachment must be 10 MB or smaller.')
        return
      }
    }
    setBusy(true)
    try {
      if (stagedFile) {
        await workspaceService.uploadTaskAttachment(selected.id, stagedFile)
        setUploadedSubmissions((current) => new Set(current).add(selected.id))
        onUploaded?.()
      }
      if (text) {
        const res = await workspaceService.addTaskComment(selected.id, text)
        setUploadedSubmissions((current) => new Set(current).add(selected.id))
        onUploaded?.()
        setComments((cur) => [...cur, res.comment])
        setComment('')
      }
      let latest = selected
      if (latest.status === 'todo' || latest.status === 'changes_requested') {
        const inProg = await workspaceService.transitionTaskStatus(latest.id, 'in_progress')
        latest = inProg.task
        setSelected(latest)
        setTasks((current) => current.map((task) => task.id === latest.id ? latest : task))
      }
      if (latest.status === 'in_progress') {
        const rev = await workspaceService.transitionTaskStatus(latest.id, 'review')
        latest = rev.task
      }
      setTasks((cur) => cur.map((t) => (t.id === latest.id ? latest : t)))
      setSelected(latest)
      setStructureRefresh((n) => n + 1)
      setUploadedSubmissions((current) => {
        const next = new Set(current)
        next.delete(latest.id)
        return next
      })
      showNotice('Work sent to your Manager for review.')
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Could not send work.')
    } finally {
      setBusy(false)
    }
  }

  async function handleExport(format: ExportFormat = 'CSV', range?: { from?: string; to?: string }) {
    setBusy(true)
    try {
      const job = await workspaceService.employeeExportReport(format, range)
      window.open(resolveBackendDownloadUrl(job.downloadUrl), '_blank', 'noopener,noreferrer')
      showNotice(`${format} report downloaded.`)
    } catch (cause) {
      showNotice(cause instanceof Error ? cause.message : 'Export failed.')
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

  if (access === 'checking') {
    return (
      <CommandCheckingScreen
        title="Loading Your Workspace"
        subtitle="Verifying Employee session…"
      />
    )
  }
  if (access === 'denied') {
    return (
      <CommandDeniedScreen
        title="Employee access required"
        description="Sign in with an Employee account to view your assigned work."
      />
    )
  }

  const activeCount = tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled').length
  const navItems = menu.filter((item) => user?.organizationId || item.name === 'Courses')

  return (
    <>
      <CommandShell
        brandTitle={user?.organizationName || 'Enterprise'}
        brandSubtitle="My Workspace"
        brandIcon={BriefcaseBusiness}
        scopeBadge="Personal Scope"
        scopeHint={user?.organizationId ? 'Tasks and course requests assigned to you' : 'Browse courses and request a place'}
        scopeMeta={user?.organizationId ? `${activeCount} open` : 'Course catalog'}
        navLabel="Employee navigation"
        navItems={navItems}
        primaryMobileTabs={primaryMobileTabs}
        activeSection={view}
        onSelectSection={(next) => {
          setView(next)
          setQuery('')
        }}
        breadcrumbRoot="My workspace"
        user={user}
        fallbackUserLabel="Employee"
        roleLabel="Employee"
        busy={busy}
        onRefresh={() => void (user?.organizationId ? loadWorkspace(true) : loadCourses(true))}
        notice={notice}
        onDismissNotice={() => setNotice('')}
        onSignOut={() => void signOut()}
        quickSheetActions={[
          {
            label: 'Course Catalog',
            icon: GraduationCap,
            primary: !user?.organizationId,
            onClick: () => setView('Courses'),
          },
          ...(user?.organizationId ? [
          {
            label: 'Export CSV',
            icon: Download,
            primary: false,
            onClick: () => void handleExport('CSV'),
          },
          {
            label: 'My Tasks',
            icon: ClipboardList,
            onClick: () => {
              setTaskFocus('open')
              setNestedOpen(true)
              setView('Overview')
            },
          },
          ] : []),
        ]}
      >
        {view === 'Courses' && (
          <CoursesView
            courses={courses}
            requests={courseRequests}
            registrationDate={registrationDate}
            busy={busy}
            organizationAssigned={Boolean(user?.organizationId)}
            onRequest={requestCourse}
          />
        )}
        {view === 'Overview' && (
          <div className="space-y-6">
          <CourseApprovalHistory requests={courseRequests} employeeView />
          <Overview
            user={user}
            tasks={tasks}
            filteredTasks={filteredTasks}
            projectName={projectName}
            search={query}
            setSearch={setQuery}
            taskFocus={taskFocus}
            setTaskFocus={setTaskFocus}
            nestedOpen={nestedOpen}
            setNestedOpen={setNestedOpen}
            go={setView}
            openTask={setSelected}
            nextAction={nextAction}
            update={changeStatus}
          />
          </div>
        )}
        {view === 'My projects' && <MyProjects projects={projects} tasks={tasks} onDiscuss={setDiscussionProject} />}
        {view === 'Activity' && <ActivityFeed activity={activity} />}
        {view === 'Reports' && (
          <Reports metrics={metrics} tasks={tasks} onExport={handleExport} />
        )}
        {view === 'My profile' && (
          <AccountProfileCard
            user={user}
            onUpdated={setUser}
            onNotice={showNotice}
            title="Account Profile"
            subtitle="Manage your profile photo, contact number, designation, and city in one place"
            city={profile?.city ?? ''}
            onSaveExtra={user?.organizationId ? async (payload) => {
              const res = await workspaceService.updateEmployeeProfile({
                firstName: payload.firstName,
                lastName: payload.lastName,
                phone: payload.phone || undefined,
                city: payload.city || undefined,
              })
              setProfile(res.profile)
            } : undefined}
          />
        )}
      </CommandShell>

      {selected && (
        <TaskDialog
          key={selected.id}
          hasPendingSubmission={uploadedSubmissions.has(selected.id)}
          task={tasks.find((task) => task.id === selected.id) || selected}
          candidateTasks={tasks.filter((task) => task.projectId === selected.projectId)}
          projectName={projectName(selected.projectId)}
          close={() => {
            setSelected(null)
            setComments([])
            setComment('')
          }}
          busy={busy}
          comment={comment}
          setComment={setComment}
          comments={comments}
          onSendWork={submitWork}
          refreshToken={structureRefresh}
        />
      )}
      {discussionProject && (
        <ProjectDiscussionPanel
          projectId={discussionProject.id}
          projectName={discussionProject.name}
          projects={projects}
          onSelectProject={(id) => {
            const found = projects.find((p) => p.id === id)
            if (found) setDiscussionProject(found)
          }}
          scopeNote="Your department & project team · Manager & Admin"
          currentUser={user}
          onClose={() => setDiscussionProject(null)}
        />
      )}
      {user?.organizationId && projects.length > 0 && !discussionProject && (
        <button
          type="button"
          onClick={() => setDiscussionProject(projects[0]!)}
          aria-label="Open live team chat"
          className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#09152b] via-[#1d4ed8] to-[#2563eb] px-4 py-3 text-xs font-bold text-white shadow-[0_12px_30px_-6px_rgba(37,99,235,0.55)] ring-2 ring-white/80 transition hover:-translate-y-0.5 sm:bottom-6 sm:right-6"
        >
          <MessagesSquare className="size-4 text-sky-200" />
          <span className="hidden sm:inline">Live Team Chat</span>
          <span className="sm:hidden">Chat</span>
        </button>
      )}
    </>
  )
}

function CoursesView({
  courses,
  requests,
  registrationDate,
  busy,
  organizationAssigned,
  onRequest,
}: {
  courses: CourseRecord[]
  requests: CourseRequestRecord[]
  registrationDate: string | null
  busy: boolean
  organizationAssigned: boolean
  onRequest: (course: CourseRecord, durationMonths: CourseDurationMonths) => void
}) {
  const [selectedDurations, setSelectedDurations] = useState<Record<string, CourseDurationMonths>>({})
  const formatPrice = (course: CourseRecord) => course.priceAmount === null
    ? 'Price not set'
    : course.priceAmount === 0
      ? 'Free'
      : new Intl.NumberFormat('en-IN', { style: 'currency', currency: course.currency, maximumFractionDigits: 2 }).format(course.priceAmount)

  const statusLabel = (status: CourseRequestRecord['status']) => ({
    pending_routing: 'Waiting for organization routing',
    pending_manager: 'Waiting for manager review',
    approved: 'Assigned',
    rejected: 'Declined',
  })[status]
  const activeRequest = requests.find((request) => request.status === 'pending_routing' || request.status === 'pending_manager' ||
    (request.status === 'approved' && request.dates?.status !== 'completed'))

  return (
    <div className="space-y-5">
      {!organizationAssigned && (
        <div className="rounded-2xl border border-border bg-primary-soft px-4 py-3 text-xs leading-5 text-text">
          Choose a course to send a request. The platform team will route your account to an organization before its admin and matching manager review it.
        </div>
      )}
      <div className="apple-glass-stage">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <h3 className="text-sm font-bold tracking-tight text-[#0f172a]">Available Learning Tracks</h3>
            <p className="mt-0.5 text-xs text-[#475569]">Select a course and duration to submit an enrollment request.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="apple-glass-pill">{courses.length} Courses</span>
            {activeRequest && (
              <span className="apple-glass-pill text-[#1d4ed8]">Active: {activeRequest.course?.name ?? '1 Request'}</span>
            )}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {courses.map((course) => {
            const existing = activeRequest?.course?.id === course.id ? activeRequest : undefined
            const unavailable = Boolean(activeRequest && !existing)
            return (
              <div
                key={course.id}
                aria-disabled={unavailable}
                className={
                  'apple-glass flex flex-col justify-between rounded-2xl p-5 ' +
                  (existing ? 'apple-glass-highlight ' : '') +
                  (unavailable ? 'pointer-events-none select-none opacity-60' : '')
                }
              >
                <div className="mb-4 border-b border-white/60 pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-block rounded-full bg-[#3b82f6]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1d4ed8]">
                        {course.code}
                      </span>
                      <h3 className="mt-1.5 text-sm font-bold text-[#0f172a]">{course.name}</h3>
                    </div>
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#3b82f6]/15 to-[#0284c7]/20 text-[#1d4ed8]">
                      <GraduationCap className="size-4" />
                    </span>
                  </div>
                  <p className={'mt-1.5 text-xs leading-5 text-[#475569] ' + (unavailable ? 'blur-[2px]' : '')}>
                    {course.description || 'Professional learning course'}
                  </p>
                </div>

                <div className={'flex flex-1 flex-col gap-4 ' + (unavailable ? 'blur-[2px]' : '')}>
                  <div className="flex items-center justify-between rounded-xl border border-white/80 bg-white/65 px-4 py-3 backdrop-blur-sm">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-[#475569]">Course price</span>
                    <b className="text-lg font-extrabold text-[#0f172a] tabular-nums">{formatPrice(course)}</b>
                  </div>
                  {existing ? (
                    <div className="rounded-xl border border-[#3b82f6]/25 bg-[#eff6ff]/85 px-3.5 py-3 text-[11px] font-semibold text-[#1d4ed8] backdrop-blur-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span>{statusLabel(existing.status)}</span>
                        <span className="apple-glass-pill">{existing.durationMonths} {existing.durationMonths === 1 ? 'mo' : 'mos'}</span>
                      </div>
                      {existing.organization?.name ? <span className="block pt-1.5 font-medium text-[#0f172a]">{existing.organization.name}</span> : null}
                      {existing.manager?.fullName && existing.managerIsAssignable !== false ? <span className="block pt-1 font-normal text-[#0f172a]">Your manager: {existing.manager.fullName}</span> : null}
                      {existing.dates && <div className="mt-3 space-y-2 text-[#0f172a]">
                        <p>Start: {displayCourseDate(existing.dates.startDate)} · End: {displayCourseDate(existing.dates.endDate)}</p>
                        <CourseTimeBar {...existing.dates} />
                      </div>}
                    </div>
                  ) : (
                    !unavailable && (
                      <div className="mt-auto space-y-2.5">
                        <label className="block text-[11px] font-semibold text-[#0f172a]">
                          Course duration
                          <select
                            value={selectedDurations[course.id] ?? 1}
                            onChange={(event) => setSelectedDurations((current) => ({ ...current, [course.id]: Number(event.target.value) as CourseDurationMonths }))}
                            className="sr-input mt-1.5 block h-10 w-full rounded-xl border px-3 text-xs"
                          >
                            {[1, 2, 3, 4, 5, 6].map((months) => <option key={months} value={months}>{months} {months === 1 ? 'month' : 'months'}</option>)}
                          </select>
                        </label>
                        <div className="rounded-xl border border-border bg-white/70 p-3 text-[11px] text-text">
                          <p className="font-semibold">Course dates</p>
                          {registrationDate ? <>
                            <p className="mt-1">Start: {displayCourseDate(registrationDate)}</p>
                            <p>End: {displayCourseDate(previewCourseEnd(registrationDate, selectedDurations[course.id] ?? 1))}</p>
                            <p>Total days: {inclusiveCourseDays(registrationDate, previewCourseEnd(registrationDate, selectedDurations[course.id] ?? 1))}</p>
                          </> : <p>Registration date needs review.</p>}
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRequest(course, selectedDurations[course.id] ?? 1)}
                          className="sr-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold disabled:opacity-50"
                        >
                          Request course <span className="rounded-lg bg-white/20 px-2 py-0.5 text-white">{formatPrice(course)}</span>
                        </button>
                      </div>
                    )
                  )}
                  {!unavailable && <p className="text-[10px] leading-4 text-[#475569]">Requesting a course does not process a payment.</p>}
                </div>
              </div>
            )
          })}
        </div>
      </div>
      {!courses.length && <CommandEmptyBlock text="The course catalog is not available right now." />}
      {!!requests.length && (
        <CommandCard
          title="My Course Requests"
          subtitle="Track your request and assignment status"
          action={<span className="apple-glass-pill">{requests.length} Request{requests.length === 1 ? '' : 's'}</span>}
        >
          <div className="apple-glass-stage m-4">
            <div className="space-y-3">
              {requests.map((request) => {
                const formattedPrice = request.priceAmountAtRequest === 0
                  ? 'Free'
                  : request.priceAmountAtRequest === null
                    ? 'Price unavailable'
                    : new Intl.NumberFormat('en-IN', { style: 'currency', currency: request.currency, maximumFractionDigits: 2 }).format(request.priceAmountAtRequest)
                const step = request.status === 'pending_routing' ? 1 : request.status === 'pending_manager' ? 2 : 3
                return (
                  <div key={request.id} className="apple-glass rounded-2xl p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="text-sm font-bold text-[#0f172a]">{request.course?.name ?? 'Course request'}</b>
                          <span className="apple-glass-pill">
                            <Clock className="size-3 text-[#3b82f6]" />
                            {request.durationMonths} {request.durationMonths === 1 ? 'month' : 'months'}
                          </span>
                          <span className="apple-glass-pill tabular-nums">{formattedPrice}</span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="inline-flex items-center gap-1 rounded-lg bg-white/75 px-2.5 py-1 font-medium text-[#1e293b]">
                            <Building2 className="size-3 text-[#3b82f6]" />
                            {request.organization?.name ?? 'Awaiting organization'}
                          </span>
                          {request.manager?.fullName && request.managerIsAssignable !== false && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] px-2.5 py-1 font-semibold text-[#1d4ed8]">
                              Your manager: {request.manager.fullName}
                            </span>
                          )}
                        </div>
                        {request.dates && (
                          <div className="mt-2 grid gap-1 text-[11px] text-text sm:grid-cols-2 lg:grid-cols-4">
                            <span>Start: {displayCourseDate(request.dates.startDate)}</span>
                            <span>End: {displayCourseDate(request.dates.endDate)}</span>
                            <span>Total days: {request.dates.totalDays}</span>
                            <span>Days left: {request.dates.daysLeft}</span>
                          </div>
                        )}
                        {request.status === 'pending_manager' && request.managerIsAssignable === false && (
                          <p className="mt-2 rounded-lg bg-amber-100/90 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                            Your manager is unavailable. Your organization admin will reassign this request.
                          </p>
                        )}
                      </div>
                      <CommandStatusPill value={statusLabel(request.status)} />
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-1.5 border-t border-white/60 pt-3 text-[10px] font-semibold sm:grid-cols-3 sm:gap-2">
                      <div className="flex items-center gap-1.5 text-[#1d4ed8]">
                        <span className="size-2 rounded-full bg-[#3b82f6]" />
                        1. Submitted
                      </div>
                      <div className={'flex items-center gap-1.5 ' + (step >= 2 ? 'text-[#1d4ed8]' : 'text-[#64748b]')}>
                        <span className={'size-2 rounded-full ' + (step >= 2 ? 'bg-[#3b82f6]' : 'bg-slate-300')} />
                        2. Org & Manager
                      </div>
                      <div className={'flex items-center gap-1.5 ' + (step >= 3 ? (request.status === 'rejected' ? 'text-rose-700' : 'text-emerald-700') : 'text-[#64748b]')}>
                        <span className={'size-2 rounded-full ' + (step >= 3 ? (request.status === 'rejected' ? 'bg-rose-500' : 'bg-emerald-500') : 'bg-slate-300')} />
                        3. {request.status === 'rejected' ? 'Declined' : 'Assigned'}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </CommandCard>
      )}
    </div>
  )
}

function Overview({
  user,
  tasks,
  filteredTasks,
  projectName,
  search,
  setSearch,
  taskFocus,
  setTaskFocus,
  nestedOpen,
  setNestedOpen,
  go,
  openTask,
  nextAction,
  update,
}: {
  user: AuthUser | null
  tasks: TaskRecord[]
  filteredTasks: TaskRecord[]
  projectName: (id: string) => string
  search: string
  setSearch: (value: string) => void
  taskFocus: 'all' | 'open' | 'priority' | 'review' | 'completed'
  setTaskFocus: (value: 'all' | 'open' | 'priority' | 'review' | 'completed') => void
  nestedOpen: boolean
  setNestedOpen: (value: boolean) => void
  go: (view: View) => void
  openTask: (task: TaskRecord) => void
  nextAction: (task: TaskRecord) => TaskStatus | null
  update: (task: TaskRecord, status: TaskStatus) => void
}) {
  const active = tasks.filter((task) => task.status !== 'completed' && task.status !== 'cancelled')
  const toggleFocus = (focus: 'open' | 'priority' | 'review' | 'completed') => {
    if (nestedOpen && taskFocus === focus) {
      setNestedOpen(false)
      return
    }
    setTaskFocus(focus)
    setNestedOpen(true)
  }

  return (
    <div className="space-y-6">
      <section className="sr-hero-banner pb-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <span className="font-mono-meta inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              <MeridianMark className="size-3" />
              Personal Workspace
            </span>
            <h2 className="font-display mt-2 text-2xl font-medium tracking-tight text-text sm:text-[1.85rem]">
              A clear plan for today, {user?.fullName?.split(' ')[0] || 'there'}
            </h2>
            <p className="mt-1.5 max-w-xl text-xs leading-5 text-muted">
              You have <b className="font-semibold text-text">{active.length} open tasks</b> assigned and{' '}
              <b className="font-semibold text-text">{tasks.filter((t) => t.status === 'review').length} awaiting review</b>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => toggleFocus('open')}
              className="sr-btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs"
            >
              <ClipboardList className="size-3.5" />
              {nestedOpen ? 'Hide task board' : 'Open my board'}
            </button>
            <button
              onClick={() => go('Reports')}
              className="sr-btn-glass inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium"
            >
              <FileBarChart2 className="size-3.5 text-primary" />
              My metrics
            </button>
          </div>
        </div>
      </section>

      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <CommandMetricCard
          label="My open tasks"
          value={active.length}
          hint="Assigned to you"
          icon={ClipboardList}
          accentClass="bg-primary-soft text-primary ring-teal-400/30"
          barClass="bg-[#0284c7]"
          onClick={() => toggleFocus('open')}
          actionLabel={nestedOpen && taskFocus === 'open' ? 'Hide' : 'Open here'}
        />
        <CommandMetricCard
          label="Priority work"
          value={active.filter((t) => t.priority === 'high' || t.priority === 'critical').length}
          hint="High / critical tasks"
          icon={CalendarDays}
          accentClass="bg-amber-400/15 text-amber-300 ring-amber-400/30"
          barClass="bg-amber-500"
          onClick={() => toggleFocus('priority')}
          actionLabel={nestedOpen && taskFocus === 'priority' ? 'Hide' : 'Open here'}
        />
        <CommandMetricCard
          label="In review"
          value={tasks.filter((t) => t.status === 'review').length}
          hint="Waiting for Manager"
          icon={Check}
          accentClass="bg-bg text-text ring-indigo-400/30"
          barClass="bg-indigo-600"
          onClick={() => toggleFocus('review')}
          actionLabel={nestedOpen && taskFocus === 'review' ? 'Hide' : 'Open here'}
        />
        <CommandMetricCard
          label="Completed"
          value={tasks.filter((t) => t.status === 'completed').length}
          hint="Your finished work"
          icon={Activity}
          accentClass="bg-emerald-400/15 text-emerald-300 ring-emerald-400/30"
          barClass="bg-emerald-600"
          onClick={() => toggleFocus('completed')}
          actionLabel={nestedOpen && taskFocus === 'completed' ? 'Hide' : 'Open here'}
        />
      </div>

      {nestedOpen && (
        <CommandCard
          title="Assigned Tasks"
          subtitle="Nested task workspace — click any task card to submit work or view history"
          action={
            <button
              type="button"
              onClick={() => setNestedOpen(false)}
              className="sr-btn-glass rounded-xl px-3 py-1.5 text-xs font-semibold text-text"
            >
              Close
            </button>
          }
          padded
        >
          <MyTasks
            tasks={filteredTasks}
            taskFocus={taskFocus}
            setTaskFocus={setTaskFocus}
            projectName={projectName}
            search={search}
            setSearch={setSearch}
            openTask={openTask}
            nextAction={nextAction}
            update={update}
          />
        </CommandCard>
      )}

      {/* 8/4 Chart Split */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <CommandCard title="Priority Breakdown" subtitle="Active workload by priority" padded>
            <GlassBarChart
              items={[
                { label: 'Critical', value: active.filter((t) => t.priority === 'critical').length, colorClass: 'bg-[#60a5fa]' },
                { label: 'High', value: active.filter((t) => t.priority === 'high').length, colorClass: 'bg-[#0284c7]' },
                { label: 'Medium', value: active.filter((t) => t.priority === 'medium').length, colorClass: 'bg-[#3b82f6]' },
                { label: 'Low', value: active.filter((t) => t.priority === 'low').length, colorClass: 'bg-[#60a5fa]' },
              ]}
            />
          </CommandCard>
        </div>

        <div className="lg:col-span-4">
          <CommandCard title="My Task Distribution" subtitle="Breakdown by workflow stage" padded>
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
          title="My Day — Active Tasks"
          subtitle="Your next assigned items"
          action={
            <button
              onClick={() => toggleFocus('open')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary-soft"
            >
              Open board <ArrowRight className="size-3.5" />
            </button>
          }
          padded
        >
          <div className="space-y-2.5">
            {active.slice(0, 5).map((task) => (
              <button
                key={task.id}
                onClick={() => openTask(task)}
                className="flex w-full items-center gap-3 rounded-xl border border-border bg-surface p-3.5 text-left transition hover:border-primary/40"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                  <ClipboardList className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-xs font-semibold text-text">{task.title}</b>
                  <small className="text-[11px] text-muted">
                    {projectName(task.projectId)} ·{' '}
                    {task.deadline ? `due ${new Date(task.deadline).toLocaleDateString()}` : 'No due date'}
                  </small>
                </span>
                <CommandStatusPill value={task.status} />
              </button>
            ))}
          </div>
          {active.length === 0 && <CommandEmptyBlock text="No open tasks." />}
        </CommandCard>

        <CommandCard title="Task Workflow" subtitle="Progress your assigned work" padded>
          <div className="space-y-3.5">
            {[
              ['01', 'Start work', 'To Do → In Progress'],
              ['02', 'Submit for review', 'In Progress → Review'],
              ['03', 'Respond to feedback', 'Changes requested → In Progress'],
            ].map(([number, title, detail]) => (
              <div key={number} className="flex items-center gap-3">
                <span className="font-mono-meta grid size-7 shrink-0 place-items-center rounded-lg bg-primary-soft text-[11px] font-bold text-primary">
                  {number}
                </span>
                <span>
                  <b className="block text-xs font-semibold text-text">{title}</b>
                  <small className="text-[11px] text-muted">{detail}</small>
                </span>
              </div>
            ))}
          </div>
          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-4 text-amber-800">
            Your Manager decides whether submitted work is complete or needs changes.
          </p>
        </CommandCard>
      </div>
    </div>
  )
}

function MyTasks({
  tasks,
  taskFocus,
  setTaskFocus,
  projectName,
  search,
  setSearch,
  openTask,
  nextAction,
  update,
}: {
  tasks: TaskRecord[]
  taskFocus: 'all' | 'open' | 'priority' | 'review' | 'completed'
  setTaskFocus: (value: 'all' | 'open' | 'priority' | 'review' | 'completed') => void
  projectName: (id: string) => string
  search: string
  setSearch: (value: string) => void
  openTask: (task: TaskRecord) => void
  nextAction: (task: TaskRecord) => TaskStatus | null
  update: (task: TaskRecord, status: TaskStatus) => void
}) {
  const focusedTasks = useMemo(() => {
    if (taskFocus === 'open') return tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled')
    if (taskFocus === 'priority') {
      return tasks.filter(
        (t) =>
          (t.priority === 'high' || t.priority === 'critical') &&
          t.status !== 'completed' &&
          t.status !== 'cancelled',
      )
    }
    if (taskFocus === 'review') return tasks.filter((t) => t.status === 'review')
    if (taskFocus === 'completed') return tasks.filter((t) => t.status === 'completed')
    return tasks
  }, [tasks, taskFocus])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative w-full min-w-0 flex-1 sm:max-w-md">
          <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search your tasks or projects…"
            className="sr-input h-10 w-full rounded-xl border border-border pl-10 pr-3 text-xs shadow-xs"
          />
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All'],
              ['open', 'Open'],
              ['priority', 'High priority'],
              ['review', 'In review'],
              ['completed', 'Completed'],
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
      </div>
      <KanbanBoard
        tasks={focusedTasks}
        projectName={projectName}
        canMoveTo={(task, target) => nextAction(task) === target}
        onMoveTask={(task, target) => update(task, target)}
        onOpenTask={openTask}
      />
    </div>
  )
}

function MyProjects({ projects, tasks, onDiscuss }: { projects: ProjectRecord[]; tasks: TaskRecord[]; onDiscuss: (project: ProjectRecord) => void }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {projects.map((p) => {
        const list = tasks.filter((t) => t.projectId === p.id && t.status !== 'cancelled')
        const done = list.filter((t) => t.status === 'completed').length
        const open = list.length - done
        const progress = list.length ? Math.round((done / list.length) * 100) : 0
        return (
          <CommandCard key={p.id} title={p.name} subtitle="Assigned project workspace" padded>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-muted">Your task completion</span>
              <b className="font-bold text-[#1d4ed8] tabular-nums">{progress}%</b>
            </div>
            <div className="mt-2.5">
              <CommandProgressBar percent={progress} heightClass="h-2" />
            </div>
            <div className="mt-3.5 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="rounded-full bg-[#eff6ff] px-2.5 py-0.5 font-semibold text-[#1d4ed8] tabular-nums">
                {list.length} assigned
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700 tabular-nums">
                {open} open
              </span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700 tabular-nums">
                {done} done
              </span>
            </div>
            <button
              type="button"
              onClick={() => onDiscuss(p)}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#bfdbfe] bg-[#eff6ff]/80 px-3.5 py-2.5 text-xs font-semibold text-[#1d4ed8] transition hover:bg-[#dbeafe]"
            >
              <MessagesSquare className="size-4" />
              Open Team Discussion
            </button>
          </CommandCard>
        )
      })}
      {projects.length === 0 && (
        <CommandCard title="My Projects" subtitle="Projects" padded>
          <p className="text-xs text-muted">No projects assigned yet.</p>
        </CommandCard>
      )}
    </div>
  )
}

function ActivityFeed({ activity }: { activity: ActivityItem[] }) {
  return (
    <ActivityLedgerPanel
      activity={activity}
      title="Activity Log"
      subtitle="Your own login and task activity trail"
      emptyText="No activity yet."
    />
  )
}

function Reports({
  metrics,
  tasks,
  onExport,
}: {
  metrics: TaskMetrics | null
  tasks: TaskRecord[]
  onExport: (format: ExportFormat, range?: { from?: string; to?: string }) => void
}) {
  return (
    <div className="space-y-5">
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <CommandMetricCard
          label="Tasks completed"
          value={metrics?.completedTasks ?? 0}
          hint="Your completed work"
          icon={Check}
          accentClass="bg-emerald-50 text-emerald-700 ring-emerald-200"
          barClass="bg-emerald-600"
        />
        <CommandMetricCard
          label="Open tasks"
          value={metrics?.activeTasks ?? 0}
          hint="Current tasks"
          icon={ClipboardList}
          accentClass="bg-primary-soft text-primary ring-blue-200"
          barClass="bg-[#0284c7]"
        />
        <CommandMetricCard
          label="On-time rate %"
          value={metrics?.onTimeRatePercent ?? 100}
          hint="Personal metrics (non-ranking)"
          icon={CalendarDays}
          accentClass="bg-bg text-text ring-indigo-200"
          barClass="bg-indigo-600"
          progressPercent={metrics?.onTimeRatePercent ?? 100}
        />
        <CommandMetricCard
          label="Assigned total"
          value={metrics?.totalTasks ?? tasks.length}
          hint="Your tasks only"
          icon={BriefcaseBusiness}
          accentClass="bg-sky-50 text-sky-700 ring-sky-200"
          barClass="bg-[#0284c7]"
        />
      </div>
      <ReportExportCard
        title="Monthly Performance & Task Report"
        subtitle="Select a date window and download in your preferred format"
        onExport={onExport}
      />
    </div>
  )
}



function TaskDialog({
  hasPendingSubmission,
  task,
  candidateTasks,
  projectName,
  close,
  busy,
  comment,
  setComment,
  comments,
  onSendWork,
  refreshToken,
}: {
  hasPendingSubmission: boolean
  task: TaskRecord
  candidateTasks: TaskRecord[]
  projectName: string
  close: () => void
  busy: boolean
  comment: string
  setComment: (value: string) => void
  comments: TaskComment[]
  onSendWork: (stagedFile?: File, onUploaded?: () => void) => Promise<void>
  refreshToken: number
}) {
  const [stagedFile, setStagedFile] = useState<File | undefined>(undefined)
  const [uploadedFilePending, setUploadedFilePending] = useState(hasPendingSubmission)
  const isCompleted = task.status === 'completed'
  const isReview = task.status === 'review'
  const canSend = !isCompleted && !isReview && (comment.trim().length > 0 || Boolean(stagedFile) || uploadedFilePending)

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSend || busy) return
    const fileToSend = stagedFile
    await onSendWork(fileToSend, () => {
      setStagedFile(undefined)
      setUploadedFilePending(true)
    })
  }

  return (
    <CommandModal
      eyebrow={projectName}
      title={task.title}
      subtitle={task.description}
      titleId="task-title"
      closeLabel="Close task details"
      maxWidthClass="max-w-2xl max-h-[90svh] overflow-y-auto"
      onClose={close}
    >
      <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-2xl border border-border bg-slate-50/80 p-3.5 text-xs sm:grid-cols-3">
        <span>
          <small className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Status</small>
          <b className="capitalize text-[#0f172a]">{task.status.replaceAll('_', ' ')}</b>
        </span>
        <span>
          <small className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Due date</small>
          <b className="text-[#0f172a]">{task.deadline ? new Date(task.deadline).toLocaleDateString() : 'Not set'}</b>
        </span>
        <span>
          <small className="block text-[10px] font-semibold uppercase tracking-wider text-muted">Priority</small>
          <b className="capitalize text-[#0f172a]">{task.priority}</b>
        </span>
      </div>

      {isCompleted && (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          Completed &amp; Approved{task.updatedAt ? ` on ${new Date(task.updatedAt).toLocaleDateString()}` : ''}. Showing total task history below.
        </div>
      )}

      {isReview && (
        <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">
          Submitted for Manager review. Your post and uploaded documents are visible to your Manager.
        </div>
      )}

      {task.status === 'changes_requested' && task.reviewComment && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <b className="block font-bold">Manager requested changes:</b>
          <span className="mt-0.5 block">{task.reviewComment}</span>
        </div>
      )}

      {!isCompleted && !isReview && (
        <form onSubmit={(event) => void handleSend(event)} className="mt-5 space-y-3 rounded-2xl border border-border bg-slate-50/70 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[#0f172a]">Submit Work</h3>
            <span className="text-[10px] font-medium text-muted">Add a post or attach a file to send</span>
          </div>
          <textarea
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Write your work update or submission notes..."
            className="sr-input w-full rounded-xl border border-border p-3 text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <label className="sr-btn-glass inline-flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-text">
              <Paperclip className="size-3.5 shrink-0 text-primary" />
              <span className="truncate">
                {stagedFile ? stagedFile.name : 'Attach file (PDF, Image, CSV, DOCX, XLSX)'}
              </span>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) setStagedFile(file)
                  event.target.value = ''
                }}
              />
            </label>
            <div className="flex items-center gap-2">
              {stagedFile && (
                <button
                  type="button"
                  onClick={() => setStagedFile(undefined)}
                  className="rounded-lg px-2 py-1 text-[11px] font-semibold text-muted hover:bg-white hover:text-text"
                >
                  Clear file
                </button>
              )}
              <button
                type="submit"
                disabled={busy || !canSend}
                className="sr-btn-primary rounded-xl px-5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? 'Sending…' : 'Send'}
              </button>
            </div>
          </div>
        </form>
      )}

      {!isCompleted && comments.length > 0 && (
        <section className="mt-5 rounded-2xl border border-border bg-slate-50/70 p-4">
          <h3 className="text-xs font-bold text-[#0f172a]">Submitted Posts ({comments.length})</h3>
          <div className="mt-2.5 space-y-2">
            {comments.map((c) => (
              <div key={c.id} className="rounded-xl border border-border bg-white p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <b className="text-[#0f172a]">{c.authorName}</b>
                  <small className="text-[10px] text-muted">{new Date(c.createdAt).toLocaleString()}</small>
                </div>
                <p className="mt-1 whitespace-pre-wrap leading-5 text-[#334155]">{c.body}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <TaskStructurePanel
        task={task}
        candidateTasks={candidateTasks}
        canManage={false}
        showSubmissions={isCompleted}
        readOnlyHistoryOnly={isCompleted}
        refreshToken={refreshToken}
      />
    </CommandModal>
  )
}
