import type { Update } from '../core/agent'
import { getLiveScreenState, grabLiveFrame, startLiveScreen } from './liveScreen'
import type { Bridge, Config, DesktopEvent, Request, ResponseMap, Target } from '../core/ipc'
import {
  CLEAN_SHARE_WINDOW_TITLE,
  DEFAULT_PRIVACY_SETTINGS,
  computePrivacyStatusState,
  detectPrivacyShortcutConflicts,
  mergePrivacySettings,
} from '../core/privacyMode'
import { suggestSkillsForApp } from '../core/skills'
import { ShadowSessionManager, compileShadowTimelineToWorkflow } from '../core/shadowMode'
import type {
  AuditEntry,
  BrowserTabInfo,
  CleanShareStatus,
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
  MemoryItem,
  OrchestratorEvent,
  OrchestratorResult,
  PageExtraction,
  PlanExecutionEvent,
  PlanStep,
  PlatformCapabilities,
  PrivacySettings,
  PrivacyStatePayload,
  RecordedEvent,
  ScreenAnalysis,
  ShadowSessionState,
  SnipAnalysisResult,
  SnipCapturePayload,
  SnipCardState,
  SnipCategory,
  SnipMode,
  SystemHealthSnapshot,
  SystemPermissions,
  UpdateCheckResult,
  VisionOperatorResult,
  WorkflowDefinition,
  WorkflowNodeKind,
  WorkflowSchedule,
  WorkflowScheduleMode,
  WorkflowStep,
  WorkflowVariable,
  WorkflowVersionSnapshot,
  WorkspaceProfile,
} from '../core/types'

declare global {
  interface Window {
    neura?: Bridge
  }
}

const STORAGE_KEYS = {
  workflows: 'neura_preview_workflows_v1',
  memories: 'neura_preview_memories_v1',
  config: 'neura_preview_config_v1',
  marketplace: 'neura_preview_marketplace_v1',
  marketplaceRatings: 'neura_preview_marketplace_ratings_v1',
  schedules: 'neura_preview_schedules_v1',
  connectorFlags: 'neura_preview_connector_flags_v1',
  workspaceProfile: 'neura_preview_workspace_profile_v1',
  audit: 'neura_preview_audit_v1',
  workflowVersions: 'neura_preview_workflow_versions_v1',
  privacy: 'neura_preview_privacy_v1',
} as const

let previewCleanShareState: {
  active: boolean
  displayId: string | null
  displayLabel: string | null
  width: number
  height: number
  fps: number
  excludedAppCount: number
  excludedWindowCount: number
  filterVerified: boolean
} = {
  active: false,
  displayId: null,
  displayLabel: null,
  width: 0,
  height: 0,
  fps: 30,
  excludedAppCount: 0,
  excludedWindowCount: 0,
  filterVerified: false,
}

function getPreviewPrivacySettings(): PrivacySettings {
  const cfg = getPreviewConfig()
  const base = mergePrivacySettings(DEFAULT_PRIVACY_SETTINGS, {
    enabled: Boolean(cfg.hideFromScreenShare),
  })
  if (typeof window === 'undefined') return base
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.privacy)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<PrivacySettings> | null
    if (!parsed || typeof parsed !== 'object') return base
    return mergePrivacySettings(base, parsed)
  } catch {
    return base
  }
}

function buildPreviewPrivacyState(): PrivacyStatePayload {
  const settings = getPreviewPrivacySettings()
  const cfg = getPreviewConfig()
  const shortcutConflicts = detectPrivacyShortcutConflicts(settings.shortcuts, [
    { label: 'Global Summon', accelerator: cfg.shortcut },
    { label: 'Emergency Stop', accelerator: cfg.emergencyShortcut },
  ])

  const computed = computePrivacyStatusState({
    platform: 'web-preview',
    privacyEnabled: settings.enabled,
    cleanShareActive: previewCleanShareState.active,
    cleanShareInterrupted: false,
    screenRecordingPermission: 'unsupported',
    helperBuilt: false,
    captureProtectionApplied: false,
  })

  const captureProtectionNote = `${computed.captureProtectionNote} (Web Preview: native ScreenCaptureKit Clean Share and OS content protection run in the macOS Electron desktop app via npm run desktop.)`

  const status: CleanShareStatus = {
    active: previewCleanShareState.active,
    state: computed.state,
    displayId: previewCleanShareState.displayId ?? settings.selectedDisplayId ?? 'display-primary',
    displayLabel: previewCleanShareState.displayLabel ?? 'Primary Display (Web Preview)',
    width: previewCleanShareState.active ? previewCleanShareState.width : 0,
    height: previewCleanShareState.active ? previewCleanShareState.height : 0,
    scaleFactor: (typeof window !== 'undefined' && window.devicePixelRatio) || 2,
    fps: previewCleanShareState.fps,
    windowTitle: CLEAN_SHARE_WINDOW_TITLE,
    excludedAppCount: previewCleanShareState.active ? previewCleanShareState.excludedAppCount : 0,
    excludedWindowCount: previewCleanShareState.active
      ? previewCleanShareState.excludedWindowCount
      : 0,
    filterVerified: previewCleanShareState.active ? previewCleanShareState.filterVerified : false,
    helperBuilt: false,
    screenRecordingPermission: 'unsupported',
    captureProtectionSupported: false,
    captureProtectionNote,
    error: null,
    updatedAt: Date.now(),
  }

  return {
    settings,
    status,
    shortcutConflicts,
  }
}

const PREVIEW_STARTED_AT = Date.now()
const previewShadowManager = new ShadowSessionManager()

type PreviewConnectorDescriptor = Omit<ConnectorInfo, 'configured'>

const PREVIEW_CONNECTOR_CATALOG: ReadonlyArray<PreviewConnectorDescriptor> = [
  {
    id: 'github',
    name: 'GitHub',
    description: 'Search public repositories and inspect repository metadata without authentication.',
    category: 'dev',
    requiresAuth: false,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'search_repos',
        label: 'Search Repositories',
        mutating: false,
        placeholder: 'e.g. electron desktop assistant',
      },
      {
        name: 'get_repo_info',
        label: 'Get Repository Info',
        mutating: false,
        placeholder: 'owner/repo',
      },
    ],
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    description: 'Look up concise topic summaries from Wikipedia REST API with zero setup.',
    category: 'research',
    requiresAuth: false,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'lookup_topic',
        label: 'Lookup Topic',
        mutating: false,
        placeholder: 'e.g. WebAssembly',
      },
    ],
  },
  {
    id: 'local-reports',
    name: 'Local Reports',
    description: 'Save sanitized Markdown reports directly to your local NEURA reports directory.',
    category: 'workspace',
    requiresAuth: false,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'save_report',
        label: 'Save Markdown Report',
        mutating: true,
        placeholder: 'filename (letters, numbers, -, _)',
      },
    ],
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search workspace pages and create new Notion pages (approval required for writes).',
    category: 'workspace',
    requiresAuth: true,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'search_pages',
        label: 'Search Pages',
        mutating: false,
        placeholder: 'Search query',
      },
      {
        name: 'create_page',
        label: 'Create Page',
        mutating: true,
        placeholder: 'Page title & content',
      },
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Send notifications via an incoming Slack webhook (approval required).',
    category: 'messaging',
    requiresAuth: true,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'post_message',
        label: 'Post Message',
        mutating: true,
        placeholder: 'Message text',
      },
    ],
  },
  {
    id: 'linear',
    name: 'Linear',
    description: 'List engineering issues and create new issues via GraphQL (approval required for writes).',
    category: 'dev',
    requiresAuth: true,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'list_issues',
        label: 'List Issues',
        mutating: false,
        placeholder: 'Optional filter text',
      },
      {
        name: 'create_issue',
        label: 'Create Issue',
        mutating: true,
        placeholder: 'Issue title & teamId',
      },
    ],
  },
]

const PREVIEW_WORKSPACE_HANDLE_RE = /^[a-z0-9_-]{3,32}$/
const PREVIEW_PAIRING_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'

function getPreviewConnectorFlags(): Partial<Record<ConnectorId, boolean>> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.connectorFlags)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const result: Partial<Record<ConnectorId, boolean>> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'boolean') {
        result[k as ConnectorId] = v
      }
    }
    return result
  } catch {
    return {}
  }
}

function getPreviewConnectors(): ConnectorInfo[] {
  const flags = getPreviewConnectorFlags()
  return PREVIEW_CONNECTOR_CATALOG.map((item) => ({
    ...item,
    configured: !item.requiresAuth || Boolean(flags[item.id]),
  }))
}

function createPreviewGuestWorkspaceProfile(): WorkspaceProfile {
  return {
    signedIn: false,
    handle: 'guest',
    displayName: 'Guest (Local Only)',
    workspaceId: 'ws_local_guest',
    cloudEnabled: false,
    lastUpdatedAt: Date.now(),
  }
}

function getPreviewWorkspaceProfile(): WorkspaceProfile {
  if (typeof window === 'undefined') return createPreviewGuestWorkspaceProfile()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.workspaceProfile)
    if (!raw) return createPreviewGuestWorkspaceProfile()
    const parsed = JSON.parse(raw) as Partial<WorkspaceProfile> | null
    if (!parsed || typeof parsed !== 'object' || typeof parsed.handle !== 'string') {
      return createPreviewGuestWorkspaceProfile()
    }
    return {
      signedIn: Boolean(parsed.signedIn),
      handle: parsed.handle,
      displayName:
        typeof parsed.displayName === 'string' && parsed.displayName.trim()
          ? parsed.displayName
          : parsed.handle,
      workspaceId:
        typeof parsed.workspaceId === 'string' && parsed.workspaceId.trim()
          ? parsed.workspaceId
          : 'ws_local_guest',
      ...(typeof parsed.pairingCode === 'string' && parsed.pairingCode
        ? { pairingCode: parsed.pairingCode }
        : {}),
      cloudEnabled: Boolean(parsed.cloudEnabled),
      lastUpdatedAt:
        typeof parsed.lastUpdatedAt === 'number' ? parsed.lastUpdatedAt : Date.now(),
    }
  } catch {
    return createPreviewGuestWorkspaceProfile()
  }
}

