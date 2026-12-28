import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Download, ExternalLink, Eye, FileText, History, MessageSquare, Paperclip, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'
import { resolveBackendDownloadUrl, tryRefreshSession } from '../../services/apiClient'
import {
  workspaceService,
  type TaskAttachmentRecord,
  type TaskComment,
  type TaskHistoryRecord,
  type TaskRecord,
  type TaskRelationRecord,
} from '../../services/workspaceService'
import { CommandEmptyBlock } from './CommandPrimitives'

type TaskMemberOption = { membershipId: string; fullName: string }

export function TaskStructurePanel({
  task,
  candidateTasks,
  members = [],
  canManage,
  memberName,
  onChanged,
  showSubmissions = false,
  readOnlyHistoryOnly = false,
  refreshToken = 0,
}: {
  task: TaskRecord
  candidateTasks: TaskRecord[]
  members?: TaskMemberOption[]
  canManage: boolean
  memberName?: (membershipId?: string) => string
  onChanged?: () => void
  showSubmissions?: boolean
  readOnlyHistoryOnly?: boolean
  refreshToken?: number
}) {
  const [relationships, setRelationships] = useState<TaskRelationRecord | null>(null)
  const [history, setHistory] = useState<TaskHistoryRecord[]>([])
  const [attachments, setAttachments] = useState<TaskAttachmentRecord[]>([])
  const [comments, setComments] = useState<TaskComment[]>([])
  const [previewDoc, setPreviewDoc] = useState<TaskAttachmentRecord | null>(null)
  const [previewText, setPreviewText] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [zoom, setZoom] = useState(100)
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [subtaskAssignee, setSubtaskAssignee] = useState('')
  const [predecessorId, setPredecessorId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [prevTaskId, setPrevTaskId] = useState(task.id)
  const latestTaskIdRef = useRef(task.id)

  if (prevTaskId !== task.id) {
    setPrevTaskId(task.id)
    setRelationships(null)
    setHistory([])
    setAttachments([])
    setComments([])
    setPreviewDoc(null)
    setPreviewText(null)
    setError('')
  }

  async function refresh() {
    const targetTaskId = task.id
    const [related, audit, files, posts] = await Promise.all([
      workspaceService.taskRelationships(targetTaskId),
      workspaceService.taskHistory(targetTaskId),
      workspaceService.taskAttachments(targetTaskId),
      showSubmissions ? workspaceService.taskComments(targetTaskId) : Promise.resolve({ items: [] as TaskComment[] }),
    ])
    if (latestTaskIdRef.current !== targetTaskId) return
    setRelationships(related)
    setHistory(audit.items)
    setAttachments(files.items)
    if (showSubmissions) setComments(posts.items)
  }

  useEffect(() => {
    let active = true
    latestTaskIdRef.current = task.id
    Promise.all([
      workspaceService.taskRelationships(task.id),
      workspaceService.taskHistory(task.id),
      workspaceService.taskAttachments(task.id),
      showSubmissions ? workspaceService.taskComments(task.id) : Promise.resolve({ items: [] as TaskComment[] }),
    ])
      .then(([related, audit, files, posts]) => {
        if (!active) return
        setRelationships(related)
        setHistory(audit.items)
        setAttachments(files.items)
        if (showSubmissions) setComments(posts.items)
        setError('')
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load task details.')
      })
    return () => {
      active = false
    }
  }, [task.id, showSubmissions, refreshToken])

  useEffect(() => {
    if (!previewDoc) return
    const isText = previewDoc.mimeType.startsWith('text/') || previewDoc.mimeType === 'application/csv'
    if (!isText) return
    let active = true
    const url = resolveBackendDownloadUrl(`/api/attachments/${encodeURIComponent(previewDoc.id)}/download?inline=true`)
    void Promise.resolve().then(() => {
      if (active) {
        setPreviewLoading(true)
        setPreviewText(null)
      }
    })
    ;(async () => {
      let res = await fetch(url, { credentials: 'include' })
      if (res.status === 401 && (await tryRefreshSession())) {
        res = await fetch(url, { credentials: 'include' })
      }
      if (!res.ok) throw new Error('Could not load file preview.')
      return res.text()
    })()
      .then((text) => {
        if (active) setPreviewText(text)
      })
      .catch(() => {
        if (active) setPreviewText('Unable to preview this text file inline. Use Download instead.')
      })
      .finally(() => {
        if (active) setPreviewLoading(false)
      })
    return () => {
      active = false
    }
  }, [previewDoc])

  const dependencyOptions = useMemo(() => {
    const existingDependencies = new Set(relationships?.dependencies.map((dependency) => dependency.id) ?? [])
    return candidateTasks.filter(
      (candidate) =>
        candidate.projectId === task.projectId &&
        candidate.id !== task.id &&
        !existingDependencies.has(candidate.id),
    )
  }, [candidateTasks, task.id, task.projectId, relationships])

  async function createSubtask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const title = subtaskTitle.trim()
    if (!title) return
    setBusy(true)
    setError('')
    try {
      await workspaceService.createTask(task.projectId, {
        title,
        parentTaskId: task.id,
        ...(subtaskAssignee ? { assigneeMembershipId: subtaskAssignee } : {}),
      })
      setSubtaskTitle('')
      setSubtaskAssignee('')
      await refresh()
      onChanged?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create subtask.')
    } finally {
      setBusy(false)
    }
  }

  async function addDependency(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!predecessorId) return
    setBusy(true)
    setError('')
    try {
      await workspaceService.addTaskDependency(task.id, predecessorId)
      setPredecessorId('')
      await refresh()
      onChanged?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add dependency.')
    } finally {
      setBusy(false)
    }
  }

  const inlineUrl = (attachmentId: string) =>
    resolveBackendDownloadUrl(`/api/attachments/${encodeURIComponent(attachmentId)}/download?inline=true`)
  const downloadUrl = (attachmentId: string) =>
    resolveBackendDownloadUrl(`/api/attachments/${encodeURIComponent(attachmentId)}/download`)

  return (
    <div className="mt-5 space-y-5 border-t border-border pt-4 text-text">
      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          {error}
        </p>
      )}

      {/* Uploaded Files (visible to both Employee & Manager with direct inline View) */}
      <section className="rounded-2xl border border-border bg-slate-50/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#0f172a]">
            <Paperclip className="size-3.5 text-[#2563eb]" />
            Submitted Files &amp; Attachments
          </h3>
          <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-muted ring-1 ring-border">
            {attachments.length}
          </span>
        </div>

        {attachments.length > 0 ? (
          <ul className="mt-3 divide-y divide-border overflow-hidden rounded-xl border border-border bg-white">
            {attachments.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setPreviewText(null)
                    setZoom(100)
                    setPreviewDoc(file)
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#eff6ff] text-[#2563eb]">
                    <FileText className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <b className="block truncate text-xs font-semibold text-[#0f172a] hover:text-[#2563eb]">{file.originalName}</b>
                    <small className="text-[10px] text-muted tabular-nums">
                      {(file.sizeBytes / 1024).toFixed(1)} KB
                      {file.createdAt ? ` · ${new Date(file.createdAt).toLocaleString()}` : ''}
                    </small>
                  </div>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewText(null)
                      setZoom(100)
                      setPreviewDoc(file)
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] px-2.5 py-1.5 text-[11px] font-semibold text-[#1d4ed8] transition hover:bg-[#dbeafe]"
                  >
                    <Eye className="size-3" /> View
                  </button>
                  <a
                    href={downloadUrl(file.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[11px] font-semibold text-text transition hover:bg-slate-50"
                  >
                    <Download className="size-3" /> Save
                  </a>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-muted">No files uploaded for this task yet.</p>
        )}

        {previewDoc && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Full size preview of ${previewDoc.originalName}`}
            className="fixed inset-0 z-[80] flex flex-col bg-slate-950/75 p-2 backdrop-blur-sm sm:p-5"
          >
            <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-[#f8faff] px-4 py-3">
                <div className="min-w-0 flex-1">
                  <b className="block truncate text-sm font-bold text-[#0f172a]">{previewDoc.originalName}</b>
                  <small className="text-[11px] text-muted tabular-nums">
                    {(previewDoc.sizeBytes / 1024).toFixed(1)} KB · {previewDoc.mimeType}
                  </small>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(previewDoc.mimeType.startsWith('image/') ||
                    previewDoc.mimeType.startsWith('text/') ||
                    previewDoc.mimeType === 'application/csv') && (
                    <div className="mr-1 inline-flex items-center gap-1 rounded-xl border border-border bg-white px-1.5 py-1">
                      <button
                        type="button"
                        onClick={() => setZoom((z) => Math.max(50, z - 25))}
                        aria-label="Zoom out"
                        className="rounded-lg p-1 text-text hover:bg-slate-100"
                      >
                        <ZoomOut className="size-3.5" />
                      </button>
                      <span className="min-w-10 text-center text-[11px] font-bold tabular-nums text-[#0f172a]">
                        {zoom}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setZoom((z) => Math.min(250, z + 25))}
                        aria-label="Zoom in"
                        className="rounded-lg p-1 text-text hover:bg-slate-100"
                      >
                        <ZoomIn className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setZoom(100)}
                        aria-label="Reset zoom"
                        className="rounded-lg p-1 text-muted hover:bg-slate-100 hover:text-text"
                      >
                        <RotateCcw className="size-3.5" />
                      </button>
                    </div>
                  )}

                  {['image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv', 'application/pdf'].includes(
                    previewDoc.mimeType,
                  ) && (
                    <a
                      href={inlineUrl(previewDoc.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-1.5 text-xs font-semibold text-[#1d4ed8] transition hover:bg-[#eff6ff]"
                    >
                      <ExternalLink className="size-3.5" /> Open in New Tab
                    </a>
                  )}
                  <a
                    href={downloadUrl(previewDoc.id)}
                    className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
                  >
                    <Download className="size-3.5" /> Download / System App
                  </a>
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    aria-label="Close full size preview"
                    className="rounded-xl border border-border bg-white p-1.5 text-muted hover:bg-slate-100 hover:text-text"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </header>

              <div className="flex-1 overflow-auto bg-slate-100 p-4">
                {previewDoc.mimeType.startsWith('image/') ? (
                  <div className="flex min-h-full min-w-full items-center justify-center">
                    <img
                      src={inlineUrl(previewDoc.id)}
                      alt={previewDoc.originalName}
                      style={{ width: `${zoom}%`, maxWidth: 'none' }}
                      className="rounded-xl shadow-md transition-[width] duration-150"
                    />
                  </div>
                ) : previewDoc.mimeType === 'application/pdf' ? (
                  <iframe
                    title={previewDoc.originalName}
                    src={inlineUrl(previewDoc.id)}
                    sandbox=""
                    referrerPolicy="no-referrer"
                    className="h-full min-h-[75vh] w-full rounded-xl border border-border bg-white"
                  />
                ) : previewDoc.mimeType.startsWith('text/') || previewDoc.mimeType === 'application/csv' ? (
                  previewLoading ? (
                    <p className="py-12 text-center text-xs text-muted">Loading document…</p>
                  ) : (
                    <pre
                      style={{ fontSize: `${Math.round(12 * (zoom / 100))}px` }}
                      className="min-h-full whitespace-pre-wrap break-words rounded-xl border border-border bg-white p-5 font-mono leading-relaxed text-[#0f172a]"
                    >
                      {previewText}
                    </pre>
                  )
                ) : (
                  <div className="mx-auto mt-12 max-w-md rounded-2xl border border-border bg-white p-8 text-center shadow-sm">
                    <FileText className="mx-auto size-10 text-[#2563eb]" />
                    <h4 className="mt-3 text-sm font-bold text-[#0f172a]">{previewDoc.originalName}</h4>
                    <p className="mt-1.5 text-xs leading-5 text-muted">
                      Word, Excel, and Office documents open in your system&apos;s MS Office / LibreOffice app or Google Docs after downloading.
                    </p>
                    <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                      <a
                        href={downloadUrl(previewDoc.id)}
                        className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold"
                      >
                        <Download className="size-3.5" /> Open in System App / Download
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Submitted Posts / Comments (when shown inside Manager / Completed History) */}
      {showSubmissions && (
        <section className="rounded-2xl border border-border bg-slate-50/70 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#0f172a]">
              <MessageSquare className="size-3.5 text-[#2563eb]" />
              Posts &amp; Updates
            </h3>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-muted ring-1 ring-border">
              {comments.length}
            </span>
          </div>
          {comments.length > 0 ? (
            <div className="mt-3 space-y-2">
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
          ) : (
            <p className="mt-2 text-xs text-muted">No posts submitted yet.</p>
          )}
        </section>
      )}

      {!readOnlyHistoryOnly && relationships?.parent && (
        <section className="rounded-2xl border border-border bg-slate-50/70 p-4">
          <h3 className="text-xs font-bold text-[#0f172a]">Parent task</h3>
          <p className="mt-2 rounded-xl border border-border bg-white px-3 py-2 text-xs text-[#0f172a]">
            {relationships.parent.title} · <span className="capitalize text-muted">{relationships.parent.status.replaceAll('_', ' ')}</span>
          </p>
        </section>
      )}

      {!readOnlyHistoryOnly && (
        <section className="rounded-2xl border border-border bg-slate-50/70 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[#0f172a]">Subtasks</h3>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-muted ring-1 ring-border">
              {relationships?.subtasks.length ?? 0}
            </span>
          </div>
          {relationships && relationships.subtasks.length > 0 ? (
            <ul className="mt-2.5 divide-y divide-border overflow-hidden rounded-xl border border-border bg-white">
              {relationships.subtasks.map((subtask) => (
                <li key={subtask.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <span className="min-w-0 truncate font-medium text-[#0f172a]">
                    {subtask.title}
                    {memberName?.(subtask.assigneeMembershipId) ? (
                      <small className="ml-2 font-normal text-muted">{memberName(subtask.assigneeMembershipId)}</small>
                    ) : null}
                  </span>
                  <span className="shrink-0 rounded-full bg-[#eff6ff] px-2.5 py-0.5 text-[10px] font-semibold capitalize text-[#1d4ed8]">
                    {subtask.status.replaceAll('_', ' ')}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <CommandEmptyBlock text="No subtasks yet." />
          )}
          {canManage && (
            <form onSubmit={createSubtask} className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                value={subtaskTitle}
                onChange={(event) => setSubtaskTitle(event.target.value)}
                required
                maxLength={200}
                placeholder="New subtask title"
                className="sr-input h-9.5 min-w-0 flex-1 rounded-xl border border-border px-3 text-xs"
              />
              {members.length > 0 && (
                <select
                  aria-label="Subtask assignee"
                  value={subtaskAssignee}
                  onChange={(event) => setSubtaskAssignee(event.target.value)}
                  className="sr-input h-9.5 rounded-xl border border-border px-3 text-xs"
                >
                  <option value="">Unassigned</option>
                  {members.map((member) => (
                    <option key={member.membershipId} value={member.membershipId}>
                      {member.fullName}
                    </option>
                  ))}
                </select>
              )}
              <button disabled={busy} className="sr-btn-primary rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50">
                Add subtask
              </button>
            </form>
          )}
        </section>
      )}

      {!readOnlyHistoryOnly && (
        <section className="rounded-2xl border border-border bg-slate-50/70 p-4">
          <h3 className="text-xs font-bold text-[#0f172a]">Depends on</h3>
          {relationships && relationships.dependencies.length > 0 ? (
            <ul className="mt-2.5 divide-y divide-border overflow-hidden rounded-xl border border-border bg-white">
              {relationships.dependencies.map((dependency) => (
                <li key={dependency.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <span className="font-medium text-[#0f172a]">{dependency.title}</span>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold capitalize text-slate-700">
                    {dependency.status.replaceAll('_', ' ')}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <CommandEmptyBlock text="No dependencies." />
          )}
          {canManage && dependencyOptions.length > 0 && (
            <form onSubmit={addDependency} className="mt-3 flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="Predecessor task"
                required
                value={predecessorId}
                onChange={(event) => setPredecessorId(event.target.value)}
                className="sr-input h-9.5 min-w-0 flex-1 rounded-xl border border-border px-3 text-xs"
              >
                <option value="">Select a prerequisite task</option>
                {dependencyOptions.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.title}
                  </option>
                ))}
              </select>
              <button disabled={busy || !predecessorId} className="sr-btn-glass shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50">
                Add dependency
              </button>
            </form>
          )}
        </section>
      )}

      {/* Full Task Activity History */}
      <section className="rounded-2xl border border-border bg-slate-50/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#0f172a]">
            <History className="size-3.5 text-[#2563eb]" />
            {readOnlyHistoryOnly ? 'Total Task History' : 'Task History'}
          </h3>
          <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-muted ring-1 ring-border">
            {history.length} events
          </span>
        </div>
        {history.length > 0 ? (
          <ol className="mt-3 space-y-2">
            {history.map((item) => (
              <li key={item.id} className="rounded-xl border border-border bg-white px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="capitalize text-[#0f172a]">{item.action.replaceAll('_', ' ')}</b>
                  <small className="text-[10px] text-muted tabular-nums">
                    {new Date(item.createdAt).toLocaleString()}
                  </small>
                </div>
                <span className="mt-0.5 block text-[11px] capitalize text-muted">
                  Role: {item.actorRole}{item.reason ? ` · ${item.reason}` : ''}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <CommandEmptyBlock text="No history recorded yet." />
        )}
      </section>
    </div>
  )
}
