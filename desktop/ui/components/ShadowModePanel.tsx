import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  Globe,
  Loader2,
  Monitor,
  Pause,
  Play,
  Save,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react'
import type {
  ShadowSessionState,
  ShadowSessionStatus,
  ShadowTimelineStep,
} from '../../core/types'

export type ShadowModePanelProps = {
  state: ShadowSessionState
  saving?: boolean
  onStart: () => Promise<void>
  onRunDemoObservation: () => Promise<void>
  onPause: () => Promise<void>
  onResume: () => Promise<void>
  onFinish: () => Promise<void>
  onDiscard: () => Promise<void>
  onSaveWorkflow: (payload: {
    name: string
    description?: string
    timeline: ShadowTimelineStep[]
    surface?: 'browser' | 'mac'
    targetUrl?: string
  }) => Promise<void>
}

type BusyAction =
  | 'start'
  | 'demo'
  | 'pause'
  | 'resume'
  | 'finish'
  | 'discard'
  | 'save'
  | null

function getStatusBadgeMeta(status: ShadowSessionStatus): {
  statusLabel: string
  pillClass: string
} {
  switch (status) {
    case 'observing':
      return { statusLabel: 'Observing', pillClass: 'shadow-eyebrow--observing' }
    case 'paused':
      return { statusLabel: 'Paused', pillClass: 'shadow-eyebrow--paused' }
    case 'ready_to_review':
      return { statusLabel: 'Ready to Review', pillClass: 'shadow-eyebrow--ready' }
    case 'idle':
    default:
      return { statusLabel: 'Standby', pillClass: 'shadow-eyebrow--idle' }
  }
}

function getActionKindTone(kind: string): string {
  const normalized = kind.toLowerCase()
  if (normalized === 'click' || normalized === 'doubleclick') return 'click'
  if (normalized === 'type') return 'type'
  if (normalized === 'navigate' || normalized === 'browser_tab') return 'navigate'
  if (normalized === 'browser_search') return 'search'
  if (normalized === 'open_app') return 'app'
  return 'default'
}

