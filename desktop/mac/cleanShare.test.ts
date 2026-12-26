import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CLEAN_SHARE_WINDOW_TITLE,
  CleanShareProcess,
  checkCleanShareHelper,
  isCleanShareHelperBuilt,
  resolveCleanShareHelperPath,
  type CleanShareHelperEvent,
} from './cleanShare'

const isMac = process.platform === 'darwin'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function createMockHelperScript(): { scriptPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'neura-clean-share-test-'))
  tempDirs.push(dir)
  const scriptPath = join(dir, 'mock-clean-share.mjs')
  const script = `
import readline from 'node:readline'

let active = false
let displayId = '1'
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })

function emit(payload) {
  process.stdout.write(JSON.stringify(payload) + '\\n')
}

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let cmd
  try {
    cmd = JSON.parse(trimmed)
  } catch {
    emit({ event: 'error', active: false, error: 'Invalid JSON' })
    return
  }

  if (cmd.op === 'start') {
    active = true
    displayId = cmd.displayId || '1'
    emit({
      event: 'started',
      active: true,
      displayId,
      displayLabel: 'Display 1 (1920x1080)',
      width: 1920,
      height: 1080,
      scaleFactor: 2,
      fps: 30,
      windowTitle: ${JSON.stringify(CLEAN_SHARE_WINDOW_TITLE)},
      excludedAppCount: (cmd.excludePids || []).length + 1,
      excludedWindowCount: 2,
      filterVerified: true,
      error: null,
    })
  } else if (cmd.op === 'switch_display') {
    displayId = cmd.displayId || displayId
    emit({
      event: 'started',
      active: true,
      displayId,
      displayLabel: 'Display 2 (2560x1440)',
      width: 2560,
      height: 1440,
      scaleFactor: 2,
      fps: 30,
      windowTitle: ${JSON.stringify(CLEAN_SHARE_WINDOW_TITLE)},
      excludedAppCount: 2,
      excludedWindowCount: 2,
      filterVerified: true,
      error: null,
    })
  } else if (cmd.op === 'snapshot') {
    emit({
      event: 'snapshot',
      image: active ? 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' : null,
    })
  } else if (cmd.op === 'stop') {
    active = false
    emit({
      event: 'stopped',
      active: false,
      displayId,
      displayLabel: 'Display 1 (1920x1080)',
      width: 0,
      height: 0,
      scaleFactor: 1,
      fps: 0,
      windowTitle: ${JSON.stringify(CLEAN_SHARE_WINDOW_TITLE)},
      excludedAppCount: 0,
      excludedWindowCount: 0,
      filterVerified: false,
      error: null,
    })
  } else if (cmd.op === 'quit') {
    rl.close()
    process.exit(0)
  }
})

rl.on('close', () => {
  process.exit(0)
})
`
  writeFileSync(scriptPath, script, 'utf8')
  return { scriptPath }
}

