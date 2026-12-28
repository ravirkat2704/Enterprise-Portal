import { useRef, useState, type FormEvent } from 'react'
import { Camera, RotateCcw, Trash2, ZoomIn } from 'lucide-react'
import { isSafeAvatarUrl } from '../../lib/utils'
import { authService } from '../../services/authService'
import type { AuthUser } from '../../types/auth'
import { CommandCard, CommandModal } from './CommandPrimitives'

type CropSource = {
  dataUrl: string
  width: number
  height: number
}

function loadImageFile(file: File): Promise<CropSource> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read image file.'))
    reader.onload = () => {
      const dataUrl = String(reader.result)
      const img = new Image()
      img.onerror = () => reject(new Error('Invalid image file.'))
      img.onload = () => {
        resolve({ dataUrl, width: img.width, height: img.height })
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
  })
}

function renderCroppedAvatar(
  source: CropSource,
  zoom: number,
  offsetX: number,
  offsetY: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onerror = () => reject(new Error('Invalid image file.'))
    img.onload = () => {
      const viewport = 224
      const outSize = 200
      const canvas = document.createElement('canvas')
      canvas.width = outSize
      canvas.height = outSize
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Canvas is not supported.'))
        return
      }
      const baseScale = Math.max(viewport / img.width, viewport / img.height)
      const drawScale = baseScale * zoom * (outSize / viewport)
      const drawW = img.width * drawScale
      const drawH = img.height * drawScale
      const dx = (outSize - drawW) / 2 + offsetX * (outSize / viewport)
      const dy = (outSize - drawH) / 2 + offsetY * (outSize / viewport)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, outSize, outSize)
      ctx.drawImage(img, dx, dy, drawW, drawH)
      resolve(canvas.toDataURL('image/jpeg', 0.88))
    }
    img.src = source.dataUrl
  })
}