async function derivePreviewWorkspaceIdentity(
  handle: string,
  passphrase: string,
): Promise<{ workspaceId: string; pairingCode: string }> {
  const material = `neura-workspace-preview-v1:${handle}:${passphrase}`
  let bytes: Uint8Array
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const encoded = new TextEncoder().encode(material)
    const digest = await crypto.subtle.digest('SHA-256', encoded)
    bytes = new Uint8Array(digest)
  } else {
    // Deterministic pure-JS fallback when Web Crypto subtle is unavailable
    bytes = new Uint8Array(32)
    let h1 = 0x811c9dc5
    let h2 = 0x9e3779b9
    for (let i = 0; i < material.length; i++) {
      const ch = material.charCodeAt(i)
      h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0
      h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0
    }
    for (let i = 0; i < 32; i++) {
      h1 = Math.imul(h1 ^ (i + 17), 0x01000193) >>> 0
      h2 = Math.imul(h2 ^ h1, 0x27d4eb2d) >>> 0
      bytes[i] = (h1 ^ h2) & 0xff
    }
  }

  let hex = ''
  for (let i = 0; i < 8; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  const letters = [
    PREVIEW_PAIRING_LETTERS[bytes[8] % PREVIEW_PAIRING_LETTERS.length],
    PREVIEW_PAIRING_LETTERS[bytes[9] % PREVIEW_PAIRING_LETTERS.length],
    PREVIEW_PAIRING_LETTERS[bytes[10] % PREVIEW_PAIRING_LETTERS.length],
  ].join('')
  const digits = [bytes[11] % 10, bytes[12] % 10, bytes[13] % 10].join('')
  return {
    workspaceId: `ws_${hex}`,
    pairingCode: `${letters}-${digits}`,
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

const VALID_NODE_KINDS = new Set<WorkflowNodeKind>([
  'input',
  'action',
  'condition',
  'approval',
  'verify',
])

const DANGEROUS_WORKFLOW_PATTERNS = [
  /<script\b/i,
  /\beval\s*\(/i,
  /\bnew\s+Function\s*\(/i,
  /\bchild_process\b/i,
  /\brequire\s*\(/i,
  /\bprocess\.env\b/i,
  /\b__proto__\b/i,
  /\bconstructor\s*\[/i,
  /javascript\s*:/i,
  /\brm\s+-rf\b/i,
]

const SECRET_MEMORY_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\b(api[_ -]?key|secret[_ -]?key|password|passcode|bearer|private[_ -]?key|access[_ -]?token)\s*[:=]\s*\S+/i,
  /\b(?:\d[ -]*?){13,19}\b/,
]

const SHELL_COMMAND_PATTERNS = [
  /\brm\s+-rf\b/i,
  /\bsudo\b/i,
  /\b(bash|zsh|sh|cmd\.exe|powershell)\s+(-c|\/c)\b/i,
  /\b(run|execute)\s+(a\s+)?(shell|bash|terminal|zsh)\s+command\b/i,
  /\bcurl\b[^|]*\|\s*(sh|bash|zsh)\b/i,
  /\bosascript\b/i,
  /\bkillall\b/i,
  /\bchmod\s+777\b/i,
  /\bmkfs\b|\bdd\s+if=/i,
]

const APPROVED_PREVIEW_APPS = [
  'Calculator',
  'TextEdit',
  'Notes',
  'Safari',
  'Google Chrome',
  'Finder',
  'Calendar',
  'Preview',
  'Mail',
  'Slack',
  'Visual Studio Code',
]

function buildPreviewScreenSvg(sourceName: string, note: string): string {
  const safeSource = sourceName.replace(/[<>&"]/g, '')
  const safeNote = note.replace(/[<>&"]/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b0b16"/>
      <stop offset="100%" stop-color="#15152b"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#8b5cf6"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
  <rect width="960" height="540" rx="16" fill="url(#bg)"/>
  <rect x="24" y="24" width="912" height="44" rx="10" fill="#18182e" stroke="rgba(255,255,255,0.09)"/>
  <circle cx="48" cy="46" r="6" fill="#ef4444"/>
  <circle cx="68" cy="46" r="6" fill="#f59e0b"/>
  <circle cx="88" cy="46" r="6" fill="#10b981"/>
  <text x="116" y="51" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="14" font-weight="600">${safeSource} - NEURA Screen Vision Preview</text>
  <rect x="24" y="88" width="580" height="428" rx="14" fill="#101022" stroke="rgba(139,92,246,0.35)"/>
  <rect x="48" y="116" width="532" height="52" rx="10" fill="#1b1b33" stroke="rgba(34,211,238,0.3)"/>
  <text x="68" y="148" fill="#cbd5e1" font-family="system-ui,sans-serif" font-size="15">NEURA Autonomous Command Bar &amp; Screen Inspector</text>
  <rect x="48" y="192" width="250" height="120" rx="12" fill="rgba(139,92,246,0.14)" stroke="#8b5cf6"/>
  <text x="68" y="232" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="16" font-weight="700">Analyze My Screen</text>
  <text x="68" y="258" fill="#a78bfa" font-family="monospace" font-size="12">bounds: 48, 192 · 250x120</text>
  <rect x="318" y="192" width="262" height="120" rx="12" fill="rgba(34,211,238,0.12)" stroke="#22d3ee"/>
  <text x="338" y="232" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="16" font-weight="700">Live Execution Plan</text>
  <text x="338" y="258" fill="#67e8f9" font-family="monospace" font-size="12">bounds: 318, 192 · 262x120</text>
  <rect x="48" y="340" width="532" height="148" rx="12" fill="rgba(245,158,11,0.08)" stroke="rgba(245,158,11,0.35)"/>
  <text x="68" y="376" fill="#fde68a" font-family="system-ui,sans-serif" font-size="14" font-weight="700">Web Preview Mode Notice</text>
  <text x="68" y="406" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="13">${safeNote}</text>
  <text x="68" y="434" fill="#94a3b8" font-family="monospace" font-size="12">Launch full Electron runtime with: npm run desktop</text>
  <rect x="624" y="88" width="312" height="428" rx="14" fill="#101022" stroke="rgba(255,255,255,0.09)"/>
  <text x="646" y="124" fill="#a78bfa" font-family="system-ui,sans-serif" font-size="13" font-weight="700">DETECTED APPS &amp; CONTROLS</text>
  <rect x="646" y="144" width="268" height="42" rx="8" fill="#18182e"/>
  <text x="662" y="170" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="13">NEURA Desktop Workspace</text>
  <rect x="646" y="198" width="268" height="42" rx="8" fill="#18182e"/>
  <text x="662" y="224" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="13">Switchboard Demo Browser</text>
  <rect x="646" y="252" width="268" height="42" rx="8" fill="#18182e"/>
  <text x="662" y="278" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="13">Calculator (Approved App)</text>
  <rect x="646" y="452" width="268" height="40" rx="10" fill="url(#accent)"/>
  <text x="708" y="477" fill="#ffffff" font-family="system-ui,sans-serif" font-size="14" font-weight="700">In-Memory Only</text>
</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function buildPreviewScreenAnalysis(question?: string, sourceId?: string): ScreenAnalysis {
  const cleanQ = (question ?? '').trim()
  const sourceName = sourceId || 'Primary Display (Web Preview)'
  const asksAboutError = /\berror|fail|bug|warning|exception|crash|fix\b/i.test(cleanQ)
  const note =
    'Electron desktopCapturer provides real live multi-monitor capture when launched via npm run desktop.'
  return {
    sourceName,
    capturedAt: Date.now(),
    image: buildPreviewScreenSvg(sourceName, note),
    summary:
      'Web Preview inspection snapshot of the NEURA Obsidian workspace. Real multi-monitor screen capture runs via Electron desktopCapturer when launched with `npm run desktop`.',
    answer: cleanQ
      ? asksAboutError
        ? 'No fatal runtime errors detected in the active workspace. Note: live OS screen capture is unavailable in Web Preview Mode; run `npm run desktop` to inspect live displays and native macOS windows.'
        : `Preview inspection for "${cleanQ}": NEURA Dashboard, Autonomous Command Bar, Live Execution Panel, and Quick Connect Surfaces are visible. Launch \`npm run desktop\` for real Electron desktopCapturer frames.`
      : 'Visible workspace shows NEURA Command Center with Analyze My Screen, Structured Planner, and Live Execution Panel ready. Run `npm run desktop` for real multi-monitor capture.',
    visibleApps: ['NEURA Desktop', 'Browser Preview', 'Calculator (Approved)', 'TextEdit (Approved)'],
    detectedErrors: asksAboutError
      ? ['Web Preview Mode: Native Electron desktopCapturer is inactive until launched via `npm run desktop`.']
      : [],
    elements: [
      {
        label: 'Autonomous Command Input',
        role: 'textbox',
        confidence: 0.97,
        hint: 'Enter natural-language desktop or browser goals',
        bounds: { x: 48, y: 116, width: 532, height: 52 },
      },
      {
        label: 'Analyze My Screen',
        role: 'button',
        confidence: 0.99,
        hint: 'One-click screen capture and multimodal inspection',
        bounds: { x: 48, y: 192, width: 250, height: 120 },
      },
      {
        label: 'Live Execution Panel',
        role: 'region',
        confidence: 0.95,
        hint: 'Displays 9-state lifecycle, step plan, and approval gates',
        bounds: { x: 318, y: 192, width: 262, height: 120 },
      },
      {
        label: 'Emergency Stop',
        role: 'button',
        confidence: 0.99,
        hint: 'Immediate halt shortcut (Cmd+Shift+Esc)',
        bounds: { x: 780, y: 16, width: 156, height: 36 },
      },
    ],
    suggestedActions: [
      'Open Calculator and calculate 25 multiplied by 8',
      'Type Hello World',
      'Open TextEdit',
      'Repeat Switchboard Keyboard Research for wireless',
    ],
    provider: 'web-preview-local',
  }
}

function parseMathExpression(goal: string): { expression: string; displayExpr: string; expected: string } | null {
  const normalized = goal
    .toLowerCase()
    .replace(/\bmultiplied\s+by\b|\btimes\b|×/g, '*')
    .replace(/\bdivided\s+by\b|\bover\b|÷/g, '/')
    .replace(/\bplus\b|\badd\b/g, '+')
    .replace(/\bminus\b|\bsubtract\b/g, '-')

  const match = normalized.match(/(-?\d+(?:\.\d+)?)\s*([+\-*/])\s*(-?\d+(?:\.\d+)?)/)
  if (!match) return null
  const a = Number(match[1])
  const op = match[2]
  const b = Number(match[3])
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  let result: number
  if (op === '+') result = a + b
  else if (op === '-') result = a - b
  else if (op === '*') result = a * b
  else {
    if (b === 0) return null
    result = Number((a / b).toFixed(6))
  }
  const displayOp = op === '*' ? '×' : op === '/' ? '÷' : op
  return {
    expression: `${a}${op}${b}=`,
    displayExpr: `${a} ${displayOp} ${b}`,
    expected: String(result),
  }
}

function buildPreviewExecutionPlan(goal: string): ExecutionPlan {
  const clean = goal.trim()
  if (!clean) {
    throw new Error('Please enter a task or command to plan.')
  }
  for (const pattern of SHELL_COMMAND_PATTERNS) {
    if (pattern.test(clean)) {
      throw new Error(
        'Security policy blocked arbitrary shell command execution. NEURA only plans structured UI, browser, screen, and approved app actions.',
      )
    }
  }

  const planId = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const now = Date.now()
  const makeStep = (
    index: number,
    step: Omit<PlanStep, 'id' | 'index' | 'status'>,
  ): PlanStep => ({
    id: `${planId}-step-${index}`,
    index,
    status: 'pending',
    ...step,
  })

  // 1. Calculator math (5-step structured plan)
  const math = parseMathExpression(clean)
  if (math && /\b(calc|calculator|calculate|compute|math|multiplied|times|plus|minus|divided)\b/i.test(clean)) {
    return {
      id: planId,
      goal: clean,
      summary: `Open macOS Calculator, enter ${math.displayExpr}, verify the displayed answer (${math.expected}), and report the verified result.`,
      mode: 'desktop',
      requiresApproval: false,
      steps: [
        makeStep(1, {
          title: 'Capture Desktop Context',
          detail: 'Capture an in-memory snapshot of the active screen before launching Calculator.',
          tool: 'screen_capture',
          requiresApproval: false,
        }),
        makeStep(2, {
          title: 'Open Calculator App',
          detail: 'Launch and focus the approved macOS Calculator application.',
          tool: 'open_app',
          params: { app: 'Calculator' },
          requiresApproval: false,
        }),
        makeStep(3, {
          title: `Enter ${math.displayExpr}`,
          detail: `Type "${math.expression}" into Calculator using safe desktop input.`,
          tool: 'type_text',
          params: { text: math.expression, app: 'Calculator' },
          requiresApproval: false,
        }),
        makeStep(4, {
          title: 'Verify Calculator Display',
          detail: `Inspect the Calculator output to confirm it equals ${math.expected}.`,
          tool: 'verify',
          params: { expected: math.expected },
          requiresApproval: false,
        }),
        makeStep(5, {
          title: 'Report Verified Calculation',
          detail: `Return the verified result (${math.displayExpr} = ${math.expected}) to the user.`,
          tool: 'respond',
          params: { answer: `${math.displayExpr} = ${math.expected}` },
          requiresApproval: false,
        }),
      ],
      createdAt: now,
      provider: 'neura-planner-preview',
    }
  }

  // 2. Saved workflow matching
  const workflows = getPreviewWorkflows()
  const lower = clean.toLowerCase()
  const matchedWf = workflows.find((wf) => {
    const wfTokens = wf.name
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 3)
    const hits = wfTokens.filter((t) => lower.includes(t)).length
    return (
      lower.includes(wf.name.toLowerCase()) ||
      (hits >= 2 && /\b(repeat|replay|run|workflow|switchboard|research|keyboard|sorter)\b/i.test(clean))
    )
  })
  if (matchedWf) {
    const forMatch = clean.match(/\bfor\s+(.+)$/i)
    const extractedValue = forMatch ? forMatch[1].trim().replace(/[.?!]+$/, '') : undefined
    const primaryVar = matchedWf.variables[0]
    const extractedVariables: Record<string, string> = {}
    if (primaryVar) {
      extractedVariables[primaryVar.key] = extractedValue || primaryVar.defaultValue
    }
    return {
      id: planId,
      goal: clean,
      summary: `Replay saved workflow "${matchedWf.name}"${extractedValue ? ` with ${primaryVar?.key ?? 'input'} = "${extractedValue}"` : ''} with approval gates preserved.`,
      mode: 'workflow',
      requiresApproval: matchedWf.steps.some((s) => s.kind === 'approval' || s.requiresApproval),
      matchedWorkflowId: matchedWf.id,
      extractedVariables,
      steps: [
        makeStep(1, {
          title: `Load Saved Workflow: ${matchedWf.name}`,
          detail: `Bind workflow variables (${Object.entries(extractedVariables).map(([k, v]) => `${k}=${v}`).join(', ') || 'defaults'}).`,
          tool: 'workflow_replay',
          params: { workflowId: matchedWf.id, ...extractedVariables },
          requiresApproval: matchedWf.steps.some((s) => s.kind === 'approval' || s.requiresApproval),
        }),
        makeStep(2, {
          title: 'Verify Workflow Completion',
          detail: `Confirm all ${matchedWf.steps.length} workflow nodes completed and verification assertions passed.`,
          tool: 'verify',
          requiresApproval: false,
        }),
        makeStep(3, {
          title: 'Summarize Replay Outcome',
          detail: 'Deliver final workflow status and extracted findings.',
          tool: 'respond',
          requiresApproval: false,
        }),
      ],
      createdAt: now,
      provider: 'neura-planner-preview',
    }
  }

  // 3. Screen analysis commands
  if (/\b(screen|what is currently on|explain this error|analyze|what am i looking at|describe.*window)\b/i.test(clean)) {
    return {
      id: planId,
      goal: clean,
      summary: 'Capture the active display in-memory, detect apps/errors/controls, and answer the question directly.',
      mode: 'screen',
      requiresApproval: false,
      steps: [
        makeStep(1, {
          title: 'Capture Active Screen',
          detail: 'Take an in-memory frame snapshot of the selected or primary display (never written to disk).',
          tool: 'screen_capture',
          requiresApproval: false,
        }),
        makeStep(2, {
          title: 'Analyze Visible Apps, Errors & UI Elements',
          detail: `Inspect screen content to answer: "${clean}".`,
          tool: 'screen_analyze',
          params: { question: clean },
          requiresApproval: false,
        }),
        makeStep(3, {
          title: 'Present Structured Screen Analysis',
          detail: 'Display detected controls, bounding boxes, errors, and suggested follow-up actions.',
          tool: 'respond',
          requiresApproval: false,
        }),
      ],
      createdAt: now,
      provider: 'neura-planner-preview',
    }
  }

  // 4. Open approved macOS apps
  const openMatch = clean.match(/\b(?:open|launch|switch to)\s+([a-zA-Z0-9 .]+?)(?:\s+and\s+(.+))?$/i)
  if (openMatch) {
    const requestedApp = openMatch[1].trim()
    const followUp = openMatch[2]?.trim()
    const approved = APPROVED_PREVIEW_APPS.find(
      (app) => app.toLowerCase() === requestedApp.toLowerCase() || requestedApp.toLowerCase().includes(app.toLowerCase()),
    )
    if (!approved) {
      throw new Error(
        `App "${requestedApp}" is not on the approved desktop allowlist (${APPROVED_PREVIEW_APPS.join(', ')}).`,
      )
    }
    const steps: PlanStep[] = [
      makeStep(1, {
        title: 'Capture Workspace Snapshot',
        detail: 'Record baseline screen state before switching active applications.',
        tool: 'screen_capture',
        requiresApproval: false,
      }),
      makeStep(2, {
        title: `Open ${approved}`,
        detail: `Launch and focus the approved application "${approved}".`,
        tool: 'open_app',
        params: { app: approved },
        requiresApproval: false,
      }),
    ]
    if (followUp) {
      const typeFollowUp = followUp.match(/^type\s+["“]?(.+?)["”]?$/i)
      steps.push(
        makeStep(3, {
          title: typeFollowUp ? `Type "${typeFollowUp[1]}"` : `Perform Follow-up: ${followUp}`,
          detail: typeFollowUp
            ? `Enter "${typeFollowUp[1]}" into ${approved}.`
            : `Execute follow-up action "${followUp}" inside ${approved}.`,
          tool: typeFollowUp ? 'type_text' : 'click',
          params: typeFollowUp ? { text: typeFollowUp[1], app: approved } : { target: followUp },
          requiresApproval: true,
        }),
      )
    }
    steps.push(
      makeStep(steps.length + 1, {
        title: `Verify ${approved} Is Active`,
        detail: `Confirm "${approved}" window is focused and ready.`,
        tool: 'verify',
        params: { app: approved },
        requiresApproval: false,
      }),
      makeStep(steps.length + 2, {
        title: 'Report Completion',
        detail: `Confirm ${approved} opened cleanly.`,
        tool: 'respond',
        requiresApproval: false,
      }),
    )
    return {
      id: planId,
      goal: clean,
      summary: `Open approved app "${approved}"${followUp ? ` and ${followUp}` : ''}, then verify window focus.`,
      mode: 'desktop',
      requiresApproval: steps.some((s) => s.requiresApproval),
      steps,
      createdAt: now,
      provider: 'neura-planner-preview',
    }
  }

  // 5. Type text command
  const typeMatch = clean.match(/^type\s+["“]?(.+?)["”]?$/i)
  if (typeMatch) {
    const textToType = typeMatch[1].trim()
    return {
      id: planId,
      goal: clean,
      summary: `Type "${textToType}" into the currently focused field after operator approval and verify input.`,
      mode: 'desktop',
      requiresApproval: true,
      steps: [
        makeStep(1, {
          title: 'Inspect Active Input Focus',
          detail: 'Capture current screen to verify an editable field is focused.',
          tool: 'screen_capture',
          requiresApproval: false,
        }),
        makeStep(2, {
          title: `Type "${textToType}"`,
          detail: `Send safe text input "${textToType}" to the focused control.`,
          tool: 'type_text',
          params: { text: textToType },
          requiresApproval: true,
        }),
        makeStep(3, {
          title: 'Verify Entered Text',
          detail: `Confirm "${textToType}" appears in the target field.`,
          tool: 'verify',
          params: { expected: textToType },
          requiresApproval: false,
        }),
        makeStep(4, {
          title: 'Confirm Input Completed',
          detail: 'Report verified typing completion to the operator.',
          tool: 'respond',
          requiresApproval: false,
        }),
      ],
      createdAt: now,
      provider: 'neura-planner-preview',
    }
  }

  // 6. Folder organize
  if (/\borganize\b.*\bfolder\b/i.test(clean)) {
    return {
      id: planId,
      goal: clean,
      summary: 'Inspect connected folder, request explicit approval, and group files by extension without deletion.',
      mode: 'folder',
      requiresApproval: true,
      steps: [
        makeStep(1, {
          title: 'Organize Connected Folder',
          detail: 'Group loose files into clean extension subfolders (requires explicit approval).',
          tool: 'folder_organize',
          requiresApproval: true,
        }),
        makeStep(2, {
          title: 'Verify Folder Structure',
          detail: 'Verify files moved cleanly with zero deletions.',
          tool: 'verify',
          requiresApproval: false,
        }),
        makeStep(3, {
          title: 'Report Folder Summary',
          detail: 'Summarize files organized by extension.',
          tool: 'respond',
          requiresApproval: false,
        }),
      ],
      createdAt: now,
      provider: 'neura-planner-preview',
    }
  }

  // 7. Generic safe browser/desktop structured plan
  return {
    id: planId,
    goal: clean,
    summary: `Observe active workspace, execute "${clean}" with human approval on mutating actions, and verify the result.`,
    mode: 'browser',
    requiresApproval: true,
    steps: [
      makeStep(1, {
        title: 'Observe Target Surface',
        detail: 'Capture current DOM / screen state and enumerate interactive controls.',
        tool: 'screen_capture',
        requiresApproval: false,
      }),
      makeStep(2, {
        title: 'Execute Target Action',
        detail: `Carry out "${clean}" via structured browser or desktop controls.`,
        tool: 'browser_action',
        params: { goal: clean },
        requiresApproval: true,
      }),
      makeStep(3, {
        title: 'Verify Outcome',
        detail: 'Inspect post-action state to confirm the requested change succeeded.',
        tool: 'verify',
        requiresApproval: false,
      }),
      makeStep(4, {
        title: 'Summarize Result',
        detail: 'Report verified completion back to the user.',
        tool: 'respond',
        requiresApproval: false,
      }),
    ],
    createdAt: now,
    provider: 'neura-planner-preview',
  }
}

const updateListeners = new Set<(evt: Update) => void>()
const eventListeners = new Set<(evt: DesktopEvent) => void>()

function emitPreviewUpdate(evt: Update) {
  updateListeners.forEach((fn) => fn(evt))
  eventListeners.forEach((fn) => fn({ channel: 'agent', event: evt }))
}

function emitPreviewEvent(evt: DesktopEvent) {
  eventListeners.forEach((fn) => fn(evt))
}

const DEFAULT_CONFIG: Config = {
  provider: 'direct',
  model: 'gemini-3.5-flash-lite',
  shortcut: 'CommandOrControl+Shift+Space',
  emergencyShortcut: 'CommandOrControl+Shift+Escape',
  hasKey: false,
  hasAssemblyKey: false,
  voice: true,
  windowMode: 'dashboard',
  hideFromScreenShare: false,
  memorySettings: {
    localOnly: true,
    retentionDays: 30,
    autoSuggest: false,
  },
}

const MARKETPLACE_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'mkt-switchboard-research',
    name: 'Switchboard Keyboard Price Researcher',
    description:
      'Searches the Switchboard catalog by keyword and budget ceiling, compares the top three results, and verifies the comparison matrix rendered cleanly.',
    surface: 'browser',
    targetUrl: 'https://catalog.neura.invalid/',
    category: 'research',
    version: 2,
    author: 'NEURA Core',
    permissions: [
      'browser:read-dom (connected tab only)',
      'browser:type (Search keyboards, Maximum price)',
      'browser:click (Search, Compare top three)',
    ],
    variables: [
      {
        key: 'search_query',
        label: 'Keyboard Query',
        defaultValue: 'mechanical',
        description: 'Keywords or layout to filter products by.',
      },
      {
        key: 'max_price',
        label: 'Max Price (INR)',
        defaultValue: '5000',
        description: 'Upper budget bound for matching models.',
      },
    ],
    steps: [
      {
        id: 'step-1',
        kind: 'input',
        title: 'Provide Search Parameters',
        description: 'Bind keyboard search query and budget cap before running.',
        variableKey: 'search_query',
        position: { x: 40, y: 70 },
      },
      {
        id: 'step-2',
        kind: 'action',
        title: 'Enter Keyboard Query',
        description: 'Type the requested query into the Search keyboards field.',
        actionKind: 'type',
        targetLabel: 'Search keyboards',
        selector: '#query',
        valueTemplate: '{{search_query}}',
        variableKey: 'search_query',
        position: { x: 340, y: 70 },
      },
      {
        id: 'step-3',
        kind: 'action',
        title: 'Set Maximum Price',
        description: 'Fill Maximum price (INR) with the budget ceiling.',
        actionKind: 'type',
        targetLabel: 'Maximum price (INR)',
        selector: '#limit',
        valueTemplate: '{{max_price}}',
        variableKey: 'max_price',
        position: { x: 640, y: 70 },
      },
      {
        id: 'step-4',
        kind: 'approval',
        title: 'Confirm Catalog Search',
        description: 'Pause for explicit operator approval before submitting search filters.',
        actionKind: 'click',
        targetLabel: 'Search',
        selector: 'button',
        requiresApproval: true,
        position: { x: 640, y: 270 },
      },
      {
        id: 'step-5',
        kind: 'condition',
        title: 'Check Comparison Eligibility',
        description: 'Ensure at least 3 keyboards matched before enabling comparison view.',
        condition: 'results.count >= 3',
        expectedText: 'keyboards found',
        position: { x: 340, y: 270 },
      },
      {
        id: 'step-6',
        kind: 'verify',
        title: 'Verify Top Three Comparison',
        description: 'Click Compare top three and verify the comparison heading appears.',
        actionKind: 'click',
        targetLabel: 'Compare top three',
        selector: '#compare',
        expectedText: 'Comparing three keyboards',
        position: { x: 40, y: 270 },
      },
    ],
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 14,
    updatedAt: Date.now() - 1000 * 60 * 60 * 24 * 2,
    runCount: 418,
    rating: 4.9,
    source: 'template',
  },
  {
    id: 'mkt-downloads-organizer',
    name: 'Workspace Folder Smart Sorter',
    description:
      'Inspects a connected practice or workspace folder, pauses for explicit approval, and groups loose files into clean extension subfolders.',
    surface: 'folder',
    category: 'documents',
    version: 1,
    author: 'Maya Lin',
    permissions: [
      'folder:list (connected folder only)',
      'folder:move (organize by extension with approval gate)',
    ],
    variables: [
      {
        key: 'folder_label',
        label: 'Session Label',
        defaultValue: 'Weekly Cleanup',
        description: 'Audit label logged alongside the run.',
      },
    ],
    steps: [
      {
        id: 'f-1',
        kind: 'input',
        title: 'Confirm Target Workspace',
        description: 'Verify the currently connected practice folder before sorting.',
        variableKey: 'folder_label',
        position: { x: 60, y: 90 },
      },
      {
        id: 'f-2',
        kind: 'approval',
        title: 'Approve Extension Grouping',
        description: 'Require explicit confirmation before moving any files on disk.',
        actionKind: 'organize',
        requiresApproval: true,
        position: { x: 380, y: 90 },
      },
      {
        id: 'f-3',
        kind: 'verify',
        title: 'Verify Clean Root Directory',
        description: 'Confirm files were moved into extension folders without deletion.',
        expectedText: 'Organized',
        position: { x: 700, y: 90 },
      },
    ],
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 10,
    updatedAt: Date.now() - 1000 * 60 * 60 * 24 * 3,
    runCount: 289,
    rating: 4.8,
    source: 'template',
  },
  {
    id: 'mkt-pr-triage',
    name: 'GitHub PR Review & CI Triage',
    description:
      'Navigates a connected public pull request tab, inspects check summaries, highlights failing jobs, and prepares a concise review checklist.',
    surface: 'browser',
    targetUrl: 'https://github.com/',
    category: 'development',
    version: 3,
    author: 'Devon Park',
    permissions: [
      'browser:read-dom (connected tab only)',
      'browser:scroll (inspect checks & diff)',
      'browser:highlight (failing check badge)',
    ],
    variables: [
      {
        key: 'check_filter',
        label: 'Check Keyword',
        defaultValue: 'test',
        description: 'CI check name to prioritize during triage.',
      },
    ],
    steps: [
      {
        id: 'pr-1',
        kind: 'input',
        title: 'Set CI Check Filter',
        description: 'Specify which CI job family to highlight first.',
        variableKey: 'check_filter',
        position: { x: 50, y: 80 },
      },
      {
        id: 'pr-2',
        kind: 'action',
        title: 'Scroll to Status Checks',
        description: 'Scroll down to bring the PR merge checks box into view.',
        actionKind: 'scroll',
        direction: 'down',
        position: { x: 360, y: 80 },
      },
      {
        id: 'pr-3',
        kind: 'condition',
        title: 'Detect Failing Checks',
        description: 'Check if any required status check reports failed or timed out.',
        condition: 'page.text.includes("failed")',
        position: { x: 670, y: 80 },
      },
      {
        id: 'pr-4',
        kind: 'verify',
        title: 'Highlight Check Details',
        description: 'Highlight the target status check control for immediate review.',
        actionKind: 'highlight',
        targetLabel: 'Details',
        expectedText: 'Details',
        position: { x: 670, y: 270 },
      },
    ],
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 21,
    updatedAt: Date.now() - 1000 * 60 * 60 * 24 * 1,
    runCount: 642,
    rating: 4.9,
    source: 'template',
  },
  {
    id: 'mkt-focus-brief',
    name: 'Daily Executive Inbox & Calendar Brief',
    description:
      'Reads the connected macOS productivity window in read-only mode, extracts urgent priorities, and drafts a calm top-3 focus summary.',
    surface: 'mac',
    category: 'productivity',
    version: 1,
    author: 'Sora Takahashi',
    permissions: [
      'mac:read-window (selected window only)',
      'mac:accessibility-tree (read-only labels)',
    ],
    variables: [
      {
        key: 'focus_tag',
        label: 'Priority Keyword',
        defaultValue: 'launch',
        description: 'Project or client keyword to rank highest.',
      },
    ],
    steps: [
      {
        id: 'ex-1',
        kind: 'input',
        title: 'Priority Focus Keyword',
        description: 'Weight messages mentioning your priority initiative.',
        variableKey: 'focus_tag',
        position: { x: 60, y: 90 },
      },
      {
        id: 'ex-2',
        kind: 'action',
        title: 'Scroll Active Window',
        description: 'Scan the visible items inside the connected macOS window.',
        actionKind: 'scroll',
        direction: 'down',
        position: { x: 380, y: 90 },
      },
      {
        id: 'ex-3',
        kind: 'verify',
        title: 'Verify Summary Output',
        description: 'Ensure visible items were captured without mutating any state.',
        expectedText: 'Verified read-only scan',
        position: { x: 700, y: 90 },
      },
    ],
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 6,
    updatedAt: Date.now() - 1000 * 60 * 60 * 12,
    runCount: 194,
    rating: 4.7,
    source: 'template',
  },
]

const STARTER_MEMORIES: MemoryItem[] = [
  {
    id: 'mem-1',
    category: 'preference',
    title: 'Always confirm before form submission',
    content: 'Pause for explicit approval before clicking any Submit, Send, or Checkout button.',
    approved: true,
    createdAt: Date.now() - 1000 * 60 * 60 * 48,
    updatedAt: Date.now() - 1000 * 60 * 60 * 48,
    source: 'user',
  },
  {
    id: 'mem-2',
    category: 'instruction',
    title: 'Concise bullet summaries',
    content: 'When summarizing screens or web pages, respond in at most 3 crisp bullet points.',
    approved: true,
    createdAt: Date.now() - 1000 * 60 * 60 * 12,
    updatedAt: Date.now() - 1000 * 60 * 60 * 12,
    source: 'user',
  },
]

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeStorage<T>(key: string, value: T) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota errors in restricted preview contexts
  }
}

function getPreviewWorkflows(): WorkflowDefinition[] {
  const existing = readStorage<WorkflowDefinition[] | null>(STORAGE_KEYS.workflows, null)
  if (existing && Array.isArray(existing) && existing.length > 0) return existing
  const starter: WorkflowDefinition = {
    ...MARKETPLACE_WORKFLOWS[0],
    id: 'wf-starter-switchboard',
    source: 'recorded',
    runCount: 1,
  }
  writeStorage(STORAGE_KEYS.workflows, [starter])
  return [starter]
}

function getPreviewMemories(): MemoryItem[] {
  const existing = readStorage<MemoryItem[] | null>(STORAGE_KEYS.memories, null)
  if (existing && Array.isArray(existing)) return existing
  writeStorage(STORAGE_KEYS.memories, STARTER_MEMORIES)
  return STARTER_MEMORIES
}

function getPreviewConfig(): Config {
  return readStorage<Config>(STORAGE_KEYS.config, DEFAULT_CONFIG)
}

function getPreviewMarketplace(): WorkflowDefinition[] {
  const existing = readStorage<WorkflowDefinition[] | null>(STORAGE_KEYS.marketplace, null)
  if (existing && Array.isArray(existing) && existing.length > 0) return existing
  writeStorage(STORAGE_KEYS.marketplace, MARKETPLACE_WORKFLOWS)
  return MARKETPLACE_WORKFLOWS
}

type PreviewRatingRecord = Record<string, { sum: number; count: number }>

function getPreviewMarketplaceRatings(): PreviewRatingRecord {
  return readStorage<PreviewRatingRecord>(STORAGE_KEYS.marketplaceRatings, {})
}

function getPreviewSchedules(): WorkflowSchedule[] {
  const existing = readStorage<WorkflowSchedule[] | null>(STORAGE_KEYS.schedules, null)
  if (existing && Array.isArray(existing)) return existing
  return []
}

type PreviewWorkflowVersionStore = Record<string, WorkflowVersionSnapshot[]>

function getPreviewWorkflowVersionStore(): PreviewWorkflowVersionStore {
  const raw = readStorage<PreviewWorkflowVersionStore | null>(STORAGE_KEYS.workflowVersions, null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return raw
}

function getPreviewWorkflowVersions(workflowId: string): WorkflowVersionSnapshot[] {
  const store = getPreviewWorkflowVersionStore()
  const list = store[workflowId]
  if (!Array.isArray(list)) return []
  return [...list].sort((a, b) => b.version - a.version || b.savedAt - a.savedAt)
}

function recordPreviewWorkflowVersion(
  workflow: WorkflowDefinition,
  note: string,
): WorkflowVersionSnapshot {
  const store = getPreviewWorkflowVersionStore()
  const existing = Array.isArray(store[workflow.id]) ? store[workflow.id] : []
  const snapshotCopy: WorkflowDefinition = JSON.parse(JSON.stringify(workflow))
  const entry: WorkflowVersionSnapshot = {
    workflowId: workflow.id,
    version: Math.max(1, workflow.version || 1),
    savedAt: Date.now(),
    note: note.trim() || 'Saved snapshot',
    snapshot: snapshotCopy,
  }
  const filtered = existing.filter((item) => item.version !== entry.version)
  store[workflow.id] = [entry, ...filtered]
    .sort((a, b) => b.version - a.version || b.savedAt - a.savedAt)
    .slice(0, 30)
  writeStorage(STORAGE_KEYS.workflowVersions, store)
  return entry
}

function generatePreviewWorkflowFromPrompt(
  prompt: string,
  customName?: string,
): WorkflowDefinition {
  const clean = prompt.trim()
  if (!clean) {
    throw new Error('Describe the workflow you want NEURA to build.')
  }
  for (const pattern of SHELL_COMMAND_PATTERNS) {
    if (pattern.test(clean)) {
      throw new Error(
        'Security policy blocked arbitrary shell command execution. Describe UI, browser, or approved app steps instead.',
      )
    }
  }
  for (const pattern of DANGEROUS_WORKFLOW_PATTERNS) {
    if (pattern.test(clean)) {
      throw new Error(
        'Security policy rejected unsafe script or code patterns in workflow prompt.',
      )
    }
  }
  for (const pattern of SECRET_MEMORY_PATTERNS) {
    if (pattern.test(clean)) {
      throw new Error(
        'Blocked sensitive data: passwords, API keys, tokens, and payment credentials cannot be embedded in workflows.',
      )
    }
  }

  const now = Date.now()
  const id = `wf-${now}-${Math.random().toString(36).slice(2, 6)}`
  const lower = clean.toLowerCase()

  const extractQuery = (fallback: string): string => {
    const match =
      clean.match(
        /\b(?:search(?:\s+for)?|find|look\s+up|query|about|compare)\s+["“']?([^"”'.,;!?]+)["”']?/i,
      ) ?? clean.match(/\bfor\s+["“']?([^"”'.,;!?]+)["”']?$/i)
    const extracted = match?.[1]?.trim()
    return extracted && extracted.length > 0 ? extracted.slice(0, 80) : fallback
  }

  // 1. Switchboard comparison workflow
  if (/\b(switchboard|keyboard|compare|comparison)\b/i.test(clean)) {
    const query = extractQuery('mechanical')
    return {
      id,
      name: customName?.trim() || 'Switchboard Product Comparison',
      description: `Generated from prompt: ${clean}`,
      surface: 'browser',
      category: 'research',
      version: 1,
      author: 'NEURA Studio',
      permissions: ['browser:read-state', 'browser:type (Search)', 'browser:click (Compare)'],
      variables: [
        {
          key: 'search_query',
          label: 'Search Query',
          defaultValue: query,
          description: 'Item or product keyword to search and compare.',
        },
        {
          key: 'max_price',
          label: 'Max Price',
          defaultValue: '150',
          description: 'Optional budget ceiling for comparison.',
        },
      ],
      steps: [
        {
          id: `${id}-step-1`,
          kind: 'input',
          title: 'Set Product Query',
          description: 'Provide the product keyword to search on Switchboard.',
          variableKey: 'search_query',
          valueTemplate: '{{search_query}}',
          position: { x: 48, y: 64 },
        },
        {
          id: `${id}-step-2`,
          kind: 'action',
          title: 'Search Switchboard Catalog',
          description: 'Enter {{search_query}} in the Switchboard search bar.',
          actionKind: 'type',
          targetLabel: 'Search',
          valueTemplate: '{{search_query}}',
          variableKey: 'search_query',
          position: { x: 344, y: 64 },
        },
        {
          id: `${id}-step-3`,
          kind: 'action',
          title: 'Compare Matching Items',
          description: 'Open comparison view for top results under ${{max_price}}.',
          actionKind: 'click',
          targetLabel: 'Compare',
          position: { x: 640, y: 64 },
        },
        {
          id: `${id}-step-4`,
          kind: 'verify',
          title: 'Verify Comparison Summary',
          description: 'Confirm comparison results match {{search_query}}.',
          expectedText: '{{search_query}}',
          position: { x: 48, y: 260 },
        },
      ],
      createdAt: now,
      updatedAt: now,
      runCount: 0,
      source: 'recorded',
    }
  }

  // 2. Calculator workflow
  if (/\b(calculator|calculate|compute|math)\b/i.test(clean)) {
    const parsedMath = parseMathExpression(clean)
    const defaultExpr = parsedMath ? parsedMath.expression : '25*8='
    const expected = parsedMath ? parsedMath.expected : '200'
    return {
      id,
      name: customName?.trim() || 'Calculator Computation Workflow',
      description: `Generated from prompt: ${clean}`,
      surface: 'mac',
      category: 'productivity',
      version: 1,
      author: 'NEURA Studio',
      permissions: ['mac:open-app (Calculator)', 'mac:type (Calculator)'],
      variables: [
        {
          key: 'expression',
          label: 'Math Expression',
          defaultValue: defaultExpr,
          description: 'Expression to type into Calculator (ending with =).',
        },
      ],
      steps: [
        {
          id: `${id}-step-1`,
          kind: 'input',
          title: 'Set Expression',
          description: 'Configure the calculation input expression.',
          variableKey: 'expression',
          valueTemplate: '{{expression}}',
          position: { x: 48, y: 64 },
        },
        {
          id: `${id}-step-2`,
          kind: 'action',
          title: 'Open Calculator',
          description: 'Launch and focus macOS Calculator.',
          actionKind: 'open_app',
          targetLabel: 'Calculator',
          position: { x: 344, y: 64 },
        },
        {
          id: `${id}-step-3`,
          kind: 'action',
          title: 'Type Calculation',
          description: 'Enter {{expression}} into Calculator.',
          actionKind: 'type',
          targetLabel: 'Calculator',
          valueTemplate: '{{expression}}',
          variableKey: 'expression',
          position: { x: 640, y: 64 },
        },
        {
          id: `${id}-step-4`,
          kind: 'verify',
          title: 'Verify Result Display',
          description: 'Confirm Calculator displays the expected result.',
          expectedText: expected,
          position: { x: 48, y: 260 },
        },
      ],
      createdAt: now,
      updatedAt: now,
      runCount: 0,
      source: 'recorded',
    }
  }

  // 3. Notes / TextEdit workflow
  if (/\b(notes|textedit|memo|draft\s+note|write\s+note)\b/i.test(clean)) {
    const appName = /\btextedit\b/i.test(clean) ? 'TextEdit' : 'Notes'
    const textMatch = clean.match(/\b(?:write|type|add|note|draft)\s+["“']?([^"”'.,;!?]+)["”']?/i)
    const defaultNote = textMatch?.[1]?.trim() || 'Meeting action items'
    return {
      id,
      name: customName?.trim() || `${appName} Quick Capture`,
      description: `Generated from prompt: ${clean}`,
      surface: 'mac',
      category: 'productivity',
      version: 1,
      author: 'NEURA Studio',
      permissions: [`mac:open-app (${appName})`, `mac:type (${appName})`],
      variables: [
        {
          key: 'note_text',
          label: 'Note Content',
          defaultValue: defaultNote,
          description: `Text to enter inside ${appName}.`,
        },
      ],
      steps: [
        {
          id: `${id}-step-1`,
          kind: 'input',
          title: 'Set Note Content',
          description: 'Provide the note content to capture.',
          variableKey: 'note_text',
          valueTemplate: '{{note_text}}',
          position: { x: 48, y: 64 },
        },
        {
          id: `${id}-step-2`,
          kind: 'action',
          title: `Open ${appName}`,
          description: `Launch and focus ${appName}.`,
          actionKind: 'open_app',
          targetLabel: appName,
          position: { x: 344, y: 64 },
        },
        {
          id: `${id}-step-3`,
          kind: 'action',
          title: `Type into ${appName}`,
          description: `Type {{note_text}} into the active ${appName} editor.`,
          actionKind: 'type',
          targetLabel: appName,
          valueTemplate: '{{note_text}}',
          variableKey: 'note_text',
          position: { x: 640, y: 64 },
        },
        {
          id: `${id}-step-4`,
          kind: 'verify',
          title: 'Verify Saved Text',
          description: `Confirm {{note_text}} is visible in ${appName}.`,
          expectedText: '{{note_text}}',
          position: { x: 48, y: 260 },
        },
      ],
      createdAt: now,
      updatedAt: now,
      runCount: 0,
      source: 'recorded',
    }
  }

  // 4. GitHub / YouTube / Brave / Browser Search workflow
  const browserApp = /\bbrave\b/i.test(clean)
    ? 'Brave Browser'
    : /\bchrome\b/i.test(clean)
      ? 'Google Chrome'
      : /\bsafari\b/i.test(clean)
        ? 'Safari'
        : null
  const siteInfo = /\bgithub\b/i.test(lower)
    ? { name: 'GitHub', url: 'https://github.com', category: 'development' as const }
    : /\byoutube\b/i.test(lower)
      ? { name: 'YouTube', url: 'https://www.youtube.com', category: 'research' as const }
      : /\bwikipedia\b/i.test(lower)
        ? { name: 'Wikipedia', url: 'https://en.wikipedia.org', category: 'research' as const }
        : /\bgoogle\b/i.test(lower)
          ? { name: 'Google', url: 'https://www.google.com', category: 'research' as const }
          : null

  if (browserApp || siteInfo) {
    const siteName = siteInfo?.name ?? 'Web'
    const siteUrl = siteInfo?.url ?? 'https://www.google.com'
    const query = extractQuery(siteInfo?.name === 'GitHub' ? 'convex' : 'neura')
    const steps: WorkflowStep[] = [
      {
        id: `${id}-step-1`,
        kind: 'input',
        title: 'Set Search Query',
        description: `Parameterize the search term to look up on ${siteName}.`,
        variableKey: 'query',
        valueTemplate: '{{query}}',
        position: { x: 48, y: 64 },
      },
    ]
    const permissions: string[] = []
    if (browserApp) {
      permissions.push(`mac:open-app (${browserApp})`)
      steps.push({
        id: `${id}-step-${steps.length + 1}`,
        kind: 'action',
        title: `Open ${browserApp}`,
        description: `Launch or focus ${browserApp}.`,
        actionKind: 'open_app',
        targetLabel: browserApp,
        position: { x: 48 + (steps.length % 3) * 296, y: 64 + Math.floor(steps.length / 3) * 196 },
      })
    }
    permissions.push(`browser:tab (${siteName})`, `browser:search (${siteName})`)
    steps.push({
      id: `${id}-step-${steps.length + 1}`,
      kind: 'action',
      title: `Go to ${siteName}`,
      description: `Open or switch to a ${siteName} tab (${siteUrl}).`,
      actionKind: 'browser_tab',
      targetLabel: siteName,
      valueTemplate: siteUrl,
      position: { x: 48 + (steps.length % 3) * 296, y: 64 + Math.floor(steps.length / 3) * 196 },
    })
    steps.push({
      id: `${id}-step-${steps.length + 1}`,
      kind: 'action',
      title: `Search ${siteName}`,
      description: `Search ${siteName} for {{query}}.`,
      actionKind: 'browser_search',
      targetLabel: siteName,
      valueTemplate: '{{query}}',
      variableKey: 'query',
      position: { x: 48 + (steps.length % 3) * 296, y: 64 + Math.floor(steps.length / 3) * 196 },
    })
    steps.push({
      id: `${id}-step-${steps.length + 1}`,
      kind: 'verify',
      title: `Verify ${siteName} Results`,
      description: `Confirm ${siteName} displays search results for {{query}}.`,
      expectedText: '{{query}}',
      position: { x: 48 + (steps.length % 3) * 296, y: 64 + Math.floor(steps.length / 3) * 196 },
    })

    return {
      id,
      name:
        customName?.trim() ||
        (browserApp ? `${siteName} Search in ${browserApp.replace(' Browser', '')}` : `${siteName} Search Workflow`),
      description: `Generated from prompt: ${clean}`,
      surface: browserApp ? 'mac' : 'browser',
      targetUrl: siteUrl,
      category: siteInfo?.category ?? 'research',
      version: 1,
      author: 'NEURA Studio',
      permissions,
      variables: [
        {
          key: 'query',
          label: 'Search Query',
          defaultValue: query,
          description: `Query term to search on ${siteName}.`,
        },
      ],
      steps,
      createdAt: now,
      updatedAt: now,
      runCount: 0,
      source: 'recorded',
    }
  }

  // 5. Generic research / custom parameterized workflow
  const topic = extractQuery(clean.slice(0, 48))
  return {
    id,
    name:
      customName?.trim() ||
      `Research: ${topic.length > 36 ? `${topic.slice(0, 36)}…` : topic}`,
    description: `Generated from prompt: ${clean}`,
    surface: 'browser',
    category: 'research',
    version: 1,
    author: 'NEURA Studio',
    permissions: ['browser:read-state', 'browser:search', 'user-approved-execution'],
    variables: [
      {
        key: 'topic',
        label: 'Topic / Input',
        defaultValue: topic,
        description: 'Primary topic or query for this reusable workflow.',
      },
    ],
    steps: [
      {
        id: `${id}-step-1`,
        kind: 'input',
        title: 'Set Research Topic',
        description: 'Configure the topic input for this workflow run.',
        variableKey: 'topic',
        valueTemplate: '{{topic}}',
        position: { x: 48, y: 64 },
      },
      {
        id: `${id}-step-2`,
        kind: 'action',
        title: 'Search for Topic',
        description: 'Query the connected browser surface for {{topic}}.',
        actionKind: 'browser_search',
        targetLabel: 'Search',
        valueTemplate: '{{topic}}',
        variableKey: 'topic',
        position: { x: 344, y: 64 },
      },
      {
        id: `${id}-step-3`,
        kind: 'action',
        title: 'Review Key Findings',
        description: 'Scroll through top results for {{topic}}.',
        actionKind: 'scroll',
        direction: 'down',
        position: { x: 640, y: 64 },
      },
      {
        id: `${id}-step-4`,
        kind: 'verify',
        title: 'Verify Research Output',
        description: 'Confirm results relevant to {{topic}} are loaded.',
        expectedText: '{{topic}}',
        position: { x: 48, y: 260 },
      },
    ],
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'recorded',
  }
}

function getPreviewAuditLog(): AuditEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.audit)
    if (raw !== null) {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) return parsed as AuditEntry[]
    }
  } catch {
    // Fall through to seed initial preview audit entries
  }
  const now = Date.now()
  const seeded: AuditEntry[] = [
    {
      id: 'audit-preview-seed-1',
      timestamp: now - 1000 * 60 * 5,
      category: 'system',
      title: 'NEURA Workspace Initialized',
      summary:
        'Loaded Porcelain Studio preview with local-only memory, safety gates, and 6 context-aware skills.',
      status: 'info',
      durationMs: 38,
    },
    {
      id: 'audit-preview-seed-2',
      timestamp: now - 1000 * 60 * 2,
      category: 'vision',
      title: 'Screen Vision Inspector Ready',
      summary:
        'In-memory screen inspection and Screen-Share Privacy controls initialized in Web Preview.',
      status: 'completed',
      durationMs: 112,
      surface: 'browser',
    },
  ]
  writeStorage(STORAGE_KEYS.audit, seeded)
  return seeded
}

function appendPreviewAuditEntry(entry: Omit<AuditEntry, 'id' | 'timestamp'>): AuditEntry {
  const existing = getPreviewAuditLog()
  const created: AuditEntry = {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    ...entry,
  }
  const next = [created, ...existing].slice(0, 200)
  writeStorage(STORAGE_KEYS.audit, next)
  return created
}

function computePreviewNextRunAt(
  mode: WorkflowScheduleMode,
  intervalMinutes?: number,
  dailyTime?: string,
  now = Date.now(),
): number {
  if (mode === 'daily') {
    const raw = (dailyTime || '09:00').trim()
    const match = raw.match(/^(\d{1,2}):(\d{2})$/)
    const hours = match ? Math.min(23, Math.max(0, Number(match[1]))) : 9
    const minutes = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0
    const next = new Date(now)
    next.setHours(hours, minutes, 0, 0)
    if (next.getTime() <= now) {
      next.setDate(next.getDate() + 1)
    }
    return next.getTime()
  }
  const mins = Math.max(1, Math.min(10080, Math.round(intervalMinutes ?? 60)))
  return now + mins * 60_000
}

function checkScheduleVariablesSafety(variables: Record<string, string>) {
  for (const [key, value] of Object.entries(variables)) {
    const combined = `${key}=${value}`
    for (const pattern of SECRET_MEMORY_PATTERNS) {
      if (pattern.test(value) || pattern.test(combined)) {
        throw new Error(
          `Blocked sensitive data in schedule variable "${key}": API keys, passwords, tokens, and payment credentials cannot be stored in schedules.`,
        )
      }
    }
  }
}

function toWorkflowSlug(name: string, fallbackId: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || fallbackId
}

export function validateWorkflowJson(raw: string): WorkflowDefinition {
  if (!raw || !raw.trim()) {
    throw new Error('Workflow JSON is empty.')
  }
  for (const pattern of DANGEROUS_WORKFLOW_PATTERNS) {
    if (pattern.test(raw)) {
      throw new Error('Security check rejected workflow JSON: executable or unsafe code patterns are not allowed.')
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('Invalid JSON syntax. Please check braces, quotes, and commas.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Workflow JSON must be an object.')
  }
  const obj = parsed as Record<string, unknown>
  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    throw new Error('Workflow must include a non-empty "name" field.')
  }
  if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
    throw new Error('Workflow must include at least one step in "steps".')
  }
  const steps: WorkflowStep[] = obj.steps.map((rawStep, idx) => {
    if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
      throw new Error(`Step #${idx + 1} is not a valid object.`)
    }
    const s = rawStep as Record<string, unknown>
    const kind = s.kind as WorkflowNodeKind
    if (!VALID_NODE_KINDS.has(kind)) {
      throw new Error(`Step #${idx + 1} has unsupported node kind "${String(s.kind)}".`)
    }
    const pos =
      s.position && typeof s.position === 'object'
        ? (s.position as { x?: unknown; y?: unknown })
        : {}
    return {
      id: typeof s.id === 'string' && s.id.trim() ? s.id : `step-${idx + 1}`,
      kind,
      title: typeof s.title === 'string' && s.title.trim() ? s.title : `Step ${idx + 1}`,
      description: typeof s.description === 'string' ? s.description : '',
      actionKind: typeof s.actionKind === 'string' ? (s.actionKind as WorkflowStep['actionKind']) : undefined,
      targetLabel: typeof s.targetLabel === 'string' ? s.targetLabel : undefined,
      selector: typeof s.selector === 'string' ? s.selector : undefined,
      valueTemplate: typeof s.valueTemplate === 'string' ? s.valueTemplate : undefined,
      variableKey: typeof s.variableKey === 'string' ? s.variableKey : undefined,
      direction: s.direction === 'up' || s.direction === 'down' ? s.direction : undefined,
      expectedText: typeof s.expectedText === 'string' ? s.expectedText : undefined,
      condition: typeof s.condition === 'string' ? s.condition : undefined,
      requiresApproval: Boolean(s.requiresApproval),
      position: {
        x: typeof pos.x === 'number' && Number.isFinite(pos.x) ? pos.x : 40 + (idx % 3) * 300,
        y: typeof pos.y === 'number' && Number.isFinite(pos.y) ? pos.y : 70 + Math.floor(idx / 3) * 200,
      },
    }
  })

  const variables: WorkflowVariable[] = Array.isArray(obj.variables)
    ? obj.variables
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
        .map((v, i) => ({
          key: typeof v.key === 'string' && v.key.trim() ? v.key.trim() : `var_${i + 1}`,
          label: typeof v.label === 'string' && v.label.trim() ? v.label.trim() : `Variable ${i + 1}`,
          defaultValue: typeof v.defaultValue === 'string' ? v.defaultValue : '',
          description: typeof v.description === 'string' ? v.description : undefined,
        }))
    : []

  const permissions = Array.isArray(obj.permissions)
    ? obj.permissions.filter((p): p is string => typeof p === 'string')
    : ['user-approved-execution']

  const surface =
    obj.surface === 'browser' || obj.surface === 'mac' || obj.surface === 'folder'
      ? obj.surface
      : 'browser'
  const category =
    obj.category === 'research' ||
    obj.category === 'productivity' ||
    obj.category === 'development' ||
    obj.category === 'documents' ||
    obj.category === 'custom'
      ? obj.category
      : 'custom'

  const now = Date.now()
  return {
    id: `wf-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name: obj.name.trim(),
    description: typeof obj.description === 'string' ? obj.description.trim() : 'Imported workflow',
    surface,
    targetUrl: typeof obj.targetUrl === 'string' ? obj.targetUrl : undefined,
    category,
    version: typeof obj.version === 'number' && obj.version > 0 ? obj.version : 1,
    author: typeof obj.author === 'string' && obj.author.trim() ? obj.author.trim() : 'Imported',
    permissions,
    variables,
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    rating: typeof obj.rating === 'number' ? obj.rating : undefined,
    source: 'imported',
  }
}

function compileRecordedEventsLocal(
  name: string,
  description: string | undefined,
  events: RecordedEvent[],
  surface: WorkflowDefinition['surface'] = 'browser',
  targetUrl?: string,
): WorkflowDefinition {
  const now = Date.now()
  const variables: WorkflowVariable[] = []
  const steps: WorkflowStep[] = []
  const permissions = new Set<string>([`${surface}:read-state`])

  events.forEach((evt, index) => {
    const col = index % 3
    const row = Math.floor(index / 3)
    const position = { x: 40 + col * 300, y: 70 + row * 210 }
    if (evt.kind === 'type') {
      const varKey = (evt.targetLabel || `input_${variables.length + 1}`)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || `input_${variables.length + 1}`
      if (!variables.some((v) => v.key === varKey)) {
        variables.push({
          key: varKey,
          label: evt.targetLabel || `Field ${variables.length + 1}`,
          defaultValue: evt.value || '',
        })
      }
      permissions.add(`${surface}:type (${evt.targetLabel || evt.selector || 'field'})`)
      steps.push({
        id: `rec-${index + 1}`,
        kind: 'action',
        title: `Type into ${evt.targetLabel || 'field'}`,
        description: `Fill ${evt.targetLabel || evt.selector || 'input'} using {{${varKey}}}.`,
        actionKind: 'type',
        targetLabel: evt.targetLabel,
        selector: evt.selector,
        valueTemplate: `{{${varKey}}}`,
        variableKey: varKey,
        position,
      })
    } else {
      permissions.add(`${surface}:${evt.kind} (${evt.targetLabel || evt.url || 'target'})`)
      steps.push({
        id: `rec-${index + 1}`,
        kind: evt.kind === 'click' && /submit|send|pay|delete|save|search/i.test(evt.targetLabel || '') ? 'approval' : 'action',
        title:
          evt.kind === 'navigate'
            ? `Open ${evt.url || 'page'}`
            : `${evt.kind[0].toUpperCase()}${evt.kind.slice(1)} ${evt.targetLabel || 'control'}`,
        description: evt.targetLabel
          ? `Recorded ${evt.kind} on “${evt.targetLabel}”.`
          : `Recorded ${evt.kind} interaction.`,
        actionKind: evt.kind,
        targetLabel: evt.targetLabel,
        selector: evt.selector,
        requiresApproval: evt.kind === 'click' && /submit|send|pay|delete|save/i.test(evt.targetLabel || ''),
        position,
      })
    }
  })

  if (steps.length === 0) {
    steps.push({
      id: 'rec-1',
      kind: 'input',
      title: 'Workflow Input',
      description: 'Define inputs or add steps in the visual studio.',
      position: { x: 50, y: 80 },
    })
  }

  steps.push({
    id: `rec-verify-${steps.length + 1}`,
    kind: 'verify',
    title: 'Verify Outcome',
    description: 'Confirm expected state after replay completes.',
    expectedText: '',
    position: {
      x: 40 + (steps.length % 3) * 300,
      y: 70 + Math.floor(steps.length / 3) * 210,
    },
  })

  return {
    id: `wf-${now}`,
    name: name.trim() || 'Recorded Workflow',
    description: description?.trim() || 'Compiled from Teach Once demonstration.',
    surface,
    targetUrl,
    category: 'custom',
    version: 1,
    author: 'You',
    permissions: [...permissions],
    variables,
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'recorded',
  }
}

function checkMemorySafety(title: string, content: string) {
  const combined = `${title}\n${content}`
  for (const pattern of SECRET_MEMORY_PATTERNS) {
    if (pattern.test(combined)) {
      throw new Error(
        'Blocked sensitive data: API keys, passwords, tokens, and payment credentials cannot be stored in Memory.',
      )
    }
  }
}

export function isElectron(): boolean {
  return typeof window !== 'undefined' && typeof window.neura?.call === 'function'
}

export type InitialWindowKind = 'main' | 'snip-select' | 'snip-card'

export function getInitialWindowMode(): 'dashboard' | 'overlay' {
  if (typeof window === 'undefined') return 'dashboard'
  const params = new URLSearchParams(window.location.search)
  return params.get('mode') === 'overlay' ? 'overlay' : 'dashboard'
}

export function getInitialWindowKind(): InitialWindowKind {
  if (typeof window === 'undefined') return 'main'
  const params = new URLSearchParams(window.location.search)
  const kind = params.get('window')
  if (kind === 'snip-select' || kind === 'snip-card') {
    return kind
  }
  return 'main'
}

const FALLBACK_TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

let previewPendingCapture: SnipCapturePayload | null = null
let previewSnipCardState: SnipCardState = {
  status: 'idle',
  croppedImage: null,
  mode: 'research',
  result: null,
  error: null,
  history: [],
}

function buildPreviewSnipSampleImage(width = 1280, height = 720): string {
  if (typeof document === 'undefined') return FALLBACK_TINY_PNG
  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return FALLBACK_TINY_PNG

    const bg = ctx.createLinearGradient(0, 0, width, height)
    bg.addColorStop(0, '#f6f7fb')
    bg.addColorStop(1, '#e8ecf6')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(48, 44, width - 96, 56)
    ctx.strokeStyle = '#d5dceb'
    ctx.lineWidth = 1.5
    ctx.strokeRect(48, 44, width - 96, 56)

    ctx.fillStyle = '#4f46e5'
    ctx.beginPath()
    ctx.arc(82, 72, 10, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#0f172a'
    ctx.font = 'bold 18px system-ui, -apple-system, sans-serif'
    ctx.fillText('NEURA Quick Snip Preview Canvas (Drag over any card below)', 108, 78)

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(48, 128, 570, 260)
    ctx.strokeStyle = '#c7d2fe'
    ctx.strokeRect(48, 128, 570, 260)
    ctx.fillStyle = '#4338ca'
    ctx.font = 'bold 14px system-ui, sans-serif'
    ctx.fillText('SAMPLE QUESTION (MCQ)', 74, 162)
    ctx.fillStyle = '#0f172a'
    ctx.font = 'bold 19px system-ui, sans-serif'
    ctx.fillText('Which HTTP status code indicates a resource was created?', 74, 200)
    ctx.fillStyle = '#334155'
    ctx.font = '16px system-ui, sans-serif'
    ctx.fillText('A) 200 OK', 74, 242)
    ctx.fillText('B) 201 Created', 74, 274)
    ctx.fillText('C) 204 No Content', 74, 306)
    ctx.fillText('D) 304 Not Modified', 74, 338)

    ctx.fillStyle = '#0f172a'
    ctx.fillRect(646, 128, width - 694, 260)
    ctx.strokeStyle = '#334155'
    ctx.strokeRect(646, 128, width - 694, 260)
    ctx.fillStyle = '#38bdf8'
    ctx.font = 'bold 14px monospace'
    ctx.fillText('TYPESCRIPT ERROR SAMPLE', 672, 162)
    ctx.fillStyle = '#f8fafc'
    ctx.font = '15px monospace'
    ctx.fillText('const total = items.reduce((acc, n) => acc + n.price)', 672, 206)
    ctx.fillStyle = '#f87171'
    ctx.fillText('TypeError: Reduce of empty array with no initial value', 672, 244)
    ctx.fillStyle = '#94a3b8'
    ctx.fillText('Hint: pass 0 as the initial accumulator value.', 672, 286)

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(48, 416, width - 96, 246)
    ctx.strokeStyle = '#d5dceb'
    ctx.strokeRect(48, 416, width - 96, 246)
    ctx.fillStyle = '#0369a1'
    ctx.font = 'bold 14px system-ui, sans-serif'
    ctx.fillText('MATH & LATENCY METRICS', 74, 452)
    ctx.fillStyle = '#0f172a'
    ctx.font = 'bold 20px system-ui, sans-serif'
    ctx.fillText('Solve for x: 3x + 7 = 28', 74, 492)
    ctx.fillStyle = '#475569'
    ctx.font = '15px system-ui, sans-serif'
    ctx.fillText(
      'Tip: In Electron (npm run desktop) or with Live Video active, Quick Snip captures your real screen.',
      74,
      540,
    )
    ctx.fillStyle = '#64748b'
    ctx.font = '14px monospace'
    ctx.fillText('Shortcut: Cmd+Shift+A  |  Mode: Research + Cite / Ultra-Fast', 74, 584)

    return canvas.toDataURL('image/png')
  } catch {
    return FALLBACK_TINY_PNG
  }
}

function inferPreviewSnipCategory(question?: string): SnipCategory {
  const q = (question ?? '').toLowerCase()
  if (/\b(error|bug|stack|exception|typescript|code|fix|syntax)\b/.test(q)) return 'code_error'
  if (/\b(solve|math|equation|integral|derivative|calculate|sum)\b/.test(q)) return 'math'
  if (/\b(chart|graph|plot|trend|metric|table)\b/.test(q)) return 'chart_data'
  if (/\b(mcq|option|choice|correct answer|quiz)\b/.test(q)) return 'mcq'
  if (/\b(button|click|menu|setting|ui)\b/.test(q)) return 'ui_help'
  return 'general'
}

function buildLocalPreviewSnipResult(params: {
  croppedImage: string
  mode: SnipMode
  question?: string
  previousAnswer?: string
  latencyMs: number
}): SnipAnalysisResult {
  const cleanQuestion = params.question?.trim() || undefined
  const category = inferPreviewSnipCategory(cleanQuestion)
  const directAnswer = cleanQuestion
    ? `Preview response for "${cleanQuestion}": Region captured cleanly in Web Preview.`
    : 'Region captured cleanly in Web Preview (local fallback).'

  return {
    id: `snip-preview-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    category,
    directAnswer,
    confidence: 0.85,
    explanation: params.previousAnswer
      ? `Follow-up preview evaluated against your prior answer. Configure GEMINI_API_KEY in .env.local or run npm run desktop to enable live Gemini vision and web-grounded verification.`
      : 'Local Web Preview fallback answered without calling Gemini because /api/neura/snip was unavailable or GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to .env.local or launch npm run desktop for live vision + web citations.',
    keyPoints: [
      'Selected region was cropped in memory and never saved to disk.',
      `Requested mode: ${params.mode === 'research' ? 'Research + Cite' : 'Ultra-Fast'}.`,
      'Live Gemini answers run automatically when the dev server has GEMINI_API_KEY configured.',
    ],
    citations: [],
    suggestedFollowUps: [
      'Explain this step by step',
      'Summarize the key takeaway',
      'Check for common edge cases',
    ],
    model: 'web-preview-local',
    latencyMs: Math.max(12, Math.round(params.latencyMs)),
    grounded: false,
    mode: params.mode,
    question: cleanQuestion,
    croppedImage: params.croppedImage,
    capturedAt: Date.now(),
  }
}

