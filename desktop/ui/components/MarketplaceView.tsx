import { useMemo, useState } from 'react'
import {
  CheckCircle2,
  Layers,
  Play,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Star,
  Upload,
  User,
  X,
} from 'lucide-react'
import type { WorkflowDefinition } from '../../core/types'

type MarketplaceViewProps = {
  items: WorkflowDefinition[]
  onApproveImport: (workflow: WorkflowDefinition) => Promise<void>
  onRate?: (slug: string, rating: number) => Promise<{ averageRating: number; ratingCount: number }>
  onRefresh?: () => Promise<void>
  onOpenStudio?: () => void
}

const CATEGORIES = ['all', 'research', 'productivity', 'development', 'documents'] as const
type MarketCategory = (typeof CATEGORIES)[number]

export function MarketplaceView({
  items,
  onApproveImport,
  onRate,
  onRefresh,
  onOpenStudio,
}: MarketplaceViewProps) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<MarketCategory>('all')
  const [inspectingId, setInspectingId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [hoverRating, setHoverRating] = useState<number | null>(null)
  const [ratingBusy, setRatingBusy] = useState(false)
  const [userRatings, setUserRatings] = useState<Record<string, number>>({})
  const [ratingStats, setRatingStats] = useState<
    Record<string, { averageRating: number; ratingCount: number }>
  >({})

  const inspecting = useMemo(
    () => (inspectingId ? items.find((item) => item.id === inspectingId) ?? null : null),
    [items, inspectingId],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter((wf) => {
      if (category !== 'all' && wf.category !== category) return false
      if (!q) return true
      return (
        wf.name.toLowerCase().includes(q) ||
        wf.description.toLowerCase().includes(q) ||
        wf.author.toLowerCase().includes(q) ||
        wf.category.toLowerCase().includes(q)
      )
    })
  }, [items, search, category])

  async function handleConfirmImport() {
    if (!inspecting) return
    setImporting(true)
    try {
      await onApproveImport(inspecting)
      setInspectingId(null)
    } finally {
      setImporting(false)
    }
  }

  async function handleRefreshClick() {
    if (!onRefresh || refreshing) return
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  async function handleRateClick(slug: string, rating: number) {
    if (!onRate || ratingBusy) return
    setRatingBusy(true)
    try {
      const updated = await onRate(slug, rating)
      setUserRatings((prev) => ({ ...prev, [slug]: rating }))
      setRatingStats((prev) => ({ ...prev, [slug]: updated }))
    } finally {
      setRatingBusy(false)
    }
  }

  return (
    <div className="view-stack" data-testid="marketplace-view">
      <div className="view-header">
        <div>
          <h2 className="view-title">Community Workflow Library</h2>
          <p className="view-subtitle">
            Inspect every step and required permission before importing any workflow into your
            Studio.
          </p>
        </div>
        <div className="row gap-xs wrap">
          <span className="pill pill-emerald">
            <ShieldCheck size={12} /> Inspect-Before-Execute Enforced
          </span>
          {onOpenStudio && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onOpenStudio}
              data-testid="marketplace-publish-studio-btn"
            >
              <Upload size={14} /> Publish from Studio
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={refreshing}
              onClick={() => void handleRefreshClick()}
              data-testid="marketplace-refresh-btn"
            >
              <RefreshCw size={14} /> {refreshing ? 'Refreshing…' : 'Refresh Library'}
            </button>
          )}
        </div>
      </div>

      {/* Search & Category Filters */}
      <div className="glass-panel panel-pad row-between gap-sm wrap">
        <div className="search-field flex-1">
          <Search size={15} className="search-icon" />
          <input
            className="text-input search-input"
            placeholder="Search community workflows by name, author, or task…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="marketplace-search"
          />
        </div>
        <div className="chip-row">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`pill-btn ${category === cat ? 'active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat === 'all' ? 'All' : cat[0].toUpperCase() + cat.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Marketplace Cards */}
      {filtered.length === 0 ? (
        <div className="glass-panel empty-state">
          <p className="muted-copy">No community workflows match your search.</p>
        </div>
      ) : (
        <div className="market-grid">
          {filtered.map((wf) => (
            <article key={wf.id} className="glass-panel market-card">
              <div className="row-between gap-xs">
                <span className="pill pill-violet">{wf.category}</span>
                <span className="pill pill-muted">v{wf.version}</span>
              </div>

              <h3 className="market-card-title">{wf.name}</h3>
              <p className="market-card-desc">{wf.description}</p>

              <div className="market-meta-grid">
                <span className="meta-stat">
                  <User size={12} /> {wf.author}
                </span>
                <span className="meta-stat">
                  <Play size={12} /> {wf.runCount} runs
                </span>
                <span className="meta-stat">
                  <Star size={12} className="text-amber" />{' '}
                  {(ratingStats[wf.id]?.averageRating ?? wf.rating ?? 4.8).toFixed(1)}
                </span>
                <span className="meta-stat">
                  <Shield size={12} className="text-cyan" /> {wf.permissions.length} perms
                </span>
              </div>

              <div className="market-card-footer">
                <span className="muted-small">
                  <Layers size={12} /> {wf.steps.length} steps · {wf.surface}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setHoverRating(null)
                    setInspectingId(wf.id)
                  }}
                  data-testid={`marketplace-inspect-${wf.id}`}
                >
                  Inspect &amp; Import
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Inspection Drawer / Modal */}
      {inspecting && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect ${inspecting.name}`}
          data-testid="marketplace-inspector"
        >
          <div className="drawer-card glass-panel">
            <div className="modal-header">
              <div>
                <div className="row gap-xs mb-xs">
                  <span className="pill pill-violet">{inspecting.category}</span>
                  <span className="pill pill-muted">v{inspecting.version}</span>
                  <span className="pill pill-cyan">{inspecting.surface}</span>
                </div>
                <h3>{inspecting.name}</h3>
                <p className="muted-small">
                  By {inspecting.author} · {inspecting.runCount} verified runs
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setInspectingId(null)}
                aria-label="Close inspector"
              >
                <X size={18} />
              </button>
            </div>

            <div className="alert-banner alert-info">
              <ShieldCheck size={16} />
              <span>
                Review every required permission and workflow step below before importing into your
                Studio. Importing does not auto-execute the workflow.
              </span>
            </div>

            <div className="drawer-scroll stack-md">
              <p className="muted-copy">{inspecting.description}</p>

              {/* Interactive 1-5 Star Community Rating */}
              <div className="glass-panel panel-pad row-between gap-sm wrap">
                <div>
                  <div className="section-mini-title">Rate This Workflow</div>
                  <p className="muted-small">
                    Average:{' '}
                    <strong>
                      {(
                        ratingStats[inspecting.id]?.averageRating ??
                        inspecting.rating ??
                        4.8
                      ).toFixed(1)}
                    </strong>{' '}
                    / 5
                    {ratingStats[inspecting.id]?.ratingCount
                      ? ` (${ratingStats[inspecting.id].ratingCount} ratings)`
                      : ''}
                    {userRatings[inspecting.id]
                      ? ` · You rated ${userRatings[inspecting.id]}★`
                      : ''}
                  </p>
                </div>
                <div
                  className="row gap-xs"
                  role="group"
                  aria-label="Rate workflow from 1 to 5 stars"
                  onMouseLeave={() => setHoverRating(null)}
                >
                  {[1, 2, 3, 4, 5].map((star) => {
                    const activeValue =
                      hoverRating ??
                      userRatings[inspecting.id] ??
                      Math.round(
                        ratingStats[inspecting.id]?.averageRating ?? inspecting.rating ?? 0,
                      )
                    const filled = star <= activeValue
                    return (
                      <button
                        key={star}
                        type="button"
                        className={`pill-btn ${filled ? 'active' : ''}`}
                        disabled={ratingBusy || !onRate}
                        onMouseEnter={() => setHoverRating(star)}
                        onClick={() => void handleRateClick(inspecting.id, star)}
                        aria-label={`Rate ${star} ${star === 1 ? 'star' : 'stars'}`}
                        data-testid={`marketplace-rate-${star}`}
                      >
                        <Star
                          size={14}
                          className={filled ? 'text-amber' : ''}
                          fill={filled ? 'currentColor' : 'none'}
                        />
                        <span>{star}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Permissions Section */}
              <div>
                <div className="section-mini-title mb-xs">
                  Required Permissions ({inspecting.permissions.length})
                </div>
                <ul className="perm-list">
                  {inspecting.permissions.map((perm, idx) => (
                    <li key={`${perm}-${idx}`} className="perm-item">
                      <Shield size={14} className="text-amber" />
                      <span>{perm}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Variables Section */}
              {inspecting.variables.length > 0 && (
                <div>
                  <div className="section-mini-title mb-xs">
                    Input Variables ({inspecting.variables.length})
                  </div>
                  <div className="chip-row">
                    {inspecting.variables.map((v) => (
                      <span key={v.key} className="pill pill-cyan">
                        <code>{`{{${v.key}}}`}</code> = {v.defaultValue || '""'}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Every Step Audit List */}
              <div>
                <div className="section-mini-title mb-xs">
                  Complete Step Audit ({inspecting.steps.length} steps)
                </div>
                <ol className="audit-step-list">
                  {inspecting.steps.map((step, idx) => (
                    <li key={step.id} className="audit-step-card">
                      <div className="row-between gap-xs">
                        <div className="row gap-xs">
                          <span className="step-index">{idx + 1}</span>
                          <span className={`pill pill-kind-${step.kind}`}>{step.kind}</span>
                          <strong>{step.title}</strong>
                        </div>
                        {step.requiresApproval && (
                          <span className="run-badge run-badge--approval">approval gate</span>
                        )}
                      </div>
                      <p className="muted-small">{step.description}</p>
                      <div className="row gap-sm wrap mono-small text-muted">
                        {step.actionKind && <span>action: {step.actionKind}</span>}
                        {step.targetLabel && <span>target: “{step.targetLabel}”</span>}
                        {step.selector && <span>selector: {step.selector}</span>}
                        {step.expectedText && <span>verify: “{step.expectedText}”</span>}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setInspectingId(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-emerald"
                onClick={() => void handleConfirmImport()}
                disabled={importing}
                data-testid="marketplace-approve-import"
              >
                {importing ? (
                  'Importing…'
                ) : (
                  <>
                    <CheckCircle2 size={15} /> Approve &amp; Import to Studio
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
