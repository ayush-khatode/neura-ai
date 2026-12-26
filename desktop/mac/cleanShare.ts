import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolveMacHelperPath } from './helperPath'
import type { DisplayInfo } from '../core/types'

export const CLEAN_SHARE_WINDOW_TITLE = 'NEURA — Clean Share'

export type CleanShareCheckResult = {
  ok: boolean
  helper: string
  macOSMajor: number
  screenRecordingPermission: boolean
  displays: DisplayInfo[]
  error?: string
}

export type CleanShareStartOptions = {
  displayId?: string | null
  excludePids: number[]
  excludeBundleIds?: string[]
}

export type CleanShareHelperEventType =
  | 'started'
  | 'interrupted'
  | 'stopped'
  | 'permission_required'
  | 'error'
  | 'snapshot'

export type CleanShareHelperEvent = {
  event: CleanShareHelperEventType
  active?: boolean
  displayId?: string | null
  displayLabel?: string | null
  width?: number
  height?: number
  scaleFactor?: number
  fps?: number
  windowTitle?: string
  excludedAppCount?: number
  excludedWindowCount?: number
  filterVerified?: boolean
  reason?: string | null
  error?: string | null
  image?: string | null
}

export type CleanShareProcessCallbacks = {
  onEvent?: (event: CleanShareHelperEvent) => void
  onExit?: (info: { code: number | null; signal: NodeJS.Signals | null; expected: boolean }) => void
  onError?: (error: Error) => void
}

export type CleanShareProcessOptions = {
  helperPath?: string
  platform?: NodeJS.Platform
  spawnArgs?: string[]
  spawnEnv?: NodeJS.ProcessEnv
}

export function resolveCleanShareHelperPath(): string {
  return resolveMacHelperPath('neura-clean-share')
}

export function isCleanShareHelperBuilt(helperPath = resolveCleanShareHelperPath()): boolean {
  return existsSync(helperPath)
}

function normalizeDisplayInfo(raw: unknown): DisplayInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const entry = raw as Record<string, unknown>
  if (
    typeof entry.id !== 'string' ||
    typeof entry.label !== 'string' ||
    typeof entry.width !== 'number' ||
    typeof entry.height !== 'number' ||
    typeof entry.scaleFactor !== 'number' ||
    typeof entry.isPrimary !== 'boolean'
  ) {
    return null
  }
  return {
    id: entry.id,
    label: entry.label,
    width: entry.width,
    height: entry.height,
    scaleFactor: entry.scaleFactor,
    isPrimary: entry.isPrimary,
  }
}

export async function checkCleanShareHelper(options?: {
  helperPath?: string
  timeoutMs?: number
  platform?: NodeJS.Platform
}): Promise<CleanShareCheckResult> {
  const platform = options?.platform ?? process.platform
  if (platform !== 'darwin') {
    return {
      ok: false,
      helper: 'neura-clean-share',
      macOSMajor: 0,
      screenRecordingPermission: false,
      displays: [],
      error: 'Clean Share native helper requires macOS 14 or later.',
    }
  }

  const helperPath = options?.helperPath ?? resolveCleanShareHelperPath()
  if (!existsSync(helperPath)) {
    return {
      ok: false,
      helper: 'neura-clean-share',
      macOSMajor: 0,
      screenRecordingPermission: false,
      displays: [],
      error: 'Clean Share helper binary is not built. Run npm run build:mac.',
    }
  }

  const timeoutMs = options?.timeoutMs ?? 8_000

  return new Promise<CleanShareCheckResult>((resolve) => {
    execFile(
      helperPath,
      ['--check'],
      {
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        env: { PATH: '/usr/bin:/bin' },
        killSignal: 'SIGKILL',
      },
      (error, stdout) => {
        if (error) {
          resolve({
            ok: false,
            helper: 'neura-clean-share',
            macOSMajor: 0,
            screenRecordingPermission: false,
            displays: [],
            error: `Clean Share helper check failed: ${error.message}`,
          })
          return
        }

        const firstLine = stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line.length > 0)

        if (!firstLine) {
          resolve({
            ok: false,
            helper: 'neura-clean-share',
            macOSMajor: 0,
            screenRecordingPermission: false,
            displays: [],
            error: 'Clean Share helper returned empty output.',
          })
          return
        }

        try {
          const parsed = JSON.parse(firstLine) as Record<string, unknown>
          const displays = Array.isArray(parsed.displays)
            ? parsed.displays.map(normalizeDisplayInfo).filter((d): d is DisplayInfo => d !== null)
            : []

          resolve({
            ok: parsed.ok === true,
            helper: typeof parsed.helper === 'string' ? parsed.helper : 'neura-clean-share',
            macOSMajor: typeof parsed.macOSMajor === 'number' ? parsed.macOSMajor : 0,
            screenRecordingPermission: parsed.screenRecordingPermission === true,
            displays,
          })
        } catch {
          resolve({
            ok: false,
            helper: 'neura-clean-share',
            macOSMajor: 0,
            screenRecordingPermission: false,
            displays: [],
            error: 'Invalid JSON response from Clean Share helper.',
          })
        }
      },
    )
  })
}

