import { containsSensitiveData } from './memoryStore.js'
import type {
  RecordedEvent,
  ShadowSessionState,
  ShadowSuggestion,
  ShadowTimelineStep,
  WorkflowDefinition,
  WorkflowStep,
} from './types.js'
import { compileRecordedEvents, workflowDefinitionSchema } from './workflowEngine.js'

export const SHADOW_IDLE_PROMPT_MS = 12_000

const SENSITIVE_TARGET_PATTERN =
  /\b(?:password|passwd|pwd|passcode|passphrase|otp|one[ -]?time[ -]?(?:code|passcode|password)|2fa|mfa|totp|verification[ _-]?code|cvv|cvc|security[ _-]?code|secret(?:[ _-]?key)?|api[ _-]?key|access[ _-]?token|auth[ _-]?token|refresh[ _-]?token|credit[ _-]?card|debit[ _-]?card|card[ _-]?number|bank[ _-]?account|routing[ _-]?number|private[ _-]?key|ssn|social[ _-]?security)\b/i

const SENSITIVE_SELECTOR_PATTERN =
  /(?:type\s*=\s*["']?password["']?|autocomplete\s*=\s*["']?(?:current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)["']?|#(?:password|passwd|otp|cvv|cvc|apikey|api-key|secret)\b|\b(?:cc-number|cc-csc|cardnumber|card_number|api_key|apikey)\b)/i

const SENSITIVE_URL_PATTERN =
  /(?:login|log[-_]?in|signin|sign[-_]?in|oauth|bank|checkout|password|passwd|passkey|webauthn|keychain|vault|1password|bitwarden|lastpass)/i

const SENSITIVE_APP_NAMES = new Set([
  '1password',
  'bitwarden',
  'lastpass',
  'dashlane',
  'keychain access',
  'passwords',
])

const HIGH_IMPACT_TARGET_PATTERN =
  /\b(?:submit|send|delete|pay|checkout|publish|remove|transfer)\b/i

const VALID_RECORDED_KINDS: ReadonlySet<RecordedEvent['kind']> = new Set([
  'click',
  'doubleClick',
  'type',
  'scroll',
  'navigate',
  'open_app',
  'browser_tab',
  'browser_search',
])

const KNOWN_SITE_LABELS: Record<string, string> = {
  github: 'GitHub',
  youtube: 'YouTube',
  google: 'Google',
  wikipedia: 'Wikipedia',
  amazon: 'Amazon',
  reddit: 'Reddit',
  linkedin: 'LinkedIn',
  notion: 'Notion',
  linear: 'Linear',
  slack: 'Slack',
  x: 'X',
  twitter: 'Twitter',
  stackoverflow: 'Stack Overflow',
  npmjs: 'npm',
}

let shadowIdCounter = 0

function createShadowId(prefix: string, seed?: number): string {
  shadowIdCounter += 1
  const stamp = Math.max(0, Math.floor(seed ?? Date.now())).toString(36)
  const seq = shadowIdCounter.toString(36).padStart(3, '0')
  return `${prefix}-${stamp}-${seq}`
}

function sanitizeIdPart(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
  return cleaned || 'evt'
}

function truncateText(text: string, maxLength: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxLength) return trimmed
  return `${trimmed.slice(0, Math.max(1, maxLength - 3))}...`
}

function normalizeSurface(surface: RecordedEvent['surface']): 'browser' | 'mac' {
  return surface === 'mac' ? 'mac' : 'browser'
}

function formatSiteName(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return 'Web'
  const lower = trimmed.toLowerCase()
  if (KNOWN_SITE_LABELS[lower]) return KNOWN_SITE_LABELS[lower]
  if (trimmed !== lower && trimmed !== trimmed.toUpperCase()) return trimmed
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

function shortAppName(appName?: string): string {
  const trimmed = appName?.trim()
  if (!trimmed) return ''
  return trimmed
    .replace(/\s+Browser$/i, '')
    .replace(/^Google\s+Chrome$/i, 'Chrome')
    .replace(/^Microsoft\s+Edge$/i, 'Edge')
    .trim()
}

function extractDisplayHost(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return 'page'
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    const parsed = new URL(withScheme)
    return parsed.hostname.replace(/^www\./i, '') || trimmed
  } catch {
    return trimmed.replace(/^https?:\/\//i, '').split('/')[0] || trimmed
  }
}

function hostToTitle(host: string): string {
  const cleaned = host.replace(/^www\./i, '').trim()
  if (!cleaned) return 'Web'
  const parts = cleaned.split('.').filter(Boolean)
  const primary =
    parts.length >= 3 && ['app', 'docs', 'portal', 'my', 'm'].includes(parts[0].toLowerCase())
      ? parts[1]
      : parts[0]
  return formatSiteName(primary)
}

function normalizeUrlForCompare(raw: string): string {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return ''
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    const parsed = new URL(withScheme)
    const pathname = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.hostname}${pathname}${parsed.search}`
  } catch {
    return trimmed.replace(/\/+$/, '')
  }
}

function isSensitiveUrlString(candidate?: string): boolean {
  if (!candidate || !candidate.trim()) return false
  return SENSITIVE_URL_PATTERN.test(candidate)
}

function isSensitiveTargetText(candidate?: string): boolean {
  if (!candidate || !candidate.trim()) return false
  return SENSITIVE_TARGET_PATTERN.test(candidate) || SENSITIVE_SELECTOR_PATTERN.test(candidate)
}

export function isSensitiveShadowEvent(event: RecordedEvent): boolean {
  if (!event) return true

  if (
    isSensitiveTargetText(event.targetLabel) ||
    isSensitiveTargetText(event.selector) ||
    isSensitiveTargetText(event.role) ||
    isSensitiveTargetText(event.windowTitle)
  ) {
    return true
  }

  if (event.appName && SENSITIVE_APP_NAMES.has(event.appName.trim().toLowerCase())) {
    return true
  }

  if (isSensitiveUrlString(event.url) || isSensitiveUrlString(event.site)) {
    return true
  }

  if (
    (event.kind === 'navigate' || event.kind === 'browser_tab') &&
    isSensitiveUrlString(event.value)
  ) {
    return true
  }

  const textFields = [event.value, event.url, event.targetLabel, event.windowTitle]
  for (const field of textFields) {
    if (field && containsSensitiveData(field)) {
      return true
    }
  }

  return false
}

function sameTypeTarget(a: RecordedEvent, b: RecordedEvent): boolean {
  const selA = a.selector?.trim().toLowerCase()
  const selB = b.selector?.trim().toLowerCase()
  if (selA && selB) return selA === selB
  const lblA = a.targetLabel?.trim().toLowerCase()
  const lblB = b.targetLabel?.trim().toLowerCase()
  if (lblA && lblB) return lblA === lblB
  return false
}

function sameDuplicateTarget(a: RecordedEvent, b: RecordedEvent): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'navigate') {
    const targetA = normalizeUrlForCompare(a.url || a.value || a.targetLabel || '')
    const targetB = normalizeUrlForCompare(b.url || b.value || b.targetLabel || '')
    return Boolean(targetA && targetA === targetB)
  }
  if (a.kind === 'open_app') {
    const appA = (a.appName || a.targetLabel || a.value || '').trim().toLowerCase()
    const appB = (b.appName || b.targetLabel || b.value || '').trim().toLowerCase()
    return Boolean(appA && appA === appB)
  }
  if (a.kind === 'browser_tab') {
    const appA = (a.appName || '').trim().toLowerCase()
    const appB = (b.appName || '').trim().toLowerCase()
    const tabA = normalizeUrlForCompare(a.url || a.value || a.targetLabel || '')
    const tabB = normalizeUrlForCompare(b.url || b.value || b.targetLabel || '')
    return Boolean(tabA && appA === appB && tabA === tabB)
  }
  return false
}

function inferVariableHint(event: RecordedEvent): string | undefined {
  const value = event.value?.trim() ?? ''
  if (!value) return undefined

  if (event.kind === 'browser_search') {
    return 'searchQuery'
  }

  if (event.kind !== 'type') {
    return undefined
  }

  const label = `${event.targetLabel ?? ''} ${event.selector ?? ''}`.toLowerCase()
  if (/max.*price|price|budget|cost|inr|usd|rupee/i.test(label)) {
    return 'maxPrice'
  }
  if (/filter|category|tag/i.test(label)) {
    return 'filter'
  }
  if (/search/i.test(label)) {
    return 'searchQuery'
  }
  if (/query|find|keyword|lookup/i.test(label)) {
    return 'query'
  }
  if (/limit|count|qty|quantity|number|top/i.test(label) || /^\d+(?:\.\d+)?$/.test(value)) {
    return 'limit'
  }
  if (/file|filename|folder|path|document/i.test(label)) {
    return 'filename'
  }
  if (/topic|subject|title|heading/i.test(label)) {
    return 'topic'
  }

  const words = (event.targetLabel ?? '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length > 0) {
    const camel =
      words[0].toLowerCase() +
      words
        .slice(1, 3)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join('')
    if (/^[a-zA-Z][a-zA-Z0-9_]*$/.test(camel)) {
      return camel.slice(0, 32)
    }
  }

  return 'query'
}

function isHighImpactShadowEvent(event: RecordedEvent): boolean {
  if (event.kind === 'type' || event.kind === 'scroll') return false
  const haystack = `${event.targetLabel ?? ''} ${event.selector ?? ''} ${event.role ?? ''}`
  return HIGH_IMPACT_TARGET_PATTERN.test(haystack)
}

function formatStepCopy(event: RecordedEvent): { label: string; detail: string } {
  const surface = normalizeSurface(event.surface)
  const hostSuffix = event.url ? ` on ${extractDisplayHost(event.url)}` : ''

  switch (event.kind) {
    case 'type': {
      const target = event.targetLabel?.trim() || event.selector?.trim() || 'field'
      const value = event.value?.trim() ?? ''
      const label = value
        ? `Type "${truncateText(value, 40)}" in ${target}`
        : `Type in ${target}`
      const detail = value
        ? `Enter "${value}" into ${target}${hostSuffix}`
        : `Enter text into ${target}${hostSuffix}`
      return { label, detail }
    }
    case 'click': {
      const target = event.targetLabel?.trim() || event.selector?.trim() || 'element'
      const label = `Click ${target}`
      const detail = `Click "${target}"${event.selector ? ` (${event.selector})` : ''}${hostSuffix}`
      return { label, detail }
    }
    case 'doubleClick': {
      const target = event.targetLabel?.trim() || event.selector?.trim() || 'element'
      const label = `Double-click ${target}`
      const detail = `Double-click "${target}"${event.selector ? ` (${event.selector})` : ''}${hostSuffix}`
      return { label, detail }
    }
    case 'scroll': {
      const direction = event.value === 'up' ? 'up' : 'down'
      const label = `Scroll ${direction}`
      const detail = `Scroll ${direction} on ${event.targetLabel?.trim() || (event.url ? extractDisplayHost(event.url) : surface)}`
      return { label, detail }
    }
    case 'navigate': {
      const rawTarget = event.url?.trim() || event.value?.trim() || event.targetLabel?.trim() || 'page'
      const host = extractDisplayHost(rawTarget)
      return {
        label: `Navigate to ${host}`,
        detail: `Open ${rawTarget}`,
      }
    }
    case 'open_app': {
      const app = event.appName?.trim() || event.targetLabel?.trim() || event.value?.trim() || 'app'
      return {
        label: `Open ${app}`,
        detail: `Launch or focus ${app}`,
      }
    }
    case 'browser_tab': {
      const app = event.appName?.trim() || 'browser'
      const tabTarget =
        event.value?.trim() ||
        event.targetLabel?.trim() ||
        (event.url ? extractDisplayHost(event.url) : 'tab')
      return {
        label: `Switch to ${tabTarget} tab`,
        detail: `Switch to "${tabTarget}" in ${app}${event.url ? ` (${event.url})` : ''}`,
      }
    }
    case 'browser_search': {
      const site = formatSiteName(event.site?.trim() || event.targetLabel?.trim() || 'web')
      const query = event.value?.trim() ?? ''
      const label = query
        ? `Search ${site} for "${truncateText(query, 40)}"`
        : `Search ${site}`
      const detail = query
        ? `Search ${site} for "${query}"${event.appName ? ` in ${event.appName}` : ''}`
        : `Open search on ${site}${event.appName ? ` in ${event.appName}` : ''}`
      return { label, detail }
    }
  }
}

export function coalesceObservedEvents(events: RecordedEvent[]): ShadowTimelineStep[] {
  const collapsed: Array<{ baseId: string; event: RecordedEvent }> = []

  for (const event of events) {
    if (isSensitiveShadowEvent(event)) continue

    const prevEntry = collapsed[collapsed.length - 1]
    if (prevEntry) {
      const prev = prevEntry.event
      if (prev.kind === 'type' && event.kind === 'type' && sameTypeTarget(prev, event)) {
        prevEntry.event = {
          ...prev,
          ...event,
          selector: event.selector ?? prev.selector,
          targetLabel: event.targetLabel ?? prev.targetLabel,
          url: event.url ?? prev.url,
          appName: event.appName ?? prev.appName,
        }
        continue
      }

      if (
        (event.kind === 'navigate' || event.kind === 'open_app' || event.kind === 'browser_tab') &&
        sameDuplicateTarget(prev, event)
      ) {
        prevEntry.event = {
          ...prev,
          ...event,
          selector: event.selector ?? prev.selector,
          targetLabel: event.targetLabel ?? prev.targetLabel,
          url: event.url ?? prev.url,
          appName: event.appName ?? prev.appName,
          site: event.site ?? prev.site,
        }
        continue
      }
    }

    collapsed.push({ baseId: event.id, event: { ...event } })
  }

  const usedStepIds = new Set<string>()

  return collapsed.map(({ baseId, event }, index) => {
    const { label, detail } = formatStepCopy(event)
    const variableHint = inferVariableHint(event)
    const baseStepId = `shadow-step-${sanitizeIdPart(baseId)}`
    let stepId = baseStepId
    if (usedStepIds.has(stepId)) {
      stepId = `${baseStepId}-${index + 1}`
    }
    usedStepIds.add(stepId)

    const step: ShadowTimelineStep = {
      id: stepId,
      eventId: event.id,
      order: index,
      label,
      detail,
      actionKind: event.kind,
      surface: normalizeSurface(event.surface),
      requiresApproval: isHighImpactShadowEvent(event),
      included: true,
      timestamp: event.timestamp,
    }

    if (event.selector) step.selector = event.selector
    if (event.targetLabel) step.targetLabel = event.targetLabel
    if (event.value !== undefined) step.value = event.value
    if (event.url) step.url = event.url
    if (event.appName) step.appName = event.appName
    if (event.site) step.site = event.site
    if (variableHint) step.variableHint = variableHint

    return step
  })
}

function formatVariableLabel(step: ShadowTimelineStep, key: string): string {
  if (step.actionKind === 'browser_search') {
    const site = step.site?.trim() ? formatSiteName(step.site) : ''
    return site ? `${site} search query` : 'Search query'
  }
  if (step.targetLabel?.trim()) {
    return step.targetLabel.trim()
  }
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function inferSuggestedWorkflowName(
  state: ShadowSessionState,
  steps: ShadowTimelineStep[],
): string {
  const searchStep = steps.find((step) => step.actionKind === 'browser_search')
  const openAppStep = steps.find((step) => step.actionKind === 'open_app')
  const urlStep = steps.find((step) => Boolean(step.url))

  if (searchStep) {
    const site = formatSiteName(searchStep.site || searchStep.targetLabel || 'Web')
    const app = shortAppName(searchStep.appName || openAppStep?.appName || openAppStep?.targetLabel)
    return app ? `${site} Search in ${app}` : `${site} Search Workflow`
  }

  const resolvedUrl = state.targetUrl || urlStep?.url
  if (resolvedUrl) {
    const host = extractDisplayHost(resolvedUrl)
    const hostTitle = hostToTitle(host)
    const hasResearchSignals = steps.some(
      (step) =>
        step.actionKind === 'type' ||
        step.actionKind === 'browser_search' ||
        /\b(?:search|compare|filter|price|find|research)\b/i.test(
          `${step.label} ${step.targetLabel ?? ''}`,
        ),
    )
    return hasResearchSignals ? `${hostTitle} Research Flow` : `${hostTitle} Automation Flow`
  }

  if (openAppStep) {
    const app = openAppStep.appName?.trim() || openAppStep.targetLabel?.trim() || 'Desktop'
    return `${app} Workflow`
  }

  if (state.targetLabel?.trim()) {
    return `${state.targetLabel.trim()} Workflow`
  }

  return state.surface === 'mac' ? 'Desktop Automation Workflow' : 'Browser Automation Workflow'
}

export function buildShadowSuggestion(
  state: ShadowSessionState,
  now = Date.now(),
): ShadowSuggestion | null {
  const includedSteps = state.timeline
    .filter((step) => step.included !== false)
    .map((step, index) => ({ ...step, order: index }))

  if (includedSteps.length === 0) return null

  const detectedVariables: Array<{ key: string; label: string; sampleValue: string }> = []
  const seenVariableKeys = new Set<string>()

  for (const step of includedSteps) {
    if (!step.variableHint || !step.value || !step.value.trim()) continue
    if (seenVariableKeys.has(step.variableHint)) continue
    seenVariableKeys.add(step.variableHint)
    detectedVariables.push({
      key: step.variableHint,
      label: formatVariableLabel(step, step.variableHint),
      sampleValue: step.value.trim(),
    })
  }

  const stepCount = includedSteps.length
  const suggestedName = inferSuggestedWorkflowName(state, includedSteps)
  const targetUrl =
    state.targetUrl ||
    includedSteps.find((step) => step.url && /^https?:\/\//i.test(step.url))?.url
  const summary = `Observed ${stepCount} ${state.surface} step${stepCount === 1 ? '' : 's'}${
    detectedVariables.length > 0
      ? ` with ${detectedVariables.length} detected variable${detectedVariables.length === 1 ? '' : 's'}`
      : ''
  }.`

  return {
    sessionId: state.sessionId,
    suggestedName,
    summary,
    promptMessage: `I noticed you performed ${stepCount} step${stepCount === 1 ? '' : 's'}. Would you like me to save them as a workflow?`,
    surface: state.surface,
    targetUrl,
    stepCount,
    detectedVariables,
    timeline: includedSteps,
    generatedAt: now,
  }
}

export function shouldPromptShadowSuggestion(
  state: ShadowSessionState,
  now = Date.now(),
  idleThresholdMs = SHADOW_IDLE_PROMPT_MS,
): boolean {
  if (state.status !== 'observing') return false
  if (state.timeline.length < 2) return false
  if (state.lastActivityAt === null) return false
  return now - state.lastActivityAt >= idleThresholdMs
}

function toRecordedEvent(step: ShadowTimelineStep): RecordedEvent {
  const kind: RecordedEvent['kind'] = VALID_RECORDED_KINDS.has(
    step.actionKind as RecordedEvent['kind'],
  )
    ? (step.actionKind as RecordedEvent['kind'])
    : 'click'

  return {
    id: step.eventId || step.id,
    timestamp: step.timestamp,
    surface: step.surface,
    kind,
    targetLabel: step.targetLabel,
    selector: step.selector,
    value: step.value,
    url: step.url,
    appName: step.appName,
    site: step.site,
  }
}

export function compileShadowTimelineToWorkflow(input: {
  name: string
  description?: string
  timeline: ShadowTimelineStep[]
  surface?: 'browser' | 'mac'
  targetUrl?: string
}): WorkflowDefinition {
  const name = input.name.trim()
  if (!name) {
    throw new Error('Workflow name is required.')
  }

  const includedSteps = input.timeline
    .map((step, originalIndex) => ({ step, originalIndex }))
    .filter(({ step }) => step.included !== false)
    .sort((a, b) => a.step.order - b.step.order || a.originalIndex - b.originalIndex)
    .map(({ step }) => step)

  if (includedSteps.length < 1) {
    throw new Error('Select at least one step to save as a workflow.')
  }

  // Keep 1-to-1 alignment with compileRecordedEvents, which collapses consecutive
  // type events on the same target if an intervening step was excluded by the user.
  const effectiveSteps: ShadowTimelineStep[] = []
  for (const step of includedSteps) {
    const prev = effectiveSteps[effectiveSteps.length - 1]
    const prevTarget = prev?.selector || prev?.targetLabel || ''
    const currTarget = step.selector || step.targetLabel || ''
    if (
      prev &&
      prev.actionKind === 'type' &&
      step.actionKind === 'type' &&
      currTarget !== '' &&
      prevTarget.toLowerCase() === currTarget.toLowerCase()
    ) {
      effectiveSteps[effectiveSteps.length - 1] = step
    } else {
      effectiveSteps.push(step)
    }
  }

  const events = effectiveSteps.map(toRecordedEvent)
  for (const event of events) {
    if (isSensitiveShadowEvent(event)) {
      throw new Error(
        `Cannot save workflow containing sensitive step "${event.targetLabel ?? event.url ?? event.id}".`,
      )
    }
  }

  const surface = input.surface ?? effectiveSteps[0].surface
  const rawTargetUrl = input.targetUrl?.trim()
  const safeTargetUrl =
    rawTargetUrl && /^https?:\/\//i.test(rawTargetUrl) ? rawTargetUrl : undefined

  const compiled = compileRecordedEvents({
    name,
    description: input.description,
    events,
    surface,
    targetUrl: safeTargetUrl,
  })

  const rebuiltSteps: WorkflowStep[] = []
  let actionIdx = 0

  for (const step of compiled.steps) {
    if (step.kind === 'approval') {
      continue
    }

    if (step.kind === 'action') {
      const userStep = effectiveSteps[actionIdx]
      actionIdx += 1

      const customTitle = userStep?.label?.trim() || step.title
      const requiresApproval = Boolean(userStep?.requiresApproval)

      if (requiresApproval && rebuiltSteps[rebuiltSteps.length - 1]?.kind !== 'approval') {
        rebuiltSteps.push({
          id: `step-approval-${actionIdx}`,
          kind: 'approval',
          title: `Approve: ${customTitle}`,
          description: `Review current state before executing "${customTitle}".`,
          requiresApproval: true,
          position: { x: 0, y: 0 },
        })
      }

      rebuiltSteps.push({
        ...step,
        title: customTitle,
        requiresApproval,
      })
      continue
    }

    rebuiltSteps.push({ ...step })
  }

  const positionedSteps: WorkflowStep[] = rebuiltSteps.map((step, index) => ({
    ...step,
    position: { x: 60 + index * 260, y: 120 },
  }))

  const approvalPermission = 'Pause for human approval before high-impact actions'
  const permissionsSet = new Set(compiled.permissions)
  const hasApprovalGate = positionedSteps.some(
    (step) => step.kind === 'approval' || step.requiresApproval,
  )
  if (hasApprovalGate) {
    permissionsSet.add(approvalPermission)
  } else {
    permissionsSet.delete(approvalPermission)
  }
  if (permissionsSet.size === 0) {
    permissionsSet.add(
      surface === 'mac' ? 'Read visible window controls' : 'Read visible page controls',
    )
  }

  const finalWorkflow: WorkflowDefinition = {
    ...compiled,
    permissions: Array.from(permissionsSet),
    steps: positionedSteps,
  }

  return workflowDefinitionSchema.parse(finalWorkflow)
}

function createIdleShadowState(): ShadowSessionState {
  return {
    sessionId: '',
    status: 'idle',
    startedAt: null,
    lastActivityAt: null,
    surface: 'browser',
    targetLabel: null,
    targetUrl: undefined,
    rawEventCount: 0,
    timeline: [],
    suggestion: null,
  }
}

function cloneShadowState(state: ShadowSessionState): ShadowSessionState {
  return {
    ...state,
    timeline: state.timeline.map((step) => ({ ...step })),
    suggestion: state.suggestion
      ? {
          ...state.suggestion,
          detectedVariables: state.suggestion.detectedVariables.map((v) => ({ ...v })),
          timeline: state.suggestion.timeline.map((step) => ({ ...step })),
        }
      : null,
  }
}

export class ShadowSessionManager {
  private state: ShadowSessionState = createIdleShadowState()
  private rawEvents: RecordedEvent[] = []
  private readonly nowFn: () => number
  private readonly defaultIdleThresholdMs: number

  constructor(options?: { now?: () => number; idleThresholdMs?: number }) {
    this.nowFn = options?.now ?? (() => Date.now())
    this.defaultIdleThresholdMs = options?.idleThresholdMs ?? SHADOW_IDLE_PROMPT_MS
  }

  start(options?: {
    surface?: 'browser' | 'mac'
    targetLabel?: string
    targetUrl?: string
  }): ShadowSessionState {
    const now = this.nowFn()
    this.rawEvents = []
    this.state = {
      sessionId: createShadowId('shadow', now),
      status: 'observing',
      startedAt: now,
      lastActivityAt: null,
      surface: options?.surface ?? 'browser',
      targetLabel: options?.targetLabel?.trim() || null,
      targetUrl: options?.targetUrl?.trim() || undefined,
      rawEventCount: 0,
      timeline: [],
      suggestion: null,
    }
    return this.getState()
  }

  observeEvent(event: RecordedEvent): ShadowSessionState {
    if (this.state.status !== 'observing') {
      return this.getState()
    }
    if (isSensitiveShadowEvent(event)) {
      return this.getState()
    }

    this.rawEvents.push({ ...event })
    this.state.rawEventCount = this.rawEvents.length
    this.state.timeline = coalesceObservedEvents(this.rawEvents)
    this.state.lastActivityAt =
      Number.isFinite(event.timestamp) && event.timestamp > 0 ? event.timestamp : this.nowFn()

    if (!this.state.targetUrl && event.url && /^https?:\/\//i.test(event.url)) {
      this.state.targetUrl = event.url
    }
    if (!this.state.targetLabel) {
      const inferredLabel = event.appName?.trim() || event.windowTitle?.trim() || event.site?.trim()
      if (inferredLabel) {
        this.state.targetLabel = inferredLabel
      }
    }

    return this.getState()
  }

  pause(): ShadowSessionState {
    if (this.state.status === 'observing') {
      this.state.status = 'paused'
    }
    return this.getState()
  }

  resume(): ShadowSessionState {
    if (this.state.status === 'paused' || this.state.status === 'ready_to_review') {
      this.state.status = 'observing'
      this.state.suggestion = null
      if (this.state.timeline.length > 0) {
        this.state.lastActivityAt = this.nowFn()
      }
    }
    return this.getState()
  }

  finish(): ShadowSessionState {
    if (this.state.status === 'idle') {
      return this.getState()
    }
    const suggestion = buildShadowSuggestion(this.state, this.nowFn())
    if (suggestion) {
      this.state.status = 'ready_to_review'
      this.state.suggestion = suggestion
    } else {
      this.rawEvents = []
      this.state = createIdleShadowState()
    }
    return this.getState()
  }

  discard(): ShadowSessionState {
    this.rawEvents = []
    this.state = createIdleShadowState()
    return this.getState()
  }

  checkIdle(now?: number, idleThresholdMs?: number): ShadowSessionState {
    const currentNow = now ?? this.nowFn()
    const threshold = idleThresholdMs ?? this.defaultIdleThresholdMs
    if (shouldPromptShadowSuggestion(this.state, currentNow, threshold)) {
      const suggestion = buildShadowSuggestion(this.state, currentNow)
      if (suggestion) {
        this.state.status = 'ready_to_review'
        this.state.suggestion = suggestion
      }
    }
    return this.getState()
  }

  getState(): ShadowSessionState {
    return cloneShadowState(this.state)
  }
}
