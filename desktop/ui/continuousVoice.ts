import { encodeClip, sampleRate } from '../../src/wav'
import { VadStateMachine, computeRmsEnergy } from '../core/wakeWord'

export type ContinuousVoicePhase =
  | 'off'
  | 'listening'
  | 'capturing'
  | 'transcribing'
  | 'paused_busy'
  | 'error'

export type ContinuousVoiceState = {
  active: boolean
  phase: ContinuousVoicePhase
  level: number
  lastHeard: string
  error: string | null
}

export type ContinuousVoiceControllerOptions = {
  transcribeWav: (wavAudio: ArrayBuffer) => Promise<string>
  onCommand: (transcript: string) => Promise<void> | void
  onStateChange?: (state: ContinuousVoiceState) => void
  onBargeIn?: () => void
  vadThreshold?: number
  minSpeechMs?: number
  silenceTimeoutMs?: number
  maxUtteranceMs?: number
  resumeCooldownMs?: number
}

export type ContinuousVoiceController = {
  start: () => Promise<ContinuousVoiceState>
  stop: () => void
  getState: () => ContinuousVoiceState
  setBusy: (busy: boolean) => void
  setAssistantSpeaking: (speaking: boolean) => void
}

async function decodeChunksToWav(chunks: Blob[]): Promise<ArrayBuffer> {
  const decoder = new OfflineAudioContext(1, 1, sampleRate)
  const raw = await new Blob(chunks).arrayBuffer()
  const buffer = await decoder.decodeAudioData(raw)
  return encodeClip(buffer.getChannelData(0))
}

