import { z } from 'zod'
import type { BackupList, Transfer } from './privateSync'
import type { Update } from './agent'
import type {
  AuditCategory,
  AuditEntry,
  BrowserTabInfo,
  ConnectorActionResult,
  ConnectorId,
  ConnectorInfo,
  DisplayInfo,
  ExecutionPlan,
  FrontmostAppInfo,
  MeetingActionItem,
  MeetingCopilotMode,
  MeetingQuickAnswer,
  MeetingTranscriptEntry,
  MemoryCategory,
  MemoryItem,
  MemorySettings,
  OrchestratorEvent,
  OrchestratorResult,
  PageExtraction,
  PlanExecutionEvent,
  PlatformCapabilities,
  PrivacySettings,
  PrivacyStatePayload,
  RecordedEvent,
  ScreenAnalysis,
  ScreenSource,
  ShadowSessionState,
  ShadowTimelineStep,
  SkillDefinition,
  SnipAnalysisResult,
  SnipCapturePayload,
  SnipCardState,
  SnipMode,
  SnipRect,
  Surface,
  SystemHealthSnapshot,
  SystemPermissions,
  UpdateCheckResult,
  VisionOperatorResult,
  WorkflowDefinition,
  WorkflowRunEvent,
  WorkflowSchedule,
  WorkflowScheduleMode,
  WorkflowVersionSnapshot,
  WorkspaceProfile,
} from './types'

export type Model = 'direct' | 'gemini' | 'ollama'
export type WindowMode = 'dashboard' | 'overlay'

export type Config = {
  provider: Model
  model: string
  shortcut: string
  emergencyShortcut: string
  hasKey: boolean
  hasAssemblyKey: boolean
  voice: boolean
  windowMode: WindowMode
  hideFromScreenShare?: boolean
  privacySettings?: PrivacySettings
  memorySettings: MemorySettings
}

export type Target = {
  surface: Surface
  title: string
  url?: string
}

export type DesktopEvent =
  | { channel: 'agent'; event: Update }
  | { channel: 'workflow'; event: WorkflowRunEvent }
  | { channel: 'plan'; event: PlanExecutionEvent }
  | { channel: 'orchestrator'; event: OrchestratorEvent }
  | { channel: 'teach'; event: RecordedEvent }
  | { channel: 'mode'; mode: WindowMode }
  | { channel: 'emergency'; message: string }
  | { channel: 'voice-trigger' }
  | { channel: 'privacy'; payload: PrivacyStatePayload }
  | { channel: 'snip_state'; payload: SnipCardState }
  | { channel: 'shadow_state'; payload: ShadowSessionState }