type PendingSnapshot = {
  resolve: (image: string | null) => void
  timer: ReturnType<typeof setTimeout>
}

const VALID_EVENT_TYPES = new Set<CleanShareHelperEventType>([
  'started',
  'interrupted',
  'stopped',
  'permission_required',
  'error',
  'snapshot',
])

export class CleanShareProcess {
  private readonly callbacks: CleanShareProcessCallbacks
  private readonly helperPathOverride?: string
  private readonly platform: NodeJS.Platform
  private readonly spawnArgs: string[]
  private readonly spawnEnv: NodeJS.ProcessEnv

  private child: ChildProcess | null = null
  private stdoutBuffer = ''
  private expectingExit = false
  private pendingSnapshots: PendingSnapshot[] = []

  constructor(callbacks: CleanShareProcessCallbacks = {}, options: CleanShareProcessOptions = {}) {
    this.callbacks = callbacks
    this.helperPathOverride = options.helperPath
    this.platform = options.platform ?? process.platform
    this.spawnArgs = options.spawnArgs ?? []
    this.spawnEnv = options.spawnEnv ?? { PATH: '/usr/bin:/bin' }
  }

  isRunning(): boolean {
    return this.child !== null && this.child.exitCode === null && !this.child.killed
  }

  getPid(): number | null {
    return this.child?.pid ?? null
  }

  async start(options: CleanShareStartOptions): Promise<void> {
    if (this.platform !== 'darwin') {
      throw new Error('Clean Share native capture requires macOS 14 or later.')
    }

    const helperPath = this.helperPathOverride ?? resolveCleanShareHelperPath()
    if (!existsSync(helperPath)) {
      throw new Error('Clean Share helper binary is not built. Run npm run build:mac.')
    }

    this.ensureSpawned(helperPath)

    const cleanPids = Array.from(
      new Set(
        options.excludePids.filter((pid) => typeof pid === 'number' && Number.isInteger(pid) && pid > 0),
      ),
    )
    const cleanBundleIds = Array.from(
      new Set(
        (options.excludeBundleIds ?? [])
          .map((id) => id.trim())
          .filter((id) => id.length > 0),
      ),
    )

    await this.sendCommand({
      op: 'start',
      displayId: options.displayId ?? undefined,
      excludePids: cleanPids,
      excludeBundleIds: cleanBundleIds,
    })
  }

  async switchDisplay(
    displayId: string,
    excludePids?: number[],
    excludeBundleIds?: string[],
  ): Promise<void> {
    if (!displayId || typeof displayId !== 'string') {
      throw new Error('A valid displayId is required to switch displays.')
    }
    if (!this.isRunning()) {
      throw new Error('Clean Share helper is not running.')
    }

    const payload: Record<string, unknown> = {
      op: 'switch_display',
      displayId,
    }
    if (excludePids) {
      payload.excludePids = Array.from(
        new Set(excludePids.filter((pid) => typeof pid === 'number' && Number.isInteger(pid) && pid > 0)),
      )
    }
    if (excludeBundleIds) {
      payload.excludeBundleIds = Array.from(
        new Set(excludeBundleIds.map((id) => id.trim()).filter((id) => id.length > 0)),
      )
    }

    await this.sendCommand(payload)
  }

  async requestSnapshot(timeoutMs = 5_000): Promise<string | null> {
    if (!this.isRunning()) {
      return null
    }

    return new Promise<string | null>((resolve) => {
      const entry: PendingSnapshot = {
        resolve,
        timer: setTimeout(() => {
          this.removePendingSnapshot(entry)
          resolve(null)
        }, timeoutMs),
      }
      this.pendingSnapshots.push(entry)

      this.sendCommand({ op: 'snapshot' }).catch(() => {
        this.removePendingSnapshot(entry)
        clearTimeout(entry.timer)
        resolve(null)
      })
    })
  }

  async stop(): Promise<void> {
    this.flushPendingSnapshots(null)
    if (!this.isRunning()) {
      return
    }
    await this.sendCommand({ op: 'stop' })
  }

