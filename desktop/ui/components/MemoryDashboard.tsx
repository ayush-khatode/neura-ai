import { useMemo, useState } from 'react'
import {
  Brain,
  Check,
  Cloud,
  CloudDownload,
  CloudUpload,
  Edit3,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react'
import type { Config, ResponseMap } from '../../core/ipc'
import type { MemoryCategory, MemoryItem, MemorySettings } from '../../core/types'
import { callBridge, callRaw } from '../bridge'

type SyncReviewResult = ResponseMap['syncReview']

type MemoryDashboardProps = {
  memories: MemoryItem[]
  onMemoriesChange: (memories: MemoryItem[]) => void
  config: Config
  onConfigChange: (config: Config) => void
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void
  onSyncReview?: () => Promise<SyncReviewResult>
  onSyncTransfer?: (
    direction: 'backup' | 'restore' | 'delete',
    itemType: 'workflow' | 'memory',
    id: string,
  ) => Promise<string>
}

const CATEGORIES: Array<'all' | MemoryCategory> = [
  'all',
  'preference',
  'instruction',
  'workflow_tip',
  'context',
]

const CATEGORY_LABELS: Record<'all' | MemoryCategory, string> = {
  all: 'All',
  preference: 'Preference',
  instruction: 'Instruction',
  workflow_tip: 'Workflow Tip',
  context: 'Context',
}

export function MemoryDashboard({
  memories,
  onMemoriesChange,
  config,
  onConfigChange,
  onNotify,
  onSyncReview,
  onSyncTransfer,
}: MemoryDashboardProps) {
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all')

  // Private Cloud Backup (Convex) review-before-transfer state
  const [syncReview, setSyncReview] = useState<SyncReviewResult | null>(null)
  const [syncLoading, setSyncLoading] = useState(false)
  const [syncBusyKey, setSyncBusyKey] = useState<string | null>(null)
  const [syncMessage, setSyncMessage] = useState<string | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)

  // Add new memory form state
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference')
  const [newTitle, setNewTitle] = useState('')
  const [newContent, setNewContent] = useState('')
  const [newApproved, setNewApproved] = useState(true)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editContent, setEditContent] = useState('')
  const [editCategory, setEditCategory] = useState<MemoryCategory>('preference')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return memories.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      )
    })
  }, [memories, search, categoryFilter])

  async function handleAddMemory(e: React.FormEvent) {
    e.preventDefault()
    setFormError(null)
    if (!newTitle.trim() || !newContent.trim()) {
      setFormError('Please provide both a title and memory content.')
      return
    }
    setSaving(true)
    try {
      const saved = await callBridge({
        kind: 'saveMemory',
        category: newCategory,
        title: newTitle.trim(),
        content: newContent.trim(),
        approved: newApproved,
        source: 'user',
      })
      onMemoriesChange([saved, ...memories.filter((m) => m.id !== saved.id)])
      setNewTitle('')
      setNewContent('')
      onNotify(`Saved memory “${saved.title}”.`, 'success')
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save memory.')
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleApproved(item: MemoryItem) {
    try {
      const updated = await callBridge({
        kind: 'saveMemory',
        id: item.id,
        category: item.category,
        title: item.title,
        content: item.content,
        approved: !item.approved,
        source: item.source,
      })
      onMemoriesChange(memories.map((m) => (m.id === updated.id ? updated : m)))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update memory.', 'error')
    }
  }

  function startEdit(item: MemoryItem) {
    setEditingId(item.id)
    setEditTitle(item.title)
    setEditContent(item.content)
    setEditCategory(item.category)
  }

  async function saveEdit(item: MemoryItem) {
    try {
      const updated = await callBridge({
        kind: 'saveMemory',
        id: item.id,
        category: editCategory,
        title: editTitle.trim(),
        content: editContent.trim(),
        approved: item.approved,
        source: item.source,
      })
      onMemoriesChange(memories.map((m) => (m.id === updated.id ? updated : m)))
      setEditingId(null)
      onNotify('Memory updated.', 'success')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error')
    }
  }

  async function handleDelete(id: string) {
    try {
      await callRaw({ kind: 'deleteMemory', id })
      onMemoriesChange(memories.filter((m) => m.id !== id))
      onNotify('Memory deleted.', 'info')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'error')
    }
  }

  async function updatePrivacySettings(patch: Partial<MemorySettings>) {
    const nextSettings: MemorySettings = {
      ...config.memorySettings,
      ...patch,
    }
    try {
      const nextConfig = (await callRaw({
        kind: 'setup',
        provider: config.provider,
        model: config.model,
        shortcut: config.shortcut,
        emergencyShortcut: config.emergencyShortcut,
        memorySettings: nextSettings,
      })) as Config | undefined
      if (nextConfig && typeof nextConfig === 'object' && 'memorySettings' in nextConfig) {
        onConfigChange(nextConfig)
      } else {
        onConfigChange({ ...config, memorySettings: nextSettings })
      }
      if (nextSettings.localOnly) {
        setSyncReview(null)
        setSyncMessage(null)
        setSyncError(null)
      }
      onNotify('Memory privacy & retention settings updated.', 'success')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update privacy settings.', 'error')
    }
  }

  async function handleReviewSync() {
    setSyncLoading(true)
    setSyncError(null)
    setSyncMessage(null)
    try {
      const result = onSyncReview
        ? await onSyncReview()
        : await callBridge({ kind: 'syncReview' })
      setSyncReview(result)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to review Convex backup.'
      setSyncError(msg)
      onNotify(msg, 'error')
    } finally {
      setSyncLoading(false)
    }
  }

  async function handleTransferSync(
    direction: 'backup' | 'restore' | 'delete',
    itemType: 'workflow' | 'memory',
    id: string,
  ) {
    const busyKey = `${direction}:${itemType}:${id}`
    setSyncBusyKey(busyKey)
    setSyncError(null)
    setSyncMessage(null)
    try {
      const message = onSyncTransfer
        ? await onSyncTransfer(direction, itemType, id)
        : (
            await callBridge({
              kind: 'syncTransfer',
              direction,
              itemType,
              id,
            })
          ).message
      setSyncMessage(message)
      onNotify(message, 'success')
      // Refresh side-by-side lists cleanly after explicit per-item transfer
      const refreshed = onSyncReview
        ? await onSyncReview()
        : await callBridge({ kind: 'syncReview' })
      setSyncReview(refreshed)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud backup transfer failed.'
      setSyncError(msg)
      onNotify(msg, 'error')
    } finally {
      setSyncBusyKey(null)
    }
  }

  return (
    <div className="view-stack" data-testid="memory-dashboard">
      <div className="view-header">
        <div>
          <h2 className="view-title">Persistent Memory</h2>
          <p className="view-subtitle">
            Only approved, non-sensitive memories are injected into NEURA’s planning context.
          </p>
        </div>
        <div className="pill pill-violet">
          <Brain size={12} /> {memories.filter((m) => m.approved).length} active / {memories.length} total
        </div>
      </div>

      {/* Privacy & Retention Bar */}
      <section className="glass-panel privacy-bar">
        <div className="row gap-md wrap">
          <div className="row gap-xs">
            <Lock size={15} className="text-emerald" />
            <strong>Privacy &amp; Retention</strong>
          </div>
          <label className="checkbox-row compact">
            <input
              type="checkbox"
              checked={config.memorySettings.localOnly}
              onChange={(e) => void updatePrivacySettings({ localOnly: e.target.checked })}
              data-testid="memory-local-only-toggle"
            />
            <span>Local-only storage (never cloud synced)</span>
          </label>
          <label className="checkbox-row compact">
            <input
              type="checkbox"
              checked={config.memorySettings.autoSuggest}
              onChange={(e) => void updatePrivacySettings({ autoSuggest: e.target.checked })}
            />
            <span>Allow agent suggestions (requires approval)</span>
          </label>
        </div>

        <div className="row gap-xs">
          <span className="muted-small">Retention:</span>
          {[7, 30, 90].map((days) => (
            <button
              key={days}
              type="button"
              className={`pill-btn ${config.memorySettings.retentionDays === days ? 'active' : ''}`}
              onClick={() => void updatePrivacySettings({ retentionDays: days })}
              data-testid={`memory-retention-${days}`}
            >
              {days}d
            </button>
          ))}
        </div>
      </section>

      {/* Private Cloud Backup (Convex) */}
      <section className="glass-panel panel-pad stack-sm" data-testid="private-sync-panel">
        <div className="row-between gap-sm wrap">
          <div className="row gap-xs">
            <Cloud size={16} className="text-cyan" />
            <strong>Private Cloud Backup (Convex)</strong>
            <span className={`pill ${config.memorySettings.localOnly ? 'pill-emerald' : 'pill-cyan'}`}>
              {config.memorySettings.localOnly ? 'Local-Only Active' : 'Review-Before-Transfer'}
            </span>
          </div>
          {!config.memorySettings.localOnly && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={syncLoading || syncBusyKey !== null}
              onClick={() => void handleReviewSync()}
              data-testid="sync-review-btn"
            >
              <RefreshCw size={13} />{' '}
              {syncLoading
                ? 'Loading lists…'
                : syncReview
                  ? 'Refresh Local vs. Convex Cloud'
                  : 'Review Local vs. Convex Cloud'}
            </button>
          )}
        </div>

        {config.memorySettings.localOnly ? (
          <p className="muted-copy">
            Local-only storage is ON, so workflows and memories stay strictly on this device. Turn off
            Local-only above to review and back up to Convex.
          </p>
        ) : (
          <>
            <p className="muted-small">
              Nothing transfers automatically. Review your local items and cloud copies side by
              side, then explicitly choose each workflow or approved memory to back up, restore, or
              delete.
            </p>

            {syncError && (
              <div className="alert-banner alert-error" role="alert">
                {syncError}
              </div>
            )}

            {syncMessage && (
              <div className="alert-banner alert-info" role="status">
                {syncMessage}
              </div>
            )}

            {syncReview && (
              <div className="stack-sm">
                <div className="muted-small">
                  <strong>Destination:</strong> {syncReview.destination}
                </div>

                <div className="memory-grid">
                  {/* Local Items Column */}
                  <div className="stack-xs">
                    <div className="section-mini-title">
                      On This Device ({syncReview.local.length})
                    </div>
                    {syncReview.local.length === 0 ? (
                      <div className="empty-inline">
                        <p className="muted-small">No local workflows or approved memories found.</p>
                      </div>
                    ) : (
                      syncReview.local.map((entry) => {
                        const label =
                          entry.type === 'workflow' ? entry.value.name : entry.value.title
                        const busyKey = `backup:${entry.type}:${entry.value.id}`
                        return (
                          <div
                            key={`local-${entry.type}-${entry.value.id}`}
                            className="memory-card"
                          >
                            <div className="row-between gap-sm wrap">
                              <div className="row gap-xs wrap">
                                <span className="pill pill-violet">{entry.type}</span>
                                <strong className="memory-title">{label}</strong>
                              </div>
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                disabled={syncBusyKey !== null}
                                onClick={() =>
                                  void handleTransferSync('backup', entry.type, entry.value.id)
                                }
                              >
                                <CloudUpload size={13} />{' '}
                                {syncBusyKey === busyKey ? 'Backing up…' : 'Back Up to Cloud'}
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>

                  {/* Remote Convex Cloud Copies Column */}
                  <div className="stack-xs">
                    <div className="section-mini-title">
                      Convex Cloud Copies ({syncReview.remote.length})
                    </div>
                    {syncReview.remote.length === 0 ? (
                      <div className="empty-inline">
                        <p className="muted-small">No cloud copies stored yet.</p>
                      </div>
                    ) : (
                      syncReview.remote.map((entry) => {
                        const label =
                          entry.type === 'workflow' ? entry.value.name : entry.value.title
                        const restoreKey = `restore:${entry.type}:${entry.value.id}`
                        const deleteKey = `delete:${entry.type}:${entry.value.id}`
                        return (
                          <div
                            key={`remote-${entry.type}-${entry.value.id}`}
                            className="memory-card"
                          >
                            <div className="row-between gap-sm wrap">
                              <div className="row gap-xs wrap">
                                <span className="pill pill-cyan">{entry.type}</span>
                                <strong className="memory-title">{label}</strong>
                              </div>
                              <div className="row gap-xs wrap">
                                <button
                                  type="button"
                                  className="btn btn-emerald btn-xs"
                                  disabled={syncBusyKey !== null}
                                  onClick={() =>
                                    void handleTransferSync('restore', entry.type, entry.value.id)
                                  }
                                >
                                  <CloudDownload size={13} />{' '}
                                  {syncBusyKey === restoreKey ? 'Restoring…' : 'Restore Locally'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger-ghost btn-xs"
                                  disabled={syncBusyKey !== null}
                                  onClick={() =>
                                    void handleTransferSync('delete', entry.type, entry.value.id)
                                  }
                                >
                                  <Trash2 size={13} />{' '}
                                  {syncBusyKey === deleteKey ? 'Deleting…' : 'Delete Cloud Copy'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <div className="memory-grid">
        {/* Add New Memory Form */}
        <section className="glass-panel panel-pad">
          <div className="section-mini-title mb-sm">Add Approved Memory</div>
          <div className="alert-banner alert-info mb-sm">
            <ShieldAlert size={15} />
            <span>
              Security guard active: API keys, passwords, tokens, and payment credentials are
              automatically blocked.
            </span>
          </div>

          <form className="stack-sm" onSubmit={handleAddMemory} data-testid="memory-form">
            <label className="field">
              <span>Category</span>
              <select
                className="select-input"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                data-testid="memory-category-select"
              >
                <option value="preference">Preference</option>
                <option value="instruction">Instruction</option>
                <option value="workflow_tip">Workflow Tip</option>
                <option value="context">Context</option>
              </select>
            </label>

            <label className="field">
              <span>Title</span>
              <input
                className="text-input"
                placeholder="e.g. Prefer dark mode dashboards"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                data-testid="memory-title-input"
              />
            </label>

            <label className="field">
              <span>Memory Content</span>
              <textarea
                className="textarea-input"
                rows={4}
                placeholder="Write a clear preference, recurring instruction, or workflow tip…"
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                data-testid="memory-content-input"
              />
            </label>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={newApproved}
                onChange={(e) => setNewApproved(e.target.checked)}
              />
              <span>Approve immediately for active agent context</span>
            </label>

            {formError && (
              <div className="alert-banner alert-error" role="alert" data-testid="memory-form-error">
                {formError}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving}
              data-testid="memory-submit-btn"
            >
              <Plus size={15} /> {saving ? 'Saving…' : 'Save Memory'}
            </button>
          </form>
        </section>

        {/* Search, Filter & List */}
        <section className="glass-panel panel-pad stack-md">
          <div className="row gap-sm wrap">
            <div className="search-field flex-1">
              <Search size={15} className="search-icon" />
              <input
                className="text-input search-input"
                placeholder="Search memories…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                data-testid="memory-search"
              />
            </div>
            <div className="chip-row">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`pill-btn ${categoryFilter === cat ? 'active' : ''}`}
                  onClick={() => setCategoryFilter(cat)}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="empty-inline">
              <p className="muted-copy">No memories match your current filter.</p>
            </div>
          ) : (
            <div className="stack-sm">
              {filtered.map((item) => {
                const isEditing = editingId === item.id
                return (
                  <article
                    key={item.id}
                    className={`memory-card ${item.approved ? 'memory-card--approved' : ''}`}
                    data-testid={`memory-item-${item.id}`}
                  >
                    {isEditing ? (
                      <div className="stack-sm">
                        <div className="row gap-sm">
                          <input
                            className="text-input flex-1"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                          />
                          <select
                            className="select-input compact"
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                          >
                            <option value="preference">Preference</option>
                            <option value="instruction">Instruction</option>
                            <option value="workflow_tip">Workflow Tip</option>
                            <option value="context">Context</option>
                          </select>
                        </div>
                        <textarea
                          className="textarea-input"
                          rows={3}
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                        />
                        <div className="row gap-xs">
                          <button
                            type="button"
                            className="btn btn-primary btn-xs"
                            onClick={() => void saveEdit(item)}
                          >
                            <Check size={13} /> Save
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            onClick={() => setEditingId(null)}
                          >
                            <X size={13} /> Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="row-between gap-sm">
                          <div className="row gap-xs wrap">
                            <span className="pill pill-violet">
                              {CATEGORY_LABELS[item.category]}
                            </span>
                            <span className="pill pill-muted">{item.source}</span>
                            <strong className="memory-title">{item.title}</strong>
                          </div>
                          <div className="row gap-xs">
                            <button
                              type="button"
                              className={`pill-btn ${item.approved ? 'pill-btn--emerald' : ''}`}
                              onClick={() => void handleToggleApproved(item)}
                            >
                              {item.approved ? 'Approved' : 'Unapproved'}
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => startEdit(item)}
                              title="Edit memory"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              onClick={() => void handleDelete(item.id)}
                              title="Delete memory"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                        <p className="memory-content">{item.content}</p>
                      </>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