export type Request =
  | {kind:'reviewBackup'}
  | {kind:'transferBackup';direction:Transfer;type:'workflow'|'memory';id:string}
  | {
      kind:
        | 'config'
        | 'windows'
        | 'release'
        | 'approve'
        | 'pause'
        | 'resume'
        | 'stop'
        | 'emergencyStop'
        | 'hide'
        | 'quit'
        | 'reveal'
        | 'clearKey'
        | 'permissions'
        | 'screenSources'
        | 'startTeach'
        | 'pauseTeach'
        | 'resumeTeach'
        | 'stopTeach'
        | 'listWorkflows'
        | 'listMarketplace'
        | 'listMemories'
        | 'sampleFolder'
    }
  | {
      kind: 'setup'
      provider: Model
      model: string
      shortcut: string
      emergencyShortcut?: string
      key?: string
      assemblyKey?: string
      memorySettings?: MemorySettings
    }
  | { kind: 'connect'; surface: Surface; id: string }
  | { kind: 'run'; goal: string; images: boolean }
  | { kind: 'transcribe'; audio: ArrayBuffer }
  | { kind: 'setWindowMode'; mode: WindowMode }
  | { kind: 'captureScreen'; sourceId: string; question?: string; useModel?: boolean }
  | { kind: 'analyzeMyScreen'; sourceId?: string; question?: string; frame?: {sourceName: string; image: string} }
  | { kind: 'planTask'; goal: string; includeScreen?: boolean }
  | { kind: 'executePlan'; plan: ExecutionPlan }
  | { kind: 'orchestrateGoal'; goal: string; images?: boolean; maxSteps?: number; maxRetries?: number }
  | { kind: 'browserTabs' }
  | { kind: 'switchBrowserTab'; index: number }
  | { kind: 'extractBrowserPage' }
  | { kind: 'navigateBrowser'; url: string }
  | { kind: 'recordDesktopEvent'; event: RecordedEvent }
  | { kind: 'syncReview' }
  | {
      kind: 'syncTransfer'
      direction: 'backup' | 'restore' | 'delete'
      itemType: 'workflow' | 'memory'
      id: string
    }
  | { kind: 'publishMarketplace'; workflowId: string; author?: string }
  | { kind: 'rateMarketplace'; slug: string; rating: number }
  | { kind: 'importMarketplace'; slug: string; workflow: WorkflowDefinition }
  | { kind: 'runtimeStatus' }
  | {
      kind: 'compileWorkflow'
      name: string
      description?: string
      events: RecordedEvent[]
      surface?: Surface
      targetUrl?: string
    }
  | { kind: 'saveWorkflow'; workflow: WorkflowDefinition }
  | { kind: 'deleteWorkflow'; id: string }
  | { kind: 'importWorkflow'; json: string }
  | { kind: 'exportWorkflow'; id: string }
  | {
      kind: 'replayWorkflow'
      workflowId?: string
      workflow?: WorkflowDefinition
      variables: Record<string, string>
      images?: boolean
    }
  | {
      kind: 'saveMemory'
      id?: string
      category: MemoryCategory
      title: string
      content: string
      approved: boolean
      source?: 'user' | 'agent'
    }
  | { kind: 'deleteMemory'; id: string }
  | { kind: 'frontmostApp' }
  | { kind: 'displays' }
  | {
      kind: 'runVisionOperator'
      goal: string
      maxSteps?: number
      autoApproveSafe?: boolean
      displayId?: string
    }
  | { kind: 'listSchedules' }
  | {
      kind: 'saveSchedule'
      id?: string
      workflowId: string
      workflowName: string
      mode: WorkflowScheduleMode
      intervalMinutes?: number
      dailyTime?: string
      variables: Record<string, string>
      enabled: boolean
    }
  | { kind: 'toggleSchedule'; id: string; enabled: boolean }
  | { kind: 'deleteSchedule'; id: string }
  | {
      kind: 'spotlight'
      x: number
      y: number
      width?: number
      height?: number
      label: string
      tone?: 'guide' | 'act' | 'answer'
      durationMs?: number
    }
  | { kind: 'hideSpotlight' }
  | { kind: 'listConnectors' }
  | { kind: 'configureConnector'; id: ConnectorId; token?: string; webhookUrl?: string; clear?: boolean }
  | {
      kind: 'runConnector'
      id: ConnectorId
      action: string
      params: Record<string, string>
      approved?: boolean
    }
  | { kind: 'workspaceProfile' }
  | { kind: 'signInWorkspace'; handle: string; passphrase: string; displayName?: string }
  | { kind: 'signOutWorkspace' }
  | { kind: 'checkUpdates' }
  | { kind: 'platformCapabilities' }
  | { kind: 'setScreenSharePrivacy'; hidden: boolean }
  | { kind: 'listAuditLog'; limit?: number; category?: AuditCategory }
  | { kind: 'clearAuditLog' }
  | { kind: 'exportAuditLog' }
  | { kind: 'systemHealth' }
  | { kind: 'listSkills'; appName?: string }
  | { kind: 'generateWorkflow'; prompt: string; name?: string }
  | { kind: 'listWorkflowVersions'; workflowId: string }
  | { kind: 'restoreWorkflowVersion'; workflowId: string; version: number }
  | { kind: 'getPrivacyState' }
  | {
      kind: 'updatePrivacySettings'
      settings: Partial<Omit<PrivacySettings, 'shortcuts'>> & {
        shortcuts?: Partial<PrivacySettings['shortcuts']>
      }
    }
  | { kind: 'startCleanShare'; displayId?: string }
  | { kind: 'stopCleanShare' }
  | { kind: 'cleanSharePreviewSnapshot' }
  | { kind: 'hideAssistantInstant' }
  | { kind: 'openScreenRecordingSettings' }
  | { kind: 'listOllamaModels' }
  | { kind: 'startRegionSnip'; mode?: SnipMode; question?: string }
  | { kind: 'getPendingSnipCapture' }
  | {
      kind: 'submitRegionSnip'
      captureId: string
      rect: SnipRect
      croppedImage: string
      mode?: SnipMode
      question?: string
    }
  | { kind: 'cancelRegionSnip' }
  | { kind: 'analyzeSnipRegion'; croppedImage: string; mode?: SnipMode; question?: string }
  | {
      kind: 'followUpSnip'
      croppedImage: string
      question: string
      previousAnswer?: string
      mode?: SnipMode
    }
  | { kind: 'getSnipCardState' }
  | { kind: 'closeSnipCard' }
  | { kind: 'copySnipText'; text: string }
  | { kind: 'saveSnipToNotes'; title: string; body: string }
  | {
      kind: 'summarizeMeetingTranscript'
      title: string
      mode: MeetingCopilotMode
      transcript: Array<{ text: string; timestamp: number }>
      existingTakeaways?: string[]
      existingActions?: string[]
    }
  | {
      kind: 'answerMeetingQuestion'
      question: string
      mode: MeetingCopilotMode
      recentTranscript: string[]
    }
  | {
      kind: 'exportMeetingNotes'
      format: 'notes' | 'markdown'
      title: string
      mode: MeetingCopilotMode
      summary: string
      keyTakeaways: string[]
      actionItems: MeetingActionItem[]
      quickAnswers: MeetingQuickAnswer[]
      transcript: MeetingTranscriptEntry[]
    }
  | { kind: 'startShadowMode'; surface?: 'browser' | 'mac'; targetLabel?: string }
  | { kind: 'pauseShadowMode' }
  | { kind: 'resumeShadowMode' }
  | { kind: 'finishShadowMode' }
  | { kind: 'discardShadowMode' }
  | { kind: 'getShadowState' }
  | { kind: 'recordShadowDemoEvent'; event: RecordedEvent }
  | {
      kind: 'saveShadowWorkflow'
      name: string
      description?: string
      timeline: ShadowTimelineStep[]
      surface?: 'browser' | 'mac'
      targetUrl?: string
    }