  async dispose(): Promise<void> {
    this.flushPendingSnapshots(null)

    const proc = this.child
    if (!proc) {
      return
    }

    this.expectingExit = true

    if (proc.exitCode !== null || proc.killed) {
      this.cleanupProcessRef(proc)
      return
    }

    const exitPromise = new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        resolve()
      }

      proc.once('exit', done)
      proc.once('error', done)

      const killTimer = setTimeout(() => {
        if (proc.exitCode === null) {
          try {
            proc.kill('SIGTERM')
          } catch {
            // ignore
          }
        }
      }, 800)

      const forceKillTimer = setTimeout(() => {
        if (proc.exitCode === null) {
          try {
            proc.kill('SIGKILL')
          } catch {
            // ignore
          }
        }
        done()
      }, 2_000)

      proc.once('exit', () => {
        clearTimeout(killTimer)
        clearTimeout(forceKillTimer)
      })
    })

    try {
      await this.sendCommand({ op: 'quit' })
    } catch {
      // Ignore write failures during shutdown
    }

    try {
      proc.stdin?.end()
    } catch {
      // Ignore close failures during shutdown
    }

    await exitPromise
    this.cleanupProcessRef(proc)
  }

  private ensureSpawned(helperPath: string): ChildProcess {
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      return this.child
    }

    this.stdoutBuffer = ''
    this.expectingExit = false

    const proc = spawn(helperPath, this.spawnArgs, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: this.spawnEnv,
    })

    this.child = proc

    proc.stdout?.setEncoding('utf8')
    proc.stdout?.on('data', (chunk: string) => {
      this.handleStdoutChunk(chunk)
    })

    proc.stdin?.on('error', () => {
      // Prevent unhandled EPIPE if the helper exits while a command is in flight
    })

    proc.stderr?.setEncoding('utf8')
    proc.stderr?.on('data', () => {
      // Drain stderr so the child never blocks on a full pipe buffer
    })

    proc.on('error', (error: Error) => {
      this.flushPendingSnapshots(null)
      this.cleanupProcessRef(proc)
      this.callbacks.onError?.(error)
    })

    proc.on('exit', (code, signal) => {
      const expected = this.expectingExit
      this.flushPendingSnapshots(null)
      this.cleanupProcessRef(proc)
      this.callbacks.onExit?.({ code, signal, expected })
    })

    return proc
  }

  private sendCommand(command: Record<string, unknown>): Promise<void> {
    const proc = this.child
    if (!proc || !proc.stdin || proc.stdin.destroyed || proc.exitCode !== null) {
      return Promise.reject(new Error('Clean Share helper stdin is not writable.'))
    }

    const line = `${JSON.stringify(command)}\n`
    return new Promise<void>((resolve, reject) => {
      proc.stdin!.write(line, 'utf8', (err) => {
        if (err) {
          reject(err)
        } else {
          resolve()
        }
      })
    })
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk
    let newlineIndex = this.stdoutBuffer.indexOf('\n')
    while (newlineIndex !== -1) {
      const line = this.stdoutBuffer.slice(0, newlineIndex).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1)
      if (line.length > 0) {
        this.handleStdoutLine(line)
      }
      newlineIndex = this.stdoutBuffer.indexOf('\n')
    }
  }

  private handleStdoutLine(line: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object') {
      return
    }

    const raw = parsed as Record<string, unknown>
    const eventName = raw.event
    if (typeof eventName !== 'string' || !VALID_EVENT_TYPES.has(eventName as CleanShareHelperEventType)) {
      return
    }

    const event = raw as CleanShareHelperEvent

    if (event.event === 'snapshot') {
      const next = this.pendingSnapshots.shift()
      if (next) {
        clearTimeout(next.timer)
        next.resolve(typeof event.image === 'string' ? event.image : null)
      }
    }

    this.callbacks.onEvent?.(event)
  }

  private removePendingSnapshot(target: PendingSnapshot): void {
    const idx = this.pendingSnapshots.indexOf(target)
    if (idx !== -1) {
      this.pendingSnapshots.splice(idx, 1)
    }
  }

  private flushPendingSnapshots(value: string | null): void {
    const pending = this.pendingSnapshots.splice(0, this.pendingSnapshots.length)
    for (const item of pending) {
      clearTimeout(item.timer)
      item.resolve(value)
    }
  }

  private cleanupProcessRef(proc: ChildProcess): void {
    if (this.child === proc) {
      this.child = null
      this.stdoutBuffer = ''
      this.expectingExit = false
    }
  }
}
