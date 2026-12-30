import { actOnControl } from './core/targetAction'
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  Menu,
  globalShortcut,
  ipcMain,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  shell,
  systemPreferences,
  Tray,
} from 'electron'
import { randomBytes } from 'node:crypto'
import { NeuraConvexBridge } from './core/convexClient'
import { backupEndpoint } from './core/privateSync'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { selectCaptureSource } from './core/displayMedia'
import { direct, type Update } from './core/agent'
import { AuditLogStore } from './core/auditLog'
import { ConnectorRegistry } from './core/connectors'
import { DesktopTeachWatcher, type BrowserUrlInfo } from './core/desktopTeachWatcher'
import { openFolder, sampleFolder } from './core/folder'
import {
  meetingRequestSchemas,
  shadowRequestSchemas,
  snipRequestSchemas,
  type Config,
  type DesktopEvent,
  type Model,
  type Request,
  type Target,
  type WindowMode,
} from './core/ipc'
import {
  answerMeetingQuestionWithAI,
  formatMeetingMarkdown,
  sanitizeMeetingFilename,
  scrubTranscriptSecrets,
  summarizeMeetingWithAI,
} from './core/meetingCopilot'
import { LocalRuntimeClient } from './core/localRuntimeClient'
import {
  SUPPORTED_SEARCH_SITES,
  buildSafeSearchUrl,
  validateMacBrowser,
} from './core/macBrowserSearch'
import { MemoryStore } from './core/memoryStore'
import { discoverLocalOllamaModels } from './core/ollamaDiscovery'
import { runMultiAgentTask } from './core/orchestrator'
import { getPlatformCapabilities } from './core/platformDriver'
import {
  CLEAN_SHARE_WINDOW_TITLE,
  DEFAULT_PRIVACY_SETTINGS,
  DEFAULT_PRIVACY_SHORTCUTS,
  clampOverlayOpacity,
  computePrivacyStatusState,
  detectPrivacyShortcutConflicts,
  isValidAccelerator,
  mergePrivacySettings,
} from './core/privacyMode'
import { createSentryReporter, type TelemetryReporter } from './core/telemetry'
import { APPROVED_APPS, generateExecutionPlan } from './core/planner'
import { gemini, ollama } from './core/provider'
import { HealthMonitor } from './core/resilience'
import { analyzeSnipImage, isValidSnipRect } from './core/regionSnip'
import { WorkflowScheduler } from './core/scheduler'
import { analyzeScreen } from './core/screenAnalyzer'
import { Session } from './core/session'
import {
  SHADOW_IDLE_PROMPT_MS,
  ShadowSessionManager,
  compileShadowTimelineToWorkflow,
} from './core/shadowMode'
import { suggestSkillsForApp } from './core/skills'
import {
  buildSpotlightHtml,
  computeSpotlightWindowBounds,
  normalizeSpotlightDuration,
  type SpotlightRequest,
} from './core/spotlight'
import { checkForNeuraUpdate } from './core/updater'
import { runVisionOperatorLoop, scaleNormalizedCoords } from './core/visionOperator'
import { verifyObservedText, verifyAppWindow } from './core/postconditions'
import {
  createGuestWorkspaceProfile,
  deriveWorkspaceCredentials,
  validateWorkspaceHandle,
} from './core/workspaceAuth'
import type {
  CleanShareStatus,
  ConnectorId,
  Context,
  DisplayInfo,
  Driver,
  ExecutionPlan,
  ExecutionState,
  FrontmostAppInfo,
  MemorySettings,
  Observation,
  OrchestratorEvent,
  OrchestratorResult,
  PermissionStatus,
  PlanExecutionEvent,
  PlanStep,
  PlanStepStatus,
  PrivacySettings,
  PrivacyStatePayload,
  RecordedEvent,
  ScreenAnalysis,
  ScreenSource,
  ShadowSessionState,
  ShortcutConflict,
  SnipAnalysisResult,
  SnipCapturePayload,
  SnipCardState,
  SnipMode,
  SnipRect,
  Surface,
  SystemPermissions,
  VisionOperatorAction,
  VisionOperatorResult,
  WorkflowDefinition,
  WorkflowRunEvent,
  WorkflowSchedule,
  WorkflowStep,
  WorkspaceProfile,
} from './core/types'
import { readEnvValue, transcribeViaConvex, transcribeWithGeminiAudio } from './core/voiceRouter'
import {
  CURATED_WORKFLOWS,
  WorkflowStore,
  compileRecordedEvents,
  parseImportedWorkflow,
  replayWorkflow,
} from './core/workflowEngine'
import { enrichCompiledWorkflow, generateWorkflowFromPrompt } from './core/workflowGenerator'
import { WorkflowVersionStore } from './core/workflowVersions'
import { openBrowser, type BrowserDriver } from './browser/index'
import {
  CleanShareProcess,
  isCleanShareHelperBuilt,
  type CleanShareHelperEvent,
} from './mac/cleanShare'
import {
  checkMacPermissions,
  getFrontmostApp,
  isMacHelperBuilt,
  listWindows,
  openWindow,
  performDesktopClick,
  performDesktopScroll,
  performDesktopShortcut,
  performDesktopType,
} from './mac/index'
import { transcribeClip } from '../server/assemblyai'
import { isVoiceClip } from '../src/wav'

type StoredConfig = {
  provider: Model
  model: string
  shortcut: string
  emergencyShortcut: string
  windowMode: WindowMode
  hideFromScreenShare: boolean
  privacySettings: PrivacySettings
  memorySettings: MemorySettings
  encryptedGeminiKey?: string
  encryptedBackupToken?: string
  encryptedSyncSessionToken?: string
  syncSessionToken?: string
  encryptedAssemblyKey?: string
  encryptedConnectorSecrets?: Record<string, string>
  workspaceProfile?: WorkspaceProfile
}

const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+Space'
const DEFAULT_EMERGENCY_SHORTCUT = 'CommandOrControl+Shift+Escape'
const DEFAULT_SNIP_SHORTCUT = 'CommandOrControl+Shift+A'
const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  localOnly: true,
  retentionDays: 90,
  autoSuggest: true,
}

const DEFAULT_CONFIG: StoredConfig = {
  provider: 'direct',
  model: 'gemini-3.5-flash-lite',
  shortcut: DEFAULT_SHORTCUT,
  emergencyShortcut: DEFAULT_EMERGENCY_SHORTCUT,
  windowMode: 'dashboard',
  hideFromScreenShare: false,
  privacySettings: {
    ...DEFAULT_PRIVACY_SETTINGS,
    shortcuts: { ...DEFAULT_PRIVACY_SHORTCUTS },
  },
  memorySettings: { ...DEFAULT_MEMORY_SETTINGS },
}

const workspaceProfileSchema = z.object({
  signedIn: z.boolean(),
  handle: z.string().min(1).max(64),
  displayName: z.string().min(1).max(80),
  workspaceId: z.string().min(1).max(64),
  pairingCode: z.string().max(32).optional(),
  cloudEnabled: z.boolean(),
  lastUpdatedAt: z.number(),
})

const privacyShortcutsSchema = z.object({
  togglePrivacy: z.string().max(64).default(DEFAULT_PRIVACY_SHORTCUTS.togglePrivacy),
  hideAssistant: z.string().max(64).default(DEFAULT_PRIVACY_SHORTCUTS.hideAssistant),
  toggleCleanShare: z.string().max(64).default(DEFAULT_PRIVACY_SHORTCUTS.toggleCleanShare),
})

const privacySettingsSchema = z.object({
  enabled: z.boolean().default(DEFAULT_PRIVACY_SETTINGS.enabled),
  selectedDisplayId: z.string().max(128).nullable().default(DEFAULT_PRIVACY_SETTINGS.selectedDisplayId),
  suppressNotifications: z.boolean().default(DEFAULT_PRIVACY_SETTINGS.suppressNotifications),
  overlayOpacity: z.number().finite().default(DEFAULT_PRIVACY_SETTINGS.overlayOpacity),
  shortcuts: privacyShortcutsSchema.default({ ...DEFAULT_PRIVACY_SHORTCUTS }),
})

const storedConfigSchema = z.object({
  provider: z.enum(['direct', 'gemini', 'ollama']).default('direct'),
  model: z.string().max(160).default('gemini-3.5-flash-lite'),
  shortcut: z.string().min(1).max(80).default(DEFAULT_SHORTCUT),
  emergencyShortcut: z.string().min(1).max(80).default(DEFAULT_EMERGENCY_SHORTCUT),
  windowMode: z.enum(['dashboard', 'overlay']).default('dashboard'),
  hideFromScreenShare: z.boolean().default(false),
  privacySettings: privacySettingsSchema.optional(),
  memorySettings: z
    .object({
      localOnly: z.boolean().default(true),
      retentionDays: z.number().int().min(1).max(3650).default(90),
      autoSuggest: z.boolean().default(true),
    })
    .default(DEFAULT_MEMORY_SETTINGS),
  encryptedGeminiKey: z.string().optional(),
  encryptedAssemblyKey: z.string().optional(),
  encryptedBackupToken: z.string().optional(),
  encryptedSyncSessionToken: z.string().optional(),
  syncSessionToken: z.string().optional(),
  encryptedConnectorSecrets: z.record(z.string(), z.string()).optional(),
  workspaceProfile: workspaceProfileSchema.optional(),
})

let storedConfig: StoredConfig = { ...DEFAULT_CONFIG }
// In-memory secret fallback used ONLY if OS keychain encryption is unavailable; never persisted in plaintext.
let ephemeralGeminiKey = ''
let ephemeralAssemblyKey = ''

function configPath(): string {
  return join(app.getPath('userData'), 'neura-config.json')
}

function encryptSecret(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (!safeStorage.isEncryptionAvailable()) return undefined
  return safeStorage.encryptString(trimmed).toString('base64')
}

function decryptSecret(encoded: string | undefined): string {
  if (!encoded || !safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64')).trim()
  } catch {
    return ''
  }
}

function resolveWorkspaceRoot(): string {
  if (app.isPackaged) return process.resourcesPath
  const candidates = [process.cwd(), join(__dirname, '..')]
  try {
    candidates.push(app.getAppPath())
  } catch {
    // app path may not be ready before app initialization
  }
  for (const dir of candidates) {
    if (existsSync(join(dir, 'runtime', 'local_engine.py')) || existsSync(join(dir, '.env.local'))) {
      return dir
    }
  }
  return process.cwd()
}

function readWorkspaceEnv(key: string): string {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess

  const envPaths = new Set<string>([
    join(process.cwd(), '.env.local'),
    join(__dirname, '..', '.env.local'),
  ])
  try {
    envPaths.add(join(app.getAppPath(), '.env.local'))
  } catch {
    // ignore before app is ready
  }

  for (const envPath of envPaths) {
    const val = readEnvValue(envPath, key)
    if (val) return val
  }
  return ''
}

function getGeminiKey(): string {
  return (
    decryptSecret(storedConfig.encryptedGeminiKey) ||
    ephemeralGeminiKey ||
    process.env.GEMINI_API_KEY?.trim() ||
    readEnvValue(join(process.cwd(), '.env.local'), 'GEMINI_API_KEY') ||
    readWorkspaceEnv('GEMINI_API_KEY')
  )
}

function resolveEffectiveAiConfig(useModel?: boolean): {
  provider: Model
  model: string
  apiKey?: string
} {
  if (useModel === false) {
    return { provider: 'direct', model: storedConfig.model }
  }
  const geminiKey = getGeminiKey()
  const provider: Model =
    storedConfig.provider === 'direct' && geminiKey ? 'gemini' : storedConfig.provider
  const model =
    provider === 'gemini'
      ? storedConfig.model?.trim() || 'gemini-3.5-flash-lite'
      : storedConfig.model
  return {
    provider,
    model,
    apiKey: provider === 'gemini' ? geminiKey : undefined,
  }
}

function getAssemblyKey(): string {
  return (
    decryptSecret(storedConfig.encryptedAssemblyKey) ||
    ephemeralAssemblyKey ||
    readWorkspaceEnv('ASSEMBLYAI_API_KEY')
  )
}

function getConvexUrl(): string {
  return readWorkspaceEnv('VITE_CONVEX_URL')
}

async function loadConfig(): Promise<void> {
  try {
    const raw = await readFile(configPath(), 'utf8')
    const parsed = storedConfigSchema.safeParse(JSON.parse(raw))
    if (parsed.success) {
      const migratedPrivacy =
        parsed.data.privacySettings !== undefined
          ? mergePrivacySettings(DEFAULT_PRIVACY_SETTINGS, parsed.data.privacySettings)
          : mergePrivacySettings(DEFAULT_PRIVACY_SETTINGS, {
              enabled: Boolean(parsed.data.hideFromScreenShare),
            })
      storedConfig = {
        ...parsed.data,
        hideFromScreenShare: migratedPrivacy.enabled,
        privacySettings: migratedPrivacy,
      }
    }
  } catch {
    storedConfig = {
      ...DEFAULT_CONFIG,
      memorySettings: { ...DEFAULT_MEMORY_SETTINGS },
      privacySettings: mergePrivacySettings(DEFAULT_PRIVACY_SETTINGS),
    }
  }
}

async function persistConfig(): Promise<void> {
  const file = configPath()
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(storedConfig, null, 2), { encoding: 'utf8', mode: 0o600 })
}

function toPublicConfig(): Config {
  const hasKey = Boolean(getGeminiKey())
  const hasAssemblyKey = Boolean(getAssemblyKey())
  const hasConvexVoice = Boolean(getConvexUrl())
  return {
    provider: storedConfig.provider,
    model: storedConfig.model,
    shortcut: storedConfig.shortcut,
    emergencyShortcut: storedConfig.emergencyShortcut,
    hasKey,
    hasAssemblyKey,
    voice: hasAssemblyKey || hasConvexVoice,
    windowMode: storedConfig.windowMode,
    hideFromScreenShare: Boolean(storedConfig.privacySettings.enabled),
    privacySettings: storedConfig.privacySettings,
    memorySettings: storedConfig.memorySettings,
  }
}

const surfaceSchema = z.enum(['browser', 'mac', 'folder'])
const modelSchema = z.enum(['direct', 'gemini', 'ollama'])
const windowModeSchema = z.enum(['dashboard', 'overlay'])
const memoryCategorySchema = z.enum(['preference', 'instruction', 'workflow_tip', 'context'])
const auditCategorySchema = z.enum([
  'plan',
  'vision',
  'workflow',
  'schedule',
  'connector',
  'voice',
  'safety',
  'system',
])
const connectorIdSchema = z.enum([
  'github',
  'wikipedia',
  'local-reports',
  'notion',
  'slack',
  'linear',
])

const memorySettingsSchema = z.object({
  localOnly: z.boolean(),
  retentionDays: z.number().int().min(1).max(3650),
  autoSuggest: z.boolean(),
})

const recordedEventSchema = z.object({
  id: z.string().min(1).max(128),
  timestamp: z.number(),
  surface: surfaceSchema,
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
  targetLabel: z.string().max(400).optional(),
  selector: z.string().max(500).optional(),
  role: z.string().max(80).optional(),
  value: z.string().max(2000).optional(),
  url: z.string().max(2048).optional(),
  windowTitle: z.string().max(400).optional(),
  appName: z.string().max(120).optional(),
  site: z.string().max(80).optional(),
})

const workflowVariableSchema = z.object({
  key: z.string().min(1).max(100),
  label: z.string().min(1).max(200),
  defaultValue: z.string().max(2000),
  description: z.string().max(500).optional(),
})

const workflowStepSchema = z.object({
  id: z.string().min(1).max(128),
  kind: z.enum(['input', 'action', 'condition', 'approval', 'verify']),
  title: z.string().min(1).max(300),
  description: z.string().max(1000),
  actionKind: z
    .enum([
      'click',
      'doubleClick',
      'type',
      'scroll',
      'highlight',
      'organize',
      'navigate',
      'open_app',
      'browser_tab',
      'browser_search',
    ])
    .optional(),
  targetLabel: z.string().max(400).optional(),
  selector: z.string().max(500).optional(),
  valueTemplate: z.string().max(2000).optional(),
  variableKey: z.string().max(100).optional(),
  direction: z.enum(['up', 'down']).optional(),
  expectedText: z.string().max(1000).optional(),
  condition: z.string().max(500).optional(),
  requiresApproval: z.boolean().optional(),
  position: z.object({ x: z.number(), y: z.number() }),
})

const workflowDefinitionSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(200),
  description: z.string().max(2000),
  surface: surfaceSchema,
  targetUrl: z.string().max(2048).optional(),
  category: z.enum(['research', 'productivity', 'development', 'documents', 'custom']),
  version: z.number().int().min(1),
  author: z.string().min(1).max(120),
  permissions: z.array(z.string().max(100)).max(30),
  variables: z.array(workflowVariableSchema).max(50),
  steps: z.array(workflowStepSchema).max(200),
  createdAt: z.number(),
  updatedAt: z.number(),
  runCount: z.number().int().min(0),
  rating: z.number().min(0).max(5).optional(),
  source: z.enum(['recorded', 'imported', 'template']),
})

const planParamValueSchema = z.union([
  z.string().max(4000),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(120)).max(12),
])

const planStepSchema = z.object({
  id: z.string().min(1).max(128),
  index: z.number().int().min(0),
  title: z.string().min(1).max(400),
  detail: z.string().max(4000),
  tool: z.enum([
    'screen_capture',
    'screen_analyze',
    'open_app',
    'type_text',
    'press_shortcut',
    'click',
    'scroll',
    'browser_action',
    'browser_tab',
    'browser_search',
    'folder_organize',
    'workflow_replay',
    'verify',
    'respond',
  ]),
  params: z.record(z.string().min(1).max(64), planParamValueSchema).optional(),
  requiresApproval: z.boolean(),
  status: z.enum(['pending', 'running', 'awaiting_approval', 'completed', 'failed', 'retrying']),
  result: z.string().max(8000).optional(),
  error: z.string().max(4000).optional(),
  retries: z.number().int().min(0).max(20).optional(),
})

const executionPlanSchema = z.object({
  id: z.string().min(1).max(128),
  goal: z.string().min(1).max(4000),
  summary: z.string().max(4000),
  mode: z.enum(['desktop', 'browser', 'screen', 'workflow', 'folder']),
  requiresApproval: z.boolean(),
  matchedWorkflowId: z.string().max(128).optional(),
  extractedVariables: z.record(z.string(), z.string()).optional(),
  appliedMemories: z.array(z.string().max(1500)).max(25).optional(),
  steps: z.array(planStepSchema).min(1).max(40),
  createdAt: z.number(),
  provider: z.string().min(1).max(200),
})

const requestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('config') }),
  z.object({ kind: z.literal('reviewBackup') }),
  z.object({ kind: z.literal('transferBackup'), direction: z.enum(['backup', 'restore', 'delete']), type: z.enum(['workflow','memory']), id: z.string().min(1).max(128) }),
  z.object({ kind: z.literal('windows') }),
  z.object({ kind: z.literal('release') }),
  z.object({ kind: z.literal('approve') }),
  z.object({ kind: z.literal('pause') }),
  z.object({ kind: z.literal('resume') }),
  z.object({ kind: z.literal('stop') }),
  z.object({ kind: z.literal('emergencyStop') }),
  z.object({ kind: z.literal('hide') }),
  z.object({ kind: z.literal('quit') }),
  z.object({ kind: z.literal('reveal') }),
  z.object({ kind: z.literal('clearKey') }),
  z.object({ kind: z.literal('permissions') }),
  z.object({ kind: z.literal('screenSources') }),
  z.object({ kind: z.literal('startTeach') }),
  z.object({ kind: z.literal('pauseTeach') }),
  z.object({ kind: z.literal('resumeTeach') }),
  z.object({ kind: z.literal('stopTeach') }),
  z.object({ kind: z.literal('listWorkflows') }),
  z.object({ kind: z.literal('listMarketplace') }),
  z.object({ kind: z.literal('listMemories') }),
  z.object({ kind: z.literal('sampleFolder') }),
  z.object({
    kind: z.literal('setup'),
    provider: modelSchema,
    model: z.string().max(160),
    shortcut: z.string().min(1).max(80),
    emergencyShortcut: z.string().min(1).max(80).optional(),
    key: z.string().max(512).optional(),
    assemblyKey: z.string().max(512).optional(),
    memorySettings: memorySettingsSchema.optional(),
  }),
  z.object({
    kind: z.literal('connect'),
    surface: surfaceSchema,
    id: z.string().max(2048),
  }),
  z.object({
    kind: z.literal('run'),
    goal: z.string().trim().min(1).max(4000),
    images: z.boolean(),
  }),
  z.object({
    kind: z.literal('transcribe'),
    audio: z.unknown(),
  }),
  z.object({
    kind: z.literal('setWindowMode'),
    mode: windowModeSchema,
  }),
  z.object({
    kind: z.literal('captureScreen'),
    sourceId: z.string().min(1).max(256),
    question: z.string().max(1000).optional(),
    useModel: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('analyzeMyScreen'),
    frame: z.object({sourceName: z.string().max(512), image: z.string().max(6_000_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/)}).optional(),
    sourceId: z.string().min(1).max(256).optional(),
    question: z.string().max(1000).optional(),
  }),
  z.object({
    kind: z.literal('planTask'),
    goal: z.string().trim().min(1).max(4000),
    includeScreen: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('executePlan'),
    plan: executionPlanSchema,
  }),
  z.object({
    kind: z.literal('orchestrateGoal'),
    goal: z.string().trim().min(1).max(4000),
    images: z.boolean().optional(),
    maxSteps: z.number().int().min(1).max(25).optional(),
    maxRetries: z.number().int().min(0).max(5).optional(),
  }),
  z.object({ kind: z.literal('browserTabs') }),
  z.object({
    kind: z.literal('switchBrowserTab'),
    index: z.number().int().min(0).max(100),
  }),
  z.object({ kind: z.literal('extractBrowserPage') }),
  z.object({
    kind: z.literal('navigateBrowser'),
    url: z.string().trim().min(1).max(2048),
  }),
  z.object({
    kind: z.literal('recordDesktopEvent'),
    event: recordedEventSchema,
  }),
  z.object({ kind: z.literal('syncReview') }),
  z.object({
    kind: z.literal('syncTransfer'),
    direction: z.enum(['backup', 'restore', 'delete']),
    itemType: z.enum(['workflow', 'memory']),
    id: z.string().min(1).max(128),
  }),
  z.object({
    kind: z.literal('publishMarketplace'),
    workflowId: z.string().min(1).max(128),
    author: z.string().max(120).optional(),
  }),
  z.object({
    kind: z.literal('rateMarketplace'),
    slug: z.string().trim().min(1).max(80),
    rating: z.number().int().min(1).max(5),
  }),
  z.object({
    kind: z.literal('importMarketplace'),
    slug: z.string().trim().min(1).max(80),
    workflow: workflowDefinitionSchema,
  }),
  z.object({
    kind: z.literal('runtimeStatus'),
  }),
  z.object({
    kind: z.literal('compileWorkflow'),
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional(),
    events: z.array(recordedEventSchema).max(500),
    surface: surfaceSchema.optional(),
    targetUrl: z.string().max(2048).optional(),
  }),
  z.object({
    kind: z.literal('saveWorkflow'),
    workflow: workflowDefinitionSchema,
  }),
  z.object({
    kind: z.literal('deleteWorkflow'),
    id: z.string().min(1).max(128),
  }),
  z.object({
    kind: z.literal('importWorkflow'),
    json: z.string().min(2).max(500_000),
  }),
  z.object({
    kind: z.literal('exportWorkflow'),
    id: z.string().min(1).max(128),
  }),
  z.object({
    kind: z.literal('replayWorkflow'),
    workflowId: z.string().min(1).max(128).optional(),
    workflow: workflowDefinitionSchema.optional(),
    variables: z.record(z.string(), z.string()).default({}),
    images: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('saveMemory'),
    id: z.string().min(1).max(128).optional(),
    category: memoryCategorySchema,
    title: z.string().trim().min(1).max(200),
    content: z.string().trim().min(1).max(4000),
    approved: z.boolean(),
    source: z.enum(['user', 'agent']).optional(),
  }),
  z.object({
    kind: z.literal('deleteMemory'),
    id: z.string().min(1).max(128),
  }),
  z.object({ kind: z.literal('frontmostApp') }),
  z.object({ kind: z.literal('displays') }),
  z.object({
    kind: z.literal('runVisionOperator'),
    goal: z.string().trim().min(1).max(4000),
    maxSteps: z.number().int().min(1).max(12).optional(),
    autoApproveSafe: z.boolean().optional(),
    displayId: z.string().trim().min(1).max(128).optional(),
  }),
  z.object({ kind: z.literal('listSchedules') }),
  z.object({
    kind: z.literal('saveSchedule'),
    id: z.string().trim().min(1).max(80).optional(),
    workflowId: z.string().trim().min(1).max(80),
    workflowName: z.string().trim().min(1).max(160),
    mode: z.enum(['interval', 'daily']),
    intervalMinutes: z.number().finite().min(1).max(1440).optional(),
    dailyTime: z.string().trim().max(16).optional(),
    variables: z.record(z.string(), z.string()).default({}),
    enabled: z.boolean(),
  }),
  z.object({
    kind: z.literal('toggleSchedule'),
    id: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
  }),
  z.object({
    kind: z.literal('deleteSchedule'),
    id: z.string().trim().min(1).max(80),
  }),
  z.object({
    kind: z.literal('spotlight'),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().optional(),
    height: z.number().finite().optional(),
    label: z.string().max(200),
    tone: z.enum(['guide', 'act', 'answer']).optional(),
    durationMs: z.number().finite().optional(),
  }),
  z.object({ kind: z.literal('hideSpotlight') }),
  z.object({ kind: z.literal('listConnectors') }),
  z.object({
    kind: z.literal('configureConnector'),
    id: connectorIdSchema,
    token: z.string().max(1024).optional(),
    webhookUrl: z.string().max(1024).optional(),
    clear: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('runConnector'),
    id: connectorIdSchema,
    action: z.string().trim().min(1).max(80),
    params: z.record(z.string().max(80), z.string().max(100_000)).default({}),
    approved: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('workspaceProfile') }),
  z.object({
    kind: z.literal('signInWorkspace'),
    handle: z.string().trim().min(1).max(64),
    passphrase: z.string().min(1).max(256),
    displayName: z.string().max(64).optional(),
  }),
  z.object({ kind: z.literal('signOutWorkspace') }),
  z.object({ kind: z.literal('checkUpdates') }),
  z.object({ kind: z.literal('platformCapabilities') }),
  z.object({
    kind: z.literal('setScreenSharePrivacy'),
    hidden: z.boolean(),
  }),
  z.object({
    kind: z.literal('listAuditLog'),
    limit: z.number().int().min(1).max(1000).optional(),
    category: auditCategorySchema.optional(),
  }),
  z.object({ kind: z.literal('clearAuditLog') }),
  z.object({ kind: z.literal('exportAuditLog') }),
  z.object({ kind: z.literal('systemHealth') }),
  z.object({
    kind: z.literal('listSkills'),
    appName: z.string().max(160).optional(),
  }),
  z.object({
    kind: z.literal('generateWorkflow'),
    prompt: z.string().trim().min(2).max(2000),
    name: z.string().max(120).optional(),
  }),
  z.object({
    kind: z.literal('listWorkflowVersions'),
    workflowId: z.string().min(1).max(128),
  }),
  z.object({
    kind: z.literal('restoreWorkflowVersion'),
    workflowId: z.string().min(1).max(128),
    version: z.number().int().min(1).max(1000),
  }),
  z.object({ kind: z.literal('getPrivacyState') }),
  z.object({
    kind: z.literal('updatePrivacySettings'),
    settings: z.object({
      enabled: z.boolean().optional(),
      selectedDisplayId: z.string().max(128).nullable().optional(),
      suppressNotifications: z.boolean().optional(),
      overlayOpacity: z.number().finite().optional(),
      shortcuts: z
        .object({
          togglePrivacy: z.string().max(64).optional(),
          hideAssistant: z.string().max(64).optional(),
          toggleCleanShare: z.string().max(64).optional(),
        })
        .optional(),
    }),
  }),
  z.object({
    kind: z.literal('startCleanShare'),
    displayId: z.string().trim().min(1).max(128).optional(),
  }),
  z.object({ kind: z.literal('stopCleanShare') }),
  z.object({ kind: z.literal('cleanSharePreviewSnapshot') }),
  z.object({ kind: z.literal('hideAssistantInstant') }),
  z.object({ kind: z.literal('openScreenRecordingSettings') }),
  z.object({ kind: z.literal('listOllamaModels') }),
  ...snipRequestSchemas,
  ...meetingRequestSchemas,
  ...shadowRequestSchemas,
])