async function requestPreviewSnipAnalysis(params: {
  croppedImage: string
  mode: SnipMode
  question?: string
  previousAnswer?: string
}): Promise<SnipAnalysisResult> {
  const startedAt = Date.now()
  const isHeadless = typeof navigator !== 'undefined' && Boolean(navigator.webdriver)
  if (!isHeadless && typeof fetch === 'function') {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 18_000)
    try {
      const response = await fetch('/api/neura/snip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          croppedImage: params.croppedImage,
          mode: params.mode,
          question: params.question,
          previousAnswer: params.previousAnswer,
        }),
        signal: controller.signal,
      })
      if (response.ok) {
        const data = (await response.json().catch(() => null)) as SnipAnalysisResult | null
        if (data && typeof data === 'object' && typeof data.directAnswer === 'string') {
          return {
            ...data,
            croppedImage: data.croppedImage || params.croppedImage,
          }
        }
      }
    } catch {
      // Fall back cleanly to local preview response when offline or unconfigured
    } finally {
      clearTimeout(timer)
    }
  }

  return buildLocalPreviewSnipResult({
    ...params,
    latencyMs: Date.now() - startedAt,
  })
}

const MEETING_MAX_TAKEAWAYS = 6
const MEETING_MAX_ACTION_ITEMS = 12
const MEETING_MAX_FILENAME_LENGTH = 64

