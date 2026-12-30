import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { chromium, type Browser } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'

let browser: Browser | null = null

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

function findChromiumExecutable(): string | undefined {
  const chromeApp = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if (existsSync(chromeApp)) return chromeApp
  const cacheDir = join(homedir(), 'Library/Caches/ms-playwright')
  if (!existsSync(cacheDir)) return undefined
  for (const entry of readdirSync(cacheDir).sort().reverse()) {
    if (!entry.startsWith('chromium-')) continue
    for (const rel of [
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
    ]) {
      const candidate = join(cacheDir, entry, rel)
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

async function launchChromium(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true })
  } catch {
    const executablePath = findChromiumExecutable()
    if (!executablePath) throw new Error('No local Chromium/Chrome executable found.')
    return await chromium.launch({ headless: true, executablePath })
  }
}

afterEach(async () => {
  await browser?.close().catch(() => {})
  browser = null
})

async function openRenderer() {
  const distRoot = resolve(process.cwd(), 'dist-desktop/ui')
  const htmlPath = join(distRoot, 'index.html')
  expect(existsSync(htmlPath)).toBe(true)

  const errors: string[] = []
  browser = await launchChromium()
  const context = await browser.newContext({ viewport: { width: 1320, height: 840 } })
  const page = await context.newPage()

  // Stub external Google Fonts cleanly during offline headless tests
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
  )
  await page.route('https://fonts.gstatic.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'font/woff2', body: Buffer.alloc(0) }),
  )

  // Serve dist-desktop/ui cleanly in memory without opening any network port
  await page.route('https://ui.neura.invalid/**', async (route) => {
    const url = new URL(route.request().url())
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '')
    const target = resolve(distRoot, rel)
    if (!target.startsWith(distRoot) || !existsSync(target)) {
      return route.abort()
    }
    const body = readFileSync(target)
    const contentType = MIME[extname(target)] ?? 'application/octet-stream'
    await route.fulfill({ status: 200, contentType, body })
  })

  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  await page.goto('https://ui.neura.invalid/', { waitUntil: 'networkidle' })
  return { page, errors }
}