export function AccountProfileCard({
  user,
  onUpdated,
  onNotice,
  title = 'Account Profile',
  subtitle = 'Update your profile image, 10-digit phone number, and designation',
  city: initialCity,
  onSaveExtra,
}: {
  user: AuthUser | null
  onUpdated: (user: AuthUser) => void
  onNotice: (message: string) => void
  title?: string
  subtitle?: string
  city?: string
  onSaveExtra?: (payload: { firstName: string; lastName: string; phone: string; city: string }) => Promise<void>
}) {
  const initialFirst = user?.firstName ?? user?.fullName?.split(' ')[0] ?? ''
  const initialLast = user?.lastName ?? user?.fullName?.split(' ').slice(1).join(' ') ?? ''
  const [firstName, setFirstName] = useState(initialFirst)
  const [lastName, setLastName] = useState(initialLast)
  const [phone, setPhone] = useState((user?.phone ?? '').replace(/\D/g, '').slice(0, 10))
  const [designation, setDesignation] = useState(user?.designation ?? '')
  const [city, setCity] = useState(initialCity ?? '')
  const userSyncKey = `${user?.id ?? ''}|${user?.firstName ?? ''}|${user?.lastName ?? ''}|${user?.fullName ?? ''}|${user?.phone ?? ''}|${user?.designation ?? ''}|${user?.avatarUrl ?? ''}|${initialCity ?? ''}`
  const [prevUserSyncKey, setPrevUserSyncKey] = useState(userSyncKey)
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '')
  const [busy, setBusy] = useState(false)
  const [enlargeOpen, setEnlargeOpen] = useState(false)
  const [cropSource, setCropSource] = useState<CropSource | null>(null)
  const [cropZoom, setCropZoom] = useState(1)
  const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 })
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  if (prevUserSyncKey !== userSyncKey) {
    setPrevUserSyncKey(userSyncKey)
    setFirstName(user?.firstName ?? user?.fullName?.split(' ')[0] ?? '')
    setLastName(user?.lastName ?? user?.fullName?.split(' ').slice(1).join(' ') ?? '')
    setPhone((user?.phone ?? '').replace(/\D/g, '').slice(0, 10))
    setDesignation(user?.designation ?? '')
    setAvatarUrl(user?.avatarUrl ?? '')
    setCity(initialCity ?? '')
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
      const loaded = await loadImageFile(file)
      setEnlargeOpen(false)
      setCropZoom(1)
      setCropOffset({ x: 0, y: 0 })
      setCropSource(loaded)
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : 'Could not process image.')
    }
  }

  async function applyCroppedPhoto() {
    if (!cropSource) return
    try {
      const dataUrl = await renderCroppedAvatar(cropSource, cropZoom, cropOffset.x, cropOffset.y)
      setAvatarUrl(dataUrl)
      setCropSource(null)
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : 'Could not crop image.')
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
      if (onSaveExtra) {
        await onSaveExtra({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          phone,
          city: city.trim(),
        })
      }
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
          <button
            type="button"
            onClick={() => setEnlargeOpen(true)}
            title="Click to enlarge or manage photo"
            className="group relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]"
          >
            {isSafeAvatarUrl(avatarUrl) ? (
              <img
                src={avatarUrl}
                alt={user?.fullName || 'Profile'}
                className="size-16 rounded-full object-cover ring-2 ring-[#2563eb]/35 shadow-sm transition group-hover:scale-105"
              />
            ) : (
              <span className="grid size-16 place-items-center rounded-full bg-gradient-to-br from-[#1d4ed8] to-[#38bdf8] text-lg font-bold text-white shadow-sm transition group-hover:scale-105">
                {initials}
              </span>
            )}
            <span className="absolute -bottom-0.5 -right-0.5 grid size-6 place-items-center rounded-full border border-white bg-[#09152b] text-white shadow-xs">
              <ZoomIn className="size-3" />
            </span>
          </button>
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
                  ref={fileInputRef}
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
          {onSaveExtra && (
            <label className="block text-[11px] font-semibold text-text sm:col-span-2">
              City
              <input
                value={city}
                onChange={(event) => setCity(event.target.value)}
                maxLength={80}
                placeholder="e.g. Anand"
                className="sr-input mt-1.5 block h-10 w-full rounded-xl border border-border px-3 text-xs"
              />
            </label>
          )}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="sr-btn-primary rounded-xl px-5 py-2.5 text-xs font-semibold disabled:opacity-60"
        >
          {busy ? 'Saving…' : 'Save profile'}
        </button>
      </form>

      {enlargeOpen && (
        <CommandModal
          eyebrow="Profile Photo"
          title={user?.fullName || 'Account Photo'}
          titleId="enlarge-profile-photo-title"
          subtitle="Click Update image to upload & frame a new photo, or Delete to remove it."
          maxWidthClass="max-w-sm"
          onClose={() => setEnlargeOpen(false)}
        >
          <div className="flex flex-col items-center gap-5 pt-5">
            {isSafeAvatarUrl(avatarUrl) ? (
              <img
                src={avatarUrl}
                alt={user?.fullName || 'Profile'}
                className="size-56 rounded-full object-cover ring-4 ring-[#2563eb]/25 shadow-lg"
              />
            ) : (
              <span className="grid size-56 place-items-center rounded-full bg-gradient-to-br from-[#1d4ed8] to-[#38bdf8] text-5xl font-extrabold text-white shadow-lg">
                {initials}
              </span>
            )}
            <div className="flex w-full flex-wrap items-center justify-center gap-2.5 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="sr-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold"
              >
                <Camera className="size-3.5" /> Update image
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatarUrl('')
                    setEnlargeOpen(false)
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="size-3.5" /> Delete image
                </button>
              )}
            </div>
          </div>
        </CommandModal>
      )}

      {cropSource && (
        <CommandModal
          eyebrow="Adjust Profile Photo"
          title="Crop & Frame Preview"
          titleId="crop-profile-photo-title"
          subtitle="Drag the photo to reposition it inside the circle, and use the slider to zoom."
          maxWidthClass="max-w-md"
          onClose={() => setCropSource(null)}
        >
          <div className="space-y-4 pt-5">
            <div className="flex justify-center">
              <div
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId)
                  dragRef.current = {
                    startX: event.clientX,
                    startY: event.clientY,
                    baseX: cropOffset.x,
                    baseY: cropOffset.y,
                  }
                }}
                onPointerMove={(event) => {
                  const drag = dragRef.current
                  if (!drag) return
                  setCropOffset({
                    x: Math.max(-140, Math.min(140, drag.baseX + (event.clientX - drag.startX))),
                    y: Math.max(-140, Math.min(140, drag.baseY + (event.clientY - drag.startY))),
                  })
                }}
                onPointerUp={() => {
                  dragRef.current = null
                }}
                className="relative size-56 cursor-grab touch-none overflow-hidden rounded-full bg-slate-100 ring-4 ring-[#2563eb]/30 shadow-lg active:cursor-grabbing"
              >
                {(() => {
                  const viewport = 224
                  const baseScale = Math.max(viewport / cropSource.width, viewport / cropSource.height)
                  const w = cropSource.width * baseScale * cropZoom
                  const h = cropSource.height * baseScale * cropZoom
                  return (
                    <img
                      src={cropSource.dataUrl}
                      alt="Crop preview"
                      draggable={false}
                      style={{
                        width: `${w}px`,
                        height: `${h}px`,
                        left: `${(viewport - w) / 2 + cropOffset.x}px`,
                        top: `${(viewport - h) / 2 + cropOffset.y}px`,
                      }}
                      className="pointer-events-none absolute max-w-none select-none"
                    />
                  )
                })()}
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-border bg-slate-50 px-3.5 py-2.5">
              <span className="text-xs font-semibold text-text">Zoom</span>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={cropZoom}
                onChange={(event) => setCropZoom(Number(event.target.value))}
                aria-label="Zoom profile photo"
                className="flex-1 accent-[#2563eb]"
              />
              <span className="w-10 text-right text-xs font-bold text-[#2563eb] tabular-nums">
                {cropZoom.toFixed(1)}×
              </span>
              <button
                type="button"
                onClick={() => {
                  setCropZoom(1)
                  setCropOffset({ x: 0, y: 0 })
                }}
                title="Reset framing"
                className="rounded-lg p-1.5 text-muted hover:bg-white hover:text-text"
              >
                <RotateCcw className="size-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setCropSource(null)}
                className="sr-btn-glass rounded-xl px-4 py-2 text-xs font-semibold text-text"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void applyCroppedPhoto()}
                className="sr-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
              >
                Apply photo (then Save)
              </button>
            </div>
          </div>
        </CommandModal>
      )}
    </CommandCard>
  )
}
