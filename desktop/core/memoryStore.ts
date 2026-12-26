import type { MemoryCategory, MemoryItem, MemorySettings } from './types'

type NodeFsLike = {
  existsSync(path: string): boolean
  mkdirSync(path: string, options?: { recursive?: boolean }): void
  readFileSync(path: string, encoding: 'utf8'): string
  writeFileSync(path: string, data: string, encoding: 'utf8'): void
}

function getNodeFs(): NodeFsLike | null {
  const proc = (
    globalThis as unknown as {
      process?: { getBuiltinModule?: (id: string) => unknown }
    }
  ).process
  if (!proc || typeof proc.getBuiltinModule !== 'function') return null
  return (proc.getBuiltinModule('node:fs') as NodeFsLike | undefined) ?? null
}

function parentDir(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx > 0 ? normalized.slice(0, idx) : '.'
}

function createId(prefix: string): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14)
  return `${prefix}-${raw}`
}

const VALID_CATEGORIES: ReadonlySet<MemoryCategory> = new Set([
  'preference',
  'instruction',
  'workflow_tip',
  'context',
])

const DEFAULT_SETTINGS: MemorySettings = {
  localOnly: true,
  retentionDays: 90,
  autoSuggest: true,
}

const SENSITIVE_PATTERNS: ReadonlyArray<RegExp> = [
  // Google / Gemini API keys
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  // OpenAI / Stripe / generic secret keys
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
  // GitHub tokens
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  // AWS access key IDs
  /\bAKIA[0-9A-Z]{16}\b/g,
  // Slack tokens
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  // Private key blocks
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  // JWT tokens
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  // Bearer authorization tokens
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  // Explicit password / secret / API key / token assignments
  /\b(?:password|passwd|pwd|passcode|secret(?:[ _-]?key)?|api[ _-]?key|access[ _-]?token|auth[ _-]?token|refresh[ _-]?token|private[ _-]?key)\b\s*(?:is|=|:)\s*["']?[^\s"',;]{3,}["']?/gi,
  // OTP / verification code / CVV / CVC values
  /\b(?:otp|one[ -]?time[ -]?(?:code|passcode|password)|verification[ -]?code|2fa[ -]?code|cvv|cvc)\b\s*(?:is|=|:)?\s*["']?\d{3,8}["']?/gi,
  // Credit card numbers (grouped 4-4-4-4 or major card IIN lengths)
  /\b(?:\d{4}[ -]){3}\d{4}\b/g,
  /\b(?:4\d{12}(?:\d{3})?|5[1-5]\d{14}|3[47]\d{13}|6(?:011|5\d{2})\d{12})\b/g,
]

function isLuhnCardMatch(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, '')
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i])
    if (doubleNext) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

const GENERIC_CARD_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g

export function containsSensitiveData(text: string): boolean {
  if (!text) return false
  for (const pattern of SENSITIVE_PATTERNS) {
    pattern.lastIndex = 0
    if (pattern.test(text)) return true
  }
  GENERIC_CARD_CANDIDATE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = GENERIC_CARD_CANDIDATE.exec(text)) !== null) {
    const raw = match[0]
    // Require separators or non-timestamp length to avoid false-positives on unix ms timestamps
    if ((raw.includes(' ') || raw.includes('-')) && isLuhnCardMatch(raw)) {
      return true
    }
  }
  return false
}

export function redactSensitiveData(text: string): string {
  if (!text) return text
  let result = text
  for (const pattern of SENSITIVE_PATTERNS) {
    pattern.lastIndex = 0
    result = result.replace(pattern, '[REDACTED]')
  }
  GENERIC_CARD_CANDIDATE.lastIndex = 0
  result = result.replace(GENERIC_CARD_CANDIDATE, (raw) =>
    (raw.includes(' ') || raw.includes('-')) && isLuhnCardMatch(raw) ? '[REDACTED]' : raw,
  )
  return result
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'from',
  'into',
  'your',
  'have',
  'will',
  'about',
  'then',
  'when',
  'what',
  'where',
  'which',
  'there',
  'their',
  'please',
  'make',
  'help',
])

function tokenize(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
  return Array.from(new Set(words))
}

type PersistedMemoryFile = {
  items: MemoryItem[]
  settings: MemorySettings
}

export class MemoryStore {
  private items = new Map<string, MemoryItem>()
  private settings: MemorySettings = { ...DEFAULT_SETTINGS }
  private readonly filePath: string | null

  constructor(filePath: string | null = null) {
    this.filePath = filePath
    this.loadFromDisk()
  }

