import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  AppWindow,
  Check,
  CheckCircle2,
  Circle,
  Crop,
  Eye,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  OctagonAlert,
  Radio,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { startRecording, type Recording } from '../../../src/record'
import type { Update } from '../../core/agent'
import type { Target } from '../../core/ipc'
import type {
  ExecutionPlan,
  ExecutionState,
  FrontmostAppInfo,
  MeetingCopilotMode,
  MeetingCopilotSession,
  PlanStepStatus,
  PrivacyStatePayload,
  PrivacyStatusState,
} from '../../core/types'
import { callBridge, callRaw } from '../bridge'
import { AiOrb, type OrbState } from './AiOrb'
import { MeetingCopilotPanel } from './MeetingCopilotPanel'

type OpMode = 'dry-run' | 'guide' | 'background' | 'drive'

type FloatingOverlayProps = {
  orbState: OrbState
  target: Target | null
  updates: Update[]
  pendingApproval: Update | null
  busy: boolean
  onRunCommand: (goal: string) => Promise<void>
  onApprove: () => Promise<void>
  onStop: () => Promise<void>
  onEmergencyStop: () => Promise<void>
  onOpenDashboard: () => Promise<void>
  frontmostApp?: FrontmostAppInfo | null
  opMode?: OpMode
  executionState?: ExecutionState
  executionPlan?: ExecutionPlan | null
  lastScreenSummary?: string | null
  recording?: boolean
  onStartSnip?: () => Promise<void>
  onAnalyzeScreen?: () => Promise<void>
  onToggleTeach?: () => Promise<void>
  onRunVisionOperator?: (goal: string) => Promise<void>
  hideFromScreenShare?: boolean
  onToggleScreenSharePrivacy?: (hidden: boolean) => Promise<void>
  privacyState?: PrivacyStatePayload | null
  onToggleCleanShare?: () => Promise<void>
  continuousVoiceActive?: boolean
  continuousVoicePhase?: string
  voiceContextBadge?: string | null
  onToggleContinuousVoice?: (enabled: boolean) => void
  meetingSession?: MeetingCopilotSession
  meetingListeningPhase?: string
  meetingSummarizing?: boolean
  meetingAnswering?: boolean
  meetingExporting?: boolean
  onToggleMeetingCopilot?: (enabled: boolean) => void
  onChangeMeetingTitle?: (title: string) => void
  onChangeMeetingMode?: (mode: MeetingCopilotMode) => void
  onAddMeetingUtterance?: (text: string) => Promise<void>
  onAskMeetingQuestion?: (question: string) => Promise<void>
  onRefreshMeetingSummary?: () => Promise<void>
  onToggleMeetingActionDone?: (id: string) => void
  onExportMeetingNotes?: (format: 'notes' | 'markdown') => Promise<void>
  onCopyMeetingMarkdown?: () => Promise<void>
  onClearMeetingSession?: () => void
}

const OVERLAY_PRIVACY_META: Record<
  PrivacyStatusState,
  { label: string; tooltip: string }
> = {
  privacy_off: {
    label: 'Privacy Off',
    tooltip:
      'Privacy Mode is off. NEURA windows appear normally during screen shares. Click to enable Privacy Mode or press ⌘⇧H to hide the HUD.',
  },
  privacy_enabled: {
    label: 'Privacy On',
    tooltip:
      'Privacy Mode is enabled with best-effort OS content protection (NSWindowSharingNone / WDA_EXCLUDEFROMCAPTURE). Use Clean Share for verified ScreenCaptureKit filtering.',
  },
  clean_share_active: {
    label: 'Clean Share Live',
    tooltip:
      'Clean Share is streaming via ScreenCaptureKit with NEURA windows excluded. Select "NEURA - Clean Share" in your meeting app.',
  },
  permission_required: {
    label: 'Permission Needed',
    tooltip:
      'Screen Recording permission is required for Clean Share filtering. Grant access in macOS System Settings > Privacy & Security > Screen Recording.',
  },
  protection_limited: {
    label: 'Protection Limited',
    tooltip:
      'OS capture protection is best-effort on modern macOS and full-display capture may still include NEURA. Start Clean Share for verified window filtering.',
  },
  sharing_interrupted: {
    label: 'Share Interrupted',
    tooltip:
      'Clean Share stream stopped unexpectedly. Restart Clean Share before continuing your presentation.',
  },
}

