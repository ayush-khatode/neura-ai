import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Crop,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  X,
  Zap,
} from 'lucide-react'
import type {
  SnipAnalysisResult,
  SnipCardState,
  SnipCategory,
  SnipMode,
} from '../../core/types'

export type SnipAnswerCardProps = {
  state: SnipCardState
  standalone?: boolean
  onFollowUp: (question: string, mode: SnipMode) => Promise<void>
  onDeepVerify: () => Promise<void>
  onNewSnip: () => Promise<void>
  onCopy: (text: string) => Promise<void>
  onSaveToNotes: (title: string, body: string) => Promise<void>
  onClose: () => void
}

const CATEGORY_META: Record<SnipCategory, { label: string; tone: string }> = {
  mcq: { label: 'MCQ Answer', tone: 'indigo' },
  code_error: { label: 'Code Fix', tone: 'crimson' },
  math: { label: 'Math Solution', tone: 'cyan' },
  chart_data: { label: 'Chart Insight', tone: 'emerald' },
  ui_help: { label: 'UI Guide', tone: 'blue' },
  concept: { label: 'Concept', tone: 'violet' },
  general: { label: 'Answer', tone: 'slate' },
}

function normalizeConfidencePercent(confidence: number): number {
  if (!Number.isFinite(confidence)) return 90
  const scaled = confidence <= 1 ? confidence * 100 : confidence
  return Math.max(1, Math.min(100, Math.round(scaled)))
}

function formatLatency(latencyMs: number): string {
  if (!Number.isFinite(latencyMs) || latencyMs <= 0) return '0.8s'
  if (latencyMs < 1000) return `${Math.round(latencyMs)}ms`
  return `${(latencyMs / 1000).toFixed(1)}s`
}

function extractDomain(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function formatResultForCopy(result: SnipAnalysisResult): string {
  const sections: string[] = [result.directAnswer.trim()]
  if (result.explanation.trim()) {
    sections.push(result.explanation.trim())
  }
  if (result.keyPoints.length > 0) {
    sections.push(result.keyPoints.map((point) => `- ${point}`).join('\n'))
  }
  if (result.codeFix && result.codeFix.trim()) {
    sections.push(`Code Fix:\n${result.codeFix.trim()}`)
  }
  if (result.citations.length > 0) {
    sections.push(
      `Sources:\n${result.citations.map((c) => `- ${c.title || extractDomain(c.url)}: ${c.url}`).join('\n')}`,
    )
  }
  return sections.join('\n\n')
}

function formatResultForNotes(result: SnipAnalysisResult): { title: string; body: string } {
  const meta = CATEGORY_META[result.category] ?? CATEGORY_META.general
  const compactHeadline = result.directAnswer
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 68)
  const title = `${meta.label}: ${compactHeadline || 'NEURA Quick Snip'}`

  const lines: string[] = []
  if (result.question) {
    lines.push(`Question: ${result.question}`)
    lines.push('')
  }
  lines.push(`Direct Answer (${normalizeConfidencePercent(result.confidence)}% confidence):`)
  lines.push(result.directAnswer.trim())

  if (result.explanation.trim()) {
    lines.push('')
    lines.push('Explanation:')
    lines.push(result.explanation.trim())
  }

  if (result.keyPoints.length > 0) {
    lines.push('')
    lines.push('Key Points:')
    for (const point of result.keyPoints) {
      lines.push(`- ${point}`)
    }
  }

  if (result.codeFix && result.codeFix.trim()) {
    lines.push('')
    lines.push('Code Fix:')
    lines.push('```')
    lines.push(result.codeFix.trim())
    lines.push('```')
  }

  if (result.citations.length > 0) {
    lines.push('')
    lines.push('Research Sources:')
    for (const citation of result.citations) {
      lines.push(`- ${citation.title || extractDomain(citation.url)} (${citation.url})`)
    }
  }

  return { title, body: lines.join('\n') }
}

