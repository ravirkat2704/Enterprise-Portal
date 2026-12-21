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
    <section className="fixed inset-x-3 bottom-3 z-50 flex max-h-[min(78vh,680px)] flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl sm:inset-x-auto sm:right-6 sm:w-[min(460px,calc(100vw-3rem))]">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-gradient-to-r from-[#09152b] via-[#1d4ed8] to-[#2563eb] px-4 py-3 text-white">
        <div className="flex min-w-0 items-center gap-2">
          <MessageCircle className="size-4 shrink-0 text-sky-200" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">Project discussion</h2>
            <p className="truncate text-[11px] text-sky-100/85">{projectName} · Live</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close discussion"
          className="rounded-lg px-2 py-1 text-sm text-sky-100 transition hover:bg-white/15 hover:text-white"
        >
          ×
        </button>
      </header>

      <div ref={listRef} className="min-h-40 flex-1 space-y-3 overflow-y-auto bg-slate-50/60 p-4">
        {messages.map((message) => {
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
            <div key={message.id} className={`flex items-end gap-2 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
              {isSafeAvatarUrl(message.authorAvatarUrl) ? (
                <img
                  src={message.authorAvatarUrl}
                  alt={message.authorName}
                  className="size-7 shrink-0 rounded-full object-cover ring-1 ring-border"
                />
              ) : (
                <span
                  className={
                    'grid size-7 shrink-0 place-items-center rounded-full text-[10px] font-bold ' +
                    (isMine ? 'bg-[#1d4ed8] text-white' : 'bg-slate-200 text-[#0f172a]')
                  }
                >
                  {initials || 'U'}
                </span>
              )}

              <article
                className={
                  'max-w-[78%] rounded-2xl px-3.5 py-2.5 shadow-xs ' +
                  (isMine
                    ? 'rounded-br-sm bg-gradient-to-br from-[#1d4ed8] to-[#2563eb] text-white'
                    : 'rounded-bl-sm border border-border bg-white text-[#0f172a]')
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
                    'mt-1 block text-right text-[9px] tabular-nums ' +
                    (isMine ? 'text-sky-100/80' : 'text-muted')
                  }
                >
                  {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </time>
              </article>
            </div>
          )
        })}
        {!messages.length && !error && (
          <p className="py-10 text-center text-xs text-muted">Start the conversation with your project team.</p>
        )}
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      </div>

      <form onSubmit={(event) => void submit(event)} className="border-t border-border bg-white p-3">
        <label className="sr-only" htmlFor="project-discussion-message">Message</label>
        <textarea
          id="project-discussion-message"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={4000}
          rows={2}
          placeholder="Write a message to the project team…"
          className="sr-input w-full resize-none rounded-xl border border-border p-3 text-xs"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted">Real-time chat for project members</span>
          <button
            type="submit"
            disabled={busy || !body.trim()}
            className="sr-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <Send className="size-3.5" /> Send
          </button>
        </div>
      </form>
    </section>
  )
}