type ActiveExecutionControl = {
  controller: AbortController
  paused: boolean
  waiting: boolean
  approve: () => void
  pause: () => void
  resume: () => void
  stop: () => void
}

let mainWindow: BrowserWindow | null = null
let spotlightWindow: BrowserWindow | null = null
let snipSelectWindow: BrowserWindow | null = null
let snipCardWindow: BrowserWindow | null = null
let pendingSnipCapture: SnipCapturePayload | null = null
let currentSnipCardState: SnipCardState = {
  status: 'idle',
  croppedImage: null,
  mode: 'research',
  result: null,
  error: null,
  history: [],
}
let spotlightTimer: NodeJS.Timeout | null = null
let spotlightSeq = 0
let activeSurface: Surface | null = null
let activeDriver: Driver | null = null
let activeTarget: Target | null = null
let teachRecording = false
let recordedEvents: RecordedEvent[] = []
let desktopTeachActive = false
let desktopTeachPaused = false
let desktopRecordedEvents: RecordedEvent[] = []
let activeWorkflowControl: ActiveExecutionControl | null = null
let activePlanControl: ActiveExecutionControl | null = null
let activeOrchestratorControl: ActiveExecutionControl | null = null
let activeVisionControl: ActiveExecutionControl | null = null
const activeScheduleControllers = new Set<AbortController>()
let workflowStore: WorkflowStore
let workflowVersionStore: WorkflowVersionStore
let memoryStore: MemoryStore
let workflowScheduler: WorkflowScheduler
let connectorRegistry: ConnectorRegistry
let auditLogStore: AuditLogStore
const healthMonitor = new HealthMonitor()
let appTray: Tray | null = null
let cachedPythonRuntime: boolean | null = null
let localRuntimeInstance: LocalRuntimeClient | null = null

type CleanShareRuntimeState = {
  active: boolean
  interrupted: boolean
  displayId: string | null
  displayLabel: string | null
  width: number
  height: number
  scaleFactor: number
  fps: number
  excludedAppCount: number
  excludedWindowCount: number
  filterVerified: boolean
  error: string | null
  updatedAt: number
}

let cleanShareProcess: CleanShareProcess | null = null
let pendingCleanShareStartResolver: (() => void) | null = null
let lastCaptureProtectionApplied = false
const cleanShareRuntime: CleanShareRuntimeState = {
  active: false,
  interrupted: false,
  displayId: null,
  displayLabel: null,
  width: 0,
  height: 0,
  scaleFactor: 1,
  fps: 0,
  excludedAppCount: 0,
  excludedWindowCount: 0,
  filterVerified: false,
  error: null,
  updatedAt: Date.now(),
}

function getLocalRuntime(): LocalRuntimeClient {
  if (!localRuntimeInstance) {
    localRuntimeInstance = new LocalRuntimeClient({ cwd: resolveWorkspaceRoot() })
  }
  return localRuntimeInstance
}

function emitPlanEvent(event: PlanExecutionEvent): void {
  emitDesktopEvent({ channel: 'plan', event })
}

function emitUpdate(event: Update): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('progress', event)
  mainWindow.webContents.send('neura-event', { channel: 'agent', event } satisfies DesktopEvent)
}

function emitDesktopEvent(event: DesktopEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('neura-event', event)
}

function recordDesktopTeachEvent(event: RecordedEvent): boolean {
  if (!desktopTeachActive || desktopTeachPaused) return false
  desktopRecordedEvents.push(event)
  recordedEvents.push(event)
  emitDesktopEvent({ channel: 'teach', event })
  return true
}

const session = new Session((evt) => emitUpdate(evt))

const desktopTeachWatcher = new DesktopTeachWatcher({
  pollFrontmost: () => getCurrentFrontmostApp(),
  pollBrowserUrl: (appName) => getActiveMacBrowserUrl(appName),
  onEvent: (evt) => {
    recordDesktopTeachEvent(evt)
  },
})

const shadowManager = new ShadowSessionManager()
let shadowIdleTimer: ReturnType<typeof setInterval> | null = null
let shadowTeachWatcher: DesktopTeachWatcher | null = null
let shadowBrowserRecording = false
let lastShadowTrayStatus: ShadowSessionState['status'] = 'idle'

function emitShadowState(next: ShadowSessionState): void {
  const event: DesktopEvent = { channel: 'shadow_state', payload: next }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('neura-event', event)
  }
  if (next.status !== lastShadowTrayStatus) {
    lastShadowTrayStatus = next.status
    refreshTrayMenu()
  }
}

function stopShadowWatchers(): void {
  if (shadowIdleTimer !== null) {
    clearInterval(shadowIdleTimer)
    shadowIdleTimer = null
  }
  if (shadowTeachWatcher) {
    shadowTeachWatcher.stop()
    shadowTeachWatcher = null
  }
  if (shadowBrowserRecording) {
    shadowBrowserRecording = false
    if (isBrowserDriver(activeDriver)) {
      try {
        activeDriver.stopRecording()
      } catch {
        // Driver may already be closed; ignore cleanup errors.
      }
    }
  }
}

function startShadowIdleTimer(): void {
  if (shadowIdleTimer !== null) {
    clearInterval(shadowIdleTimer)
  }
  shadowIdleTimer = setInterval(() => {
    const before = shadowManager.getState()
    if (before.status !== 'observing') return
    const next = shadowManager.checkIdle(Date.now(), SHADOW_IDLE_PROMPT_MS)
    if (next.status === 'ready_to_review') {
      if (shadowIdleTimer !== null) {
        clearInterval(shadowIdleTimer)
        shadowIdleTimer = null
      }
      shadowTeachWatcher?.pause()
      if (shadowBrowserRecording && isBrowserDriver(activeDriver)) {
        try {
          activeDriver.pauseRecording()
        } catch {
          // Ignore pause failures if browser driver closed.
        }
      }
      emitShadowState(next)
    }
  }, 2500)
}

async function startShadowSession(options?: {
  surface?: 'browser' | 'mac'
  targetLabel?: string
}): Promise<ShadowSessionState> {
  stopShadowWatchers()

  const browserDriver = isBrowserDriver(activeDriver) ? activeDriver : null
  const resolvedSurface: 'browser' | 'mac' =
    options?.surface ??
    (browserDriver || activeSurface === 'browser'
      ? 'browser'
      : process.platform === 'darwin'
        ? 'mac'
        : 'browser')
  const resolvedTargetLabel = options?.targetLabel?.trim() || activeTarget?.title || undefined
  const resolvedTargetUrl = browserDriver ? browserDriver.getUrl() : activeTarget?.url

  const initialState = shadowManager.start({
    surface: resolvedSurface,
    targetLabel: resolvedTargetLabel,
    targetUrl: resolvedTargetUrl,
  })

  if (browserDriver && (!options?.surface || options.surface === 'browser')) {
    try {
      await browserDriver.startRecording((evt: RecordedEvent) => {
        const next = shadowManager.observeEvent(evt)
        emitShadowState(next)
      })
      shadowBrowserRecording = true
    } catch {
      shadowBrowserRecording = false
    }
  }

  if (process.platform === 'darwin' && (!shadowBrowserRecording || resolvedSurface === 'mac')) {
    shadowTeachWatcher = new DesktopTeachWatcher({
      pollFrontmost: () => getCurrentFrontmostApp(),
      pollBrowserUrl: (appName) => getActiveMacBrowserUrl(appName),
      onEvent: (evt) => {
        const next = shadowManager.observeEvent(evt)
        emitShadowState(next)
      },
    })
    shadowTeachWatcher.start()
  }

  startShadowIdleTimer()
  emitShadowState(initialState)
  return initialState
}

function isBrowserDriver(driver: Driver | null): driver is BrowserDriver {
  return Boolean(
    driver &&
      'startRecording' in driver &&
      typeof (driver as BrowserDriver).startRecording === 'function',
  )
}

function resolveDevUrl(): URL | null {
  const raw = process.env.NEURA_DEV_URL?.trim()
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed
    }
  } catch {
    return null
  }
  return null
}

function applyOverlayOpacity(
  window = mainWindow,
  mode: WindowMode = storedConfig.windowMode,
): void {
  if (!window || window.isDestroyed()) return
  try {
    if (mode === 'overlay') {
      window.setOpacity(clampOverlayOpacity(storedConfig.privacySettings.overlayOpacity))
    } else {
      window.setOpacity(1)
    }
  } catch {
    // Ignore platform opacity errors.
  }
}

function applyWindowMode(mode: WindowMode, window = mainWindow): void {
  if (!window || window.isDestroyed()) return
  if (mode === 'overlay') {
    const { x, y, width, height } = screen.getPrimaryDisplay().workArea
    const overlayWidth = 420
    const overlayHeight = Math.min(680, Math.max(480, height - 32))
    const posX = x + width - overlayWidth - 16
    const posY = y + Math.max(16, Math.round((height - overlayHeight) / 2))
    window.setMinimumSize(360, 480)
    window.setResizable(true)
    window.setAlwaysOnTop(true, 'floating')
    window.setBounds({ x: posX, y: posY, width: overlayWidth, height: overlayHeight }, true)
  } else {
    window.setAlwaysOnTop(false)
    window.setResizable(true)
    window.setMinimumSize(980, 660)
    window.setSize(1320, 840, true)
    window.center()
  }
  applyOverlayOpacity(window, mode)
}

function revealWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function applyScreenSharePrivacy(enabled: boolean): void {
  storedConfig.hideFromScreenShare = enabled
  const targets = new Set<BrowserWindow>(BrowserWindow.getAllWindows())
  if (mainWindow && !mainWindow.isDestroyed()) targets.add(mainWindow)
  if (spotlightWindow && !spotlightWindow.isDestroyed()) targets.add(spotlightWindow)
  if (snipSelectWindow && !snipSelectWindow.isDestroyed()) targets.add(snipSelectWindow)
  if (snipCardWindow && !snipCardWindow.isDestroyed()) targets.add(snipCardWindow)

  let appliedAny = false
  let failedAny = false
  for (const win of targets) {
    if (win.isDestroyed()) continue
    try {
      win.setContentProtection(enabled)
      appliedAny = true
    } catch {
      failedAny = true
    }
  }
  lastCaptureProtectionApplied = enabled ? (targets.size === 0 ? true : appliedAny && !failedAny) : false

  if (process.platform === 'darwin') {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setVisibleOnAllWorkspaces(enabled || storedConfig.windowMode === 'overlay', {
          visibleOnFullScreen: true,
        })
      }
    } catch {
      // Ignore macOS workspace visibility errors.
    }
  }
}

function getPrivacyShortcutConflicts(): ShortcutConflict[] {
  const assistantShortcut = storedConfig.shortcut.trim() || DEFAULT_SHORTCUT
  const emergencyShortcut = storedConfig.emergencyShortcut.trim() || DEFAULT_EMERGENCY_SHORTCUT
  return detectPrivacyShortcutConflicts(storedConfig.privacySettings.shortcuts, [
    { label: 'Assistant Trigger', accelerator: assistantShortcut },
    { label: 'Emergency Stop', accelerator: emergencyShortcut },
  ])
}

function getScreenRecordingPermissionStatus(): PermissionStatus {
  if (process.platform !== 'darwin') {
    return 'unsupported'
  }
  try {
    return mapMacMediaStatus(systemPreferences.getMediaAccessStatus('screen'))
  } catch {
    return 'not-determined'
  }
}

function resolveDisplayMeta(requestedDisplayId?: string | null): {
  id: string
  label: string
  width: number
  height: number
  scaleFactor: number
} | null {
  try {
    const displays = screen.getAllDisplays()
    if (displays.length === 0) return null
    const primary = screen.getPrimaryDisplay()
    const matchedIndex = requestedDisplayId
      ? displays.findIndex((d) => String(d.id) === String(requestedDisplayId))
      : displays.findIndex((d) => d.id === primary.id)
    const idx = matchedIndex >= 0 ? matchedIndex : 0
    const display = displays[idx]!
    const label =
      display.label?.trim() ||
      (display.id === primary.id ? 'Primary Display' : `Display ${idx + 1}`)
    return {
      id: String(display.id),
      label,
      width: display.size.width,
      height: display.size.height,
      scaleFactor: display.scaleFactor,
    }
  } catch {
    return null
  }
}

function buildPrivacyStatePayload(): PrivacyStatePayload {
  const screenRecordingPermission = getScreenRecordingPermissionStatus()
  const helperBuilt = isCleanShareHelperBuilt()
  const captureProtectionSupported = process.platform === 'darwin' || process.platform === 'win32'
  const computed = computePrivacyStatusState({
    platform: process.platform,
    privacyEnabled: Boolean(storedConfig.privacySettings.enabled),
    cleanShareActive: cleanShareRuntime.active,
    cleanShareInterrupted: cleanShareRuntime.interrupted,
    screenRecordingPermission,
    helperBuilt,
    captureProtectionApplied: lastCaptureProtectionApplied,
  })

  const status: CleanShareStatus = {
    active: cleanShareRuntime.active,
    state: computed.state,
    displayId: cleanShareRuntime.displayId,
    displayLabel: cleanShareRuntime.displayLabel,
    width: cleanShareRuntime.width,
    height: cleanShareRuntime.height,
    scaleFactor: cleanShareRuntime.scaleFactor,
    fps: cleanShareRuntime.fps,
    windowTitle: CLEAN_SHARE_WINDOW_TITLE,
    excludedAppCount: cleanShareRuntime.excludedAppCount,
    excludedWindowCount: cleanShareRuntime.excludedWindowCount,
    filterVerified: cleanShareRuntime.filterVerified,
    helperBuilt,
    screenRecordingPermission,
    captureProtectionSupported,
    captureProtectionNote: computed.captureProtectionNote,
    error: cleanShareRuntime.error,
    updatedAt: cleanShareRuntime.updatedAt,
  }

  return {
    settings: storedConfig.privacySettings,
    status,
    shortcutConflicts: getPrivacyShortcutConflicts(),
  }
}

function emitPrivacyState(): PrivacyStatePayload {
  const payload = buildPrivacyStatePayload()
  emitDesktopEvent({ channel: 'privacy', payload })
  refreshTrayMenu()
  return payload
}

function collectNeuraProcessIds(): number[] {
  const pids: number[] = [process.pid]
  try {
    for (const metric of app.getAppMetrics()) {
      if (typeof metric.pid === 'number' && Number.isInteger(metric.pid) && metric.pid > 0) {
        pids.push(metric.pid)
      }
    }
  } catch {
    // Ignore if app metrics are unavailable.
  }
  return Array.from(new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0)))
}

function getCleanShareExcludeBundleIds(): string[] {
  return app.isPackaged ? ['com.neura.desktop'] : []
}

function resolvePendingCleanShareStart(): void {
  const resolver = pendingCleanShareStartResolver
  pendingCleanShareStartResolver = null
  resolver?.()
}

function handleCleanShareHelperEvent(event: CleanShareHelperEvent): void {
  if (event.event === 'snapshot') return

  const now = Date.now()

  if (event.event === 'started') {
    const resolved = resolveDisplayMeta(event.displayId ?? cleanShareRuntime.displayId)
    cleanShareRuntime.active = true
    cleanShareRuntime.interrupted = false
    cleanShareRuntime.displayId = event.displayId ?? resolved?.id ?? cleanShareRuntime.displayId
    cleanShareRuntime.displayLabel =
      event.displayLabel || resolved?.label || cleanShareRuntime.displayLabel
    cleanShareRuntime.width =
      typeof event.width === 'number' ? event.width : (resolved?.width ?? cleanShareRuntime.width)
    cleanShareRuntime.height =
      typeof event.height === 'number'
        ? event.height
        : (resolved?.height ?? cleanShareRuntime.height)
    cleanShareRuntime.scaleFactor =
      typeof event.scaleFactor === 'number'
        ? event.scaleFactor
        : (resolved?.scaleFactor ?? cleanShareRuntime.scaleFactor)
    cleanShareRuntime.fps = typeof event.fps === 'number' ? event.fps : cleanShareRuntime.fps
    cleanShareRuntime.excludedAppCount =
      typeof event.excludedAppCount === 'number'
        ? event.excludedAppCount
        : cleanShareRuntime.excludedAppCount
    cleanShareRuntime.excludedWindowCount =
      typeof event.excludedWindowCount === 'number'
        ? event.excludedWindowCount
        : cleanShareRuntime.excludedWindowCount
    cleanShareRuntime.filterVerified =
      typeof event.filterVerified === 'boolean' ? event.filterVerified : true
    cleanShareRuntime.error = null
    cleanShareRuntime.updatedAt = now
    auditLogStore?.append({
      category: 'system',
      title: 'Clean Share started',
      summary: `Streaming ${cleanShareRuntime.displayLabel ?? 'display'} via ScreenCaptureKit with ${cleanShareRuntime.excludedAppCount} app(s) and ${cleanShareRuntime.excludedWindowCount} window(s) excluded.`,
      status: 'completed',
    })
    emitPrivacyState()
    resolvePendingCleanShareStart()
    return
  }

  if (event.event === 'interrupted') {
    cleanShareRuntime.active = false
    cleanShareRuntime.interrupted = true
    cleanShareRuntime.filterVerified = false
    cleanShareRuntime.fps = 0
    cleanShareRuntime.error =
      event.error || event.reason || 'Clean Share stream was interrupted.'
    cleanShareRuntime.updatedAt = now
    auditLogStore?.append({
      category: 'system',
      title: 'Clean Share interrupted',
      summary: cleanShareRuntime.error,
      status: 'stopped',
    })
    emitPrivacyState()
    resolvePendingCleanShareStart()
    return
  }

  if (event.event === 'stopped') {
    const wasActive = cleanShareRuntime.active
    cleanShareRuntime.active = false
    cleanShareRuntime.interrupted = false
    cleanShareRuntime.filterVerified = false
    cleanShareRuntime.fps = 0
    cleanShareRuntime.error = null
    cleanShareRuntime.updatedAt = now
    if (wasActive) {
      auditLogStore?.append({
        category: 'system',
        title: 'Clean Share stopped',
        summary: event.reason || 'Clean Share stream stopped.',
        status: 'info',
      })
    }
    emitPrivacyState()
    resolvePendingCleanShareStart()
    return
  }

  if (event.event === 'permission_required') {
    cleanShareRuntime.active = false
    cleanShareRuntime.interrupted = false
    cleanShareRuntime.filterVerified = false
    cleanShareRuntime.fps = 0
    cleanShareRuntime.error =
      event.error || event.reason || 'Screen Recording permission is required for Clean Share.'
    cleanShareRuntime.updatedAt = now
    auditLogStore?.append({
      category: 'system',
      title: 'Clean Share permission required',
      summary: cleanShareRuntime.error,
      status: 'failed',
    })
    emitPrivacyState()
    resolvePendingCleanShareStart()
    return
  }

  if (event.event === 'error') {
    cleanShareRuntime.active = false
    cleanShareRuntime.filterVerified = false
    cleanShareRuntime.fps = 0
    cleanShareRuntime.error =
      event.error || event.reason || 'Clean Share helper encountered an error.'
    cleanShareRuntime.updatedAt = now
    auditLogStore?.append({
      category: 'system',
      title: 'Clean Share error',
      summary: cleanShareRuntime.error,
      status: 'failed',
    })
    emitPrivacyState()
    resolvePendingCleanShareStart()
  }
}

function ensureCleanShareProcess(): CleanShareProcess {
  if (!cleanShareProcess) {
    cleanShareProcess = new CleanShareProcess({
      onEvent: (event) => handleCleanShareHelperEvent(event),
      onExit: ({ code, signal, expected }) => {
        if (!expected && cleanShareRuntime.active) {
          cleanShareRuntime.active = false
          cleanShareRuntime.interrupted = true
          cleanShareRuntime.filterVerified = false
          cleanShareRuntime.fps = 0
          cleanShareRuntime.error = `Clean Share helper exited unexpectedly${
            code !== null ? ` (code ${code})` : signal ? ` (signal ${signal})` : ''
          }.`
          cleanShareRuntime.updatedAt = Date.now()
          auditLogStore?.append({
            category: 'system',
            title: 'Clean Share interrupted',
            summary: cleanShareRuntime.error,
            status: 'failed',
          })
          emitPrivacyState()
        } else if (cleanShareRuntime.active) {
          cleanShareRuntime.active = false
          cleanShareRuntime.filterVerified = false
          cleanShareRuntime.fps = 0
          cleanShareRuntime.updatedAt = Date.now()
          emitPrivacyState()
        }
        resolvePendingCleanShareStart()
      },
      onError: (err) => {
        cleanShareRuntime.active = false
        cleanShareRuntime.interrupted = true
        cleanShareRuntime.filterVerified = false
        cleanShareRuntime.fps = 0
        cleanShareRuntime.error = err.message || 'Clean Share helper process error.'
        cleanShareRuntime.updatedAt = Date.now()
        auditLogStore?.append({
          category: 'system',
          title: 'Clean Share error',
          summary: cleanShareRuntime.error,
          status: 'failed',
        })
        emitPrivacyState()
        resolvePendingCleanShareStart()
      },
    })
  }
  return cleanShareProcess
}

async function startCleanShareInternal(requestedDisplayId?: string): Promise<PrivacyStatePayload> {
  const targetDisplayId =
    requestedDisplayId ?? storedConfig.privacySettings.selectedDisplayId ?? undefined
  const displayMeta = resolveDisplayMeta(targetDisplayId)

  if (process.platform !== 'darwin') {
    cleanShareRuntime.active = false
    cleanShareRuntime.interrupted = false
    cleanShareRuntime.error = 'Clean Share native capture requires macOS 14 or later.'
    cleanShareRuntime.updatedAt = Date.now()
    return emitPrivacyState()
  }

  if (!isCleanShareHelperBuilt()) {
    cleanShareRuntime.active = false
    cleanShareRuntime.interrupted = false
    cleanShareRuntime.error = 'Clean Share helper binary is not built. Run npm run build:mac.'
    cleanShareRuntime.updatedAt = Date.now()
    return emitPrivacyState()
  }

  cleanShareRuntime.displayId = displayMeta?.id ?? targetDisplayId ?? null
  cleanShareRuntime.displayLabel = displayMeta?.label ?? null
  cleanShareRuntime.width = displayMeta?.width ?? 0
  cleanShareRuntime.height = displayMeta?.height ?? 0
  cleanShareRuntime.scaleFactor = displayMeta?.scaleFactor ?? 1
  cleanShareRuntime.interrupted = false
  cleanShareRuntime.error = null
  cleanShareRuntime.updatedAt = Date.now()

  const proc = ensureCleanShareProcess()

  let receivedEvent = false
  const waitForStart = new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (pendingCleanShareStartResolver === onHelperEvent) {
        pendingCleanShareStartResolver = null
      }
      resolve()
    }
    const onHelperEvent = () => {
      receivedEvent = true
      finish()
    }
    const timer = setTimeout(finish, 1200)
    pendingCleanShareStartResolver = onHelperEvent
  })

  try {
    await proc.start({
      displayId: displayMeta?.id ?? targetDisplayId,
      excludePids: collectNeuraProcessIds(),
      excludeBundleIds: getCleanShareExcludeBundleIds(),
    })
    await waitForStart
    return receivedEvent ? buildPrivacyStatePayload() : emitPrivacyState()
  } catch (err) {
    resolvePendingCleanShareStart()
    cleanShareRuntime.active = false
    cleanShareRuntime.filterVerified = false
    cleanShareRuntime.fps = 0
    cleanShareRuntime.error =
      err instanceof Error ? err.message : 'Failed to start Clean Share helper.'
    cleanShareRuntime.updatedAt = Date.now()
    auditLogStore?.append({
      category: 'system',
      title: 'Clean Share failed to start',
      summary: cleanShareRuntime.error,
      status: 'failed',
    })
    return emitPrivacyState()
  }
}

