import { useId, type CSSProperties } from 'react'

export type OrbState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'executing'
  | 'approval'
  | 'error'

export type AiOrbProps = {
  state: OrbState
  size?: 'sm' | 'md' | 'lg'
  label?: string
  onClick?: () => void
  className?: string
  'aria-label'?: string
}

const SIZE_MAP = {
  sm: 44,
  md: 86,
  lg: 148,
} as const

type OrbPalette = {
  coreA: string
  coreB: string
  accent: string
  ring: string
  glow: string
  statusText: string
}

const STATE_PALETTE: Record<OrbState, OrbPalette> = {
  idle: {
    coreA: '#818cf8',
    coreB: '#4f46e5',
    accent: '#06b6d4',
    ring: '#6366f1',
    glow: 'rgba(79, 70, 229, 0.28)',
    statusText: 'Ready',
  },
  listening: {
    coreA: '#38bdf8',
    coreB: '#0284c7',
    accent: '#22d3ee',
    ring: '#0ea5e9',
    glow: 'rgba(14, 165, 233, 0.32)',
    statusText: 'Listening',
  },
  thinking: {
    coreA: '#a78bfa',
    coreB: '#4f46e5',
    accent: '#818cf8',
    ring: '#7c3aed',
    glow: 'rgba(124, 58, 237, 0.32)',
    statusText: 'Thinking',
  },
  speaking: {
    coreA: '#60a5fa',
    coreB: '#2563eb',
    accent: '#06b6d4',
    ring: '#3b82f6',
    glow: 'rgba(37, 99, 235, 0.3)',
    statusText: 'Speaking',
  },
  executing: {
    coreA: '#34d399',
    coreB: '#059669',
    accent: '#14b8a6',
    ring: '#10b981',
    glow: 'rgba(5, 150, 105, 0.3)',
    statusText: 'Working',
  },
  approval: {
    coreA: '#fbbf24',
    coreB: '#d97706',
    accent: '#f59e0b',
    ring: '#f59e0b',
    glow: 'rgba(217, 119, 6, 0.32)',
    statusText: 'Paused · Approval',
  },
  error: {
    coreA: '#fb7185',
    coreB: '#dc2626',
    accent: '#f43f5e',
    ring: '#ef4444',
    glow: 'rgba(220, 38, 38, 0.32)',
    statusText: 'Halted',
  },
}

