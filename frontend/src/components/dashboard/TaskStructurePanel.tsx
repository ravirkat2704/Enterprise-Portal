import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Download, Eye, FileText, History, MessageSquare, Paperclip, X } from 'lucide-react'
import { resolveBackendDownloadUrl } from '../../services/apiClient'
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
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [subtaskAssignee, setSubtaskAssignee] = useState('')
  const [predecessorId, setPredecessorId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function refresh() {
    const [related, audit, files, posts] = await Promise.all([
      workspaceService.taskRelationships(task.id),
      workspaceService.taskHistory(task.id),
      workspaceService.taskAttachments(task.id),
      showSubmissions ? workspaceService.taskComments(task.id) : Promise.resolve({ items: [] as TaskComment[] }),
    ])
    setRelationships(related)
    setHistory(audit.items)
    setAttachments(files.items)
    if (showSubmissions) setComments(posts.items)
  }

  useEffect(() => {
    let active = true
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
    fetch(url, { credentials: 'include' })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('Could not load file preview.'))))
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
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#eff6ff] text-[#2563eb]">
                    <FileText className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <b className="block truncate text-xs font-semibold text-[#0f172a]">{file.originalName}</b>
                    <small className="text-[10px] text-muted tabular-nums">
                      {(file.sizeBytes / 1024).toFixed(1)} KB
                      {file.createdAt ? ` · ${new Date(file.createdAt).toLocaleString()}` : ''}
                    </small>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewText(null)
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
          <div className="mt-3 overflow-hidden rounded-xl border border-[#bfdbfe] bg-white shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-[#eff6ff]/80 px-3.5 py-2">
              <span className="truncate text-xs font-semibold text-[#0f172a]">
                Preview: {previewDoc.originalName}
              </span>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                aria-label="Close file preview"
                className="rounded-lg p-1 text-muted hover:bg-white hover:text-text"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="max-h-[420px] overflow-auto bg-slate-50 p-3">
              {previewDoc.mimeType.startsWith('image/') ? (
                <img
                  src={inlineUrl(previewDoc.id)}
                  alt={previewDoc.originalName}
                  className="mx-auto max-h-[380px] rounded-lg object-contain"
                />
              ) : previewDoc.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewDoc.originalName}
                  src={inlineUrl(previewDoc.id)}
                  className="h-[380px] w-full rounded-lg border border-border bg-white"
                />
              ) : previewDoc.mimeType.startsWith('text/') || previewDoc.mimeType === 'application/csv' ? (
                previewLoading ? (
                  <p className="py-6 text-center text-xs text-muted">Loading preview…</p>
                ) : (
                  <pre className="whitespace-pre-wrap break-words rounded-lg border border-border bg-white p-3 font-mono text-[11px] text-[#0f172a]">
                    {previewText}
                  </pre>
                )
              ) : (
                <div className="py-6 text-center text-xs text-muted">
                  <p>Inline preview is not supported by browsers for this file type ({previewDoc.mimeType}).</p>
                  <a
                    href={downloadUrl(previewDoc.id)}
                    className="sr-btn-primary mt-3 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                  >
                    <Download className="size-3.5" /> Open / Download file
                  </a>
                </div>
              )}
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
            <form onSubmit={addDependency} className="mt-3 flex gap-2">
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
              <button disabled={busy || !predecessorId} className="sr-btn-glass rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50">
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
