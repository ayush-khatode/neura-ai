import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { containsSensitiveData, redactSensitiveData } from './memoryStore'
import type { WorkflowSchedule, WorkflowScheduleMode } from './types'

export const MAX_SCHEDULES = 50
export const DEFAULT_INTERVAL_MINUTES = 60
export const MIN_INTERVAL_MINUTES = 1
export const MAX_INTERVAL_MINUTES = 1440
export const DEFAULT_TICK_MS = 15_000
export const DAILY_TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/

const MAX_VARIABLES = 30
const MAX_VARIABLE_VALUE_LENGTH = 1000
const VARIABLE_KEY_REGEX = /^[a-zA-Z0-9_.-]{1,64}$/
const SCHEDULE_ID_REGEX = /^[a-zA-Z0-9_-]{1,80}$/

export type WorkflowScheduleInput = {
  id?: string
  workflowId: string
  workflowName: string
  mode: WorkflowScheduleMode
  intervalMinutes?: number
  dailyTime?: string
  variables?: Record<string, string>
  enabled?: boolean
}

export type ScheduleTriggerResult = {
  ok: boolean
  summary: string
}

export type WorkflowSchedulerOptions = {
  onTrigger?: (schedule: WorkflowSchedule) => Promise<ScheduleTriggerResult>
  tickMs?: number
}

export const workflowScheduleInputSchema = z.object({
  id: z.string().trim().regex(SCHEDULE_ID_REGEX, 'Schedule ID contains invalid characters.').optional(),
  workflowId: z.string().trim().min(1, 'workflowId is required.').max(80),
  workflowName: z.string().trim().min(1, 'workflowName is required.').max(160),
  mode: z.enum(['interval', 'daily']),
  intervalMinutes: z.number().finite().optional(),
  dailyTime: z.string().trim().optional(),
  variables: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean().optional(),
})

export const workflowScheduleSchema = z.object({
  id: z.string().trim().regex(SCHEDULE_ID_REGEX),
  workflowId: z.string().trim().min(1).max(80),
  workflowName: z.string().trim().min(1).max(160),
  mode: z.enum(['interval', 'daily']),
  intervalMinutes: z.number().finite().min(MIN_INTERVAL_MINUTES).max(MAX_INTERVAL_MINUTES).optional(),
  dailyTime: z.string().regex(DAILY_TIME_REGEX).optional(),
  variables: z.record(z.string(), z.string()),
  enabled: z.boolean(),
  nextRunAt: z.number().finite(),
  lastRunAt: z.number().finite().optional(),
  lastStatus: z.enum(['completed', 'failed', 'paused']).optional(),
  lastSummary: z.string().max(500).optional(),
})

type PersistedScheduleFile = {
  version: 1
  schedules: WorkflowSchedule[]
}

function createScheduleId(): string {
  const raw = randomUUID().replace(/-/g, '').slice(0, 12)
  return `sched-${raw}`
}

function clampIntervalMinutes(minutes?: number): number {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) {
    return DEFAULT_INTERVAL_MINUTES
  }
  return Math.max(MIN_INTERVAL_MINUTES, Math.min(MAX_INTERVAL_MINUTES, Math.round(minutes)))
}

function parseDailyTime(raw?: string): { hours: number; minutes: number; normalized: string } {
  if (typeof raw !== 'string') {
    throw new Error('Daily schedule requires dailyTime in "HH:MM" 24-hour format.')
  }
  const trimmed = raw.trim()
  const match = DAILY_TIME_REGEX.exec(trimmed)
  if (!match) {
    throw new Error(`Invalid dailyTime "${raw}". Expected "HH:MM" between 00:00 and 23:59.`)
  }
  return {
    hours: Number.parseInt(match[1], 10),
    minutes: Number.parseInt(match[2], 10),
    normalized: trimmed,
  }
}

function validateVariables(variables: Record<string, string>): Record<string, string> {
  const entries = Object.entries(variables)
  if (entries.length > MAX_VARIABLES) {
    throw new Error(`Schedule cannot define more than ${MAX_VARIABLES} variables.`)
  }
  const clean: Record<string, string> = {}
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim()
    if (!VARIABLE_KEY_REGEX.test(key)) {
      throw new Error(`Invalid schedule variable key "${rawKey}".`)
    }
    if (typeof rawValue !== 'string' || rawValue.length > MAX_VARIABLE_VALUE_LENGTH) {
      throw new Error(
        `Schedule variable "${key}" must be a string of at most ${MAX_VARIABLE_VALUE_LENGTH} characters.`,
      )
    }
    const normalizedKey = key.replace(/([a-z])([A-Z])/g, '$1_$2')
    if (
      containsSensitiveData(rawValue) ||
      containsSensitiveData(`${key}=${rawValue}`) ||
      containsSensitiveData(`${normalizedKey}=${rawValue}`)
    ) {
      throw new Error(
        `Schedule variable "${key}" rejected: contains sensitive credentials, API keys, or secret data.`,
      )
    }
    clean[key] = rawValue
  }
  return clean
}

