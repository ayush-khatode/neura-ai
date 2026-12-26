import { VadStateMachine, computeRmsEnergy, extractWakeCommand } from '../core/wakeWord'

export type WakeListenerMode = 'speech-api' | 'vad-clip' | 'unsupported'

export type WakeListenerState = {
  active: boolean
  listening: boolean
  mode: WakeListenerMode
  lastHeard: string
  error: string | null
}

export type WakeWordControllerOptions = {
  onWakeCommand: (command: string, transcript: string, wakePhrase: string | null) => void
  onBargeIn?: () => void
  onStateChange?: (state: WakeListenerState) => void
  transcribeClip?: (audioBlob: Blob) => Promise<string>
  lang?: string
  vadThreshold?: number
  minSpeechMs?: number
  silenceTimeoutMs?: number
}

export type WakeWordController = {
  start: () => Promise<WakeListenerState>
  stop: () => void
  getState: () => WakeListenerState
  setAssistantSpeaking: (speaking: boolean) => void
}

type SpeechRecognitionAlternativeLike = {
  transcript: string
  confidence?: number
}

type SpeechRecognitionResultLike = {
  isFinal: boolean
  length: number
  [index: number]: SpeechRecognitionAlternativeLike | undefined
}

type SpeechRecognitionEventLike = {
  resultIndex: number
  results: {
    length: number
    [index: number]: SpeechRecognitionResultLike | undefined
  }
}

type SpeechRecognitionErrorEventLike = {
  error: string
  message?: string
}

type SpeechRecognitionLike = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onstart: (() => void) | null
  onspeechstart: (() => void) | null
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') {
    return null
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}

function canUseVadClip(transcribeClip?: (audioBlob: Blob) => Promise<string>): boolean {
  return (
    typeof transcribeClip === 'function' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof AudioContext !== 'undefined'
  )
}

function detectMode(transcribeClip?: (audioBlob: Blob) => Promise<string>): WakeListenerMode {
  if (getSpeechRecognitionCtor()) {
    return 'speech-api'
  }
  if (canUseVadClip(transcribeClip)) {
    return 'vad-clip'
  }
  return 'unsupported'
}

