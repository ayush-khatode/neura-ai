import { useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  Eye,
  EyeOff,
  RefreshCw,
  Search,
  Shield,
  Trash2,
} from 'lucide-react'
import type {
  AuditCategory,
  AuditEntry,
  AuditStatus,
  CircuitState,
  ProviderHealth,
  SystemHealthSnapshot,
} from '../../core/types'

export type ActivityViewProps = {
  entries: AuditEntry[]
  health: SystemHealthSnapshot | null
  onRefresh: () => Promise<void>
  onExport: () => Promise<void>
  onClear: () => Promise<void>
  onToggleScreenSharePrivacy: (hidden: boolean) => Promise<void>
}

const AUDIT_CATEGORIES: Array<'all' | AuditCategory> = [
  'all',
  'plan',
  'vision',
  'workflow',
  'schedule',
  'connector',
  'voice',
  'safety',
  'system',
]

const CATEGORY_LABELS: Record<'all' | AuditCategory, string> = {
  all: 'All',
  plan: 'Plan',
  vision: 'Vision',
  workflow: 'Workflow',
  schedule: 'Schedule',
  connector: 'Connector',
  voice: 'Voice',
  safety: 'Safety',
  system: 'System',
}

const CATEGORY_PILL_TONE: Record<AuditCategory, string> = {
  plan: 'pill-violet',
  vision: 'pill-cyan',
  workflow: 'pill-emerald',
  schedule: 'pill-amber',
  connector: 'pill-cyan',
  voice: 'pill-violet',
  safety: 'pill-crimson',
  system: 'pill-muted',
}

const STATUS_DOT_COLOR: Record<AuditStatus, string> = {
  completed: 'var(--emerald-500)',
  failed: 'var(--crimson-500)',
  stopped: 'var(--amber-500)',
  info: 'var(--accent-indigo)',
}

const CORE_PROVIDERS = [
  { key: 'gemini', label: 'Gemini' },
  { key: 'assemblyai', label: 'AssemblyAI' },
  { key: 'convex', label: 'Convex' },
  { key: 'ollama', label: 'Ollama' },
] as const

