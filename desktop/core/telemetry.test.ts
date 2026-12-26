import { describe, expect, it, vi } from 'vitest'
import {
  createSentryReporter,
  parseSentryDsn,
  scrubSensitiveValue,
  scrubString,
} from './telemetry'

describe('Sentry opt-in telemetry & sensitive data scrubbing', () => {
  it('stays completely disabled with zero network calls when SENTRY_DSN is absent', async () => {
    const mockFetch = vi.fn()
    const reporter = createSentryReporter({ dsn: '', fetchImpl: mockFetch as unknown as typeof fetch })
    expect(reporter.enabled).toBe(false)
    expect(reporter.dsnHost).toBeNull()
    const sent = await reporter.captureException(new Error('test failure'))
    expect(sent).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('parses valid HTTPS Sentry DSNs and rejects insecure or malformed DSNs', () => {
    const valid = parseSentryDsn('https://abc123public@o450123.ingest.us.sentry.io/450999')
    expect(valid).not.toBeNull()
    expect(valid?.envelopeUrl).toBe('https://o450123.ingest.us.sentry.io/api/450999/envelope/')
    expect(valid?.publicKey).toBe('abc123public')
    expect(valid?.projectId).toBe('450999')

    expect(parseSentryDsn('http://abc@sentry.io/123')).toBeNull()
    expect(parseSentryDsn('https://sentry.io/123')).toBeNull()
    expect(parseSentryDsn('https://abc@sentry.io/not-a-number')).toBeNull()
    expect(parseSentryDsn('not a url')).toBeNull()
  })

  it('scrubs API keys, Convex deploy keys, emails, media URIs, hex secrets, and user home paths', () => {
    const leaky = [
      'Gemini key AIzaSyD-0000000000fakekey1234567890',
      'Alt Gemini key AQ.FakeTestKey1234567890abcdefghij1234567890',
      'OpenAI sk-proj0000000000fakekey123456',
      'Convex dev:demo-app-001|ZmFrZUNvbnZleERlcGxveUtleV90ZXN0MTIzNA==',
      'AssemblyAI 0123456789abcdef0123456789abcdef',
      'Email alice.operator@example.com',
      'Screenshot data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
      'Path /Users/demooperator/Documents/secret.txt',
    ].join(' | ')

    const cleaned = scrubString(leaky)
    expect(cleaned).not.toContain('AIzaSyD')
    expect(cleaned).not.toContain('AQ.FakeTestKey')
    expect(cleaned).not.toContain('sk-proj')
    expect(cleaned).not.toContain('demo-app-001')
    expect(cleaned).not.toContain('0123456789abcdef')
    expect(cleaned).not.toContain('alice.operator@example.com')
    expect(cleaned).not.toContain('/9j/4AAQ')
    expect(cleaned).not.toContain('demooperator')
    expect(cleaned).toContain('[REDACTED_KEY]')
    expect(cleaned).toContain('[REDACTED_EMAIL]')
    expect(cleaned).toContain('[REDACTED_MEDIA_DATA_URI]')
    expect(cleaned).toContain('/Users/[REDACTED_USER]')
  })

  it('scrubs sensitive keys in nested context objects and sends a valid Sentry envelope', async () => {
    const capturedCalls: Array<{ url: string; init: RequestInit }> = []
    const mockFetch = vi.fn(async (url: string, init: RequestInit) => {
      capturedCalls.push({ url, init })
      return new Response('{}', { status: 200 })
    })

    const reporter = createSentryReporter({
      dsn: 'https://pub987@o12345.ingest.sentry.io/67890',
      release: 'neura@0.1.0',
      environment: 'test',
      fetchImpl: mockFetch as unknown as typeof fetch,
    })

    expect(reporter.enabled).toBe(true)
    const err = new Error('IPC failed with key AIzaSyD-1234567890abcdefghij123456')
    const ok = await reporter.captureException(err, {
      action: 'analyzeScreen',
      apiKey: 'secret-value',
      transcript: 'my private voice note',
      imageBase64: 'AAAABBBBCCCC',
      safeCount: 3,
    })

    expect(ok).toBe(true)
    expect(capturedCalls).toHaveLength(1)
    expect(capturedCalls[0].url).toBe('https://o12345.ingest.sentry.io/api/67890/envelope/')

    const lines = String(capturedCalls[0].init.body).trim().split('\n')
    expect(lines).toHaveLength(3)
    const event = JSON.parse(lines[2]) as {
      exception: { values: Array<{ value: string }> }
      extra: Record<string, unknown>
    }
    expect(event.exception.values[0].value).toContain('[REDACTED_KEY]')
    expect(event.exception.values[0].value).not.toContain('AIzaSyD')
    expect(event.extra.apiKey).toBe('[REDACTED]')
    expect(event.extra.transcript).toBe('[REDACTED]')
    expect(event.extra.imageBase64).toBe('[REDACTED]')
    expect(event.extra.safeCount).toBe(3)

    const scrubbedObj = scrubSensitiveValue({ token: 'abc', nested: { password: '123', ok: true } }) as {
      token: string
      nested: { password: string; ok: boolean }
    }
    expect(scrubbedObj.token).toBe('[REDACTED]')
    expect(scrubbedObj.nested.password).toBe('[REDACTED]')
    expect(scrubbedObj.nested.ok).toBe(true)
  })
})
