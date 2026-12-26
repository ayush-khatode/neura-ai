import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { generateExecutionPlan } from './core/planner.js'
import { analyzeScreen } from './core/screenAnalyzer.js'
import type { Surface, WorkflowDefinition } from './core/types'
import { readEnvValue, transcribeViaConvex } from './core/voiceRouter.js'
import { transcribeClip } from '../server/assemblyai.js'
import { isVoiceClip } from '../src/wav.js'

const desktopDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(desktopDir, '..')

const MAX_BODY_BYTES = 12 * 1024 * 1024
const DATA_URL_PREFIX_RE = /^data:image\/[a-zA-Z0-9.+-]+;base64,/

function readGeminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    readEnvValue(path.resolve(repoRoot, '.env.local'), 'GEMINI_API_KEY')
  )
}

function readAssemblyApiKey(): string {
  return (
    process.env.ASSEMBLYAI_API_KEY?.trim() ||
    readEnvValue(path.resolve(repoRoot, '.env.local'), 'ASSEMBLYAI_API_KEY')
  )
}

function readConvexUrl(): string {
  return (
    process.env.VITE_CONVEX_URL?.trim() ||
    readEnvValue(path.resolve(repoRoot, '.env.local'), 'VITE_CONVEX_URL')
  )
}

async function transcribeWithGeminiAudio(audioBase64: string, apiKey: string): Promise<string> {
  const models = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite']
  let lastError = 'Gemini audio transcription failed.'
  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        signal: AbortSignal.timeout(25_000),
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: 'Transcribe the spoken audio verbatim as plain text. Return ONLY the spoken words with no quotes, labels, or commentary. If there is no intelligible speech, return an empty string.',
                },
                { inlineData: { mimeType: 'audio/wav', data: audioBase64 } },
              ],
            },
          ],
          generationConfig: { maxOutputTokens: 256 },
        }),
      },
    )
    if (res.status === 503 || res.status === 429) {
      lastError = `Gemini audio service temporarily overloaded (HTTP ${res.status}).`
      continue
    }
    if (!res.ok) {
      throw new Error(`Gemini audio transcription failed (HTTP ${res.status}).`)
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
    }
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text!.trim())
      .join(' ')
      .trim()
    if (!text) throw new Error('No speech detected. Speak clearly and try again.')
    return text
  }
  throw new Error(lastError)
}

function sanitizeErrorMessage(err: unknown, apiKey?: string): string {
  const raw = err instanceof Error ? err.message : 'Upstream request failed.'
  let cleaned = apiKey ? raw.replaceAll(apiKey, '[REDACTED]') : raw
  cleaned = cleaned
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, '[REDACTED]')
    .replace(/\bBearer\s+[0-9A-Za-z._-]{8,}\b/gi, 'Bearer [REDACTED]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .trim()
  return (cleaned || 'Upstream request failed.').slice(0, 400)
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  if (res.writableEnded) return
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(payload))
}

