import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  BellOff,
  CheckCircle2,
  EyeOff,
  ExternalLink,
  Info,
  Keyboard,
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sliders,
  Square,
} from 'lucide-react'
import {
  CLEAN_SHARE_WINDOW_TITLE,
  DEFAULT_PRIVACY_SETTINGS,
  DEFAULT_PRIVACY_SHORTCUTS,
  PRIVACY_SHORTCUT_LABELS,
  PRIVACY_STATE_META,
} from '../../core/privacyMode'
import type {
  DisplayInfo,
  PermissionStatus,
  PrivacySettings,
  PrivacyShortcuts,
  PrivacyStatePayload,
  PrivacyStatusState,
} from '../../core/types'

export type PrivacySettingsPanelProps = {
  privacyState: PrivacyStatePayload | null
  displays: DisplayInfo[]
  onUpdateSettings: (
    patch: Partial<Omit<PrivacySettings, 'shortcuts'>> & {
      shortcuts?: Partial<PrivacySettings['shortcuts']>
    },
  ) => Promise<void>
  onStartCleanShare: (displayId?: string) => Promise<void>
  onStopCleanShare: () => Promise<void>
  onRefreshPreview: () => Promise<{ image: string | null; capturedAt: number; note?: string }>
  onHideAssistantInstant: () => Promise<void>
  onOpenScreenRecordingSettings: () => Promise<void>
}

const SHORTCUT_FIELDS: Array<{
  key: keyof PrivacyShortcuts
  label: string
  hint: string
}> = [
  {
    key: 'togglePrivacy',
    label: 'Toggle Privacy Mode',
    hint: 'Enable or disable OS capture protection',
  },
  {
    key: 'hideAssistant',
    label: 'Hide / Restore Assistant',
    hint: 'Instantly dismiss or bring back the NEURA HUD',
  },
  {
    key: 'toggleCleanShare',
    label: 'Start / Stop Clean Share',
    hint: 'Toggle the native ScreenCaptureKit output window',
  },
]

function formatAccelerator(accelerator: string): string {
  return accelerator
    .split('+')
    .map((part) => {
      const token = part.trim().toLowerCase()
      if (token === 'commandorcontrol' || token === 'cmdorctrl' || token === 'command' || token === 'cmd') {
        return '⌘'
      }
      if (token === 'shift') return '⇧'
      if (token === 'alt' || token === 'option') return '⌥'
      if (token === 'control' || token === 'ctrl') return '⌃'
      return part.trim().toUpperCase()
    })
    .join('')
}

function renderStatusIcon(state: PrivacyStatusState) {
  switch (state) {
    case 'clean_share_active':
      return <ShieldCheck size={14} />
    case 'privacy_enabled':
      return <Shield size={14} />
    case 'permission_required':
    case 'protection_limited':
      return <ShieldAlert size={14} />
    case 'sharing_interrupted':
      return <AlertTriangle size={14} />
    default:
      return <ShieldOff size={14} />
  }
}

function getPermissionMeta(status: PermissionStatus): { label: string; pillClass: string } {
  switch (status) {
    case 'granted':
      return { label: 'Granted', pillClass: 'pill-emerald' }
    case 'denied':
      return { label: 'Denied', pillClass: 'pill-crimson' }
    case 'not-determined':
      return { label: 'Not Determined', pillClass: 'pill-amber' }
    default:
      return { label: 'Unsupported', pillClass: 'pill-muted' }
  }
}