export function createContinuousVoiceController(
  options: ContinuousVoiceControllerOptions,
): ContinuousVoiceController {
  const {
    transcribeWav,
    onCommand,
    onStateChange,
    onBargeIn,
    vadThreshold = 0.022,
    minSpeechMs = 240,
    silenceTimeoutMs = 1050,
    maxUtteranceMs = 10_000,
    resumeCooldownMs = 450,
  } = options

  let state: ContinuousVoiceState = {
    active: false,
    phase: 'off',
    level: 0,
    lastHeard: '',
    error: null,
  }

  let externalBusy = false
  let assistantSpeaking = false
  let processingUtterance = false
  let cooldownUntil = 0

  let mediaStream: MediaStream | null = null
  let audioContext: AudioContext | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let maxUtteranceTimer: ReturnType<typeof setTimeout> | null = null
  let mediaRecorder: MediaRecorder | null = null
  let recordedChunks: Blob[] = []

  const vad = new VadStateMachine({
    threshold: vadThreshold,
    minSpeechMs,
    silenceTimeoutMs,
  })

  function emit(patch?: Partial<ContinuousVoiceState>): ContinuousVoiceState {
    if (patch) {
      state = { ...state, ...patch }
    }
    const snapshot = { ...state }
    onStateChange?.(snapshot)
    return snapshot
  }

  function clearMaxTimer() {
    if (maxUtteranceTimer !== null) {
      clearTimeout(maxUtteranceTimer)
      maxUtteranceTimer = null
    }
  }

  function cleanupAudio() {
    clearMaxTimer()
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (mediaRecorder) {
      try {
        if (mediaRecorder.state !== 'inactive') {
          mediaRecorder.onstop = null
          mediaRecorder.stop()
        }
      } catch {
        // Ignore recorder cleanup errors
      }
      mediaRecorder = null
    }
    recordedChunks = []
    if (audioContext) {
      void audioContext.close().catch(() => {})
      audioContext = null
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop())
      mediaStream = null
    }
    vad.reset()
  }

  function isSpeechSynthSpeaking(): boolean {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false
    return Boolean(window.speechSynthesis.speaking)
  }

  function isPausedByActivity(now: number): boolean {
    return (
      externalBusy ||
      processingUtterance ||
      assistantSpeaking ||
      isSpeechSynthSpeaking() ||
      now < cooldownUntil
    )
  }

  function startUtteranceCapture() {
    if (!mediaStream || typeof MediaRecorder === 'undefined') return
    if (mediaRecorder && mediaRecorder.state === 'recording') return
    try {
      recordedChunks = []
      const recorder = new MediaRecorder(mediaStream)
      mediaRecorder = recorder
      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunks.push(ev.data)
        }
      }
      recorder.start()
      emit({ phase: 'capturing', error: null })
      clearMaxTimer()
      maxUtteranceTimer = setTimeout(() => {
        if (state.active && mediaRecorder === recorder && recorder.state === 'recording') {
          vad.reset()
          finishUtteranceCapture()
        }
      }, maxUtteranceMs)
    } catch {
      mediaRecorder = null
    }
  }

  function finishUtteranceCapture() {
    clearMaxTimer()
    const recorder = mediaRecorder
    if (!recorder || recorder.state === 'inactive') return

    recorder.onstop = () => {
      const chunks = recordedChunks
      recordedChunks = []
      mediaRecorder = null
      if (!state.active || chunks.length === 0) {
        if (state.active && !processingUtterance) {
          emit({ phase: externalBusy ? 'paused_busy' : 'listening' })
        }
        return
      }

      processingUtterance = true
      emit({ phase: 'transcribing', error: null })

      void (async () => {
        try {
          const wav = await decodeChunksToWav(chunks)
          if (!state.active) return
          const rawTranscript = await transcribeWav(wav)
          if (!state.active) return
          const cleaned = rawTranscript.trim()
          if (cleaned) {
            emit({ lastHeard: cleaned, phase: 'paused_busy', error: null })
            await onCommand(cleaned)
          }
        } catch (err) {
          if (!state.active) return
          const msg = err instanceof Error ? err.message : 'Voice transcription failed.'
          emit({ error: msg })
        } finally {
          processingUtterance = false
          cooldownUntil = Date.now() + resumeCooldownMs
          vad.reset()
          if (state.active) {
            emit({ phase: externalBusy ? 'paused_busy' : 'listening' })
          }
        }
      })()
    }

    try {
      recorder.stop()
    } catch {
      mediaRecorder = null
      recordedChunks = []
    }
  }

  async function start(): Promise<ContinuousVoiceState> {
    if (state.active) return { ...state }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === 'undefined' ||
      typeof MediaRecorder === 'undefined' ||
      typeof OfflineAudioContext === 'undefined'
    ) {
      return emit({
        active: false,
        phase: 'error',
        error: 'Continuous voice requires microphone access in Electron or a supported browser.',
      })
    }

    emit({ active: true, phase: 'listening', error: null, level: 0 })

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (!state.active) {
        stream.getTracks().forEach((t) => t.stop())
        return { ...state }
      }

      mediaStream = stream
      const ctx = new AudioContext()
      audioContext = ctx
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {})
      }

      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      source.connect(analyser)

      const buffer = new Float32Array(analyser.fftSize)
      vad.reset()

      pollTimer = setInterval(() => {
        if (!state.active) return
        const now = Date.now()
        analyser.getFloatTimeDomainData(buffer)
        const rms = computeRmsEnergy(buffer)

        if (isPausedByActivity(now)) {
          // If the assistant is speaking and user speaks loudly, allow barge-in to cancel speech.
          if ((assistantSpeaking || isSpeechSynthSpeaking()) && !externalBusy && !processingUtterance && rms > vadThreshold * 1.9) {
            assistantSpeaking = false
            onBargeIn?.()
            cooldownUntil = 0
          } else {
            if (state.phase !== 'transcribing' && state.phase !== 'paused_busy') {
              emit({ phase: 'paused_busy', level: 0 })
            }
            vad.reset()
            return
          }
        }

        if (state.phase === 'paused_busy') {
          emit({ phase: 'listening', level: rms })
        }

        const event = vad.process(rms, now)
        if (event === 'speech_start') {
          startUtteranceCapture()
        } else if (event === 'utterance_end') {
          finishUtteranceCapture()
        }
      }, 50)

      return emit({ active: true, phase: externalBusy ? 'paused_busy' : 'listening', error: null })
    } catch (err) {
      cleanupAudio()
      const isDenied =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
      return emit({
        active: false,
        phase: 'error',
        error: isDenied
          ? 'Microphone permission was denied. Enable Microphone access in System Settings.'
          : err instanceof Error
            ? err.message
            : 'Unable to start continuous voice listening.',
      })
    }
  }

  function stop() {
    cleanupAudio()
    processingUtterance = false
    cooldownUntil = 0
    emit({ active: false, phase: 'off', level: 0, error: null })
  }

  return {
    start,
    stop,
    getState: () => ({ ...state }),
    setBusy: (busy: boolean) => {
      externalBusy = busy
      if (!busy) {
        cooldownUntil = Date.now() + resumeCooldownMs
        vad.reset()
      }
      if (state.active && !processingUtterance) {
        emit({ phase: busy ? 'paused_busy' : 'listening' })
      }
    },
    setAssistantSpeaking: (speaking: boolean) => {
      assistantSpeaking = speaking
      if (!speaking) {
        cooldownUntil = Date.now() + resumeCooldownMs
        vad.reset()
      }
    },
  }
}