function renderOverlayShieldIcon(state: PrivacyStatusState) {
  switch (state) {
    case 'clean_share_active':
      return <ShieldCheck size={12} />
    case 'privacy_enabled':
      return <Shield size={12} />
    case 'permission_required':
    case 'protection_limited':
      return <ShieldAlert size={12} />
    case 'sharing_interrupted':
      return <AlertTriangle size={12} />
    default:
      return <ShieldOff size={12} />
  }
}

const OP_MODE_META: Record<OpMode, { label: string; pillClass: string }> = {
  'dry-run': { label: 'Dry-Run', pillClass: 'pill-muted' },
  guide: { label: 'Guide', pillClass: 'pill-cyan' },
  background: { label: 'Background', pillClass: 'pill-amber' },
  drive: { label: 'Drive', pillClass: 'pill-violet' },
}

const EXEC_STATE_META: Record<ExecutionState, { label: string; pillClass: string }> = {
  idle: { label: 'Idle', pillClass: 'pill-muted' },
  listening: { label: 'Listening', pillClass: 'pill-cyan' },
  analyzing: { label: 'Analyzing', pillClass: 'pill-cyan' },
  planning: { label: 'Planning', pillClass: 'pill-violet' },
  awaiting_approval: { label: 'Approval', pillClass: 'pill-amber' },
  executing: { label: 'Executing', pillClass: 'pill-violet' },
  verifying: { label: 'Verifying', pillClass: 'pill-cyan' },
  completed: { label: 'Completed', pillClass: 'pill-emerald' },
  failed: { label: 'Failed', pillClass: 'pill-crimson' },
}

function renderPlanStepIcon(status: PlanStepStatus) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 size={13} className="text-emerald" />
    case 'running':
    case 'retrying':
      return <Loader2 size={13} className="text-violet spin" />
    case 'awaiting_approval':
      return <ShieldAlert size={13} className="text-amber" />
    case 'failed':
      return <AlertCircle size={13} className="text-crimson" />
    default:
      return <Circle size={12} className="text-muted" />
  }
}