async function stopCleanShareInternal(reason?: string): Promise<PrivacyStatePayload> {
  resolvePendingCleanShareStart()
  cleanShareRuntime.active = false
  cleanShareRuntime.interrupted = false
  cleanShareRuntime.filterVerified = false
  cleanShareRuntime.fps = 0
  cleanShareRuntime.error = null
  cleanShareRuntime.updatedAt = Date.now()

  if (cleanShareProcess) {
    await cleanShareProcess.stop().catch(() => {})
  }

  auditLogStore?.append({
    category: 'system',
    title: 'Clean Share stopped',
    summary: reason ?? 'Stopped Clean Share session.',
    status: 'info',
  })
  return emitPrivacyState()
}

function toggleInstantStealthHide(): void {
  hideScreenSpotlight()
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.hide()
  } else {
    revealWindow()
  }
}

function hideScreenSpotlight(destroy = false): void {
  spotlightSeq += 1
  if (spotlightTimer) {
    clearTimeout(spotlightTimer)
    spotlightTimer = null
  }
  if (!spotlightWindow) return
  const win = spotlightWindow
  if (destroy) {
    spotlightWindow = null
  }
  if (win.isDestroyed()) {
    if (spotlightWindow === win) spotlightWindow = null
    return
  }
  try {
    if (destroy) {
      win.close()
    } else {
      win.hide()
    }
  } catch {
    // Ignore overlay close/hide races during teardown.
  }
}

function showScreenSpotlight(req: SpotlightRequest): void {
  try {
    const seq = ++spotlightSeq
    if (spotlightTimer) {
      clearTimeout(spotlightTimer)
      spotlightTimer = null
    }

    const display = screen.getDisplayNearestPoint({
      x: Number.isFinite(req.x) ? Math.round(req.x) : 0,
      y: Number.isFinite(req.y) ? Math.round(req.y) : 0,
    })
    const bounds = computeSpotlightWindowBounds(req, display.bounds)

    if (!spotlightWindow || spotlightWindow.isDestroyed()) {
      const win = new BrowserWindow({
        x: bounds.winX,
        y: bounds.winY,
        width: bounds.winWidth,
        height: bounds.winHeight,
        transparent: true,
        frame: false,
        focusable: false,
        resizable: false,
        movable: false,
        hasShadow: false,
        skipTaskbar: true,
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          javascript: false,
        },
      })
      win.setIgnoreMouseEvents(true, { forward: true })
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      win.on('closed', () => {
        if (spotlightWindow === win) spotlightWindow = null
      })
      spotlightWindow = win
    } else {
      spotlightWindow.setResizable(true)
      spotlightWindow.setBounds({
        x: bounds.winX,
        y: bounds.winY,
        width: bounds.winWidth,
        height: bounds.winHeight,
      })
      spotlightWindow.setResizable(false)
      spotlightWindow.setIgnoreMouseEvents(true, { forward: true })
      spotlightWindow.setAlwaysOnTop(true, 'screen-saver')
      spotlightWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    }

    spotlightWindow.setContentProtection(Boolean(storedConfig.privacySettings.enabled))

    const tone = req.tone ?? 'guide'
    const html = buildSpotlightHtml({
      label: req.label,
      tone,
      ringX: bounds.ringX,
      ringY: bounds.ringY,
      ringW: bounds.ringW,
      ringH: bounds.ringH,
      winWidth: bounds.winWidth,
    })
    const targetWin = spotlightWindow
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
    void targetWin
      .loadURL(dataUrl)
      .then(() => {
        if (spotlightSeq === seq && spotlightWindow === targetWin && !targetWin.isDestroyed()) {
          targetWin.showInactive()
        }
      })
      .catch(() => {
        // Ignore navigation aborts if a newer spotlight replaced this one.
      })

    const duration = normalizeSpotlightDuration(req.durationMs)
    spotlightTimer = setTimeout(() => {
      if (spotlightSeq === seq) {
        hideScreenSpotlight()
      }
    }, duration)
  } catch {
    // Never let a display or overlay quirk interrupt core desktop automation.
  }
}

function emitSnipState(next: SnipCardState): void {
  currentSnipCardState = next
  const event: DesktopEvent = { channel: 'snip_state', payload: next }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('neura-event', event)
  }
  if (snipCardWindow && !snipCardWindow.isDestroyed()) {
    snipCardWindow.webContents.send('neura-event', event)
  }
}

function resolveRendererWindowTarget(windowParam?: string): {
  url: string
  isTrusted: (candidate: string) => boolean
} {
  const devUrl = resolveDevUrl()
  const uiIndexPath = join(__dirname, 'ui/index.html')
  const baseFileUrl = pathToFileURL(uiIndexPath).href

  if (devUrl) {
    const target = new URL(devUrl.href)
    if (windowParam) {
      target.searchParams.set('window', windowParam)
    }
    return {
      url: target.href,
      isTrusted: (candidate: string) => {
        try {
          return new URL(candidate).origin === devUrl.origin
        } catch {
          return false
        }
      },
    }
  }

  const target = new URL(baseFileUrl)
  if (windowParam) {
    target.searchParams.set('window', windowParam)
  }
  const expectedBase = new URL(baseFileUrl)
  const expectedOriginPath = `${expectedBase.origin}${expectedBase.pathname}`
  return {
    url: target.href,
    isTrusted: (candidate: string) => {
      try {
        const parsed = new URL(candidate)
        return `${parsed.origin}${parsed.pathname}` === expectedOriginPath
      } catch {
        return candidate.split('?')[0]?.split('#')[0] === baseFileUrl
      }
    },
  }
}

async function captureActiveDisplayForSnip(): Promise<SnipCapturePayload> {
  let display = screen.getPrimaryDisplay()
  try {
    const cursor = screen.getCursorScreenPoint()
    display = screen.getDisplayNearestPoint(cursor) ?? display
  } catch {
    display = screen.getPrimaryDisplay()
  }

  const scaleFactor = display.scaleFactor || 1
  const effectiveScale = Math.min(scaleFactor, 2)
  const targetWidth = Math.min(2560, Math.max(1, Math.round(display.bounds.width * effectiveScale)))
  const targetHeight = Math.min(1600, Math.max(1, Math.round(display.bounds.height * effectiveScale)))

  let sources: Electron.DesktopCapturerSource[]
  try {
    sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: targetWidth, height: targetHeight },
      fetchWindowIcons: false,
    })
  } catch {
    throw new Error(
      'Unable to capture screen. Grant macOS Screen Recording permission to NEURA in System Settings > Privacy & Security > Screen Recording and try again.',
    )
  }

  if (!sources || sources.length === 0) {
    throw new Error(
      'No screen capture sources found. Grant macOS Screen Recording permission to NEURA in System Settings > Privacy & Security > Screen Recording and try again.',
    )
  }

  const matched =
    sources.find((s) => String(s.display_id) === String(display.id)) ?? sources[0]!

  if (!matched || matched.thumbnail.isEmpty()) {
    throw new Error(
      'Screen capture returned an empty image. Grant macOS Screen Recording permission to NEURA in System Settings > Privacy & Security > Screen Recording and restart NEURA.',
    )
  }

  const jpegBuffer = matched.thumbnail.toJPEG(90)
  if (!jpegBuffer || jpegBuffer.byteLength === 0) {
    throw new Error(
      'Failed to encode screen capture. Verify macOS Screen Recording permission in System Settings > Privacy & Security > Screen Recording.',
    )
  }

  const allDisplays = screen.getAllDisplays()
  const primaryId = screen.getPrimaryDisplay().id
  const displayIndex = allDisplays.findIndex((d) => d.id === display.id)
  const displayLabel =
    display.label?.trim() ||
    (display.id === primaryId
      ? 'Primary Display'
      : `Display ${displayIndex >= 0 ? displayIndex + 1 : 1}`)

  return {
    captureId: `snipcap_${Date.now()}_${randomBytes(4).toString('hex')}`,
    displayId: String(display.id),
    displayLabel,
    bounds: {
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
    },
    scaleFactor,
    imageDataUrl: `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`,
    capturedAt: Date.now(),
  }
}

function closeSnipSelectWindow(): void {
  if (!snipSelectWindow) return
  const win = snipSelectWindow
  snipSelectWindow = null
  if (!win.isDestroyed()) {
    try {
      win.close()
    } catch {
      // Ignore window teardown races.
    }
  }
}

function closeSnipCardWindow(): void {
  if (!snipCardWindow) return
  const win = snipCardWindow
  snipCardWindow = null
  if (!win.isDestroyed()) {
    try {
      win.close()
    } catch {
      // Ignore window teardown races.
    }
  }
}

function closeSnipWindows(): void {
  closeSnipSelectWindow()
  closeSnipCardWindow()
  pendingSnipCapture = null
}

function openSnipSelectorWindow(capture: SnipCapturePayload): BrowserWindow {
  closeSnipSelectWindow()

  const { url, isTrusted } = resolveRendererWindowTarget('snip-select')
  const win = new BrowserWindow({
    x: Math.round(capture.bounds.x),
    y: Math.round(capture.bounds.y),
    width: Math.round(capture.bounds.width),
    height: Math.round(capture.bounds.height),
    frame: false,
    transparent: true,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    resizable: false,
    fullscreenable: false,
    movable: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: join(__dirname, 'preload.cjs'),
    },
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrusted(targetUrl)) {
      event.preventDefault()
    }
  })

  try {
    win.setAlwaysOnTop(true, 'screen-saver')
    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    }
  } catch {
    // Ignore macOS window-level quirks.
  }

  try {
    win.setContentProtection(Boolean(storedConfig.privacySettings.enabled))
  } catch {
    // Ignore platform content-protection quirks.
  }

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show()
      win.focus()
    }
  })

  win.on('closed', () => {
    if (snipSelectWindow === win) {
      snipSelectWindow = null
    }
  })

  snipSelectWindow = win
  void win.loadURL(url)
  return win
}

function computeSnipCardBounds(
  anchorRect?: SnipRect,
  displayBounds?: { x: number; y: number; width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  let targetDisplay = screen.getPrimaryDisplay()
  try {
    if (displayBounds) {
      targetDisplay =
        screen.getDisplayNearestPoint({
          x: Math.round(displayBounds.x + displayBounds.width / 2),
          y: Math.round(displayBounds.y + displayBounds.height / 2),
        }) ?? targetDisplay
    } else {
      targetDisplay =
        screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) ?? targetDisplay
    }
  } catch {
    targetDisplay = screen.getPrimaryDisplay()
  }

  const workArea = targetDisplay.workArea
  const margin = 14
  const width = Math.min(480, Math.max(380, workArea.width - margin * 2))
  const height = Math.min(580, Math.max(420, workArea.height - margin * 2))

  let x = workArea.x + workArea.width - width - margin
  let y = workArea.y + Math.max(margin, Math.round((workArea.height - height) / 2))

  if (anchorRect) {
    const originX = displayBounds ? displayBounds.x : targetDisplay.bounds.x
    const originY = displayBounds ? displayBounds.y : targetDisplay.bounds.y
    const absX = originX + anchorRect.x
    const absY = originY + anchorRect.y

    const rightCandidate = absX + anchorRect.width + 16
    const leftCandidate = absX - width - 16
    if (rightCandidate + width <= workArea.x + workArea.width - margin) {
      x = rightCandidate
    } else if (leftCandidate >= workArea.x + margin) {
      x = leftCandidate
    } else {
      x = absX + Math.round((anchorRect.width - width) / 2)
    }
    y = absY
  }

  const clampedX = Math.max(
    workArea.x + margin,
    Math.min(Math.round(x), workArea.x + workArea.width - width - margin),
  )
  const clampedY = Math.max(
    workArea.y + margin,
    Math.min(Math.round(y), workArea.y + workArea.height - height - margin),
  )

  return { x: clampedX, y: clampedY, width: Math.round(width), height: Math.round(height) }
}

function openOrFocusSnipCardWindow(
  anchorRect?: SnipRect,
  displayBounds?: { x: number; y: number; width: number; height: number },
): BrowserWindow {
  const bounds = computeSnipCardBounds(anchorRect, displayBounds)

  if (snipCardWindow && !snipCardWindow.isDestroyed()) {
    if (anchorRect) {
      snipCardWindow.setBounds(bounds, true)
    }
    try {
      snipCardWindow.setAlwaysOnTop(true, 'floating')
      snipCardWindow.setContentProtection(Boolean(storedConfig.privacySettings.enabled))
    } catch {
      // Ignore platform window quirks.
    }
    if (snipCardWindow.isMinimized()) snipCardWindow.restore()
    snipCardWindow.show()
    snipCardWindow.focus()
    snipCardWindow.webContents.send('neura-event', {
      channel: 'snip_state',
      payload: currentSnipCardState,
    } satisfies DesktopEvent)
    return snipCardWindow
  }

  const { url, isTrusted } = resolveRendererWindowTarget('snip-card')
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 380,
    minHeight: 420,
    resizable: true,
    frame: false,
    hasShadow: true,
    alwaysOnTop: true,
    backgroundColor: '#12151c',
    title: 'NEURA Quick Snip',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: join(__dirname, 'preload.cjs'),
    },
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrusted(targetUrl)) {
      event.preventDefault()
    }
  })

  try {
    win.setAlwaysOnTop(true, 'floating')
    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    }
    win.setContentProtection(Boolean(storedConfig.privacySettings.enabled))
  } catch {
    // Ignore platform window quirks.
  }

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show()
      win.focus()
      win.webContents.send('neura-event', {
        channel: 'snip_state',
        payload: currentSnipCardState,
      } satisfies DesktopEvent)
    }
  })

  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('neura-event', {
        channel: 'snip_state',
        payload: currentSnipCardState,
      } satisfies DesktopEvent)
    }
  })

  win.on('closed', () => {
    if (snipCardWindow === win) {
      snipCardWindow = null
    }
  })

  snipCardWindow = win
  void win.loadURL(url)
  return win
}

async function startRegionSnipFlow(
  mode: SnipMode = 'research',
  question?: string,
): Promise<{ ok: true; captureId: string }> {
  const capture = await captureActiveDisplayForSnip()
  pendingSnipCapture = capture
  currentSnipCardState = {
    ...currentSnipCardState,
    mode,
    ...(question ? { question } : {}),
  }
  openSnipSelectorWindow(capture)
  return { ok: true, captureId: capture.captureId }
}

async function runSnipAnalysis(params: {
  croppedImage: string
  mode: SnipMode
  question?: string
  previousAnswer?: string
}): Promise<SnipAnalysisResult> {
  const geminiKey = getGeminiKey()
  const configuredModel = storedConfig.model?.trim() || undefined
  const isOllamaConfigured = storedConfig.provider === 'ollama' && Boolean(configuredModel)
  const startedAt = Date.now()

  const recordSuccess = (result: SnipAnalysisResult, providerName: string) => {
    if (providerName === 'gemini') {
      healthMonitor.recordSuccess('gemini', result.latencyMs)
    }
    auditLogStore?.append({
      category: 'vision',
      title: `Quick Snip (${result.category})`,
      summary: `${result.mode} mode via ${result.model} (${result.latencyMs}ms, ${result.citations.length} source${result.citations.length === 1 ? '' : 's'}).`,
      status: 'completed',
      durationMs: result.latencyMs,
    })
  }

  if (isOllamaConfigured) {
    try {
      const result = await analyzeSnipImage({
        croppedImage: params.croppedImage,
        mode: params.mode,
        question: params.question,
        previousAnswer: params.previousAnswer,
        ollamaModel: configuredModel,
      })
      recordSuccess(result, 'ollama')
      return result
    } catch (ollamaErr) {
      if (!geminiKey) {
        const errMsg = ollamaErr instanceof Error ? ollamaErr.message : 'Snip analysis failed.'
        auditLogStore?.append({
          category: 'vision',
          title: 'Quick Snip failed',
          summary: errMsg,
          status: 'failed',
          durationMs: Date.now() - startedAt,
        })
        throw ollamaErr
      }
      // Fall back to Gemini when local Ollama vision model fails and a Gemini key is available.
    }
  }

  try {
    const result = await analyzeSnipImage({
      croppedImage: params.croppedImage,
      mode: params.mode,
      question: params.question,
      previousAnswer: params.previousAnswer,
      geminiApiKey: geminiKey || undefined,
      geminiModel: storedConfig.provider === 'gemini' ? configuredModel : undefined,
      ollamaModel: isOllamaConfigured ? configuredModel : undefined,
    })
    recordSuccess(result, geminiKey ? 'gemini' : 'offline')
    return result
  } catch (err) {
    if (geminiKey) {
      healthMonitor.recordFailure('gemini', err)
    }
    const errMsg = err instanceof Error ? err.message : 'Snip analysis failed.'
    auditLogStore?.append({
      category: 'vision',
      title: 'Quick Snip failed',
      summary: errMsg,
      status: 'failed',
      durationMs: Date.now() - startedAt,
    })
    throw err
  }
}

function createWindow(): BrowserWindow {
  const devUrl = resolveDevUrl()
  const uiIndexPath = join(__dirname, 'ui/index.html')
  const allowedFileUrl = pathToFileURL(uiIndexPath).href

  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 980,
    minHeight: 660,
    backgroundColor: '#f7f7f4',
    title: 'NEURA',
    show: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
      preload: join(__dirname, 'preload.cjs'),
    },
  })

  const trustedPage = (url: string) =>
    devUrl ? new URL(url).origin === devUrl.origin : url.split('#')[0] === allowedFileUrl

  win.webContents.session.setDisplayMediaRequestHandler((request, respond) => {
    const authorized = () => !win.isDestroyed() && request.videoRequested &&
      !request.audioRequested && request.userGesture && request.frame === win.webContents.mainFrame &&
      trustedPage(win.webContents.getURL())
    void selectCaptureSource(
      authorized,
      () => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } }),
      (sources) => new Promise<number | null>((resolve) => {
        const menu = Menu.buildFromTemplate([
          { label: 'Choose what to share with NEURA', enabled: false },
          ...sources.map((source, i) => ({ label: source.name || 'Untitled window', click: () => resolve(i) })),
          { type: 'separator' },
          { label: 'Cancel', click: () => resolve(null) },
        ])
        menu.popup({ window: win, callback: () => setImmediate(() => resolve(null)) })
      }),
    ).then(source => respond(source ? { video: source } : null), () => respond(null))
      .catch(() => { /* The requesting frame may have been destroyed. */ })
  }, { useSystemPicker: true })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const allowed = trustedPage(targetUrl)
    if (!allowed) {
      event.preventDefault()
    }
  })

  applyWindowMode(storedConfig.windowMode, win)

  win.once('ready-to-show', () => {
    win.show()
  })

  if (devUrl) {
    void win.loadURL(devUrl.href)
  } else {
    void win.loadFile(uiIndexPath)
  }

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  mainWindow = win
  applyScreenSharePrivacy(Boolean(storedConfig.privacySettings.enabled))
  return win
}

const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAPklEQVR4nGNgGOzgPxRTpJksQ9A1k2QINg1EG4LLZqJcgq4Amya8hlBsAMVewOUSomwm1iUkAYo0oxsyiAEAYRlLtWilz1UAAAAASUVORK5CYII='

function switchWindowModeFromTray(mode: WindowMode): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
  }
  storedConfig.windowMode = mode
  applyWindowMode(mode)
  applyScreenSharePrivacy(Boolean(storedConfig.privacySettings.enabled))
  void persistConfig().catch(() => {})
  emitDesktopEvent({ channel: 'mode', mode })
  revealWindow()
}

function refreshTrayMenu(): void {
  if (!appTray || appTray.isDestroyed()) return
  const privacyShortcuts = storedConfig.privacySettings.shortcuts
  const privacyEnabled = Boolean(storedConfig.privacySettings.enabled)
  const cleanShareActive = cleanShareRuntime.active
  const shadowStatus = shadowManager.getState().status
  const shadowActive = shadowStatus === 'observing' || shadowStatus === 'paused'

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Quick Snip Region (⌘⇧A)',
      click: () => {
        void startRegionSnipFlow('research').catch((err) => {
          const message =
            err instanceof Error ? err.message : 'Unable to start region snip.'
          emitSnipState({
            ...currentSnipCardState,
            status: 'error',
            error: message,
          })
          openOrFocusSnipCardWindow()
        })
      },
    },
    {
      label: shadowActive
        ? 'Finish Shadow Mode (Review Steps)'
        : 'Start Shadow Mode (Watch Me Work)',
      click: () => {
        if (shadowActive) {
          stopShadowWatchers()
          const next = shadowManager.finish()
          emitShadowState(next)
          revealWindow()
        } else {
          void startShadowSession({})
            .then((state) => {
              auditLogStore?.append({
                category: 'workflow',
                title: 'Shadow Mode started',
                summary: `Started passive Shadow Mode observation on ${state.surface} from system tray.`,
                status: 'info',
                surface: state.surface,
              })
            })
            .catch(() => {})
        }
      },
    },
    {
      label: 'Toggle Floating HUD (⌘⇧Space)',
      click: () => {
        switchWindowModeFromTray('overlay')
      },
    },
    {
      label: 'Open Full Dashboard',
      click: () => {
        switchWindowModeFromTray('dashboard')
      },
    },
    {
      label: `Instant Hide / Show (${privacyShortcuts.hideAssistant})`,
      click: () => {
        toggleInstantStealthHide()
      },
    },
    { type: 'separator' },
    {
      label: `Privacy Mode (${privacyShortcuts.togglePrivacy})`,
      type: 'checkbox',
      checked: privacyEnabled,
      click: () => {
        const nextEnabled = !Boolean(storedConfig.privacySettings.enabled)
        storedConfig.privacySettings = mergePrivacySettings(storedConfig.privacySettings, {
          enabled: nextEnabled,
        })
        applyScreenSharePrivacy(nextEnabled)
        void persistConfig().catch(() => {})
        auditLogStore?.append({
          category: 'system',
          title: nextEnabled ? 'Privacy Mode enabled' : 'Privacy Mode disabled',
          summary: nextEnabled
            ? 'Enabled Privacy Mode content protection from system tray.'
            : 'Disabled Privacy Mode content protection from system tray.',
          status: 'info',
        })
        emitPrivacyState()
      },
    },
    {
      label: cleanShareActive ? 'Stop Clean Share' : 'Start Clean Share',
      click: () => {
        if (cleanShareRuntime.active) {
          void stopCleanShareInternal('Stopped from system tray')
        } else {
          void startCleanShareInternal()
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Emergency Stop (⌘⇧⎋)',
      click: () => {
        void triggerEmergencyStop()
      },
    },
    { type: 'separator' },
    {
      label: 'Quit NEURA',
      click: () => {
        desktopTeachWatcher.stop()
        stopShadowWatchers()
        shadowManager.discard()
        hideScreenSpotlight(true)
        closeSnipWindows()
        workflowScheduler?.stop()
        appTray?.destroy()
        appTray = null
        void Promise.allSettled([
          cleanShareProcess?.dispose(),
          releaseActiveDriver(),
          localRuntimeInstance?.shutdown(),
        ]).finally(() => {
          globalShortcut.unregisterAll()
          app.quit()
        })
      },
    },
  ])
  appTray.setContextMenu(contextMenu)
}

function createTray(): void {
  try {
    if (appTray) {
      appTray.destroy()
      appTray = null
    }
    const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL)
    if (process.platform === 'darwin') {
      icon.setTemplateImage(true)
    }
    const tray = new Tray(icon)
    tray.setToolTip('NEURA - Autonomous Desktop Assistant')
    if (process.platform === 'darwin') {
      tray.setTitle('NEURA')
    }
    appTray = tray
    refreshTrayMenu()
  } catch {
    // Ignore tray creation errors in headless or non-GUI environments.
    appTray = null
  }
}

async function stopTeachInternal(): Promise<RecordedEvent[]> {
  desktopTeachWatcher.stop()
  if (!teachRecording && !desktopTeachActive) return recordedEvents
  teachRecording = false
  desktopTeachActive = false
  desktopTeachPaused = false
  if (isBrowserDriver(activeDriver)) {
    try {
      const stopped = await activeDriver.stopRecording()
      if (Array.isArray(stopped) && stopped.length > 0) {
        const seen = new Set(stopped.map((e) => e.id))
        const merged = [...stopped, ...desktopRecordedEvents.filter((e) => !seen.has(e.id))].sort(
          (a, b) => a.timestamp - b.timestamp,
        )
        recordedEvents = merged
      }
    } catch {
      // Driver may already be closed; preserve captured events in memory.
    }
  }
  return recordedEvents
}

async function triggerEmergencyStop(): Promise<void> {
  desktopTeachWatcher.stop()
  stopShadowWatchers()
  emitShadowState(shadowManager.discard())
  hideScreenSpotlight()
  closeSnipWindows()
  emitDesktopEvent({ channel: 'emergency', message: 'Emergency stop triggered.' })
  auditLogStore?.append({
    category: 'safety',
    title: 'Emergency Stop activated',
    summary: 'Halted active automation, vision operator, workflows, and paused scheduled tasks.',
    status: 'stopped',
  })
  session.stop()
  if (activeWorkflowControl) {
    activeWorkflowControl.stop()
    activeWorkflowControl = null
  }
  if (activePlanControl) {
    activePlanControl.stop()
    activePlanControl = null
  }
  if (activeOrchestratorControl) {
    activeOrchestratorControl.stop()
    activeOrchestratorControl = null
  }
  if (activeVisionControl) {
    activeVisionControl.stop()
    activeVisionControl = null
  }
  for (const ctrl of activeScheduleControllers) {
    ctrl.abort()
  }
  activeScheduleControllers.clear()
  workflowScheduler?.pauseAll('Emergency Stop activated')
  if (localRuntimeInstance?.isRunning) {
    await localRuntimeInstance.emergencyStop().catch(() => {})
  }
  await stopTeachInternal()
}

