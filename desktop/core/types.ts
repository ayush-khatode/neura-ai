export type Surface = 'browser' | 'mac' | 'folder'

export type Control = {
  id: string
  role: string
  label: string
  selector?: string
  confidence?: number
}

export type Observation = {
  title: string
  text: string
  controls: Control[]
  image?: string
  url?: string
  capturedAt?: number
}

export type Action =
  | { kind: 'click' | 'doubleClick' | 'highlight'; target: string }
  | { kind: 'type'; target: string; text: string }
  | { kind: 'scroll'; direction: 'up' | 'down' }
  | { kind: 'answer'; text: string }
  | { kind: 'organize' }

export type Context = {
  goal: string
  surface: Surface
  observation: Observation
  history: string[]
  memories?: string[]
}

export interface Provider {
  next(context: Context, signal: AbortSignal): Promise<Action>
}

export interface Driver {
  observe(image: boolean, signal: AbortSignal): Promise<Observation>
  act(action: Action, signal: AbortSignal): Promise<string>
  close(): Promise<void>
}

export type ScreenSource = {
  id: string
  name: string
  kind: 'screen' | 'window'
  thumbnail: string
  displayId?: string
}

export type DetectedElement = {
  label: string
  role: string
  confidence: number
  hint?: string
  bounds?: { x: number; y: number; width: number; height: number }
}

export type ScreenAnalysis = {
  sourceName: string
  capturedAt: number
  image: string
  summary: string
  answer: string
  elements: DetectedElement[]
  visibleApps?: string[]
  detectedErrors?: string[]
  suggestedActions?: string[]
  provider: string
}

export type ExecutionState =
  | 'idle'
  | 'listening'
  | 'analyzing'
  | 'planning'
  | 'awaiting_approval'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'failed'

export type PlanStepStatus = 'pending' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'retrying'

export type PlanStep = {
  id: string
  index: number
  title: string
  detail: string
  tool:
    | 'screen_capture'
    | 'screen_analyze'
    | 'open_app'
    | 'type_text'
    | 'press_shortcut'
    | 'click'
    | 'scroll'
    | 'browser_action'
    | 'browser_tab'
    | 'browser_search'
    | 'folder_organize'
    | 'workflow_replay'
    | 'verify'
    | 'respond'
  params?: Record<string, string | number | boolean>
  requiresApproval: boolean
  status: PlanStepStatus
  result?: string
  error?: string
  retries?: number
}

export type ExecutionPlan = {
  id: string
  goal: string
  summary: string
  mode: 'desktop' | 'browser' | 'screen' | 'workflow' | 'folder'
  requiresApproval: boolean
  matchedWorkflowId?: string
  extractedVariables?: Record<string, string>
  appliedMemories?: string[]
  steps: PlanStep[]
  createdAt: number
  provider: string
}

export type PlanExecutionEvent = {
  planId: string
  state: ExecutionState
  stepId?: string
  stepStatus?: PlanStepStatus
  message: string
  detail?: string
  screenshot?: string
  finalResult?: string
  error?: string
  timestamp: number
}

export type WorkflowNodeKind = 'input' | 'action' | 'condition' | 'approval' | 'verify'

export type WorkflowVariable = {
  key: string
  label: string
  defaultValue: string
  description?: string
}

export type WorkflowStep = {
  id: string
  kind: WorkflowNodeKind
  title: string
  description: string
  actionKind?:
    | 'click'
    | 'doubleClick'
    | 'type'
    | 'scroll'
    | 'highlight'
    | 'organize'
    | 'navigate'
    | 'open_app'
    | 'browser_tab'
    | 'browser_search'
  targetLabel?: string
  selector?: string
  valueTemplate?: string
  variableKey?: string
  direction?: 'up' | 'down'
  expectedText?: string
  condition?: string
  requiresApproval?: boolean
  position: { x: number; y: number }
}

export type WorkflowDefinition = {
  id: string
  name: string
  description: string
  surface: Surface
  targetUrl?: string
  category: 'research' | 'productivity' | 'development' | 'documents' | 'custom'
  version: number
  author: string
  permissions: string[]
  variables: WorkflowVariable[]
  steps: WorkflowStep[]
  createdAt: number
  updatedAt: number
  runCount: number
  rating?: number
  source: 'recorded' | 'imported' | 'template'
}

