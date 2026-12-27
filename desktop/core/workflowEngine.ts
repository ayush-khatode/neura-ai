import { z } from 'zod'
import type {
  Action,
  Control,
  Driver,
  Observation,
  RecordedEvent,
  Surface,
  WorkflowDefinition,
  WorkflowRunEvent,
  WorkflowStep,
  WorkflowVariable,
} from './types'

type NodeFsLike = {
  existsSync(path: string): boolean
  mkdirSync(path: string, options?: { recursive?: boolean }): void
  readFileSync(path: string, encoding: 'utf8'): string
  writeFileSync(path: string, data: string, encoding: 'utf8'): void
}

function getNodeFs(): NodeFsLike | null {
  const proc = (
    globalThis as unknown as {
      process?: { getBuiltinModule?: (id: string) => unknown }
    }
  ).process
  if (!proc || typeof proc.getBuiltinModule !== 'function') return null
  return (proc.getBuiltinModule('node:fs') as NodeFsLike | undefined) ?? null
}

function parentDir(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx > 0 ? normalized.slice(0, idx) : '.'
}

function resolveStoreFile(storageDir: string): string {
  const clean = storageDir.replace(/\/+$/, '')
  return clean.endsWith('.json') ? clean : `${clean}/workflows.json`
}

function createId(prefix: string): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14)
  return `${prefix}-${raw}`
}

const DISALLOWED_CODE_PATTERNS: ReadonlyArray<RegExp> = [
  /<script\b/i,
  /javascript:/i,
  /\beval\s*\(/i,
  /\bFunction\s*\(/,
  /\bchild_process\b/i,
  /\brequire\s*\(/i,
  /\bimport\s*\(/i,
  /\brm\s+-rf\b/i,
  /\bcurl\s+/i,
  /\bbash\s+-c\b/i,
]

const SENSITIVE_TARGET_PATTERN =
  /\b(?:password|passwd|passcode|otp|one[ -]?time[ -]?code|cvv|cvc|secret|api[ _-]?key|credit[ _-]?card|bank[ _-]?account|private[ _-]?key)\b/i

const HIGH_IMPACT_PATTERN =
  /\b(?:submit|send|delete|remove|erase|organize|move|compare|publish|checkout|confirm|purchase|save|apply|upload|export)\b/i

function containsDisallowedCode(value: string): boolean {
  return DISALLOWED_CODE_PATTERNS.some((pattern) => pattern.test(value))
}

function isSensitiveTarget(label?: string): boolean {
  return Boolean(label && SENSITIVE_TARGET_PATTERN.test(label))
}

function scanObjectForDisallowedCode(value: unknown): void {
  if (typeof value === 'string') {
    if (containsDisallowedCode(value)) {
      throw new Error('Workflow rejected: contains disallowed executable code pattern.')
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) scanObjectForDisallowedCode(item)
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (containsDisallowedCode(key)) {
        throw new Error('Workflow rejected: contains disallowed executable code pattern.')
      }
      scanObjectForDisallowedCode(entry)
    }
  }
}

function assertNoSensitiveTargets(workflow: WorkflowDefinition): void {
  for (const step of workflow.steps) {
    if (
      isSensitiveTarget(step.targetLabel) ||
      isSensitiveTarget(step.selector) ||
      isSensitiveTarget(step.title)
    ) {
      throw new Error(
        `Workflow rejected: targets sensitive field "${step.targetLabel ?? step.selector ?? step.title}".`,
      )
    }
  }
  for (const variable of workflow.variables) {
    if (isSensitiveTarget(variable.key) || isSensitiveTarget(variable.label)) {
      throw new Error(`Workflow rejected: variable "${variable.label}" references a sensitive field.`)
    }
  }
}

export const workflowVariableSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, 'Variable key must be alphanumeric'),
  label: z.string().trim().min(1).max(100),
  defaultValue: z.string().max(500),
  description: z.string().max(300).optional(),
})

export const workflowStepSchema = z.object({
  id: z.string().trim().min(1).max(80),
  kind: z.enum(['input', 'action', 'condition', 'approval', 'verify']),
  title: z.string().trim().min(1).max(160),
  description: z.string().max(500),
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
  targetLabel: z.string().max(200).optional(),
  selector: z.string().max(200).optional(),
  valueTemplate: z.string().max(1000).optional(),
  variableKey: z.string().max(64).optional(),
  direction: z.enum(['up', 'down']).optional(),
  expectedText: z.string().max(500).optional(),
  condition: z.string().max(500).optional(),
  requiresApproval: z.boolean().optional(),
  position: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
  }),
})

export const workflowDefinitionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
  surface: z.enum(['browser', 'mac', 'folder']),
  targetUrl: z
    .string()
    .max(500)
    .refine(
      (val) => val === '' || /^https?:\/\//i.test(val),
      'targetUrl must be empty or an http(s) URL',
    )
    .optional(),
  category: z.enum(['research', 'productivity', 'development', 'documents', 'custom']),
  version: z.number().int().min(1).max(1000),
  author: z.string().trim().min(1).max(80),
  permissions: z.array(z.string().trim().min(1).max(200)).max(20),
  variables: z.array(workflowVariableSchema).max(20),
  steps: z.array(workflowStepSchema).min(1).max(40),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
  runCount: z.number().int().min(0),
  rating: z.number().min(0).max(5).optional(),
  source: z.enum(['recorded', 'imported', 'template']),
})