const MEETING_NON_OWNER_WORDS = new Set([
  'we',
  'they',
  'it',
  'this',
  'that',
  'these',
  'those',
  'there',
  'here',
  'then',
  'also',
  'next',
  'today',
  'tomorrow',
  'tonight',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'action',
  'todo',
  'please',
  'everyone',
  'someone',
  'anyone',
  'nobody',
  'nothing',
  'something',
  'team',
  'note',
  'maybe',
  'probably',
  'hopefully',
  'basically',
  'actually',
  'just',
  'only',
  'still',
  'already',
  'later',
  'soon',
  'first',
  'second',
  'third',
  'finally',
])

const MEETING_FILLER_PATTERNS = [
  /^(?:hi|hello|hey|good morning|good afternoon|good evening)\b/i,
  /^(?:can you hear me|am i audible|you are on mute|you're on mute)\b/i,
  /^(?:thanks|thank you|sounds good|looks good|makes sense|got it|okay cool|all good|see you)\b/i,
  /^(?:let's get started|lets get started|welcome everyone|thanks for joining)\b/i,
]

const MEETING_TAKEAWAY_SIGNAL_RE =
  /\b(?:key takeaway|takeaway|important|decided|decision|agreed|conclusion|summary|main point|result|because|therefore|means that|goal is|bottleneck|root cause|tradeoff|trade-off|architecture|metric|benchmark|deadline|launch|ship|priority|confirmed|blocker|risk|solution|remember|note that|focus on|target is|switched to|migrated to)\b/i

function shortMeetingHash(value: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < value.length; i += 1) {
    const ch = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0
  }
  return ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0').slice(0, 8)
}

function stripMeetingDashes(value: string): string {
  return value.replace(/\u2014/g, ' - ').replace(/\u2013/g, '-')
}

export function scrubTranscriptSecrets(text: string): string {
  if (!text) return ''
  let scrubbed = text
  scrubbed = scrubbed.replace(
    /\bBearer\s+[A-Za-z0-9._~+/=-]{7,}[A-Za-z0-9_~+/=-]/gi,
    'Bearer [REDACTED_TOKEN]',
  )
  scrubbed = scrubbed.replace(/\bAIza[0-9A-Za-z_-]{12,}/g, '[REDACTED_API_KEY]')
  scrubbed = scrubbed.replace(
    /\bsk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{12,}/g,
    '[REDACTED_API_KEY]',
  )
  scrubbed = scrubbed.replace(
    /\b(?:gh[pous]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})/g,
    '[REDACTED_API_KEY]',
  )
  scrubbed = scrubbed.replace(
    /\bdev:[A-Za-z0-9._|:-]{7,}[A-Za-z0-9_|:-]/g,
    '[REDACTED_API_KEY]',
  )
  scrubbed = scrubbed.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    '[REDACTED_EMAIL]',
  )
  scrubbed = scrubbed.replace(
    /(?<![A-Za-z0-9])[0-9a-fA-F]{32,64}(?![A-Za-z0-9])/g,
    '[REDACTED_HEX_TOKEN]',
  )
  return scrubbed
}

