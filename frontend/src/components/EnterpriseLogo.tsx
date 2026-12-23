import { useId } from 'react'

export function EnterpriseLogoMark({
  className = 'size-9',
  variant = 'color',
}: {
  className?: string
  variant?: 'color' | 'white'
}) {
  const uid = useId().replace(/:/g, '')
  const hexGradId = `ent-hex-${uid}`
  const barGradId = `ent-bar-${uid}`
  const isWhite = variant === 'white'

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={hexGradId} x1="10" y1="6" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0ea5e9" />
          <stop offset="52%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#4f46e5" />
        </linearGradient>
        <linearGradient id={barGradId} x1="26" y1="30" x2="52" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
      </defs>

      {/* Hexagonal E shell */}
      <path
        d="M32 4L56 17.8V26.2L47 21L32 12.5L17 21V31.5L39 19.2L47 23.8L17 40.5V43.2L32 51.8L54.5 38.8C51.2 46.8 42.5 55.2 32 60L8 46.2V17.8L32 4Z"
        fill={isWhite ? '#ffffff' : `url(#${hexGradId})`}
      />

      {/* Ascending analytics bars */}
      <rect x="27" y="38" width="5" height="9" rx="1.5" fill={isWhite ? '#ffffff' : `url(#${barGradId})`} />
      <rect x="35" y="33" width="5" height="14" rx="1.5" fill={isWhite ? '#ffffff' : `url(#${barGradId})`} />
      <rect x="43" y="27" width="5" height="19" rx="1.5" fill={isWhite ? '#ffffff' : `url(#${barGradId})`} />

      {/* Upward swoosh */}
      <path
        d="M23 48.5C33.5 48.5 44.5 43.2 52.5 33.5C47.5 44 37.5 51.2 24.5 51.5L23 48.5Z"
        fill={isWhite ? '#ffffff' : `url(#${hexGradId})`}
      />
    </svg>
  )
}
