import { startTransition, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { isSafeAvatarUrl } from '../../lib/utils'
import { CourseReportControls, type CourseExportFormat } from './CourseProgressReports'
import type { CourseReportFilters, CourseRequestRecord } from '../../types/courses'
import {
  ArrowRight,
  Bell,
  Check,
  Clock,
  Download,
  LockKeyhole,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  X,
  type LucideIcon,
} from 'lucide-react'
import { subscribeToRealtime } from '../../lib/realtime'
import type { AuthUser } from '../../types/auth'
import { workspaceService, type NotificationPreferences, type NotificationRecord } from '../../services/workspaceService'
import { DecorativeRibbons } from '../DecorativeRibbons'
import { EnterpriseLogoMark } from '../EnterpriseLogo'
import { KpiSparkline } from './DashboardCharts'
import { UserProfilePreviewModal } from './UserProfilePreviewModal'

export type CommandNavItem<T extends string> = {
  name: T
  label?: string
  shortLabel?: string
  group?: string
  icon: LucideIcon
  badge?: number
}

export function MeridianMark({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="4" stroke="currentColor" strokeWidth="1.8" />
      <line x1="4" y1="12" x2="20" y2="12" stroke="currentColor" strokeWidth="1.6" />
      <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

function AvatarBadge({ name, avatarUrl }: { name: string; avatarUrl?: string }) {
  if (isSafeAvatarUrl(avatarUrl)) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        className="size-8 shrink-0 rounded-full object-cover ring-2 ring-[#60a5fa]/45 shadow-sm"
      />
    )
  }
  const letters =
    name
      .trim()
      .split(/\s+/)
      .map((p) => p[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'U'
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#1d4ed8] via-[#2563eb] to-[#38bdf8] text-xs font-bold text-white shadow-sm">
      {letters}
    </span>
  )
}

export function CommandCheckingScreen({
  title,
  subtitle = 'Verifying your workspace session…',
}: {
  title: string
  subtitle?: string
}) {
  return (
    <div className="sr-shell grid min-h-svh place-items-center p-6">
      <div className="sr-card flex flex-col items-center gap-4 rounded-2xl px-9 py-8 text-center">
        <div className="relative grid size-12 place-items-center">
          <span className="absolute inset-0 rounded-full border-2 border-[#dfe4f5]" />
          <span className="size-12 animate-spin rounded-full border-2 border-transparent border-t-[#3b82f6] border-r-[#fbbf24]" />
          <MeridianMark className="absolute size-4 text-[#60a5fa]" />
        </div>
        <div>
          <p className="text-sm font-bold text-[#0f172a]">{title}</p>
          <p className="mt-1 text-xs text-[#475569]">{subtitle}</p>
        </div>
      </div>
    </div>
  )
}

export function CommandDeniedScreen({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <main className="sr-shell grid min-h-svh place-items-center p-6">
      <section className="sr-card max-w-md rounded-2xl p-8 text-center">
        <span className="mx-auto grid size-12 place-items-center rounded-xl bg-red-100 text-red-600">
          <ShieldAlert className="size-5" />
        </span>
        <h1 className="mt-4 text-xl font-bold tracking-tight text-[#0f172a]">{title}</h1>
        <p className="mt-2 text-xs leading-5 text-[#475569]">{description}</p>
        <button
          onClick={() => window.location.replace('/login')}
          className="sr-btn-primary mt-6 inline-flex items-center justify-center rounded-xl px-5 py-2.5 text-xs"
        >
          Return to sign in
        </button>
      </section>
    </main>
  )
}

export function CommandShell<T extends string>({
  brandTitle,
  brandSubtitle,
  scopeBadge,
  scopeHint,
  scopeMeta,
  navLabel,
  navItems,
  activeSection,
  onSelectSection,
  breadcrumbRoot,
  user,
  fallbackUserLabel,
  roleLabel,
  busy,
  onRefresh,
  primaryAction,
  secondaryAction,
  notice,
  onDismissNotice,
  onSignOut,
  adjustableSidebar = true,
  children,
}: {
  brandTitle: string
  brandSubtitle: string
  brandIcon?: LucideIcon
  scopeBadge: string
  scopeHint: string
  scopeMeta?: string
  navLabel: string
  navItems: CommandNavItem<T>[]
  primaryMobileTabs: T[]
  activeSection: T
  onSelectSection: (section: T) => void
  breadcrumbRoot: string
  user: AuthUser | null
  fallbackUserLabel: string
  roleLabel: string
  busy: boolean
  onRefresh?: () => void
  primaryAction?: { label: string; mobileLabel?: string; onClick: () => void; icon?: LucideIcon }
  secondaryAction?: { label: string; onClick: () => void; icon?: LucideIcon }
  notice: string
  onDismissNotice: () => void
  onSignOut: () => void
  themeClass?: string
  adjustableSidebar?: boolean
  quickSheetActions?: Array<{ label: string; icon: LucideIcon; onClick: () => void; primary?: boolean }>
  children: ReactNode
}) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [selfPreviewOpen, setSelfPreviewOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationRecord[]>([])
  const [notificationFilter, setNotificationFilter] = useState<'all' | 'unread'>('all')
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>({
    tasks: true, projects: true, team: true, learning: true, other: true,
  })
  const [notificationSettingsOpen, setNotificationSettingsOpen] = useState(false)
  const [notificationError, setNotificationError] = useState('')
  const [railWidth, setRailWidth] = useState<number>(() => {
    if (!adjustableSidebar) return 256
    const saved = Number(localStorage.getItem('sa_rail_width'))
    return Number.isFinite(saved) && saved >= 208 && saved <= 340 ? saved : 256
  })
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() =>
    adjustableSidebar ? localStorage.getItem('sa_rail_collapsed') === 'true' : false,
  )
  const [isResizing, setIsResizing] = useState(false)
  const shellRef = useRef<HTMLDivElement>(null)
  const readOnly = user?.accountStatus === 'restricted' || user?.membershipStatus === 'restricted'
  const restrictionMessage = user?.accountStatus === 'restricted'
    ? 'Your account is restricted. You can view the dashboard, but actions are locked.'
    : 'Your organization access is restricted. You can view this workspace, but actions are locked.'

  const effectiveRailWidth = adjustableSidebar ? (railCollapsed ? 72 : railWidth) : 256

  useEffect(() => {
    if (!user) return
    let active = true
    const load = (unread = false) => {
      workspaceService
        .notifications(unread)
        .then((res) => {
          if (active) setNotifications(res.items ?? [])
        })
        .catch(() => { })
    }
    load(notificationFilter === 'unread')
    workspaceService.notificationPreferences()
      .then((result) => {
        if (active) setNotificationPreferences(result.preferences)
      })
      .catch(() => { })
    const unsubscribe = subscribeToRealtime({
      onNotification: () => {
        load(notificationFilter === 'unread')
      },
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [notificationFilter, user])

  function refreshNotifications(unread = false) {
    if (!user) return
    workspaceService
      .notifications(unread)
      .then((res) => setNotifications(res.items ?? []))
      .catch(() => { })
  }

  const unreadCount = notifications.filter((n) => !n.readAt).length

  async function markRead(notificationId: string) {
    if (readOnly) return
    try {
      await workspaceService.markNotificationRead(notificationId)
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notificationId ? { ...item, readAt: new Date().toISOString() } : item,
        ),
      )
    } catch {
      // Ignore
    }
  }

  async function markAllRead() {
    if (readOnly) return
    try {
      await workspaceService.markAllNotificationsRead()
      const readAt = new Date().toISOString()
      setNotifications((prev) => prev.map((item) => item.readAt ? item : { ...item, readAt }))
      setNotificationError('')
    } catch (cause) {
      setNotificationError(cause instanceof Error ? cause.message : 'Could not mark notifications as read.')
    }
  }

  async function updateNotificationPreference(key: keyof NotificationPreferences, enabled: boolean) {
    if (readOnly) return
    const previous = notificationPreferences
    const next = { ...previous, [key]: enabled }
    setNotificationPreferences(next)
    try {
      const result = await workspaceService.updateNotificationPreferences({ [key]: enabled })
      setNotificationPreferences(result.preferences)
      setNotificationError('')
    } catch (cause) {
      setNotificationPreferences(previous)
      setNotificationError(cause instanceof Error ? cause.message : 'Could not save notification preferences.')
    }
  }

  function openNotification(item: NotificationRecord) {
    if (!readOnly && !item.readAt) void markRead(item.id)
    const kind = `${item.entityType ?? ''} ${item.type}`.toLowerCase()
    const keywords = kind.includes('review')
      ? ['review']
      : kind.includes('task')
        ? ['task']
        : kind.includes('project')
          ? ['project']
          : kind.includes('course')
            ? ['course']
            : kind.includes('invitation') || kind.includes('member')
              ? ['people', 'team', 'invitation']
              : ['activity']
    const destination = navItems.find((navItem) => {
      const searchable = `${String(navItem.name)} ${navItem.label ?? ''} ${navItem.shortLabel ?? ''}`.toLowerCase()
      return keywords.some((keyword) => searchable.includes(keyword))
    })
    if (destination) onSelectSection(destination.name)
    setNotifOpen(false)
    window.dispatchEvent(new CustomEvent('workspace:notification-open', { detail: item }))
  }

  const visibleNotifications = notificationFilter === 'unread'
    ? notifications.filter((item) => !item.readAt)
    : notifications
  const notificationGroups = visibleNotifications.reduce<Array<{ label: string; items: NotificationRecord[] }>>((groups, item) => {
    const date = new Date(item.createdAt)
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const yesterday = new Date(today)
    yesterday.setDate(yesterday.getDate() - 1)
    const itemDay = new Date(date)
    itemDay.setHours(0, 0, 0, 0)
    const label = itemDay.getTime() === today.getTime()
      ? 'Today'
      : itemDay.getTime() === yesterday.getTime()
        ? 'Yesterday'
        : 'Earlier'
    const group = groups.find((candidate) => candidate.label === label)
    if (group) group.items.push(item)
    else groups.push({ label, items: [item] })
    return groups
  }, [])

  function toggleRailCollapsed() {
    setRailCollapsed((prev) => {
      const next = !prev
      localStorage.setItem('sa_rail_collapsed', String(next))
      return next
    })
  }

  function startRailResize(startEvent: React.PointerEvent<HTMLDivElement>) {
    if (!adjustableSidebar) return
    startEvent.preventDefault()
    const startX = startEvent.clientX
    const baseWidth = railCollapsed ? 256 : railWidth
    let latestWidth = baseWidth
    let rafId = 0
    if (railCollapsed) {
      setRailCollapsed(false)
      localStorage.setItem('sa_rail_collapsed', 'false')
    }
    setIsResizing(true)

    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.round(Math.max(208, Math.min(340, baseWidth + (moveEvent.clientX - startX))))
      latestWidth = next
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          shellRef.current?.style.setProperty('--rail-w', `${latestWidth}px`)
          rafId = 0
        })
      }
    }

    const onUp = () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setIsResizing(false)
      setRailWidth(latestWidth)
      localStorage.setItem('sa_rail_width', String(latestWidth))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountMenuOpen(false)
        setDrawerOpen(false)
        setNotifOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const PrimaryIcon = primaryAction?.icon ?? Plus
  const SecondaryIcon = secondaryAction?.icon
  const activeItem = navItems.find((item) => item.name === activeSection)
  const activeLabel = activeItem?.label ?? activeSection

  function selectTab(next: T) {
    setDrawerOpen(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    startTransition(() => {
      onSelectSection(next)
    })
  }

  const sidebarContent = (isCollapsed: boolean) => (
    <>
      <div className={'flex items-center ' + (isCollapsed ? 'flex-col gap-2.5' : 'gap-2.5 px-1')}>
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/15 bg-[#071124]/90 shadow-[0_0_16px_rgba(37,99,235,0.35)]">
          <EnterpriseLogoMark className="size-6.5" />
        </span>
        {!isCollapsed && (
          <div className="min-w-0 flex-1">
            <b className="block truncate text-sm font-bold tracking-tight text-white">{brandTitle}</b>
            <small className="block truncate text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              {brandSubtitle}
            </small>
          </div>
        )}
        {adjustableSidebar && (
          <button
            type="button"
            onClick={toggleRailCollapsed}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden size-7 shrink-0 place-items-center rounded-lg border border-[#60a5fa]/25 bg-white/8 text-slate-200 transition hover:bg-white/15 hover:text-white lg:grid"
          >
            {isCollapsed ? <PanelLeftOpen className="size-3.5" /> : <PanelLeftClose className="size-3.5" />}
          </button>
        )}
      </div>

      {!isCollapsed && (
        <div className="mx-1 mt-4 rounded-xl border border-[#60a5fa]/25 bg-white/[0.06] px-3 py-2.5 backdrop-blur-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-300">
              <span className="size-1.5 rounded-full bg-sky-300" />
              {scopeBadge}
            </span>
            {scopeMeta && (
              <span className="rounded-full bg-[#60a5fa]/20 px-2 py-0.5 text-[10px] font-semibold text-sky-100">
                {scopeMeta}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-4 text-slate-200/90">{scopeHint}</p>
        </div>
      )}

      <nav aria-label={navLabel} className="sr-scroll mt-4 min-h-0 flex-1 space-y-1 overflow-y-auto px-0.5">
        {navItems.map(({ name, label, group, icon: Icon, badge }, index) => {
          const prevGroup = index > 0 ? navItems[index - 1]?.group : undefined
          const showGroupHeader = !isCollapsed && Boolean(group) && group !== prevGroup
          const active = activeSection === name
          const displayLabel = label ?? name
          return (
            <div key={name}>
              {showGroupHeader && (
                <p className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-wider text-sky-300/65">
                  {group}
                </p>
              )}
              <button
                title={isCollapsed ? displayLabel : undefined}
                onClick={() => selectTab(name)}
                className={
                  'group flex min-h-[40px] w-full items-center rounded-xl text-left text-[13px] transition-all ' +
                  (isCollapsed ? 'justify-center px-0 py-2 ' : 'gap-2.5 px-3 py-2 ') +
                  (active
                    ? 'bg-gradient-to-r from-[#2563eb] to-[#3b82f6] font-bold text-white shadow-[0_6px_20px_-4px_rgba(37,99,235,0.48)]'
                    : 'font-medium text-slate-200 hover:bg-white/10 hover:text-white')
                }
              >
                <Icon className={'size-4 shrink-0 ' + (active ? 'text-white' : 'text-[#93c5fd] group-hover:text-white')} />
                {!isCollapsed && <span className="truncate">{displayLabel}</span>}
                {!isCollapsed && typeof badge === 'number' && badge > 0 && (
                  <span
                    className={
                      'ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ' +
                      (active ? 'bg-[#09152b] text-sky-200' : 'bg-[#60a5fa]/25 text-sky-100')
                    }
                  >
                    {badge}
                  </span>
                )}
              </button>
            </div>
          )
        })}
      </nav>

      <div className="shrink-0 border-t border-[#60a5fa]/20 pt-3">
        <div
          className={
            'flex items-center rounded-xl border border-[#60a5fa]/25 bg-white/[0.06] p-2 ' +
            (isCollapsed ? 'flex-col gap-2' : 'gap-2.5')
          }
        >
          <button
            type="button"
            onClick={() => setSelfPreviewOpen(true)}
            title="View profile details"
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left transition hover:opacity-90"
          >
            <AvatarBadge name={user?.fullName || fallbackUserLabel} avatarUrl={user?.avatarUrl} />
            {!isCollapsed && (
              <div className="min-w-0 flex-1">
                <b className="block truncate text-xs font-semibold text-white">
                  {user?.fullName || fallbackUserLabel}
                </b>
                <small className="block truncate text-[11px] text-sky-200/90">{user?.email}</small>
              </div>
            )}
          </button>
          <button
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="rounded-lg p-1.5 text-sky-200 transition hover:bg-rose-500/25 hover:text-white"
          >
            <LogOut className="size-3.5" />
          </button>
        </div>
      </div>
    </>
  )

  return (
    <div
      ref={shellRef}
      style={
        adjustableSidebar
          ? ({ '--rail-w': `${effectiveRailWidth}px` } as CSSProperties)
          : undefined
      }
      className="sr-shell min-h-svh overflow-x-clip text-[#0f172a]"
    >
      <DecorativeRibbons variant="dashboard" />

      {/* Desktop 256px Vibrant Indigo Sidebar */}
      <aside
        className={
          'sr-rail fixed inset-y-0 left-0 z-40 hidden flex-col py-4 lg:flex ' +
          (adjustableSidebar ? 'sr-rail-adjustable ' : 'w-[256px] ') +
          (railCollapsed ? 'px-2.5' : 'px-3')
        }
      >
        {sidebarContent(railCollapsed)}
        {adjustableSidebar && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            title="Drag to resize sidebar width"
            data-dragging={isResizing ? 'true' : 'false'}
            onPointerDown={startRailResize}
            className="sr-rail-resizer"
          />
        )}
      </aside>

      {/* Mobile Slide-In Drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-950/55 lg:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false)
          }}
        >
          <aside className="sr-rail flex h-full w-67 max-w-[85vw] flex-col overflow-hidden px-3 py-4">
            <div className="mb-2 flex shrink-0 items-center justify-between px-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300/80">Menu</span>
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1.5 text-indigo-200 hover:bg-white/10 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            {sidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className={'relative z-10 min-h-svh ' + (adjustableSidebar ? 'sr-main-adjustable' : 'lg:pl-[256px]')}>
        <header className="sr-topbar sticky top-0 z-20 flex h-16 items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="grid size-9 shrink-0 place-items-center rounded-xl border border-[#dfe4f5] bg-white text-[#0f172a] sm:size-10 lg:hidden"
            >
              <Menu className="size-4" />
            </button>
            <div className="min-w-0">
              <p className="hidden text-[11px] font-semibold text-[#475569] sm:block">
                {breadcrumbRoot} <span className="mx-1 text-[#cbd5e1]">/</span>{' '}
                <span className="text-[#60a5fa]">{activeLabel}</span>
              </p>
              <h1 className="truncate text-[15px] font-extrabold leading-tight tracking-tight text-[#0f172a] sm:text-lg">
                {activeLabel}
              </h1>
            </div>
          </div>

          <div className="relative flex shrink-0 items-center gap-1.5 sm:gap-2">
            <LiveClock />
            {onRefresh && (
              <button
                type="button"
                onClick={() => {
                  onRefresh()
                  refreshNotifications()
                }}
                disabled={busy}
                aria-label="Refresh workspace data"
                className="sr-btn-glass inline-flex size-9 items-center justify-center gap-1.5 rounded-xl p-0 text-xs font-semibold sm:w-auto sm:px-2.5 disabled:opacity-60"
              >
                <RefreshCw className={'size-3.5 text-[#3b82f6] ' + (busy ? 'animate-spin' : '')} />
                <span className="hidden sm:inline">{busy ? 'Refreshing…' : 'Refresh'}</span>
              </button>
            )}

            {secondaryAction && (
              <button
                onClick={secondaryAction.onClick}
                disabled={busy || readOnly}
                title={readOnly ? 'Locked while your access is restricted' : secondaryAction.label}
                className="sr-btn-glass hidden h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold sm:inline-flex disabled:opacity-60"
              >
                {readOnly ? <LockKeyhole className="size-3.5 text-[#4f46e5]" /> : SecondaryIcon && <SecondaryIcon className="size-3.5 text-[#4f46e5]" />}
                {secondaryAction.label}
              </button>
            )}

            {primaryAction && (
              <button
                onClick={primaryAction.onClick}
                disabled={readOnly}
                title={readOnly ? 'Locked while your access is restricted' : primaryAction.label}
                className="sr-btn-primary inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs sm:gap-1.5 sm:px-3.5"
              >
                {readOnly ? <LockKeyhole className="size-3.5" /> : <PrimaryIcon className="size-3.5" />}
                <span className="hidden sm:inline">{primaryAction.label}</span>
                <span className="hidden min-[400px]:inline sm:hidden">{primaryAction.mobileLabel ?? 'New'}</span>
              </button>
            )}

            {/* Notifications Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen(false)
                  setNotifOpen((v) => {
                    const next = !v
                    if (next) refreshNotifications(notificationFilter === 'unread')
                    return next
                  })
                }}
                aria-label="Notifications"
                aria-expanded={notifOpen}
                className="sr-btn-glass relative grid size-9 place-items-center rounded-xl"
              >
                <Bell className="size-4 text-[#3b82f6]" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 grid min-w-[17px] place-items-center rounded-full bg-[#fbbf24] px-1 text-[10px] font-bold leading-4 text-[#0f172a]">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <button
                    aria-label="Close notifications"
                    onClick={() => setNotifOpen(false)}
                    className="fixed inset-0 z-20 cursor-default"
                  />
                  <div className="sr-popover fixed inset-x-3 top-[68px] z-30 w-auto rounded-2xl p-3.5 sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[min(24rem,calc(100vw-1.5rem))]">
                    <div className="flex items-center justify-between gap-2 border-b border-[#dfe4f5] pb-2.5">
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-[#0f172a]">Notifications</span>
                        <span className="ml-2 rounded-full bg-[#eef2ff] px-2 py-0.5 text-[11px] font-bold text-[#4f46e5] tabular-nums">
                          {unreadCount} unread
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {!notificationSettingsOpen && unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={() => void markAllRead()}
                            disabled={readOnly}
                            title={readOnly ? 'Locked while your access is restricted' : undefined}
                            className="rounded-lg px-2 py-1 text-[10px] font-semibold text-[#4f46e5] hover:bg-[#eef2ff]"
                          >
                            Mark all read
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={notificationSettingsOpen ? 'Back to notifications' : 'Notification settings'}
                          title={readOnly ? 'Locked while your access is restricted' : notificationSettingsOpen ? 'Back to notifications' : 'Notification settings'}
                          onClick={() => setNotificationSettingsOpen((value) => !value)}
                          disabled={readOnly}
                          className="grid size-7 place-items-center rounded-lg text-[#475569] hover:bg-[#eef2ff] hover:text-[#1d4ed8]"
                        >
                          {readOnly ? <LockKeyhole className="size-3.5" /> : <Settings2 className="size-3.5" />}
                        </button>
                      </div>
                    </div>
                    {notificationError && <p role="alert" className="mt-2 rounded-lg bg-rose-50 p-2 text-[10px] text-rose-700">{notificationError}</p>}
                    {notificationSettingsOpen ? (
                      <div className="space-y-1.5 pt-2">
                        <p className="px-1 pb-1 text-[10px] leading-4 text-[#64748b]">Choose which in-app notifications you receive.</p>
                        {([
                          ['tasks', 'Tasks and reviews'],
                          ['projects', 'Projects'],
                          ['team', 'Team and invitations'],
                          ['learning', 'Courses'],
                          ['other', 'Other updates'],
                        ] as const).map(([key, label]) => (
                          <label key={key} className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs text-[#334155] hover:bg-[#f8fafc]">
                            <span>{label}</span>
                            <input
                              type="checkbox"
                              checked={notificationPreferences[key]}
                              onChange={(event) => void updateNotificationPreference(key, event.target.checked)}
                              disabled={readOnly}
                              className="size-3.5 accent-[#2563eb]"
                            />
                          </label>
                        ))}
                      </div>
                    ) : (
                      <>
                        <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-[#f1f5f9] p-1">
                          {(['all', 'unread'] as const).map((filter) => (
                            <button
                              key={filter}
                              type="button"
                              onClick={() => {
                                setNotificationFilter(filter)
                                refreshNotifications(filter === 'unread')
                              }}
                              className={'rounded-md px-2 py-1.5 text-[10px] font-semibold capitalize ' + (notificationFilter === filter ? 'bg-white text-[#1d4ed8] shadow-sm' : 'text-[#64748b]')}
                            >
                              {filter}
                            </button>
                          ))}
                        </div>
                        <div className="sr-scroll mt-2 max-h-[min(60vh,460px)] space-y-2 overflow-y-auto">
                          {notificationGroups.length > 0 ? (
                            notificationGroups.map((group) => (
                              <section key={group.label}>
                                <h3 className="px-1 pb-1 text-[10px] font-bold uppercase tracking-wide text-[#64748b]">{group.label}</h3>
                                <div className="space-y-1.5">
                                  {group.items.map((item) => (
                                    <div
                                      key={item.id}
                                      role="button"
                                      tabIndex={0}
                                      onClick={() => openNotification(item)}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                          event.preventDefault()
                                          openNotification(item)
                                        }
                                      }}
                                      className={'cursor-pointer rounded-xl border p-2.5 text-left text-xs transition hover:-translate-y-px hover:shadow-sm ' + (item.readAt ? 'border-[#dfe4f5] bg-[#f8fafc] text-[#475569]' : 'border-[#c7d2fe] bg-[#eef2ff] text-[#0f172a]')}
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <p className="font-semibold text-[#0f172a]">{item.title}</p>
                                        {!item.readAt && (
                                          <button
                                            type="button"
                                            onClick={(event) => { event.stopPropagation(); void markRead(item.id) }}
                                            disabled={readOnly}
                                            title="Mark as read"
                                            aria-label="Mark notification as read"
                                            className="shrink-0 rounded p-0.5 text-[#4f46e5] hover:bg-white"
                                          >
                                            <Check className="size-3.5" />
                                          </button>
                                        )}
                                      </div>
                                      <p className="mt-0.5 text-[11px] leading-4 text-[#475569]">{item.message}</p>
                                      <p className="mt-1 text-[10px] text-[#64748b] tabular-nums">
                                        {new Date(item.createdAt).toLocaleString()}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </section>
                            ))
                          ) : (
                            <p className="py-6 text-center text-xs text-[#64748b]">{notificationFilter === 'unread' ? 'You’re all caught up.' : 'No notifications yet.'}</p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>

            <button
              onClick={() => {
                setNotifOpen(false)
                setAccountMenuOpen((v) => !v)
              }}
              aria-label="Account menu"
              aria-expanded={accountMenuOpen}
              className="rounded-full transition hover:opacity-90"
            >
              <AvatarBadge name={user?.fullName || fallbackUserLabel} avatarUrl={user?.avatarUrl} />
            </button>

            {accountMenuOpen && (
              <>
                <button
                  aria-label="Close account menu"
                  onClick={() => setAccountMenuOpen(false)}
                  className="fixed inset-0 z-20 cursor-default"
                />
                <div className="sr-popover fixed right-3 top-[68px] z-30 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl p-4 sm:absolute sm:right-0 sm:top-11">
                  <div className="flex items-center gap-3 border-b border-[#dfe4f5] pb-3">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false)
                        if (user) setSelfPreviewOpen(true)
                      }}
                      title="Click to view enlarged photo & details"
                      className="shrink-0 rounded-full transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]"
                    >
                      {isSafeAvatarUrl(user?.avatarUrl) ? (
                        <img
                          src={user?.avatarUrl}
                          alt={user?.fullName || fallbackUserLabel}
                          className="size-12 rounded-full object-cover ring-2 ring-[#3b82f6]/35 shadow-sm"
                        />
                      ) : (
                        <AvatarBadge name={user?.fullName || fallbackUserLabel} avatarUrl={user?.avatarUrl} />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-[#0f172a]">
                        {user?.fullName || fallbackUserLabel}
                      </p>
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#3b82f6] to-[#60a5fa] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                        <ShieldCheck className="size-3" />
                        {roleLabel}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1.5 border-b border-[#dfe4f5] py-2.5 text-[11px] text-[#475569]">
                    <p className="truncate">
                      <span className="font-semibold text-[#0f172a]">Email:</span> {user?.email || 'Not provided'}
                    </p>
                    <p className="truncate">
                      <span className="font-semibold text-[#0f172a]">Mobile:</span> {user?.phone || 'Not provided'}
                    </p>
                    <p className="truncate">
                      <span className="font-semibold text-[#0f172a]">Designation:</span> {user?.designation || 'Not specified'}
                    </p>
                  </div>
                  <div className="mt-2.5 space-y-1">
                    {user && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false)
                          setSelfPreviewOpen(true)
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-[#1d4ed8] transition hover:bg-[#eff6ff]"
                      >
                        <AvatarBadge name={user.fullName || fallbackUserLabel} avatarUrl={user.avatarUrl} />
                        Enlarge photo & details
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setAccountMenuOpen(false)
                        onSignOut()
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-50"
                    >
                      <LogOut className="size-3.5" />
                      Sign out
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </header>

        <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8">
          {readOnly && (
            <div role="status" className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 shadow-sm">
              <LockKeyhole className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <div>
                <p className="text-xs font-bold">Restricted access · Read only</p>
                <p className="mt-0.5 text-[11px] leading-4 text-amber-900">{restrictionMessage}</p>
              </div>
            </div>
          )}
          <div inert={readOnly} className={readOnly ? 'select-none opacity-70' : undefined}>
            <motion.div
              key={activeSection}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
            >
              {children}
            </motion.div>
          </div>
        </main>
      </div>

      {selfPreviewOpen && user && (
        <UserProfilePreviewModal
          person={{
            fullName: user.fullName || fallbackUserLabel,
            email: user.email,
            phone: user.phone,
            designation: user.designation,
            role: roleLabel || user.role,
            avatarUrl: user.avatarUrl,
          }}
          onClose={() => setSelfPreviewOpen(false)}
        />
      )}

      {/* Floating Toast */}
      {notice && (
        <div
          role="status"
          className="sr-popover fixed inset-x-3 bottom-3 z-[70] flex items-start gap-3 rounded-2xl px-4 py-3 text-xs leading-5 text-[#0f172a] sm:inset-x-auto sm:bottom-5 sm:right-5 sm:max-w-sm"
        >
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-[#2563eb] shadow-[0_0_8px_#3b82f6]" />
          <span className="flex-1 font-semibold">{notice}</span>
          <button
            onClick={onDismissNotice}
            aria-label="Dismiss"
            className="rounded-lg p-1 text-[#64748b] transition hover:bg-[#eef2ff] hover:text-[#0f172a]"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}

export function CommandCard({
  title,
  subtitle,
  action,
  padded = false,
  className = '',
  children,
}: {
  title: string
  subtitle: string
  action?: ReactNode
  padded?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`sr-card flex h-full flex-col overflow-hidden rounded-2xl ${className}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dfe7f5] bg-gradient-to-r from-[#f8faff] via-[#eff6ff]/70 to-white px-5 py-3.5">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-[#0f172a]">{title}</h3>
          <p className="mt-0.5 text-xs text-[#475569]">{subtitle}</p>
        </div>
        {action}
      </header>
      {padded ? <div className="flex-1 p-4 sm:p-5">{children}</div> : <div className="flex-1">{children}</div>}
    </section>
  )
}

export function CommandMetricCard({
  label,
  value,
  hint,
  icon: Icon,
  accentClass,
  barClass,
  progressPercent,
  changeLabel,
  sparkline,
  onClick,
  actionLabel = 'Open',
}: {
  label: string
  value: string | number
  hint: string
  icon: LucideIcon
  accentClass?: string
  barClass?: string
  progressPercent?: number
  changeLabel?: string
  sparkline?: number[]
  onClick?: () => void
  actionLabel?: string
}) {
  const hasRealProgress = typeof progressPercent === 'number' && Number.isFinite(progressPercent)
  const clamped = hasRealProgress ? Math.max(0, Math.min(100, progressPercent)) : 0
  const numeric = typeof value === 'number' ? value : Number(value) || 6
  const defaultSpark = [
    Math.max(1, Math.round(numeric * 0.45)),
    Math.max(1, Math.round(numeric * 0.65)),
    Math.max(1, Math.round(numeric * 0.58)),
    Math.max(1, Math.round(numeric * 0.82)),
    Math.max(1, Math.round(numeric * 0.76)),
    Math.max(1, numeric),
  ]

  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: 'easeOut' }}
      whileHover={{ y: -3 }}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onClick()
            }
          }
          : undefined
      }
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={
        'sr-card group flex flex-col justify-between overflow-hidden rounded-2xl transition hover:border-[#93c5fd] hover:shadow-[0_14px_32px_-8px_rgba(37,99,235,0.16)] ' +
        (onClick ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]' : '')
      }
    >
      <div className="h-1 w-full bg-gradient-to-r from-[#09152b] via-[#1d4ed8] to-[#38bdf8] opacity-85 transition-opacity group-hover:opacity-100" />
      <div className="flex flex-1 flex-col justify-between p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-[#64748b]">{label}</span>
            <b className="mt-2 block text-3xl font-extrabold leading-none tracking-tight text-[#0f172a] tabular-nums">
              {value}
            </b>
          </div>
          <span
            className={
              'grid size-10 shrink-0 place-items-center rounded-xl ring-1 transition-transform duration-200 group-hover:scale-105 ' +
              (accentClass || 'bg-blue-50 text-[#2563eb] ring-blue-200/80')
            }
          >
            <Icon className="size-4.5" />
          </span>
        </div>

        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between gap-2 text-xs text-[#64748b]">
            <span title={hint} className="truncate font-medium">{hint}</span>
            {changeLabel ? (
              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200/70">
                {changeLabel}
              </span>
            ) : (
              hasRealProgress && (
                <span className="shrink-0 font-bold text-[#2563eb] tabular-nums">
                  {Math.round(clamped)}%
                </span>
              )
            )}
          </div>
          {hasRealProgress ? (
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className={
                  'h-full rounded-full transition-[width] duration-300 ease-out ' +
                  (barClass || 'bg-gradient-to-r from-[#1d4ed8] to-[#38bdf8]')
                }
                style={{ width: `${clamped}%` }}
              />
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              {onClick ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#eff6ff] px-2.5 py-0.5 text-[10px] font-bold text-[#1d4ed8] transition group-hover:bg-[#dbeafe]">
                  {actionLabel}
                  <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#eff6ff] px-2 py-0.5 text-[10px] font-semibold text-[#1d4ed8]">
                  <span className="size-1.5 rounded-full bg-[#2563eb]" />
                  Live
                </span>
              )}
              <KpiSparkline color="#2563eb" values={sparkline ?? defaultSpark} />
            </div>
          )}
        </div>
      </div>
    </motion.article>
  )
}

export function CommandProgressBar({
  percent,
  heightClass = 'h-2',
}: {
  percent: number
  heightClass?: string
}) {
  const clamped = Math.max(0, Math.min(100, percent))
  return (
    <div className={`overflow-hidden rounded-full bg-slate-100 ${heightClass}`}>
      <div
        className="h-full rounded-full bg-gradient-to-r from-[#1d4ed8] via-[#2563eb] to-[#38bdf8] transition-[width] duration-300 ease-out"
        style={{ width: `${clamped}%` }}
      />
    </div>
  )
}

export function CommandStatusPill({ value }: { value: string }) {
  const norm = value.toLowerCase()
  const isCompleted = ['completed', 'active', 'accepted', 'approved'].includes(norm)
  const isInProgress = ['in_progress', 'pending_manager'].includes(norm)
  const isReview = ['review', 'pending', 'pending_routing', 'planned', 'on_hold', 'inactive'].includes(norm)
  const isChanges = ['changes_requested'].includes(norm)
  const isTodo = ['todo'].includes(norm)

  const cls = isCompleted
    ? 'bg-emerald-100 text-emerald-800'
    : isInProgress
      ? 'bg-blue-100 text-blue-800'
      : isReview
        ? 'bg-amber-100 text-amber-800'
        : isChanges
          ? 'bg-orange-100 text-orange-800'
          : isTodo
            ? 'bg-slate-100 text-slate-700'
            : 'bg-rose-100 text-rose-800'

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${cls}`}>
      <span className="size-1.5 rounded-full bg-current" />
      {value.replaceAll('_', ' ')}
    </span>
  )
}

export function CommandModal({
  eyebrow,
  title,
  subtitle,
  titleId,
  closeLabel = 'Close dialog',
  maxWidthClass = 'max-w-lg',
  onClose,
  children,
}: {
  eyebrow: string
  title: string
  subtitle?: string
  titleId: string
  closeLabel?: string
  maxWidthClass?: string
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-950/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`sr-modal flex max-h-[92svh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-t-2xl p-4 sm:my-auto sm:rounded-2xl sm:p-6`}
      >
        <div className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-[#dfe4f5] sm:hidden" />
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[#dfe4f5] pb-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#60a5fa]">{eyebrow}</p>
            <h2 id={titleId} className="mt-1 text-lg font-bold tracking-tight text-[#0f172a]">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-xs leading-5 text-[#475569]">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-[#64748b] transition hover:bg-[#eef2ff] hover:text-[#0f172a]"
          >
            <X className="size-4" />
          </button>
        </header>
        <div className="sr-scroll min-h-0 flex-1 overflow-y-auto pt-1 pb-[env(safe-area-inset-bottom)]">
          {children}
        </div>
      </section>
    </div>
  )
}

export function CommandEmptyBlock({ text }: { text: string }) {
  return <div className="p-10 text-center text-xs text-[#64748b]">{text}</div>
}

export function CommandAvatar({
  name,
  avatarUrl,
  onClick,
}: {
  name: string
  avatarUrl?: string
  onClick?: () => void
}) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={`View ${name}'s profile`}
        className="shrink-0 rounded-full transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]"
      >
        <AvatarBadge name={name} avatarUrl={avatarUrl} />
      </button>
    )
  }
  return <AvatarBadge name={name} avatarUrl={avatarUrl} />
}

function LiveClock() {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  const dateText = now.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
  const timeText = now.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  })

  return (
    <div
      title={now.toLocaleString()}
      className="hidden h-9 items-center gap-1.5 rounded-xl border border-border bg-surface/90 px-3 text-[11px] font-semibold text-text shadow-xs tabular-nums sm:inline-flex"
    >
      <Clock className="size-3.5 text-[#2563eb]" />
      <span>{dateText}</span>
      <span className="text-muted">·</span>
      <span className="text-[#1d4ed8]">{timeText}</span>
    </div>
  )
}

export function ReportExportCard({
  title,
  subtitle,
  busy = false,
  onExport,
  courseRequests,
  onCourseExport,
}: {
  title: string
  subtitle: string
  busy?: boolean
  onExport: (format: 'PDF' | 'CSV' | 'Excel' | 'Word' | 'TXT', range?: { from?: string; to?: string }) => void
  courseRequests?: CourseRequestRecord[]
  onCourseExport?: (format: CourseExportFormat, filters: CourseReportFilters) => void
}) {
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10)
  const today = now.toISOString().slice(0, 10)
  const [fromDate, setFromDate] = useState(monthStart)
  const [toDate, setToDate] = useState(today)
  const [reportKind, setReportKind] = useState<'performance' | 'courses'>('performance')

  return (
    <CommandCard title={title} subtitle={subtitle} padded>
      {courseRequests && onCourseExport && <label className="mb-4 block text-xs font-semibold text-text">
        Report type
        <select className="ml-2 rounded-xl border border-border bg-white px-3 py-2" value={reportKind} onChange={(e) => setReportKind(e.target.value as typeof reportKind)}>
          <option value="performance">Team performance</option><option value="courses">Course progress</option>
        </select>
      </label>}
      {reportKind === 'courses' && courseRequests && onCourseExport ?
        <CourseReportControls requests={courseRequests} busy={busy} onExport={onCourseExport} /> : <>
      <div className="mb-4 grid gap-3 rounded-2xl border border-border bg-bg/60 p-3.5 sm:grid-cols-2 lg:max-w-lg">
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
      </div>
      <div className="flex flex-wrap gap-2.5">
        {(['PDF', 'CSV', 'Excel', 'Word', 'TXT'] as const).map((format) => (
          <button
            key={format}
            disabled={busy}
            onClick={() => onExport(format, { from: fromDate || undefined, to: toDate || undefined })}
            className="sr-btn-glass inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-text disabled:opacity-60"
          >
            <Download className="size-3.5 text-primary" />
            Export {format}
          </button>
        ))}
      </div>
      </>}
    </CommandCard>
  )
}
