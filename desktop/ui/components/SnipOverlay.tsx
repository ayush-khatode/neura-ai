import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Crop, Globe, Sparkles, X, Zap } from 'lucide-react'
import type { SnipCapturePayload, SnipMode, SnipRect } from '../../core/types'

export type SnipOverlayProps = {
  capture: SnipCapturePayload
  initialMode?: SnipMode
  onSubmit: (payload: {
    captureId: string
    rect: SnipRect
    croppedImage: string
    mode: SnipMode
    question?: string
  }) => Promise<void> | void
  onCancel: () => void
}

const MIN_SELECTION_PX = 24
const MAX_CROP_WIDTH_PX = 1280

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to load captured screen image'))
    img.src = src
  })
}

function cropImageFromElement(img: HTMLImageElement, rect: SnipRect): string {
  const viewportW = Math.max(1, window.innerWidth)
  const viewportH = Math.max(1, window.innerHeight)
  const naturalW = Math.max(1, img.naturalWidth || viewportW)
  const naturalH = Math.max(1, img.naturalHeight || viewportH)

  const scaleX = naturalW / viewportW
  const scaleY = naturalH / viewportH

  const srcX = clamp(Math.round(rect.x * scaleX), 0, Math.max(0, naturalW - 1))
  const srcY = clamp(Math.round(rect.y * scaleY), 0, Math.max(0, naturalH - 1))
  const srcW = clamp(Math.round(rect.width * scaleX), 1, Math.max(1, naturalW - srcX))
  const srcH = clamp(Math.round(rect.height * scaleY), 1, Math.max(1, naturalH - srcY))

  const resizeRatio = srcW > MAX_CROP_WIDTH_PX ? MAX_CROP_WIDTH_PX / srcW : 1
  const outW = Math.max(1, Math.round(srcW * resizeRatio))
  const outH = Math.max(1, Math.round(srcH * resizeRatio))

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return img.src
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, outW, outH)

  return canvas.toDataURL('image/jpeg', 0.88)
}

