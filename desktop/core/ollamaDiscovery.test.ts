import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_OLLAMA_BASE_URL,
  discoverLocalOllamaModels,
} from './ollamaDiscovery'

describe('discoverLocalOllamaModels', () => {
  it('discovers reachable local models, detects vision capability, and sorts vision-capable models first', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            { name: 'mistral:latest', size: 4_100 * 1024 * 1024 },
            { name: 'qwen2.5-vl:7b', size: 5_900 * 1024 * 1024 },
            { name: 'llama3.2:latest', size: 2_000 * 1024 * 1024 },
            { name: 'gemma3:12b', size: 8_100 * 1024 * 1024 },
            { name: 'llava:7b', size: 4_700 * 1024 * 1024 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const result = await discoverLocalOllamaModels({ fetchImpl: fetchMock })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${DEFAULT_OLLAMA_BASE_URL}/api/tags`)
    expect(result).toEqual({
      reachable: true,
      baseUrl: DEFAULT_OLLAMA_BASE_URL,
      models: [
        { name: 'gemma3:12b', sizeMb: 8100, visionCapable: true },
        { name: 'llava:7b', sizeMb: 4700, visionCapable: true },
        { name: 'qwen2.5-vl:7b', sizeMb: 5900, visionCapable: true },
        { name: 'llama3.2:latest', sizeMb: 2000, visionCapable: false },
        { name: 'mistral:latest', sizeMb: 4100, visionCapable: false },
      ],
    })
  })

  it('filters out cloud-proxied models (:cloud, -cloud, remote_host) while keeping genuine local models', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            { name: 'deepseek-v3:cloud', size: 0 },
            { name: 'qwen3-coder-cloud:latest', size: 0 },
            { name: 'custom-remote_host-model:latest', size: 1024 * 1024 },
            {
              name: 'proxied-llama:latest',
              size: 1024 * 1024,
              remote_host: 'https://ollama.com',
            },
            { name: 'moondream:latest', size: 1_700 * 1024 * 1024 },
            { name: 'phi4:latest', size: 8_900 * 1024 * 1024 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const result = await discoverLocalOllamaModels({
      baseUrl: 'http://localhost:11434/',
      fetchImpl: fetchMock,
    })

    expect(result.reachable).toBe(true)
    expect(result.baseUrl).toBe('http://localhost:11434')
    expect(result.models).toEqual([
      { name: 'moondream:latest', sizeMb: 1700, visionCapable: true },
      { name: 'phi4:latest', sizeMb: 8900, visionCapable: false },
    ])
  })

  it('rejects non-loopback remote URLs without issuing any network call', async () => {
    const fetchMock = vi.fn<typeof fetch>()

    for (const remoteUrl of [
      'https://ollama.example.com',
      'http://192.168.1.50:11434',
      'http://0.0.0.0:11434',
      'file:///etc/passwd',
    ]) {
      const result = await discoverLocalOllamaModels({
        baseUrl: remoteUrl,
        fetchImpl: fetchMock,
      })

      expect(result.reachable).toBe(false)
      expect(result.models).toEqual([])
      expect(result.error).toBeTruthy()
    }

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('handles unreachable or offline Ollama cleanly without throwing', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError('fetch failed: ECONNREFUSED'))

    const result = await discoverLocalOllamaModels({ fetchImpl: fetchMock })

    expect(result.reachable).toBe(false)
    expect(result.baseUrl).toBe(DEFAULT_OLLAMA_BASE_URL)
    expect(result.models).toEqual([])
    expect(result.error).toContain('ECONNREFUSED')
  })

  it('handles invalid JSON and malformed responses cleanly without throwing', async () => {
    const invalidJsonFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<html>not json</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    )

    const invalidResult = await discoverLocalOllamaModels({ fetchImpl: invalidJsonFetch })
    expect(invalidResult.reachable).toBe(false)
    expect(invalidResult.models).toEqual([])
    expect(invalidResult.error).toMatch(/invalid json/i)

    const malformedPayloadFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const malformedResult = await discoverLocalOllamaModels({
      fetchImpl: malformedPayloadFetch,
    })
    expect(malformedResult.reachable).toBe(false)
    expect(malformedResult.models).toEqual([])
    expect(malformedResult.error).toMatch(/unexpected payload/i)
  })

  it('aborts and returns unreachable when Ollama hangs beyond timeoutMs', async () => {
    const hangingFetch = vi.fn<typeof fetch>((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('Aborted'))
        })
      })
    })

    const result = await discoverLocalOllamaModels({
      fetchImpl: hangingFetch,
      timeoutMs: 25,
    })

    expect(result.reachable).toBe(false)
    expect(result.models).toEqual([])
    expect(result.error).toMatch(/timed out/i)
  })
})