function sanitizeVariableKey(label: string | undefined, value: string, existing: Set<string>): string {
  const lower = (label ?? '').toLowerCase()
  let base = ''
  if (/max.*price|price|budget|cost|inr|usd|rupee/i.test(lower)) {
    base = 'maxPrice'
  } else if (/search|query|find|keyword|filter/i.test(lower)) {
    base = 'query'
  } else if (/limit|count|number|qty|quantity/i.test(lower) || /^\d+(?:\.\d+)?$/.test(value.trim())) {
    base = 'limit'
  } else if (/file|filename|folder|path|document/i.test(lower)) {
    base = 'filename'
  } else if (/topic|subject|title|heading/i.test(lower)) {
    base = 'topic'
  } else if (label) {
    const words = label
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (words.length > 0) {
      base =
        words[0].toLowerCase() +
        words
          .slice(1, 3)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join('')
    }
  }
  if (!base || !/^[a-zA-Z]/.test(base)) base = 'inputValue'
  base = base.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32) || 'inputValue'
  let key = base
  let suffix = 2
  while (existing.has(key)) {
    key = `${base}${suffix++}`
  }
  existing.add(key)
  return key
}

function inferCategory(
  surface: Surface,
  name: string,
): WorkflowDefinition['category'] {
  const lower = name.toLowerCase()
  if (surface === 'folder' || /file|folder|doc|organize|pdf/i.test(lower)) return 'documents'
  if (/search|research|compare|keyboard|web|topic/i.test(lower)) return 'research'
  if (/code|repo|git|build|deploy|test/i.test(lower)) return 'development'
  if (/standup|report|daily|email|meeting|checklist/i.test(lower)) return 'productivity'
  return 'custom'
}

function allocateUniqueKey(base: string, existing: Set<string>): string {
  let key = base
  let suffix = 2
  while (existing.has(key)) {
    key = `${base}${suffix++}`
  }
  existing.add(key)
  return key
}

function formatActionTitle(event: RecordedEvent, variableKey?: string): string {
  const target = event.targetLabel?.trim() || event.selector?.trim() || 'target'
  switch (event.kind) {
    case 'type':
      return variableKey ? `Type {{${variableKey}}} into ${target}` : `Type into ${target}`
    case 'click':
      return `Click ${target}`
    case 'doubleClick':
      return `Double-click ${target}`
    case 'scroll':
      return `Scroll ${event.value === 'up' ? 'up' : 'down'}`
    case 'navigate':
      return `Open ${event.url || event.value || 'page'}`
    case 'open_app': {
      const app = event.appName?.trim() || event.targetLabel?.trim() || event.value?.trim() || 'app'
      return `Open ${app}`
    }
    case 'browser_tab': {
      const app = event.appName?.trim() || 'browser'
      const queryPart = variableKey
        ? `{{${variableKey}}}`
        : (event.value?.trim() || event.targetLabel?.trim() || 'tab')
      return `Switch to ${queryPart} tab in ${app}`
    }
    case 'browser_search': {
      const site = event.site?.trim() || event.targetLabel?.trim() || 'web'
      const queryPart = variableKey ? `{{${variableKey}}}` : (event.value?.trim() || 'query')
      return `Search ${site} for ${queryPart}`
    }
  }
}