export function SnipOverlay({
  capture,
  initialMode = 'research',
  onSubmit,
  onCancel,
}: SnipOverlayProps) {
  const [mode, setMode] = useState<SnipMode>(initialMode)
  const [question, setQuestion] = useState('')
  const [selection, setSelection] = useState<SnipRect | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const dragOriginRef = useRef<{ x: number; y: number } | null>(null)
  const selectionRef = useRef<SnipRect | null>(null)
  const preloadedImageRef = useRef<HTMLImageElement | null>(null)
  const submittingRef = useRef(false)
  const modeRef = useRef<SnipMode>(mode)
  const questionRef = useRef<string>(question)

  modeRef.current = mode
  questionRef.current = question

  useEffect(() => {
    setMode(initialMode)
  }, [initialMode])

  useEffect(() => {
    let active = true
    preloadedImageRef.current = null
    loadImageElement(capture.imageDataUrl)
      .then((img) => {
        if (active) {
          preloadedImageRef.current = img
        }
      })
      .catch(() => {
        // Fallback load will run on submit if needed.
      })
    return () => {
      active = false
    }
  }, [capture.imageDataUrl])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }

      const target = event.target as HTMLElement | null
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        Boolean(target?.isContentEditable)

      if (typing) return

      if (event.key === '1') {
        setMode('research')
      } else if (event.key === '2') {
        setMode('fast')
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [onCancel])

  const finalizeSelection = useCallback(
    async (rect: SnipRect | null) => {
      if (submittingRef.current) return
      if (!rect || rect.width < MIN_SELECTION_PX || rect.height < MIN_SELECTION_PX) {
        setSelection(null)
        selectionRef.current = null
        return
      }

      submittingRef.current = true
      setIsSubmitting(true)

      try {
        const img =
          preloadedImageRef.current ?? (await loadImageElement(capture.imageDataUrl))
        const croppedImage = cropImageFromElement(img, rect)
        const trimmedQuestion = questionRef.current.trim()

        await onSubmit({
          captureId: capture.captureId,
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
          croppedImage,
          mode: modeRef.current,
          question: trimmedQuestion || undefined,
        })
      } catch {
        submittingRef.current = false
        setIsSubmitting(false)
        setSelection(null)
        selectionRef.current = null
      }
    },
    [capture.captureId, capture.imageDataUrl, onSubmit],
  )

  useEffect(() => {
    if (!isDragging) return

    const handlePointerMove = (event: PointerEvent) => {
      const origin = dragOriginRef.current
      if (!origin) return

      const clampedX = clamp(event.clientX, 0, window.innerWidth)
      const clampedY = clamp(event.clientY, 0, window.innerHeight)

      const nextRect: SnipRect = {
        x: Math.min(origin.x, clampedX),
        y: Math.min(origin.y, clampedY),
        width: Math.abs(clampedX - origin.x),
        height: Math.abs(clampedY - origin.y),
      }

      selectionRef.current = nextRect
      setSelection(nextRect)
    }

    const handlePointerUp = () => {
      dragOriginRef.current = null
      setIsDragging(false)
      void finalizeSelection(selectionRef.current)
    }

    const handlePointerCancel = () => {
      dragOriginRef.current = null
      setIsDragging(false)
      selectionRef.current = null
      setSelection(null)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerCancel)

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerCancel)
    }
  }, [finalizeSelection, isDragging])

  const handleOverlayPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || submittingRef.current) return
    event.preventDefault()

    const activeEl = document.activeElement
    if (activeEl instanceof HTMLElement && activeEl.tagName === 'INPUT') {
      activeEl.blur()
    }

    const startX = clamp(event.clientX, 0, window.innerWidth)
    const startY = clamp(event.clientY, 0, window.innerHeight)

    dragOriginRef.current = { x: startX, y: startY }
    const initialRect: SnipRect = { x: startX, y: startY, width: 0, height: 0 }
    selectionRef.current = initialRect
    setSelection(initialRect)
    setIsDragging(true)
  }

  const stopToolbarPropagation = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
  }

  const handleQuestionKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    }
  }

  const hasVisibleSelection = Boolean(selection && (selection.width > 1 || selection.height > 1))
  const sizeBadgeNearTop = Boolean(selection && selection.y < 92)
  const displayWidth = selection ? Math.round(selection.width) : 0
  const displayHeight = selection ? Math.round(selection.height) : 0
  const selectionMeetsMinimum =
    displayWidth >= MIN_SELECTION_PX && displayHeight >= MIN_SELECTION_PX

  return (
    <div
      className={`snip-overlay${isDragging ? ' snip-overlay-dragging' : ''}${isSubmitting ? ' snip-overlay-submitting' : ''}`}
      onPointerDown={handleOverlayPointerDown}
      role="dialog"
      aria-label="NEURA Quick Snip region selector"
    >
      <img
        className="snip-overlay-bg"
        src={capture.imageDataUrl}
        alt=""
        draggable={false}
      />

      {!hasVisibleSelection && <div className="snip-overlay-scrim" aria-hidden="true" />}

      {hasVisibleSelection && selection && (
        <div
          className={`snip-selection-box${selectionMeetsMinimum ? ' snip-selection-ready' : ''}`}
          style={{
            left: `${selection.x}px`,
            top: `${selection.y}px`,
            width: `${selection.width}px`,
            height: `${selection.height}px`,
          }}
        >
          <span className="snip-reticle snip-reticle-tl" aria-hidden="true" />
          <span className="snip-reticle snip-reticle-tr" aria-hidden="true" />
          <span className="snip-reticle snip-reticle-bl" aria-hidden="true" />
          <span className="snip-reticle snip-reticle-br" aria-hidden="true" />

          <div
            className={`snip-size-badge${sizeBadgeNearTop ? ' snip-size-badge-inside' : ''}`}
          >
            <span>
              {displayWidth} x {displayHeight} px
            </span>
            {selectionMeetsMinimum && (
              <span className="snip-size-badge-hint">Release to analyze</span>
            )}
          </div>
        </div>
      )}

      <div
        className="snip-toolbar"
        onPointerDown={stopToolbarPropagation}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="snip-toolbar-brand">
          <span className="snip-toolbar-icon" aria-hidden="true">
            <Crop size={14} />
          </span>
          <span className="snip-toolbar-copy">
            Drag to select any question, code, error, or chart
          </span>
        </div>

        <div className="snip-toolbar-divider" aria-hidden="true" />

        <div className="snip-mode-switch" role="group" aria-label="Snip analysis mode">
          <button
            type="button"
            className={`snip-mode-btn${mode === 'research' ? ' active' : ''}`}
            onClick={() => setMode('research')}
            aria-pressed={mode === 'research'}
            title="Fast vision analysis with live web research and citations"
          >
            <Globe size={13} />
            <span>Research + Cite</span>
          </button>
          <button
            type="button"
            className={`snip-mode-btn${mode === 'fast' ? ' active' : ''}`}
            onClick={() => setMode('fast')}
            aria-pressed={mode === 'fast'}
            title="Instant low-latency vision analysis"
          >
            <Zap size={13} />
            <span>Ultra-Fast</span>
          </button>
        </div>

        <div className="snip-question-wrap">
          <Sparkles size={13} className="snip-question-icon" aria-hidden="true" />
          <input
            type="text"
            className="snip-question-input"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={handleQuestionKeyDown}
            placeholder="Optional question (e.g. Solve this)..."
            aria-label="Optional question for this snip"
          />
        </div>

        <button
          type="button"
          className="snip-cancel-btn"
          onClick={onCancel}
          title="Cancel snip (Esc)"
        >
          <X size={13} />
          <span>Esc</span>
        </button>
      </div>

      {!isDragging && !isSubmitting && (
        <div className="snip-bottom-hint" aria-hidden="true">
          <span>{capture.displayLabel || 'Screen Capture'}</span>
          <span className="snip-hint-dot" />
          <span>Drag anywhere to snip</span>
          <span className="snip-hint-dot" />
          <span>Esc to cancel</span>
        </div>
      )}
    </div>
  )
}
