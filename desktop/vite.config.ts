import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import {
  answerMeetingQuestionWithAI,
  summarizeMeetingWithAI,
} from './core/meetingCopilot.js'
import { generateExecutionPlan } from './core/planner.js'
import { analyzeSnipImage } from './core/regionSnip.js'
import { analyzeScreen } from './core/screenAnalyzer.js'
import type { MeetingCopilotMode, SnipMode, Surface, WorkflowDefinition } from './core/types'
import { readEnvValue, transcribeViaConvex, transcribeWithGeminiAudio } from './core/voiceRouter.js'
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

function isMeetingMode(value: unknown): value is MeetingCopilotMode {
  return value === 'meeting' || value === 'study' || value === 'interview'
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
          pathname !== '/api/voice/transcribe' &&
          pathname !== '/api/neura/snip' &&
          pathname !== '/api/neura/meeting-summarize' &&
          pathname !== '/api/neura/meeting-answer'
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

        if (pathname === '/api/neura/snip') {
          const croppedImage =
            typeof body.croppedImage === 'string' ? body.croppedImage.trim() : ''
          if (!croppedImage) {
            sendJson(res, 400, { error: 'Missing required "croppedImage" field.' })
            return
          }

          const prefixMatch = croppedImage.match(DATA_URL_PREFIX_RE)
          const cleanBase64 = prefixMatch
            ? croppedImage.slice(prefixMatch[0].length).trim()
            : croppedImage
          if (!cleanBase64) {
            sendJson(res, 400, { error: 'Cropped image payload is empty.' })
            return
          }

          const apiKey = readGeminiApiKey()
          if (!apiKey) {
            sendJson(res, 400, { error: 'GEMINI_API_KEY is not configured in .env.local.' })
            return
          }

          const mode: SnipMode = body.mode === 'fast' ? 'fast' : 'research'
          const question =
            typeof body.question === 'string' && body.question.trim()
              ? body.question.trim()
              : undefined
          const previousAnswer =
            typeof body.previousAnswer === 'string' && body.previousAnswer.trim()
              ? body.previousAnswer.trim()
              : undefined

          try {
            const result = await analyzeSnipImage({
              croppedImage,
              mode,
              question,
              previousAnswer,
              geminiApiKey: apiKey,
              geminiModel: 'gemini-3.5-flash-lite',
            })
            sendJson(res, 200, result)
          } catch (err) {
            const msg = sanitizeErrorMessage(err, apiKey)
            console.error('[neura/snip] analyze error:', msg)
            sendJson(res, 502, { error: msg })
          }
          return
        }

        if (pathname === '/api/neura/meeting-summarize') {
          const title =
            typeof body.title === 'string' && body.title.trim()
              ? body.title.trim().slice(0, 200)
              : 'Live Session'
          const mode: MeetingCopilotMode = isMeetingMode(body.mode) ? body.mode : 'meeting'
          const rawTranscript = Array.isArray(body.transcript) ? body.transcript : []
          const transcript = rawTranscript
            .map((item) => {
              if (!item || typeof item !== 'object') return null
              const rec = item as Record<string, unknown>
              const text = typeof rec.text === 'string' ? rec.text.trim() : ''
              if (!text) return null
              const timestamp =
                typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp) && rec.timestamp >= 0
                  ? rec.timestamp
                  : Date.now()
              return { text: text.slice(0, 4000), timestamp }
            })
            .filter((item): item is { text: string; timestamp: number } => item !== null)
            .slice(-500)

          const existingTakeaways = Array.isArray(body.existingTakeaways)
            ? body.existingTakeaways
                .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
                .slice(0, 20)
            : undefined
          const existingActions = Array.isArray(body.existingActions)
            ? body.existingActions
                .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
                .slice(0, 40)
            : undefined

          const apiKey = readGeminiApiKey()
          try {
            const result = await summarizeMeetingWithAI({
              title,
              mode,
              transcript,
              existingTakeaways,
              existingActions,
              geminiApiKey: apiKey || undefined,
              geminiModel: 'gemini-3.5-flash-lite',
            })
            sendJson(res, 200, result)
          } catch (err) {
            const msg = sanitizeErrorMessage(err, apiKey)
            console.error('[neura/meeting-summarize] error:', msg)
            sendJson(res, 502, { error: msg })
          }
          return
        }

        if (pathname === '/api/neura/meeting-answer') {
          const question = typeof body.question === 'string' ? body.question.trim() : ''
          if (!question) {
            sendJson(res, 400, { error: 'Missing required "question" field.' })
            return
          }
          const mode: MeetingCopilotMode = isMeetingMode(body.mode) ? body.mode : 'meeting'
          const recentTranscript = Array.isArray(body.recentTranscript)
            ? body.recentTranscript
                .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
                .map((item) => item.trim().slice(0, 4000))
                .slice(-50)
            : []

          const apiKey = readGeminiApiKey()
          try {
            const answer = await answerMeetingQuestionWithAI({
              question: question.slice(0, 2000),
              mode,
              recentTranscript,
              geminiApiKey: apiKey || undefined,
              geminiModel: 'gemini-3.5-flash-lite',
            })
            sendJson(res, 200, answer)
          } catch (err) {
            const msg = sanitizeErrorMessage(err, apiKey)
            console.error('[neura/meeting-answer] error:', msg)
            sendJson(res, 502, { error: msg })
          }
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
