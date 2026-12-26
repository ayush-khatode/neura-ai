import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useConvexConnectionState, useMutation, useQuery } from 'convex/react'
import { ConvexError } from 'convex/values'
import {
  AudioLines,
  Bookmark,
  Check,
  CircleDot,
  CircleHelp,
  Cloud,
  Compass,
  Database,
  Eraser,
  LayoutGrid,
  LockKeyhole,
  Radio,
  Square,
  Workflow,
  X,
} from 'lucide-react'
import { api } from '../convex/_generated/api'
import Landing from './Landing'
import { MAX_NAME_LENGTH, validateName, type Step } from './recipe'
import { type Dataset, reportFor } from './report'
import { Sales } from './Sales'
import { Voice } from './Voice'
import { icons, labels, rotateToken, sessionToken, stepName } from './workflow'

type Mode = 'idle' | 'teaching' | 'review'
type Dialog = 'help' | 'saved' | 'voice' | 'overwrite' | 'reset' | 'discard'

function Modal({
  children,
  onClose,
  busy,
}: {
  children: ReactNode
  onClose: () => void
  busy: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label="Workspace dialog"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <button className="quiet close" aria-label="Close" disabled={busy} onClick={onClose}>
        <X />
      </button>
      {children}
    </dialog>
  )
}

function StepList({ steps, recording = false }: { steps: Step[]; recording?: boolean }) {
  return (
    <ol>
      {labels.map((_, i) => {
        const Icon = icons[i]
        const done = i < steps.length
        return (
          <li key={i} className={done ? 'done' : i === steps.length && recording ? 'current' : ''}>
            <span>{done ? <Check /> : i + 1}</span>
            {stepName(steps[i], i)}
            <Icon />
          </li>
        )
      })}
    </ol>
  )
}

function Orb() {
  return (
    <svg viewBox="-121 -96 242 192" aria-hidden="true" className="orb">
      <defs>
        <linearGradient id="wave" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#a282ff" />
          <stop offset=".48" stopColor="#542aff" />
          <stop offset="1" stopColor="#4679ff" />
        </linearGradient>
      </defs>
      {Array.from({ length: 54 }, (_, i) => (
        <ellipse
          key={i}
          rx={75 + 8 * Math.cos(((i * Math.PI) / 27) * 3)}
          ry={39 + 12 * Math.sin(((i * Math.PI) / 27) * 2)}
          transform={'rotate(' + ((i * 180) / 54 - 20) + ')'}
          fill="none"
          stroke="url(#wave)"
          strokeWidth=".95"
          opacity=".75"
        />
      ))}
    </svg>
  )
}

