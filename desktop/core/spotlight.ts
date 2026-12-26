export type SpotlightTone = 'guide' | 'act' | 'answer'

export type SpotlightRequest = {
  x: number
  y: number
  width?: number
  height?: number
  label: string
  tone?: SpotlightTone
  durationMs?: number
}

export type DisplayBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type SpotlightWindowBounds = {
  winX: number
  winY: number
  winWidth: number
  winHeight: number
  ringX: number
  ringY: number
  ringW: number
  ringH: number
}

export type SpotlightHtmlOptions = {
  label: string
  tone: SpotlightTone
  ringX: number
  ringY: number
  ringW: number
  ringH: number
  winWidth?: number
}

const MIN_DURATION_MS = 500
const MAX_DURATION_MS = 6000
const DEFAULT_DURATION_MS = 2200

const MIN_WIN_WIDTH = 260
const MAX_WIN_WIDTH = 520
const MIN_WIN_HEIGHT = 120
const MAX_WIN_HEIGHT = 260

const DEFAULT_RING_SIZE = 56
const MIN_RING_SIZE = 32
const RING_MARGIN_X = 24
const PILL_CLEARANCE_Y = 76
const EDGE_INSET = 8
const MAX_LABEL_CHARS = 64

const TONE_PALETTE: Record<
  SpotlightTone,
  { accent: string; glow: string; softBg: string; borderSoft: string }