describe('NEURA Desktop UI Smoke Test (built dist-desktop/ui)', () => {
  it('recovers from screen sharing denial, displays live frames across views and releases the video track', async () => {
    const { page, errors } = await openRenderer()
    await page.evaluate(() => {
      let attempts = 0
      Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
        value: async () => {
          if (++attempts === 1) throw new DOMException('Picker cancelled', 'NotAllowedError')
          const canvas = document.createElement('canvas')
          canvas.width = 320
          canvas.height = 180
          const ctx = canvas.getContext('2d')!
          const stream = canvas.captureStream(15)
          const timer = setInterval(() => {
            if (!stream.active) return clearInterval(timer)
            ctx.fillStyle = 'rgb(' + Math.floor(performance.now() % 255) + ', 100, 15)'
            ctx.fillRect(0, 0, canvas.width, canvas.height)
          }, 50)
          return stream
        },
      })
    })
    const dashboardToggle = page.getByTestId('dashboard-live-video-btn')
    const dashboardVideo = page.getByTestId('dashboard-live-video').locator('video')
    const screenVideo = page.getByTestId('live-screen-video-panel').locator('video')
    const hasFrames = (video: typeof dashboardVideo) =>
      video.evaluate((el: HTMLVideoElement) => el.videoWidth === 320 && el.currentTime > 0)

    await dashboardToggle.click()
    await page.getByText(/screen sharing was cancelled or unavailable/i).first().waitFor()
    await dashboardToggle.click()
    await expect.poll(() => hasFrames(dashboardVideo)).toBe(true)
    const track = await dashboardVideo.evaluateHandle(
      (el: HTMLVideoElement) => (el.srcObject as MediaStream).getVideoTracks()[0],
    )
    await page.getByTestId('nav-screen').click()
    await expect.poll(() => hasFrames(screenVideo)).toBe(true)
    await page.getByTestId('nav-dashboard').click()
    await expect.poll(() => hasFrames(dashboardVideo)).toBe(true)
    await page.getByTestId('mode-switch-overlay').click()
    await page.getByTestId('overlay-open-dashboard').click()
    await expect.poll(() => hasFrames(dashboardVideo)).toBe(true)
    await dashboardToggle.click()
    await dashboardVideo.waitFor({ state: 'detached' })
    expect(await track.evaluate(t => t.readyState)).toBe('ended')

    await page.getByTestId('nav-screen').click()
    await page.getByTestId('live-screen-toggle-btn').click()
    await expect.poll(() => hasFrames(screenVideo)).toBe(true)
    await page.getByTestId('emergency-stop').click()
    await screenVideo.waitFor({ state: 'detached' })
    expect(errors).toEqual([])
  }, 30_000)

  it('renders every Obsidian view, enforces memory secret blocking, supports Marketplace inspection and Overlay mode with zero runtime errors', async () => {
    const { page, errors } = await openRenderer()

    // 1. Dashboard, Freefall Operational Mode Bar & Emergency Stop
    await page.getByTestId('dashboard-view').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('topbar-privacy-toggle').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('open-command-palette-btn').isVisible()).resolves.toBe(true)
    await page.getByTestId('open-command-palette-btn').click()
    await page.getByTestId('command-palette').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('command-palette-input').isVisible()).resolves.toBe(true)
    await page.keyboard.press('Escape')
    await page.getByTestId('command-palette').waitFor({ state: 'hidden', timeout: 5000 })

    await expect(page.getByTestId('op-mode-bar').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('op-mode-dry-run').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('op-mode-drive').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('emergency-stop').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('command-input').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('command-vision-operator-btn').isVisible()).resolves.toBe(true)
    await page.getByTestId('dashboard-suggestions').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('dashboard-suggestions').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('execution-panel').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('execution-state-pill').isVisible()).resolves.toBe(true)

    // 1b. Day 2: One-click "Analyze My Screen" displays structured screen analysis
    await page.getByTestId('dashboard-analyze-screen-btn').click()
    await page.getByTestId('dashboard-screen-analysis').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('dashboard-screen-analysis').textContent()).resolves.toContain(
      'Primary Display (Web Preview)',
    )

    // 1c. Day 2: Planner generates structured 5-step Execution Plan for Calculator task
    await page
      .getByTestId('command-input')
      .fill('Open Calculator and calculate 25 multiplied by 8')
    await page.getByTestId('command-plan-btn').click()
    await page.getByTestId('execution-plan-list').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.locator('[data-testid="execution-plan-list"] > li').count()).resolves.toBe(5)
    await expect(page.getByTestId('execution-state-pill').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('execute-plan-btn').isVisible()).resolves.toBe(true)

    // 2. Teach & Workflow Studio
    await page.getByTestId('nav-studio').click()
    await page.getByTestId('workflow-canvas').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('teach-guided-banner').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('teach-quick-demo-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('teach-bar').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('workflow-replay-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('workflow-duplicate-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('workflow-dryrun-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('workflow-schedule-panel').isVisible()).resolves.toBe(true)
    await page.getByTestId('workflow-schedule-save-btn').click()
    await page
      .locator('[data-testid^="workflow-schedule-item-"]')
      .first()
      .waitFor({ state: 'visible', timeout: 5000 })

    // 2b. Prompt-to-Workflow generator & Version History in Studio
    await expect(page.getByTestId('teach-prompt-form').isVisible()).resolves.toBe(true)
    await page
      .getByTestId('teach-prompt-input')
      .fill('Open Brave, go to GitHub, and search for convex')
    await page.getByTestId('teach-prompt-generate-btn').click()
    await expect
      .poll(async () => (await page.getByTestId('workflow-canvas').textContent()) ?? '', {
        timeout: 5000,
      })
      .toContain('GitHub')
    await page.getByTestId('workflow-versions-btn').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('workflow-versions-btn').textContent()).resolves.toContain(
      'History (1)',
    )
    await page.getByTestId('workflow-versions-btn').click()
    await page.getByTestId('workflow-versions-panel').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('workflow-version-row-v1').isVisible()).resolves.toBe(true)
    await page.getByTestId('workflow-versions-btn').click()

    // 3. Screen Vision
    await page.getByTestId('nav-screen').click()
    await page.getByTestId('screen-view').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('screen-privacy-badge').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('screen-live-watch-bar').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('screen-live-watch-toggle').isVisible()).resolves.toBe(true)

    // 4. Voice Console
    await page.getByTestId('nav-voice').click()
    await page.getByTestId('voice-console').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('voice-ptt-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('voice-wake-panel').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('voice-wake-toggle').isVisible()).resolves.toBe(true)

    // 5. Memory Dashboard (verify secret rejection + benign save + Private Cloud Backup card)
    await page.getByTestId('nav-memory').click()
    await page.getByTestId('memory-form').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('private-sync-panel').isVisible()).resolves.toBe(true)
    await page.getByTestId('memory-title-input').fill('API key leak test')
    await page.getByTestId('memory-content-input').fill('AIzaSyFakeSecretKey1234567890abcdef')
    await page.getByTestId('memory-submit-btn').click()
    await page.getByTestId('memory-form-error').waitFor({ state: 'visible', timeout: 5000 })

    await page.getByTestId('memory-title-input').fill('Report currency')
    await page.getByTestId('memory-content-input').fill('Always summarize prices in INR.')
    await page.getByTestId('memory-submit-btn').click()
    await page.getByText('Report currency', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })

    // 5b. Activity & System Health
    await page.getByTestId('nav-activity').click()
    await page.getByTestId('activity-view').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('system-health-strip').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('activity-audit-list').isVisible()).resolves.toBe(true)

    // 6. Marketplace (Inspect before import + 1–5 Star Ratings)
    await page.getByTestId('nav-marketplace').click()
    await page.getByTestId('marketplace-view').waitFor({ state: 'visible', timeout: 5000 })
    await page.locator('[data-testid^="marketplace-inspect-"]').first().click()
    await page.getByTestId('marketplace-inspector').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('marketplace-rate-5').isVisible()).resolves.toBe(true)
    await page.getByTestId('marketplace-approve-import').click()
    await page.getByTestId('workflow-canvas').waitFor({ state: 'visible', timeout: 5000 })

    // 7. Settings & Permissions (plus Local Ollama Picker, Privacy Mode & Clean Share, Connectors Hub, Workspace Auth, Platform Status & Updater)
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('settings-view').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('settings-provider-select').isVisible()).resolves.toBe(true)

    // 7a. Local Ollama Model Picker appears when Ollama provider is selected
    await page.getByTestId('settings-provider-select').selectOption('ollama')
    await page.getByTestId('ollama-models-box').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('ollama-refresh-btn').isVisible()).resolves.toBe(true)
    await page.getByTestId('ollama-refresh-btn').click()
    await expect(page.getByTestId('ollama-models-box').textContent()).resolves.toContain(
      'ollama pull llama3.2-vision',
    )
    await page.getByTestId('settings-provider-select').selectOption('direct')

    // 7b. Privacy Mode & Clean Share Settings Panel
    await page.getByTestId('privacy-settings-panel').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('privacy-status-badge').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('privacy-enable-toggle').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('clean-share-start-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('privacy-display-select').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('privacy-opacity-slider').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('privacy-suppress-notif-toggle').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('privacy-shortcuts-section').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('privacy-open-screen-settings').isVisible()).resolves.toBe(true)

    const initialPrivacyBadgeText = (await page.getByTestId('privacy-status-badge').textContent()) ?? ''
    expect(initialPrivacyBadgeText).not.toContain('Invisible')
    expect(initialPrivacyBadgeText).not.toContain('Fully Protected')

    await page.getByTestId('privacy-enable-toggle').click()
    await expect
      .poll(async () => (await page.getByTestId('privacy-status-badge').textContent()) ?? '', {
        timeout: 5000,
      })
      .not.toBe(initialPrivacyBadgeText)
    const updatedPrivacyBadgeText = (await page.getByTestId('privacy-status-badge').textContent()) ?? ''
    expect(updatedPrivacyBadgeText).not.toContain('Invisible')
    expect(updatedPrivacyBadgeText).not.toContain('Fully Protected')

    await page.getByTestId('connectors-hub-panel').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('workspace-auth-card').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('connectors-grid').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('platform-capabilities-card').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('check-updates-btn').isVisible()).resolves.toBe(true)

    // 8. Switch to Floating Overlay HUD and back
    await page.getByTestId('mode-switch-overlay').click()
    await page.getByTestId('floating-overlay').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('overlay-privacy-toggle').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('overlay-clean-share-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('overlay-analyze-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('overlay-teach-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('overlay-tts-btn').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('overlay-op-mode').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('overlay-emergency-stop').isVisible()).resolves.toBe(true)
    await page.getByTestId('overlay-open-dashboard').click()
    await page.getByTestId('settings-view').waitFor({ state: 'visible', timeout: 5000 })
    await page.getByTestId('nav-dashboard').click()
    await page.getByTestId('dashboard-view').waitFor({ state: 'visible', timeout: 5000 })

    expect(errors).toEqual([])
  }, 20_000)

  it('runs Global Screen-Region Snip (Cmd+Shift+A) drag selection, follow-up question, copy, and close with zero runtime errors', async () => {
    const { page, errors } = await openRenderer()

    await page.getByTestId('dashboard-view').waitFor({ state: 'visible', timeout: 5000 })
    await page.getByTestId('topbar-snip-btn').click()

    const snipOverlay = page.getByRole('dialog', { name: 'NEURA Quick Snip region selector' })
    await snipOverlay.waitFor({ state: 'visible', timeout: 5000 })

    // Drag a real selection box across the preview canvas
    await page.mouse.move(160, 180)
    await page.mouse.down()
    await page.mouse.move(540, 390, { steps: 8 })
    await page.mouse.up()

    const snipModal = page.getByTestId('snip-answer-modal')
    await snipModal.waitFor({ state: 'visible', timeout: 5000 })
    await expect
      .poll(async () => (await snipModal.textContent()) ?? '', { timeout: 5000 })
      .toContain('Direct Answer')
    const heroText = (await snipModal.locator('.snip-hero-text').textContent()) ?? ''
    expect(heroText.trim().length).toBeGreaterThan(10)

    // Submit a follow-up question on the same cropped region
    const followUpInput = snipModal.getByLabel('Ask a follow-up about this snip')
    await followUpInput.fill('Explain why HTTP 201 is the right status code')
    await snipModal.getByLabel('Send follow-up question').click()
    await expect
      .poll(async () => (await snipModal.textContent()) ?? '', { timeout: 5000 })
      .toContain('Explain why HTTP 201 is the right status code')

    // Copy answer and close the card cleanly
    await snipModal.getByRole('button', { name: /Copy Answer/i }).click()
    await snipModal.getByRole('button', { name: 'Close Quick Snip' }).click()
    await snipModal.waitFor({ state: 'hidden', timeout: 5000 })

    expect(errors).toEqual([])
  }, 20_000)

  it('runs Live Meeting / Study Copilot notes, quick answers, exports, and Floating HUD sync with zero runtime errors', async () => {
    const { page, errors } = await openRenderer()

    await page.getByTestId('nav-copilot').click()
    await page.getByTestId('meeting-copilot-panel').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('copilot-cleanshare-bar').isVisible()).resolves.toBe(true)

    // Add a live action utterance and verify Key Takeaways + Action Items populate live
    await page
      .getByTestId('copilot-utterance-input')
      .fill('Action item: Ayush will send the Build Break deck by Friday')
    await page.getByTestId('copilot-add-note-btn').click()

    await expect
      .poll(async () => (await page.getByTestId('copilot-takeaways-list').textContent()) ?? '', {
        timeout: 5000,
      })
      .toContain('Build Break')
    await expect
      .poll(async () => (await page.getByTestId('copilot-actions-list').textContent()) ?? '', {
        timeout: 5000,
      })
      .toContain('Build Break deck')
    await expect(page.getByTestId('copilot-actions-list').textContent()).resolves.toContain('Ayush')

    // Add a live question utterance and verify a Quick Answer card appears live
    await page
      .getByTestId('copilot-utterance-input')
      .fill('What is the difference between Clean Share and setContentProtection?')
    await page.getByTestId('copilot-add-note-btn').click()

    await expect
      .poll(async () => (await page.getByTestId('copilot-answers-list').textContent()) ?? '', {
        timeout: 5000,
      })
      .toContain('What is the difference between Clean Share and setContentProtection?')
    await expect(page.getByTestId('copilot-answers-list').textContent()).resolves.toContain(
      'ScreenCaptureKit',
    )

    // Trigger both export buttons cleanly
    await page.getByTestId('copilot-export-notes-btn').click()
    await expect
      .poll(() => page.getByTestId('copilot-export-notes-btn').isEnabled(), { timeout: 5000 })
      .toBe(true)
    await expect
      .poll(async () => (await page.getByTestId('toast-banner').textContent()) ?? '', {
        timeout: 5000,
      })
      .toContain('notes')

    await page.getByTestId('copilot-export-md-btn').click()
    await expect
      .poll(() => page.getByTestId('copilot-export-md-btn').isEnabled(), { timeout: 5000 })
      .toBe(true)
    await expect
      .poll(async () => (await page.getByTestId('toast-banner').textContent()) ?? '', {
        timeout: 5000,
      })
      .toContain('Markdown')

    // Switch to Floating Companion HUD and verify live session syncs into Meeting Copilot tab
    await page.getByTestId('mode-switch-overlay').click()
    const overlay = page.getByTestId('floating-overlay')
    await overlay.waitFor({ state: 'visible', timeout: 5000 })
    await overlay.getByTestId('overlay-tab-copilot').click()
    await overlay.getByTestId('meeting-copilot-panel').waitFor({ state: 'visible', timeout: 5000 })
    await expect(overlay.getByTestId('copilot-takeaways-list').textContent()).resolves.toContain(
      'Build Break',
    )
    await expect(overlay.getByTestId('copilot-answers-list').textContent()).resolves.toContain(
      'Clean Share',
    )

    expect(errors).toEqual([])
  }, 20_000)

  it('runs NEURA Shadow Mode observation demo, proactive suggestion review, step edit, and save into Workflow Studio with zero runtime errors', async () => {
    const { page, errors } = await openRenderer()

    // 1. Navigate to Teach & Studio and confirm Shadow Mode panel renders
    await page.getByTestId('nav-studio').click()
    await page.getByTestId('shadow-mode-panel').waitFor({ state: 'visible', timeout: 5000 })
    await expect(page.getByTestId('shadow-demo-btn').isVisible()).resolves.toBe(true)

    // 2. Run the Browser Shadow Demo and wait for the proactive review card
    await page.getByTestId('shadow-demo-btn').click()
    const reviewCard = page.getByTestId('shadow-review-card')
    await reviewCard.waitFor({ state: 'visible', timeout: 5000 })

    // 3. Verify the proactive suggestion prompt and top bar review pill
    const reviewText = (await reviewCard.textContent()) ?? ''
    expect(reviewText).toMatch(
      /I noticed you performed \d+ steps.*Would you like me to save them as a workflow/i,
    )
    await expect(page.getByTestId('topbar-shadow-pill').isVisible()).resolves.toBe(true)
    await expect(page.getByTestId('topbar-shadow-pill').textContent()).resolves.toContain(
      'Review Shadow Workflow',
    )

    // 4. Edit workflow name and first step label before saving
    await page.getByTestId('shadow-workflow-name-input').fill('Wireless Keyboard Shadow Flow')
    await page.getByTestId('shadow-step-label-0').fill('Open Switchboard Product Catalog')

    // 5. Save & Open in Studio, verify review card closes and new workflow is selected in Studio
    await page.getByTestId('shadow-save-btn').click()
    await reviewCard.waitFor({ state: 'hidden', timeout: 5000 })
    await expect
      .poll(async () => (await page.getByTestId('workflow-canvas').textContent()) ?? '', {
        timeout: 5000,
      })
      .toContain('Wireless Keyboard Shadow Flow')
    await expect(page.getByTestId('workflow-canvas').textContent()).resolves.toContain(
      'Open Switchboard Product Catalog',
    )

    expect(errors).toEqual([])
  }, 20_000)
})