export type RecordedEvent = {
  id: string
  timestamp: number
  surface: Surface
  kind: 'click' | 'doubleClick' | 'type' | 'scroll' | 'navigate' | 'open_app' | 'browser_tab' | 'browser_search'
  targetLabel?: string
  selector?: string
  role?: string
  value?: string
  url?: string
  windowTitle?: string
  appName?: string
  site?: string
}

export type WorkflowRunStepStatus =
  | 'pending'
  | 'running'
  | 'approval'
  | 'verified'
  | 'recovered'
  | 'failed'
  | 'stopped'

export type WorkflowRunEvent = {
  runId: string
  workflowId: string
  stepId: string
  stepIndex: number
  totalSteps: number
  status: WorkflowRunStepStatus
  message: string
  detail?: string
  timestamp: number
}

export type MemoryCategory = 'preference' | 'instruction' | 'workflow_tip' | 'context'

export type MemoryItem = {
  id: string
  category: MemoryCategory
  title: string
  content: string
  approved: boolean
  createdAt: number
  updatedAt: number
  source: 'user' | 'agent'
}

export type MemorySettings = {
  localOnly: boolean
  retentionDays: number
  autoSuggest: boolean
}

export type PermissionStatus = 'granted' | 'denied' | 'not-determined' | 'unsupported'

export type SystemPermissions = {
  platform: string
  screenRecording: PermissionStatus
  accessibility: PermissionStatus
  microphone: PermissionStatus
  macHelperBuilt: boolean
  localPythonRuntime: boolean
}

export type BrowserTabInfo = {
  index: number
  title: string
  url: string
  active: boolean
}

export type PageExtraction = {
  title: string
  url: string
  headings: string[]
  links: Array<{ text: string; href: string }>
  tables: string[][][]
  summaryText: string
}

export type HybridEngineKind = 'playwright' | 'mac-ax' | 'python-desktop' | 'folder' | 'vision-only'

export type HybridRouteDecision = {
  engine: HybridEngineKind
  reason: string
  confidence: number
}

export type AgentRole = 'planner' | 'vision' | 'browser' | 'desktop' | 'verification' | 'memory'

export type OrchestratorEvent = {
  runId: string
  agent: AgentRole
  phase:
    | 'starting'
    | 'working'
    | 'retrying'
    | 'replanning'
    | 'approval'
    | 'verified'
    | 'completed'
    | 'failed'
    | 'cancelled'
  message: string
  detail?: string
  attempt?: number
  maxAttempts?: number
  engine?: HybridEngineKind
  timestamp: number
}

export type OrchestratorResult = {
  runId: string
  goal: string
  status: 'completed' | 'failed' | 'cancelled'
  stepsExecuted: number
  retriesUsed: number
  replansUsed: number
  verified: boolean
  summary: string
  agentsUsed: AgentRole[]
  finalObservation?: Observation
}

export type FrontmostAppInfo = {
  appName: string
  bundleId: string
  windowTitle: string
  displayWidth: number
  displayHeight: number
  scaleFactor: number
}

export type DisplayInfo = {
  id: string
  label: string
  width: number
  height: number
  scaleFactor: number
  isPrimary: boolean
}

export type VisionActionKind =
  | 'open_app'
  | 'click'
  | 'double_click'
  | 'type_text'
  | 'press_shortcut'
  | 'scroll'
  | 'browser_tab'
  | 'browser_search'
  | 'wait'
  | 'done'
  | 'ask_user'

export type VisionOperatorAction = {
  action: VisionActionKind
  reason: string
  confidence: number
  requiresApproval?: boolean
  approvalReason?: string
  app?: string
  targetLabel?: string
  x?: number
  y?: number
  text?: string
  pressEnter?: boolean
  keys?: string[]
  direction?: 'up' | 'down'
  amount?: number
  site?: string
  query?: string
  url?: string
  ms?: number
  summary?: string
}