> = {
  guide: {
    accent: '#2563eb',
    glow: 'rgba(37, 99, 235, 0.42)',
    softBg: 'rgba(37, 99, 235, 0.12)',
    borderSoft: 'rgba(37, 99, 235, 0.55)',
  },
  act: {
    accent: '#059669',
    glow: 'rgba(5, 150, 105, 0.44)',
    softBg: 'rgba(5, 150, 105, 0.14)',
    borderSoft: 'rgba(5, 150, 105, 0.58)',
  },
  answer: {
    accent: '#d97706',
    glow: 'rgba(217, 119, 6, 0.44)',
    softBg: 'rgba(217, 119, 6, 0.14)',
    borderSoft: 'rgba(217, 119, 6, 0.58)',
  },
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

function sanitizeLabel(label: string): string {
  const collapsed = String(label ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!collapsed) return 'Target'
  if (collapsed.length <= MAX_LABEL_CHARS) return collapsed
  return `${collapsed.slice(0, MAX_LABEL_CHARS - 1).trimEnd()}…`
}

export function escapeSpotlightHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function normalizeSpotlightDuration(durationMs?: number): number {
  if (durationMs === undefined || !Number.isFinite(durationMs)) {
    return DEFAULT_DURATION_MS
  }
  return Math.round(clamp(durationMs, MIN_DURATION_MS, MAX_DURATION_MS))
}

export function computeSpotlightWindowBounds(
  req: SpotlightRequest,
  displayBounds: DisplayBounds,
): SpotlightWindowBounds {
  const dispX = Number.isFinite(displayBounds.x) ? Math.round(displayBounds.x) : 0
  const dispY = Number.isFinite(displayBounds.y) ? Math.round(displayBounds.y) : 0
  const dispW =
    Number.isFinite(displayBounds.width) && displayBounds.width > 0
      ? Math.round(displayBounds.width)
      : 1440
  const dispH =
    Number.isFinite(displayBounds.height) && displayBounds.height > 0
      ? Math.round(displayBounds.height)
      : 900

  const fallbackX = dispX + Math.round(dispW / 2)
  const fallbackY = dispY + Math.round(dispH / 2)
  const targetX = clamp(
    Number.isFinite(req.x) ? Math.round(req.x) : fallbackX,
    dispX,
    dispX + dispW,
  )
  const targetY = clamp(
    Number.isFinite(req.y) ? Math.round(req.y) : fallbackY,
    dispY,
    dispY + dispH,
  )

  const maxAllowedRingW = Math.min(
    MAX_WIN_WIDTH - RING_MARGIN_X * 2,
    Math.max(MIN_RING_SIZE, dispW - EDGE_INSET * 2),
  )
  const maxAllowedRingH = Math.min(
    MAX_WIN_HEIGHT - PILL_CLEARANCE_Y,
    Math.max(MIN_RING_SIZE, dispH - EDGE_INSET * 2),
  )

  const rawRingW =
    req.width !== undefined && Number.isFinite(req.width) && req.width > 0
      ? Math.round(req.width)
      : DEFAULT_RING_SIZE
  const rawRingH =
    req.height !== undefined && Number.isFinite(req.height) && req.height > 0
      ? Math.round(req.height)
      : DEFAULT_RING_SIZE

  let ringW = clamp(rawRingW, MIN_RING_SIZE, maxAllowedRingW)
  let ringH = clamp(rawRingH, MIN_RING_SIZE, maxAllowedRingH)

  const cleanLabel = sanitizeLabel(req.label)
  const estimatedPillWidth = Math.min(480, Math.max(180, (cleanLabel.length + 8) * 7.5 + 48))

  const desiredW = Math.max(ringW + RING_MARGIN_X * 2, Math.ceil(estimatedPillWidth) + 24)
  const desiredH = ringH + PILL_CLEARANCE_Y

  const winWidth = Math.min(dispW, clamp(desiredW, MIN_WIN_WIDTH, MAX_WIN_WIDTH))
  const winHeight = Math.min(dispH, clamp(desiredH, MIN_WIN_HEIGHT, MAX_WIN_HEIGHT))

  ringW = Math.min(ringW, Math.max(16, winWidth - EDGE_INSET * 2))
  ringH = Math.min(ringH, Math.max(16, winHeight - EDGE_INSET * 2))

  const winX = clamp(Math.round(targetX - winWidth / 2), dispX, dispX + dispW - winWidth)
  const winY = clamp(Math.round(targetY - winHeight / 2), dispY, dispY + dispH - winHeight)

  const localCenterX = targetX - winX
  const localCenterY = targetY - winY

  const maxRingX = Math.max(EDGE_INSET, winWidth - ringW - EDGE_INSET)
  const maxRingY = Math.max(EDGE_INSET, winHeight - ringH - EDGE_INSET)

  const ringX = clamp(Math.round(localCenterX - ringW / 2), EDGE_INSET, maxRingX)
  const ringY = clamp(Math.round(localCenterY - ringH / 2), EDGE_INSET, maxRingY)

  return {
    winX,
    winY,
    winWidth,
    winHeight,
    ringX,
    ringY,
    ringW,
    ringH,
  }
}

export function buildSpotlightHtml(opts: SpotlightHtmlOptions): string {
  const palette = TONE_PALETTE[opts.tone] ?? TONE_PALETTE.guide
  const safeRingX = Number.isFinite(opts.ringX) ? Math.max(0, Math.round(opts.ringX)) : 0
  const safeRingY = Number.isFinite(opts.ringY) ? Math.max(0, Math.round(opts.ringY)) : 0
  const safeRingW = Number.isFinite(opts.ringW) ? Math.max(16, Math.round(opts.ringW)) : DEFAULT_RING_SIZE
  const safeRingH = Number.isFinite(opts.ringH) ? Math.max(16, Math.round(opts.ringH)) : DEFAULT_RING_SIZE

  const escapedLabel = escapeSpotlightHtml(sanitizeLabel(opts.label))
  const isCircular =
    safeRingW <= 68 && safeRingH <= 68 && Math.abs(safeRingW - safeRingH) <= 8
  const borderRadius = isCircular ? '9999px' : '12px'

  const placeAbove = safeRingY >= 42
  const pillTop = placeAbove ? Math.max(4, safeRingY - 36) : safeRingY + safeRingH + 10

  let pillAlign = 'center'
  if (safeRingX <= 24) {
    pillAlign = 'flex-start'
  } else if (opts.winWidth !== undefined && safeRingX + safeRingW >= opts.winWidth - 24) {
    pillAlign = 'flex-end'
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
  *, *::before, *::after {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  html, body {
    width: 100%;
    height: 100%;
    background: transparent;
    overflow: hidden;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
  }
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    pointer-events: none;
    animation: neura-fade-in 180ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  .ring {
    position: absolute;
    left: ${safeRingX}px;
    top: ${safeRingY}px;
    width: ${safeRingW}px;
    height: ${safeRingH}px;
    border-radius: ${borderRadius};
    border: 2.5px solid ${palette.accent};
    background: ${palette.softBg};
    box-shadow:
      0 0 0 2px rgba(255, 255, 255, 0.85),
      0 0 18px 2px ${palette.glow},
      inset 0 0 10px ${palette.softBg};
    animation: neura-ring-breathe 1.35s ease-in-out infinite;
  }
  .ring::after {
    content: "";
    position: absolute;
    inset: -5px;
    border-radius: ${borderRadius};
    border: 2px solid ${palette.accent};
    opacity: 0.7;
    animation: neura-ring-pulse 1.35s cubic-bezier(0.22, 1, 0.36, 1) infinite;
  }
  .pill-row {
    position: absolute;
    top: ${pillTop}px;
    left: 8px;
    right: 8px;
    display: flex;
    justify-content: ${pillAlign};
    pointer-events: none;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: 100%;
    padding: 5px 11px;
    border-radius: 9999px;
    background: rgba(15, 23, 42, 0.92);
    border: 1px solid ${palette.borderSoft};
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.32), 0 0 0 1px rgba(255, 255, 255, 0.08) inset;
    color: #f8fafc;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.25;
    letter-spacing: 0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 9999px;
    background: ${palette.accent};
    box-shadow: 0 0 8px ${palette.accent};
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @keyframes neura-fade-in {
    from { opacity: 0; transform: scale(0.96); }
    to { opacity: 1; transform: scale(1); }
  }
  @keyframes neura-ring-breathe {
    0%, 100% {
      box-shadow:
        0 0 0 2px rgba(255, 255, 255, 0.85),
        0 0 14px 2px ${palette.glow},
        inset 0 0 8px ${palette.softBg};
    }
    50% {
      box-shadow:
        0 0 0 2px rgba(255, 255, 255, 0.95),
        0 0 24px 5px ${palette.glow},
        inset 0 0 14px ${palette.softBg};
    }
  }
  @keyframes neura-ring-pulse {
    0% { transform: scale(0.98); opacity: 0.72; }
    100% { transform: scale(1.18); opacity: 0; }
  }
</style>
</head>
<body>
  <div class="stage">
    <div class="ring"></div>
    <div class="pill-row">
      <div class="pill"><span class="dot"></span><span class="text">NEURA · ${escapedLabel}</span></div>
    </div>
  </div>
</body>
</html>`
}
