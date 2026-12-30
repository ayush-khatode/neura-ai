import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  AppWindow,
  BookOpen,
  Brain,
  Check,
  Circle,
  Command,
  Compass,
  Crop,
  Eye,
  FolderOpen,
  Globe,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Mic,
  Monitor,
  OctagonAlert,
  Pause,
  PictureInPicture2,
  Play,
  Plug,
  PlugZap,
  Radio,
  RefreshCw,
  ScanEye,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Store,
  Video,
  Wand2,
  Workflow,
  X,
} from 'lucide-react'
import type { Update } from '../core/agent'
import type { Config, Model, Target, WindowMode } from '../core/ipc'
import { buildSkillPrompt, suggestSkillsForApp } from '../core/skills'
import type {
  AuditEntry,
  DisplayInfo,
  ExecutionPlan,
  ExecutionState,
  FrontmostAppInfo,
  MeetingActionItem,
  MeetingCopilotMode,
  MeetingCopilotSession,
  MeetingTranscriptEntry,
  MemoryItem,
  OrchestratorEvent,
  PlanExecutionEvent,
  PrivacySettings,
  PrivacyStatePayload,
  PrivacyStatusState,
  RecordedEvent,
  ScreenAnalysis,
  ScreenSource,
  ShadowSessionState,
  ShadowTimelineStep,
  SkillDefinition,
  SnipCapturePayload,
  SnipCardState,
  SnipMode,
  SnipRect,
  SystemHealthSnapshot,
  SystemPermissions,
  WorkflowDefinition,
  WorkflowRunEvent,
  WorkflowSchedule,
  WorkflowScheduleMode,
  WorkflowVersionSnapshot,
} from '../core/types'
import {
  callBridge,
  callRaw,
  detectQuestionInUtterance,
  formatMeetingMarkdown,
  getInitialWindowKind,
  getInitialWindowMode,
  isElectron,
  scrubTranscriptSecrets,
  subscribeEvents,
  subscribeUpdates,
} from './bridge'
import { AiOrb, type OrbState } from './components/AiOrb'
import { startRecording, type Recording } from '../../src/record'
import {
  getLiveScreenState,
  grabLiveFrame,
  startLiveScreen,
  stopLiveScreen,
  subscribeLiveScreen,
  type LiveScreenState,
} from './liveScreen'
import { LiveVisionWatcher, type LiveVisionIntervalMs } from '../core/liveVisionWatcher'
import {
  createEmptyVoiceContext,
  formatVoiceContextBadge,
  isStopListeningCommand,
  resolveFollowUpVoiceCommand,
  type VoiceSessionContext,
} from '../core/voiceFollowUp'
import {
  createContinuousVoiceController,
  type ContinuousVoiceController,
  type ContinuousVoiceState,
} from './continuousVoice'
import { createWakeWordController, type WakeWordController } from './wakeListener'
import { ExecutionPanel } from './components/ExecutionPanel'
import { FloatingOverlay } from './components/FloatingOverlay'
import { MemoryDashboard } from './components/MemoryDashboard'
import { ScreenView, type LiveWatchTimelineItem } from './components/ScreenView'
import { VoiceConsole } from './components/VoiceConsole'

const ActivityView = lazy(() =>
  import('./components/ActivityView').then((m) => ({ default: m.ActivityView })),
)
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })),
)
const ConnectorsPanel = lazy(() =>
  import('./components/ConnectorsPanel').then((m) => ({ default: m.ConnectorsPanel })),
)
const MarketplaceView = lazy(() =>
  import('./components/MarketplaceView').then((m) => ({ default: m.MarketplaceView })),
)
const MeetingCopilotPanel = lazy(() =>
  import('./components/MeetingCopilotPanel').then((m) => ({
    default: m.MeetingCopilotPanel,
  })),
)
const PrivacySettingsPanel = lazy(() =>
  import('./components/PrivacySettingsPanel').then((m) => ({ default: m.PrivacySettingsPanel })),
)
const ShadowModePanel = lazy(() =>
  import('./components/ShadowModePanel').then((m) => ({ default: m.ShadowModePanel })),
)
const WorkflowCanvas = lazy(() =>
  import('./components/WorkflowCanvas').then((m) => ({ default: m.WorkflowCanvas })),
)
const SnipOverlay = lazy(() =>
  import('./components/SnipOverlay').then((m) => ({ default: m.SnipOverlay })),
)
const SnipAnswerCard = lazy(() =>
  import('./components/SnipAnswerCard').then((m) => ({ default: m.SnipAnswerCard })),
)

const INITIAL_SNIP_CARD_STATE: SnipCardState = {
  status: 'idle',
  croppedImage: null,
  mode: 'research',
  result: null,
  error: null,
  history: [],
}

const INITIAL_SHADOW_STATE: ShadowSessionState = {
  sessionId: '',
  status: 'idle',
  startedAt: null,
  lastActivityAt: null,
  surface: 'browser',
  targetLabel: null,
  rawEventCount: 0,
  timeline: [],
  suggestion: null,
}

const LAZY_VIEW_FALLBACK = (
  <div className="glass-panel panel-pad muted-small">Loading view…</div>
)

type NavTab =
  | 'dashboard'
  | 'studio'
  | 'screen'
  | 'voice'
  | 'copilot'
  | 'memory'
  | 'activity'
  | 'marketplace'
  | 'settings'

function createInitialMeetingSession(mode: MeetingCopilotMode = 'meeting'): MeetingCopilotSession {
  const now = Date.now()
  return {
    sessionId: `mtg-${now}-${Math.random().toString(36).slice(2, 6)}`,
    title:
      mode === 'study'
        ? 'Live Study Session'
        : mode === 'interview'
          ? 'Live Interview Prep'
          : 'Live Meeting Notes',
    mode,
    active: false,
    startedAt: now,
    updatedAt: now,
    transcript: [],
    keyTakeaways: [],
    actionItems: [],
    quickAnswers: [],
    summary: '',
  }
}

type Toast = {
  id: number
  message: string
  tone: 'info' | 'success' | 'error'
}

const DEFAULT_CONFIG: Config = {
  provider: 'direct',
  model: 'gemini-3.5-flash-lite',
  shortcut: 'CommandOrControl+Shift+Space',
  emergencyShortcut: 'CommandOrControl+Shift+Escape',
  hasKey: false,
  hasAssemblyKey: false,
  voice: false,
  windowMode: 'dashboard',
  memorySettings: {
    localOnly: true,
    retentionDays: 30,
    autoSuggest: false,
  },
}

const QUICK_COMMANDS = [
  'Open Calculator and calculate 25 multiplied by 8',
  'What is currently on my screen?',
  'Organize folder',
  'Type Hello World',
  'List controls',
]

const TOPBAR_PRIVACY_META: Record<
  PrivacyStatusState,
  { label: string; tooltip: string }
> = {
  privacy_off: {
    label: 'Privacy Off',
    tooltip:
      'Privacy Mode is off. NEURA windows appear normally during screen sharing. Click to toggle Privacy Mode or configure Clean Share in Settings.',
  },
  privacy_enabled: {
    label: 'Privacy On',
    tooltip:
      'Privacy Mode is enabled with best-effort OS content protection. Start Clean Share in Settings for verified ScreenCaptureKit window filtering.',
  },
  clean_share_active: {
    label: 'Clean Share Live',
    tooltip:
      'Clean Share is live via ScreenCaptureKit with NEURA windows excluded. Select "NEURA - Clean Share" in your meeting app.',
  },
  permission_required: {
    label: 'Permission Needed',
    tooltip:
      'Screen Recording permission is required for Clean Share filtering. Open macOS Screen Recording Settings to grant access.',
  },
  protection_limited: {
    label: 'Protection Limited',
    tooltip:
      'OS capture protection is best-effort on modern macOS and full-display shares may still include NEURA. Start Clean Share for verified window filtering.',
  },
  sharing_interrupted: {
    label: 'Share Interrupted',
    tooltip:
      'Clean Share stream was interrupted. Restart Clean Share before continuing your presentation.',
  },
}

function renderTopbarPrivacyIcon(state: PrivacyStatusState) {
  switch (state) {
    case 'clean_share_active':
      return <ShieldCheck size={14} />
    case 'privacy_enabled':
      return <Shield size={14} />
    case 'permission_required':
    case 'protection_limited':
      return <ShieldAlert size={14} />
    case 'sharing_interrupted':
      return <AlertTriangle size={14} />
    default:
      return <ShieldOff size={14} />
  }
}

function hashStringToLumaGrid(input: string): Uint8Array {
  const grid = new Uint8Array(16 * 9)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0
  }
  for (let i = 0; i < grid.length; i++) {
    h1 = Math.imul(h1 ^ (i + 13), 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ h1, 0x27d4eb2d) >>> 0
    grid[i] = (h1 ^ h2) & 0xff
  }
  return grid
}

