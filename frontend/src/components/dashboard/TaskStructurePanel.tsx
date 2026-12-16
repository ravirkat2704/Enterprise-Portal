import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { CommandEmptyBlock } from './CommandPrimitives'
import { workspaceService, type TaskHistoryRecord, type TaskRecord, type TaskRelationRecord } from '../../services/workspaceService'

type TaskMemberOption = { membershipId: string; fullName: string }

export function TaskStructurePanel({
  task,
  candidateTasks,
  members = [],
  canManage,
  memberName,
  onChanged,
}: {
  task: TaskRecord
  candidateTasks: TaskRecord[]
  members?: TaskMemberOption[]
  canManage: boolean
  memberName?: (membershipId?: string) => string
  onChanged?: () => void
}) {
  const [relationships, setRelationships] = useState<TaskRelationRecord | null>(null)
  const [history, setHistory] = useState<TaskHistoryRecord[]>([])
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [subtaskAssignee, setSubtaskAssignee] = useState('')
  const [predecessorId, setPredecessorId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function refresh() {
    const [related, audit] = await Promise.all([
      workspaceService.taskRelationships(task.id),
      workspaceService.taskHistory(task.id),
    ])
    setRelationships(related)
    setHistory(audit.items)
  }

  useEffect(() => {
    let active = true
    Promise.all([workspaceService.taskRelationships(task.id), workspaceService.taskHistory(task.id)])
      .then(([related, audit]) => {
        if (!active) return
        setRelationships(related)
        setHistory(audit.items)
        setError('')
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load task details.')
      })
    return () => { active = false }
  }, [task.id])

  const dependencyOptions = useMemo(
    () => {
      const existingDependencies = new Set(relationships?.dependencies.map((dependency) => dependency.id) ?? [])
      return candidateTasks.filter((candidate) => candidate.projectId === task.projectId && candidate.id !== task.id && !existingDependencies.has(candidate.id))
    },
    [candidateTasks, task.id, task.projectId, relationships],
  )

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

  return (
    <div className="mt-5 space-y-5 border-t border-white/10 pt-4">
      {error && <p role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-[11px] text-rose-200">{error}</p>}
      {relationships?.parent && (
        <section>
          <h3 className="text-xs font-bold text-white">Parent task</h3>
          <p className="mt-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[11px] text-slate-200">{relationships.parent.title} · {relationships.parent.status.replaceAll('_', ' ')}</p>
        </section>
      )}

      <section>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-white">Subtasks</h3>
          <span className="text-[10px] text-slate-400">{relationships?.subtasks.length ?? 0}</span>
        </div>
        {relationships && relationships.subtasks.length > 0 ? (
          <ul className="mt-2 divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
            {relationships.subtasks.map((subtask) => (
              <li key={subtask.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-[11px]">
                <span className="min-w-0 truncate text-slate-100">{subtask.title}<small className="ml-2 text-slate-400">{memberName?.(subtask.assigneeMembershipId) ?? ''}</small></span>
                <span className="shrink-0 capitalize text-primary">{subtask.status.replaceAll('_', ' ')}</span>
              </li>
            ))}
          </ul>
        ) : <CommandEmptyBlock text="No subtasks yet." />}
        {canManage && (
          <form onSubmit={createSubtask} className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input value={subtaskTitle} onChange={(event) => setSubtaskTitle(event.target.value)} required maxLength={200} placeholder="New subtask title" className="sr-input h-9.5 min-w-0 flex-1 rounded-lg border px-3 text-xs" />
            {members.length > 0 && (
              <select aria-label="Subtask assignee" value={subtaskAssignee} onChange={(event) => setSubtaskAssignee(event.target.value)} className="sr-input h-9.5 rounded-lg border px-3 text-xs">
                <option value="">Unassigned</option>
                {members.map((member) => <option key={member.membershipId} value={member.membershipId}>{member.fullName}</option>)}
              </select>
            )}
            <button disabled={busy} className="sr-btn-primary rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-50">Add subtask</button>
          </form>
        )}
      </section>

      <section>
        <h3 className="text-xs font-bold text-white">Depends on</h3>
        {relationships && relationships.dependencies.length > 0 ? (
          <ul className="mt-2 divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
            {relationships.dependencies.map((dependency) => (
              <li key={dependency.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-[11px]">
                <span className="text-slate-100">{dependency.title}</span>
                <span className="shrink-0 capitalize text-primary">{dependency.status.replaceAll('_', ' ')}</span>
              </li>
            ))}
          </ul>
        ) : <CommandEmptyBlock text="No dependencies." />}
        {canManage && dependencyOptions.length > 0 && (
          <form onSubmit={addDependency} className="mt-2 flex gap-2">
            <select aria-label="Predecessor task" required value={predecessorId} onChange={(event) => setPredecessorId(event.target.value)} className="sr-input h-9.5 min-w-0 flex-1 rounded-lg border px-3 text-xs">
              <option value="">Select a prerequisite task</option>
              {dependencyOptions.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.title}</option>)}
            </select>
            <button disabled={busy || !predecessorId} className="sr-btn-glass rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-50">Add dependency</button>
          </form>
        )}
      </section>

      <section>
        <h3 className="text-xs font-bold text-white">Task history</h3>
        {history.length > 0 ? (
          <ol className="mt-2 space-y-2">
            {history.map((item) => (
              <li key={item.id} className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-[11px]">
                <b className="text-white">{item.action.replaceAll('_', ' ')}</b>
                <span className="ml-2 text-slate-400">{item.actorRole} · {new Date(item.createdAt).toLocaleString()}</span>
                {item.reason && <p className="mt-1 text-slate-300">{item.reason}</p>}
              </li>
            ))}
          </ol>
        ) : <CommandEmptyBlock text="No task history recorded yet." />}
      </section>
    </div>
  )
}
