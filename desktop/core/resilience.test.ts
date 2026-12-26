import { describe, expect, it, vi } from 'vitest'
import { CircuitOpenError, DEFAULT_PROVIDERS, HealthMonitor, retryWithBackoff } from './resilience'

describe('retryWithBackoff', () => {
  it('succeeds after transient failures with exponential backoff', async () => {
    const attempts: number[] = []
    const fn = vi.fn(async (attempt: number) => {
      attempts.push(attempt)
      if (attempt < 3) {
        throw new Error(`Transient error #${attempt}`)
      }
      return 'recovered'
    })

    const result = await retryWithBackoff(fn, {
      maxAttempts: 4,
      baseDelayMs: 5,
      maxDelayMs: 25,
    })

    expect(result).toBe('recovered')
    expect(attempts).toEqual([1, 2, 3])
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('fast-fails without retrying when shouldRetry returns false', async () => {
    const fn = vi.fn(async () => {
      throw new Error('401 Unauthorized')
    })

    await expect(
      retryWithBackoff(fn, {
        maxAttempts: 4,
        baseDelayMs: 5,
        shouldRetry: (err) => !(err instanceof Error && err.message.includes('401')),
      }),
    ).rejects.toThrow('401 Unauthorized')

    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('cancels immediately when AbortSignal is aborted before or during backoff', async () => {
    const controller = new AbortController()
    const fn = vi.fn(async () => {
      setTimeout(() => controller.abort(new Error('Cancelled by user')), 10)
      throw new Error('Temporary timeout')
    })

    await expect(
      retryWithBackoff(fn, {
        maxAttempts: 5,
        baseDelayMs: 500,
        maxDelayMs: 2_000,
        signal: controller.signal,
      }),
    ).rejects.toThrow('Cancelled by user')

    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('HealthMonitor', () => {
  const baseSubsystems = {
    macHelperBuilt: true,
    pythonRuntime: true,
    schedulerRunning: true,
    convexConfigured: false,
    geminiConfigured: true,
    assemblyConfigured: false,
  }

  it('opens provider circuit after 3 consecutive failures and blocks requests during cooldown', async () => {
    let now = 10_000
    const monitor = new HealthMonitor({ now: () => now })

    expect(monitor.getProviders().map((p) => p.provider)).toEqual([...DEFAULT_PROVIDERS])
    expect(monitor.canRequest('gemini')).toBe(true)

    for (let i = 1; i <= 3; i++) {
      await expect(
        monitor.execute('gemini', async () => {
          now += 25
          throw new Error(`HTTP 503 failure #${i}`)
        }),
      ).rejects.toThrow(`HTTP 503 failure #${i}`)
    }

    expect(monitor.canRequest('gemini')).toBe(false)

    const gemini = monitor.getProviders().find((p) => p.provider === 'gemini')
    expect(gemini?.state).toBe('open')
    expect(gemini?.consecutiveFailures).toBe(3)
    expect(gemini?.lastError).toContain('HTTP 503 failure #3')

    await expect(
      monitor.execute('gemini', async () => 'should not run'),
    ).rejects.toBeInstanceOf(CircuitOpenError)
  })

  it('transitions to half-open after cooldown and recovers to closed on success', async () => {
    let now = 1_000
    const monitor = new HealthMonitor({
      failureThreshold: 3,
      cooldownMs: 30_000,
      now: () => now,
    })

    monitor.recordFailure('assemblyai', new Error('fail 1'))
    monitor.recordFailure('assemblyai', new Error('fail 2'))
    monitor.recordFailure('assemblyai', new Error('fail 3'))
    expect(monitor.canRequest('assemblyai')).toBe(false)

    // Still inside cooldown
    now += 29_999
    expect(monitor.canRequest('assemblyai')).toBe(false)

    // Cooldown elapsed -> half-open probe allowed
    now += 1
    expect(monitor.canRequest('assemblyai')).toBe(true)
    const halfOpenProvider = monitor.getProviders().find((p) => p.provider === 'assemblyai')
    expect(halfOpenProvider?.state).toBe('half-open')

    // Successful execution closes the circuit and records latency
    const value = await monitor.execute('assemblyai', async () => {
      now += 140
      return 'ok'
    })
    expect(value).toBe('ok')

    const recovered = monitor.getProviders().find((p) => p.provider === 'assemblyai')
    expect(recovered?.state).toBe('closed')
    expect(recovered?.consecutiveFailures).toBe(0)
    expect(recovered?.lastLatencyMs).toBe(140)
    expect(recovered?.lastError).toBeUndefined()
  })

  it('builds healthy vs degraded system snapshots with uptime and audit count', () => {
    let now = 50_000
    const monitor = new HealthMonitor({ now: () => now })

    now += 4_500
    const healthy = monitor.buildSnapshot({
      hideFromScreenShare: true,
      subsystems: baseSubsystems,
      auditCount: 12,
    })

    expect(healthy.status).toBe('healthy')
    expect(healthy.uptimeMs).toBe(4_500)
    expect(healthy.hideFromScreenShare).toBe(true)
    expect(healthy.auditCount).toBe(12)
    expect(healthy.timestamp).toBe(54_500)

    monitor.recordFailure('ollama', new Error('connection refused'))
    monitor.recordFailure('ollama', new Error('connection refused'))
    monitor.recordFailure('ollama', new Error('connection refused'))

    const degraded = monitor.buildSnapshot({
      hideFromScreenShare: false,
      subsystems: baseSubsystems,
      auditCount: 15,
    })

    expect(degraded.status).toBe('degraded')
    expect(degraded.hideFromScreenShare).toBe(false)
    expect(degraded.auditCount).toBe(15)
    expect(degraded.providers.find((p) => p.provider === 'ollama')?.state).toBe('open')
  })
})
