import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Eye,
  Mic,
  MicOff,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react'
import { startRecording, type Recording } from '../../../src/record'
import type { ExecutionPlan, ScreenAnalysis } from '../../core/types'
import { callBridge } from '../bridge'
import type { ContinuousVoiceState } from '../continuousVoice'
import { AiOrb, type OrbState } from './AiOrb'

type VoiceState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'
type VoiceRouteMode = 'auto' | 'agent' | 'screen'
type ResolvedRoute = 'agent' | 'screen' | 'plan' | 'workflow'

type VoiceTurn = {
  id: string
  role: 'user' | 'assistant'
  text: string
  route: ResolvedRoute
  timestamp: number
}

type VoiceConsoleProps = {
  lastAssistantMessage: string | null
  selectedScreenSourceId: string | null
  onSendToAgent: (goal: string) => Promise<void>
  onAskAboutScreen: (question: string) => Promise<ScreenAnalysis | null>
  onAnalyzeMyScreen?: (question: string) => Promise<ScreenAnalysis | null>
  onPlanCommand?: (goal: string) => Promise<ExecutionPlan | null>
  onWorkflowCommand?: (goal: string) => Promise<string | null>
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void
  externalTriggerCount: number
  wakeWordEnabled?: boolean
  wakeWordStatus?: string
  onToggleWakeWord?: (enabled: boolean) => void
  continuousVoiceState?: ContinuousVoiceState
  voiceContextBadge?: string | null
  onToggleContinuousVoice?: (enabled: boolean) => void
}

const WAVE_BARS = Array.from({ length: 18 }, (_, i) => i)

const DAY2_VOICE_COMMANDS = [
  'What is currently on my screen?',
  'Open Calculator and calculate 25 multiplied by 8',
  'Type Hello World',
  'Explain this error',
]

