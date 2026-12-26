import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeScreen } from './screenAnalyzer'
import type { Control } from './types'

const sampleControls: Control[] = [
  { id: 'c1', role: 'button', label: 'Search', selector: '#search-btn' },
  { id: 'c2', role: 'textbox', label: 'Query input', selector: 'input[name="q"]' },
  { id: 'c3', role: 'link', label: 'Documentation' },
]

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('screenAnalyzer — local-inspector mode', () => {
  it('answers "Where is the Search button?" using provided controls', async () => {
    const result = await analyzeScreen({
      sourceName: 'Browser Tab — Docs',
      image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      question: 'Where is the Search button?',
      controls: sampleControls,
      visibleText: 'Welcome to NEURA documentation',
      provider: 'direct',
    })

    expect(result.provider).toBe('local-inspector')
    expect(result.sourceName).toBe('Browser Tab — Docs')
    expect(result.answer).toContain('Search')
    expect(result.answer).toContain('button')
    expect(result.answer).toMatch(/Gemini Vision|Ollama/i)
    expect(result.elements).toHaveLength(3)
    expect(result.elements[0]?.label).toBe('Search')
    expect(result.visibleApps).toContain('Browser Tab')
    expect(result.detectedErrors).toEqual([])
    expect(result.suggestedActions?.length).toBeGreaterThanOrEqual(2)
    expect(result.suggestedActions?.length).toBeLessThanOrEqual(5)
  })

  it('answers "What is on my screen?" using controls and visible text', async () => {
    const result = await analyzeScreen({
      sourceName: 'Main Display',
      image: '',
      question: 'What is on my screen?',
      controls: sampleControls,
      visibleText: 'Release dashboard with 4 active workflows',
      provider: 'direct',
    })

    expect(result.provider).toBe('local-inspector')
    expect(result.summary).toContain('Main Display')
    expect(result.answer).toContain('Search (button)')
    expect(result.answer).toContain('Release dashboard')
    expect(result.answer).toMatch(/Gemini Vision|Ollama/i)
    expect(result.visibleApps).toContain('Main Display')
    expect(result.suggestedActions?.length).toBeGreaterThanOrEqual(2)
  })

  it('detects errors, visible apps, and concrete suggested actions locally', async () => {
    const result = await analyzeScreen({
      sourceName: 'VS Code — build.ts',
      image: '',
      question: 'Explain this error',
      controls: [{ id: 'e1', role: 'alert', label: 'Build Failed' }],
      visibleText:
        'TypeError: Cannot read properties of undefined (reading "map")\n    at renderList (src/App.tsx:42:18)',
      provider: 'direct',
    })

    expect(result.visibleApps).toContain('VS Code')
    expect(result.detectedErrors?.length).toBeGreaterThanOrEqual(1)
    expect(result.detectedErrors?.some((e) => e.includes('TypeError'))).toBe(true)
    expect(result.answer).toContain('TypeError')
    expect(result.suggestedActions?.length).toBeGreaterThanOrEqual(2)
    expect(result.suggestedActions?.length).toBeLessThanOrEqual(5)
    expect(result.suggestedActions?.[0]).toMatch(/error/i)
  })
})

