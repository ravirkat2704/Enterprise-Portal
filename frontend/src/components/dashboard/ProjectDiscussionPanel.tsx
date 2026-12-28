import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { MessagesSquare, Search, Send, X } from 'lucide-react'
import { subscribeToProjectRoom, subscribeToRealtime } from '../../lib/realtime'
import { isSafeAvatarUrl } from '../../lib/utils'
import type { AuthUser } from '../../types/auth'
import { authService } from '../../services/authService'
import { workspaceService, type ProjectDiscussionMessage } from '../../services/workspaceService'

export function ProjectDiscussionPanel({
  projectId,
  projectName,
  projects,
  onSelectProject,
  scopeNote,
  currentUser,
  onClose,
}: {
  projectId: string
  projectName: string
  projects?: Array<{ id: string; name: string }>
  onSelectProject?: (projectId: string) => void
  scopeNote?: string
  currentUser?: AuthUser | null
  onClose: () => void
}) {
  const [messages, setMessages] = useState<ProjectDiscussionMessage[]>([])
  const [body, setBody] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [error, setError] = useState('')
  const [prevProjectId, setPrevProjectId] = useState(projectId)
  const [busy, setBusy] = useState(false)
  const [today, setToday] = useState(() => new Date())
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const todayStr = today.toDateString()
  const yesterdayStr = yesterday.toDateString()
  const [historyPage, setHistoryPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const stickToBottom = useRef(true)
  const previousHeight = useRef<number | null>(null)
  const [realtimeConnected, setRealtimeConnected] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const latestProjectIdRef = useRef(projectId)

  if (prevProjectId !== projectId) {
    setPrevProjectId(projectId)
    setMessages([])
    setError('')
    setHistoryPage(1)
    setTotalPages(1)
  }

  const refresh = useCallback(async () => {
    const targetProjectId = projectId
    try {
      const result = await workspaceService.projectDiscussion(targetProjectId)
      if (latestProjectIdRef.current !== targetProjectId) return
      setTotalPages(result.pagination.totalPages)
      setMessages((current) => {
        const merged = new Map([...result.items, ...current].map((message) => [message.id, message]))
        return [...merged.values()].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        )
      })
      setError('')
    } catch (cause) {
      if (latestProjectIdRef.current !== targetProjectId) return
      setError(cause instanceof Error ? cause.message : 'Could not load the project discussion.')
    }
  }, [projectId])

  useEffect(() => {
    latestProjectIdRef.current = projectId
    stickToBottom.current = true
    previousHeight.current = null
    void Promise.resolve().then(refresh)
    const unsubscribeRealtime = subscribeToRealtime({
      onWorkspaceEvent: (event, payload) => {
        if (event !== 'discussion:message' || !payload || typeof payload !== 'object') return
        const incoming = payload as ProjectDiscussionMessage
        if (incoming.projectId !== projectId) return
        setMessages((prev) => {
          const merged = new Map([...prev, incoming].map((message) => [message.id, message]))
          return [...merged.values()].sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          )
        })
      },
    })
    const unsubscribeProjectRoom = subscribeToProjectRoom(projectId, {
      onSubscribed: () => {
        setRealtimeConnected(true)
        void refresh()
      },
      onDisconnected: () => setRealtimeConnected(false),
      onError: (message) => {
        setRealtimeConnected(false)
        setError(message)
      },
    })
    return () => {
      unsubscribeProjectRoom()
      unsubscribeRealtime()
    }
  }, [projectId, refresh])

  useEffect(() => {
    if (realtimeConnected) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 3_000)
    return () => window.clearInterval(timer)
  }, [realtimeConnected, refresh])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    const timer = window.setInterval(() => setToday(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    if (previousHeight.current !== null) {
      list.scrollTop += list.scrollHeight - previousHeight.current
      previousHeight.current = null
    } else if (stickToBottom.current && !searchQuery) {
      list.scrollTop = list.scrollHeight
    }
  }, [messages.length, searchQuery])

  async function loadOlderMessages() {
    if (loadingHistory || historyPage >= totalPages) return
    const target = projectId
    setLoadingHistory(true)
    try {
      const result = await workspaceService.projectDiscussion(target, historyPage + 1)
      if (latestProjectIdRef.current !== target) return
      previousHeight.current = listRef.current?.scrollHeight ?? null
      stickToBottom.current = false
      setMessages((current) => [...new Map([...result.items, ...current].map((message) => [message.id, message])).values()]
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()))
      setHistoryPage((page) => page + 1)
      setTotalPages(result.pagination.totalPages)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load older messages.')
    } finally {
      setLoadingHistory(false)
    }
  }

  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return messages
    return messages.filter(
      (m) =>
        m.body.toLowerCase().includes(q) ||
        m.authorName.toLowerCase().includes(q) ||
        (m.authorDesignation ?? '').toLowerCase().includes(q),
    )
  }, [messages, searchQuery])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const nextBody = body.trim()
    if (!nextBody) return
    setBusy(true)
    try {
      if (currentUser?.id) {
        const signedInUser = await authService.currentUser()
        if (signedInUser.id !== currentUser.id) {
          throw new Error(
            'This browser session is signed in as another account. Your message was not sent. Use a separate browser profile for the other account.',
          )
        }
      }
      const created = await workspaceService.postProjectDiscussion(projectId, nextBody)
      setBody('')
      setMessages((prev) => {
        const merged = new Map([...prev, created.message].map((message) => [message.id, message]))
        return [...merged.values()].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        )
      })
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not post your message.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <motion.aside
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      role="dialog"
      aria-label={`Project discussion for ${projectName}`}
      className="fixed inset-x-2 bottom-2 z-50 flex h-[min(78svh,540px)] flex-col overflow-hidden rounded-2xl border border-[#cbd5e1]/80 bg-white shadow-[0_24px_60px_-15px_rgba(9,21,43,0.32)] sm:inset-x-auto sm:right-6 sm:bottom-4 sm:h-[min(72vh,520px)] sm:w-[min(420px,calc(100vw-3rem))]"
    >
      <header className="shrink-0 border-b border-white/10 bg-gradient-to-r from-[#09152b] via-[#122d61] to-[#1d4ed8] px-4 py-3 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#2563eb] to-[#38bdf8] text-white shadow-[0_6px_16px_rgba(37,99,235,0.45)] ring-1 ring-white/25">
                <MessagesSquare className="size-4.5" />
              </span>
              <div className="min-w-0">
                {projects && projects.length > 1 && onSelectProject ? (
                  <select
                    aria-label="Select project chat"
                    value={projectId}
                    onChange={(event) => onSelectProject(event.target.value)}
                    className="max-w-full truncate rounded-lg border border-white/20 bg-white/10 px-2 py-0.5 text-xs font-bold text-white outline-none"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id} className="text-[#0f172a]">
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <h2 className="truncate text-sm font-bold tracking-tight">{projectName}</h2>
                )}
                <p className="mt-0.5 truncate text-[11px] text-sky-100/85">
                  {scopeNote ? `${scopeNote} · ` : 'Team Discussion · '}
                  {messages.length} {messages.length === 1 ? 'message' : 'messages'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((prev) => !prev)
                  if (searchOpen) setSearchQuery('')
                }}
                aria-label="Search messages"
                className={
                  'grid size-8 place-items-center rounded-xl transition ' +
                  (searchOpen ? 'bg-white/20 text-white' : 'text-sky-100 hover:bg-white/15 hover:text-white')
                }
              >
                <Search className="size-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close discussion"
                className="grid size-8 place-items-center rounded-xl text-sky-100 transition hover:bg-white/15 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {searchOpen && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 backdrop-blur-xs">
              <Search className="size-3.5 shrink-0 text-sky-200" />
              <input
                autoFocus
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search messages or team members…"
                className="w-full bg-transparent text-xs text-white outline-none placeholder:text-sky-100/65"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-[11px] font-semibold text-sky-200 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </header>

        <div ref={listRef} onScroll={(event) => {
          const list = event.currentTarget
          stickToBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80
        }} className="sr-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-[#f4f7fb] px-4 py-4 sm:px-5">
          {historyPage < totalPages && <button type="button" disabled={loadingHistory} onClick={() => void loadOlderMessages()} className="block w-full rounded-lg bg-white px-3 py-2 text-xs font-semibold text-primary disabled:opacity-60">{loadingHistory ? 'Loading…' : 'Load older messages'}</button>}
          {visibleMessages.map((message, index) => {
            const prev = index > 0 ? visibleMessages[index - 1] : undefined
            const prevDate = prev ? new Date(prev.createdAt).toDateString() : ''
            const currDate = new Date(message.createdAt).toDateString()
            const showDateDivider = currDate !== prevDate
            const dateLabel =
              currDate === todayStr
                ? 'Today'
                : currDate === yesterdayStr
                  ? 'Yesterday'
                  : new Date(message.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })

            const isMine = Boolean(
              currentUser?.membershipId && message.authorMembershipId
                ? message.authorMembershipId === currentUser.membershipId
                : currentUser?.fullName && message.authorName === currentUser.fullName,
            )
            const sameAuthorAsPrev = Boolean(
              prev &&
                !showDateDivider &&
                ((prev.authorMembershipId &&
                  message.authorMembershipId &&
                  prev.authorMembershipId === message.authorMembershipId) ||
                  (!prev.authorMembershipId && !message.authorMembershipId && prev.authorName === message.authorName)),
            )

            const roleLabel = message.authorDesignation
              ? `${message.authorRole ? `${message.authorRole} · ` : ''}${message.authorDesignation}`
              : message.authorRole || (isMine ? currentUser?.designation || currentUser?.role : 'Member')
            const initials = message.authorName
              .split(' ')
              .map((part) => part[0])
              .slice(0, 2)
              .join('')
              .toUpperCase()

            return (
              <div key={message.id} className={sameAuthorAsPrev ? 'pt-0.5' : 'pt-2.5'}>
                {showDateDivider && (
                  <div className="my-3 flex items-center gap-3">
                    <span className="h-px flex-1 bg-[#dce5f2]" />
                    <span className="rounded-full border border-[#dce5f2] bg-white px-3 py-0.5 text-[11px] font-semibold text-muted shadow-2xs">
                      {dateLabel}
                    </span>
                    <span className="h-px flex-1 bg-[#dce5f2]" />
                  </div>
                )}
                <div className={`flex items-end gap-2.5 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                  {!sameAuthorAsPrev ? (
                    isSafeAvatarUrl(message.authorAvatarUrl) ? (
                      <img
                        src={message.authorAvatarUrl}
                        alt={message.authorName}
                        className="size-8 shrink-0 rounded-full object-cover ring-2 ring-white shadow-xs"
                      />
                    ) : (
                      <span
                        className={
                          'grid size-8 shrink-0 place-items-center rounded-full text-[11px] font-bold shadow-xs ' +
                          (isMine ? 'bg-[#1d4ed8] text-white' : 'bg-white text-[#0f172a] ring-1 ring-[#dce5f2]')
                        }
                      >
                        {initials || 'U'}
                      </span>
                    )
                  ) : (
                    <span className="w-8 shrink-0" />
                  )}

                  <article
                    className={
                      'max-w-[82%] rounded-2xl px-4 py-2.5 shadow-xs ' +
                      (isMine
                        ? 'rounded-br-sm bg-gradient-to-br from-[#1d4ed8] to-[#2563eb] text-white'
                        : 'rounded-bl-sm border border-[#e2e8f0] bg-white text-[#0f172a]')
                    }
                  >
                    {!sameAuthorAsPrev && (
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        <b className="text-xs font-bold">{isMine ? 'You' : message.authorName}</b>
                        {roleLabel && (
                          <span
                            className={
                              'rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ' +
                              (isMine ? 'bg-white/20 text-sky-100' : 'bg-[#eff6ff] text-[#1d4ed8]')
                            }
                          >
                            {roleLabel}
                          </span>
                        )}
                      </div>
                    )}
                    <p
                      className={
                        'whitespace-pre-wrap break-words text-[13px] leading-5 ' +
                        (isMine ? 'text-white' : 'text-[#1e293b]')
                      }
                    >
                      {message.body}
                    </p>
                    <time
                      className={
                        'mt-1 block text-right text-[10px] tabular-nums ' +
                        (isMine ? 'text-sky-100/85' : 'text-muted')
                      }
                    >
                      {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </time>
                  </article>
                </div>
              </div>
            )
          })}
          {!visibleMessages.length && !error && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-[#eff6ff] text-[#2563eb] ring-1 ring-[#bfdbfe]">
                <MessagesSquare className="size-5" />
              </span>
              <p className="mt-3 text-sm font-semibold text-[#0f172a]">
                {searchQuery ? 'No matching messages' : 'No messages yet'}
              </p>
              <p className="mt-1 text-xs text-muted">
                {searchQuery
                  ? 'Try a different keyword or clear the search.'
                  : 'Start the conversation with your project team.'}
              </p>
            </div>
          )}
          {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        </div>

        <form
          onSubmit={(event) => void submit(event)}
          className="shrink-0 border-t border-[#dce5f2] bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <label className="sr-only" htmlFor="project-discussion-message">Message</label>
          <div className="flex items-end gap-2 rounded-2xl border border-[#cbd5e1] bg-[#f8fafc] p-2 transition focus-within:border-[#2563eb] focus-within:bg-white focus-within:ring-3 focus-within:ring-[#3b82f6]/15">
            <textarea
              id="project-discussion-message"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  if (!busy && body.trim()) {
                    event.currentTarget.form?.requestSubmit()
                  }
                }
              }}
              maxLength={4000}
              rows={2}
              placeholder="Write a message to the project team…"
              className="max-h-28 min-h-[42px] min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-[13px] text-[#0f172a] outline-none placeholder:text-muted"
            />
            <button
              type="submit"
              disabled={busy || !body.trim()}
              aria-label="Send message"
              className="sr-btn-primary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-45"
            >
              <Send className="size-3.5" />
              <span>Send</span>
            </button>
          </div>
          <p className="mt-1.5 px-1 text-[10px] text-muted">Enter to send · Shift+Enter for new line</p>
        </form>
      </motion.aside>
  )
}
