import crypto from 'node:crypto'
import { MemoryStore, containsSensitiveData } from './memoryStore'
import { APPROVED_APPS, generateExecutionPlan } from './planner'
import { analyzeScreen } from './screenAnalyzer'
import type {
  Action,
  AgentRole,
  Control,
  Driver,
  ExecutionPlan,
  HybridEngineKind,
  MemoryItem,
  Observation,
  OrchestratorEvent,
  OrchestratorResult,
  PlanStep,
  Provider,
  ScreenAnalysis,
  Surface,
  WorkflowDefinition,
} from './types'
import { replayWorkflow } from './workflowEngine'

// --- Safety & Policy Constants ---

const UNSAFE_SHELL_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-[a-z]*[rf][a-z]*/i, reason: 'destructive file deletion command' },
  { pattern: /\bsudo\b/i, reason: 'privileged sudo execution' },
  { pattern: /\b(?:ba|z|da|k|c)?sh\s+-c\b/i, reason: 'arbitrary shell command execution' },
  { pattern: /\b(?:curl|wget)\b[^|]*\|\s*(?:ba|z)?sh\b/i, reason: 'remote script piping into a shell' },
  { pattern: /\|\s*(?:ba|z)?sh\b/i, reason: 'shell pipeline execution' },
  { pattern: /\b(?:powershell|pwsh|cmd\.exe|command\s+prompt)\b/i, reason: 'shell/PowerShell access' },
  { pattern: /\b(?:terminal|iterm2?|hyper|alacritty|kitty)\b/i, reason: 'terminal application access' },
  {
    pattern: /\b(?:mkfs|dd\s+if=|format\s+[a-z]:|shutdown\b|reboot\b|chmod\s+777|chown\s+-R)\b/i,
    reason: 'destructive system administration command',
  },
  {
    pattern: /\b(?:os\.system|subprocess\.(?:run|popen|call)|child_process|eval\s*\(|new\s+Function)\b/i,
    reason: 'arbitrary code execution',
  },
  {
    pattern:
      /\b(?:run|execute)\s+(?:whoami|id\b|cat\s+\/etc|ls\s+-|ifconfig|netstat|nc\s+|python3?\s+-c|node\s+-e)/i,
    reason: 'shell command invocation',
  },
  {
    pattern: /(?:;\s*|\&\&\s*|\|\|\s*|`|\$\()\s*(?:rm|sh|bash|zsh|curl|wget|cat\s+\/etc|whoami|nc|python3?|node)\b/i,
    reason: 'shell command injection',
  },
]

const SENSITIVE_CONTROL_PATTERN =
  /\b(?:password|passwd|passcode|credit\s*card|one[ -]?time\s*code|otp|secret|api[ _-]?key|cvv|cvc|bank\s*account|private[ _-]?key|ssn)\b/i

const ERROR_BANNER_PATTERN =
  /\b(?:error:|fatal\s+error|something\s+went\s+wrong|unable\s+to|failed\s+to|cannot\s+complete|permission\s+denied|access\s+denied|session\s+expired|connection\s+refused|500\s+internal\s+server\s+error|404\s+not\s+found|403\s+forbidden|typeerror|referenceerror|syntaxerror|uncaught\s+exception|traceback)\b/i

const TRANSIENT_ERROR_PATTERN =
  /\b(?:stale\s+target|stale\s+element|detached|not\s+attached|element\s+is\s+not\s+stable|temporarily|timeout|timed\s+out|not\s+ready|interrupted\s+by\s+re-?render)\b/i

const POSITIVE_ACTION_VERBS = new Set([
  'submit',
  'confirm',
  'proceed',
  'continue',
  'apply',
  'go',
  'run',
  'search',
  'compare',
  'next',
  'ok',
  'okay',
  'save',
  'send',
  'filter',
  'find',
  'buy',
  'checkout',
  'add',
  'select',
  'open',
  'start',
  'view',
  'show',
  'finish',
  'done',
  'accept',
  'update',
  'export',
])

const NEGATIVE_ACTION_VERBS = new Set([
  'cancel',
  'close',
  'back',
  'dismiss',
  'reset',
  'clear',
  'delete',
  'remove',
  'abort',
  'decline',
  'reject',
  'logout',
  'signout',
])

const WORKFLOW_STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'my',
  'this',
  'that',
  'saved',
  'workflow',
  'automation',
  'task',
  'please',
  'repeat',
  'run',
  'replay',
  'execute',
  'start',
  'use',
  'for',
  'with',
  'using',
  'about',
  'on',
  'in',
  'to',
  'of',
  'and',
])

// --- Typed Domain Errors ---

export class SafetyPolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SafetyPolicyError'
  }
}

export class TransientActionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransientActionError'
  }
}

export class TargetDriftError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TargetDriftError'
  }
}

// --- Shared Pure Helpers ---

function createId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
}

export function detectUnsafeShellOrSystemGoal(text: string): string | null {
  for (const rule of UNSAFE_SHELL_PATTERNS) {
    if (rule.pattern.test(text)) {
      return rule.reason
    }
  }
  return null
}

export function isSensitiveControlLabel(label: string | undefined): boolean {
  return Boolean(label && SENSITIVE_CONTROL_PATTERN.test(label))
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true
  if (err instanceof DOMException && err.name === 'AbortError') return true
  if (err instanceof Error && (err.name === 'AbortError' || /\baborted\b/i.test(err.message))) {
    return true
  }
  return false
}

function normalizeLabel(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function tokenize(text: string): string[] {
  return normalizeLabel(text)
    .split(/\s+/)
    .filter((token) => token.length > 1)
}

function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!
    dp[0] = i
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost)
      prev = temp
    }
  }
  return dp[n]!
}

function computeLabelSimilarity(expected: string, candidate: string): number {
  const a = normalizeLabel(expected)
  const b = normalizeLabel(candidate)
  if (!a || !b) return 0
  if (a === b) return 1

  const aTokens = a.split(' ')
  const bTokens = b.split(' ')
  const setA = new Set(aTokens)
  const setB = new Set(bTokens)
  let shared = 0
  for (const token of setA) {
    if (setB.has(token)) shared++
  }
  const union = new Set([...setA, ...setB]).size
  const jaccard = union > 0 ? shared / union : 0

  const substringBonus = a.includes(b) || b.includes(a) ? 0.85 : 0
  const maxLen = Math.max(a.length, b.length)
  const editSim = maxLen > 0 ? 1 - levenshtein(a, b) / maxLen : 0

  return Math.max(substringBonus, jaccard * 0.65 + editSim * 0.35, editSim)
}

function isInputRole(role: string): boolean {
  return /\b(?:textbox|searchbox|input|combobox|textarea|field|edit)\b/i.test(role)
}

function isClickableRole(role: string): boolean {
  return /\b(?:button|link|menuitem|tab|checkbox|radio|option|switch)\b/i.test(role)
}

function findMatchingControl(
  controls: Control[],
  opts: {
    targetId?: string
    targetLabel?: string
    selector?: string
    preferredRole?: 'input' | 'clickable'
    minSimilarity?: number
  },
): { control: Control; exact: boolean; score: number } | null {
  const minSim = opts.minSimilarity ?? 0.72

  // 1. Exact ID match (verify label hasn't drifted to a completely different control)
  if (opts.targetId) {
    const byId = controls.find((c) => c.id === opts.targetId)
    if (byId) {
      if (!opts.targetLabel || computeLabelSimilarity(opts.targetLabel, byId.label) >= minSim) {
        return { control: byId, exact: true, score: 1 }
      }
    }
  }

  // 2. Exact label match
  if (opts.targetLabel) {
    const exactLabel = controls.find((c) => c.label === opts.targetLabel)
    if (exactLabel) return { control: exactLabel, exact: true, score: 1 }
  }

  // 3. Exact selector match
  if (opts.selector) {
    const bySelector = controls.find((c) => c.selector && c.selector === opts.selector)
    if (bySelector) return { control: bySelector, exact: true, score: 0.98 }
  }

  // 4. Case-insensitive normalized label match
  if (opts.targetLabel) {
    const targetNorm = normalizeLabel(opts.targetLabel)
    const caseMatches = controls.filter((c) => normalizeLabel(c.label) === targetNorm)
    if (caseMatches.length === 1) {
      return { control: caseMatches[0]!, exact: true, score: 0.96 }
    }
    if (caseMatches.length > 1 && opts.preferredRole) {
      const roleFiltered = caseMatches.filter((c) =>
        opts.preferredRole === 'input' ? isInputRole(c.role) : isClickableRole(c.role),
      )
      if (roleFiltered.length >= 1) {
        return { control: roleFiltered[0]!, exact: true, score: 0.95 }
      }
    }

    // 5. High-confidence fuzzy match
    let best: { control: Control; score: number } | null = null
    for (const control of controls) {
      let score = computeLabelSimilarity(opts.targetLabel, control.label)
      if (opts.preferredRole === 'input' && isInputRole(control.role)) {
        score = Math.min(1, score + 0.05)
      } else if (opts.preferredRole === 'clickable' && isClickableRole(control.role)) {
        score = Math.min(1, score + 0.05)
      }
      if (!best || score > best.score) {
        best = { control, score }
      }
    }
    if (best && best.score >= minSim) {
      return { control: best.control, exact: false, score: best.score }
    }
  }

  return null
}

function inferEngine(surface: Surface, usedAppExecutor = false): HybridEngineKind {
  if (surface === 'browser') return 'playwright'
  if (surface === 'folder') return 'folder'
  if (usedAppExecutor) return 'python-desktop'
  return 'mac-ax'
}

// ============================================================================
// 1. Memory Agent
// ============================================================================

export type MemoryRecallResult = {
  relevantMemories: MemoryItem[]
  memorySnippets: string[]
  matchedWorkflow?: WorkflowDefinition
  extractedVariables?: Record<string, string>
}

export class MemoryAgent {
  readonly role: AgentRole = 'memory'
  readonly name = 'Memory Agent'

  recall(options: {
    goal: string
    memories?: ReadonlyArray<MemoryItem | string>
    workflows?: WorkflowDefinition[]
    limit?: number
  }): MemoryRecallResult {
    const store = new MemoryStore(null)
    const preformattedSnippets: string[] = []

    if (options.memories?.length) {
      for (const item of options.memories) {
        if (typeof item === 'string') {
          const trimmed = item.trim()
          if (trimmed && !containsSensitiveData(trimmed)) {
            preformattedSnippets.push(trimmed)
          }
          continue
        }
        if (!item.approved) continue
        try {
          store.save({
            id: item.id,
            category: item.category,
            title: item.title,
            content: item.content,
            approved: true,
            source: item.source,
          })
        } catch {
          // Skip invalid or sensitive memory entries safely
        }
      }
    }

    const limit = options.limit ?? 5
    const relevantMemories = store.retrieveRelevant(options.goal, limit)
    const memorySnippets = [
      ...relevantMemories.map((m) => `[${m.category}] ${m.title}: ${m.content}`),
      ...preformattedSnippets,
    ].slice(0, limit)

    const workflowMatch = this.findReusableWorkflow(options.goal, options.workflows)

    return {
      relevantMemories,
      memorySnippets,
      ...(workflowMatch
        ? {
            matchedWorkflow: workflowMatch.workflow,
            extractedVariables: workflowMatch.extractedVariables,
          }
        : {}),
    }
  }

  private findReusableWorkflow(
    goal: string,
    workflows: WorkflowDefinition[] | undefined,
  ): { workflow: WorkflowDefinition; extractedVariables: Record<string, string> } | null {
    if (!workflows || workflows.length === 0) return null

    const normalizedGoal = goal.toLowerCase()
    const goalTokens = new Set(
      tokenize(goal).filter((token) => !WORKFLOW_STOP_WORDS.has(token)),
    )
    const hasWorkflowVerb = /\b(?:repeat|run|replay|execute|start|use)\b/i.test(goal)

    let best: { workflow: WorkflowDefinition; score: number; matchedCount: number } | null = null

    for (const wf of workflows) {
      const nameLower = wf.name.trim().toLowerCase()
      if (!nameLower) continue

      const nameTokens = tokenize(wf.name).filter((token) => !WORKFLOW_STOP_WORDS.has(token))
      const exactMatch = normalizedGoal.includes(nameLower)
      const matchedCount = nameTokens.filter((t) => goalTokens.has(t)).length
      const coverage = nameTokens.length > 0 ? matchedCount / nameTokens.length : 0

      let score = 0
      if (exactMatch) {
        score = 2 + coverage
      } else if (
        nameTokens.length > 0 &&
        (coverage === 1 ||
          (matchedCount >= 2 && coverage >= 0.5) ||
          (hasWorkflowVerb && matchedCount >= 1 && coverage >= 0.5))
      ) {
        score = coverage + matchedCount * 0.15 + (hasWorkflowVerb ? 0.25 : 0)
      }

      if (
        score > 0 &&
        (!best || score > best.score || (score === best.score && matchedCount > best.matchedCount))
      ) {
        best = { workflow: wf, score, matchedCount }
      }
    }

    if (!best) return null

    const wf = best.workflow
    const extractedVariables: Record<string, string> = {}
    for (const variable of wf.variables) {
      extractedVariables[variable.key] = variable.defaultValue
    }

    let foundExplicit = false
    for (const variable of wf.variables) {
      const escapedKey = variable.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const explicitMatch = goal.match(
        new RegExp(`\\b${escapedKey}\\s*[:=]\\s*["']?([^"',;\\n]+?)["']?(?:\\s|$|,|;)`, 'i'),
      )
      if (explicitMatch && explicitMatch[1]?.trim()) {
        extractedVariables[variable.key] = explicitMatch[1].trim()
        foundExplicit = true
      }
    }

    if (!foundExplicit) {
      const prepMatch = goal.match(
        /\b(?:for|with|using|about)\s+["']?([^"'\n,;.!?]+?)["']?\s*[.!?]*$/i,
      )
      const extracted = prepMatch?.[1]?.trim()
      if (extracted) {
        if (wf.variables.length > 0) {
          extractedVariables[wf.variables[0]!.key] = extracted
        } else {
          extractedVariables.input = extracted
        }
      }
    }

    return { workflow: wf, extractedVariables }
  }
}

// ============================================================================
// 2. Vision Agent
// ============================================================================

export type VisionObservationResult = {
  observation: Observation
  analysis?: ScreenAnalysis
  signature: string
  detectedErrors: string[]
  engine: HybridEngineKind
}

export type ScreenDriftReport = {
  drifted: boolean
  reason: string
  missingTarget: boolean
  detectedErrors: string[]
  previousSignature: string
  currentSignature: string
}

export class VisionAgent {
  readonly role: AgentRole = 'vision'
  readonly name = 'Vision Agent'

  computeSignature(observation: Observation): string {
    const controlsPart = observation.controls
      .map((c) => `${c.id}|${c.role.toLowerCase()}|${normalizeLabel(c.label)}`)
      .sort()
      .join(';')
    return [
      normalizeLabel(observation.title),
      (observation.url ?? '').trim().toLowerCase(),
      controlsPart,
    ].join('::')
  }

  detectErrors(observation: Observation, analysis?: ScreenAnalysis): string[] {
    const found: string[] = []
    const seen = new Set<string>()

    const addError = (msg: string) => {
      const cleaned = msg.replace(/\s+/g, ' ').trim().slice(0, 220)
      if (!cleaned) return
      const key = cleaned.toLowerCase()
      if (seen.has(key)) return
      seen.add(key)
      found.push(cleaned)
    }

    if (analysis?.detectedErrors?.length) {
      for (const err of analysis.detectedErrors) {
        addError(err)
      }
    }

    const lines = `${observation.title}\n${observation.text}`
      .split(/\r?\n+/)
      .map((line) => line.trim())
      .filter(Boolean)

    for (const line of lines) {
      if (ERROR_BANNER_PATTERN.test(line)) {
        addError(line)
      }
    }

    for (const control of observation.controls) {
      if (/\b(?:alert|error)\b/i.test(control.role) || ERROR_BANNER_PATTERN.test(control.label)) {
        addError(`${control.label} (${control.role})`)
      }
    }

    return found.slice(0, 8)
  }

  async observe(options: {
    driver?: Driver
    surface: Surface
    images?: boolean
    question?: string
    provider?: 'direct' | 'gemini' | 'ollama'
    model?: string
    apiKey?: string
    runScreenAnalysis?: boolean
    signal: AbortSignal
  }): Promise<VisionObservationResult> {
    options.signal.throwIfAborted()

    let observation: Observation
    if (options.driver) {
      observation = await options.driver.observe(Boolean(options.images), options.signal)
      options.signal.throwIfAborted()
    } else {
      observation = {
        title: options.surface,
        text: '',
        controls: [],
        capturedAt: Date.now(),
      }
    }

    let analysis: ScreenAnalysis | undefined
    const shouldAnalyze =
      Boolean(options.runScreenAnalysis) ||
      Boolean(
        observation.image &&
          options.provider &&
          options.provider !== 'direct' &&
          (options.provider === 'ollama' ? options.model?.trim() : options.apiKey?.trim()),
      )

    if (shouldAnalyze) {
      try {
        analysis = await analyzeScreen({
          sourceName: observation.title || options.surface,
          image: observation.image ?? '',
          question: options.question,
          controls: observation.controls,
          visibleText: observation.text,
          provider: options.provider ?? 'direct',
          model: options.model,
          apiKey: options.apiKey,
          signal: options.signal,
        })
      } catch (err) {
        if (isAbortError(err, options.signal) || options.runScreenAnalysis) {
          throw err
        }
        // Optional background vision enrichment should not fail a DOM-driven step
      }
    }

    const detectedErrors = this.detectErrors(observation, analysis)
    const signature = this.computeSignature(observation)
    const engine: HybridEngineKind = options.driver ? inferEngine(options.surface) : 'vision-only'

    return {
      observation,
      ...(analysis ? { analysis } : {}),
      signature,
      detectedErrors,
      engine,
    }
  }

  detectDrift(options: {
    previous?: Observation
    current: Observation
    expectedTarget?: string
    expectedTargetId?: string
    preferredRole?: 'input' | 'clickable'
  }): ScreenDriftReport {
    const previousSignature = options.previous ? this.computeSignature(options.previous) : ''
    const currentSignature = this.computeSignature(options.current)
    const previousErrors = new Set(
      (options.previous ? this.detectErrors(options.previous) : []).map((e) => e.toLowerCase()),
    )
    const currentErrors = this.detectErrors(options.current)
    const newErrors = currentErrors.filter((e) => !previousErrors.has(e.toLowerCase()))

    let missingTarget = false
    if (options.expectedTarget || options.expectedTargetId) {
      const match = findMatchingControl(options.current.controls, {
        targetId: options.expectedTargetId,
        targetLabel: options.expectedTarget,
        preferredRole: options.preferredRole,
        minSimilarity: 0.9,
      })
      missingTarget = !match
    }

    if (newErrors.length > 0) {
      return {
        drifted: true,
        reason: `Visible error banner detected: ${newErrors[0]}`,
        missingTarget,
        detectedErrors: currentErrors,
        previousSignature,
        currentSignature,
      }
    }

    if (missingTarget) {
      const labelDesc = options.expectedTarget ?? options.expectedTargetId ?? 'expected control'
      const titleChanged =
        options.previous &&
        normalizeLabel(options.previous.title) !== normalizeLabel(options.current.title)
      return {
        drifted: true,
        reason: titleChanged
          ? `Screen changed from "${options.previous!.title}" to "${options.current.title}" and target "${labelDesc}" is no longer visible.`
          : `Expected target "${labelDesc}" disappeared from "${options.current.title}".`,
        missingTarget: true,
        detectedErrors: currentErrors,
        previousSignature,
        currentSignature,
      }
    }

    if (options.previous && options.previous.controls.length > 0 && options.current.controls.length > 0) {
      const prevLabels = new Set(options.previous.controls.map((c) => normalizeLabel(c.label)))
      const overlap = options.current.controls.filter((c) =>
        prevLabels.has(normalizeLabel(c.label)),
      ).length
      const overlapRatio = overlap / Math.max(prevLabels.size, 1)
      const titleChanged =
        normalizeLabel(options.previous.title) !== normalizeLabel(options.current.title)
      if (titleChanged && overlapRatio < 0.35 && !options.expectedTarget && !options.expectedTargetId) {
        return {
          drifted: true,
          reason: `Unexpected UI transition from "${options.previous.title}" to "${options.current.title}".`,
          missingTarget: false,
          detectedErrors: currentErrors,
          previousSignature,
          currentSignature,
        }
      }
    }

    return {
      drifted: false,
      reason: 'Screen state matches expected target.',
      missingTarget: false,
      detectedErrors: currentErrors,
      previousSignature,
      currentSignature,
    }
  }
}

// ============================================================================
// 3. Planner Agent
// ============================================================================

type ParsedBrowserClause =
  | { actionKind: 'type'; text: string; targetLabel?: string }
  | { actionKind: 'click' | 'doubleClick' | 'highlight'; targetLabel: string }
  | { actionKind: 'scroll'; direction: 'up' | 'down' }

function splitGoalClauses(goal: string): string[] {
  const clauses: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null

  for (let i = 0; i < goal.length; i++) {
    const ch = goal[i]!
    if ((ch === '"' || ch === "'") && (!quote || quote === ch)) {
      quote = quote ? null : ch
      current += ch
      continue
    }
    if (!quote) {
      const remainder = goal.slice(i)
      const sepMatch = remainder.match(/^(?:\s*,\s*then\s+|\s+and\s+then\s+|\s+then\s+|\s+and\s+|;\s*)/i)
      if (sepMatch) {
        const trimmed = current.trim()
        if (trimmed) clauses.push(trimmed)
        current = ''
        i += sepMatch[0].length - 1
        continue
      }
    }
    current += ch
  }

  const tail = current.trim()
  if (tail) clauses.push(tail)
  return clauses
}

function stripQuotes(value: string): string {
  const trimmed = value.trim().replace(/[.!?]+$/, '').trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseBrowserClause(clause: string): ParsedBrowserClause | null {
  const cleaned = clause.trim().replace(/^(?:please|next|now)\s+/i, '').replace(/[.!?]+$/, '').trim()
  if (!cleaned) return null

  const scrollMatch = cleaned.match(/^scroll\s+(up|down)\b/i)
  if (scrollMatch) {
    return {
      actionKind: 'scroll',
      direction: scrollMatch[1]!.toLowerCase() as 'up' | 'down',
    }
  }

  const typeIntoMatch = cleaned.match(
    /^(?:type|enter|write|input|fill)\s+(.+?)\s+(?:in|into|inside)\s+(?:the\s+)?(.+?)(?:\s+(?:field|box|input|bar))?$/i,
  )
  if (typeIntoMatch && typeIntoMatch[1] && typeIntoMatch[2]) {
    return {
      actionKind: 'type',
      text: stripQuotes(typeIntoMatch[1]),
      targetLabel: stripQuotes(typeIntoMatch[2]),
    }
  }

  const searchForMatch = cleaned.match(/^(?:search(?:\s+for)?|look\s+up|find|query)\s+(.+)$/i)
  if (searchForMatch && searchForMatch[1]) {
    return {
      actionKind: 'type',
      text: stripQuotes(searchForMatch[1]),
    }
  }

  const doubleClickMatch = cleaned.match(
    /^(?:double[\s-]?click)\s+(?:on\s+)?(?:the\s+)?(.+?)(?:\s+(?:button|link|tab|control|item))?$/i,
  )
  if (doubleClickMatch && doubleClickMatch[1]) {
    return {
      actionKind: 'doubleClick',
      targetLabel: stripQuotes(doubleClickMatch[1]),
    }
  }

  const highlightMatch = cleaned.match(
    /^(?:highlight|show\s+me|focus)\s+(?:the\s+)?(.+?)(?:\s+(?:button|link|tab|control|item))?$/i,
  )
  if (highlightMatch && highlightMatch[1]) {
    return {
      actionKind: 'highlight',
      targetLabel: stripQuotes(highlightMatch[1]),
    }
  }

  const clickMatch = cleaned.match(
    /^(?:click|press|tap|select|open|hit)\s+(?:on\s+)?(?:the\s+)?(.+?)(?:\s+(?:button|link|tab|control|item))?$/i,
  )
  if (clickMatch && clickMatch[1]) {
    return {
      actionKind: 'click',
      targetLabel: stripQuotes(clickMatch[1]),
    }
  }

  return null
}

function buildGroundedBrowserSteps(
  goal: string,
  observation: Observation | undefined,
): PlanStep[] | null {
  const controls = observation?.controls ?? []
  const clauses = splitGoalClauses(goal)
  const parsedClauses: ParsedBrowserClause[] = []

  for (const clause of clauses) {
    const parsed = parseBrowserClause(clause)
    if (parsed) parsedClauses.push(parsed)
  }

  if (parsedClauses.length === 0) return null

  const stepDefs: Array<{
    title: string
    detail: string
    tool: PlanStep['tool']
    params?: Record<string, string | number | boolean>
    requiresApproval: boolean
  }> = []

  for (const clause of parsedClauses) {
    if (clause.actionKind === 'scroll') {
      stepDefs.push({
        title: `Scroll ${clause.direction}`,
        detail: `Scroll the page ${clause.direction}.`,
        tool: 'browser_action',
        params: { actionKind: 'scroll', direction: clause.direction },
        requiresApproval: true,
      })
      continue
    }

    if (clause.actionKind === 'type') {
      let matched = clause.targetLabel
        ? findMatchingControl(controls, {
            targetLabel: clause.targetLabel,
            preferredRole: 'input',
            minSimilarity: 0.55,
          })?.control
        : undefined

      if (!matched) {
        matched =
          controls.find(
            (c) =>
              isInputRole(c.role) &&
              /\b(?:search|query|find|filter|keyword)\b/i.test(c.label) &&
              !isSensitiveControlLabel(c.label),
          ) ?? controls.find((c) => isInputRole(c.role) && !isSensitiveControlLabel(c.label))
      }

      const resolvedLabel = matched?.label ?? clause.targetLabel ?? 'Search'
      stepDefs.push({
        title: `Type "${clause.text}" into ${resolvedLabel}`,
        detail: `Enter "${clause.text}" into "${resolvedLabel}".`,
        tool: 'browser_action',
        params: {
          actionKind: 'type',
          text: clause.text,
          targetLabel: resolvedLabel,
          ...(matched ? { targetId: matched.id } : {}),
        },
        requiresApproval: true,
      })
      continue
    }

    const matched = findMatchingControl(controls, {
      targetLabel: clause.targetLabel,
      preferredRole: 'clickable',
      minSimilarity: 0.65,
    })?.control

    const resolvedLabel = matched?.label ?? clause.targetLabel
    const verb =
      clause.actionKind === 'doubleClick'
        ? 'Double-click'
        : clause.actionKind === 'highlight'
          ? 'Highlight'
          : 'Click'

    stepDefs.push({
      title: `${verb} ${resolvedLabel}`,
      detail: `${verb} "${resolvedLabel}" on the active page.`,
      tool: 'browser_action',
      params: {
        actionKind: clause.actionKind,
        targetLabel: resolvedLabel,
        ...(matched ? { targetId: matched.id } : {}),
      },
      requiresApproval: clause.actionKind !== 'highlight',
    })
  }

  // If the user only said "Search for X" and there is a clear Search/Submit button, append clicking it
  if (
    parsedClauses.length === 1 &&
    parsedClauses[0]?.actionKind === 'type' &&
    /^search\b/i.test(goal.trim())
  ) {
    const searchBtn = controls.find(
      (c) =>
        isClickableRole(c.role) &&
        /\b(?:search|submit|go|find)\b/i.test(c.label) &&
        !isSensitiveControlLabel(c.label),
    )
    if (searchBtn) {
      stepDefs.push({
        title: `Click ${searchBtn.label}`,
        detail: `Submit the search using "${searchBtn.label}".`,
        tool: 'browser_action',
        params: {
          actionKind: 'click',
          targetLabel: searchBtn.label,
          targetId: searchBtn.id,
        },
        requiresApproval: true,
      })
    }
  }

  stepDefs.push({
    title: 'Verify final browser state',
    detail: `Confirm all browser actions completed cleanly for "${goal}".`,
    tool: 'verify',
    params: { goal },
    requiresApproval: false,
  })

  stepDefs.push({
    title: 'Summarize completed actions',
    detail: `Return verified results for "${goal}".`,
    tool: 'respond',
    params: { goal },
    requiresApproval: false,
  })

  return stepDefs.map((def, index) => ({
    id: `step_${index + 1}_${def.tool}`,
    index,
    title: def.title,
    detail: def.detail,
    tool: def.tool,
    ...(def.params ? { params: def.params } : {}),
    requiresApproval: def.requiresApproval,
    status: 'pending',
  }))
}

export class PlannerAgent {
  readonly role: AgentRole = 'planner'
  readonly name = 'Planner Agent'

  async plan(options: {
    goal: string
    surface: Surface
    observation?: Observation
    workflows?: WorkflowDefinition[]
    matchedWorkflow?: WorkflowDefinition
    memories?: string[]
    provider: 'direct' | 'gemini' | 'ollama'
    model?: string
    apiKey?: string
    signal: AbortSignal
  }): Promise<ExecutionPlan> {
    options.signal.throwIfAborted()

    const unsafeReason = detectUnsafeShellOrSystemGoal(options.goal)
    if (unsafeReason) {
      throw new SafetyPolicyError(
        `Safety policy blocked this request (${unsafeReason}): arbitrary shell commands, terminal access, and destructive system actions are not permitted.`,
      )
    }

    const effectiveWorkflows = options.matchedWorkflow
      ? [options.matchedWorkflow]
      : options.workflows

    const basePlan = await generateExecutionPlan({
      goal: options.goal,
      surface: options.surface,
      observation: options.observation,
      workflows: effectiveWorkflows,
      memories: options.memories,
      provider: options.provider,
      model: options.model,
      apiKey: options.apiKey,
      signal: options.signal,
    })

    // When using the direct planner on a browser surface, ground generic browser_action
    // or compound/targeted "type ... into ... and click ..." plans into concrete
    // control-targeted browser steps based on the live observation.
    const isGenericOrUntargetedBrowserPlan =
      options.provider === 'direct' &&
      basePlan.mode === 'browser' &&
      (basePlan.steps.some(
        (s) =>
          s.tool === 'browser_action' &&
          !s.params?.actionKind &&
          typeof s.params?.goal === 'string',
      ) ||
        (options.surface === 'browser' &&
          basePlan.steps.some(
            (s) => s.tool === 'type_text' && !s.params?.targetLabel && !s.params?.targetId,
          )))

    if (isGenericOrUntargetedBrowserPlan) {
      const groundedSteps = buildGroundedBrowserSteps(options.goal, options.observation)
      if (groundedSteps) {
        return {
          ...basePlan,
          requiresApproval: groundedSteps.some((s) => s.requiresApproval),
          steps: groundedSteps,
        }
      }
    }

    return basePlan
  }

  async replan(
    goal: string,
    previousPlan: ExecutionPlan,
    failedStep: PlanStep,
    latestObservation: Observation,
    history: string[],
    options?: {
      surface?: Surface
      provider?: 'direct' | 'gemini' | 'ollama'
      model?: string
      apiKey?: string
      memories?: string[]
      signal?: AbortSignal
    },
  ): Promise<ExecutionPlan> {
    options?.signal?.throwIfAborted()

    const unsafeReason = detectUnsafeShellOrSystemGoal(goal)
    if (unsafeReason) {
      throw new SafetyPolicyError(
        `Safety policy blocked replanning (${unsafeReason}): shell commands and destructive actions are not permitted.`,
      )
    }

    // Optional LLM-assisted replanning when a model provider is configured
    if (
      options?.provider &&
      options.provider !== 'direct' &&
      (options.provider === 'ollama' ? options.model?.trim() : options.apiKey?.trim())
    ) {
      try {
        const adaptedGoal = `${goal} (Previous step "${failedStep.title}" failed on updated screen "${latestObservation.title}". Completed so far: ${history.slice(-4).join('; ') || 'none'}. Adapt remaining steps to the current visible controls.)`
        return await generateExecutionPlan({
          goal: adaptedGoal,
          surface: options.surface ?? (previousPlan.mode === 'browser' ? 'browser' : 'mac'),
          observation: latestObservation,
          memories: options.memories,
          provider: options.provider,
          model: options.model,
          apiKey: options.apiKey,
          signal: options.signal,
        })
      } catch (err) {
        if (options.signal && isAbortError(err, options.signal)) throw err
        // Fall through to deterministic adaptation
      }
    }

    const failedIdx = previousPlan.steps.findIndex(
      (s) => s.id === failedStep.id || s.index === failedStep.index,
    )
    const remaining =
      failedIdx >= 0 ? previousPlan.steps.slice(failedIdx) : [failedStep]

    const safeControls = latestObservation.controls.filter(
      (c) => !isSensitiveControlLabel(c.label),
    )

    const historyLower = history.join('\n').toLowerCase()
    const goalTokens = new Set(tokenize(`${goal} ${failedStep.title} ${failedStep.detail}`))

    const adaptTargetForStep = (step: PlanStep): PlanStep => {
      const isTargetedAction =
        step.tool === 'browser_action' ||
        step.tool === 'click' ||
        step.tool === 'type_text'

      if (!isTargetedAction) {
        return { ...step, status: 'pending', error: undefined }
      }

      const rawActionKind = String(
        step.params?.actionKind ??
          (step.tool === 'type_text' ? 'type' : step.tool === 'click' ? 'click' : 'click'),
      )

      if (rawActionKind === 'scroll') {
        return { ...step, status: 'pending', error: undefined }
      }

      const oldTargetLabel =
        typeof step.params?.targetLabel === 'string' ? step.params.targetLabel : ''
      const wantsInput = rawActionKind === 'type' || step.tool === 'type_text'
      const wantsNegative = tokenize(oldTargetLabel || goal).some((t) =>
        NEGATIVE_ACTION_VERBS.has(t),
      )

      const candidates = safeControls.filter((c) =>
        wantsInput ? isInputRole(c.role) : isClickableRole(c.role) || !isInputRole(c.role),
      )

      const pool = candidates.length > 0 ? candidates : safeControls
      if (pool.length === 0) {
        throw new TargetDriftError(
          `Cannot replan "${step.title}": no safe actionable controls are visible on "${latestObservation.title}".`,
        )
      }

      const oldTokens = tokenize(oldTargetLabel)
      const oldWasPositive = oldTokens.some((t) => POSITIVE_ACTION_VERBS.has(t))

      let best: { control: Control; score: number } | null = null
      for (const control of pool) {
        const labelTokens = tokenize(control.label)
        let score = oldTargetLabel ? computeLabelSimilarity(oldTargetLabel, control.label) * 3 : 0

        // Token overlap with goal / step description
        for (const token of labelTokens) {
          if (goalTokens.has(token)) score += 0.9
        }

        // Semantic action-verb affinity (e.g. "Submit" -> "Confirm & Apply" or "Proceed")
        const isPositiveCandidate = labelTokens.some((t) => POSITIVE_ACTION_VERBS.has(t))
        const isNegativeCandidate = labelTokens.some((t) => NEGATIVE_ACTION_VERBS.has(t))
        if (!wantsInput) {
          if (isPositiveCandidate) score += oldWasPositive ? 1.4 : 0.9
          if (isNegativeCandidate && !wantsNegative) score -= 2.0
        }

        // Role affinity
        if (wantsInput && isInputRole(control.role)) score += 1.2
        if (!wantsInput && isClickableRole(control.role)) score += 0.8

        // Slight penalty if this exact control was already acted upon in history
        if (historyLower.includes(control.label.toLowerCase())) {
          score -= 0.7
        }

        if (!best || score > best.score) {
          best = { control, score }
        }
      }

      if (!best || best.score <= -0.5) {
        throw new TargetDriftError(
          `Cannot replan "${step.title}": no suitable replacement control found on "${latestObservation.title}".`,
        )
      }

      const chosen = best.control
      const verb =
        wantsInput
          ? 'Type into'
          : rawActionKind === 'doubleClick'
            ? 'Double-click'
            : rawActionKind === 'highlight'
              ? 'Highlight'
              : 'Click'

      return {
        ...step,
        title: wantsInput
          ? `Type "${String(step.params?.text ?? '')}" into ${chosen.label}`
          : `${verb} ${chosen.label}`,
        detail: `Adapted to updated screen "${latestObservation.title}": ${verb.toLowerCase()} "${chosen.label}".`,
        params: {
          ...(step.params ?? {}),
          targetLabel: chosen.label,
          targetId: chosen.id,
        },
        status: 'pending',
        error: undefined,
      }
    }

    const adaptedSteps: PlanStep[] = remaining.map((step, idx) => {
      const adapted = idx === 0 ? adaptTargetForStep(step) : { ...step, status: 'pending' as const, error: undefined }
      return {
        ...adapted,
        id: `replan_step_${idx + 1}_${adapted.tool}`,
        index: idx,
      }
    })

    return {
      ...previousPlan,
      id: createId('replan'),
      summary: `Adapted plan to updated screen "${latestObservation.title}" after "${failedStep.title}" changed.`,
      requiresApproval: adaptedSteps.some((s) => s.requiresApproval),
      steps: adaptedSteps,
      createdAt: Date.now(),
    }
  }
}

// ============================================================================
// 4. Browser Agent
// ============================================================================

export type BrowserActionResult = {
  action: Action
  result: string
  matchedControl?: Control
  engine: HybridEngineKind
}

export class BrowserAgent {
  readonly role: AgentRole = 'browser'
  readonly name = 'Browser Agent'

  resolveAction(
    step: PlanStep,
    observation: Observation,
    goal: string,
  ): { action: Action; matchedControl?: Control } {
    const rawKind = String(
      step.params?.actionKind ??
        (step.tool === 'scroll'
          ? 'scroll'
          : step.tool === 'type_text'
            ? 'type'
            : step.tool === 'click'
              ? 'click'
              : ''),
    ).trim()

    let actionKind: 'click' | 'doubleClick' | 'type' | 'scroll' | 'highlight'
    if (
      rawKind === 'click' ||
      rawKind === 'doubleClick' ||
      rawKind === 'type' ||
      rawKind === 'scroll' ||
      rawKind === 'highlight'
    ) {
      actionKind = rawKind
    } else {
      const parsed = parseBrowserClause(step.title) ?? parseBrowserClause(goal)
      if (parsed) {
        actionKind = parsed.actionKind
      } else {
        actionKind = 'click'
      }
    }

    if (actionKind === 'scroll') {
      const direction = step.params?.direction === 'up' ? 'up' : 'down'
      return { action: { kind: 'scroll', direction } }
    }

    const targetLabel =
      typeof step.params?.targetLabel === 'string' ? step.params.targetLabel : undefined
    const targetId = typeof step.params?.targetId === 'string' ? step.params.targetId : undefined
    const selector = typeof step.params?.selector === 'string' ? step.params.selector : undefined

    if (isSensitiveControlLabel(targetLabel) || isSensitiveControlLabel(selector)) {
      throw new SafetyPolicyError(
        `Sensitive control blocked: "${targetLabel ?? selector}".`,
      )
    }

    const preferredRole: 'input' | 'clickable' = actionKind === 'type' ? 'input' : 'clickable'
    const matched = findMatchingControl(observation.controls, {
      targetId,
      targetLabel,
      selector,
      preferredRole,
      minSimilarity: 0.9,
    })

    if (!matched) {
      const available = observation.controls.map((c) => c.label).join(', ') || 'none'
      throw new TargetDriftError(
        `Target "${targetLabel ?? targetId ?? step.title}" is not visible on "${observation.title}". Visible controls: ${available}.`,
      )
    }

    if (isSensitiveControlLabel(matched.control.label)) {
      throw new SafetyPolicyError(`Sensitive control blocked: "${matched.control.label}".`)
    }

    if (actionKind === 'type') {
      const text = typeof step.params?.text === 'string' ? step.params.text : ''
      if (!text) {
        throw new Error(`Browser type step "${step.title}" is missing text to enter.`)
      }
      const unsafe = detectUnsafeShellOrSystemGoal(text)
      if (unsafe) {
        throw new SafetyPolicyError(`Blocked unsafe input (${unsafe}).`)
      }
      return {
        action: { kind: 'type', target: matched.control.id, text },
        matchedControl: matched.control,
      }
    }

    return {
      action: { kind: actionKind, target: matched.control.id },
      matchedControl: matched.control,
    }
  }

  async execute(options: {
    step: PlanStep
    driver: Driver
    observation: Observation
    goal: string
    signal: AbortSignal
  }): Promise<BrowserActionResult> {
    options.signal.throwIfAborted()

    const { action, matchedControl } = this.resolveAction(
      options.step,
      options.observation,
      options.goal,
    )

    try {
      const result = await options.driver.act(action, options.signal)
      options.signal.throwIfAborted()
      return {
        action,
        result,
        matchedControl,
        engine: 'playwright',
      }
    } catch (err) {
      if (isAbortError(err, options.signal)) throw err
      if (err instanceof SafetyPolicyError || err instanceof TargetDriftError) throw err

      const message = err instanceof Error ? err.message : String(err)
      if (TRANSIENT_ERROR_PATTERN.test(message)) {
        throw new TransientActionError(message)
      }
      if (/\b(?:target\s+(?:is\s+)?missing|not\s+found|disappeared|ambiguous)\b/i.test(message)) {
        throw new TargetDriftError(message)
      }
      throw err
    }
  }
}

// ============================================================================
// 5. Desktop Agent
// ============================================================================

export type DesktopActionResult = {
  result: string
  engine: HybridEngineKind
}

export class DesktopAgent {
  readonly role: AgentRole = 'desktop'
  readonly name = 'Desktop Agent'

  assertSafeStep(step: PlanStep): void {
    const textsToCheck: string[] = [step.title, step.detail]
    if (step.params) {
      for (const value of Object.values(step.params)) {
        if (typeof value === 'string') textsToCheck.push(value)
      }
    }

    for (const value of textsToCheck) {
      const unsafe = detectUnsafeShellOrSystemGoal(value)
      if (unsafe) {
        throw new SafetyPolicyError(
          `Desktop Agent blocked unsafe step (${unsafe}): shell commands are never permitted.`,
        )
      }
    }

    if (step.tool === 'open_app' || typeof step.params?.app === 'string') {
      const app = step.params?.app
      if (typeof app !== 'string' || !(APPROVED_APPS as readonly string[]).includes(app)) {
        throw new SafetyPolicyError(
          `Desktop Agent blocked unapproved application "${String(app ?? '')}". Approved apps: ${APPROVED_APPS.join(', ')}.`,
        )
      }
    }

    if (
      typeof step.params?.targetLabel === 'string' &&
      isSensitiveControlLabel(step.params.targetLabel)
    ) {
      throw new SafetyPolicyError(
        `Desktop Agent blocked sensitive target "${step.params.targetLabel}".`,
      )
    }
  }

  async execute(options: {
    step: PlanStep
    surface: Surface
    driver?: Driver
    observation?: Observation
    executeAppAction?: (step: PlanStep, signal: AbortSignal) => Promise<string>
    signal: AbortSignal
  }): Promise<DesktopActionResult> {
    options.signal.throwIfAborted()
    this.assertSafeStep(options.step)

    const { step, surface, driver, observation, executeAppAction, signal } = options

    if (step.tool === 'open_app') {
      if (!executeAppAction) {
        throw new Error(
          `Cannot open approved app "${String(step.params?.app ?? '')}" because no desktop app executor is connected.`,
        )
      }
      const result = await executeAppAction(step, signal)
      signal.throwIfAborted()
      return { result, engine: 'python-desktop' }
    }

    if (step.tool === 'folder_organize') {
      if (driver && surface === 'folder') {
        const result = await driver.act({ kind: 'organize' }, signal)
        signal.throwIfAborted()
        return { result, engine: 'folder' }
      }
      if (executeAppAction) {
        const result = await executeAppAction(step, signal)
        signal.throwIfAborted()
        return { result, engine: 'folder' }
      }
      throw new Error('Folder organize requires an active folder driver or desktop executor.')
    }

    if (step.tool === 'scroll') {
      const direction = step.params?.direction === 'up' ? 'up' : 'down'
      if (driver) {
        const result = await driver.act({ kind: 'scroll', direction }, signal)
        signal.throwIfAborted()
        return { result, engine: inferEngine(surface) }
      }
      if (executeAppAction) {
        const result = await executeAppAction(step, signal)
        signal.throwIfAborted()
        return { result, engine: 'python-desktop' }
      }
      throw new Error('Desktop scroll requires an active driver or desktop executor.')
    }

    if (step.tool === 'type_text') {
      const text = typeof step.params?.text === 'string' ? step.params.text : ''
      if (!text) {
        throw new Error(`Desktop type_text step "${step.title}" is missing text.`)
      }

      if (executeAppAction && (!driver || typeof step.params?.app === 'string')) {
        const result = await executeAppAction(step, signal)
        signal.throwIfAborted()
        return { result, engine: 'python-desktop' }
      }

      if (driver && observation) {
        const targetLabel =
          typeof step.params?.targetLabel === 'string' ? step.params.targetLabel : undefined
        const targetId =
          typeof step.params?.targetId === 'string' ? step.params.targetId : undefined
        const matched =
          findMatchingControl(observation.controls, {
            targetId,
            targetLabel,
            preferredRole: 'input',
          })?.control ??
          observation.controls.find(
            (c) => isInputRole(c.role) && !isSensitiveControlLabel(c.label),
          )
        if (!matched) {
          throw new TargetDriftError(
            `No writable input control found on "${observation.title}" for "${step.title}".`,
          )
        }
        if (isSensitiveControlLabel(matched.label)) {
          throw new SafetyPolicyError(`Sensitive control blocked: "${matched.label}".`)
        }
        const result = await driver.act({ kind: 'type', target: matched.id, text }, signal)
        signal.throwIfAborted()
        return { result, engine: inferEngine(surface) }
      }

      if (executeAppAction) {
        const result = await executeAppAction(step, signal)
        signal.throwIfAborted()
        return { result, engine: 'python-desktop' }
      }

      throw new Error('Desktop type_text requires an active driver or desktop executor.')
    }

    if (step.tool === 'click') {
      if (driver && observation) {
        const targetLabel =
          typeof step.params?.targetLabel === 'string' ? step.params.targetLabel : undefined
        const targetId =
          typeof step.params?.targetId === 'string' ? step.params.targetId : undefined
        const matched = findMatchingControl(observation.controls, {
          targetId,
          targetLabel,
          preferredRole: 'clickable',
        })
        if (!matched) {
          throw new TargetDriftError(
            `Desktop target "${targetLabel ?? targetId ?? step.title}" not found on "${observation.title}".`,
          )
        }
        if (isSensitiveControlLabel(matched.control.label)) {
          throw new SafetyPolicyError(`Sensitive control blocked: "${matched.control.label}".`)
        }
        try {
          const result = await driver.act({ kind: 'click', target: matched.control.id }, signal)
          signal.throwIfAborted()
          return { result, engine: inferEngine(surface) }
        } catch (err) {
          if (isAbortError(err, signal)) throw err
          const msg = err instanceof Error ? err.message : String(err)
          if (TRANSIENT_ERROR_PATTERN.test(msg)) throw new TransientActionError(msg)
          throw err
        }
      }
      if (executeAppAction) {
        const result = await executeAppAction(step, signal)
        signal.throwIfAborted()
        return { result, engine: 'python-desktop' }
      }
      throw new Error('Desktop click requires an active driver or desktop executor.')
    }

    if (step.tool === 'press_shortcut' && executeAppAction) {
      const result = await executeAppAction(step, signal)
      signal.throwIfAborted()
      return { result, engine: 'python-desktop' }
    }

    throw new Error(`Desktop Agent does not support tool "${step.tool}".`)
  }
}

// ============================================================================
// 6. Verification Agent
// ============================================================================

export type VerificationResult = {
  verified: boolean
  reason: string
  shouldRetry: boolean
  shouldReplan: boolean
  detectedErrors?: string[]
}

export class VerificationAgent {
  readonly role: AgentRole = 'verification'
  readonly name = 'Verification Agent'
  private readonly visionHelper = new VisionAgent()

  verifyAction(options: {
    step: PlanStep
    beforeObs?: Observation
    afterObs?: Observation
    actionResult?: string
    error?: unknown
    expectedText?: string
  }): VerificationResult {
    const { step, beforeObs, afterObs, actionResult, error } = options

    // 1. Evaluate execution or pre-flight errors
    if (error !== undefined) {
      const msg = error instanceof Error ? error.message : String(error)
      if (error instanceof SafetyPolicyError) {
        return {
          verified: false,
          reason: msg,
          shouldRetry: false,
          shouldReplan: false,
        }
      }
      if (error instanceof TransientActionError || TRANSIENT_ERROR_PATTERN.test(msg)) {
        return {
          verified: false,
          reason: msg,
          shouldRetry: true,
          shouldReplan: false,
        }
      }
      if (
        error instanceof TargetDriftError ||
        /\b(?:target.*missing|not\s+found|disappeared|drifted|not\s+visible)\b/i.test(msg)
      ) {
        return {
          verified: false,
          reason: msg,
          shouldRetry: false,
          shouldReplan: true,
        }
      }
      return {
        verified: false,
        reason: msg,
        shouldRetry: false,
        shouldReplan: false,
      }
    }

    // 2. Check for newly visible error banners on screen
    if (afterObs) {
      const beforeErrors = new Set(
        (beforeObs ? this.visionHelper.detectErrors(beforeObs) : []).map((e) => e.toLowerCase()),
      )
      const afterErrors = this.visionHelper.detectErrors(afterObs)
      const newErrors = afterErrors.filter((e) => !beforeErrors.has(e.toLowerCase()))
      if (newErrors.length > 0) {
        return {
          verified: false,
          reason: `Visible error banner detected after "${step.title}": ${newErrors[0]}`,
          shouldRetry: false,
          shouldReplan: true,
          detectedErrors: newErrors,
        }
      }
    }

    const resultTrimmed = (actionResult ?? '').trim()
    const resultIndicatesFailure =
      /\b(?:failed|error|no\s+change|nothing\s+happened|not\s+found|unable\s+to|rejected|blocked|did\s+not\s+change)\b/i.test(
        resultTrimmed,
      )
    if (resultIndicatesFailure) {
      return {
        verified: false,
        reason: `Action reported failure: ${resultTrimmed}`,
        shouldRetry: true,
        shouldReplan: false,
      }
    }

    // 3. Check explicit expected text when specified
    const explicitExpected =
      options.expectedText ??
      (typeof step.params?.expected === 'string' ? step.params.expected : undefined)

    if (explicitExpected && explicitExpected.trim().length > 0) {
      const expected = explicitExpected.trim()
      const haystack = [
        afterObs?.title ?? '',
        afterObs?.text ?? '',
        ...(afterObs?.controls.map((c) => c.label) ?? []),
        resultTrimmed,
      ]
        .join('\n')
        .toLowerCase()

      if (haystack.includes(expected.toLowerCase())) {
        return {
          verified: true,
          reason: `Verified expected outcome "${expected}".`,
          shouldRetry: false,
          shouldReplan: false,
        }
      }

      const titleChanged =
        Boolean(beforeObs && afterObs) &&
        normalizeLabel(beforeObs!.title) !== normalizeLabel(afterObs!.title)

      return {
        verified: false,
        reason: `Expected "${expected}" did not appear after "${step.title}".`,
        shouldRetry: !titleChanged,
        shouldReplan: titleChanged,
      }
    }

    // 4. Compare beforeObs vs afterObs for real DOM/text/state change
    const obsChanged =
      Boolean(beforeObs && afterObs) &&
      (beforeObs!.title !== afterObs!.title ||
        (beforeObs!.url ?? '') !== (afterObs!.url ?? '') ||
        beforeObs!.text !== afterObs!.text ||
        this.visionHelper.computeSignature(beforeObs!) !==
          this.visionHelper.computeSignature(afterObs!))

    if (obsChanged) {
      return {
        verified: true,
        reason: resultTrimmed
          ? `Verified state change: ${resultTrimmed}`
          : `Verified screen updated to "${afterObs!.title}".`,
        shouldRetry: false,
        shouldReplan: false,
      }
    }

    // 5. Check positive confirmation string when no DOM diff is available or action is non-structural
    const positiveConfirmation =
      resultTrimmed.length > 0 &&
      /\b(?:clicked|double[- ]?clicked|typed|entered|scrolled|highlighted|opened|launched|moved|organized|selected|submitted|completed|replayed|confirmed|verified|saved|updated)\b/i.test(
        resultTrimmed,
      )

    if (positiveConfirmation) {
      return {
        verified: true,
        reason: `Verified via action confirmation: ${resultTrimmed}`,
        shouldRetry: false,
        shouldReplan: false,
      }
    }

    // If this is an explicit verify step on an already-observed healthy state after prior progress
    if (step.tool === 'verify' && afterObs && resultTrimmed.length > 0) {
      return {
        verified: true,
        reason: `Verified current state on "${afterObs.title}" (${resultTrimmed}).`,
        shouldRetry: false,
        shouldReplan: false,
      }
    }

    return {
      verified: false,
      reason: `Post-action state did not change and no confirmation was received for "${step.title}".`,
      shouldRetry: true,
      shouldReplan: false,
    }
  }
}

// ============================================================================
// Multi-Agent Orchestrator Loop
// ============================================================================

export type MultiAgentTaskOptions = {
  goal: string
  surface: Surface
  driver?: Driver
  provider: 'direct' | 'gemini' | 'ollama' | Provider
  providerKind?: 'direct' | 'gemini' | 'ollama'
  model?: string
  apiKey?: string
  memories?: ReadonlyArray<MemoryItem | string>
  workflows?: WorkflowDefinition[]
  images?: boolean
  maxSteps?: number
  maxRetries?: number
  maxReplans?: number
  executeAppAction?: (step: PlanStep, signal: AbortSignal) => Promise<string>
  gate: {
    emit: (evt: OrchestratorEvent) => void
    approve: (message: string, detail: string) => Promise<void>
    wait: () => Promise<void>
  }
  signal: AbortSignal
}

export async function runMultiAgentTask(
  options: MultiAgentTaskOptions,
): Promise<OrchestratorResult> {
  const {
    goal,
    surface,
    driver,
    model,
    apiKey,
    memories,
    workflows,
    images = false,
    executeAppAction,
    gate,
    signal,
  } = options

  const provider: 'direct' | 'gemini' | 'ollama' =
    typeof options.provider === 'string'
      ? options.provider
      : (options.providerKind ?? 'direct')

  const runId = createId('orch')
  const maxSteps = Math.max(1, Math.floor(options.maxSteps ?? 12))
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 2))
  const maxReplans = Math.max(0, Math.floor(options.maxReplans ?? 2))

  const memoryAgent = new MemoryAgent()
  const visionAgent = new VisionAgent()
  const plannerAgent = new PlannerAgent()
  const browserAgent = new BrowserAgent()
  const desktopAgent = new DesktopAgent()
  const verificationAgent = new VerificationAgent()

  const agentsUsed = new Set<AgentRole>()
  let stepsExecuted = 0
  let retriesUsed = 0
  let replansUsed = 0
  let latestObservation: Observation | undefined
  let previousObservation: Observation | undefined
  let planBaselineObservation: Observation | undefined
  let lastActionResult = ''
  let mutatingStepsExecuted = 0
  let verifiedChecks = 0
  let finalSummary = ''

  const emit = (
    agent: AgentRole,
    phase: OrchestratorEvent['phase'],
    message: string,
    extra?: {
      detail?: string
      attempt?: number
      maxAttempts?: number
      engine?: HybridEngineKind
    },
  ) => {
    agentsUsed.add(agent)
    gate.emit({
      runId,
      agent,
      phase,
      message,
      ...(extra?.detail !== undefined ? { detail: extra.detail } : {}),
      ...(extra?.attempt !== undefined ? { attempt: extra.attempt } : {}),
      ...(extra?.maxAttempts !== undefined ? { maxAttempts: extra.maxAttempts } : {}),
      ...(extra?.engine !== undefined ? { engine: extra.engine } : {}),
      timestamp: Date.now(),
    })
  }

  const makeResult = (
    status: OrchestratorResult['status'],
    verified: boolean,
    summary: string,
  ): OrchestratorResult => ({
    runId,
    goal,
    status,
    stepsExecuted,
    retriesUsed,
    replansUsed,
    verified,
    summary,
    agentsUsed: Array.from(agentsUsed),
    ...(latestObservation ? { finalObservation: latestObservation } : {}),
  })

  const checkpoint = async () => {
    signal.throwIfAborted()
    await gate.wait()
    signal.throwIfAborted()
  }

  // 0. Pre-flight cancellation & safety checks (BEFORE touching any driver)
  if (signal.aborted) {
    emit('planner', 'cancelled', 'Task cancelled before starting.')
    return makeResult('cancelled', false, 'Task cancelled.')
  }

  const trimmedGoal = goal.trim()
  if (!trimmedGoal) {
    const msg = 'Please enter a goal before running the orchestrator.'
    emit('planner', 'failed', msg)
    return makeResult('failed', false, msg)
  }

  const unsafeReason = detectUnsafeShellOrSystemGoal(trimmedGoal)
  if (unsafeReason) {
    const msg = `Safety policy blocked this request (${unsafeReason}): arbitrary shell commands, terminal access, and destructive system actions are not permitted.`
    emit('planner', 'failed', msg)
    return makeResult('failed', false, msg)
  }

  try {
    // 1. Memory Agent: pull relevant approved memories & check reusable workflows
    await checkpoint()
    emit('memory', 'starting', 'Retrieving approved memories and checking saved workflows')
    const recall = memoryAgent.recall({
      goal: trimmedGoal,
      memories,
      workflows,
    })
    emit(
      'memory',
      'working',
      recall.matchedWorkflow
        ? `Matched reusable workflow "${recall.matchedWorkflow.name}" (${recall.relevantMemories.length} relevant memories)`
        : `Retrieved ${recall.relevantMemories.length} relevant approved memor${recall.relevantMemories.length === 1 ? 'y' : 'ies'}`,
      {
        detail: recall.memorySnippets.join(' | ') || undefined,
      },
    )

    // 2. Vision Agent: observe initial screen state
    await checkpoint()
    emit('vision', 'starting', `Observing initial ${surface} state`)
    const initialVision = await visionAgent.observe({
      driver,
      surface,
      images,
      question: trimmedGoal,
      provider,
      model,
      apiKey,
      signal,
    })
    latestObservation = initialVision.observation
    previousObservation = initialVision.observation
    planBaselineObservation = initialVision.observation
    emit(
      'vision',
      'working',
      initialVision.detectedErrors.length > 0
        ? `Observed "${latestObservation.title}" with ${initialVision.detectedErrors.length} visible error banner(s)`
        : `Observed "${latestObservation.title}" (${latestObservation.controls.length} controls)`,
      {
        detail: initialVision.detectedErrors.join('; ') || undefined,
        engine: initialVision.engine,
      },
    )

    // 3. Planner Agent: generate structured execution plan
    await checkpoint()
    emit('planner', 'starting', 'Building structured multi-agent execution plan')
    let plan = await plannerAgent.plan({
      goal: trimmedGoal,
      surface,
      observation: latestObservation,
      workflows,
      matchedWorkflow: recall.matchedWorkflow,
      memories: recall.memorySnippets,
      provider,
      model,
      apiKey,
      signal,
    })
    emit('planner', 'working', plan.summary, {
      detail: `${plan.steps.length} planned step(s) in ${plan.mode} mode`,
    })

    // 4. Multi-Agent Step Execution Loop
    const history: string[] = []
    let stepIndex = 0

    while (stepIndex < plan.steps.length) {
      await checkpoint()

      if (stepsExecuted >= maxSteps) {
        const limitMsg = `Reached the ${maxSteps}-step execution limit before finishing.`
        emit('planner', 'failed', limitMsg)
        return makeResult('failed', false, limitMsg)
      }

      const step = plan.steps[stepIndex]!

      // 4a. Screen capture step
      if (step.tool === 'screen_capture') {
        emit('vision', 'working', step.title, { detail: step.detail })
        if (driver) {
          const observed = await visionAgent.observe({
            driver,
            surface,
            images,
            provider,
            model,
            apiKey,
            signal,
          })
          previousObservation = latestObservation
          latestObservation = observed.observation
        }
        stepsExecuted++
        stepIndex++
        continue
      }

      // 4b. Screen analysis step
      if (step.tool === 'screen_analyze') {
        emit('vision', 'working', step.title, { detail: step.detail })
        const analyzed = await visionAgent.observe({
          driver,
          surface,
          images,
          question: typeof step.params?.question === 'string' ? step.params.question : trimmedGoal,
          provider,
          model,
          apiKey,
          runScreenAnalysis: true,
          signal,
        })
        latestObservation = analyzed.observation
        const analysisText = analyzed.analysis?.answer || analyzed.analysis?.summary || latestObservation.text
        finalSummary = analysisText
        verifiedChecks++
        emit('vision', 'verified', analyzed.analysis?.summary || 'Completed screen analysis', {
          detail: analyzed.detectedErrors.join('; ') || analysisText,
          engine: analyzed.engine,
        })
        stepsExecuted++
        stepIndex++
        continue
      }

      // 4c. Explicit verification step
      if (step.tool === 'verify') {
        emit('verification', 'working', step.title, { detail: step.detail })
        const beforeVerifyObs = previousObservation
        if (driver) {
          const observed = await visionAgent.observe({
            driver,
            surface,
            images,
            provider,
            model,
            apiKey,
            signal,
          })
          latestObservation = observed.observation
        }
        const check = verificationAgent.verifyAction({
          step,
          beforeObs: beforeVerifyObs,
          afterObs: latestObservation,
          actionResult: lastActionResult,
          expectedText:
            typeof step.params?.expected === 'string' ? step.params.expected : undefined,
        })
        if (!check.verified) {
          emit('verification', 'failed', check.reason)
          return makeResult('failed', false, check.reason)
        }
        verifiedChecks++
        emit('verification', 'verified', check.reason)
        stepsExecuted++
        stepIndex++
        continue
      }

      // 4d. Respond / summarize step
      if (step.tool === 'respond') {
        const responseText =
          typeof step.params?.text === 'string' && step.params.text.trim()
            ? step.params.text.trim()
            : finalSummary || lastActionResult || plan.summary
        finalSummary = responseText
        emit('planner', 'working', responseText)
        stepsExecuted++
        stepIndex++
        continue
      }

      // 4e. Workflow replay step
      if (step.tool === 'workflow_replay') {
        const wfId = typeof step.params?.workflowId === 'string' ? step.params.workflowId : plan.matchedWorkflowId
        const matchedWf =
          (recall.matchedWorkflow && (!wfId || recall.matchedWorkflow.id === wfId)
            ? recall.matchedWorkflow
            : undefined) ?? workflows?.find((w) => w.id === wfId)

        if (!matchedWf || !driver) {
          const msg = `Cannot replay workflow "${wfId ?? 'unknown'}": workflow definition or driver is unavailable.`
          emit('planner', 'failed', msg)
          return makeResult('failed', false, msg)
        }

        if (step.requiresApproval) {
          emit('planner', 'approval', step.title, { detail: step.detail })
          await gate.approve(step.title, step.detail)
          await checkpoint()
        }

        const beforeObs = latestObservation
        const replayAgent: AgentRole = matchedWf.surface === 'browser' ? 'browser' : 'desktop'
        emit(replayAgent, 'working', `Replaying workflow "${matchedWf.name}"`, {
          engine: inferEngine(matchedWf.surface),
        })

        const replayResult = await replayWorkflow({
          workflow: matchedWf,
          variables: plan.extractedVariables ?? recall.extractedVariables ?? {},
          driver,
          images,
          gate: {
            emit: (evt) => {
              const phase: OrchestratorEvent['phase'] =
                evt.status === 'approval'
                  ? 'approval'
                  : evt.status === 'verified' || evt.status === 'recovered'
                    ? 'verified'
                    : evt.status === 'failed'
                      ? 'failed'
                      : evt.status === 'stopped'
                        ? 'cancelled'
                        : 'working'
              emit(replayAgent, phase, evt.message, {
                detail: evt.detail,
                engine: inferEngine(matchedWf.surface),
              })
            },
            approve: (msg, detail) => gate.approve(msg, detail),
            wait: () => gate.wait(),
          },
          signal,
        })

        latestObservation = replayResult.finalObservation
        lastActionResult = `Replayed workflow "${matchedWf.name}" (${replayResult.completedSteps} step(s))`
        const verification = verificationAgent.verifyAction({
          step,
          beforeObs,
          afterObs: latestObservation,
          actionResult: lastActionResult,
        })
        if (!verification.verified) {
          emit('verification', 'failed', verification.reason)
          return makeResult('failed', false, verification.reason)
        }
        mutatingStepsExecuted++
        verifiedChecks++
        previousObservation = latestObservation
        history.push(`${step.title}: ${lastActionResult}`)
        emit('verification', 'verified', verification.reason)
        stepsExecuted++
        stepIndex++
        continue
      }

      // 4f. Mutating Action Steps -> Route to BrowserAgent or DesktopAgent
      const useBrowserAgent =
        step.tool === 'browser_action' ||
        (surface === 'browser' &&
          Boolean(driver) &&
          (step.tool === 'click' || step.tool === 'scroll' || step.tool === 'type_text'))

      const actingAgent: AgentRole = useBrowserAgent ? 'browser' : 'desktop'

      // Pre-action drift detection when screen may have changed since planning
      if (driver && latestObservation && history.length > 0) {
        const expectedTarget =
          typeof step.params?.targetLabel === 'string' ? step.params.targetLabel : undefined
        const expectedTargetId =
          typeof step.params?.targetId === 'string' ? step.params.targetId : undefined
        const rawActionKind = String(
          step.params?.actionKind ?? (step.tool === 'type_text' ? 'type' : 'click'),
        )
        const preferredRole: 'input' | 'clickable' | undefined =
          rawActionKind === 'scroll'
            ? undefined
            : rawActionKind === 'type'
              ? 'input'
              : 'clickable'

        const drift = visionAgent.detectDrift({
          previous: planBaselineObservation ?? previousObservation,
          current: latestObservation,
          expectedTarget,
          expectedTargetId,
          preferredRole,
        })

        if (drift.drifted && (drift.missingTarget || drift.detectedErrors.length > 0)) {
          const driftCheck = verificationAgent.verifyAction({
            step,
            beforeObs: planBaselineObservation ?? previousObservation,
            afterObs: latestObservation,
            error: new TargetDriftError(drift.reason),
          })

          if (driftCheck.shouldReplan && replansUsed < maxReplans) {
            replansUsed++
            emit('planner', 'replanning', `Dynamic replanning: ${drift.reason}`, {
              detail: drift.reason,
              attempt: replansUsed,
              maxAttempts: maxReplans,
            })
            plan = await plannerAgent.replan(
              trimmedGoal,
              plan,
              step,
              latestObservation,
              history,
              {
                surface,
                provider,
                model,
                apiKey,
                memories: recall.memorySnippets,
                signal,
              },
            )
            planBaselineObservation = latestObservation
            stepIndex = 0
            continue
          }

          emit('verification', 'failed', driftCheck.reason)
          return makeResult('failed', false, driftCheck.reason)
        }
      }

      // Enforce approval gate before any step marked requiresApproval
      if (step.requiresApproval) {
        emit(actingAgent, 'approval', step.title, {
          detail: step.detail,
          engine: inferEngine(surface, !driver && Boolean(executeAppAction)),
        })
        await gate.approve(step.title, step.detail)
        await checkpoint()
      }

      // Execute step with controlled retries & dynamic replanning
      let stepFinished = false
      let replanned = false

      while (!stepFinished) {
        await checkpoint()

        const beforeObs = latestObservation
        let actionResult = ''
        let actionError: unknown = undefined
        let engine: HybridEngineKind = inferEngine(surface, !driver && Boolean(executeAppAction))

        emit(actingAgent, 'working', step.title, { detail: step.detail, engine })

        try {
          if (useBrowserAgent) {
            if (!driver) {
              throw new Error('Browser Agent requires an active browser driver.')
            }
            const res = await browserAgent.execute({
              step,
              driver,
              observation: latestObservation ?? { title: '', text: '', controls: [] },
              goal: trimmedGoal,
              signal,
            })
            actionResult = res.result
            engine = res.engine
          } else {
            const res = await desktopAgent.execute({
              step,
              surface,
              driver,
              observation: latestObservation,
              executeAppAction,
              signal,
            })
            actionResult = res.result
            engine = res.engine
          }
        } catch (err) {
          if (isAbortError(err, signal)) throw err
          if (err instanceof SafetyPolicyError) {
            emit(actingAgent, 'failed', err.message, { engine })
            return makeResult('failed', false, err.message)
          }
          actionError = err
        }

        await checkpoint()

        // Independent post-action observation via Vision Agent
        if (driver) {
          const postVision = await visionAgent.observe({
            driver,
            surface,
            images,
            provider,
            model,
            apiKey,
            signal,
          })
          latestObservation = postVision.observation
        }

        // Independent verification via Verification Agent
        const verification = verificationAgent.verifyAction({
          step,
          beforeObs,
          afterObs: driver ? latestObservation : undefined,
          actionResult,
          error: actionError,
        })

        if (verification.verified) {
          mutatingStepsExecuted++
          verifiedChecks++
          lastActionResult = actionResult
          previousObservation = latestObservation
          history.push(`${step.title}: ${actionResult}`)
          emit('verification', 'verified', verification.reason, {
            detail: actionResult || undefined,
            engine,
          })
          stepsExecuted++
          stepIndex++
          stepFinished = true
          break
        }

        if (verification.shouldRetry && retriesUsed < maxRetries) {
          retriesUsed++
          emit(actingAgent, 'retrying', `Retrying "${step.title}" after transient error`, {
            detail: verification.reason,
            attempt: retriesUsed,
            maxAttempts: maxRetries,
            engine,
          })

          // Refresh screen observation before retrying so stale targets are re-grounded
          if (driver) {
            const refreshed = await visionAgent.observe({
              driver,
              surface,
              images,
              provider,
              model,
              apiKey,
              signal,
            })
            latestObservation = refreshed.observation
          }
          continue
        }

        if (verification.shouldReplan && replansUsed < maxReplans && latestObservation) {
          replansUsed++
          emit('planner', 'replanning', `Dynamic replanning after "${step.title}": ${verification.reason}`, {
            detail: verification.reason,
            attempt: replansUsed,
            maxAttempts: maxReplans,
          })
          plan = await plannerAgent.replan(
            trimmedGoal,
            plan,
            step,
            latestObservation,
            history,
            {
              surface,
              provider,
              model,
              apiKey,
              memories: recall.memorySnippets,
              signal,
            },
          )
          planBaselineObservation = latestObservation
          stepIndex = 0
          replanned = true
          break
        }

        emit('verification', 'failed', verification.reason, {
          detail:
            actionResult || (actionError instanceof Error ? actionError.message : undefined),
          engine,
        })
        return makeResult('failed', false, verification.reason)
      }

      if (replanned) {
        continue
      }
    }

    await checkpoint()

    // Never mark verified: true unless verification genuinely succeeded
    const genuinelyVerified =
      mutatingStepsExecuted > 0
        ? verifiedChecks >= mutatingStepsExecuted
        : verifiedChecks > 0

    const summary = finalSummary || lastActionResult || plan.summary
    emit('planner', 'completed', summary)
    return makeResult('completed', genuinelyVerified, summary)
  } catch (err) {
    if (isAbortError(err, signal)) {
      emit('planner', 'cancelled', 'Task cancelled.')
      return makeResult('cancelled', false, 'Task cancelled.')
    }
    const msg = err instanceof Error ? err.message : String(err)
    emit('planner', 'failed', msg)
    return makeResult('failed', false, msg)
  }
}
