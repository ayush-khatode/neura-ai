import { afterEach, describe, expect, it, vi } from 'vitest'
import { LiveVisionWatcher, computeFrameDelta } from './liveVisionWatcher'

function solidFrame(length: number, luma: number): Uint8Array {
  return new Uint8Array(length).fill(luma)
}

describe('liveVisionWatcher', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('computes normalized frame delta for identical, changed, inverted, and mismatched frames', () => {
    const black = solidFrame(16, 0)
    const white = solidFrame(16, 255)
    const mid = solidFrame(16, 127)

    expect(computeFrameDelta(black, black)).toBe(0)
    expect(computeFrameDelta(black, white)).toBe(1)
    expect(computeFrameDelta(white, black)).toBe(1)
    expect(computeFrameDelta(black, mid)).toBeCloseTo(127 / 255, 5)

    // Mismatched lengths are safe and bounded in [0, 1]
    const shortFrame = solidFrame(4, 100)
    const longFrame = solidFrame(8, 100)
    const mismatched = computeFrameDelta(shortFrame, longFrame)
    expect(mismatched).toBeCloseTo(0.5, 5)
    expect(computeFrameDelta(new Uint8Array(0), new Uint8Array(0))).toBe(0)
    expect(computeFrameDelta(new Uint8Array(0), shortFrame)).toBe(1)
  })

  it('analyzes the first captured frame and populates the timeline', async () => {
    const onEntry = vi.fn()
    const analyzeFrame = vi.fn(async () => ({
      sourceName: 'Main Display',
      summary: 'VS Code open with wakeWord.ts',
      visibleApps: ['Visual Studio Code'],
      capturedAt: 1000,
    }))

    const watcher = new LiveVisionWatcher({
      captureLumaGrid: async () => solidFrame(64, 40),
      analyzeFrame,
      onEntry,
    })

    const entry = await watcher.checkOnce()
    expect(entry).not.toBeNull()
    expect(entry?.sourceName).toBe('Main Display')
    expect(entry?.summary).toBe('VS Code open with wakeWord.ts')
    expect(entry?.visibleApps).toEqual(['Visual Studio Code'])
    expect(entry?.delta).toBe(1)

    const state = watcher.getState()
    expect(state.analyzedFrames).toBe(1)
    expect(state.skippedFrames).toBe(0)
    expect(state.timeline).toHaveLength(1)
    expect(analyzeFrame).toHaveBeenCalledTimes(1)
    expect(onEntry).toHaveBeenCalledTimes(1)
  })

  it('skips expensive vision analysis when visual delta is below diffThreshold', async () => {
    const frames = [
      solidFrame(64, 100),
      solidFrame(64, 100), // identical -> delta = 0
      solidFrame(64, 105), // tiny delta = 5/255 (~0.0196) < 0.045
    ]
    let idx = 0
    const analyzeFrame = vi.fn(async () => ({
      sourceName: 'Screen 1',
      summary: 'Static desktop',
      visibleApps: ['Finder'],
    }))
    const onSkipped = vi.fn()

    const watcher = new LiveVisionWatcher({
      diffThreshold: 0.045,
      captureLumaGrid: async () => frames[idx++] ?? frames[frames.length - 1],
      analyzeFrame,
      onSkipped,
    })

    await watcher.checkOnce() // first frame -> analyzed
    const second = await watcher.checkOnce() // skipped
    const third = await watcher.checkOnce() // skipped

    expect(second).toBeNull()
    expect(third).toBeNull()
    expect(analyzeFrame).toHaveBeenCalledTimes(1)
    expect(onSkipped).toHaveBeenCalledTimes(2)

    const state = watcher.getState()
    expect(state.analyzedFrames).toBe(1)
    expect(state.skippedFrames).toBe(2)
    expect(state.timeline).toHaveLength(1)
  })

  it('triggers a new vision analysis when real visual change exceeds diffThreshold', async () => {
    const frames = [
      solidFrame(64, 50),
      solidFrame(64, 52), // delta ~0.0078 -> skip
      solidFrame(64, 180), // delta ~0.5098 -> analyze!
    ]
    let idx = 0
    let call = 0

    const watcher = new LiveVisionWatcher({
      diffThreshold: 0.045,
      captureLumaGrid: async () => frames[idx++],
      analyzeFrame: async () => {
        call += 1
        return {
          sourceName: 'Screen 1',
          summary: call === 1 ? 'Browser tab' : 'Switched to Figma',
          visibleApps: call === 1 ? ['Google Chrome'] : ['Figma'],
        }
      },
    })

    const e1 = await watcher.checkOnce()
    const e2 = await watcher.checkOnce()
    const e3 = await watcher.checkOnce()

    expect(e1?.summary).toBe('Browser tab')
    expect(e2).toBeNull()
    expect(e3?.summary).toBe('Switched to Figma')
    expect(e3?.delta).toBeCloseTo(130 / 255, 4)

    const state = watcher.getState()
    expect(state.analyzedFrames).toBe(2)
    expect(state.skippedFrames).toBe(1)
    expect(state.timeline).toHaveLength(2)
  })

  it('caps the rolling screen timeline at maxTimeline entries', async () => {
    let step = 0
    const watcher = new LiveVisionWatcher({
      maxTimeline: 3,
      diffThreshold: 0.045,
      captureLumaGrid: async () => solidFrame(16, (step % 2 === 0 ? 0 : 255)),
      analyzeFrame: async () => {
        const current = ++step
        return {
          sourceName: 'Display',
          summary: `Frame #${current}`,
          visibleApps: ['App'],
          capturedAt: current * 1000,
        }
      },
    })

    for (let i = 0; i < 5; i++) {
      await watcher.checkOnce()
    }

    const state = watcher.getState()
    expect(state.analyzedFrames).toBe(5)
    expect(state.timeline).toHaveLength(3)
    expect(state.timeline.map((e) => e.summary)).toEqual(['Frame #3', 'Frame #4', 'Frame #5'])
  })

  it('supports start() and stop() polling intervals cleanly', async () => {
    vi.useFakeTimers()
    let tick = 0
    const watcher = new LiveVisionWatcher({
      intervalMs: 2000,
      captureLumaGrid: async () => solidFrame(16, tick++ % 2 === 0 ? 0 : 255),
      analyzeFrame: async () => ({
        sourceName: 'Display',
        summary: `Tick ${tick}`,
      }),
    })

    watcher.start()
    expect(watcher.getState().active).toBe(true)
    expect(watcher.getState().intervalMs).toBe(2000)

    await vi.advanceTimersByTimeAsync(4100)
    expect(watcher.getState().analyzedFrames).toBe(3)

    watcher.stop()
    expect(watcher.getState().active).toBe(false)

    await vi.advanceTimersByTimeAsync(6000)
    expect(watcher.getState().analyzedFrames).toBe(3)
  })
})
