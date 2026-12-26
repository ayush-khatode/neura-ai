import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'

export const ALLOWED_LOCAL_ACTIONS = [
  'move_mouse',
  'click',
  'double_click',
  'scroll',
  'type_text',
  'press_shortcut',
  'open_app',
  'capture_screenshot',
  'window_info',
] as const

export type LocalRuntimeAction = (typeof ALLOWED_LOCAL_ACTIONS)[number]

export type LocalRuntimeClientOptions = {
  pythonBin?: string
  scriptPath?: string
  cwd?: string
}

export type EnsureStartedOptions = {
  dryRun?: boolean
  port?: number
  rateLimit?: number
  rateWindow?: number
  startupTimeoutMs?: number
}

export type RuntimeStatus = {
  running: boolean
  host: string | null
  port: number | null
  pyautoguiAvailable: boolean
  dryRun: boolean
  emergencyStop: boolean
  queueDepth: number
  allowedActions: string[]
  allowedApps: string[]
}

export type LocalRuntimeActionResult = {
  ok: boolean
  status: string
  action_id?: string
  action?: string
  dry_run?: boolean
  duration_ms?: number
  detail?: Record<string, unknown>
  cancelled?: boolean
  error?: string
}

export type CancelResult = {
  ok: boolean
  cancelled_count: number
  cancelled_ids: string[]
}

export type EmergencyStopResult = {
  ok: boolean
  emergency_stop: boolean
  cancelled_count: number
  cancelled_ids: string[]
}

type StartupBanner = {
  url?: unknown
  host?: unknown
  port?: unknown
  token?: unknown
  dry_run?: unknown
  pyautogui_available?: unknown
}

const LOOPBACK_HOST = '127.0.0.1'
const TOKEN_HEADER = 'X-Neura-Token'

export class LocalRuntimeClient {
  readonly #pythonBin: string
  readonly #scriptPath: string
  readonly #cwd: string

  #child: ChildProcess | null = null
  #host: string | null = null
  #port: number | null = null
  #baseUrl: string | null = null
  #token: string | null = null
  #dryRun = true
  #pyautoguiAvailable = false
  #requestedDryRun: boolean | null = null
  #startPromise: Promise<RuntimeStatus> | null = null

  constructor(options: LocalRuntimeClientOptions = {}) {
    this.#cwd = options.cwd ?? process.cwd()
    this.#pythonBin = options.pythonBin ?? 'python3'
    this.#scriptPath =
      options.scriptPath ?? path.resolve(this.#cwd, 'runtime', 'local_engine.py')
  }

  get isRunning(): boolean {
    return (
      this.#child !== null &&
      this.#child.exitCode === null &&
      !this.#child.killed &&
      this.#baseUrl !== null &&
      this.#token !== null
    )
  }

  async ensureStarted(options: EnsureStartedOptions = {}): Promise<RuntimeStatus> {
    const desiredDryRun = options.dryRun ?? true

    if (this.isRunning && this.#requestedDryRun === desiredDryRun) {
      return this.status()
    }

    if (this.#startPromise) {
      await this.#startPromise
      if (this.isRunning && this.#requestedDryRun === desiredDryRun) {
        return this.status()
      }
    }

    if (this.isRunning && this.#requestedDryRun !== desiredDryRun) {
      await this.shutdown()
    }

    const startTask = this.#spawnEngine({
      ...options,
      dryRun: desiredDryRun,
    })
    this.#startPromise = startTask