export function compileRecordedEvents(input: {
  name: string
  description?: string
  events: RecordedEvent[]
  surface?: Surface
  targetUrl?: string
  author?: string
}): WorkflowDefinition {
  const name = input.name.trim()
  if (!name) throw new Error('Workflow name is required.')
  if (containsDisallowedCode(name) || (input.description && containsDisallowedCode(input.description))) {
    throw new Error('Workflow rejected: contains disallowed executable code pattern.')
  }

  // Deduplicate consecutive `type` events on the same target, keeping the final entered value.
  const deduplicated: RecordedEvent[] = []
  for (const event of input.events) {
    if (isSensitiveTarget(event.targetLabel) || isSensitiveTarget(event.selector)) {
      throw new Error(
        `Cannot compile workflow targeting sensitive field "${event.targetLabel ?? event.selector}".`,
      )
    }
    if (
      (event.value && containsDisallowedCode(event.value)) ||
      (event.appName && containsDisallowedCode(event.appName)) ||
      (event.site && containsDisallowedCode(event.site))
    ) {
      throw new Error('Workflow rejected: recorded value contains disallowed executable code pattern.')
    }
    const prev = deduplicated[deduplicated.length - 1]
    const prevTarget = prev?.selector || prev?.targetLabel || ''
    const currTarget = event.selector || event.targetLabel || ''
    if (
      prev &&
      prev.kind === 'type' &&
      event.kind === 'type' &&
      currTarget !== '' &&
      prevTarget.toLowerCase() === currTarget.toLowerCase()
    ) {
      deduplicated[deduplicated.length - 1] = { ...event }
    } else {
      deduplicated.push({ ...event })
    }
  }

  const surface: Surface = input.surface ?? deduplicated[0]?.surface ?? 'browser'
  const variables: WorkflowVariable[] = []
  const usedKeys = new Set<string>()
  const eventVariableKeys = new Map<number, string>()

  deduplicated.forEach((event, idx) => {
    if (event.kind === 'type' && typeof event.value === 'string' && event.value.trim().length > 0) {
      const key = sanitizeVariableKey(event.targetLabel, event.value, usedKeys)
      eventVariableKeys.set(idx, key)
      variables.push({
        key,
        label: event.targetLabel?.trim() || key,
        defaultValue: event.value,
        description: `Customizable input for ${event.targetLabel?.trim() || key}`,
      })
    } else if (
      event.kind === 'browser_search' &&
      typeof event.value === 'string' &&
      event.value.trim().length > 0
    ) {
      const key = allocateUniqueKey('searchQuery', usedKeys)
      const siteName = event.site?.trim()
      eventVariableKeys.set(idx, key)
      variables.push({
        key,
        label: siteName ? `${siteName} search query` : 'Search query',
        defaultValue: event.value,
        description: siteName
          ? `Reusable search query for ${siteName}`
          : 'Reusable browser search query',
      })
    } else if (
      event.kind === 'browser_tab' &&
      typeof event.value === 'string' &&
      event.value.trim().length > 0
    ) {
      const key = allocateUniqueKey('tabQuery', usedKeys)
      eventVariableKeys.set(idx, key)
      variables.push({
        key,
        label: 'Browser tab query',
        defaultValue: event.value,
        description: event.appName?.trim()
          ? `Reusable tab title or URL query for ${event.appName.trim()}`
          : 'Reusable browser tab query',
      })
    }
  })

  const rawSteps: Array<Omit<WorkflowStep, 'position'>> = []

  if (variables.length > 0) {
    rawSteps.push({
      id: 'step-input',
      kind: 'input',
      title: 'Workflow inputs',
      description: `Configure ${variables.map((v) => v.label).join(', ')} before running.`,
    })
  }

  let stepSeq = 1
  for (let i = 0; i < deduplicated.length; i++) {
    const event = deduplicated[i]
    const variableKey = eventVariableKeys.get(i)
    const targetText = `${event.targetLabel ?? ''} ${event.role ?? ''}`
    const isHighImpact =
      event.kind !== 'type' &&
      event.kind !== 'scroll' &&
      HIGH_IMPACT_PATTERN.test(targetText)

    const actionTitle = formatActionTitle(event, variableKey)

    if (isHighImpact && rawSteps[rawSteps.length - 1]?.kind !== 'approval') {
      rawSteps.push({
        id: `step-approval-${stepSeq++}`,
        kind: 'approval',
        title: `Approve: ${actionTitle}`,
        description: `Review current state before executing "${event.targetLabel ?? event.kind}".`,
      })
    }

    const appLabel = event.appName?.trim() || event.targetLabel?.trim()
    const siteLabel = event.site?.trim()
    let stepDescription = `Perform ${event.kind} on "${event.targetLabel ?? event.selector ?? surface}".`
    if (event.kind === 'type' && variableKey) {
      stepDescription = `Enter {{${variableKey}}} into "${event.targetLabel ?? 'field'}".`
    } else if (event.kind === 'open_app') {
      stepDescription = `Open desktop application "${appLabel || event.value || 'app'}".`
    } else if (event.kind === 'browser_tab') {
      stepDescription = variableKey
        ? `Switch to or open "{{${variableKey}}}" in ${appLabel || 'browser'}.`
        : `Switch browser tab in ${appLabel || 'browser'}.`
    } else if (event.kind === 'browser_search') {
      stepDescription = variableKey
        ? `Search ${siteLabel || 'web'} in ${appLabel || 'browser'} for {{${variableKey}}}.`
        : `Search ${siteLabel || 'web'} in ${appLabel || 'browser'}.`
    }

    const actionStep: Omit<WorkflowStep, 'position'> = {
      id: `step-action-${stepSeq++}`,
      kind: 'action',
      title: actionTitle,
      description: stepDescription,
      actionKind: event.kind,
      targetLabel: event.targetLabel,
      selector: event.selector,
    }

    if (event.kind === 'type') {
      actionStep.valueTemplate = variableKey ? `{{${variableKey}}}` : (event.value ?? '')
      if (variableKey) actionStep.variableKey = variableKey
    } else if (event.kind === 'scroll') {
      actionStep.direction = event.value === 'up' ? 'up' : 'down'
    } else if (event.kind === 'navigate') {
      actionStep.valueTemplate = event.url || event.value || ''
    } else if (event.kind === 'open_app') {
      const appName = event.appName?.trim() || event.targetLabel?.trim() || event.value?.trim() || ''
      actionStep.targetLabel = appName || undefined
      actionStep.valueTemplate = appName
    } else if (event.kind === 'browser_tab') {
      actionStep.targetLabel = event.appName?.trim() || event.targetLabel?.trim() || 'Brave Browser'
      if (event.url?.trim()) actionStep.selector = event.url.trim()
      actionStep.valueTemplate = variableKey
        ? `{{${variableKey}}}`
        : (event.value ?? event.targetLabel ?? '')
      if (variableKey) actionStep.variableKey = variableKey
    } else if (event.kind === 'browser_search') {
      actionStep.targetLabel = event.appName?.trim() || event.targetLabel?.trim() || 'Brave Browser'
      actionStep.selector = event.site?.trim() || event.selector?.trim() || 'google'
      actionStep.valueTemplate = variableKey ? `{{${variableKey}}}` : (event.value ?? '')
      if (variableKey) actionStep.variableKey = variableKey
    }

    rawSteps.push(actionStep)
  }

  const lastWindowTitle = [...deduplicated]
    .reverse()
    .find((evt) => evt.windowTitle && evt.windowTitle.trim().length > 0)?.windowTitle

  rawSteps.push({
    id: 'step-verify',
    kind: 'verify',
    title: 'Verify completion',
    description: lastWindowTitle
      ? `Confirm "${lastWindowTitle}" is visible after completing all actions.`
      : `Observe the ${surface} surface to confirm the workflow completed cleanly.`,
    expectedText: lastWindowTitle?.trim() || undefined,
  })

  const steps: WorkflowStep[] = rawSteps.map((step, index) => ({
    ...step,
    position: { x: 60 + index * 260, y: 120 },
  }))

  const permissions = new Set<string>()
  if (surface === 'browser') permissions.add('Read visible page controls')
  else if (surface === 'mac') permissions.add('Read visible window controls')
  else permissions.add('Read selected folder contents')

  if (deduplicated.some((e) => e.kind === 'type')) {
    permissions.add('Type into non-sensitive fields')
  }
  if (deduplicated.some((e) => e.kind === 'click' || e.kind === 'doubleClick')) {
    permissions.add('Click visible buttons')
  }
  if (deduplicated.some((e) => e.kind === 'scroll')) {
    permissions.add('Scroll visible viewport')
  }
  if (deduplicated.some((e) => e.kind === 'navigate')) {
    permissions.add('Navigate to allowed public URLs')
  }
  if (deduplicated.some((e) => e.kind === 'open_app')) {
    permissions.add('Open allowlisted macOS apps')
  }
  if (deduplicated.some((e) => e.kind === 'browser_tab' || e.kind === 'browser_search')) {
    permissions.add('Switch or search browser tabs')
  }
  if (steps.some((s) => s.kind === 'approval' || s.requiresApproval)) {
    permissions.add('Pause for human approval before high-impact actions')
  }

  const actionCount = deduplicated.length
  const computedDescription =
    input.description?.trim() ||
    `Automated ${surface} workflow with ${actionCount} recorded action${actionCount === 1 ? '' : 's'}${
      variables.length > 0
        ? ` and ${variables.length} reusable input${variables.length === 1 ? '' : 's'}`
        : ''
    }.`

  const inferredUrl =
    input.targetUrl ??
    deduplicated.find((evt) => evt.url && /^https?:\/\//i.test(evt.url))?.url ??
    ''

  const now = Date.now()
  const compiled: WorkflowDefinition = {
    id: createId('wf'),
    name,
    description: computedDescription,
    surface,
    targetUrl: inferredUrl,
    category: inferCategory(surface, name),
    version: 1,
    author: input.author?.trim() || 'You',
    permissions: Array.from(permissions),
    variables,
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'recorded',
  }

  return workflowDefinitionSchema.parse(compiled)
}

export function parseImportedWorkflow(json: string): WorkflowDefinition {
  if (typeof json !== 'string' || !json.trim()) {
    throw new Error('Workflow JSON is empty.')
  }
  if (json.length > 250_000) {
    throw new Error('Workflow JSON exceeds maximum allowed size.')
  }
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error('Invalid workflow JSON syntax.')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Workflow JSON must be an object.')
  }

  scanObjectForDisallowedCode(raw)

  const candidate = { ...(raw as Record<string, unknown>) }
  const now = Date.now()
  const rawId = typeof candidate.id === 'string' ? candidate.id.trim() : ''
  candidate.id = /^[a-zA-Z0-9_-]{3,64}$/.test(rawId) ? rawId : createId('wf')
  candidate.source = 'imported'
  candidate.updatedAt = now
  if (typeof candidate.createdAt !== 'number' || !Number.isFinite(candidate.createdAt)) {
    candidate.createdAt = now
  }
  if (typeof candidate.runCount !== 'number' || !Number.isFinite(candidate.runCount) || candidate.runCount < 0) {
    candidate.runCount = 0
  }
  if (typeof candidate.version !== 'number' || !Number.isInteger(candidate.version) || candidate.version < 1) {
    candidate.version = 1
  }

  const parsed = workflowDefinitionSchema.parse(candidate)
  assertNoSensitiveTargets(parsed)
  return parsed
}

