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
  SkillDefinition,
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
}

export interface Bridge {
  call: (req: Request) => Promise<unknown>
  subscribe: (fn: (evt: Update) => void) => () => void
  subscribeEvents?: (fn: (evt: DesktopEvent) => void) => () => void
}
