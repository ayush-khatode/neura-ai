import { readFileSync } from 'node:fs'
import type { WorkflowDefinition } from './types'

export type VoiceRoute = 'screen' | 'workflow' | 'plan' | 'agent'

export type VoiceCommandClassification = {
  route: VoiceRoute
  workflowId?: string
  extractedVariables?: Record<string, string>
  cleanedGoal: string
}

const SCREEN_PATTERNS: ReadonlyArray<RegExp> = [
  /\bwhat(?:'s|\s+is|\s+are)?\s+(?:currently\s+)?(?:on|shown\s+on|visible\s+on)\s+(?:my\s+|the\s+)?screen\b/i,
  /\b(?:analyze|analyse|inspect|scan|read|describe|summarize|summarise|check|capture|look\s+at)\s+(?:my\s+|the\s+|this\s+)?screen\b/i,
  /\b(?:explain|diagnose|what(?:'s|\s+is)|what\s+does|why\s+is\s+there)\s+(?:this|the|that|my)?\s*(?:error|warning|exception|crash|dialog|popup|alert|message)\b/i,
  /\b(?:where(?:'s|\s+is|\s+are)|locate|find)\s+(?:the\s+)?(?:.+?)\s+(?:button|icon|link|tab|menu|field|input|control|box|bar|panel|option)\b/i,
  /\bwhat\s+(?:am\s+i\s+looking\s+at|is\s+visible|apps?\s+(?:are|is)\s+open|window\s+is\s+open)\b/i,
  /\bscreen\s+(?:analysis|summary|understanding|reading)\b/i,
]

const PLAN_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:open|launch|start)\s+(?:the\s+)?(?:calculator|textedit|text\s*edit|notes|notepad|brave(?:\s+browser)?|finder|terminal|safari|chrome|google\s+chrome|visual\s+studio\s+code|vs\s*code|spotify|preview|calendar|activity\s+monitor|system\s+settings|system\s+preferences|messages|mail|music|reminders|contacts|maps|photos|spotlight|app)\b/i,
  /\b(?:calculate|compute)\s+.+/i,
  /^\s*(?:type|write|draft|enter)\s+.+/i,
  /\b(?:press|hit|use)\s+(?:command|cmd|control|ctrl|option|alt|shift)\b/i,
  /\b(?:organize|organise|sort|clean\s+up)\s+(?:my\s+|the\s+)?(?:practice\s+)?(?:folder|files|downloads|desktop|documents)\b/i,
  /\b(?:open|launch)\s+\S+.*\b(?:and|then)\b\s+(?:calculate|compute|type|write|search|click|compare|open|press|save|copy|paste)\b/i,
  /\b(?:plan|step\s+by\s+step|multi[- ]step)\b/i,
]

const WORKFLOW_TRIGGER_RE =
  /^(?:please\s+)?(?:(?:repeat|replay)\s+(?:the\s+)?(?:workflow\s+)?|(?:run|execute|start|trigger)\s+(?:the\s+)?workflow\s+|(?:run|execute|start)\s+(?:the\s+)?)/i

const EXPLICIT_WORKFLOW_RE =
  /^(?:please\s+)?(?:repeat|replay|(?:run|execute|start|trigger)\s+(?:the\s+)?workflow)\b/i

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(' ')
    .filter((token) => token.length > 1)
}

function stripTrailingPunctuation(value: string): string {
  return value.trim().replace(/[?.!,;:]+$/, '').trim()
}

function extractVariablesFromTail(
  tail: string,
  workflow: WorkflowDefinition,
): Record<string, string> | undefined {
  const cleanedTail = stripTrailingPunctuation(tail)
  if (!cleanedTail) return undefined

  const extracted: Record<string, string> = {}
  const priceVar = workflow.variables.find((v) =>
    /(?:price|limit|max|budget|cost|amount)/i.test(`${v.key} ${v.label}`),
  )

  // Check explicit key=value pairs first
  const kvMatches = [...cleanedTail.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*"?([^",;]+)"?/g)]
  for (const match of kvMatches) {
    const rawKey = match[1]!.toLowerCase()
    const rawValue = stripTrailingPunctuation(match[2]!)
    const matchedVar = workflow.variables.find(
      (v) => v.key.toLowerCase() === rawKey || normalizeText(v.label) === normalizeText(rawKey),
    )
    if (matchedVar && rawValue) {
      extracted[matchedVar.key] = rawValue
    } else if (rawValue) {
      extracted[match[1]!] = rawValue
    }
  }

  // Check price/limit phrase e.g. "under 4000", "below 5000", "max 3000"
  let remainder = cleanedTail
  if (priceVar && !extracted[priceVar.key]) {
    const priceMatch = remainder.match(
      /\b(?:under|below|max(?:imum)?|up\s+to|less\s+than)\s+(?:inr|rs\.?|usd|\$)?\s*(\d+(?:[.,]\d+)?)\b/i,
    )
    if (priceMatch) {
      extracted[priceVar.key] = priceMatch[1]!.replace(/,/g, '')
      remainder = remainder.replace(priceMatch[0], ' ').replace(/\s+/g, ' ').trim()
    }
  }

  // Check "with <variableName> <value>"
  const withVarMatch = remainder.match(/\bwith\s+([a-zA-Z][a-zA-Z0-9_\s]{0,30}?)\s+(?:as\s+|to\s+|of\s+)?(.+)$/i)
  if (withVarMatch) {
    const candidateName = normalizeText(withVarMatch[1]!)
    const candidateVal = stripTrailingPunctuation(withVarMatch[2]!)
    const matchedVar = workflow.variables.find(
      (v) =>
        v.key.toLowerCase() === candidateName ||
        normalizeText(v.label) === candidateName ||
        normalizeText(v.label).includes(candidateName),
    )
    if (matchedVar && candidateVal) {
      extracted[matchedVar.key] = candidateVal
    }
  }

  // Check primary "for <value>" / "about <value>" / "on <value>" / "with <value>"
  const primaryVar = workflow.variables.find((v) => !extracted[v.key]) ?? workflow.variables[0]
  if (!primaryVar || !extracted[primaryVar.key]) {
    const prepositionMatch = remainder.match(/\b(?:for|about|on|using|with)\s+(.+)$/i)
    if (prepositionMatch) {
      const value = stripTrailingPunctuation(prepositionMatch[1]!)
      if (value && !/^[a-zA-Z_][a-zA-Z0-9_]*\s*=/.test(value)) {
        const key = primaryVar?.key ?? 'topic'
        extracted[key] = value
      }
    }
  }

  return Object.keys(extracted).length > 0 ? extracted : undefined
}

function matchWorkflowCommand(
  cleanedGoal: string,
  workflows: WorkflowDefinition[],
): { workflow: WorkflowDefinition; extractedVariables?: Record<string, string> } | null {
  if (workflows.length === 0) return null

  const hasTrigger = WORKFLOW_TRIGGER_RE.test(cleanedGoal)
  const hasExplicitWorkflowTrigger = EXPLICIT_WORKFLOW_RE.test(cleanedGoal)
  const withoutTrigger = cleanedGoal.replace(WORKFLOW_TRIGGER_RE, '').trim()
  const normGoal = normalizeText(cleanedGoal)
  const normWithoutTrigger = normalizeText(withoutTrigger)

  let bestMatch: {
    workflow: WorkflowDefinition
    score: number
    tail: string
  } | null = null

  for (const wf of workflows) {
    const normName = normalizeText(wf.name)
    if (!normName) continue

    // Exact or prefix match after trigger (or full string match without trigger)
    if (normWithoutTrigger === normName || normGoal === normName) {
      const score = 100 + normName.length
      if (!bestMatch || score > bestMatch.score) {
        bestMatch = { workflow: wf, score, tail: '' }
      }
      continue
    }

    // Substring match of full workflow name inside transcript
    const escapedTokens = normName
      .split(' ')
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('[\\s\\W]+')
    const nameRegex = new RegExp(`\\b${escapedTokens}\\b`, 'i')
    const rawMatch = nameRegex.exec(withoutTrigger) ?? (hasTrigger ? nameRegex.exec(cleanedGoal) : null)

    if (rawMatch) {
      const sourceStr = nameRegex.test(withoutTrigger) ? withoutTrigger : cleanedGoal
      const tail = sourceStr.slice(rawMatch.index + rawMatch[0].length).trim()
      // Allow matching without an explicit trigger only if the workflow name itself appears cleanly
      const score = (hasTrigger ? 90 : 75) + normName.length
      if (!bestMatch || score > bestMatch.score) {
        bestMatch = { workflow: wf, score, tail }
      }
      continue
    }

    // Fuzzy token overlap only when the user explicitly used a workflow replay trigger
    if (hasExplicitWorkflowTrigger) {
      const preTailMatch = withoutTrigger.match(/^(.*?)(\s+\b(?:for|about|on|with|using)\b\s+.+)$/i)
      const candidateName = preTailMatch ? preTailMatch[1]!.trim() : withoutTrigger
      const tail = preTailMatch ? preTailMatch[2]!.trim() : ''
      const candidateTokens = tokenize(candidateName)
      const wfTokens = tokenize(wf.name)

      if (candidateTokens.length > 0 && wfTokens.length > 0) {
        const wfTokenSet = new Set(wfTokens)
        const overlap = candidateTokens.filter((t) => wfTokenSet.has(t)).length
        const ratio = overlap / Math.max(candidateTokens.length, wfTokens.length)
        if (overlap >= 2 && ratio >= 0.5) {
          const score = 50 + Math.round(ratio * 30) + overlap
          if (!bestMatch || score > bestMatch.score) {
            bestMatch = { workflow: wf, score, tail }
          }
        }
      }
    }
  }

  if (!bestMatch) return null
  const extractedVariables = extractVariablesFromTail(bestMatch.tail, bestMatch.workflow)
  return {
    workflow: bestMatch.workflow,
    extractedVariables,
  }
}

export function classifyVoiceCommand(
  transcript: string,
  workflows: WorkflowDefinition[] = [],
): VoiceCommandClassification {
  const cleanedGoal = transcript.trim().replace(/\s+/g, ' ')
  if (!cleanedGoal) {
    return { route: 'agent', cleanedGoal: '' }
  }

  // 1. Check screen understanding queries
  if (SCREEN_PATTERNS.some((pattern) => pattern.test(cleanedGoal))) {
    return {
      route: 'screen',
      cleanedGoal,
    }
  }

  // 2. Check saved workflow replay commands
  const workflowMatch = matchWorkflowCommand(cleanedGoal, workflows)
  if (workflowMatch) {
    return {
      route: 'workflow',
      workflowId: workflowMatch.workflow.id,
      ...(workflowMatch.extractedVariables
        ? { extractedVariables: workflowMatch.extractedVariables }
        : {}),
      cleanedGoal,
    }
  }

  // 3. Check desktop / app / multi-step planning commands
  if (PLAN_PATTERNS.some((pattern) => pattern.test(cleanedGoal))) {
    return {
      route: 'plan',
      cleanedGoal,
    }
  }

  // 4. Default to direct agent execution
  return {
    route: 'agent',
    cleanedGoal,
  }
}

function validateConvexEndpoint(convexUrl: string): string {
  const trimmed = convexUrl.trim()
  if (!trimmed) {
    throw new Error('Voice transcription fallback is not configured.')
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid cloud transcription endpoint configuration.')
  }

  if (parsed.username || parsed.password) {
    throw new Error('Invalid cloud transcription endpoint configuration.')
  }

  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')

  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Cloud transcription requires an HTTPS endpoint.')
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '')
  return `${parsed.origin}${normalizedPath}/api/action`
}

