import { useEffect, useState } from 'react'
import { Download, FileText, Paperclip, Trash2 } from 'lucide-react'
import { ApiError, resolveBackendDownloadUrl } from '../../services/apiClient'
import { workspaceService, type ProjectRecord } from '../../services/workspaceService'
import { CommandEmptyBlock, CommandModal } from './CommandPrimitives'

type ProjectAttachment = {
  id: string
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt?: string
}

export function ProjectDocumentsModal({
  project,
  onClose,
  onNotice,
}: {
  project: ProjectRecord | null
  onClose: () => void
  onNotice: (message: string) => void
}) {
  const [items, setItems] = useState<ProjectAttachment[]>([])
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [loadError, setLoadError] = useState<{ projectId: string; message: string } | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const loading = Boolean(project && loadedProjectId !== project.id)
  const currentLoadError = project && loadError?.projectId === project.id ? loadError.message : null
  const projectId = project?.id
  const [prevProjectId, setPrevProjectId] = useState(projectId)

  if (prevProjectId !== projectId) {
    setPrevProjectId(projectId)
    setItems([])
  }

  useEffect(() => {
    if (!projectId) return
    let active = true
    workspaceService
      .projectAttachments(projectId)
      .then((res) => {
        if (active) {
          setItems(res.items ?? [])
          setLoadError(null)
        }
      }).catch((cause: unknown) => {
        if (active) {
          setItems([])
          const message = cause instanceof ApiError && cause.status === 403
            ? 'You do not have access to these project documents.'
            : cause instanceof ApiError && cause.status === 404
              ? 'This project or its documents could not be found.'
              : cause instanceof Error
                ? cause.message
                : 'Could not load project documents. Check your connection and try again.'
          setLoadError({ projectId, message })
        }
      })
      .finally(() => {
        if (active) setLoadedProjectId(projectId)
      })
    return () => {
      active = false
    }
  }, [projectId, reloadKey])

  if (!project) return null

  async function handleUpload(file: File | undefined) {
    if (!file || !project) return
    const allowedExt = /\.(pdf|png|jpe?g|webp|txt|csv|docx?|xlsx?)$/i
    if (!allowedExt.test(file.name)) {
      onNotice('Unsupported file type. Allowed: PDF, PNG, JPEG, WEBP, TXT, CSV, DOCX, XLSX.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      onNotice('Document must be 10 MB or smaller.')
      return
    }
    setUploading(true)
    try {
      const res = await workspaceService.uploadProjectAttachment(project.id, file)
      setItems((prev) => [res.attachment, ...prev])
      setLoadError(null)
      onNotice(`Uploaded "${res.attachment.originalName}" to ${project.name}.`)
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : 'Could not upload project document.')
    } finally {
      setUploading(false)
    }
  }

  async function handleDelete(attachmentId: string) {
    if (!project) return
    try {
      await workspaceService.deleteProjectAttachment(project.id, attachmentId)
      setItems((prev) => prev.filter((item) => item.id !== attachmentId))
      onNotice('Project document removed.')
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : 'Could not remove project document.')
    }
  }

  return (
    <CommandModal
      eyebrow="Project Documents"
      title={project.name}
      titleId="project-documents-title"
      subtitle="Upload project specs, briefs, and reference files (PDF, PNG, JPEG, WEBP, TXT, CSV, DOCX, XLSX)."
      onClose={onClose}
    >
      <div className="space-y-4">
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-primary-soft/45 px-4 py-4 text-xs font-semibold text-primary transition hover:border-primary hover:bg-primary-soft">
          <Paperclip className="size-4" />
          <span>{uploading ? 'Uploading document…' : 'Choose document to upload'}</span>
          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
            disabled={uploading}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              void handleUpload(file)
            }}
          />
        </label>

        {currentLoadError && (
          <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] font-medium text-amber-900 sm:flex-row sm:items-center sm:justify-between" role="alert">
            <span>{currentLoadError}</span>
            <button
              type="button"
              onClick={() => {
                setLoadedProjectId(null)
                setLoadError(null)
                setReloadKey((current) => current + 1)
              }}
              className="self-start rounded-lg border border-amber-300 px-3 py-1.5 font-semibold hover:bg-amber-100 sm:self-auto"
            >
              Try again
            </button>
          </div>
        )}

        {loading ? (
          <p className="py-6 text-center text-xs text-muted">Loading project documents…</p>
        ) : items.length > 0 ? (
          <div className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {items.map((doc) => (
              <div key={doc.id} className="flex flex-wrap items-center gap-3 px-3 py-3 sm:px-4">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                  <FileText className="size-4" />
                </span>
                <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-0">
                  <b className="block truncate text-xs text-text">{doc.originalName}</b>
                  <small className="text-[10px] text-muted tabular-nums">
                    {(doc.sizeBytes / 1024).toFixed(1)} KB
                    {doc.createdAt ? ` · ${new Date(doc.createdAt).toLocaleDateString()}` : ''}
                  </small>
                </div>
                <div className="ml-auto flex w-full items-center justify-end gap-2 sm:w-auto">
                  <a
                    href={resolveBackendDownloadUrl(`/api/attachments/${encodeURIComponent(doc.id)}/download`)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-text hover:bg-primary-soft"
                  >
                    <Download className="size-3" /> Download
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleDelete(doc.id)}
                    aria-label={`Delete ${doc.originalName}`}
                    className="rounded-lg p-1.5 text-muted transition hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          !currentLoadError && <CommandEmptyBlock text="No documents uploaded for this project yet." />
        )}
      </div>
    </CommandModal>
  )
}
