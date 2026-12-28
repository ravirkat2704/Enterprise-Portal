import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import gsap from 'gsap'
import { motion, useReducedMotion } from 'motion/react'
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, Layers, ShieldCheck, Sparkles, Users } from 'lucide-react'
import AuthLink from './AuthLink'
import { DecorativeRibbons } from './DecorativeRibbons'
import { EnterpriseLogoMark } from './EnterpriseLogo'
import { cn } from '@/lib/utils'

export const authInputClass =
  'min-h-11 w-full rounded-xl border border-[#cbd5e1] bg-white/95 px-3.5 py-2.5 text-sm leading-normal text-[#0f172a] outline-none transition-all duration-150 placeholder:text-[#64748b] hover:border-[#93c5fd] focus:border-[#2563eb] focus:bg-white focus:ring-4 focus:ring-[#3b82f6]/15 disabled:cursor-not-allowed disabled:opacity-50'

export const authPrimaryButtonClass =
  'group inline-flex h-11 w-full items-center justify-between rounded-xl bg-gradient-to-r from-[#1d4ed8] via-[#2563eb] to-[#0ea5e9] px-4 text-sm font-semibold text-white shadow-[0_10px_28px_-6px_rgba(37,99,235,0.5)] transition-all duration-150 hover:-translate-y-0.5 hover:shadow-[0_14px_32px_-6px_rgba(37,99,235,0.6)] active:translate-y-0 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 disabled:blur-[1px]'

type AuthNoticeProps = {
  variant: 'error' | 'success'
  children: ReactNode
}

export function AuthNotice({ variant, children }: AuthNoticeProps) {
  const isError = variant === 'error'
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-5',
        isError
          ? 'border-red-200 bg-red-50 text-red-800'
          : 'border-emerald-200 bg-emerald-50 text-emerald-800',
      )}
      role={isError ? 'alert' : 'status'}
    >
      {isError ? (
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
      ) : (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

type AuthFooterCardProps = {
  title: string
  subtitle?: string
  href: string
  ctaLabel: string
}

export function AuthFooterCard({ title, href, ctaLabel }: AuthFooterCardProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#dce5f2] pt-4 text-xs">
      <span className="text-[#475569]">{title}</span>
      <AuthLink
        className="inline-flex items-center gap-1.5 font-semibold text-[#3b82f6] transition hover:text-[#60a5fa]"
        href={href}
      >
        <span>{ctaLabel}</span>
        <ArrowRight className="size-3.5" />
      </AuthLink>
    </div>
  )
}

type AuthPasswordFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  id: string
  label: string
  rightSlot?: ReactNode
  validHighlight?: boolean
}

export function AuthPasswordField({
  id,
  label,
  rightSlot,
  validHighlight,
  className,
  ...props
}: AuthPasswordFieldProps) {
  const [visible, setVisible] = useState(false)

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold text-[#0f172a]" htmlFor={id}>
          {label}
        </label>
        {rightSlot}
      </div>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          className={cn(
            authInputClass,
            'pr-11',
            validHighlight && 'border-emerald-500 focus:border-emerald-600 focus:ring-emerald-500/20',
            validHighlight === false && Boolean(props.value) &&
              'border-rose-500 hover:border-rose-500 focus:border-rose-600 focus:ring-rose-500/20',
            className,
          )}
          {...props}
        />
        <button
          type="button"
          className="absolute inset-y-0 right-1.5 my-1 grid w-9 place-items-center rounded-lg text-[#64748b] transition hover:bg-[#eff6ff] hover:text-[#3b82f6]"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
    </div>
  )
}

type AuthLayoutProps = {
  title: string
  description: string
  children: ReactNode
  footer?: ReactNode
}