export function substituteVariables(
  template: string,
  variables: Record<string, string>,
  defaults: WorkflowVariable[],
): string {
  const defaultMap = new Map<string, string>()
  for (const variable of defaults) {
    defaultMap.set(variable.key, variable.defaultValue)
  }

  const substituted = template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const provided = Object.prototype.hasOwnProperty.call(variables, key)
      ? variables[key]
      : undefined
    if (typeof provided === 'string' && provided.length > 0) return provided
    return defaultMap.get(key) ?? ''
  })

  return substituted
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
}

function normalizeLabel(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bthree\b/g, '3')
    .replace(/\btwo\b/g, '2')
    .replace(/\bone\b/g, '1')
    .replace(/\bfour\b/g, '4')
    .replace(/\bfive\b/g, '5')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
      prev = temp
    }
  }
  return dp[n]
}

function labelSimilarity(expected: string, candidate: string): number {
  const a = normalizeLabel(expected)
  const b = normalizeLabel(candidate)
  if (!a || !b) return 0
  if (a === b) return 0.98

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

function matchControl(
  controls: Control[],
  targetLabel?: string,
  selector?: string,
): { control: Control; recovered: boolean } | null {
  if (targetLabel) {
    const exactLabel = controls.find((c) => c.label === targetLabel)
    if (exactLabel) return { control: exactLabel, recovered: false }
  }
  if (selector) {
    const exactSelector = controls.find((c) => c.selector && c.selector === selector)
    if (exactSelector) return { control: exactSelector, recovered: false }
  }
  if (targetLabel) {
    const lowerTarget = targetLabel.toLowerCase()
    const caseInsensitive = controls.find((c) => c.label.toLowerCase() === lowerTarget)
    if (caseInsensitive) return { control: caseInsensitive, recovered: true }

    let bestControl: Control | null = null
    let bestScore = 0
    for (const control of controls) {
      const score = labelSimilarity(targetLabel, control.label)
      if (score > bestScore) {
        bestScore = score
        bestControl = control
      }
    }
    if (bestControl && bestScore >= 0.55) {
      return { control: bestControl, recovered: true }
    }
  }
  return null
}

function observationHaystack(observation: Observation, lastActionResult: string): string {
  return [
    observation.title,
    observation.text,
    ...observation.controls.map((c) => c.label),
    lastActionResult,
  ]
    .filter(Boolean)
    .join('\n')
}

export async function replayWorkflow(options: {
  workflow: WorkflowDefinition
  variables: Record<string, string>
  driver: Driver
  images?: boolean
  executeDesktopStep?: (
    step: WorkflowStep,
    resolvedValue: string,
    signal: AbortSignal,
  ) => Promise<string>
  gate: {
    emit: (evt: WorkflowRunEvent) => void
    approve: (message: string, detail: string) => Promise<void>
    wait: () => Promise<void>
  }
  signal: AbortSignal
}): Promise<{
  runId: string
  completedSteps: number
  recoveredSteps: number
  finalObservation: Observation
}> {
  const { workflow, variables, driver, gate, signal } = options
  const images = options.images ?? false
  const runId = createId('run')
  const totalSteps = workflow.steps.length
  let completedSteps = 0
  let recoveredSteps = 0
  let lastObservation: Observation = { title: '', text: '', controls: [] }
  let lastActionResult = ''

  const checkpoint = async () => {
    signal.throwIfAborted()
    await gate.wait()
    signal.throwIfAborted()
  }

  const emitStep = (
    step: WorkflowStep,
    stepIndex: number,
    status: WorkflowRunEvent['status'],
    message: string,
    detail?: string,
  ) => {
    gate.emit({
      runId,
      workflowId: workflow.id,
      stepId: step.id,
      stepIndex,
      totalSteps,
      status,
      message,
      detail,
      timestamp: Date.now(),
    })
  }

  for (let stepIndex = 0; stepIndex < workflow.steps.length; stepIndex++) {
    const step = workflow.steps[stepIndex]
    try {
      await checkpoint()

      if (step.kind === 'input') {
        emitStep(step, stepIndex, 'running', 'Preparing workflow inputs')
        const summary = workflow.variables
          .map((variable) => {
            const resolved = substituteVariables(
              `{{${variable.key}}}`,
              variables,
              workflow.variables,
            )
            return `${variable.label}: ${resolved}`
          })
          .join(' · ')
        emitStep(step, stepIndex, 'verified', 'Inputs ready', summary || 'No variables configured')
        completedSteps++
        continue
      }

      if (step.kind === 'condition') {
        emitStep(step, stepIndex, 'running', `Checking condition: ${step.title}`)
        lastObservation = await driver.observe(images, signal)
        await checkpoint()
        const rawCondition = substituteVariables(
          step.condition ?? '',
          variables,
          workflow.variables,
        ).trim()
        if (rawCondition) {
          const negated = rawCondition.startsWith('!')
          const expr = (negated ? rawCondition.slice(1) : rawCondition).trim()
          const haystack = observationHaystack(lastObservation, lastActionResult).toLowerCase()
          const found = haystack.includes(expr.toLowerCase())
          const satisfied = negated ? !found : found
          if (!satisfied) {
            const msg = `Condition not satisfied: expected "${rawCondition}"`
            emitStep(step, stepIndex, 'failed', msg, lastObservation.title)
            throw new Error(msg)
          }
        }
        emitStep(step, stepIndex, 'verified', `Condition met: ${rawCondition || step.title}`)
        completedSteps++
        continue
      }

      if (step.kind === 'approval') {
        emitStep(step, stepIndex, 'approval', step.title, step.description)
        await gate.approve(step.title, step.description)
        await checkpoint()
        emitStep(step, stepIndex, 'verified', `Approved: ${step.title}`)
        completedSteps++
        continue
      }

      if (step.kind === 'action') {
        emitStep(step, stepIndex, 'running', step.title, step.description)
        if (isSensitiveTarget(step.targetLabel) || isSensitiveTarget(step.selector)) {
          const msg = `Blocked sensitive target "${step.targetLabel ?? step.selector}".`
          emitStep(step, stepIndex, 'failed', msg)
          throw new Error(msg)
        }

        const actionKind = step.actionKind ?? 'click'

        if (
          actionKind === 'open_app' ||
          actionKind === 'browser_tab' ||
          actionKind === 'browser_search'
        ) {
          if (step.requiresApproval) {
            emitStep(step, stepIndex, 'approval', step.title, step.description)
            await gate.approve(step.title, step.description)
            await checkpoint()
          }
          const resolvedValue = substituteVariables(
            step.valueTemplate ?? '',
            variables,
            workflow.variables,
          )
          if (!options.executeDesktopStep) {
            const msg = `Desktop step "${actionKind}" requires Electron desktop execution (executeDesktopStep handler not available).`
            emitStep(step, stepIndex, 'failed', msg)
            throw new Error(msg)
          }
          lastActionResult = await options.executeDesktopStep(step, resolvedValue, signal)
          await checkpoint()
          emitStep(
            step,
            stepIndex,
            'verified',
            lastActionResult || step.title,
            resolvedValue || undefined,
          )
          completedSteps++
          continue
        }

        lastObservation = await driver.observe(images, signal)
        await checkpoint()

        if (actionKind === 'navigate') {
          const url = substituteVariables(
            step.valueTemplate ?? workflow.targetUrl ?? '',
            variables,
            workflow.variables,
          )
          emitStep(step, stepIndex, 'verified', `Checked target URL ${url || lastObservation.url || ''}`.trim())
          completedSteps++
          continue
        }

        if (actionKind === 'scroll' || actionKind === 'organize') {
          if (step.requiresApproval) {
            emitStep(step, stepIndex, 'approval', step.title, step.description)
            await gate.approve(step.title, step.description)
            await checkpoint()
          }
          const driverAction: Action =
            actionKind === 'scroll'
              ? { kind: 'scroll', direction: step.direction ?? 'down' }
              : { kind: 'organize' }
          lastActionResult = await driver.act(driverAction, signal)
          await checkpoint()
          lastObservation = await driver.observe(images, signal)
          emitStep(step, stepIndex, 'verified', lastActionResult || step.title)
          completedSteps++
          continue
        }

        const matched = matchControl(lastObservation.controls, step.targetLabel, step.selector)
        if (!matched) {
          const available = lastObservation.controls.map((c) => c.label).join(', ') || 'none'
          const msg = `Could not find target "${step.targetLabel ?? step.selector ?? step.title}". Visible controls: ${available}. Manual intervention required.`
          emitStep(step, stepIndex, 'failed', msg)
          throw new Error(msg)
        }

        if (isSensitiveTarget(matched.control.label)) {
          const msg = `Blocked sensitive control "${matched.control.label}".`
          emitStep(step, stepIndex, 'failed', msg)
          throw new Error(msg)
        }

        if (step.requiresApproval) {
          emitStep(step, stepIndex, 'approval', step.title, step.description)
          await gate.approve(step.title, step.description)
          await checkpoint()
        }

        let driverAction: Action
        let detail: string | undefined
        if (actionKind === 'type') {
          const text = substituteVariables(
            step.valueTemplate ?? '',
            variables,
            workflow.variables,
          )
          driverAction = { kind: 'type', target: matched.control.id, text }
          detail = `Typed "${text}" into "${matched.control.label}"`
        } else {
          driverAction = { kind: actionKind, target: matched.control.id }
          detail = `Executed ${actionKind} on "${matched.control.label}"`
        }

        lastActionResult = await driver.act(driverAction, signal)
        await checkpoint()
        lastObservation = await driver.observe(images, signal)

        if (matched.recovered) {
          recoveredSteps++
          emitStep(
            step,
            stepIndex,
            'recovered',
            `Recovered target "${step.targetLabel ?? step.selector}" as "${matched.control.label}"`,
            lastActionResult || detail,
          )
        } else {
          emitStep(step, stepIndex, 'verified', lastActionResult || step.title, detail)
        }
        completedSteps++
        continue
      }

      if (step.kind === 'verify') {
        emitStep(step, stepIndex, 'running', step.title, step.description)
        lastObservation = await driver.observe(images, signal)
        await checkpoint()

        const expected = substituteVariables(
          step.expectedText ?? '',
          variables,
          workflow.variables,
        ).trim()

        if (expected) {
          const haystack = observationHaystack(lastObservation, lastActionResult).toLowerCase()
          if (!haystack.includes(expected.toLowerCase())) {
            const msg = `Verification failed: expected "${expected}" was not found in observed state.`
            emitStep(
              step,
              stepIndex,
              'failed',
              msg,
              lastObservation.title || lastObservation.text.slice(0, 200),
            )
            throw new Error(msg)
          }
          emitStep(step, stepIndex, 'verified', `Verified "${expected}"`, lastObservation.title)
        } else {
          emitStep(step, stepIndex, 'verified', `Observed "${lastObservation.title || 'current state'}"`)
        }
        completedSteps++
      }
    } catch (error) {
      if (signal.aborted) {
        emitStep(step, stepIndex, 'stopped', 'Workflow stopped by user.')
      }
      throw error
    }
  }

  return {
    runId,
    completedSteps,
    recoveredSteps,
    finalObservation: lastObservation,
  }
}

const TEMPLATE_TIMESTAMP = 1_760_000_000_000

export const CURATED_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'tpl-keyboard-research',
    name: 'Switchboard Keyboard Research',
    description:
      'Search the local Switchboard keyboard catalog by type and price ceiling, pause for approval, and compare the top three results.',
    surface: 'browser',
    targetUrl: '',
    category: 'research',
    version: 1,
    author: 'NEURA Team',
    permissions: [
      'Read visible page controls',
      'Type into non-sensitive fields',
      'Click visible buttons',
      'Pause for human approval before high-impact actions',
    ],
    variables: [
      {
        key: 'query',
        label: 'Search query',
        defaultValue: 'mechanical',
        description: 'Keyboard type, layout, or model keyword',
      },
      {
        key: 'maxPrice',
        label: 'Maximum price (INR)',
        defaultValue: '5000',
        description: 'Upper price limit in Indian Rupees',
      },
    ],
    steps: [
      {
        id: 'kb-input',
        kind: 'input',
        title: 'Search parameters',
        description: 'Set keyboard search query and maximum INR price.',
        position: { x: 60, y: 120 },
      },
      {
        id: 'kb-type-query',
        kind: 'action',
        title: 'Enter keyboard query',
        description: 'Type {{query}} into Search keyboards.',
        actionKind: 'type',
        targetLabel: 'Search keyboards',
        selector: '#query',
        valueTemplate: '{{query}}',
        variableKey: 'query',
        position: { x: 320, y: 120 },
      },
      {
        id: 'kb-type-price',
        kind: 'action',
        title: 'Enter max price',
        description: 'Type {{maxPrice}} into Maximum price (INR).',
        actionKind: 'type',
        targetLabel: 'Maximum price (INR)',
        selector: '#limit',
        valueTemplate: '{{maxPrice}}',
        variableKey: 'maxPrice',
        position: { x: 580, y: 120 },
      },
      {
        id: 'kb-click-search',
        kind: 'action',
        title: 'Run search',
        description: 'Click Search to filter keyboards.',
        actionKind: 'click',
        targetLabel: 'Search',
        position: { x: 840, y: 120 },
      },
      {
        id: 'kb-approval',
        kind: 'approval',
        title: 'Approve top-three comparison',
        description: 'Review filtered keyboard results before clicking Compare top three.',
        position: { x: 1100, y: 120 },
      },
      {
        id: 'kb-click-compare',
        kind: 'action',
        title: 'Compare top three',
        description: 'Click Compare top three to build side-by-side specs.',
        actionKind: 'click',
        targetLabel: 'Compare top three',
        selector: '#compare',
        position: { x: 1360, y: 120 },
      },
      {
        id: 'kb-verify',
        kind: 'verify',
        title: 'Verify comparison table',
        description: 'Confirm "Comparing three keyboards" is visible.',
        expectedText: 'Comparing three keyboards',
        position: { x: 1620, y: 120 },
      },
    ],
    createdAt: TEMPLATE_TIMESTAMP,
    updatedAt: TEMPLATE_TIMESTAMP,
    runCount: 0,
    rating: 4.9,
    source: 'template',
  },
  {
    id: 'tpl-folder-organizer',
    name: 'Practice Folder Organizer',
    description:
      'Inspect a sandboxed practice folder, request explicit approval, organize files safely by extension without overwriting, and verify.',
    surface: 'folder',
    category: 'documents',
    version: 1,
    author: 'NEURA Team',
    permissions: [
      'Read selected folder contents',
      'Organize files in selected folder with approval',
      'Pause for human approval before high-impact actions',
    ],
    variables: [],
    steps: [
      {
        id: 'folder-approval',
        kind: 'approval',
        title: 'Approve folder organization',
        description: 'Confirm moving eligible files into extension subfolders without overwriting.',
        position: { x: 60, y: 120 },
      },
      {
        id: 'folder-organize',
        kind: 'action',
        title: 'Organize files by extension',
        description: 'Group files into TXT, CSV, JSON, and other extension folders.',
        actionKind: 'organize',
        position: { x: 320, y: 120 },
      },
      {
        id: 'folder-verify',
        kind: 'verify',
        title: 'Verify file moves',
        description: 'Confirm all file moves were verified safely.',
        expectedText: 'Verified',
        position: { x: 580, y: 120 },
      },
    ],
    createdAt: TEMPLATE_TIMESTAMP,
    updatedAt: TEMPLATE_TIMESTAMP,
    runCount: 0,
    rating: 4.8,
    source: 'template',
  },
  {
    id: 'tpl-docs-research',
    name: 'Public Web Topic Research',
    description:
      'Inspect a public documentation page for a chosen topic, scroll through visible sections, and verify page availability.',
    surface: 'browser',
    targetUrl: 'https://example.com/',
    category: 'research',
    version: 1,
    author: 'NEURA Team',
    permissions: ['Read visible page controls', 'Scroll visible viewport'],
    variables: [
      {
        key: 'topic',
        label: 'Research topic',
        defaultValue: 'React 19',
        description: 'Topic focus for the public documentation scan',
      },
    ],
    steps: [
      {
        id: 'docs-input',
        kind: 'input',
        title: 'Topic input',
        description: 'Set the research topic to track during page review.',
        position: { x: 60, y: 120 },
      },
      {
        id: 'docs-scroll',
        kind: 'action',
        title: 'Scroll documentation page',
        description: 'Scroll down to inspect additional content for {{topic}}.',
        actionKind: 'scroll',
        direction: 'down',
        position: { x: 320, y: 120 },
      },
      {
        id: 'docs-verify',
        kind: 'verify',
        title: 'Verify page loaded',
        description: 'Confirm Example Domain content is present.',
        expectedText: 'Example Domain',
        position: { x: 580, y: 120 },
      },
    ],
    createdAt: TEMPLATE_TIMESTAMP,
    updatedAt: TEMPLATE_TIMESTAMP,
    runCount: 0,
    rating: 4.7,
    source: 'template',
  },
  {
    id: 'tpl-standup-brief',
    name: 'Daily Engineering Standup Brief',
    description:
      'Verify the sprint board is open, confirm summary parameters with human approval, and verify the standup preview output.',
    surface: 'browser',
    targetUrl: '',
    category: 'productivity',
    version: 1,
    author: 'NEURA Team',
    permissions: [
      'Read visible page controls',
      'Click visible buttons',
      'Pause for human approval before high-impact actions',
    ],
    variables: [
      {
        key: 'team',
        label: 'Team or squad',
        defaultValue: 'Core Platform',
        description: 'Team included in the daily engineering standup brief',
      },
    ],
    steps: [
      {
        id: 'standup-input',
        kind: 'input',
        title: 'Brief scope',
        description: 'Confirm the team parameter for the daily standup brief.',
        position: { x: 60, y: 120 },
      },
      {
        id: 'standup-condition',
        kind: 'condition',
        title: 'Check sprint board loaded',
        description: 'Ensure the Sprint view is currently visible before proceeding.',
        condition: 'Sprint',
        position: { x: 320, y: 120 },
      },
      {
        id: 'standup-approval',
        kind: 'approval',
        title: 'Approve standup preview',
        description: 'Confirm generating the daily standup brief preview.',
        position: { x: 580, y: 120 },
      },
      {
        id: 'standup-preview',
        kind: 'action',
        title: 'Generate preview',
        description: 'Click Preview summary for {{team}}.',
        actionKind: 'click',
        targetLabel: 'Preview summary',
        position: { x: 840, y: 120 },
      },
      {
        id: 'standup-verify',
        kind: 'verify',
        title: 'Verify standup summary',
        description: 'Confirm Summary is visible in the brief output.',
        expectedText: 'Summary',
        position: { x: 1100, y: 120 },
      },
    ],
    createdAt: TEMPLATE_TIMESTAMP,
    updatedAt: TEMPLATE_TIMESTAMP,
    runCount: 0,
    rating: 4.8,
    source: 'template',
  },
  {
    id: 'curated-brave-github-research',
    name: 'Brave GitHub Research',
    description:
      'Open Brave Browser on macOS, search GitHub for a repository or code query, and verify the GitHub search results opened.',
    surface: 'mac',
    targetUrl: '',
    category: 'research',
    version: 1,
    author: 'NEURA Team',
    permissions: [
      'Read visible window controls',
      'Open allowlisted macOS apps',
      'Switch or search browser tabs',
    ],
    variables: [
      {
        key: 'query',
        label: 'GitHub Search Query',
        defaultValue: 'convex',
        description: 'Repository, topic, or code keyword to search on GitHub',
      },
    ],
    steps: [
      {
        id: 'brave-gh-input',
        kind: 'input',
        title: 'GitHub search query',
        description: 'Set the GitHub search query before launching Brave Browser.',
        position: { x: 60, y: 120 },
      },
      {
        id: 'brave-gh-open',
        kind: 'action',
        title: 'Open Brave Browser',
        description: 'Launch or focus Brave Browser on macOS.',
        actionKind: 'open_app',
        targetLabel: 'Brave Browser',
        valueTemplate: 'Brave Browser',
        position: { x: 320, y: 120 },
      },
      {
        id: 'brave-gh-search',
        kind: 'action',
        title: 'Search GitHub for {{query}}',
        description: 'Search github in Brave Browser for {{query}}.',
        actionKind: 'browser_search',
        targetLabel: 'Brave Browser',
        selector: 'github',
        valueTemplate: '{{query}}',
        variableKey: 'query',
        position: { x: 580, y: 120 },
      },
      {
        id: 'brave-gh-verify',
        kind: 'verify',
        title: 'Verify GitHub search',
        description: 'Confirm GitHub search results for {{query}} opened in Brave Browser.',
        expectedText: 'GitHub',
        position: { x: 840, y: 120 },
      },
    ],
    createdAt: TEMPLATE_TIMESTAMP,
    updatedAt: TEMPLATE_TIMESTAMP,
    runCount: 0,
    rating: 4.9,
    source: 'template',
  },
  {
    id: 'curated-youtube-learning-brief',
    name: 'YouTube Learning Brief',
    description:
      'Open Brave Browser on macOS, search YouTube for a learning topic, and verify the YouTube search results opened.',
    surface: 'mac',
    targetUrl: '',
    category: 'productivity',
    version: 1,
    author: 'NEURA Team',
    permissions: [
      'Read visible window controls',
      'Open allowlisted macOS apps',
      'Switch or search browser tabs',
    ],
    variables: [
      {
        key: 'topic',
        label: 'Learning Topic',
        defaultValue: 'React 19',
        description: 'Topic or tutorial keyword to search on YouTube',
      },
    ],
    steps: [
      {
        id: 'yt-brief-input',
        kind: 'input',
        title: 'Learning topic',
        description: 'Set the YouTube learning topic before launching Brave Browser.',
        position: { x: 60, y: 120 },
      },
      {
        id: 'yt-brief-open',
        kind: 'action',
        title: 'Open Brave Browser',
        description: 'Launch or focus Brave Browser on macOS.',
        actionKind: 'open_app',
        targetLabel: 'Brave Browser',
        valueTemplate: 'Brave Browser',
        position: { x: 320, y: 120 },
      },
      {
        id: 'yt-brief-search',
        kind: 'action',
        title: 'Search YouTube for {{topic}}',
        description: 'Search youtube in Brave Browser for {{topic}}.',
        actionKind: 'browser_search',
        targetLabel: 'Brave Browser',
        selector: 'youtube',
        valueTemplate: '{{topic}}',
        variableKey: 'topic',
        position: { x: 580, y: 120 },
      },
      {
        id: 'yt-brief-verify',
        kind: 'verify',
        title: 'Verify YouTube search',
        description: 'Confirm YouTube search results for {{topic}} opened in Brave Browser.',
        expectedText: 'YouTube',
        position: { x: 840, y: 120 },
      },
    ],
    createdAt: TEMPLATE_TIMESTAMP,
    updatedAt: TEMPLATE_TIMESTAMP,
    runCount: 0,
    rating: 4.8,
    source: 'template',
  },
]

