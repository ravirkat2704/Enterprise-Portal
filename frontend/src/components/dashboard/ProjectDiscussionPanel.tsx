import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { MessageCircle, Send } from 'lucide-react'
import { subscribeToProjectRoom, subscribeToRealtime } from '../../lib/realtime'
import { workspaceService, type ProjectDiscussionMessage } from '../../services/workspaceService'

export function ProjectDiscussionPanel({
  projectId,
  projectName,
  onClose,
}: {
  projectId: string
  projectName: string
  onClose: () => void
}) {
  const [messages, setMessages] = useState<ProjectDiscussionMessage[]>([])
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const result = await workspaceService.projectDiscussion(projectId)
      setMessages(result.items)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the project discussion.')
    }
  }, [projectId])

  useEffect(() => {
    void Promise.resolve().then(refresh)
    subscribeToProjectRoom(projectId)
    return subscribeToRealtime({
      onWorkspaceEvent: (event, payload) => {
        const messageProjectId = (payload as { projectId?: string } | null)?.projectId
        if (event === 'discussion:message' && messageProjectId === projectId) void refresh()
      },
    })
  }, [projectId, refresh])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const nextBody = body.trim()
    if (!nextBody) return
    setBusy(true)
    try {
      await workspaceService.postProjectDiscussion(projectId, nextBody)
      setBody('')
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not post your message.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="fixed inset-x-3 bottom-3 z-50 flex max-h-[min(78vh,680px)] flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl sm:inset-x-auto sm:right-6 sm:w-[min(440px,calc(100vw-3rem))]">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-slate-50 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <MessageCircle className="size-4 shrink-0 text-primary" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-text">Project discussion</h2>
            <p className="truncate text-[11px] text-muted">{projectName}</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close discussion" className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-slate-200">×</button>
      </header>
      <div className="min-h-32 flex-1 space-y-3 overflow-y-auto p-4">
        {messages.map((message) => (
          <article key={message.id} className="rounded-xl bg-slate-50 px-3 py-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <b className="truncate text-xs text-text">{message.authorName}</b>
              <time className="shrink-0 text-[10px] text-muted">{new Date(message.createdAt).toLocaleString()}</time>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-slate-700">{message.body}</p>
          </article>
        ))}
        {!messages.length && !error && <p className="py-10 text-center text-xs text-muted">Start the conversation with your project team.</p>}
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      </div>
      <form onSubmit={(event) => void submit(event)} className="border-t border-border p-3">
        <label className="sr-only" htmlFor="project-discussion-message">Message</label>
        <textarea id="project-discussion-message" value={body} onChange={(event) => setBody(event.target.value)} maxLength={4000} rows={3} placeholder="Write a message to the project team…" className="sr-input w-full resize-none rounded-xl border border-border p-3 text-xs" />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted">Messages are visible to project members.</span>
          <button type="submit" disabled={busy || !body.trim()} className="sr-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-text disabled:opacity-50">
            <Send className="size-3.5" /> Send
          </button>
        </div>
      </form>
    </section>
  )
}
