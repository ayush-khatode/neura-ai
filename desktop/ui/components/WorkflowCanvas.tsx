import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  AppWindow,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  GitBranch,
  Globe,
  History,
  Layers,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type {
  WorkflowDefinition,
  WorkflowNodeKind,
  WorkflowRunEvent,
  WorkflowRunStepStatus,
  WorkflowSchedule,
  WorkflowScheduleMode,
  WorkflowStep,
  WorkflowVariable,
  WorkflowVersionSnapshot,
} from '../../core/types'
import { callBridge, callRaw, isElectron, validateWorkflowJson } from '../bridge'

type ScheduleSaveInput = {
  id?: string
  workflowId: string
  workflowName: string
  mode: 'interval' | 'daily'
  intervalMinutes?: number
  dailyTime?: string
  variables: Record<string, string>
  enabled: boolean
}

type WorkflowCanvasProps = {
  workflows: WorkflowDefinition[]
  activeWorkflowId: string | null
  onSelectWorkflow: (id: string) => void
  onWorkflowsChange: (workflows: WorkflowDefinition[], selectId?: string) => void
  runEvents: WorkflowRunEvent[]
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void
  connectedSurface?: string | null
  onDuplicateWorkflow?: (workflow: WorkflowDefinition) => Promise<void> | void
  onSaveWorkflow?: (workflow: WorkflowDefinition) => Promise<void> | void
  onPublishWorkflow?: (workflow: WorkflowDefinition) => Promise<void> | void
  schedules?: WorkflowSchedule[]
  onSaveSchedule?: (input: ScheduleSaveInput) => Promise<void>
  onToggleSchedule?: (id: string, enabled: boolean) => Promise<void>
  onDeleteSchedule?: (id: string) => Promise<void>
  pendingApproval?: { message: string; detail?: string } | null
  onApproveReplay?: () => Promise<void>
  onStopReplay?: () => Promise<void>
  versions?: WorkflowVersionSnapshot[]
  onRestoreVersion?: (version: number) => Promise<void>
}

type DryRunEntry = {
  stepId: string
  stepIndex: number
  title: string
  kind: WorkflowNodeKind
  summary: string
  detail?: string
}

const DRY_RUN_STEP_MS = 550

function buildEffectiveVariables(
  wfVariables: WorkflowVariable[],
  variableValues: Record<string, string>,
): Record<string, string> {
  const effective: Record<string, string> = {}
  for (const v of wfVariables) {
    effective[v.key] = variableValues[v.key] ?? v.defaultValue ?? ''
  }
  for (const [k, val] of Object.entries(variableValues)) {
    effective[k] = val
  }
  return effective
}

function resolveTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      return vars[key]
    }
    return match
  })
}

function formatStepDryRunReadout(
  step: WorkflowStep,
  vars: Record<string, string>,
): { summary: string; detail?: string; resolvedValue?: string } {
  const target = step.targetLabel ? resolveTemplate(step.targetLabel, vars) : undefined
  const resolvedValue = step.valueTemplate
    ? resolveTemplate(step.valueTemplate, vars)
    : step.variableKey && Object.prototype.hasOwnProperty.call(vars, step.variableKey)
      ? vars[step.variableKey]
      : undefined
  const resolvedExpected = step.expectedText ? resolveTemplate(step.expectedText, vars) : undefined
  const resolvedCondition = step.condition ? resolveTemplate(step.condition, vars) : undefined

  if (step.kind === 'input') {
    const label = target || step.title
    if (resolvedValue !== undefined) {
      return {
        summary: `${label} → "${resolvedValue}"`,
        detail: step.variableKey ? `Binds {{${step.variableKey}}}` : step.description,
        resolvedValue,
      }
    }
    return { summary: step.title, detail: step.description }
  }

  if (step.actionKind === 'open_app') {
    const app = target || resolvedValue || 'Desktop App'
    return { summary: `Open app → "${app}"`, detail: step.description, resolvedValue: app }
  }

  if (step.actionKind === 'browser_tab') {
    const site = target || resolvedValue || 'Active Browser'
    return { summary: `Switch tab → "${site}"`, detail: step.description, resolvedValue: site }
  }

  if (step.actionKind === 'browser_search') {
    const query = resolvedValue ?? ''
    return {
      summary: `${target || 'Browser Search'} → "${query}"`,
      detail: step.description,
      resolvedValue: query,
    }
  }

  if (resolvedValue !== undefined) {
    const label = target || step.title
    return {
      summary: `${label} → "${resolvedValue}"`,
      detail: step.actionKind
        ? `Simulated ${step.actionKind}${step.selector ? ` (${step.selector})` : ''}`
        : step.description,
      resolvedValue,
    }
  }

  if (step.kind === 'approval' || step.requiresApproval) {
    return {
      summary: `Approval gate: ${target || step.title}`,
      detail: 'Pauses for explicit operator approval before continuing.',
    }
  }

  if (step.kind === 'condition') {
    return {
      summary: `Check condition: ${resolvedCondition || step.title}`,
      detail: resolvedExpected ? `Expects "${resolvedExpected}"` : step.description,
    }
  }

  if (step.kind === 'verify') {
    return {
      summary: resolvedExpected
        ? `Verify "${resolvedExpected}"`
        : `Verify ${target || step.title}`,
      detail: target ? `Target: ${target}` : step.description,
    }
  }

  if (step.actionKind === 'scroll') {
    return {
      summary: `Scroll ${step.direction ?? 'down'}${target ? ` on ${target}` : ''}`,
      detail: step.description,
    }
  }

  if (target) {
    return {
      summary: `${step.actionKind ? `${step.actionKind} ` : ''}${target}`,
      detail: step.selector ? `Selector: ${step.selector}` : step.description,
    }
  }

  return { summary: step.title, detail: step.description }
}

const NODE_WIDTH = 248
const NODE_HEIGHT = 122

const KIND_META: Record<
  WorkflowNodeKind,
  { label: string; colorClass: string; icon: typeof SlidersHorizontal }
> = {
  input: { label: 'Input', colorClass: 'node-kind--input', icon: SlidersHorizontal },
  action: { label: 'Action', colorClass: 'node-kind--action', icon: MousePointerClick },
  condition: { label: 'Condition', colorClass: 'node-kind--condition', icon: GitBranch },
  approval: { label: 'Approval', colorClass: 'node-kind--approval', icon: ShieldAlert },
  verify: { label: 'Verify', colorClass: 'node-kind--verify', icon: CheckCircle2 },
}

const NODE_KINDS: WorkflowNodeKind[] = ['input', 'action', 'condition', 'approval', 'verify']

const DESKTOP_ACTION_META: Partial<
  Record<
    NonNullable<WorkflowStep['actionKind']>,
    { label: string; pillClass: string; icon: typeof AppWindow }
  >
> = {
  open_app: { label: 'Open App', pillClass: 'pill-violet', icon: AppWindow },
  browser_tab: { label: 'Browser Tab', pillClass: 'pill-cyan', icon: Globe },
  browser_search: { label: 'Browser Search', pillClass: 'pill-emerald', icon: Search },
}

function createDefaultStep(kind: WorkflowNodeKind, index: number): WorkflowStep {
  const col = index % 3
  const row = Math.floor(index / 3)
  const titles: Record<WorkflowNodeKind, string> = {
    input: 'Workflow Variable Input',
    action: 'Click / Type Control',
    condition: 'Evaluate Condition',
    approval: 'Require Human Approval',
    verify: 'Verify Result State',
  }
  return {
    id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    kind,
    title: titles[kind],
    description:
      kind === 'approval'
        ? 'Pause replay and require operator approval before proceeding.'
        : kind === 'verify'
          ? 'Verify expected text or control state after execution.'
          : 'Configure step target and behavior in the Node Inspector.',
    actionKind: kind === 'action' || kind === 'approval' ? 'click' : undefined,
    requiresApproval: kind === 'approval',
    position: {
      x: 48 + col * 296,
      y: 64 + row * 196,
    },
  }
}

const SCHEDULE_INTERVAL_PRESETS = [15, 60, 360] as const