  private loadFromDisk(): void {
    if (!this.filePath) return
    const fs = getNodeFs()
    if (!fs || !fs.existsSync(this.filePath)) return
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedMemoryFile>
      if (Array.isArray(parsed.items)) {
        for (const item of parsed.items) {
          if (
            item &&
            typeof item.id === 'string' &&
            typeof item.title === 'string' &&
            typeof item.content === 'string' &&
            VALID_CATEGORIES.has(item.category)
          ) {
            this.items.set(item.id, { ...item })
          }
        }
      }
      if (parsed.settings && typeof parsed.settings === 'object') {
        this.settings = {
          localOnly:
            typeof parsed.settings.localOnly === 'boolean'
              ? parsed.settings.localOnly
              : DEFAULT_SETTINGS.localOnly,
          retentionDays:
            typeof parsed.settings.retentionDays === 'number' &&
            Number.isFinite(parsed.settings.retentionDays) &&
            parsed.settings.retentionDays >= 1
              ? Math.min(3650, Math.round(parsed.settings.retentionDays))
              : DEFAULT_SETTINGS.retentionDays,
          autoSuggest:
            typeof parsed.settings.autoSuggest === 'boolean'
              ? parsed.settings.autoSuggest
              : DEFAULT_SETTINGS.autoSuggest,
        }
      }
    } catch {
      // Ignore corrupt disk state and start cleanly
    }
  }

  private persist(): void {
    if (!this.filePath) return
    const fs = getNodeFs()
    if (!fs) return
    fs.mkdirSync(parentDir(this.filePath), { recursive: true })
    const payload: PersistedMemoryFile = {
      items: Array.from(this.items.values()),
      settings: { ...this.settings },
    }
    fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), 'utf8')
  }

  list(filter?: { category?: MemoryCategory; query?: string; approvedOnly?: boolean }): MemoryItem[] {
    const query = filter?.query?.trim().toLowerCase() ?? ''
    const results: MemoryItem[] = []
    for (const item of this.items.values()) {
      if (filter?.category && item.category !== filter.category) continue
      if (filter?.approvedOnly && !item.approved) continue
      if (
        query &&
        !item.title.toLowerCase().includes(query) &&
        !item.content.toLowerCase().includes(query)
      ) {
        continue
      }
      results.push({ ...item })
    }
    results.sort((a, b) => b.updatedAt - a.updatedAt)
    return results
  }

  save(input: {
    id?: string
    category: MemoryCategory
    title: string
    content: string
    approved: boolean
    source?: 'user' | 'agent'
  }): MemoryItem {
    if (!VALID_CATEGORIES.has(input.category)) {
      throw new Error(`Invalid memory category: ${String(input.category)}`)
    }
    const title = input.title.trim()
    const content = input.content.trim()
    if (!title) throw new Error('Memory title is required.')
    if (!content) throw new Error('Memory content is required.')
    if (title.length > 160) throw new Error('Memory title must be 160 characters or fewer.')
    if (content.length > 4000) throw new Error('Memory content must be 4000 characters or fewer.')

    if (containsSensitiveData(title) || containsSensitiveData(content)) {
      throw new Error(
        'Cannot save memory containing sensitive data, API keys, passwords, or payment details.',
      )
    }

    const now = Date.now()
    const existing = input.id ? this.items.get(input.id) : undefined
    const id = existing?.id ?? (input.id?.trim() || createId('mem'))
    const item: MemoryItem = {
      id,
      category: input.category,
      title,
      content,
      approved: Boolean(input.approved),
      source: input.source ?? existing?.source ?? 'user',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    this.items.set(id, item)
    this.persist()
    return { ...item }
  }

  delete(id: string): boolean {
    const removed = this.items.delete(id)
    if (removed) this.persist()
    return removed
  }

  retrieveRelevant(goal: string, limit = 5): MemoryItem[] {
    const maxItems = Math.max(0, Math.floor(limit))
    if (maxItems === 0) return []

    const approvedItems = Array.from(this.items.values()).filter((item) => item.approved)
    if (approvedItems.length === 0) return []

    const goalTokens = tokenize(goal)
    const now = Date.now()

    if (goalTokens.length === 0) {
      return approvedItems
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, maxItems)
        .map((item) => ({ ...item }))
    }

    const scored: Array<{ item: MemoryItem; score: number }> = []
    for (const item of approvedItems) {
      const titleTokens = tokenize(item.title)
      const contentTokens = tokenize(item.content)
      const categoryToken = item.category.toLowerCase()

      let overlapScore = 0
      for (const token of goalTokens) {
        const titleHit = titleTokens.some(
          (t) => t === token || (token.length >= 4 && (t.startsWith(token) || token.startsWith(t))),
        )
        const contentHit = contentTokens.some(
          (t) => t === token || (token.length >= 4 && (t.startsWith(token) || token.startsWith(t))),
        )
        if (titleHit) overlapScore += 3
        if (contentHit) overlapScore += 1.5
        if (categoryToken.includes(token)) overlapScore += 1
      }

      if (overlapScore <= 0) continue

      const ageDays = Math.max(0, (now - item.updatedAt) / 86_400_000)
      const recencyBoost = 1 / (1 + ageDays / 30)
      scored.push({ item, score: overlapScore + recencyBoost })
    }

    scored.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)
    return scored.slice(0, maxItems).map((entry) => ({ ...entry.item }))
  }

  pruneExpired(retentionDays: number, now = Date.now()): number {
    if (!Number.isFinite(retentionDays) || retentionDays < 0) return 0
    const cutoff = now - retentionDays * 86_400_000
    let pruned = 0
    for (const [id, item] of this.items.entries()) {
      if (item.updatedAt < cutoff) {
        this.items.delete(id)
        pruned++
      }
    }
    if (pruned > 0) this.persist()
    return pruned
  }

  getSettings(): MemorySettings {
    return { ...this.settings }
  }

  updateSettings(settings: MemorySettings): MemorySettings {
    const retentionDays = Number.isFinite(settings.retentionDays)
      ? Math.max(1, Math.min(3650, Math.round(settings.retentionDays)))
      : this.settings.retentionDays
    this.settings = {
      localOnly: Boolean(settings.localOnly),
      retentionDays,
      autoSuggest: Boolean(settings.autoSuggest),
    }
    this.persist()
    return { ...this.settings }
  }
}
