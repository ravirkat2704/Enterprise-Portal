import { useState, type FormEvent } from 'react'
import { Camera, Trash2 } from 'lucide-react'
import { isSafeAvatarUrl } from '../../lib/utils'
import { authService } from '../../services/authService'
import type { AuthUser } from '../../types/auth'
import { CommandCard } from './CommandPrimitives'

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read image file.'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Invalid image file.'))
      img.onload = () => {
        const size = 160
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('Canvas is not supported.'))
          return
        }
        const scale = Math.max(size / img.width, size / img.height)
        const w = img.width * scale
        const h = img.height * scale
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

export function AccountProfileCard({
  user,
  onUpdated,
  onNotice,
  title = 'My Profile',
  subtitle = 'Update your profile image, 10-digit phone number, and designation',
}: {
  user: AuthUser | null
  onUpdated: (user: AuthUser) => void
  onNotice: (message: string) => void
  title?: string
  subtitle?: string
}) {
  const initialFirst = user?.firstName ?? user?.fullName?.split(' ')[0] ?? ''
  const initialLast = user?.lastName ?? user?.fullName?.split(' ').slice(1).join(' ') ?? ''
  const [firstName, setFirstName] = useState(initialFirst)
  const [lastName, setLastName] = useState(initialLast)
  const [phone, setPhone] = useState((user?.phone ?? '').replace(/\D/g, '').slice(0, 10))
  const [designation, setDesignation] = useState(user?.designation ?? '')
  const userSyncKey = `${user?.id ?? ''}|${user?.firstName ?? ''}|${user?.lastName ?? ''}|${user?.fullName ?? ''}|${user?.phone ?? ''}|${user?.designation ?? ''}|${user?.avatarUrl ?? ''}`
  const [prevUserSyncKey, setPrevUserSyncKey] = useState(userSyncKey)
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '')
  const [busy, setBusy] = useState(false)

  if (prevUserSyncKey !== userSyncKey) {
    setPrevUserSyncKey(userSyncKey)
    setFirstName(user?.firstName ?? user?.fullName?.split(' ')[0] ?? '')
    setLastName(user?.lastName ?? user?.fullName?.split(' ').slice(1).join(' ') ?? '')
    setPhone((user?.phone ?? '').replace(/\D/g, '').slice(0, 10))
    setDesignation(user?.designation ?? '')
    setAvatarUrl(user?.avatarUrl ?? '')
  }

  const initials =
    (user?.fullName || 'User')
      .trim()
      .split(/\s+/)
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'U'

  async function handleImagePick(file?: File) {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onNotice('Please choose a PNG, JPEG, or WEBP image.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      onNotice('Profile photo must be 5 MB or smaller.')
      return
    }
    try {
      const dataUrl = await resizeImageToDataUrl(file)
      setAvatarUrl(dataUrl)
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : 'Could not process image.')
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (phone && phone.length !== 10) {
      onNotice('Phone number must be exactly 10 digits.')
      return
    }
    setBusy(true)
    try {
      const res = await authService.updateProfile({
        firstName: firstName.trim() || undefined,
        lastName: lastName.trim(),
        phone,
        designation: designation.trim(),
        avatarUrl,
      })
      onUpdated(res.user)
      onNotice('Profile updated.')
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : 'Could not update profile.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <CommandCard title={title} subtitle={subtitle} padded>
      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-slate-50/70 p-4">
          {isSafeAvatarUrl(avatarUrl) ? (
            <img
              src={avatarUrl}
              alt={user?.fullName || 'Profile'}
              className="size-16 shrink-0 rounded-full object-cover ring-2 ring-[#2563eb]/35 shadow-sm"
            />
          ) : (
            <span className="grid size-16 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#1d4ed8] to-[#38bdf8] text-lg font-bold text-white shadow-sm">
              {initials}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <b className="block text-sm font-bold text-[#0f172a]">{user?.fullName}</b>
            <small className="block text-xs text-muted">
              {user?.email} · <span className="capitalize">{user?.role}</span>
            </small>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <label className="sr-btn-glass inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-text">
                <Camera className="size-3.5 text-primary" />
                Upload photo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    void handleImagePick(file)
                  }}
                />
              </label>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => setAvatarUrl('')}
                  className="inline-flex items-center gap-1 rounded-xl border border-border bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="size-3.5" /> Remove
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <label className="block text-[11px] font-semibold text-text">
            First name
            <input
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              required
              maxLength={60}
              className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
          <label className="block text-[11px] font-semibold text-text">
            Last name
            <input
              value={lastName}
              onChange={(event) => setLastName(event.target.value)}
              maxLength={60}
              className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
          <label className="block text-[11px] font-semibold text-text">
            Phone (10 digits only)
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value.replace(/\D/g, '').slice(0, 10))}
              inputMode="numeric"
              maxLength={10}
              pattern="\d{10}"
              title="Enter a 10-digit phone number"
              placeholder="10-digit mobile number"
              className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs tabular-nums"
            />
          </label>
          <label className="block text-[11px] font-semibold text-text">
            Designation
            <input
              value={designation}
              onChange={(event) => setDesignation(event.target.value)}
              maxLength={80}
              placeholder="e.g. Engineering Manager"
              className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="sr-btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold disabled:opacity-60"
        >
          {busy ? 'Saving…' : 'Save profile'}
        </button>
      </form>
    </CommandCard>
  )
}
