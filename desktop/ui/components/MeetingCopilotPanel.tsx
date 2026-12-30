import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileDown,
  FileText,
  GraduationCap,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Mic,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react'
import type {
  MeetingCopilotMode,
  MeetingCopilotSession,
  MeetingQuickAnswer,
} from '../../core/types'

export type MeetingCopilotPanelProps = {
  session: MeetingCopilotSession
  compact?: boolean
  listeningPhase?: string
  summarizing?: boolean
  answering?: boolean
  exporting?: boolean
  cleanShareActive?: boolean
  onToggleListening: (enabled: boolean) => void
  onChangeTitle: (title: string) => void
  onChangeMode: (mode: MeetingCopilotMode) => void
  onAddManualUtterance: (text: string) => Promise<void>
  onAskQuickQuestion: (question: string) => Promise<void>
  onRefreshSummary: () => Promise<void>
  onToggleActionDone: (actionId: string) => void
  onExportNotes: (format: 'notes' | 'markdown') => Promise<void>
  onCopyMarkdown: () => Promise<void>
  onClearSession: () => void
  onStartCleanShare?: () => Promise<void>
  onStopCleanShare?: () => Promise<void>
}

const MODE_OPTIONS: Array<{
  id: MeetingCopilotMode
  label: string
  icon: typeof Users
}> = [
  { id: 'meeting', label: 'Meeting', icon: Users },
  { id: 'study', label: 'Study', icon: GraduationCap },
  { id: 'interview', label: 'Interview', icon: UserCheck },
]

function formatClockTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '00:00'
  const date = new Date(timestamp)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function formatLatency(latencyMs: number): string {
  if (!Number.isFinite(latencyMs) || latencyMs <= 0) return '0ms'
  if (latencyMs < 1000) return `${Math.round(latencyMs)}ms`
  return `${(latencyMs / 1000).toFixed(1)}s`
}

function formatQuickAnswerCopyText(item: MeetingQuickAnswer): string {
  const lines = [`Q: ${item.question}`, `A: ${item.answer}`]
  if (item.keyPoints.length > 0) {
    lines.push('')
    for (const point of item.keyPoints) {
      lines.push(`- ${point}`)
    }
  }
  return lines.join('\n')
}