export type ResponseMap = {
  reviewBackup:BackupList
  transferBackup:string
  config: Config
  windows: Array<{ id: string; title: string }>
  permissions: SystemPermissions
  screenSources: ScreenSource[]
  captureScreen: ScreenAnalysis
  analyzeMyScreen: ScreenAnalysis
  planTask: ExecutionPlan
  executePlan: { planId: string; completed: boolean; finalResult: string }
  orchestrateGoal: OrchestratorResult
  browserTabs: BrowserTabInfo[]
  switchBrowserTab: BrowserTabInfo
  extractBrowserPage: PageExtraction
  navigateBrowser: Target
  runtimeStatus: { running: boolean; port: number | null; pyautoguiAvailable: boolean; dryRun: boolean }
  listWorkflows: WorkflowDefinition[]
  listMarketplace: WorkflowDefinition[]
  listMemories: MemoryItem[]
  compileWorkflow: WorkflowDefinition
  saveWorkflow: WorkflowDefinition
  importWorkflow: WorkflowDefinition
  exportWorkflow: string
  saveMemory: MemoryItem
  syncReview: {
    destination: string
    local: Array<
      | { type: 'workflow'; value: WorkflowDefinition }
      | { type: 'memory'; value: MemoryItem }
    >
    remote: Array<
      | { type: 'workflow'; value: WorkflowDefinition }
      | { type: 'memory'; value: MemoryItem }
    >
  }
  syncTransfer: { message: string }
  publishMarketplace: { slug: string; name: string; version: number }
  rateMarketplace: { slug: string; averageRating: number; ratingCount: number }
  importMarketplace: WorkflowDefinition
  connect: Target
  transcribe: { text: string }
  sampleFolder: { path: string }
  frontmostApp: FrontmostAppInfo
  displays: DisplayInfo[]
  runVisionOperator: VisionOperatorResult
  listSchedules: WorkflowSchedule[]
  saveSchedule: WorkflowSchedule
  toggleSchedule: WorkflowSchedule
  deleteSchedule: { ok: true }
  listConnectors: ConnectorInfo[]
  configureConnector: ConnectorInfo
  runConnector: ConnectorActionResult
  workspaceProfile: WorkspaceProfile
  signInWorkspace: WorkspaceProfile
  signOutWorkspace: WorkspaceProfile
  checkUpdates: UpdateCheckResult
  platformCapabilities: PlatformCapabilities
  setScreenSharePrivacy: { hidden: boolean; note: string }
  listAuditLog: AuditEntry[]
  clearAuditLog: { ok: true }
  exportAuditLog: { json: string; count: number }
  systemHealth: SystemHealthSnapshot
  listSkills: SkillDefinition[]
  generateWorkflow: WorkflowDefinition
  listWorkflowVersions: WorkflowVersionSnapshot[]
  restoreWorkflowVersion: WorkflowDefinition
  getPrivacyState: PrivacyStatePayload
  updatePrivacySettings: PrivacyStatePayload
  startCleanShare: PrivacyStatePayload
  stopCleanShare: PrivacyStatePayload
  cleanSharePreviewSnapshot: { image: string | null; capturedAt: number; note?: string }
  hideAssistantInstant: { hidden: boolean }
  openScreenRecordingSettings: { opened: boolean }
  listOllamaModels: {
    reachable: boolean
    baseUrl: string
    models: Array<{ name: string; sizeMb: number; visionCapable: boolean }>
    error?: string
  }
  startRegionSnip: { ok: boolean; captureId?: string; error?: string }
  getPendingSnipCapture: SnipCapturePayload | null
  submitRegionSnip: SnipCardState
  cancelRegionSnip: { ok: boolean }
  analyzeSnipRegion: SnipAnalysisResult
  followUpSnip: SnipAnalysisResult
  getSnipCardState: SnipCardState
  closeSnipCard: { ok: boolean }
  copySnipText: { ok: boolean }
  saveSnipToNotes: { ok: boolean; message?: string }
  summarizeMeetingTranscript: {
    summary: string
    keyTakeaways: string[]
    actionItems: MeetingActionItem[]
    model: string
    latencyMs: number
  }
  answerMeetingQuestion: MeetingQuickAnswer
  exportMeetingNotes: {
    exported: boolean
    format: 'notes' | 'markdown'
    message: string
    filePath?: string
    markdown: string
  }
  startShadowMode: ShadowSessionState
  pauseShadowMode: ShadowSessionState
  resumeShadowMode: ShadowSessionState
  finishShadowMode: ShadowSessionState
  discardShadowMode: ShadowSessionState
  getShadowState: ShadowSessionState
  recordShadowDemoEvent: ShadowSessionState
  saveShadowWorkflow: WorkflowDefinition
}