export type VisionOperatorResult = {
  runId: string
  goal: string
  status: 'completed' | 'needs_user' | 'failed' | 'cancelled'
  stepsExecuted: number
  summary: string
  history: Array<{
    step: number
    action: VisionActionKind
    detail: string
    verified: boolean
  }>
}

export type WorkflowScheduleMode = 'interval' | 'daily'

export type WorkflowSchedule = {
  id: string
  workflowId: string
  workflowName: string
  mode: WorkflowScheduleMode
  intervalMinutes?: number
  dailyTime?: string // "HH:MM" 24-hour local time
  variables: Record<string, string>
  enabled: boolean
  nextRunAt: number
  lastRunAt?: number
  lastStatus?: 'completed' | 'failed' | 'paused'
  lastSummary?: string
}

export type ConnectorId =
  | 'github'
  | 'wikipedia'
  | 'local-reports'
  | 'notion'
  | 'slack'
  | 'linear'

export type ConnectorInfo = {
  id: ConnectorId
  name: string
  description: string
  category: 'research' | 'workspace' | 'messaging' | 'dev'
  requiresAuth: boolean
  configured: boolean
  requiresApprovalToWrite: boolean
  actions: Array<{
    name: string
    label: string
    mutating: boolean
    placeholder: string
  }>
}

export type ConnectorActionResult = {
  connectorId: ConnectorId
  action: string
  ok: boolean
  summary: string
  data?: unknown
  timestamp: number
}

export type WorkspaceProfile = {
  signedIn: boolean
  handle: string
  displayName: string
  workspaceId: string
  pairingCode?: string
  cloudEnabled: boolean
  lastUpdatedAt: number
}

export type UpdateCheckResult = {
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  releaseUrl: string
  releaseNotes?: string
  checkedAt: number
  error?: string
}

export type PlatformCapabilities = {
  platform: string
  driverName: string
  nativeControlAvailable: boolean
  verifiedOnHost: boolean
  supportedActions: string[]
  notes: string
}

export type AuditCategory =
  | 'plan'
  | 'vision'
  | 'workflow'
  | 'schedule'
  | 'connector'
  | 'voice'
  | 'safety'
  | 'system'

export type AuditStatus = 'completed' | 'failed' | 'stopped' | 'info'

export type AuditEntry = {
  id: string
  timestamp: number
  category: AuditCategory
  title: string
  summary: string
  status: AuditStatus
  durationMs?: number
  surface?: Surface
}

export type CircuitState = 'closed' | 'open' | 'half-open'

export type ProviderHealth = {
  provider: string
  state: CircuitState
  consecutiveFailures: number
  lastLatencyMs: number | null
  lastSuccessAt?: number
  lastFailureAt?: number
  lastError?: string
}

export type SystemHealthSnapshot = {
  status: 'healthy' | 'degraded'
  uptimeMs: number
  hideFromScreenShare: boolean
  providers: ProviderHealth[]
  subsystems: {
    macHelperBuilt: boolean
    pythonRuntime: boolean
    schedulerRunning: boolean
    convexConfigured: boolean
    geminiConfigured: boolean
    assemblyConfigured: boolean
  }
  auditCount: number
  timestamp: number
}

export type SkillCategory = 'research' | 'vision' | 'desktop' | 'browser' | 'productivity'

export type SkillDefinition = {
  id: string
  name: string
  tagline: string
  category: SkillCategory
  apps: string[]
  promptTemplate: string
  needsInput?: boolean
  inputPlaceholder?: string
  executionMode: 'plan' | 'vision' | 'screen'
}

export type WorkflowVersionSnapshot = {
  workflowId: string
  version: number
  savedAt: number
  note: string
  snapshot: WorkflowDefinition
}

export type PrivacyStatusState =
  | 'privacy_off'
  | 'privacy_enabled'
  | 'clean_share_active'
  | 'permission_required'
  | 'protection_limited'
  | 'sharing_interrupted'

export type PrivacyShortcuts = {
  togglePrivacy: string
  hideAssistant: string
  toggleCleanShare: string
}

export type PrivacySettings = {
  enabled: boolean
  selectedDisplayId: string | null
  suppressNotifications: boolean
  overlayOpacity: number
  shortcuts: PrivacyShortcuts
}

