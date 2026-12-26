import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AuditLogStore } from './auditLog'

describe('AuditLogStore', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function makeTempAuditPath(filename = 'nested/audit.jsonl'): string {
    const dir = mkdtempSync(join(tmpdir(), 'neura-audit-test-'))
    tempDirs.push(dir)
    return join(dir, filename)
  }

  it('appends entries and lists them newest-first with 0o600 permissions', () => {
    const filePath = makeTempAuditPath()
    const store = new AuditLogStore(filePath)

    const first = store.append({
      category: 'plan',
      title: 'First plan',
      summary: 'Opened Brave browser',
      status: 'completed',
      durationMs: 420,
      surface: 'mac',
      timestamp: 1_000,
    })
    const second = store.append({
      category: 'vision',
      title: 'Second vision task',
      summary: 'Clicked submit button',
      status: 'completed',
      durationMs: 910,
      surface: 'browser',
      timestamp: 2_000,
    })

    const listed = store.list()
    expect(store.count()).toBe(2)
    expect(listed.map((e) => e.id)).toEqual([second.id, first.id])
    expect(listed[0].durationMs).toBe(910)
    expect(listed[0].surface).toBe('browser')

    const mode = statSync(filePath).mode & 0o777
    expect(mode).toBe(0o600)
  })

  it('persists JSONL entries across store instances and ignores corrupted lines', () => {
    const filePath = makeTempAuditPath()
    const store1 = new AuditLogStore(filePath)
    store1.append({
      category: 'workflow',
      title: 'Replay workflow',
      summary: 'Replayed 4 recorded steps',
      status: 'completed',
      timestamp: 5_000,
    })
    store1.append({
      category: 'schedule',
      title: 'Daily digest',
      summary: 'Scheduled run completed',
      status: 'info',
      timestamp: 6_000,
    })

    // Append malformed JSONL line to verify resilient loading
    appendFileSync(filePath, '{corrupted json line\n', 'utf8')

    const store2 = new AuditLogStore(filePath)
    expect(store2.count()).toBe(2)
    const entries = store2.list()
    expect(entries[0].title).toBe('Daily digest')
    expect(entries[1].title).toBe('Replay workflow')
  })

  it('filters by category and enforces limit', () => {
    const filePath = makeTempAuditPath()
    const store = new AuditLogStore(filePath)

    store.append({
      category: 'connector',
      title: 'GitHub search 1',
      summary: 'Found 3 repos',
      status: 'completed',
      timestamp: 100,
    })
    store.append({
      category: 'voice',
      title: 'Voice command',
      summary: 'Transcribed request',
      status: 'completed',
      timestamp: 200,
    })
    store.append({
      category: 'connector',
      title: 'GitHub search 2',
      summary: 'Found 5 repos',
      status: 'completed',
      timestamp: 300,
    })
    store.append({
      category: 'connector',
      title: 'GitHub search 3',
      summary: 'Found 8 repos',
      status: 'failed',
      timestamp: 400,
    })

    const connectors = store.list({ category: 'connector' })
    expect(connectors).toHaveLength(3)
    expect(connectors.map((e) => e.title)).toEqual([
      'GitHub search 3',
      'GitHub search 2',
      'GitHub search 1',
    ])

    const limited = store.list({ category: 'connector', limit: 2 })
    expect(limited).toHaveLength(2)
    expect(limited.map((e) => e.title)).toEqual(['GitHub search 3', 'GitHub search 2'])
  })

  it('rotates stored entries cleanly when exceeding maxEntries', () => {
    const filePath = makeTempAuditPath()
    const store = new AuditLogStore(filePath, { maxEntries: 3 })

    for (let i = 1; i <= 5; i++) {
      store.append({
        category: 'system',
        title: `Event ${i}`,
        summary: `Summary ${i}`,
        status: 'info',
        timestamp: i * 1_000,
      })
    }

    expect(store.count()).toBe(3)
    expect(store.list().map((e) => e.title)).toEqual(['Event 5', 'Event 4', 'Event 3'])

    const rawLines = readFileSync(filePath, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
    expect(rawLines).toHaveLength(3)

    const reloaded = new AuditLogStore(filePath, { maxEntries: 3 })
    expect(reloaded.list().map((e) => e.title)).toEqual(['Event 5', 'Event 4', 'Event 3'])
  })

  it('scrubs API keys, tokens, passwords, and emails before persisting to disk', () => {
    const filePath = makeTempAuditPath()
    const store = new AuditLogStore(filePath)

    const entry = store.append({
      category: 'safety',
      title: 'Contact alice@example.com with key AIzaSyD1234567890abcdef1234567890',
      summary:
        'Used token ghp_1234567890abcdefghij1234567890 and password=supersecretvalue and Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      status: 'info',
    })

    expect(entry.title).not.toContain('alice@example.com')
    expect(entry.title).not.toContain('AIzaSyD1234567890abcdef1234567890')
    expect(entry.summary).not.toContain('ghp_1234567890abcdefghij1234567890')
    expect(entry.summary).not.toContain('supersecretvalue')
    expect(entry.summary).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
    expect(entry.title).toContain('[REDACTED]')
    expect(entry.summary).toContain('[REDACTED]')

    const diskContent = readFileSync(filePath, 'utf8')
    expect(diskContent).not.toContain('alice@example.com')
    expect(diskContent).not.toContain('AIzaSyD1234567890')
    expect(diskContent).not.toContain('ghp_1234567890')
    expect(diskContent).not.toContain('supersecretvalue')
  })

  it('exports JSON and clears both memory and disk', () => {
    const filePath = makeTempAuditPath()
    const store = new AuditLogStore(filePath)

    store.append({
      category: 'plan',
      title: 'Exported entry',
      summary: 'Ready for inspection',
      status: 'completed',
      timestamp: 10_000,
    })

    const exported = store.exportJson()
    expect(exported.count).toBe(1)
    const parsed = JSON.parse(exported.json) as Array<{ title: string }>
    expect(parsed).toHaveLength(1)
    expect(parsed[0].title).toBe('Exported entry')

    store.clear()
    expect(store.count()).toBe(0)
    expect(store.list()).toEqual([])

    const reloaded = new AuditLogStore(filePath)
    expect(reloaded.count()).toBe(0)
  })
})