function registerShortcuts(): void {
  globalShortcut.unregisterAll()

  const assistantShortcut = storedConfig.shortcut.trim() || DEFAULT_SHORTCUT
  try {
    globalShortcut.register(assistantShortcut, () => {
      revealWindow()
      emitDesktopEvent({ channel: 'voice-trigger' })
    })
  } catch {
    // Ignore invalid accelerator strings; user can reconfigure in Settings.
  }

  const emergencyShortcut = storedConfig.emergencyShortcut.trim() || DEFAULT_EMERGENCY_SHORTCUT
  try {
    globalShortcut.register(emergencyShortcut, () => {
      void triggerEmergencyStop()
    })
  } catch {
    // Ignore invalid accelerator strings.
  }

  try {
    globalShortcut.register(DEFAULT_SNIP_SHORTCUT, () => {
      void startRegionSnipFlow('research').catch((err) => {
        const message =
          err instanceof Error ? err.message : 'Unable to start region snip.'
        emitSnipState({
          ...currentSnipCardState,
          status: 'error',
          error: message,
        })
        openOrFocusSnipCardWindow()
      })
    })
  } catch {
    // Ignore OS-occupied or invalid accelerator strings.
  }

  const conflicts = getPrivacyShortcutConflicts()
  const conflictingKeys = new Set(conflicts.map((c) => c.key))
  const privacyShortcuts = storedConfig.privacySettings.shortcuts

  if (
    !conflictingKeys.has('togglePrivacy') &&
    isValidAccelerator(privacyShortcuts.togglePrivacy)
  ) {
    try {
      globalShortcut.register(privacyShortcuts.togglePrivacy, () => {
        const nextEnabled = !Boolean(storedConfig.privacySettings.enabled)
        storedConfig.privacySettings = mergePrivacySettings(storedConfig.privacySettings, {
          enabled: nextEnabled,
        })
        applyScreenSharePrivacy(nextEnabled)
        void persistConfig().catch(() => {})
        auditLogStore?.append({
          category: 'system',
          title: nextEnabled ? 'Privacy Mode enabled' : 'Privacy Mode disabled',
          summary: nextEnabled
            ? 'Toggled Privacy Mode on via global shortcut.'
            : 'Toggled Privacy Mode off via global shortcut.',
          status: 'info',
        })
        emitPrivacyState()
      })
    } catch {
      // Ignore OS-occupied or invalid accelerator strings.
    }
  }

  if (
    !conflictingKeys.has('hideAssistant') &&
    isValidAccelerator(privacyShortcuts.hideAssistant)
  ) {
    try {
      globalShortcut.register(privacyShortcuts.hideAssistant, () => {
        toggleInstantStealthHide()
      })
    } catch {
      // Ignore OS-occupied or invalid accelerator strings.
    }
  }

  if (
    !conflictingKeys.has('toggleCleanShare') &&
    isValidAccelerator(privacyShortcuts.toggleCleanShare)
  ) {
    try {
      globalShortcut.register(privacyShortcuts.toggleCleanShare, () => {
        if (cleanShareRuntime.active) {
          void stopCleanShareInternal('Toggled off via global shortcut')
        } else {
          void startCleanShareInternal()
        }
      })
    } catch {
      // Ignore OS-occupied or invalid accelerator strings.
    }
  }
}

function mapMacMediaStatus(status: string): PermissionStatus {
  if (status === 'granted') return 'granted'
  if (status === 'not-determined') return 'not-determined'
  if (status === 'denied' || status === 'restricted') return 'denied'
  return 'unsupported'
}

async function detectLocalPythonRuntime(): Promise<boolean> {
  if (cachedPythonRuntime !== null) return cachedPythonRuntime
  cachedPythonRuntime = await new Promise<boolean>((resolve) => {
    execFile('python3', ['--version'], { timeout: 2_000 }, (err) => {
      resolve(!err)
    })
  })
  return cachedPythonRuntime
}

async function getSystemPermissions(): Promise<SystemPermissions> {
  const macHelperBuilt = isMacHelperBuilt()
  const localPythonRuntime = await detectLocalPythonRuntime()

  if (process.platform !== 'darwin') {
    return {
      platform: process.platform,
      screenRecording: 'unsupported',
      accessibility: 'unsupported',
      microphone: 'unsupported',
      macHelperBuilt,
      localPythonRuntime,
    }
  }

  const [macChecks, screenMedia, micMedia] = await Promise.all([
    checkMacPermissions().catch(() => ({ accessibility: false, screenRecording: false })),
    Promise.resolve(systemPreferences.getMediaAccessStatus('screen')),
    Promise.resolve(systemPreferences.getMediaAccessStatus('microphone')),
  ])

  const screenRecording: PermissionStatus = macChecks.screenRecording
    ? 'granted'
    : mapMacMediaStatus(screenMedia)
  const accessibilityTrusted =
    macChecks.accessibility || systemPreferences.isTrustedAccessibilityClient(false)
  const accessibility: PermissionStatus = accessibilityTrusted ? 'granted' : 'denied'
  const microphone: PermissionStatus = mapMacMediaStatus(micMedia)

  return {
    platform: process.platform,
    screenRecording,
    accessibility,
    microphone,
    macHelperBuilt,
    localPythonRuntime,
  }
}

function createProvider() {
  if (storedConfig.provider === 'gemini') {
    return gemini(getGeminiKey(), storedConfig.model || 'gemini-3.5-flash-lite')
  }
  if (storedConfig.provider === 'ollama') {
    return ollama(storedConfig.model)
  }
  return direct
}

function toArrayBuffer(input: unknown): ArrayBuffer {
  if (input instanceof ArrayBuffer) return input
  if (ArrayBuffer.isView(input)) {
    return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer
  }
  throw new Error('Invalid audio payload.')
}

async function releaseActiveDriver(preservePlan = false): Promise<void> {
  session.stop()
  if (activeWorkflowControl) {
    activeWorkflowControl.stop()
    activeWorkflowControl = null
  }
  if (!preservePlan && activePlanControl) {
    activePlanControl.stop()
    activePlanControl = null
  }
  if (activeOrchestratorControl) {
    activeOrchestratorControl.stop()
    activeOrchestratorControl = null
  }
  if (activeVisionControl) {
    activeVisionControl.stop()
    activeVisionControl = null
  }
  await stopTeachInternal()
  const driver = activeDriver
  activeDriver = null
  activeSurface = null
  activeTarget = null
  if (driver) {
    await driver.close().catch(() => {})
  }
}

async function connectSurface(surface: Surface, id: string, preservePlan = false): Promise<Target> {
  await releaseActiveDriver(preservePlan)
  if (surface === 'browser') {
    const driver = await openBrowser(id, { headless: false })
    const url = driver.getUrl?.() || id || undefined
    const title = (await driver.getTitle?.()) || url || 'Browser'
    activeDriver = driver
    activeSurface = 'browser'
    activeTarget = { surface: 'browser', title, url }
    return activeTarget
  }
  if (surface === 'mac') {
    const driver = await openWindow(id)
    let title = 'macOS Window'
    try {
      const windows = await listWindows()
      const matched = windows.find((w) => w.id === id)
      if (matched) title = matched.title
    } catch {
      // Fallback title if window list cannot be re-queried immediately.
    }
    activeDriver = driver
    activeSurface = 'mac'
    activeTarget = { surface: 'mac', title }
    return activeTarget
  }
  const driver = await openFolder(id)
  activeDriver = driver
  activeSurface = 'folder'
  activeTarget = { surface: 'folder', title: id }
  return activeTarget
}

async function captureInMemoryScreen(sourceId?: string): Promise<{
  id: string
  name: string
  imageDataUrl: string
  displayId?: string
  thumbnailWidth: number
  thumbnailHeight: number
}> {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 1440, height: 900 },
    fetchWindowIcons: false,
  })

  if (sources.length === 0) {
    throw new Error('No screen or window sources are available. Check Screen Recording permissions.')
  }

  let selected = sourceId ? sources.find((s) => s.id === sourceId) : undefined
  if (!selected && sourceId) {
    selected = sources.find((s) => s.id.startsWith('screen:') && s.display_id === sourceId)
  }
  if (sourceId && !selected && /^(?:screen|window):/.test(sourceId)) {
    throw new Error(
      'Selected screen or window is no longer available. Refresh sources and try again.',
    )
  }
  if (!selected) {
    selected = sources.find((s) => s.id.startsWith('screen:')) ?? sources[0]!
  }

  const thumbSize = selected.thumbnail.getSize()

  // Strictly in-memory data URL; never saved to disk.
  return {
    id: selected.id,
    name: selected.name,
    imageDataUrl: selected.thumbnail.toDataURL(),
    displayId: selected.display_id || undefined,
    thumbnailWidth: thumbSize.width,
    thumbnailHeight: thumbSize.height,
  }
}

const SPOTLIGHT_QUESTION_PATTERN =
  /\b(where|find|locate|highlight|point|which\s+option|answer|correct\s+option)\b/i

async function captureAndAnalyzeScreen(params: {
  sourceId?: string
  question?: string
  useModel?: boolean
  signal?: AbortSignal
}): Promise<ScreenAnalysis> {
  const captured = await captureInMemoryScreen(params.sourceId)

  let controls: Observation['controls'] | undefined
  let visibleText: string | undefined
  if (
    activeDriver &&
    !session.active &&
    !activeWorkflowControl &&
    !activeOrchestratorControl &&
    !activeVisionControl
  ) {
    const obs = await activeDriver.observe(false, AbortSignal.timeout(3_500)).catch(() => null)
    if (obs) {
      controls = obs.controls
      visibleText = obs.text
    }
  }

  const effective = resolveEffectiveAiConfig(params.useModel)
  const usesGemini = effective.provider === 'gemini' && Boolean(effective.apiKey)
  const analyzeStartedAt = Date.now()
  let analysis: ScreenAnalysis
  try {
    analysis = await analyzeScreen({
      sourceName: captured.name,
      image: captured.imageDataUrl,
      question: params.question,
      controls,
      visibleText,
      provider: effective.provider,
      model: effective.model,
      apiKey: effective.apiKey,
      signal: params.signal,
    })
    if (usesGemini) {
      healthMonitor.recordSuccess('gemini', Date.now() - analyzeStartedAt)
    }
  } catch (err) {
    if (usesGemini) {
      healthMonitor.recordFailure('gemini', err)
      if (!params.signal?.aborted) {
        // Fall back gracefully to Local Inspector when Gemini Vision fails (e.g. quota, overload, network)
        analysis = await analyzeScreen({
          sourceName: captured.name,
          image: captured.imageDataUrl,
          question: params.question,
          controls,
          visibleText,
          provider: 'direct',
          signal: params.signal,
        })
      } else {
        throw err
      }
    } else {
      throw err
    }
  }

  if (params.question && SPOTLIGHT_QUESTION_PATTERN.test(params.question)) {
    const topEl = analysis.elements.find(
      (el) => el.bounds && el.bounds.width > 0 && el.bounds.height > 0,
    )
    if (topEl?.bounds) {
      try {
        const allDisplays = screen.getAllDisplays()
        const matchedDisplay = captured.displayId
          ? allDisplays.find((d) => String(d.id) === String(captured.displayId))
          : undefined
        const targetDisplay = matchedDisplay ?? screen.getPrimaryDisplay()
        const dispBounds = targetDisplay.bounds
        const scaleX =
          captured.thumbnailWidth > 0 ? dispBounds.width / captured.thumbnailWidth : 1
        const scaleY =
          captured.thumbnailHeight > 0 ? dispBounds.height / captured.thumbnailHeight : 1
        const width = Math.round(topEl.bounds.width * scaleX)
        const height = Math.round(topEl.bounds.height * scaleY)
        const x = Math.round(dispBounds.x + (topEl.bounds.x + topEl.bounds.width / 2) * scaleX)
        const y = Math.round(dispBounds.y + (topEl.bounds.y + topEl.bounds.height / 2) * scaleY)

        showScreenSpotlight({
          x,
          y,
          width,
          height,
          label: topEl.label,
          tone: /answer|option/i.test(params.question) ? 'answer' : 'guide',
          durationMs: 3200,
        })
      } catch {
        // Ignore spotlight display errors; still return the completed analysis.
      }
    }
  }

  return analysis
}

async function launchApprovedMacApp(appName: string): Promise<void> {
  if (!(APPROVED_APPS as readonly string[]).includes(appName)) {
    throw new Error(`Application "${appName}" is not in the approved allowlist.`)
  }
  await new Promise<void>((resolve, reject) => {
    execFile('/usr/bin/open', ['-a', appName], { timeout: 5_000 }, (err) => {
      if (err) {
        reject(new Error(`Unable to launch ${appName}.`))
      } else {
        resolve()
      }
    })
  })
}

const MAC_CHROMIUM_TAB_SCRIPT = (appName: 'Brave Browser' | 'Google Chrome') => `
on run argv
  set targetQuery to item 1 of argv
  tell application "${appName}"
    activate
    set tabTitles to {}
    repeat with w in windows
      set tabIndex to 0
      repeat with t in tabs of w
        set tabIndex to tabIndex + 1
        set tTitle to ""
        set tUrl to ""
        try
          set tTitle to (title of t as text)
        end try
        try
          set tUrl to (URL of t as text)
        end try
        set end of tabTitles to tTitle
        ignoring case
          if (tTitle contains targetQuery) or (tUrl contains targetQuery) then
            set active tab index of w to tabIndex
            set index of w to 1
            return "FOUND:" & tTitle
          end if
        end ignoring
      end repeat
    end repeat
    set AppleScript's text item delimiters to " | "
    return "NOT_FOUND:" & (tabTitles as text)
  end tell
end run
`

const MAC_SAFARI_TAB_SCRIPT = `
on run argv
  set targetQuery to item 1 of argv
  tell application "Safari"
    activate
    set tabTitles to {}
    repeat with w in windows
      repeat with t in tabs of w
        set tTitle to ""
        set tUrl to ""
        try
          set tTitle to (name of t as text)
        end try
        try
          set tUrl to (URL of t as text)
        end try
        set end of tabTitles to tTitle
        ignoring case
          if (tTitle contains targetQuery) or (tUrl contains targetQuery) then
            set current tab of w to t
            set index of w to 1
            return "FOUND:" & tTitle
          end if
        end ignoring
      end repeat
    end repeat
    set AppleScript's text item delimiters to " | "
    return "NOT_FOUND:" & (tabTitles as text)
  end tell
end run
`

const MAC_BRAVE_ACTIVE_URL_SCRIPT = `
tell application "Brave Browser"
  if (count of windows) is 0 then return ""
  set t to active tab of front window
  return (URL of t as text) & linefeed & (title of t as text)
end tell
`

const MAC_CHROME_ACTIVE_URL_SCRIPT = `
tell application "Google Chrome"
  if (count of windows) is 0 then return ""
  set t to active tab of front window
  return (URL of t as text) & linefeed & (title of t as text)
end tell
`

const MAC_SAFARI_ACTIVE_URL_SCRIPT = `
tell application "Safari"
  if (count of windows) is 0 then return ""
  set t to current tab of front window
  return (URL of t as text) & linefeed & (name of t as text)
end tell
`

async function getActiveMacBrowserUrl(appName: string): Promise<BrowserUrlInfo | null> {
  if (process.platform !== 'darwin') return null
  let script: string | null = null
  if (appName === 'Brave Browser') {
    script = MAC_BRAVE_ACTIVE_URL_SCRIPT
  } else if (appName === 'Google Chrome') {
    script = MAC_CHROME_ACTIVE_URL_SCRIPT
  } else if (appName === 'Safari') {
    script = MAC_SAFARI_ACTIVE_URL_SCRIPT
  }
  if (!script) return null

  return new Promise<BrowserUrlInfo | null>((resolve) => {
    try {
      execFile(
        '/usr/bin/osascript',
        ['-e', script],
        { timeout: 2_000, maxBuffer: 256 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(null)
            return
          }
          const lines = stdout.replace(/\r\n/g, '\n').split('\n')
          const url = (lines[0] ?? '').trim()
          if (!url) {
            resolve(null)
            return
          }
          const title = lines.slice(1).join(' ').trim()
          resolve({ url, ...(title ? { title } : {}) })
        },
      )
    } catch {
      resolve(null)
    }
  })
}

async function switchOrOpenMacBrowserTab(
  appName: string,
  query: string,
  fallbackUrl?: string,
): Promise<string> {
  if (appName !== 'Brave Browser' && appName !== 'Google Chrome' && appName !== 'Safari') {
    throw new Error(`Tab switching is supported for Brave Browser, Google Chrome, and Safari only.`)
  }
  if (process.platform !== 'darwin') {
    throw new Error('Browser tab switching currently requires macOS.')
  }

  const script =
    appName === 'Safari' ? MAC_SAFARI_TAB_SCRIPT : MAC_CHROMIUM_TAB_SCRIPT(appName)

  let output = ''
  let scriptErr: Error | null = null
  try {
    output = await new Promise<string>((resolve, reject) => {
      execFile(
        '/usr/bin/osascript',
        ['-e', script, '--', query],
        { timeout: 6_000, maxBuffer: 512 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            const raw = `${stderr || err.message || ''}`
            if (/not authorized|assistive|automation|-1743/i.test(raw)) {
              reject(
                new Error(
                  `macOS Automation permission is required to switch tabs in ${appName}. Allow NEURA/Electron in System Settings → Privacy & Security → Automation.`,
                ),
              )
              return
            }
            reject(new Error(`Unable to inspect tabs in ${appName}.`))
            return
          }
          resolve(stdout.trim())
        },
      )
    })
  } catch (err) {
    scriptErr = err instanceof Error ? err : new Error(`Unable to inspect tabs in ${appName}.`)
  }

  if (output.startsWith('FOUND:')) {
    const title = output.slice('FOUND:'.length).trim() || query
    return `Switched to tab “${title}” in ${appName}.`
  }

  if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
    await new Promise<void>((resolve, reject) => {
      execFile('/usr/bin/open', ['-a', appName, fallbackUrl], { timeout: 5_000 }, (err) => {
        if (err) reject(new Error(`Unable to open ${fallbackUrl} in ${appName}.`))
        else resolve()
      })
    })
    return `Opened ${fallbackUrl} in ${appName}.`
  }

  if (scriptErr) {
    throw scriptErr
  }

  const openList = output.startsWith('NOT_FOUND:') ? output.slice('NOT_FOUND:'.length).trim() : ''
  throw new Error(
    openList
      ? `No open tab matching “${query}” in ${appName}. Open tabs: ${openList.slice(0, 260)}`
      : `No open tab matching “${query}” found in ${appName}.`,
  )
}

async function openMacBrowserSearch(
  appName: string,
  site: string,
  query: string,
): Promise<string> {
  const browser = validateMacBrowser(appName)
  const searchUrl = buildSafeSearchUrl(site, query)
  if (process.platform !== 'darwin') {
    throw new Error('Native macOS browser search requires macOS.')
  }
  await new Promise<void>((resolve, reject) => {
    execFile('/usr/bin/open', ['-a', browser, searchUrl], { timeout: 5_000 }, (err) => {
      if (err) reject(new Error(`Unable to open ${site} search in ${browser}.`))
      else resolve()
    })
  })
  return `Opened ${site} search for “${query}” in ${browser}.`
}

const MAC_NOTES_WRITE_SCRIPT = `
on run argv
  set noteTitle to item 1 of argv
  set noteBody to item 2 of argv
  tell application "Notes"
    activate
    try
      set newNote to make new note with properties {name:noteTitle, body:noteBody}
    on error
      set newNote to make new note with properties {body:noteBody}
    end try
    set savedText to plaintext of newNote
    repeat with expectedLine in paragraphs of (item 3 of argv)
      if savedText does not contain (contents of expectedLine) then error "Could not verify note content."
    end repeat
  end tell
  return "OK"
end run
`

const MAC_TEXTEDIT_WRITE_SCRIPT = `
on run argv
  set docTitle to item 1 of argv
  set docContent to item 2 of argv
  tell application "TextEdit"
    activate
    set newDoc to make new document with properties {text:docContent}
    if (text of newDoc as text) is not docContent then error "Could not verify document content."
    try
      set name of newDoc to docTitle
    end try
  end tell
  return "OK"
end run
`

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

async function writeTextToMacNotesOrTextEdit(
  appName: 'Notes' | 'TextEdit',
  content: string,
  customTitle?: string,
): Promise<string> {
  if (appName !== 'Notes' && appName !== 'TextEdit') {
    throw new Error('Writing summaries is supported for Notes and TextEdit only.')
  }
  if (process.platform !== 'darwin') {
    throw new Error(`Writing to ${appName} currently requires macOS.`)
  }
  const cleanContent = content.trim()
  if (!cleanContent) {
    throw new Error(`Cannot write empty content to ${appName}.`)
  }

  const title = customTitle?.trim() || 'NEURA Screen Summary'
  const script = appName === 'Notes' ? MAC_NOTES_WRITE_SCRIPT : MAC_TEXTEDIT_WRITE_SCRIPT
  const payload =
    appName === 'Notes'
      ? `<h1>${escapeHtml(title)}</h1>${cleanContent
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => `<p>${escapeHtml(line)}</p>`)
          .join('')}`
      : cleanContent

  await new Promise<void>((resolve, reject) => {
    execFile(
      '/usr/bin/osascript',
      ['-e', script, '--', title, payload, cleanContent],
      { timeout: 6_000, maxBuffer: 512 * 1024 },
      (err, _stdout, stderr) => {
        if (err) {
          const raw = `${stderr || err.message || ''}`
          if (/not authorized|assistive|automation|-1743/i.test(raw)) {
            reject(
              new Error(
                `macOS Automation permission is required to write to ${appName}. Allow NEURA/Electron in System Settings → Privacy & Security → Automation.`,
              ),
            )
            return
          }
          reject(new Error(`Unable to write content to ${appName}.`))
          return
        }
        resolve()
      },
    )
  })

  return appName === 'Notes'
    ? 'Created a new note in Notes with the screen summary.'
    : 'Created a new document in TextEdit with the screen summary.'
}

function inferBrowserApp(text: string): 'Brave Browser' | 'Google Chrome' | 'Safari' {
  if (/safari/i.test(text)) return 'Safari'
  if (/chrome/i.test(text)) return 'Google Chrome'
  return 'Brave Browser'
}

function inferSearchSite(text: string): string {
  const lower = text.toLowerCase()
  for (const site of SUPPORTED_SEARCH_SITES) {
    if (new RegExp(`\\b${site}\\b`, 'i').test(lower)) return site
  }
  return 'google'
}

function createDesktopFallbackDriver(): Driver {
  return {
    async observe(image: boolean): Promise<Observation> {
      const windows = await listWindows().catch(() => [])
      const titles = windows.map((w) => w.title).filter(Boolean)
      let screenshot: string | undefined
      if (image) {
        const snap = await captureInMemoryScreen().catch(() => null)
        screenshot = snap?.imageDataUrl
      }
      return {
        title: titles[0] || 'macOS Desktop',
        text: titles.join('\n'),
        controls: [],
        ...(screenshot ? { image: screenshot } : {}),
        capturedAt: Date.now(),
      }
    },
    async act(): Promise<string> {
      return 'Desktop step completed.'
    },
    async close(): Promise<void> {},
  }
}

async function executeMacDesktopWorkflowStep(
  step: WorkflowStep,
  resolvedValue: string,
): Promise<string> {
  const actionKind = step.actionKind
  const combinedMeta = `${step.selector ?? ''} ${step.targetLabel ?? ''} ${step.title} ${step.description}`

  if (actionKind === 'open_app') {
    const directCandidate = (resolvedValue || step.targetLabel || step.selector || '').trim()
    const matchedApp =
      (APPROVED_APPS as readonly string[]).find(
        (app) => app.toLowerCase() === directCandidate.toLowerCase(),
      ) ??
      (APPROVED_APPS as readonly string[]).find((app) =>
        combinedMeta.toLowerCase().includes(app.toLowerCase()),
      ) ??
      directCandidate
    await launchApprovedMacApp(matchedApp)
    return `Launched ${matchedApp}.`
  }

  if (actionKind === 'browser_tab') {
    const browserApp = inferBrowserApp(`${step.targetLabel ?? ''} ${combinedMeta}`)
    const tabQuery =
      resolvedValue.trim() ||
      step.targetLabel?.replace(/\s+tab\s+in\s+.+$/i, '').trim() ||
      step.title
    const fallbackUrl =
      step.selector && /^https?:\/\//i.test(step.selector.trim())
        ? step.selector.trim()
        : undefined
    return switchOrOpenMacBrowserTab(browserApp, tabQuery, fallbackUrl)
  }

  if (actionKind === 'browser_search') {
    const browserApp = inferBrowserApp(`${step.targetLabel ?? ''} ${combinedMeta}`)
    const normalizedSelector = step.selector?.trim().toLowerCase() ?? ''
    const site = (SUPPORTED_SEARCH_SITES as readonly string[]).includes(normalizedSelector)
      ? normalizedSelector
      : inferSearchSite(`${step.selector ?? ''} ${step.targetLabel ?? ''} ${step.title}`)
    const query = resolvedValue.trim() || step.valueTemplate?.trim() || ''
    return openMacBrowserSearch(browserApp, site, query)
  }

  throw new Error(`Unsupported desktop workflow step action "${actionKind ?? 'unknown'}".`)
}

