import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  AppWindow,
  Camera,
  Clock,
  Eye,
  Layers,
  Lock,
  Monitor,
  Play,
  Radio,
  RefreshCw,
  ScanEye,
  Send,
  Sparkles,
  Square,
  Timer,
  Video,
  Wand2,
} from 'lucide-react'
import type { ScreenAnalysis, ScreenSource } from '../../core/types'
import { callBridge, isElectron } from '../bridge'
import {
  getLiveScreenState,
  startLiveScreen,
  stopLiveScreen,
  subscribeLiveScreen,
  type LiveScreenState,
} from '../liveScreen'

export type LiveWatchTimelineItem = {
  id: string
  timestamp: number
  sourceName: string
  summary: string
  visibleApps: string[]
}

type ScreenViewProps = {
  selectedSourceId: string | null
  onSelectSource: (source: ScreenSource | null) => void
  analysis: ScreenAnalysis | null
  onAnalysisChange: (analysis: ScreenAnalysis | null) => void
  onAnalyzeMyScreen?: (question?: string) => Promise<ScreenAnalysis | null>
  onPlanSuggestion?: (suggestion: string) => void | Promise<void>
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void
  liveWatchActive?: boolean
  liveWatchIntervalMs?: 2000 | 4000 | 8000
  liveWatchSkippedFrames?: number
  liveWatchTimeline?: LiveWatchTimelineItem[]
  onToggleLiveWatch?: (enabled: boolean) => void
  onChangeLiveWatchInterval?: (ms: 2000 | 4000 | 8000) => void
}

const QUICK_PROMPTS = [
  'What is currently on my screen?',
  'Where is the Search button?',
  'Explain this error',
]

