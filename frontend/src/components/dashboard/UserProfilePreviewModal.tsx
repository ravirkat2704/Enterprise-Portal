import { BriefcaseBusiness, Mail, Phone, ShieldCheck } from 'lucide-react'
import { isSafeAvatarUrl } from '../../lib/utils'
import { CommandModal } from './CommandPrimitives'

export type ProfileInspectTarget = {
  fullName: string
  email?: string
  phone?: string
  designation?: string
  role?: string
  avatarUrl?: string
}

export function UserProfilePreviewModal({
  person,
  onClose,
}: {
  person: ProfileInspectTarget | null
  onClose: () => void
}) {
  if (!person) return null

  const initials =
    person.fullName
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'U'

  return (
    <CommandModal
      eyebrow="Team Member Profile"
      title={person.fullName}
      titleId="user-profile-preview-title"
      subtitle={person.designation || (person.role ? `${person.role} account` : 'Workspace member')}
      maxWidthClass="max-w-md"
      onClose={onClose}
    >
      <div className="space-y-5 pt-4">
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#dfe4f5] bg-gradient-to-b from-[#eff6ff]/80 to-white p-5 text-center">
          {isSafeAvatarUrl(person.avatarUrl) ? (
            <img
              src={person.avatarUrl}
              alt={person.fullName}
              className="size-24 rounded-full object-cover ring-4 ring-[#3b82f6]/25 shadow-md"
            />
          ) : (
            <span className="grid size-24 place-items-center rounded-full bg-gradient-to-br from-[#1d4ed8] via-[#2563eb] to-[#38bdf8] text-2xl font-extrabold text-white shadow-md">
              {initials}
            </span>
          )}
          <div>
            <h3 className="text-base font-bold text-[#0f172a]">{person.fullName}</h3>
            {person.role && (
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#2563eb] to-[#3b82f6] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                <ShieldCheck className="size-3" />
                {person.role}
              </span>
            )}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center gap-3 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2.5">
            <Mail className="size-4 shrink-0 text-[#2563eb]" />
            <div className="min-w-0 flex-1">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Email</span>
              <span className="block truncate text-xs font-semibold text-[#0f172a]">
                {person.email || 'Not provided'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2.5">
            <Phone className="size-4 shrink-0 text-[#2563eb]" />
            <div className="min-w-0 flex-1">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Mobile No</span>
              <span className="block truncate text-xs font-semibold text-[#0f172a] tabular-nums">
                {person.phone || 'Not provided'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2.5">
            <BriefcaseBusiness className="size-4 shrink-0 text-[#2563eb]" />
            <div className="min-w-0 flex-1">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Designation</span>
              <span className="block truncate text-xs font-semibold text-[#0f172a]">
                {person.designation || 'Not specified'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </CommandModal>
  )
}
