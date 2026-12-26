import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  KeyRound,
  LogIn,
  LogOut,
  Play,
  Plug,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
  WifiOff,
} from 'lucide-react'
import type {
  ConnectorActionResult,
  ConnectorId,
  ConnectorInfo,
  PlatformCapabilities,
  UpdateCheckResult,
  WorkspaceProfile,
} from '../../core/types'
import { callBridge } from '../bridge'

export type ConnectorsPanelProps = {
  workspaceProfile?: WorkspaceProfile | null
  connectors?: ConnectorInfo[]
  platformCapabilities?: PlatformCapabilities | null
  updateResult?: UpdateCheckResult | null
  currentVersion?: string
  onSignInWorkspace?: (input: {
    handle: string
    passphrase: string
    displayName?: string
  }) => Promise<WorkspaceProfile | void>
  onSignOutWorkspace?: () => Promise<WorkspaceProfile | void>
  onConfigureConnector?: (input: {
    id: ConnectorId
    token?: string
    webhookUrl?: string
    clear?: boolean
  }) => Promise<ConnectorInfo | void>
  onRunConnector?: (input: {
    id: ConnectorId
    action: string
    params: Record<string, string>
    approved?: boolean
  }) => Promise<ConnectorActionResult | void>
  onCheckUpdates?: () => Promise<UpdateCheckResult | void>
  onNotify?: (message: string, tone?: 'info' | 'success' | 'error') => void
}

const DEFAULT_GUEST_PROFILE: WorkspaceProfile = {
  signedIn: false,
  handle: 'guest',
  displayName: 'Guest (Local Only)',
  workspaceId: 'local',
  cloudEnabled: false,
  lastUpdatedAt: 0,
}

const FALLBACK_CONNECTORS: ConnectorInfo[] = [
  {
    id: 'github',
    name: 'GitHub Research',
    description: 'Search public repositories, inspect metadata, and pull README summaries without signing in.',
    category: 'dev',
    requiresAuth: false,
    configured: true,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'search_repos',
        label: 'Search Repos',
        mutating: false,
        placeholder: 'e.g. electron playwright agent',
      },
    ],
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia Lookup',
    description: 'Fetch concise factual summaries directly from Wikipedia for research and grounding.',
    category: 'research',
    requiresAuth: false,
    configured: true,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'summary',
        label: 'Lookup Topic',
        mutating: false,
        placeholder: 'e.g. PBKDF2 or Model Context Protocol',
      },
    ],
  },
  {
    id: 'local-reports',
    name: 'Local Markdown Reports',
    description: 'Save or inspect structured Markdown reports directly inside your local NEURA reports directory.',
    category: 'workspace',
    requiresAuth: false,
    configured: true,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'save_report',
        label: 'Save Report',
        mutating: false,
        placeholder: 'Report title or summary text…',
      },
    ],
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search pages or append structured notes to your Notion workspace using an integration token.',
    category: 'workspace',
    requiresAuth: true,
    configured: false,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'create_page',
        label: 'Append Note',
        mutating: true,
        placeholder: 'Note title or content…',
      },
    ],
  },
  {
    id: 'slack',
    name: 'Slack Webhook',
    description: 'Send workflow summaries and completion alerts to a Slack channel via Incoming Webhook.',
    category: 'messaging',
    requiresAuth: true,
    configured: false,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'post_message',
        label: 'Send Message',
        mutating: true,
        placeholder: 'Message text to post to Slack…',
      },
    ],
  },
  {
    id: 'linear',
    name: 'Linear',
    description: 'Create or inspect engineering issues in Linear using a personal API key.',
    category: 'dev',
    requiresAuth: true,
    configured: false,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'create_issue',
        label: 'Create Issue',
        mutating: true,
        placeholder: 'Issue title…',
      },
    ],
  },
]

function buildConnectorParams(
  connectorId: ConnectorId,
  rawValue: string,
): Record<string, string> {
  const value = rawValue.trim()
  const base: Record<string, string> = {
    input: value,
    query: value,
    text: value,
    title: value,
    message: value,
  }
  if (connectorId === 'github' && /^[^/\s]+\/[^/\s]+$/.test(value)) {
    base.repo = value
  }
  if (connectorId === 'local-reports' || connectorId === 'notion') {
    const split = value.split(/\s*::\s*|\s*\|\s*/)
    if (split.length >= 2) {
      base.title = split[0].trim()
      base.content = split.slice(1).join(' | ').trim()
    } else {
      base.content = value
    }
  }
  return base
}

