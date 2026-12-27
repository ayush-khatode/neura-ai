import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import schema from '../convex/schema'
import { api } from '../convex/_generated/api'
import { transcribeClip } from '../server/assemblyai'
import { clipSeconds, encodeClip, isVoiceClip, sampleRate } from './wav'

const modules = import.meta.glob('../convex/**/*.*s')
const audio = encodeClip(new Float32Array(sampleRate))
const key = 'mock-server-key'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('canonical microphone format', () => {
  it('encodes signed little-endian PCM and clips at five seconds', () => {
    const samples = new Float32Array(sampleRate * (clipSeconds + 1))
    samples.set([-1, 0, 1])
    const result = encodeClip(samples)
    expect(result.byteLength).toBe(160_044)
    expect(new Uint8Array(result, 44, 6)).toEqual(new Uint8Array([0, 128, 0, 0, 255, 127]))
    expect(isVoiceClip(result)).toBe(true)
  })

  it('rejects empty, odd-length, oversized and forged clips', () => {
    expect(isVoiceClip(encodeClip(new Float32Array()))).toBe(false)
    expect(isVoiceClip(audio.slice(0, -1))).toBe(false)
    expect(isVoiceClip(new ArrayBuffer(160_046))).toBe(false)
    for (let byte = 0; byte < 44; byte++) {
      const tampered = audio.slice(0)
      const view = new DataView(tampered)
      view.setUint8(byte, view.getUint8(byte) ^ 1)
      expect(isVoiceClip(tampered)).toBe(false)
    }
  })
})

describe('transcription action', () => {
  const request = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.stubGlobal('fetch', request.mockReset())
    vi.stubEnv('ASSEMBLYAI_API_KEY', key)
    vi.stubEnv('VOICE_DAILY_LIMIT', '1')
  })

  it('sends only the WAV to the sync endpoint and returns only transcript text', async () => {
    const t = convexTest(schema, modules)
    request.mockResolvedValue(Response.json({ text: ' Open Calculator and calculate 25 times 8. ', session_id: 'private' }))
    expect(await t.action(api.voice.transcribe, { audio })).toEqual({ text: 'Open Calculator and calculate 25 times 8.' })
    const [url, init] = request.mock.calls[0]!
    expect(url).toBe('https://sync.assemblyai.com/v1/transcribe')
    expect(init).toMatchObject({
      method: 'POST',
      headers: { Authorization: key, 'X-AAI-Model': 'universal-3-6-pro' },
      redirect: 'error',
    })
    const form = init?.body as FormData
    expect([...form.keys()]).toEqual(['audio'])
    const file = form.get('audio') as Blob
    expect(file.type).toBe('audio/wav')
    expect(await file.arrayBuffer()).toEqual(audio)
    await expect(t.action(api.voice.transcribe, { audio })).rejects.toThrow('daily voice limit')
    expect(request).toHaveBeenCalledOnce()
  })

  it('checks input and configuration before consuming quota', async () => {
    const t = convexTest(schema, modules)
    await expect(t.action(api.voice.transcribe, { audio: audio.slice(1) })).rejects.toThrow('WAV')
    vi.stubEnv('ASSEMBLYAI_API_KEY', '')
    await expect(t.action(api.voice.transcribe, { audio })).rejects.toThrow('not configured')
    expect(request).not.toHaveBeenCalled()
    expect(await t.run((ctx) => ctx.db.query('voiceQuota').collect())).toEqual([])
  })

  it('reserves failed requests, enforces spacing and resets on a new UTC day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-23T23:59:00Z'))
    const t = convexTest(schema, modules)
    vi.stubEnv('VOICE_DAILY_LIMIT', '2')
    request.mockResolvedValueOnce(new Response('private error', { status: 403 }))
    await expect(t.action(api.voice.transcribe, { audio })).rejects.toThrow('unavailable')
    await expect(t.action(api.voice.transcribe, { audio })).rejects.toThrow('wait five seconds')
    vi.setSystemTime(new Date('2026-12-24T00:00:00Z'))
    request.mockResolvedValueOnce(Response.json({ text: 'test' }))
    await t.action(api.voice.transcribe, { audio })
    expect(await t.run((ctx) => ctx.db.query('voiceQuota').unique())).toMatchObject({ daily: 1 })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('does not return failed responses, empty transcripts or thrown upstream errors', async () => {
    request.mockResolvedValueOnce(Response.json({ text: '   ' }))
    await expect(transcribeClip(audio, key)).rejects.toThrow('No speech')
    request.mockResolvedValueOnce(Response.json({ error: 'private' }))
    await expect(transcribeClip(audio, key)).rejects.toThrow('invalid response')
    request.mockRejectedValueOnce(new Error(key))
    await expect(transcribeClip(audio, key)).rejects.toMatchObject({
      data: 'Voice transcription is unavailable. Please try again later.',
    })
  })

  it('aborts a stalled request before the UI timeout', async () => {
    vi.useFakeTimers()
    request.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    const result = expect(transcribeClip(audio, key)).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(18_000)
    await result
  })
})