class PayloadTooLargeError extends Error {}
class InvalidJsonError extends Error {}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers['content-length']
    if (typeof contentLengthHeader === 'string') {
      const declared = Number.parseInt(contentLengthHeader, 10)
      if (Number.isFinite(declared) && declared > maxBytes) {
        reject(new PayloadTooLargeError(`Request body exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`))
        return
      }
    }

    const chunks: Buffer[] = []
    let totalBytes = 0
    let settled = false

    const fail = (error: Error) => {
      if (settled) return
      settled = true
      reject(error)
    }

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      totalBytes += buf.byteLength
      if (totalBytes > maxBytes) {
        fail(
          new PayloadTooLargeError(
            `Request body exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
          ),
        )
        req.resume()
        return
      }
      chunks.push(buf)
    })

    req.on('error', (err) => {
      fail(err instanceof Error ? err : new Error('Failed to read request body.'))
    })

    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim()
        if (!raw) {
          resolve({})
          return
        }
        const parsed: unknown = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new InvalidJsonError('Request body must be a JSON object.'))
          return
        }
        resolve(parsed as Record<string, unknown>)
      } catch {
        reject(new InvalidJsonError('Request body contains invalid JSON.'))
      }
    })
  })
}

function isSurface(value: unknown): value is Surface {
  return value === 'browser' || value === 'mac' || value === 'folder'
}

function neuraLocalApiPlugin(): Plugin {
  return {
    name: 'neura-local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0]
        if (
          pathname !== '/api/vision/analyze' &&
          pathname !== '/api/planner/plan' &&
          pathname !== '/api/voice/transcribe'
        ) {
          next()
          return
        }

        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method not allowed. Use POST.' })
          return
        }

        let body: Record<string, unknown>
        try {
          body = await readJsonBody(req, MAX_BODY_BYTES)
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            sendJson(res, 413, { error: err.message })
            return
          }
          sendJson(res, 400, {
            error: err instanceof InvalidJsonError ? err.message : 'Unable to read request body.',
          })
          return
        }

        if (pathname === '/api/vision/analyze') {
          const rawImage = typeof body.image === 'string' ? body.image.trim() : ''
          if (!rawImage) {
            sendJson(res, 400, { error: 'Missing required "image" field.' })
            return
          }

          const prefixMatch = rawImage.match(DATA_URL_PREFIX_RE)
          const cleanBase64 = prefixMatch ? rawImage.slice(prefixMatch[0].length).trim() : rawImage
          if (!cleanBase64) {
            sendJson(res, 400, { error: 'Image payload is empty.' })
            return
          }

          const apiKey = readGeminiApiKey()
          if (!apiKey) {
            sendJson(res, 400, { error: 'GEMINI_API_KEY is not configured in .env.local.' })
            return
          }

          const sourceName =
            typeof body.sourceName === 'string' && body.sourceName.trim()
              ? body.sourceName.trim()
              : 'Screen Capture'
          const question =
            typeof body.question === 'string' && body.question.trim()
              ? body.question.trim()
              : undefined

          try {
            const analysis = await analyzeScreen({
              sourceName,
              image: rawImage,
              question,
              provider: 'gemini',
              model: 'gemini-3.5-flash-lite',
              apiKey,
            })

            const displayImage = analysis.image.startsWith('data:image/')
              ? analysis.image
              : rawImage.startsWith('data:image/')
                ? rawImage
                : `data:image/png;base64,${cleanBase64}`

            sendJson(res, 200, {
              ...analysis,
              image: displayImage,
            })
          } catch (err) {
            const msg = sanitizeErrorMessage(err, apiKey)
            console.error('[neura/vision] analyze error:', msg)
            sendJson(res, 502, { error: msg })
          }
          return
        }

        if (pathname === '/api/voice/transcribe') {
          const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : ''
          if (!audioBase64) {
            sendJson(res, 400, { error: 'Missing required "audioBase64" field.' })
            return
          }
          const buf = Buffer.from(audioBase64, 'base64')
          const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
          if (!isVoiceClip(arrayBuffer)) {
            sendJson(res, 400, {
              error: 'Use a mono 16 kHz PCM16 WAV clip of up to five seconds.',
            })
            return
          }

          const assemblyKey = readAssemblyApiKey()
          const convexUrl = readConvexUrl()
          const geminiKey = readGeminiApiKey()

          try {
            if (assemblyKey) {
              try {
                const text = await transcribeClip(arrayBuffer, assemblyKey)
                sendJson(res, 200, { text, provider: 'assemblyai' })
                return
              } catch (err) {
                if (!convexUrl && !geminiKey) throw err
              }
            }
            if (convexUrl) {
              try {
                const text = await transcribeViaConvex(arrayBuffer, convexUrl)
                sendJson(res, 200, { text, provider: 'convex-assemblyai' })
                return
              } catch (convexErr) {
                if (!geminiKey) throw convexErr
              }
            }
            if (geminiKey) {
              const text = await transcribeWithGeminiAudio(audioBase64, geminiKey)
              sendJson(res, 200, { text, provider: 'gemini-audio' })
              return
            }
            sendJson(res, 400, {
              error: 'Configure ASSEMBLYAI_API_KEY, VITE_CONVEX_URL, or GEMINI_API_KEY in .env.local.',
            })
          } catch (err) {
            const msg = sanitizeErrorMessage(err, assemblyKey || geminiKey)
            console.error('[neura/voice] transcribe error:', msg)
            sendJson(res, 502, { error: msg })
          }
          return
        }

        // POST /api/planner/plan
        const goal = typeof body.goal === 'string' ? body.goal.trim() : ''
        if (!goal) {
          sendJson(res, 400, { error: 'Missing required "goal" field.' })
          return
        }

        const surface = isSurface(body.surface) ? body.surface : undefined
        const workflows = Array.isArray(body.workflows)
          ? (body.workflows as WorkflowDefinition[])
          : undefined
        const apiKey = readGeminiApiKey()

        try {
          const plan = await generateExecutionPlan({
            goal,
            surface,
            workflows,
            provider: apiKey ? 'gemini' : 'direct',
            model: 'gemini-3.5-flash-lite',
            apiKey: apiKey || undefined,
          })
          sendJson(res, 200, plan)
        } catch (err) {
          const message = sanitizeErrorMessage(err, apiKey)
          const status = /blocked unsafe|must not be empty/i.test(message) ? 400 : 502
          sendJson(res, status, { error: message })
        }
      })
    },
  }
}

export default defineConfig({
  root: path.resolve(desktopDir, 'ui'),
  base: './',
  plugins: [react(), neuraLocalApiPlugin()],
  build: {
    outDir: path.resolve(repoRoot, 'dist-desktop/ui'),
    emptyOutDir: true,
  },
  server: {
    port: 5174,
    fs: {
      allow: [repoRoot],
    },
  },
})
