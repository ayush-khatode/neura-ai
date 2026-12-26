import type { ScreenAnalysis } from './types'

export type LiveVisionIntervalMs = 2000 | 4000 | 8000

export type ScreenTimelineEntry = {
  id: string
  timestamp: number
  sourceName: string
  summary: string
  visibleApps: string[]
  delta: number
}

export type LiveVisionWatcherState = {
  active: boolean
  intervalMs: LiveVisionIntervalMs
  analyzedFrames: number
  skippedFrames: number
  timeline: ScreenTimelineEntry[]
}

export type LiveVisionAnalysisResult = Pick<ScreenAnalysis, 'sourceName' | 'summary'> & {
  visibleApps?: string[]
  capturedAt?: number
}

export type LiveVisionWatcherOptions = {
  intervalMs?: LiveVisionIntervalMs
  diffThreshold?: number
  maxTimeline?: number
  captureLumaGrid: () => Promise<Uint8Array | null>
  analyzeFrame: (delta: number) => Promise<LiveVisionAnalysisResult | null>
  onEntry?: (entry: ScreenTimelineEntry, state: LiveVisionWatcherState) => void
  onSkipped?: (delta: number, state: LiveVisionWatcherState) => void
  onError?: (error: unknown) => void
  now?: () => number
}

export function computeFrameDelta(prev: Uint8Array, next: Uint8Array): number {
  const prevLen = prev?.length ?? 0
  const nextLen = next?.length ?? 0

  if (prevLen === 0 && nextLen === 0) {
    return 0
  }
  if (prevLen === 0 || nextLen === 0) {
    return 1
  }

  const minLen = Math.min(prevLen, nextLen)
  const maxLen = Math.max(prevLen, nextLen)
  let diffSum = 0

  for (let i = 0; i < minLen; i++) {
    diffSum += Math.abs(prev[i] - next[i])
  }

  // Account for any extra pixels when frame dimensions changed
  if (maxLen > minLen) {
    diffSum += (maxLen - minLen) * 255
  }

  const normalized = diffSum / (maxLen * 255)
  return Math.max(0, Math.min(1, normalized))
}

export class LiveVisionWatcher {
  private intervalMs: LiveVisionIntervalMs
  private readonly diffThreshold: number
  private readonly maxTimeline: number
  private readonly captureLumaGrid: () => Promise<Uint8Array | null>
  private readonly analyzeFrame: (delta: number) => Promise<LiveVisionAnalysisResult | null>
  private readonly onEntry?: (entry: ScreenTimelineEntry, state: LiveVisionWatcherState) => void
  private readonly onSkipped?: (delta: number, state: LiveVisionWatcherState) => void
  private readonly onError?: (error: unknown) => void
  private readonly now: () => number

  private active = false
  private timer: ReturnType<typeof setInterval> | null = null
  private inFlight = false
  private prevGrid: Uint8Array | null = null
  private analyzedFrames = 0
  private skippedFrames = 0
  private timeline: ScreenTimelineEntry[] = []
  private seq = 0

  constructor(options: LiveVisionWatcherOptions) {
    this.intervalMs = options.intervalMs ?? 4000
    this.diffThreshold = options.diffThreshold ?? 0.045
    this.maxTimeline = Math.max(1, options.maxTimeline ?? 20)
    this.captureLumaGrid = options.captureLumaGrid
    this.analyzeFrame = options.analyzeFrame
    this.onEntry = options.onEntry
    this.onSkipped = options.onSkipped
    this.onError = options.onError
    this.now = options.now ?? (() => Date.now())
  }

  async checkOnce(): Promise<ScreenTimelineEntry | null> {
    if (this.inFlight) {
      return null
    }
    this.inFlight = true

    try {
      const grid = await this.captureLumaGrid()
      if (!grid || grid.length === 0) {
        return null
      }

      const isFirstFrame = this.prevGrid === null
      const delta = isFirstFrame ? 1 : computeFrameDelta(this.prevGrid!, grid)

      if (!isFirstFrame && delta < this.diffThreshold) {
        this.skippedFrames += 1
        this.onSkipped?.(delta, this.getState())
        return null
      }

      this.prevGrid = new Uint8Array(grid)
      const analysis = await this.analyzeFrame(delta)
      if (!analysis) {
        return null
      }

      const timestamp = analysis.capturedAt ?? this.now()
      const entry: ScreenTimelineEntry = {
        id: `vision-${timestamp}-${++this.seq}`,
        timestamp,
        sourceName: analysis.sourceName,
        summary: analysis.summary,
        visibleApps: Array.isArray(analysis.visibleApps) ? [...analysis.visibleApps] : [],
        delta,
      }

      this.analyzedFrames += 1
      this.timeline.push(entry)
      if (this.timeline.length > this.maxTimeline) {
        this.timeline = this.timeline.slice(-this.maxTimeline)
      }

      this.onEntry?.(entry, this.getState())
      return entry
    } catch (error) {
      this.onError?.(error)
      return null
    } finally {
      this.inFlight = false
    }
  }

  start(intervalMs?: LiveVisionIntervalMs): void {
    if (intervalMs !== undefined) {
      this.intervalMs = intervalMs
    }
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.active = true
    void this.checkOnce()
    this.timer = setInterval(() => {
      if (this.active) {
        void this.checkOnce()
      }
    }, this.intervalMs)
  }

  stop(): void {
    this.active = false
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  getState(): LiveVisionWatcherState {
    return {
      active: this.active,
      intervalMs: this.intervalMs,
      analyzedFrames: this.analyzedFrames,
      skippedFrames: this.skippedFrames,
      timeline: this.timeline.map((entry) => ({
        ...entry,
        visibleApps: [...entry.visibleApps],
      })),
    }
  }
}