function buildEffectiveProvider(goal: string) {
  const baseProvider = createProvider()
  const relevantMemories = memoryStore
    .retrieveRelevant(goal)
    .filter((m) => m.approved)
    .slice(0, 5)
  const memoryLines = relevantMemories.map((m) => `[${m.category}] ${m.title}: ${m.content}`)

  if (memoryLines.length > 0 && storedConfig.provider !== 'direct') {
    return {
      next(context: Context, signal: AbortSignal) {
        const enrichedGoal = `${context.goal}\n\nUser-approved preferences & memory:\n${memoryLines.map((line) => `- ${line}`).join('\n')}`
        return baseProvider.next({ ...context, goal: enrichedGoal, memories: memoryLines }, signal)
      },
    }
  }
  return baseProvider
}

function parseShortcutKeys(params?: Record<string, unknown>): string[] {
  const rawKeys = params?.keys
  if (Array.isArray(rawKeys)) {
    return rawKeys
      .map((k) => String(k).trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 4)
  }
  const raw =
    typeof rawKeys === 'string'
      ? rawKeys
      : typeof params?.shortcut === 'string'
        ? params.shortcut
        : ''
  return raw
    .split(/[\s+,]+/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 4)
}

async function executePlanRun(
  plan: ExecutionPlan,
): Promise<{ planId: string; completed: boolean; finalResult: string }> {
  if (session.active) throw new Error('Stop the current task before executing a plan.')
  if (activeWorkflowControl) throw new Error('Stop the current workflow replay first.')
  if (activePlanControl) {
    if (activePlanControl.waiting || activePlanControl.paused) {
      activePlanControl.stop()
      activePlanControl = null
    } else {
      throw new Error('Stop the current plan execution first.')
    }
  }
  if (activeOrchestratorControl) throw new Error('Stop the current multi-agent task first.')
  if (activeVisionControl) {
    if (activeVisionControl.waiting || activeVisionControl.paused) {
      activeVisionControl.stop()
      activeVisionControl = null
    } else {
      throw new Error('Stop the current vision operator run first.')
    }
  }

  const controller = new AbortController()
  let approvalResolver: (() => void) | undefined
  let resumeResolver: (() => void) | undefined

  const emitStepEvent = (
    state: ExecutionState,
    message: string,
    opts?: {
      stepId?: string
      stepStatus?: PlanStepStatus
      detail?: string
      screenshot?: string
      finalResult?: string
      error?: string
    },
  ) => {
    emitPlanEvent({
      planId: plan.id,
      state,
      message,
      ...(opts?.stepId ? { stepId: opts.stepId } : {}),
      ...(opts?.stepStatus ? { stepStatus: opts.stepStatus } : {}),
      ...(opts?.detail ? { detail: opts.detail } : {}),
      ...(opts?.screenshot ? { screenshot: opts.screenshot } : {}),
      ...(opts?.finalResult ? { finalResult: opts.finalResult } : {}),
      ...(opts?.error ? { error: opts.error } : {}),
      timestamp: Date.now(),
    })
  }

  const control: ActiveExecutionControl = {
    controller,
    paused: false,
    waiting: false,
    approve() {
      if (control.paused || !approvalResolver) throw new Error('No pending action.')
      const resolve = approvalResolver
      approvalResolver = undefined
      control.waiting = false
      resolve()
    },
    pause() {
      if (control.paused || control.waiting) return
      control.paused = true
      emitUpdate({ phase: 'paused', message: `Paused plan "${plan.goal}" before next step` })
    },
    resume() {
      control.paused = false
      const resolve = resumeResolver
      resumeResolver = undefined
      resolve?.()
    },
    stop() {
      controller.abort()
      session.stop()
      control.waiting = false
      const approveResolve = approvalResolver
      approvalResolver = undefined
      approveResolve?.()
      control.resume()
    },
  }

  activePlanControl = control

  const waitIfPaused = async () => {
    if (control.paused) {
      await new Promise<void>((resolve) => {
        resumeResolver = resolve
      })
    }
    controller.signal.throwIfAborted()
  }

  const requestApproval = async (step: PlanStep, message: string, detail: string) => {
    control.waiting = true
    emitStepEvent('awaiting_approval', message, {
      stepId: step.id,
      stepStatus: 'awaiting_approval',
      detail,
    })
    emitUpdate({ phase: 'approval', message, detail })
    await new Promise<void>((resolve) => {
      approvalResolver = resolve
    })
    controller.signal.throwIfAborted()
  }

  const planStartedAt = Date.now()
  let currentStepId: string | undefined
  let lastCapture: { id: string; name: string; imageDataUrl: string } | null = null
  let lastAnalysis: ScreenAnalysis | null = null
  let lastScreenshot: string | undefined
  let completedWorkflowId: string | undefined
  let openedApp = ''
  let verifiedWrite: { app: string; text: string } | undefined
  let folderVerified = false
  let explicitFinalResult = ''
  const completedStepSummaries: string[] = []

  try {
    emitStepEvent('analyzing', `Preparing workspace for "${plan.goal}"`, {
      detail: `Mode: ${plan.mode} · Provider: ${plan.provider}`,
    })
    await waitIfPaused()

    emitStepEvent('planning', `Executing ${plan.steps.length}-step plan: ${plan.summary}`, {
      detail: plan.summary,
    })

    for (const step of plan.steps) {
      await waitIfPaused()
      currentStepId = step.id

      if (step.requiresApproval) {
        await requestApproval(step, `Approval required: ${step.title}`, step.detail)
      }

      const activeState: ExecutionState =
        step.tool === 'screen_capture' || step.tool === 'screen_analyze'
          ? 'analyzing'
          : step.tool === 'verify'
            ? 'verifying'
            : 'executing'

      emitStepEvent(activeState, step.title, {
        stepId: step.id,
        stepStatus: 'running',
        detail: step.detail,
        screenshot: lastScreenshot,
      })

      let stepDetail = step.detail

      switch (step.tool) {
        case 'screen_capture': {
          const sourceId =
            typeof step.params?.sourceId === 'string' ? step.params.sourceId : undefined
          lastCapture = await captureInMemoryScreen(sourceId)
          lastScreenshot = lastCapture.imageDataUrl
          stepDetail = `Captured live frame from "${lastCapture.name}" in memory.`
          break
        }

        case 'screen_analyze': {
          const question =
            typeof step.params?.question === 'string' && step.params.question.trim()
              ? step.params.question
              : plan.goal
          const sourceId =
            typeof step.params?.sourceId === 'string' ? step.params.sourceId : lastCapture?.id
          lastAnalysis = await captureAndAnalyzeScreen({
            sourceId,
            question,
            signal: controller.signal,
          })
          lastScreenshot = lastAnalysis.image
          stepDetail = lastAnalysis.answer
          break
        }

        case 'open_app': {
          const appName = typeof step.params?.app === 'string' ? step.params.app.trim() : ''
          if (!(APPROVED_APPS as readonly string[]).includes(appName)) {
            throw new Error(
              `Blocked open_app: "${appName || 'unknown'}" is not in the approved list (${APPROVED_APPS.join(', ')}).`,
            )
          }

          let launchedLive = false
          const runtimeAvailable = await detectLocalPythonRuntime()
          if (runtimeAvailable) {
            try {
              const runtime = getLocalRuntime()
              await runtime.ensureStarted({ dryRun: false })
              const res = await runtime.executeAction('open_app', { app: appName }, 8)
              if (res.ok && !res.dry_run) {
                launchedLive = true
                stepDetail = `Opened ${appName} via local runtime.`
              }
            } catch {
              // Fall back to direct allowlisted macOS launch below.
            }
          }

          if (!launchedLive) {
            if (process.platform === 'darwin') {
              await launchApprovedMacApp(appName)
              launchedLive = true
              stepDetail = `Launched approved macOS app "${appName}".`
            } else {
              stepDetail = `Recorded dry-run launch for approved app "${appName}".`
            }
          }

          await new Promise<void>((resolve) => setTimeout(resolve, 400))
          controller.signal.throwIfAborted()
          const snap = await captureInMemoryScreen().catch(() => null)
          if (snap) {
            lastCapture = snap
            lastScreenshot = snap.imageDataUrl
          }
          openedApp = launchedLive ? appName : ''
          recordDesktopTeachEvent({
            id: `evt_${Date.now()}_${randomBytes(3).toString('hex')}`,
            timestamp: Date.now(),
            surface: 'mac',
            kind: 'open_app',
            appName,
            targetLabel: appName,
            windowTitle: appName,
          })
          break
        }

        case 'type_text': {
          let text = typeof step.params?.text === 'string' ? step.params.text : ''
          if (step.params?.fromScreenSummary === true && lastAnalysis) {
            text = `${lastAnalysis.summary}\n\n${lastAnalysis.answer}`.trim()
          }
          if (!text) {
            throw new Error('type_text requires non-empty text under 2000 characters.')
          }

          const targetApp = typeof step.params?.app === 'string' ? step.params.app.trim() : openedApp
          if (
            process.platform === 'darwin' &&
            (targetApp === 'Notes' || targetApp === 'TextEdit')
          ) {
            stepDetail = await writeTextToMacNotesOrTextEdit(targetApp, text)
            verifiedWrite = { app: targetApp, text }
            await new Promise<void>((resolve) => setTimeout(resolve, 300))
            controller.signal.throwIfAborted()
            const snap = await captureInMemoryScreen().catch(() => null)
            if (snap) {
              lastCapture = snap
              lastScreenshot = snap.imageDataUrl
            }
            break
          }

          if (text.length > 2000) {
            throw new Error('type_text requires non-empty text under 2000 characters.')
          }

          const target = typeof step.params?.target === 'string' ? step.params.target : ''
          if (activeDriver && (target || !targetApp)) {
            stepDetail = await actOnControl(activeDriver, target, { kind: 'type', text }, controller.signal)
          } else if (process.platform === 'darwin' && isMacHelperBuilt()) {
            if (targetApp) {
              const foreground = await getCurrentFrontmostApp()
              if (foreground?.appName.toLowerCase() !== targetApp.toLowerCase()) {
                throw new Error(`Bring ${targetApp} to the foreground before typing.`)
              }
            }
            const pressEnter = step.params?.pressEnter === true
            stepDetail = await performDesktopType({ text, pressEnter }, controller.signal)
          } else {
            const runtimeAvailable = await detectLocalPythonRuntime()
            if (runtimeAvailable) {
              const runtime = getLocalRuntime()
              await runtime.ensureStarted({ dryRun: false })
              const res = await runtime.executeAction('type_text', { text }, 8)
              if (!res.ok) {
                throw new Error(res.error || 'Local runtime failed to type text.')
              }
              stepDetail = res.dry_run
                ? `Simulated typing "${text}" (local runtime in dry-run mode; install pyautogui for live desktop keystrokes).`
                : `Typed "${text}" into the active desktop window.`
            } else if (activeDriver) {
              stepDetail = await actOnControl(activeDriver, target, { kind: 'type', text }, controller.signal)
            } else {
              throw new Error(
                'Connect a target surface or enable Python local runtime to execute type_text.',
              )
            }
          }
          break
        }

        case 'press_shortcut': {
          const keys = parseShortcutKeys(step.params)
          if (keys.length === 0) {
            throw new Error('press_shortcut requires at least one key.')
          }
          if (process.platform === 'darwin' && isMacHelperBuilt()) {
            stepDetail = await performDesktopShortcut({ keys }, controller.signal)
          } else {
            const runtime = getLocalRuntime()
            await runtime.ensureStarted({ dryRun: false })
            const res = await runtime.executeAction('press_shortcut', { keys }, 8)
            if (!res.ok) {
              throw new Error(res.error || 'Local runtime failed to press shortcut.')
            }
            stepDetail = res.dry_run
              ? `Simulated shortcut ${keys.join('+')} (dry-run mode).`
              : `Pressed shortcut ${keys.join('+')}.`
          }
          break
        }

        case 'click': {
          const target =
            typeof step.params?.target === 'string'
              ? step.params.target
              : typeof step.params?.label === 'string'
                ? step.params.label
                : ''
          if (activeDriver && target) {
            stepDetail = await actOnControl(activeDriver, target, { kind: step.params?.doubleClick === true ? 'doubleClick' : 'click' }, controller.signal)
          } else {
            const x = typeof step.params?.x === 'number' ? step.params.x : undefined
            const y = typeof step.params?.y === 'number' ? step.params.y : undefined
            const doubleClick = step.params?.doubleClick === true
            if (process.platform === 'darwin' && isMacHelperBuilt() && x !== undefined && y !== undefined) {
              stepDetail = await performDesktopClick({ x, y, doubleClick }, controller.signal)
            } else {
              const runtime = getLocalRuntime()
              await runtime.ensureStarted({ dryRun: false })
              const res = await runtime.executeAction(
                'click',
                x !== undefined && y !== undefined ? { x, y } : {},
                8,
              )
              if (!res.ok) {
                throw new Error(res.error || 'Local runtime click action failed.')
              }
              stepDetail = res.dry_run
                ? `Simulated desktop click${target ? ` for "${target}"` : ''} (dry-run mode).`
                : `Executed desktop click${target ? ` for "${target}"` : ''}.`
            }
          }
          break
        }

        case 'scroll': {
          const direction = step.params?.direction === 'up' ? 'up' : 'down'
          if (activeDriver) {
            stepDetail = await activeDriver.act({ kind: 'scroll', direction }, controller.signal)
          } else if (process.platform === 'darwin' && isMacHelperBuilt()) {
            const amount = typeof step.params?.amount === 'number' ? step.params.amount : undefined
            stepDetail = await performDesktopScroll({ direction, amount }, controller.signal)
          } else {
            const runtime = getLocalRuntime()
            await runtime.ensureStarted({ dryRun: false })
            const res = await runtime.executeAction('scroll', { direction }, 8)
            if (!res.ok) {
              throw new Error(res.error || 'Local runtime scroll action failed.')
            }
            stepDetail = res.dry_run
              ? `Simulated scrolling ${direction} (dry-run mode).`
              : `Scrolled ${direction}.`
          }
          break
        }

        case 'browser_tab': {
          const appName =
            typeof step.params?.app === 'string' && step.params.app.trim()
              ? step.params.app.trim()
              : 'Brave Browser'
          const query =
            typeof step.params?.query === 'string' ? step.params.query.trim() : ''
          const url =
            typeof step.params?.url === 'string' && step.params.url.trim()
              ? step.params.url.trim()
              : undefined
          if (!query) {
            throw new Error('browser_tab requires a tab name or site query.')
          }
          stepDetail = await switchOrOpenMacBrowserTab(appName, query, url)
          await new Promise<void>((resolve) => setTimeout(resolve, 300))
          controller.signal.throwIfAborted()
          const snap = await captureInMemoryScreen().catch(() => null)
          if (snap) {
            lastCapture = snap
            lastScreenshot = snap.imageDataUrl
          }
          recordDesktopTeachEvent({
            id: `evt_${Date.now()}_${randomBytes(3).toString('hex')}`,
            timestamp: Date.now(),
            surface: 'mac',
            kind: 'browser_tab',
            appName,
            value: query,
            ...(url ? { url } : {}),
            targetLabel: `${query} tab in ${appName}`,
            windowTitle: appName,
          })
          break
        }

        case 'browser_search': {
          const appName =
            typeof step.params?.app === 'string' && step.params.app.trim()
              ? step.params.app.trim()
              : 'Brave Browser'
          const site =
            typeof step.params?.site === 'string' && step.params.site.trim()
              ? step.params.site.trim().toLowerCase()
              : 'google'
          const query =
            typeof step.params?.query === 'string' ? step.params.query.trim() : ''
          if (!query) {
            throw new Error('browser_search requires a non-empty search query.')
          }
          stepDetail = await openMacBrowserSearch(appName, site, query)
          await new Promise<void>((resolve) => setTimeout(resolve, 300))
          controller.signal.throwIfAborted()
          const snap = await captureInMemoryScreen().catch(() => null)
          if (snap) {
            lastCapture = snap
            lastScreenshot = snap.imageDataUrl
          }
          recordDesktopTeachEvent({
            id: `evt_${Date.now()}_${randomBytes(3).toString('hex')}`,
            timestamp: Date.now(),
            surface: 'mac',
            kind: 'browser_search',
            appName,
            site,
            value: query,
            targetLabel: `${site} search in ${appName}`,
            windowTitle: appName,
          })
          break
        }

        case 'workflow_replay': {
          const workflowId =
            typeof step.params?.workflowId === 'string' && step.params.workflowId
              ? step.params.workflowId
              : plan.matchedWorkflowId
          const workflow = workflowId
            ? workflowStore.get(workflowId) ?? CURATED_WORKFLOWS.find((w) => w.id === workflowId)
            : undefined
          if (!workflow) {
            throw new Error('Matched workflow could not be found.')
          }

          let replayDriver: Driver | null = activeDriver
          if (!replayDriver || activeSurface !== workflow.surface) {
            if (workflow.surface === 'browser') {
              await connectSurface('browser', workflow.targetUrl ?? '', true)
              replayDriver = activeDriver
            } else if (workflow.surface === 'folder') {
              const dir = await sampleFolder()
              await connectSurface('folder', dir, true)
              replayDriver = activeDriver
            } else if (workflow.surface === 'mac') {
              replayDriver = createDesktopFallbackDriver()
            } else {
              throw new Error(
                `Connect a ${workflow.surface} target before replaying "${workflow.name}".`,
              )
            }
          }

          if (!replayDriver) {
            throw new Error('No active driver available for workflow replay.')
          }

          const replayVars: Record<string, string> = { ...(plan.extractedVariables ?? {}) }
          if (step.params) {
            for (const [k, v] of Object.entries(step.params)) {
              if (k !== 'workflowId' && k !== 'workflowName' && typeof v === 'string') {
                replayVars[k] = v
              }
            }
          }

          const replayStartedAt = Date.now()
          const replayResult = await replayWorkflow({
            workflow,
            variables: replayVars,
            driver: replayDriver,
            images: false,
            executeDesktopStep: executeMacDesktopWorkflowStep,
            signal: controller.signal,
            gate: {
              emit: (evt: WorkflowRunEvent) => {
                emitDesktopEvent({ channel: 'workflow', event: evt })
              },
              wait: waitIfPaused,
              approve: async (message: string, detail: string) => {
                await requestApproval(step, message, detail)
              },
            },
          })

          workflowStore.recordRun(workflow.id)
          completedWorkflowId = workflow.id
          stepDetail = `Completed saved workflow "${workflow.name}".`
          if (!storedConfig.memorySettings.localOnly) {
            const finishedAt = Date.now()
            void tryGetConvexBridge()
              .then((bridge) =>
                bridge?.logWorkflowRun({
                  workflowId: workflow.id,
                  runId: replayResult.runId,
                  status: 'completed',
                  variables: replayVars,
                  completedSteps: replayResult.completedSteps,
                  totalSteps: workflow.steps.length,
                  summary: stepDetail,
                  startedAt: replayStartedAt,
                  finishedAt,
                }),
              )
              .catch(() => {})
          }
          break
        }

        case 'folder_organize': {
          if (!activeDriver || activeSurface !== 'folder') {
            const practicePath = await sampleFolder()
            await connectSurface('folder', practicePath, true)
          }
          if (!activeDriver) {
            throw new Error('Unable to connect a practice folder for organization.')
          }
          stepDetail = await activeDriver.act({ kind: 'organize' }, controller.signal)
          folderVerified = true
          break
        }

        case 'browser_action': {
          if (!activeDriver || activeSurface !== 'browser') {
            const targetUrl =
              typeof step.params?.url === 'string' ? step.params.url.trim() : ''
            await connectSurface('browser', targetUrl, true)
          }
          if (!activeDriver || activeSurface !== 'browser') {
            throw new Error('Unable to launch a browser tab for this browser action.')
          }
          const actionGoal =
            typeof step.params?.goal === 'string' && step.params.goal.trim()
              ? step.params.goal
              : plan.goal
          const effectiveProvider = buildEffectiveProvider(actionGoal)
          const outcome = await session.run(actionGoal, 'browser', activeDriver, effectiveProvider, false)
          if (!outcome.completed) throw new Error(outcome.reason)
          controller.signal.throwIfAborted()
          stepDetail = `Completed browser execution for "${actionGoal}".`
          break
        }

        case 'verify': {
          const expectedApp = typeof step.params?.app === 'string' ? step.params.app : ''
          const expectedText = typeof step.params?.expected === 'string' ? step.params.expected : ''

          const workflowId = step.params?.workflowId
          if (typeof workflowId === 'string') {
            if (workflowId !== completedWorkflowId) throw new Error('No successful replay for this workflow.')
            stepDetail = 'Verified completion of the requested workflow.'
          } else if (expectedApp) {
            let verifiedMsg: string | null = null
            // 1. Fast check via NSWorkspace frontmost app (works without Screen Recording permission)
            const frontmost = await getCurrentFrontmostApp().catch(() => null)
            if (
              frontmost &&
              frontmost.appName.toLowerCase() === expectedApp.toLowerCase()
            ) {
              verifiedMsg = `Verified "${expectedApp}" is active in the foreground (${frontmost.appName}).`
            }
            // 2. Fallback to macOS window list (with one short retry while app launches)
            if (!verifiedMsg) {
              try {
                verifiedMsg = verifyAppWindow(expectedApp, await listWindows())
              } catch {
                await new Promise<void>((resolve) => setTimeout(resolve, 450))
                controller.signal.throwIfAborted()
                const retryFront = await getCurrentFrontmostApp().catch(() => null)
                if (
                  retryFront &&
                  retryFront.appName.toLowerCase() === expectedApp.toLowerCase()
                ) {
                  verifiedMsg = `Verified "${expectedApp}" is active in the foreground (${retryFront.appName}).`
                } else {
                  verifiedMsg = verifyAppWindow(expectedApp, await listWindows())
                }
              }
            }
            stepDetail = verifiedMsg
          } else if (folderVerified && expectedText === 'Folder organized') {
            stepDetail = 'The folder driver verified the completed file moves.'
          } else if (verifiedWrite && [verifiedWrite.app, verifiedWrite.text].includes(expectedText)) {
            stepDetail = `Verified document content in ${verifiedWrite.app}.`
          } else if (openedApp && process.platform === 'darwin') {
            const foreground = await getCurrentFrontmostApp()
            if (foreground?.appName.toLowerCase() !== openedApp.toLowerCase()) {
              throw new Error(`Bring ${openedApp} to the foreground to verify the result.`)
            }
            const windows = (await listWindows()).filter(w => w.title.split(' - ')[0] === openedApp)
            const target = windows.find(w => w.title === openedApp + ' - ' + foreground.windowTitle)
              ?? (windows.length === 1 ? windows[0] : undefined)
            if (!target) throw new Error(`Select the ${openedApp} window to verify the result.`)
            if (expectedText && foreground.windowTitle.toLowerCase().includes(expectedText.toLowerCase())) {
              stepDetail = verifyObservedText(expectedText, { title: foreground.windowTitle, text: '', controls: [] })
            } else {
              const driver = await openWindow(target.id)
              try {
                stepDetail = verifyObservedText(expectedText, await driver.observe(false, controller.signal))
              } finally {
                await driver.close()
              }
            }
          } else if (activeDriver) {
            const observation = await activeDriver.observe(false, AbortSignal.any([
              controller.signal, AbortSignal.timeout(3500),
            ]))
            stepDetail = verifyObservedText(expectedText, observation)
          } else if (!expectedText && lastAnalysis) {
            stepDetail = `Screen analysis completed: ${lastAnalysis.summary}`
          } else {
            throw new Error('Verification needs an inspectable target. Connect the relevant window or browser tab and check its state.')
          }
          break
        }

        case 'respond': {
          if (typeof step.params?.text === 'string' && step.params.text.trim()) {
            explicitFinalResult = step.params.text.trim()
          } else if (lastAnalysis?.answer) {
            explicitFinalResult = lastAnalysis.answer
          } else if (completedStepSummaries.length > 0) {
            explicitFinalResult = completedStepSummaries[completedStepSummaries.length - 1]!
          } else {
            explicitFinalResult = plan.summary
          }
          stepDetail = explicitFinalResult
          break
        }
      }

      controller.signal.throwIfAborted()
      completedStepSummaries.push(`${step.title}: ${stepDetail}`)
      emitStepEvent(activeState, step.title, {
        stepId: step.id,
        stepStatus: 'completed',
        detail: stepDetail,
        screenshot: lastScreenshot,
      })
    }

    const finalResult =
      explicitFinalResult ||
      lastAnalysis?.answer ||
      completedStepSummaries[completedStepSummaries.length - 1] ||
      plan.summary

    emitStepEvent('completed', `Completed: ${plan.summary}`, {
      detail: finalResult,
      finalResult,
      screenshot: lastScreenshot,
    })

    auditLogStore?.append({
      category: 'plan',
      title: plan.goal,
      summary: finalResult,
      status: 'completed',
      durationMs: Date.now() - planStartedAt,
      ...(activeSurface ? { surface: activeSurface } : {}),
    })

    return { planId: plan.id, completed: true, finalResult }
  } catch (err) {
    const errorMessage = controller.signal.aborted
      ? 'Plan execution stopped.'
      : err instanceof Error
        ? err.message
        : 'Plan execution failed.'
    emitStepEvent('failed', errorMessage, {
      stepId: currentStepId,
      stepStatus: 'failed',
      error: errorMessage,
      screenshot: lastScreenshot,
    })
    auditLogStore?.append({
      category: 'plan',
      title: plan.goal,
      summary: errorMessage,
      status: controller.signal.aborted ? 'stopped' : 'failed',
      durationMs: Date.now() - planStartedAt,
      ...(activeSurface ? { surface: activeSurface } : {}),
    })
    return { planId: plan.id, completed: false, finalResult: errorMessage }
  } finally {
    if (activePlanControl === control) {
      activePlanControl = null
    }
  }
}