function formatStepClock(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  const date = new Date(timestamp)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function normalizeDraftSteps(steps: ShadowTimelineStep[]): ShadowTimelineStep[] {
  return steps.map((step, index) => ({
    ...step,
    order: index + 1,
  }))
}

export function ShadowModePanel({
  state,
  saving = false,
  onStart,
  onRunDemoObservation,
  onPause,
  onResume,
  onFinish,
  onDiscard,
  onSaveWorkflow,
}: ShadowModePanelProps) {
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [workflowName, setWorkflowName] = useState(
    () => state.suggestion?.suggestedName ?? '',
  )
  const [workflowDescription, setWorkflowDescription] = useState('')
  const [editableSteps, setEditableSteps] = useState<ShadowTimelineStep[]>(() =>
    state.suggestion ? normalizeDraftSteps(state.suggestion.timeline) : [],
  )

  const suggestion = state.suggestion
  const suggestionKey = suggestion
    ? `${suggestion.sessionId}:${suggestion.generatedAt}`
    : null
  const lastSyncedKeyRef = useRef<string | null>(suggestionKey)

  useEffect(() => {
    if (lastSyncedKeyRef.current === suggestionKey) return
    lastSyncedKeyRef.current = suggestionKey
    if (!suggestion) {
      setWorkflowName('')
      setWorkflowDescription('')
      setEditableSteps([])
      return
    }
    setWorkflowName(suggestion.suggestedName)
    setWorkflowDescription('')
    setEditableSteps(normalizeDraftSteps(suggestion.timeline))
  }, [suggestion, suggestionKey])

  const statusMeta = getStatusBadgeMeta(state.status)
  const isReviewMode = state.status === 'ready_to_review' && Boolean(suggestion)
  const isActiveWatch =
    state.status === 'observing' ||
    state.status === 'paused' ||
    (state.status === 'ready_to_review' && !suggestion)

  const includedCount = useMemo(
    () => editableSteps.filter((step) => step.included).length,
    [editableSteps],
  )

  const isBusy = busyAction !== null || saving

  async function runAction(kind: Exclude<BusyAction, null>, action: () => Promise<void>) {
    if (isBusy) return
    setBusyAction(kind)
    try {
      await action()
    } finally {
      setBusyAction(null)
    }
  }

  function handleToggleIncluded(stepId: string) {
    setEditableSteps((prev) =>
      prev.map((step) =>
        step.id === stepId ? { ...step, included: !step.included } : step,
      ),
    )
  }

  function handleStepLabelChange(stepId: string, nextLabel: string) {
    setEditableSteps((prev) =>
      prev.map((step) =>
        step.id === stepId ? { ...step, label: nextLabel } : step,
      ),
    )
  }

  function handleMoveStep(index: number, delta: -1 | 1) {
    setEditableSteps((prev) => {
      const targetIndex = index + delta
      if (targetIndex < 0 || targetIndex >= prev.length) return prev
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(targetIndex, 0, moved)
      return normalizeDraftSteps(next)
    })
  }

  function handleToggleApproval(stepId: string) {
    setEditableSteps((prev) =>
      prev.map((step) =>
        step.id === stepId
          ? { ...step, requiresApproval: !step.requiresApproval }
          : step,
      ),
    )
  }

  async function handleSave() {
    if (!suggestion || includedCount === 0 || isBusy) return
    const normalizedTimeline = editableSteps.map((step, index) => ({
      ...step,
      order: index + 1,
      label: step.label.trim() || step.detail || `Step ${index + 1}`,
    }))
    const finalName =
      workflowName.trim() || suggestion.suggestedName || 'Observed Workflow'
    const finalDescription = workflowDescription.trim() || undefined

    await runAction('save', () =>
      onSaveWorkflow({
        name: finalName,
        description: finalDescription,
        timeline: normalizedTimeline,
        surface: suggestion.surface,
        targetUrl: suggestion.targetUrl,
      }),
    )
  }

  const surfaceLabel = state.surface === 'browser' ? 'Browser' : 'macOS Desktop'
  const cleanStepWord = state.timeline.length === 1 ? 'step' : 'steps'
  const rawEventWord = state.rawEventCount === 1 ? 'event' : 'events'

  return (
    <section
      className={`shadow-panel shadow-panel--${state.status}`}
      data-testid="shadow-mode-panel"
      aria-label="NEURA Shadow Mode"
    >
      <div className="shadow-header">
        <div className="shadow-heading-group">
          <div className="shadow-eyebrow-row">
            <span className={`shadow-eyebrow ${statusMeta.pillClass}`}>
              {state.status === 'observing' && (
                <span className="shadow-pulse-dot" aria-hidden="true" />
              )}
              {state.status === 'ready_to_review' && (
                <Sparkles size={11} aria-hidden="true" />
              )}
              <span>SHADOW MODE</span>
              <span className="shadow-eyebrow-divider" aria-hidden="true">
                ·
              </span>
              <span className="shadow-eyebrow-status">{statusMeta.statusLabel}</span>
            </span>
          </div>
          <h2 className="shadow-title">NEURA Shadow Mode</h2>
          <p className="shadow-subtitle">
            Ask NEURA to watch while you work. When you finish, NEURA suggests a
            reusable workflow you can review and edit before saving.
          </p>
        </div>

        <div className="shadow-header-actions">
          {state.status === 'idle' && (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={isBusy}
                onClick={() => void runAction('start', onStart)}
                data-testid="shadow-start-btn"
              >
                {busyAction === 'start' ? (
                  <Loader2 size={14} className="shadow-spin" />
                ) : (
                  <Eye size={14} />
                )}
                <span>Start Shadow Mode</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isBusy}
                onClick={() => void runAction('demo', onRunDemoObservation)}
                data-testid="shadow-demo-btn"
              >
                {busyAction === 'demo' ? (
                  <Loader2 size={14} className="shadow-spin" />
                ) : (
                  <Sparkles size={14} />
                )}
                <span>Try Browser Shadow Demo</span>
              </button>
            </>
          )}

          {isActiveWatch && (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isBusy}
                onClick={() =>
                  void runAction(
                    state.status === 'observing' ? 'pause' : 'resume',
                    state.status === 'observing' ? onPause : onResume,
                  )
                }
                data-testid="shadow-pause-btn"
              >
                {state.status === 'observing' ? (
                  <>
                    <Pause size={14} />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play size={14} />
                    <span>Resume</span>
                  </>
                )}
              </button>
              <button
                type="button"
                className="btn btn-emerald btn-sm"
                disabled={state.timeline.length === 0 || isBusy}
                onClick={() => void runAction('finish', onFinish)}
                data-testid="shadow-finish-btn"
              >
                {busyAction === 'finish' ? (
                  <Loader2 size={14} className="shadow-spin" />
                ) : (
                  <CheckCircle2 size={14} />
                )}
                <span>Finish &amp; Review</span>
              </button>
              <button
                type="button"
                className="btn btn-danger-ghost btn-sm"
                disabled={isBusy}
                onClick={() => void runAction('discard', onDiscard)}
                data-testid="shadow-discard-btn"
              >
                <Trash2 size={14} />
                <span>Discard</span>
              </button>
            </>
          )}
        </div>
      </div>

      {isActiveWatch && (
        <div className="shadow-live-body">
          <div className="shadow-target-strip">
            <div className="shadow-target-meta">
              <span className="shadow-surface-chip">
                {state.surface === 'browser' ? (
                  <Globe size={13} aria-hidden="true" />
                ) : (
                  <Monitor size={13} aria-hidden="true" />
                )}
                <span>{surfaceLabel}</span>
                {state.targetLabel && (
                  <span className="shadow-target-name">{state.targetLabel}</span>
                )}
              </span>

              <span className="shadow-metrics-chip">
                <strong>{state.timeline.length}</strong> clean {cleanStepWord}{' '}
                observed
                <span className="shadow-metrics-sub">
                  ({state.rawEventCount} raw {rawEventWord} coalesced)
                </span>
              </span>
            </div>

            <span className="shadow-privacy-chip">
              <ShieldCheck size={13} aria-hidden="true" />
              <span>Passwords, OTPs &amp; banking pages automatically skipped</span>
            </span>
          </div>

          <div className="shadow-timeline-shell" data-testid="shadow-live-timeline">
            {state.timeline.length === 0 ? (
              <div className="shadow-empty-timeline">
                <span className="shadow-empty-title">
                  {state.status === 'paused'
                    ? 'Observation paused'
                    : 'Waiting for your first action'}
                </span>
                <span className="shadow-empty-copy">
                  {state.status === 'paused'
                    ? 'Click Resume whenever you want NEURA to continue watching.'
                    : 'Perform a few clicks, searches, or typing steps and NEURA will organize them into a clean timeline here.'}
                </span>
              </div>
            ) : (
              <ol className="shadow-timeline-list">
                {state.timeline.map((step, index) => {
                  const tone = getActionKindTone(step.actionKind)
                  const clock = formatStepClock(step.timestamp)
                  return (
                    <li key={step.id} className="shadow-timeline-row">
                      <span className="shadow-step-index">{step.order || index + 1}</span>
                      <div className="shadow-step-main">
                        <div className="shadow-step-top">
                          <span className={`shadow-kind-badge shadow-kind--${tone}`}>
                            {step.actionKind}
                          </span>
                          <span className="shadow-step-label">{step.label}</span>
                          {step.variableHint && (
                            <span className="shadow-var-chip">
                              {`{{${step.variableHint}}}`}
                            </span>
                          )}
                          {step.requiresApproval && (
                            <span className="shadow-gate-tag">
                              <ShieldAlert size={11} aria-hidden="true" />
                              <span>Approval Gate</span>
                            </span>
                          )}
                          {clock && <span className="shadow-step-time">{clock}</span>}
                        </div>
                        {step.detail && (
                          <div className="shadow-step-detail">{step.detail}</div>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        </div>
      )}

      {isReviewMode && suggestion && (
        <div className="shadow-review-card" data-testid="shadow-review-card">
          <div className="shadow-suggestion-callout">
            <div className="shadow-suggestion-icon" aria-hidden="true">
              <Sparkles size={17} />
            </div>
            <div className="shadow-suggestion-copy">
              <div className="shadow-suggestion-prompt">{suggestion.promptMessage}</div>
              {suggestion.summary && (
                <p className="shadow-suggestion-summary">{suggestion.summary}</p>
              )}
            </div>
          </div>

          <div className="shadow-review-fields">
            <label className="shadow-field">
              <span className="shadow-field-label">Workflow Name</span>
              <input
                type="text"
                className="text-input compact shadow-name-input"
                value={workflowName}
                onChange={(e) => setWorkflowName(e.target.value)}
                placeholder="Name this reusable workflow"
                data-testid="shadow-workflow-name-input"
              />
            </label>

            <label className="shadow-field">
              <span className="shadow-field-label">Description (optional)</span>
              <input
                type="text"
                className="text-input compact shadow-desc-input"
                value={workflowDescription}
                onChange={(e) => setWorkflowDescription(e.target.value)}
                placeholder="Add a brief note on when to reuse this workflow"
                data-testid="shadow-workflow-description-input"
              />
            </label>
          </div>

          {suggestion.detectedVariables.length > 0 && (
            <div className="shadow-variables-strip">
              <span className="shadow-variables-title">Detected Reusable Variables</span>
              <div className="shadow-variables-list">
                {suggestion.detectedVariables.map((variable) => (
                  <span key={variable.key} className="shadow-detected-var">
                    <code className="shadow-detected-var-key">{`{{${variable.key}}}`}</code>
                    <span className="shadow-detected-var-sample">
                      {variable.sampleValue}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="shadow-review-timeline-block">
            <div className="shadow-review-timeline-head">
              <span className="shadow-review-timeline-title">Review &amp; Edit Steps</span>
              <span className="shadow-review-count-pill">
                {includedCount} of {editableSteps.length} included
              </span>
            </div>

            <ol
              className="shadow-review-timeline"
              data-testid="shadow-review-timeline"
            >
              {editableSteps.map((step, index) => {
                const tone = getActionKindTone(step.actionKind)
                return (
                  <li
                    key={step.id}
                    className={`shadow-review-step${
                      step.included ? '' : ' shadow-review-step--excluded'
                    }`}
                  >
                    <label
                      className="shadow-review-check-wrap"
                      title={
                        step.included
                          ? 'Uncheck to exclude this step'
                          : 'Check to include this step'
                      }
                    >
                      <input
                        type="checkbox"
                        className="shadow-review-checkbox"
                        checked={step.included}
                        onChange={() => handleToggleIncluded(step.id)}
                        aria-label={`Include step ${index + 1}`}
                      />
                      <span className="shadow-step-index">{index + 1}</span>
                    </label>

                    <div className="shadow-review-step-body">
                      <div className="shadow-review-step-inputs">
                        <span className={`shadow-kind-badge shadow-kind--${tone}`}>
                          {step.actionKind}
                        </span>
                        <input
                          type="text"
                          className="text-input compact shadow-step-label-input"
                          value={step.label}
                          onChange={(e) =>
                            handleStepLabelChange(step.id, e.target.value)
                          }
                          aria-label={`Step ${index + 1} label`}
                          data-testid={`shadow-step-label-${index}`}
                        />
                        {step.variableHint && (
                          <span className="shadow-var-chip">
                            {`{{${step.variableHint}}}`}
                          </span>
                        )}
                      </div>
                      {step.detail && (
                        <div className="shadow-step-detail">{step.detail}</div>
                      )}
                    </div>

                    <div className="shadow-review-step-controls">
                      <button
                        type="button"
                        className={`shadow-approval-btn${
                          step.requiresApproval ? ' shadow-approval-btn--active' : ''
                        }`}
                        aria-pressed={step.requiresApproval}
                        onClick={() => handleToggleApproval(step.id)}
                        title={
                          step.requiresApproval
                            ? 'Approval Gate active: pause for confirmation before this step'
                            : 'Enable Approval Gate for this step'
                        }
                      >
                        {step.requiresApproval ? (
                          <ShieldAlert size={13} aria-hidden="true" />
                        ) : (
                          <Shield size={13} aria-hidden="true" />
                        )}
                        <span>Approval Gate</span>
                      </button>

                      <div className="shadow-reorder-group">
                        <button
                          type="button"
                          className="shadow-order-btn"
                          disabled={index === 0}
                          onClick={() => handleMoveStep(index, -1)}
                          aria-label={`Move step ${index + 1} up`}
                          title="Move step up"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          className="shadow-order-btn"
                          disabled={index === editableSteps.length - 1}
                          onClick={() => handleMoveStep(index, 1)}
                          aria-label={`Move step ${index + 1} down`}
                          title="Move step down"
                        >
                          <ArrowDown size={13} />
                        </button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ol>
          </div>

          <div className="shadow-review-footer">
            <div className="shadow-review-footer-primary">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={includedCount === 0 || isBusy}
                onClick={() => void handleSave()}
                data-testid="shadow-save-btn"
              >
                {saving || busyAction === 'save' ? (
                  <Loader2 size={14} className="shadow-spin" />
                ) : (
                  <Save size={14} />
                )}
                <span>
                  {saving || busyAction === 'save'
                    ? 'Saving...'
                    : 'Save & Open in Studio'}
                </span>
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isBusy}
                onClick={() => void runAction('resume', onResume)}
                data-testid="shadow-keep-watching-btn"
              >
                <Play size={14} />
                <span>Keep Watching</span>
              </button>
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={isBusy}
              onClick={() => void runAction('discard', onDiscard)}
              data-testid="shadow-review-discard-btn"
            >
              <Trash2 size={14} />
              <span>Discard</span>
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
