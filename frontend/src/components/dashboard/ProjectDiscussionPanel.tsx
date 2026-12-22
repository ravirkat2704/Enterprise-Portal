import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { MessageCircle, Send } from 'lucide-react'
import { subscribeToProjectRoom, subscribeToRealtime } from '../../lib/realtime'
import { isSafeAvatarUrl } from '../../lib/utils'
import type { AuthUser } from '../../types/auth'
import { authService } from '../../services/authService'
import { workspaceService, type ProjectDiscussionMessage } from '../../services/workspaceService'

export function ProjectDiscussionPanel({
  projectId,
  projectName,
  currentUser,
  onClose,
}: {
  projectId: string
  projectName: string
  currentUser?: AuthUser | null
  onClose: () => void
}) {
  const [messages, setMessages] = useState<ProjectDiscussionMessage[]>([])
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [prevProjectId, setPrevProjectId] = useState(projectId)
  const [busy, setBusy] = useState(false)
  const [{ todayStr, yesterdayStr }] = useState(() => {
    const today = new Date()
    const yesterday = new Date(today)
    yesterday.setDate(yesterday.getDate() - 1)
    return { todayStr: today.toDateString(), yesterdayStr: yesterday.toDateString() }
  })
  const [realtimeConnected, setRealtimeConnected] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const latestProjectIdRef = useRef(projectId)

  if (prevProjectId !== projectId) {
    setPrevProjectId(projectId)
    setMessages([])
    setError('')
  }

  const refresh = useCallback(async () => {
    const targetProjectId = projectId
    try {
      const result = await workspaceService.projectDiscussion(targetProjectId)
      if (latestProjectIdRef.current !== targetProjectId) return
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
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [realtimeConnected, refresh])

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages.length])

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
    <section className="fixed inset-x-3 bottom-3 z-50 flex max-h-[min(82vh,680px)] flex-col overflow-hidden rounded-2xl border border-[#cbd5e1]/80 bg-white shadow-[0_24px_60px_-15px_rgba(15,23,42,0.35)] sm:inset-x-auto sm:right-6 sm:w-[min(460px,calc(100vw-3rem))]">
      <header className="flex items-center justify-between gap-3 border-b border-white/10 bg-gradient-to-r from-[#09152b] via-[#13326b] to-[#1d4ed8] px-4 py-3.5 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/12 ring-1 ring-white/20">
            <MessageCircle className="size-4 text-sky-200" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-bold tracking-tight">Project Discussion</h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-sky-100">
                <span
                  className={
                    'size-1.5 rounded-full ' +
                    (realtimeConnected ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]' : 'bg-amber-300')
                  }
                />
                {realtimeConnected ? 'Live' : 'Syncing'}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-sky-100/80">
              {projectName} · {messages.length} {messages.length === 1 ? 'message' : 'messages'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close discussion"
          className="grid size-8 shrink-0 place-items-center rounded-xl text-base text-sky-100 transition hover:bg-white/15 hover:text-white"
        >
          ×
        </button>
      </header>

      <div ref={listRef} className="sr-scroll min-h-48 flex-1 space-y-3 overflow-y-auto bg-[#f8fafc] p-4">
        {messages.map((message, index) => {
          const prevDate = index > 0 ? new Date(messages[index - 1]!.createdAt).toDateString() : ''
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
            <div key={message.id} className="space-y-3">
              {showDateDivider && (
                <div className="flex items-center justify-center py-1">
                  <span className="rounded-full border border-border bg-white px-3 py-0.5 text-[10px] font-semibold text-muted shadow-2xs">
                    {dateLabel}
                  </span>
                </div>
              )}
              <div className={`flex items-end gap-2 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                {isSafeAvatarUrl(message.authorAvatarUrl) ? (
                  <img
                    src={message.authorAvatarUrl}
                    alt={message.authorName}
                    className="size-7 shrink-0 rounded-full object-cover ring-1 ring-border"
                  />
                ) : (
                  <span
                    className={
                      'grid size-7 shrink-0 place-items-center rounded-full text-[10px] font-bold shadow-2xs ' +
                      (isMine ? 'bg-[#1d4ed8] text-white' : 'bg-slate-200 text-[#0f172a]')
                    }
                  >
                    {initials || 'U'}
                  </span>
                )}

                <article
                  className={
                    'max-w-[80%] rounded-2xl px-3.5 py-2.5 shadow-xs transition ' +
                    (isMine
                      ? 'rounded-br-sm bg-gradient-to-br from-[#1d4ed8] to-[#2563eb] text-white'
                      : 'rounded-bl-sm border border-[#e2e8f0] bg-white text-[#0f172a]')
                  }
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <b className="text-[11px] font-bold">{isMine ? 'You' : message.authorName}</b>
                    {roleLabel && (
                      <span
                        className={
                          'rounded-full px-2 py-0.5 text-[9px] font-semibold capitalize ' +
                          (isMine ? 'bg-white/20 text-sky-100' : 'bg-[#eff6ff] text-[#1d4ed8]')
                        }
                      >
                        {roleLabel}
                      </span>
                    )}
                  </div>
                  <p
                    className={
                      'mt-1 whitespace-pre-wrap break-words text-xs leading-5 ' +
                      (isMine ? 'text-white' : 'text-[#334155]')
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
        {!messages.length && !error && (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <span className="grid size-11 place-items-center rounded-2xl bg-[#eff6ff] text-[#2563eb]">
              <MessageCircle className="size-5" />
            </span>
            <p className="mt-3 text-xs font-semibold text-[#0f172a]">No messages yet</p>
            <p className="mt-1 text-[11px] text-muted">Start the conversation with your project team.</p>
          </div>
        )}
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      </div>

      <form onSubmit={(event) => void submit(event)} className="border-t border-border bg-white p-3">
        <label className="sr-only" htmlFor="project-discussion-message">Message</label>
        <div className="flex items-end gap-2 rounded-2xl border border-border bg-slate-50/70 p-2 focus-within:border-[#3b82f6] focus-within:bg-white focus-within:ring-3 focus-within:ring-[#3b82f6]/15">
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
            className="max-h-28 min-h-[42px] flex-1 resize-none bg-transparent px-2 py-1.5 text-xs text-[#0f172a] outline-none placeholder:text-muted"
          />
          <button
            type="submit"
            disabled={busy || !body.trim()}
            aria-label="Send message"
            className="sr-btn-primary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-45"
          >
            <Send className="size-3.5" />
            <span>Send</span>
          </button>
        </div>
        <p className="mt-1.5 px-1 text-[10px] text-muted">Enter to send · Shift+Enter for new line</p>
      </form>
    </section>
  )
}
