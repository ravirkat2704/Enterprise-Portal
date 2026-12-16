import { useState, type FormEvent } from 'react'
import { BriefcaseBusiness, ClipboardList, Search } from 'lucide-react'
import { CommandCard, CommandEmptyBlock } from './CommandPrimitives'
import type { PlatformProjectRecord, PlatformTaskRecord } from '../../services/superadminService'

type WorkMode = 'projects' | 'tasks'

export function PlatformWorkView({
  mode,
  onMode,
  projects,
  tasks,
  page,
  totalPages,
  total,
  loading,
  onPage,
  onSearch,
  onProjectStatus,
  onTaskStatus,
  onWorkAction,
}: {
  mode: WorkMode
  onMode: (mode: WorkMode) => void
  projects: PlatformProjectRecord[]
  tasks: PlatformTaskRecord[]
  page: number
  totalPages: number
  total: number
  loading: boolean
  onPage: (page: number) => void
  onSearch: (search: string) => void
  onProjectStatus: (id: string, status: PlatformProjectRecord['status']) => void
  onTaskStatus: (id: string, status: PlatformTaskRecord['status']) => void
  onWorkAction: (action: 'createProject' | 'editProject' | 'deleteProject' | 'createTask' | 'editTask' | 'deleteTask', record?: PlatformProjectRecord | PlatformTaskRecord) => void
}) {
  const [query, setQuery] = useState('')
  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSearch(query.trim())
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(['projects', 'tasks'] as const).map((item) => (
          <button key={item} type="button" onClick={() => onMode(item)} className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold ${mode === item ? 'bg-[#09152b] text-sky-200' : 'border border-border bg-white text-text'}`}>
            {item === 'projects' ? <BriefcaseBusiness className="size-3.5" /> : <ClipboardList className="size-3.5" />}
            {item === 'projects' ? 'Projects' : 'Tasks'}
          </button>
        ))}
        <form onSubmit={submitSearch} className="ml-auto flex min-w-[min(100%,300px)] flex-1 gap-2 sm:flex-none">
          <label className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search across organizations" className="sr-input h-9 w-full rounded-lg border border-border pl-9 pr-3 text-xs" />
          </label>
          <button type="submit" className="sr-btn-glass rounded-lg px-3 text-xs font-semibold">Search</button>
        </form>
      </div>

      <CommandCard title={mode === 'projects' ? 'All organization projects' : 'All organization tasks'} subtitle="Platform oversight across active and archived work" padded>
        {mode === 'projects' && <button type="button" onClick={() => onWorkAction('createProject')} className="sr-btn-primary mb-3 rounded-lg px-3 py-2 text-xs font-semibold">Create project</button>}
        {loading ? <p className="py-8 text-center text-xs text-muted">Loading work items…</p> : mode === 'projects' ? (
          <div className="divide-y divide-border">
            {projects.map((project) => (
              <div key={project.id} className="flex flex-col gap-2 py-3.5 first:pt-0 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1"><b className="block truncate text-xs text-text">{project.name}</b><small className="text-[11px] text-muted">{project.organizationName} · {project.priority}{project.endDate ? ` · Due ${new Date(project.endDate).toLocaleDateString()}` : ''}</small></div>
                <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`platform-project-${project.id}`}>Project status</label>
                <select id={`platform-project-${project.id}`} value={project.status} onChange={(event) => onProjectStatus(project.id, event.target.value as PlatformProjectRecord['status'])} className="sr-input h-9 rounded-lg border border-border px-2 text-xs">
                  {['planned', 'active', 'on_hold', 'completed', 'archived'].map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}
                </select>
                <button type="button" onClick={() => onWorkAction('createTask', project)} className="sr-btn-glass rounded-lg px-2 py-2 text-[11px] font-semibold">Add task</button>
                <button type="button" onClick={() => onWorkAction('editProject', project)} className="sr-btn-glass rounded-lg px-2 py-2 text-[11px] font-semibold">Edit / assign</button>
                <button type="button" onClick={() => onWorkAction('deleteProject', project)} className="rounded-lg border border-rose-200 px-2 py-2 text-[11px] font-semibold text-rose-700">Delete</button>
                </div>
              </div>
            ))}
            {!projects.length && <CommandEmptyBlock text="No projects found." />}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {tasks.map((task) => (
              <div key={task.id} className="flex flex-col gap-2 py-3.5 first:pt-0 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1"><b className="block truncate text-xs text-text">{task.title}</b><small className="text-[11px] text-muted">{task.organizationName} · {task.projectName} · {task.priority}{task.deadline ? ` · Due ${new Date(task.deadline).toLocaleDateString()}` : ''}</small></div>
                <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`platform-task-${task.id}`}>Task status</label>
                <select id={`platform-task-${task.id}`} value={task.status} onChange={(event) => onTaskStatus(task.id, event.target.value as PlatformTaskRecord['status'])} className="sr-input h-9 rounded-lg border border-border px-2 text-xs">
                  {['todo', 'in_progress', 'review', 'changes_requested', 'completed', 'cancelled'].map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}
                </select>
                <button type="button" onClick={() => onWorkAction('editTask', task)} className="sr-btn-glass rounded-lg px-2 py-2 text-[11px] font-semibold">Edit / assign</button>
                <button type="button" onClick={() => onWorkAction('deleteTask', task)} className="rounded-lg border border-rose-200 px-2 py-2 text-[11px] font-semibold text-rose-700">Delete</button>
                </div>
              </div>
            ))}
            {!tasks.length && <CommandEmptyBlock text="No tasks found." />}
          </div>
        )}
        <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-[11px] text-muted">
          <span>{total} total · page {page} of {totalPages}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1 || loading} onClick={() => onPage(page - 1)} className="sr-btn-glass rounded-lg px-3 py-1.5 font-semibold disabled:opacity-40">Previous</button>
            <button type="button" disabled={page >= totalPages || loading} onClick={() => onPage(page + 1)} className="sr-btn-glass rounded-lg px-3 py-1.5 font-semibold disabled:opacity-40">Next</button>
          </div>
        </div>
      </CommandCard>
    </div>
  )
}