export type ShortcutConflict = {
  key: keyof PrivacyShortcuts
  accelerator: string
  reason: string
}

export type CleanShareStatus = {
  active: boolean
  state: PrivacyStatusState
  displayId: string | null
  displayLabel: string | null
  width: number
  height: number
  scaleFactor: number
  fps: number
  windowTitle: string
  excludedAppCount: number
  excludedWindowCount: number
  filterVerified: boolean
  helperBuilt: boolean
  screenRecordingPermission: PermissionStatus
  captureProtectionSupported: boolean
  captureProtectionNote: string
  error: string | null
  updatedAt: number
}

export type PrivacyStatePayload = {
  settings: PrivacySettings
  status: CleanShareStatus
  shortcutConflicts: ShortcutConflict[]
}

export type SnipMode = 'fast' | 'research'

export type SnipCategory =
  | 'mcq'
  | 'code_error'
  | 'math'
  | 'chart_data'
  | 'ui_help'
  | 'concept'
  | 'general'

export type SnipRect = {
  x: number
  y: number
  width: number
  height: number
}

export type SnipCitation = {
  title: string
  url: string
}

export type SnipCapturePayload = {
  captureId: string
  displayId: string
  displayLabel: string
  bounds: { x: number; y: number; width: number; height: number }
  scaleFactor: number
  imageDataUrl: string
  capturedAt: number
}

export type SnipAnalysisResult = {
  id: string
  category: SnipCategory
  directAnswer: string
  confidence: number
  explanation: string
  keyPoints: string[]
  citations: SnipCitation[]
  codeFix?: string
  extractedText?: string
  suggestedFollowUps: string[]
  model: string
  latencyMs: number
  grounded: boolean
  mode: SnipMode
  question?: string
  croppedImage: string
  capturedAt: number
}

export type SnipCardState = {
  status: 'idle' | 'analyzing' | 'ready' | 'error'
  croppedImage: string | null
  mode: SnipMode
  question?: string
  result: SnipAnalysisResult | null
  error: string | null
  history: Array<{ question: string; result: SnipAnalysisResult }>
}

export type MeetingCopilotMode = 'meeting' | 'study' | 'interview'

export type MeetingTranscriptEntry = {
  id: string
  text: string
  timestamp: number
  isQuestion: boolean
}

export type MeetingActionItem = {
  id: string
  text: string
  owner?: string
  dueHint?: string
  done?: boolean
}

export type MeetingQuickAnswer = {
  id: string
  question: string
  answer: string
  keyPoints: string[]
  model: string
  latencyMs: number
  timestamp: number
}

export type MeetingCopilotSession = {
  sessionId: string
  title: string
  mode: MeetingCopilotMode
  active: boolean
  startedAt: number
  updatedAt: number
  transcript: MeetingTranscriptEntry[]
  keyTakeaways: string[]
  actionItems: MeetingActionItem[]
  quickAnswers: MeetingQuickAnswer[]
  summary: string
}

export type ShadowSessionStatus = 'idle' | 'observing' | 'paused' | 'ready_to_review'

export type ShadowTimelineStep = {
  id: string
  eventId: string
  order: number
  label: string
  detail: string
  actionKind: string
  surface: 'browser' | 'mac'
  selector?: string
  targetLabel?: string
  value?: string
  url?: string
  appName?: string
  site?: string
  variableHint?: string
  requiresApproval: boolean
  included: boolean
  timestamp: number
}

export type ShadowSuggestion = {
  sessionId: string
  suggestedName: string
  summary: string
  promptMessage: string
  surface: 'browser' | 'mac'
  targetUrl?: string
  stepCount: number
  detectedVariables: Array<{ key: string; label: string; sampleValue: string }>
  timeline: ShadowTimelineStep[]
  generatedAt: number
}

export type ShadowSessionState = {
  sessionId: string
  status: ShadowSessionStatus
  startedAt: number | null
  lastActivityAt: number | null
  surface: 'browser' | 'mac'
  targetLabel: string | null
  targetUrl?: string
  rawEventCount: number
  timeline: ShadowTimelineStep[]
  suggestion: ShadowSuggestion | null
}