export function ConnectorsPanel({
  workspaceProfile: controlledProfile,
  connectors: controlledConnectors,
  platformCapabilities: controlledCapabilities,
  updateResult: controlledUpdateResult,
  currentVersion,
  onSignInWorkspace,
  onSignOutWorkspace,
  onConfigureConnector,
  onRunConnector,
  onCheckUpdates,
  onNotify,
}: ConnectorsPanelProps) {
  // Self-loaded fallback state when parent omits controlled props
  const [localProfile, setLocalProfile] = useState<WorkspaceProfile>(DEFAULT_GUEST_PROFILE)
  const [localConnectors, setLocalConnectors] = useState<ConnectorInfo[]>(FALLBACK_CONNECTORS)
  const [localCapabilities, setLocalCapabilities] = useState<PlatformCapabilities | null>(null)
  const [localUpdateResult, setLocalUpdateResult] = useState<UpdateCheckResult | null>(null)

  // Workspace Auth form state
  const [handle, setHandle] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)

  // Connector interaction state
  const [selectedActions, setSelectedActions] = useState<Record<string, string>>({})
  const [actionInputs, setActionInputs] = useState<Record<string, string>>({})
  const [actionApproved, setActionApproved] = useState<Record<string, boolean>>({})
  const [openConfigId, setOpenConfigId] = useState<ConnectorId | null>(null)
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({})
  const [busyConnectorId, setBusyConnectorId] = useState<ConnectorId | null>(null)
  const [results, setResults] = useState<Record<string, ConnectorActionResult>>({})

  // Updater state
  const [checkingUpdates, setCheckingUpdates] = useState(false)

  const profile = controlledProfile ?? localProfile
  const connectors =
    controlledConnectors && controlledConnectors.length > 0
      ? controlledConnectors
      : localConnectors
  const capabilities = controlledCapabilities ?? localCapabilities
  const updateResult = controlledUpdateResult ?? localUpdateResult

  useEffect(() => {
    let active = true
    async function hydrate() {
      if (controlledProfile === undefined) {
        try {
          const res = await callBridge({ kind: 'workspaceProfile' })
          if (active && res) setLocalProfile(res)
        } catch {
          // Preview fallback stays on Guest (Local Only)
        }
      }
      if (controlledConnectors === undefined) {
        try {
          const list = await callBridge({ kind: 'listConnectors' })
          if (active && Array.isArray(list) && list.length > 0) setLocalConnectors(list)
        } catch {
          // Preview fallback keeps built-in connector metadata visible
        }
      }
      if (controlledCapabilities === undefined) {
        try {
          const caps = await callBridge({ kind: 'platformCapabilities' })
          if (active && caps) setLocalCapabilities(caps)
        } catch {
          // Optional in Web Preview mode
        }
      }
    }
    void hydrate()
    return () => {
      active = false
    }
  }, [controlledProfile, controlledConnectors, controlledCapabilities])

  function notify(message: string, tone: 'info' | 'success' | 'error' = 'info') {
    onNotify?.(message, tone)
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault()
    const cleanHandle = handle.trim().replace(/^@+/, '')
    if (!cleanHandle || !passphrase.trim()) {
      setAuthError('Enter both a workspace handle and a local passphrase.')
      return
    }
    setAuthBusy(true)
    setAuthError(null)
    try {
      const payload = {
        handle: cleanHandle,
        passphrase,
        displayName: displayName.trim() || undefined,
      }
      const next = onSignInWorkspace
        ? await onSignInWorkspace(payload)
        : await callBridge({ kind: 'signInWorkspace', ...payload })
      if (next) setLocalProfile(next)
      setPassphrase('')
      notify(`Signed in & paired workspace @${cleanHandle}.`, 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in to workspace.'
      setAuthError(msg)
      notify(msg, 'error')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleSignOut() {
    setAuthBusy(true)
    setAuthError(null)
    try {
      const next = onSignOutWorkspace
        ? await onSignOutWorkspace()
        : await callBridge({ kind: 'signOutWorkspace' })
      setLocalProfile(next ?? DEFAULT_GUEST_PROFILE)
      notify('Signed out of workspace sync. Switched to Guest (Local Only).', 'info')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign out.'
      setAuthError(msg)
      notify(msg, 'error')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleSaveConnectorConfig(connector: ConnectorInfo, clear = false) {
    const rawSecret = (secretInputs[connector.id] ?? '').trim()
    if (!clear && !rawSecret) {
      notify(`Enter a ${connector.id === 'slack' ? 'Slack webhook URL' : 'token'} first.`, 'error')
      return
    }
    setBusyConnectorId(connector.id)
    try {
      const req = clear
        ? { id: connector.id, clear: true }
        : connector.id === 'slack'
          ? { id: connector.id, webhookUrl: rawSecret }
          : { id: connector.id, token: rawSecret }
      const updated = onConfigureConnector
        ? await onConfigureConnector(req)
        : await callBridge({ kind: 'configureConnector', ...req })
      if (updated) {
        setLocalConnectors((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
      }
      setSecretInputs((prev) => ({ ...prev, [connector.id]: '' }))
      if (clear) {
        notify(`Cleared encrypted credentials for ${connector.name}.`, 'info')
      } else {
        setOpenConfigId(null)
        notify(`Saved encrypted credentials for ${connector.name} in safeStorage.`, 'success')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to configure ${connector.name}.`
      notify(msg, 'error')
    } finally {
      setBusyConnectorId(null)
    }
  }

  async function handleRunConnector(connector: ConnectorInfo) {
    const action =
      connector.actions.find((a) => a.name === selectedActions[connector.id]) ??
      connector.actions[0]
    if (!action) return
    const input = (actionInputs[connector.id] ?? '').trim()
    if (!input) {
      notify(`Enter input for ${connector.name} (${action.label}).`, 'error')
      return
    }
    const needsApproval = action.mutating || connector.requiresApprovalToWrite
    const isApproved = Boolean(actionApproved[connector.id])
    if (needsApproval && !isApproved) {
      notify(`Check the explicit approval box before running ${action.label}.`, 'error')
      return
    }
    setBusyConnectorId(connector.id)
    try {
      const payload = {
        id: connector.id,
        action: action.name,
        params: buildConnectorParams(connector.id, input),
        approved: needsApproval ? isApproved : undefined,
      }
      const res = onRunConnector
        ? await onRunConnector(payload)
        : await callBridge({ kind: 'runConnector', ...payload })
      if (res) {
        setResults((prev) => ({ ...prev, [connector.id]: res }))
        notify(res.summary, res.ok ? 'success' : 'error')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${connector.name} run failed.`
      setResults((prev) => ({
        ...prev,
        [connector.id]: {
          connectorId: connector.id,
          action: action.name,
          ok: false,
          summary: msg,
          timestamp: Date.now(),
        },
      }))
      notify(msg, 'error')
    } finally {
      setBusyConnectorId(null)
    }
  }

  async function handleCheckUpdates() {
    setCheckingUpdates(true)
    try {
      const res = onCheckUpdates
        ? await onCheckUpdates()
        : await callBridge({ kind: 'checkUpdates' })
      if (res) {
        setLocalUpdateResult(res)
        if (res.error) {
          notify(res.error, 'info')
        } else if (res.updateAvailable && res.latestVersion) {
          notify(`NEURA v${res.latestVersion} is available.`, 'success')
        } else {
          notify(`NEURA v${res.currentVersion} is up to date.`, 'info')
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to check GitHub Releases right now.'
      setLocalUpdateResult({
        currentVersion: currentVersion ?? '0.1.0',
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: 'https://github.com/ayush-khatode/neura-ai/releases',
        checkedAt: Date.now(),
        error: msg,
      })
      notify(msg, 'info')
    } finally {
      setCheckingUpdates(false)
    }
  }

  const displayedVersion = updateResult?.currentVersion ?? currentVersion ?? '0.1.0'

  return (
    <div className="stack-md" data-testid="connectors-hub-panel">
      {/* 1. Workspace Sync Sign-In (Multi-Device Convex Pairing) */}
      <section className="glass-panel panel-pad stack-sm" data-testid="workspace-auth-card">
        <div className="row-between wrap gap-sm">
          <div className="row gap-sm wrap">
            <Cloud size={15} />
            <span className="section-mini-title">
              Workspace Sync Sign-In (Multi-Device Convex Pairing)
            </span>
          </div>
          <span className={`pill ${profile.signedIn ? 'pill-emerald' : 'pill-muted'}`}>
            {profile.signedIn ? `@${profile.handle} · Paired` : 'Guest (Local Only)'}
          </span>
        </div>

        <p className="muted-small">
          Derive a deterministic pairing key on this device using local PBKDF2 to sync approved
          workflows and memories across your machines.{' '}
          <strong>Your passphrase never leaves this device.</strong>
        </p>

        {profile.signedIn ? (
          <div className="obs-card stack-sm">
            <div className="row-between wrap gap-sm">
              <div className="stack-xs">
                <div className="row gap-sm wrap">
                  <strong>{profile.displayName || `@${profile.handle}`}</strong>
                  <span className="pill pill-violet mono-small">@{profile.handle}</span>
                  {profile.cloudEnabled && (
                    <span className="pill pill-emerald">Convex Cloud Enabled</span>
                  )}
                </div>
                <div className="row gap-sm wrap mono-small">
                  <span>Workspace ID: {profile.workspaceId}</span>
                  {profile.pairingCode && <span>· Pairing Code: {profile.pairingCode}</span>}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-danger-ghost btn-sm"
                onClick={() => void handleSignOut()}
                disabled={authBusy}
                data-testid="workspace-signout-btn"
              >
                <LogOut size={14} /> Sign Out
              </button>
            </div>
          </div>
        ) : (
          <form className="stack-sm" onSubmit={(e) => void handleSignIn(e)}>
            <div className="row gap-sm wrap">
              <input
                className="text-input flex-1"
                placeholder="Handle (e.g. alex)"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                autoComplete="username"
                data-testid="workspace-handle-input"
              />
              <input
                type="password"
                className="text-input flex-1"
                placeholder="Local passphrase (PBKDF2 · never sent)"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                autoComplete="current-password"
                data-testid="workspace-passphrase-input"
              />
              <input
                className="text-input flex-1"
                placeholder="Display name (optional)"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                data-testid="workspace-displayname-input"
              />
            </div>
            <div className="row-between wrap gap-sm">
              <span className="mono-small">
                <ShieldCheck size={12} className="inline-icon" /> Local PBKDF2 derivation · Zero
                raw passphrase transmission
              </span>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={authBusy || !handle.trim() || !passphrase.trim()}
                data-testid="workspace-signin-btn"
              >
                <LogIn size={14} /> {authBusy ? 'Pairing…' : 'Sign In & Pair Device'}
              </button>
            </div>
          </form>
        )}

        {authError && (
          <div className="alert-banner alert-error compact" role="alert">
            {authError}
          </div>
        )}
      </section>

      {/* 2. Direct Connectors Hub */}
      <section className="glass-panel panel-pad stack-sm" data-testid="connectors-grid">
        <div className="row-between wrap gap-sm">
          <div className="row gap-sm wrap">
            <Plug size={15} />
            <span className="section-mini-title">Direct Connectors Hub</span>
          </div>
          <span className="pill pill-muted mono-small">
            {connectors.length} connectors · Built-in + Encrypted safeStorage
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
            gap: 12,
          }}
        >
          {connectors.map((c) => {
            const activeAction =
              c.actions.find((a) => a.name === selectedActions[c.id]) ?? c.actions[0]
            const isMutating = Boolean(activeAction?.mutating || c.requiresApprovalToWrite)
            const isBusy = busyConnectorId === c.id
            const result = results[c.id]
            const configOpen = openConfigId === c.id
            const canRunInline = !c.requiresAuth || c.configured

            return (
              <div
                key={c.id}
                className="obs-card stack-sm"
                data-testid={`connector-card-${c.id}`}
              >
                <div className="row-between wrap gap-xs">
                  <div className="row gap-xs wrap">
                    <strong>{c.name}</strong>
                    <span className="pill pill-muted">{c.category}</span>
                  </div>
                  <div className="row gap-xs wrap">
                    {!c.requiresAuth ? (
                      <span className="pill pill-emerald">Zero-Auth Built-In</span>
                    ) : c.configured ? (
                      <span className="pill pill-emerald">Configured</span>
                    ) : (
                      <span className="pill pill-amber">Needs Setup</span>
                    )}
                    {c.requiresAuth && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={() => setOpenConfigId(configOpen ? null : c.id)}
                        data-testid={`connector-config-toggle-${c.id}`}
                      >
                        <Settings2 size={12} /> {configOpen ? 'Close' : 'Configure'}
                      </button>
                    )}
                  </div>
                </div>

                <p className="muted-small">{c.description}</p>

                {/* Auth Connector Encrypted Configuration Drawer */}
                {c.requiresAuth && configOpen && (
                  <div className="stack-xs" data-testid={`connector-config-panel-${c.id}`}>
                    <div className="mono-small">
                      <KeyRound size={11} className="inline-icon" /> Stored encrypted in Electron{' '}
                      <code>safeStorage</code>
                    </div>
                    <div className="row gap-xs wrap">
                      <input
                        type={c.id === 'slack' ? 'url' : 'password'}
                        className="text-input compact flex-1"
                        placeholder={
                          c.id === 'slack'
                            ? 'https://hooks.slack.com/services/…'
                            : `Enter ${c.name} API token…`
                        }
                        value={secretInputs[c.id] ?? ''}
                        onChange={(e) =>
                          setSecretInputs((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        data-testid={`connector-secret-input-${c.id}`}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        disabled={isBusy || !(secretInputs[c.id] ?? '').trim()}
                        onClick={() => void handleSaveConnectorConfig(c, false)}
                        data-testid={`connector-save-${c.id}`}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-xs"
                        disabled={isBusy || !c.configured}
                        onClick={() => void handleSaveConnectorConfig(c, true)}
                        data-testid={`connector-clear-${c.id}`}
                      >
                        <Trash2 size={11} /> Clear
                      </button>
                    </div>
                  </div>
                )}

                {/* Action Selector (if connector exposes multiple actions) */}
                {c.actions.length > 1 && (
                  <div className="row gap-xs wrap">
                    {c.actions.map((act) => (
                      <button
                        key={act.name}
                        type="button"
                        className={`pill-btn ${activeAction?.name === act.name ? 'active' : ''}`}
                        onClick={() =>
                          setSelectedActions((prev) => ({ ...prev, [c.id]: act.name }))
                        }
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Inline Quick-Run Controls */}
                {activeAction && (
                  <div className="stack-xs">
                    <div className="row gap-xs wrap">
                      <input
                        className="text-input compact flex-1"
                        placeholder={
                          canRunInline
                            ? activeAction.placeholder
                            : `Configure ${c.name} above to enable ${activeAction.label}…`
                        }
                        value={actionInputs[c.id] ?? ''}
                        disabled={!canRunInline}
                        onChange={(e) =>
                          setActionInputs((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && canRunInline) {
                            e.preventDefault()
                            void handleRunConnector(c)
                          }
                        }}
                        data-testid={`connector-input-${c.id}`}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        disabled={
                          !canRunInline ||
                          isBusy ||
                          !(actionInputs[c.id] ?? '').trim() ||
                          (isMutating && !actionApproved[c.id])
                        }
                        onClick={() => void handleRunConnector(c)}
                        data-testid={`connector-run-${c.id}`}
                      >
                        <Play size={11} /> {isBusy ? 'Running…' : 'Run'}
                      </button>
                    </div>

                    {isMutating && (
                      <label className="row gap-xs muted-small" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(actionApproved[c.id])}
                          onChange={(e) =>
                            setActionApproved((prev) => ({
                              ...prev,
                              [c.id]: e.target.checked,
                            }))
                          }
                          data-testid={`connector-approve-${c.id}`}
                        />
                        <span>
                          Explicitly approve mutating action ({activeAction.label})
                        </span>
                      </label>
                    )}
                  </div>
                )}

                {/* Live Run Result Summary */}
                {result && (
                  <div
                    className={`alert-banner compact ${result.ok ? 'alert-info' : 'alert-error'}`}
                    data-testid={`connector-result-${c.id}`}
                  >
                    <span>
                      <strong>{result.ok ? 'Result:' : 'Error:'}</strong> {result.summary}
                    </span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* 3. Cross-Platform Driver Status & 4. Release & Update Checker */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
          gap: 14,
        }}
      >
        {/* 3. Cross-Platform Driver Status */}
        <section
          className="glass-panel panel-pad stack-sm"
          data-testid="platform-capabilities-card"
        >
          <div className="row-between wrap gap-sm">
            <div className="row gap-sm wrap">
              <Cpu size={15} />
              <span className="section-mini-title">Cross-Platform Driver Status</span>
            </div>
            {capabilities ? (
              <span
                className={`pill ${capabilities.verifiedOnHost ? 'pill-emerald' : 'pill-amber'}`}
              >
                {capabilities.verifiedOnHost ? 'Verified on Host' : 'Unverified / Fallback'}
              </span>
            ) : (
              <span className="pill pill-muted">Detecting…</span>
            )}
          </div>

          {capabilities ? (
            <div className="stack-sm">
              <div className="row gap-sm wrap mono-small">
                <span>
                  <strong>Driver:</strong> {capabilities.driverName}
                </span>
                <span>·</span>
                <span>
                  <strong>Platform:</strong> {capabilities.platform}
                </span>
              </div>

              {capabilities.supportedActions.length > 0 && (
                <div className="chip-row">
                  {capabilities.supportedActions.map((act) => (
                    <span key={act} className="pill pill-cyan">
                      {act}
                    </span>
                  ))}
                </div>
              )}

              <p className="muted-small">{capabilities.notes}</p>
            </div>
          ) : (
            <p className="muted-small">
              Native OS driver capabilities load automatically in Electron desktop mode (`npm run
              desktop`). Web Preview runs sandboxed browser &amp; preview actions only.
            </p>
          )}
        </section>

        {/* 4. Release & Update Checker */}
        <section className="glass-panel panel-pad stack-sm" data-testid="updater-card">
          <div className="row-between wrap gap-sm">
            <div className="row gap-sm wrap">
              <Download size={15} />
              <span className="section-mini-title">Release &amp; Update Checker</span>
            </div>
            <span className="pill pill-muted mono-small">v{displayedVersion}</span>
          </div>

          <div className="row-between wrap gap-sm">
            <p className="muted-small">
              Check GitHub Releases for signed desktop builds and security updates.
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleCheckUpdates()}
              disabled={checkingUpdates}
              data-testid="check-updates-btn"
            >
              <RefreshCw size={13} className={checkingUpdates ? 'spin' : ''} />
              {checkingUpdates ? 'Checking…' : 'Check for Updates'}
            </button>
          </div>

          {updateResult && (
            <div className="obs-card stack-xs" data-testid="updater-result">
              {updateResult.error ? (
                <div className="row gap-xs muted-small">
                  <WifiOff size={14} />
                  <span>{updateResult.error}</span>
                </div>
              ) : updateResult.updateAvailable && updateResult.latestVersion ? (
                <div className="stack-xs">
                  <div className="row-between wrap gap-xs">
                    <span className="pill pill-emerald">
                      Update Available: v{updateResult.latestVersion}
                    </span>
                    <a
                      href={updateResult.releaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-primary btn-xs"
                    >
                      <ExternalLink size={12} /> GitHub Release
                    </a>
                  </div>
                  {updateResult.releaseNotes && (
                    <p className="muted-small">{updateResult.releaseNotes}</p>
                  )}
                </div>
              ) : (
                <div className="row-between wrap gap-xs">
                  <span className="row gap-xs muted-small">
                    <CheckCircle2 size={14} /> NEURA v{updateResult.currentVersion} is up to date.
                  </span>
                  <span className="mono-small">
                    Checked {new Date(updateResult.checkedAt).toLocaleTimeString()}
                  </span>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