function classifyVoiceIntent(text: string): ResolvedRoute {
  const clean = text.trim()
  if (
    /\b(what(?:'s| is)\s+(currently\s+)?on my screen|analyze\s+(my\s+)?screen|explain\s+this\s+error|describe\s+(my\s+)?screen|what\s+error|where\s+is\s+the\s+.+\s+button)\b/i.test(
      clean,
    )
  ) {
    return 'screen'
  }
  if (/\b(repeat|replay|run\s+workflow|execute\s+workflow)\b/i.test(clean)) {
    return 'workflow'
  }
  if (
    /\b(open|launch|calculator|calculate|compute|multiplied|times|plus|minus|divided|type|textedit|notes|safari|chrome|brave|youtube|tab|search|google|github|spotify|calendar|preview|finder|organize|switch|go\s+to)\b/i.test(
      clean,
    )
  ) {
    return 'plan'
  }
  return 'agent'
}

export function VoiceConsole({
  lastAssistantMessage,
  selectedScreenSourceId,
  onSendToAgent,
  onAskAboutScreen,
  onAnalyzeMyScreen,
  onPlanCommand,
  onWorkflowCommand,
  onNotify,
  externalTriggerCount,
  wakeWordEnabled,
  wakeWordStatus,
  onToggleWakeWord,
  continuousVoiceState,
  voiceContextBadge,
  onToggleContinuousVoice,
}: VoiceConsoleProps) {
  const [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const [transcript, setTranscript] = useState('')
  const [muted, setMuted] = useState(false)
  const [route, setRoute] = useState<VoiceRouteMode>('auto')
  const [error, setError] = useState<string | null>(null)
  const [turns, setTurns] = useState<VoiceTurn[]>([])
  const [localWakeEnabled, setLocalWakeEnabled] = useState(false)

  const wakeActive = wakeWordEnabled ?? localWakeEnabled

  function handleToggleWakeWord(next: boolean) {
    if (next) {
      stopSpeech()
    }
    if (onToggleWakeWord) {
      onToggleWakeWord(next)
    } else {
      setLocalWakeEnabled(next)
      onNotify(
        next
          ? 'Hey NEURA hands-free wake-word enabled. Say "Hey NEURA <command>" anytime.'
          : 'Hey NEURA wake-word stopped.',
        'info',
      )
    }
  }

  const recRef = useRef<Recording | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const lastSpokenRef = useRef<string | null>(null)

  function stopSpeech() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev))
  }

  function speakText(text: string) {
    if (muted || !text.trim()) return
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text.slice(0, 600))
    utterance.rate = 1.04
    utterance.onstart = () => setVoiceState('speaking')
    utterance.onend = () => setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev))
    utterance.onerror = () => setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev))
    window.speechSynthesis.speak(utterance)
  }

  // Speak fresh assistant completions automatically when unmuted
  useEffect(() => {
    if (
      lastAssistantMessage &&
      lastAssistantMessage !== lastSpokenRef.current &&
      turns.length > 0
    ) {
      lastSpokenRef.current = lastAssistantMessage
      setTurns((prev) => [
        ...prev,
        {
          id: `asst-${Date.now()}`,
          role: 'assistant',
          text: lastAssistantMessage,
          route: 'agent',
          timestamp: Date.now(),
        },
      ])
      speakText(lastAssistantMessage)
    }
  }, [lastAssistantMessage])

  // Global voice-trigger shortcut from Electron main process
  useEffect(() => {
    if (externalTriggerCount > 0) {
      void toggleRecording()
    }
  }, [externalTriggerCount])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      recRef.current?.stop()
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [])

  async function dispatchTranscript(text: string, mode: VoiceRouteMode) {
    const clean = text.trim()
    if (!clean) return
    setError(null)
    const resolved: ResolvedRoute = mode === 'auto' ? classifyVoiceIntent(clean) : mode

    setTurns((prev) => [
      ...prev,
      { id: `usr-${Date.now()}`, role: 'user', text: clean, route: resolved, timestamp: Date.now() },
    ])
    setVoiceState('thinking')
    try {
      if (resolved === 'screen') {
        const analysis = onAnalyzeMyScreen
          ? await onAnalyzeMyScreen(clean)
          : await onAskAboutScreen(clean)
        if (analysis) {
          const reply = analysis.answer || analysis.summary
          setTurns((prev) => [
            ...prev,
            {
              id: `scr-${Date.now()}`,
              role: 'assistant',
              text: reply,
              route: 'screen',
              timestamp: Date.now(),
            },
          ])
          setVoiceState('idle')
          speakText(reply)
        } else {
          setVoiceState('idle')
        }
      } else if (resolved === 'workflow' && onWorkflowCommand) {
        const reply = await onWorkflowCommand(clean)
        const announcement = reply || `Routed "${clean}" to Workflow Studio.`
        setTurns((prev) => [
          ...prev,
          {
            id: `wf-${Date.now()}`,
            role: 'assistant',
            text: announcement,
            route: 'workflow',
            timestamp: Date.now(),
          },
        ])
        setVoiceState('idle')
        speakText(announcement)
      } else if (resolved === 'plan' && onPlanCommand) {
        const plan = await onPlanCommand(clean)
        if (plan) {
          const announcement = `Generated a ${plan.steps.length}-step ${plan.mode} plan for "${plan.goal}". ${plan.summary}`
          setTurns((prev) => [
            ...prev,
            {
              id: `pln-${Date.now()}`,
              role: 'assistant',
              text: announcement,
              route: 'plan',
              timestamp: Date.now(),
            },
          ])
          setVoiceState('idle')
          speakText(announcement)
        } else {
          setVoiceState('idle')
        }
      } else {
        await onSendToAgent(clean)
        setVoiceState('idle')
      }
    } catch (err) {
      setVoiceState('idle')
      const msg = err instanceof Error ? err.message : 'Failed to execute voice command.'
      setError(msg)
      onNotify(msg, 'error')
    }
  }

  async function startCapture() {
    if (voiceState === 'listening') return
    stopSpeech()
    setError(null)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const rec = await startRecording(ctrl.signal)
      recRef.current = rec
      setVoiceState('listening')
      const audio = await rec.audio
      recRef.current = null
      setVoiceState('transcribing')
      const res = await callBridge({ kind: 'transcribe', audio })
      const text = res.text.trim()
      setTranscript(text)
      if (text) {
        await dispatchTranscript(text, route)
      } else {
        setVoiceState('idle')
        setError('No speech detected. Hold and speak clearly for at least a second.')
      }
    } catch (err) {
      recRef.current = null
      setVoiceState('idle')
      if (ctrl.signal.aborted) return
      const msg = err instanceof Error ? err.message : 'Microphone access failed.'
      setError(msg)
    }
  }

  function stopCapture() {
    if (recRef.current) {
      recRef.current.stop()
      recRef.current = null
    }
  }

  async function toggleRecording() {
    if (voiceState === 'listening') {
      stopCapture()
    } else {
      await startCapture()
    }
  }

  const orbState: OrbState = voiceState === 'transcribing' ? 'thinking' : voiceState

  return (
    <div className="view-stack" data-testid="voice-console">
      <div className="view-header">
        <div>
          <h2 className="view-title">Voice Console</h2>
          <p className="view-subtitle">
            Push-to-talk local WAV capture, smart intent routing (Screen Vision, Planner &amp;
            Workflow Studio), and interruptible spoken feedback.
          </p>
        </div>
        <div className="row gap-sm">
          <span
            className={`pill voice-state-pill voice-state--${voiceState}`}
            data-testid="voice-state-pill"
          >
            {voiceState.toUpperCase()}
          </span>
          <button
            type="button"
            className={`btn btn-sm ${muted ? 'btn-ghost' : 'btn-secondary'}`}
            onClick={() => {
              if (!muted) stopSpeech()
              setMuted((m) => !m)
            }}
            data-testid="voice-mute-btn"
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            {muted ? 'TTS Muted' : 'TTS Active'}
          </button>
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            onClick={stopSpeech}
            disabled={voiceState !== 'speaking'}
            data-testid="voice-interrupt-btn"
          >
            <Square size={13} /> Interrupt Speech
          </button>
        </div>
      </div>

      {/* Continuous Hands-Free Conversation Card */}
      {onToggleContinuousVoice && (
        <section className="glass-panel panel-pad stack-sm" data-testid="voice-continuous-panel">
          <div className="row-between wrap gap-sm">
            <div className="row gap-sm wrap">
              {continuousVoiceState?.active ? (
                <span className="live-dot live-dot--emerald" aria-hidden="true" />
              ) : (
                <Radio size={15} className="text-muted" />
              )}
              <span className="section-mini-title">
                Continuous Hands-Free Conversation (Stays On After Each Task)
              </span>
              <span
                className={`pill ${continuousVoiceState?.active ? 'pill-emerald' : 'pill-cyan'}`}
              >
                {continuousVoiceState?.active
                  ? continuousVoiceState.phase === 'capturing'
                    ? 'Hearing command…'
                    : continuousVoiceState.phase === 'transcribing'
                      ? 'Transcribing…'
                      : continuousVoiceState.phase === 'paused_busy'
                        ? 'Executing (Auto-Resumes)'
                        : 'Listening in Background'
                  : 'Opt-in · Works Behind Brave / Other Apps'}
              </span>
              {voiceContextBadge && (
                <span className="pill pill-violet">Follow-Up Context: {voiceContextBadge}</span>
              )}
            </div>
            <button
              type="button"
              className={`btn btn-sm ${continuousVoiceState?.active ? 'btn-danger-ghost' : 'btn-primary'}`}
              onClick={() => onToggleContinuousVoice(!continuousVoiceState?.active)}
              data-testid="voice-continuous-toggle-btn"
            >
              {continuousVoiceState?.active ? <Square size={13} /> : <Radio size={14} />}
              {continuousVoiceState?.active ? 'Stop Continuous Voice' : 'Start Continuous Voice'}
            </button>
          </div>
          <p className="muted-small">
            Speak a command like <strong>&ldquo;Open Brave and open new tab YouTube&rdquo;</strong>,
            then immediately say <strong>&ldquo;Search React 19 tutorial&rdquo;</strong> without
            returning to NEURA or clicking Speak again. Say <strong>&ldquo;stop listening&rdquo;</strong>{' '}
            or press Emergency Stop anytime.
          </p>
          {continuousVoiceState?.lastHeard && (
            <div className="muted-small">
              Last heard: <code>{continuousVoiceState.lastHeard}</code>
            </div>
          )}
          {continuousVoiceState?.error && (
            <div className="alert-banner alert-error compact">{continuousVoiceState.error}</div>
          )}
        </section>
      )}

      {/* Opt-In "Hey NEURA" Hands-Free Wake-Word Card */}
      <section className="glass-panel panel-pad stack-sm" data-testid="voice-wake-panel">
        <div className="row-between wrap gap-sm">
          <div className="row gap-sm wrap">
            {wakeActive ? (
              <span className="live-dot live-dot--emerald" aria-hidden="true" />
            ) : (
              <Radio size={15} />
            )}
            <span className="section-mini-title">&ldquo;Hey NEURA&rdquo; Hands-Free Wake-Word</span>
            <span className="pill pill-emerald">
              <ShieldCheck size={11} /> Opt-in · Barge-In Supported · Off by Default
            </span>
          </div>
          <div className="row gap-sm wrap">
            <button
              type="button"
              className={`btn btn-sm ${wakeActive ? 'btn-emerald' : 'btn-secondary'}`}
              onClick={() => handleToggleWakeWord(!wakeActive)}
              data-testid="voice-wake-toggle"
            >
              {wakeActive ? (
                <>
                  <span className="live-dot live-dot--emerald" aria-hidden="true" />
                  Listening for &ldquo;Hey NEURA&rdquo;
                </>
              ) : (
                <>
                  <Mic size={14} /> Enable &ldquo;Hey NEURA&rdquo;
                </>
              )}
            </button>
            {wakeActive && (
              <button
                type="button"
                className="btn btn-emergency btn-sm"
                onClick={() => handleToggleWakeWord(false)}
                data-testid="voice-wake-stop"
              >
                <Square size={13} /> Stop
              </button>
            )}
          </div>
        </div>
        <div className="row-between wrap gap-sm">
          <p className="muted-small">
            {wakeActive
              ? 'Active. Say "Hey NEURA <command>" to trigger hands-free routing or interrupt ongoing TTS playback.'
              : 'Off by default for microphone privacy. Enable opt-in listening for "Hey NEURA <command>" with instant barge-in support.'}
          </p>
          {wakeWordStatus && (
            <span className="pill pill-muted mono-small" data-testid="voice-wake-status">
              {wakeWordStatus}
            </span>
          )}
        </div>
      </section>

      {/* Center Interactive Voice Stage */}
      <section className="glass-panel voice-stage">
        <div className="voice-route-switch" data-testid="voice-route-switch">
          <button
            type="button"
            className={`seg-tab ${route === 'auto' ? 'active' : ''}`}
            onClick={() => setRoute('auto')}
            data-testid="voice-route-auto"
          >
            <Wand2 size={13} /> Auto-Route (Smart)
          </button>
          <button
            type="button"
            className={`seg-tab ${route === 'agent' ? 'active' : ''}`}
            onClick={() => setRoute('agent')}
            data-testid="voice-route-agent"
          >
            Agent
          </button>
          <button
            type="button"
            className={`seg-tab ${route === 'screen' ? 'active' : ''}`}
            onClick={() => setRoute('screen')}
            data-testid="voice-route-screen"
          >
            <Eye size={13} /> Screen
            {!selectedScreenSourceId ? ' (auto-capture)' : ''}
          </button>
        </div>

        <AiOrb
          state={orbState}
          size="lg"
          onClick={() => void toggleRecording()}
          label={
            voiceState === 'listening'
              ? 'Recording. Click or release to send'
              : voiceState === 'transcribing'
                ? 'Transcribing audio…'
                : voiceState === 'thinking'
                  ? 'Routing & executing request…'
                  : voiceState === 'speaking'
                    ? 'Speaking response…'
                    : 'Click or hold Push-to-Talk'
          }
        />

        {/* Animated Waveform */}
        <div
          className={`voice-waveform ${voiceState === 'listening' || voiceState === 'speaking' ? 'voice-waveform--active' : ''}`}
          aria-hidden="true"
        >
          {WAVE_BARS.map((bar) => (
            <span
              key={bar}
              className="wave-bar"
              style={{ animationDelay: `${(bar % 7) * 90}ms` }}
            />
          ))}
        </div>

        <div className="row gap-sm">
          <button
            type="button"
            className={`btn btn-lg ${voiceState === 'listening' ? 'btn-emergency' : 'btn-primary'}`}
            onClick={() => void toggleRecording()}
            data-testid="voice-ptt-btn"
          >
            {voiceState === 'listening' ? <MicOff size={18} /> : <Mic size={18} />}
            {voiceState === 'listening' ? 'Stop & Transcribe' : 'Push to Talk'}
          </button>
        </div>

        {error && (
          <div className="alert-banner alert-error" role="alert">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        {/* Day 2 Smart Voice Example Commands */}
        <div className="voice-transcript-box">
          <div className="section-mini-title">Day 2 Smart Voice Examples</div>
          <div className="chip-row" data-testid="voice-example-chips">
            {DAY2_VOICE_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                className="prompt-chip"
                onClick={() => {
                  setTranscript(cmd)
                  void dispatchTranscript(cmd, 'auto')
                }}
              >
                <Sparkles size={12} /> {cmd}
              </button>
            ))}
          </div>
        </div>

        {/* Live Transcript & Direct Action Wiring */}
        <div className="voice-transcript-box">
          <div className="section-mini-title">Live Transcript</div>
          <div className="row gap-sm wrap">
            <input
              className="text-input flex-1"
              placeholder="Spoken transcript appears here, or type to test Auto-Route, Planner & TTS…"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              data-testid="voice-transcript-input"
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!transcript.trim() || voiceState === 'thinking'}
              onClick={() => void dispatchTranscript(transcript, route)}
              data-testid="voice-smart-send"
            >
              <Wand2 size={13} /> Smart Route
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!transcript.trim() || voiceState === 'thinking'}
              onClick={() => void dispatchTranscript(transcript, 'agent')}
              data-testid="voice-send-agent"
            >
              <Send size={13} /> Send to Agent
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!transcript.trim() || voiceState === 'thinking'}
              onClick={() => void dispatchTranscript(transcript, 'screen')}
              data-testid="voice-ask-screen"
            >
              <Eye size={13} /> Ask About Screen
            </button>
          </div>
        </div>
      </section>

      {/* Voice Conversation History */}
      <section className="glass-panel panel-pad">
        <div className="section-mini-title mb-sm">Recent Voice Exchanges</div>
        {turns.length === 0 ? (
          <p className="muted-copy">
            No voice turns yet. Click a Day 2 example command above, configure your AssemblyAI key
            in Settings for live microphone transcription, or type in the transcript box to test
            smart routing and speech output.
          </p>
        ) : (
          <div className="stack-sm">
            {turns.slice(-8).map((turn) => (
              <div key={turn.id} className={`voice-turn voice-turn--${turn.role}`}>
                <div className="row-between">
                  <span className="pill pill-muted">
                    {turn.role === 'user' ? 'You' : 'NEURA'} · {turn.route}
                  </span>
                  <span className="muted-small">
                    {new Date(turn.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <p>{turn.text}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
