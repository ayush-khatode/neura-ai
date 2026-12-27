import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeNextRunAt, MAX_SCHEDULES, WorkflowScheduler } from './scheduler'

describe('WorkflowScheduler & computeNextRunAt', () => {
  let tempDir: string
  let storePath: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'neura-scheduler-'))
    storePath = join(tempDir, 'schedules.json')
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('computes interval nextRunAt with default 60m and clamps to 1..1440 minutes', () => {
    const baseMs = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()

    expect(computeNextRunAt({ mode: 'interval' }, baseMs)).toBe(baseMs + 60 * 60_000)
    expect(computeNextRunAt({ mode: 'interval', intervalMinutes: 15 }, baseMs)).toBe(
      baseMs + 15 * 60_000,
    )
    expect(computeNextRunAt({ mode: 'interval', intervalMinutes: 0 }, baseMs)).toBe(
      baseMs + 1 * 60_000,
    )
    expect(computeNextRunAt({ mode: 'interval', intervalMinutes: -30 }, baseMs)).toBe(
      baseMs + 1 * 60_000,
    )
    expect(computeNextRunAt({ mode: 'interval', intervalMinutes: 5000 }, baseMs)).toBe(
      baseMs + 1440 * 60_000,
    )
  })

  it('computes daily HH:MM nextRunAt for before, at, and after target local time, and rejects invalid times', () => {
    const beforeTarget = new Date(2026, 5, 15, 8, 30, 0, 0).getTime()
    const exactTarget = new Date(2026, 5, 15, 9, 15, 0, 0).getTime()
    const afterTarget = new Date(2026, 5, 15, 14, 0, 0, 0).getTime()

    const todayExpected = new Date(2026, 5, 15, 9, 15, 0, 0).getTime()
    const tomorrowExpected = new Date(2026, 5, 16, 9, 15, 0, 0).getTime()

    expect(computeNextRunAt({ mode: 'daily', dailyTime: '09:15' }, beforeTarget)).toBe(
      todayExpected,
    )
    expect(computeNextRunAt({ mode: 'daily', dailyTime: '09:15' }, exactTarget)).toBe(
      tomorrowExpected,
    )
    expect(computeNextRunAt({ mode: 'daily', dailyTime: '09:15' }, afterTarget)).toBe(
      tomorrowExpected,
    )

    expect(() => computeNextRunAt({ mode: 'daily', dailyTime: '24:00' }, beforeTarget)).toThrow()
    expect(() => computeNextRunAt({ mode: 'daily', dailyTime: '09:60' }, beforeTarget)).toThrow()
    expect(() => computeNextRunAt({ mode: 'daily', dailyTime: '9:15' }, beforeTarget)).toThrow()
    expect(() => computeNextRunAt({ mode: 'daily', dailyTime: 'invalid' }, beforeTarget)).toThrow()
    expect(() => computeNextRunAt({ mode: 'daily' }, beforeTarget)).toThrow()
  })

  it('persists schedules atomically with 0o600 permissions across save, reload, toggle, and delete', () => {
    const t0 = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()
    const first = new WorkflowScheduler(storePath)

    const created = first.save(
      {
        workflowId: 'tpl-standup-brief',
        workflowName: 'Daily Engineering Standup Brief',
        mode: 'daily',
        dailyTime: '11:30',
        variables: { team: 'Core Platform' },
        enabled: true,
      },
      t0,
    )

    expect(created.id).toMatch(/^sched-/)
    expect(created.enabled).toBe(true)
    expect(created.nextRunAt).toBe(new Date(2026, 5, 15, 11, 30, 0, 0).getTime())

    if (process.platform !== 'win32') {
      const mode = statSync(storePath).mode & 0o777
      expect(mode).toBe(0o600)
    }

    // Reload in a brand-new scheduler instance
    const reloaded = new WorkflowScheduler(storePath)
    expect(reloaded.list()).toHaveLength(1)
    expect(reloaded.list()[0].workflowName).toBe('Daily Engineering Standup Brief')
    expect(reloaded.list()[0].variables).toEqual({ team: 'Core Platform' })

    // Toggle off and verify persistence
    const disabled = reloaded.toggle(created.id, false, t0 + 5_000)
    expect(disabled.enabled).toBe(false)

    const reloadedAfterToggle = new WorkflowScheduler(storePath)
    expect(reloadedAfterToggle.list()[0].enabled).toBe(false)

    // Delete and verify persistence
    expect(reloadedAfterToggle.delete(created.id)).toBe(true)
    expect(reloadedAfterToggle.delete(created.id)).toBe(false)

    const reloadedAfterDelete = new WorkflowScheduler(storePath)
    expect(reloadedAfterDelete.list()).toHaveLength(0)
  })

  it('fires due schedules on tick, updates status/summary, advances nextRunAt, and prevents overlapping runs', async () => {
    let resolveRun!: (value: { ok: boolean; summary: string }) => void
    const triggerSpy = vi.fn(
      () =>
        new Promise<{ ok: boolean; summary: string }>((resolve) => {
          resolveRun = resolve
        }),
    )

    const scheduler = new WorkflowScheduler(storePath, { onTrigger: triggerSpy })
    const t0 = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()

    const saved = scheduler.save(
      {
        workflowId: 'wf-sync',
        workflowName: 'Hourly Inbox Digest',
        mode: 'interval',
        intervalMinutes: 30,
        variables: { folder: 'Inbox' },
        enabled: true,
      },
      t0,
    )

    // Before due time: nothing fires
    const early = await scheduler.tick(t0 + 10 * 60_000)
    expect(early).toEqual([])
    expect(triggerSpy).not.toHaveBeenCalled()

    // At due time: trigger two overlapping ticks concurrently
    const dueMs = saved.nextRunAt
    const tick1 = scheduler.tick(dueMs)
    const tick2 = scheduler.tick(dueMs + 1_000)

    expect(triggerSpy).toHaveBeenCalledTimes(1)

    resolveRun({ ok: true, summary: 'Digest sent for Inbox (12 items).' })
    const [res1, res2] = await Promise.all([tick1, tick2])

    expect(res1).toHaveLength(1)
    expect(res2).toHaveLength(0)
    expect(triggerSpy).toHaveBeenCalledTimes(1)

    const updated = scheduler.get(saved.id)
    expect(updated?.lastRunAt).toBe(dueMs)
    expect(updated?.lastStatus).toBe('completed')
    expect(updated?.lastSummary).toBe('Digest sent for Inbox (12 items).')
    expect(updated?.nextRunAt).toBe(dueMs + 30 * 60_000)

    // Reload from disk to confirm run state persisted
    const persisted = new WorkflowScheduler(storePath).get(saved.id)
    expect(persisted?.lastStatus).toBe('completed')
    expect(persisted?.nextRunAt).toBe(dueMs + 30 * 60_000)
  })

  it('records failed status safely when onTrigger returns ok:false or throws', async () => {
    const onTrigger = vi
      .fn()
      .mockRejectedValueOnce(new Error('Target window unavailable'))
      .mockResolvedValueOnce({ ok: false, summary: 'Verification step failed' })

    const scheduler = new WorkflowScheduler(storePath, { onTrigger })
    const t0 = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()
    const sched = scheduler.save(
      {
        workflowId: 'wf-check',
        workflowName: 'Status Check',
        mode: 'interval',
        intervalMinutes: 10,
        variables: {},
        enabled: true,
      },
      t0,
    )

    const firstDue = sched.nextRunAt
    await scheduler.tick(firstDue)
    expect(scheduler.get(sched.id)?.lastStatus).toBe('failed')
    expect(scheduler.get(sched.id)?.lastSummary).toBe('Target window unavailable')

    const secondDue = scheduler.get(sched.id)!.nextRunAt
    await scheduler.tick(secondDue)
    expect(scheduler.get(sched.id)?.lastStatus).toBe('failed')
    expect(scheduler.get(sched.id)?.lastSummary).toBe('Verification step failed')
  })

  it('prevents future ticks from firing after pauseAll (Emergency Stop safety)', async () => {
    const onTrigger = vi.fn(async () => ({ ok: true, summary: 'Ran' }))
    const scheduler = new WorkflowScheduler(storePath, { onTrigger })
    const t0 = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()

    const s1 = scheduler.save(
      {
        workflowId: 'wf-1',
        workflowName: 'Morning Briefing',
        mode: 'interval',
        intervalMinutes: 5,
        variables: {},
        enabled: true,
      },
      t0,
    )

    const pausedCount = scheduler.pauseAll('Emergency Stop hotkey pressed')
    expect(pausedCount).toBe(1)
    expect(scheduler.isPaused()).toBe(true)

    const pausedState = scheduler.get(s1.id)
    expect(pausedState?.enabled).toBe(false)
    expect(pausedState?.lastStatus).toBe('paused')
    expect(pausedState?.lastSummary).toBe('Emergency Stop hotkey pressed')

    // Future tick must not fire
    const ran = await scheduler.tick(s1.nextRunAt + 60_000)
    expect(ran).toEqual([])
    expect(onTrigger).not.toHaveBeenCalled()

    // Persisted pause also prevents firing after reload
    const reloaded = new WorkflowScheduler(storePath, { onTrigger })
    const ranAfterReload = await reloaded.tick(s1.nextRunAt + 120_000)
    expect(ranAfterReload).toEqual([])
    expect(onTrigger).not.toHaveBeenCalled()
  })

  it('blocks sensitive API keys, tokens, passwords, and secrets in schedule variables', () => {
    const scheduler = new WorkflowScheduler(storePath)

    expect(() =>
      scheduler.save({
        workflowId: 'wf-sec',
        workflowName: 'Leak Attempt 1',
        mode: 'interval',
        intervalMinutes: 15,
        variables: { query: 'AIzaSyD-0000000000fakekey1234567890' },
        enabled: true,
      }),
    ).toThrow(/sensitive/i)

    expect(() =>
      scheduler.save({
        workflowId: 'wf-sec',
        workflowName: 'Leak Attempt 2',
        mode: 'interval',
        intervalMinutes: 15,
        variables: { token: 'sk-proj-1234567890abcdef123456' },
        enabled: true,
      }),
    ).toThrow(/sensitive/i)

    expect(() =>
      scheduler.save({
        workflowId: 'wf-sec',
        workflowName: 'Leak Attempt 3',
        mode: 'interval',
        intervalMinutes: 15,
        variables: { password: 'MySuperSecretPassword1!' },
        enabled: true,
      }),
    ).toThrow(/sensitive/i)

    expect(() =>
      scheduler.save({
        workflowId: 'wf-sec',
        workflowName: 'Leak Attempt 4',
        mode: 'interval',
        intervalMinutes: 15,
        variables: { apiKey: 'plain-secret-value-99' },
        enabled: true,
      }),
    ).toThrow(/sensitive/i)

    expect(scheduler.list()).toHaveLength(0)
  })

  it('enforces the max 50 schedules cap and supports start/stop lifecycle', () => {
    const scheduler = new WorkflowScheduler(storePath, { tickMs: 15_000 })
    const t0 = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()

    for (let i = 0; i < MAX_SCHEDULES; i++) {
      scheduler.save(
        {
          id: `sched-${i}`,
          workflowId: `wf-${i}`,
          workflowName: `Workflow ${i}`,
          mode: 'interval',
          intervalMinutes: 60,
          variables: { idx: String(i) },
          enabled: false,
        },
        t0,
      )
    }

    expect(scheduler.list()).toHaveLength(MAX_SCHEDULES)

    // Updating an existing schedule succeeds even at capacity
    const updated = scheduler.save(
      {
        id: 'sched-0',
        workflowId: 'wf-0',
        workflowName: 'Workflow 0 Updated',
        mode: 'interval',
        intervalMinutes: 30,
        variables: { idx: '0' },
        enabled: false,
      },
      t0,
    )
    expect(updated.workflowName).toBe('Workflow 0 Updated')

    // Adding a 51st distinct schedule throws
    expect(() =>
      scheduler.save(
        {
          workflowId: 'wf-overflow',
          workflowName: 'Overflow Schedule',
          mode: 'interval',
          intervalMinutes: 60,
          variables: {},
          enabled: false,
        },
        t0,
      ),
    ).toThrow(/maximum limit/i)

    // start() / stop() lifecycle
    expect(scheduler.isRunning()).toBe(false)
    scheduler.start()
    expect(scheduler.isRunning()).toBe(true)
    scheduler.start() // idempotent
    expect(scheduler.isRunning()).toBe(true)
    scheduler.stop()
    expect(scheduler.isRunning()).toBe(false)
  })
})