export const SNIP_IMAGE_DATA_URL_MAX_LENGTH = 4_000_000

export const SNIP_IMAGE_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/

export const snipModeSchema = z.enum(['fast', 'research'])

export const snipRectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(0),
  height: z.number().finite().min(0),
})

export const snipImageDataUrlSchema = z
  .string()
  .min(24)
  .max(SNIP_IMAGE_DATA_URL_MAX_LENGTH)
  .regex(SNIP_IMAGE_DATA_URL_REGEX, 'Expected a base64 PNG, JPEG, or WebP data URL')

export const snipRequestSchemas = [
  z.object({
    kind: z.literal('startRegionSnip'),
    mode: snipModeSchema.optional(),
    question: z.string().trim().max(1000).optional(),
  }),
  z.object({
    kind: z.literal('getPendingSnipCapture'),
  }),
  z.object({
    kind: z.literal('submitRegionSnip'),
    captureId: z.string().trim().min(1).max(128),
    rect: snipRectSchema,
    croppedImage: snipImageDataUrlSchema,
    mode: snipModeSchema.optional(),
    question: z.string().trim().max(1000).optional(),
  }),
  z.object({
    kind: z.literal('cancelRegionSnip'),
  }),
  z.object({
    kind: z.literal('analyzeSnipRegion'),
    croppedImage: snipImageDataUrlSchema,
    mode: snipModeSchema.optional(),
    question: z.string().trim().max(1000).optional(),
  }),
  z.object({
    kind: z.literal('followUpSnip'),
    croppedImage: snipImageDataUrlSchema,
    question: z.string().trim().min(1).max(1000),
    previousAnswer: z.string().max(4000).optional(),
    mode: snipModeSchema.optional(),
  }),
  z.object({
    kind: z.literal('getSnipCardState'),
  }),
  z.object({
    kind: z.literal('closeSnipCard'),
  }),
  z.object({
    kind: z.literal('copySnipText'),
    text: z.string().min(1).max(20000),
  }),
  z.object({
    kind: z.literal('saveSnipToNotes'),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(20000),
  }),
] as const