function cloneSchedule(schedule: WorkflowSchedule): WorkflowSchedule {
  return {
    ...schedule,
    variables: { ...schedule.variables },
  }
}

function sanitizeSummary(summary: string): string {
  const cleaned = redactSensitiveData(summary).trim()
  return cleaned.slice(0, 500)
}

export function computeNextRunAt(
  schedule: { mode: WorkflowScheduleMode; intervalMinutes?: number; dailyTime?: string },
  nowMs = Date.now(),
): number {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new Error('nowMs must be a finite timestamp.')
  }

  if (schedule.mode === 'interval') {
    const clamped = clampIntervalMinutes(schedule.intervalMinutes)
    return nowMs + clamped * 60_000
  }

  if (schedule.mode === 'daily') {
    const { hours, minutes } = parseDailyTime(schedule.dailyTime)
    const base = new Date(nowMs)
    const todayTarget = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate(),
      hours,
      minutes,
      0,
      0,
    )
    if (todayTarget.getTime() > nowMs) {
      return todayTarget.getTime()
    }
    const tomorrowTarget = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + 1,
      hours,
      minutes,
      0,
      0,
    )
    return tomorrowTarget.getTime()
  }

  throw new Error(`Unsupported schedule mode: ${String(schedule.mode)}`)
}

export class WorkflowScheduler {
  private readonly filePath: string
  private readonly onTrigger?: (schedule: WorkflowSchedule) => Promise<ScheduleTriggerResult>
  private readonly tickMs: number
  private readonly schedules = new Map<string, WorkflowSchedule>()
  private readonly runningIds = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private paused = false

  constructor(filePath: string, options?: WorkflowSchedulerOptions) {
    this.filePath = filePath
    this.onTrigger = options?.onTrigger
    const rawTick = options?.tickMs
    this.tickMs =
      typeof rawTick === 'number' && Number.isFinite(rawTick) && rawTick >= 10
        ? Math.round(rawTick)
        : DEFAULT_TICK_MS
    this.load()
  }