function startWorkflowReplay(
  workflow: WorkflowDefinition,
  variables: Record<string, string>,
  driver: Driver,
  images: boolean,
): void {
  if (session.active) throw new Error('Stop the current task before replaying a workflow.')
  if (activeWorkflowControl) {
    if (activeWorkflowControl.waiting || activeWorkflowControl.paused) {
      activeWorkflowControl.stop()
      activeWorkflowControl = null
    } else {
      throw new Error('Stop the current workflow replay first.')
    }
  }
  if (activePlanControl) throw new Error('Stop the current plan execution first.')
  if (activeOrchestratorControl) throw new Error('Stop the current multi-agent task first.')
  if (activeVisionControl) throw new Error('Stop the current vision operator run first.')

  const controller = new AbortController()
  let approvalResolver: (() => void) | undefined
  let resumeResolver: (() => void) | undefined

  const control: ActiveExecutionControl = {
    controller,
    paused: false,
    waiting: false,
    approve() {
      if (control.paused || !approvalResolver) throw new Error('No pending action.')
      const resolve = approvalResolver
      approvalResolver = undefined
      control.waiting = false
      resolve()
    },
    pause() {
      if (control.paused || control.waiting) return
      control.paused = true
      emitUpdate({ phase: 'paused', message: `Paused workflow "${workflow.name}" before next step` })
    },
    resume() {
      control.paused = false
      const resolve = resumeResolver
      resumeResolver = undefined
      resolve?.()
    },
    stop() {
      controller.abort()
      control.waiting = false
      const approveResolve = approvalResolver
      approvalResolver = undefined
      approveResolve?.()
      control.resume()
    },
  }

  activeWorkflowControl = control

  void (async () => {
    const startedAt = Date.now()
    let lastRunId = `run-${randomBytes(6).toString('hex')}`
    let verifiedSteps = 0
    try {
      const result = await replayWorkflow({
        workflow,
        variables,
        driver,
        images,
        executeDesktopStep: executeMacDesktopWorkflowStep,
        signal: controller.signal,
        gate: {
          emit: (evt: WorkflowRunEvent) => {
            lastRunId = evt.runId
            emitDesktopEvent({ channel: 'workflow', event: evt })
            if (evt.status === 'approval') {
              emitUpdate({ phase: 'approval', message: evt.message, detail: evt.detail })
            } else if (evt.status === 'running') {
              emitUpdate({ phase: 'acting', message: evt.message, detail: evt.detail })
            } else if (evt.status === 'verified' || evt.status === 'recovered') {
              verifiedSteps += 1
              emitUpdate({ phase: 'verified', message: evt.message, detail: evt.detail })
            } else if (evt.status === 'failed') {
              emitUpdate({ phase: 'failed', message: evt.message, detail: evt.detail })
            } else if (evt.status === 'stopped') {
              emitUpdate({ phase: 'stopped', message: evt.message, detail: evt.detail })
            }
          },
          wait: async () => {
            if (control.paused) {
              await new Promise<void>((resolve) => {
                resumeResolver = resolve
              })
            }
          },
          approve: async (message: string, detail: string) => {
            control.waiting = true
            emitUpdate({ phase: 'approval', message, detail })
            await new Promise<void>((resolve) => {
              approvalResolver = resolve
            })
            controller.signal.throwIfAborted()
          },
        },
      })

      if (!controller.signal.aborted) {
        const summary = `Completed workflow "${workflow.name}".`
        emitUpdate({ phase: 'complete', message: summary })
        workflowStore.recordRun(workflow.id)
        auditLogStore?.append({
          category: 'workflow',
          title: workflow.name,
          summary: `${summary} (${result.completedSteps}/${workflow.steps.length} steps)`,
          status: 'completed',
          durationMs: Date.now() - startedAt,
          surface: workflow.surface,
        })
        if (!storedConfig.memorySettings.localOnly) {
          const finishedAt = Date.now()
          void tryGetConvexBridge()
            .then((bridge) =>
              bridge?.logWorkflowRun({
                workflowId: workflow.id,
                runId: result.runId,
                status: 'completed',
                variables,
                completedSteps: result.completedSteps,
                totalSteps: workflow.steps.length,
                summary,
                startedAt,
                finishedAt,
              }),
            )
            .catch(() => {})
        }
      } else {
        const summary = `Stopped workflow "${workflow.name}".`
        emitUpdate({ phase: 'stopped', message: summary })
        auditLogStore?.append({
          category: 'workflow',
          title: workflow.name,
          summary,
          status: 'stopped',
          durationMs: Date.now() - startedAt,
          surface: workflow.surface,
        })
      }
    } catch (err) {
      const status = controller.signal.aborted ? 'stopped' : 'failed'
      const summary = controller.signal.aborted
        ? `Stopped workflow "${workflow.name}".`
        : err instanceof Error
          ? err.message
          : 'Workflow replay failed.'
      if (controller.signal.aborted) {
        emitUpdate({ phase: 'stopped', message: summary })
      } else {
        emitUpdate({ phase: 'failed', message: summary })
      }
      auditLogStore?.append({
        category: 'workflow',
        title: workflow.name,
        summary,
        status,
        durationMs: Date.now() - startedAt,
        surface: workflow.surface,
      })
      if (!storedConfig.memorySettings.localOnly) {
        const finishedAt = Date.now()
        void tryGetConvexBridge()
          .then((bridge) =>
            bridge?.logWorkflowRun({
              workflowId: workflow.id,
              runId: lastRunId,
              status,
              variables,
              completedSteps: verifiedSteps,
              totalSteps: workflow.steps.length,
              summary,
              startedAt,
              finishedAt,
            }),
          )
          .catch(() => {})
      }
    } finally {
      if (activeWorkflowControl === control) {
        activeWorkflowControl = null
      }
    }
  })()
}