function cloneWorkflow(workflow: WorkflowDefinition): WorkflowDefinition {
  return {
    ...workflow,
    permissions: [...workflow.permissions],
    variables: workflow.variables.map((v) => ({ ...v })),
    steps: workflow.steps.map((s) => ({ ...s, position: { ...s.position } })),
  }
}

export class WorkflowStore {
  private workflows = new Map<string, WorkflowDefinition>()
  private readonly filePath: string | null

  constructor(storageDir: string | null = null) {
    this.filePath = storageDir ? resolveStoreFile(storageDir) : null
    this.initialize()
  }

  private initialize(): void {
    const fs = getNodeFs()
    if (this.filePath && fs && fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf8')
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const valid = workflowDefinitionSchema.safeParse(item)
            if (valid.success) {
              this.workflows.set(valid.data.id, cloneWorkflow(valid.data))
            }
          }
          return
        }
      } catch {
        // Fall through to seed defaults if file is unreadable
      }
    }

    for (const template of CURATED_WORKFLOWS) {
      this.workflows.set(template.id, cloneWorkflow(template))
    }
    this.persist()
  }

  private persist(): void {
    if (!this.filePath) return
    const fs = getNodeFs()
    if (!fs) return
    fs.mkdirSync(parentDir(this.filePath), { recursive: true })
    const data = Array.from(this.workflows.values())
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8')
  }

  list(): WorkflowDefinition[] {
    return Array.from(this.workflows.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(cloneWorkflow)
  }

  get(id: string): WorkflowDefinition | undefined {
    const found = this.workflows.get(id)
    return found ? cloneWorkflow(found) : undefined
  }

  save(workflow: WorkflowDefinition): WorkflowDefinition {
    scanObjectForDisallowedCode(workflow)
    const validated = workflowDefinitionSchema.parse(workflow)
    assertNoSensitiveTargets(validated)
    const existing = this.workflows.get(validated.id)
    const saved: WorkflowDefinition = {
      ...cloneWorkflow(validated),
      createdAt: existing?.createdAt ?? validated.createdAt,
      updatedAt: Date.now(),
    }
    this.workflows.set(saved.id, saved)
    this.persist()
    return cloneWorkflow(saved)
  }

  delete(id: string): boolean {
    const removed = this.workflows.delete(id)
    if (removed) this.persist()
    return removed
  }

  recordRun(id: string): WorkflowDefinition | undefined {
    const existing = this.workflows.get(id)
    if (!existing) return undefined
    const updated: WorkflowDefinition = {
      ...cloneWorkflow(existing),
      runCount: existing.runCount + 1,
      updatedAt: Date.now(),
    }
    this.workflows.set(id, updated)
    this.persist()
    return cloneWorkflow(updated)
  }

  exportJson(id: string): string {
    const existing = this.workflows.get(id)
    if (!existing) throw new Error(`Workflow "${id}" not found.`)
    return JSON.stringify(cloneWorkflow(existing), null, 2)
  }

  importJson(json: string): WorkflowDefinition {
    const imported = parseImportedWorkflow(json)
    this.workflows.set(imported.id, cloneWorkflow(imported))
    this.persist()
    return cloneWorkflow(imported)
  }
}