function formatNextRun(nextRunAt: number, enabled: boolean): string {
  if (!enabled) return 'Paused'
  if (!Number.isFinite(nextRunAt) || nextRunAt <= 0) return 'Pending'
  const date = new Date(nextRunAt)
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (sameDay) return `Today ${timeStr}`
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${timeStr}`
}

export function WorkflowCanvas({
  workflows,
  activeWorkflowId,
  onSelectWorkflow,
  onWorkflowsChange,
  runEvents,
  onNotify,
  connectedSurface,
  onDuplicateWorkflow,
  onSaveWorkflow,
  onPublishWorkflow,
  schedules,
  onSaveSchedule,
  onToggleSchedule,
  onDeleteSchedule,
  pendingApproval,
  onApproveReplay,
  onStopReplay,
  versions,
  onRestoreVersion,
}: WorkflowCanvasProps) {
  const active = useMemo(
    () => workflows.find((w) => w.id === activeWorkflowId) ?? workflows[0] ?? null,
    [workflows, activeWorkflowId],
  )

  const [draft, setDraft] = useState<WorkflowDefinition | null>(active)
  const [dirty, setDirty] = useState(false)
  const [selectedStepId, setSelectedStepId] = useState<string | null>(
    active?.steps[0]?.id ?? null,
  )
  const [zoom, setZoom] = useState(1)
  const [addKind, setAddKind] = useState<WorkflowNodeKind>('action')
  const [rightTab, setRightTab] = useState<'inspector' | 'replay'>('inspector')
  const [variableValues, setVariableValues] = useState<Record<string, string>>({})
  const [replaying, setReplaying] = useState(false)
  const [dryRunning, setDryRunning] = useState(false)
  const [dryRunIndex, setDryRunIndex] = useState<number | null>(null)
  const [dryRunLog, setDryRunLog] = useState<DryRunEntry[]>([])
  const [dryRunComplete, setDryRunComplete] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [scheduleMode, setScheduleMode] = useState<WorkflowScheduleMode>('interval')
  const [scheduleIntervalMinutes, setScheduleIntervalMinutes] = useState<number>(60)
  const [scheduleDailyTime, setScheduleDailyTime] = useState<string>('09:00')
  const [savingSchedule, setSavingSchedule] = useState(false)
  const [busyScheduleId, setBusyScheduleId] = useState<string | null>(null)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null)

  const dryRunTimerRef = useRef<number | null>(null)
  const dragRef = useRef<{
    stepId: string
    startClientX: number
    startClientY: number
    origX: number
    origY: number
  } | null>(null)

  function clearDryRunTimer() {
    if (dryRunTimerRef.current !== null) {
      window.clearTimeout(dryRunTimerRef.current)
      dryRunTimerRef.current = null
    }
  }

  function stopDryRun(clearLog = false) {
    clearDryRunTimer()
    setDryRunning(false)
    setDryRunIndex(null)
    if (clearLog) {
      setDryRunLog([])
      setDryRunComplete(false)
    }
  }

  useEffect(() => {
    return () => {
      clearDryRunTimer()
    }
  }, [])

  useEffect(() => {
    stopDryRun(true)
    setPublishOpen(false)
    setPublishError(null)
    setVersionsOpen(false)
    setDraft(active)
    setDirty(false)
    setSelectedStepId(active?.steps[0]?.id ?? null)
    if (active) {
      const defaults: Record<string, string> = {}
      active.variables.forEach((v) => {
        defaults[v.key] = v.defaultValue
      })
      setVariableValues(defaults)
      setRenameValue(active.name)
    }
  }, [active?.id, active?.updatedAt])

  const stepStatusMap = useMemo(() => {
    const map = new Map<string, WorkflowRunEvent>()
    if (!draft) return map
    for (const evt of runEvents) {
      if (evt.workflowId === draft.id) {
        map.set(evt.stepId, evt)
      }
    }
    return map
  }, [runEvents, draft])

  const activeRunEvents = useMemo(
    () => (draft ? runEvents.filter((e) => e.workflowId === draft.id) : []),
    [runEvents, draft],
  )

  const selectedStepIndex = useMemo(
    () => (draft && selectedStepId ? draft.steps.findIndex((s) => s.id === selectedStepId) : -1),
    [draft, selectedStepId],
  )

  const selectedStep = useMemo(
    () => (selectedStepIndex >= 0 && draft ? draft.steps[selectedStepIndex] : null),
    [draft, selectedStepIndex],
  )

  const effectiveVariables = useMemo(
    () => (draft ? buildEffectiveVariables(draft.variables, variableValues) : {}),
    [draft, variableValues],
  )

  const workflowSchedules = useMemo(
    () => (draft && schedules ? schedules.filter((s) => s.workflowId === draft.id) : []),
    [draft, schedules],
  )

  async function handleSaveSchedule() {
    if (!draft) return
    if (!onSaveSchedule) {
      onNotify('Background scheduler is not connected in this session yet.', 'info')
      return
    }
    const cleanMinutes = Math.max(1, Math.min(10080, Math.round(scheduleIntervalMinutes || 60)))
    const cleanTime = /^\d{2}:\d{2}$/.test(scheduleDailyTime) ? scheduleDailyTime : '09:00'
    setSavingSchedule(true)
    try {
      await onSaveSchedule({
        workflowId: draft.id,
        workflowName: draft.name,
        mode: scheduleMode,
        intervalMinutes: scheduleMode === 'interval' ? cleanMinutes : undefined,
        dailyTime: scheduleMode === 'daily' ? cleanTime : undefined,
        variables: effectiveVariables,
        enabled: true,
      })
      onNotify(
        scheduleMode === 'interval'
          ? `Scheduled “${draft.name}” every ${cleanMinutes}m.`
          : `Scheduled “${draft.name}” daily at ${cleanTime}.`,
        'success',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save schedule.', 'error')
    } finally {
      setSavingSchedule(false)
    }
  }

  async function handleToggleScheduleItem(item: WorkflowSchedule) {
    if (!onToggleSchedule) return
    setBusyScheduleId(item.id)
    try {
      await onToggleSchedule(item.id, !item.enabled)
      onNotify(
        item.enabled ? `Paused schedule for “${item.workflowName}”.` : `Resumed schedule for “${item.workflowName}”.`,
        'info',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update schedule.', 'error')
    } finally {
      setBusyScheduleId(null)
    }
  }

  async function handleDeleteScheduleItem(item: WorkflowSchedule) {
    if (!onDeleteSchedule) return
    setBusyScheduleId(item.id)
    try {
      await onDeleteSchedule(item.id)
      onNotify(`Removed schedule for “${item.workflowName}”.`, 'info')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete schedule.', 'error')
    } finally {
      setBusyScheduleId(null)
    }
  }

  const liveVariablePreviews = useMemo(() => {
    if (!draft) return []
    const templatePattern = /\{\{\s*[a-zA-Z0-9_.-]+\s*\}\}/
    return draft.steps
      .map((step, index) => {
        const hasTemplate =
          Boolean(step.valueTemplate) ||
          Boolean(step.variableKey) ||
          Boolean(step.targetLabel && templatePattern.test(step.targetLabel)) ||
          Boolean(step.expectedText && templatePattern.test(step.expectedText)) ||
          Boolean(step.condition && templatePattern.test(step.condition))
        if (!hasTemplate) return null
        const readout = formatStepDryRunReadout(step, effectiveVariables)
        return {
          stepId: step.id,
          stepIndex: index,
          title: step.title,
          template:
            step.valueTemplate ||
            (step.variableKey ? `{{${step.variableKey}}}` : step.targetLabel || step.expectedText || step.condition || ''),
          summary: readout.summary,
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
  }, [draft, effectiveVariables])

  function mutateDraft(updater: (wf: WorkflowDefinition) => WorkflowDefinition) {
    setDraft((prev) => {
      if (!prev) return prev
      const next = updater(prev)
      setDirty(true)
      return next
    })
  }

  function updateStep(stepId: string, patch: Partial<WorkflowStep>) {
    mutateDraft((wf) => ({
      ...wf,
      steps: wf.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
    }))
  }

  function handleAddStep() {
    if (!draft) return
    const nextStep = createDefaultStep(addKind, draft.steps.length)
    mutateDraft((wf) => ({ ...wf, steps: [...wf.steps, nextStep] }))
    setSelectedStepId(nextStep.id)
    setRightTab('inspector')
  }

  function handleDeleteStep() {
    if (!draft || !selectedStepId) return
    if (draft.steps.length <= 1) {
      onNotify('A workflow must contain at least one step.', 'error')
      return
    }
    const idx = draft.steps.findIndex((s) => s.id === selectedStepId)
    const remaining = draft.steps.filter((s) => s.id !== selectedStepId)
    mutateDraft((wf) => ({ ...wf, steps: remaining }))
    setSelectedStepId(remaining[Math.max(0, idx - 1)]?.id ?? null)
  }

  function handleMoveStep(direction: 'up' | 'down') {
    if (!draft || selectedStepIndex < 0) return
    const targetIndex = direction === 'up' ? selectedStepIndex - 1 : selectedStepIndex + 1
    if (targetIndex < 0 || targetIndex >= draft.steps.length) return
    mutateDraft((wf) => {
      const nextSteps = [...wf.steps]
      const [moved] = nextSteps.splice(selectedStepIndex, 1)
      nextSteps.splice(targetIndex, 0, moved)
      return {
        ...wf,
        steps: nextSteps.map((step, i) => ({
          ...step,
          position: {
            x: 48 + (i % 3) * 296,
            y: 64 + Math.floor(i / 3) * 196,
          },
        })),
      }
    })
  }

  function handleToggleDryRun() {
    if (!draft || draft.steps.length === 0) return
    if (dryRunning) {
      stopDryRun(false)
      onNotify('Dry-run preview stopped.', 'info')
      return
    }

    clearDryRunTimer()
    const stepsSnapshot = draft.steps
    const varsSnapshot = buildEffectiveVariables(draft.variables, variableValues)

    setDryRunning(true)
    setDryRunComplete(false)
    setDryRunLog([])
    setDryRunIndex(0)

    const advance = (idx: number) => {
      const step = stepsSnapshot[idx]
      if (!step) {
        clearDryRunTimer()
        setDryRunning(false)
        setDryRunIndex(null)
        setDryRunComplete(true)
        onNotify(
          `Dry-run complete (${stepsSnapshot.length} steps simulated — no browser or OS actions executed).`,
          'success',
        )
        return
      }

      const readout = formatStepDryRunReadout(step, varsSnapshot)
      setDryRunIndex(idx)
      setSelectedStepId(step.id)
      setDryRunLog((prev) => [
        ...prev,
        {
          stepId: step.id,
          stepIndex: idx,
          title: step.title,
          kind: step.kind,
          summary: readout.summary,
          detail: readout.detail,
        },
      ])

      dryRunTimerRef.current = window.setTimeout(() => {
        advance(idx + 1)
      }, DRY_RUN_STEP_MS)
    }

    advance(0)
  }

  async function handlePublishConfirm() {
    if (!draft || !onPublishWorkflow) return
    setPublishing(true)
    setPublishError(null)
    try {
      await onPublishWorkflow({
        ...draft,
        updatedAt: Date.now(),
      })
      setPublishOpen(false)
      onNotify(`Published “${draft.name}” to Community Marketplace.`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to publish workflow.'
      setPublishError(msg)
      onNotify(msg, 'error')
    } finally {
      setPublishing(false)
    }
  }

  const sortedVersions = useMemo(
    () =>
      versions ? [...versions].sort((a, b) => b.version - a.version || b.savedAt - a.savedAt) : [],
    [versions],
  )

  async function handleRestoreVersionClick(version: number) {
    if (!onRestoreVersion) return
    setRestoringVersion(version)
    try {
      await onRestoreVersion(version)
      setVersionsOpen(false)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to restore version.', 'error')
    } finally {
      setRestoringVersion(null)
    }
  }

  async function handleSave() {
    if (!draft) return
    try {
      const saved = await callBridge({ kind: 'saveWorkflow', workflow: draft })
      const updatedList = workflows.some((w) => w.id === saved.id)
        ? workflows.map((w) => (w.id === saved.id ? saved : w))
        : [saved, ...workflows]
      onWorkflowsChange(updatedList, saved.id)
      setDirty(false)
      onNotify(`Saved workflow “${saved.name}”.`, 'success')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save workflow.', 'error')
    }
  }

  async function handleDuplicate() {
    if (!draft) return
    const now = Date.now()
    const copy: WorkflowDefinition = {
      ...draft,
      id: `wf-copy-${now}`,
      name: `${draft.name} (Copy)`,
      version: 1,
      runCount: 0,
      source: 'recorded',
      createdAt: now,
      updatedAt: now,
      permissions: [...draft.permissions],
      variables: draft.variables.map((v) => ({ ...v })),
      steps: draft.steps.map((s) => ({ ...s, position: { ...s.position } })),
    }
    try {
      if (onDuplicateWorkflow) {
        await onDuplicateWorkflow(copy)
        onNotify(`Duplicated workflow as “${copy.name}”.`, 'success')
      } else if (onSaveWorkflow) {
        await onSaveWorkflow(copy)
        onNotify(`Duplicated workflow as “${copy.name}”.`, 'success')
      } else {
        const saved = await callBridge({ kind: 'saveWorkflow', workflow: copy })
        onWorkflowsChange([saved, ...workflows], saved.id)
        onNotify(`Duplicated workflow as “${saved.name}”.`, 'success')
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Duplicate failed.', 'error')
    }
  }

  async function handleDeleteWorkflow() {
    if (!draft) return
    try {
      await callRaw({ kind: 'deleteWorkflow', id: draft.id })
      const next = workflows.filter((w) => w.id !== draft.id)
      onWorkflowsChange(next, next[0]?.id)
      onNotify(`Deleted workflow “${draft.name}”.`, 'info')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'error')
    }
  }

  async function handleExport() {
    if (!draft) return
    try {
      let json: string
      if (dirty) {
        json = JSON.stringify(draft, null, 2)
      } else {
        json = await callBridge({ kind: 'exportWorkflow', id: draft.id })
      }
      try {
        await navigator.clipboard.writeText(json)
      } catch {
        // Clipboard permission optional
      }
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${draft.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'workflow'}.neura.json`
      a.click()
      URL.revokeObjectURL(url)
      onNotify('Exported workflow JSON (downloaded & copied to clipboard).', 'success')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed.', 'error')
    }
  }

  async function handleImportConfirm() {
    setImportError(null)
    try {
      // Client-side pre-check so malicious JSON is rejected immediately with clear messaging
      validateWorkflowJson(importText)
      const imported = await callBridge({ kind: 'importWorkflow', json: importText })
      onWorkflowsChange([imported, ...workflows], imported.id)
      setImportOpen(false)
      setImportText('')
      onNotify(`Imported workflow “${imported.name}”.`, 'success')
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid workflow JSON.')
    }
  }

  function handleAutoLayout() {
    mutateDraft((wf) => ({
      ...wf,
      steps: wf.steps.map((step, i) => ({
        ...step,
        position: {
          x: 48 + (i % 3) * 296,
          y: 64 + Math.floor(i / 3) * 196,
        },
      })),
    }))
    setZoom(1)
  }

  async function handleReplay() {
    if (!draft) return
    setRightTab('replay')
    setReplaying(true)
    try {
      let targetWorkflow = draft
      if (dirty) {
        targetWorkflow = await callBridge({ kind: 'saveWorkflow', workflow: draft })
        const updatedList = workflows.map((w) => (w.id === targetWorkflow.id ? targetWorkflow : w))
        onWorkflowsChange(updatedList, targetWorkflow.id)
        setDirty(false)
      }
      await callRaw({
        kind: 'replayWorkflow',
        workflowId: targetWorkflow.id,
        workflow: targetWorkflow,
        variables: variableValues,
        images: false,
      })
      onNotify(`Replay started for “${targetWorkflow.name}”.`, 'success')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Replay failed.', 'error')
    } finally {
      setReplaying(false)
    }
  }

  function handlePointerDownNode(e: React.PointerEvent, step: WorkflowStep) {
    e.stopPropagation()
    setSelectedStepId(step.id)
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    dragRef.current = {
      stepId: step.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: step.position.x,
      origY: step.position.y,
    }
  }

  function handlePointerMoveNode(e: React.PointerEvent) {
    const drag = dragRef.current
    if (!drag) return
    const dx = (e.clientX - drag.startClientX) / zoom
    const dy = (e.clientY - drag.startClientY) / zoom
    const nextX = Math.max(16, Math.round(drag.origX + dx))
    const nextY = Math.max(16, Math.round(drag.origY + dy))
    updateStep(drag.stepId, { position: { x: nextX, y: nextY } })
  }

  function handlePointerUpNode(e: React.PointerEvent) {
    if (!dragRef.current) return
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {
      // Ignore release mismatch
    }
    dragRef.current = null
  }

  function addVariable() {
    if (!draft) return
    const idx = draft.variables.length + 1
    const v: WorkflowVariable = {
      key: `param_${idx}`,
      label: `Parameter ${idx}`,
      defaultValue: '',
    }
    mutateDraft((wf) => ({ ...wf, variables: [...wf.variables, v] }))
    setVariableValues((prev) => ({ ...prev, [v.key]: '' }))
  }

  function updateVariable(index: number, patch: Partial<WorkflowVariable>) {
    if (!draft) return
    const oldKey = draft.variables[index]?.key
    mutateDraft((wf) => ({
      ...wf,
      variables: wf.variables.map((v, i) => (i === index ? { ...v, ...patch } : v)),
    }))
    if (patch.key && oldKey && patch.key !== oldKey) {
      setVariableValues((prev) => {
        const next = { ...prev }
        next[patch.key!] = prev[oldKey] ?? ''
        delete next[oldKey]
        return next
      })
    }
  }

  function removeVariable(index: number) {
    mutateDraft((wf) => ({
      ...wf,
      variables: wf.variables.filter((_, i) => i !== index),
    }))
  }

  function createBlankWorkflow() {
    const now = Date.now()
    const fresh: WorkflowDefinition = {
      id: `wf-${now}`,
      name: 'New Automated Workflow',
      description: 'Visual workflow authored in NEURA Studio.',
      surface: 'browser',
      category: 'custom',
      version: 1,
      author: 'You',
      permissions: ['user-approved-execution'],
      variables: [{ key: 'query', label: 'Query', defaultValue: '' }],
      steps: [
        createDefaultStep('input', 0),
        createDefaultStep('action', 1),
        createDefaultStep('verify', 2),
      ],
      createdAt: now,
      updatedAt: now,
      runCount: 0,
      source: 'recorded',
    }
    callBridge({ kind: 'saveWorkflow', workflow: fresh })
      .then((saved) => {
        onWorkflowsChange([saved, ...workflows], saved.id)
        onNotify('Created new workflow.', 'success')
      })
      .catch((err) => onNotify(err instanceof Error ? err.message : 'Failed to create workflow.', 'error'))
  }

  const canvasBounds = useMemo(() => {
    if (!draft || draft.steps.length === 0) return { width: 1000, height: 520 }
    let maxX = 960
    let maxY = 500
    for (const s of draft.steps) {
      maxX = Math.max(maxX, s.position.x + NODE_WIDTH + 120)
      maxY = Math.max(maxY, s.position.y + NODE_HEIGHT + 120)
    }
    return { width: maxX, height: maxY }
  }, [draft])

  if (!draft) {
    return (
      <div className="glass-panel empty-state" data-testid="workflow-canvas">
        <Layers size={36} className="text-violet" />
        <h3>No workflows yet</h3>
        <p>Record a demonstration with Teach Once above, import JSON, or create a workflow from scratch.</p>
        <div className="row gap-sm">
          <button type="button" className="btn btn-primary" onClick={createBlankWorkflow}>
            <Plus size={15} /> Create Blank Workflow
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setImportOpen(true)}
            data-testid="workflow-import-btn"
          >
            <Upload size={15} /> Import JSON
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="studio-container" data-testid="workflow-canvas">
      {/* Studio Toolbar */}
      <div className="studio-toolbar glass-panel">
        <div className="studio-toolbar-left">
          <select
            className="select-input studio-wf-select"
            value={draft.id}
            onChange={(e) => onSelectWorkflow(e.target.value)}
            aria-label="Select workflow"
            data-testid="workflow-selector"
          >
            {workflows.map((wf) => (
              <option key={wf.id} value={wf.id}>
                {wf.name} ({wf.steps.length} steps)
              </option>
            ))}
          </select>

          {renaming ? (
            <form
              className="row gap-xs"
              onSubmit={(e) => {
                e.preventDefault()
                if (renameValue.trim()) {
                  mutateDraft((wf) => ({ ...wf, name: renameValue.trim() }))
                }
                setRenaming(false)
              }}
            >
              <input
                className="text-input compact"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                autoFocus
                aria-label="Workflow name"
              />
              <button type="submit" className="btn btn-primary btn-xs">
                Apply
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => setRenaming(false)}
              >
                <X size={13} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setRenameValue(draft.name)
                setRenaming(true)
              }}
            >
              Rename
            </button>
          )}

          <button type="button" className="btn btn-ghost btn-sm" onClick={createBlankWorkflow}>
            <Plus size={14} /> New
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleDuplicate}
            data-testid="workflow-duplicate-btn"
          >
            <Copy size={14} /> Duplicate
          </button>
        </div>

        <div className="studio-toolbar-right">
          <div className="add-step-group">
            <select
              className="select-input compact"
              value={addKind}
              onChange={(e) => setAddKind(e.target.value as WorkflowNodeKind)}
              aria-label="Node kind to add"
            >
              {NODE_KINDS.map((k) => (
                <option key={k} value={k}>
                  + {KIND_META[k].label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleAddStep}
              data-testid="workflow-add-step"
            >
              <Plus size={14} /> Add Step
            </button>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleDeleteStep}
            disabled={!selectedStepId || draft.steps.length <= 1}
            title="Delete selected step"
          >
            <Trash2 size={14} /> Delete Step
          </button>

          <div className="toolbar-divider" />

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setImportOpen(true)}
            data-testid="workflow-import-btn"
          >
            <Upload size={14} /> Import
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleExport}
            data-testid="workflow-export-btn"
          >
            <Download size={14} /> Export
          </button>
          {onPublishWorkflow && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setPublishError(null)
                setPublishOpen(true)
              }}
              data-testid="workflow-publish-btn"
            >
              <Globe size={14} /> Publish
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${versionsOpen ? 'btn-secondary' : 'btn-ghost'}`}
            onClick={() => setVersionsOpen((open) => !open)}
            title="View workflow version history & restore snapshots"
            data-testid="workflow-versions-btn"
          >
            <History size={14} />{' '}
            {sortedVersions.length > 0 ? `History (${sortedVersions.length})` : `v${draft.version}`}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${dirty ? 'btn-primary' : 'btn-secondary'}`}
            onClick={handleSave}
            data-testid="workflow-save-btn"
          >
            <Save size={14} /> {dirty ? 'Save*' : 'Saved'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${dryRunning ? 'btn-danger-ghost' : 'btn-secondary'}`}
            onClick={handleToggleDryRun}
            disabled={replaying || draft.steps.length === 0}
            data-testid="workflow-dryrun-btn"
          >
            {dryRunning ? <Square size={13} /> : <Eye size={14} />}
            {dryRunning ? 'Stop Dry-Run' : 'Dry-Run'}
          </button>
          <button
            type="button"
            className="btn btn-emerald btn-sm"
            onClick={handleReplay}
            disabled={replaying || dryRunning}
            data-testid="workflow-replay-btn"
          >
            <Play size={14} /> {replaying ? 'Replaying…' : 'Replay Workflow'}
          </button>
        </div>
      </div>

      {/* Version History Strip */}
      {versionsOpen && (
        <section
          className="glass-panel panel-pad stack-xs"
          data-testid="workflow-versions-panel"
        >
          <div className="row-between gap-sm wrap">
            <div className="row gap-xs">
              <History size={14} className="text-violet" />
              <strong style={{ fontSize: 13 }}>Version History · {draft.name}</strong>
              <span className="pill pill-muted">Current v{draft.version}</span>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setVersionsOpen(false)}
              aria-label="Close version history"
            >
              <X size={14} />
            </button>
          </div>
          {sortedVersions.length === 0 ? (
            <p className="muted-small">
              No saved snapshots recorded yet. Click Save to capture v{draft.version} in history.
            </p>
          ) : (
            <div
              className="stack-xs"
              style={{ maxHeight: 196, overflowY: 'auto', paddingTop: 2 }}
            >
              {sortedVersions.map((snap) => {
                const isRestoring = restoringVersion === snap.version
                const savedLabel = new Date(snap.savedAt).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
                return (
                  <div
                    key={`${snap.workflowId}-v${snap.version}-${snap.savedAt}`}
                    className="row-between gap-sm wrap"
                    style={{
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-subtle)',
                    }}
                    data-testid={`workflow-version-row-v${snap.version}`}
                  >
                    <div className="row gap-xs wrap" style={{ minWidth: 0, flex: 1 }}>
                      <span className="pill pill-violet mono-small">v{snap.version}</span>
                      <span className="mono-small muted-small">{savedLabel}</span>
                      <span style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                        {snap.note || 'Saved snapshot'}
                      </span>
                      <span className="pill pill-muted">
                        {snap.snapshot.steps.length} steps
                      </span>
                    </div>
                    {onRestoreVersion && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        disabled={restoringVersion !== null}
                        onClick={() => void handleRestoreVersionClick(snap.version)}
                        data-testid={`workflow-restore-v${snap.version}`}
                      >
                        <RotateCcw size={12} /> {isRestoring ? 'Restoring…' : 'Restore'}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* Inline Replay Approval Banner */}
      {pendingApproval && (
        <section
          className="approval-card approval-card--compact"
          data-testid="studio-replay-approval"
        >
          <div className="row-between gap-sm wrap">
            <div className="row gap-sm">
              <ShieldAlert size={20} className="text-amber" />
              <div>
                <strong className="approval-title">Workflow Replay Requires Approval</strong>
                <p className="approval-message">{pendingApproval.message}</p>
              </div>
            </div>
            <div className="row gap-xs">
              {onApproveReplay && (
                <button
                  type="button"
                  className="btn btn-emerald btn-sm"
                  onClick={() => void onApproveReplay()}
                  data-testid="studio-replay-approve-btn"
                >
                  <Check size={14} /> Approve &amp; Continue
                </button>
              )}
              {onStopReplay && (
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  onClick={() => void onStopReplay()}
                  data-testid="studio-replay-stop-btn"
                >
                  <Square size={13} /> Stop
                </button>
              )}
            </div>
          </div>
          {pendingApproval.detail && (
            <pre className="approval-detail">{pendingApproval.detail}</pre>
          )}
        </section>
      )}

      {/* Main Split: Node Canvas + Right Inspector */}
      <div className="studio-workspace">
        <div className="canvas-viewport glass-panel">
          <div className="canvas-hud-top">
            <div className="row gap-xs wrap">
              <span className="pill canvas-badge-surface">{draft.surface.toUpperCase()}</span>
              <span className="pill canvas-badge-meta">{draft.steps.length} nodes</span>
              <span className="pill canvas-badge-meta">v{draft.version}</span>
              {draft.variables.length > 0 && (
                <span className="pill canvas-badge-vars">{draft.variables.length} vars</span>
              )}
            </div>
            <div className="canvas-zoom-controls">
              <button
                type="button"
                className="icon-btn canvas-zoom-btn"
                onClick={() => setZoom((z) => Math.max(0.55, +(z - 0.1).toFixed(2)))}
                title="Zoom out"
              >
                <ZoomOut size={14} />
              </button>
              <span className="zoom-readout">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                className="icon-btn canvas-zoom-btn"
                onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))}
                title="Zoom in"
              >
                <ZoomIn size={14} />
              </button>
              <button
                type="button"
                className="icon-btn canvas-zoom-btn"
                onClick={handleAutoLayout}
                title="Auto-layout & reset zoom"
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>

          <div className="canvas-scroll-area">
            <div
              className="canvas-stage"
              style={{
                width: canvasBounds.width * zoom,
                height: canvasBounds.height * zoom,
              }}
            >
              <div
                className="canvas-transform"
                style={{
                  width: canvasBounds.width,
                  height: canvasBounds.height,
                  transform: `scale(${zoom})`,
                  transformOrigin: '0 0',
                }}
              >
                {/* Cubic Bézier Edge Layer */}
                <svg
                  className="canvas-edges"
                  width={canvasBounds.width}
                  height={canvasBounds.height}
                >
                  <defs>
                    <linearGradient id="edge-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.85" />
                      <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.85" />
                    </linearGradient>
                    <marker
                      id="edge-arrow"
                      markerWidth="8"
                      markerHeight="8"
                      refX="6"
                      refY="4"
                      orient="auto"
                    >
                      <path d="M 0 1 L 7 4 L 0 7 Z" fill="#a78bfa" />
                    </marker>
                  </defs>
                  {draft.steps.slice(0, -1).map((from, idx) => {
                    const to = draft.steps[idx + 1]
                    const x1 = from.position.x + NODE_WIDTH
                    const y1 = from.position.y + NODE_HEIGHT / 2
                    const x2 = to.position.x
                    const y2 = to.position.y + NODE_HEIGHT / 2
                    const dx = Math.max(70, Math.abs(x2 - x1) * 0.45)
                    const pathD =
                      x2 >= x1 - 24
                        ? `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
                        : `M ${from.position.x + NODE_WIDTH / 2} ${from.position.y + NODE_HEIGHT} C ${from.position.x + NODE_WIDTH / 2} ${from.position.y + NODE_HEIGHT + 70}, ${to.position.x + NODE_WIDTH / 2} ${to.position.y - 70}, ${to.position.x + NODE_WIDTH / 2} ${to.position.y}`
                    const toStatus = stepStatusMap.get(to.id)?.status
                    const isDryRunEdgeFlowing = dryRunning && dryRunIndex === idx + 1
                    const isDryRunEdgeDone =
                      (dryRunning && dryRunIndex !== null && idx + 1 < dryRunIndex) ||
                      (dryRunComplete && dryRunLog.some((entry) => entry.stepId === to.id))
                    const isFlowing =
                      toStatus === 'running' || toStatus === 'approval' || isDryRunEdgeFlowing
                    const isVerified =
                      toStatus === 'verified' || toStatus === 'recovered' || isDryRunEdgeDone
                    return (
                      <g key={`${from.id}->${to.id}`}>
                        <path
                          d={pathD}
                          className={`canvas-edge-path ${isFlowing ? 'canvas-edge-path--active' : ''} ${isVerified ? 'canvas-edge-path--done' : ''}`}
                          stroke={isVerified ? '#10b981' : 'url(#edge-grad)'}
                          markerEnd="url(#edge-arrow)"
                        />
                        {isFlowing && (
                          <path
                            d={pathD}
                            className="canvas-edge-pulse"
                            stroke="#22d3ee"
                          />
                        )}
                      </g>
                    )
                  })}
                </svg>

                {/* Draggable Node Cards */}
                {draft.steps.map((step, index) => {
                  const meta = KIND_META[step.kind]
                  const Icon = meta.icon
                  const desktopAction = step.actionKind
                    ? DESKTOP_ACTION_META[step.actionKind]
                    : undefined
                  const DesktopActionIcon = desktopAction?.icon
                  const isSelected = step.id === selectedStepId
                  const runEvt = stepStatusMap.get(step.id)
                  const status: WorkflowRunStepStatus | undefined = runEvt?.status
                  const isDryRunActive = dryRunning && dryRunIndex === index
                  const isDryRunDone =
                    (dryRunning && dryRunIndex !== null && index < dryRunIndex) ||
                    (dryRunComplete && dryRunLog.some((entry) => entry.stepId === step.id))
                  const liveReadout = formatStepDryRunReadout(step, effectiveVariables)

                  const nodeSummary =
                    step.actionKind === 'open_app'
                      ? `App: ${step.targetLabel || step.valueTemplate || 'Desktop App'}`
                      : step.actionKind === 'browser_tab'
                        ? `Tab / Site: ${step.targetLabel || step.valueTemplate || 'Active Browser'}`
                        : step.actionKind === 'browser_search'
                          ? `Search${step.targetLabel ? ` (${step.targetLabel})` : ''}: ${step.valueTemplate || (step.variableKey ? `{{${step.variableKey}}}` : step.description || 'query')}`
                          : step.targetLabel
                            ? `Target: ${step.targetLabel}`
                            : step.variableKey
                              ? `Variable: {{${step.variableKey}}}`
                              : step.expectedText
                                ? `Expect: “${step.expectedText}”`
                                : step.condition
                                  ? `If: ${step.condition}`
                                  : step.description || 'Click to configure'

                  return (
                    <div
                      key={step.id}
                      data-testid={`workflow-node-${step.id}`}
                      data-dryrun-active={isDryRunActive ? 'true' : undefined}
                      className={`wf-node ${meta.colorClass} ${isSelected ? 'wf-node--selected' : ''} ${status ? `wf-node--${status}` : isDryRunActive ? 'wf-node--running' : isDryRunDone ? 'wf-node--verified' : ''}`}
                      style={{
                        left: step.position.x,
                        top: step.position.y,
                        width: NODE_WIDTH,
                        minHeight: NODE_HEIGHT,
                        ...(isDryRunActive
                          ? {
                              borderColor: '#2563eb',
                              boxShadow:
                                '0 0 0 3px rgba(37, 99, 235, 0.3), 0 10px 24px rgba(37, 99, 235, 0.16)',
                            }
                          : isDryRunDone
                            ? {
                                borderColor: 'rgba(5, 150, 105, 0.48)',
                              }
                            : {}),
                      }}
                      onPointerDown={(e) => handlePointerDownNode(e, step)}
                      onPointerMove={handlePointerMoveNode}
                      onPointerUp={handlePointerUpNode}
                    >
                      <span className="wf-handle wf-handle-in" aria-hidden="true" />
                      <span className="wf-handle wf-handle-out" aria-hidden="true" />

                      <div className="wf-node-header">
                        <span className="wf-node-badge">
                          <Icon size={12} />
                          <span>
                            {index + 1}. {meta.label}
                          </span>
                        </span>
                        {isDryRunActive ? (
                          <span className="pill pill-violet" data-testid="dryrun-active-badge">
                            simulating
                          </span>
                        ) : isDryRunDone && !status ? (
                          <span className="pill pill-emerald">previewed</span>
                        ) : status ? (
                          <span className={`run-badge run-badge--${status}`}>{status}</span>
                        ) : step.requiresApproval ? (
                          <span className="run-badge run-badge--approval">gate</span>
                        ) : null}
                      </div>

                      <div className="wf-node-title">{step.title}</div>
                      {desktopAction && DesktopActionIcon && (
                        <div className="row gap-xs wrap">
                          <span className={`pill ${desktopAction.pillClass} wf-action-pill`}>
                            <DesktopActionIcon size={11} />
                            <span>{desktopAction.label}</span>
                          </span>
                        </div>
                      )}
                      <div className="wf-node-desc">{nodeSummary}</div>
                      {step.valueTemplate && (
                        <div className="wf-node-chip">
                          {isDryRunActive || isDryRunDone
                            ? `${step.valueTemplate} → "${liveReadout.resolvedValue ?? ''}"`
                            : step.valueTemplate}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Interactive Dry-Run Preview Readout */}
          {(dryRunning || dryRunLog.length > 0) && (
            <div
              data-testid="workflow-dryrun-readout"
              style={{
                borderTop: '1px solid var(--border-subtle)',
                background: '#fafaf8',
                padding: '10px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                maxHeight: 196,
                overflowY: 'auto',
              }}
            >
              <div className="row-between gap-xs wrap">
                <div className="row gap-xs wrap">
                  <span className="section-mini-title">
                    <Eye size={12} className="inline-icon" /> Dry-Run Preview Readout
                  </span>
                  {dryRunning && dryRunIndex !== null ? (
                    <span className="pill pill-violet">
                      Step {dryRunIndex + 1}/{draft.steps.length} · No browser/OS actions
                    </span>
                  ) : (
                    <span className="pill pill-emerald">
                      Simulated {dryRunLog.length}/{draft.steps.length} steps · Safe preview
                    </span>
                  )}
                </div>
                <div className="row gap-xs">
                  {dryRunning ? (
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-xs"
                      onClick={() => {
                        stopDryRun(false)
                        onNotify('Dry-run preview stopped.', 'info')
                      }}
                    >
                      <Square size={11} /> Stop Dry-Run
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => stopDryRun(true)}
                    >
                      <X size={11} /> Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="stack-xs">
                {dryRunLog.map((entry) => {
                  const isCurrent = dryRunning && dryRunIndex === entry.stepIndex
                  return (
                    <div
                      key={`dry-${entry.stepId}-${entry.stepIndex}`}
                      style={{
                        display: 'flex',
                        alignItems: 'baseline',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '6px 9px',
                        borderRadius: 'var(--radius-sm)',
                        background: isCurrent ? 'rgba(37, 99, 235, 0.08)' : '#ffffff',
                        border: isCurrent
                          ? '1px solid rgba(37, 99, 235, 0.35)'
                          : '1px solid var(--border-subtle)',
                        fontSize: 12,
                      }}
                    >
                      <div className="row gap-xs wrap" style={{ minWidth: 0 }}>
                        <span className="pill pill-muted mono-small">
                          #{entry.stepIndex + 1}
                        </span>
                        <strong style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                          {entry.summary}
                        </strong>
                        {entry.detail && (
                          <span className="muted-small">— {entry.detail}</span>
                        )}
                      </div>
                      <span className={`pill ${isCurrent ? 'pill-violet' : 'pill-emerald'}`}>
                        {isCurrent ? 'active' : 'ok'}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Side Panel: Node Inspector & Variables / Replay */}
        <aside className="studio-inspector glass-panel" data-testid="workflow-inspector">
          <div className="segmented-tabs">
            <button
              type="button"
              className={`seg-tab ${rightTab === 'inspector' ? 'active' : ''}`}
              onClick={() => setRightTab('inspector')}
            >
              Node Inspector
            </button>
            <button
              type="button"
              className={`seg-tab ${rightTab === 'replay' ? 'active' : ''}`}
              onClick={() => setRightTab('replay')}
            >
              Variables &amp; Replay
            </button>
          </div>

          {rightTab === 'inspector' ? (
            selectedStep ? (
              <div className="inspector-form">
                <div
                  className="row-between gap-xs"
                  style={{ paddingBottom: 8, borderBottom: '1px solid var(--border-subtle)' }}
                >
                  <span className="section-mini-title">
                    Step {selectedStepIndex + 1} of {draft.steps.length}
                  </span>
                  <div className="row gap-xs">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => handleMoveStep('up')}
                      disabled={selectedStepIndex <= 0}
                      title="Move step up in execution order"
                      data-testid="workflow-step-up"
                    >
                      <ArrowUp size={12} /> Move Up
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => handleMoveStep('down')}
                      disabled={
                        selectedStepIndex < 0 || selectedStepIndex >= draft.steps.length - 1
                      }
                      title="Move step down in execution order"
                      data-testid="workflow-step-down"
                    >
                      <ArrowDown size={12} /> Move Down
                    </button>
                  </div>
                </div>

                <label className="field">
                  <span>Node Kind</span>
                  <select
                    className="select-input"
                    value={selectedStep.kind}
                    onChange={(e) => {
                      const nextKind = e.target.value as WorkflowNodeKind
                      updateStep(selectedStep.id, {
                        kind: nextKind,
                        requiresApproval:
                          nextKind === 'approval' ? true : selectedStep.requiresApproval,
                      })
                    }}
                  >
                    {NODE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {KIND_META[k].label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Title</span>
                  <input
                    className="text-input"
                    value={selectedStep.title}
                    onChange={(e) => updateStep(selectedStep.id, { title: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Description</span>
                  <textarea
                    className="textarea-input"
                    rows={2}
                    value={selectedStep.description}
                    onChange={(e) => updateStep(selectedStep.id, { description: e.target.value })}
                  />
                </label>

                {(selectedStep.kind === 'action' || selectedStep.kind === 'approval') && (
                  <label className="field">
                    <span>Action Type</span>
                    <select
                      className="select-input"
                      value={selectedStep.actionKind ?? 'click'}
                      onChange={(e) =>
                        updateStep(selectedStep.id, {
                          actionKind: e.target.value as WorkflowStep['actionKind'],
                        })
                      }
                    >
                      <option value="click">click</option>
                      <option value="doubleClick">doubleClick</option>
                      <option value="type">type</option>
                      <option value="scroll">scroll</option>
                      <option value="highlight">highlight</option>
                      <option value="organize">organize</option>
                      <option value="navigate">navigate</option>
                      <option value="open_app">open_app (Open Desktop App)</option>
                      <option value="browser_tab">browser_tab (Browser Tab / Site)</option>
                      <option value="browser_search">browser_search (Browser Search)</option>
                    </select>
                  </label>
                )}

                <label className="field">
                  <span>Target Label</span>
                  <input
                    className="text-input"
                    placeholder="e.g. Search keyboards"
                    value={selectedStep.targetLabel ?? ''}
                    onChange={(e) =>
                      updateStep(selectedStep.id, { targetLabel: e.target.value || undefined })
                    }
                  />
                </label>

                <label className="field">
                  <span>Selector (optional fallback)</span>
                  <input
                    className="text-input mono"
                    placeholder="e.g. #query or button[type=submit]"
                    value={selectedStep.selector ?? ''}
                    onChange={(e) =>
                      updateStep(selectedStep.id, { selector: e.target.value || undefined })
                    }
                  />
                </label>

                <div className="field-row">
                  <label className="field">
                    <span>Value Template</span>
                    <input
                      className="text-input mono"
                      placeholder="{{search_query}}"
                      value={selectedStep.valueTemplate ?? ''}
                      onChange={(e) =>
                        updateStep(selectedStep.id, {
                          valueTemplate: e.target.value || undefined,
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Variable Key</span>
                    <input
                      className="text-input mono"
                      placeholder="search_query"
                      value={selectedStep.variableKey ?? ''}
                      onChange={(e) =>
                        updateStep(selectedStep.id, {
                          variableKey: e.target.value || undefined,
                        })
                      }
                    />
                  </label>
                </div>

                <label className="field">
                  <span>Expected Verification Text</span>
                  <input
                    className="text-input"
                    placeholder="e.g. Comparing three keyboards"
                    value={selectedStep.expectedText ?? ''}
                    onChange={(e) =>
                      updateStep(selectedStep.id, { expectedText: e.target.value || undefined })
                    }
                  />
                </label>

                <label className="field">
                  <span>Condition Expression</span>
                  <input
                    className="text-input mono"
                    placeholder="e.g. results.count >= 3"
                    value={selectedStep.condition ?? ''}
                    onChange={(e) =>
                      updateStep(selectedStep.id, { condition: e.target.value || undefined })
                    }
                  />
                </label>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedStep.requiresApproval)}
                    onChange={(e) =>
                      updateStep(selectedStep.id, { requiresApproval: e.target.checked })
                    }
                  />
                  <span>Require explicit human approval before executing this step</span>
                </label>

                <div className="inspector-footer">
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-sm"
                    onClick={handleDeleteWorkflow}
                  >
                    <Trash2 size={13} /> Delete Workflow
                  </button>
                </div>
              </div>
            ) : (
              <p className="muted-copy">Select a node on the canvas to inspect and edit it.</p>
            )
          ) : (
            <div className="inspector-form">
              <div className="row-between">
                <span className="section-mini-title">Runtime Variables</span>
                <button type="button" className="btn btn-ghost btn-xs" onClick={addVariable}>
                  <Plus size={12} /> Add Variable
                </button>
              </div>

              {draft.variables.length === 0 ? (
                <p className="muted-copy">
                  No variables defined. Add one to parameterize text fields with{' '}
                  <code>{'{{key}}'}</code>.
                </p>
              ) : (
                <div className="stack-sm">
                  {draft.variables.map((v, idx) => (
                    <div key={`${v.key}-${idx}`} className="var-card">
                      <div className="row-between gap-xs">
                        <input
                          className="text-input compact mono"
                          value={v.key}
                          onChange={(e) => updateVariable(idx, { key: e.target.value })}
                          aria-label="Variable key"
                        />
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => removeVariable(idx)}
                          title="Remove variable"
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <label className="field compact">
                        <span>{v.label} — Runtime Value</span>
                        <input
                          className="text-input compact"
                          value={variableValues[v.key] ?? v.defaultValue}
                          placeholder={v.defaultValue || 'Enter value'}
                          onChange={(e) =>
                            setVariableValues((prev) => ({ ...prev, [v.key]: e.target.value }))
                          }
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}

              {/* Live Variable Preview */}
              <div
                data-testid="workflow-variable-preview"
                style={{
                  padding: '10px 11px',
                  borderRadius: 'var(--radius-md)',
                  background: '#fafaf8',
                  border: '1px solid rgba(37, 99, 235, 0.2)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div className="row-between gap-xs">
                  <span className="section-mini-title">Live Variable Preview</span>
                  <span className="pill pill-cyan">{liveVariablePreviews.length} bound</span>
                </div>
                {liveVariablePreviews.length === 0 ? (
                  <p className="muted-small">
                    Add <code>{'{{variable_key}}'}</code> to any step&apos;s Value Template to see
                    live resolved values here.
                  </p>
                ) : (
                  <div className="stack-xs">
                    {liveVariablePreviews.map((item) => (
                      <div
                        key={`var-prev-${item.stepId}`}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 2,
                          padding: '6px 8px',
                          borderRadius: 'var(--radius-sm)',
                          background: '#ffffff',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div className="row-between gap-xs">
                          <span className="muted-small mono-small">Step #{item.stepIndex + 1}</span>
                          {item.template && (
                            <code style={{ fontSize: 11 }}>{item.template}</code>
                          )}
                        </div>
                        <div
                          className="mono-small"
                          style={{ color: 'var(--text-primary)', fontWeight: 600 }}
                        >
                          {item.summary}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="replay-cta-box">
                <div className="row-between">
                  <span className="muted-small">
                    Target: {connectedSurface ? connectedSurface : 'Not connected'}
                  </span>
                  {!isElectron() && <span className="pill pill-amber">Preview Mode</span>}
                </div>
                <button
                  type="button"
                  className="btn btn-emerald full-width"
                  onClick={handleReplay}
                  disabled={replaying}
                >
                  <Sparkles size={15} /> {replaying ? 'Replaying Steps…' : 'Run Adaptive Replay'}
                </button>
              </div>

              <div className="section-mini-title">Live Step Status</div>
              {activeRunEvents.length === 0 ? (
                <p className="muted-copy">
                  Step statuses (<code>verified</code>, <code>recovered</code>,{' '}
                  <code>approval</code>, <code>failed</code>) appear here in real time during
                  replay.
                </p>
              ) : (
                <div className="replay-log">
                  {activeRunEvents.slice(-8).map((evt, idx) => (
                    <div key={`${evt.stepId}-${evt.timestamp}-${idx}`} className="replay-log-item">
                      <div className="row-between">
                        <span className="mono-small">
                          Step {evt.stepIndex + 1}/{evt.totalSteps}
                        </span>
                        <span className={`run-badge run-badge--${evt.status}`}>{evt.status}</span>
                      </div>
                      <div className="replay-log-msg">{evt.message}</div>
                      {evt.detail && <div className="replay-log-detail">{evt.detail}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Automate Forever Schedule Panel */}
          <section className="schedule-panel" data-testid="workflow-schedule-panel">
            <div className="row-between gap-xs">
              <span className="section-mini-title">
                <CalendarClock size={12} className="inline-icon" /> Automate Forever
              </span>
              {workflowSchedules.length > 0 ? (
                <span className="pill pill-emerald">
                  {workflowSchedules.filter((s) => s.enabled).length} active
                </span>
              ) : (
                <span className="pill pill-muted">Schedule</span>
              )}
            </div>

            <div className="schedule-mode-toggle" role="tablist" aria-label="Schedule cadence mode">
              <button
                type="button"
                role="tab"
                aria-selected={scheduleMode === 'interval'}
                className={`schedule-mode-btn ${scheduleMode === 'interval' ? 'active' : ''}`}
                onClick={() => setScheduleMode('interval')}
              >
                <Clock size={12} /> Every N min
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scheduleMode === 'daily'}
                className={`schedule-mode-btn ${scheduleMode === 'daily' ? 'active' : ''}`}
                onClick={() => setScheduleMode('daily')}
              >
                <CalendarClock size={12} /> Daily at HH:MM
              </button>
            </div>

            {scheduleMode === 'interval' ? (
              <div className="schedule-interval-row">
                <div className="schedule-presets">
                  {SCHEDULE_INTERVAL_PRESETS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className={`schedule-preset-btn ${scheduleIntervalMinutes === mins ? 'active' : ''}`}
                      onClick={() => setScheduleIntervalMinutes(mins)}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>
                <div className="schedule-custom-input">
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    className="text-input compact mono"
                    value={scheduleIntervalMinutes}
                    onChange={(e) =>
                      setScheduleIntervalMinutes(Math.max(1, Number(e.target.value) || 1))
                    }
                    aria-label="Interval minutes"
                  />
                  <span className="muted-small mono-small">min</span>
                </div>
              </div>
            ) : (
              <label className="field compact">
                <span>Daily Local Time (24h)</span>
                <input
                  type="time"
                  className="text-input compact mono"
                  value={scheduleDailyTime}
                  onChange={(e) => setScheduleDailyTime(e.target.value || '09:00')}
                  aria-label="Daily schedule time"
                />
              </label>
            )}

            {onSaveSchedule ? (
              <button
                type="button"
                className="btn btn-primary btn-sm full-width"
                onClick={handleSaveSchedule}
                disabled={savingSchedule}
                data-testid="workflow-schedule-save-btn"
              >
                <CalendarClock size={14} />{' '}
                {savingSchedule ? 'Scheduling…' : 'Schedule Workflow'}
              </button>
            ) : (
              <div className="schedule-unwired-note" data-testid="workflow-schedule-note">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm full-width"
                  onClick={handleSaveSchedule}
                  data-testid="workflow-schedule-save-btn"
                >
                  <CalendarClock size={14} /> Schedule Workflow
                </button>
                <p className="muted-small">
                  Connect the desktop scheduler runtime to persist recurring runs automatically.
                </p>
              </div>
            )}

            {workflowSchedules.length > 0 && (
              <div className="schedule-list">
                {workflowSchedules.map((item) => {
                  const isBusy = busyScheduleId === item.id
                  const cadenceLabel =
                    item.mode === 'daily'
                      ? `Daily · ${item.dailyTime ?? '09:00'}`
                      : `Every ${item.intervalMinutes ?? 60}m`
                  const statusTone =
                    item.lastStatus === 'completed'
                      ? 'pill-emerald'
                      : item.lastStatus === 'failed'
                        ? 'pill-crimson'
                        : item.enabled
                          ? 'pill-violet'
                          : 'pill-amber'
                  const statusText = item.lastStatus
                    ? item.lastStatus
                    : item.enabled
                      ? 'armed'
                      : 'paused'

                  return (
                    <div
                      key={item.id}
                      className={`schedule-item ${item.enabled ? '' : 'schedule-item--paused'}`}
                      data-testid={`workflow-schedule-item-${item.id}`}
                    >
                      <div className="row-between gap-xs">
                        <strong className="schedule-cadence mono-small">{cadenceLabel}</strong>
                        <span className={`pill ${statusTone}`}>{statusText}</span>
                      </div>
                      <div className="schedule-next-run">
                        Next Run: <span>{formatNextRun(item.nextRunAt, item.enabled)}</span>
                      </div>
                      {item.lastSummary && (
                        <div className="muted-small schedule-summary">{item.lastSummary}</div>
                      )}
                      <div className="row gap-xs">
                        {onToggleSchedule && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs flex-1"
                            disabled={isBusy}
                            onClick={() => handleToggleScheduleItem(item)}
                          >
                            {item.enabled ? (
                              <>
                                <Pause size={11} /> Pause
                              </>
                            ) : (
                              <>
                                <Play size={11} /> Enable
                              </>
                            )}
                          </button>
                        )}
                        {onDeleteSchedule && (
                          <button
                            type="button"
                            className="btn btn-danger-ghost btn-xs"
                            disabled={isBusy}
                            onClick={() => handleDeleteScheduleItem(item)}
                            title="Delete schedule"
                          >
                            <Trash2 size={11} /> Delete
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Publish to Community Confirmation Modal */}
      {publishOpen && onPublishWorkflow && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Publish Workflow to Community"
        >
          <div className="modal-card glass-panel stack-sm">
            <div className="modal-header">
              <div>
                <h3>Publish to Community</h3>
                <p className="muted-small">
                  Confirm workflow metadata and permissions before sharing publicly.
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPublishOpen(false)}
                disabled={publishing}
              >
                <X size={16} />
              </button>
            </div>

            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: '#fafaf8',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div className="row-between gap-xs wrap">
                <strong style={{ fontSize: 14, color: 'var(--text-primary)' }}>
                  {draft.name}
                </strong>
                <div className="row gap-xs">
                  <span className="pill pill-violet">{draft.surface.toUpperCase()}</span>
                  <span className="pill pill-muted">{draft.steps.length} steps</span>
                  <span className="pill pill-cyan">{draft.variables.length} vars</span>
                </div>
              </div>
              {draft.description && <p className="muted-small">{draft.description}</p>}
              <div className="stack-xs">
                <span className="section-mini-title">Permissions Requested</span>
                <div className="row gap-xs wrap">
                  {(draft.permissions.length > 0
                    ? draft.permissions
                    : ['user-approved-execution']
                  ).map((perm, idx) => (
                    <span key={`perm-${idx}`} className="pill pill-amber mono-small">
                      {perm}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div
              style={{
                padding: '9px 12px',
                borderRadius: 'var(--radius-sm)',
                background: '#fffbeb',
                border: '1px solid rgba(217, 119, 6, 0.35)',
                color: '#78350f',
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
              }}
            >
              <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Please ensure this workflow contains no private URLs, secrets, or personal data
                before publishing to the Community Marketplace.
              </span>
            </div>

            {publishError && (
              <div className="alert-banner alert-error" role="alert">
                <AlertTriangle size={15} />
                <span>{publishError}</span>
              </div>
            )}

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setPublishOpen(false)}
                disabled={publishing}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handlePublishConfirm}
                disabled={publishing}
                data-testid="workflow-publish-confirm"
              >
                <Globe size={14} /> {publishing ? 'Publishing…' : 'Confirm Publish'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import JSON Modal */}
      {importOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Import Workflow JSON">
          <div className="modal-card glass-panel">
            <div className="modal-header">
              <div>
                <h3>Import Workflow JSON</h3>
                <p className="muted-small">
                  JSON is strictly schema-validated; executable scripts or unsafe patterns are blocked.
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setImportOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <textarea
              className="textarea-input mono"
              rows={10}
              placeholder='{"name": "My Workflow", "steps": [{"id": "s1", "kind": "action", "title": "Click Search", "position": {"x": 40, "y": 60}}]}'
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value)
                setImportError(null)
              }}
              data-testid="workflow-import-textarea"
            />
            {importError && (
              <div className="alert-banner alert-error" role="alert">
                <AlertTriangle size={15} />
                <span>{importError}</span>
              </div>
            )}
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setImportOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleImportConfirm}
                data-testid="workflow-import-confirm"
              >
                Validate &amp; Import
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
