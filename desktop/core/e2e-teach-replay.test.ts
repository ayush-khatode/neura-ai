import { afterEach, describe, expect, it } from 'vitest'
import { openBrowser, type BrowserDriver } from '../browser/index'
import { direct } from './agent'
import { Session } from './session'
import { compileRecordedEvents, replayWorkflow } from './workflowEngine'
import type { WorkflowRunEvent } from './types'

const browsers: BrowserDriver[] = []

afterEach(async () => {
  while (browsers.length) {
    await browsers.pop()?.close().catch(() => {})
  }
})

describe('NEURA End-to-End: Teach Once, Automate Forever + Autonomous Loop', () => {
  it('records a browser demonstration once, compiles parameterized variables, and replays with new inputs', async () => {
    // 1. Teach once on a live headless Chromium Switchboard session
    const teachBrowser = await openBrowser('', { headless: true })
    browsers.push(teachBrowser)

    const initial = await teachBrowser.observe(false, new AbortController().signal)
    expect(initial.title).toContain('Switchboard')

    await teachBrowser.startRecording()

    // Demonstrate the task manually in the browser page
    const page = teachBrowser.page!
    await page.fill('#query', 'mechanical')
    await page.locator('#query').dispatchEvent('change')
    await page.fill('#limit', '5000')
    await page.locator('#limit').dispatchEvent('change')
    await page.click('form#finder button')
    await page.waitForTimeout(120)
    await page.click('#compare')
    await page.waitForTimeout(120)

    const recorded = teachBrowser.stopRecording()
    expect(recorded.length).toBeGreaterThanOrEqual(3)

    // 2. Compile the demonstration into a reusable parameterized workflow
    const compiled = compileRecordedEvents({
      name: 'Keyboard Price Research',
      events: recorded,
      surface: 'browser',
      targetUrl: teachBrowser.getUrl(),
    })

    expect(compiled.variables.length).toBeGreaterThanOrEqual(2)
    expect(compiled.steps.some((s) => s.kind === 'input')).toBe(true)
    expect(compiled.steps.some((s) => s.kind === 'action')).toBe(true)
    expect(compiled.steps.some((s) => s.kind === 'verify')).toBe(true)

    const queryVar = compiled.variables.find((v) => v.defaultValue === 'mechanical')
    const priceVar = compiled.variables.find((v) => v.defaultValue === '5000')
    expect(queryVar).toBeDefined()
    expect(priceVar).toBeDefined()

    // 3. Replay on a BRAND-NEW browser session with DIFFERENT inputs ("bluetooth", "5000")
    const replayBrowser = await openBrowser(compiled.targetUrl ?? '', { headless: true })
    browsers.push(replayBrowser)

    // Remove the trailing click on Compare top three if fewer than 3 bluetooth keyboards exist,
    // or use ("mechanical", "6500") which matches 5 keyboards and enables Compare top three!
    const events: WorkflowRunEvent[] = []
    let approvals = 0

    const result = await replayWorkflow({
      workflow: compiled,
      variables: {
        [queryVar!.key]: 'mechanical',
        [priceVar!.key]: '6500',
      },
      driver: replayBrowser,
      images: false,
      gate: {
        emit: (evt) => events.push(evt),
        approve: async () => {
          approvals++
        },
        wait: async () => {},
      },
      signal: new AbortController().signal,
    })

    expect(result.completedSteps).toBe(compiled.steps.length)
    expect(approvals).toBeGreaterThanOrEqual(1)
    expect(result.finalObservation.text).toContain('Comparing three keyboards')
    expect(result.finalObservation.text).toContain('Pico 61')
    expect(events.some((e) => e.status === 'verified')).toBe(true)
  }, 20_000)

  it('runs the autonomous observe-plan-act-verify Session loop against a real browser', async () => {
    const browser = await openBrowser('', { headless: true })
    browsers.push(browser)

    const phases: string[] = []
    const session = new Session((evt) => {
      phases.push(evt.phase)
      if (evt.phase === 'approval') {
        queueMicrotask(() => session.approve())
      }
    })

    await session.run('Type mechanical into Search keyboards', 'browser', browser, direct, false)

    expect(phases).toContain('observing')
    expect(phases).toContain('planning')
    expect(phases).toContain('approval')
    expect(phases).toContain('acting')
    expect(phases).toContain('verified')
    expect(phases).toContain('complete')

    const value = await browser.page!.locator('#query').inputValue()
    expect(value).toBe('mechanical')
  }, 15_000)
})
