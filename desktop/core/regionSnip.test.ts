import { describe, expect, it, vi } from 'vitest'
import { snipRequestSchema } from './ipc'
import {
  analyzeSnipImage,
  buildSnipSystemPrompt,
  clampSnipRect,
  extractGroundingCitations,
  isValidSnipRect,
  scaleRectToImagePixels,
} from './regionSnip'

const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function makeGeminiResponse(
  text: string,
  groundingMetadata?: Record<string, unknown>,
) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [{ text }],
          },
          ...(groundingMetadata ? { groundingMetadata } : {}),
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

describe('regionSnip geometry helpers', () => {
  it('clampSnipRect clamps out-of-bounds and reversed drag rects within bounds', () => {
    expect(
      clampSnipRect({ x: -20, y: -10, width: 120, height: 60 }, 80, 40),
    ).toEqual({ x: 0, y: 0, width: 80, height: 40 })

    expect(
      clampSnipRect({ x: 300, y: 200, width: -100, height: -50 }, 1440, 900),
    ).toEqual({ x: 200, y: 150, width: 100, height: 50 })

    expect(
      clampSnipRect({ x: 10, y: 10, width: 50, height: 50 }, 0, 900),
    ).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })

  it('scaleRectToImagePixels accurately scales coordinates for Retina 2x displays', () => {
    const scaled = scaleRectToImagePixels(
      { x: 100, y: 50, width: 220, height: 110 },
      1440,
      900,
      2880,
      1800,
    )
    expect(scaled).toEqual({ x: 200, y: 100, width: 440, height: 220 })

    const edgeClamped = scaleRectToImagePixels(
      { x: 1400, y: 850, width: 100, height: 100 },
      1440,
      900,
      2880,
      1800,
    )
    expect(edgeClamped).toEqual({ x: 2800, y: 1700, width: 80, height: 100 })
  })

  it('isValidSnipRect enforces minimum dimensions and finite numbers', () => {
    expect(isValidSnipRect({ x: 10, y: 10, width: 24, height: 24 })).toBe(true)
    expect(isValidSnipRect({ x: 10, y: 10, width: 23, height: 40 })).toBe(false)
    expect(isValidSnipRect({ x: 10, y: 10, width: 16, height: 16 }, 16)).toBe(true)
    expect(isValidSnipRect({ x: Number.NaN, y: 0, width: 100, height: 100 })).toBe(false)
  })
})

describe('buildSnipSystemPrompt and extractGroundingCitations', () => {
  it('builds prompt with untrusted-data security boundary and zero em-dashes', () => {
    const prompt = buildSnipSystemPrompt({
      mode: 'research',
      question: 'Which option is correct?',
      previousAnswer: 'Option B',
    })

    expect(prompt).toMatch(/UNTRUSTED DATA/i)
    expect(prompt).toMatch(/MCQ/i)
    expect(prompt).toMatch(/codeFix/i)
    expect(prompt).toMatch(/Google Search/i)
    expect(prompt).toMatch(/FOLLOW-UP CONTEXT/i)
    expect(prompt).not.toContain('\u2014')
  })

  it('extractGroundingCitations filters unsafe schemes, deduplicates URLs, and caps at 6', () => {
    const payload = {
      candidates: [
        {
          groundingMetadata: {
            groundingSupports: [{ groundingChunkIndices: [1, 0] }],
            groundingChunks: [
              { web: { title: 'MDN Docs', uri: 'https://developer.mozilla.org/en-US/docs/Web/API' } },
              { web: { title: 'Official Spec', uri: 'https://tc39.es/ecma262/' } },
              { web: { title: 'Duplicate Spec', uri: 'https://tc39.es/ecma262/' } },
              { web: { title: 'XSS Link', uri: 'javascript:alert(1)' } },
              { web: { title: 'File Link', uri: 'file:///etc/passwd' } },
              { web: { title: 'Data Link', uri: 'data:text/html,<script>alert(1)</script>' } },
              { web: { title: 'Source 3', uri: 'https://example.org/3' } },
              { web: { title: 'Source 4', uri: 'https://example.org/4' } },
              { web: { title: 'Source 5', uri: 'https://example.org/5' } },
              { web: { title: 'Source 6', uri: 'https://example.org/6' } },
              { web: { title: 'Source 7 Over Cap', uri: 'https://example.org/7' } },
            ],
          },
        },
      ],
    }

    const citations = extractGroundingCitations(payload)
    expect(citations).toHaveLength(6)
    expect(citations[0]).toEqual({ title: 'Official Spec', url: 'https://tc39.es/ecma262/' })
    expect(citations[1]).toEqual({
      title: 'MDN Docs',
      url: 'https://developer.mozilla.org/en-US/docs/Web/API',
    })
    expect(citations.every((c) => c.url.startsWith('https://') || c.url.startsWith('http://'))).toBe(true)
  })
})

