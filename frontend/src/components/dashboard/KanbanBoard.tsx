import { useState } from 'react'
import { CalendarDays, GripVertical } from 'lucide-react'
import type { TaskPriority, TaskRecord } from '../../services/workspaceService'

export type KanbanLaneKey = 'todo' | 'in_progress' | 'review' | 'completed'

const LANES: Array<{ key: KanbanLaneKey; label: string }> = [
  { key: 'todo', label: 'To Do' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'review', label: 'Review' },
  { key: 'completed', label: 'Completed' },
]

const PRIORITY_BORDER: Record<TaskPriority, string> = {
  low: 'border-l-slate-400',
  medium: 'border-l-blue-600',
  high: 'border-l-amber-500',
  critical: 'border-l-rose-600',
}

export function KanbanBoard({
  tasks,
  projectName,
  canMoveTo,
  onMoveTask,
  onOpenTask,
  assigneeName,
}: {
  tasks: TaskRecord[]
  projectName: (projectId: string) => string
  canMoveTo: (task: TaskRecord, target: KanbanLaneKey) => boolean
  onMoveTask: (task: TaskRecord, target: KanbanLaneKey) => void
  onOpenTask: (task: TaskRecord) => void
  assigneeName?: (membershipId?: string) => string | undefined
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [hoverLane, setHoverLane] = useState<KanbanLaneKey | null>(null)

  const draggedTask = draggingId ? tasks.find((t) => t.id === draggingId) : undefined

  return (
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
      {LANES.map((lane) => {
        const cards = tasks.filter(
          (task) =>
            task.status === lane.key ||
            (lane.key === 'in_progress' && task.status === 'changes_requested'),
        )
        const isDroppable = Boolean(draggedTask && canMoveTo(draggedTask, lane.key))
        const isActiveDropTarget = hoverLane === lane.key && isDroppable

        return (
          <section
            key={lane.key}
            aria-label={`${lane.label} column`}
            onDragOver={(event) => {
              if (!draggedTask || !canMoveTo(draggedTask, lane.key)) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              if (hoverLane !== lane.key) setHoverLane(lane.key)
            }}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
              if (hoverLane === lane.key) setHoverLane(null)
            }}
            onDrop={(event) => {
              event.preventDefault()
              const taskId = event.dataTransfer.getData('text/plain') || draggingId
              setHoverLane(null)
              setDraggingId(null)
              if (!taskId) return
              const dropped = tasks.find((t) => t.id === taskId)
              if (dropped && canMoveTo(dropped, lane.key)) {
                onMoveTask(dropped, lane.key)
              }
            }}
            className={
              'sr-kanban-lane flex min-h-[260px] flex-col rounded-3xl p-3.5 transition-colors ' +
              (isActiveDropTarget ? 'ring-2 ring-primary bg-primary-soft/55' : '')
            }
          >
            <header className="mb-3 flex items-center justify-between px-1">
              <h3 className="text-xs font-bold text-text">{lane.label}</h3>
              <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[10px] font-semibold tabular-nums text-text">
                {cards.length}
              </span>
            </header>

            <div className="flex-1 space-y-2.5">
              {cards.map((task) => {
                const isDragging = draggingId === task.id
                const overdue =
                  Boolean(task.deadline) &&
                  task.status !== 'completed' &&
                  task.status !== 'cancelled' &&
                  new Date(task.deadline!).getTime() < Date.now()
                const allowedTargets = LANES.filter(
                  (candidate) => candidate.key !== lane.key && canMoveTo(task, candidate.key),
                )
                const canDragThis = allowedTargets.length > 0
                const owner = assigneeName?.(task.assigneeMembershipId)

                return (
                  <article
                    key={task.id}
                    draggable={canDragThis}
                    onDragStart={(event) => {
                      if (!canDragThis) return
                      event.dataTransfer.setData('text/plain', task.id)
                      event.dataTransfer.effectAllowed = 'move'
                      setDraggingId(task.id)
                    }}
                    onDragEnd={() => {
                      setDraggingId(null)
                      setHoverLane(null)
                    }}
                    className={
                      'sr-kanban-card rounded-2xl border-l-[3px] p-3.5 transition ' +
                      PRIORITY_BORDER[task.priority] +
                      (canDragThis ? ' cursor-grab active:cursor-grabbing ' : ' ') +
                      (isDragging ? 'opacity-65 shadow-lg ring-2 ring-primary/40' : '')
                    }
                  >
                    <div className="flex items-start gap-2">
                      {canDragThis && (
                        <GripVertical className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden="true" />
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenTask(task)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <b className="block text-xs leading-4 text-text hover:text-primary">{task.title}</b>
                        <small className="mt-1 block truncate text-[10px] text-muted">
                          {projectName(task.projectId)}
                        </small>
                      </button>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="rounded-full bg-bg px-2 py-0.5 font-semibold capitalize text-text">
                        {task.priority}
                      </span>
                      {task.status === 'changes_requested' && (
                        <span className="rounded-full bg-orange-100 px-2 py-0.5 font-semibold text-orange-800">
                          Changes requested
                        </span>
                      )}
                      {task.deadline && (
                        <span
                          className={
                            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium tabular-nums ' +
                            (overdue ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700')
                          }
                        >
                          <CalendarDays className="size-2.5" />
                          {new Date(task.deadline).toLocaleDateString()}
                        </span>
                      )}
                      {owner && (
                        <span className="max-w-full truncate rounded-full bg-primary-soft px-2 py-0.5 font-medium text-primary">
                          {owner}
                        </span>
                      )}
                    </div>

                    {task.status === 'changes_requested' && task.reviewComment && (
                      <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10px] font-medium text-amber-900">
                        {task.reviewComment}
                      </p>
                    )}

                    {allowedTargets.length > 0 && (
                      <div className="mt-2.5 flex items-center gap-2 border-t border-border/60 pt-2">
                        <label className="sr-only" htmlFor={`move-${task.id}`}>
                          Move {task.title} to column
                        </label>
                        <select
                          id={`move-${task.id}`}
                          value=""
                          onChange={(event) => {
                            const next = event.target.value as KanbanLaneKey
                            if (next) onMoveTask(task, next)
                          }}
                          className="sr-input h-8 w-full rounded-lg border border-border px-2 text-[11px] font-medium text-text"
                        >
                          <option value="">Move to…</option>
                          {allowedTargets.map((target) => (
                            <option key={target.key} value={target.key}>
                              {target.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {task.status === 'review' && allowedTargets.length === 0 && (
                      <p className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-2 text-[10px] font-semibold text-emerald-800">
                        Waiting for Manager review.
                      </p>
                    )}
                  </article>
                )
              })}

              {isActiveDropTarget && (
                <div className="rounded-2xl border-2 border-dashed border-primary bg-primary-soft/50 py-5 text-center text-[11px] font-semibold text-primary">
                  Drop here to move to {lane.label}
                </div>
              )}

              {!cards.length && !isActiveDropTarget && (
                <p className="py-6 text-center text-[11px] text-muted">No tasks here.</p>
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}