function cleanMeetingProse(value: string): string {
  return stripMeetingDashes(scrubTranscriptSecrets(value))
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function cleanMeetingInline(value: string): string {
  return cleanMeetingProse(value).replace(/\s*\n+\s*/g, ' ').trim()
}

function normalizeMeetingDedupeKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(?:i will|i ll|we need to|we should|we will|let s|lets|you|please)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function capitalizeMeetingFirst(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

function splitMeetingSentences(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/(?:\n+|(?<=[.!?])\s+|;\s+)/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

export function detectQuestionInUtterance(text: string): boolean {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (cleaned.length < 3) return false
  if (cleaned.includes('?')) return true

  const withoutFillers = cleaned
    .replace(
      /^(?:(?:hey|hi|hello|um|uh|so|well|okay|ok|actually|wait|excuse me|quick question|please|sorry)\b[\s,:-]*)+/i,
      '',
    )
    .trim()

  if (!withoutFillers) {
    return /^quick question\b/i.test(cleaned)
  }

  if (/^what\s+a\s+(?:great|good|nice|awesome|cool|wonderful)\b/i.test(withoutFillers)) {
    return false
  }

  const questionStarter =
    /^(?:what|what's|whats|how|how's|hows|why|when|where|where's|who|who's|which|can you|could you|would you|will you|do you|did you|does|is there|are there|is it|is this|should we|have you|explain|difference between|the difference between|tell me about|walk me through)\b/i

  return questionStarter.test(withoutFillers)
}

function extractMeetingDueHint(text: string): string | undefined {
  const patterns = [
    /\b(by\s+(?:end\s+of\s+(?:day|the\s+day|week|the\s+week|month)|eod|eow|today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+week|next\s+month|\d{1,2}(?::\d{2})?\s*(?:am|pm)))\b/i,
    /\b(before\s+(?:lunch|standup|the\s+demo|the\s+meeting|today|tomorrow|monday|tuesday|wednesday|thursday|friday|next\s+week))\b/i,
    /\b(tomorrow|today|tonight|next\s+week|this\s+week|this\s+afternoon|end\s+of\s+day|eod|asap)\b/i,
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match?.[1]) {
      return match[1].replace(/\s+/g, ' ').trim()
    }
  }
  return undefined
}

function extractMeetingNamedOwner(clause: string): { owner?: string; body: string } {
  const firstPerson = clause.match(
    /^(?:i\s+will|i'll|i\s+am\s+going\s+to|i'm\s+going\s+to|i\s+need\s+to)\s+(.+)$/i,
  )
  if (firstPerson?.[1]) {
    return { owner: 'You', body: firstPerson[1].trim() }
  }

  const named = clause.match(
    /^([A-Z][a-z]{1,20})\s+(?:will|needs?\s+to|should|is\s+going\s+to|to)\s+([a-z].+)$/,
  )
  if (named?.[1] && named?.[2]) {
    const candidate = named[1]
    if (!MEETING_NON_OWNER_WORDS.has(candidate.toLowerCase())) {
      return { owner: candidate, body: named[2].trim() }
    }
  }

  return { body: clause.trim() }
}

function parseMeetingActionClause(rawClause: string): Omit<MeetingActionItem, 'id'> | null {
  const clause = cleanMeetingInline(rawClause).replace(/[.!?\s]+$/, '').trim()
  if (clause.length < 8) return null

  const explicitMarker = clause.match(
    /^(?:action\s*item|todo|to-do|next\s*step)\s*[:\-]\s*(.+)$/i,
  )
  if (explicitMarker?.[1]) {
    const inner = explicitMarker[1].trim()
    const { owner, body } = extractMeetingNamedOwner(inner)
    const dueHint = extractMeetingDueHint(inner)
    const text = capitalizeMeetingFirst(body || inner)
    if (text.length < 5) return null
    return {
      text,
      ...(owner ? { owner } : {}),
      ...(dueHint ? { dueHint } : {}),
      done: false,
    }
  }

  if (rawClause.includes('?') || detectQuestionInUtterance(clause)) {
    return null
  }

  const firstPerson = clause.match(
    /\b(?:i\s+will|i'll|i\s+am\s+going\s+to|i'm\s+going\s+to|i\s+need\s+to)\s+(.+)$/i,
  )
  if (firstPerson?.[1]) {
    const body = firstPerson[1].trim()
    if (body.length >= 6) {
      const dueHint = extractMeetingDueHint(body)
      return {
        text: capitalizeMeetingFirst(body),
        owner: 'You',
        ...(dueHint ? { dueHint } : {}),
        done: false,
      }
    }
  }

  const namedCommitment = clause.match(
    /\b([A-Z][a-z]{1,20})\s+(?:will|needs?\s+to|should|is\s+going\s+to)\s+([a-z].{5,})$/,
  )
  if (namedCommitment?.[1] && namedCommitment?.[2]) {
    const candidateOwner = namedCommitment[1]
    if (!MEETING_NON_OWNER_WORDS.has(candidateOwner.toLowerCase())) {
      const body = namedCommitment[2].trim()
      const dueHint = extractMeetingDueHint(body)
      return {
        text: capitalizeMeetingFirst(body),
        owner: candidateOwner,
        ...(dueHint ? { dueHint } : {}),
        done: false,
      }
    }
  }

  const teamPhrase = clause.match(
    /\b(?:we\s+need\s+to|we\s+should|we\s+must|we\s+have\s+to|we\s+will|we'll|let's|lets|remember\s+to|don't\s+forget\s+to|make\s+sure\s+to)\s+(.+)$/i,
  )
  if (teamPhrase?.[1]) {
    const body = teamPhrase[1].trim()
    if (body.length >= 6) {
      const dueHint = extractMeetingDueHint(body)
      return {
        text: capitalizeMeetingFirst(body),
        ...(dueHint ? { dueHint } : {}),
        done: false,
      }
    }
  }

  const followUpPhrase = clause.match(/\b(follow\s+up(?:\s+(?:with|on))?\s+.+)$/i)
  if (followUpPhrase?.[1]) {
    const body = followUpPhrase[1].trim()
    if (body.length >= 8) {
      const dueHint = extractMeetingDueHint(body)
      return {
        text: capitalizeMeetingFirst(body),
        ...(dueHint ? { dueHint } : {}),
        done: false,
      }
    }
  }

  const imperativeVerb = clause.match(
    /^(?:please\s+)?((?:send|share|schedule|review|fix|deploy|update|prepare|create|write|draft|test|check|book|merge|publish)\s+.+)$/i,
  )
  if (imperativeVerb?.[1]) {
    const body = imperativeVerb[1].trim()
    if (body.length >= 8) {
      const dueHint = extractMeetingDueHint(body)
      return {
        text: capitalizeMeetingFirst(body),
        ...(dueHint ? { dueHint } : {}),
        done: false,
      }
    }
  }

  return null
}

export function extractActionItemsHeuristic(
  transcript: Array<{ text: string; timestamp: number }>,
): MeetingActionItem[] {
  const byKey = new Map<string, MeetingActionItem>()

  for (const entry of transcript) {
    const scrubbed = scrubTranscriptSecrets(entry.text)
    const sentences = splitMeetingSentences(scrubbed)
    for (const sentence of sentences) {
      const parsed = parseMeetingActionClause(sentence)
      if (!parsed) continue
      const key = normalizeMeetingDedupeKey(parsed.text)
      if (!key || key.length < 5) continue

      const existing = byKey.get(key)
      if (existing) {
        if (!existing.owner && parsed.owner) existing.owner = parsed.owner
        if (!existing.dueHint && parsed.dueHint) existing.dueHint = parsed.dueHint
        continue
      }

      byKey.set(key, {
        id: `action-${shortMeetingHash(key)}`,
        ...parsed,
      })

      if (byKey.size >= MEETING_MAX_ACTION_ITEMS) {
        return Array.from(byKey.values())
      }
    }
  }

  return Array.from(byKey.values())
}

export function extractTakeawaysHeuristic(
  transcript: Array<{ text: string; timestamp: number }>,
): string[] {
  type ScoredSentence = {
    text: string
    key: string
    score: number
    order: number
  }

  const candidates: ScoredSentence[] = []
  const seenKeys = new Set<string>()
  let order = 0

  for (const entry of transcript) {
    const cleaned = cleanMeetingProse(entry.text)
    const sentences = splitMeetingSentences(cleaned)
    for (const sentence of sentences) {
      const compact = sentence.replace(/\s+/g, ' ').trim()
      if (compact.length < 18) continue
      if (compact.split(/\s+/).length < 4) continue
      if (MEETING_FILLER_PATTERNS.some((pattern) => pattern.test(compact))) continue

      const truncated =
        compact.length > 200 ? `${compact.slice(0, 197).trimEnd()}...` : compact
      const key = normalizeMeetingDedupeKey(truncated)
      if (!key || seenKeys.has(key)) continue
      seenKeys.add(key)

      let score = 1
      if (MEETING_TAKEAWAY_SIGNAL_RE.test(truncated)) score += 3
      if (/\d+(?:\.\d+)?%|\b\d+(?:ms|s|x|k|m)\b|\bv\d+/i.test(truncated)) score += 1
      if (truncated.length >= 30 && truncated.length <= 180) score += 1
      if (!detectQuestionInUtterance(truncated)) score += 1

      candidates.push({
        text: capitalizeMeetingFirst(truncated),
        key,
        score,
        order,
      })
      order += 1
    }
  }

  return candidates
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, MEETING_MAX_TAKEAWAYS)
    .sort((a, b) => a.order - b.order)
    .map((item) => item.text)
}

function formatMeetingModeLabel(mode: MeetingCopilotMode): string {
  if (mode === 'study') return 'Study'
  if (mode === 'interview') return 'Interview'
  return 'Meeting'
}

function formatMeetingUtcDateTime(timestamp: number): string {
  const safeTs = Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : Date.now()
  const date = new Date(safeTs)
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hours = String(date.getUTCHours()).padStart(2, '0')
  const minutes = String(date.getUTCMinutes()).padStart(2, '0')
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`
}

function formatMeetingTimestampHms(timestamp: number): string {
  const safeTs = Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : 0
  const date = new Date(safeTs)
  const hours = String(date.getUTCHours()).padStart(2, '0')
  const minutes = String(date.getUTCMinutes()).padStart(2, '0')
  const seconds = String(date.getUTCSeconds()).padStart(2, '0')
  return `[${hours}:${minutes}:${seconds}]`
}

export function sanitizeMeetingFilename(title: string): string {
  const normalized = title
    .replace(/\0/g, '')
    .replace(/\.\./g, ' ')
    .replace(/[\\/]+/g, ' ')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  const truncated = normalized.slice(0, MEETING_MAX_FILENAME_LENGTH).replace(/-+$/g, '')
  return truncated || 'meeting-notes'
}

export function formatMeetingMarkdown(input: {
  title: string
  mode: MeetingCopilotMode
  summary: string
  keyTakeaways: string[]
  actionItems: MeetingActionItem[]
  quickAnswers: MeetingQuickAnswer[]
  transcript: MeetingTranscriptEntry[]
  generatedAt?: number
}): string {
  const safeTitle = cleanMeetingInline(input.title || 'Untitled Session') || 'Untitled Session'
  const safeSummary = cleanMeetingProse(input.summary || '')
  const safeTakeaways = input.keyTakeaways.map(cleanMeetingInline).filter(Boolean)
  const dateLabel = formatMeetingUtcDateTime(input.generatedAt ?? Date.now())

  const lines: string[] = [
    `# ${safeTitle}`,
    '',
    `- **Mode:** ${formatMeetingModeLabel(input.mode)}`,
    `- **Date:** ${dateLabel}`,
    '',
    '## Summary',
    '',
    safeSummary || '_No summary generated yet._',
    '',
    '## Key Takeaways',
    '',
  ]

  if (safeTakeaways.length > 0) {
    for (const item of safeTakeaways) {
      lines.push(`- ${item}`)
    }
  } else {
    lines.push('_No key takeaways recorded._')
  }

  lines.push('', '## Action Items', '')

  if (input.actionItems.length > 0) {
    for (const action of input.actionItems) {
      const box = action.done ? '[x]' : '[ ]'
      const text = cleanMeetingInline(action.text)
      if (!text) continue
      const meta: string[] = []
      if (action.owner?.trim()) meta.push(`Owner: ${cleanMeetingInline(action.owner)}`)
      if (action.dueHint?.trim()) meta.push(`Due: ${cleanMeetingInline(action.dueHint)}`)
      const metaSuffix = meta.length > 0 ? ` (${meta.join(', ')})` : ''
      lines.push(`- ${box} ${text}${metaSuffix}`)
    }
  } else {
    lines.push('_No action items identified._')
  }

  lines.push('', '## Quick Answers', '')

  if (input.quickAnswers.length > 0) {
    for (const qa of input.quickAnswers) {
      const q = cleanMeetingInline(qa.question)
      const a = cleanMeetingProse(qa.answer)
      const points = qa.keyPoints.map(cleanMeetingInline).filter(Boolean)
      lines.push(`### Q: ${q}`)
      lines.push('')
      lines.push(a)
      if (points.length > 0) {
        lines.push('')
        for (const point of points) {
          lines.push(`- ${point}`)
        }
      }
      lines.push('')
      lines.push(
        `_Model: ${cleanMeetingInline(qa.model)} | Latency: ${Math.max(0, Math.round(qa.latencyMs))}ms_`,
      )
      lines.push('')
    }
  } else {
    lines.push('_No quick answers recorded._', '')
  }

  lines.push('## Transcript', '')

  if (input.transcript.length > 0) {
    for (const entry of input.transcript) {
      const text = cleanMeetingInline(entry.text)
      if (!text) continue
      lines.push(`- ${formatMeetingTimestampHms(entry.timestamp)} ${text}`)
    }
  } else {
    lines.push('_No transcript entries recorded._')
  }

  return stripMeetingDashes(lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()) + '\n'
}

function buildLocalPreviewMeetingAnswer(params: {
  question: string
  mode: MeetingCopilotMode
  recentTranscript: string[]
  latencyMs: number
}): MeetingQuickAnswer {
  const question = cleanMeetingInline(params.question)
  const lowerQ = question.toLowerCase()
  const finishedAt = Date.now()
  const keywords = new Set(
    lowerQ
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 4),
  )

  const matchedContext = params.recentTranscript
    .map((line) => cleanMeetingInline(line))
    .filter(Boolean)
    .map((line, idx) => {
      const lowerLine = line.toLowerCase()
      let hits = 0
      for (const word of keywords) {
        if (lowerLine.includes(word)) hits += 1
      }
      return { line, hits, idx }
    })
    .sort((a, b) => b.hits - a.hits || b.idx - a.idx)
    .slice(0, 2)
    .map((item) => item.line)

  if (lowerQ.includes('clean share') && lowerQ.includes('setcontentprotection')) {
    return {
      id: `qa-${shortMeetingHash(`${question}:${finishedAt}`)}`,
      question,
      answer:
        'Clean Share uses macOS ScreenCaptureKit content filtering to stream a dedicated display window with NEURA apps excluded, while setContentProtection is a best-effort OS window flag (NSWindowSharingNone) that full-display capture APIs on modern macOS can still bypass.',
      keyPoints: [
        'Clean Share streams a shareable "NEURA - Clean Share" window filtered via ScreenCaptureKit.',
        'setContentProtection marks individual Electron windows but is best-effort for whole-screen shares.',
        'Pair Clean Share with Meeting Copilot for verified window exclusion during Zoom, Meet, or OBS calls.',
      ],
      model: 'local-preview',
      latencyMs: Math.max(8, Math.round(params.latencyMs)),
      timestamp: finishedAt,
    }
  }

  const modeTalkingPoint =
    params.mode === 'study'
      ? 'Start with the core definition, explain the underlying mechanism, and anchor it with one concrete example.'
      : params.mode === 'interview'
        ? 'Frame your answer with Context, Tradeoffs, Concrete Decision, and Measurable Outcome.'
        : 'Lead with the direct recommendation, cite one key supporting fact, and confirm the next step and owner.'

  const keyPoints = [
    modeTalkingPoint,
    ...matchedContext.map((line) => `Context from session: ${line}`),
    'Configure GEMINI_API_KEY in .env.local or Settings for live Gemini-generated answers.',
  ].slice(0, 4)

  return {
    id: `qa-${shortMeetingHash(`${question}:${finishedAt}`)}`,
    question,
    answer: cleanMeetingProse(
      `Structured ${formatMeetingModeLabel(params.mode).toLowerCase()} talking points for "${question}". Lead with a clear one-sentence takeaway, then walk through the supporting points below.`,
    ),
    keyPoints,
    model: 'local-preview',
    latencyMs: Math.max(8, Math.round(params.latencyMs)),
    timestamp: finishedAt,
  }
}