export function AiOrb({
  state,
  size = 'md',
  label,
  onClick,
  className = '',
  'aria-label': ariaLabel,
}: AiOrbProps) {
  const px = SIZE_MAP[size]
  const palette = STATE_PALETTE[state]
  const uid = useId().replace(/:/g, '')

  const haloId = `orb-halo-${uid}`
  const sphereId = `orb-sphere-${uid}`
  const auroraId = `orb-aurora-${uid}`
  const rimId = `orb-rim-${uid}`
  const orbitAId = `orb-orbit-a-${uid}`
  const orbitBId = `orb-orbit-b-${uid}`
  const clipId = `orb-clip-${uid}`

  const style = {
    '--orb-size': `${px}px`,
    '--orb-glow': palette.glow,
    '--orb-ring': palette.ring,
  } as CSSProperties

  const Wrapper = onClick ? 'button' : 'div'

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`ai-orb-shell ai-orb--${state} ai-orb--${size} ${onClick ? 'ai-orb--interactive' : ''} ${className}`}
      style={style}
      aria-label={ariaLabel ?? label ?? `NEURA AI status: ${palette.statusText}`}
      data-orb-state={state}
    >
      <div className="ai-orb-stage" style={{ width: px, height: px }}>
        <span className="ai-orb-aura" />
        {(state === 'listening' || state === 'speaking' || state === 'approval') && (
          <>
            <span className="ai-orb-ripple ai-orb-ripple-1" />
            <span className="ai-orb-ripple ai-orb-ripple-2" />
          </>
        )}
        <svg
          viewBox="0 0 120 120"
          width={px}
          height={px}
          className="ai-orb-svg"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id={haloId} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={palette.coreA} stopOpacity="0.26" />
              <stop offset="56%" stopColor={palette.accent} stopOpacity="0.1" />
              <stop offset="100%" stopColor={palette.coreB} stopOpacity="0" />
            </radialGradient>

            <radialGradient id={sphereId} cx="32%" cy="26%" r="74%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
              <stop offset="22%" stopColor="#eef2ff" stopOpacity="0.96" />
              <stop offset="48%" stopColor={palette.coreA} stopOpacity="0.96" />
              <stop offset="82%" stopColor={palette.coreB} stopOpacity="0.95" />
              <stop offset="100%" stopColor={palette.accent} stopOpacity="0.92" />
            </radialGradient>

            <linearGradient id={auroraId} x1="15%" y1="85%" x2="88%" y2="18%">
              <stop offset="0%" stopColor={palette.accent} stopOpacity="0.88" />
              <stop offset="50%" stopColor="#ffffff" stopOpacity="0.52" />
              <stop offset="100%" stopColor={palette.coreA} stopOpacity="0.15" />
            </linearGradient>

            <linearGradient id={rimId} x1="12%" y1="10%" x2="90%" y2="90%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
              <stop offset="45%" stopColor={palette.coreA} stopOpacity="0.45" />
              <stop offset="100%" stopColor={palette.accent} stopOpacity="0.85" />
            </linearGradient>

            <linearGradient id={orbitAId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={palette.coreA} stopOpacity="0.92" />
              <stop offset="52%" stopColor={palette.accent} stopOpacity="0.72" />
              <stop offset="100%" stopColor={palette.coreB} stopOpacity="0.12" />
            </linearGradient>

            <linearGradient id={orbitBId} x1="100%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={palette.accent} stopOpacity="0.82" />
              <stop offset="55%" stopColor={palette.ring} stopOpacity="0.48" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0.14" />
            </linearGradient>

            <clipPath id={clipId}>
              <circle cx="60" cy="60" r="30.5" />
            </clipPath>
          </defs>

          {/* Soft outer ambient halo */}
          <circle cx="60" cy="60" r="56" fill={`url(#${haloId})`} />

          {/* Outer precision tilted orbital filament + primary satellite */}
          <g className="ai-orb-ring-outer">
            <ellipse
              cx="60"
              cy="60"
              rx="51"
              ry="20"
              transform="rotate(-28 60 60)"
              fill="none"
              stroke={`url(#${orbitAId})`}
              strokeWidth="1.45"
            />
            <circle
              cx="60"
              cy="60"
              r="50"
              fill="none"
              stroke={palette.ring}
              strokeOpacity="0.22"
              strokeWidth="0.9"
              strokeDasharray="10 14 2 14"
            />
            <g transform="rotate(-28 60 60)">
              <circle cx="111" cy="60" r="5.2" fill={palette.accent} fillOpacity="0.24" />
              <circle cx="111" cy="60" r="2.7" fill={palette.accent} />
              <circle cx="110.3" cy="59.3" r="0.9" fill="#ffffff" />
            </g>
          </g>

          {/* Inner counter-rotating tilted orbital filament + secondary satellite */}
          <g className="ai-orb-ring-inner">
            <ellipse
              cx="60"
              cy="60"
              rx="46"
              ry="17.5"
              transform="rotate(28 60 60)"
              fill="none"
              stroke={`url(#${orbitBId})`}
              strokeWidth="1.25"
            />
            <g transform="rotate(28 60 60)">
              <circle cx="14" cy="60" r="4.2" fill={palette.coreA} fillOpacity="0.26" />
              <circle cx="14" cy="60" r="2.1" fill="#ffffff" />
              <circle cx="14" cy="60" r="1.2" fill={palette.coreA} />
            </g>
          </g>

          {/* Multi-layered iridescent glass sphere */}
          <g className="ai-orb-core">
            <circle cx="60" cy="60" r="30.5" fill={`url(#${sphereId})`} />

            {/* Clipped internal aurora crescent */}
            <g clipPath={`url(#${clipId})`}>
              <path
                d="M 33 74 C 46 86, 74 86, 86 64 C 92 53, 91 41, 84 34 C 96 47, 94 72, 78 84 C 63 95, 42 91, 33 74 Z"
                fill={`url(#${auroraId})`}
                opacity="0.72"
              />
              <ellipse
                cx="47"
                cy="42"
                rx="14"
                ry="8.5"
                transform="rotate(-28 47 42)"
                fill="#ffffff"
                opacity="0.26"
              />
            </g>

            {/* Precision iridescent glass rim */}
            <circle
              cx="60"
              cy="60"
              r="30"
              fill="none"
              stroke={`url(#${rimId})`}
              strokeWidth="1.25"
              strokeOpacity="0.78"
            />

            {/* Glossy top-left specular highlight + micro gleam */}
            <path
              d="M 41 47 A 23 23 0 0 1 71 39"
              fill="none"
              stroke="rgba(255, 255, 255, 0.7)"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx="45.5" cy="43" r="1.6" fill="rgba(255, 255, 255, 0.92)" />

            {/* Crisp lower-right rim reflection */}
            <path
              d="M 73 82 A 25 25 0 0 0 84 68"
              fill="none"
              stroke="rgba(255, 255, 255, 0.45)"
              strokeWidth="1.35"
              strokeLinecap="round"
            />

            {/* Subtle geometric 4-point neural core spark */}
            <path
              d="M 60 50.5 L 62.1 57.9 L 69.5 60 L 62.1 62.1 L 60 69.5 L 57.9 62.1 L 50.5 60 L 57.9 57.9 Z"
              fill="#ffffff"
              fillOpacity="0.88"
            />
            <circle cx="60" cy="60" r="2.1" fill="#ffffff" />
          </g>
        </svg>
      </div>
      {label !== undefined && <span className="ai-orb-label">{label}</span>}
    </Wrapper>
  )
}