export async function transcribeViaConvex(
  audio: ArrayBuffer,
  convexUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const endpoint = validateConvexEndpoint(convexUrl)
  const encodedAudio = Buffer.from(audio).toString('base64')

  const timeoutSignal = AbortSignal.timeout(18_000)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: 'voice:transcribe',
        args: { audio: { $bytes: encodedAudio } },
        format: 'convex_encoded_json',
      }),
      redirect: 'error',
      signal: combinedSignal,
    })
  } catch (err) {
    if (
      (err instanceof DOMException && err.name === 'TimeoutError') ||
      (combinedSignal.aborted &&
        combinedSignal.reason instanceof DOMException &&
        combinedSignal.reason.name === 'TimeoutError')
    ) {
      throw new Error('Transcription timed out. Try a shorter clip.')
    }
    if (signal?.aborted) {
      throw new Error('Voice transcription was cancelled.')
    }
    // Never expose the URL, headers, credentials, or upstream error payload.
    throw new Error('Voice transcription is unavailable. Please try again later.')
  }

  if (!response.ok) {
    throw new Error('Voice transcription is unavailable. Please try again later.')
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('The transcription service returned an invalid response.')
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('The transcription service returned an invalid response.')
  }

  const record = payload as {
    status?: unknown
    value?: unknown
  }

  if (record.status === 'error') {
    throw new Error('Voice transcription failed. Please try again.')
  }

  const value = record.value
  if (!value || typeof value !== 'object' || !('text' in value) || typeof value.text !== 'string') {
    throw new Error('The transcription service returned an invalid response.')
  }

  const text = value.text.trim()
  if (!text) {
    throw new Error('No speech detected. Please try again.')
  }

  return text
}

