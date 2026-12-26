import { redactSensitiveData } from './memoryStore'
import type { CircuitState, ProviderHealth, SystemHealthSnapshot } from './types'

export const DEFAULT_PROVIDERS = ['gemini', 'assemblyai', 'convex', 'ollama'] as const
export const DEFAULT_FAILURE_THRESHOLD = 3
export const DEFAULT_COOLDOWN_MS = 30_000

export type RetryOptions = {
  maxAttempts?: number
  baseDelayMs?: number
  maxDelayMs?: number
  shouldRetry?: (err: unknown) => boolean
  signal?: AbortSignal
}

export class CircuitOpenError extends Error {
  readonly provider: string

  constructor(provider: string) {
    super(`Circuit breaker is open for provider "${provider}".`)
    this.name = 'CircuitOpenError'
    this.provider = provider
  }
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason
  }
  const err = new Error(typeof reason === 'string' && reason ? reason : 'Operation aborted.')
  err.name = 'AbortError'
  return err
}

function sleepWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal.reason))
  }
  if (delayMs <= 0) {
    return Promise.resolve()
  }

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(createAbortError(signal?.reason))
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function retryWithBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  opts?: RetryOptions,
): Promise<T> {
  const maxAttempts = Math.max(1, Math.floor(opts?.maxAttempts ?? 3))
  const baseDelayMs = Math.max(0, opts?.baseDelayMs ?? 200)
  const maxDelayMs = Math.max(baseDelayMs, opts?.maxDelayMs ?? 5_000)
  const shouldRetry = opts?.shouldRetry ?? (() => true)
  const signal = opts?.signal

  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw createAbortError(signal.reason)
    }

    try {
      return await fn(attempt)
    } catch (err) {
      lastError = err

      if (signal?.aborted) {
        throw createAbortError(signal.reason)
      }

      if (attempt >= maxAttempts || !shouldRetry(err)) {
        throw err
      }

      const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1))
      // Equal jitter: bounded within [50%, 100%] of exponentialDelay and never above maxDelayMs
      const jitteredDelay = Math.min(
        maxDelayMs,
        Math.round(exponentialDelay * (0.5 + Math.random() * 0.5)),
      )

      await sleepWithAbort(jitteredDelay, signal)
    }
  }

  throw lastError
}

type ProviderCircuitRecord = {
  provider: string
  state: CircuitState
  consecutiveFailures: number
  lastLatencyMs: number | null
  lastSuccessAt?: number
  lastFailureAt?: number
  lastError?: string
  openedAt?: number
}

export type HealthMonitorOptions = {
  providers?: ReadonlyArray<string>
  failureThreshold?: number
  cooldownMs?: number
  now?: () => number
}

function formatError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message || error.name
      : typeof error === 'string'
        ? error
        : String(error)
  return redactSensitiveData(raw).trim().slice(0, 300)
}

export class HealthMonitor {
  private readonly failureThreshold: number
  private readonly cooldownMs: number
  private readonly now: () => number
  private readonly startedAt: number
  private readonly records = new Map<string, ProviderCircuitRecord>()

  constructor(opts?: HealthMonitorOptions) {
    this.failureThreshold =
      typeof opts?.failureThreshold === 'number' &&
      Number.isFinite(opts.failureThreshold) &&
      opts.failureThreshold >= 1
        ? Math.floor(opts.failureThreshold)
        : DEFAULT_FAILURE_THRESHOLD
    this.cooldownMs =
      typeof opts?.cooldownMs === 'number' &&
      Number.isFinite(opts.cooldownMs) &&
      opts.cooldownMs >= 0
        ? Math.floor(opts.cooldownMs)
        : DEFAULT_COOLDOWN_MS
    this.now = opts?.now ?? (() => Date.now())
    this.startedAt = this.now()

    const initialProviders = opts?.providers ?? DEFAULT_PROVIDERS
    for (const provider of initialProviders) {
      this.ensureRecord(provider)
    }
  }

  private ensureRecord(provider: string): ProviderCircuitRecord {
    const existing = this.records.get(provider)
    if (existing) return existing
    const created: ProviderCircuitRecord = {
      provider,
      state: 'closed',
      consecutiveFailures: 0,
      lastLatencyMs: null,
    }
    this.records.set(provider, created)
    return created
  }

  private refreshState(record: ProviderCircuitRecord): void {
    if (record.state === 'open' && typeof record.openedAt === 'number') {
      if (this.now() - record.openedAt >= this.cooldownMs) {
        record.state = 'half-open'
      }
    }
  }

  canRequest(provider: string): boolean {
    const record = this.ensureRecord(provider)
    this.refreshState(record)
    return record.state !== 'open'
  }

  recordSuccess(provider: string, latencyMs: number): void {
    const record = this.ensureRecord(provider)
    record.state = 'closed'
    record.consecutiveFailures = 0
    record.openedAt = undefined
    record.lastError = undefined
    record.lastLatencyMs =
      typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0
        ? Math.round(latencyMs)
        : 0
    record.lastSuccessAt = this.now()
  }

  recordFailure(provider: string, error: unknown): void {
    const record = this.ensureRecord(provider)
    this.refreshState(record)

    const now = this.now()
    record.consecutiveFailures += 1
    record.lastFailureAt = now
    record.lastError = formatError(error)

    if (record.state === 'half-open' || record.consecutiveFailures >= this.failureThreshold) {
      record.state = 'open'
      record.openedAt = now
    }
  }

  async execute<T>(provider: string, fn: () => Promise<T>): Promise<T> {
    if (!this.canRequest(provider)) {
      throw new CircuitOpenError(provider)
    }

    const start = this.now()
    try {
      const result = await fn()
      this.recordSuccess(provider, Math.max(0, this.now() - start))
      return result
    } catch (err) {
      this.recordFailure(provider, err)
      throw err
    }
  }

  getProviders(): ProviderHealth[] {
    const result: ProviderHealth[] = []
    for (const record of this.records.values()) {
      this.refreshState(record)
      const health: ProviderHealth = {
        provider: record.provider,
        state: record.state,
        consecutiveFailures: record.consecutiveFailures,
        lastLatencyMs: record.lastLatencyMs,
      }
      if (typeof record.lastSuccessAt === 'number') {
        health.lastSuccessAt = record.lastSuccessAt
      }
      if (typeof record.lastFailureAt === 'number') {
        health.lastFailureAt = record.lastFailureAt
      }
      if (record.lastError) {
        health.lastError = record.lastError
      }
      result.push(health)
    }
    return result
  }

  buildSnapshot(opts: {
    hideFromScreenShare: boolean
    subsystems: SystemHealthSnapshot['subsystems']
    auditCount: number
  }): SystemHealthSnapshot {
    const providers = this.getProviders()
    const now = this.now()
    const isDegraded = providers.some((p) => p.state === 'open' || p.state === 'half-open')

    return {
      status: isDegraded ? 'degraded' : 'healthy',
      uptimeMs: Math.max(0, now - this.startedAt),
      hideFromScreenShare: Boolean(opts.hideFromScreenShare),
      providers,
      subsystems: { ...opts.subsystems },
      auditCount: Math.max(0, Math.floor(opts.auditCount)),
      timestamp: now,
    }
  }
}
