import { randomBytes } from 'node:crypto'

export type ParsedSentryDsn = {
  dsn: string
  publicKey: string
  host: string
  projectId: string
  envelopeUrl: string
}

export type SentryContext = Record<string, unknown>

export type SentryEventPayload = {
  event_id: string
  timestamp: number
  platform: 'node'
  level: 'error' | 'warning' | 'info'
  release: string
  environment: string
  logger: string
  message?: string
  exception?: {
    values: Array<{
      type: string
      value: string
      stacktrace?: {
        frames: Array<{ filename: string; function: string }>
      }
    }>
  }
  tags?: Record<string, string>
  extra?: Record<string, unknown>
}

export type TelemetryReporter = {
  readonly enabled: boolean
  readonly dsnHost: string | null
  captureException: (error: unknown, context?: SentryContext) => Promise<boolean>
  captureMessage: (
    message: string,
    level?: 'error' | 'warning' | 'info',
    context?: SentryContext,
  ) => Promise<boolean>
}

const SENSITIVE_KEY_PATTERN =
  /api[_-]?key|token|secret|password|passwd|authorization|cookie|credential|dsn|audio|image|screenshot|transcript|base64|private[_-]?key/i

const SECRET_VALUE_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  // Google / Gemini keys
  { pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: '[REDACTED_KEY]' },
  { pattern: /\bAQ\.[0-9A-Za-z_-]{20,}\b/g, replacement: '[REDACTED_KEY]' },
  // OpenAI / Anthropic / GitHub / Slack tokens
  { pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: '[REDACTED_KEY]' },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED_TOKEN]' },
  // Convex deploy keys
  { pattern: /\b(?:dev|prod):[a-z0-9-]+\|[A-Za-z0-9+/=_-]{16,}\b/gi, replacement: '[REDACTED_CONVEX_KEY]' },
  // Bearer tokens
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  // Long hex secrets (e.g. AssemblyAI 32-hex API keys or 64-hex session tokens)
  { pattern: /\b[a-f0-9]{32,64}\b/gi, replacement: '[REDACTED_HEX_SECRET]' },
  // Data URIs (screenshots / audio)
  { pattern: /data:(?:image|audio|video)\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, replacement: '[REDACTED_MEDIA_DATA_URI]' },
  // Email addresses
  { pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
  // User home directory paths
  { pattern: /\/(?:Users|home)\/[^/\s:)"']+/g, replacement: '/Users/[REDACTED_USER]' },
]

export function scrubString(input: string): string {
  let out = input
  for (const { pattern, replacement } of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, replacement)
  }
  return out.length > 2000 ? `${out.slice(0, 2000)}…[truncated]` : out
}

export function scrubSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[REDACTED_DEPTH]'
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return scrubString(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => scrubSensitiveValue(item, depth + 1))
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        clean[key] = '[REDACTED]'
      } else {
        clean[key] = scrubSensitiveValue(entry, depth + 1)
      }
    }
    return clean
  }
  return String(value)
}

export function parseSentryDsn(raw: string | undefined | null): ParsedSentryDsn | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return null
    const publicKey = parsed.username?.trim()
    const pathParts = parsed.pathname.split('/').filter(Boolean)
    const projectId = pathParts[pathParts.length - 1]
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null
    const basePrefix = pathParts.slice(0, -1).join('/')
    const apiPrefix = basePrefix ? `/${basePrefix}` : ''
    const envelopeUrl = `https://${parsed.host}${apiPrefix}/api/${projectId}/envelope/`
    return {
      dsn: trimmed,
      publicKey,
      host: parsed.host,
      projectId,
      envelopeUrl,
    }
  } catch {
    return null
  }
}

function parseStackFrames(stack: string | undefined): Array<{ filename: string; function: string }> {
  if (!stack) return []
  return stack
    .split('\n')
    .slice(1, 20)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({
      filename: scrubString(line),
      function: 'frame',
    }))
}

export function buildSentryEvent(
  errorOrMessage: unknown,
  opts: {
    level: 'error' | 'warning' | 'info'
    release: string
    environment: string
    context?: SentryContext
  },
): SentryEventPayload {
  const eventId = randomBytes(16).toString('hex')
  const extra = opts.context
    ? (scrubSensitiveValue(opts.context) as Record<string, unknown>)
    : undefined

  const base: SentryEventPayload = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: 'node',
    level: opts.level,
    release: opts.release,
    environment: opts.environment,
    logger: 'neura.desktop',
    tags: {
      app: 'neura',
      platform: process.platform,
    },
    ...(extra && Object.keys(extra).length > 0 ? { extra } : {}),
  }

  if (errorOrMessage instanceof Error) {
    base.exception = {
      values: [
        {
          type: scrubString(errorOrMessage.name || 'Error'),
          value: scrubString(errorOrMessage.message || 'Unknown error'),
          stacktrace: {
            frames: parseStackFrames(errorOrMessage.stack),
          },
        },
      ],
    }
  } else {
    base.message = scrubString(
      typeof errorOrMessage === 'string' ? errorOrMessage : String(errorOrMessage),
    )
  }

  return base
}

export function formatSentryEnvelope(dsn: ParsedSentryDsn, event: SentryEventPayload): string {
  const envelopeHeader = JSON.stringify({
    event_id: event.event_id,
    sent_at: new Date().toISOString(),
    dsn: dsn.dsn,
  })
  const itemHeader = JSON.stringify({
    type: 'event',
    content_type: 'application/json',
  })
  const itemBody = JSON.stringify(event)
  return `${envelopeHeader}\n${itemHeader}\n${itemBody}\n`
}

export function createSentryReporter(options: {
  dsn?: string | null
  release?: string
  environment?: string
  fetchImpl?: typeof fetch
}): TelemetryReporter {
  const parsed = parseSentryDsn(options.dsn)
  const release = options.release ?? 'neura@0.1.0'
  const environment = options.environment ?? (process.env.NODE_ENV || 'development')
  const fetchFn = options.fetchImpl ?? globalThis.fetch

  if (!parsed) {
    return {
      enabled: false,
      dsnHost: null,
      async captureException() {
        return false
      },
      async captureMessage() {
        return false
      },
    }
  }

  const sendEvent = async (event: SentryEventPayload): Promise<boolean> => {
    try {
      const body = formatSentryEnvelope(parsed, event)
      const res = await fetchFn(parsed.envelopeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=neura-desktop/0.1.0`,
        },
        body,
      })
      return res.ok
    } catch {
      return false
    }
  }

  return {
    enabled: true,
    dsnHost: parsed.host,
    async captureException(error, context) {
      const event = buildSentryEvent(error, {
        level: 'error',
        release,
        environment,
        context,
      })
      return sendEvent(event)
    },
    async captureMessage(message, level = 'info', context) {
      const event = buildSentryEvent(message, {
        level,
        release,
        environment,
        context,
      })
      return sendEvent(event)
    },
  }
}