export const snipRequestSchema = z.discriminatedUnion('kind', snipRequestSchemas)

export const meetingCopilotModeSchema = z.enum(['meeting', 'study', 'interview'])

export const meetingTranscriptItemSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  timestamp: z.number().finite().nonnegative(),
})

export const meetingTranscriptEntrySchema = z.object({
  id: z.string().trim().min(1).max(128),
  text: z.string().trim().min(1).max(4000),
  timestamp: z.number().finite().nonnegative(),
  isQuestion: z.boolean(),
})

export const meetingActionItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  text: z.string().trim().min(1).max(1000),
  owner: z.string().trim().min(1).max(120).optional(),
  dueHint: z.string().trim().min(1).max(120).optional(),
  done: z.boolean().optional(),
})

export const meetingQuickAnswerSchema = z.object({
  id: z.string().trim().min(1).max(128),
  question: z.string().trim().min(1).max(2000),
  answer: z.string().trim().min(1).max(8000),
  keyPoints: z.array(z.string().trim().min(1).max(500)).max(8),
  model: z.string().trim().min(1).max(120),
  latencyMs: z.number().finite().nonnegative(),
  timestamp: z.number().finite().nonnegative(),
})

export const meetingRequestSchemas = [
  z.object({
    kind: z.literal('summarizeMeetingTranscript'),
    title: z.string().trim().min(1).max(200),
    mode: meetingCopilotModeSchema,
    transcript: z.array(meetingTranscriptItemSchema).max(500),
    existingTakeaways: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    existingActions: z.array(z.string().trim().min(1).max(500)).max(40).optional(),
  }),
  z.object({
    kind: z.literal('answerMeetingQuestion'),
    question: z.string().trim().min(1).max(2000),
    mode: meetingCopilotModeSchema,
    recentTranscript: z.array(z.string().trim().min(1).max(4000)).max(50),
  }),
  z.object({
    kind: z.literal('exportMeetingNotes'),
    format: z.enum(['notes', 'markdown']),
    title: z.string().trim().min(1).max(200),
    mode: meetingCopilotModeSchema,
    summary: z.string().max(10000),
    keyTakeaways: z.array(z.string().trim().min(1).max(500)).max(30),
    actionItems: z.array(meetingActionItemSchema).max(100),
    quickAnswers: z.array(meetingQuickAnswerSchema).max(50),
    transcript: z.array(meetingTranscriptEntrySchema).max(2000),
  }),
] as const