async function handlePreviewRequest(req: Request): Promise<unknown> {
  switch (req.kind) {
    case 'config':
      return getPreviewConfig()

    case 'setup': {
      const current = getPreviewConfig()
      const next: Config = {
        ...current,
        provider: req.provider,
        model: req.model || current.model,
        shortcut: req.shortcut || current.shortcut,
        emergencyShortcut: req.emergencyShortcut || current.emergencyShortcut,
        hasKey: req.key ? true : current.hasKey,
        hasAssemblyKey: req.assemblyKey ? true : current.hasAssemblyKey,
        voice: req.assemblyKey ? true : current.voice,
        memorySettings: req.memorySettings ?? current.memorySettings,
      }
      writeStorage(STORAGE_KEYS.config, next)
      return next
    }

    case 'clearKey': {
      const current = getPreviewConfig()
      const next: Config = { ...current, hasKey: false, hasAssemblyKey: false, voice: false }
      writeStorage(STORAGE_KEYS.config, next)
      return next
    }

    case 'setWindowMode': {
      const current = getPreviewConfig()
      const next: Config = { ...current, windowMode: req.mode }
      writeStorage(STORAGE_KEYS.config, next)
      emitPreviewEvent({ channel: 'mode', mode: req.mode })
      return { ok: true, mode: req.mode }
    }

    case 'permissions': {
      const perms: SystemPermissions = {
        platform: 'web-preview',
        screenRecording: 'unsupported',
        accessibility: 'unsupported',
        microphone: 'not-determined',
        macHelperBuilt: false,
        localPythonRuntime: false,
      }
      return perms
    }

    case 'windows':
      return []

    case 'screenSources':
      return []

    case 'listMarketplace':
      return getPreviewMarketplace()

    case 'publishMarketplace': {
      const wf = getPreviewWorkflows().find((w) => w.id === req.workflowId)
      if (!wf) {
        throw new Error('Workflow not found in Studio. Save the workflow before publishing.')
      }
      const list = getPreviewMarketplace()
      const slug = toWorkflowSlug(wf.name, wf.id)
      const existing = list.find((item) => item.id === slug || item.id === wf.id)
      const nextVersion = existing ? existing.version + 1 : Math.max(1, wf.version || 1)
      const now = Date.now()
      const published: WorkflowDefinition = {
        ...wf,
        id: slug,
        author: req.author?.trim() || wf.author || 'You',
        version: nextVersion,
        updatedAt: now,
        source: 'template',
        rating: existing?.rating ?? wf.rating ?? 5.0,
        runCount: existing?.runCount ?? wf.runCount ?? 0,
      }
      const nextList = existing
        ? list.map((item) => (item.id === existing.id ? published : item))
        : [published, ...list]
      writeStorage(STORAGE_KEYS.marketplace, nextList)
      return {
        slug,
        name: published.name,
        version: published.version,
      }
    }

    case 'rateMarketplace': {
      const rating = Math.round(req.rating)
      if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
        throw new Error('Rating must be between 1 and 5 stars.')
      }
      const list = getPreviewMarketplace()
      const target = list.find((item) => item.id === req.slug)
      const ratings = getPreviewMarketplaceRatings()
      const prev = ratings[req.slug] ?? {
        sum: target?.rating ? target.rating * 3 : 0,
        count: target?.rating ? 3 : 0,
      }
      const nextEntry = {
        sum: prev.sum + rating,
        count: prev.count + 1,
      }
      ratings[req.slug] = nextEntry
      writeStorage(STORAGE_KEYS.marketplaceRatings, ratings)
      const averageRating = Number((nextEntry.sum / nextEntry.count).toFixed(1))
      if (target) {
        writeStorage(
          STORAGE_KEYS.marketplace,
          list.map((item) => (item.id === target.id ? { ...item, rating: averageRating } : item)),
        )
      }
      return {
        slug: req.slug,
        averageRating,
        ratingCount: nextEntry.count,
      }
    }

    case 'importMarketplace': {
      const imported = validateWorkflowJson(JSON.stringify(req.workflow))
      const nextWorkflows = [imported, ...getPreviewWorkflows()]
      writeStorage(STORAGE_KEYS.workflows, nextWorkflows)

      const market = getPreviewMarketplace()
      const bumped = market.map((item) =>
        item.id === req.slug || item.id === req.workflow.id
          ? { ...item, runCount: (item.runCount ?? 0) + 1 }
          : item,
      )
      writeStorage(STORAGE_KEYS.marketplace, bumped)
      return imported
    }

    case 'syncReview': {
      const cfg = getPreviewConfig()
      if (cfg.memorySettings.localOnly) {
        throw new Error('Turn off local-only storage to access private backup.')
      }
      const localWorkflows = getPreviewWorkflows().map((value) => ({
        type: 'workflow' as const,
        value,
      }))
      const localMemories = getPreviewMemories()
        .filter((m) => m.approved)
        .map((value) => ({
          type: 'memory' as const,
          value,
        }))
      return {
        destination:
          'Live Convex PrivateSync backup runs inside Electron (npm run desktop) with your encrypted session token.',
        local: [...localWorkflows, ...localMemories],
        remote: [],
      }
    }

    case 'syncTransfer': {
      const cfg = getPreviewConfig()
      if (cfg.memorySettings.localOnly) {
        throw new Error('Turn off local-only storage to access private backup.')
      }
      return {
        message:
          'Live Convex PrivateSync backup runs inside Electron (npm run desktop) with your encrypted session token.',
      }
    }

    case 'listWorkflows':
      return getPreviewWorkflows()

    case 'saveWorkflow': {
      const list = getPreviewWorkflows()
      const idx = list.findIndex((w) => w.id === req.workflow.id)
      const existing = idx >= 0 ? list[idx] : undefined
      const nextVersion = existing
        ? Math.max(req.workflow.version || 1, existing.version || 1) + 1
        : Math.max(1, req.workflow.version || 1)
      const updated: WorkflowDefinition = {
        ...req.workflow,
        version: nextVersion,
        updatedAt: Date.now(),
      }
      const next = idx >= 0 ? list.map((w, i) => (i === idx ? updated : w)) : [updated, ...list]
      writeStorage(STORAGE_KEYS.workflows, next)
      recordPreviewWorkflowVersion(
        updated,
        existing ? 'Saved workflow edits in Studio' : 'Created workflow',
      )
      return updated
    }

    case 'deleteWorkflow': {
      const list = getPreviewWorkflows().filter((w) => w.id !== req.id)
      writeStorage(STORAGE_KEYS.workflows, list)
      return { ok: true }
    }

    case 'importWorkflow': {
      const wf = validateWorkflowJson(req.json)
      const list = [wf, ...getPreviewWorkflows()]
      writeStorage(STORAGE_KEYS.workflows, list)
      recordPreviewWorkflowVersion(wf, 'Imported workflow JSON')
      return wf
    }

    case 'exportWorkflow': {
      const found = getPreviewWorkflows().find((w) => w.id === req.id)
      if (!found) throw new Error('Workflow not found.')
      return JSON.stringify(found, null, 2)
    }

    case 'compileWorkflow': {
      const inferredSurface =
        req.surface ?? (req.events.some((e) => e.surface === 'mac') ? 'mac' : 'browser')
      const wf = compileRecordedEventsLocal(
        req.name,
        req.description,
        req.events,
        inferredSurface,
        req.targetUrl,
      )
      const list = [wf, ...getPreviewWorkflows().filter((w) => w.id !== wf.id)]
      writeStorage(STORAGE_KEYS.workflows, list)
      recordPreviewWorkflowVersion(wf, 'Compiled from Teach Once demonstration')
      return wf
    }

    case 'generateWorkflow': {
      const generated = generatePreviewWorkflowFromPrompt(req.prompt, req.name)
      const list = [generated, ...getPreviewWorkflows().filter((w) => w.id !== generated.id)]
      writeStorage(STORAGE_KEYS.workflows, list)
      recordPreviewWorkflowVersion(
        generated,
        `Generated from prompt: "${req.prompt.trim().slice(0, 80)}"`,
      )
      appendPreviewAuditEntry({
        category: 'workflow',
        title: `Generated Workflow · ${generated.name}`,
        summary: `Created ${generated.steps.length}-step workflow (${generated.variables.length} variable(s)) from natural-language prompt.`,
        status: 'completed',
        surface: generated.surface,
      })
      return generated
    }

    case 'listWorkflowVersions':
      return getPreviewWorkflowVersions(req.workflowId)

    case 'restoreWorkflowVersion': {
      const versions = getPreviewWorkflowVersions(req.workflowId)
      const target = versions.find((v) => v.version === req.version)
      if (!target) {
        throw new Error(`Version v${req.version} was not found for this workflow.`)
      }
      const list = getPreviewWorkflows()
      const current = list.find((w) => w.id === req.workflowId)
      const highestVersion = Math.max(
        current?.version ?? 1,
        ...versions.map((v) => v.version),
      )
      const restored: WorkflowDefinition = {
        ...JSON.parse(JSON.stringify(target.snapshot)),
        id: req.workflowId,
        version: highestVersion + 1,
        updatedAt: Date.now(),
        runCount: current?.runCount ?? target.snapshot.runCount ?? 0,
      }
      const next = current
        ? list.map((w) => (w.id === req.workflowId ? restored : w))
        : [restored, ...list]
      writeStorage(STORAGE_KEYS.workflows, next)
      recordPreviewWorkflowVersion(restored, `Restored from v${req.version}`)
      return restored
    }

    case 'stopTeach':
      return { events: [] }

    case 'pauseTeach':
      return { recording: false }

    case 'resumeTeach':
      return { recording: true }

    case 'listMemories':
      return getPreviewMemories()

    case 'saveMemory': {
      const title = req.title.trim()
      const content = req.content.trim()
      if (!title || !content) {
        throw new Error('Both memory title and content are required.')
      }
      checkMemorySafety(title, content)
      const list = getPreviewMemories()
      const now = Date.now()
      let saved: MemoryItem
      if (req.id) {
        const existing = list.find((m) => m.id === req.id)
        saved = {
          id: req.id,
          category: req.category,
          title,
          content,
          approved: req.approved,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          source: req.source ?? existing?.source ?? 'user',
        }
        writeStorage(
          STORAGE_KEYS.memories,
          list.map((m) => (m.id === req.id ? saved : m)),
        )
      } else {
        saved = {
          id: `mem-${now}-${Math.random().toString(36).slice(2, 6)}`,
          category: req.category,
          title,
          content,
          approved: req.approved,
          createdAt: now,
          updatedAt: now,
          source: req.source ?? 'user',
        }
        writeStorage(STORAGE_KEYS.memories, [saved, ...list])
      }
      return saved
    }

    case 'deleteMemory': {
      const list = getPreviewMemories().filter((m) => m.id !== req.id)
      writeStorage(STORAGE_KEYS.memories, list)
      return { ok: true }
    }

    case 'frontmostApp': {
      const info: FrontmostAppInfo = {
        appName: 'NEURA Web Preview',
        bundleId: 'com.neura.preview',
        windowTitle: 'NEURA Companion',
        displayWidth: (typeof window !== 'undefined' && window.screen?.width) || 1440,
        displayHeight: (typeof window !== 'undefined' && window.screen?.height) || 900,
        scaleFactor: (typeof window !== 'undefined' && window.devicePixelRatio) || 2,
      }
      return info
    }

    case 'displays': {
      const list: DisplayInfo[] = [
        {
          id: 'display-primary',
          label: 'Primary Display (Web Preview)',
          width: (typeof window !== 'undefined' && window.screen?.width) || 1440,
          height: (typeof window !== 'undefined' && window.screen?.height) || 900,
          scaleFactor: (typeof window !== 'undefined' && window.devicePixelRatio) || 2,
          isPrimary: true,
        },
      ]
      return list
    }

    case 'listSchedules':
      return getPreviewSchedules()

    case 'saveSchedule': {
      const workflowId = req.workflowId.trim()
      const workflowName = req.workflowName.trim() || 'Scheduled Workflow'
      if (!workflowId) {
        throw new Error('A valid workflow ID is required to save a schedule.')
      }
      const variables = req.variables ?? {}
      checkScheduleVariablesSafety(variables)
      const now = Date.now()
      const list = getPreviewSchedules()
      const existing = req.id ? list.find((s) => s.id === req.id) : undefined
      const intervalMinutes =
        req.mode === 'interval'
          ? Math.max(1, Math.min(10080, Math.round(req.intervalMinutes ?? 60)))
          : undefined
      const dailyTime =
        req.mode === 'daily'
          ? /^\d{1,2}:\d{2}$/.test((req.dailyTime ?? '').trim())
            ? (req.dailyTime ?? '09:00').trim()
            : '09:00'
          : undefined
      const saved: WorkflowSchedule = {
        id: existing?.id ?? req.id ?? `sched-${now}-${Math.random().toString(36).slice(2, 6)}`,
        workflowId,
        workflowName,
        mode: req.mode,
        intervalMinutes,
        dailyTime,
        variables,
        enabled: req.enabled,
        nextRunAt: computePreviewNextRunAt(req.mode, intervalMinutes, dailyTime, now),
        lastRunAt: existing?.lastRunAt,
        lastStatus: existing?.lastStatus,
        lastSummary: existing?.lastSummary,
      }
      const next = existing
        ? list.map((s) => (s.id === existing.id ? saved : s))
        : [saved, ...list]
      writeStorage(STORAGE_KEYS.schedules, next)
      return saved
    }

    case 'toggleSchedule': {
      const list = getPreviewSchedules()
      const existing = list.find((s) => s.id === req.id)
      if (!existing) {
        throw new Error('Workflow schedule not found.')
      }
      const now = Date.now()
      const updated: WorkflowSchedule = {
        ...existing,
        enabled: req.enabled,
        nextRunAt: req.enabled
          ? computePreviewNextRunAt(
              existing.mode,
              existing.intervalMinutes,
              existing.dailyTime,
              now,
            )
          : existing.nextRunAt,
        lastStatus: req.enabled
          ? existing.lastStatus === 'paused'
            ? undefined
            : existing.lastStatus
          : 'paused',
      }
      writeStorage(
        STORAGE_KEYS.schedules,
        list.map((s) => (s.id === req.id ? updated : s)),
      )
      return updated
    }

    case 'deleteSchedule': {
      const list = getPreviewSchedules().filter((s) => s.id !== req.id)
      writeStorage(STORAGE_KEYS.schedules, list)
      return { ok: true as const }
    }

    case 'runVisionOperator': {
      const goal = req.goal.trim() || 'Inspect active screen'
      const runId = `vision-preview-${Date.now()}`
      const summary = `Vision Operator preview staged "${goal}". Full OS-level Vision Computer Operator mouse/keyboard execution runs inside the Electron desktop app (\`npm run desktop\`).`
      const result: VisionOperatorResult = {
        runId,
        goal,
        status: 'needs_user',
        stepsExecuted: 1,
        summary,
        history: [
          {
            step: 1,
            action: 'ask_user',
            detail: `Previewed Vision-Act-Verify loop for "${goal}". Launch \`npm run desktop\` for full OS-level mouse & keyboard execution.`,
            verified: true,
          },
        ],
      }
      return result
    }

    case 'emergencyStop':
    case 'stop': {
      const message =
        req.kind === 'emergencyStop'
          ? 'Emergency Stop triggered. All active actions halted.'
          : 'Stopped active session.'
      emitPreviewUpdate({ phase: 'stopped', message })
      if (req.kind === 'emergencyStop') {
        const resetShadow: ShadowSessionState = previewShadowManager.discard()
        emitPreviewEvent({ channel: 'shadow_state', payload: resetShadow })
        emitPreviewEvent({ channel: 'emergency', message })
      }
      return { ok: true }
    }

    case 'release':
    case 'pause':
    case 'resume':
    case 'approve':
    case 'hide':
    case 'quit':
    case 'reveal':
    case 'pauseTeach':
    case 'resumeTeach':
    case 'stopTeach':
    case 'recordDesktopEvent':
    case 'spotlight':
    case 'hideSpotlight':
      return { ok: true }

    case 'runtimeStatus':
      return {
        running: false,
        port: null,
        pyautoguiAvailable: false,
        dryRun: true,
      }

    case 'analyzeMyScreen':
      return await analyzeBrowserScreen(req.question, req.sourceId)

    case 'planTask':
      return await planBrowserTask(req.goal, req.includeScreen)

    case 'orchestrateGoal': {
      const plan = await planBrowserTask(req.goal, req.images)
      const runId = `orch-preview-${Date.now()}`
      const emitOrch = (partial: Omit<OrchestratorEvent, 'runId' | 'timestamp'>) => {
        emitPreviewEvent({
          channel: 'orchestrator',
          event: {
            runId,
            timestamp: Date.now(),
            ...partial,
          },
        })
      }
      emitOrch({
        agent: 'memory',
        phase: 'starting',
        message: 'Loaded approved local memories in Web Preview.',
      })
      emitOrch({
        agent: 'planner',
        phase: 'working',
        message: `Staged ${plan.steps.length}-step ${plan.mode} plan for "${plan.goal}".`,
        detail: plan.summary,
      })
      const summary = `Web Preview dry-run validated ${plan.steps.length} planned steps for "${plan.goal}". Launch \`npm run desktop\` for full live 6-agent Electron orchestration.`
      emitOrch({
        agent: 'verification',
        phase: 'completed',
        message: summary,
      })
      const result: OrchestratorResult = {
        runId,
        goal: plan.goal,
        status: 'completed',
        stepsExecuted: plan.steps.length,
        retriesUsed: 0,
        replansUsed: 0,
        verified: true,
        summary,
        agentsUsed: ['memory', 'planner', 'verification'],
      }
      return result
    }

    case 'browserTabs': {
      const tabs: BrowserTabInfo[] = [
        {
          index: 0,
          title:
            typeof document !== 'undefined'
              ? document.title || 'NEURA Web Preview'
              : 'NEURA Web Preview',
          url: typeof window !== 'undefined' ? window.location.href : 'http://localhost:5174/',
          active: true,
        },
      ]
      return tabs
    }

    case 'switchBrowserTab': {
      const tab: BrowserTabInfo = {
        index: req.index,
        title:
          typeof document !== 'undefined'
            ? document.title || 'NEURA Web Preview'
            : 'NEURA Web Preview',
        url: typeof window !== 'undefined' ? window.location.href : 'http://localhost:5174/',
        active: true,
      }
      return tab
    }

    case 'extractBrowserPage': {
      const extraction: PageExtraction = {
        title:
          typeof document !== 'undefined'
            ? document.title || 'NEURA Web Preview'
            : 'NEURA Web Preview',
        url: typeof window !== 'undefined' ? window.location.href : 'http://localhost:5174/',
        headings: ['NEURA Desktop Workspace (Web Preview)'],
        links: [],
        tables: [],
        summaryText:
          'Web Preview mode cannot attach to external Playwright browser tabs. Launch `npm run desktop` for live multi-tab page extraction.',
      }
      return extraction
    }

    case 'navigateBrowser': {
      const navigated: Target = {
        surface: 'browser',
        title: `Preview Target (${req.url})`,
        url: req.url,
      }
      return navigated
    }

    case 'executePlan': {
      const startedAt = Date.now()
      const plan = req.plan
      const screenshot = buildPreviewScreenAnalysis(plan.goal).image
      const emit = (partial: Omit<PlanExecutionEvent, 'planId' | 'timestamp'>) => {
        emitPreviewEvent({
          channel: 'plan',
          event: {
            planId: plan.id,
            timestamp: Date.now(),
            ...partial,
          },
        })
      }

      if (plan.mode === 'screen') {
        const analysis = buildPreviewScreenAnalysis(plan.goal)
        emit({
          state: 'analyzing',
          stepId: plan.steps[0]?.id,
          stepStatus: 'completed',
          message: 'Captured Web Preview workspace snapshot.',
          screenshot: analysis.image,
        })
        emit({
          state: 'completed',
          stepId: plan.steps.at(-1)?.id,
          stepStatus: 'completed',
          message: 'Completed screen analysis (Web Preview Mode).',
          screenshot: analysis.image,
          finalResult: `${analysis.answer} (Launch \`npm run desktop\` for live Electron desktopCapturer capture.)`,
        })
        appendPreviewAuditEntry({
          category: 'vision',
          title: `Screen Plan: ${plan.goal.slice(0, 72)}`,
          summary: analysis.answer,
          status: 'completed',
          durationMs: Math.max(1, Date.now() - startedAt),
        })
        return {
          planId: plan.id,
          completed: true,
          finalResult: analysis.answer,
        }
      }

      emit({
        state: 'executing',
        stepId: plan.steps[0]?.id,
        stepStatus: 'completed',
        message: 'Validated plan structure in Web Preview Mode (dry-run).',
        detail: 'Native OS control, Playwright browser automation, and Python desktop runtime require Electron (`npm run desktop`).',
        screenshot,
      })

      const finalResult = `Dry-run preview validated ${plan.steps.length} planned steps for "${plan.goal}". Native OS execution runs inside Electron; launch with \`npm run desktop\`.`
      emit({
        state: 'completed',
        stepId: plan.steps.at(-1)?.id,
        stepStatus: 'completed',
        message: 'Preview dry-run complete. Native execution requires Electron (`npm run desktop`).',
        screenshot,
        finalResult,
      })

      appendPreviewAuditEntry({
        category: 'plan',
        title: `Plan: ${plan.goal.slice(0, 76)}`,
        summary: finalResult,
        status: 'completed',
        durationMs: Math.max(1, Date.now() - startedAt),
        surface:
          plan.mode === 'folder' ? 'folder' : plan.mode === 'browser' ? 'browser' : undefined,
      })

      return {
        planId: plan.id,
        completed: true,
        finalResult,
      }
    }

    case 'transcribe': {
      const bytes = new Uint8Array(req.audio)
      let binary = ''
      const chunkSize = 0x8000
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
      }
      const audioBase64 = btoa(binary)
      const response = await fetch('/api/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64 }),
      })
      const payload = (await response.json().catch(() => null)) as {
        text?: string
        error?: string
      } | null
      if (!response.ok || !payload?.text) {
        throw new Error(
          payload?.error || 'Voice transcription failed. Check your microphone and try again.',
        )
      }
      return { text: payload.text }
    }

    case 'listConnectors':
      return getPreviewConnectors()

    case 'configureConnector': {
      const descriptor = PREVIEW_CONNECTOR_CATALOG.find((c) => c.id === req.id)
      if (!descriptor) {
        throw new Error(`Unknown connector: ${req.id}`)
      }
      const flags = getPreviewConnectorFlags()
      if (req.clear) {
        delete flags[req.id]
      } else if (req.id === 'slack') {
        const url = (req.webhookUrl ?? '').trim()
        if (!url.startsWith('https://hooks.slack.com/services/')) {
          throw new Error(
            'Slack webhook URL must start strictly with https://hooks.slack.com/services/',
          )
        }
        flags[req.id] = true
      } else {
        const token = (req.token ?? '').trim()
        if (!token) {
          throw new Error(`API token is required to configure ${descriptor.name}.`)
        }
        flags[req.id] = true
      }
      // Persist configured boolean flags ONLY; never store raw tokens or webhook URLs in localStorage
      writeStorage(STORAGE_KEYS.connectorFlags, flags)
      return {
        ...descriptor,
        configured: !descriptor.requiresAuth || Boolean(flags[req.id]),
      } satisfies ConnectorInfo
    }

    case 'runConnector': {
      const startedAt = Date.now()
      const connectors = getPreviewConnectors()
      const connector = connectors.find((c) => c.id === req.id)
      if (!connector) {
        throw new Error(`Unknown connector: ${req.id}`)
      }
      const action =
        connector.actions.find((a) => a.name === req.action) ?? connector.actions[0]
      if (!action) {
        throw new Error(`Unknown action "${req.action}" for connector ${connector.name}.`)
      }
      if (connector.requiresAuth && !connector.configured) {
        throw new Error(`${connector.name} is not configured yet. Add credentials first.`)
      }
      const isMutating = action.mutating || connector.requiresApprovalToWrite
      if (isMutating && req.approved !== true) {
        throw new Error(
          `Explicit approval (approved: true) is required before running ${connector.name} (${action.label}).`,
        )
      }

      const rawInput = (
        req.params?.query ||
        req.params?.repo ||
        req.params?.title ||
        req.params?.message ||
        req.params?.input ||
        req.params?.text ||
        ''
      ).trim()
      const isHeadless = typeof navigator !== 'undefined' && Boolean(navigator.webdriver)
      const now = Date.now()

      const recordAndReturn = (res: ConnectorActionResult): ConnectorActionResult => {
        appendPreviewAuditEntry({
          category: 'connector',
          title: `${connector.name} · ${action.label}`,
          summary: res.summary,
          status: res.ok ? 'completed' : 'failed',
          durationMs: Math.max(1, Date.now() - startedAt),
        })
        return res
      }

      if (connector.id === 'github') {
        const query = rawInput || 'neura'
        if (!isHeadless && typeof fetch === 'function') {
          try {
            if (action.name === 'get_repo_info' && /^[^/\s]+\/[^/\s]+$/.test(query)) {
              const data = (await fetchJsonWithTimeout(
                `https://api.github.com/repos/${encodeURIComponent(query.split('/')[0])}/${encodeURIComponent(query.split('/')[1])}`,
              )) as {
                full_name?: string
                stargazers_count?: number
                description?: string
                html_url?: string
              }
              return recordAndReturn({
                connectorId: 'github',
                action: action.name,
                ok: true,
                summary: `${data.full_name ?? query} (${data.stargazers_count ?? 0}★): ${data.description || 'No description'}`,
                data,
                timestamp: now,
              })
            }
            const data = (await fetchJsonWithTimeout(
              `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=3`,
            )) as {
              total_count?: number
              items?: Array<{ full_name?: string; stargazers_count?: number }>
            }
            const top = (data.items ?? [])
              .slice(0, 3)
              .map((item) => `${item.full_name ?? 'repo'} (${item.stargazers_count ?? 0}★)`)
              .join(', ')
            return recordAndReturn({
              connectorId: 'github',
              action: action.name,
              ok: true,
              summary: top
                ? `GitHub found ${data.total_count ?? data.items?.length ?? 0} repos for "${query}": ${top}`
                : `No public GitHub repositories found for "${query}".`,
              data: data.items ?? [],
              timestamp: now,
            })
          } catch {
            // Fall back cleanly to local preview summary when offline/rate-limited
          }
        }
        return recordAndReturn({
          connectorId: 'github',
          action: action.name,
          ok: true,
          summary: `GitHub Preview (${action.label}) for "${query}". Launch \`npm run desktop\` or check network connectivity for live GitHub REST results.`,
          timestamp: now,
        })
      }

      if (connector.id === 'wikipedia') {
        const topic = rawInput || 'Model Context Protocol'
        if (!isHeadless && typeof fetch === 'function') {
          try {
            const data = (await fetchJsonWithTimeout(
              `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic.replace(/\s+/g, '_'))}`,
            )) as { title?: string; extract?: string }
            if (data?.extract) {
              return recordAndReturn({
                connectorId: 'wikipedia',
                action: action.name,
                ok: true,
                summary: `${data.title ?? topic}: ${data.extract.slice(0, 260)}`,
                data,
                timestamp: now,
              })
            }
          } catch {
            // Fall back cleanly to preview summary
          }
        }
        return recordAndReturn({
          connectorId: 'wikipedia',
          action: action.name,
          ok: true,
          summary: `Wikipedia Preview lookup for "${topic}". Launch \`npm run desktop\` or verify network access for live REST summaries.`,
          timestamp: now,
        })
      }

      return recordAndReturn({
        connectorId: connector.id,
        action: action.name,
        ok: true,
        summary: `Web Preview validated ${connector.name} · ${action.label} ("${rawInput || 'default'}")${isMutating ? ' with explicit approval' : ''}. Live encrypted connector execution runs inside Electron (\`npm run desktop\`).`,
        timestamp: now,
      })
    }

    case 'workspaceProfile':
      return getPreviewWorkspaceProfile()

    case 'signInWorkspace': {
      const normalizedHandle = req.handle.trim().replace(/^@+/, '').toLowerCase()
      if (!PREVIEW_WORKSPACE_HANDLE_RE.test(normalizedHandle)) {
        throw new Error(
          'Workspace handle must be 3–32 characters using lowercase letters, numbers, underscores, or hyphens.',
        )
      }
      if (typeof req.passphrase !== 'string' || req.passphrase.length < 8) {
        throw new Error('Workspace passphrase must be at least 8 characters.')
      }
      // Derive deterministic preview workspaceId & pairingCode without storing passphrase
      const { workspaceId, pairingCode } = await derivePreviewWorkspaceIdentity(
        normalizedHandle,
        req.passphrase,
      )
      const displayName = (req.displayName ?? '').trim() || normalizedHandle
      const profile: WorkspaceProfile = {
        signedIn: true,
        handle: normalizedHandle,
        displayName: displayName.slice(0, 48),
        workspaceId,
        pairingCode,
        cloudEnabled: false,
        lastUpdatedAt: Date.now(),
      }
      writeStorage(STORAGE_KEYS.workspaceProfile, profile)
      return profile
    }

    case 'signOutWorkspace': {
      const guest = createPreviewGuestWorkspaceProfile()
      writeStorage(STORAGE_KEYS.workspaceProfile, guest)
      return guest
    }

    case 'platformCapabilities': {
      const capabilities: PlatformCapabilities = {
        platform: 'web-preview',
        driverName: 'Web Preview Sandbox (Run npm run desktop for native macOS Swift CoreGraphics)',
        nativeControlAvailable: false,
        verifiedOnHost: false,
        supportedActions: [
          'screen_preview',
          'plan_preview',
          'workflow_studio',
          'connectors_preview',
          'wake_word_browser',
        ],
        notes:
          'Running inside browser Web Preview Sandbox. Launch `npm run desktop` for native macOS Swift CoreGraphics, Accessibility, and Playwright automation.',
      }
      return capabilities
    }

    case 'checkUpdates': {
      const result: UpdateCheckResult = {
        currentVersion: '0.1.0',
        latestVersion: '0.1.0',
        updateAvailable: false,
        releaseUrl: 'https://github.com/ayush-khatode/neura-ai/releases',
        checkedAt: Date.now(),
      }
      return result
    }

    case 'setScreenSharePrivacy': {
      const current = getPreviewConfig()
      const hidden = Boolean(req.hidden)
      const nextPrivacy = mergePrivacySettings(getPreviewPrivacySettings(), { enabled: hidden })
      writeStorage(STORAGE_KEYS.privacy, nextPrivacy)
      const next: Config = {
        ...current,
        hideFromScreenShare: hidden,
        privacySettings: nextPrivacy,
      }
      writeStorage(STORAGE_KEYS.config, next)
      const payload = buildPreviewPrivacyState()
      emitPreviewEvent({ channel: 'privacy', payload })
      appendPreviewAuditEntry({
        category: 'safety',
        title: hidden ? 'Screen-Share Privacy Enabled' : 'Screen-Share Privacy Disabled',
        summary: hidden
          ? 'Marked NEURA windows as hidden from screen shares (preview preference saved).'
          : 'Marked NEURA windows as visible in screen shares (preview preference saved).',
        status: 'info',
      })
      return {
        hidden,
        note: 'Preview updated. Native content protection (setContentProtection) and ⌘⇧H stealth hide run inside the Electron app.',
      }
    }

    case 'getPrivacyState':
      return buildPreviewPrivacyState()

    case 'updatePrivacySettings': {
      const currentPrivacy = getPreviewPrivacySettings()
      const nextPrivacy = mergePrivacySettings(currentPrivacy, req.settings)
      writeStorage(STORAGE_KEYS.privacy, nextPrivacy)
      const currentCfg = getPreviewConfig()
      const nextCfg: Config = {
        ...currentCfg,
        hideFromScreenShare: nextPrivacy.enabled,
        privacySettings: nextPrivacy,
      }
      writeStorage(STORAGE_KEYS.config, nextCfg)
      const payload = buildPreviewPrivacyState()
      emitPreviewEvent({ channel: 'privacy', payload })
      appendPreviewAuditEntry({
        category: 'safety',
        title: nextPrivacy.enabled ? 'Privacy Mode Settings Updated (On)' : 'Privacy Mode Settings Updated (Off)',
        summary: payload.status.captureProtectionNote,
        status: 'info',
      })
      return payload
    }

    case 'startCleanShare': {
      const settings = getPreviewPrivacySettings()
      const targetDisplayId = req.displayId?.trim() || settings.selectedDisplayId || 'display-primary'
      if (req.displayId && req.displayId.trim() !== settings.selectedDisplayId) {
        const nextPrivacy = mergePrivacySettings(settings, { selectedDisplayId: targetDisplayId })
        writeStorage(STORAGE_KEYS.privacy, nextPrivacy)
      }
      previewCleanShareState = {
        active: true,
        displayId: targetDisplayId,
        displayLabel: 'Primary Display (Web Preview)',
        width: 1440,
        height: 900,
        fps: 30,
        excludedAppCount: 1,
        excludedWindowCount: 2,
        filterVerified: true,
      }
      const payload = buildPreviewPrivacyState()
      emitPreviewEvent({ channel: 'privacy', payload })
      appendPreviewAuditEntry({
        category: 'safety',
        title: 'Clean Share Started (Web Preview)',
        summary: `Simulated Clean Share output window "${CLEAN_SHARE_WINDOW_TITLE}" on ${targetDisplayId} (1440×900 @30 FPS). Native ScreenCaptureKit runs in the macOS Electron app.`,
        status: 'completed',
      })
      return payload
    }

    case 'stopCleanShare': {
      previewCleanShareState = {
        active: false,
        displayId: null,
        displayLabel: null,
        width: 0,
        height: 0,
        fps: 30,
        excludedAppCount: 0,
        excludedWindowCount: 0,
        filterVerified: false,
      }
      const payload = buildPreviewPrivacyState()
      emitPreviewEvent({ channel: 'privacy', payload })
      appendPreviewAuditEntry({
        category: 'safety',
        title: 'Clean Share Stopped (Web Preview)',
        summary: 'Stopped Clean Share preview session.',
        status: 'info',
      })
      return payload
    }

    case 'cleanSharePreviewSnapshot': {
      if (previewCleanShareState.active) {
        const note =
          'Web Preview placeholder. Run npm run desktop on macOS for native ScreenCaptureKit GPU rendering.'
        return {
          image: buildPreviewScreenSvg(CLEAN_SHARE_WINDOW_TITLE, note),
          capturedAt: Date.now(),
          note,
        }
      }
      return {
        image: null,
        capturedAt: Date.now(),
        note: 'Start Clean Share first.',
      }
    }

    case 'hideAssistantInstant':
      return { hidden: true }

    case 'openScreenRecordingSettings':
      return { opened: false }

    case 'listAuditLog': {
      let entries = getPreviewAuditLog().sort((a, b) => b.timestamp - a.timestamp)
      if (req.category) {
        entries = entries.filter((e) => e.category === req.category)
      }
      if (typeof req.limit === 'number' && req.limit > 0) {
        entries = entries.slice(0, req.limit)
      }
      return entries
    }

    case 'clearAuditLog': {
      writeStorage(STORAGE_KEYS.audit, [])
      return { ok: true as const }
    }

    case 'exportAuditLog': {
      const entries = getPreviewAuditLog().sort((a, b) => b.timestamp - a.timestamp)
      return {
        json: JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            source: 'neura-web-preview',
            count: entries.length,
            entries,
          },
          null,
          2,
        ),
        count: entries.length,
      }
    }

    case 'systemHealth': {
      const cfg = getPreviewConfig()
      const audit = getPreviewAuditLog()
      const now = Date.now()
      const snapshot: SystemHealthSnapshot = {
        status: 'healthy',
        uptimeMs: Math.max(0, now - PREVIEW_STARTED_AT),
        hideFromScreenShare: Boolean(cfg.hideFromScreenShare),
        providers: [
          {
            provider: 'gemini',
            state: 'closed',
            consecutiveFailures: 0,
            lastLatencyMs: null,
          },
          {
            provider: 'assemblyai',
            state: 'closed',
            consecutiveFailures: 0,
            lastLatencyMs: null,
          },
          {
            provider: 'convex',
            state: 'closed',
            consecutiveFailures: 0,
            lastLatencyMs: null,
          },
          {
            provider: 'ollama',
            state: 'closed',
            consecutiveFailures: 0,
            lastLatencyMs: null,
          },
        ],
        subsystems: {
          macHelperBuilt: false,
          pythonRuntime: false,
          schedulerRunning: true,
          convexConfigured: false,
          geminiConfigured: Boolean(cfg.hasKey),
          assemblyConfigured: Boolean(cfg.hasAssemblyKey),
        },
        auditCount: audit.length,
        timestamp: now,
      }
      return snapshot
    }

    case 'listSkills':
      return suggestSkillsForApp(req.appName)

    case 'listOllamaModels':
      return {
        reachable: false,
        baseUrl: 'http://127.0.0.1:11434',
        models: [],
        error:
          'Local Ollama discovery runs in the Electron desktop app (start Ollama locally on port 11434).',
      }

    case 'startRegionSnip': {
      let imageDataUrl = ''
      let displayLabel = 'Web Preview Sample Canvas'
      let width = 1280
      let height = 720

      if (getLiveScreenState().active) {
        const liveFrame = await grabLiveFrame(0)
        if (liveFrame?.image) {
          imageDataUrl = liveFrame.image
          displayLabel = liveFrame.sourceName || 'Live Screen Stream'
          width = liveFrame.width || width
          height = liveFrame.height || height
        }
      }

      if (!imageDataUrl) {
        imageDataUrl = buildPreviewSnipSampleImage(width, height)
      }

      const capture: SnipCapturePayload = {
        captureId: `snip-cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        displayId: 'display-primary',
        displayLabel,
        bounds: { x: 0, y: 0, width, height },
        scaleFactor: (typeof window !== 'undefined' && window.devicePixelRatio) || 2,
        imageDataUrl,
        capturedAt: Date.now(),
      }
      previewPendingCapture = capture
      return {
        ok: true,
        started: true,
        captureId: capture.captureId,
        capture,
      }
    }

    case 'getPendingSnipCapture':
      return previewPendingCapture

    case 'cancelRegionSnip':
      previewPendingCapture = null
      return { ok: true, cancelled: true }

    case 'submitRegionSnip': {
      previewPendingCapture = null
      const mode: SnipMode = req.mode ?? 'research'
      previewSnipCardState = {
        status: 'analyzing',
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        result: null,
        error: null,
        history: [],
      }
      emitPreviewEvent({ channel: 'snip_state', payload: previewSnipCardState })

      const result = await requestPreviewSnipAnalysis({
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
      })

      previewSnipCardState = {
        status: 'ready',
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        result,
        error: null,
        history: [],
      }
      emitPreviewEvent({ channel: 'snip_state', payload: previewSnipCardState })
      appendPreviewAuditEntry({
        category: 'vision',
        title: 'Quick Snip Analyzed',
        summary: result.directAnswer.slice(0, 140),
        status: 'completed',
        durationMs: result.latencyMs,
      })
      return previewSnipCardState
    }

    case 'analyzeSnipRegion': {
      const mode: SnipMode = req.mode ?? 'research'
      const existingHistory = previewSnipCardState.history
      previewSnipCardState = {
        status: 'analyzing',
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        result: previewSnipCardState.result,
        error: null,
        history: existingHistory,
      }
      emitPreviewEvent({ channel: 'snip_state', payload: previewSnipCardState })

      const result = await requestPreviewSnipAnalysis({
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
      })

      previewSnipCardState = {
        status: 'ready',
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        result,
        error: null,
        history: existingHistory,
      }
      emitPreviewEvent({ channel: 'snip_state', payload: previewSnipCardState })
      return result
    }

    case 'followUpSnip': {
      const mode: SnipMode = req.mode ?? previewSnipCardState.mode ?? 'research'
      const prevResult = previewSnipCardState.result
      const prevHistory = previewSnipCardState.history
      const nextHistory =
        prevResult && !prevHistory.some((item) => item.result.id === prevResult.id)
          ? [...prevHistory, { question: prevResult.question || 'Initial Snip', result: prevResult }]
          : [...prevHistory]

      previewSnipCardState = {
        status: 'analyzing',
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        result: prevResult,
        error: null,
        history: nextHistory,
      }
      emitPreviewEvent({ channel: 'snip_state', payload: previewSnipCardState })

      const result = await requestPreviewSnipAnalysis({
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        previousAnswer: req.previousAnswer || prevResult?.directAnswer,
      })

      previewSnipCardState = {
        status: 'ready',
        croppedImage: req.croppedImage,
        mode,
        question: req.question,
        result,
        error: null,
        history: [...nextHistory, { question: req.question, result }],
      }
      emitPreviewEvent({ channel: 'snip_state', payload: previewSnipCardState })
      return result
    }

    case 'getSnipCardState':
      return previewSnipCardState

    case 'closeSnipCard':
      previewSnipCardState = {
        status: 'idle',
        croppedImage: null,
        mode: 'research',
        result: null,
        error: null,
        history: [],
      }
      emitPreviewEvent({ channel: 'snip_state', payload: previewSnipCardState })
      return { ok: true }

    case 'copySnipText': {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(req.text)
        }
      } catch {
        // Ignore clipboard permission errors in restricted preview contexts
      }
      return { ok: true }
    }

    case 'saveSnipToNotes': {
      appendPreviewAuditEntry({
        category: 'vision',
        title: `Saved Snip Note: ${req.title.slice(0, 64)}`,
        summary: req.body.slice(0, 140),
        status: 'completed',
      })
      return {
        ok: true,
        message: 'Saved snip to Notes (Web Preview). Launch npm run desktop to save directly to macOS Notes.',
      }
    }

    case 'summarizeMeetingTranscript': {
      const startedAt = Date.now()
      const scrubbedTranscript = req.transcript
        .map((entry) => ({
          text: cleanMeetingInline(entry.text),
          timestamp: entry.timestamp,
        }))
        .filter((entry) => entry.text.length > 0)

      const isHeadless = typeof navigator !== 'undefined' && Boolean(navigator.webdriver)
      if (!isHeadless && typeof fetch === 'function' && scrubbedTranscript.length > 0) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 18_000)
        try {
          const response = await fetch('/api/neura/meeting-summarize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: req.title,
              mode: req.mode,
              transcript: scrubbedTranscript,
              existingTakeaways: req.existingTakeaways,
              existingActions: req.existingActions,
            }),
            signal: controller.signal,
          })
          if (response.ok) {
            const data = (await response.json().catch(() => null)) as
              | ResponseMap['summarizeMeetingTranscript']
              | null
            if (
              data &&
              typeof data === 'object' &&
              typeof data.summary === 'string' &&
              Array.isArray(data.keyTakeaways) &&
              Array.isArray(data.actionItems)
            ) {
              return data
            }
          }
        } catch {
          // Fall back cleanly to local heuristics when dev API is unavailable
        } finally {
          clearTimeout(timer)
        }
      }

      const freshTakeaways = extractTakeawaysHeuristic(scrubbedTranscript)
      const mergedTakeaways: string[] = []
      const seenKeys = new Set<string>()
      for (const item of [...freshTakeaways, ...(req.existingTakeaways ?? [])]) {
        const cleaned = cleanMeetingInline(item)
        const key = normalizeMeetingDedupeKey(cleaned)
        if (!cleaned || !key || seenKeys.has(key)) continue
        seenKeys.add(key)
        mergedTakeaways.push(cleaned)
        if (mergedTakeaways.length >= MEETING_MAX_TAKEAWAYS) break
      }

      const actionItems = extractActionItemsHeuristic(scrubbedTranscript)
      const safeTitle = cleanMeetingInline(req.title || 'Live Session')
      const summary =
        scrubbedTranscript.length === 0
          ? `No transcript captured yet for ${safeTitle}.`
          : mergedTakeaways.length > 0
            ? `${formatMeetingModeLabel(req.mode)} summary for ${safeTitle}: ${mergedTakeaways.slice(0, 2).join(' ')}`
            : `Captured ${scrubbedTranscript.length} transcript notes in ${safeTitle}.`

      return {
        summary: cleanMeetingProse(summary),
        keyTakeaways: mergedTakeaways,
        actionItems,
        model: 'local-heuristic',
        latencyMs: Math.max(1, Date.now() - startedAt),
      }
    }

    case 'answerMeetingQuestion': {
      const startedAt = Date.now()
      const cleanQuestion = cleanMeetingInline(req.question)
      const cleanTranscript = req.recentTranscript
        .map((line) => cleanMeetingInline(line))
        .filter(Boolean)
        .slice(-20)

      const isHeadless = typeof navigator !== 'undefined' && Boolean(navigator.webdriver)
      if (!isHeadless && typeof fetch === 'function') {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 18_000)
        try {
          const response = await fetch('/api/neura/meeting-answer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              question: cleanQuestion,
              mode: req.mode,
              recentTranscript: cleanTranscript,
            }),
            signal: controller.signal,
          })
          if (response.ok) {
            const data = (await response.json().catch(() => null)) as MeetingQuickAnswer | null
            if (data && typeof data === 'object' && typeof data.answer === 'string') {
              return {
                id: data.id || `qa-${shortMeetingHash(`${cleanQuestion}:${Date.now()}`)}`,
                question: data.question || cleanQuestion,
                answer: data.answer,
                keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints : [],
                model: data.model || 'gemini',
                latencyMs:
                  typeof data.latencyMs === 'number'
                    ? data.latencyMs
                    : Math.max(1, Date.now() - startedAt),
                timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
              }
            }
          }
        } catch {
          // Fall back cleanly to local preview talking points when dev API is unavailable
        } finally {
          clearTimeout(timer)
        }
      }

      return buildLocalPreviewMeetingAnswer({
        question: cleanQuestion,
        mode: req.mode,
        recentTranscript: cleanTranscript,
        latencyMs: Date.now() - startedAt,
      })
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
      const isHeadless = typeof navigator !== 'undefined' && Boolean(navigator.webdriver)

      if (req.format === 'notes') {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(markdown)
          }
        } catch {
          // Ignore clipboard permission errors in restricted preview contexts
        }
        appendPreviewAuditEntry({
          category: 'voice',
          title: `Exported Meeting Notes: ${req.title.slice(0, 64)}`,
          summary: 'Copied formatted meeting notes Markdown to clipboard (Web Preview).',
          status: 'completed',
        })
        return {
          exported: true,
          format: 'notes' as const,
          message:
            'Copied formatted notes to clipboard (Web Preview). Launch npm run desktop to export directly to macOS Notes.',
          markdown,
        }
      }

      const filename = `${sanitizeMeetingFilename(req.title)}.md`
      if (
        !isHeadless &&
        typeof document !== 'undefined' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        try {
          const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = filename
          document.body.appendChild(anchor)
          anchor.click()
          document.body.removeChild(anchor)
          URL.revokeObjectURL(url)
        } catch {
          // Ignore DOM download issues in restricted preview environments
        }
      }

      appendPreviewAuditEntry({
        category: 'voice',
        title: `Exported Markdown Notes: ${req.title.slice(0, 64)}`,
        summary: `Prepared Markdown export (${filename}).`,
        status: 'completed',
      })
      return {
        exported: true,
        format: 'markdown' as const,
        message: isHeadless
          ? `Prepared Markdown export (${filename}) in Web Preview.`
          : `Downloaded ${filename} (Web Preview).`,
        filePath: filename,
        markdown,
      }
    }

    case 'startShadowMode': {
      const next = previewShadowManager.start({
        surface: req.surface,
        targetLabel: req.targetLabel,
      })
      emitPreviewEvent({ channel: 'shadow_state', payload: next })
      return next
    }

    case 'pauseShadowMode': {
      const next = previewShadowManager.pause()
      emitPreviewEvent({ channel: 'shadow_state', payload: next })
      return next
    }

    case 'resumeShadowMode': {
      const next = previewShadowManager.resume()
      emitPreviewEvent({ channel: 'shadow_state', payload: next })
      return next
    }

    case 'finishShadowMode': {
      const next = previewShadowManager.finish()
      emitPreviewEvent({ channel: 'shadow_state', payload: next })
      return next
    }

    case 'discardShadowMode': {
      const next = previewShadowManager.discard()
      emitPreviewEvent({ channel: 'shadow_state', payload: next })
      return next
    }

    case 'getShadowState':
      return previewShadowManager.getState()

    case 'recordShadowDemoEvent': {
      const next = previewShadowManager.observeEvent(req.event)
      emitPreviewEvent({ channel: 'shadow_state', payload: next })
      return next
    }

    case 'saveShadowWorkflow': {
      const compiled = compileShadowTimelineToWorkflow({
        name: req.name,
        description: req.description,
        timeline: req.timeline,
        surface: req.surface,
        targetUrl: req.targetUrl,
      })
      const list = [compiled, ...getPreviewWorkflows().filter((w) => w.id !== compiled.id)]
      writeStorage(STORAGE_KEYS.workflows, list)
      recordPreviewWorkflowVersion(compiled, 'Saved from NEURA Shadow Mode')
      appendPreviewAuditEntry({
        category: 'workflow',
        title: `Saved Shadow Mode Workflow · ${compiled.name}`,
        summary: `Saved ${compiled.steps.length}-step workflow from passive Shadow Mode observation.`,
        status: 'completed',
        surface: compiled.surface,
      })
      const resetState = previewShadowManager.discard()
      emitPreviewEvent({ channel: 'shadow_state', payload: resetState })
      return compiled
    }

    case 'connect':
    case 'run':
    case 'captureScreen':
    case 'startTeach':
    case 'replayWorkflow':
    case 'sampleFolder':
      throw new Error(
        'Web Preview Mode cannot execute live Playwright, macOS Accessibility, or native OS folders. Run `npm run desktop` to launch the full Electron app.',
      )
  }
}

type RequestPayload<K extends keyof ResponseMap> =
  Extract<Request, { kind: K }> extends never
    ? { kind: K }
    : Extract<Request, { kind: K }>

async function captureLiveBrowserScreen(): Promise<{
  image: string
  sourceName: string
  width: number
  height: number
} | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    return null
  }
  // In headless automated tests (Playwright/WebDriver), skip interactive OS picker dialog
  if (navigator.webdriver) {
    return null
  }

  // If a live screen video stream is ALREADY active, grab the current frame instantly (no picker!)
  if (getLiveScreenState().active) {
    return await grabLiveFrame(0)
  }

  // Otherwise start a continuous live screen video stream so user sees real live video
  await startLiveScreen()
  // Wait 1.2s for Brave/Chrome's share picker to dismiss on initial start
  return await grabLiveFrame(1200)
}

async function planBrowserTask(goal: string, includeScreen?: boolean): Promise<ExecutionPlan> {
  const clean = goal.trim()
  if (!clean) {
    throw new Error('Please enter a task or command to plan.')
  }
  for (const pattern of SHELL_COMMAND_PATTERNS) {
    if (pattern.test(clean)) {
      throw new Error(
        'Security policy blocked arbitrary shell command execution. NEURA only plans structured UI, browser, screen, and approved app actions.',
      )
    }
  }

  const isHeadless = typeof navigator !== 'undefined' && Boolean(navigator.webdriver)
  if (!isHeadless && typeof fetch === 'function') {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch('/api/planner/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: clean, includeScreen: Boolean(includeScreen) }),
        signal: controller.signal,
      })
      if (response.ok) {
        const data = (await response.json().catch(() => null)) as ExecutionPlan | null
        if (data && typeof data === 'object' && Array.isArray(data.steps) && data.steps.length > 0) {
          return data
        }
      }
    } catch {
      // Offline or local planner API unavailable; fall back cleanly to deterministic preview planner
    } finally {
      clearTimeout(timer)
    }
  }

  return buildPreviewExecutionPlan(clean)
}

async function analyzeBrowserScreen(question?: string, sourceId?: string): Promise<ScreenAnalysis> {
  const cleanQuestion = question?.trim() || 'What is currently on my screen?'
  const captured = await captureLiveBrowserScreen()
  if (!captured) {
    return buildPreviewScreenAnalysis(question, sourceId)
  }

  try {
    const response = await fetch('/api/vision/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: captured.image,
        sourceName: captured.sourceName,
        question: cleanQuestion,
      }),
    })

    const payload = (await response.json().catch(() => null)) as
      | (Partial<ScreenAnalysis> & { error?: string })
      | null

    if (response.ok && payload && !payload.error) {
      return {
        sourceName: payload.sourceName || captured.sourceName,
        capturedAt: payload.capturedAt || Date.now(),
        image: captured.image,
        summary:
          payload.summary ||
          `Analyzed live frame from ${captured.sourceName} (${captured.width}×${captured.height}).`,
        answer: payload.answer || payload.summary || 'Gemini Vision analysis complete.',
        elements: Array.isArray(payload.elements) ? payload.elements : [],
        visibleApps: Array.isArray(payload.visibleApps)
          ? payload.visibleApps
          : [captured.sourceName],
        detectedErrors: Array.isArray(payload.detectedErrors) ? payload.detectedErrors : [],
        suggestedActions: Array.isArray(payload.suggestedActions)
          ? payload.suggestedActions
          : [],
        provider: payload.provider || 'gemini-vision',
      }
    }

    const errorDetail =
      payload?.error ||
      `Vision API returned HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`

    return {
      sourceName: captured.sourceName,
      capturedAt: Date.now(),
      image: captured.image,
      summary: `Captured live frame from ${captured.sourceName} (${captured.width}×${captured.height}), but Gemini Vision failed to analyze it.`,
      answer: `Live screen captured (${captured.width}×${captured.height}), but Gemini Vision failed: ${errorDetail}`,
      elements: [
        {
          label: captured.sourceName,
          role: 'window',
          confidence: 1,
          hint: `Captured live display surface (${captured.width}×${captured.height})`,
          bounds: { x: 0, y: 0, width: captured.width, height: captured.height },
        },
      ],
      visibleApps: [captured.sourceName],
      detectedErrors: [errorDetail],
      suggestedActions: [
        /\b(503|429)\b/.test(errorDetail)
          ? 'Retry Analyze My Screen'
          : 'Check GEMINI_API_KEY configuration on the local server and retry Analyze My Screen',
      ],
      provider: 'gemini-vision-error',
    }
  } catch (err) {
    const errorDetail =
      err instanceof Error
        ? err.message
        : 'Unable to reach /api/vision/analyze on the local server.'
    return {
      sourceName: captured.sourceName,
      capturedAt: Date.now(),
      image: captured.image,
      summary: `Captured live frame from ${captured.sourceName} (${captured.width}×${captured.height}), but the Gemini Vision request could not complete.`,
      answer: `Live screen captured (${captured.width}×${captured.height}), but Gemini Vision could not be reached: ${errorDetail}`,
      elements: [
        {
          label: captured.sourceName,
          role: 'window',
          confidence: 1,
          hint: `Captured live display surface (${captured.width}×${captured.height})`,
          bounds: { x: 0, y: 0, width: captured.width, height: captured.height },
        },
      ],
      visibleApps: [captured.sourceName],
      detectedErrors: [errorDetail],
      suggestedActions: [
        'Ensure the local NEURA API server is running with GEMINI_API_KEY configured',
      ],
      provider: 'gemini-vision-error',
    }
  }
}

function formatElectronError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown IPC error')
  const cleaned = raw
    .replace(/^Error invoking remote method ['"]neura['"]:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
  return new Error(cleaned || 'NEURA action could not complete.')
}

export async function callRaw(req: Request): Promise<unknown> {
  if (isElectron()) {
    try {
      return await window.neura!.call(req)
    } catch (err) {
      throw formatElectronError(err)
    }
  }
  return handlePreviewRequest(req)
}

export async function callBridge<K extends keyof ResponseMap>(
  req: { kind: K } & RequestPayload<K>,
): Promise<ResponseMap[K]> {
  if (isElectron() && req.kind === 'analyzeMyScreen' && getLiveScreenState().active) {
    const frame = await grabLiveFrame()
    if (!frame) throw new Error('The shared window stopped delivering frames. Select it again.')
    return (await callRaw({ ...req, kind: 'analyzeMyScreen', frame: {sourceName: frame.sourceName, image: frame.image} })) as ResponseMap[K]
  }
  return (await callRaw(req as Request)) as ResponseMap[K]
}

export function subscribeUpdates(fn: (evt: Update) => void): () => void {
  if (isElectron()) {
    return window.neura!.subscribe(fn)
  }
  updateListeners.add(fn)
  return () => updateListeners.delete(fn)
}

export function subscribeEvents(fn: (evt: DesktopEvent) => void): () => void {
  if (isElectron() && window.neura?.subscribeEvents) {
    return window.neura.subscribeEvents(fn)
  }
  eventListeners.add(fn)
  return () => eventListeners.delete(fn)
}