function NeuraMark() {
  return (
    <svg
      className="brand-mark"
      width="30"
      height="30"
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="neura-mark-grad" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="52%" stopColor="#4f46e5" />
          <stop offset="100%" stopColor="#06b6d4" />
        </linearGradient>
        <linearGradient id="neura-mark-rim" x1="4" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.18" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="11" fill="url(#neura-mark-grad)" />
      <rect
        x="0.75"
        y="0.75"
        width="34.5"
        height="34.5"
        rx="10.25"
        stroke="url(#neura-mark-rim)"
        strokeWidth="1.2"
      />
      <path
        d="M10.5 25V12.5C10.5 10.6 12.7 9.7 14 11.1L22 24.9C23.3 26.3 25.5 25.4 25.5 23.5V11"
        stroke="#ffffff"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.75"
      />
      <path
        d="M27.5 6.8L28.2 9.1L30.5 9.8L28.2 10.5L27.5 12.8L26.8 10.5L24.5 9.8L26.8 9.1Z"
        fill="#ffffff"
        fillOpacity="0.92"
      />
    </svg>
  )
}

function SnipSelectWindowRoot() {
  const [capture, setCapture] = useState<SnipCapturePayload | null>(null)

  useEffect(() => {
    let active = true
    const loadCapture = async () => {
      try {
        const next = await callBridge({ kind: 'getPendingSnipCapture' })
        if (active && next) {
          setCapture(next)
        }
      } catch {
        // Ignore transient capture fetch errors
      }
    }
    void loadCapture()
    const onFocus = () => {
      void loadCapture()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      active = false
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  if (!capture) {
    return null
  }

  return (
    <Suspense fallback={null}>
      <SnipOverlay
        capture={capture}
        onSubmit={async (payload) => {
          await callBridge({
            kind: 'submitRegionSnip',
            captureId: payload.captureId,
            rect: payload.rect,
            croppedImage: payload.croppedImage,
            mode: payload.mode,
            question: payload.question,
          })
        }}
        onCancel={() => {
          void callBridge({ kind: 'cancelRegionSnip' })
        }}
      />
    </Suspense>
  )
}

function SnipCardWindowRoot() {
  const [cardState, setCardState] = useState<SnipCardState>(INITIAL_SNIP_CARD_STATE)

  useEffect(() => {
    let active = true
    void callBridge({ kind: 'getSnipCardState' })
      .then((initial) => {
        if (active && initial) {
          setCardState(initial)
        }
      })
      .catch(() => {})

    const unsub = subscribeEvents((evt) => {
      if (evt.channel === 'snip_state') {
        setCardState(evt.payload)
      }
    })
    return () => {
      active = false
      unsub()
    }
  }, [])

  return (
    <Suspense fallback={null}>
      <SnipAnswerCard
        state={cardState}
        standalone
        onFollowUp={async (question, mode) => {
          const img = cardState.croppedImage || cardState.result?.croppedImage
          if (!img) return
          await callBridge({
            kind: 'followUpSnip',
            croppedImage: img,
            question,
            previousAnswer: cardState.result?.directAnswer,
            mode,
          })
        }}
        onDeepVerify={async () => {
          const img = cardState.croppedImage || cardState.result?.croppedImage
          if (!img) return
          await callBridge({
            kind: 'analyzeSnipRegion',
            croppedImage: img,
            mode: 'research',
            question: cardState.question || cardState.result?.question,
          })
        }}
        onNewSnip={async () => {
          await callBridge({ kind: 'startRegionSnip', mode: cardState.mode })
        }}
        onCopy={async (text) => {
          await callBridge({ kind: 'copySnipText', text })
        }}
        onSaveToNotes={async (title, body) => {
          await callBridge({ kind: 'saveSnipToNotes', title, body })
        }}
        onClose={() => {
          void callBridge({ kind: 'closeSnipCard' })
        }}
      />
    </Suspense>
  )
}

export default function App() {
  const windowKind = getInitialWindowKind()
  if (windowKind === 'snip-select') {
    return <SnipSelectWindowRoot />
  }
  if (windowKind === 'snip-card') {
    return <SnipCardWindowRoot />
  }
  return <MainApp />
}

function MainApp() {
  const electronMode = isElectron()

  const [tab, setTab] = useState<NavTab>('dashboard')
  const [windowMode, setWindowMode] = useState<WindowMode>(getInitialWindowMode)
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG)
  const [permissions, setPermissions] = useState<SystemPermissions | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const [macWindows, setMacWindows] = useState<Array<{ id: string; title: string }>>([])
  const [selectedMacWin, setSelectedMacWin] = useState('')
  const [customUrl, setCustomUrl] = useState('https://')
  const [connectMenuOpen, setConnectMenuOpen] = useState(false)

  // Agent execution state
  const [commandInput, setCommandInput] = useState('')
  const includeImages = false
  const [updates, setUpdates] = useState<Update[]>([])
  const [busy, setBusy] = useState(false)
  const [paused, setPaused] = useState(false)
  const [pendingApproval, setPendingApproval] = useState<Update | null>(null)

  // Day 2 Live Execution Panel & Planner state (default to Drive + Hands-Free inside Electron)
  const [opMode, setOpMode] = useState<'dry-run' | 'guide' | 'background' | 'drive'>(() =>
    isElectron() ? 'drive' : 'dry-run',
  )
  const [handsFree, setHandsFree] = useState(() => isElectron())
  const [privateMode, setPrivateMode] = useState(true)
  const [executionState, setExecutionState] = useState<ExecutionState>('idle')
  const [currentTask, setCurrentTask] = useState<string | null>(null)
  const [activePlan, setActivePlan] = useState<ExecutionPlan | null>(null)
  const [planEvents, setPlanEvents] = useState<PlanExecutionEvent[]>([])
  const [orchestratorEvents, setOrchestratorEvents] = useState<OrchestratorEvent[]>([])
  const [currentScreenshot, setCurrentScreenshot] = useState<string | null>(null)
  const [executionSummary, setExecutionSummary] = useState<string | null>(null)
  const [executionFinalResult, setExecutionFinalResult] = useState<string | null>(null)
  const [executionError, setExecutionError] = useState<string | null>(null)
  const [analyzingScreen, setAnalyzingScreen] = useState(false)
  const [planningTask, setPlanningTask] = useState(false)

  // Freefall-style Esc × 2 Emergency Stop failsafe (double Escape within 800ms)
  useEffect(() => {
    let lastEsc = 0
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      const now = Date.now()
      if (now - lastEsc < 800) {
        lastEsc = 0
        void handleEmergencyStop()
      } else {
        lastEsc = now
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Teach Once & Studio state
  const [teachStatus, setTeachStatus] = useState<'idle' | 'recording' | 'paused'>('idle')
  const [teachSeconds, setTeachSeconds] = useState(0)
  const [recordedEvents, setRecordedEvents] = useState<RecordedEvent[]>([])
  const [teachName, setTeachName] = useState('')
  const [teachPrompt, setTeachPrompt] = useState('')
  const [generatingWorkflow, setGeneratingWorkflow] = useState(false)
  const [workflows, setWorkflows] = useState<WorkflowDefinition[]>([])
  const [activeWorkflowId, setActiveWorkflowId] = useState<string | null>(null)
  const [workflowVersions, setWorkflowVersions] = useState<WorkflowVersionSnapshot[]>([])
  const [workflowRunEvents, setWorkflowRunEvents] = useState<WorkflowRunEvent[]>([])
  const [shadowState, setShadowState] = useState<ShadowSessionState>(INITIAL_SHADOW_STATE)
  const [savingShadowWorkflow, setSavingShadowWorkflow] = useState(false)

  // Screen Vision state
  const [selectedScreenSource, setSelectedScreenSource] = useState<ScreenSource | null>(null)
  const [screenAnalysis, setScreenAnalysis] = useState<ScreenAnalysis | null>(null)
  const [liveScreen, setLiveScreen] = useState<LiveScreenState>(getLiveScreenState)
  const dashVideoRef = useRef<HTMLVideoElement | null>(null)

  // Smart Diff Live Vision Watch state
  const [liveWatchActive, setLiveWatchActive] = useState(false)
  const [liveWatchIntervalMs, setLiveWatchIntervalMs] = useState<LiveVisionIntervalMs>(4000)
  const [liveWatchSkippedFrames, setLiveWatchSkippedFrames] = useState(0)
  const [liveWatchTimeline, setLiveWatchTimeline] = useState<LiveWatchTimelineItem[]>([])
  const liveWatcherRef = useRef<LiveVisionWatcher | null>(null)
  const lumaCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const latestScreenMetaRef = useRef<{ sourceId: string | null; image: string | null }>({
    sourceId: null,
    image: null,
  })
  latestScreenMetaRef.current = {
    sourceId: selectedScreenSource?.id ?? null,
    image: screenAnalysis?.image ?? null,
  }

  useEffect(() => subscribeLiveScreen(setLiveScreen), [])

  useEffect(() => {
    const el = dashVideoRef.current
    if (!el) return
    if (liveScreen.active && liveScreen.stream) {
      el.srcObject = liveScreen.stream
      void el.play().catch(() => {})
    } else {
      el.srcObject = null
    }
  }, [liveScreen, tab, windowMode])

  // Memory, Marketplace, Schedules, Activity/Health, Skills & Native Desktop Context
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [marketplace, setMarketplace] = useState<WorkflowDefinition[]>([])
  const [schedules, setSchedules] = useState<WorkflowSchedule[]>([])
  const [frontmostApp, setFrontmostApp] = useState<FrontmostAppInfo | null>(null)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [hideFromScreenShare, setHideFromScreenShare] = useState(false)
  const [privacyState, setPrivacyState] = useState<PrivacyStatePayload | null>(null)
  const privacyStateRef = useRef<PrivacyStatePayload | null>(null)
  privacyStateRef.current = privacyState
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [snipCapture, setSnipCapture] = useState<SnipCapturePayload | null>(null)
  const [snipCardState, setSnipCardState] = useState<SnipCardState>(INITIAL_SNIP_CARD_STATE)
  const [snipModalOpen, setSnipModalOpen] = useState(false)
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([])
  const [systemHealth, setSystemHealth] = useState<SystemHealthSnapshot | null>(null)
  const [skills, setSkills] = useState<SkillDefinition[]>([])

  // Voice trigger counter, inline Dashboard Push-to-Talk & Opt-In "Hey NEURA" Wake-Word
  const [voiceTriggerCount, setVoiceTriggerCount] = useState(0)
  const [dashVoiceState, setDashVoiceState] = useState<'idle' | 'listening' | 'transcribing'>('idle')
  const dashRecRef = useRef<Recording | null>(null)
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false)
  const [wakeWordStatus, setWakeWordStatus] = useState('Off')
  const wakeControllerRef = useRef<WakeWordController | null>(null)
  const [continuousVoiceState, setContinuousVoiceState] = useState<ContinuousVoiceState>({
    active: false,
    phase: 'off',
    level: 0,
    lastHeard: '',
    error: null,
  })
  const continuousVoiceRef = useRef<ContinuousVoiceController | null>(null)
  const [meetingSession, setMeetingSession] = useState<MeetingCopilotSession>(() =>
    createInitialMeetingSession('meeting'),
  )
  const meetingSessionRef = useRef<MeetingCopilotSession>(meetingSession)
  meetingSessionRef.current = meetingSession
  const [meetingListeningPhase, setMeetingListeningPhase] = useState<string>('off')
  const [meetingSummarizing, setMeetingSummarizing] = useState(false)
  const [meetingAnswering, setMeetingAnswering] = useState(false)
  const [meetingExporting, setMeetingExporting] = useState(false)
  const meetingControllerRef = useRef<ContinuousVoiceController | null>(null)
  const voiceContextRef = useRef<VoiceSessionContext>(createEmptyVoiceContext())
  const [voiceContextBadge, setVoiceContextBadge] = useState<string | null>(null)
  const frontmostAppRef = useRef<FrontmostAppInfo | null>(null)
  frontmostAppRef.current = frontmostApp

  const RISKY_ACTION_RE =
    /\b(delete|remove|erase|send|email|mail|message|submit|pay|payment|purchase|buy|checkout|transfer|publish|password|passcode|secret|api.?key|credit.?card|bank|otp|cvv)\b/i

  function applyHandsFreePolicy(plan: ExecutionPlan): ExecutionPlan {
    if (!handsFree || opMode === 'dry-run') return plan
    const steps = plan.steps.map((step) => {
      const text = `${step.title} ${step.detail} ${JSON.stringify(step.params ?? {})}`
      const isRisky = step.tool === 'folder_organize' || RISKY_ACTION_RE.test(text)
      if (
        !isRisky &&
        [
          'open_app',
          'type_text',
          'press_shortcut',
          'click',
          'scroll',
          'browser_action',
          'browser_tab',
          'browser_search',
          'screen_capture',
          'screen_analyze',
          'verify',
          'respond',
        ].includes(step.tool)
      ) {
        return { ...step, requiresApproval: false }
      }
      return step
    })
    return {
      ...plan,
      requiresApproval: steps.some((s) => s.requiresApproval),
      steps,
    }
  }

  function speakShortReply(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(text.slice(0, 320))
    utter.rate = 1.05
    utter.onstart = () => {
      continuousVoiceRef.current?.setAssistantSpeaking(true)
      wakeControllerRef.current?.setAssistantSpeaking(true)
    }
    utter.onend = () => {
      continuousVoiceRef.current?.setAssistantSpeaking(false)
      wakeControllerRef.current?.setAssistantSpeaking(false)
    }
    utter.onerror = () => {
      continuousVoiceRef.current?.setAssistantSpeaking(false)
      wakeControllerRef.current?.setAssistantSpeaking(false)
    }
    window.speechSynthesis.speak(utter)
  }

  async function handleSmartVoiceCommand(
    spoken: string,
    opts?: { fromContinuousVoice?: boolean },
  ) {
    const clean = spoken.trim()
    if (!clean) return

    if (opts?.fromContinuousVoice && isStopListeningCommand(clean)) {
      continuousVoiceRef.current?.stop()
      setContinuousVoiceState({
        active: false,
        phase: 'off',
        level: 0,
        lastHeard: clean,
        error: null,
      })
      notify('Continuous voice stopped by voice command.', 'info')
      speakShortReply('Stopped listening.')
      return
    }

    if (/\b(watch me work|start shadow mode|shadow me|observe my steps)\b/i.test(clean)) {
      await handleStartShadowMode()
      speakShortReply('Shadow Mode is watching your steps. Let me know when you are done.')
      return
    }

    let latestFrontmost = frontmostAppRef.current
    if (electronMode) {
      try {
        latestFrontmost = await callBridge({ kind: 'frontmostApp' })
        if (latestFrontmost) {
          frontmostAppRef.current = latestFrontmost
          setFrontmostApp(latestFrontmost)
        }
      } catch {
        // Use cached frontmost app
      }
    }

    const followUp = resolveFollowUpVoiceCommand(
      clean,
      voiceContextRef.current,
      latestFrontmost,
    )
    voiceContextRef.current = followUp.nextContext
    setVoiceContextBadge(formatVoiceContextBadge(followUp.nextContext))

    const effectiveGoal = followUp.resolvedCommand
    setCommandInput(effectiveGoal)
    if (followUp.rewritten) {
      notify(`${followUp.reason}: "${effectiveGoal}"`, 'info')
    }

    if (/\b(screen|what is on|analyze|explain this error|where is)\b/i.test(effectiveGoal)) {
      const analysis = await handleAnalyzeMyScreen(effectiveGoal)
      if (analysis) speakShortReply(analysis.answer || analysis.summary)
    } else if (opMode === 'dry-run' && !opts?.fromContinuousVoice) {
      await handlePlanTask(effectiveGoal)
    } else {
      const plan = await handlePlanTask(effectiveGoal)
      if (plan) {
        const replayed = await tryReplayMatchedWorkflow(plan)
        if (!replayed) {
          await handleExecutePlan(plan)
        }
      }
    }
  }

  function handleToggleContinuousVoice(enabled: boolean) {
    if (!enabled) {
      continuousVoiceRef.current?.stop()
      setContinuousVoiceState({
        active: false,
        phase: 'off',
        level: 0,
        lastHeard: '',
        error: null,
      })
      notify('Continuous hands-free voice stopped.', 'info')
      return
    }

    // Pause wake-word or meeting copilot listener if active so mics never conflict
    if (wakeWordEnabled) {
      wakeControllerRef.current?.stop()
      setWakeWordEnabled(false)
      setWakeWordStatus('Off')
    }
    if (meetingSessionRef.current.active) {
      meetingControllerRef.current?.stop()
      setMeetingListeningPhase('off')
      setMeetingSession((prev) => ({ ...prev, active: false, updatedAt: Date.now() }))
    }

    if (!continuousVoiceRef.current) {
      continuousVoiceRef.current = createContinuousVoiceController({
        transcribeWav: async (wavAudio) => {
          const res = await callBridge({ kind: 'transcribe', audio: wavAudio })
          return res.text
        },
        onCommand: async (transcript) => {
          notify(`Heard: "${transcript}"`, 'success')
          await smartVoiceCommandRef.current(transcript, { fromContinuousVoice: true })
        },
        onBargeIn: () => {
          if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel()
          }
        },
        onStateChange: (next) => {
          setContinuousVoiceState(next)
        },
      })
    }

    void continuousVoiceRef.current.start().then((next) => {
      if (next.active) {
        if (opMode === 'dry-run') {
          setOpMode('drive')
        }
        notify(
          'Continuous voice active! Give commands back-to-back even while Brave or other apps are open. Say "stop listening" anytime.',
          'success',
        )
      } else {
        notify(next.error || 'Unable to start continuous voice listening.', 'error')
      }
    })
  }

  const smartVoiceCommandRef = useRef(handleSmartVoiceCommand)
  smartVoiceCommandRef.current = handleSmartVoiceCommand

  function handleToggleWakeWord(enabled: boolean) {
    if (!enabled) {
      wakeControllerRef.current?.stop()
      setWakeWordEnabled(false)
      setWakeWordStatus('Off')
      notify('Hey NEURA wake-word listening stopped.', 'info')
      return
    }
    if (meetingSessionRef.current.active) {
      meetingControllerRef.current?.stop()
      setMeetingListeningPhase('off')
      setMeetingSession((prev) => ({ ...prev, active: false, updatedAt: Date.now() }))
    }
    if (!wakeControllerRef.current) {
      wakeControllerRef.current = createWakeWordController({
        onWakeCommand: (cmd) => {
          const clean = cmd.trim()
          if (!clean) {
            notify('Heard "Hey NEURA". Say a command after the wake phrase.', 'info')
            return
          }
          notify(`Wake command: “${clean}”`, 'success')
          void smartVoiceCommandRef.current(clean)
        },
        onBargeIn: () => {
          if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel()
          }
          setWakeWordStatus('Barge-in · Listening')
        },
        onStateChange: (state) => {
          setWakeWordEnabled(state.active)
          if (state.error) {
            setWakeWordStatus(state.error)
          } else if (state.active && state.listening) {
            setWakeWordStatus(
              state.lastHeard
                ? `Listening (${state.mode}) · "${state.lastHeard.slice(0, 30)}"`
                : `Listening (${state.mode})`,
            )
          } else if (state.active) {
            setWakeWordStatus(`Starting (${state.mode})…`)
          } else {
            setWakeWordStatus('Off')
          }
        },
        transcribeClip: async (blob) => {
          const audio = await blob.arrayBuffer()
          const res = await callBridge({ kind: 'transcribe', audio })
          return res.text
        },
      })
    }
    void wakeControllerRef.current.start().then((nextState) => {
      if (nextState.active) {
        setWakeWordEnabled(true)
        notify(
          'Hey NEURA hands-free wake-word enabled. Say "Hey NEURA <command>" anytime.',
          'success',
        )
      } else {
        setWakeWordEnabled(false)
        notify(
          nextState.error || 'Wake-word voice listening is not supported in this browser.',
          'error',
        )
      }
    })
  }

  async function sampleImageTo16x9Luma(imageDataUrl: string): Promise<Uint8Array> {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return hashStringToLumaGrid(imageDataUrl.slice(0, 2048))
    }
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error('Failed to decode live frame'))
        el.src = imageDataUrl
      })
      if (!lumaCanvasRef.current) {
        const c = document.createElement('canvas')
        c.width = 16
        c.height = 9
        lumaCanvasRef.current = c
      }
      const ctx = lumaCanvasRef.current.getContext('2d', { willReadFrequently: true })
      if (!ctx) return hashStringToLumaGrid(imageDataUrl.slice(0, 2048))
      ctx.drawImage(img, 0, 0, 16, 9)
      const pixels = ctx.getImageData(0, 0, 16, 9).data
      const grid = new Uint8Array(16 * 9)
      for (let i = 0; i < grid.length; i++) {
        const offset = i * 4
        grid[i] = Math.round(
          0.299 * pixels[offset] + 0.587 * pixels[offset + 1] + 0.114 * pixels[offset + 2],
        )
      }
      return grid
    } catch {
      return hashStringToLumaGrid(imageDataUrl.slice(0, 2048))
    }
  }

  const analyzeMyScreenRef = useRef<((question?: string) => Promise<ScreenAnalysis | null>) | null>(
    null,
  )

  function ensureLiveWatcher(): LiveVisionWatcher {
    if (!liveWatcherRef.current) {
      liveWatcherRef.current = new LiveVisionWatcher({
        intervalMs: liveWatchIntervalMs,
        captureLumaGrid: async () => {
          if (getLiveScreenState().active) {
            const frame = await grabLiveFrame(0)
            if (frame?.image) {
              return await sampleImageTo16x9Luma(frame.image)
            }
          }
          const fallbackSeed =
            latestScreenMetaRef.current.sourceId ||
            latestScreenMetaRef.current.image?.slice(0, 256) ||
            'neura-static-screen'
          return hashStringToLumaGrid(fallbackSeed)
        },
        analyzeFrame: async () => {
          const fn = analyzeMyScreenRef.current
          if (!fn) return null
          const res = await fn('Summarize what changed on my screen.')
          if (!res) return null
          return {
            sourceName: res.sourceName,
            summary: res.summary,
            visibleApps: res.visibleApps,
            capturedAt: res.capturedAt,
          }
        },
        onEntry: (_entry, state) => {
          setLiveWatchSkippedFrames(state.skippedFrames)
          setLiveWatchTimeline([...state.timeline].reverse())
        },
        onSkipped: (_delta, state) => {
          setLiveWatchSkippedFrames(state.skippedFrames)
        },
        onError: (err) => {
          notify(err instanceof Error ? err.message : 'Live Vision Watch failed.', 'error')
        },
      })
    }
    return liveWatcherRef.current
  }

  function handleToggleLiveWatch(enabled: boolean) {
    if (!enabled) {
      liveWatcherRef.current?.stop()
      setLiveWatchActive(false)
      notify('Smart Live Vision Watch stopped.', 'info')
      return
    }
    const watcher = ensureLiveWatcher()
    watcher.start(liveWatchIntervalMs)
    setLiveWatchActive(true)
    notify(
      `Smart Live Vision Watch started (${liveWatchIntervalMs / 1000}s interval, diff-filtered).`,
      'success',
    )
  }

  function handleChangeLiveWatchInterval(ms: LiveVisionIntervalMs) {
    setLiveWatchIntervalMs(ms)
    if (liveWatchActive && liveWatcherRef.current) {
      liveWatcherRef.current.start(ms)
    }
  }

  // Sync busy state to continuous voice so it pauses during execution and resumes right after
  useEffect(() => {
    continuousVoiceRef.current?.setBusy(busy || planningTask || analyzingScreen)
  }, [busy, planningTask, analyzingScreen])

  async function handleRefreshMeetingSummary(sessionOverride?: MeetingCopilotSession) {
    const targetSession = sessionOverride ?? meetingSessionRef.current
    if (targetSession.transcript.length === 0) return
    setMeetingSummarizing(true)
    try {
      const res = await callBridge({
        kind: 'summarizeMeetingTranscript',
        title: targetSession.title.trim() || 'Live Session',
        mode: targetSession.mode,
        transcript: targetSession.transcript.map((entry) => ({
          text: entry.text,
          timestamp: entry.timestamp,
        })),
        existingTakeaways: targetSession.keyTakeaways,
        existingActions: targetSession.actionItems.map((item) => item.text),
      })

      setMeetingSession((prev) => {
        const doneById = new Map<string, boolean>()
        const doneByText = new Map<string, boolean>()
        for (const item of prev.actionItems) {
          doneById.set(item.id, Boolean(item.done))
          doneByText.set(item.text.trim().toLowerCase(), Boolean(item.done))
        }
        const mergedActions: MeetingActionItem[] = res.actionItems.map((item) => ({
          ...item,
          done:
            doneById.get(item.id) ??
            doneByText.get(item.text.trim().toLowerCase()) ??
            Boolean(item.done),
        }))
        const next: MeetingCopilotSession = {
          ...prev,
          summary: res.summary,
          keyTakeaways: res.keyTakeaways,
          actionItems: mergedActions,
          updatedAt: Date.now(),
        }
        meetingSessionRef.current = next
        return next
      })
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to summarize meeting transcript.',
        'error',
      )
    } finally {
      setMeetingSummarizing(false)
    }
  }

  async function handleAskMeetingQuestion(
    question: string,
    sessionOverride?: MeetingCopilotSession,
  ) {
    const cleanQuestion = scrubTranscriptSecrets(question).trim()
    if (!cleanQuestion) return
    const targetSession = sessionOverride ?? meetingSessionRef.current
    setMeetingAnswering(true)
    try {
      const answer = await callBridge({
        kind: 'answerMeetingQuestion',
        question: cleanQuestion,
        mode: targetSession.mode,
        recentTranscript: targetSession.transcript.slice(-15).map((entry) => entry.text),
      })
      setMeetingSession((prev) => {
        const next: MeetingCopilotSession = {
          ...prev,
          quickAnswers: [
            answer,
            ...prev.quickAnswers.filter((existing) => existing.id !== answer.id),
          ].slice(0, 30),
          updatedAt: Date.now(),
        }
        meetingSessionRef.current = next
        return next
      })
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to generate a quick answer.',
        'error',
      )
    } finally {
      setMeetingAnswering(false)
    }
  }

  async function handleAddMeetingUtterance(rawText: string) {
    const cleanText = scrubTranscriptSecrets(rawText).trim()
    if (!cleanText) return
    const now = Date.now()
    const isQuestion = detectQuestionInUtterance(cleanText)
    const entry: MeetingTranscriptEntry = {
      id: `utt-${now}-${Math.random().toString(36).slice(2, 6)}`,
      text: cleanText,
      timestamp: now,
      isQuestion,
    }
    const prev = meetingSessionRef.current
    const nextSession: MeetingCopilotSession = {
      ...prev,
      transcript: [...prev.transcript, entry],
      updatedAt: now,
    }
    meetingSessionRef.current = nextSession
    setMeetingSession(nextSession)

    const tasks: Array<Promise<void>> = [handleRefreshMeetingSummary(nextSession)]
    if (isQuestion) {
      tasks.push(handleAskMeetingQuestion(cleanText, nextSession))
    }
    await Promise.all(tasks)
  }

  const addMeetingUtteranceRef = useRef(handleAddMeetingUtterance)
  addMeetingUtteranceRef.current = handleAddMeetingUtterance

  function handleToggleMeetingCopilot(enabled: boolean) {
    if (!enabled) {
      meetingControllerRef.current?.stop()
      setMeetingListeningPhase('off')
      setMeetingSession((prev) => {
        const next = { ...prev, active: false, updatedAt: Date.now() }
        meetingSessionRef.current = next
        return next
      })
      notify('Live Meeting Copilot stopped.', 'info')
      return
    }

    if (wakeWordEnabled) {
      wakeControllerRef.current?.stop()
      setWakeWordEnabled(false)
      setWakeWordStatus('Off')
    }
    if (continuousVoiceState.active) {
      continuousVoiceRef.current?.stop()
      setContinuousVoiceState({
        active: false,
        phase: 'off',
        level: 0,
        lastHeard: '',
        error: null,
      })
    }

    if (!meetingControllerRef.current) {
      meetingControllerRef.current = createContinuousVoiceController({
        transcribeWav: async (wavAudio) => {
          const res = await callBridge({ kind: 'transcribe', audio: wavAudio })
          return res.text
        },
        onCommand: async (transcript) => {
          await addMeetingUtteranceRef.current(transcript)
        },
        onStateChange: (next) => {
          setMeetingListeningPhase(next.phase)
          if (!next.active && next.error) {
            setMeetingSession((prev) => {
              const updated = { ...prev, active: false, updatedAt: Date.now() }
              meetingSessionRef.current = updated
              return updated
            })
          }
        },
      })
    }

    setMeetingSession((prev) => {
      const next = { ...prev, active: true, updatedAt: Date.now() }
      meetingSessionRef.current = next
      return next
    })

    void meetingControllerRef.current.start().then((next) => {
      if (next.active) {
        setMeetingListeningPhase(next.phase)
        notify(
          'Live Meeting Copilot listening. Takeaways, action items & quick answers update live.',
          'success',
        )
      } else {
        setMeetingListeningPhase('error')
        setMeetingSession((prev) => {
          const updated = { ...prev, active: false, updatedAt: Date.now() }
          meetingSessionRef.current = updated
          return updated
        })
        notify(next.error || 'Unable to start microphone for Live Meeting Copilot.', 'error')
      }
    })
  }

  function handleChangeMeetingTitle(title: string) {
    setMeetingSession((prev) => {
      const next = { ...prev, title, updatedAt: Date.now() }
      meetingSessionRef.current = next
      return next
    })
  }

  function handleChangeMeetingMode(mode: MeetingCopilotMode) {
    setMeetingSession((prev) => {
      const next = { ...prev, mode, updatedAt: Date.now() }
      meetingSessionRef.current = next
      return next
    })
  }

  function handleToggleMeetingActionDone(actionId: string) {
    setMeetingSession((prev) => {
      const next: MeetingCopilotSession = {
        ...prev,
        actionItems: prev.actionItems.map((item) =>
          item.id === actionId ? { ...item, done: !item.done } : item,
        ),
        updatedAt: Date.now(),
      }
      meetingSessionRef.current = next
      return next
    })
  }

  async function handleExportMeetingNotes(format: 'notes' | 'markdown') {
    const s = meetingSessionRef.current
    setMeetingExporting(true)
    try {
      const res = await callBridge({
        kind: 'exportMeetingNotes',
        format,
        title: s.title.trim() || 'Live Session',
        mode: s.mode,
        summary: s.summary,
        keyTakeaways: s.keyTakeaways,
        actionItems: s.actionItems,
        quickAnswers: s.quickAnswers,
        transcript: s.transcript,
      })
      const detail =
        res.filePath && !res.message.includes(res.filePath)
          ? `${res.message} (${res.filePath})`
          : res.message
      notify(detail || 'Exported meeting notes.', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to export meeting notes.', 'error')
    } finally {
      setMeetingExporting(false)
    }
  }

  async function handleCopyMeetingMarkdown() {
    try {
      const markdown = formatMeetingMarkdown(meetingSessionRef.current)
      await callBridge({ kind: 'copySnipText', text: markdown })
      notify('Copied meeting notes Markdown to clipboard.', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to copy meeting notes.', 'error')
    }
  }

  function handleClearMeetingSession() {
    meetingControllerRef.current?.stop()
    setMeetingListeningPhase('off')
    const fresh = createInitialMeetingSession(meetingSessionRef.current.mode)
    meetingSessionRef.current = fresh
    setMeetingSession(fresh)
    notify('Cleared Meeting Copilot session.', 'info')
  }

  // Stop Wake-Word, Continuous Voice, Meeting Copilot, and Live Vision Watcher immediately on unmount
  useEffect(() => {
    return () => {
      wakeControllerRef.current?.stop()
      continuousVoiceRef.current?.stop()
      meetingControllerRef.current?.stop()
      liveWatcherRef.current?.stop()
    }
  }, [])

  async function handleDashboardVoiceToggle() {
    if (dashVoiceState === 'listening' && dashRecRef.current) {
      dashRecRef.current.stop()
      return
    }
    if (dashVoiceState === 'transcribing') return
    try {
      const rec = await startRecording()
      dashRecRef.current = rec
      setDashVoiceState('listening')
      setExecutionState('listening')
      const audio = await rec.audio
      dashRecRef.current = null
      setDashVoiceState('transcribing')
      const { text } = await callBridge({ kind: 'transcribe', audio })
      const spoken = text.trim()
      setDashVoiceState('idle')
      if (!spoken) {
        setExecutionState('idle')
        notify('No speech detected. Speak clearly and try again.', 'info')
        return
      }
      notify(`Heard: “${spoken}”`, 'success')
      // Smart voice routing directly from Dashboard (hands-free in Drive mode)
      await handleSmartVoiceCommand(spoken)
    } catch (err) {
      dashRecRef.current = null
      setDashVoiceState('idle')
      setExecutionState('idle')
      notify(err instanceof Error ? err.message : 'Microphone or transcription failed.', 'error')
    }
  }

  // Settings form state
  const [providerDraft, setProviderDraft] = useState<Model>('direct')
  const [modelDraft, setModelDraft] = useState('gemini-3.5-flash-lite')
  const [shortcutDraft, setShortcutDraft] = useState('CommandOrControl+Shift+Space')
  const [emergencyDraft, setEmergencyDraft] = useState('CommandOrControl+Shift+Escape')
  const [geminiKeyDraft, setGeminiKeyDraft] = useState('')
  const [assemblyKeyDraft, setAssemblyKeyDraft] = useState('')
  const [ollamaStatus, setOllamaStatus] = useState<{
    loading: boolean
    checked: boolean
    reachable: boolean
    baseUrl: string
    models: Array<{ name: string; sizeMb: number; visionCapable: boolean }>
    error?: string
  }>({
    loading: false,
    checked: false,
    reachable: false,
    baseUrl: 'http://127.0.0.1:11434',
    models: [],
  })

  // Toast notification
  const [toast, setToast] = useState<Toast | null>(null)

  function notify(message: string, tone: Toast['tone'] = 'info') {
    const latestPrivacy = privacyStateRef.current
    if (
      (latestPrivacy?.settings.enabled || latestPrivacy?.status.active) &&
      latestPrivacy?.settings.suppressNotifications &&
      tone !== 'error'
    ) {
      return
    }
    const id = Date.now()
    setToast({ id, message, tone })
    setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr))
    }, 4200)
  }

  // Initial hydrate
  useEffect(() => {
    let mounted = true
    async function bootstrap() {
      try {
        const [
          cfg,
          wfs,
          mkt,
          mems,
          perms,
          scheds,
          frontApp,
          displayList,
          skillList,
          audits,
          health,
          privacy,
          initialShadow,
        ] = await Promise.all([
          callBridge({ kind: 'config' }),
          callBridge({ kind: 'listWorkflows' }),
          callBridge({ kind: 'listMarketplace' }),
          callBridge({ kind: 'listMemories' }),
          callBridge({ kind: 'permissions' }),
          callBridge({ kind: 'listSchedules' }).catch(() => [] as WorkflowSchedule[]),
          callBridge({ kind: 'frontmostApp' }).catch(() => null),
          callBridge({ kind: 'displays' }).catch(() => [] as DisplayInfo[]),
          callBridge({ kind: 'listSkills' }).catch(() => [] as SkillDefinition[]),
          callBridge({ kind: 'listAuditLog', limit: 200 }).catch(() => [] as AuditEntry[]),
          callBridge({ kind: 'systemHealth' }).catch(() => null),
          callBridge({ kind: 'getPrivacyState' }).catch(() => null),
          callBridge({ kind: 'getShadowState' }).catch(() => null),
        ])
        if (!mounted) return
        setConfig(cfg)
        if (initialShadow) {
          setShadowState(initialShadow)
        }
        if (privacy) {
          setPrivacyState(privacy)
          setHideFromScreenShare(Boolean(privacy.settings.enabled))
        } else {
          setHideFromScreenShare(
            Boolean(cfg.hideFromScreenShare ?? health?.hideFromScreenShare ?? false),
          )
        }
        setProviderDraft(cfg.provider)
        setModelDraft(cfg.model)
        setShortcutDraft(cfg.shortcut)
        setEmergencyDraft(cfg.emergencyShortcut || 'CommandOrControl+Shift+Escape')
        setWorkflows(wfs)
        setActiveWorkflowId(wfs[0]?.id ?? null)
        setMarketplace(mkt)
        setMemories(mems)
        setPermissions(perms)
        setSchedules(scheds)
        setFrontmostApp(frontApp)
        setDisplays(displayList)
        setSkills(skillList)
        setAuditEntries(audits)
        setSystemHealth(health)
      } catch (err) {
        if (mounted) {
          notify(err instanceof Error ? err.message : 'Failed to load desktop state.', 'error')
        }
      }
    }
    void bootstrap()
    return () => {
      mounted = false
    }
  }, [])

  async function refreshActivityAndHealth() {
    const [audits, health] = await Promise.all([
      callBridge({ kind: 'listAuditLog', limit: 200 }).catch(() => [] as AuditEntry[]),
      callBridge({ kind: 'systemHealth' }).catch(() => null),
    ])
    setAuditEntries(audits)
    if (health) {
      setSystemHealth(health)
      setHideFromScreenShare(Boolean(health.hideFromScreenShare))
    }
  }

  // Refresh audit trail and system health whenever the Activity & Health view opens
  useEffect(() => {
    if (tab === 'activity') {
      void refreshActivityAndHealth()
    }
  }, [tab])

  async function handleDetectOllamaModels(silent = false) {
    setOllamaStatus((prev) => ({ ...prev, loading: true, error: undefined }))
    try {
      const res = await callBridge({ kind: 'listOllamaModels' })
      setOllamaStatus({
        loading: false,
        checked: true,
        reachable: res.reachable,
        baseUrl: res.baseUrl,
        models: res.models,
        error: res.error,
      })
      if (!silent) {
        if (res.reachable && res.models.length > 0) {
          notify(
            `Detected ${res.models.length} local Ollama model${res.models.length === 1 ? '' : 's'}.`,
            'success',
          )
        } else if (res.reachable) {
          notify('Ollama is running, but no local models are installed yet.', 'info')
        }
      }
    } catch (err) {
      setOllamaStatus((prev) => ({
        ...prev,
        loading: false,
        checked: true,
        reachable: false,
        models: [],
        error: err instanceof Error ? err.message : 'Unable to reach local Ollama server.',
      }))
    }
  }

  useEffect(() => {
    if (tab === 'settings' && providerDraft === 'ollama' && !ollamaStatus.checked && !ollamaStatus.loading) {
      void handleDetectOllamaModels(true)
    }
  }, [tab, providerDraft, ollamaStatus.checked, ollamaStatus.loading])

  const topSuggestedSkills = useMemo(() => {
    const source = skills.length > 0 ? skills : suggestSkillsForApp(frontmostApp?.appName)
    const normalizedApp = frontmostApp?.appName?.trim().toLowerCase() ?? ''
    if (!normalizedApp) {
      return source.slice(0, 2)
    }
    return source
      .map((skill, index) => {
        let score = 0
        for (const app of skill.apps ?? []) {
          const candidate = app.trim().toLowerCase()
          if (!candidate) continue
          if (candidate === normalizedApp) {
            score = 2
            break
          }
          if (candidate.includes(normalizedApp) || normalizedApp.includes(candidate)) {
            score = Math.max(score, 1)
          }
        }
        return { skill, index, score }
      })
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, 2)
      .map((entry) => entry.skill)
  }, [skills, frontmostApp])

  // Global ⌘K / Ctrl+K Command Palette & ⌘⇧A / Ctrl+Shift+A Quick Snip shortcuts
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((prev) => !prev)
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        void handleStartRegionSnip()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Gently refresh active OS app context every 4 seconds while Floating Overlay HUD is open
  useEffect(() => {
    if (windowMode !== 'overlay') return
    let active = true
    const refreshFrontmost = () => {
      void callBridge({ kind: 'frontmostApp' })
        .then((info) => {
          if (active) setFrontmostApp(info)
        })
        .catch(() => {})
    }
    refreshFrontmost()
    const timer = window.setInterval(refreshFrontmost, 4000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [windowMode])

  // Subscribe to IPC agent updates and desktop events
  useEffect(() => {
    const handleAgentUpdate = (evt: Update) => {
      setUpdates((prev) => [...prev.slice(-49), evt])
      if (evt.phase === 'approval') {
        setPendingApproval(evt)
        setBusy(true)
        setExecutionState('awaiting_approval')
      } else if (evt.phase === 'paused') {
        setPaused(true)
      } else if (evt.phase === 'complete') {
        setPendingApproval(null)
        setBusy(false)
        setPaused(false)
        setExecutionState('completed')
        setExecutionFinalResult(evt.message)
      } else if (evt.phase === 'failed') {
        setPendingApproval(null)
        setBusy(false)
        setPaused(false)
        setExecutionState('failed')
        setExecutionError(evt.message)
      } else if (evt.phase === 'stopped') {
        setPendingApproval(null)
        setBusy(false)
        setPaused(false)
        setExecutionState('idle')
      } else {
        setPendingApproval(null)
        setBusy(true)
        setPaused(false)
        if (evt.phase === 'observing') setExecutionState('analyzing')
        else if (evt.phase === 'planning') setExecutionState('planning')
        else if (evt.phase === 'acting') setExecutionState('executing')
        else if (evt.phase === 'verified') setExecutionState('verifying')
      }
    }

    const unsubUpdates = subscribeUpdates(handleAgentUpdate)
    const unsubEvents = subscribeEvents((evt) => {
      if (evt.channel === 'plan') {
        const pe = evt.event
        setPlanEvents((prev) => [...prev.slice(-79), pe])
        setExecutionState(pe.state)
        if (pe.screenshot) setCurrentScreenshot(pe.screenshot)
        if (pe.finalResult) setExecutionFinalResult(pe.finalResult)
        if (pe.error) setExecutionError(pe.error)
        if (pe.stepId && pe.stepStatus) {
          setActivePlan((prev) => {
            if (!prev || prev.id !== pe.planId) return prev
            return {
              ...prev,
              steps: prev.steps.map((step) =>
                step.id === pe.stepId
                  ? {
                      ...step,
                      status: pe.stepStatus!,
                      retries:
                        pe.stepStatus === 'retrying' ? (step.retries ?? 0) + 1 : step.retries,
                      result:
                        pe.stepStatus === 'completed'
                          ? pe.detail || pe.message || step.result
                          : step.result,
                      error: pe.error || (pe.stepStatus === 'failed' ? pe.message : step.error),
                    }
                  : step,
              ),
            }
          })
        }
        if (pe.state === 'completed' || pe.state === 'failed' || pe.state === 'idle') {
          setBusy(false)
          setPaused(false)
        } else if (pe.state === 'executing' || pe.state === 'verifying' || pe.state === 'analyzing') {
          setBusy(true)
        }
      } else if (evt.channel === 'orchestrator') {
        const oe = evt.event
        setOrchestratorEvents((prev) => [...prev.slice(-79), oe])
        if (oe.phase === 'retrying' || oe.phase === 'replanning' || oe.phase === 'starting') {
          setExecutionState('planning')
          setBusy(true)
        } else if (oe.phase === 'working') {
          setExecutionState('executing')
          setBusy(true)
        } else if (oe.phase === 'approval') {
          setExecutionState('awaiting_approval')
          setBusy(true)
        } else if (oe.phase === 'verified') {
          setExecutionState('verifying')
          setBusy(true)
        } else if (oe.phase === 'completed') {
          setExecutionState('completed')
          setBusy(false)
          setPaused(false)
          setExecutionFinalResult(oe.message)
        } else if (oe.phase === 'failed') {
          setExecutionState('failed')
          setBusy(false)
          setPaused(false)
          setExecutionError(oe.detail || oe.message)
        } else if (oe.phase === 'cancelled') {
          setExecutionState('idle')
          setBusy(false)
          setPaused(false)
        }
      } else if (evt.channel === 'workflow') {
        const we = evt.event
        setWorkflowRunEvents((prev) => [...prev.slice(-79), we])
        const finished =
          (we.totalSteps > 0 &&
            we.stepIndex >= we.totalSteps - 1 &&
            (we.status === 'verified' || we.status === 'recovered')) ||
          we.status === 'failed' ||
          we.status === 'stopped'
        if (finished) {
          void callBridge({ kind: 'listWorkflows' })
            .then((wfs) => setWorkflows(wfs))
            .catch(() => {})
        }
      } else if (evt.channel === 'teach') {
        setRecordedEvents((prev) =>
          prev.some((e) => e.id === evt.event.id) ? prev : [...prev, evt.event],
        )
      } else if (evt.channel === 'mode') {
        setWindowMode(evt.mode)
      } else if (evt.channel === 'emergency') {
        stopLiveScreen()
        wakeControllerRef.current?.stop()
        setWakeWordEnabled(false)
        setWakeWordStatus('Stopped')
        meetingControllerRef.current?.stop()
        setMeetingListeningPhase('off')
        setMeetingSession((prev) => {
          const next = { ...prev, active: false, updatedAt: Date.now() }
          meetingSessionRef.current = next
          return next
        })
        liveWatcherRef.current?.stop()
        setLiveWatchActive(false)
        setPendingApproval(null)
        setBusy(false)
        setPaused(false)
        setTeachStatus('idle')
        setShadowState(INITIAL_SHADOW_STATE)
        setExecutionState('failed')
        setExecutionError(evt.message || 'Emergency Stop activated.')
        notify(evt.message || 'Emergency Stop activated.', 'error')
      } else if (evt.channel === 'voice-trigger') {
        setTab('voice')
        setVoiceTriggerCount((c) => c + 1)
      } else if (evt.channel === 'privacy') {
        setPrivacyState(evt.payload)
        setHideFromScreenShare(Boolean(evt.payload.settings.enabled))
        setConfig((prev) => ({
          ...prev,
          hideFromScreenShare: Boolean(evt.payload.settings.enabled),
          privacySettings: evt.payload.settings,
        }))
        setSystemHealth((prev) =>
          prev ? { ...prev, hideFromScreenShare: Boolean(evt.payload.settings.enabled) } : prev,
        )
      } else if (evt.channel === 'snip_state') {
        setSnipCardState(evt.payload)
        if (
          !electronMode &&
          (evt.payload.status === 'analyzing' ||
            evt.payload.status === 'ready' ||
            evt.payload.status === 'error')
        ) {
          setSnipModalOpen(true)
        }
      } else if (evt.channel === 'shadow_state') {
        setShadowState(evt.payload)
      }
    })

    return () => {
      unsubUpdates()
      unsubEvents()
    }
  }, [])

  // Teach Once elapsed timer
  useEffect(() => {
    if (teachStatus !== 'recording') return
    const timer = setInterval(() => setTeachSeconds((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [teachStatus])

  const activeWorkflowVersionMeta = useMemo(() => {
    const active = workflows.find((w) => w.id === activeWorkflowId)
    return active ? `${active.id}:${active.version}:${active.updatedAt}` : ''
  }, [workflows, activeWorkflowId])

  // Load version history whenever activeWorkflowId or its saved version changes
  useEffect(() => {
    let cancelled = false
    if (!activeWorkflowId) {
      setWorkflowVersions([])
      return
    }
    void callBridge({ kind: 'listWorkflowVersions', workflowId: activeWorkflowId })
      .then((list) => {
        if (!cancelled) setWorkflowVersions(list)
      })
      .catch(() => {
        if (!cancelled) setWorkflowVersions([])
      })
    return () => {
      cancelled = true
    }
  }, [activeWorkflowId, activeWorkflowVersionMeta])

  // Global in-window Emergency Stop shortcut (Cmd/Ctrl + Shift + Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'Escape') {
        e.preventDefault()
        void handleEmergencyStop()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const orbState: OrbState = useMemo(() => {
    if (pendingApproval || executionState === 'awaiting_approval') return 'approval'
    if (executionState === 'failed') return 'error'
    if (executionState === 'listening') return 'listening'
    if (executionState === 'analyzing' || executionState === 'planning') return 'thinking'
    if (executionState === 'executing' || executionState === 'verifying') return 'executing'
    const last = updates.at(-1)
    if (!last) return 'idle'
    if (last.phase === 'failed') return 'error'
    if (last.phase === 'observing' || last.phase === 'planning') return 'thinking'
    if (last.phase === 'acting' || last.phase === 'verified') return 'executing'
    return 'idle'
  }, [pendingApproval, executionState, updates])

  const lastAssistantMessage = useMemo(() => {
    const done = [...updates].reverse().find((u) => u.phase === 'complete')
    return done?.message ?? null
  }, [updates])

  async function handleEmergencyStop() {
    stopLiveScreen()
    wakeControllerRef.current?.stop()
    setWakeWordEnabled(false)
    setWakeWordStatus('Stopped')
    continuousVoiceRef.current?.stop()
    setContinuousVoiceState({
      active: false,
      phase: 'off',
      level: 0,
      lastHeard: '',
      error: null,
    })
    meetingControllerRef.current?.stop()
    setMeetingListeningPhase('off')
    setMeetingSession((prev) => {
      const next = { ...prev, active: false, updatedAt: Date.now() }
      meetingSessionRef.current = next
      return next
    })
    liveWatcherRef.current?.stop()
    setLiveWatchActive(false)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    try {
      setShadowState(INITIAL_SHADOW_STATE)
      void callRaw({ kind: 'discardShadowMode' }).catch(() => {})
      await callRaw({ kind: 'emergencyStop' })
      setPendingApproval(null)
      setBusy(false)
      setPaused(false)
      setTeachStatus('idle')
      notify('Emergency Stop triggered: all actions halted.', 'error')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Emergency stop failed.', 'error')
    }
  }

  async function handleSwitchWindowMode(mode: WindowMode) {
    setWindowMode(mode)
    try {
      await callRaw({ kind: 'setWindowMode', mode })
    } catch {
      // Keep local toggle responsive
    }
  }

  async function handleUpdatePrivacySettings(
    patch: Partial<Omit<PrivacySettings, 'shortcuts'>> & {
      shortcuts?: Partial<PrivacySettings['shortcuts']>
    },
  ) {
    try {
      const updated = await callBridge({ kind: 'updatePrivacySettings', settings: patch })
      setPrivacyState(updated)
      setHideFromScreenShare(Boolean(updated.settings.enabled))
      setConfig((prev) => ({
        ...prev,
        hideFromScreenShare: Boolean(updated.settings.enabled),
        privacySettings: updated.settings,
      }))
      setSystemHealth((prev) =>
        prev ? { ...prev, hideFromScreenShare: Boolean(updated.settings.enabled) } : prev,
      )
      if (tab === 'activity') {
        void refreshActivityAndHealth()
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to update Privacy settings.',
        'error',
      )
    }
  }

  async function handleStartCleanShare(displayId?: string) {
    try {
      const updated = await callBridge({ kind: 'startCleanShare', displayId })
      setPrivacyState(updated)
      setHideFromScreenShare(Boolean(updated.settings.enabled))
      notify(
        'Clean Share started. Select "NEURA - Clean Share" in your meeting app.',
        'success',
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to start Clean Share.', 'error')
    }
  }

  async function handleStopCleanShare() {
    try {
      const updated = await callBridge({ kind: 'stopCleanShare' })
      setPrivacyState(updated)
      setHideFromScreenShare(Boolean(updated.settings.enabled))
      notify('Clean Share stopped.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to stop Clean Share.', 'error')
    }
  }

  async function handleToggleCleanShare() {
    if (privacyStateRef.current?.status.active) {
      await handleStopCleanShare()
    } else {
      await handleStartCleanShare(privacyStateRef.current?.settings.selectedDisplayId ?? undefined)
    }
  }

  async function handleRefreshCleanSharePreview() {
    return await callBridge({ kind: 'cleanSharePreviewSnapshot' })
  }

  async function handleHideAssistantInstant() {
    try {
      await callRaw({ kind: 'hideAssistantInstant' })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to hide assistant.', 'error')
    }
  }

  async function handleOpenScreenRecordingSettings() {
    try {
      const res = (await callRaw({ kind: 'openScreenRecordingSettings' })) as
        | { opened?: boolean }
        | undefined
      if (!res?.opened) {
        notify(
          'Open macOS System Settings → Privacy & Security → Screen Recording in the desktop app.',
          'info',
        )
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to open macOS Screen Recording Settings.',
        'error',
      )
    }
  }

  async function handleToggleScreenSharePrivacy(nextHidden?: boolean) {
    const currentHidden = privacyStateRef.current?.settings.enabled ?? hideFromScreenShare
    const targetHidden = typeof nextHidden === 'boolean' ? nextHidden : !currentHidden
    await handleUpdatePrivacySettings({ enabled: targetHidden })
  }

  async function handleExportAuditLog() {
    try {
      const { json, count } = await callBridge({ kind: 'exportAuditLog' })
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `neura-audit-log-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      URL.revokeObjectURL(url)
      notify(`Exported ${count} audit event${count === 1 ? '' : 's'} as JSON.`, 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to export audit log.', 'error')
    }
  }

  async function handleClearAuditLog() {
    try {
      await callBridge({ kind: 'clearAuditLog' })
      await refreshActivityAndHealth()
      notify('Activity audit trail cleared.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to clear audit log.', 'error')
    }
  }

  async function handleStartRegionSnip(mode: SnipMode = 'research', question?: string) {
    try {
      const res = await callBridge({ kind: 'startRegionSnip', mode, question })
      if (!res.ok) {
        notify(res.error || 'Unable to start Quick Snip.', 'error')
        return
      }
      if (!electronMode) {
        const capture = await callBridge({ kind: 'getPendingSnipCapture' })
        if (capture) {
          setSnipModalOpen(false)
          setSnipCapture(capture)
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to start Quick Snip.', 'error')
    }
  }

  async function handleSubmitRegionSnip(payload: {
    captureId: string
    rect: SnipRect
    croppedImage: string
    mode: SnipMode
    question?: string
  }) {
    setSnipCapture(null)
    if (!electronMode) {
      setSnipModalOpen(true)
    }
    try {
      const nextState = await callBridge({
        kind: 'submitRegionSnip',
        captureId: payload.captureId,
        rect: payload.rect,
        croppedImage: payload.croppedImage,
        mode: payload.mode,
        question: payload.question,
      })
      setSnipCardState(nextState)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to analyze snipped region.'
      setSnipCardState((prev) => ({
        ...prev,
        status: 'error',
        error: message,
      }))
      notify(message, 'error')
    }
  }

  async function handleCancelRegionSnip() {
    setSnipCapture(null)
    try {
      await callBridge({ kind: 'cancelRegionSnip' })
    } catch {
      // Ignore cancel cleanup errors
    }
  }

  async function handleFollowUpSnip(question: string, mode: SnipMode) {
    const img = snipCardState.croppedImage || snipCardState.result?.croppedImage
    if (!img) return
    try {
      await callBridge({
        kind: 'followUpSnip',
        croppedImage: img,
        question,
        previousAnswer: snipCardState.result?.directAnswer,
        mode,
      })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Follow-up analysis failed.', 'error')
    }
  }

  async function handleDeepVerifySnip() {
    const img = snipCardState.croppedImage || snipCardState.result?.croppedImage
    if (!img) return
    try {
      await callBridge({
        kind: 'analyzeSnipRegion',
        croppedImage: img,
        mode: 'research',
        question: snipCardState.question || snipCardState.result?.question,
      })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Deep verify failed.', 'error')
    }
  }

  async function handleCopySnipText(text: string) {
    try {
      await callBridge({ kind: 'copySnipText', text })
      notify('Copied snip answer to clipboard.', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to copy text.', 'error')
    }
  }

  async function handleSaveSnipToNotes(title: string, body: string) {
    try {
      const res = await callBridge({ kind: 'saveSnipToNotes', title, body })
      notify(res.message || 'Saved snip to Notes.', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save to Notes.', 'error')
    }
  }

  async function handleCloseSnipModal() {
    setSnipModalOpen(false)
    try {
      await callBridge({ kind: 'closeSnipCard' })
    } catch {
      // Ignore close cleanup errors
    }
  }

  async function handleRunSkill(skill: SkillDefinition, input?: string) {
    if (skill.id === 'skill-region-snip') {
      await handleStartRegionSnip('research', input)
      return
    }
    try {
      const prompt = buildSkillPrompt(skill, input)
      setCommandInput(prompt)
      if (windowMode === 'overlay') {
        await handleSwitchWindowMode('dashboard')
      }
      setTab('dashboard')
      if (skill.executionMode === 'screen') {
        await handleAnalyzeMyScreen(prompt)
      } else if (skill.executionMode === 'vision') {
        await handleRunVisionOperator(prompt)
      } else {
        const plan = await handlePlanTask(prompt, { openDashboard: true })
        if (plan && opMode === 'drive') {
          const replayed = await tryReplayMatchedWorkflow(plan)
          if (!replayed) {
            await handleExecutePlan(plan)
          }
        }
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : `Unable to run skill "${skill.name}".`,
        'error',
      )
    }
  }

  async function handleConnect(surface: Target['surface'], id: string) {
    try {
      const connected = await callBridge({ kind: 'connect', surface, id })
      setTarget(connected)
      setConnectMenuOpen(false)
      notify(`Connected to ${connected.title}.`, 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Connection failed.', 'error')
    }
  }

  async function handleConnectPracticeFolder() {
    try {
      const { path } = await callBridge({ kind: 'sampleFolder' })
      await handleConnect('folder', path)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to open practice folder.', 'error')
    }
  }

  async function refreshMacWindows() {
    try {
      const list = await callBridge({ kind: 'windows' })
      setMacWindows(list)
      if (list[0]) setSelectedMacWin(list[0].id)
      if (list.length === 0) {
        notify(
          electronMode
            ? 'No accessible macOS windows detected. Check Accessibility permission in Settings.'
            : 'macOS Window control requires Electron desktop mode (`npm run desktop`).',
          'info',
        )
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to list macOS windows.', 'error')
    }
  }

  async function handleReleaseTarget() {
    try {
      await callRaw({ kind: 'release' })
      setTarget(null)
      notify('Released connected target.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to release target.', 'error')
    }
  }

  async function handleRunGoal(goal: string) {
    const clean = goal.trim()
    if (!clean) return
    if (!target) {
      const plan = await handlePlanTask(clean, { openDashboard: true })
      if (plan && opMode !== 'dry-run') {
        const replayed = await tryReplayMatchedWorkflow(plan)
        if (!replayed) {
          await handleExecutePlan(plan)
        }
      }
      return
    }
    setCurrentTask(clean)
    setExecutionError(null)
    setExecutionFinalResult(null)
    setExecutionState('executing')
    setBusy(true)
    try {
      await callRaw({ kind: 'run', goal: clean, images: includeImages })
    } catch (err) {
      setBusy(false)
      const msg = err instanceof Error ? err.message : 'Task could not start.'
      setExecutionState('failed')
      setExecutionError(msg)
      setUpdates((prev) => [...prev.slice(-49), { phase: 'failed', message: msg }])
      notify(msg, 'error')
    }
  }

  async function handleOrchestrateGoal(goal: string) {
    const clean = goal.trim()
    if (!clean) return
    setCurrentTask(clean)
    setOrchestratorEvents([])
    setExecutionError(null)
    setExecutionFinalResult(null)
    setExecutionState('planning')
    setBusy(true)
    try {
      const result = await callBridge({
        kind: 'orchestrateGoal',
        goal: clean,
        images: includeImages,
      })
      setExecutionSummary(result.summary)
      if (result.status === 'completed') {
        setExecutionState('completed')
        setExecutionFinalResult(result.summary)
        notify(
          `Multi-agent run completed (${result.stepsExecuted} steps, ${result.agentsUsed.length} agents).`,
          'success',
        )
      } else if (result.status === 'cancelled') {
        setExecutionState('idle')
        notify('Multi-agent run cancelled.', 'info')
      } else {
        setExecutionState('failed')
        setExecutionError(result.summary)
        notify(result.summary || 'Multi-agent run failed.', 'error')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Multi-agent orchestration failed.'
      setExecutionState('failed')
      setExecutionError(msg)
      notify(msg, 'error')
    } finally {
      setBusy(false)
      setPaused(false)
    }
  }

  async function handleRunVisionOperator(goal: string) {
    const clean = goal.trim()
    if (!clean) {
      notify('Enter a task or goal first to launch Vision Drive.', 'info')
      return
    }
    setBusy(true)
    setCurrentTask(`Vision Drive: ${clean}`)
    setExecutionState('executing')
    setExecutionError(null)
    setExecutionFinalResult(null)
    try {
      const primaryDisplayId = displays.find((d) => d.isPrimary)?.id ?? displays[0]?.id
      const result = await callBridge({
        kind: 'runVisionOperator',
        goal: clean,
        maxSteps: 8,
        autoApproveSafe: opMode === 'drive' && handsFree,
        displayId: primaryDisplayId,
      })
      setExecutionSummary(result.summary)
      setExecutionFinalResult(result.summary)
      setExecutionState(
        result.status === 'failed'
          ? 'failed'
          : result.status === 'cancelled'
            ? 'idle'
            : 'completed',
      )
      if (result.status === 'failed') {
        setExecutionError(result.summary)
      }
      if (result.history.length > 0) {
        const historyUpdates: Update[] = result.history.map((entry) => ({
          phase: entry.verified ? 'verified' : 'acting',
          message: `Step ${entry.step} (${entry.action}): ${entry.detail}`,
        }))
        setUpdates((prev) => [
          ...prev.slice(-40),
          ...historyUpdates,
          {
            phase: result.status === 'failed' ? 'failed' : 'complete',
            message: result.summary,
          },
        ])
        setPlanEvents((prev) => [
          ...prev.slice(-70),
          {
            planId: result.runId,
            state: result.status === 'failed' ? 'failed' : 'completed',
            message: `Vision Operator (${result.stepsExecuted} step${result.stepsExecuted === 1 ? '' : 's'}): ${result.status}`,
            detail: result.history
              .map((h) => `#${h.step} ${h.action}: ${h.detail}`)
              .join('\n'),
            finalResult: result.summary,
            timestamp: Date.now(),
          },
        ])
      }
      notify(
        result.summary,
        result.status === 'failed'
          ? 'error'
          : result.status === 'completed'
            ? 'success'
            : 'info',
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Vision Operator execution failed.'
      setExecutionState('failed')
      setExecutionError(msg)
      notify(msg, 'error')
    } finally {
      setBusy(false)
      setPaused(false)
    }
  }

  async function handleSaveSchedule(input: {
    id?: string
    workflowId: string
    workflowName: string
    mode: WorkflowScheduleMode
    intervalMinutes?: number
    dailyTime?: string
    variables: Record<string, string>
    enabled: boolean
  }) {
    const saved = await callBridge({
      kind: 'saveSchedule',
      id: input.id,
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      mode: input.mode,
      intervalMinutes: input.intervalMinutes,
      dailyTime: input.dailyTime,
      variables: input.variables,
      enabled: input.enabled,
    })
    const nextList = await callBridge({ kind: 'listSchedules' }).catch(() => [
      saved,
      ...schedules.filter((s) => s.id !== saved.id),
    ])
    setSchedules(nextList)
    notify(
      saved.mode === 'daily'
        ? `Scheduled “${saved.workflowName}” daily at ${saved.dailyTime ?? '09:00'}.`
        : `Scheduled “${saved.workflowName}” every ${saved.intervalMinutes ?? 60}m.`,
      'success',
    )
  }

  async function handleToggleSchedule(id: string, enabled: boolean) {
    await callBridge({ kind: 'toggleSchedule', id, enabled })
    const nextList = await callBridge({ kind: 'listSchedules' }).catch(() =>
      schedules.map((s) => (s.id === id ? { ...s, enabled } : s)),
    )
    setSchedules(nextList)
    notify(enabled ? 'Workflow schedule enabled.' : 'Workflow schedule paused.', 'info')
  }

  async function handleDeleteSchedule(id: string) {
    await callBridge({ kind: 'deleteSchedule', id })
    const nextList = await callBridge({ kind: 'listSchedules' }).catch(() =>
      schedules.filter((s) => s.id !== id),
    )
    setSchedules(nextList)
    notify('Workflow schedule deleted.', 'info')
  }

  async function handleAnalyzeMyScreen(question?: string): Promise<ScreenAnalysis | null> {
    const cleanQuestion = question?.trim() || undefined
    setAnalyzingScreen(true)
    setCurrentTask(cleanQuestion || 'Analyze My Screen')
    setExecutionState('analyzing')
    setExecutionError(null)
    try {
      const result = await callBridge({
        kind: 'analyzeMyScreen',
        sourceId: selectedScreenSource?.id,
        question: cleanQuestion,
      })
      setScreenAnalysis(result)
      if (result.image) setCurrentScreenshot(result.image)
      setExecutionSummary(result.summary)
      setExecutionFinalResult(result.answer || result.summary)
      setExecutionState('completed')
      setPlanEvents((prev) => [
        ...prev.slice(-79),
        {
          planId: activePlan?.id ?? `screen-${Date.now()}`,
          state: 'completed',
          message: `Analyzed ${result.sourceName} (${result.elements.length} UI elements detected).`,
          detail: result.summary,
          screenshot: result.image,
          finalResult: result.answer || result.summary,
          timestamp: Date.now(),
        },
      ])
      notify(`Screen analysis complete (${result.sourceName}).`, 'success')
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Screen analysis failed.'
      setExecutionState('failed')
      setExecutionError(msg)
      notify(msg, 'error')
      return null
    } finally {
      setAnalyzingScreen(false)
    }
  }
  analyzeMyScreenRef.current = handleAnalyzeMyScreen

  async function handlePlanTask(
    goal: string,
    options?: { openDashboard?: boolean },
  ): Promise<ExecutionPlan | null> {
    const clean = goal.trim()
    if (!clean) return null
    setPlanningTask(true)
    setCurrentTask(clean)
    setExecutionState('planning')
    setExecutionError(null)
    setExecutionFinalResult(null)
    try {
      const plan = await callBridge({
        kind: 'planTask',
        goal: clean,
        includeScreen: includeImages,
      })
      setActivePlan(plan)
      setExecutionSummary(plan.summary)
      setExecutionState(plan.requiresApproval ? 'awaiting_approval' : 'planning')
      setPlanEvents((prev) => [
        ...prev.slice(-79),
        {
          planId: plan.id,
          state: plan.requiresApproval ? 'awaiting_approval' : 'planning',
          message: `Generated ${plan.steps.length}-step ${plan.mode} plan for "${plan.goal}".`,
          detail: plan.summary,
          timestamp: Date.now(),
        },
      ])
      if (options?.openDashboard) {
        setTab('dashboard')
      }
      notify(`Staged ${plan.steps.length}-step execution plan.`, 'success')
      return plan
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate execution plan.'
      setExecutionState('failed')
      setExecutionError(msg)
      notify(msg, 'error')
      return null
    } finally {
      setPlanningTask(false)
    }
  }

  function sanitizePlanForIpc(plan: ExecutionPlan): ExecutionPlan {
    return {
      id: plan.id || `plan-${Date.now()}`,
      goal: plan.goal.slice(0, 4000),
      summary: (plan.summary || plan.goal).slice(0, 4000),
      mode: plan.mode,
      requiresApproval: Boolean(plan.requiresApproval),
      ...(plan.matchedWorkflowId ? { matchedWorkflowId: plan.matchedWorkflowId } : {}),
      ...(plan.extractedVariables ? { extractedVariables: plan.extractedVariables } : {}),
      ...(plan.appliedMemories && plan.appliedMemories.length > 0
        ? { appliedMemories: plan.appliedMemories.slice(0, 20).map((m) => String(m).slice(0, 1200)) }
        : {}),
      createdAt: typeof plan.createdAt === 'number' ? plan.createdAt : Date.now(),
      provider: plan.provider || 'direct',
      steps: plan.steps.map((step, idx) => {
        const cleanParams: Record<string, string | number | boolean> = {}
        if (step.params && typeof step.params === 'object') {
          for (const [k, v] of Object.entries(step.params)) {
            if (!k) continue
            if (typeof v === 'string') cleanParams[k] = v.slice(0, 3500)
            else if (typeof v === 'number' && Number.isFinite(v)) cleanParams[k] = v
            else if (typeof v === 'boolean') cleanParams[k] = v
            else if (Array.isArray(v)) cleanParams[k] = v.map(String).join('+')
          }
        }
        return {
          id: step.id || `step-${idx + 1}`,
          index: typeof step.index === 'number' && step.index >= 0 ? step.index : idx + 1,
          title: (step.title || `Step ${idx + 1}`).slice(0, 350),
          detail: (step.detail || '').slice(0, 3500),
          tool: step.tool,
          ...(Object.keys(cleanParams).length > 0 ? { params: cleanParams } : {}),
          requiresApproval: Boolean(step.requiresApproval),
          status: 'pending',
        }
      }),
    }
  }

  async function handleExecutePlan(plan: ExecutionPlan) {
    const effectivePlan = sanitizePlanForIpc(applyHandsFreePolicy(plan))
    setActivePlan(effectivePlan)
    setBusy(true)
    setCurrentTask(effectivePlan.goal)
    setExecutionState('executing')
    setExecutionError(null)
    setExecutionFinalResult(null)
    try {
      const result = await callBridge({ kind: 'executePlan', plan: effectivePlan })
      setExecutionFinalResult(result.finalResult)
      setExecutionState(result.completed ? 'completed' : 'failed')
      if (!result.completed && result.finalResult) {
        setExecutionError(result.finalResult)
      }
      setActivePlan((prev) =>
        prev && prev.id === effectivePlan.id
          ? {
              ...prev,
              steps: prev.steps.map((s) =>
                s.status === 'pending' || s.status === 'running'
                  ? { ...s, status: result.completed ? 'completed' : 'failed' }
                  : s,
              ),
            }
          : prev,
      )
      if (result.completed && result.finalResult) {
        speakShortReply(result.finalResult)
      }
      notify(
        result.completed
          ? 'Execution plan completed.'
          : result.finalResult || 'Execution plan finished with issues.',
        result.completed ? 'success' : 'error',
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Plan execution failed.'
      setExecutionState('failed')
      setExecutionError(msg)
      notify(msg, 'error')
    } finally {
      setBusy(false)
      setPaused(false)
    }
  }

  async function handleReplayWorkflow(
    workflow: WorkflowDefinition,
    variables: Record<string, string> = {},
  ) {
    setBusy(true)
    setCurrentTask(`Replay workflow: ${workflow.name}`)
    setExecutionState('executing')
    setExecutionError(null)
    setExecutionFinalResult(null)
    try {
      await callRaw({
        kind: 'replayWorkflow',
        workflowId: workflow.id,
        workflow,
        variables,
        images: includeImages,
      })
      setExecutionState('completed')
      setExecutionFinalResult(`Replayed saved workflow "${workflow.name}".`)
      void callBridge({ kind: 'listWorkflows' })
        .then((wfs) => setWorkflows(wfs))
        .catch(() => {})
      notify(`Workflow replay finished: ${workflow.name}`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workflow replay failed.'
      setExecutionState('failed')
      setExecutionError(msg)
      notify(msg, 'error')
    } finally {
      setBusy(false)
      setPaused(false)
    }
  }

  async function tryReplayMatchedWorkflow(plan: ExecutionPlan): Promise<boolean> {
    if (plan.mode !== 'workflow' || !plan.matchedWorkflowId) return false
    const matched =
      workflows.find((w) => w.id === plan.matchedWorkflowId) ??
      marketplace.find((w) => w.id === plan.matchedWorkflowId)
    if (!matched) return false
    setActiveWorkflowId(matched.id)
    notify(`Reusing saved workflow: ${matched.name}`, 'success')
    speakShortReply(`Replaying ${matched.name}`)
    if (electronMode) {
      await handleReplayWorkflow(matched, plan.extractedVariables ?? {})
    } else {
      await handleExecutePlan(plan)
    }
    return true
  }

  async function handleQuickDemoSwitchboardAndRecord() {
    if (!electronMode) {
      notify(
        'Quick Demo (Web Preview): In Electron, this connects the Switchboard sandbox browser and starts Teach Once recording immediately.',
        'info',
      )
      return
    }
    try {
      const connected = await callBridge({ kind: 'connect', surface: 'browser', id: 'demo' })
      setTarget(connected)
      await handleStartTeach()
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to start Switchboard quick demo.',
        'error',
      )
    }
  }

  async function handleVoiceWorkflowCommand(goal: string): Promise<string | null> {
    const plan = await handlePlanTask(goal)
    if (plan?.matchedWorkflowId) {
      setActiveWorkflowId(plan.matchedWorkflowId)
      setTab('studio')
      const matched = workflows.find((w) => w.id === plan.matchedWorkflowId)
      const vars = plan.extractedVariables
        ? Object.entries(plan.extractedVariables)
            .map(([k, v]) => `${k}="${v}"`)
            .join(', ')
        : ''
      const msg = `Opened Workflow Studio for "${matched?.name ?? plan.matchedWorkflowId}"${vars ? ` with ${vars}` : ''}.`
      notify(msg, 'success')
      return msg
    }
    setTab('studio')
    return `Opened Workflow Studio for "${goal}". Select a workflow to replay.`
  }

  async function handleApprove() {
    if (!pendingApproval && !busy && activePlan) {
      const approvedPlan: ExecutionPlan = {
        ...activePlan,
        requiresApproval: false,
        steps: activePlan.steps.map((s) => ({ ...s, requiresApproval: false })),
      }
      await handleExecutePlan(approvedPlan)
      return
    }
    try {
      await callRaw({ kind: 'approve' })
      setPendingApproval(null)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Approval failed.', 'error')
    }
  }

  async function handleStopTask() {
    try {
      await callRaw({ kind: 'stop' })
      setPendingApproval(null)
      setBusy(false)
      setPaused(false)
      setExecutionState('idle')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Stop failed.', 'error')
    }
  }

  async function handlePauseResume() {
    try {
      await callRaw({ kind: paused ? 'resume' : 'pause' })
      setPaused((p) => !p)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to toggle pause.', 'error')
    }
  }

  // NEURA Shadow Mode controls
  async function handleStartShadowMode() {
    try {
      const next = await callBridge({
        kind: 'startShadowMode',
        surface: target?.surface === 'browser' ? 'browser' : undefined,
        targetLabel: target?.title,
      })
      setShadowState(next)
      if (windowMode === 'overlay') {
        await handleSwitchWindowMode('dashboard')
      }
      setTab('studio')
      notify('Shadow Mode is watching your steps. Finish when ready to review.', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to start Shadow Mode.', 'error')
    }
  }

  async function handleRunShadowDemo() {
    try {
      const now = Date.now()
      const started = await callBridge({
        kind: 'startShadowMode',
        surface: 'browser',
        targetLabel: 'Switchboard Catalog',
      })
      setShadowState(started)

      const demoEvents: RecordedEvent[] = [
        {
          id: `shadow-demo-1-${now}`,
          timestamp: now,
          surface: 'browser',
          kind: 'navigate',
          url: 'https://switchboard.local/catalog',
          targetLabel: 'Switchboard Catalog',
        },
        {
          id: `shadow-demo-2-${now}`,
          timestamp: now + 800,
          surface: 'browser',
          kind: 'type',
          targetLabel: 'Search',
          selector: '#catalog-search',
          value: 'wireless',
          url: 'https://switchboard.local/catalog',
        },
        {
          id: `shadow-demo-3-${now}`,
          timestamp: now + 1600,
          surface: 'browser',
          kind: 'click',
          targetLabel: 'Compare top three',
          selector: '[data-action="compare-top-three"]',
          url: 'https://switchboard.local/catalog',
        },
      ]

      for (const event of demoEvents) {
        const updated = await callBridge({ kind: 'recordShadowDemoEvent', event })
        setShadowState(updated)
      }

      const ready = await callBridge({ kind: 'finishShadowMode' })
      setShadowState(ready)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to run Shadow Mode demo.', 'error')
    }
  }

  async function handlePauseShadowMode() {
    try {
      const next = await callBridge({ kind: 'pauseShadowMode' })
      setShadowState(next)
      notify('Shadow Mode paused.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to pause Shadow Mode.', 'error')
    }
  }

  async function handleResumeShadowMode() {
    try {
      const next = await callBridge({ kind: 'resumeShadowMode' })
      setShadowState(next)
      notify('Shadow Mode resumed watching.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to resume Shadow Mode.', 'error')
    }
  }

  async function handleFinishShadowMode() {
    try {
      const next = await callBridge({ kind: 'finishShadowMode' })
      setShadowState(next)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to finish Shadow Mode.', 'error')
    }
  }

  async function handleDiscardShadowMode() {
    try {
      const next = await callBridge({ kind: 'discardShadowMode' })
      setShadowState(next)
      notify('Shadow Mode session discarded.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to discard Shadow Mode.', 'error')
    }
  }

  async function handleSaveShadowWorkflow(payload: {
    name: string
    description?: string
    timeline: ShadowTimelineStep[]
    surface?: 'browser' | 'mac'
    targetUrl?: string
  }) {
    setSavingShadowWorkflow(true)
    try {
      const saved = await callBridge({
        kind: 'saveShadowWorkflow',
        name: payload.name,
        description: payload.description,
        timeline: payload.timeline,
        surface: payload.surface,
        targetUrl: payload.targetUrl,
      })
      const refreshed = await callBridge({ kind: 'listWorkflows' }).catch(() => [
        saved,
        ...workflows.filter((w) => w.id !== saved.id),
      ])
      setWorkflows(
        refreshed.some((w) => w.id === saved.id) ? refreshed : [saved, ...refreshed],
      )
      setActiveWorkflowId(saved.id)
      const versions = await callBridge({
        kind: 'listWorkflowVersions',
        workflowId: saved.id,
      }).catch(() => [] as WorkflowVersionSnapshot[])
      setWorkflowVersions(versions)
      const nextShadow = await callBridge({ kind: 'getShadowState' }).catch(
        () => INITIAL_SHADOW_STATE,
      )
      setShadowState(nextShadow)
      notify(`Saved Shadow Mode workflow "${saved.name}" and opened in Workflow Studio.`, 'success')
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to save Shadow Mode workflow.',
        'error',
      )
    } finally {
      setSavingShadowWorkflow(false)
    }
  }

  // Teach Once controls
  async function handleStartTeach() {
    try {
      await callRaw({ kind: 'startTeach' })
      setRecordedEvents([])
      setTeachSeconds(0)
      setTeachStatus('recording')
      notify('Teach Once recording started. Perform your workflow in the connected target.', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to start Teach Once recording.', 'error')
    }
  }

  async function handlePauseResumeTeach() {
    try {
      const next = teachStatus === 'recording' ? 'paused' : 'recording'
      await callRaw({ kind: next === 'paused' ? 'pauseTeach' : 'resumeTeach' })
      setTeachStatus(next)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to toggle recording.', 'error')
    }
  }

  function mergeRecordedEvents(
    existing: RecordedEvent[],
    incoming: RecordedEvent[],
  ): RecordedEvent[] {
    if (incoming.length === 0) return existing
    const byId = new Map<string, RecordedEvent>()
    const order: string[] = []
    for (const evt of existing) {
      if (!byId.has(evt.id)) order.push(evt.id)
      byId.set(evt.id, evt)
    }
    for (const evt of incoming) {
      if (!byId.has(evt.id)) order.push(evt.id)
      byId.set(evt.id, evt)
    }
    return order.map((id) => byId.get(id)!).filter(Boolean)
  }

  async function handleStopTeach() {
    try {
      const res = (await callRaw({ kind: 'stopTeach' })) as { events?: RecordedEvent[] } | null
      const returnedEvents = Array.isArray(res?.events) ? res.events : []
      const merged = mergeRecordedEvents(recordedEvents, returnedEvents)
      if (returnedEvents.length > 0) {
        setRecordedEvents(merged)
      }
      setTeachStatus('idle')
      notify(`Stopped recording (${merged.length} events captured).`, 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to stop recording.', 'error')
    }
  }

  async function handleCompileRecordedWorkflow() {
    try {
      let finalEvents = recordedEvents
      if (teachStatus !== 'idle') {
        const stopRes = (await callRaw({ kind: 'stopTeach' })) as {
          events?: RecordedEvent[]
        } | null
        const returnedEvents = Array.isArray(stopRes?.events) ? stopRes.events : []
        finalEvents = mergeRecordedEvents(recordedEvents, returnedEvents)
        setTeachStatus('idle')
      }

      const compiled = await callBridge({
        kind: 'compileWorkflow',
        name: teachName.trim() || `Recorded ${target?.title ?? 'Workflow'}`,
        description: `Compiled from ${finalEvents.length} Teach Once recorded events.`,
        events: finalEvents,
        surface: target?.surface,
        targetUrl: target?.url,
      })

      try {
        const refreshed = await callBridge({ kind: 'listWorkflows' })
        setWorkflows(
          refreshed.some((w) => w.id === compiled.id) ? refreshed : [compiled, ...refreshed],
        )
      } catch {
        setWorkflows((prev) => [compiled, ...prev.filter((w) => w.id !== compiled.id)])
      }

      setActiveWorkflowId(compiled.id)
      setRecordedEvents([])
      setTeachName('')
      setTeachStatus('idle')
      notify(
        `Learned & saved reusable workflow “${compiled.name}” (${compiled.variables.length} variable(s))`,
        'success',
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Compilation failed.', 'error')
    }
  }

  async function handleGenerateWorkflowFromPrompt(e: React.FormEvent) {
    e.preventDefault()
    const prompt = teachPrompt.trim()
    if (!prompt || generatingWorkflow) return
    setGeneratingWorkflow(true)
    try {
      const generated = await callBridge({
        kind: 'generateWorkflow',
        prompt,
        name: teachName.trim() || undefined,
      })
      try {
        const refreshed = await callBridge({ kind: 'listWorkflows' })
        setWorkflows(
          refreshed.some((w) => w.id === generated.id) ? refreshed : [generated, ...refreshed],
        )
      } catch {
        setWorkflows((prev) => [generated, ...prev.filter((w) => w.id !== generated.id)])
      }
      setActiveWorkflowId(generated.id)
      setTeachPrompt('')
      setTeachName('')
      try {
        const versions = await callBridge({
          kind: 'listWorkflowVersions',
          workflowId: generated.id,
        })
        setWorkflowVersions(versions)
      } catch {
        // Handled by activeWorkflowId effect
      }
      notify(
        `Generated & saved workflow “${generated.name}” (${generated.steps.length} steps, ${generated.variables.length} variable(s)).`,
        'success',
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to generate workflow.', 'error')
    } finally {
      setGeneratingWorkflow(false)
    }
  }

  async function handleRestoreWorkflowVersion(version: number) {
    const targetId = activeWorkflowId ?? workflows[0]?.id
    if (!targetId) return
    const restored = await callBridge({
      kind: 'restoreWorkflowVersion',
      workflowId: targetId,
      version,
    })
    try {
      const refreshed = await callBridge({ kind: 'listWorkflows' })
      setWorkflows(
        refreshed.some((w) => w.id === restored.id) ? refreshed : [restored, ...refreshed],
      )
    } catch {
      setWorkflows((prev) => [restored, ...prev.filter((w) => w.id !== restored.id)])
    }
    setActiveWorkflowId(restored.id)
    try {
      const versions = await callBridge({
        kind: 'listWorkflowVersions',
        workflowId: restored.id,
      })
      setWorkflowVersions(versions)
    } catch {
      // Ignored; activeWorkflowId/version effect will retry
    }
    notify(`Restored “${restored.name}” from v${version} (saved as v${restored.version}).`, 'success')
  }

  async function refreshLocalState() {
    const [wfs, mems] = await Promise.all([
      callBridge({ kind: 'listWorkflows' }),
      callBridge({ kind: 'listMemories' }),
    ])
    setWorkflows(wfs)
    setMemories(mems)
  }

  async function refreshMarketplace() {
    const mkt = await callBridge({ kind: 'listMarketplace' })
    setMarketplace(mkt)
  }

  async function handleSyncReview() {
    return await callBridge({ kind: 'syncReview' })
  }

  async function handleSyncTransfer(
    direction: 'backup' | 'restore' | 'delete',
    itemType: 'workflow' | 'memory',
    id: string,
  ): Promise<string> {
    const res = await callBridge({
      kind: 'syncTransfer',
      direction,
      itemType,
      id,
    })
    if (direction === 'restore') {
      await refreshLocalState()
    }
    return res.message
  }

  async function handleDuplicateWorkflow(workflowOrId: WorkflowDefinition | string) {
    const source =
      typeof workflowOrId === 'string'
        ? workflows.find((w) => w.id === workflowOrId)
        : workflowOrId
    if (!source) {
      notify('Unable to duplicate workflow: workflow not found.', 'error')
      return
    }
    try {
      const now = Date.now()
      const copy: WorkflowDefinition = {
        ...source,
        id: `wf-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name: `${source.name} (Copy)`,
        version: 1,
        createdAt: now,
        updatedAt: now,
        runCount: 0,
      }
      const saved = await callBridge({ kind: 'saveWorkflow', workflow: copy })
      setWorkflows((prev) => [saved, ...prev.filter((w) => w.id !== saved.id)])
      setActiveWorkflowId(saved.id)
      notify(`Duplicated workflow as “${saved.name}”.`, 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to duplicate workflow.', 'error')
    }
  }

  async function handlePublishWorkflow(
    workflowOrId: WorkflowDefinition | string,
    author?: string,
  ) {
    const workflowId = typeof workflowOrId === 'string' ? workflowOrId : workflowOrId.id
    try {
      const published = await callBridge({
        kind: 'publishMarketplace',
        workflowId,
        author,
      })
      await refreshMarketplace()
      notify(
        `Published “${published.name}” (v${published.version}) to Community Marketplace.`,
        'success',
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to publish workflow.', 'error')
    }
  }

  async function handleMarketplaceImport(wf: WorkflowDefinition) {
    try {
      const imported = await callBridge({
        kind: 'importMarketplace',
        slug: wf.id,
        workflow: wf,
      })
      setWorkflows((prev) => [imported, ...prev.filter((w) => w.id !== imported.id)])
      setActiveWorkflowId(imported.id)
      await refreshMarketplace()
      setTab('studio')
      notify(`Imported “${imported.name}” into Visual Workflow Studio.`, 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Import failed.', 'error')
    }
  }

  async function handleRateMarketplace(slug: string, rating: number) {
    try {
      const res = await callBridge({ kind: 'rateMarketplace', slug, rating })
      await refreshMarketplace()
      notify(`Rated ${rating}★ (community average ${res.averageRating.toFixed(1)}★).`, 'success')
      return {
        averageRating: res.averageRating,
        ratingCount: res.ratingCount,
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to submit rating.', 'error')
      throw err
    }
  }

  async function handleRefreshMarketplace() {
    try {
      await refreshMarketplace()
      notify('Community Workflow Library refreshed.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to refresh library.', 'error')
    }
  }

  async function handleVoiceAskScreen(question: string): Promise<ScreenAnalysis | null> {
    if (!selectedScreenSource) {
      setTab('screen')
      notify('Select a screen or window in Screen Vision first.', 'info')
      return null
    }
    const analysis = await callBridge({
      kind: 'captureScreen',
      sourceId: selectedScreenSource.id,
      question,
      useModel: true,
    })
    setScreenAnalysis(analysis)
    return analysis
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault()
    try {
      const updated = (await callRaw({
        kind: 'setup',
        provider: providerDraft,
        model: modelDraft.trim() || 'gemini-3.5-flash-lite',
        shortcut: shortcutDraft.trim() || 'CommandOrControl+Shift+Space',
        emergencyShortcut: emergencyDraft.trim() || 'CommandOrControl+Shift+Escape',
        key: geminiKeyDraft.trim() || undefined,
        assemblyKey: assemblyKeyDraft.trim() || undefined,
        memorySettings: config.memorySettings,
      })) as Config
      setConfig(updated)
      setGeminiKeyDraft('')
      setAssemblyKeyDraft('')
      notify('Settings & encrypted credentials saved.', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings.', 'error')
    }
  }

  async function handleClearKeys() {
    try {
      const updated = (await callRaw({ kind: 'clearKey' })) as Config | undefined
      if (updated && typeof updated === 'object' && 'hasKey' in updated) {
        setConfig(updated)
      } else {
        setConfig((c) => ({ ...c, hasKey: false, hasAssemblyKey: false, voice: false }))
      }
      setGeminiKeyDraft('')
      setAssemblyKeyDraft('')
      notify('Stored API keys cleared.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to clear keys.', 'error')
    }
  }

  async function refreshPermissions() {
    try {
      const perms = await callBridge({ kind: 'permissions' })
      setPermissions(perms)
      notify('Refreshed system permissions.', 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to query permissions.', 'error')
    }
  }

  // Dedicated Overlay HUD Window Mode
  if (windowMode === 'overlay') {
    return (
      <div className="overlay-root">
        <FloatingOverlay
          orbState={orbState}
          target={target}
          updates={updates}
          pendingApproval={pendingApproval}
          busy={busy}
          onRunCommand={handleRunGoal}
          onApprove={handleApprove}
          onStop={handleStopTask}
          onEmergencyStop={handleEmergencyStop}
          onOpenDashboard={() => handleSwitchWindowMode('dashboard')}
          frontmostApp={frontmostApp}
          opMode={opMode}
          executionState={executionState}
          executionPlan={activePlan}
          lastScreenSummary={screenAnalysis?.summary ?? null}
          recording={teachStatus === 'recording'}
          onStartSnip={() => handleStartRegionSnip()}
          onAnalyzeScreen={async () => {
            await handleAnalyzeMyScreen()
          }}
          onToggleTeach={async () => {
            if (teachStatus === 'recording') {
              await handleStopTeach()
            } else {
              await handleStartTeach()
            }
          }}
          onRunVisionOperator={handleRunVisionOperator}
          hideFromScreenShare={hideFromScreenShare}
          onToggleScreenSharePrivacy={handleToggleScreenSharePrivacy}
          privacyState={privacyState}
          onToggleCleanShare={handleToggleCleanShare}
          continuousVoiceActive={continuousVoiceState.active}
          continuousVoicePhase={continuousVoiceState.phase}
          voiceContextBadge={voiceContextBadge}
          onToggleContinuousVoice={handleToggleContinuousVoice}
          meetingSession={meetingSession}
          meetingListeningPhase={meetingListeningPhase}
          meetingSummarizing={meetingSummarizing}
          meetingAnswering={meetingAnswering}
          meetingExporting={meetingExporting}
          onToggleMeetingCopilot={handleToggleMeetingCopilot}
          onChangeMeetingTitle={handleChangeMeetingTitle}
          onChangeMeetingMode={handleChangeMeetingMode}
          onAddMeetingUtterance={handleAddMeetingUtterance}
          onAskMeetingQuestion={handleAskMeetingQuestion}
          onRefreshMeetingSummary={() => handleRefreshMeetingSummary()}
          onToggleMeetingActionDone={handleToggleMeetingActionDone}
          onExportMeetingNotes={handleExportMeetingNotes}
          onCopyMeetingMarkdown={handleCopyMeetingMarkdown}
          onClearMeetingSession={handleClearMeetingSession}
        />
        {paletteOpen && (
          <Suspense fallback={null}>
            <CommandPalette
              open={paletteOpen}
              onClose={() => setPaletteOpen(false)}
              skills={skills}
              workflows={workflows}
              frontmostApp={frontmostApp}
              hideFromScreenShare={hideFromScreenShare}
              onNavigate={(nextTab) => {
                void handleSwitchWindowMode('dashboard')
                setTab(nextTab)
              }}
              onRunSkill={handleRunSkill}
              onReplayWorkflow={(wf) => handleReplayWorkflow(wf)}
              onToggleScreenSharePrivacy={() => handleToggleScreenSharePrivacy()}
              onToggleOverlay={() => handleSwitchWindowMode('dashboard')}
              onStartSnip={() => handleStartRegionSnip()}
              onStartShadowMode={handleStartShadowMode}
              onAnalyzeScreen={async () => {
                await handleAnalyzeMyScreen()
              }}
              onEmergencyStop={handleEmergencyStop}
            />
          </Suspense>
        )}
        {!electronMode && snipCapture && (
          <Suspense fallback={null}>
            <SnipOverlay
              capture={snipCapture}
              initialMode={snipCardState.mode}
              onSubmit={handleSubmitRegionSnip}
              onCancel={() => void handleCancelRegionSnip()}
            />
          </Suspense>
        )}
        {!electronMode && snipModalOpen && !snipCapture && (
          <div
            className="modal-backdrop"
            data-testid="snip-answer-modal"
            onClick={() => void handleCloseSnipModal()}
            style={{ padding: '24px' }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 'min(540px, 100%)',
                maxHeight: '84vh',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <Suspense fallback={null}>
                <SnipAnswerCard
                  state={snipCardState}
                  onFollowUp={handleFollowUpSnip}
                  onDeepVerify={handleDeepVerifySnip}
                  onNewSnip={() => handleStartRegionSnip(snipCardState.mode)}
                  onCopy={handleCopySnipText}
                  onSaveToNotes={handleSaveSnipToNotes}
                  onClose={() => void handleCloseSnipModal()}
                />
              </Suspense>
            </div>
          </div>
        )}
      </div>
    )
  }

  const navItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard; badge?: string }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    {
      id: 'studio',
      label: 'Teach & Studio',
      icon: Workflow,
      badge: teachStatus === 'recording' ? 'REC' : String(workflows.length),
    },
    {
      id: 'screen',
      label: 'Screen Vision',
      icon: Eye,
      badge: selectedScreenSource ? 'LIVE' : undefined,
    },
    { id: 'voice', label: 'Voice', icon: Mic },
    {
      id: 'copilot',
      label: 'Meeting Copilot',
      icon: BookOpen,
      badge: meetingSession.active ? 'LIVE' : undefined,
    },
    { id: 'memory', label: 'Memory', icon: Brain, badge: String(memories.length) },
    { id: 'activity', label: 'Activity & Health', icon: Activity },
    { id: 'marketplace', label: 'Marketplace', icon: Store },
    { id: 'settings', label: 'Settings', icon: Settings },
  ]

  const topbarPrivacyStatusState: PrivacyStatusState =
    privacyState?.status.state ?? (hideFromScreenShare ? 'privacy_enabled' : 'privacy_off')
  const topbarPrivacyMeta = TOPBAR_PRIVACY_META[topbarPrivacyStatusState]

  return (
    <div className="app-shell">
      <div className="ambient-glow ambient-glow--violet" aria-hidden="true" />
      <div className="ambient-glow ambient-glow--cyan" aria-hidden="true" />

      {/* Persistent Top Bar */}
      <header className="topbar">
        <div className="topbar-brand">
          <NeuraMark />
          <div className="brand-copy">
            <span className="brand-title">NEURA</span>
            <span className="brand-tagline">Teach Once · Automate Forever</span>
          </div>
          {!electronMode && (
            <span
              className="pill pill-muted"
              title="Running in browser preview. Run npm run desktop for native Electron control."
              data-testid="web-preview-badge"
            >
              Web Preview
            </span>
          )}
        </div>

        <div className="topbar-actions">
          {/* Connected Surface Pill + Quick Connect Popover */}
          <div className="connect-anchor">
            <button
              type="button"
              className={`surface-pill ${target ? 'surface-pill--active' : ''}`}
              onClick={() => setConnectMenuOpen((o) => !o)}
              data-testid="quick-connect-trigger"
            >
              {target ? <PlugZap size={14} className="text-emerald" /> : <Plug size={14} />}
              <span>{target ? `${target.surface.toUpperCase()} · ${target.title}` : 'Connect Surface'}</span>
            </button>

            {connectMenuOpen && (
              <div className="connect-popover glass-panel" data-testid="quick-connect-menu">
                <div className="row-between mb-xs">
                  <span className="section-mini-title">Quick Connect Target</span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setConnectMenuOpen(false)}
                  >
                    <X size={14} />
                  </button>
                </div>

                <div className="stack-xs">
                  <button
                    type="button"
                    className="connect-option"
                    onClick={() => void handleConnect('browser', 'demo')}
                  >
                    <Compass size={15} className="text-violet" />
                    <div>
                      <strong>Switchboard Demo Browser</strong>
                      <span>Built-in Playwright sandbox catalog</span>
                    </div>
                  </button>

                  <form
                    className="connect-url-row"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (customUrl.trim()) void handleConnect('browser', customUrl.trim())
                    }}
                  >
                    <Globe size={14} className="text-cyan" />
                    <input
                      className="text-input compact flex-1"
                      placeholder="https://example.com"
                      value={customUrl}
                      onChange={(e) => setCustomUrl(e.target.value)}
                    />
                    <button type="submit" className="btn btn-secondary btn-xs">
                      Open
                    </button>
                  </form>

                  <div className="connect-mac-row">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => void refreshMacWindows()}
                    >
                      <AppWindow size={13} /> Scan macOS Windows
                    </button>
                    {macWindows.length > 0 && (
                      <div className="row gap-xs mt-xs">
                        <select
                          className="select-input compact flex-1"
                          value={selectedMacWin}
                          onChange={(e) => setSelectedMacWin(e.target.value)}
                        >
                          {macWindows.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.title}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => selectedMacWin && void handleConnect('mac', selectedMacWin)}
                        >
                          Attach
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="connect-option"
                    onClick={() => void handleConnectPracticeFolder()}
                  >
                    <FolderOpen size={15} className="text-emerald" />
                    <div>
                      <strong>Practice Folder</strong>
                      <span>Sandboxed folder for safe file organization</span>
                    </div>
                  </button>

                  {target && (
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-xs full-width"
                      onClick={() => void handleReleaseTarget()}
                    >
                      Release Connected Target
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {shadowState.status !== 'idle' && (
            <button
              type="button"
              className={`btn btn-xs ${
                shadowState.status === 'ready_to_review' ? 'btn-emerald' : 'btn-secondary'
              }`}
              onClick={() => setTab('studio')}
              title={
                shadowState.status === 'ready_to_review'
                  ? 'Review and save your observed Shadow Mode workflow in Studio'
                  : 'Shadow Mode is actively watching your steps'
              }
              data-testid="topbar-shadow-pill"
            >
              {shadowState.status === 'ready_to_review' ? (
                <>
                  <Sparkles size={13} />
                  <span>Review Shadow Workflow</span>
                </>
              ) : shadowState.status === 'paused' ? (
                <>
                  <Pause size={13} />
                  <span>
                    Shadow Paused ({shadowState.timeline.length}{' '}
                    {shadowState.timeline.length === 1 ? 'step' : 'steps'})
                  </span>
                </>
              ) : (
                <>
                  <Eye size={13} />
                  <span>
                    Shadowing ({shadowState.timeline.length}{' '}
                    {shadowState.timeline.length === 1 ? 'step' : 'steps'})
                  </span>
                </>
              )}
            </button>
          )}

          {continuousVoiceState.active && (
            <button
              type="button"
              className="btn btn-cyan btn-xs"
              onClick={() => handleToggleContinuousVoice(false)}
              title="Continuous hands-free voice is listening in the background. Click to stop or say 'stop listening'."
              data-testid="topbar-continuous-voice-pill"
            >
              <Radio size={13} />
              {continuousVoiceState.phase === 'capturing'
                ? 'Hearing you…'
                : continuousVoiceState.phase === 'transcribing'
                  ? 'Transcribing…'
                  : continuousVoiceState.phase === 'paused_busy'
                    ? 'Running (Auto-Resume)'
                    : 'Mic Live · Stop'}
            </button>
          )}

          {/* Screen-Share Privacy Shield */}
          <button
            type="button"
            className={`privacy-shield-btn privacy-shield--${topbarPrivacyStatusState}`}
            onClick={() => void handleToggleScreenSharePrivacy()}
            aria-pressed={topbarPrivacyStatusState !== 'privacy_off'}
            title={topbarPrivacyMeta.tooltip}
            data-testid="topbar-privacy-toggle"
          >
            <span className="privacy-shield-dot" aria-hidden="true" />
            {renderTopbarPrivacyIcon(topbarPrivacyStatusState)}
            <span>{topbarPrivacyMeta.label}</span>
          </button>

          {/* Quick Snip Screen Region Trigger */}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void handleStartRegionSnip()}
            title="Quick Snip any region on screen (⌘⇧A)"
            data-testid="topbar-snip-btn"
          >
            <Crop size={14} className="text-cyan" />
            <span>Quick Snip</span>
            <kbd className="kbd-chip">⌘⇧A</kbd>
          </button>

          {/* Raycast-style ⌘K Command Palette Trigger */}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPaletteOpen(true)}
            title="Open NEURA Command Palette (⌘K)"
            data-testid="open-command-palette-btn"
          >
            <Command size={14} />
            <kbd className="kbd-chip">⌘K</kbd>
          </button>

          {/* Mode Switch: Dashboard / Overlay */}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleSwitchWindowMode('overlay')}
            title="Switch to floating compact HUD overlay"
            data-testid="mode-switch-overlay"
          >
            <PictureInPicture2 size={14} /> Overlay HUD
          </button>

          {/* Persistent Emergency Stop */}
          <button
            type="button"
            className="btn btn-emergency btn-sm"
            onClick={() => void handleEmergencyStop()}
            title="Press Escape twice quickly or ⌘⇧⎋ to halt immediately"
            data-testid="emergency-stop"
          >
            <OctagonAlert size={15} /> Emergency Stop
            <kbd className="kbd-chip">ESC×2</kbd>
          </button>
        </div>
      </header>

      {/* Main Body: Left Sidebar + Active Content View */}
      <div className="app-body">
        <aside className="sidebar">
          <nav className="sidebar-nav" aria-label="Primary">
            {navItems.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${active ? 'nav-item--active' : ''}`}
                  onClick={() => setTab(item.id)}
                  data-testid={`nav-${item.id}`}
                >
                  <Icon size={17} />
                  <span className="nav-label">{item.label}</span>
                  {item.badge && (
                    <span
                      className={`nav-badge ${item.badge === 'REC' ? 'nav-badge--rec' : item.badge === 'LIVE' ? 'nav-badge--live' : ''}`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </aside>

        <main className="main-content">
          {tab === 'dashboard' && (
            <div className="view-stack" data-testid="dashboard-view">
              <div className="freefall-split-grid">
                {/* Left Main Command & Live Screen Stage */}
                <div className="stack-md">
                  <section
                    className="glass-panel hero-panel--minimal"
                    style={{ gap: 20, padding: '26px 28px' }}
                  >
                    <div className="hero-top-row" style={{ gap: 18, alignItems: 'center' }}>
                      <AiOrb
                        state={orbState}
                        size="md"
                        aria-label={pendingApproval ? 'Awaiting Approval' : busy ? 'Working' : 'Ready'}
                      />
                      <div className="stack-xs" style={{ gap: 6, minWidth: 0 }}>
                        <h1
                          className="hero-headline"
                          style={{
                            textTransform: 'none',
                            letterSpacing: '-0.02em',
                            lineHeight: 1.12,
                          }}
                        >
                          Talk to your computer.
                        </h1>
                        <p className="op-mode-hint" style={{ lineHeight: 1.5 }}>
                          See your screen, speak naturally, and turn any task into a reusable
                          automation.
                        </p>
                      </div>
                    </div>

                    {/* Operational Mode Switcher + Concise Safety Toggles */}
                    <div
                      className="op-mode-row"
                      data-testid="op-mode-bar"
                      style={{
                        paddingTop: 2,
                        gap: 12,
                      }}
                    >
                      <div className="op-mode-bar" role="radiogroup" aria-label="Operational mode">
                        {(
                          [
                            { id: 'dry-run', label: 'Dry-Run' },
                            { id: 'guide', label: 'Guide' },
                            { id: 'background', label: 'Background' },
                            { id: 'drive', label: 'Drive' },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            role="radio"
                            aria-checked={opMode === m.id}
                            className={`op-mode-btn ${opMode === m.id ? 'op-mode-btn--active' : ''}`}
                            onClick={() => setOpMode(m.id)}
                            data-testid={`op-mode-${m.id}`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>

                      <div className="row gap-md wrap">
                        <label
                          className="checkbox-row compact"
                          title="Run safe allowlisted actions hands-free without pausing; destructive/sensitive actions still ask approval"
                        >
                          <input
                            type="checkbox"
                            checked={handsFree}
                            onChange={(e) => setHandsFree(e.target.checked)}
                            data-testid="hands-free-toggle"
                          />
                          <span>Hands-Free</span>
                        </label>
                        <label className="checkbox-row compact">
                          <input
                            type="checkbox"
                            checked={privateMode}
                            onChange={(e) => setPrivateMode(e.target.checked)}
                          />
                          <span>Private scope</span>
                        </label>
                      </div>
                    </div>

                    <form
                      className="command-bar"
                      style={{
                        gap: 10,
                        alignItems: 'stretch',
                      }}
                      onSubmit={async (e) => {
                        e.preventDefault()
                        const goal = commandInput.trim()
                        if (!goal) return
                        setCommandInput('')
                        if (opMode === 'dry-run') {
                          await handlePlanTask(goal)
                        } else if (opMode === 'guide') {
                          await handleRunGoal(`Highlight ${goal}`)
                        } else {
                          const plan = await handlePlanTask(goal)
                          if (!plan) return
                          const replayed = await tryReplayMatchedWorkflow(plan)
                          if (replayed) return
                          if (
                            electronMode &&
                            (plan.steps.some(
                              (s) =>
                                s.tool === 'open_app' ||
                                s.tool === 'browser_tab' ||
                                s.tool === 'browser_search',
                            ) ||
                              /\b(open|launch|start)\s+(?:the\s+)?(brave|chrome|google\s+chrome|safari|finder|spotify|calendar|preview|vs\s*code|visual\s+studio\s+code|calculator|textedit|notes|notepad)\b/i.test(
                                goal,
                              ))
                          ) {
                            await handleExecutePlan(plan)
                          } else if (opMode === 'drive' && electronMode) {
                            await handleOrchestrateGoal(goal)
                          } else {
                            await handleRunGoal(goal)
                          }
                        }
                      }}
                    >
                      <input
                        className="text-input command-input"
                        style={{ flex: 1, minWidth: 0, padding: '13px 16px' }}
                        placeholder="Ask NEURA anything (e.g. “Open Calculator and calculate 25 multiplied by 8”)…"
                        value={commandInput}
                        onChange={(e) => setCommandInput(e.target.value)}
                        data-testid="command-input"
                      />
                      <button
                        type="button"
                        className={`btn ${dashVoiceState === 'listening' ? 'btn-emergency' : 'btn-secondary'}`}
                        disabled={dashVoiceState === 'transcribing'}
                        onClick={() => void handleDashboardVoiceToggle()}
                        title="Speak a voice command (click to start, click again or wait 5s to send)"
                        data-testid="dashboard-mic-btn"
                      >
                        {dashVoiceState === 'listening' ? <Square size={14} /> : <Mic size={15} />}
                        {dashVoiceState === 'listening'
                          ? 'Listening…'
                          : dashVoiceState === 'transcribing'
                            ? 'Transcribing…'
                            : 'Speak'}
                      </button>
                      <button
                        type="button"
                        className={`btn ${continuousVoiceState.active ? 'btn-cyan' : 'btn-secondary'}`}
                        onClick={() => handleToggleContinuousVoice(!continuousVoiceState.active)}
                        title="Keep listening in the background after every task so you can speak follow-up commands without returning to NEURA"
                        data-testid="dashboard-continuous-voice-btn"
                      >
                        <Radio size={14} />
                        {continuousVoiceState.active
                          ? continuousVoiceState.phase === 'capturing'
                            ? 'Hearing…'
                            : continuousVoiceState.phase === 'transcribing'
                              ? 'Thinking…'
                              : continuousVoiceState.phase === 'paused_busy'
                                ? 'Auto-Resume'
                                : 'Always On'
                          : 'Auto-Listen'}
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={busy || !commandInput.trim()}
                        data-testid="command-submit"
                      >
                        <Send size={15} /> {opMode === 'dry-run' ? 'Preview' : 'Run'}
                      </button>
                    </form>

                    {shadowState.status !== 'idle' && (
            <button
              type="button"
              className={`btn btn-xs ${
                shadowState.status === 'ready_to_review' ? 'btn-emerald' : 'btn-secondary'
              }`}
              onClick={() => setTab('studio')}
              title={
                shadowState.status === 'ready_to_review'
                  ? 'Review and save your observed Shadow Mode workflow in Studio'
                  : 'Shadow Mode is actively watching your steps'
              }
              data-testid="topbar-shadow-pill"
            >
              {shadowState.status === 'ready_to_review' ? (
                <>
                  <Sparkles size={13} />
                  <span>Review Shadow Workflow</span>
                </>
              ) : shadowState.status === 'paused' ? (
                <>
                  <Pause size={13} />
                  <span>
                    Shadow Paused ({shadowState.timeline.length}{' '}
                    {shadowState.timeline.length === 1 ? 'step' : 'steps'})
                  </span>
                </>
              ) : (
                <>
                  <Eye size={13} />
                  <span>
                    Shadowing ({shadowState.timeline.length}{' '}
                    {shadowState.timeline.length === 1 ? 'step' : 'steps'})
                  </span>
                </>
              )}
            </button>
          )}

          {continuousVoiceState.active && (
                      <div
                        className="row-between gap-sm wrap"
                        style={{
                          padding: '8px 12px',
                          borderRadius: 10,
                          background: 'rgba(6, 182, 212, 0.08)',
                          border: '1px solid rgba(6, 182, 212, 0.28)',
                        }}
                        data-testid="continuous-voice-banner"
                      >
                        <div className="row gap-xs wrap" style={{ fontSize: 12.5 }}>
                          <span className="live-dot live-dot--emerald" aria-hidden="true" />
                          <strong>Continuous Voice Active</strong>
                          <span className="muted-small">
                            {continuousVoiceState.phase === 'capturing'
                              ? 'Capturing command…'
                              : continuousVoiceState.phase === 'transcribing'
                                ? 'Transcribing…'
                                : continuousVoiceState.phase === 'paused_busy'
                                  ? 'Executing task (will auto-resume right after)…'
                                  : 'Listening even in background. Say "stop listening" to turn off.'}
                          </span>
                          {voiceContextBadge && (
                            <span className="pill pill-cyan" style={{ fontSize: 11 }}>
                              Context: {voiceContextBadge}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-xs"
                          onClick={() => handleToggleContinuousVoice(false)}
                        >
                          <Square size={11} /> Stop
                        </button>
                      </div>
                    )}

                    {/* Quick Capabilities Strip */}
                    <div
                      className="row gap-sm wrap"
                      style={{
                        paddingTop: 4,
                        borderTop: '1px solid var(--border-subtle)',
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={planningTask || !commandInput.trim()}
                        onClick={() => {
                          const goal = commandInput.trim()
                          if (!goal) return
                          void handlePlanTask(goal)
                        }}
                        data-testid="command-plan-btn"
                      >
                        <ListChecks size={14} /> {planningTask ? 'Planning…' : 'Plan'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-cyan btn-sm"
                        disabled={busy || !commandInput.trim()}
                        onClick={() => {
                          const goal = commandInput.trim()
                          if (!goal) return
                          void handleRunVisionOperator(goal)
                        }}
                        title="Launch Skydive-style iterative Vision-Act-Verify automation on any app"
                        data-testid="command-vision-operator-btn"
                      >
                        <Sparkles size={14} /> Vision Drive
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${liveScreen.active ? 'btn-danger-ghost' : 'btn-secondary'}`}
                        onClick={async () => {
                          if (liveScreen.active || liveScreen.starting) {
                            stopLiveScreen()
                            notify('Live screen video stopped.', 'info')
                          } else {
                            try {
                              await startLiveScreen()
                              notify('Live screen video active. Click Analyze My Screen anytime.', 'success')
                            } catch (err) {
                              notify(
                                err instanceof Error ? err.message : 'Unable to start live video.',
                                'error',
                              )
                            }
                          }
                        }}
                        data-testid="dashboard-live-video-btn"
                      >
                        {liveScreen.active ? <Square size={13} /> : <Video size={14} />}
                        {liveScreen.starting
                          ? 'Cancel sharing request'
                          : liveScreen.active
                            ? 'Stop Live Video'
                            : 'Start Live Video'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-cyan btn-sm"
                        disabled={analyzingScreen}
                        onClick={() => void handleAnalyzeMyScreen(commandInput.trim() || undefined)}
                        data-testid="dashboard-analyze-screen-btn"
                      >
                        <ScanEye size={14} />{' '}
                        {analyzingScreen
                          ? 'Analyzing with Gemini Vision…'
                          : liveScreen.active
                            ? 'Analyze Live Frame'
                            : 'Analyze My Screen'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleStartRegionSnip('research', commandInput.trim() || undefined)}
                        title="Drag any region on screen for an instant researched answer (⌘⇧A)"
                        data-testid="dashboard-snip-btn"
                      >
                        <Crop size={14} className="text-cyan" /> Quick Snip (⌘⇧A)
                      </button>
                    </div>

                    {/* Airy Quick-Prompt Suggestions */}
                    <div className="chip-row" style={{ gap: 8 }}>
                      {QUICK_COMMANDS.slice(0, 3).map((cmd) => (
                        <button
                          key={cmd}
                          type="button"
                          className="prompt-chip"
                          style={{ padding: '6px 12px' }}
                          onClick={() => setCommandInput(cmd)}
                        >
                          {cmd}
                        </button>
                      ))}
                    </div>

                    {/* Context-Aware Quick Skills Strip */}
                    {topSuggestedSkills.length > 0 && (
                      <div
                        className="row gap-xs wrap"
                        style={{
                          alignItems: 'center',
                          paddingTop: 8,
                          borderTop: '1px solid var(--border-subtle)',
                        }}
                        data-testid="dashboard-suggestions"
                      >
                        <span className="section-mini-title" style={{ marginRight: 4 }}>
                          <Sparkles size={11} className="inline-icon text-violet" /> Suggested
                          {frontmostApp?.appName ? ` · ${frontmostApp.appName}` : ''}
                        </span>
                        {topSuggestedSkills.map((skill) => (
                          <button
                            key={skill.id}
                            type="button"
                            className="prompt-chip prompt-chip--action"
                            style={{ padding: '5px 11px' }}
                            title={skill.tagline}
                            onClick={() => {
                              if (skill.needsInput) {
                                setPaletteOpen(true)
                              } else {
                                void handleRunSkill(skill)
                              }
                            }}
                          >
                            <Wand2 size={11} /> {skill.name}
                          </button>
                        ))}
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          style={{ marginLeft: 'auto' }}
                          onClick={() => setPaletteOpen(true)}
                          title="Browse all skills and workflows (⌘K)"
                        >
                          All skills <kbd className="kbd-chip">⌘K</kbd>
                        </button>
                      </div>
                    )}
                  </section>

                  {/* Prominent Human Approval Gate */}
                  {pendingApproval && (
                    <section className="approval-card" data-testid="approval-gate-card">
                      <div className="row-between gap-sm wrap">
                        <div className="row gap-sm">
                          <ShieldAlert size={22} className="text-amber" />
                          <div>
                            <strong className="approval-title">Action Requires Your Approval</strong>
                            <p className="approval-message">{pendingApproval.message}</p>
                          </div>
                        </div>
                        <div className="row gap-sm">
                          <button
                            type="button"
                            className="btn btn-emerald"
                            onClick={() => void handleApprove()}
                            data-testid="approval-approve-btn"
                          >
                            <Check size={15} /> Approve Step
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => void handlePauseResume()}
                          >
                            {paused ? <Play size={14} /> : <Pause size={14} />}
                            {paused ? 'Resume' : 'Pause'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-ghost"
                            onClick={() => void handleStopTask()}
                          >
                            <Square size={14} /> Stop
                          </button>
                        </div>
                      </div>
                      {pendingApproval.detail && (
                        <pre className="approval-detail">{pendingApproval.detail}</pre>
                      )}
                    </section>
                  )}

                  {liveScreen.active && (
                    <section className="glass-panel panel-pad stack-xs" data-testid="dashboard-live-video">
                      <div className="row-between gap-xs">
                        <span className="section-mini-title">
                          <Video size={12} className="inline-icon" /> Live Screen Stream ·{' '}
                          {liveScreen.label}
                        </span>
                        <div className="row gap-xs">
                          <span className="pill pill-emerald">LIVE VIDEO</span>
                          <button
                            type="button"
                            className="btn btn-danger-ghost btn-xs"
                            onClick={() => stopLiveScreen()}
                          >
                            <Square size={11} /> Stop
                          </button>
                        </div>
                      </div>
                      <video
                        ref={dashVideoRef}
                        autoPlay
                        muted
                        playsInline
                        className="live-capture-preview"
                      />
                    </section>
                  )}

                  {analyzingScreen && !screenAnalysis && (
                    <section className="glass-panel panel-pad stack-sm">
                      <div className="row gap-xs">
                        <ScanEye size={16} className="text-cyan" />
                        <strong>Analyzing your screen with Gemini Vision…</strong>
                      </div>
                      <p className="muted-copy">
                        Reading visible apps, text, buttons, errors, and suggested next actions.
                      </p>
                    </section>
                  )}

                  {screenAnalysis && (
                    <section
                      className="glass-panel panel-pad stack-md"
                      data-testid="dashboard-screen-analysis"
                    >
                      <div className="row-between gap-sm wrap">
                        <div className="row gap-xs wrap">
                          <span className="section-mini-title">
                            <ScanEye size={12} className="inline-icon" /> Gemini Vision Analysis
                          </span>
                          <span className="pill pill-emerald">{screenAnalysis.sourceName}</span>
                          <span className="pill pill-violet">{screenAnalysis.provider}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => setTab('screen')}
                        >
                          <Eye size={13} /> Full View
                        </button>
                      </div>

                      <div className="stack-sm">
                        <div className="obs-card">
                          <span className="obs-label">What NEURA Sees</span>
                          <p>{screenAnalysis.summary}</p>
                        </div>

                        {screenAnalysis.answer && screenAnalysis.answer !== screenAnalysis.summary && (
                          <div className="obs-card obs-card--answer">
                            <span className="obs-label">Answer</span>
                            <p>{screenAnalysis.answer}</p>
                          </div>
                        )}

                        {screenAnalysis.detectedErrors && screenAnalysis.detectedErrors.length > 0 && (
                          <div className="screen-error-callout" role="alert">
                            <div className="row gap-xs mb-xs">
                              <AlertTriangle size={14} className="text-amber" />
                              <strong>Detected Errors / Warnings</strong>
                            </div>
                            <ul className="screen-error-list">
                              {screenAnalysis.detectedErrors.map((err, i) => (
                                <li key={i}>{err}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {screenAnalysis.visibleApps && screenAnalysis.visibleApps.length > 0 && (
                          <div className="row gap-xs wrap">
                            <span className="section-mini-title">Visible Apps:</span>
                            {screenAnalysis.visibleApps.map((app) => (
                              <span key={app} className="pill pill-muted">
                                {app}
                              </span>
                            ))}
                          </div>
                        )}

                        {screenAnalysis.elements.length > 0 && (
                          <div className="stack-xs">
                            <span className="section-mini-title">
                              Detected Elements ({screenAnalysis.elements.length})
                            </span>
                            <div className="element-list">
                              {screenAnalysis.elements.slice(0, 6).map((el, idx) => (
                                <div key={`${el.label}-${idx}`} className="element-row">
                                  <div className="row-between gap-xs wrap">
                                    <div className="row gap-xs">
                                      <span className="pill pill-cyan">{el.role}</span>
                                      <strong className="element-label">{el.label}</strong>
                                    </div>
                                    <span className="mono-small">
                                      {Math.round(el.confidence * 100)}%
                                      {el.bounds ? ` · (${el.bounds.x}, ${el.bounds.y})` : ''}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {screenAnalysis.suggestedActions &&
                          screenAnalysis.suggestedActions.length > 0 && (
                            <div className="stack-xs">
                              <span className="section-mini-title">Suggested Next Actions</span>
                              <div className="chip-row">
                                {screenAnalysis.suggestedActions.map((suggestion) => (
                                  <button
                                    key={suggestion}
                                    type="button"
                                    className="prompt-chip prompt-chip--action"
                                    onClick={() => {
                                      setCommandInput(suggestion)
                                      void handlePlanTask(suggestion)
                                    }}
                                  >
                                    <Wand2 size={12} /> {suggestion}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                      </div>

                      {screenAnalysis.image && (
                        <img
                          src={screenAnalysis.image}
                          alt={`Captured screen: ${screenAnalysis.sourceName}`}
                          className="live-capture-preview"
                        />
                      )}
                    </section>
                  )}
                </div>

                {/* Right Sticky Live Companion Panel */}
                <div className="freefall-companion-col">
                  <ExecutionPanel
                    state={executionState}
                    currentTask={currentTask}
                    plan={activePlan}
                    planEvents={planEvents}
                    orchestratorEvents={orchestratorEvents}
                    agentUpdates={updates}
                    currentScreenshot={currentScreenshot}
                    aiSummary={executionSummary}
                    finalResult={executionFinalResult}
                    errorMessage={executionError}
                    busy={busy}
                    paused={paused}
                    hasPendingApproval={Boolean(pendingApproval)}
                    onExecutePlan={handleExecutePlan}
                    onApprove={handleApprove}
                    onPauseResume={handlePauseResume}
                    onCancel={handleStopTask}
                  />
                </div>
              </div>
            </div>
          )}

          {/* 2. TEACH ONCE & VISUAL WORKFLOW STUDIO */}
          {tab === 'studio' && (
            <div className="view-stack" data-testid="studio-view">
              {/* 20-Second Guided Demo Banner */}
              <section className="teach-guided-banner" data-testid="teach-guided-banner">
                <div className="teach-guided-steps" aria-label="20-second guided demo steps">
                  <span className="teach-guided-step">
                    <strong>1.</strong> Connect Switchboard (or Desktop)
                  </span>
                  <span className="teach-guided-arrow" aria-hidden="true">
                    →
                  </span>
                  <span className="teach-guided-step">
                    <strong>2.</strong> Record once
                  </span>
                  <span className="teach-guided-arrow" aria-hidden="true">
                    →
                  </span>
                  <span className="teach-guided-step">
                    <strong>3.</strong> Compile &amp; Replay with new inputs
                  </span>
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={teachStatus === 'recording'}
                  onClick={() => void handleQuickDemoSwitchboardAndRecord()}
                  data-testid="teach-quick-demo-btn"
                >
                  <Play size={13} /> Quick Demo: Connect Switchboard &amp; Record
                </button>
              </section>

              {/* NEURA Shadow Mode Passive Observer */}
              <Suspense fallback={LAZY_VIEW_FALLBACK}>
                <ShadowModePanel
                  state={shadowState}
                  saving={savingShadowWorkflow}
                  onStart={handleStartShadowMode}
                  onRunDemoObservation={handleRunShadowDemo}
                  onPause={handlePauseShadowMode}
                  onResume={handleResumeShadowMode}
                  onFinish={handleFinishShadowMode}
                  onDiscard={handleDiscardShadowMode}
                  onSaveWorkflow={handleSaveShadowWorkflow}
                />
              </Suspense>

              {/* Flagship Teach Once Recorder Bar */}
              <section className="glass-panel teach-bar" data-testid="teach-bar">
                <div className="teach-bar-top">
                  <div className="row gap-sm wrap">
                    <span
                      className={`rec-pill ${teachStatus === 'recording' ? 'rec-pill--active' : ''}`}
                    >
                      <Circle size={10} fill="currentColor" />
                      {teachStatus === 'recording'
                        ? `REC · ${String(Math.floor(teachSeconds / 60)).padStart(2, '0')}:${String(teachSeconds % 60).padStart(2, '0')}`
                        : teachStatus === 'paused'
                          ? 'PAUSED'
                          : 'TEACH ONCE'}
                    </span>
                    <div>
                      <strong className="teach-title">Demonstration Recorder</strong>
                      <p className="muted-small">
                        Demonstrate a task once on your connected browser or app, and NEURA extracts
                        variables, approval gates, and a visual node graph automatically.
                      </p>
                    </div>
                  </div>

                  <div className="row gap-xs wrap">
                    {teachStatus === 'idle' ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleStartTeach()}
                        data-testid="teach-start"
                      >
                        <Circle size={12} fill="currentColor" /> Start Recording
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handlePauseResumeTeach()}
                          data-testid="teach-pause"
                        >
                          {teachStatus === 'recording' ? <Pause size={14} /> : <Play size={14} />}
                          {teachStatus === 'recording' ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-sm"
                          onClick={() => void handleStopTeach()}
                          data-testid="teach-stop"
                        >
                          <Square size={13} /> Stop Recording
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="teach-stream-row">
                  <div className="teach-events-strip">
                    {recordedEvents.length === 0 ? (
                      <span className="muted-small">
                        No recorded events yet. Connect a target and click Start Recording to watch
                        clicks, typing, and navigation stream live.
                      </span>
                    ) : (
                      recordedEvents.map((evt, idx) => (
                        <span key={evt.id} className="event-chip">
                          <span className="event-chip-idx">{idx + 1}</span>
                          <span className="pill pill-violet" style={{ padding: '1px 6px', fontSize: 10 }}>
                            {evt.kind}
                          </span>
                          <span>
                            {evt.targetLabel || evt.appName || evt.site || evt.url || evt.selector || 'interaction'}
                          </span>
                          {evt.value && <code>“{evt.value}”</code>}
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 18, height: 18, padding: 0, marginLeft: 2 }}
                            title="Remove captured event"
                            aria-label={`Remove captured event ${idx + 1}`}
                            data-testid={`teach-remove-event-${idx}`}
                            onClick={() =>
                              setRecordedEvents((prev) => prev.filter((item) => item.id !== evt.id))
                            }
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))
                    )}
                  </div>

                  <div className="row gap-xs">
                    <input
                      className="text-input compact"
                      placeholder="Workflow name…"
                      value={teachName}
                      onChange={(e) => setTeachName(e.target.value)}
                      data-testid="teach-name-input"
                    />
                    <button
                      type="button"
                      className="btn btn-emerald btn-sm"
                      onClick={() => void handleCompileRecordedWorkflow()}
                      data-testid="teach-compile"
                    >
                      <Sparkles size={14} /> Convert to Reusable Workflow
                    </button>
                  </div>
                </div>

                {/* Teach by Describing (Prompt -> Workflow) */}
                <form
                  className="teach-stream-row"
                  onSubmit={(e) => void handleGenerateWorkflowFromPrompt(e)}
                  data-testid="teach-prompt-form"
                >
                  <div className="row gap-xs" style={{ flex: 1, minWidth: 260 }}>
                    <Wand2 size={15} className="text-violet" style={{ flexShrink: 0 }} />
                    <input
                      className="text-input compact"
                      style={{ flex: 1, minWidth: 0 }}
                      placeholder="Or describe a workflow: e.g. Open Brave, go to GitHub, and search for convex"
                      value={teachPrompt}
                      onChange={(e) => setTeachPrompt(e.target.value)}
                      data-testid="teach-prompt-input"
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={generatingWorkflow || !teachPrompt.trim()}
                    data-testid="teach-prompt-generate-btn"
                  >
                    <Sparkles size={14} />{' '}
                    {generatingWorkflow ? 'Generating…' : 'Generate Workflow'}
                  </button>
                </form>
              </section>

              {/* Visual Workflow Studio Canvas */}
              <Suspense fallback={LAZY_VIEW_FALLBACK}>
                <WorkflowCanvas
                  workflows={workflows}
                  activeWorkflowId={activeWorkflowId}
                  onSelectWorkflow={setActiveWorkflowId}
                  onWorkflowsChange={(nextList, selectId) => {
                    setWorkflows(nextList)
                    if (selectId !== undefined) setActiveWorkflowId(selectId)
                  }}
                  runEvents={workflowRunEvents}
                  onNotify={notify}
                  connectedSurface={target ? `${target.surface}: ${target.title}` : null}
                  onDuplicateWorkflow={handleDuplicateWorkflow}
                  onPublishWorkflow={handlePublishWorkflow}
                  schedules={schedules}
                  onSaveSchedule={handleSaveSchedule}
                  onToggleSchedule={handleToggleSchedule}
                  onDeleteSchedule={handleDeleteSchedule}
                  pendingApproval={
                    pendingApproval
                      ? { message: pendingApproval.message, detail: pendingApproval.detail }
                      : null
                  }
                  onApproveReplay={handleApprove}
                  onStopReplay={handleStopTask}
                  versions={workflowVersions}
                  onRestoreVersion={handleRestoreWorkflowVersion}
                />
              </Suspense>
            </div>
          )}

          {/* 3. SCREEN VISION */}
          {tab === 'screen' && (
            <ScreenView
              selectedSourceId={selectedScreenSource?.id ?? null}
              onSelectSource={setSelectedScreenSource}
              analysis={screenAnalysis}
              onAnalysisChange={setScreenAnalysis}
              onAnalyzeMyScreen={handleAnalyzeMyScreen}
              onPlanSuggestion={async (suggestion) => {
                setCommandInput(suggestion)
                await handlePlanTask(suggestion, { openDashboard: true })
              }}
              onNotify={notify}
              liveWatchActive={liveWatchActive}
              liveWatchIntervalMs={liveWatchIntervalMs}
              liveWatchSkippedFrames={liveWatchSkippedFrames}
              liveWatchTimeline={liveWatchTimeline}
              onToggleLiveWatch={handleToggleLiveWatch}
              onChangeLiveWatchInterval={handleChangeLiveWatchInterval}
            />
          )}

          {/* 4. VOICE CONSOLE */}
          {tab === 'voice' && (
            <VoiceConsole
              lastAssistantMessage={lastAssistantMessage}
              selectedScreenSourceId={selectedScreenSource?.id ?? null}
              onSendToAgent={handleRunGoal}
              onAskAboutScreen={handleVoiceAskScreen}
              onAnalyzeMyScreen={handleAnalyzeMyScreen}
              onPlanCommand={async (goal) => {
                const plan = await handlePlanTask(goal, { openDashboard: true })
                if (plan && opMode !== 'dry-run') {
                  const replayed = await tryReplayMatchedWorkflow(plan)
                  if (!replayed) {
                    await handleExecutePlan(plan)
                  }
                }
                return plan
              }}
              onWorkflowCommand={handleVoiceWorkflowCommand}
              onNotify={notify}
              externalTriggerCount={voiceTriggerCount}
              wakeWordEnabled={wakeWordEnabled}
              wakeWordStatus={wakeWordStatus}
              onToggleWakeWord={handleToggleWakeWord}
              continuousVoiceState={continuousVoiceState}
              voiceContextBadge={voiceContextBadge}
              onToggleContinuousVoice={handleToggleContinuousVoice}
            />
          )}

          {/* 4b. LIVE MEETING / STUDY COPILOT */}
          {tab === 'copilot' && (
            <div className="view-stack" data-testid="copilot-view">
              <Suspense fallback={LAZY_VIEW_FALLBACK}>
                <MeetingCopilotPanel
                  session={meetingSession}
                  listeningPhase={meetingListeningPhase}
                  summarizing={meetingSummarizing}
                  answering={meetingAnswering}
                  exporting={meetingExporting}
                  cleanShareActive={Boolean(privacyState?.status.active)}
                  onToggleListening={handleToggleMeetingCopilot}
                  onChangeTitle={handleChangeMeetingTitle}
                  onChangeMode={handleChangeMeetingMode}
                  onAddManualUtterance={handleAddMeetingUtterance}
                  onAskQuickQuestion={handleAskMeetingQuestion}
                  onRefreshSummary={() => handleRefreshMeetingSummary()}
                  onToggleActionDone={handleToggleMeetingActionDone}
                  onExportNotes={handleExportMeetingNotes}
                  onCopyMarkdown={handleCopyMeetingMarkdown}
                  onClearSession={handleClearMeetingSession}
                  onStartCleanShare={() =>
                    handleStartCleanShare(privacyState?.settings.selectedDisplayId ?? undefined)
                  }
                  onStopCleanShare={handleStopCleanShare}
                />
              </Suspense>
            </div>
          )}

          {/* 5. MEMORY DASHBOARD */}
          {tab === 'memory' && (
            <MemoryDashboard
              memories={memories}
              onMemoriesChange={setMemories}
              config={config}
              onConfigChange={setConfig}
              onNotify={notify}
              onSyncReview={handleSyncReview}
              onSyncTransfer={handleSyncTransfer}
            />
          )}

          {/* 5b. ACTIVITY & SYSTEM HEALTH */}
          {tab === 'activity' && (
            <Suspense fallback={LAZY_VIEW_FALLBACK}>
              <ActivityView
                entries={auditEntries}
                health={systemHealth}
                onRefresh={refreshActivityAndHealth}
                onExport={handleExportAuditLog}
                onClear={handleClearAuditLog}
                onToggleScreenSharePrivacy={handleToggleScreenSharePrivacy}
              />
            </Suspense>
          )}

          {/* 6. MARKETPLACE */}
          {tab === 'marketplace' && (
            <Suspense fallback={LAZY_VIEW_FALLBACK}>
              <MarketplaceView
                items={marketplace}
                onApproveImport={handleMarketplaceImport}
                onRate={handleRateMarketplace}
                onRefresh={handleRefreshMarketplace}
                onOpenStudio={() => setTab('studio')}
              />
            </Suspense>
          )}

          {/* 7. SETTINGS */}
          {tab === 'settings' && (
            <div className="view-stack" data-testid="settings-view">
              <div className="view-header">
                <div>
                  <h2 className="view-title">Settings &amp; System Permissions</h2>
                  <p className="view-subtitle">
                    Configure reasoning provider, encrypted OS-keychain credentials, global
                    shortcuts, and macOS permissions.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void refreshPermissions()}
                >
                  <RefreshCw size={14} /> Refresh Permissions
                </button>
              </div>

              <div className="settings-grid">
                <form className="glass-panel panel-pad stack-md" onSubmit={handleSaveSettings}>
                  <div className="section-mini-title">Model Provider &amp; Credentials</div>

                  <label className="field">
                    <span>Reasoning Provider</span>
                    <select
                      className="select-input"
                      value={providerDraft}
                      onChange={(e) => {
                        const next = e.target.value as Model
                        setProviderDraft(next)
                        if (next === 'gemini' && !modelDraft.startsWith('gemini')) {
                          setModelDraft('gemini-3.5-flash-lite')
                        } else if (next === 'ollama' && modelDraft.startsWith('gemini')) {
                          setModelDraft('qwen2.5:7b')
                        }
                      }}
                      data-testid="settings-provider-select"
                    >
                      <option value="direct">direct (Local explicit commands, zero API keys)</option>
                      <option value="gemini">gemini (Google Gemini multimodal reasoning)</option>
                      <option value="ollama">ollama (Local Ollama server)</option>
                    </select>
                  </label>

                  <label className="field">
                    <span>Model ID</span>
                    <input
                      className="text-input mono"
                      value={modelDraft}
                      onChange={(e) => setModelDraft(e.target.value)}
                      placeholder="gemini-3.5-flash-lite"
                      data-testid="settings-model-input"
                    />
                  </label>

                  {providerDraft === 'ollama' && (
                    <div
                      className="stack-xs"
                      style={{
                        padding: '12px 14px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-subtle)',
                      }}
                      data-testid="ollama-models-box"
                    >
                      <div className="row-between gap-xs wrap">
                        <div className="row gap-xs">
                          <span className="section-mini-title">Local Ollama Models</span>
                          {ollamaStatus.checked && (
                            <span
                              className={`pill ${ollamaStatus.reachable ? 'pill-emerald' : 'pill-muted'}`}
                            >
                              {ollamaStatus.reachable
                                ? `${ollamaStatus.models.length} found`
                                : 'Offline'}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          disabled={ollamaStatus.loading}
                          onClick={() => void handleDetectOllamaModels(false)}
                          data-testid="ollama-refresh-btn"
                        >
                          <RefreshCw size={12} />{' '}
                          {ollamaStatus.loading ? 'Detecting…' : 'Detect Local Models'}
                        </button>
                      </div>

                      {ollamaStatus.reachable && ollamaStatus.models.length > 0 ? (
                        <div className="chip-row" style={{ gap: 6 }}>
                          {ollamaStatus.models.map((m) => {
                            const selected = modelDraft.trim() === m.name
                            return (
                              <button
                                key={m.name}
                                type="button"
                                className={`prompt-chip ${selected ? 'prompt-chip--action' : ''}`}
                                style={{ padding: '5px 10px' }}
                                onClick={() => setModelDraft(m.name)}
                                title={
                                  m.sizeMb > 0
                                    ? `Use ${m.name} (${(m.sizeMb / 1024).toFixed(1)} GB)`
                                    : `Use ${m.name}`
                                }
                              >
                                <span className="mono">{m.name}</span>
                                {m.visionCapable && (
                                  <span
                                    className="pill pill-cyan"
                                    style={{ padding: '1px 6px', fontSize: 10 }}
                                  >
                                    Vision
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="muted-small">
                          {ollamaStatus.reachable
                            ? `Ollama is running at ${ollamaStatus.baseUrl}, but no models are installed yet. `
                            : ''}
                          Run &quot;ollama serve&quot; and &quot;ollama pull llama3.2-vision&quot; for
                          offline local vision.
                        </p>
                      )}
                    </div>
                  )}

                  <label className="field">
                    <div className="row-between">
                      <span>Gemini API Key (OS Keychain Encrypted)</span>
                      <span className={`pill ${config.hasKey ? 'pill-emerald' : 'pill-muted'}`}>
                        {config.hasKey ? 'Stored' : 'Not set'}
                      </span>
                    </div>
                    <input
                      type="password"
                      className="text-input mono"
                      placeholder={config.hasKey ? '•••••••••••••••• (enter new key to replace)' : 'AIza…'}
                      value={geminiKeyDraft}
                      onChange={(e) => setGeminiKeyDraft(e.target.value)}
                      autoComplete="off"
                    />
                  </label>

                  <label className="field">
                    <div className="row-between">
                      <span>AssemblyAI API Key (Voice Transcription)</span>
                      <span
                        className={`pill ${config.hasAssemblyKey ? 'pill-emerald' : 'pill-muted'}`}
                      >
                        {config.hasAssemblyKey ? 'Stored' : 'Not set'}
                      </span>
                    </div>
                    <input
                      type="password"
                      className="text-input mono"
                      placeholder={
                        config.hasAssemblyKey ? '•••••••••••••••• (enter new key to replace)' : 'Enter AssemblyAI key…'
                      }
                      value={assemblyKeyDraft}
                      onChange={(e) => setAssemblyKeyDraft(e.target.value)}
                      autoComplete="off"
                    />
                  </label>

                  <div className="field-row">
                    <label className="field">
                      <span>Global Summon Shortcut</span>
                      <input
                        className="text-input mono"
                        value={shortcutDraft}
                        onChange={(e) => setShortcutDraft(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Emergency Stop Shortcut</span>
                      <input
                        className="text-input mono"
                        value={emergencyDraft}
                        onChange={(e) => setEmergencyDraft(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="row-between gap-sm">
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-sm"
                      onClick={() => void handleClearKeys()}
                      data-testid="settings-clear-keys"
                    >
                      <KeyRound size={14} /> Clear Keys
                    </button>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      data-testid="settings-save-btn"
                    >
                      Save Configuration
                    </button>
                  </div>
                </form>

                {/* System & macOS Permissions Status Cards */}
                <section className="glass-panel panel-pad stack-md">
                  <div className="row-between">
                    <div className="section-mini-title">System &amp; macOS Permissions</div>
                    <span className="pill pill-muted">
                      {permissions?.platform ?? 'detecting…'}
                    </span>
                  </div>

                  <div className="perm-cards-grid">
                    <div className="perm-status-card">
                      <div className="row-between">
                        <span className="row gap-xs">
                          <Monitor size={15} className="text-cyan" />
                          <strong>Screen Recording</strong>
                        </span>
                        <span
                          className={`pill ${permissions?.screenRecording === 'granted' ? 'pill-emerald' : permissions?.screenRecording === 'denied' ? 'pill-crimson' : 'pill-muted'}`}
                        >
                          {permissions?.screenRecording ?? 'unknown'}
                        </span>
                      </div>
                      <p className="muted-small">
                        Required for opt-in Screen Vision frame capture via Electron desktopCapturer.
                      </p>
                    </div>

                    <div className="perm-status-card">
                      <div className="row-between">
                        <span className="row gap-xs">
                          <ShieldCheck size={15} className="text-violet" />
                          <strong>macOS Accessibility</strong>
                        </span>
                        <span
                          className={`pill ${permissions?.accessibility === 'granted' ? 'pill-emerald' : permissions?.accessibility === 'denied' ? 'pill-crimson' : 'pill-muted'}`}
                        >
                          {permissions?.accessibility ?? 'unknown'}
                        </span>
                      </div>
                      <p className="muted-small">
                        Enables native macOS window inspection and control via WindowDriver.swift.
                      </p>
                    </div>

                    <div className="perm-status-card">
                      <div className="row-between">
                        <span className="row gap-xs">
                          <Mic size={15} className="text-emerald" />
                          <strong>Microphone</strong>
                        </span>
                        <span
                          className={`pill ${permissions?.microphone === 'granted' ? 'pill-emerald' : permissions?.microphone === 'denied' ? 'pill-crimson' : 'pill-muted'}`}
                        >
                          {permissions?.microphone ?? 'unknown'}
                        </span>
                      </div>
                      <p className="muted-small">
                        Used exclusively during active Push-to-Talk sessions in Voice Console &amp; Overlay.
                      </p>
                    </div>

                    <div className="perm-status-card">
                      <div className="row-between">
                        <span className="row gap-xs">
                          <AppWindow size={15} className="text-violet" />
                          <strong>Automation (Brave / Chrome / Notes)</strong>
                        </span>
                        <span className="pill pill-muted">Managed by macOS</span>
                      </div>
                      <p className="muted-small">
                        Allows Brave / Chrome tab switching and Notes summaries. Enable under{' '}
                        <code>System Settings → Privacy &amp; Security → Automation → Electron</code>.
                      </p>
                    </div>

                    <div className="perm-status-card">
                      <div className="row-between">
                        <strong>Native Helpers</strong>
                        <span className="pill pill-muted">
                          macHelper: {permissions?.macHelperBuilt ? 'built' : 'not built'}
                        </span>
                      </div>
                      <p className="muted-small">
                        Python local runtime: {permissions?.localPythonRuntime ? 'available' : 'optional'}
                      </p>
                    </div>
                  </div>
                </section>
              </div>

              <Suspense fallback={LAZY_VIEW_FALLBACK}>
                <PrivacySettingsPanel
                  privacyState={privacyState}
                  displays={displays}
                  onUpdateSettings={handleUpdatePrivacySettings}
                  onStartCleanShare={handleStartCleanShare}
                  onStopCleanShare={handleStopCleanShare}
                  onRefreshPreview={handleRefreshCleanSharePreview}
                  onHideAssistantInstant={handleHideAssistantInstant}
                  onOpenScreenRecordingSettings={handleOpenScreenRecordingSettings}
                />
              </Suspense>

              <Suspense fallback={LAZY_VIEW_FALLBACK}>
                <ConnectorsPanel onNotify={notify} />
              </Suspense>
            </div>
          )}
        </main>
      </div>

      {/* Raycast-style ⌘K Command Palette */}
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            skills={skills}
            workflows={workflows}
            frontmostApp={frontmostApp}
            hideFromScreenShare={hideFromScreenShare}
            onNavigate={(nextTab) => setTab(nextTab)}
            onRunSkill={handleRunSkill}
            onReplayWorkflow={(wf) => handleReplayWorkflow(wf)}
            onToggleScreenSharePrivacy={() => handleToggleScreenSharePrivacy()}
            onToggleOverlay={() => handleSwitchWindowMode('overlay')}
            onStartSnip={() => handleStartRegionSnip()}
            onStartShadowMode={handleStartShadowMode}
            onAnalyzeScreen={async () => {
              setTab('dashboard')
              await handleAnalyzeMyScreen()
            }}
            onEmergencyStop={handleEmergencyStop}
          />
        </Suspense>
      )}

      {/* Inline Quick Snip Overlay & Floating Answer Card (Web Preview) */}
      {!electronMode && snipCapture && (
        <Suspense fallback={null}>
          <SnipOverlay
            capture={snipCapture}
            initialMode={snipCardState.mode}
            onSubmit={handleSubmitRegionSnip}
            onCancel={() => void handleCancelRegionSnip()}
          />
        </Suspense>
      )}

      {!electronMode && snipModalOpen && !snipCapture && (
        <div
          className="modal-backdrop"
          data-testid="snip-answer-modal"
          onClick={() => void handleCloseSnipModal()}
          style={{ padding: '24px' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(540px, 100%)',
              maxHeight: '84vh',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <Suspense fallback={null}>
              <SnipAnswerCard
                state={snipCardState}
                onFollowUp={handleFollowUpSnip}
                onDeepVerify={handleDeepVerifySnip}
                onNewSnip={() => handleStartRegionSnip(snipCardState.mode)}
                onCopy={handleCopySnipText}
                onSaveToNotes={handleSaveSnipToNotes}
                onClose={() => void handleCloseSnipModal()}
              />
            </Suspense>
          </div>
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div className={`toast toast--${toast.tone}`} role="status" data-testid="toast-banner">
          <span>{toast.message}</span>
          <button type="button" className="icon-btn" onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