export function PrivacySettingsPanel({
  privacyState,
  displays,
  onUpdateSettings,
  onStartCleanShare,
  onStopCleanShare,
  onRefreshPreview,
  onHideAssistantInstant,
  onOpenScreenRecordingSettings,
}: PrivacySettingsPanelProps) {
  const settings = privacyState?.settings ?? DEFAULT_PRIVACY_SETTINGS
  const status = privacyState?.status ?? null
  const conflicts = privacyState?.shortcutConflicts ?? []
  const currentState: PrivacyStatusState = status?.state ?? (settings.enabled ? 'privacy_enabled' : 'privacy_off')
  const stateMeta = PRIVACY_STATE_META[currentState]

  const primaryDisplay = displays.find((d) => d.isPrimary) ?? displays[0] ?? null
  const effectiveDisplayId = settings.selectedDisplayId ?? status?.displayId ?? primaryDisplay?.id ?? ''
  const selectedDisplay = displays.find((d) => d.id === effectiveDisplayId) ?? primaryDisplay

  const [togglingPrivacy, setTogglingPrivacy] = useState(false)
  const [hidingInstant, setHidingInstant] = useState(false)
  const [cleanShareBusy, setCleanShareBusy] = useState(false)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewFrame, setPreviewFrame] = useState<{
    image: string | null
    capturedAt: number
    note?: string
  } | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [opacityPercent, setOpacityPercent] = useState<number>(() =>
    Math.round(Math.min(1, Math.max(0.45, settings.overlayOpacity)) * 100),
  )
  const [draftShortcuts, setDraftShortcuts] = useState<PrivacyShortcuts>(() => ({
    ...settings.shortcuts,
  }))
  const [savingShortcuts, setSavingShortcuts] = useState(false)
  const [openingSettings, setOpeningSettings] = useState(false)

  useEffect(() => {
    setOpacityPercent(Math.round(Math.min(1, Math.max(0.45, settings.overlayOpacity)) * 100))
  }, [settings.overlayOpacity])

  useEffect(() => {
    setDraftShortcuts({ ...settings.shortcuts })
  }, [
    settings.shortcuts.togglePrivacy,
    settings.shortcuts.hideAssistant,
    settings.shortcuts.toggleCleanShare,
  ])

  async function handleTogglePrivacy() {
    if (togglingPrivacy) return
    setTogglingPrivacy(true)
    try {
      await onUpdateSettings({ enabled: !settings.enabled })
    } finally {
      setTogglingPrivacy(false)
    }
  }

  async function handleHideInstant() {
    if (hidingInstant) return
    setHidingInstant(true)
    try {
      await onHideAssistantInstant()
    } finally {
      setHidingInstant(false)
    }
  }

  async function handleDisplayChange(nextId: string) {
    await onUpdateSettings({ selectedDisplayId: nextId || null })
  }

  async function handleStartCleanShare() {
    if (cleanShareBusy) return
    setCleanShareBusy(true)
    try {
      await onStartCleanShare(effectiveDisplayId || undefined)
    } finally {
      setCleanShareBusy(false)
    }
  }

  async function handleStopCleanShare() {
    if (cleanShareBusy) return
    setCleanShareBusy(true)
    try {
      await onStopCleanShare()
    } finally {
      setCleanShareBusy(false)
    }
  }

  async function handleRefreshPreview() {
    if (previewBusy) return
    setPreviewBusy(true)
    setPreviewError(null)
    try {
      const result = await onRefreshPreview()
      setPreviewFrame(result)
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to capture preview frame.')
    } finally {
      setPreviewBusy(false)
    }
  }

  async function handleSuppressNotifChange(checked: boolean) {
    await onUpdateSettings({ suppressNotifications: checked })
  }

  async function handleOpacityChange(nextPercent: number) {
    const clamped = Math.min(100, Math.max(45, Math.round(nextPercent)))
    setOpacityPercent(clamped)
    await onUpdateSettings({ overlayOpacity: Number((clamped / 100).toFixed(2)) })
  }

  async function handleSaveShortcuts(e: React.FormEvent) {
    e.preventDefault()
    if (savingShortcuts) return
    setSavingShortcuts(true)
    try {
      await onUpdateSettings({ shortcuts: { ...draftShortcuts } })
    } finally {
      setSavingShortcuts(false)
    }
  }

  async function handleResetShortcuts() {
    if (savingShortcuts) return
    setSavingShortcuts(true)
    const defaults = { ...DEFAULT_PRIVACY_SHORTCUTS }
    setDraftShortcuts(defaults)
    try {
      await onUpdateSettings({ shortcuts: defaults })
    } finally {
      setSavingShortcuts(false)
    }
  }

  async function handleOpenScreenRecording() {
    if (openingSettings) return
    setOpeningSettings(true)
    try {
      await onOpenScreenRecordingSettings()
    } finally {
      setOpeningSettings(false)
    }
  }

  const isCleanShareActive = Boolean(status?.active)
  const resolutionWidth = status?.active && status.width > 0 ? status.width : selectedDisplay?.width ?? 0
  const resolutionHeight = status?.active && status.height > 0 ? status.height : selectedDisplay?.height ?? 0
  const targetFps = status?.fps && status.fps > 0 ? status.fps : 30
  const excludedAppCount = status?.excludedAppCount ?? 0
  const excludedWindowCount = status?.excludedWindowCount ?? 0
  const permissionStatus: PermissionStatus = status?.screenRecordingPermission ?? 'not-determined'
  const permMeta = getPermissionMeta(permissionStatus)
  const windowTitle = status?.windowTitle || CLEAN_SHARE_WINDOW_TITLE

  return (
    <section
      className="privacy-settings-panel stack-md"
      data-testid="privacy-settings-panel"
      aria-label="Privacy Mode and Clean Share Settings"
    >
      {/* 1. Header & Honest Status Banner */}
      <div className="glass-panel panel-pad privacy-hero-card">
        <div className="row-between wrap gap-md">
          <div className="stack-xs flex-1">
            <div className="row wrap gap-sm">
              <h3 className="privacy-section-title">Privacy Mode &amp; Clean Share</h3>
              <span
                className={`privacy-shield-badge privacy-shield--${currentState}`}
                data-testid="privacy-status-badge"
              >
                <span className="privacy-shield-dot" aria-hidden="true" />
                {renderStatusIcon(currentState)}
                <span>{stateMeta.label}</span>
              </span>
            </div>
            <p className="muted-small mb-0">{stateMeta.description}</p>
          </div>

          <div className="privacy-hero-controls">
            <label className="privacy-switch-wrap">
              <span className="privacy-switch-label">Enable Privacy Mode</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.enabled}
                aria-label="Enable Privacy Mode"
                className={`privacy-switch ${settings.enabled ? 'privacy-switch--on' : ''}`}
                onClick={() => void handleTogglePrivacy()}
                disabled={togglingPrivacy}
                data-testid="privacy-enable-toggle"
              >
                <span className="privacy-switch-thumb" />
              </button>
            </label>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleHideInstant()}
              disabled={hidingInstant}
              data-testid="privacy-hide-instant-btn"
              title="Immediately hide the NEURA floating assistant from screen"
            >
              {hidingInstant ? <Loader2 size={14} className="spin" /> : <EyeOff size={14} />}
              <span>Hide Assistant Instantly</span>
              <kbd className="kbd-chip">{formatAccelerator(settings.shortcuts.hideAssistant)}</kbd>
            </button>
          </div>
        </div>

        {status?.error && (
          <div className="alert-banner alert-error compact mt-xs" role="alert">
            <AlertTriangle size={14} />
            <span>{status.error}</span>
          </div>
        )}
      </div>

      {/* Main 2-Column Porcelain Studio Grid */}
      <div className="privacy-settings-grid">
        {/* 2. Clean Share (Native ScreenCaptureKit Filtered Output) */}
        <div className="glass-panel panel-pad stack-md" data-testid="clean-share-card">
          <div className="row-between wrap gap-sm">
            <div className="stack-xs">
              <div className="row gap-xs">
                <Monitor size={16} className="text-violet" />
                <h4>Clean Share (Native ScreenCaptureKit)</h4>
              </div>
              <p className="muted-small mb-0">
                Presents a dedicated GPU-rendered display window with NEURA windows excluded via Apple&apos;s{' '}
                <span className="mono-small">SCContentFilter</span>.
              </p>
            </div>
            <span className={`pill ${isCleanShareActive ? 'pill-emerald' : 'pill-muted'}`}>
              {isCleanShareActive ? `Live · ${targetFps} FPS` : 'Standby'}
            </span>
          </div>

          <div className="stack-sm">
            <label className="field">
              <span>Select Display</span>
              <select
                className="select-input"
                value={effectiveDisplayId}
                onChange={(e) => void handleDisplayChange(e.target.value)}
                data-testid="privacy-display-select"
              >
                {displays.length === 0 ? (
                  <option value="">Primary Display (Auto-detect)</option>
                ) : (
                  displays.map((display) => (
                    <option key={display.id} value={display.id}>
                      {display.label} — {display.width}×{display.height} @{display.scaleFactor}x
                      {display.isPrimary ? ' (Primary)' : ''}
                    </option>
                  ))
                )}
              </select>
            </label>

            <div className="row wrap gap-sm">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleStartCleanShare()}
                disabled={cleanShareBusy || isCleanShareActive}
                data-testid="clean-share-start-btn"
              >
                {cleanShareBusy && !isCleanShareActive ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>Start Clean Share</span>
              </button>

              <button
                type="button"
                className="btn btn-danger-ghost btn-sm"
                onClick={() => void handleStopCleanShare()}
                disabled={cleanShareBusy || !isCleanShareActive}
                data-testid="clean-share-stop-btn"
              >
                {cleanShareBusy && isCleanShareActive ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Square size={13} />
                )}
                <span>Stop Clean Share</span>
              </button>
            </div>
          </div>

          {/* Meeting Sharing Instructions Callout */}
          <div className="privacy-callout">
            <div className="row gap-xs mb-xs">
              <Info size={14} className="text-violet" />
              <strong className="privacy-callout-title">How to share in meetings</strong>
            </div>
            <p className="privacy-callout-copy mb-0">
              To present a clean desktop while keeping NEURA interactive on your Mac, open Google Meet,
              Zoom, Discord, Microsoft Teams, or OBS → select <strong>Share Window</strong> → choose{' '}
              <strong>
                <code>{windowTitle}</code>
              </strong>
              .
            </p>
          </div>

          {/* Live Telemetry & On-Demand Preview */}
          <div className="stack-sm" data-testid="clean-share-preview-box">
            <div className="row-between wrap gap-xs">
              <span className="section-mini-title">Live Telemetry &amp; On-Demand Preview</span>
              {isCleanShareActive && status?.filterVerified ? (
                <span className="pill pill-emerald">
                  <CheckCircle2 size={12} /> Filter Verified
                </span>
              ) : (
                <span className="pill pill-muted">
                  {isCleanShareActive ? 'Filter Unverified' : 'Not Streaming'}
                </span>
              )}
            </div>

            <div className="privacy-telemetry-strip">
              <div className="privacy-stat-chip">
                <span className="privacy-stat-label">Resolution</span>
                <strong className="mono-small">
                  {resolutionWidth > 0 && resolutionHeight > 0
                    ? `${resolutionWidth}×${resolutionHeight}`
                    : 'Auto'}
                </strong>
              </div>
              <div className="privacy-stat-chip">
                <span className="privacy-stat-label">Target Rate</span>
                <strong className="mono-small">{targetFps} FPS</strong>
              </div>
              <div className="privacy-stat-chip">
                <span className="privacy-stat-label">Excluded NEURA</span>
                <strong className="mono-small">
                  {excludedAppCount} app · {excludedWindowCount} win
                </strong>
              </div>
            </div>

            <div className="privacy-preview-stage">
              {previewFrame?.image ? (
                <div className="stack-xs full-width">
                  <img
                    src={previewFrame.image}
                    alt="Clean Share on-demand preview frame"
                    className="privacy-preview-img"
                  />
                  <div className="row-between wrap gap-xs">
                    <span className="muted-small">
                      {previewFrame.note || 'Downscaled on-demand verification snapshot'}
                    </span>
                    <span className="mono-small text-muted">
                      Captured {new Date(previewFrame.capturedAt).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="privacy-preview-empty">
                  <Monitor size={20} className="text-muted" />
                  <p className="muted-small mb-0">
                    {previewFrame?.note ??
                      'NEURA renders Clean Share natively on GPU at 30 FPS and does not stream uncompressed base64 video over IPC. Capture a single on-demand preview frame anytime to verify what attendees see.'}
                  </p>
                </div>
              )}
            </div>

            {previewError && (
              <div className="alert-banner alert-error compact" role="alert">
                <AlertTriangle size={14} />
                <span>{previewError}</span>
              </div>
            )}

            <div className="row-between wrap gap-sm">
              <span className="muted-small">
                Native GPU output at 30 FPS · zero continuous IPC frame streaming.
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleRefreshPreview()}
                disabled={previewBusy}
                data-testid="clean-share-preview-btn"
              >
                {previewBusy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                <span>Refresh Preview Frame</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Presentation Controls, Shortcuts & macOS Compatibility */}
        <div className="stack-md">
          {/* 3. Presentation Controls & Overlay Appearance */}
          <div className="glass-panel panel-pad stack-md">
            <div className="row gap-xs">
              <Sliders size={16} className="text-violet" />
              <h4>Presentation Controls &amp; Overlay Appearance</h4>
            </div>

            <label className="checkbox-row privacy-check-card">
              <input
                type="checkbox"
                checked={settings.suppressNotifications}
                onChange={(e) => void handleSuppressNotifChange(e.target.checked)}
                data-testid="privacy-suppress-notif-toggle"
              />
              <div className="stack-xs">
                <span className="privacy-check-title">
                  <BellOff size={13} className="inline-icon" />
                  Disable Assistant Notifications During Presentations
                </span>
                <span className="muted-small">
                  Silences non-critical assistant toasts and passive banners while Privacy Mode or Clean
                  Share is active.
                </span>
              </div>
            </label>

            <div className="stack-xs">
              <div className="row-between">
                <label htmlFor="privacy-opacity-range" className="privacy-field-label">
                  Floating Overlay Opacity
                </label>
                <span className="pill pill-violet mono-small" data-testid="privacy-opacity-readout">
                  {opacityPercent}%
                </span>
              </div>
              <input
                id="privacy-opacity-range"
                type="range"
                min={45}
                max={100}
                step={1}
                value={opacityPercent}
                onChange={(e) => void handleOpacityChange(Number(e.target.value))}
                className="privacy-opacity-slider"
                data-testid="privacy-opacity-slider"
              />
              <div className="row-between muted-small mono-small">
                <span>45%</span>
                <span>100%</span>
              </div>
            </div>
          </div>

          {/* 4. Configurable Global Shortcuts */}
          <form
            className="glass-panel panel-pad stack-md"
            onSubmit={(e) => void handleSaveShortcuts(e)}
            data-testid="privacy-shortcuts-section"
          >
            <div className="row-between wrap gap-xs">
              <div className="row gap-xs">
                <Keyboard size={16} className="text-violet" />
                <h4>Global Privacy Shortcuts</h4>
              </div>
              <span className="muted-small">Electron accelerator format</span>
            </div>

            <div className="stack-sm">
              {SHORTCUT_FIELDS.map(({ key, label, hint }) => (
                <div key={key} className="privacy-shortcut-row">
                  <div className="row-between gap-xs">
                    <label htmlFor={`shortcut-${key}`} className="privacy-field-label">
                      {label}
                    </label>
                    <kbd className="kbd-chip privacy-shortcut-kbd">
                      {formatAccelerator(draftShortcuts[key])}
                    </kbd>
                  </div>
                  <input
                    id={`shortcut-${key}`}
                    type="text"
                    className="text-input compact mono-small"
                    value={draftShortcuts[key]}
                    onChange={(e) =>
                      setDraftShortcuts((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    placeholder={DEFAULT_PRIVACY_SHORTCUTS[key]}
                    data-testid={`privacy-shortcut-${key}`}
                  />
                  <span className="muted-small">{hint}</span>
                </div>
              ))}
            </div>

            {conflicts.length > 0 && (
              <div
                className="alert-banner alert-warn privacy-conflict-box"
                role="alert"
                data-testid="privacy-shortcut-conflicts"
              >
                <AlertTriangle size={15} className="privacy-conflict-icon" />
                <div className="stack-xs flex-1">
                  <strong>Shortcut registration conflict</strong>
                  <ul className="privacy-conflict-list">
                    {conflicts.map((conflict) => (
                      <li key={`${conflict.key}-${conflict.accelerator}`}>
                        <span className="mono-small">{conflict.accelerator}</span> (
                        {PRIVACY_SHORTCUT_LABELS[conflict.key]}): {conflict.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div className="row wrap gap-sm">
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={savingShortcuts}
                data-testid="privacy-shortcuts-save-btn"
              >
                {savingShortcuts ? <Loader2 size={14} className="spin" /> : null}
                <span>Save Shortcuts</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void handleResetShortcuts()}
                disabled={savingShortcuts}
                data-testid="privacy-shortcuts-reset-btn"
              >
                <RotateCcw size={13} />
                <span>Reset Defaults</span>
              </button>
            </div>
          </form>

          {/* 5. macOS Permissions & Capture Protection Compatibility */}
          <div className="glass-panel panel-pad stack-md" data-testid="privacy-compat-card">
            <div className="row-between wrap gap-xs">
              <div className="row gap-xs">
                <Shield size={16} className="text-violet" />
                <h4>macOS Permissions &amp; Compatibility</h4>
              </div>
              <span className={`pill ${permMeta.pillClass}`} data-testid="privacy-screen-perm-pill">
                Screen Recording: {permMeta.label}
              </span>
            </div>

            <div className="row-between wrap gap-sm privacy-perm-bar">
              <span className="muted-small">
                Required by Apple ScreenCaptureKit to generate the filtered{' '}
                <span className="mono-small">{windowTitle}</span> window.
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleOpenScreenRecording()}
                disabled={openingSettings}
                data-testid="privacy-open-screen-settings"
              >
                {openingSettings ? <Loader2 size={14} className="spin" /> : <ExternalLink size={14} />}
                <span>Open macOS Screen Recording Settings</span>
              </button>
            </div>

            <div className="privacy-compat-box">
              <div className="row gap-xs mb-xs">
                <Info size={14} className="text-cyan" />
                <strong className="privacy-compat-title">Capture Protection Compatibility</strong>
              </div>
              <p className="muted-small mb-xs">
                <code>BrowserWindow.setContentProtection(true)</code> (<code>NSWindowSharingNone</code>)
                is best-effort on modern macOS ScreenCaptureKit — full-display captures in some meeting
                apps may still include protected windows.
              </p>
              <p className="muted-small mb-0">
                For reliable presentation hygiene, start <strong>Clean Share</strong>, which uses
                Apple&apos;s documented <code>SCContentFilter</code> to exclude NEURA windows cleanly from
                the shared output window.
              </p>
              {status?.captureProtectionNote && (
                <p className="privacy-runtime-note mono-small mt-xs mb-0">
                  Runtime note: {status.captureProtectionNote}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