const VALID_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export const GEMINI_AUDIO_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
] as const

const NON_SPEECH_TRANSCRIPT_RE =
  /^(?:[<(\[](?:\s*(?:noise|silence|inaudible|background\s*noise|music|static|blank_audio|no\s*speech)\s*)[>)\]]|[.\s,!?-]+)$/i

export async function transcribeWithGeminiAudio(
  audio: ArrayBuffer | string,
  apiKey: string,
  options?: { model?: string; signal?: AbortSignal },
): Promise<string> {
  const trimmedKey = apiKey.trim()
  if (!trimmedKey) {
    throw new Error('Missing Gemini API key for voice transcription.')
  }

  const audioBase64 =
    typeof audio === 'string' ? audio.trim() : Buffer.from(audio).toString('base64')
  if (!audioBase64) {
    throw new Error('Audio clip is empty.')
  }

  const requestedModel = options?.model?.trim()
  const validRequested =
    requestedModel && /^gemini-[a-zA-Z0-9._-]{1,96}$/.test(requestedModel)
      ? requestedModel
      : GEMINI_AUDIO_FALLBACK_MODELS[0]
  const candidates = [
    validRequested,
    ...GEMINI_AUDIO_FALLBACK_MODELS.filter((m) => m !== validRequested),
  ]

  let lastError = 'Gemini audio transcription failed.'
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i]!
    const timeoutSignal = AbortSignal.timeout(25_000)
    const combinedSignal = options?.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal

    let res: Response
    try {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': trimmedKey },
          redirect: 'error',
          signal: combinedSignal,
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
    } catch (err) {
      if (options?.signal?.aborted) {
        throw new Error('Voice transcription was cancelled.')
      }
      const isTimeout =
        (err instanceof DOMException && err.name === 'TimeoutError') ||
        (combinedSignal.aborted &&
          combinedSignal.reason instanceof DOMException &&
          combinedSignal.reason.name === 'TimeoutError')
      lastError = isTimeout
        ? `Gemini audio transcription timed out on ${model}.`
        : 'Unable to reach Gemini audio transcription service.'
      if (i < candidates.length - 1) {
        continue
      }
      throw new Error(lastError)
    }

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Gemini audio authentication failed (HTTP ${res.status}). Check your Gemini API key in Settings.`,
      )
    }

    if (res.status === 503 || res.status === 429 || res.status === 404) {
      lastError =
        res.status === 404
          ? `Gemini audio model "${model}" is unavailable (HTTP 404).`
          : `Gemini audio service temporarily overloaded (HTTP ${res.status}).`
      if (i < candidates.length - 1) {
        continue
      }
      throw new Error(lastError)
    }

    if (!res.ok) {
      throw new Error(`Gemini audio transcription failed (HTTP ${res.status}).`)
    }

    let data: {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
    }
    try {
      data = (await res.json()) as typeof data
    } catch {
      lastError = 'Gemini audio returned an invalid response.'
      if (i < candidates.length - 1) continue
      throw new Error(lastError)
    }

    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text!.trim())
      .join(' ')
      .trim()

    if (!text || NON_SPEECH_TRANSCRIPT_RE.test(text)) {
      throw new Error('No speech detected. Speak clearly and try again.')
    }
    return text
  }

  throw new Error(lastError)
}

export function readEnvValue(filePath: string, key: string): string {
  if (!VALID_ENV_KEY_RE.test(key)) return ''

  let content: string
  try {
    content = readFileSync(filePath, 'utf8')
  } catch {
    return ''
  }

  const lines = content.split(/\r?\n/)
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const line = trimmed.startsWith('export ') ? trimmed.slice('export '.length).trim() : trimmed
    const eqIndex = line.indexOf('=')
    if (eqIndex <= 0) continue

    const entryKey = line.slice(0, eqIndex).trim()
    if (entryKey !== key) continue

    let rawValue = line.slice(eqIndex + 1).trim()
    if (!rawValue) return ''

    if (
      (rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'") && rawValue.length >= 2)
    ) {
      rawValue = rawValue.slice(1, -1)
    } else {
      const commentIdx = rawValue.indexOf(' #')
      if (commentIdx >= 0) {
        rawValue = rawValue.slice(0, commentIdx).trim()
      }
    }

    return rawValue.trim()
  }

  return ''
}