  load(): WorkflowSchedule[] {
    this.schedules.clear()
    if (!existsSync(this.filePath)) {
      return []
    }
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      const rawList = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as PersistedScheduleFile).schedules)
          ? (parsed as PersistedScheduleFile).schedules
          : []

      for (const entry of rawList) {
        if (this.schedules.size >= MAX_SCHEDULES) break
        const validated = workflowScheduleSchema.safeParse(entry)
        if (!validated.success) continue
        const item = validated.data
        if (item.mode === 'daily' && !item.dailyTime) continue
        if (containsSensitiveData(item.workflowName)) continue
        try {
          const cleanVars = validateVariables(item.variables)
          const normalized: WorkflowSchedule = {
            ...item,
            intervalMinutes:
              item.mode === 'interval' ? clampIntervalMinutes(item.intervalMinutes) : undefined,
            dailyTime: item.mode === 'daily' ? item.dailyTime : undefined,
            variables: cleanVars,
          }
          this.schedules.set(normalized.id, normalized)
        } catch {
          // Skip entries containing sensitive or invalid variable payloads
        }
      }
    } catch {
      // Ignore corrupt schedule files and start cleanly
    }
    return this.list()
  }

  list(): WorkflowSchedule[] {
    return Array.from(this.schedules.values())
      .sort((a, b) => a.nextRunAt - b.nextRunAt || a.id.localeCompare(b.id))
      .map(cloneSchedule)
  }

  get(id: string): WorkflowSchedule | undefined {
    const found = this.schedules.get(id)
    return found ? cloneSchedule(found) : undefined
  }

  save(input: WorkflowScheduleInput, nowMs = Date.now()): WorkflowSchedule {
    const parsed = workflowScheduleInputSchema.parse(input)

    if (containsSensitiveData(parsed.workflowName)) {
      throw new Error('Schedule workflowName rejected: contains sensitive data.')
    }
    const cleanVariables = validateVariables(parsed.variables)

    const existing = parsed.id ? this.schedules.get(parsed.id) : undefined
    if (!existing && this.schedules.size >= MAX_SCHEDULES) {
      throw new Error(`Cannot save schedule: maximum limit of ${MAX_SCHEDULES} schedules reached.`)
    }

    const mode = parsed.mode
    let intervalMinutes: number | undefined
    let dailyTime: string | undefined

    if (mode === 'interval') {
      intervalMinutes = clampIntervalMinutes(parsed.intervalMinutes)
    } else {
      dailyTime = parseDailyTime(parsed.dailyTime).normalized
    }

    const nextRunAt = computeNextRunAt({ mode, intervalMinutes, dailyTime }, nowMs)
    const id = existing?.id ?? parsed.id ?? createScheduleId()
    const enabled = parsed.enabled ?? existing?.enabled ?? true

    const saved: WorkflowSchedule = {
      id,
      workflowId: parsed.workflowId,
      workflowName: parsed.workflowName,
      mode,
      ...(mode === 'interval' ? { intervalMinutes } : { dailyTime }),
      variables: cleanVariables,
      enabled,
      nextRunAt,
      ...(existing?.lastRunAt !== undefined ? { lastRunAt: existing.lastRunAt } : {}),
      ...(existing?.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
      ...(existing?.lastSummary !== undefined ? { lastSummary: existing.lastSummary } : {}),
    }

    if (enabled) {
      this.paused = false
    }

    this.schedules.set(id, saved)
    this.persist()
    return cloneSchedule(saved)
  }

  toggle(id: string, enabled: boolean, nowMs = Date.now()): WorkflowSchedule {
    const existing = this.schedules.get(id)
    if (!existing) {
      throw new Error(`Schedule "${id}" not found.`)
    }
    const nextEnabled = Boolean(enabled)
    const updated: WorkflowSchedule = {
      ...cloneSchedule(existing),
      enabled: nextEnabled,
      nextRunAt: nextEnabled ? computeNextRunAt(existing, nowMs) : existing.nextRunAt,
    }
    if (nextEnabled) {
      this.paused = false
    }
    this.schedules.set(id, updated)
    this.persist()
    return cloneSchedule(updated)
  }

  delete(id: string): boolean {
    const removed = this.schedules.delete(id)
    if (removed) {
      this.persist()
    }
    return removed
  }

  pauseAll(reason = 'Paused by emergency stop'): number {
    this.paused = true
    const summary = sanitizeSummary(reason || 'Paused by emergency stop')
    let pausedCount = 0
    for (const schedule of this.schedules.values()) {
      if (schedule.enabled) {
        schedule.enabled = false
        schedule.lastStatus = 'paused'
        schedule.lastSummary = summary
        pausedCount++
      }
    }
    if (pausedCount > 0) {
      this.persist()
    }
    return pausedCount
  }

  isPaused(): boolean {
    return this.paused
  }

  isRunning(): boolean {
    return this.timer !== null
  }

  async tick(nowMs = Date.now()): Promise<WorkflowSchedule[]> {
    if (this.paused) {
      return []
    }
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      throw new Error('nowMs must be a finite timestamp.')
    }

    const due = Array.from(this.schedules.values()).filter(
      (schedule) =>
        schedule.enabled && schedule.nextRunAt <= nowMs && !this.runningIds.has(schedule.id),
    )

    if (due.length === 0) {
      return []
    }

    for (const schedule of due) {
      this.runningIds.add(schedule.id)
    }

    const executed: WorkflowSchedule[] = []

    await Promise.all(
      due.map(async (schedule) => {
        const snapshot = cloneSchedule(schedule)
        try {
          let result: ScheduleTriggerResult
          try {
            result = this.onTrigger
              ? await this.onTrigger(snapshot)
              : { ok: true, summary: 'Scheduled workflow triggered.' }
          } catch (err) {
            result = {
              ok: false,
              summary: err instanceof Error ? err.message : String(err),
            }
          }

          const current = this.schedules.get(schedule.id)
          if (!current) return

          current.lastRunAt = nowMs
          current.nextRunAt = computeNextRunAt(current, nowMs)
          if (!this.paused) {
            current.lastStatus = result.ok ? 'completed' : 'failed'
            current.lastSummary = sanitizeSummary(
              result.summary || (result.ok ? 'Completed.' : 'Failed.'),
            )
          }
          this.persist()
          executed.push(cloneSchedule(current))
        } finally {
          this.runningIds.delete(schedule.id)
        }
      }),
    )

    return executed
  }

  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => {
      void this.tick()
    }, this.tickMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
  }

  private persist(): void {
    const dir = dirname(this.filePath)
    mkdirSync(dir, { recursive: true })
    const payload: PersistedScheduleFile = {
      version: 1,
      schedules: this.list(),
    }
    const serialized = JSON.stringify(payload, null, 2)
    const tmpPath = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 })
      try {
        chmodSync(tmpPath, 0o600)
      } catch {
        // Ignore chmod errors on filesystems without POSIX permissions
      }
      renameSync(tmpPath, this.filePath)
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // Best-effort cleanup
      }
      throw err
    }
  }
}