    try {
      return await startTask
    } finally {
      if (this.#startPromise === startTask) {
        this.#startPromise = null
      }
    }
  }

  async status(): Promise<RuntimeStatus> {
    if (!this.isRunning || !this.#baseUrl || !this.#token) {
      return {
        running: false,
        host: null,
        port: null,
        pyautoguiAvailable: false,
        dryRun: true,
        emergencyStop: false,
        queueDepth: 0,
        allowedActions: [],
        allowedApps: [],
      }
    }

    try {
      const data = (await this.#request('GET', '/health', undefined, 5_000)) as Record<
        string,
        unknown
      >
      this.#dryRun = Boolean(data.dry_run)
      this.#pyautoguiAvailable = Boolean(data.pyautogui_available)
      return {
        running: true,
        host: this.#host,
        port: typeof data.port === 'number' ? data.port : this.#port,
        pyautoguiAvailable: this.#pyautoguiAvailable,
        dryRun: this.#dryRun,
        emergencyStop: Boolean(data.emergency_stop),
        queueDepth: typeof data.queue_depth === 'number' ? data.queue_depth : 0,
        allowedActions: Array.isArray(data.allowed_actions)
          ? data.allowed_actions.filter((item): item is string => typeof item === 'string')
          : [],
        allowedApps: Array.isArray(data.allowed_apps)
          ? data.allowed_apps.filter((item): item is string => typeof item === 'string')
          : [],
      }
    } catch {
      return {
        running: false,
        host: null,
        port: null,
        pyautoguiAvailable: false,
        dryRun: true,
        emergencyStop: false,
        queueDepth: 0,
        allowedActions: [],
        allowedApps: [],
      }
    }
  }

  async executeAction(
    action: LocalRuntimeAction,
    params: Record<string, unknown> = {},
    timeoutSeconds?: number,
  ): Promise<LocalRuntimeActionResult> {
    if (!(ALLOWED_LOCAL_ACTIONS as readonly string[]).includes(action)) {
      throw new Error(`Disallowed local runtime action: ${action}`)
    }
    if (!this.isRunning) {
      await this.ensureStarted({ dryRun: this.#requestedDryRun ?? true })
    }

    const body: Record<string, unknown> = { action, params }
    if (timeoutSeconds !== undefined) {
      body.timeout_seconds = timeoutSeconds
    }

    const httpTimeoutMs = Math.max(5_000, Math.ceil((timeoutSeconds ?? 5) * 1000) + 5_000)
    const data = (await this.#request(
      'POST',
      '/action',
      body,
      httpTimeoutMs,
    )) as LocalRuntimeActionResult
    return data
  }

  async cancel(actionId?: string): Promise<CancelResult> {
    if (!this.isRunning) {
      return { ok: true, cancelled_count: 0, cancelled_ids: [] }
    }
    const body = actionId ? { action_id: actionId } : {}
    return (await this.#request('POST', '/cancel', body, 5_000)) as CancelResult
  }

  async emergencyStop(): Promise<EmergencyStopResult> {
    if (!this.isRunning) {
      return { ok: true, emergency_stop: true, cancelled_count: 0, cancelled_ids: [] }
    }
    return (await this.#request('POST', '/emergency-stop', {}, 5_000)) as EmergencyStopResult
  }

  async shutdown(): Promise<void> {
    const child = this.#child
    this.#resetState()

    if (!child || child.exitCode !== null) {
      return
    }

    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(killTimer)
        resolve()
      }

      child.once('exit', finish)
      child.once('close', finish)

      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
        finish()
      }, 1500)

      try {
        child.kill('SIGTERM')
      } catch {
        finish()
      }
    })
  }

  #resetState(): void {
    this.#child = null
    this.#host = null
    this.#port = null
    this.#baseUrl = null
    this.#token = null
    this.#requestedDryRun = null
  }

  async #spawnEngine(
    options: EnsureStartedOptions & { dryRun: boolean },
  ): Promise<RuntimeStatus> {
    const port = options.port ?? 0
    const startupTimeoutMs = options.startupTimeoutMs ?? 10_000

    // Match runtime/local_engine.py's actual argparse flags:
    // --port <int>, --live (omitted for dry-run), --rate-limit <int>, --rate-window <float>
    const args: string[] = [this.#scriptPath, '--port', String(port)]
    if (!options.dryRun) {
      args.push('--live')
    }
    if (options.rateLimit !== undefined) {
      args.push('--rate-limit', String(options.rateLimit))
    }
    if (options.rateWindow !== undefined) {
      args.push('--rate-window', String(options.rateWindow))
    }

    const child = spawn(this.#pythonBin, args, {
      cwd: this.#cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    })

    const banner = await new Promise<{
      host: string
      port: number
      baseUrl: string
      token: string
      dryRun: boolean
      pyautoguiAvailable: boolean
    }>((resolve, reject) => {
      let settled = false
      let stdoutBuffer = ''
      let stderrBuffer = ''

      const cleanup = () => {
        clearTimeout(timer)
        child.stdout?.removeListener('data', onStdout)
        child.stderr?.removeListener('data', onStderr)
        child.removeListener('error', onError)
        child.removeListener('exit', onExit)
      }

      const fail = (err: Error) => {
        if (settled) return
        settled = true
        cleanup()
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore
        }
        reject(err)
      }

      const timer = setTimeout(() => {
        fail(new Error('Timed out waiting for local Python runtime startup banner.'))
      }, startupTimeoutMs)

      const onError = (err: Error) => {
        fail(new Error(`Failed to launch local Python runtime: ${err.message}`))
      }

      const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
        const detail = stderrBuffer.trim().slice(0, 300)
        fail(
          new Error(
            `Local Python runtime exited prematurely (code=${code ?? 'null'}, signal=${signal ?? 'null'})${detail ? `: ${detail}` : ''}`,
          ),
        )
      }

      const onStderr = (chunk: Buffer) => {
        stderrBuffer += chunk.toString('utf8')
        if (stderrBuffer.length > 4000) {
          stderrBuffer = stderrBuffer.slice(-4000)
        }
      }

      const onStdout = (chunk: Buffer) => {
        stdoutBuffer += chunk.toString('utf8')
        const newlineIdx = stdoutBuffer.indexOf('\n')
        if (newlineIdx === -1) return

        const line = stdoutBuffer.slice(0, newlineIdx).trim()
        if (!line) return

        try {
          const parsed = JSON.parse(line) as StartupBanner
          const resolved = this.#parseBanner(parsed)
          settled = true
          cleanup()
          resolve(resolved)
        } catch (err) {
          fail(
            new Error(
              `Invalid local Python runtime startup banner: ${err instanceof Error ? err.message : 'parse error'}`,
            ),
          )
        }
      }

      child.stdout?.on('data', onStdout)
      child.stderr?.on('data', onStderr)
      child.once('error', onError)
      child.once('exit', onExit)
    })

    this.#child = child
    this.#host = banner.host
    this.#port = banner.port
    this.#baseUrl = banner.baseUrl
    this.#token = banner.token
    this.#dryRun = banner.dryRun
    this.#pyautoguiAvailable = banner.pyautoguiAvailable
    this.#requestedDryRun = options.dryRun

    child.once('exit', () => {
      if (this.#child === child) {
        this.#resetState()
      }
    })

    // Allow a brief retry window between stdout banner flush and serve_forever() readiness
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.status()
      if (current.running) return current
      await new Promise((resolve) => setTimeout(resolve, 50))
    }

    return {
      running: this.isRunning,
      host: this.#host,
      port: this.#port,
      pyautoguiAvailable: this.#pyautoguiAvailable,
      dryRun: this.#dryRun,
      emergencyStop: false,
      queueDepth: 0,
      allowedActions: [...ALLOWED_LOCAL_ACTIONS],
      allowedApps: ['Calculator', 'TextEdit', 'Notes', 'Notepad'],
    }
  }

  #parseBanner(banner: StartupBanner): {
    host: string
    port: number
    baseUrl: string
    token: string
    dryRun: boolean
    pyautoguiAvailable: boolean
  } {
    if (typeof banner.token !== 'string' || banner.token.trim().length < 8) {
      throw new Error('Missing or invalid session token.')
    }

    let host: string
    let port: number
    let baseUrl: string

    if (typeof banner.url === 'string' && banner.url.trim()) {
      const parsedUrl = new URL(banner.url.trim())
      if (parsedUrl.protocol !== 'http:' || parsedUrl.hostname !== LOOPBACK_HOST) {
        throw new Error(`Refusing non-loopback runtime URL: ${parsedUrl.hostname}`)
      }
      port = Number(parsedUrl.port)
      if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        throw new Error('Invalid runtime port in banner URL.')
      }
      host = LOOPBACK_HOST
      baseUrl = `http://${LOOPBACK_HOST}:${port}`
    } else if (typeof banner.host === 'string' && typeof banner.port === 'number') {
      if (banner.host !== LOOPBACK_HOST) {
        throw new Error(`Refusing non-loopback runtime host: ${banner.host}`)
      }
      if (!Number.isInteger(banner.port) || banner.port <= 0 || banner.port > 65535) {
        throw new Error('Invalid runtime port in banner.')
      }
      host = LOOPBACK_HOST
      port = banner.port
      baseUrl = `http://${LOOPBACK_HOST}:${port}`
    } else {
      throw new Error('Banner missing loopback url/host/port.')
    }

    return {
      host,
      port,
      baseUrl,
      token: banner.token,
      dryRun: Boolean(banner.dry_run),
      pyautoguiAvailable: Boolean(banner.pyautogui_available),
    }
  }

  async #request(
    method: 'GET' | 'POST',
    endpointPath: string,
    body: Record<string, unknown> | undefined,
    timeoutMs: number,
  ): Promise<unknown> {
    if (!this.#baseUrl || !this.#token) {
      throw new Error('Local Python runtime is not started.')
    }

    const url = `${this.#baseUrl}${endpointPath}`
    const response = await fetch(url, {
      method,
      headers: {
        [TOKEN_HEADER]: this.#token,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new Error(`Local Python runtime returned non-JSON response (HTTP ${response.status}).`)
    }

    if (!response.ok) {
      const errorMsg =
        typeof payload === 'object' &&
        payload !== null &&
        'error' in payload &&
        typeof (payload as { error?: unknown }).error === 'string'
          ? (payload as { error: string }).error
          : `HTTP ${response.status}`
      if (endpointPath === '/action') {
        return payload
      }
      throw new Error(`Local Python runtime request failed: ${errorMsg}`)
    }

    return payload
  }
}
