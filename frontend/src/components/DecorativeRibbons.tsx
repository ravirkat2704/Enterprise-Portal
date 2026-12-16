import { useId } from 'react'

export function DecorativeRibbons({
  variant = 'dashboard',
}: {
  variant?: 'auth' | 'dashboard'
}) {
  const gradA = useId()
  const gradB = useId()
  const isAuth = variant === 'auth'

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 1440 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        className={'h-full w-full ' + (isAuth ? 'opacity-90' : 'opacity-45')}
      >
        <defs>
          <linearGradient id={gradA} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1d4ed8" stopOpacity={isAuth ? '0.38' : '0.28'} />
            <stop offset="50%" stopColor="#3b82f6" stopOpacity={isAuth ? '0.28' : '0.22'} />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity={isAuth ? '0.3' : '0.22'} />
          </linearGradient>
          <linearGradient id={gradB} x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity={isAuth ? '0.3' : '0.2'} />
            <stop offset="55%" stopColor="#60a5fa" stopOpacity={isAuth ? '0.24' : '0.18'} />
            <stop offset="100%" stopColor="#1e3a8a" stopOpacity={isAuth ? '0.18' : '0.12'} />
          </linearGradient>
        </defs>

        <path
          d="M-120,660 C180,500 420,760 760,520 C1040,320 1240,420 1560,210 L1560,315 C1240,515 1030,415 760,615 C420,855 180,595 -120,755 Z"
          fill={`url(#${gradA})`}
        />

        <path
          d="M-140,260 C160,120 440,370 790,190 C1060,50 1280,190 1560,70 L1560,135 C1280,255 1060,115 790,255 C440,435 160,185 -140,325 Z"
          fill={`url(#${gradB})`}
        />

        {isAuth && (
          <path
            d="M-100,820 C220,670 500,860 860,660 C1140,500 1320,620 1560,440 L1560,510 C1320,690 1140,570 860,730 C500,930 220,740 -100,890 Z"
            fill={`url(#${gradB})`}
          />
        )}

        <path
          d="M-80,560 C220,410 490,650 820,440 C1090,270 1280,360 1540,170"
          stroke="#2563eb"
          strokeOpacity={isAuth ? '0.45' : '0.26'}
          strokeWidth="2"
        />
        <path
          d="M-60,310 C220,175 490,410 810,240 C1070,105 1290,210 1540,100"
          stroke="#38bdf8"
          strokeOpacity={isAuth ? '0.48' : '0.22'}
          strokeWidth="1.7"
        />
        {isAuth && (
          <path
            d="M-60,120 C240,20 470,220 790,90 C1080,-25 1300,110 1540,20"
            stroke="#1d4ed8"
            strokeOpacity="0.28"
            strokeWidth="1.4"
            strokeDasharray="6 6"
          />
        )}
      </svg>
    </div>
  )
}
