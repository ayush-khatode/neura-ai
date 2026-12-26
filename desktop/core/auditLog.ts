import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { redactSensitiveData } from './memoryStore'
import type { AuditCategory, AuditEntry, AuditStatus, Surface } from './types'

export const DEFAULT_MAX_AUDIT_ENTRIES = 400

const VALID_CATEGORIES: ReadonlySet<AuditCategory> = new Set([
  'plan',
  'vision',
  'workflow',
  'schedule',
  'connector',
  'voice',
  'safety',
  'system',
])

const VALID_STATUSES: ReadonlySet<AuditStatus> = new Set([
  'completed',
  'failed',
  'stopped',
  'info',
])

const VALID_SURFACES: ReadonlySet<Surface> = new Set(['browser', 'mac', 'folder'])

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g

export function scrubAuditText(text: string): string {
  if (!text) return ''
  const redacted = redactSensitiveData(text)
  EMAIL_PATTERN.lastIndex = 0
  return redacted.replace(EMAIL_PATTERN, '[REDACTED]')
}

export type AuditLogStoreOptions = {
  maxEntries?: number
}

export type AuditEntryInput = Omit<AuditEntry, 'id' | 'timestamp'> & {
  timestamp?: number
}

export type AuditListOptions = {
  limit?: number
  category?: AuditCategory
}

function createAuditId(): string {
  return `audit-${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

function normalizeMaxEntries(optionsOrMax?: number | AuditLogStoreOptions): number {
  const raw =
    typeof optionsOrMax === 'number'
      ? optionsOrMax
      : optionsOrMax?.maxEntries ?? DEFAULT_MAX_AUDIT_ENTRIES
  if (!Number.isFinite(raw) || raw < 1) {
    return DEFAULT_MAX_AUDIT_ENTRIES
  }
  return Math.floor(raw)
}

function parseEntry(raw: unknown): AuditEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>

  if (
    typeof record.id !== 'string' ||
    !record.id.trim() ||
    typeof record.timestamp !== 'number' ||
    !Number.isFinite(record.timestamp) ||
    typeof record.category !== 'string' ||
    !VALID_CATEGORIES.has(record.category as AuditCategory) ||
    typeof record.title !== 'string' ||
    typeof record.summary !== 'string' ||
    typeof record.status !== 'string' ||
    !VALID_STATUSES.has(record.status as AuditStatus)
  ) {
    return null
  }

  const entry: AuditEntry = {
    id: record.id.trim(),
    timestamp: record.timestamp,
    category: record.category as AuditCategory,
    title: scrubAuditText(record.title).trim().slice(0, 240),
    summary: scrubAuditText(record.summary).trim().slice(0, 2000),
    status: record.status as AuditStatus,
  }

  if (
    typeof record.durationMs === 'number' &&
    Number.isFinite(record.durationMs) &&
    record.durationMs >= 0
  ) {
    entry.durationMs = Math.round(record.durationMs)
  }

  if (typeof record.surface === 'string' && VALID_SURFACES.has(record.surface as Surface)) {
    entry.surface = record.surface as Surface
  }

  return entry
}

export class AuditLogStore {
  private readonly filePath: string
  private readonly maxEntries: number
  private entries: AuditEntry[] = []

  constructor(filePath: string, optionsOrMax?: number | AuditLogStoreOptions) {
    this.filePath = filePath
    this.maxEntries = normalizeMaxEntries(optionsOrMax)
    this.load()
  }

  load(): AuditEntry[] {
    this.entries = []
    if (!existsSync(this.filePath)) {
      return []
    }

    try {
      const content = readFileSync(this.filePath, 'utf8')
      const lines = content.split(/\r?\n/)
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const parsed = parseEntry(JSON.parse(trimmed))
          if (parsed) {
            this.entries.push(parsed)
          }
        } catch {
          // Ignore malformed JSONL lines so a single corrupted line never breaks the store
        }
      }

      if (this.entries.length > this.maxEntries) {
        this.entries = this.entries.slice(this.entries.length - this.maxEntries)
      }
    } catch {
      this.entries = []
    }

    return this.list()
  }

  append(input: AuditEntryInput): AuditEntry {
    if (!VALID_CATEGORIES.has(input.category)) {
      throw new Error(`Invalid audit category: ${String(input.category)}`)
    }
    if (!VALID_STATUSES.has(input.status)) {
      throw new Error(`Invalid audit status: ${String(input.status)}`)
    }

    const timestamp =
      typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
        ? input.timestamp
        : Date.now()

    const title = scrubAuditText(input.title).trim().slice(0, 240)
    const summary = scrubAuditText(input.summary).trim().slice(0, 2000)

    const entry: AuditEntry = {
      id: createAuditId(),
      timestamp,
      category: input.category,
      title: title || 'Untitled event',
      summary,
      status: input.status,
    }

    if (
      typeof input.durationMs === 'number' &&
      Number.isFinite(input.durationMs) &&
      input.durationMs >= 0
    ) {
      entry.durationMs = Math.round(input.durationMs)
    }

    if (input.surface && VALID_SURFACES.has(input.surface)) {
      entry.surface = input.surface
    }

    this.entries.push(entry)
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(this.entries.length - this.maxEntries)
    }

    this.persist()
    return { ...entry }
  }

  list(opts?: AuditListOptions): AuditEntry[] {
    // Reverse first so ties on equal timestamps remain in reverse-insertion (newest-first) order
    const ordered = this.entries
      .slice()
      .reverse()
      .sort((a, b) => b.timestamp - a.timestamp)

    const filtered = opts?.category
      ? ordered.filter((entry) => entry.category === opts.category)
      : ordered

    if (typeof opts?.limit === 'number' && Number.isFinite(opts.limit)) {
      const limit = Math.max(0, Math.floor(opts.limit))
      return filtered.slice(0, limit).map((entry) => ({ ...entry }))
    }

    return filtered.map((entry) => ({ ...entry }))
  }

  count(): number {
    return this.entries.length
  }

  exportJson(): { json: string; count: number } {
    const entries = this.list()
    return {
      json: JSON.stringify(entries, null, 2),
      count: entries.length,
    }
  }

  clear(): void {
    this.entries = []
    this.persist()
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const payload =
      this.entries.length > 0
        ? `${this.entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`
        : ''
    writeFileSync(this.filePath, payload, { encoding: 'utf8', mode: 0o600 })
    try {
      chmodSync(this.filePath, 0o600)
    } catch {
      // Ignore chmod failures on filesystems that do not support POSIX modes
    }
  }
}
