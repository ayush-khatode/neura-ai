import { useState } from 'react'
import {
  AlertTriangle,
  Brain,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Cpu,
  History,
  ListChecks,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react'
import type { Update } from '../../core/agent'
import type {
  AgentRole,
  ExecutionPlan,
  ExecutionState,
  OrchestratorEvent,
  PlanExecutionEvent,
  PlanStep,
  PlanStepStatus,
} from '../../core/types'

export type ExecutionPanelProps = {
  state: ExecutionState
  currentTask: string | null
  plan: ExecutionPlan | null
  planEvents: PlanExecutionEvent[]
  orchestratorEvents?: OrchestratorEvent[]
  agentUpdates: Update[]
  currentScreenshot: string | null
  aiSummary: string | null
  finalResult: string | null
  errorMessage: string | null
  busy: boolean
  paused: boolean
  hasPendingApproval: boolean
  onExecutePlan: (plan: ExecutionPlan) => void | Promise<void>
  onApprove: () => void | Promise<void>
  onPauseResume: () => void | Promise<void>
  onCancel: () => void | Promise<void>
}

const AGENT_ROLES: Array<{ id: AgentRole; label: string }> = [
  { id: 'memory', label: 'MEMORY' },
  { id: 'vision', label: 'VISION' },
  { id: 'planner', label: 'PLANNER' },
  { id: 'browser', label: 'BROWSER' },
  { id: 'desktop', label: 'DESKTOP' },
  { id: 'verification', label: 'VERIFICATION' },
]

const ALL_STATES: Array<{ id: ExecutionState; label: string }> = [
  { id: 'idle', label: 'Idle' },
  { id: 'listening', label: 'Listening' },
  { id: 'analyzing', label: 'Analyzing' },
  { id: 'planning', label: 'Planning' },
  { id: 'awaiting_approval', label: 'Awaiting Approval' },
  { id: 'executing', label: 'Executing' },
  { id: 'verifying', label: 'Verifying' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed' },
]

const DEFAULT_VISIBLE_HISTORY = 6

export function formatExecutionState(state: ExecutionState): string {
  return ALL_STATES.find((s) => s.id === state)?.label ?? 'Idle'
}

function StepStatusIcon({ status }: { status: PlanStepStatus }) {
  switch (status) {
    case 'running':
      return <Loader2 size={15} className="spin text-cyan" />
    case 'retrying':
      return <RefreshCw size={15} className="spin text-amber" />
    case 'awaiting_approval':
      return <ShieldAlert size={15} className="text-amber" />
    case 'completed':
      return <CheckCircle2 size={15} className="text-emerald" />
    case 'failed':
      return <XCircle size={15} className="text-crimson" />
    case 'pending':
    default:
      return <Circle size={14} className="text-muted" />
  }
}

function StepStatusPill({ status }: { status: PlanStepStatus }) {
  switch (status) {
    case 'running':
      return <span className="pill pill-cyan">Running</span>
    case 'retrying':
      return <span className="pill pill-amber">Retrying</span>
    case 'awaiting_approval':
      return <span className="pill pill-amber">Approval</span>
    case 'completed':
      return <span className="pill pill-emerald">Done</span>
    case 'failed':
      return <span className="pill pill-crimson">Failed</span>
    case 'pending':
    default:
      return <span className="pill pill-muted">Queued</span>
  }
}

function formatToolBadge(tool: PlanStep['tool']): string {
  return tool.replace(/_/g, ' ')
}

function EmptyPlanIllustration() {
  return (
    <svg
      width="176"
      height="92"
      viewBox="0 0 176 92"
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', margin: '0 auto 6px' }}
    >
      <defs>
        <linearGradient id="empty-win-accent" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="55%" stopColor="#4f46e5" />
          <stop offset="100%" stopColor="#06b6d4" />
        </linearGradient>
        <linearGradient id="empty-win-surface" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#f5f7ff" />
        </linearGradient>
        <radialGradient id="empty-win-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#818cf8" stopOpacity="0.18" />
          <stop offset="70%" stopColor="#06b6d4" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#06b6d4" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Soft editorial aura */}
      <ellipse cx="88" cy="48" rx="76" ry="38" fill="url(#empty-win-halo)" />

      {/* Left & right connecting flow paths */}
      <path
        d="M 10 48 H 32"
        stroke="#818cf8"
        strokeOpacity="0.45"
        strokeWidth="1.4"
        strokeDasharray="3 4"
        strokeLinecap="round"
      />
      <circle cx="10" cy="48" r="2.6" fill="#818cf8" fillOpacity="0.65" />
      <circle cx="22" cy="48" r="1.8" fill="#06b6d4" fillOpacity="0.7" />

      <path
        d="M 144 48 H 166"
        stroke="#06b6d4"
        strokeOpacity="0.45"
        strokeWidth="1.4"
        strokeDasharray="3 4"
        strokeLinecap="round"
      />
      <circle cx="154" cy="48" r="1.8" fill="#818cf8" fillOpacity="0.7" />
      <circle cx="166" cy="48" r="2.6" fill="#06b6d4" fillOpacity="0.7" />

      {/* Minimal editorial desktop window */}
      <rect
        x="34"
        y="16"
        width="108"
        height="64"
        rx="10"
        fill="url(#empty-win-surface)"
        stroke="rgba(79, 70, 229, 0.24)"
        strokeWidth="1.25"
      />

      {/* Window top chrome */}
      <path
        d="M 34 30 H 142"
        stroke="rgba(79, 70, 229, 0.14)"
        strokeWidth="1"
      />
      <circle cx="44" cy="23" r="2.2" fill="#cbd5e1" />
      <circle cx="52" cy="23" r="2.2" fill="#818cf8" fillOpacity="0.7" />
      <circle cx="60" cy="23" r="2.2" fill="#06b6d4" fillOpacity="0.7" />

      {/* Staged plan step preview rows inside window */}
      <rect x="44" y="38" width="12" height="12" rx="4" fill="rgba(79, 70, 229, 0.12)" />
      <circle cx="50" cy="44" r="2.5" fill="#4f46e5" />
      <rect x="62" y="40" width="46" height="4" rx="2" fill="rgba(79, 70, 229, 0.22)" />
      <rect x="62" y="47" width="30" height="3" rx="1.5" fill="rgba(100, 116, 139, 0.2)" />

      <rect x="44" y="56" width="12" height="12" rx="4" fill="rgba(6, 182, 212, 0.14)" />
      <circle cx="50" cy="62" r="2.5" fill="#06b6d4" />
      <rect x="62" y="58" width="56" height="4" rx="2" fill="rgba(6, 182, 212, 0.26)" />
      <rect x="62" y="65" width="38" height="3" rx="1.5" fill="rgba(100, 116, 139, 0.18)" />

      {/* Neural sparkle emblem */}
      <circle
        cx="138"
        cy="18"
        r="12"
        fill="#ffffff"
        stroke="rgba(79, 70, 229, 0.22)"
        strokeWidth="1.2"
      />
      <path
        d="M 138 11 L 139.7 16.3 L 145 18 L 139.7 19.7 L 138 25 L 136.3 19.7 L 131 18 L 136.3 16.3 Z"
        fill="url(#empty-win-accent)"
      />
    </svg>
  )
}

type HistoryEntry = {
  id: string
  badge: string
  tone: string
  message: string
  detail?: string
  timestamp?: number
}

export function ExecutionPanel({
  state,
  currentTask,
  plan,
  planEvents,
  orchestratorEvents = [],
  agentUpdates,
  currentScreenshot,
  aiSummary,
  finalResult,
  errorMessage,
  busy,
  paused,
  hasPendingApproval,
  onExecutePlan,
  onApprove,
  onPauseResume,
  onCancel,
}: ExecutionPanelProps) {
  const [showAllHistory, setShowAllHistory] = useState(false)

  const activeTaskLabel = plan?.goal || currentTask || 'Awaiting command or screen inspection'
  const retryingSteps =
    plan?.steps.filter((s) => s.status === 'retrying' || (s.retries ?? 0) > 0) ?? []
  const failedSteps = plan?.steps.filter((s) => s.status === 'failed' || Boolean(s.error)) ?? []
  const awaitingApproval =
    state === 'awaiting_approval' ||
    hasPendingApproval ||
    Boolean(plan?.steps.some((s) => s.status === 'awaiting_approval'))

  const isRunningState =
    busy ||
    state === 'listening' ||
    state === 'analyzing' ||
    state === 'planning' ||
    state === 'executing' ||
    state === 'verifying' ||
    state === 'awaiting_approval'

  const latestOrchestratorEvent = orchestratorEvents.at(-1) ?? null
  const activeAgent = latestOrchestratorEvent?.agent ?? null
  const usedAgents = new Set(orchestratorEvents.map((e) => e.agent))
  const retryCount = orchestratorEvents.filter((e) => e.phase === 'retrying').length
  const replanCount = orchestratorEvents.filter((e) => e.phase === 'replanning').length

  // Merge plan execution events, Day 4 orchestrator events, and live agent updates into a unified Action History feed
  const rawHistoryEntries: HistoryEntry[] = [
    ...planEvents.map((evt, idx) => ({
      id: `plan-${evt.planId}-${evt.timestamp}-${idx}`,
      badge: formatExecutionState(evt.state),
      tone: evt.state,
      message: evt.message,
      detail: evt.detail || evt.error,
      timestamp: evt.timestamp,
    })),
    ...orchestratorEvents.map((evt, idx) => ({
      id: `orch-${evt.runId}-${evt.timestamp}-${idx}`,
      badge: `${evt.agent.toUpperCase()} · ${evt.phase}`,
      tone:
        evt.phase === 'completed' || evt.phase === 'verified'
          ? 'completed'
          : evt.phase === 'failed'
            ? 'failed'
            : evt.phase === 'retrying' || evt.phase === 'replanning' || evt.phase === 'approval'
              ? 'awaiting_approval'
              : 'executing',
      message: evt.message,
      detail:
        evt.detail ||
        (evt.attempt && evt.maxAttempts
          ? `Attempt ${evt.attempt}/${evt.maxAttempts}${evt.engine ? ` · ${evt.engine}` : ''}`
          : evt.engine
            ? `Engine: ${evt.engine}`
            : undefined),
      timestamp: evt.timestamp,
    })),
    ...agentUpdates.map((upd, idx) => ({
      id: `agent-${upd.phase}-${idx}`,
      badge: upd.phase,
      tone: upd.phase,
      message: upd.message,
      detail: upd.detail,
    })),
  ]

  const historyEntries: HistoryEntry[] = rawHistoryEntries
    .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))
    .slice(-18)
    .reverse()

  const hasOverflowHistory = historyEntries.length > DEFAULT_VISIBLE_HISTORY
  const visibleHistoryEntries = showAllHistory
    ? historyEntries
    : historyEntries.slice(0, DEFAULT_VISIBLE_HISTORY)

  const summaryText = aiSummary || plan?.summary || null

  return (
    <section
      className="glass-panel panel-pad execution-panel stack-md"
      data-testid="execution-panel"
    >
      {/* Header: Clean Title, Status Pill, Metadata Row & Action Controls */}
      <div className="exec-header">
        <div className="stack-xs flex-1" style={{ gap: 8 }}>
          <div className="row-between gap-sm wrap">
            <span className="section-mini-title">
              <Cpu size={12} className="inline-icon" /> Live Execution Panel
            </span>
            <span
              className={`pill exec-state-pill exec-state--${state}`}
              data-testid="execution-state-pill"
            >
              {formatExecutionState(state)}
            </span>
          </div>

          <h3
            className="exec-task-title"
            data-testid="execution-current-task"
            style={{ lineHeight: 1.3 }}
          >
            {activeTaskLabel}
          </h3>

          {plan && (
            <div className="row gap-xs wrap" style={{ marginTop: 2 }}>
              <span className="pill pill-cyan">{plan.mode.toUpperCase()}</span>
              <span className="pill pill-violet">{plan.provider}</span>
              {plan.matchedWorkflowId && (
                <span
                  className="pill pill-emerald"
                  data-testid="execution-reusing-workflow-badge"
                >
                  Reusing Saved Workflow
                </span>
              )}
              {plan.requiresApproval && (
                <span className="pill pill-amber">
                  <ShieldAlert size={11} /> Approval Gate
                </span>
              )}
            </div>
          )}

          {plan?.matchedWorkflowId &&
            plan.extractedVariables &&
            Object.keys(plan.extractedVariables).length > 0 && (
              <div className="row gap-xs wrap" data-testid="execution-extracted-variables">
                {Object.entries(plan.extractedVariables).map(([key, value]) => (
                  <span key={key} className="pill pill-muted mono-small">
                    {key} = {value}
                  </span>
                ))}
              </div>
            )}
        </div>

        {/* Action Controls */}
        {(plan || awaitingApproval || isRunningState) && (
          <div className="row gap-xs wrap" style={{ alignSelf: 'flex-start' }}>
            {plan && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void onExecutePlan(plan)}
                disabled={state === 'executing' || state === 'verifying'}
                data-testid="execute-plan-btn"
              >
                <Play size={14} /> Execute Plan
              </button>
            )}
            {awaitingApproval && (
              <button
                type="button"
                className="btn btn-emerald btn-sm"
                onClick={() => void onApprove()}
                data-testid="execution-approve-btn"
              >
                <Check size={14} /> Approve Step
              </button>
            )}
            {isRunningState && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void onPauseResume()}
                  data-testid="execution-pause-btn"
                >
                  {paused ? <Play size={13} /> : <Pause size={13} />}
                  {paused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  onClick={() => void onCancel()}
                  data-testid="execution-cancel-btn"
                >
                  <Square size={13} /> Cancel Task
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Applied Approved Memories Badge & List */}
      {plan?.appliedMemories && plan.appliedMemories.length > 0 && (
        <div
          data-testid="execution-applied-memories"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 8,
            padding: '9px 12px',
            borderRadius: 'var(--radius-sm)',
            background: 'rgba(79, 70, 229, 0.05)',
            border: '1px solid rgba(79, 70, 229, 0.18)',
          }}
        >
          <span
            className="pill pill-violet"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}
          >
            <Brain size={11} />
            Applied Memory ({plan.appliedMemories.length})
          </span>
          <div className="row gap-xs wrap" style={{ flex: 1, minWidth: 0 }}>
            {plan.appliedMemories.map((memory, idx) => (
              <span
                key={`applied-mem-${idx}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: '#ffffff',
                  border: '1px solid rgba(20, 20, 24, 0.12)',
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11.5,
                  lineHeight: 1.35,
                }}
              >
                {memory}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Sleek Single-Line Day 4 Multi-Agent Activity Strip */}
      {orchestratorEvents.length > 0 && (
        <div className="agent-badge-row" data-testid="multi-agent-activity">
          <span className="agent-badge-label">Multi-Agent</span>
          <div className="agent-chips">
            {AGENT_ROLES.map((role) => {
              const isActive = activeAgent === role.id && isRunningState
              const isCurrent = activeAgent === role.id
              const isUsed = usedAgents.has(role.id)
              return (
                <span
                  key={role.id}
                  className={`agent-chip${
                    isActive
                      ? ' agent-chip--active'
                      : isCurrent
                        ? ' agent-chip--current'
                        : isUsed
                          ? ' agent-chip--used'
                          : ''
                  }`}
                >
                  {role.label}
                </span>
              )
            })}
          </div>
          {(retryCount > 0 || replanCount > 0) && (
            <div className="agent-counters">
              {retryCount > 0 && (
                <span className="agent-chip agent-chip--meta">
                  {retryCount} {retryCount === 1 ? 'retry' : 'retries'}
                </span>
              )}
              {replanCount > 0 && (
                <span className="agent-chip agent-chip--meta">
                  {replanCount} {replanCount === 1 ? 'replan' : 'replans'}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Companion Body: Plan Steps + Live Log */}
      <div className="exec-body-grid exec-body-grid--single">
        {/* Generated Execution Plan */}
        <div className="exec-col stack-sm">
          <div className="row-between">
            <span className="section-mini-title">
              <ListChecks size={12} className="inline-icon" /> Generated Execution Plan
              {plan ? ` (${plan.steps.length} steps)` : ''}
            </span>
          </div>

          {!plan ? (
            <div
              className="empty-inline"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
                gap: 8,
                padding: '24px 20px',
                borderRadius: 'var(--radius-md)',
              }}
            >
              <EmptyPlanIllustration />
              <strong style={{ fontSize: 14, color: 'var(--text-primary)' }}>
                No execution plan staged yet
              </strong>
              <p
                className="muted-small"
                style={{ maxWidth: 320, lineHeight: 1.55, margin: 0 }}
              >
                Enter a goal and click <strong>Plan</strong> — or{' '}
                <strong>Analyze My Screen</strong> — to inspect every step before running.
              </p>
            </div>
          ) : (
            <ol className="plan-steps-list" data-testid="execution-plan-list">
              {plan.steps.map((step, idx) => (
                <li
                  key={step.id}
                  className={`plan-step-card plan-step--${step.status}`}
                  data-testid={`plan-step-${step.index || idx + 1}`}
                  style={{ padding: '12px 14px', gap: 7 }}
                >
                  <div className="plan-step-header">
                    <div className="row gap-xs" style={{ minWidth: 0, flex: '1 1 auto' }}>
                      <span
                        className="step-index"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 22,
                          height: 22,
                          borderRadius: 999,
                          background: 'rgba(79, 70, 229, 0.1)',
                          color: '#4338ca',
                          fontFamily: 'var(--font-mono)',
                          fontSize: 11,
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {step.index || idx + 1}
                      </span>
                      <StepStatusIcon status={step.status} />
                      <strong className="plan-step-title">{step.title}</strong>
                    </div>
                    <div className="row gap-xs wrap">
                      <StepStatusPill status={step.status} />
                      <span className="pill pill-cyan mono-small">
                        {formatToolBadge(step.tool)}
                      </span>
                      {step.requiresApproval && (
                        <span className="pill pill-amber">Approval Required</span>
                      )}
                      {(step.status === 'retrying' || (step.retries ?? 0) > 0) && (
                        <span className="pill pill-amber">Retry #{step.retries ?? 1}</span>
                      )}
                    </div>
                  </div>
                  <p className="plan-step-detail">{step.detail}</p>
                  {step.result && (
                    <div className="plan-step-outcome plan-step-outcome--ok">{step.result}</div>
                  )}
                  {step.error && (
                    <div className="plan-step-outcome plan-step-outcome--err">{step.error}</div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>

        {/* Screenshot Preview, AI Summary, Errors/Retries, Verified Result, Action History */}
        <div className="exec-col stack-sm">
          {/* Current Screenshot Preview */}
          {currentScreenshot && (
            <div className="exec-card stack-xs" data-testid="execution-screenshot-card">
              <div className="row-between">
                <span className="section-mini-title">
                  <Camera size={12} className="inline-icon" /> Current Screenshot Preview
                </span>
                <span className="pill pill-muted">In-memory</span>
              </div>
              <div className="exec-screenshot-frame">
                <img
                  src={currentScreenshot}
                  alt="Current captured desktop preview"
                  className="exec-screenshot-img"
                />
              </div>
            </div>
          )}

          {/* AI Action Summary */}
          {summaryText && (
            <div className="exec-card exec-card--summary" data-testid="execution-ai-summary">
              <span className="obs-label">AI Action Summary</span>
              <p>{summaryText}</p>
            </div>
          )}

          {/* Errors / Retry Status */}
          {(errorMessage || retryingSteps.length > 0 || failedSteps.length > 0) && (
            <div className="exec-card exec-card--error" data-testid="execution-error-status">
              <div className="row gap-xs">
                <AlertTriangle size={14} className="text-amber" />
                <span className="obs-label mb-0">Errors &amp; Retry Status</span>
              </div>
              {errorMessage && <p className="exec-error-text">{errorMessage}</p>}
              {retryingSteps.map((s) => (
                <p key={`retry-${s.id}`} className="muted-small">
                  Step {s.index} ({s.title}) — retries: {s.retries ?? 1}
                </p>
              ))}
              {failedSteps.map((s) => (
                <p key={`fail-${s.id}`} className="exec-error-text">
                  Step {s.index} ({s.title}): {s.error ?? 'Failed'}
                </p>
              ))}
            </div>
          )}

          {/* Final Verified Result */}
          {finalResult && (
            <div className="exec-card exec-card--verified" data-testid="execution-verified-result">
              <div className="row gap-xs">
                <CheckCircle2 size={15} className="text-emerald" />
                <span className="obs-label mb-0">Final Verified Result</span>
              </div>
              <p>{finalResult}</p>
            </div>
          )}

          {/* Action History Feed */}
          <div className="exec-card stack-xs">
            <div className="row-between gap-xs">
              <span className="section-mini-title">
                <History size={12} className="inline-icon" /> Action History
              </span>
              <div className="row gap-xs">
                <span className="muted-small">
                  {historyEntries.length} {historyEntries.length === 1 ? 'event' : 'events'}
                </span>
                {hasOverflowHistory && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setShowAllHistory((v) => !v)}
                    aria-expanded={showAllHistory}
                  >
                    {showAllHistory ? (
                      <>
                        <ChevronUp size={12} /> Show latest {DEFAULT_VISIBLE_HISTORY}
                      </>
                    ) : (
                      <>
                        <ChevronDown size={12} /> Show all ({historyEntries.length})
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
            {historyEntries.length === 0 ? (
              <p className="muted-small">
                Live planning, capture, execution, and verification events will stream here.
              </p>
            ) : (
              <ol
                className="exec-history-list"
                data-testid="execution-history-list"
                style={showAllHistory ? { maxHeight: 340 } : undefined}
              >
                {visibleHistoryEntries.map((item) => (
                  <li key={item.id} className="exec-history-item">
                    <span className={`phase-pill phase-pill--${item.tone}`}>{item.badge}</span>
                    <div className="exec-history-body">
                      <div className="timeline-msg">{item.message}</div>
                      {item.detail && <div className="timeline-detail">{item.detail}</div>}
                    </div>
                    {item.timestamp && (
                      <span className="muted-small mono-small">
                        <Clock size={10} className="inline-icon" />{' '}
                        {new Date(item.timestamp).toLocaleTimeString()}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
