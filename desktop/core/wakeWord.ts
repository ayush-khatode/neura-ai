export type WakeCommandMatch = {
  matched: boolean
  wakePhrase: string | null
  command: string
}

export type VadEvent = 'idle' | 'speech_start' | 'speaking' | 'utterance_end'

export type VadOptions = {
  threshold?: number
  minSpeechMs?: number
  silenceTimeoutMs?: number
}

const NEURA_VARIANTS = '(?:neura|nura|neural|nora|newra|nyura)'
const WAKE_PREFIX = '(?:hey|ok|okay|hi)'

// Matches:
// 1. "<Hey|OK|Okay|Hi> <NEURA or fuzzy variant>" at start or mid-sentence
// 2. "<NEURA or fuzzy variant>," / ":" / "!" at start or mid-sentence
const WAKE_PATTERN = new RegExp(
  `(?:^|[^\\p{L}\\p{N}_])((?:${WAKE_PREFIX}[\\s,]+${NEURA_VARIANTS}\\b)|(?:${NEURA_VARIANTS}[,:!]))`,
  'iu',
)

// Also accept standalone "NEURA" (and close non-word-colliding variants) as an entire utterance
const STANDALONE_WAKE_PATTERN = /^\s*(neura|nura|newra|nyura)[,:.!?]?\s*$/i

export function extractWakeCommand(transcript: string): WakeCommandMatch {
  if (typeof transcript !== 'string') {
    return { matched: false, wakePhrase: null, command: '' }
  }

  const trimmed = transcript.trim()
  if (!trimmed) {
    return { matched: false, wakePhrase: null, command: '' }
  }

  const match = WAKE_PATTERN.exec(trimmed)
  if (match && match[1]) {
    const wakePhrase = match[1].trim()
    const matchEnd = match.index + match[0].length
    const rawAfter = trimmed.slice(matchEnd)
    const command = rawAfter.replace(/^[\s,:;.\-–—!?]+/, '').trim()
    return {
      matched: true,
      wakePhrase,
      command,
    }
  }

  const standalone = STANDALONE_WAKE_PATTERN.exec(trimmed)
  if (standalone && standalone[1]) {
    return {
      matched: true,
      wakePhrase: standalone[1].trim(),
      command: '',
    }
  }

  return { matched: false, wakePhrase: null, command: '' }
}

export function computeRmsEnergy(samples: Float32Array): number {
  if (!samples || samples.length === 0) {
    return 0
  }

  let sumSquares = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]
    if (Number.isFinite(sample)) {
      sumSquares += sample * sample
    }
  }

  return Math.sqrt(sumSquares / samples.length)
}

export class VadStateMachine {
  readonly threshold: number
  readonly minSpeechMs: number
  readonly silenceTimeoutMs: number

  private phase: 'idle' | 'onset' | 'speaking' = 'idle'
  private speechStartAt: number | null = null
  private silenceStartAt: number | null = null
  private lastEvent: VadEvent = 'idle'

  constructor(options: VadOptions = {}) {
    this.threshold = options.threshold ?? 0.025
    this.minSpeechMs = options.minSpeechMs ?? 280
    this.silenceTimeoutMs = options.silenceTimeoutMs ?? 1100
  }

  process(input: number | Float32Array, timestampMs: number): VadEvent {
    const energy = typeof input === 'number' ? input : computeRmsEnergy(input)
    const isVoice = Number.isFinite(energy) && energy >= this.threshold

    if (this.phase === 'idle') {
      if (isVoice) {
        this.speechStartAt = timestampMs
        this.silenceStartAt = null
        if (this.minSpeechMs <= 0) {
          this.phase = 'speaking'
          this.lastEvent = 'speech_start'
          return this.lastEvent
        }
        this.phase = 'onset'
      }
      this.lastEvent = 'idle'
      return this.lastEvent
    }

    if (this.phase === 'onset') {
      if (isVoice) {
        if (this.speechStartAt !== null && timestampMs - this.speechStartAt >= this.minSpeechMs) {
          this.phase = 'speaking'
          this.silenceStartAt = null
          this.lastEvent = 'speech_start'
          return this.lastEvent
        }
        this.lastEvent = 'idle'
        return this.lastEvent
      }

      // Transient noise below minSpeechMs — reset to idle
      this.phase = 'idle'
      this.speechStartAt = null
      this.silenceStartAt = null
      this.lastEvent = 'idle'
      return this.lastEvent
    }

    // phase === 'speaking'
    if (isVoice) {
      this.silenceStartAt = null
      this.lastEvent = 'speaking'
      return this.lastEvent
    }

    if (this.silenceStartAt === null) {
      this.silenceStartAt = timestampMs
    }

    if (timestampMs - this.silenceStartAt >= this.silenceTimeoutMs) {
      this.phase = 'idle'
      this.speechStartAt = null
      this.silenceStartAt = null
      this.lastEvent = 'utterance_end'
      return this.lastEvent
    }

    this.lastEvent = 'speaking'
    return this.lastEvent
  }

  getState(): VadEvent {
    return this.lastEvent
  }

  isSpeaking(): boolean {
    return this.phase === 'speaking'
  }

  reset(): void {
    this.phase = 'idle'
    this.speechStartAt = null
    this.silenceStartAt = null
    this.lastEvent = 'idle'
  }
}