function buildSpeechText(result: SnipAnalysisResult): string {
  const parts = [result.directAnswer.trim()]
  if (result.explanation.trim()) {
    parts.push(result.explanation.trim())
  }
  return parts.join('. ')
}

export function SnipAnswerCard({
  state,
  standalone = false,
  onFollowUp,
  onDeepVerify,
  onNewSnip,
  onCopy,
  onSaveToNotes,
  onClose,
}: SnipAnswerCardProps) {
  const [followUpText, setFollowUpText] = useState('')
  const [followUpBusy, setFollowUpBusy] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [previewExpanded, setPreviewExpanded] = useState(false)
  const [copiedAnswer, setCopiedAnswer] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [savedNotes, setSavedNotes] = useState(false)
  const [speaking, setSpeaking] = useState(false)

  const copyTimerRef = useRef<number | null>(null)
  const codeCopyTimerRef = useRef<number | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const bodyScrollRef = useRef<HTMLDivElement | null>(null)

  const result = state.result
  const croppedPreview = state.croppedImage || result?.croppedImage || null
  const isAnalyzing = state.status === 'analyzing'
  const speechAvailable =
    typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'

  const stopSpeech = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore speech cancellation errors on unsupported platforms.
      }
    }
    setSpeaking(false)
  }, [])

  const handleClose = useCallback(() => {
    stopSpeech()
    onClose()
  }, [onClose, stopSpeech])

  useEffect(() => {
    return () => {
      stopSpeech()
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      if (codeCopyTimerRef.current) window.clearTimeout(codeCopyTimerRef.current)
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    }
  }, [stopSpeech])

  useEffect(() => {
    stopSpeech()
  }, [result?.id, stopSpeech])

  useEffect(() => {
    if (!standalone) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const active = document.activeElement as HTMLElement | null
      const typing =
        active?.tagName === 'INPUT' ||
        active?.tagName === 'TEXTAREA' ||
        Boolean(active?.isContentEditable)
      if (typing) return
      event.preventDefault()
      handleClose()
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleClose, standalone])

  const threadHistory = useMemo(() => {
    if (!state.history.length) return []
    return state.history.filter((entry) => !result || entry.result.id !== result.id)
  }, [result, state.history])

  const categoryMeta = result ? CATEGORY_META[result.category] ?? CATEGORY_META.general : null
  const showDeepVerify = Boolean(result && (!result.grounded || result.mode === 'fast'))

  const handleCopyAnswer = async () => {
    if (!result) return
    await onCopy(formatResultForCopy(result))
    setCopiedAnswer(true)
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedAnswer(false), 1800)
  }

  const handleCopyCode = async () => {
    if (!result?.codeFix) return
    await onCopy(result.codeFix)
    setCopiedCode(true)
    if (codeCopyTimerRef.current) window.clearTimeout(codeCopyTimerRef.current)
    codeCopyTimerRef.current = window.setTimeout(() => setCopiedCode(false), 1800)
  }

  const handleSaveToNotes = async () => {
    if (!result) return
    const { title, body } = formatResultForNotes(result)
    await onSaveToNotes(title, body)
    setSavedNotes(true)
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => setSavedNotes(false), 2000)
  }

  const handleToggleReadAloud = () => {
    if (!result || !speechAvailable) return
    if (speaking) {
      stopSpeech()
      return
    }
    try {
      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(buildSpeechText(result))
      utterance.rate = 1.04
      utterance.onend = () => setSpeaking(false)
      utterance.onerror = () => setSpeaking(false)
      setSpeaking(true)
      window.speechSynthesis.speak(utterance)
    } catch {
      setSpeaking(false)
    }
  }

  const handleDeepVerifyClick = async () => {
    if (verifying || isAnalyzing) return
    setVerifying(true)
    try {
      await onDeepVerify()
    } finally {
      setVerifying(false)
    }
  }

  const submitFollowUp = async (promptText: string) => {
    const clean = promptText.trim()
    if (!clean || followUpBusy || isAnalyzing) return
    setFollowUpBusy(true)
    setFollowUpText('')
    try {
      await onFollowUp(clean, state.mode || 'research')
      if (bodyScrollRef.current) {
        bodyScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' })
      }
    } finally {
      setFollowUpBusy(false)
    }
  }

  const handleFollowUpFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void submitFollowUp(followUpText)
  }

  return (
    <section
      className={`snip-card${standalone ? ' snip-card-standalone' : ''}`}
      aria-label="NEURA Quick Snip Answer Card"
    >
      <header className={`snip-card-header${standalone ? ' snip-card-header-drag' : ''}`}>
        <div className="snip-card-header-left">
          <span className="snip-brand-orb" aria-hidden="true">
            <Sparkles size={12} />
          </span>
          <span className="snip-card-title">NEURA Quick Snip</span>

          {categoryMeta && (
            <span className={`snip-category-pill snip-tone-${categoryMeta.tone}`}>
              {categoryMeta.label}
            </span>
          )}

          {result && (
            <span
              className={`snip-speed-badge ${result.grounded ? 'snip-speed-grounded' : 'snip-speed-fast'}`}
              title={`Model: ${result.model}`}
            >
              {result.grounded ? <ShieldCheck size={11} /> : <Zap size={11} />}
              <span>
                {formatLatency(result.latencyMs)} ·{' '}
                {result.grounded ? 'Web Verified' : 'Fast'}
              </span>
            </span>
          )}
        </div>

        <div className="snip-card-header-actions snip-no-drag">
          <button
            type="button"
            className="snip-header-btn snip-new-snip-btn"
            onClick={() => {
              stopSpeech()
              void onNewSnip()
            }}
            title="Capture a new region (Cmd+Shift+A)"
          >
            <Crop size={13} />
            <span>New Snip</span>
            <kbd className="snip-kbd">⌘⇧A</kbd>
          </button>

          <button
            type="button"
            className="snip-header-icon-btn"
            onClick={handleClose}
            aria-label="Close Quick Snip"
            title="Close (Esc)"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="snip-card-body" ref={bodyScrollRef}>
        {state.status === 'idle' && !result && (
          <div className="snip-empty-state">
            <div className="snip-empty-icon" aria-hidden="true">
              <Crop size={20} />
            </div>
            <h3 className="snip-empty-title">Capture anything on your screen</h3>
            <p className="snip-empty-copy">
              Drag over any question, code error, equation, or chart to get an instant
              answer with live web citations.
            </p>
            <button
              type="button"
              className="snip-primary-btn"
              onClick={() => void onNewSnip()}
            >
              <Crop size={14} />
              <span>Start Quick Snip</span>
              <kbd className="snip-kbd snip-kbd-light">⌘⇧A</kbd>
            </button>
          </div>
        )}

        {isAnalyzing && (
          <div className="snip-analyzing-card" role="status" aria-live="polite">
            <div className="snip-analyzing-top">
              <span className="snip-pulse-dot" aria-hidden="true" />
              <Loader2 size={14} className="snip-spin" aria-hidden="true" />
              <span className="snip-analyzing-label">
                {state.mode === 'research'
                  ? 'Reading region & researching answer...'
                  : 'Fast-analyzing selected region...'}
              </span>
            </div>

            {state.question && (
              <div className="snip-analyzing-question">
                Prompt: {state.question}
              </div>
            )}

            {croppedPreview && (
              <div className="snip-analyzing-preview-wrap">
                <img
                  src={croppedPreview}
                  alt="Selected screen region"
                  className="snip-analyzing-preview"
                />
                <div className="snip-scan-sheen" aria-hidden="true" />
              </div>
            )}

            <div className="snip-shimmer-stack" aria-hidden="true">
              <div className="snip-shimmer-hero" />
              <div className="snip-shimmer-line snip-shimmer-line-lg" />
              <div className="snip-shimmer-line snip-shimmer-line-md" />
              <div className="snip-shimmer-line snip-shimmer-line-sm" />
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="snip-error-card" role="alert">
            <div className="snip-error-header">
              <AlertCircle size={16} className="snip-error-icon" />
              <span>Unable to analyze this snip</span>
            </div>
            <p className="snip-error-message">
              {state.error || 'Something went wrong while analyzing the selected region.'}
            </p>
            {croppedPreview && (
              <div className="snip-error-preview-wrap">
                <img
                  src={croppedPreview}
                  alt="Captured screen region"
                  className="snip-preview-img"
                />
              </div>
            )}
            <div className="snip-error-actions">
              <button
                type="button"
                className="snip-primary-btn"
                onClick={() => void onNewSnip()}
              >
                <Crop size={14} />
                <span>Try New Snip</span>
              </button>
              {croppedPreview && (
                <button
                  type="button"
                  className="snip-secondary-btn"
                  onClick={() => void handleDeepVerifyClick()}
                  disabled={verifying}
                >
                  <Globe size={14} />
                  <span>Retry with Research</span>
                </button>
              )}
            </div>
          </div>
        )}

        {result && !isAnalyzing && (
          <div className="snip-result-stack">
            <div className="snip-hero-answer">
              <div className="snip-hero-meta">
                <span className="snip-hero-kicker">Direct Answer</span>
                <span className="snip-confidence-pill">
                  {normalizeConfidencePercent(result.confidence)}% confidence
                </span>
              </div>

              {result.question && (
                <div className="snip-hero-question">
                  Asked: {result.question}
                </div>
              )}

              <div className="snip-hero-text">{result.directAnswer}</div>
            </div>

            {(result.explanation || result.keyPoints.length > 0) && (
              <div className="snip-section">
                {result.explanation && (
                  <p className="snip-explanation">{result.explanation}</p>
                )}

                {result.keyPoints.length > 0 && (
                  <ul className="snip-keypoints">
                    {result.keyPoints.map((point, index) => (
                      <li key={`${result.id}-kp-${index}`} className="snip-keypoint-item">
                        <span className="snip-keypoint-bullet" aria-hidden="true" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {result.codeFix && result.codeFix.trim() && (
              <div className="snip-code-block">
                <div className="snip-code-header">
                  <span className="snip-code-title">
                    <Code2 size={13} />
                    <span>Code Fix</span>
                  </span>
                  <button
                    type="button"
                    className="snip-code-copy-btn"
                    onClick={() => void handleCopyCode()}
                  >
                    {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
                  </button>
                </div>
                <pre className="snip-code-pre">
                  <code>{result.codeFix}</code>
                </pre>
              </div>
            )}

            {result.citations.length > 0 && (
              <div className="snip-section">
                <div className="snip-section-label">
                  <Globe size={12} />
                  <span>Research Sources</span>
                </div>
                <div className="snip-citations">
                  {result.citations.map((citation, index) => (
                    <a
                      key={`${citation.url}-${index}`}
                      href={citation.url}
                      target="_blank"
                      rel="noreferrer"
                      className="snip-citation-pill"
                      title={citation.url}
                    >
                      <span className="snip-citation-title">
                        {citation.title || extractDomain(citation.url)}
                      </span>
                      <span className="snip-citation-domain">
                        {extractDomain(citation.url)}
                      </span>
                      <ExternalLink size={11} className="snip-citation-ext" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {croppedPreview && (
              <div className="snip-collapsible">
                <button
                  type="button"
                  className="snip-collapsible-trigger"
                  onClick={() => setPreviewExpanded((open) => !open)}
                  aria-expanded={previewExpanded}
                >
                  <span className="snip-collapsible-left">
                    <ImageIcon size={13} />
                    <span>Snipped Region</span>
                  </span>
                  {previewExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {previewExpanded && (
                  <div className="snip-collapsible-content">
                    <img
                      src={croppedPreview}
                      alt="Snipped screen region"
                      className="snip-preview-img"
                    />
                    {result.extractedText && result.extractedText.trim() && (
                      <div className="snip-extracted-text">
                        <span className="snip-extracted-label">Detected Text</span>
                        <p>{result.extractedText}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {threadHistory.length > 0 && (
              <div className="snip-history">
                <div className="snip-section-label">
                  <Sparkles size={12} />
                  <span>Follow-Up Thread</span>
                </div>
                <div className="snip-history-list">
                  {threadHistory.map((item, index) => (
                    <div
                      key={`${item.result.id}-${index}`}
                      className="snip-history-item"
                    >
                      <div className="snip-history-q">{item.question}</div>
                      <div className="snip-history-a">{item.result.directAnswer}</div>
                      {item.result.explanation && (
                        <p className="snip-history-exp">{item.result.explanation}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="snip-followup-block">
              {result.suggestedFollowUps.length > 0 && (
                <div className="snip-followup-chips">
                  {result.suggestedFollowUps.map((chip, index) => (
                    <button
                      key={`${result.id}-fu-${index}`}
                      type="button"
                      className="snip-followup-chip"
                      disabled={followUpBusy || isAnalyzing}
                      onClick={() => void submitFollowUp(chip)}
                    >
                      <Sparkles size={11} />
                      <span>{chip}</span>
                    </button>
                  ))}
                </div>
              )}

              <form className="snip-followup-form" onSubmit={handleFollowUpFormSubmit}>
                <input
                  type="text"
                  className="snip-followup-input"
                  value={followUpText}
                  onChange={(event) => setFollowUpText(event.target.value)}
                  placeholder="Ask a follow-up about this snip..."
                  disabled={followUpBusy || isAnalyzing}
                  aria-label="Ask a follow-up about this snip"
                />
                <button
                  type="submit"
                  className="snip-followup-send"
                  disabled={!followUpText.trim() || followUpBusy || isAnalyzing}
                  aria-label="Send follow-up question"
                >
                  {followUpBusy ? <Loader2 size={14} className="snip-spin" /> : <Send size={14} />}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {result && (
        <footer className="snip-card-footer snip-no-drag">
          <div className="snip-footer-group">
            <button
              type="button"
              className={`snip-footer-btn${copiedAnswer ? ' snip-footer-btn-success' : ''}`}
              onClick={() => void handleCopyAnswer()}
            >
              {copiedAnswer ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedAnswer ? 'Copied' : 'Copy Answer'}</span>
            </button>

            {speechAvailable && (
              <button
                type="button"
                className={`snip-footer-btn${speaking ? ' snip-footer-btn-active' : ''}`}
                onClick={handleToggleReadAloud}
              >
                {speaking ? <Square size={12} /> : <Volume2 size={13} />}
                <span>{speaking ? 'Stop' : 'Read Aloud'}</span>
              </button>
            )}

            {showDeepVerify && (
              <button
                type="button"
                className="snip-footer-btn snip-footer-btn-verify"
                onClick={() => void handleDeepVerifyClick()}
                disabled={verifying || isAnalyzing}
              >
                {verifying ? (
                  <Loader2 size={13} className="snip-spin" />
                ) : (
                  <Globe size={13} />
                )}
                <span>{verifying ? 'Verifying...' : 'Deep Verify'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            className={`snip-footer-btn snip-footer-btn-save${savedNotes ? ' snip-footer-btn-success' : ''}`}
            onClick={() => void handleSaveToNotes()}
          >
            {savedNotes ? <Check size={13} /> : <BookmarkPlus size={13} />}
            <span>{savedNotes ? 'Saved' : 'Save to Notes'}</span>
          </button>
        </footer>
      )}
    </section>
  )
}