async function runOrchestratedGoal(params: {
  goal: string
  images?: boolean
  maxSteps?: number
  maxRetries?: number
}): Promise<OrchestratorResult> {
  if (session.active) throw new Error('Stop the current task before starting multi-agent orchestration.')
  if (activeWorkflowControl) throw new Error('Stop the current workflow replay first.')
  if (activePlanControl) throw new Error('Stop the current plan execution first.')
  if (activeOrchestratorControl) throw new Error('Stop the current multi-agent task first.')
  if (activeVisionControl) throw new Error('Stop the current vision operator run first.')

  const controller = new AbortController()
  let approvalResolver: (() => void) | undefined
  let resumeResolver: (() => void) | undefined

  const control: ActiveExecutionControl = {
    controller,
    paused: false,
    waiting: false,
    approve() {
      if (control.paused || !approvalResolver) throw new Error('No pending action.')
      const resolve = approvalResolver
      approvalResolver = undefined
      control.waiting = false
      resolve()
    },
    pause() {
      if (control.paused || control.waiting) return
      control.paused = true
      emitUpdate({ phase: 'paused', message: `Paused orchestrated task "${params.goal}"` })
    },
    resume() {
      control.paused = false
      const resolve = resumeResolver
      resumeResolver = undefined
      resolve?.()
    },
    stop() {
      controller.abort()
      control.waiting = false
      const approveResolve = approvalResolver
      approvalResolver = undefined
      approveResolve?.()
      control.resume()
    },
  }

  activeOrchestratorControl = control

  const savedWorkflows = workflowStore.list()
  const knownIds = new Set(savedWorkflows.map((w) => w.id))
  const allWorkflows = [
    ...savedWorkflows,
    ...CURATED_WORKFLOWS.filter((w) => !knownIds.has(w.id)),
  ]
  const approvedMemories = memoryStore
    .retrieveRelevant(params.goal)
    .filter((m) => m.approved)
    .slice(0, 6)
    .map((m) => `[${m.category}] ${m.title}: ${m.content}`)

  const effectiveAi = resolveEffectiveAiConfig(true)
  const provider =
    effectiveAi.provider === 'gemini' && effectiveAi.apiKey
      ? gemini(effectiveAi.apiKey, effectiveAi.model)
      : createProvider()

  try {
    return await runMultiAgentTask({
      goal: params.goal,
      surface: activeSurface ?? 'browser',
      driver: activeDriver ?? undefined,
      provider,
      providerKind: effectiveAi.provider,
      model: effectiveAi.model,
      apiKey: effectiveAi.apiKey,
      memories: approvedMemories,
      workflows: allWorkflows,
      images: params.images ?? false,
      maxSteps: params.maxSteps,
      maxRetries: params.maxRetries,
      signal: controller.signal,
      gate: {
        emit: (event: OrchestratorEvent) => {
          emitDesktopEvent({ channel: 'orchestrator', event })
        },
        wait: async () => {
          if (control.paused) {
            await new Promise<void>((resolve) => {
              resumeResolver = resolve
            })
          }
          controller.signal.throwIfAborted()
        },
        approve: async (message: string, detail: string) => {
          control.waiting = true
          emitUpdate({ phase: 'approval', message, detail })
          await new Promise<void>((resolve) => {
            approvalResolver = resolve
          })
          controller.signal.throwIfAborted()
        },
      },
    })
  } finally {
    if (activeOrchestratorControl === control) {
      activeOrchestratorControl = null
    }
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function getCurrentFrontmostApp(signal?: AbortSignal): Promise<FrontmostAppInfo> {
  const primary = screen.getPrimaryDisplay()
  const fallback: FrontmostAppInfo = {
    appName: activeTarget?.title || 'Desktop',
    bundleId: '',
    windowTitle: activeTarget?.title || '',
    displayWidth: primary.workAreaSize.width || primary.size.width || 1440,
    displayHeight: primary.workAreaSize.height || primary.size.height || 900,
    scaleFactor: primary.scaleFactor || 1,
  }
  if (process.platform === 'darwin' && isMacHelperBuilt()) {
    try {
      return await getFrontmostApp(signal)
    } catch {
      return fallback
    }
  }
  return fallback
}

async function runVisionOperatorTask(params: {
  goal: string
  maxSteps?: number
  autoApproveSafe?: boolean
  displayId?: string
}): Promise<VisionOperatorResult> {
  if (session.active) throw new Error('Stop the current task before starting the Vision Operator.')
  if (activeWorkflowControl) throw new Error('Stop the current workflow replay first.')
  if (activePlanControl) throw new Error('Stop the current plan execution first.')
  if (activeOrchestratorControl) throw new Error('Stop the current multi-agent task first.')
  if (activeVisionControl) throw new Error('Stop the current vision operator run first.')

  const apiKey = getGeminiKey()
  if (!apiKey) {
    throw new Error(
      'Missing Gemini API key. Configure your Gemini key in Settings or set GEMINI_API_KEY in .env.local to run the autonomous Vision Computer Operator.',
    )
  }

  const controller = new AbortController()
  let approvalResolver: ((approved: boolean) => void) | undefined
  let resumeResolver: (() => void) | undefined
  const runId = `vision-${randomBytes(6).toString('hex')}`

  const control: ActiveExecutionControl = {
    controller,
    paused: false,
    waiting: false,
    approve() {
      if (control.paused || !approvalResolver) throw new Error('No pending action.')
      const resolve = approvalResolver
      approvalResolver = undefined
      control.waiting = false
      resolve(true)
    },
    pause() {
      if (control.paused || control.waiting) return
      control.paused = true
      emitUpdate({ phase: 'paused', message: `Paused Vision Operator for "${params.goal}"` })
    },
    resume() {
      control.paused = false
      const resolve = resumeResolver
      resumeResolver = undefined
      resolve?.()
    },
    stop() {
      controller.abort()
      control.waiting = false
      const resolve = approvalResolver
      approvalResolver = undefined
      resolve?.(false)
      control.resume()
    },
  }

  activeVisionControl = control

  const waitIfPaused = async () => {
    if (control.paused) {
      await new Promise<void>((resolve) => {
        resumeResolver = resolve
      })
    }
    controller.signal.throwIfAborted()
  }

  const approvedMemories = memoryStore
    .retrieveRelevant(params.goal)
    .filter((m) => m.approved)
    .slice(0, 6)
    .map((m) => `[${m.category}] ${m.title}: ${m.content}`)

  const model =
    storedConfig.provider === 'gemini' && storedConfig.model.trim()
      ? storedConfig.model.trim()
      : undefined
  const maxSteps = Math.min(12, Math.max(1, params.maxSteps ?? 8))
  let lastScreenshot: string | undefined

  const resolveDisplayMetrics = (displayId?: string) => {
    const allDisplays = screen.getAllDisplays()
    const matched = displayId ? allDisplays.find((d) => String(d.id) === displayId) : undefined
    const target = matched ?? screen.getPrimaryDisplay()
    return {
      width: target.size.width || target.workAreaSize.width || 1440,
      height: target.size.height || target.workAreaSize.height || 900,
      boundsX: target.bounds.x,
      boundsY: target.bounds.y,
    }
  }

  const executeVisionAction = async (
    action: VisionOperatorAction,
    context: {
      scaledCoords?: { x: number; y: number }
      frontmost: FrontmostAppInfo
      signal: AbortSignal
    },
  ): Promise<string> => {
    await waitIfPaused()
    context.signal.throwIfAborted()

    switch (action.action) {
      case 'open_app': {
        const appName = action.app?.trim() || ''
        await launchApprovedMacApp(appName)
        await sleepWithAbort(400, context.signal)
        return `Launched ${appName}.`
      }

      case 'browser_tab': {
        const browserApp = action.app?.trim() || inferBrowserApp(action.reason)
        const query = action.query?.trim() || action.targetLabel?.trim() || action.site?.trim() || ''
        if (!query) throw new Error('browser_tab requires a tab name or site query.')
        return switchOrOpenMacBrowserTab(browserApp, query, action.url)
      }

      case 'browser_search': {
        const browserApp = action.app?.trim() || inferBrowserApp(action.reason)
        const site = action.site?.trim().toLowerCase() || inferSearchSite(action.reason)
        const query = action.query?.trim() || action.text?.trim() || ''
        if (!query) throw new Error('browser_search requires a non-empty query.')
        return openMacBrowserSearch(browserApp, site, query)
      }

      case 'click':
      case 'double_click': {
        const doubleClick = action.action === 'double_click'
        const coords =
          context.scaledCoords ??
          scaleNormalizedCoords(
            action.x ?? 500,
            action.y ?? 500,
            context.frontmost.displayWidth,
            context.frontmost.displayHeight,
          )
        const displayMetrics = resolveDisplayMetrics(params.displayId)
        const clickX = Math.max(0, coords.x + (displayMetrics.boundsX > 0 ? displayMetrics.boundsX : 0))
        const clickY = Math.max(0, coords.y + (displayMetrics.boundsY > 0 ? displayMetrics.boundsY : 0))

        try {
          showScreenSpotlight({
            x: clickX,
            y: clickY,
            label: action.targetLabel || 'Click target',
            tone: 'act',
            durationMs: 1800,
          })
        } catch {
          // Never block clicking if the spotlight overlay encounters a display quirk.
        }

        if (process.platform === 'darwin' && isMacHelperBuilt()) {
          return performDesktopClick({ x: clickX, y: clickY, doubleClick }, context.signal)
        }
        if (activeDriver && action.targetLabel) {
          return activeDriver.act(
            { kind: doubleClick ? 'doubleClick' : 'click', target: action.targetLabel },
            context.signal,
          )
        }
        const runtime = getLocalRuntime()
        await runtime.ensureStarted({ dryRun: false })
        const res = await runtime.executeAction('click', { x: clickX, y: clickY }, 8)
        if (!res.ok) throw new Error(res.error || 'Desktop click failed.')
        return `${doubleClick ? 'Double-clicked' : 'Clicked'} (${clickX}, ${clickY}).`
      }

      case 'type_text': {
        const text = action.text ?? ''
        const pressEnter = action.pressEnter === true
        if (process.platform === 'darwin' && isMacHelperBuilt()) {
          return performDesktopType({ text, pressEnter }, context.signal)
        }
        const runtime = getLocalRuntime()
        await runtime.ensureStarted({ dryRun: false })
        const res = await runtime.executeAction('type_text', { text }, 8)
        if (!res.ok) throw new Error(res.error || 'Desktop typing failed.')
        return `Typed "${text}".`
      }

      case 'press_shortcut': {
        const keys = action.keys ?? []
        if (process.platform === 'darwin' && isMacHelperBuilt()) {
          return performDesktopShortcut({ keys }, context.signal)
        }
        const runtime = getLocalRuntime()
        await runtime.ensureStarted({ dryRun: false })
        const res = await runtime.executeAction('press_shortcut', { keys }, 8)
        if (!res.ok) throw new Error(res.error || 'Desktop shortcut failed.')
        return `Pressed shortcut ${keys.join('+')}.`
      }

      case 'scroll': {
        const direction = action.direction === 'up' ? 'up' : 'down'
        const amount = action.amount
        if (process.platform === 'darwin' && isMacHelperBuilt()) {
          return performDesktopScroll({ direction, amount }, context.signal)
        }
        if (activeDriver) {
          return activeDriver.act({ kind: 'scroll', direction }, context.signal)
        }
        const runtime = getLocalRuntime()
        await runtime.ensureStarted({ dryRun: false })
        const res = await runtime.executeAction('scroll', { direction }, 8)
        if (!res.ok) throw new Error(res.error || 'Desktop scroll failed.')
        return `Scrolled ${direction}.`
      }

      case 'wait': {
        const ms = Math.min(2500, Math.max(200, Math.round(action.ms ?? 800)))
        await sleepWithAbort(ms, context.signal)
        return `Waited ${ms}ms for UI to settle.`
      }

      default:
        return `Handled ${action.action}.`
    }
  }

  const visionStartedAt = Date.now()
  try {
    const result = await runVisionOperatorLoop({
      runId,
      goal: params.goal,
      maxSteps,
      autoApproveSafe: params.autoApproveSafe === true,
      apiKey,
      model,
      memories: approvedMemories,
      signal: controller.signal,
      captureScreen: async (signal) => {
        await waitIfPaused()
        signal.throwIfAborted()
        const snap = await captureInMemoryScreen(params.displayId)
        lastScreenshot = snap.imageDataUrl
        const metrics = resolveDisplayMetrics(params.displayId ?? snap.displayId)
        return {
          image: snap.imageDataUrl,
          sourceName: snap.name,
          displayWidth: metrics.width,
          displayHeight: metrics.height,
        }
      },
      getFrontmost: async (signal) => {
        await waitIfPaused()
        return getCurrentFrontmostApp(signal)
      },
      executeAction: executeVisionAction,
      requestApproval: async () => {
        control.waiting = true
        const approved = await new Promise<boolean>((resolve) => {
          approvalResolver = resolve
        })
        if (controller.signal.aborted) return false
        return approved
      },
      onEvent: (evt) => {
        const stepId = evt.step > 0 ? `vision-step-${evt.step}` : undefined
        const actionDetail = evt.action
          ? `${evt.action.action}${evt.action.targetLabel ? ` → ${evt.action.targetLabel}` : ''}${evt.detail ? `: ${evt.detail}` : ''}`
          : evt.detail

        const stateMap: Record<typeof evt.phase, { plan: ExecutionState; step: PlanStepStatus; update: Update['phase'] }> = {
          observing: { plan: 'analyzing', step: 'running', update: 'observing' },
          deciding: { plan: 'planning', step: 'running', update: 'planning' },
          awaiting_approval: { plan: 'awaiting_approval', step: 'awaiting_approval', update: 'approval' },
          blocked: { plan: 'failed', step: 'failed', update: 'failed' },
          executing: { plan: 'executing', step: 'running', update: 'acting' },
          verifying: { plan: 'verifying', step: 'completed', update: 'verified' },
          completed: { plan: 'completed', step: 'completed', update: 'complete' },
          needs_user: { plan: 'awaiting_approval', step: 'awaiting_approval', update: 'paused' },
          failed: { plan: 'failed', step: 'failed', update: 'failed' },
          cancelled: { plan: 'failed', step: 'failed', update: 'stopped' },
        }
        const mapped = stateMap[evt.phase]

        emitPlanEvent({
          planId: evt.runId,
          state: mapped.plan,
          ...(stepId ? { stepId } : {}),
          stepStatus: mapped.step,
          message: evt.message,
          ...(actionDetail ? { detail: actionDetail } : {}),
          ...(lastScreenshot ? { screenshot: lastScreenshot } : {}),
          ...(evt.phase === 'completed' ? { finalResult: evt.message } : {}),
          ...(evt.phase === 'failed' || evt.phase === 'blocked' || evt.phase === 'cancelled'
            ? { error: evt.message }
            : {}),
          timestamp: evt.timestamp,
        })
        emitUpdate({
          phase: mapped.update,
          message: evt.message,
          ...(actionDetail ? { detail: actionDetail } : {}),
        })
      },
    })
    const visionAuditStatus =
      result.status === 'completed'
        ? 'completed'
        : result.status === 'cancelled'
          ? 'stopped'
          : result.status === 'needs_user'
            ? 'info'
            : 'failed'
    auditLogStore?.append({
      category: 'vision',
      title: params.goal,
      summary: `${result.summary} (${result.stepsExecuted} step${result.stepsExecuted === 1 ? '' : 's'})`,
      status: visionAuditStatus,
      durationMs: Date.now() - visionStartedAt,
    })
    return result
  } catch (err) {
    auditLogStore?.append({
      category: 'vision',
      title: params.goal,
      summary: controller.signal.aborted
        ? 'Vision operator cancelled.'
        : err instanceof Error
          ? err.message
          : 'Vision operator failed.',
      status: controller.signal.aborted ? 'stopped' : 'failed',
      durationMs: Date.now() - visionStartedAt,
    })
    throw err
  } finally {
    if (activeVisionControl === control) {
      activeVisionControl = null
    }
  }
}

async function handleScheduledWorkflowTrigger(
  schedule: WorkflowSchedule,
): Promise<{ ok: boolean; summary: string }> {
  const startedAt = Date.now()
  const workflow =
    workflowStore.list().find((w) => w.id === schedule.workflowId) ??
    CURATED_WORKFLOWS.find((w) => w.id === schedule.workflowId)
  if (!workflow) {
    const summary = `Scheduled workflow "${schedule.workflowName}" not found.`
    emitUpdate({ phase: 'failed', message: summary })
    auditLogStore?.append({
      category: 'schedule',
      title: schedule.workflowName,
      summary,
      status: 'failed',
      durationMs: Date.now() - startedAt,
    })
    return { ok: false, summary }
  }

  if (
    session.active ||
    activeWorkflowControl ||
    activePlanControl ||
    activeOrchestratorControl ||
    activeVisionControl
  ) {
    const summary = `Skipped scheduled workflow "${workflow.name}" because another task is running.`
    emitUpdate({ phase: 'paused', message: summary })
    auditLogStore?.append({
      category: 'schedule',
      title: workflow.name,
      summary,
      status: 'info',
      durationMs: Date.now() - startedAt,
      surface: workflow.surface,
    })
    return { ok: false, summary }
  }

  const controller = new AbortController()
  activeScheduleControllers.add(controller)
  let ownedDriver: Driver | null = null

  try {
    emitUpdate({
      phase: 'acting',
      message: `Running scheduled workflow "${workflow.name}"`,
      detail: `Schedule ${schedule.id} (${schedule.mode})`,
    })

    let replayDriver: Driver
    if (workflow.surface === 'mac') {
      replayDriver = createDesktopFallbackDriver()
    } else if (activeDriver && activeSurface === workflow.surface) {
      replayDriver = activeDriver
    } else if (workflow.surface === 'browser') {
      ownedDriver = await openBrowser(workflow.targetUrl ?? '', { headless: false })
      replayDriver = ownedDriver
    } else if (workflow.surface === 'folder') {
      ownedDriver = await openFolder(await sampleFolder())
      replayDriver = ownedDriver
    } else {
      replayDriver = createDesktopFallbackDriver()
    }

    const result = await replayWorkflow({
      workflow,
      variables: schedule.variables ?? {},
      driver: replayDriver,
      images: false,
      executeDesktopStep: executeMacDesktopWorkflowStep,
      signal: controller.signal,
      gate: {
        emit: (evt: WorkflowRunEvent) => {
          emitDesktopEvent({ channel: 'workflow', event: evt })
        },
        wait: async () => {
          controller.signal.throwIfAborted()
        },
        approve: async (message: string, detail: string) => {
          emitUpdate({
            phase: 'approval',
            message: `Scheduled run paused: ${message}`,
            detail: `${detail} (Scheduled workflows never auto-approve risky steps.)`,
          })
          throw new Error(
            `Scheduled run stopped: "${message}" requires manual user approval.`,
          )
        },
      },
    })

    workflowStore.recordRun(workflow.id)
    const summary = `Completed scheduled workflow "${workflow.name}" (${result.completedSteps}/${workflow.steps.length} steps).`
    emitUpdate({ phase: 'complete', message: summary })
    auditLogStore?.append({
      category: 'schedule',
      title: workflow.name,
      summary,
      status: 'completed',
      durationMs: Date.now() - startedAt,
      surface: workflow.surface,
    })
    return { ok: true, summary }
  } catch (err) {
    const summary = controller.signal.aborted
      ? `Scheduled workflow "${workflow.name}" stopped.`
      : err instanceof Error
        ? err.message
        : `Scheduled workflow "${workflow.name}" failed.`
    emitUpdate({
      phase: controller.signal.aborted ? 'stopped' : 'failed',
      message: summary,
    })
    auditLogStore?.append({
      category: 'schedule',
      title: workflow.name,
      summary,
      status: controller.signal.aborted ? 'stopped' : 'failed',
      durationMs: Date.now() - startedAt,
      surface: workflow.surface,
    })
    return { ok: false, summary }
  } finally {
    activeScheduleControllers.delete(controller)
    if (ownedDriver) {
      await ownedDriver.close().catch(() => {})
    }
  }
}

let convexBridgeSession: { endpoint: string; bridge: NeuraConvexBridge } | null = null
let backupInProgress = false

async function ensureSyncSessionToken(): Promise<string> {
  const existingEncrypted =
    decryptSecret(storedConfig.encryptedSyncSessionToken) ||
    decryptSecret(storedConfig.encryptedBackupToken)
  if (existingEncrypted && /^[a-f0-9]{64}$/i.test(existingEncrypted)) {
    return existingEncrypted
  }
  if (storedConfig.encryptedSyncSessionToken || storedConfig.encryptedBackupToken) {
    throw new Error('Unlock the system keychain to access this backup.')
  }
  if (storedConfig.syncSessionToken && /^[a-f0-9]{64}$/i.test(storedConfig.syncSessionToken)) {
    const existingPlain = storedConfig.syncSessionToken
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = encryptSecret(existingPlain)
      if (encrypted) {
        storedConfig.encryptedSyncSessionToken = encrypted
        delete storedConfig.syncSessionToken
        await persistConfig().catch(() => {})
      }
    }
    return existingPlain
  }
  const token = randomBytes(32).toString('hex')
  const encrypted = encryptSecret(token)
  if (encrypted) {
    storedConfig.encryptedSyncSessionToken = encrypted
    delete storedConfig.syncSessionToken
  } else {
    storedConfig.syncSessionToken = token
  }
  try {
    await persistConfig()
  } catch (error) {
    delete storedConfig.encryptedSyncSessionToken
    delete storedConfig.syncSessionToken
    throw error
  }
  return token
}

async function getConvexBridge(): Promise<NeuraConvexBridge> {
  const rawUrl = getConvexUrl()
  if (!rawUrl) {
    throw new Error('Convex cloud URL is not configured (set VITE_CONVEX_URL in .env.local).')
  }
  const endpoint = backupEndpoint(rawUrl)
  if (convexBridgeSession && convexBridgeSession.endpoint === endpoint) {
    return convexBridgeSession.bridge
  }
  const token = await ensureSyncSessionToken()
  const bridge = new NeuraConvexBridge({
    convexUrl: endpoint,
    token,
    workflows: workflowStore,
    memories: memoryStore,
    isCloudBackupEnabled: () => !storedConfig.memorySettings.localOnly,
  })
  convexBridgeSession = { endpoint, bridge }
  return bridge
}

async function tryGetConvexBridge(): Promise<NeuraConvexBridge | null> {
  const rawUrl = getConvexUrl()
  if (!rawUrl) return null
  try {
    return await getConvexBridge()
  } catch {
    return null
  }
}

async function handleRequest(req: Request): Promise<unknown> {
  switch (req.kind) {
    case 'config':
      return toPublicConfig()
    case 'reviewBackup':
    case 'transferBackup':
    case 'syncReview':
    case 'syncTransfer': {
      if (storedConfig.memorySettings.localOnly) {
        throw new Error('Cloud backup is disabled in local-only mode.')
      }
      if (backupInProgress) {
        throw new Error('A backup operation is already in progress.')
      }
      backupInProgress = true
      try {
        const bridge = await getConvexBridge()
        if (req.kind === 'reviewBackup' || req.kind === 'syncReview') {
          return await bridge.reviewBackup()
        }
        if (req.kind === 'transferBackup') {
          const res = await bridge.transferBackup(req.direction, req.type, req.id)
          return res.message
        }
        return await bridge.transferBackup(req.direction, req.itemType, req.id)
      } finally {
        backupInProgress = false
      }
    }

    case 'setup': {
      storedConfig.provider = req.provider
      storedConfig.model = req.model.trim() || 'gemini-3.5-flash-lite'
      storedConfig.shortcut = req.shortcut.trim() || DEFAULT_SHORTCUT
      if (req.emergencyShortcut !== undefined) {
        storedConfig.emergencyShortcut = req.emergencyShortcut.trim() || DEFAULT_EMERGENCY_SHORTCUT
      }
      if (req.memorySettings) {
        if (req.memorySettings.localOnly) convexBridgeSession = null
        storedConfig.memorySettings = req.memorySettings
        if (storedConfig.workspaceProfile) {
          storedConfig.workspaceProfile = {
            ...storedConfig.workspaceProfile,
            cloudEnabled: !req.memorySettings.localOnly,
          }
        }
        memoryStore.updateSettings(req.memorySettings)
        memoryStore.pruneExpired(req.memorySettings.retentionDays)
      }
      if (req.key !== undefined && req.key.trim().length > 0) {
        const encrypted = encryptSecret(req.key)
        if (encrypted) {
          storedConfig.encryptedGeminiKey = encrypted
          ephemeralGeminiKey = ''
        } else {
          storedConfig.encryptedGeminiKey = undefined
          ephemeralGeminiKey = req.key.trim()
        }
      }
      if (req.assemblyKey !== undefined && req.assemblyKey.trim().length > 0) {
        const encrypted = encryptSecret(req.assemblyKey)
        if (encrypted) {
          storedConfig.encryptedAssemblyKey = encrypted
          ephemeralAssemblyKey = ''
        } else {
          storedConfig.encryptedAssemblyKey = undefined
          ephemeralAssemblyKey = req.assemblyKey.trim()
        }
      }
      await persistConfig()
      registerShortcuts()
      emitPrivacyState()
      return toPublicConfig()
    }

    case 'clearKey': {
      storedConfig.encryptedGeminiKey = undefined
      ephemeralGeminiKey = ''
      await persistConfig()
      return toPublicConfig()
    }

    case 'permissions':
      return getSystemPermissions()

    case 'windows':
      return listWindows()

    case 'sampleFolder':
      return { path: await sampleFolder() }

    case 'connect':
      return connectSurface(req.surface, req.id)

    case 'release':
      await releaseActiveDriver()
      return { ok: true }

    case 'run': {
      if (!activeDriver || !activeSurface) {
        throw new Error('Connect a browser, macOS window, or practice folder first.')
      }
      const baseProvider = createProvider()
      const relevantMemories = memoryStore
        .retrieveRelevant(req.goal)
        .filter((m) => m.approved)
        .slice(0, 5)
      const memoryLines = relevantMemories.map((m) => `[${m.category}] ${m.title}: ${m.content}`)

      const effectiveProvider =
        memoryLines.length > 0 && storedConfig.provider !== 'direct'
          ? {
              next(context: Context, signal: AbortSignal) {
                const enrichedGoal = `${context.goal}\n\nUser-approved preferences & memory:\n${memoryLines.map((line) => `- ${line}`).join('\n')}`
                return baseProvider.next(
                  { ...context, goal: enrichedGoal, memories: memoryLines },
                  signal,
                )
              },
            }
          : baseProvider

      void session.run(req.goal, activeSurface, activeDriver, effectiveProvider, req.images)
      return { started: true }
    }

    case 'approve': {
      if (session.waiting) {
        session.approve()
        return { ok: true }
      }
      if (activeWorkflowControl?.waiting) {
        activeWorkflowControl.approve()
        return { ok: true }
      }
      if (activePlanControl?.waiting) {
        activePlanControl.approve()
        return { ok: true }
      }
      if (activeOrchestratorControl?.waiting) {
        activeOrchestratorControl.approve()
        return { ok: true }
      }
      if (activeVisionControl?.waiting) {
        activeVisionControl.approve()
        return { ok: true }
      }
      throw new Error('No pending action.')
    }

    case 'pause': {
      if (session.active) session.pause()
      if (activeWorkflowControl) activeWorkflowControl.pause()
      if (activePlanControl) activePlanControl.pause()
      if (activeOrchestratorControl) activeOrchestratorControl.pause()
      if (activeVisionControl) activeVisionControl.pause()
      return { ok: true }
    }

    case 'resume': {
      if (session.active) session.resume()
      if (activeWorkflowControl) activeWorkflowControl.resume()
      if (activePlanControl) activePlanControl.resume()
      if (activeOrchestratorControl) activeOrchestratorControl.resume()
      if (activeVisionControl) activeVisionControl.resume()
      return { ok: true }
    }

    case 'stop': {
      session.stop()
      if (activeWorkflowControl) {
        activeWorkflowControl.stop()
        activeWorkflowControl = null
      }
      if (activePlanControl) {
        activePlanControl.stop()
        activePlanControl = null
      }
      if (activeOrchestratorControl) {
        activeOrchestratorControl.stop()
        activeOrchestratorControl = null
      }
      if (activeVisionControl) {
        activeVisionControl.stop()
        activeVisionControl = null
      }
      return { ok: true }
    }

    case 'emergencyStop': {
      await triggerEmergencyStop()
      return { ok: true }
    }

    case 'screenSources': {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: false,
      })
      const mapped: ScreenSource[] = sources.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnail: s.thumbnail.toDataURL(),
        displayId: s.display_id || undefined,
      }))
      return mapped
    }

    case 'captureScreen': {
      return captureAndAnalyzeScreen({
        sourceId: req.sourceId,
        question: req.question,
        useModel: req.useModel,
      })
    }

    case 'analyzeMyScreen': {
      if (req.frame) {
        const effective = resolveEffectiveAiConfig()
        const usesGemini = effective.provider === 'gemini' && Boolean(effective.apiKey)
        const startedAt = Date.now()
        try {
          const result = await analyzeScreen({ ...effective, ...req.frame, question: req.question })
          if (usesGemini) {
            healthMonitor.recordSuccess('gemini', Date.now() - startedAt)
          }
          return result
        } catch (err) {
          if (usesGemini) {
            healthMonitor.recordFailure('gemini', err)
            return analyzeScreen({
              ...req.frame,
              question: req.question,
              provider: 'direct',
            })
          }
          throw err
        }
      }
      return captureAndAnalyzeScreen({
        sourceId: req.sourceId,
        question: req.question,
      })
    }

    case 'planTask': {
      const savedWorkflows = workflowStore.list()
      const knownIds = new Set(savedWorkflows.map((w) => w.id))
      const allWorkflows = [
        ...savedWorkflows,
        ...CURATED_WORKFLOWS.filter((w) => !knownIds.has(w.id)),
      ]

      const relevantMemories = memoryStore
        .retrieveRelevant(req.goal)
        .filter((m) => m.approved)
        .slice(0, 6)
        .map((m) => `[${m.category}] ${m.title}: ${m.content}`)

      let observation: Observation | undefined
      if (
        req.includeScreen &&
        activeDriver &&
        !session.active &&
        !activeWorkflowControl &&
        !activePlanControl &&
        !activeOrchestratorControl &&
        !activeVisionControl
      ) {
        observation =
          (await activeDriver.observe(false, AbortSignal.timeout(3_500)).catch(() => undefined)) ??
          undefined
      }

      const effective = resolveEffectiveAiConfig(true)
      return generateExecutionPlan({
        goal: req.goal,
        surface: activeSurface ?? undefined,
        observation,
        workflows: allWorkflows,
        memories: relevantMemories,
        provider: effective.provider,
        model: effective.model,
        apiKey: effective.apiKey,
      })
    }

    case 'executePlan': {
      return executePlanRun(req.plan)
    }

    case 'orchestrateGoal': {
      return runOrchestratedGoal({
        goal: req.goal,
        images: req.images,
        maxSteps: req.maxSteps,
        maxRetries: req.maxRetries,
      })
    }

    case 'browserTabs': {
      if (!isBrowserDriver(activeDriver)) {
        throw new Error('Connect a browser tab first to list open tabs.')
      }
      return activeDriver.listTabs()
    }

    case 'switchBrowserTab': {
      if (!isBrowserDriver(activeDriver)) {
        throw new Error('Connect a browser tab first to switch tabs.')
      }
      const tab = await activeDriver.switchTab(req.index)
      activeTarget = {
        surface: 'browser',
        title: tab.title || tab.url || 'Browser',
        url: tab.url || undefined,
      }
      return tab
    }

    case 'extractBrowserPage': {
      if (!isBrowserDriver(activeDriver)) {
        throw new Error('Connect a browser tab first to extract page content.')
      }
      return activeDriver.extractPage()
    }

    case 'navigateBrowser': {
      if (!isBrowserDriver(activeDriver)) {
        throw new Error('Connect a browser tab first to navigate to a URL.')
      }
      const navigated = await activeDriver.navigate(req.url)
      activeTarget = {
        surface: 'browser',
        title: navigated.title || navigated.url || 'Browser',
        url: navigated.url || req.url,
      }
      return activeTarget
    }

    case 'recordDesktopEvent': {
      const recorded = recordDesktopTeachEvent(req.event)
      return { recorded }
    }

    case 'runtimeStatus': {
      return getLocalRuntime().status()
    }

    case 'startTeach': {
      recordedEvents = []
      desktopRecordedEvents = []
      teachRecording = true
      desktopTeachActive = true
      desktopTeachPaused = false
      desktopTeachWatcher.start()
      if (isBrowserDriver(activeDriver)) {
        await activeDriver.startRecording((event: RecordedEvent) => {
          recordedEvents.push(event)
          emitDesktopEvent({ channel: 'teach', event })
        })
        return { recording: true, mode: 'browser+desktop' }
      }
      return { recording: true, mode: 'desktop' }
    }

    case 'pauseTeach': {
      if (!teachRecording && !desktopTeachActive) {
        throw new Error('No active Teach recording to pause.')
      }
      desktopTeachPaused = true
      desktopTeachWatcher.pause()
      if (isBrowserDriver(activeDriver)) {
        await activeDriver.pauseRecording()
      }
      return { paused: true }
    }

    case 'resumeTeach': {
      if (!teachRecording && !desktopTeachActive) {
        throw new Error('No active Teach recording to resume.')
      }
      desktopTeachPaused = false
      desktopTeachWatcher.resume()
      if (isBrowserDriver(activeDriver)) {
        await activeDriver.resumeRecording()
      }
      return { recording: true }
    }

    case 'stopTeach': {
      const events = await stopTeachInternal()
      return { events }
    }

    case 'compileWorkflow': {
      const rawEvents =
        req.events.length > 0 ? req.events : [...recordedEvents, ...desktopRecordedEvents]
      const seenEventIds = new Set<string>()
      const events: RecordedEvent[] = []
      for (const evt of rawEvents) {
        if (!seenEventIds.has(evt.id)) {
          seenEventIds.add(evt.id)
          events.push(evt)
        }
      }
      const hasMacDesktopEvents = events.some(
        (e) =>
          e.surface === 'mac' ||
          e.kind === 'open_app' ||
          e.kind === 'browser_tab' ||
          e.kind === 'browser_search',
      )
      const inferredSurface: Surface = hasMacDesktopEvents
        ? 'mac'
        : (req.surface ?? activeSurface ?? 'browser')
      const compiled = compileRecordedEvents({
        name: req.name,
        description: req.description,
        events,
        surface: inferredSurface,
        targetUrl: req.targetUrl ?? activeTarget?.url,
      })
      let finalWorkflow = compiled
      const geminiKey = getGeminiKey()
      const isDefaultName = !req.name.trim() || /^recorded\b/i.test(req.name.trim())
      if (geminiKey && isDefaultName) {
        try {
          finalWorkflow = await enrichCompiledWorkflow({
            workflow: compiled,
            apiKey: geminiKey,
            model: storedConfig.model,
          })
        } catch {
          finalWorkflow = compiled
        }
      }
      const saved = workflowStore.save(finalWorkflow)
      workflowVersionStore.recordSnapshot(saved, 'Compiled from Teach Mode demonstration')
      auditLogStore?.append({
        category: 'workflow',
        title: saved.name,
        summary: `Compiled Teach Mode workflow (${saved.steps.length} step${saved.steps.length === 1 ? '' : 's'}) and saved to library.`,
        status: 'completed',
        surface: saved.surface,
      })
      return saved
    }

    case 'generateWorkflow': {
      const startedAt = Date.now()
      const generated = await generateWorkflowFromPrompt({
        prompt: req.prompt,
        name: req.name?.trim() || undefined,
        apiKey: getGeminiKey() || undefined,
        model: storedConfig.model,
      })
      const saved = workflowStore.save(generated)
      workflowVersionStore.recordSnapshot(saved, 'Generated workflow from prompt')
      auditLogStore?.append({
        category: 'workflow',
        title: saved.name,
        summary: `Generated workflow from prompt (${saved.steps.length} step${saved.steps.length === 1 ? '' : 's'}).`,
        status: 'completed',
        durationMs: Date.now() - startedAt,
        surface: saved.surface,
      })
      return saved
    }

    case 'listWorkflowVersions':
      return workflowVersionStore.listVersions(req.workflowId)

    case 'restoreWorkflowVersion': {
      const restored = workflowVersionStore.restoreVersion(req.workflowId, req.version)
      const saved = workflowStore.save(restored)
      workflowVersionStore.recordSnapshot(saved, `Restored from v${req.version}`)
      auditLogStore?.append({
        category: 'workflow',
        title: saved.name,
        summary: `Restored workflow "${saved.name}" from v${req.version}.`,
        status: 'completed',
        surface: saved.surface,
      })
      return saved
    }

    case 'listWorkflows':
      return workflowStore.list()

    case 'saveWorkflow': {
      const saved = workflowStore.save(req.workflow)
      workflowVersionStore.recordSnapshot(saved, 'Saved edits in Workflow Studio')
      return saved
    }

    case 'deleteWorkflow':
      await workflowStore.delete(req.id)
      workflowVersionStore.deleteWorkflowVersions(req.id)
      return { ok: true }

    case 'importWorkflow': {
      const imported = parseImportedWorkflow(req.json)
      const saved = workflowStore.save(imported)
      workflowVersionStore.recordSnapshot(saved, 'Imported workflow')
      return saved
    }

    case 'exportWorkflow': {
      const found =
        workflowStore.get(req.id) ??
        CURATED_WORKFLOWS.find((w) => w.id === req.id)
      if (!found) throw new Error('Workflow not found.')
      return JSON.stringify(found, null, 2)
    }

    case 'replayWorkflow': {
      let workflow = req.workflow
      if (!workflow && req.workflowId) {
        workflow =
          workflowStore.get(req.workflowId) ??
          CURATED_WORKFLOWS.find((w) => w.id === req.workflowId)
      }
      if (!workflow) {
        throw new Error('Workflow not found.')
      }

      let replayDriver: Driver | null = activeDriver
      if (!replayDriver || activeSurface !== workflow.surface) {
        if (workflow.surface === 'browser') {
          await connectSurface('browser', workflow.targetUrl ?? '')
          replayDriver = activeDriver
        } else if (workflow.surface === 'mac') {
          replayDriver = createDesktopFallbackDriver()
        } else {
          throw new Error(`Connect a ${workflow.surface} target before replaying this workflow.`)
        }
      }

      if (!replayDriver) {
        throw new Error('No active driver available to replay this workflow.')
      }

      startWorkflowReplay(workflow, req.variables ?? {}, replayDriver, req.images ?? false)
      return { started: true }
    }

    case 'listMarketplace': {
      const bridge = await tryGetConvexBridge()
      if (!bridge) return CURATED_WORKFLOWS
      try {
        return await bridge.listMarketplace(CURATED_WORKFLOWS)
      } catch {
        return CURATED_WORKFLOWS
      }
    }

    case 'publishMarketplace': {
      const workflow = workflowStore.get(req.workflowId)
      if (!workflow) {
        throw new Error('Workflow not found.')
      }
      const bridge = await getConvexBridge()
      return bridge.publishWorkflow(workflow, req.author)
    }

    case 'rateMarketplace': {
      const bridge = await getConvexBridge()
      return bridge.rateWorkflow(req.slug, req.rating)
    }

    case 'importMarketplace': {
      const validated = parseImportedWorkflow(JSON.stringify(req.workflow))
      const saved = workflowStore.save(validated)
      workflowVersionStore.recordSnapshot(saved, 'Imported workflow')
      void tryGetConvexBridge()
        .then((bridge) => bridge?.recordImport(req.slug))
        .catch(() => {
          // Never fail local import when offline or when importing a curated-only template
        })
      return saved
    }

    case 'listMemories':
      return memoryStore.list()

    case 'saveMemory':
      return memoryStore.save({
        id: req.id,
        category: req.category,
        title: req.title,
        content: req.content,
        approved: req.approved,
        source: req.source ?? 'user',
      })

    case 'deleteMemory':
      await memoryStore.delete(req.id)
      return { ok: true }

    case 'transcribe': {
      const audio = toArrayBuffer(req.audio)
      if (!isVoiceClip(audio)) {
        throw new Error('Invalid voice clip format. Expected 16 kHz mono WAV audio.')
      }
      const key = getAssemblyKey()
      const convexUrl = getConvexUrl()
      const geminiKey = getGeminiKey()
      let lastErr: unknown = null

      if (key) {
        const startedAt = Date.now()
        try {
          const text = await transcribeClip(audio, key)
          healthMonitor.recordSuccess('assemblyai', Date.now() - startedAt)
          return { text }
        } catch (err) {
          healthMonitor.recordFailure('assemblyai', err)
          lastErr = err
          if (!convexUrl && !geminiKey) throw err
        }
      }
      if (convexUrl && !(lastErr instanceof Error && /no speech detected/i.test(lastErr.message))) {
        const startedAt = Date.now()
        try {
          const text = await transcribeViaConvex(audio, convexUrl)
          healthMonitor.recordSuccess('assemblyai', Date.now() - startedAt)
          return { text }
        } catch (err) {
          healthMonitor.recordFailure('assemblyai', err)
          lastErr = err
          if (!geminiKey) throw err
        }
      }
      if (geminiKey) {
        const startedAt = Date.now()
        try {
          const text = await transcribeWithGeminiAudio(audio, geminiKey, {
            model: storedConfig.provider === 'gemini' ? storedConfig.model : undefined,
          })
          healthMonitor.recordSuccess('gemini', Date.now() - startedAt)
          return { text }
        } catch (err) {
          healthMonitor.recordFailure('gemini', err)
          // Preserve a clear "No speech detected" message if both services heard silence
          if (lastErr instanceof Error && /no speech detected/i.test(lastErr.message)) {
            throw lastErr
          }
          throw err
        }
      }
      if (lastErr) throw lastErr
      throw new Error(
        'Configure an AssemblyAI API key, Gemini API key, or VITE_CONVEX_URL in .env.local to enable voice transcription.',
      )
    }

    case 'setWindowMode': {
      storedConfig.windowMode = req.mode
      applyWindowMode(req.mode)
      applyScreenSharePrivacy(Boolean(storedConfig.privacySettings.enabled))
      await persistConfig()
      emitDesktopEvent({ channel: 'mode', mode: req.mode })
      return { mode: req.mode }
    }

    case 'hide':
      mainWindow?.hide()
      return { ok: true }

    case 'reveal':
      revealWindow()
      return { ok: true }

    case 'frontmostApp': {
      return getCurrentFrontmostApp()
    }

    case 'displays': {
      const primaryId = screen.getPrimaryDisplay().id
      const mapped: DisplayInfo[] = screen.getAllDisplays().map((display, idx) => ({
        id: String(display.id),
        label:
          display.label?.trim() ||
          (display.id === primaryId ? 'Primary Display' : `Display ${idx + 1}`),
        width: display.size.width,
        height: display.size.height,
        scaleFactor: display.scaleFactor,
        isPrimary: display.id === primaryId,
      }))
      return mapped
    }

    case 'listSchedules':
      return workflowScheduler.list()

    case 'saveSchedule':
      return workflowScheduler.save({
        id: req.id,
        workflowId: req.workflowId,
        workflowName: req.workflowName,
        mode: req.mode,
        intervalMinutes: req.intervalMinutes,
        dailyTime: req.dailyTime,
        variables: req.variables ?? {},
        enabled: req.enabled,
      })

    case 'toggleSchedule':
      return workflowScheduler.toggle(req.id, req.enabled)

    case 'deleteSchedule':
      workflowScheduler.delete(req.id)
      return { ok: true }

    case 'spotlight':
      showScreenSpotlight({
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height,
        label: req.label,
        tone: req.tone,
        durationMs: req.durationMs,
      })
      return { ok: true }

    case 'hideSpotlight':
      hideScreenSpotlight()
      return { ok: true }

    case 'runVisionOperator':
      return runVisionOperatorTask({
        goal: req.goal,
        maxSteps: req.maxSteps,
        autoApproveSafe: req.autoApproveSafe,
        displayId: req.displayId,
      })

    case 'listConnectors':
      return connectorRegistry.list()

    case 'configureConnector': {
      const info = connectorRegistry.configure(req.id, {
        token: req.token,
        webhookUrl: req.webhookUrl,
        clear: req.clear,
      })
      if (req.clear) {
        if (storedConfig.encryptedConnectorSecrets) {
          delete storedConfig.encryptedConnectorSecrets[req.id]
        }
      } else {
        let existingSecret: { token?: string; webhookUrl?: string } = {}
        const existingRaw = decryptSecret(storedConfig.encryptedConnectorSecrets?.[req.id])
        if (existingRaw) {
          try {
            const parsed = JSON.parse(existingRaw) as { token?: string; webhookUrl?: string }
            if (parsed && typeof parsed === 'object') {
              existingSecret = parsed
            }
          } catch {
            // Ignore malformed stored secret JSON.
          }
        }
        const nextSecret: { token?: string; webhookUrl?: string } = { ...existingSecret }
        if (req.token !== undefined) {
          const trimmed = req.token.trim()
          if (trimmed) nextSecret.token = trimmed
          else delete nextSecret.token
        }
        if (req.webhookUrl !== undefined) {
          const trimmed = req.webhookUrl.trim()
          if (trimmed) nextSecret.webhookUrl = trimmed
          else delete nextSecret.webhookUrl
        }
        if (nextSecret.token || nextSecret.webhookUrl) {
          const encrypted = encryptSecret(JSON.stringify(nextSecret))
          if (encrypted) {
            storedConfig.encryptedConnectorSecrets = {
              ...(storedConfig.encryptedConnectorSecrets ?? {}),
              [req.id]: encrypted,
            }
          }
        } else if (storedConfig.encryptedConnectorSecrets) {
          delete storedConfig.encryptedConnectorSecrets[req.id]
        }
      }
      await persistConfig()
      return info
    }

    case 'runConnector': {
      const startedAt = Date.now()
      try {
        const result = await connectorRegistry.run({
          id: req.id,
          action: req.action,
          params: req.params ?? {},
          approved: req.approved,
        })
        auditLogStore?.append({
          category: 'connector',
          title: `${req.id}:${req.action}`,
          summary: result.summary,
          status: result.ok ? 'completed' : 'failed',
          durationMs: Date.now() - startedAt,
        })
        return result
      } catch (err) {
        auditLogStore?.append({
          category: 'connector',
          title: `${req.id}:${req.action}`,
          summary: err instanceof Error ? err.message : 'Connector execution failed.',
          status: 'failed',
          durationMs: Date.now() - startedAt,
        })
        throw err
      }
    }

    case 'workspaceProfile': {
      const cloudEnabled = !storedConfig.memorySettings.localOnly
      if (storedConfig.workspaceProfile?.signedIn) {
        return {
          ...storedConfig.workspaceProfile,
          cloudEnabled,
        }
      }
      return createGuestWorkspaceProfile(cloudEnabled)
    }

    case 'signInWorkspace': {
      const normalizedHandle = validateWorkspaceHandle(req.handle)
      const { workspaceId, syncToken, pairingCode } = deriveWorkspaceCredentials(
        normalizedHandle,
        req.passphrase,
      )
      const encrypted = encryptSecret(syncToken)
      if (encrypted) {
        storedConfig.encryptedSyncSessionToken = encrypted
        delete storedConfig.syncSessionToken
      } else {
        delete storedConfig.encryptedSyncSessionToken
        storedConfig.syncSessionToken = syncToken
      }
      delete storedConfig.encryptedBackupToken
      convexBridgeSession = null

      const cleanDisplayName = (req.displayName ?? '').trim() || normalizedHandle
      const profile: WorkspaceProfile = {
        signedIn: true,
        handle: normalizedHandle,
        displayName: cleanDisplayName.slice(0, 48),
        workspaceId,
        pairingCode,
        cloudEnabled: !storedConfig.memorySettings.localOnly,
        lastUpdatedAt: Date.now(),
      }
      storedConfig.workspaceProfile = profile
      await persistConfig()
      return profile
    }

    case 'signOutWorkspace': {
      delete storedConfig.workspaceProfile
      delete storedConfig.encryptedBackupToken
      const freshToken = randomBytes(32).toString('hex')
      const encrypted = encryptSecret(freshToken)
      if (encrypted) {
        storedConfig.encryptedSyncSessionToken = encrypted
        delete storedConfig.syncSessionToken
      } else {
        delete storedConfig.encryptedSyncSessionToken
        storedConfig.syncSessionToken = freshToken
      }
      convexBridgeSession = null
      await persistConfig()
      return createGuestWorkspaceProfile(!storedConfig.memorySettings.localOnly)
    }

    case 'platformCapabilities':
      return getPlatformCapabilities(process.platform, isMacHelperBuilt())

    case 'checkUpdates':
      return await checkForNeuraUpdate({ currentVersion: app.getVersion() })

    case 'setScreenSharePrivacy': {
      storedConfig.privacySettings = mergePrivacySettings(storedConfig.privacySettings, {
        enabled: req.hidden,
      })
      applyScreenSharePrivacy(req.hidden)
      await persistConfig()
      emitPrivacyState()
      auditLogStore?.append({
        category: 'system',
        title: req.hidden ? 'Screen-share privacy enabled' : 'Screen-share privacy disabled',
        summary: req.hidden
          ? 'Enabled best-effort window content protection for screen sharing and recording.'
          : 'Disabled screen-share content protection; NEURA is visible in screen shares.',
        status: 'info',
      })
      return {
        hidden: req.hidden,
        note: req.hidden
          ? 'Content protection enabled (NSWindow sharingType=.none / WDA_EXCLUDEFROMCAPTURE). On macOS 14/15 ScreenCaptureKit, share a single window or press ⌘⇧H for guaranteed hiding.'
          : 'NEURA is visible in screen shares and recordings.',
      }
    }

    case 'getPrivacyState':
      return buildPrivacyStatePayload()

    case 'updatePrivacySettings': {
      const prevSettings = storedConfig.privacySettings
      const nextSettings = mergePrivacySettings(prevSettings, req.settings)
      storedConfig.privacySettings = nextSettings
      applyScreenSharePrivacy(nextSettings.enabled)
      applyOverlayOpacity()
      registerShortcuts()

      if (
        cleanShareRuntime.active &&
        cleanShareProcess &&
        nextSettings.selectedDisplayId &&
        nextSettings.selectedDisplayId !== prevSettings.selectedDisplayId
      ) {
        const displayMeta = resolveDisplayMeta(nextSettings.selectedDisplayId)
        try {
          await cleanShareProcess.switchDisplay(
            displayMeta?.id ?? nextSettings.selectedDisplayId,
            collectNeuraProcessIds(),
            getCleanShareExcludeBundleIds(),
          )
          if (displayMeta) {
            cleanShareRuntime.displayId = displayMeta.id
            cleanShareRuntime.displayLabel = displayMeta.label
            cleanShareRuntime.width = displayMeta.width
            cleanShareRuntime.height = displayMeta.height
            cleanShareRuntime.scaleFactor = displayMeta.scaleFactor
            cleanShareRuntime.updatedAt = Date.now()
          }
        } catch (err) {
          cleanShareRuntime.error =
            err instanceof Error ? err.message : 'Failed to switch Clean Share display.'
          cleanShareRuntime.updatedAt = Date.now()
        }
      }

      await persistConfig()
      if (prevSettings.enabled !== nextSettings.enabled) {
        auditLogStore?.append({
          category: 'system',
          title: nextSettings.enabled ? 'Privacy Mode enabled' : 'Privacy Mode disabled',
          summary: nextSettings.enabled
            ? 'Enabled Privacy Mode content protection.'
            : 'Disabled Privacy Mode content protection.',
          status: 'info',
        })
      }
      return emitPrivacyState()
    }

    case 'startCleanShare':
      return startCleanShareInternal(req.displayId)

    case 'stopCleanShare':
      return stopCleanShareInternal('Stopped by user')

    case 'cleanSharePreviewSnapshot': {
      if (!cleanShareProcess || !cleanShareRuntime.active) {
        return {
          image: null,
          capturedAt: Date.now(),
          note: 'Start Clean Share to capture a filtered preview frame.',
        }
      }
      const image = await cleanShareProcess.requestSnapshot()
      return {
        image,
        capturedAt: Date.now(),
        note: image
          ? undefined
          : 'Clean Share did not return a preview frame yet. Try again in a moment.',
      }
    }

    case 'hideAssistantInstant': {
      toggleInstantStealthHide()
      return { hidden: Boolean(mainWindow && !mainWindow.isVisible()) }
    }

    case 'openScreenRecordingSettings': {
      if (process.platform === 'darwin') {
        await shell.openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
        )
        return { opened: true }
      }
      return { opened: false }
    }

    case 'listAuditLog':
      return auditLogStore.list({ limit: req.limit, category: req.category })

    case 'clearAuditLog':
      auditLogStore.clear()
      return { ok: true }

    case 'exportAuditLog':
      return auditLogStore.exportJson()

    case 'systemHealth':
      return healthMonitor.buildSnapshot({
        hideFromScreenShare: Boolean(storedConfig.hideFromScreenShare),
        subsystems: {
          macHelperBuilt: isMacHelperBuilt(),
          pythonRuntime: await detectLocalPythonRuntime(),
          schedulerRunning: Boolean(workflowScheduler?.isRunning()),
          convexConfigured: Boolean(getConvexUrl()),
          geminiConfigured: Boolean(getGeminiKey()),
          assemblyConfigured: Boolean(getAssemblyKey()),
        },
        auditCount: auditLogStore.count(),
      })

    case 'listSkills':
      return suggestSkillsForApp(req.appName)

    case 'listOllamaModels':
      return discoverLocalOllamaModels()

    case 'startRegionSnip': {
      try {
        return await startRegionSnipFlow(req.mode ?? 'research', req.question)
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to start region snip.'
        return { ok: false, error: message }
      }
    }

    case 'getPendingSnipCapture':
      return pendingSnipCapture

    case 'cancelRegionSnip':
      closeSnipSelectWindow()
      pendingSnipCapture = null
      return { ok: true }

    case 'submitRegionSnip': {
      if (!isValidSnipRect(req.rect)) {
        throw new Error('Selected region is too small. Drag a region of at least 24x24 pixels.')
      }
      const displayBounds =
        pendingSnipCapture && pendingSnipCapture.captureId === req.captureId
          ? pendingSnipCapture.bounds
          : pendingSnipCapture?.bounds
      closeSnipSelectWindow()
      pendingSnipCapture = null

      const mode: SnipMode = req.mode ?? 'research'
      emitSnipState({
        status: 'analyzing',
        croppedImage: req.croppedImage,
        mode,
        ...(req.question ? { question: req.question } : {}),
        result: null,
        error: null,
        history: [],
      })
      openOrFocusSnipCardWindow(req.rect, displayBounds)

      try {
        const result = await runSnipAnalysis({
          croppedImage: req.croppedImage,
          mode,
          question: req.question,
        })
        emitSnipState({
          status: 'ready',
          croppedImage: req.croppedImage,
          mode,
          ...(req.question ? { question: req.question } : {}),
          result,
          error: null,
          history: [{ question: req.question?.trim() || 'Initial snip', result }],
        })
        return currentSnipCardState
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to analyze snipped region.'
        emitSnipState({
          status: 'error',
          croppedImage: req.croppedImage,
          mode,
          ...(req.question ? { question: req.question } : {}),
          result: null,
          error: message,
          history: [],
        })
        return currentSnipCardState
      }
    }

    case 'analyzeSnipRegion': {
      const mode: SnipMode = req.mode ?? currentSnipCardState.mode ?? 'research'
      const prevHistory = currentSnipCardState.history
      emitSnipState({
        status: 'analyzing',
        croppedImage: req.croppedImage,
        mode,
        ...(req.question ? { question: req.question } : {}),
        result: currentSnipCardState.result,
        error: null,
        history: prevHistory,
      })

      try {
        const result = await runSnipAnalysis({
          croppedImage: req.croppedImage,
          mode,
          question: req.question,
        })
        const nextHistory = [
          ...prevHistory,
          { question: req.question?.trim() || (mode === 'research' ? 'Deep Verify' : 'Region Snip'), result },
        ].slice(-20)
        emitSnipState({
          status: 'ready',
          croppedImage: req.croppedImage,
          mode,
          ...(req.question ? { question: req.question } : {}),
          result,
          error: null,
          history: nextHistory,
        })
        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to analyze snipped region.'
        emitSnipState({
          status: 'error',
          croppedImage: req.croppedImage,
          mode,
          ...(req.question ? { question: req.question } : {}),
          result: currentSnipCardState.result,
          error: message,
          history: prevHistory,
        })
        throw err
      }
    }

    case 'followUpSnip': {
      const mode: SnipMode = req.mode ?? currentSnipCardState.mode ?? 'research'
      const previousAnswer = req.previousAnswer ?? currentSnipCardState.result?.directAnswer
      const prevHistory = currentSnipCardState.history
      const prevResult = currentSnipCardState.result

      emitSnipState({
        status: 'analyzing',
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        result: prevResult,
        error: null,
        history: prevHistory,
      })

      try {
        const result = await runSnipAnalysis({
          croppedImage: req.croppedImage,
          mode,
          question: req.question,
          previousAnswer,
        })
        const nextHistory = [...prevHistory, { question: req.question, result }].slice(-20)
        emitSnipState({
          status: 'ready',
          croppedImage: req.croppedImage,
          mode,
          question: req.question,
          result,
          error: null,
          history: nextHistory,
        })
        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to answer follow-up question.'
        emitSnipState({
          status: 'error',
          croppedImage: req.croppedImage,
          mode,
          question: req.question,
          result: prevResult,
          error: message,
          history: prevHistory,
        })
        throw err
      }
    }

    case 'getSnipCardState':
      return currentSnipCardState

    case 'closeSnipCard':
      closeSnipCardWindow()
      return { ok: true }

    case 'copySnipText':
      clipboard.writeText(req.text)
      return { ok: true }

    case 'saveSnipToNotes': {
      if (process.platform === 'darwin') {
        const message = await writeTextToMacNotesOrTextEdit('Notes', req.body, req.title)
        return { ok: true, message }
      }
      clipboard.writeText(`${req.title}\n\n${req.body}`)
      return {
        ok: true,
        message: 'Apple Notes is macOS-only. Copied the note to your clipboard instead.',
      }
    }

    case 'summarizeMeetingTranscript': {
      const geminiKey = getGeminiKey()
      const geminiModel =
        storedConfig.provider !== 'ollama' ? storedConfig.model?.trim() || undefined : undefined
      const result = await summarizeMeetingWithAI({
        title: req.title,
        mode: req.mode,
        transcript: req.transcript,
        existingTakeaways: req.existingTakeaways,
        existingActions: req.existingActions,
        geminiApiKey: geminiKey || undefined,
        geminiModel,
      })
      if (geminiKey && result.model !== 'local-heuristic') {
        healthMonitor.recordSuccess('gemini', result.latencyMs)
      }
      auditLogStore?.append({
        category: 'voice',
        title: `Meeting summary (${req.mode})`,
        summary: `Summarized ${req.transcript.length} transcript ${req.transcript.length === 1 ? 'entry' : 'entries'} via ${result.model} (${result.keyTakeaways.length} takeaways, ${result.actionItems.length} actions, ${result.latencyMs}ms).`,
        status: 'completed',
        durationMs: result.latencyMs,
      })
      return {
        summary: result.summary,
        keyTakeaways: result.keyTakeaways,
        actionItems: result.actionItems,
        model: result.model,
        latencyMs: result.latencyMs,
      }
    }

    case 'answerMeetingQuestion': {
      const geminiKey = getGeminiKey()
      const geminiModel =
        storedConfig.provider !== 'ollama' ? storedConfig.model?.trim() || undefined : undefined
      const answer = await answerMeetingQuestionWithAI({
        question: req.question,
        mode: req.mode,
        recentTranscript: req.recentTranscript,
        geminiApiKey: geminiKey || undefined,
        geminiModel,
      })
      if (geminiKey && answer.model !== 'local-fallback') {
        healthMonitor.recordSuccess('gemini', answer.latencyMs)
      }
      auditLogStore?.append({
        category: 'voice',
        title: `Meeting quick answer (${req.mode})`,
        summary: `Answered live question via ${answer.model} (${answer.keyPoints.length} key points, ${answer.latencyMs}ms).`,
        status: 'completed',
        durationMs: answer.latencyMs,
      })
      return answer
    }

    case 'exportMeetingNotes': {
      const markdown = formatMeetingMarkdown({
        title: req.title,
        mode: req.mode,
        summary: req.summary,
        keyTakeaways: req.keyTakeaways,
        actionItems: req.actionItems,
        quickAnswers: req.quickAnswers,
        transcript: req.transcript,
      })

      if (req.format === 'notes') {
        const cleanTitle = scrubTranscriptSecrets(req.title).trim().slice(0, 120) || 'NEURA Meeting Notes'
        if (process.platform === 'darwin') {
          const message = await writeTextToMacNotesOrTextEdit('Notes', markdown, cleanTitle)
          auditLogStore?.append({
            category: 'voice',
            title: 'Exported meeting notes (Apple Notes)',
            summary: `Sent ${req.keyTakeaways.length} takeaways, ${req.actionItems.length} actions, and ${req.transcript.length} transcript entries to Apple Notes.`,
            status: 'completed',
          })
          return {
            exported: true,
            format: 'notes' as const,
            message,
            markdown,
          }
        }
        clipboard.writeText(markdown)
        auditLogStore?.append({
          category: 'voice',
          title: 'Exported meeting notes (Clipboard fallback)',
          summary: `Copied ${req.keyTakeaways.length} takeaways and ${req.actionItems.length} actions to clipboard (Apple Notes requires macOS).`,
          status: 'completed',
        })
        return {
          exported: true,
          format: 'notes' as const,
          message: 'Apple Notes is macOS-only. Copied the meeting notes Markdown to your clipboard instead.',
          markdown,
        }
      }

      const notesDir = resolve(homedir(), 'Documents', 'NEURA-Meeting-Notes')
      mkdirSync(notesDir, { recursive: true })
      const now = new Date()
      const dateStamp = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}-${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}`
      const safeName = sanitizeMeetingFilename(req.title)
      const resolvedPath = resolve(notesDir, `${safeName}-${dateStamp}.md`)
      if (!resolvedPath.startsWith(`${notesDir}${sep}`)) {
        throw new Error('Refused to write meeting notes outside NEURA-Meeting-Notes.')
      }
      writeFileSync(resolvedPath, markdown, { encoding: 'utf8', mode: 0o600 })
      auditLogStore?.append({
        category: 'voice',
        title: 'Exported meeting notes (Markdown)',
        summary: `Saved to ${resolvedPath} (${req.keyTakeaways.length} takeaways, ${req.actionItems.length} actions, ${req.transcript.length} transcript entries).`,
        status: 'completed',
      })
      return {
        exported: true,
        format: 'markdown' as const,
        filePath: resolvedPath,
        message: `Saved Markdown notes to ${resolvedPath}`,
        markdown,
      }
    }

    case 'startShadowMode': {
      const state = await startShadowSession({
        surface: req.surface,
        targetLabel: req.targetLabel,
      })
      auditLogStore?.append({
        category: 'workflow',
        title: 'Shadow Mode started',
        summary: `Started passive Shadow Mode observation on ${state.surface}${state.targetLabel ? ` (${state.targetLabel})` : ''}.`,
        status: 'info',
        surface: state.surface,
      })
      return state
    }

    case 'pauseShadowMode': {
      shadowTeachWatcher?.pause()
      if (shadowBrowserRecording && isBrowserDriver(activeDriver)) {
        try {
          activeDriver.pauseRecording()
        } catch {
          // Ignore pause failures if driver closed.
        }
      }
      const state = shadowManager.pause()
      emitShadowState(state)
      return state
    }

    case 'resumeShadowMode': {
      const state = shadowManager.resume()
      if (state.status === 'observing') {
        if (shadowTeachWatcher) {
          shadowTeachWatcher.resume()
        } else if (process.platform === 'darwin' && (!shadowBrowserRecording || state.surface === 'mac')) {
          shadowTeachWatcher = new DesktopTeachWatcher({
            pollFrontmost: () => getCurrentFrontmostApp(),
            pollBrowserUrl: (appName) => getActiveMacBrowserUrl(appName),
            onEvent: (evt) => {
              const next = shadowManager.observeEvent(evt)
              emitShadowState(next)
            },
          })
          shadowTeachWatcher.start()
        }
        if (shadowBrowserRecording && isBrowserDriver(activeDriver)) {
          try {
            activeDriver.resumeRecording()
          } catch {
            // Ignore resume failures if driver closed.
          }
        }
        startShadowIdleTimer()
      }
      emitShadowState(state)
      return state
    }

    case 'finishShadowMode': {
      stopShadowWatchers()
      const state = shadowManager.finish()
      emitShadowState(state)
      return state
    }

    case 'discardShadowMode': {
      stopShadowWatchers()
      const state = shadowManager.discard()
      emitShadowState(state)
      return state
    }

    case 'getShadowState': {
      return shadowManager.getState()
    }

    case 'recordShadowDemoEvent': {
      const state = shadowManager.observeEvent(req.event)
      emitShadowState(state)
      return state
    }

    case 'saveShadowWorkflow': {
      const wf = compileShadowTimelineToWorkflow({
        name: req.name,
        description: req.description,
        timeline: req.timeline,
        surface: req.surface,
        targetUrl: req.targetUrl,
      })
      const saved = workflowStore.save(wf)
      workflowVersionStore.recordSnapshot(saved, 'Saved from NEURA Shadow Mode')
      stopShadowWatchers()
      const cleared = shadowManager.discard()
      emitShadowState(cleared)
      auditLogStore?.append({
        category: 'workflow',
        title: saved.name,
        summary: `Saved NEURA Shadow Mode workflow (${saved.steps.length} step${saved.steps.length === 1 ? '' : 's'}) to library.`,
        status: 'completed',
        surface: saved.surface,
      })
      return saved
    }

    case 'quit':
      desktopTeachWatcher.stop()
      stopShadowWatchers()
      shadowManager.discard()
      hideScreenSpotlight(true)
      closeSnipWindows()
      workflowScheduler?.stop()
      appTray?.destroy()
      appTray = null
      void cleanShareProcess?.dispose()
      await releaseActiveDriver()
      await localRuntimeInstance?.shutdown().catch(() => {})
      globalShortcut.unregisterAll()
      app.quit()
      return { ok: true }
  }
}

let telemetry: TelemetryReporter = createSentryReporter({ dsn: '' })

app.whenReady().then(async () => {
  await loadConfig()

  const sentryDsn = readWorkspaceEnv('SENTRY_DSN')
  telemetry = createSentryReporter({
    dsn: sentryDsn,
    release: `neura@${app.getVersion()}`,
    environment: app.isPackaged ? 'production' : 'development',
  })

  process.on('uncaughtException', (err) => {
    void telemetry.captureException(err, { source: 'main.uncaughtException' })
  })
  process.on('unhandledRejection', (reason) => {
    void telemetry.captureException(reason, { source: 'main.unhandledRejection' })
  })

  const userDataDir = app.getPath('userData')
  workflowStore = new WorkflowStore(join(userDataDir, 'neura-workflows.json'))
  workflowVersionStore = new WorkflowVersionStore(join(userDataDir, 'neura-workflow-versions.json'))
  workflowVersionStore.load()
  memoryStore = new MemoryStore(join(userDataDir, 'neura-memories.json'))
  auditLogStore = new AuditLogStore(join(userDataDir, 'neura-audit.jsonl'))
  auditLogStore.load()
  workflowScheduler = new WorkflowScheduler(join(userDataDir, 'neura-schedules.json'), {
    onTrigger: handleScheduledWorkflowTrigger,
  })
  await workflowScheduler.load()
  workflowScheduler.start()

  connectorRegistry = new ConnectorRegistry({
    reportsDir: join(app.getPath('documents'), 'NEURA Reports'),
  })
  const validConnectorIds = new Set<string>([
    'github',
    'wikipedia',
    'local-reports',
    'notion',
    'slack',
    'linear',
  ])
  if (storedConfig.encryptedConnectorSecrets) {
    for (const [id, encrypted] of Object.entries(storedConfig.encryptedConnectorSecrets)) {
      if (!validConnectorIds.has(id)) continue
      const raw = decryptSecret(encrypted)
      if (!raw) continue
      try {
        const parsed = JSON.parse(raw) as { token?: string; webhookUrl?: string }
        if (parsed && typeof parsed === 'object' && (parsed.token || parsed.webhookUrl)) {
          connectorRegistry.configure(id as ConnectorId, {
            token: typeof parsed.token === 'string' ? parsed.token : undefined,
            webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl : undefined,
          })
        }
      } catch {
        // Ignore invalid or corrupted stored connector credentials.
      }
    }
  }

  ipcMain.handle('neura', async (event, rawRequest: unknown) => {
    const isAuthorizedSender =
      (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) ||
      (snipSelectWindow &&
        !snipSelectWindow.isDestroyed() &&
        event.sender === snipSelectWindow.webContents) ||
      (snipCardWindow &&
        !snipCardWindow.isDestroyed() &&
        event.sender === snipCardWindow.webContents)
    if (!isAuthorizedSender) {
      throw new Error('Unauthorized IPC sender.')
    }
    const parsed = requestSchema.safeParse(rawRequest)
    if (!parsed.success) {
      const kind =
        rawRequest && typeof rawRequest === 'object' && 'kind' in rawRequest
          ? String((rawRequest as { kind?: unknown }).kind ?? 'unknown')
          : 'unknown'
      const firstIssue = parsed.error.issues[0]
      const issuePath = firstIssue?.path?.length ? firstIssue.path.join('.') : 'payload'
      throw new Error(
        `Invalid IPC request (${kind}): ${issuePath}: ${firstIssue?.message ?? 'schema mismatch'}.`,
      )
    }
    try {
      return await handleRequest(parsed.data as Request)
    } catch (err) {
      void telemetry.captureException(err, { source: 'ipc', kind: parsed.data.kind })
      throw err
    }
  })

  app.on('browser-window-created', (_evt, win) => {
    try {
      win.setContentProtection(Boolean(storedConfig.privacySettings.enabled))
    } catch {
      // Ignore platform content-protection errors on newly created windows.
    }
  })

  powerMonitor.on('suspend', () => {
    if (cleanShareRuntime.active) {
      void stopCleanShareInternal('System entered sleep')
    }
  })

  screen.on('display-removed', (_event, oldDisplay) => {
    if (cleanShareRuntime.active && cleanShareRuntime.displayId === String(oldDisplay.id)) {
      cleanShareRuntime.active = false
      cleanShareRuntime.interrupted = true
      cleanShareRuntime.filterVerified = false
      cleanShareRuntime.fps = 0
      cleanShareRuntime.error = 'Selected display was disconnected.'
      cleanShareRuntime.updatedAt = Date.now()
      void cleanShareProcess?.stop().catch(() => {})
      auditLogStore?.append({
        category: 'system',
        title: 'Clean Share interrupted',
        summary: 'Selected display was disconnected while Clean Share was active.',
        status: 'stopped',
      })
      emitPrivacyState()
    }
  })

  createWindow()
  createTray()
  registerShortcuts()

  app.on('activate', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
    } else {
      revealWindow()
    }
  })
})

app.on('will-quit', () => {
  desktopTeachWatcher.stop()
  stopShadowWatchers()
  shadowManager.discard()
  hideScreenSpotlight(true)
  closeSnipWindows()
  globalShortcut.unregisterAll()
  workflowScheduler?.stop()
  appTray?.destroy()
  appTray = null
  void cleanShareProcess?.dispose()
  void releaseActiveDriver()
  void localRuntimeInstance?.shutdown().catch(() => {})
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