function formatUptime(uptimeMs: number | undefined): string {
  if (typeof uptimeMs !== 'number' || !Number.isFinite(uptimeMs) || uptimeMs < 0) {
    return '0m 0s'
  }
  const totalSeconds = Math.floor(uptimeMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds}s`
}

function formatLocalTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '—'
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()

  if (sameDay) {
    return date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function circuitPillClass(state: CircuitState): string {
  if (state === 'open') return 'pill-crimson'
  if (state === 'half-open') return 'pill-amber'
  return 'pill-emerald'
}

export function ActivityView({
  entries,
  health,
  onRefresh,
  onExport,
  onClear,
  onToggleScreenSharePrivacy,
}: ActivityViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | AuditCategory>('all')
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [togglingPrivacy, setTogglingPrivacy] = useState(false)

  const hideFromScreenShare = health?.hideFromScreenShare ?? false

  const providerCards = useMemo<Array<{ label: string; metric: ProviderHealth }>>(() => {
    const incoming = health?.providers ?? []
    const used = new Set<number>()

    const mapped: Array<{ label: string; metric: ProviderHealth }> = CORE_PROVIDERS.map(
      ({ key, label }) => {
      const idx = incoming.findIndex(
        (p, i) => !used.has(i) && p.provider.toLowerCase().replace(/[^a-z0-9]/g, '') === key,
      )
      if (idx !== -1) {
        used.add(idx)
        return { label, metric: incoming[idx] }
      }
      return {
        label,
        metric: {
          provider: label,
          state: 'closed' as CircuitState,
          consecutiveFailures: 0,
          lastLatencyMs: null,
        },
      }
    })

    // Include any additional providers reported by the backend
    incoming.forEach((metric, idx) => {
      if (!used.has(idx)) {
        mapped.push({ label: metric.provider, metric })
      }
    })

    return mapped
  }, [health])

  const subsystemItems = useMemo(() => {
    const subs = health?.subsystems
    return [
      { key: 'macHelperBuilt', label: 'macOS Swift Helper', active: Boolean(subs?.macHelperBuilt) },
      {
        key: 'schedulerRunning',
        label: 'Workflow Scheduler',
        active: Boolean(subs?.schedulerRunning),
      },
      { key: 'pythonRuntime', label: 'Python Runtime', active: Boolean(subs?.pythonRuntime) },
      { key: 'convexConfigured', label: 'Convex', active: Boolean(subs?.convexConfigured) },
      { key: 'geminiConfigured', label: 'Gemini', active: Boolean(subs?.geminiConfigured) },
      {
        key: 'assemblyConfigured',
        label: 'AssemblyAI',
        active: Boolean(subs?.assemblyConfigured),
      },
    ]
  }, [health])

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    return [...entries]
      .sort((a, b) => b.timestamp - a.timestamp)
      .filter((entry) => {
        if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false
        if (!q) return true
        return (
          entry.title.toLowerCase().includes(q) ||
          entry.summary.toLowerCase().includes(q) ||
          entry.category.toLowerCase().includes(q) ||
          entry.status.toLowerCase().includes(q) ||
          (entry.surface ?? '').toLowerCase().includes(q)
        )
      })
  }, [entries, categoryFilter, search])

  async function handleRefresh() {
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  async function handleExport() {
    setExporting(true)
    try {
      await onExport()
    } finally {
      setExporting(false)
    }
  }

  async function handleClear() {
    setClearing(true)
    try {
      await onClear()
    } finally {
      setClearing(false)
    }
  }

  async function handleTogglePrivacy() {
    setTogglingPrivacy(true)
    try {
      await onToggleScreenSharePrivacy(!hideFromScreenShare)
    } finally {
      setTogglingPrivacy(false)
    }
  }

  return (
    <div className="view-stack" data-testid="activity-view">
      {/* Header */}
      <div className="view-header">
        <div>
          <h2 className="view-title">Activity &amp; System Health</h2>
          <p className="view-subtitle">
            Persistent execution audit trail, provider circuit breakers, and live subsystem diagnostics.
          </p>
        </div>

        <div className="row gap-xs wrap">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            data-testid="audit-refresh-btn"
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={exporting}
            onClick={() => void handleExport()}
            data-testid="audit-export-btn"
          >
            <Download size={13} />
            {exporting ? 'Exporting…' : 'Export JSON'}
          </button>

          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            disabled={clearing || entries.length === 0}
            onClick={() => void handleClear()}
            data-testid="audit-clear-btn"
          >
            <Trash2 size={13} />
            {clearing ? 'Clearing…' : 'Clear'}
          </button>
        </div>
      </div>

      {/* System Health & Circuit Breakers */}
      <section
        className="glass-panel panel-pad stack-md"
        data-testid="system-health-strip"
      >
        <div className="row-between gap-md wrap">
          <div className="stack-xs">
            <div className="row gap-xs wrap">
              <Activity size={16} className="text-violet" />
              <strong>System Health &amp; Circuit Breakers</strong>
              {health ? (
                <span
                  className={`pill ${
                    health.status === 'healthy' ? 'pill-emerald' : 'pill-amber'
                  }`}
                  data-testid="system-health-status"
                >
                  {health.status === 'healthy' ? (
                    <CheckCircle2 size={12} />
                  ) : (
                    <AlertTriangle size={12} />
                  )}
                  {health.status === 'healthy' ? 'Healthy' : 'Degraded'}
                </span>
              ) : (
                <span className="pill pill-muted">Checking…</span>
              )}
            </div>
            <div className="row gap-md wrap">
              <span className="muted-small row gap-xs">
                <Clock size={12} />
                Uptime:{' '}
                <strong className="mono-small" style={{ color: 'var(--text-primary)' }}>
                  {formatUptime(health?.uptimeMs)}
                </strong>
              </span>
              <span className="muted-small">
                Recorded events:{' '}
                <strong className="mono-small" style={{ color: 'var(--text-primary)' }}>
                  {health?.auditCount ?? entries.length}
                </strong>
              </span>
              {health?.timestamp && (
                <span className="muted-small">
                  Updated:{' '}
                  <span className="mono-small">{formatLocalTimestamp(health.timestamp)}</span>
                </span>
              )}
            </div>
          </div>

          {/* Screen-Share Privacy Toggle Card */}
          <div
            className="stack-xs"
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              background: hideFromScreenShare
                ? 'rgba(5, 150, 105, 0.06)'
                : 'var(--bg-subtle)',
              border: hideFromScreenShare
                ? '1px solid rgba(5, 150, 105, 0.24)'
                : '1px solid var(--border-subtle)',
              maxWidth: '430px',
            }}
          >
            <div className="row-between gap-sm wrap">
              <div className="row gap-xs">
                <Shield
                  size={14}
                  className={hideFromScreenShare ? 'text-emerald' : 'text-muted'}
                />
                <span
                  className={`pill ${hideFromScreenShare ? 'pill-emerald' : 'pill-muted'}`}
                  data-testid="screen-share-status-pill"
                >
                  {hideFromScreenShare ? <EyeOff size={11} /> : <Eye size={11} />}
                  {hideFromScreenShare ? 'Hidden from Share' : 'Visible in Share'}
                </span>
                <span className="pill pill-muted mono-small">⌘⇧H</span>
              </div>

              <button
                type="button"
                className={`btn btn-xs ${
                  hideFromScreenShare ? 'btn-secondary' : 'btn-primary'
                }`}
                disabled={togglingPrivacy}
                onClick={() => void handleTogglePrivacy()}
                data-testid="screen-share-privacy-toggle"
              >
                {togglingPrivacy
                  ? 'Updating…'
                  : hideFromScreenShare
                    ? 'Make Visible'
                    : 'Hide from Share'}
              </button>
            </div>
            <p className="muted-small" style={{ fontSize: '11.5px' }}>
              Uses macOS window content protection to exclude NEURA from ScreenCaptureKit-based
              screen shares and recordings; legacy capture utilities or external cameras are not
              blocked.
            </p>
          </div>
        </div>

        {/* Provider Circuit Breakers Grid */}
        <div className="stack-xs">
          <div className="section-mini-title">Provider Circuit Breakers</div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '12px',
            }}
          >
            {providerCards.map(({ label, metric }) => (
              <div
                key={label}
                className="stack-xs"
                style={{
                  padding: '13px 14px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-subtle)',
                  border:
                    metric.state === 'open'
                      ? '1px solid rgba(220, 38, 38, 0.25)'
                      : metric.state === 'half-open'
                        ? '1px solid rgba(217, 119, 6, 0.26)'
                        : '1px solid var(--border-subtle)',
                }}
              >
                <div className="row-between gap-xs">
                  <strong style={{ fontSize: '13.5px' }}>{label}</strong>
                  <span className={`pill mono-small ${circuitPillClass(metric.state)}`}>
                    {metric.state}
                  </span>
                </div>

                <div className="row-between gap-sm">
                  <span className="muted-small">Latency</span>
                  <span className="mono-small" style={{ color: 'var(--text-primary)' }}>
                    {metric.lastLatencyMs !== null ? `${metric.lastLatencyMs} ms` : '—'}
                  </span>
                </div>

                <div className="row-between gap-sm">
                  <span className="muted-small">Consecutive failures</span>
                  <span
                    className={`mono-small ${
                      metric.consecutiveFailures > 0 ? 'text-crimson' : 'text-muted'
                    }`}
                  >
                    {metric.consecutiveFailures}
                  </span>
                </div>

                {metric.lastError && (
                  <p
                    className="muted-small text-crimson"
                    title={metric.lastError}
                    style={{
                      fontSize: '11.5px',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {metric.lastError}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Subsystem Pills */}
        <div className="stack-xs">
          <div className="section-mini-title">Subsystems</div>
          <div className="row gap-xs wrap">
            {subsystemItems.map((sub) => (
              <span
                key={sub.key}
                className={`pill ${sub.active ? 'pill-emerald' : 'pill-muted'}`}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '999px',
                    background: sub.active ? 'var(--emerald-500)' : '#94a3b8',
                  }}
                />
                {sub.label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Persistent Activity Audit Trail */}
      <section className="glass-panel panel-pad stack-md">
        <div className="row-between gap-md wrap">
          <div className="row gap-xs">
            <Cpu size={16} className="text-cyan" />
            <strong>Persistent Activity Audit Trail</strong>
            <span className="pill pill-muted mono-small">
              {filteredEntries.length} / {entries.length}
            </span>
          </div>

          <div className="search-field" style={{ minWidth: '240px', flex: '0 1 320px' }}>
            <Search size={14} className="search-icon" />
            <input
              type="text"
              className="text-input search-input compact"
              data-testid="audit-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search audit events…"
            />
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="row gap-xs wrap" role="tablist" aria-label="Filter audit category">
          {AUDIT_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              role="tab"
              aria-selected={categoryFilter === category}
              className={`pill-btn ${categoryFilter === category ? 'active' : ''}`}
              onClick={() => setCategoryFilter(category)}
              data-testid={`audit-filter-${category}`}
            >
              {CATEGORY_LABELS[category]}
            </button>
          ))}
        </div>

        {/* Chronological Audit Rows */}
        <div className="stack-xs" data-testid="activity-audit-list">
          {entries.length === 0 ? (
            <div className="empty-state">
              <Activity size={24} className="text-muted" />
              <strong>No activity logged yet</strong>
              <p className="muted-small" style={{ maxWidth: '460px' }}>
                Plans, vision inspections, workflow replays, schedules, connector calls, voice
                sessions, and safety stops are automatically recorded here.
              </p>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="empty-inline row-between wrap">
              <span className="muted-small">
                No audit events match the current category or search filter.
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => {
                  setCategoryFilter('all')
                  setSearch('')
                }}
              >
                Reset filters
              </button>
            </div>
          ) : (
            filteredEntries.map((entry) => (
              <div
                key={entry.id}
                data-testid={`audit-row-${entry.id}`}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '14px',
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div className="row gap-sm" style={{ alignItems: 'flex-start', minWidth: 0, flex: 1 }}>
                  <span
                    title={`Status: ${entry.status}`}
                    aria-label={`Status: ${entry.status}`}
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '999px',
                      marginTop: '7px',
                      flexShrink: 0,
                      background: STATUS_DOT_COLOR[entry.status],
                      boxShadow: `0 0 0 3px color-mix(in srgb, ${STATUS_DOT_COLOR[entry.status]} 16%, transparent)`,
                    }}
                  />

                  <div className="stack-xs" style={{ minWidth: 0, flex: 1, gap: '4px' }}>
                    <div className="row gap-xs wrap">
                      <span className={`pill ${CATEGORY_PILL_TONE[entry.category]}`}>
                        {CATEGORY_LABELS[entry.category]}
                      </span>
                      <strong style={{ fontSize: '13.5px', color: 'var(--text-primary)' }}>
                        {entry.title}
                      </strong>
                      {entry.surface && (
                        <span className="pill pill-muted mono-small">{entry.surface}</span>
                      )}
                      {entry.status === 'failed' && (
                        <span className="pill pill-crimson">failed</span>
                      )}
                      {entry.status === 'stopped' && (
                        <span className="pill pill-amber">stopped</span>
                      )}
                    </div>
                    <p className="muted-small" style={{ color: 'var(--text-secondary)' }}>
                      {entry.summary}
                    </p>
                  </div>
                </div>

                <div
                  className="stack-xs"
                  style={{
                    alignItems: 'flex-end',
                    flexShrink: 0,
                    gap: '3px',
                    textAlign: 'right',
                  }}
                >
                  {typeof entry.durationMs === 'number' && (
                    <span className="pill pill-muted mono-small">{entry.durationMs} ms</span>
                  )}
                  <span
                    className="mono-small text-muted"
                    title={new Date(entry.timestamp).toLocaleString()}
                  >
                    {formatLocalTimestamp(entry.timestamp)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  )
}