export default function App() {
  const [showLanding, setShowLanding] = useState(() => {
    if (typeof window === 'undefined') return false
    return new URLSearchParams(window.location.search).get('view') === 'landing'
  })
  const [token, setToken] = useState(sessionToken)
  const saved = useQuery(api.workflows.get, { token })
  const save = useMutation(api.workflows.save)
  const reset = useMutation(api.workflows.reset)
  const online = useConvexConnectionState().isWebSocketConnected && saved !== undefined
  const [dataset, setDataset] = useState<Dataset>('a')
  const [steps, setSteps] = useState<Step[]>([])
  const [mode, setMode] = useState<Mode>('idle')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [replace, setReplace] = useState<{ name: string; version: number } | null>(null)
  const recording = mode === 'teaching'
  const review = mode === 'review'
  const active = mode !== 'idle'
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 3500)
    return () => clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    function refresh(e: StorageEvent) {
      if (e.key === 'neura.sales.session.v1' || e.key === null) setToken(sessionToken())
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [])
  function start() {
    setSteps([])
    setMode('teaching')
    setError('')
    setName(saved?.name ?? 'Daily sales')
  }
  function clear() {
    setSteps([])
    setMode('idle')
    setDialog(null)
    setError('')
  }
  function perform(step: Step) {
    if (review) return
    const next = [...steps, step]
    reportFor(dataset, next)
    setSteps(next)
  }
  async function commit(version: number | null) {
    if (!online || busy) return
    setError('')
    setBusy(true)
    try {
      await save({ token, name: validateName(name), steps, expectedVersion: version })
      setMode('idle')
      setNotice('Workflow saved')
    } catch (e) {
      setError(
        e instanceof ConvexError ? String(e.data) : 'Could not save. Check your connection and retry.',
      )
    } finally {
      setBusy(false)
      setDialog(null)
    }
  }
  function submit() {
    try {
      validateName(name)
    } catch (e) {
      setError((e as Error).message)
      return
    }
    if (saved) {
      setReplace(saved)
      setDialog('overwrite')
    } else void commit(null)
  }
  async function erase() {
    setBusy(true)
    try {
      await reset({ token })
      setToken(rotateToken())
      setDataset('a')
      clear()
      setNotice('Demo reset')
    } catch {
      setNotice('Could not reset the demo. Try again.')
    } finally {
      setBusy(false)
    }
  }
  function openLanding() {
    setShowLanding(true)
    window.scrollTo({ top: 0 })
  }
  function openWorkspace() {
    setShowLanding(false)
    const url = new URL(window.location.href)
    if (url.searchParams.get('view') === 'landing') {
      url.searchParams.delete('view')
      window.history.replaceState({}, '', url.pathname + url.search + url.hash)
    }
    window.scrollTo({ top: 0 })
  }
  if (showLanding) {
    return <Landing onOpenWorkspace={openWorkspace} />
  }
  const teachButton = (
    <button className="primary wide" onClick={start}>
      <CircleDot />
      {'Start teaching'}
    </button>
  )
  return (
    <>
      <header>
        <div className="shell top">
          <div className="brand">
            <img src="./mark.svg" alt="" width="34" height="34" />
            Neura
          </div>
          <nav aria-label="Workspace navigation">
            <button className="selected" aria-current="page" onClick={() => window.scrollTo({ top: 0 })}>
              <LayoutGrid />
              Workspace
            </button>
            <button onClick={() => setDialog('saved')}>
              <Bookmark />
              Saved workflow{saved && <i className="saved-dot" aria-hidden="true" />}
            </button>
            <button className="neura-nav-overview-btn" onClick={openLanding}>
              <Compass />
              NEURA Overview
            </button>
          </nav>
          <div className="tools">
            <button className="outline" onClick={() => setDialog('voice')}>
              <AudioLines />
              Voice test
            </button>
            <button aria-label="Help" className="quiet" onClick={() => setDialog('help')}>
              <CircleHelp />
            </button>
          </div>
        </div>
      </header>
      <main className="shell">
        <div className="headline">
          <div>
            <h1>Sales workspace</h1>
            <p>Teach Neura how to prepare your daily sales report.</p>
          </div>
          <div className="toggle" role="group" aria-label="Sample dataset">
            {(['a', 'b'] as const).map((d) => (
              <button
                key={d}
                disabled={active}
                aria-pressed={dataset === d}
                onClick={() => {
                  if (dataset !== d) {
                    setDataset(d)
                    setSteps([])
                  }
                }}
              >
                <Database />
                Dataset {d.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className={recording ? 'layout teaching' : 'layout'}>
          <Sales
            dataset={dataset}
            steps={steps}
            restart={() => setSteps([])}
            perform={perform}
            locked={review}
          />
          <aside className="panel recorder">
            <div className="rec-title">
              <Workflow />
              <h2>Workflow recorder</h2>
              {recording && (
                <span className="live">
                  <Radio />
                  Live
                </span>
              )}
            </div>
            {!active && !saved ? (
              <div className="empty">
                <div className="art">
                  <Orb />
                </div>
                <h2>Teach a workflow</h2>
                <p>Show Neura the steps you take to turn sales data into a report.</p>
                {teachButton}
                <button className="quiet how" onClick={() => setDialog('help')}>
                  <CircleHelp />
                  How it works
                </button>
              </div>
            ) : (
              <div className="rec-body">
                {active ? (
                  <>
                    <div className="progress-title">
                      <b>{review ? 'Review steps' : 'Teaching'}</b>
                      <span>{steps.length} / 6 steps</span>
                    </div>
                    <progress max={6} value={steps.length} />
                  </>
                ) : (
                  <div className="saved-head">
                    <h3>{saved?.name}</h3>
                    <small>Version {saved?.version}</small>
                  </div>
                )}
                <StepList steps={active ? steps : saved!.steps} recording={recording} />
                {recording && (
                  <>
                    <p aria-live="polite">
                      {steps.length === 6
                        ? 'Your six steps are ready to review.'
                        : 'Use the report controls to complete the highlighted step.'}
                    </p>
                    <button
                      className="primary wide"
                      onClick={() => setMode('review')}
                      disabled={steps.length !== 6}
                    >
                      <Square />
                      Finish teaching
                    </button>
                  </>
                )}
                {review && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      submit()
                    }}
                  >
                    <label>
                      Workflow name
                      <input
                        value={name}
                        maxLength={MAX_NAME_LENGTH}
                        disabled={busy}
                        onChange={(e) => {
                          setName(e.target.value)
                          setError('')
                        }}
                      />
                    </label>
                    {error && <p role="alert">{error}</p>}
                    <button className="primary wide" disabled={!online || busy || !name.trim()}>
                      <Bookmark />
                      {busy ? 'Saving…' : 'Save workflow'}
                    </button>
                  </form>
                )}
                {active ? (
                  <button
                    className="quiet wide"
                    onClick={() => (steps.length ? setDialog('discard') : clear())}
                    disabled={busy}
                  >
                    Cancel teaching
                  </button>
                ) : (
                  teachButton
                )}
              </div>
            )}
            <div className="rec-foot">
              <span className={online ? 'green' : 'waiting'} />
              {online ? 'Connected to Convex' : 'Connecting to Convex…'}
              <Cloud />
            </div>
          </aside>
        </div>
      </main>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      {dialog && (
        <Modal onClose={() => setDialog(null)} busy={busy}>
          {dialog === 'voice' && <Voice />}
          {dialog === 'help' && (
            <>
              <h2>How teaching works</h2>
              <p>
                Choose a sample dataset. Select <b>Start teaching</b>, then use the controls above the
                orders to prepare your report.
              </p>
              <StepList steps={[]} />
              <p>
                Finish teaching, name the workflow and save. One workflow is kept for about 24 hours in
                this browser session. Only the six report actions are recorded.
              </p>
              <button className="primary" onClick={() => setDialog(null)}>
                Got it
              </button>
            </>
          )}
          {dialog === 'saved' && (
            <>
              <h2>{saved?.name ?? (saved === null ? 'No saved workflow' : 'Loading workflow…')}</h2>
              {saved ? (
                <>
                  <p>
                    Version {saved.version} · Saved {new Date(saved.updatedAt).toLocaleString()}
                  </p>
                  <StepList steps={saved.steps} />
                  <button
                    className="outline"
                    onClick={() => setDialog('reset')}
                    disabled={active || !online}
                  >
                    <Eraser />
                    Reset demo
                  </button>
                </>
              ) : (
                saved === null && (
                  <p>Start teaching from your workspace to save the steps of a sales report.</p>
                )
              )}
              <p className="privacy">
                <LockKeyhole />
                This demo uses a browser session. Saved steps expire after about 24 hours.
              </p>
            </>
          )}
          {dialog === 'overwrite' && replace && (
            <>
              <h2>Replace saved workflow?</h2>
              <p>
                Saving will replace “{replace.name}” (version {replace.version}) in this browser.
              </p>
              <button
                disabled={busy || !online}
                className="primary"
                onClick={() => commit(replace.version)}
              >
                Replace workflow
              </button>
            </>
          )}
          {dialog === 'reset' && (
            <>
              <h2>Reset this demo?</h2>
              <p>This removes the saved workflow and starts a new session.</p>
              <button className="primary" disabled={busy || !online} onClick={erase}>
                Confirm reset
              </button>
            </>
          )}
          {dialog === 'discard' && (
            <>
              <h2>Discard these steps?</h2>
              <p>Your unsaved recording will be cleared. Any saved workflow will stay available.</p>
              <button className="primary" onClick={clear}>
                Discard recording
              </button>
            </>
          )}
        </Modal>
      )}
    </>
  )
}