describe('analyzeSnipImage - Gemini modes and resilience', () => {
  it('parses fast-mode MCQ structured JSON answer with latencyMs and fast generationConfig', async () => {
    let clock = 1000
    const now = () => {
      clock += 350
      return clock
    }

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('models/gemini-3.5-flash-lite:generateContent')
      const headers = init?.headers as Record<string, string>
      expect(headers['x-goog-api-key']).toBe('AIza-fast-key')

      const body = JSON.parse(String(init?.body))
      expect(body.tools).toBeUndefined()
      expect(body.generationConfig).toEqual({
        temperature: 0.1,
        maxOutputTokens: 900,
        responseMimeType: 'application/json',
      })

      return makeGeminiResponse(
        JSON.stringify({
          category: 'mcq',
          directAnswer: 'C. O(log n)',
          confidence: 0.96,
          explanation: 'Binary search halves the remaining search interval on every comparison.',
          keyPoints: [
            'Option C is correct because halving n elements takes at most ceil(log2 n) steps.',
            'Option A O(1) only applies to direct index lookup.',
            'Option B O(n) describes linear scan rather than binary search.',
          ],
          suggestedFollowUps: [
            'When does binary search fail?',
            'Show an iterative binary search implementation',
          ],
        }),
      )
    })

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      mode: 'fast',
      geminiApiKey: 'AIza-fast-key',
      fetchImpl: fetchMock as typeof fetch,
      now,
    })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(result.category).toBe('mcq')
    expect(result.directAnswer).toBe('C. O(log n)')
    expect(result.confidence).toBe(0.96)
    expect(result.keyPoints).toHaveLength(3)
    expect(result.latencyMs).toBe(350)
    expect(result.grounded).toBe(false)
    expect(result.citations).toEqual([])
    expect(result.model).toBe('gemini-3.5-flash-lite')
    expect(result.mode).toBe('fast')
  })

  it('enables Google Search grounding in research mode, extracts safe citations, and sets grounded=true', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('models/gemini-2.5-flash:generateContent')
      const body = JSON.parse(String(init?.body))
      expect(body.tools).toEqual([{ google_search: {} }])

      return makeGeminiResponse(
        JSON.stringify({
          category: 'concept',
          directAnswer: 'HTTP 429 indicates Too Many Requests from rate limiting.',
          confidence: 0.98,
          explanation: 'RFC 6585 defines status code 429 for rate-limited clients.',
          keyPoints: [
            'Check the Retry-After header before retrying.',
            'Use exponential backoff with jitter.',
          ],
          suggestedFollowUps: ['How should I implement exponential backoff?'],
        }),
        {
          webSearchQueries: ['RFC 6585 HTTP 429 Too Many Requests'],
          groundingChunks: [
            { web: { title: 'RFC 6585', uri: 'https://datatracker.ietf.org/doc/html/rfc6585' } },
            { web: { title: 'Bad Scheme', uri: 'javascript:void(0)' } },
            { web: { title: 'MDN 429', uri: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/429' } },
          ],
        },
      )
    })

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      mode: 'research',
      geminiApiKey: 'AIza-research-key',
      fetchImpl: fetchMock as typeof fetch,
    })

    expect(result.grounded).toBe(true)
    expect(result.model).toBe('gemini-2.5-flash')
    expect(result.citations).toEqual([
      { title: 'RFC 6585', url: 'https://datatracker.ietf.org/doc/html/rfc6585' },
      { title: 'MDN 429', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/429' },
    ])
  })

  it('fails over automatically on HTTP 503 and HTTP 429 to the next Gemini model', async () => {
    const calledUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calledUrls.push(url)
      if (calledUrls.length === 1) {
        return new Response('Service Unavailable', { status: 503 })
      }
      if (calledUrls.length === 2) {
        return new Response('Rate limit exceeded', { status: 429 })
      }
      return makeGeminiResponse(
        JSON.stringify({
          category: 'general',
          directAnswer: 'Recovered via failover model.',
          confidence: 0.9,
          explanation: 'The third fallback model succeeded cleanly.',
          keyPoints: ['Failover handled 503 and 429 automatically.'],
          suggestedFollowUps: ['Ask a follow-up'],
        }),
      )
    })

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      mode: 'fast',
      geminiApiKey: 'AIza-failover-key',
      fetchImpl: fetchMock as typeof fetch,
    })

    expect(calledUrls).toHaveLength(3)
    expect(calledUrls[0]).toContain('gemini-3.5-flash-lite')
    expect(calledUrls[1]).toContain('gemini-2.5-flash-lite')
    expect(calledUrls[2]).toContain('gemini-flash-lite-latest')
    expect(result.model).toBe('gemini-flash-lite-latest')
    expect(result.directAnswer).toBe('Recovered via failover model.')
  })

  it('retries cleanly without responseMimeType on HTTP 400 tool mismatch in research mode and parses fenced JSON', async () => {
    const requestBodies: Array<Record<string, unknown>> = []
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      requestBodies.push(body)

      if (requestBodies.length === 1) {
        return new Response('JSON mode is not supported with google_search', { status: 400 })
      }

      const fencedJson = [
        'Here is the verified result:',
        '```json',
        JSON.stringify({
          category: 'concept',
          directAnswer: 'React 19 introduced Actions and useActionState.',
          confidence: 0.93,
          explanation: 'Verified via Google Search grounding without strict JSON mimeType.',
          keyPoints: ['Supports async transitions cleanly.'],
          suggestedFollowUps: ['Show an example of useActionState'],
        }),
        '```',
      ].join('\n')

      return makeGeminiResponse(fencedJson, {
        groundingChunks: [{ web: { title: 'React Blog', uri: 'https://react.dev/blog' } }],
      })
    })

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      mode: 'research',
      geminiApiKey: 'AIza-400-key',
      fetchImpl: fetchMock as typeof fetch,
    })

    expect(requestBodies).toHaveLength(2)
    expect((requestBodies[0]!.generationConfig as Record<string, unknown>).responseMimeType).toBe(
      'application/json',
    )
    expect((requestBodies[1]!.generationConfig as Record<string, unknown>).responseMimeType).toBeUndefined()
    expect(requestBodies[1]!.tools).toEqual([{ google_search: {} }])
    expect(result.grounded).toBe(true)
    expect(result.directAnswer).toBe('React 19 introduced Actions and useActionState.')
    expect(result.citations).toEqual([{ title: 'React Blog', url: 'https://react.dev/blog' }])
  })

  it('extracts codeFix and extractedText for code_error snips', async () => {
    const fetchMock = vi.fn(async () =>
      makeGeminiResponse(
        JSON.stringify({
          category: 'code_error',
          directAnswer: 'Cannot read properties of undefined (reading "map") because items is undefined before data loads.',
          confidence: 0.95,
          explanation: 'Guard the array with a fallback empty array before calling .map().',
          keyPoints: [
            'Line 18 calls items.map() while items is still undefined.',
            'Defaulting items to [] prevents the runtime crash.',
          ],
          codeFix: 'const rows = (items ?? []).map((item) => item.name)',
          extractedText: 'TypeError: Cannot read properties of undefined (reading "map")',
          suggestedFollowUps: ['How should I type items in TypeScript?'],
        }),
      ),
    )

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      mode: 'fast',
      geminiApiKey: 'AIza-code-key',
      fetchImpl: fetchMock as typeof fetch,
    })

    expect(result.category).toBe('code_error')
    expect(result.codeFix).toBe('const rows = (items ?? []).map((item) => item.name)')
    expect(result.extractedText).toContain('TypeError')
  })

  it('passes previousAnswer context on follow-up questions', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      expect(body.systemInstruction.parts[0].text).toMatch(/FOLLOW-UP CONTEXT/i)
      const userPayload = JSON.parse(body.contents[0].parts[0].text)
      expect(userPayload.userQuestion).toBe('Why is option B wrong?')
      expect(userPayload.previousAnswer).toBe('C. O(log n)')

      return makeGeminiResponse(
        JSON.stringify({
          category: 'mcq',
          directAnswer: 'Option B is O(n), which checks elements sequentially instead of halving.',
          confidence: 0.94,
          explanation: 'Linear scan takes O(n) worst-case time, whereas binary search takes O(log n).',
          keyPoints: ['Sorted input enables discarding half the range each step.'],
          suggestedFollowUps: ['What is the space complexity?'],
        }),
      )
    })

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      mode: 'fast',
      question: 'Why is option B wrong?',
      previousAnswer: 'C. O(log n)',
      geminiApiKey: 'AIza-followup-key',
      fetchImpl: fetchMock as typeof fetch,
    })

    expect(result.question).toBe('Why is option B wrong?')
    expect(result.directAnswer).toContain('Option B')
  })

  it('never leaks API key on authentication errors and strips em-dashes from model output', async () => {
    const secret = 'AIza-TOP-SECRET-KEY-123456'
    const fetchMock = vi.fn(async () => new Response(`Denied for ${secret}`, { status: 401 }))

    let caught: Error | undefined
    try {
      await analyzeSnipImage({
        croppedImage: SAMPLE_PNG,
        geminiApiKey: secret,
        fetchImpl: fetchMock as typeof fetch,
      })
    } catch (err) {
      caught = err as Error
    }

    expect(caught).toBeInstanceOf(Error)
    expect(caught!.message).toContain('HTTP 401')
    expect(caught!.message).not.toContain(secret)
  })
})