describe('macOS Clean Share helper & controller', () => {
  it('resolves the Clean Share helper path cleanly', () => {
    const helperPath = resolveCleanShareHelperPath()
    expect(helperPath.endsWith('neura-clean-share')).toBe(true)
  })

  it('handles non-macOS platforms gracefully in checkCleanShareHelper and CleanShareProcess', async () => {
    const check = await checkCleanShareHelper({ platform: 'linux' })
    expect(check.ok).toBe(false)
    expect(check.displays).toEqual([])
    expect(check.screenRecordingPermission).toBe(false)
    expect(check.error).toMatch(/macOS 14/i)

    const proc = new CleanShareProcess({}, { platform: 'win32' })
    await expect(proc.start({ excludePids: [1234] })).rejects.toThrow(/macOS 14/i)
    expect(proc.isRunning()).toBe(false)
    expect(await proc.requestSnapshot()).toBeNull()
    await expect(proc.stop()).resolves.toBeUndefined()
    await expect(proc.dispose()).resolves.toBeUndefined()
  })

  it('reports a clear error when the helper binary is missing', async () => {
    const missingPath = '/nonexistent/path/neura-clean-share'
    expect(isCleanShareHelperBuilt(missingPath)).toBe(false)

    const check = await checkCleanShareHelper({ platform: 'darwin', helperPath: missingPath })
    expect(check.ok).toBe(false)
    expect(check.error).toMatch(/not built/i)

    const proc = new CleanShareProcess({}, { platform: 'darwin', helperPath: missingPath })
    await expect(proc.start({ excludePids: [process.pid] })).rejects.toThrow(/not built/i)
  })

  it('manages start, switchDisplay, snapshot, stop, and dispose cleanly over JSON lines', async () => {
    const { scriptPath } = createMockHelperScript()
    const events: CleanShareHelperEvent[] = []
    let exitInfo: { code: number | null; signal: NodeJS.Signals | null; expected: boolean } | null = null

    const waitForEvent = (predicate: (e: CleanShareHelperEvent) => boolean) =>
      new Promise<CleanShareHelperEvent>((resolve, reject) => {
        const existing = events.find(predicate)
        if (existing) return resolve(existing)
        const timeout = setTimeout(() => reject(new Error('Timed out waiting for event')), 3_000)
        const interval = setInterval(() => {
          const hit = events.find(predicate)
          if (hit) {
            clearTimeout(timeout)
            clearInterval(interval)
            resolve(hit)
          }
        }, 15)
      })

    const proc = new CleanShareProcess(
      {
        onEvent: (event) => events.push(event),
        onExit: (info) => {
          exitInfo = info
        },
      },
      {
        platform: 'darwin',
        helperPath: process.execPath,
        spawnArgs: [scriptPath],
        spawnEnv: process.env,
      },
    )

    try {
      await proc.start({
        displayId: '1',
        excludePids: [process.pid],
        excludeBundleIds: ['com.neura.desktop'],
      })
      expect(proc.isRunning()).toBe(true)
      expect(proc.getPid()).toBeTypeOf('number')

      const started = await waitForEvent((e) => e.event === 'started' && e.displayId === '1')
      expect(started.active).toBe(true)
      expect(started.windowTitle).toBe(CLEAN_SHARE_WINDOW_TITLE)
      expect(started.filterVerified).toBe(true)

      const snap = await proc.requestSnapshot()
      expect(snap).toMatch(/^data:image\/jpeg;base64,/)

      await proc.switchDisplay('2')
      const switched = await waitForEvent((e) => e.event === 'started' && e.displayId === '2')
      expect(switched.displayLabel).toContain('Display 2')

      await proc.stop()
      const stopped = await waitForEvent((e) => e.event === 'stopped')
      expect(stopped.active).toBe(false)

      const inactiveSnap = await proc.requestSnapshot()
      expect(inactiveSnap).toBeNull()
    } finally {
      await proc.dispose()
    }

    expect(proc.isRunning()).toBe(false)
    expect(exitInfo).not.toBeNull()
    expect(exitInfo!.expected).toBe(true)
    expect(exitInfo!.code).toBe(0)
  })

  it.skipIf(!isMac)('verifies the real compiled macOS neura-clean-share binary via --check', async () => {
    expect(isCleanShareHelperBuilt()).toBe(true)

    const result = await checkCleanShareHelper()
    expect(result.ok).toBe(true)
    expect(result.helper).toBe('neura-clean-share')
    expect(result.macOSMajor).toBeGreaterThanOrEqual(14)
    expect(typeof result.screenRecordingPermission).toBe('boolean')
    expect(Array.isArray(result.displays)).toBe(true)
    expect(result.displays.length).toBeGreaterThanOrEqual(1)

    for (const display of result.displays) {
      expect(typeof display.id).toBe('string')
      expect(display.id.length).toBeGreaterThan(0)
      expect(display.label).toMatch(/^Display \d+ \(\d+x\d+\)$/)
      expect(display.width).toBeGreaterThan(0)
      expect(display.height).toBeGreaterThan(0)
      expect(display.scaleFactor).toBeGreaterThanOrEqual(1)
      expect(typeof display.isPrimary).toBe('boolean')
    }
  })

  it.skipIf(!isMac)('verifies the real macOS neura-clean-share daemon handles snapshot/stop/quit cleanly', async () => {
    const helperPath = resolveCleanShareHelperPath()
    const child = spawn(helperPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin' },
    })

    const lines: Record<string, unknown>[] = []
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      let idx = buffer.indexOf('\n')
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (line) {
          lines.push(JSON.parse(line) as Record<string, unknown>)
        }
        idx = buffer.indexOf('\n')
      }
    })

    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error('Real neura-clean-share daemon did not exit cleanly after quit'))
      }, 5_000)

      child.once('exit', (code) => {
        clearTimeout(timer)
        resolve(code)
      })
      child.once('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })

      child.stdin.write(`${JSON.stringify({ op: 'snapshot' })}\n`)
      child.stdin.write(`${JSON.stringify({ op: 'stop' })}\n`)
      child.stdin.write(`${JSON.stringify({ op: 'quit' })}\n`)
      child.stdin.end()
    })

    expect(exitCode).toBe(0)
    const snapEvent = lines.find((e) => e.event === 'snapshot')
    expect(snapEvent).toBeDefined()
    expect(snapEvent?.image).toBeNull()

    const stopEvent = lines.find((e) => e.event === 'stopped')
    expect(stopEvent).toBeDefined()
    expect(stopEvent?.active).toBe(false)
    expect(stopEvent?.windowTitle).toBe(CLEAN_SHARE_WINDOW_TITLE)
  })
})