export const meetingRequestSchema = z.discriminatedUnion('kind', meetingRequestSchemas)

export const shadowSurfaceSchema = z.enum(['browser', 'mac'])

export const shadowRecordedEventSchema = z.object({
  id: z.string().trim().min(1).max(128),
  timestamp: z.number().finite().nonnegative(),
  surface: z.enum(['browser', 'mac', 'folder']),
  kind: z.enum([
    'click',
    'doubleClick',
    'type',
    'scroll',
    'navigate',
    'open_app',
    'browser_tab',
    'browser_search',
  ]),
  targetLabel: z.string().max(300).optional(),
  selector: z.string().max(300).optional(),
  role: z.string().max(120).optional(),
  value: z.string().max(2000).optional(),
  url: z.string().max(1000).optional(),
  windowTitle: z.string().max(300).optional(),
  appName: z.string().max(200).optional(),
  site: z.string().max(200).optional(),
})

export const shadowTimelineStepSchema = z.object({
  id: z.string().trim().min(1).max(128),
  eventId: z.string().trim().min(1).max(128),
  order: z.number().int().min(0).max(500),
  label: z.string().trim().min(1).max(200),
  detail: z.string().max(1000),
  actionKind: z.enum([
    'click',
    'doubleClick',
    'type',
    'scroll',
    'navigate',
    'open_app',
    'browser_tab',
    'browser_search',
  ]),
  surface: shadowSurfaceSchema,
  selector: z.string().max(300).optional(),
  targetLabel: z.string().max(300).optional(),
  value: z.string().max(2000).optional(),
  url: z.string().max(1000).optional(),
  appName: z.string().max(200).optional(),
  site: z.string().max(200).optional(),
  variableHint: z.string().max(64).optional(),
  requiresApproval: z.boolean(),
  included: z.boolean(),
  timestamp: z.number().finite().nonnegative(),
})

export const shadowRequestSchemas = [
  z.object({
    kind: z.literal('startShadowMode'),
    surface: shadowSurfaceSchema.optional(),
    targetLabel: z.string().trim().min(1).max(200).optional(),
  }),
  z.object({
    kind: z.literal('pauseShadowMode'),
  }),
  z.object({
    kind: z.literal('resumeShadowMode'),
  }),
  z.object({
    kind: z.literal('finishShadowMode'),
  }),
  z.object({
    kind: z.literal('discardShadowMode'),
  }),
  z.object({
    kind: z.literal('getShadowState'),
  }),
  z.object({
    kind: z.literal('recordShadowDemoEvent'),
    event: shadowRecordedEventSchema,
  }),
  z.object({
    kind: z.literal('saveShadowWorkflow'),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).optional(),
    timeline: z.array(shadowTimelineStepSchema).min(1).max(100),
    surface: shadowSurfaceSchema.optional(),
    targetUrl: z
      .string()
      .max(500)
      .refine(
        (val) => val === '' || /^https?:\/\//i.test(val),
        'targetUrl must be empty or an http(s) URL',
      )
      .optional(),
  }),
] as const

export const shadowRequestSchema = z.discriminatedUnion('kind', shadowRequestSchemas)

export interface Bridge {
  call: (req: Request) => Promise<unknown>
  subscribe: (fn: (evt: Update) => void) => () => void
  subscribeEvents?: (fn: (evt: DesktopEvent) => void) => () => void
}