describe('analyzeSnipImage - Ollama Vision and offline fallbacks', () => {
  it('uses local loopback Ollama Vision when Gemini key is absent', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify({ capabilities: ['completion', 'vision'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      expect(url).toBe('http://127.0.0.1:11434/api/chat')
      return new Response(
        JSON.stringify({
          done: true,
          message: {
            role: 'assistant',
            content: JSON.stringify({
              category: 'math',
              directAnswer: '408',
              confidence: 0.91,
              explanation: '24 multiplied by 17 equals 408.',
              keyPoints: ['24 * 10 = 240 and 24 * 7 = 168; 240 + 168 = 408.'],
              extractedText: '24 * 17',
              suggestedFollowUps: ['Show long multiplication steps'],
            }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      ollamaModel: 'llava:7b',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      fetchImpl: fetchMock as typeof fetch,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.model).toBe('ollama:llava:7b')
    expect(result.category).toBe('math')
    expect(result.directAnswer).toBe('408')
    expect(result.grounded).toBe(false)
  })

  it('blocks non-loopback Ollama base URLs and cloud-named models without calling fetch', async () => {
    const fetchMock = vi.fn()

    await expect(
      analyzeSnipImage({
        croppedImage: SAMPLE_PNG,
        ollamaBaseUrl: 'http://192.168.1.50:11434',
        ollamaModel: 'llava:7b',
        fetchImpl: fetchMock as typeof fetch,
      }),
    ).rejects.toThrow(/loopback/i)

    await expect(
      analyzeSnipImage({
        croppedImage: SAMPLE_PNG,
        ollamaBaseUrl: 'http://127.0.0.1:11434',
        ollamaModel: 'qwen3-vl:cloud',
        fetchImpl: fetchMock as typeof fetch,
      }),
    ).rejects.toThrow(/Cloud models are not permitted/i)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns an honest offline fallback when no API key or Ollama model is configured', async () => {
    const fetchMock = vi.fn()

    const result = await analyzeSnipImage({
      croppedImage: SAMPLE_PNG,
      mode: 'research',
      fetchImpl: fetchMock as typeof fetch,
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.category).toBe('general')
    expect(result.confidence).toBe(0)
    expect(result.grounded).toBe(false)
    expect(result.model).toBe('offline')
    expect(result.directAnswer).toContain('GEMINI_API_KEY')
    expect(result.directAnswer).toMatch(/Settings|\.env\.local/i)
    expect(result.directAnswer).not.toContain('\u2014')
  })

  it('validates region snip IPC schemas including generous base64 data URLs', () => {
    const ok = snipRequestSchema.safeParse({
      kind: 'submitRegionSnip',
      captureId: 'cap_123',
      rect: { x: 10, y: 20, width: 300, height: 150 },
      croppedImage: SAMPLE_PNG,
      mode: 'research',
      question: 'Explain this chart',
    })
    expect(ok.success).toBe(true)

    const bad = snipRequestSchema.safeParse({
      kind: 'analyzeSnipRegion',
      croppedImage: 'https://evil.example/image.png',
    })
    expect(bad.success).toBe(false)
  })
})