export function ScreenView({
  selectedSourceId,
  onSelectSource,
  analysis,
  onAnalysisChange,
  onAnalyzeMyScreen,
  onPlanSuggestion,
  onNotify,
  liveWatchActive,
  liveWatchIntervalMs,
  liveWatchSkippedFrames,
  liveWatchTimeline,
  onToggleLiveWatch,
  onChangeLiveWatchInterval,
}: ScreenViewProps) {
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [loadingSources, setLoadingSources] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [periodic, setPeriodic] = useState(false)
  const [question, setQuestion] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [liveScreen, setLiveScreen] = useState<LiveScreenState>(getLiveScreenState)
  const [localWatchActive, setLocalWatchActive] = useState(false)
  const [localWatchIntervalMs, setLocalWatchIntervalMs] = useState<2000 | 4000 | 8000>(4000)
  const liveVideoRef = useRef<HTMLVideoElement | null>(null)

  const watchActive = liveWatchActive ?? localWatchActive
  const watchIntervalMs = liveWatchIntervalMs ?? localWatchIntervalMs
  const skippedFrames = liveWatchSkippedFrames ?? 0
  const timeline = liveWatchTimeline ?? []

  function handleToggleLiveWatch() {
    const next = !watchActive
    if (onToggleLiveWatch) {
      onToggleLiveWatch(next)
    } else {
      setLocalWatchActive(next)
      onNotify(
        next
          ? `Smart Live Vision Watch started (${watchIntervalMs / 1000}s interval, diff-filtered).`
          : 'Smart Live Vision Watch stopped.',
        'info',
      )
    }
  }

  function handleChangeWatchInterval(ms: 2000 | 4000 | 8000) {
    if (onChangeLiveWatchInterval) {
      onChangeLiveWatchInterval(ms)
    } else {
      setLocalWatchIntervalMs(ms)
    }
  }

  useEffect(() => subscribeLiveScreen(setLiveScreen), [])

  useEffect(() => {
    const el = liveVideoRef.current
    if (!el) return
    if (liveScreen.active && liveScreen.stream) {
      el.srcObject = liveScreen.stream
      void el.play().catch(() => {})
    } else {
      el.srcObject = null
    }
  }, [liveScreen])

  async function handleToggleLiveVideo() {
    setError(null)
    if (liveScreen.active || liveScreen.starting) {
      setPeriodic(false)
      stopLiveScreen()
      onNotify('Live screen video stopped.', 'info')
      return
    }
    try {
      await startLiveScreen()
      onNotify('Live screen video streaming! Click Analyze My Screen anytime without re-sharing.', 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start live screen video.'
      setError(msg)
    }
  }

  const activeSource = sources.find((s) => s.id === selectedSourceId) ?? null

  async function refreshSources() {
    setLoadingSources(true)
    setError(null)
    try {
      const list = await callBridge({ kind: 'screenSources' })
      setSources(list)
      if (list.length === 0 && !isElectron()) {
        setError(
          'Live Screen & Window capture requires Electron desktop mode (`npm run desktop`). Click "Analyze My Screen" for a Web Preview inspection snapshot.',
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enumerate screens and windows.')
    } finally {
      setLoadingSources(false)
    }
  }

  useEffect(() => {
    if (isElectron()) {
      void refreshSources()
    }
  }, [])

  async function handleOneClickAnalyze(customQuestion?: string) {
    setCapturing(true)
    setError(null)
    const prompt = (customQuestion ?? question).trim() || undefined
    try {
      if (onAnalyzeMyScreen) {
        const res = await onAnalyzeMyScreen(prompt)
        if (res) onAnalysisChange(res)
      } else {
        const res = await callBridge({
          kind: 'analyzeMyScreen',
          sourceId: selectedSourceId ?? undefined,
          question: prompt,
        })
        onAnalysisChange(res)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Screen analysis failed.'
      setError(msg)
      onNotify(msg, 'error')
    } finally {
      setCapturing(false)
    }
  }

  async function handleCapture(customQuestion?: string) {
    if (!selectedSourceId) {
      await handleOneClickAnalyze(customQuestion)
      return
    }
    setCapturing(true)
    setError(null)
    try {
      const result = await callBridge({
        kind: 'captureScreen',
        sourceId: selectedSourceId,
        question: (customQuestion ?? question).trim() || undefined,
        useModel: true,
      })
      onAnalysisChange(result)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Screen capture failed.'
      setError(msg)
      onNotify(msg, 'error')
    } finally {
      setCapturing(false)
    }
  }

  // Periodic capture (OFF by default, immediately stoppable — works for BOTH Electron sources & Live Video!)
  useEffect(() => {
    if (!periodic || (!selectedSourceId && !liveScreen.active)) return
    const timer = setInterval(() => {
      if (liveScreen.active) {
        void handleOneClickAnalyze()
      } else {
        void handleCapture()
      }
    }, 8000)
    return () => clearInterval(timer)
  }, [periodic, selectedSourceId, liveScreen.active])

  function handleStopSharing() {
    setPeriodic(false)
    if (watchActive) {
      if (onToggleLiveWatch) {
        onToggleLiveWatch(false)
      } else {
        setLocalWatchActive(false)
      }
    }
    stopLiveScreen()
    onSelectSource(null)
    onAnalysisChange(null)
    onNotify('Screen sharing stopped. In-memory stream & frame cleared.', 'info')
  }

  return (
    <div className="view-stack" data-testid="screen-view">
      {/* Header & Privacy Banner */}
      <div className="view-header">
        <div>
          <h2 className="view-title">Screen Vision</h2>
          <p className="view-subtitle">
            One-click multimodal screen and window understanding with visible apps, error detection,
            element bounds, and actionable suggestions.
          </p>
        </div>
        <div className="row gap-sm wrap">
          <span className="pill pill-emerald" data-testid="screen-privacy-badge">
            <Lock size={12} /> In-memory only · Never stored on disk
          </span>
          <button
            type="button"
            className={`btn btn-sm ${liveScreen.active ? 'btn-emergency' : 'btn-secondary'}`}
            onClick={() => void handleToggleLiveVideo()}
            data-testid="live-screen-toggle-btn"
          >
            {liveScreen.active ? <Square size={13} /> : <Video size={14} />}
            {liveScreen.starting ? 'Cancel sharing request' : liveScreen.active ? 'Stop Live Video' : 'Start Live Video'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void handleOneClickAnalyze()}
            disabled={capturing}
            data-testid="analyze-my-screen-btn"
          >
            <ScanEye size={15} /> {capturing ? 'Analyzing Screen…' : 'Analyze My Screen'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={refreshSources}
            disabled={loadingSources}
            data-testid="screen-refresh-btn"
          >
            <RefreshCw size={14} className={loadingSources ? 'spin' : ''} /> Refresh Sources
          </button>
        </div>
      </div>

      {/* Smart Live Vision Watch (Diff-Filtered) & Context Timeline */}
      <section className="glass-panel panel-pad stack-sm" data-testid="screen-live-watch-bar">
        <div className="row-between wrap gap-sm">
          <div className="row gap-sm wrap">
            {watchActive ? (
              <span className="live-dot live-dot--emerald" aria-hidden="true" />
            ) : (
              <Activity size={15} />
            )}
            <span className="section-mini-title">Smart Live Vision Watch</span>
            <span className="pill pill-cyan mono-small" data-testid="screen-live-watch-diff-badge">
              Diff-Filtered: {skippedFrames} frames saved
            </span>
          </div>
          <div className="row gap-sm wrap">
            <div className="row gap-xs" role="group" aria-label="Live Watch polling interval">
              {([2000, 4000, 8000] as const).map((ms) => (
                <button
                  key={ms}
                  type="button"
                  className={`pill-btn ${watchIntervalMs === ms ? 'active' : ''}`}
                  onClick={() => handleChangeWatchInterval(ms)}
                  data-testid={`screen-live-watch-interval-${ms / 1000}s`}
                >
                  {ms / 1000}s
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`btn btn-sm ${watchActive ? 'btn-emergency' : 'btn-primary'}`}
              onClick={handleToggleLiveWatch}
              data-testid="screen-live-watch-toggle"
            >
              {watchActive ? <Square size={13} /> : <Play size={13} />}
              {watchActive ? 'Stop Live Watch' : 'Start Live Watch'}
            </button>
          </div>
        </div>
        <p className="muted-small">
          {watchActive
            ? `Watching every ${watchIntervalMs / 1000}s with perceptual frame diffing — unchanged frames are skipped locally before calling the vision model.`
            : 'Continuously monitor screen changes on an interval while skipping unchanged frames to save tokens and latency.'}
        </p>

        {timeline.length > 0 && (
          <div className="stack-xs" data-testid="screen-context-timeline">
            <div className="row-between wrap gap-xs">
              <span className="section-mini-title">
                <Clock size={11} className="inline-icon" /> Screen Context Timeline
              </span>
              <span className="pill pill-muted mono-small">
                {timeline.length} snapshot{timeline.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="stack-xs" style={{ maxHeight: 220, overflowY: 'auto' }}>
              {timeline.slice(0, 12).map((entry) => (
                <div key={entry.id} className="obs-card stack-xs">
                  <div className="row-between wrap gap-xs">
                    <span className="pill pill-muted">{entry.sourceName}</span>
                    <span className="mono-small">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <p>{entry.summary}</p>
                  {entry.visibleApps.length > 0 && (
                    <div className="chip-row">
                      {entry.visibleApps.map((app) => (
                        <span key={`${entry.id}-${app}`} className="pill pill-violet">
                          <AppWindow size={10} /> {app}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Active Live Video Banner + Real-Time Video Feed */}
      {(selectedSourceId || liveScreen.active) && (
        <div className="sharing-banner" data-testid="screen-sharing-banner">
          <div className="row gap-sm">
            <span className="live-dot live-dot--emerald" />
            <strong>{liveScreen.active ? 'Live Screen Video Active' : 'Screen Share Active'}</strong>
            <span className="muted-small">
              {liveScreen.active ? liveScreen.label : (activeSource?.name ?? selectedSourceId)}
              {periodic ? ' · Auto-analyzing every 8s' : ' · Live video feed'}
            </span>
          </div>
          <div className="row gap-sm">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void (liveScreen.active ? handleOneClickAnalyze() : handleCapture())}
              disabled={capturing}
              data-testid="screen-capture-now"
            >
              <Camera size={14} /> {capturing ? 'Analyzing…' : 'Analyze Live Frame'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${periodic ? 'btn-cyan-active' : 'btn-ghost'}`}
              onClick={() => setPeriodic((p) => !p)}
              data-testid="screen-periodic-toggle"
            >
              <Timer size={14} /> Auto-Analyze (8s): {periodic ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              className="btn btn-emergency btn-sm"
              onClick={handleStopSharing}
              data-testid="screen-stop-sharing"
            >
              <Square size={13} /> Stop Sharing
            </button>
          </div>
        </div>
      )}

      {liveScreen.active && (
        <section className="glass-panel panel-pad stack-xs" data-testid="live-screen-video-panel">
          <div className="row-between">
            <span className="section-mini-title">
              <Video size={12} className="inline-icon" /> Live Video Stream — {liveScreen.label}
            </span>
            <span className="pill pill-emerald">LIVE</span>
          </div>
          <video
            ref={liveVideoRef}
            autoPlay
            muted
            playsInline
            className="live-capture-preview"
          />
        </section>
      )}

      {error && <div className="alert-banner alert-warn">{error}</div>}

      {/* Source Picker Grid */}
      <section className="glass-panel panel-pad">
        <div className="row-between mb-sm">
          <div className="section-mini-title">Available Screens &amp; Windows (Opt-In)</div>
          <span className="muted-small">
            {sources.length} source{sources.length === 1 ? '' : 's'} detected
          </span>
        </div>

        {sources.length === 0 ? (
          <div className="empty-inline">
            <Monitor size={24} className="text-muted" />
            <div>
              <strong>No screen sources loaded</strong>
              <p className="muted-small">
                {isElectron()
                  ? 'Click “Analyze My Screen” for instant primary display capture, or “Refresh Sources” to pick a specific window.'
                  : 'Click “Analyze My Screen” for a Web Preview inspection snapshot, or run `npm run desktop` for live Electron desktopCapturer displays.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="source-grid">
            {sources.map((src) => {
              const selected = src.id === selectedSourceId
              return (
                <button
                  key={src.id}
                  type="button"
                  className={`source-card ${selected ? 'source-card--selected' : ''}`}
                  onClick={() => {
                    onSelectSource(src)
                    setPeriodic(false)
                  }}
                >
                  <div className="source-thumb">
                    {src.thumbnail ? (
                      <img src={src.thumbnail} alt={src.name} />
                    ) : (
                      <Monitor size={28} />
                    )}
                    <span className="source-kind-pill">
                      {src.kind === 'screen' ? <Monitor size={11} /> : <AppWindow size={11} />}
                      {src.kind}
                    </span>
                  </div>
                  <div className="source-name">{src.name}</div>
                </button>
              )
            })}
          </div>
        )}
      </section>

      {/* Main Split: Live Captured Viewport + Structured Observations */}
      <div className="screen-split">
        <section className="glass-panel panel-pad stack-md">
          <div className="row-between">
            <div className="section-mini-title">Captured Frame Viewport</div>
            {analysis?.capturedAt && (
              <span className="muted-small">
                {analysis.sourceName} · {new Date(analysis.capturedAt).toLocaleTimeString()}
              </span>
            )}
          </div>

          <div className="screen-viewport-frame">
            {analysis?.image ? (
              <img
                src={analysis.image}
                alt={`Captured frame from ${analysis.sourceName}`}
                className="captured-image"
              />
            ) : (
              <div className="viewport-placeholder">
                <Eye size={32} className="text-violet" />
                <p>Click “Analyze My Screen” or ask a question below to inspect your screen.</p>
                <span className="pill pill-muted">Zero disk persistence</span>
              </div>
            )}
          </div>

          {/* Ask About Screen */}
          <form
            className="row gap-sm"
            onSubmit={(e) => {
              e.preventDefault()
              void handleOneClickAnalyze(question)
            }}
          >
            <input
              className="text-input flex-1"
              placeholder="Ask about your screen (e.g. What is currently on my screen?)"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              data-testid="screen-question-input"
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={capturing}
              data-testid="screen-ask-btn"
            >
              <Send size={14} /> Ask
            </button>
          </form>

          <div className="chip-row">
            {QUICK_PROMPTS.map((chip) => (
              <button
                key={chip}
                type="button"
                className="prompt-chip"
                onClick={() => {
                  setQuestion(chip)
                  void handleOneClickAnalyze(chip)
                }}
              >
                <Sparkles size={12} /> {chip}
              </button>
            ))}
          </div>
        </section>

        {/* Structured Observations */}
        <section className="glass-panel panel-pad stack-md">
          <div className="row-between">
            <div className="section-mini-title">Structured Screen Observations</div>
            {analysis?.provider && (
              <span className="pill pill-violet">
                <Radio size={11} /> {analysis.provider}
              </span>
            )}
          </div>

          {!analysis ? (
            <div className="empty-inline">
              <p className="muted-copy">
                Summary, visible apps, detected errors, interactive UI controls with coordinates,
                and suggested actions will appear here after analysis.
              </p>
            </div>
          ) : (
            <div className="stack-md">
              <div className="obs-card">
                <span className="obs-label">Summary</span>
                <p>{analysis.summary}</p>
              </div>

              {analysis.answer && (
                <div className="obs-card obs-card--answer">
                  <span className="obs-label">Answer</span>
                  <p>{analysis.answer}</p>
                </div>
              )}

              {/* Visible Apps */}
              {analysis.visibleApps && analysis.visibleApps.length > 0 && (
                <div className="stack-xs" data-testid="screen-visible-apps">
                  <div className="section-mini-title">
                    <Layers size={11} className="inline-icon" /> Visible Apps (
                    {analysis.visibleApps.length})
                  </div>
                  <div className="chip-row">
                    {analysis.visibleApps.map((app) => (
                      <span key={app} className="pill pill-violet">
                        <AppWindow size={11} /> {app}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Detected Errors Alert Callout */}
              {analysis.detectedErrors && analysis.detectedErrors.length > 0 && (
                <div
                  className="screen-error-callout"
                  role="alert"
                  data-testid="screen-detected-errors"
                >
                  <div className="row gap-xs mb-xs">
                    <AlertTriangle size={15} className="text-amber" />
                    <strong>Detected Errors &amp; Warnings ({analysis.detectedErrors.length})</strong>
                  </div>
                  <ul className="screen-error-list">
                    {analysis.detectedErrors.map((errMsg, idx) => (
                      <li key={idx}>{errMsg}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Detected UI Elements with Coordinates */}
              <div>
                <div className="section-mini-title mb-xs">
                  Detected UI Elements ({analysis.elements.length})
                </div>
                {analysis.elements.length === 0 ? (
                  <p className="muted-small">No interactive UI controls detected in this frame.</p>
                ) : (
                  <div className="element-list">
                    {analysis.elements.map((el, idx) => {
                      const pct = Math.round(Math.max(0, Math.min(1, el.confidence)) * 100)
                      return (
                        <div key={`${el.label}-${idx}`} className="element-row">
                          <div className="row-between gap-xs wrap">
                            <div className="row gap-xs">
                              <span className="pill pill-cyan">{el.role}</span>
                              <strong className="element-label">{el.label}</strong>
                            </div>
                            <div className="row gap-xs">
                              {el.bounds && (
                                <span className="element-bounds-chip mono-small">
                                  {el.bounds.x}, {el.bounds.y} · {el.bounds.width}×{el.bounds.height}
                                </span>
                              )}
                              <span className="mono-small">{pct}%</span>
                            </div>
                          </div>
                          {el.hint && <div className="muted-small">{el.hint}</div>}
                          <div className="confidence-track">
                            <div className="confidence-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Suggested Actions -> Send directly to NEURA Planner */}
              {analysis.suggestedActions && analysis.suggestedActions.length > 0 && (
                <div className="stack-xs" data-testid="screen-suggested-actions">
                  <div className="section-mini-title">
                    <Wand2 size={11} className="inline-icon" /> Suggested Actions (Send to Planner)
                  </div>
                  <div className="chip-row">
                    {analysis.suggestedActions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        className="prompt-chip prompt-chip--action"
                        onClick={() => {
                          if (onPlanSuggestion) {
                            void onPlanSuggestion(suggestion)
                          } else {
                            onNotify(`Queued suggestion: ${suggestion}`, 'info')
                          }
                        }}
                      >
                        <Sparkles size={12} /> {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
