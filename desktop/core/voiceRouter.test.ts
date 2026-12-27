import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CURATED_WORKFLOWS } from './workflowEngine'
import {
  classifyVoiceCommand,
  readEnvValue,
  transcribeViaConvex,
  transcribeWithGeminiAudio,
} from './voiceRouter'

describe('classifyVoiceCommand', () => {
  it('routes screen inspection questions to screen', () => {
    const result = classifyVoiceCommand('What is currently on my screen?', CURATED_WORKFLOWS)
    expect(result).toEqual({
      route: 'screen',
      cleanedGoal: 'What is currently on my screen?',
    })
  })

  it('routes error explanation questions to screen', () => {
    const result = classifyVoiceCommand('Explain this error', CURATED_WORKFLOWS)
    expect(result).toEqual({
      route: 'screen',
      cleanedGoal: 'Explain this error',
    })
  })

  it('routes element location questions to screen', () => {
    const result = classifyVoiceCommand('Where is the Search button?', CURATED_WORKFLOWS)
    expect(result).toEqual({
      route: 'screen',
      cleanedGoal: 'Where is the Search button?',
    })
  })

  it('routes desktop app and calculation commands to plan', () => {
    const result = classifyVoiceCommand(
      'Open Calculator and calculate 25 multiplied by 8',
      CURATED_WORKFLOWS,
    )
    expect(result).toEqual({
      route: 'plan',
      cleanedGoal: 'Open Calculator and calculate 25 multiplied by 8',
    })
  })

  it('routes saved workflow replay commands to workflow with extracted variables', () => {
    const result = classifyVoiceCommand(
      'Repeat Switchboard Keyboard Research for wireless',
      CURATED_WORKFLOWS,
    )
    expect(result).toEqual({
      route: 'workflow',
      workflowId: 'tpl-keyboard-research',
      extractedVariables: { query: 'wireless' },
      cleanedGoal: 'Repeat Switchboard Keyboard Research for wireless',
    })
  })

  it('extracts both primary query and price ceiling variables when present', () => {
    const result = classifyVoiceCommand(
      'Run workflow Switchboard Keyboard Research for wireless under 4500',
      CURATED_WORKFLOWS,
    )
    expect(result.route).toBe('workflow')
    expect(result.workflowId).toBe('tpl-keyboard-research')
    expect(result.extractedVariables).toEqual({
      query: 'wireless',
      maxPrice: '4500',
    })
  })

  it('routes simple direct UI actions to agent', () => {
    const result = classifyVoiceCommand('Click Search', CURATED_WORKFLOWS)
    expect(result).toEqual({
      route: 'agent',
      cleanedGoal: 'Click Search',
    })
  })
})

describe('transcribeViaConvex', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends convex_encoded_json with $bytes base64 audio and returns text', async () => {
    const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])
    const expectedBase64 = Buffer.from(bytes).toString('base64')

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'success',
          value: { text: '  Open Calculator and compute 25 times 8  ' },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const text = await transcribeViaConvex(
      bytes.buffer,
      'https://example-deployment.convex.cloud/',
    )

    expect(text).toBe('Open Calculator and compute 25 times 8')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://example-deployment.convex.cloud/api/action')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')

    const parsedBody = JSON.parse(String(init.body))
    expect(parsedBody).toEqual({
      path: 'voice:transcribe',
      args: { audio: { $bytes: expectedBase64 } },
      format: 'convex_encoded_json',
    })
  })

  it('allows http://127.0.0.1 for local Convex dev', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'success', value: { text: 'Click Search' } }), {
        status: 200,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const text = await transcribeViaConvex(new Uint8Array([1, 2, 3]).buffer, 'http://127.0.0.1:3210')
    expect(text).toBe('Click Search')
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:3210/api/action',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('rejects non-HTTPS remote URLs without leaking the URL', async () => {
    await expect(
      transcribeViaConvex(new Uint8Array([1, 2]).buffer, 'http://secret-host.example.com'),
    ).rejects.toThrow('Cloud transcription requires an HTTPS endpoint.')

    await expect(
      transcribeViaConvex(new Uint8Array([1, 2]).buffer, 'http://secret-host.example.com'),
    ).rejects.not.toThrow(/secret-host/)
  })

  it('handles HTTP and Convex error responses gracefully without leaking URLs or secrets', async () => {
    const secretUrl = 'https://private-tenant-999.convex.cloud'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'internal token=sk_secret_123' }), { status: 500 }),
      ),
    )

    try {
      await transcribeViaConvex(new Uint8Array([1, 2]).buffer, secretUrl)
      expect.unreachable('Expected transcribeViaConvex to reject')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      expect(message).not.toContain('private-tenant-999')
      expect(message).not.toContain('sk_secret_123')
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ status: 'error', errorMessage: 'Upstream secret failure' }),
          { status: 200 },
        ),
      ),
    )

    await expect(
      transcribeViaConvex(new Uint8Array([1, 2]).buffer, secretUrl),
    ).rejects.toThrow('Voice transcription failed. Please try again.')
  })
})

describe('readEnvValue', () => {
  it('reads quoted, unquoted, exported, and commented values safely', () => {
    const dir = mkdtempSync(join(tmpdir(), 'neura-env-test-'))
    const envPath = join(dir, '.env.local')
    try {
      writeFileSync(
        envPath,
        [
          '# Comment line',
          'VITE_CONVEX_URL="https://demo-app.convex.cloud"',
          "export ASSEMBLYAI_API_KEY='aai_test_key_123'",
          'PLAIN_VALUE=hello_world # inline comment',
        ].join('\n'),
        'utf8',
      )

      expect(readEnvValue(envPath, 'VITE_CONVEX_URL')).toBe('https://demo-app.convex.cloud')
      expect(readEnvValue(envPath, 'ASSEMBLYAI_API_KEY')).toBe('aai_test_key_123')
      expect(readEnvValue(envPath, 'PLAIN_VALUE')).toBe('hello_world')
      expect(readEnvValue(envPath, 'MISSING_KEY')).toBe('')
      expect(readEnvValue(join(dir, 'does-not-exist'), 'VITE_CONVEX_URL')).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('transcribeWithGeminiAudio', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('fails over across Gemini models on 429/503/404 and returns clean transcript', async () => {
    const calledUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      calledUrls.push(String(input))
      if (calledUrls.length === 1) {
        return new Response('overloaded', { status: 503 })
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'listening...' },
                  { text: 'Open Calculator and compute 25 times 8' },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const text = await transcribeWithGeminiAudio(new Uint8Array([1, 2, 3]).buffer, 'test-key')
    expect(text).toBe('Open Calculator and compute 25 times 8')
    expect(calledUrls).toHaveLength(2)
    expect(calledUrls[0]).toContain('gemini-3.5-flash-lite')
    expect(calledUrls[1]).toContain('gemini-flash-lite-latest')
  })

  it('rejects non-speech artifacts like <noise> as No speech detected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '<noise>' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )

    await expect(
      transcribeWithGeminiAudio(new Uint8Array([1, 2, 3]).buffer, 'test-key'),
    ).rejects.toThrow(/No speech detected/i)
  })
})
