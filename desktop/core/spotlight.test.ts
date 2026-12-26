import { describe, expect, it } from 'vitest'
import {
  buildSpotlightHtml,
  computeSpotlightWindowBounds,
  escapeSpotlightHtml,
  normalizeSpotlightDuration,
} from './spotlight'

describe('spotlight overlay helpers', () => {
  const primaryDisplay = { x: 0, y: 0, width: 1440, height: 900 }

  it('escapes HTML special characters strictly to prevent XSS', () => {
    const payload = `<script>alert("xss" & '1')</script>`
    const escaped = escapeSpotlightHtml(payload)
    expect(escaped).toBe('&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;')
    expect(escaped).not.toContain('<script>')
  })

  it('clamps out-of-bounds target coordinates cleanly inside displayBounds', () => {
    const topLeft = computeSpotlightWindowBounds(
      { x: -250, y: -120, label: 'Corner Button' },
      primaryDisplay,
    )
    expect(topLeft.winX).toBeGreaterThanOrEqual(primaryDisplay.x)
    expect(topLeft.winY).toBeGreaterThanOrEqual(primaryDisplay.y)
    expect(topLeft.winX + topLeft.winWidth).toBeLessThanOrEqual(
      primaryDisplay.x + primaryDisplay.width,
    )
    expect(topLeft.winY + topLeft.winHeight).toBeLessThanOrEqual(
      primaryDisplay.y + primaryDisplay.height,
    )
    expect(topLeft.ringX).toBeGreaterThanOrEqual(0)
    expect(topLeft.ringY).toBeGreaterThanOrEqual(0)

    const bottomRight = computeSpotlightWindowBounds(
      { x: 9999, y: 5555, label: 'Far Corner' },
      primaryDisplay,
    )
    expect(bottomRight.winX + bottomRight.winWidth).toBeLessThanOrEqual(primaryDisplay.width)
    expect(bottomRight.winY + bottomRight.winHeight).toBeLessThanOrEqual(primaryDisplay.height)
    expect(bottomRight.ringX + bottomRight.ringW).toBeLessThanOrEqual(bottomRight.winWidth)
    expect(bottomRight.ringY + bottomRight.ringH).toBeLessThanOrEqual(bottomRight.winHeight)
  })

  it('computes centered overlay bounds respecting min/max dimensions and multi-monitor offsets', () => {
    const secondaryDisplay = { x: -1920, y: 100, width: 1920, height: 1080 }
    const bounds = computeSpotlightWindowBounds(
      { x: -960, y: 640, width: 120, height: 48, label: 'Submit Form' },
      secondaryDisplay,
    )

    expect(bounds.winWidth).toBeGreaterThanOrEqual(260)
    expect(bounds.winWidth).toBeLessThanOrEqual(520)
    expect(bounds.winHeight).toBeGreaterThanOrEqual(120)
    expect(bounds.winHeight).toBeLessThanOrEqual(260)

    // Window stays within the negative-origin secondary monitor
    expect(bounds.winX).toBeGreaterThanOrEqual(secondaryDisplay.x)
    expect(bounds.winY).toBeGreaterThanOrEqual(secondaryDisplay.y)
    expect(bounds.winX + bounds.winWidth).toBeLessThanOrEqual(
      secondaryDisplay.x + secondaryDisplay.width,
    )
    expect(bounds.winY + bounds.winHeight).toBeLessThanOrEqual(
      secondaryDisplay.y + secondaryDisplay.height,
    )

    // Ring center matches target center inside window coordinates
    const absRingCenterX = bounds.winX + bounds.ringX + bounds.ringW / 2
    const absRingCenterY = bounds.winY + bounds.ringY + bounds.ringH / 2
    expect(Math.abs(absRingCenterX - -960)).toBeLessThanOrEqual(1)
    expect(Math.abs(absRingCenterY - 640)).toBeLessThanOrEqual(1)
  })

  it('enforces maximum window dimensions for oversized targets', () => {
    const bounds = computeSpotlightWindowBounds(
      { x: 700, y: 450, width: 1200, height: 800, label: 'Huge Region' },
      primaryDisplay,
    )
    expect(bounds.winWidth).toBeLessThanOrEqual(520)
    expect(bounds.winHeight).toBeLessThanOrEqual(260)
    expect(bounds.ringW).toBeLessThanOrEqual(bounds.winWidth)
    expect(bounds.ringH).toBeLessThanOrEqual(bounds.winHeight)
  })

  it('renders distinct tone accent colors for guide, act, and answer', () => {
    const guideHtml = buildSpotlightHtml({
      label: 'Search bar',
      tone: 'guide',
      ringX: 100,
      ringY: 60,
      ringW: 56,
      ringH: 56,
    })
    const actHtml = buildSpotlightHtml({
      label: 'Click Submit',
      tone: 'act',
      ringX: 100,
      ringY: 60,
      ringW: 56,
      ringH: 56,
    })
    const answerHtml = buildSpotlightHtml({
      label: 'Option B',
      tone: 'answer',
      ringX: 100,
      ringY: 60,
      ringW: 56,
      ringH: 56,
    })

    expect(guideHtml).toContain('#2563eb')
    expect(actHtml).toContain('#059669')
    expect(answerHtml).toContain('#d97706')
    expect(guideHtml).toContain('NEURA · Search bar')
    expect(actHtml).toContain('NEURA · Click Submit')
    expect(answerHtml).toContain('NEURA · Option B')
  })

  it('never emits <script> tags and escapes XSS labels inside generated HTML', () => {
    const html = buildSpotlightHtml({
      label: '<script>alert(1)</script>',
      tone: 'act',
      ringX: 90,
      ringY: 50,
      ringW: 56,
      ringH: 56,
    })

    expect(html.toLowerCase()).not.toContain('<script')
    expect(html).toContain('NEURA · &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('background: transparent;')
    expect(html).toContain('pointer-events: none;')
    expect(html).toContain('overflow: hidden;')
  })

  it('clamps spotlight duration to 500..6000ms with a 2200ms default', () => {
    expect(normalizeSpotlightDuration(undefined)).toBe(2200)
    expect(normalizeSpotlightDuration(Number.NaN)).toBe(2200)
    expect(normalizeSpotlightDuration(Number.POSITIVE_INFINITY)).toBe(2200)
    expect(normalizeSpotlightDuration(50)).toBe(500)
    expect(normalizeSpotlightDuration(499)).toBe(500)
    expect(normalizeSpotlightDuration(1800)).toBe(1800)
    expect(normalizeSpotlightDuration(9500)).toBe(6000)
  })
})