describe('screenAnalyzer — Gemini Vision mode', () => {
  it('sends x-goog-api-key header, parses structured JSON, and clamps confidence to 0..1', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent')
      const headers = init?.headers as Record<string, string>
      expect(headers['x-goog-api-key']).toBe('AIza-test-secret-key')

      const body = JSON.parse(String(init?.body))
      expect(body.generationConfig.responseMimeType).toBe('application/json')
      expect(body.generationConfig.responseJsonSchema.properties.visibleApps).toBeDefined()
      expect(body.generationConfig.responseJsonSchema.properties.detectedErrors).toBeDefined()
      expect(body.generationConfig.responseJsonSchema.properties.suggestedActions).toBeDefined()
      expect(body.generationConfig.responseJsonSchema.properties.elements.items.properties.bounds).toBeDefined()
      expect(body.contents[0].parts[1].inlineData.data).toBe('AAAA')
      expect(body.systemInstruction.parts[0].text).toMatch(/untrusted evidence/i)

      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'A code editor window with a Search button.',
                      answer: 'The Search button is in the top toolbar.',
                      elements: [
                        { label: 'Search', role: 'button', confidence: 1.7, hint: 'Top right toolbar' },
                        { label: 'Sidebar', role: 'region', confidence: -0.4 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    globalThis.fetch = fetchMock as typeof fetch

    const result = await analyzeScreen({
      sourceName: 'VS Code',
      image: 'data:image/png;base64,AAAA',
      question: 'Where is the Search button?',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-test-secret-key',
    })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(result.provider).toBe('gemini:gemini-2.5-flash')
    expect(result.summary).toBe('A code editor window with a Search button.')
    expect(result.answer).toBe('The Search button is in the top toolbar.')
    expect(result.elements).toEqual([
      { label: 'Search', role: 'button', confidence: 1, hint: 'Top right toolbar' },
      { label: 'Sidebar', role: 'region', confidence: 0 },
    ])
    expect(result.visibleApps).toContain('VS Code')
    expect(result.detectedErrors).toEqual([])
    expect(result.suggestedActions?.length).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(result)).not.toContain('AIza-test-secret-key')
  })

  it('parses element bounds, visibleApps, detectedErrors, and suggestedActions from Gemini Vision', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'Calculator and VS Code are visible with a warning banner.',
                      answer: 'VS Code shows a missing module error.',
                      elements: [
                        {
                          label: 'Retry Build',
                          role: 'button',
                          confidence: 0.94,
                          hint: 'Bottom status bar',
                          bounds: { x: 420, y: 780, width: 120, height: 32 },
                        },
                      ],
                      visibleApps: ['VS Code', 'Calculator'],
                      detectedErrors: ['Cannot find module "./missing"'],
                      suggestedActions: [
                        'Inspect the missing module import in VS Code',
                        'Click the "Retry Build" button after fixing the path',
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const result = await analyzeScreen({
      sourceName: 'Main Display',
      image: 'AAAA',
      question: 'What is wrong?',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-test-key',
    })

    expect(result.elements[0]?.bounds).toEqual({ x: 420, y: 780, width: 120, height: 32 })
    expect(result.visibleApps).toEqual(['VS Code', 'Calculator'])
    expect(result.detectedErrors).toEqual(['Cannot find module "./missing"'])
    expect(result.suggestedActions).toEqual([
      'Inspect the missing module import in VS Code',
      'Click the "Retry Build" button after fixing the path',
    ])
  })

  it('never leaks API key on HTTP 500 error', async () => {
    const secretKey = 'AIza-SUPER-SECRET-DO-NOT-LEAK-999'
    globalThis.fetch = vi.fn(async () => {
      return new Response(`Internal error for key ${secretKey}`, { status: 500 })
    }) as typeof fetch

    let caught: Error | undefined
    try {
      await analyzeScreen({
        sourceName: 'Display 1',
        image: 'AAAA',
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        apiKey: secretKey,
      })
    } catch (err) {
      caught = err as Error
    }

    expect(caught).toBeInstanceOf(Error)
    expect(caught!.message).toContain('HTTP 500')
    expect(caught!.message).not.toContain(secretKey)
  })

  it('returns graceful error when API key is missing', async () => {
    await expect(
      analyzeScreen({
        sourceName: 'Display 1',
        image: 'AAAA',
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      }),
    ).rejects.toThrow(/Missing Gemini API key/i)
  })
})

describe('screenAnalyzer — Ollama mode', () => {
  it('rejects cloud-named Ollama models without calling fetch', async () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock as typeof fetch

    await expect(
      analyzeScreen({
        sourceName: 'Display 1',
        image: 'AAAA',
        provider: 'ollama',
        model: 'qwen3-vl:cloud',
      }),
    ).rejects.toThrow(/local Ollama vision model|Cloud/i)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects remote_host Ollama models reported by /api/show', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          capabilities: ['completion', 'vision'],
          remote_host: 'https://ollama.com',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    await expect(
      analyzeScreen({
        sourceName: 'Display 1',
        image: 'AAAA',
        provider: 'ollama',
        model: 'llava:latest',
      }),
    ).rejects.toThrow(/Remote or cloud-proxied|Cannot verify a local Ollama model/i)
  })

  it('rejects local Ollama models lacking vision capability', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          capabilities: ['completion'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    await expect(
      analyzeScreen({
        sourceName: 'Display 1',
        image: 'AAAA',
        provider: 'ollama',
        model: 'llama3.2:latest',
      }),
    ).rejects.toThrow(/vision capability/i)
  })

  it('parses structured vision output including bounds and metadata from a local Ollama vision model', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify({ capabilities: ['completion', 'vision'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(
        JSON.stringify({
          done: true,
          done_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              summary: 'Local terminal window.',
              answer: 'A zsh prompt is visible.',
              elements: [
                {
                  label: 'Terminal',
                  role: 'window',
                  confidence: 0.95,
                  bounds: { x: 10, y: 20, width: 800, height: 600 },
                },
              ],
              visibleApps: ['Terminal'],
              detectedErrors: [],
              suggestedActions: [
                'Review the active window output',
                'Capture another screenshot after changes',
              ],
            }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    globalThis.fetch = fetchMock as typeof fetch

    const result = await analyzeScreen({
      sourceName: 'Terminal',
      image: 'AAAA',
      provider: 'ollama',
      model: 'llava:7b',
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.provider).toBe('ollama:llava:7b')
    expect(result.answer).toBe('A zsh prompt is visible.')
    expect(result.elements[0]?.confidence).toBe(0.95)
    expect(result.elements[0]?.bounds).toEqual({ x: 10, y: 20, width: 800, height: 600 })
    expect(result.visibleApps).toEqual(['Terminal'])
    expect(result.detectedErrors).toEqual([])
    expect(result.suggestedActions).toEqual([
      'Review the active window output',
      'Capture another screenshot after changes',
    ])
  })
})