export default function AuthLayout({ title, description, children, footer }: AuthLayoutProps) {
  const reduceMotion = useReducedMotion()
  const stageRef = useRef<HTMLDivElement>(null)
  const orbPrimaryRef = useRef<HTMLDivElement>(null)
  const orbSecondaryRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (reduceMotion || !stageRef.current) return
    const ctx = gsap.context(() => {
      gsap.from('.gsap-hero-item', {
        y: 22,
        opacity: 0,
        duration: 0.7,
        stagger: 0.09,
        ease: 'power3.out',
      })
      gsap.fromTo(
        '.gsap-ribbon-stroke',
        { strokeDashoffset: 900 },
        { strokeDashoffset: 0, duration: 1.8, stagger: 0.2, ease: 'power2.out' },
      )
      gsap.to('.gsap-float-pill', {
        y: -6,
        duration: 2.6,
        stagger: 0.35,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      })
    }, stageRef)
    return () => ctx.revert()
  }, [reduceMotion])

  function handlePointerMove(event: React.MouseEvent<HTMLDivElement>) {
    if (reduceMotion || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    const nx = (event.clientX - rect.left) / rect.width - 0.5
    const ny = (event.clientY - rect.top) / rect.height - 0.5
    if (orbPrimaryRef.current) {
      gsap.to(orbPrimaryRef.current, { x: nx * 28, y: ny * 22, duration: 0.8, ease: 'power2.out' })
    }
    if (orbSecondaryRef.current) {
      gsap.to(orbSecondaryRef.current, { x: -nx * 22, y: -ny * 18, duration: 0.8, ease: 'power2.out' })
    }
  }

  return (
    <div
      ref={stageRef}
      onMouseMove={handlePointerMove}
      className="grid min-h-screen w-full bg-[#f8fafc] text-[#0f172a] lg:grid-cols-[1.12fr_0.88fr]"
    >
      {/* Left Flagship Studio Canvas */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#071124] via-[#0f2554] to-[#1d4ed8] p-10 text-white lg:flex xl:p-14">
        {/* Architectural grid & GSAP interactive orbs */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-15"
          style={{
            backgroundImage:
              'radial-gradient(rgba(147, 197, 253, 0.45) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />
        <div
          ref={orbPrimaryRef}
          aria-hidden="true"
          className="pointer-events-none absolute -left-20 -top-20 size-[30rem] rounded-full bg-[#38bdf8]/20 blur-3xl"
        />
        <div
          ref={orbSecondaryRef}
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 right-0 size-[28rem] rounded-full bg-[#60a5fa]/20 blur-3xl"
        />

        {/* Animated Sweeping Silk Ribbons */}
        <svg
          viewBox="0 0 900 900"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-75"
          aria-hidden="true"
        >
          <path
            className="gsap-ribbon-stroke"
            d="M-80,680 C160,510 340,730 580,470 C740,295 820,340 960,180"
            stroke="rgba(56, 189, 248, 0.35)"
            strokeWidth="2.2"
            strokeDasharray="900"
          />
          <path
            className="gsap-ribbon-stroke"
            d="M-60,290 C170,150 380,380 620,210 C770,105 850,155 960,80"
            stroke="rgba(147, 197, 253, 0.3)"
            strokeWidth="1.8"
            strokeDasharray="900"
          />
          <path
            d="M-80,760 C180,580 390,800 660,540 C810,395 880,430 960,310 L960,410 C870,520 790,480 650,630 C390,890 180,670 -80,850 Z"
            fill="rgba(59, 130, 246, 0.16)"
          />
        </svg>

        {/* Top Brand Crest */}
        <div className="gsap-hero-item relative z-10 flex items-center gap-3.5">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl border border-white/20 bg-[#071124]/75 shadow-[0_10px_28px_-6px_rgba(37,99,235,0.5)] backdrop-blur-md">
            <EnterpriseLogoMark className="size-8" />
          </span>
          <div className="border-l border-white/20 pl-3.5">
            <b className="block text-xl font-extrabold leading-none tracking-tight text-white">
              Enterprise
            </b>
            <small className="mt-1 block text-[11px] font-medium tracking-wide text-sky-200/85">
              Project &amp; Team Management Platform
            </small>
          </div>
        </div>

        {/* Centerpiece Calligraphy + Full Task Name */}
        <div className="relative z-10 my-auto max-w-xl py-8">
          <div className="gsap-hero-item mb-4 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-sky-100 backdrop-blur-md">
            <Sparkles className="size-3.5 text-sky-300" />
            Next-Gen Workspace Suite
          </div>

          <p className="gsap-hero-item font-script text-4xl text-sky-300 xl:text-5xl">
            Welcome to
          </p>

          <h2 className="gsap-hero-item font-calligraphy mt-1 text-4xl font-semibold leading-[1.08] tracking-tight text-white xl:text-[3.35rem]">
            Enterprise Project &amp;{' '}
            <span className="bg-gradient-to-r from-sky-200 via-blue-200 to-cyan-300 bg-clip-text italic text-transparent">
              Team Management Platform
            </span>
          </h2>

          <div className="gsap-hero-item mt-5 h-1 w-24 rounded-full bg-gradient-to-r from-sky-300 to-blue-400" />

          <p className="gsap-hero-item mt-5 max-w-md text-sm leading-6 text-slate-200/90">
            Organize multi-tenant teams, ship projects on schedule, and collaborate in real time from one calm, unified hub.
          </p>

          <div className="gsap-hero-item mt-8 grid grid-cols-4 gap-2.5">
            {[
              { icon: Layers, label: 'Projects', sub: 'Track progress' },
              { icon: CheckCircle2, label: 'Tasks', sub: 'Kanban flow' },
              { icon: Users, label: 'Teams', sub: 'Live sync' },
              { icon: ShieldCheck, label: 'Reports', sub: 'PDF & Docs' },
            ].map(({ icon: PillIcon, label, sub }) => (
              <div
                key={label}
                className="gsap-float-pill rounded-2xl border border-white/15 bg-white/[0.08] p-3 backdrop-blur-md"
              >
                <PillIcon className="size-4 text-sky-300" />
                <b className="mt-2 block text-xs font-bold text-white">{label}</b>
                <small className="text-[10px] text-sky-100/75">{sub}</small>
              </div>
            ))}
          </div>
        </div>

        {/* Left Footer */}
        <div className="gsap-hero-item relative z-10 flex items-center justify-between border-t border-white/15 pt-5 text-xs text-sky-100/75">
          <span>Enterprise Project &amp; Team Management Platform</span>
          <span className="font-mono-meta">© 2026</span>
        </div>
      </aside>

      {/* Right Luminous Form Stage */}
      <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-gradient-to-b from-[#eff6ff]/70 via-[#f8fafc] to-[#ffffff] px-4 py-6 sm:px-8 lg:px-10">
        <DecorativeRibbons variant="auth" />

        {/* Mobile/Tablet Header with Brand Logo */}
        <header className="relative z-10 mx-auto flex w-full max-w-md items-center justify-between lg:hidden">
          <div className="flex items-center gap-2.5">
            <span className="grid size-10 place-items-center rounded-xl border border-[#dce5f2] bg-[#09152b] shadow-md">
              <EnterpriseLogoMark className="size-6.5" />
            </span>
            <div>
              <span className="block text-base font-extrabold leading-none tracking-tight text-[#09152b]">
                Enterprise
              </span>
              <span className="mt-0.5 block text-[10px] font-medium text-[#475569]">
                Project &amp; Team Management Platform
              </span>
            </div>
          </div>
        </header>

        <main className="relative z-10 mx-auto my-auto w-full max-w-[430px] py-6">
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            className="overflow-hidden rounded-[26px] border border-white/90 bg-white/92 shadow-[0_24px_64px_-14px_rgba(37,99,235,0.22)] ring-1 ring-[#dce5f2] backdrop-blur-xl"
          >
            <div className="h-1.5 w-full bg-gradient-to-r from-[#09152b] via-[#1d4ed8] to-[#38bdf8]" />
            <div className="p-6 sm:p-8">
              <div className="mb-6 space-y-1.5">
                <span className="inline-block rounded-full bg-[#eff6ff] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1d4ed8]">
                  Secure Access
                </span>
                <h1 className="text-2xl font-bold tracking-tight text-[#0f172a]">{title}</h1>
                <p className="text-xs leading-5 text-[#475569] sm:text-[13px]">{description}</p>
              </div>

              {children}
              {footer && <div className="mt-6">{footer}</div>}
            </div>
          </motion.div>
        </main>

        <footer className="relative z-10 mx-auto flex w-full max-w-md flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748b] lg:max-w-[430px]">
          <span>Protected by CSRF &amp; JWT sessions</span>
          <span className="font-mono-meta">v2.0</span>
        </footer>
      </div>
    </div>
  )
}