export function FloatingOverlay({
  orbState,
  target,
  updates,
  pendingApproval,
  busy,
  onRunCommand,
  onApprove,
  onStop,
  onEmergencyStop,
  onOpenDashboard,
  frontmostApp,
  opMode,
  executionState,
  executionPlan,
  lastScreenSummary,
  recording = false,
  onStartSnip,
  onAnalyzeScreen,
  onToggleTeach,
  onRunVisionOperator,
  hideFromScreenShare,
  onToggleScreenSharePrivacy,
  privacyState,
  onToggleCleanShare,
  continuousVoiceActive,
  continuousVoicePhase,
  voiceContextBadge,
  onToggleContinuousVoice,
  meetingSession,
  meetingListeningPhase,
  meetingSummarizing,
  meetingAnswering,
  meetingExporting,
  onToggleMeetingCopilot,
  onChangeMeetingTitle,
  onChangeMeetingMode,
  onAddMeetingUtterance,
  onAskMeetingQuestion,
  onRefreshMeetingSummary,
  onToggleMeetingActionDone,
  onExportMeetingNotes,
  onCopyMeetingMarkdown,
  onClearMeetingSession,
}: FloatingOverlayProps) {
  const [hudTab, setHudTab] = useState<'assistant' | 'copilot'>('assistant')
  const [command, setCommand] = useState('')
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [analyzingLocal, setAnalyzingLocal] = useState(false)
  const [startingSnip, setStartingSnip] = useState(false)
  const [togglingTeach, setTogglingTeach] = useState(false)
  const [togglingPrivacy, setTogglingPrivacy] = useState(false)
  const [togglingCleanShare, setTogglingCleanShare] = useState(false)
  const [localScreenShareHidden, setLocalScreenShareHidden] = useState(false)
  const [spokenReplies, setSpokenReplies] = useState(false)
  const recRef = useRef<Recording | null>(null)
  const lastSpokenRef = useRef<string>('')

  const isScreenShareHidden =
    privacyState?.settings.enabled ?? hideFromScreenShare ?? localScreenShareHidden
  const privacyStatusState: PrivacyStatusState =
    privacyState?.status.state ?? (isScreenShareHidden ? 'privacy_enabled' : 'privacy_off')
  const overlayPrivacyMeta = OVERLAY_PRIVACY_META[privacyStatusState]
  const isCleanShareActive = Boolean(privacyState?.status.active)

  const recentTrace = updates.slice(-3)
  const effectiveOrbState: OrbState = listening
    ? 'listening'
    : analyzingLocal || executionState === 'analyzing'
      ? 'thinking'
      : orbState

  const opMeta = opMode ? OP_MODE_META[opMode] : null
  const stateMeta =
    executionState && executionState !== 'idle' ? EXEC_STATE_META[executionState] : null

  const completedStepCount = executionPlan
    ? executionPlan.steps.filter((s) => s.status === 'completed').length
    : 0

  const copilotInsightCount = meetingSession
    ? meetingSession.keyTakeaways.length + meetingSession.quickAnswers.length
    : 0
  const showCopilotTab = Boolean(meetingSession) && hudTab === 'copilot'

  // Optional Web Speech TTS for spoken HUD replies when unmuted
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    if (!spokenReplies) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore speech synthesis errors in restricted environments
      }
      return
    }

    const latestComplete = [...updates].reverse().find((u) => u.phase === 'complete')?.message
    const candidate = (lastScreenSummary?.trim() || latestComplete?.trim() || '').slice(0, 220)
    if (!candidate || candidate === lastSpokenRef.current) return
    lastSpokenRef.current = candidate

    try {
      if (typeof SpeechSynthesisUtterance !== 'undefined') {
        window.speechSynthesis.cancel()
        const utterance = new SpeechSynthesisUtterance(candidate)
        utterance.rate = 1.04
        window.speechSynthesis.speak(utterance)
      }
    } catch {
      // Non-fatal in headless/sandboxed environments
    }
  }, [spokenReplies, lastScreenSummary, updates])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const goal = command.trim()
    if (!goal || busy) return
    setCommand('')
    await onRunCommand(goal)
  }

  async function handleVisionSubmit() {
    const goal = command.trim()
    if (!goal || busy || !onRunVisionOperator) return
    setCommand('')
    await onRunVisionOperator(goal)
  }

  async function handleSnipClick() {
    if (startingSnip) return
    setStartingSnip(true)
    try {
      if (onStartSnip) {
        await onStartSnip()
      } else if (onAnalyzeScreen) {
        await onAnalyzeScreen()
      }
    } finally {
      setStartingSnip(false)
    }
  }

  async function handleAnalyzeClick() {
    if (analyzingLocal || busy) return
    setAnalyzingLocal(true)
    try {
      if (onAnalyzeScreen) {
        await onAnalyzeScreen()
      } else {
        await onRunCommand('Analyze my screen')
      }
    } finally {
      setAnalyzingLocal(false)
    }
  }

  async function handleTeachClick() {
    if (togglingTeach) return
    setTogglingTeach(true)
    try {
      if (onToggleTeach) {
        await onToggleTeach()
      } else {
        await onOpenDashboard()
      }
    } finally {
      setTogglingTeach(false)
    }
  }

  async function handlePrivacyToggle() {
    if (togglingPrivacy) return
    const nextHidden = !isScreenShareHidden
    setTogglingPrivacy(true)
    try {
      if (onToggleScreenSharePrivacy) {
        await onToggleScreenSharePrivacy(nextHidden)
      } else {
        setLocalScreenShareHidden(nextHidden)
      }
    } finally {
      setTogglingPrivacy(false)
    }
  }

  async function handleCleanShareToggle() {
    if (togglingCleanShare || !onToggleCleanShare) return
    setTogglingCleanShare(true)
    try {
      await onToggleCleanShare()
    } finally {
      setTogglingCleanShare(false)
    }
  }

  function handleToggleSpokenReplies() {
    setSpokenReplies((prev) => {
      const next = !prev
      if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel()
        } catch {
          // Ignore
        }
      }
      return next
    })
  }

  async function toggleMic() {
    setVoiceError(null)
    if (listening && recRef.current) {
      recRef.current.stop()
      setListening(false)
      return
    }
    try {
      const rec = await startRecording()
      recRef.current = rec
      setListening(true)
      const audio = await rec.audio
      setListening(false)
      recRef.current = null
      const { text } = await callBridge({ kind: 'transcribe', audio })
      if (text.trim()) {
        setCommand(text.trim())
        await onRunCommand(text.trim())
      }
    } catch (err) {
      setListening(false)
      recRef.current = null
      setVoiceError(err instanceof Error ? err.message : 'Microphone unavailable.')
    }
  }

  const orbLabel = listening
    ? 'Listening to voice…'
    : pendingApproval
      ? 'Approval required'
      : analyzingLocal || executionState === 'analyzing'
        ? 'Analyzing live screen…'
        : recording
          ? 'Recording demonstration…'
          : updates.at(-1)?.message ?? 'Ready for commands'

  return (
    <div className="overlay-hud" data-testid="floating-overlay">
      <header className="overlay-header">
        <div className="row gap-xs">
          <span className="brand-dot" />
          <strong className="overlay-brand">NEURA</strong>
          {opMeta && (
            <span className={`pill ${opMeta.pillClass} overlay-no-drag`} data-testid="overlay-op-mode">
              {opMeta.label}
            </span>
          )}
          {stateMeta && (
            <span className={`pill ${stateMeta.pillClass} overlay-no-drag`}>
              {stateMeta.label}
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-xs overlay-no-drag"
          onClick={onOpenDashboard}
          data-testid="overlay-open-dashboard"
        >
          <Maximize2 size={13} /> Dashboard
        </button>
      </header>

      {/* Active App, Target & Screen-Share Privacy Strip */}
      <div className="overlay-context-strip">
        {frontmostApp && (
          <span
            className="pill pill-violet overlay-context-pill"
            title={
              frontmostApp.windowTitle
                ? `${frontmostApp.appName} - ${frontmostApp.windowTitle}`
                : frontmostApp.appName
            }
            data-testid="overlay-frontmost-app"
          >
            <AppWindow size={11} />
            <span className="overlay-pill-truncate">Active: {frontmostApp.appName}</span>
          </span>
        )}
        <span
          className={`pill ${target ? 'pill-cyan' : 'pill-muted'} overlay-context-pill`}
          title={target ? `${target.surface}: ${target.title}` : 'No target connected'}
        >
          <span className="overlay-pill-truncate">
            {target ? `${target.surface}: ${target.title}` : 'No target'}
          </span>
        </span>
        <button
          type="button"
          className={`privacy-shield-btn privacy-shield--${privacyStatusState} overlay-no-drag`}
          onClick={handlePrivacyToggle}
          disabled={togglingPrivacy}
          aria-pressed={privacyStatusState !== 'privacy_off'}
          data-testid="overlay-privacy-toggle"
          title={overlayPrivacyMeta.tooltip}
        >
          <span className="privacy-shield-dot" aria-hidden="true" />
          {renderOverlayShieldIcon(privacyStatusState)}
          <span>{overlayPrivacyMeta.label}</span>
        </button>
        {onToggleCleanShare && (
          <button
            type="button"
            className={`overlay-clean-share-btn overlay-no-drag ${
              isCleanShareActive ? 'overlay-clean-share-btn--active' : ''
            }`}
            onClick={handleCleanShareToggle}
            disabled={togglingCleanShare}
            aria-pressed={isCleanShareActive}
            data-testid="overlay-clean-share-btn"
            title={
              isCleanShareActive
                ? 'Stop Clean Share (ScreenCaptureKit output window)'
                : 'Start Clean Share (share "NEURA - Clean Share" window in meetings)'
            }
          >
            {togglingCleanShare ? (
              <Loader2 size={11} className="spin" />
            ) : isCleanShareActive ? (
              <Square size={10} />
            ) : (
              <Monitor size={11} />
            )}
            <span>{isCleanShareActive ? 'Stop Share' : 'Clean Share'}</span>
          </button>
        )}
      </div>

      {/* Compact HUD Tab Bar (Assistant / Meeting Copilot) */}
      {meetingSession && (
        <div className="overlay-hud-tabs overlay-no-drag" role="tablist" aria-label="Companion mode">
          <button
            type="button"
            role="tab"
            aria-selected={hudTab === 'assistant'}
            className={`overlay-hud-tab ${hudTab === 'assistant' ? 'overlay-hud-tab--active' : ''}`}
            onClick={() => setHudTab('assistant')}
            data-testid="overlay-tab-assistant"
          >
            <span>Assistant</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={hudTab === 'copilot'}
            className={`overlay-hud-tab ${hudTab === 'copilot' ? 'overlay-hud-tab--active' : ''}`}
            onClick={() => setHudTab('copilot')}
            data-testid="overlay-tab-copilot"
          >
            {meetingSession.active && <span className="copilot-live-dot" aria-hidden="true" />}
            <span>Meeting Copilot</span>
            {copilotInsightCount > 0 && (
              <span className="overlay-hud-tab-badge">{copilotInsightCount}</span>
            )}
          </button>
        </div>
      )}

      {showCopilotTab && meetingSession ? (
        <div className="overlay-body overlay-body--copilot">
          <MeetingCopilotPanel
            session={meetingSession}
            compact
            listeningPhase={meetingListeningPhase}
            summarizing={meetingSummarizing}
            answering={meetingAnswering}
            exporting={meetingExporting}
            cleanShareActive={isCleanShareActive}
            onToggleListening={onToggleMeetingCopilot ?? (() => {})}
            onChangeTitle={onChangeMeetingTitle ?? (() => {})}
            onChangeMode={onChangeMeetingMode ?? (() => {})}
            onAddManualUtterance={onAddMeetingUtterance ?? (async () => {})}
            onAskQuickQuestion={onAskMeetingQuestion ?? (async () => {})}
            onRefreshSummary={onRefreshMeetingSummary ?? (async () => {})}
            onToggleActionDone={onToggleMeetingActionDone ?? (() => {})}
            onExportNotes={onExportMeetingNotes ?? (async () => {})}
            onCopyMarkdown={onCopyMeetingMarkdown ?? (async () => {})}
            onClearSession={onClearMeetingSession ?? (() => {})}
            onStartCleanShare={
              onToggleCleanShare && !isCleanShareActive ? handleCleanShareToggle : undefined
            }
            onStopCleanShare={
              onToggleCleanShare && isCleanShareActive ? handleCleanShareToggle : undefined
            }
          />
        </div>
      ) : (
        <>
          {/* Orb + 1-Row Quick Action Strip */}
          <div className="overlay-orb-section">
            <AiOrb state={effectiveOrbState} size="md" label={orbLabel} />
          </div>

          <div className="overlay-quick-actions" role="toolbar" aria-label="Quick companion actions">
            <button
              type="button"
              className="overlay-action-btn"
              onClick={handleSnipClick}
              disabled={startingSnip}
              data-testid="overlay-snip-btn"
              title="Quick Snip a screen region (⌘⇧A)"
            >
              {startingSnip ? <Loader2 size={13} className="spin" /> : <Crop size={13} />}
              <span>Snip</span>
            </button>

            <button
              type="button"
              className="overlay-action-btn"
              onClick={handleAnalyzeClick}
              disabled={busy || analyzingLocal}
              data-testid="overlay-analyze-btn"
              title="Analyze current screen from anywhere"
            >
              {analyzingLocal || executionState === 'analyzing' ? (
                <Loader2 size={13} className="spin" />
              ) : (
                <Eye size={13} />
              )}
              <span>See Screen</span>
            </button>

            <button
              type="button"
              className={`overlay-action-btn ${recording ? 'overlay-action-btn--recording' : ''}`}
              onClick={handleTeachClick}
              disabled={togglingTeach}
              data-testid="overlay-teach-btn"
              title={recording ? 'Stop recording workflow' : 'Start Teach Mode recording'}
            >
              {recording ? <Square size={12} /> : <Radio size={13} />}
              <span>{recording ? 'Stop Recording' : 'Teach'}</span>
            </button>

            <button
              type="button"
              className={`overlay-action-btn ${spokenReplies ? 'overlay-action-btn--active' : ''}`}
              onClick={handleToggleSpokenReplies}
              data-testid="overlay-tts-btn"
              aria-pressed={spokenReplies}
              title={spokenReplies ? 'Mute spoken HUD replies' : 'Enable spoken HUD replies'}
            >
              {spokenReplies ? <Volume2 size={13} /> : <VolumeX size={13} />}
              <span>{spokenReplies ? 'Voice On' : 'Muted'}</span>
            </button>
          </div>

          <div className="overlay-scroll-body">
            {/* Inline Approval Card */}
            {pendingApproval && (
              <div className="approval-card approval-card--compact" data-testid="overlay-approval-card">
                <div className="row gap-xs">
                  <ShieldAlert size={16} className="text-amber" />
                  <strong>Approve Action?</strong>
                </div>
                <p className="approval-message">{pendingApproval.message}</p>
                {pendingApproval.detail && <pre className="approval-detail">{pendingApproval.detail}</pre>}
                <div className="row gap-sm">
                  <button
                    type="button"
                    className="btn btn-emerald btn-sm flex-1"
                    onClick={onApprove}
                    data-testid="overlay-approve-btn"
                  >
                    <Check size={14} /> Approve
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-sm flex-1"
                    onClick={onStop}
                  >
                    <Square size={13} /> Stop
                  </button>
                </div>
              </div>
            )}

            {/* Latest Vision Summary */}
            {lastScreenSummary && (
              <div className="overlay-vision-card" data-testid="overlay-vision-summary">
                <div className="row-between gap-xs">
                  <span className="section-mini-title">
                    <Eye size={11} className="inline-icon" /> Vision Summary
                  </span>
                  <span className="pill pill-cyan">Live</span>
                </div>
                <p className="overlay-vision-text">{lastScreenSummary}</p>
              </div>
            )}

            {/* Live Staged / Running Plan Steps */}
            {executionPlan && executionPlan.steps.length > 0 && (
              <div className="overlay-plan-card" data-testid="overlay-plan-card">
                <div className="row-between gap-xs">
                  <span className="section-mini-title">Execution Plan</span>
                  <span className="pill pill-violet">
                    {completedStepCount}/{executionPlan.steps.length} steps
                  </span>
                </div>
                <ul className="overlay-plan-list">
                  {executionPlan.steps.map((step, idx) => (
                    <li
                      key={step.id}
                      className={`overlay-plan-step overlay-plan-step--${step.status}`}
                    >
                      <span className="overlay-plan-icon">{renderPlanStepIcon(step.status)}</span>
                      <span className="overlay-plan-index">{idx + 1}.</span>
                      <span className="overlay-plan-title">{step.title}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 3-line Live Execution Trace */}
            <div className="overlay-trace">
              <div className="section-mini-title">Live Trace</div>
              {recentTrace.length === 0 ? (
                <div className="overlay-trace-empty">Connect a target or issue a voice/text command.</div>
              ) : (
                <ul className="overlay-trace-list">
                  {recentTrace.map((item, idx) => (
                    <li key={`${item.phase}-${idx}`} className="overlay-trace-row">
                      <span className={`phase-dot phase-dot--${item.phase}`} />
                      <span className="overlay-trace-phase">{item.phase}</span>
                      <span className="overlay-trace-msg">{item.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {voiceError && <div className="alert-banner alert-error compact">{voiceError}</div>}

          {continuousVoiceActive && (
            <div
              className="row-between gap-xs"
              style={{
                padding: '5px 10px',
                marginBottom: 6,
                borderRadius: 8,
                fontSize: 11.5,
                background: 'rgba(6, 182, 212, 0.1)',
                border: '1px solid rgba(6, 182, 212, 0.25)',
              }}
            >
              <span>
                Listening ({continuousVoicePhase === 'paused_busy' ? 'auto-resume' : 'follow-up ready'})
                {voiceContextBadge ? ` · ${voiceContextBadge}` : ''}
              </span>
              {onToggleContinuousVoice && (
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-xs"
                  onClick={() => onToggleContinuousVoice(false)}
                >
                  Stop
                </button>
              )}
            </div>
          )}

          {/* Quick Command & Push-to-Talk */}
          <form className="overlay-composer" onSubmit={handleSubmit}>
            <input
              className="text-input flex-1"
              placeholder="Ask NEURA or type a command…"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              data-testid="overlay-command-input"
            />
            {onToggleContinuousVoice && (
              <button
                type="button"
                className={`btn icon-only ${continuousVoiceActive ? 'btn-cyan-active' : 'btn-ghost'}`}
                onClick={() => onToggleContinuousVoice(!continuousVoiceActive)}
                title={
                  continuousVoiceActive
                    ? 'Stop continuous hands-free listening'
                    : 'Continuous hands-free voice (stays listening after each task)'
                }
                data-testid="overlay-continuous-voice-btn"
              >
                <Radio size={15} />
              </button>
            )}
            <button
              type="button"
              className={`btn icon-only ${listening ? 'btn-cyan-active' : 'btn-ghost'}`}
              onClick={toggleMic}
              title={listening ? 'Stop listening' : 'Push-to-talk'}
              data-testid="overlay-mic-btn"
            >
              {listening ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
            {onRunVisionOperator && (
              <button
                type="button"
                className="btn btn-secondary icon-only"
                onClick={handleVisionSubmit}
                disabled={busy || !command.trim()}
                title="Run directly with Vision Operator"
                data-testid="overlay-vision-run-btn"
              >
                <Sparkles size={15} />
              </button>
            )}
            <button
              type="submit"
              className="btn btn-primary icon-only"
              disabled={busy || !command.trim()}
              title="Send command"
            >
              <Send size={15} />
            </button>
          </form>
        </>
      )}

      {/* Emergency Stop Footer */}
      <div className="overlay-footer">
        <button
          type="button"
          className="btn btn-emergency full-width"
          onClick={async () => {
            if (recRef.current) {
              recRef.current.stop()
              setListening(false)
            }
            await onEmergencyStop()
          }}
          data-testid="overlay-emergency-stop"
        >
          <OctagonAlert size={16} /> Emergency Stop (⌘⇧⎋)
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          onClick={() => void callRaw({ kind: 'hide' })}
        >
          Hide HUD
        </button>
      </div>
    </div>
  )
}
