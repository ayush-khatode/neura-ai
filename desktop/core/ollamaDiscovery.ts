export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434'

const DEFAULT_TIMEOUT_MS = 3000

const VISION_MODEL_PATTERN =
  /vision|llava|bakllava|minicpm-v|moondream|qwen2\.?5?-?vl|gemma3|llama3\.2-vision|pixtral/i

const CLOUD_MODEL_NAME_PATTERN = /:cloud$|-cloud|remote_host/i

export type OllamaModelInfo = {
  name: string
  sizeMb: number
  visionCapable: boolean
}

export type OllamaDiscoveryResult = {
  reachable: boolean
  baseUrl: string
  models: OllamaModelInfo[]
  error?: string
}

export type DiscoverLocalOllamaOptions = {
  baseUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export function isVisionCapableOllamaModel(name: string): boolean {
  return VISION_MODEL_PATTERN.test(name)
}

export function isCloudProxiedOllamaModel(
  name: string,
  entry?: Record<string, unknown>,
): boolean {
  if (CLOUD_MODEL_NAME_PATTERN.test(name)) return true
  if (entry) {
    if (typeof entry.remote_host === 'string' && entry.remote_host.trim().length > 0) {
      return true
    }
    if (typeof entry.remote_model === 'string' && entry.remote_model.trim().length > 0) {
      return true
    }
  }
  return false
}

function validateLoopbackBaseUrl(
  rawUrl: string,
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { ok: false, error: 'Ollama base URL must not be empty.' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: `Invalid Ollama base URL: "${trimmed}".` }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `Rejected Ollama base URL with unsupported protocol "${parsed.protocol}".`,
    }
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Rejected Ollama base URL containing embedded credentials.',
    }
  }

  const host = parsed.hostname.toLowerCase()
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return {
      ok: false,
      error: `Rejected non-loopback Ollama base URL "${parsed.hostname}". Only 127.0.0.1 and localhost are allowed.`,
    }
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '')
  return {
    ok: true,
    baseUrl: `${parsed.origin}${normalizedPath}`,
  }
}

export async function discoverLocalOllamaModels(
  opts?: DiscoverLocalOllamaOptions,
): Promise<OllamaDiscoveryResult> {
  const requestedBaseUrl = opts?.baseUrl?.trim() || DEFAULT_OLLAMA_BASE_URL
  const validation = validateLoopbackBaseUrl(requestedBaseUrl)
  if (!validation.ok) {
    return {
      reachable: false,
      baseUrl: requestedBaseUrl,
      models: [],
      error: validation.error,
    }
  }

  const baseUrl = validation.baseUrl
  const fetchFn = opts?.fetchImpl ?? globalThis.fetch
  if (typeof fetchFn !== 'function') {
    return {
      reachable: false,
      baseUrl,
      models: [],
      error: 'Fetch API is unavailable in this environment.',
    }
  }

  const timeoutMs =
    typeof opts?.timeoutMs === 'number' &&
    Number.isFinite(opts.timeoutMs) &&
    opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetchFn(`${baseUrl}/api/tags`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    })

    if (!response.ok) {
      return {
        reachable: false,
        baseUrl,
        models: [],
        error: `Local Ollama returned HTTP ${response.status}.`,
      }
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return {
        reachable: false,
        baseUrl,
        models: [],
        error: 'Invalid JSON returned by local Ollama /api/tags endpoint.',
      }
    }

    if (
      !payload ||
      typeof payload !== 'object' ||
      !Array.isArray((payload as { models?: unknown }).models)
    ) {
      return {
        reachable: false,
        baseUrl,
        models: [],
        error: 'Unexpected payload from local Ollama /api/tags endpoint.',
      }
    }

    const rawModels = (payload as { models: unknown[] }).models
    const seen = new Set<string>()
    const models: OllamaModelInfo[] = []

    for (const item of rawModels) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      const name =
        typeof record.name === 'string' && record.name.trim().length > 0
          ? record.name.trim()
          : typeof record.model === 'string' && record.model.trim().length > 0
            ? record.model.trim()
            : ''

      if (!name || seen.has(name)) continue
      if (isCloudProxiedOllamaModel(name, record)) continue

      seen.add(name)
      const sizeBytes =
        typeof record.size === 'number' && Number.isFinite(record.size) && record.size >= 0
          ? record.size
          : 0
      const sizeMb = Math.round(sizeBytes / (1024 * 1024))

      const capabilities = Array.isArray(record.capabilities) ? record.capabilities : []
      const hasVisionCapability = capabilities.some(
        (cap) => typeof cap === 'string' && cap.toLowerCase() === 'vision',
      )
      const visionCapable = isVisionCapableOllamaModel(name) || hasVisionCapability

      models.push({
        name,
        sizeMb,
        visionCapable,
      })
    }

    models.sort((a, b) => {
      if (a.visionCapable !== b.visionCapable) {
        return a.visionCapable ? -1 : 1
      }
      return a.name.localeCompare(b.name)
    })

    return {
      reachable: true,
      baseUrl,
      models,
    }
  } catch (err) {
    const message = controller.signal.aborted
      ? `Timed out waiting for local Ollama at ${baseUrl} after ${timeoutMs}ms.`
      : err instanceof Error && err.message
        ? err.message
        : `Unable to reach local Ollama at ${baseUrl}.`
    return {
      reachable: false,
      baseUrl,
      models: [],
      error: message,
    }
  } finally {
    clearTimeout(timer)
  }
}