export function createWakeWordController(options: WakeWordControllerOptions): WakeWordController {
  const {
    onWakeCommand,
    onBargeIn,
    onStateChange,
    transcribeClip,
    lang = 'en-US',
    vadThreshold = 0.025,
    minSpeechMs = 280,
    silenceTimeoutMs = 1100,
  } = options

  let state: WakeListenerState = {
    active: false,
    listening: false,
    mode: detectMode(transcribeClip),
    lastHeard: '',
    error: null,
  }

  let assistantSpeaking = false
  let recognition: SpeechRecognitionLike | null = null
  let restartTimer: ReturnType<typeof setTimeout> | null = null
  let interimTimer: ReturnType<typeof setTimeout> | null = null
  let lastDispatchedKey = ''
  let lastDispatchedAt = 0

  // VAD clip fallback resources
  let mediaStream: MediaStream | null = null
  let audioContext: AudioContext | null = null
  let vadPollTimer: ReturnType<typeof setInterval> | null = null
  let mediaRecorder: MediaRecorder | null = null
  let recordedChunks: Blob[] = []
  const vad = new VadStateMachine({
    threshold: vadThreshold,
    minSpeechMs,
    silenceTimeoutMs,
  })

  function emitState(): WakeListenerState {
    const snapshot: WakeListenerState = { ...state }
    onStateChange?.(snapshot)
    return snapshot
  }

  function updateState(patch: Partial<WakeListenerState>): WakeListenerState {
    state = { ...state, ...patch }
    return emitState()
  }

  function checkAndTriggerBargeIn(): void {
    const synth =
      typeof window !== 'undefined' && 'speechSynthesis' in window
        ? window.speechSynthesis
        : undefined
    const isSpeakingNow = assistantSpeaking || Boolean(synth?.speaking)
    if (!isSpeakingNow) {
      return
    }
    assistantSpeaking = false
    try {
      synth?.cancel()
    } catch {
      // Ignore synthesis cancel errors in restricted environments
    }
    onBargeIn?.()
  }

  function dispatchWakeMatch(transcript: string): boolean {
    const match = extractWakeCommand(transcript)
    if (!match.matched) {
      return false
    }
    const now = Date.now()
    const key = `${(match.wakePhrase ?? '').toLowerCase()}::${match.command.toLowerCase()}`
    if (key === lastDispatchedKey && now - lastDispatchedAt < 1800) {
      return true
    }
    lastDispatchedKey = key
    lastDispatchedAt = now
    onWakeCommand(match.command, transcript.trim(), match.wakePhrase)
    return true
  }

  function clearTimers(): void {
    if (restartTimer !== null) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    if (interimTimer !== null) {
      clearTimeout(interimTimer)
      interimTimer = null
    }
    if (vadPollTimer !== null) {
      clearInterval(vadPollTimer)
      vadPollTimer = null
    }
  }

  function cleanupVadResources(): void {
    if (mediaRecorder) {
      try {
        if (mediaRecorder.state !== 'inactive') {
          mediaRecorder.ondataavailable = null
          mediaRecorder.onstop = null
          mediaRecorder.stop()
        }
      } catch {
        // Ignore recorder teardown errors
      }
      mediaRecorder = null
    }
    recordedChunks = []

    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop()
        } catch {
          // Ignore track stop errors
        }
      }
      mediaStream = null
    }

    if (audioContext) {
      const ctx = audioContext
      audioContext = null
      void ctx.close().catch(() => {})
    }
    vad.reset()
  }

  function cleanupRecognition(): void {
    if (recognition) {
      const rec = recognition
      recognition = null
      rec.onstart = null
      rec.onspeechstart = null
      rec.onresult = null
      rec.onerror = null
      rec.onend = null
      try {
        rec.abort()
      } catch {
        try {
          rec.stop()
        } catch {
          // Ignore recognition teardown errors
        }
      }
    }
  }

  function stop(): void {
    clearTimers()
    cleanupRecognition()
    cleanupVadResources()
    updateState({
      active: false,
      listening: false,
    })
  }

  function startSpeechApi(Ctor: SpeechRecognitionCtor): WakeListenerState {
    const rec = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = lang
    recognition = rec

    rec.onstart = () => {
      if (!state.active || recognition !== rec) return
      updateState({ listening: true, error: null })
    }

    rec.onspeechstart = () => {
      if (!state.active || recognition !== rec) return
      checkAndTriggerBargeIn()
    }

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      if (!state.active || recognition !== rec) return

      let finalTranscript = ''
      let interimTranscript = ''

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        const alt = result?.[0]
        const piece = alt?.transcript?.trim() ?? ''
        if (!piece) continue
        if (result?.isFinal) {
          finalTranscript = finalTranscript ? `${finalTranscript} ${piece}` : piece
        } else {
          interimTranscript = interimTranscript ? `${interimTranscript} ${piece}` : piece
        }
      }

      const latest = finalTranscript || interimTranscript
      if (latest) {
        checkAndTriggerBargeIn()
        updateState({ lastHeard: latest })
      }

      if (finalTranscript) {
        if (interimTimer !== null) {
          clearTimeout(interimTimer)
          interimTimer = null
        }
        dispatchWakeMatch(finalTranscript)
        return
      }

      if (interimTranscript) {
        const interimMatch = extractWakeCommand(interimTranscript)
        if (interimMatch.matched) {
          if (interimTimer !== null) {
            clearTimeout(interimTimer)
          }
          const captured = interimTranscript
          interimTimer = setTimeout(() => {
            interimTimer = null
            if (state.active) {
              dispatchWakeMatch(captured)
            }
          }, 850)
        }
      }
    }

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (recognition !== rec) return
      const errCode = event?.error ?? 'unknown'
      if (errCode === 'no-speech' || errCode === 'aborted') {
        return
      }
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        clearTimers()
        cleanupRecognition()
        updateState({
          active: false,
          listening: false,
          error: 'Microphone permission was denied for wake-word listening.',
        })
        return
      }
      updateState({
        listening: false,
        error: event?.message || `Voice recognition error: ${errCode}`,
      })
    }

    rec.onend = () => {
      if (recognition !== rec) return
      if (!state.active) {
        updateState({ listening: false })
        return
      }
      updateState({ listening: false })
      restartTimer = setTimeout(() => {
        restartTimer = null
        if (!state.active || recognition !== rec) return
        try {
          rec.start()
        } catch (err) {
          updateState({
            active: false,
            listening: false,
            error: err instanceof Error ? err.message : 'Failed to restart wake-word listener.',
          })
        }
      }, 250)
    }

    updateState({
      active: true,
      listening: false,
      mode: 'speech-api',
      error: null,
    })

    try {
      rec.start()
    } catch (err) {
      cleanupRecognition()
      return updateState({
        active: false,
        listening: false,
        error: err instanceof Error ? err.message : 'Unable to start speech recognition.',
      })
    }

    return { ...state }
  }

  async function startVadClipMode(): Promise<WakeListenerState> {
    if (!transcribeClip || !navigator.mediaDevices?.getUserMedia) {
      return updateState({
        active: false,
        listening: false,
        mode: 'unsupported',
        error: 'Microphone VAD wake listening is not supported in this environment.',
      })
    }

    updateState({
      active: true,
      listening: false,
      mode: 'vad-clip',
      error: null,
    })

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!state.active) {
        stream.getTracks().forEach((track) => track.stop())
        return { ...state }
      }

      mediaStream = stream
      const ctx = new AudioContext()
      audioContext = ctx
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      source.connect(analyser)

      const buffer = new Float32Array(analyser.fftSize)
      vad.reset()

      const startRecorder = () => {
        if (typeof MediaRecorder === 'undefined' || !mediaStream) return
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
        } catch {
          mediaRecorder = null
        }
      }

      const stopAndTranscribe = () => {
        const recorder = mediaRecorder
        if (!recorder || recorder.state === 'inactive') return
        recorder.onstop = () => {
          const chunks = recordedChunks
          recordedChunks = []
          if (!state.active || chunks.length === 0) return
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
          void transcribeClip(blob)
            .then((transcript) => {
              if (!state.active || !transcript) return
              updateState({ lastHeard: transcript.trim() })
              dispatchWakeMatch(transcript)
            })
            .catch((err) => {
              if (!state.active) return
              updateState({
                error: err instanceof Error ? err.message : 'Failed to transcribe voice clip.',
              })
            })
        }
        try {
          recorder.stop()
        } catch {
          // Ignore recorder stop errors
        }
      }

      vadPollTimer = setInterval(() => {
        if (!state.active) return
        analyser.getFloatTimeDomainData(buffer)
        const rms = computeRmsEnergy(buffer)
        const event = vad.process(rms, Date.now())
        if (event === 'speech_start') {
          checkAndTriggerBargeIn()
          startRecorder()
        } else if (event === 'utterance_end') {
          stopAndTranscribe()
        }
      }, 50)

      return updateState({ listening: true, error: null })
    } catch (err) {
      cleanupVadResources()
      const isDenied =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
      return updateState({
        active: false,
        listening: false,
        error: isDenied
          ? 'Microphone permission was denied for wake-word listening.'
          : err instanceof Error
            ? err.message
            : 'Unable to access microphone.',
      })
    }
  }

  async function start(): Promise<WakeListenerState> {
    if (state.active) {
      return { ...state }
    }

    const mode = detectMode(transcribeClip)
    if (mode === 'speech-api') {
      const Ctor = getSpeechRecognitionCtor()
      if (Ctor) {
        return startSpeechApi(Ctor)
      }
    }

    if (mode === 'vad-clip') {
      return startVadClipMode()
    }

    return updateState({
      active: false,
      listening: false,
      mode: 'unsupported',
      error: 'Wake-word voice listening is not supported in this environment.',
    })
  }

  return {
    start,
    stop,
    getState: () => ({ ...state }),
    setAssistantSpeaking: (speaking: boolean) => {
      assistantSpeaking = speaking
    },
  }
}