export function MeetingCopilotPanel({
  session,
  compact = false,
  listeningPhase,
  summarizing = false,
  answering = false,
  exporting = false,
  cleanShareActive = false,
  onToggleListening,
  onChangeTitle,
  onChangeMode,
  onAddManualUtterance,
  onAskQuickQuestion,
  onRefreshSummary,
  onToggleActionDone,
  onExportNotes,
  onCopyMarkdown,
  onClearSession,
  onStartCleanShare,
  onStopCleanShare,
}: MeetingCopilotPanelProps) {
  const [inputText, setInputText] = useState('')
  const [submittingNote, setSubmittingNote] = useState(false)
  const [submittingQuestion, setSubmittingQuestion] = useState(false)
  const [togglingCleanShare, setTogglingCleanShare] = useState(false)
  const [exportTarget, setExportTarget] = useState<'notes' | 'markdown' | null>(null)
  const [copiedAnswerId, setCopiedAnswerId] = useState<string | null>(null)
  const [copiedMarkdown, setCopiedMarkdown] = useState(false)
  const [transcriptOpen, setTranscriptOpen] = useState(!compact)

  const copyAnswerTimerRef = useRef<number | null>(null)
  const copyMarkdownTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyAnswerTimerRef.current !== null) window.clearTimeout(copyAnswerTimerRef.current)
      if (copyMarkdownTimerRef.current !== null) window.clearTimeout(copyMarkdownTimerRef.current)
    }
  }, [])

  const orderedAnswers = useMemo(() => {
    return [...session.quickAnswers].sort((a, b) => b.timestamp - a.timestamp)
  }, [session.quickAnswers])

  const completedActions = useMemo(() => {
    return session.actionItems.filter((item) => Boolean(item.done)).length
  }, [session.actionItems])

  const trimmedInput = inputText.trim()

  async function handleCleanShareAction() {
    if (togglingCleanShare) return
    const action = cleanShareActive ? onStopCleanShare : onStartCleanShare
    if (!action) return
    setTogglingCleanShare(true)
    try {
      await action()
    } finally {
      setTogglingCleanShare(false)
    }
  }

  async function handleAddNote(e?: FormEvent) {
    if (e) e.preventDefault()
    const text = inputText.trim()
    if (!text || submittingNote) return
    setSubmittingNote(true)
    try {
      await onAddManualUtterance(text)
      setInputText('')
    } finally {
      setSubmittingNote(false)
    }
  }

  async function handleAskQuickAnswer() {
    const text = inputText.trim()
    if (!text || submittingQuestion || answering) return
    setSubmittingQuestion(true)
    try {
      await onAskQuickQuestion(text)
      setInputText('')
    } finally {
      setSubmittingQuestion(false)
    }
  }

  async function handleCopyAnswer(item: MeetingQuickAnswer) {
    const payload = formatQuickAnswerCopyText(item)
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload)
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
    setCopiedAnswerId(item.id)
    if (copyAnswerTimerRef.current !== null) window.clearTimeout(copyAnswerTimerRef.current)
    copyAnswerTimerRef.current = window.setTimeout(() => {
      setCopiedAnswerId(null)
    }, 1800)
  }

  async function handleExport(format: 'notes' | 'markdown') {
    if (exporting) return
    setExportTarget(format)
    try {
      await onExportNotes(format)
    } finally {
      setExportTarget(null)
    }
  }

  async function handleCopyAllMarkdown() {
    await onCopyMarkdown()
    setCopiedMarkdown(true)
    if (copyMarkdownTimerRef.current !== null) window.clearTimeout(copyMarkdownTimerRef.current)
    copyMarkdownTimerRef.current = window.setTimeout(() => {
      setCopiedMarkdown(false)
    }, 1800)
  }

  return (
    <section
      className={`copilot-panel ${compact ? 'copilot-panel--compact' : 'copilot-panel--full'}`}
      data-testid="meeting-copilot-panel"
    >
      {/* Top Clean Share Pairing Bar */}
      <div
        className={`copilot-cleanshare-bar ${
          cleanShareActive ? 'copilot-cleanshare-bar--live' : 'copilot-cleanshare-bar--idle'
        }`}
        data-testid="copilot-cleanshare-bar"
      >
        {cleanShareActive ? (
          <>
            <div className="copilot-cleanshare-status">
              <span className="copilot-cleanshare-pill">
                <ShieldCheck size={13} />
                <span>Clean Share Live (Hidden from Audience)</span>
              </span>
            </div>
            {onStopCleanShare && (
              <button
                type="button"
                className="btn btn-xs copilot-cleanshare-stop-btn"
                onClick={() => void handleCleanShareAction()}
                disabled={togglingCleanShare}
              >
                {togglingCleanShare ? <Loader2 size={12} className="spin" /> : <Square size={11} />}
                <span>Stop Clean Share</span>
              </button>
            )}
          </>
        ) : (
          <>
            <div className="copilot-cleanshare-copy">
              <Shield size={14} className="copilot-cleanshare-icon" />
              <span>
                Pair with Clean Share so NEURA stays hidden from Zoom, Meet, Discord, or OBS
              </span>
            </div>
            {onStartCleanShare && (
              <button
                type="button"
                className="btn btn-xs copilot-cleanshare-start-btn"
                onClick={() => void handleCleanShareAction()}
                disabled={togglingCleanShare}
              >
                {togglingCleanShare ? (
                  <Loader2 size={12} className="spin" />
                ) : (
                  <ShieldCheck size={12} />
                )}
                <span>Start Clean Share</span>
              </button>
            )}
          </>
        )}
      </div>

      {/* Session Controls Row */}
      <div className="copilot-controls">
        <div className="copilot-controls-main">
          <input
            type="text"
            className="text-input copilot-title-input"
            value={session.title}
            onChange={(e) => onChangeTitle(e.target.value)}
            placeholder="Untitled session"
            aria-label="Session title"
            data-testid="copilot-title-input"
          />

          <div className="copilot-mode-group" role="group" aria-label="Copilot mode">
            {MODE_OPTIONS.map((option) => {
              const Icon = option.icon
              const active = session.mode === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  className={`copilot-mode-pill ${active ? 'copilot-mode-pill--active' : ''}`}
                  onClick={() => onChangeMode(option.id)}
                  aria-pressed={active}
                  data-testid={`copilot-mode-${option.id}`}
                >
                  <Icon size={12} />
                  <span>{option.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="copilot-controls-right">
          {session.active && listeningPhase && (
            <span className="copilot-phase-pill" title="Current microphone phase">
              {listeningPhase}
            </span>
          )}
          <button
            type="button"
            className={`btn ${compact ? 'btn-xs' : 'btn-sm'} copilot-toggle-btn ${
              session.active ? 'copilot-toggle-btn--active' : 'btn-primary'
            }`}
            onClick={() => onToggleListening(!session.active)}
            data-testid="copilot-toggle-btn"
          >
            {session.active ? (
              <>
                <span className="copilot-live-dot" aria-hidden="true" />
                <span>Stop Copilot</span>
              </>
            ) : (
              <>
                <Mic size={13} />
                <span>Start Live Copilot</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Quick Live Input Bar */}
      <form className="copilot-input-bar" onSubmit={(e) => void handleAddNote(e)}>
        <input
          type="text"
          className="text-input copilot-utterance-input"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Add a spoken note or ask a live question (e.g. What is CAP theorem?)..."
          aria-label="Spoken note or live question"
          data-testid="copilot-utterance-input"
        />
        <div className="copilot-input-actions">
          <button
            type="submit"
            className={`btn ${compact ? 'btn-xs' : 'btn-sm'} btn-secondary`}
            disabled={!trimmedInput || submittingNote}
            data-testid="copilot-add-note-btn"
          >
            {submittingNote ? <Loader2 size={12} className="spin" /> : <Plus size={13} />}
            <span>Add Note</span>
          </button>
          <button
            type="button"
            className={`btn ${compact ? 'btn-xs' : 'btn-sm'} btn-primary`}
            onClick={() => void handleAskQuickAnswer()}
            disabled={!trimmedInput || submittingQuestion || answering}
            data-testid="copilot-quick-answer-btn"
          >
            {submittingQuestion || answering ? (
              <Loader2 size={12} className="spin" />
            ) : (
              <Sparkles size={13} />
            )}
            <span>Quick Answer</span>
          </button>
        </div>
      </form>

      {/* Live Intelligence Cards */}
      <div className="copilot-cards-grid">
        {/* 1. Quick Answers */}
        <div className="copilot-card copilot-card--answers" data-testid="copilot-answers-list">
          <div className="copilot-card-header">
            <div className="copilot-card-title">
              <Sparkles size={14} className="text-violet" />
              <span>Quick Answers</span>
              <span className="copilot-count-pill">{orderedAnswers.length}</span>
            </div>
            {answering && (
              <span className="copilot-status-chip">
                <Loader2 size={11} className="spin" />
                <span>Answering</span>
              </span>
            )}
          </div>

          {orderedAnswers.length === 0 ? (
            <div className="copilot-empty-state">
              Ask a live question above or let NEURA detect questions automatically as people speak.
            </div>
          ) : (
            <div className="copilot-answers-stack">
              {orderedAnswers.map((item) => {
                const isCopied = copiedAnswerId === item.id
                return (
                  <article key={item.id} className="copilot-answer-item">
                    <div className="copilot-answer-question">{item.question}</div>
                    <p className="copilot-answer-text">{item.answer}</p>
                    {item.keyPoints.length > 0 && (
                      <ul className="copilot-bullet-list">
                        {item.keyPoints.map((point, idx) => (
                          <li key={`${item.id}-pt-${idx}`}>{point}</li>
                        ))}
                      </ul>
                    )}
                    <div className="copilot-answer-meta">
                      <span className="copilot-meta-pill">
                        {item.model} · {formatLatency(item.latencyMs)}
                      </span>
                      <button
                        type="button"
                        className={`copilot-copy-mini-btn ${
                          isCopied ? 'copilot-copy-mini-btn--copied' : ''
                        }`}
                        onClick={() => void handleCopyAnswer(item)}
                        title="Copy answer and talking points"
                      >
                        {isCopied ? <Check size={11} /> : <Copy size={11} />}
                        <span>{isCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>

        {/* 2. Key Takeaways */}
        <div className="copilot-card copilot-card--takeaways" data-testid="copilot-takeaways-list">
          <div className="copilot-card-header">
            <div className="copilot-card-title">
              <Lightbulb size={14} className="text-amber" />
              <span>Key Takeaways</span>
              <span className="copilot-count-pill">{session.keyTakeaways.length}</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-xs copilot-refresh-btn"
              onClick={() => void onRefreshSummary()}
              disabled={summarizing}
              title="Refresh live takeaways and action items"
            >
              <RefreshCw size={11} className={summarizing ? 'spin' : undefined} />
              <span>{summarizing ? 'Updating' : 'Refresh'}</span>
            </button>
          </div>

          {!session.summary.trim() && session.keyTakeaways.length === 0 ? (
            <div className="copilot-empty-state">
              Live summary and key takeaways appear here as transcript notes accumulate.
            </div>
          ) : (
            <div className="copilot-takeaways-body">
              {session.summary.trim() && (
                <p className="copilot-summary-text">{session.summary}</p>
              )}
              {session.keyTakeaways.length > 0 && (
                <ul className="copilot-bullet-list">
                  {session.keyTakeaways.map((takeaway, idx) => (
                    <li key={`takeaway-${idx}`}>{takeaway}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* 3. Action Items */}
        <div className="copilot-card copilot-card--actions" data-testid="copilot-actions-list">
          <div className="copilot-card-header">
            <div className="copilot-card-title">
              <CheckSquare size={14} className="text-emerald" />
              <span>Action Items</span>
              <span className="copilot-count-pill">
                {completedActions}/{session.actionItems.length}
              </span>
            </div>
          </div>

          {session.actionItems.length === 0 ? (
            <div className="copilot-empty-state">
              Follow-ups, owners, and due hints extracted from the conversation appear here.
            </div>
          ) : (
            <ul className="copilot-actions-list">
              {session.actionItems.map((item) => {
                const isDone = Boolean(item.done)
                return (
                  <li
                    key={item.id}
                    className={`copilot-action-row ${isDone ? 'copilot-action-row--done' : ''}`}
                  >
                    <label className="copilot-action-label">
                      <input
                        type="checkbox"
                        className="copilot-action-checkbox"
                        checked={isDone}
                        onChange={() => onToggleActionDone(item.id)}
                      />
                      <span className="copilot-action-text">{item.text}</span>
                    </label>
                    {(item.owner || item.dueHint) && (
                      <div className="copilot-action-pills">
                        {item.owner && (
                          <span className="copilot-action-pill copilot-action-pill--owner">
                            {item.owner}
                          </span>
                        )}
                        {item.dueHint && (
                          <span className="copilot-action-pill copilot-action-pill--due">
                            <Clock size={10} />
                            <span>{item.dueHint}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* 4. Rolling Transcript */}
        <div className="copilot-card copilot-card--transcript" data-testid="copilot-transcript-list">
          <button
            type="button"
            className="copilot-card-header copilot-card-header-toggle"
            onClick={() => setTranscriptOpen((prev) => !prev)}
            aria-expanded={transcriptOpen}
          >
            <div className="copilot-card-title">
              <MessageSquareText size={14} className="text-cyan" />
              <span>Rolling Transcript</span>
              <span className="copilot-count-pill">{session.transcript.length}</span>
            </div>
            <span className="copilot-collapse-indicator">
              {transcriptOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
          </button>

          {transcriptOpen && (
            <div className="copilot-transcript-body">
              {session.transcript.length === 0 ? (
                <div className="copilot-empty-state">
                  No transcript lines yet. Start Live Copilot or add a note above.
                </div>
              ) : (
                <ul className="copilot-transcript-entries">
                  {session.transcript.map((entry) => (
                    <li
                      key={entry.id}
                      className={`copilot-transcript-row ${
                        entry.isQuestion ? 'copilot-transcript-row--question' : ''
                      }`}
                    >
                      <span className="copilot-transcript-time">
                        {formatClockTime(entry.timestamp)}
                      </span>
                      {entry.isQuestion && (
                        <span className="copilot-q-pill" title="Detected question">
                          Q
                        </span>
                      )}
                      <span className="copilot-transcript-text">{entry.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {/* One-Click Export Footer */}
      <footer className="copilot-footer">
        <div className="copilot-footer-group">
          <button
            type="button"
            className="btn btn-xs btn-secondary"
            onClick={() => void handleExport('notes')}
            disabled={exporting}
            data-testid="copilot-export-notes-btn"
          >
            {exporting && exportTarget === 'notes' ? (
              <Loader2 size={12} className="spin" />
            ) : (
              <FileText size={12} />
            )}
            <span>Export to Notes</span>
          </button>
          <button
            type="button"
            className="btn btn-xs btn-secondary"
            onClick={() => void handleExport('markdown')}
            disabled={exporting}
            data-testid="copilot-export-md-btn"
          >
            {exporting && exportTarget === 'markdown' ? (
              <Loader2 size={12} className="spin" />
            ) : (
              <FileDown size={12} />
            )}
            <span>Export Markdown</span>
          </button>
        </div>

        <div className="copilot-footer-group">
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() => void handleCopyAllMarkdown()}
            data-testid="copilot-copy-btn"
          >
            {copiedMarkdown ? <Check size={12} className="text-emerald" /> : <Copy size={12} />}
            <span>{copiedMarkdown ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            className="btn btn-xs btn-danger-ghost"
            onClick={onClearSession}
            data-testid="copilot-clear-btn"
          >
            <Trash2 size={12} />
            <span>Clear</span>
          </button>
        </div>
      </footer>
    </section>
  )
}
