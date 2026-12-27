import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  CloudCog,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  Eye,
  Lock,
  Mic,
  MousePointerClick,
  OctagonAlert,
  Play,
  ShieldCheck,
  Terminal,
  Workflow,
} from 'lucide-react'
import './landing.css'

const GITHUB_URL = 'https://github.com/ayush-khatode/neura-ai'
const DEMO_VIDEO_URL =
  'https://drive.google.com/file/d/1FpotvrTsKwZsdghoKRhm-Zqsxns_gqkf/view?usp=drivesdk'
const BUILDBREAK_URL = 'https://buildbreak.sh'
const INSTALL_CMD =
  'git clone https://github.com/ayush-khatode/neura-ai && cd neura-ai && npm ci && npm run desktop'

const GOOGLE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap'

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-.88-.01-1.73-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.57 2.34 1.12 2.91.85.09-.66.35-1.12.63-1.37-2.22-.26-4.55-1.14-4.55-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.72 0 0 .84-.28 2.75 1.05a9.35 9.35 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.42.2 2.46.1 2.72.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.27 10.27 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z" />
    </svg>
  )
}

function NeuralOrbEmblem({ variant }: { variant: 'pill' | 'cta' }) {
  if (variant === 'pill') {
    return (
      <svg
        className="nl-orb-pill-svg"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="nl-pill-orb-grad" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4f46e5" />
            <stop offset="100%" stopColor="#06b6d4" />
          </linearGradient>
        </defs>
        <circle cx="12" cy="12" r="9.25" stroke="url(#nl-pill-orb-grad)" strokeOpacity="0.32" strokeWidth="1.25" />
        <ellipse
          cx="12"
          cy="12"
          rx="9.25"
          ry="4.2"
          transform="rotate(-28 12 12)"
          stroke="url(#nl-pill-orb-grad)"
          strokeOpacity="0.65"
          strokeWidth="1.2"
        />
        <circle cx="12" cy="12" r="3.4" fill="url(#nl-pill-orb-grad)" />
        <circle cx="19.2" cy="8.2" r="1.5" fill="#06b6d4" />
      </svg>
    )
  }

  return (
    <svg
      className="nl-orb-cta-svg"
      viewBox="0 0 160 160"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="nl-cta-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.2" />
          <stop offset="55%" stopColor="#06b6d4" stopOpacity="0.09" />
          <stop offset="100%" stopColor="#06b6d4" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="nl-cta-ring" x1="20" y1="20" x2="140" y2="140" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4f46e5" />
          <stop offset="52%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#06b6d4" />
        </linearGradient>
        <linearGradient id="nl-cta-core" x1="60" y1="60" x2="100" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4f46e5" />
          <stop offset="100%" stopColor="#06b6d4" />
        </linearGradient>
      </defs>
      <circle cx="80" cy="80" r="74" fill="url(#nl-cta-glow)" />
      <circle cx="80" cy="80" r="64" stroke="url(#nl-cta-ring)" strokeOpacity="0.22" strokeWidth="1" strokeDasharray="3 4" />
      <circle cx="80" cy="80" r="46" stroke="url(#nl-cta-ring)" strokeOpacity="0.34" strokeWidth="1.2" />
      <ellipse
        cx="80"
        cy="80"
        rx="62"
        ry="25"
        transform="rotate(-24 80 80)"
        stroke="url(#nl-cta-ring)"
        strokeOpacity="0.58"
        strokeWidth="1.35"
      />
      <ellipse
        cx="80"
        cy="80"
        rx="56"
        ry="21"
        transform="rotate(32 80 80)"
        stroke="url(#nl-cta-ring)"
        strokeOpacity="0.32"
        strokeWidth="1.15"
      />
      <line x1="80" y1="12" x2="80" y2="26" stroke="#4f46e5" strokeOpacity="0.3" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="80" y1="134" x2="80" y2="148" stroke="#06b6d4" strokeOpacity="0.3" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="12" y1="80" x2="26" y2="80" stroke="#4f46e5" strokeOpacity="0.3" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="134" y1="80" x2="148" y2="80" stroke="#06b6d4" strokeOpacity="0.3" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="80" cy="80" r="19" fill="#ffffff" stroke="url(#nl-cta-ring)" strokeWidth="1.6" />
      <circle cx="80" cy="80" r="10.5" fill="url(#nl-cta-core)" />
      <circle cx="76.5" cy="76.5" r="2.6" fill="#ffffff" fillOpacity="0.72" />
      <circle cx="131" cy="57" r="4.5" fill="#06b6d4" />
      <circle cx="131" cy="57" r="8.5" stroke="#06b6d4" strokeOpacity="0.28" strokeWidth="1.2" />
      <circle cx="34" cy="107" r="3.8" fill="#4f46e5" />
      <circle cx="118" cy="117" r="3" fill="#2563eb" fillOpacity="0.85" />
    </svg>
  )
}

interface ShowcaseItem {
  id: string
  tab: string
  tag: string
  title: string
  windowLabel: string
  image: string
  alt: string
  caption: string
  portrait?: boolean
}

const SHOWCASE_ITEMS: ShowcaseItem[] = [
  {
    id: 'dashboard',
    tab: 'Dashboard & Live Execution',
    tag: 'Live Operator',
    title: 'Dashboard & Live Execution',
    windowLabel: 'NEURA Desktop - Dashboard & Live Execution Panel',
    image: './screenshots/dashboard.png',
    alt: 'NEURA Dashboard showing command composer, mode switcher, and staged four-step execution plan awaiting approval',
    caption:
      'Issue natural-language or spoken instructions, pick Dry-Run, Guide, Background, or Drive mode, and inspect every staged step with explicit approval gates and a global Emergency Stop.',
  },
  {
    id: 'studio',
    tab: 'Teach & Workflow Studio',
    tag: 'Teach Once',
    title: 'Teach & Workflow Studio',
    windowLabel: 'NEURA Desktop - Teach & Workflow Studio',
    image: './screenshots/workflow-studio.png',
    alt: 'NEURA Teach & Workflow Studio showing Demonstration Recorder, visual node graph, and step inspector',
    caption:
      'Demonstrate a repetitive browser or desktop task once. NEURA extracts typed input variables, approval gates, and a visual node graph you can dry-run, edit step-by-step, or schedule.',
  },
  {
    id: 'overlay',
    tab: 'Floating Companion HUD',
    tag: 'Companion HUD',
    title: 'Floating Companion HUD',
    windowLabel: 'NEURA Companion - Floating Overlay HUD',
    image: './screenshots/floating-overlay.png',
    alt: 'NEURA Floating Companion HUD overlay displaying live execution progress, See Screen, Teach, voice input, and Emergency Stop',
    caption:
      'Keep an unobtrusive floating companion on top of your active workspace with real-time execution steps, one-click See Screen and Teach controls, push-to-talk voice, and Emergency Stop.',
    portrait: true,
  },
  {
    id: 'memory',
    tab: 'Memory & Convex Backup',
    tag: 'Privacy First',
    title: 'Memory & Convex Backup',
    windowLabel: 'NEURA Desktop - Memory & Convex Private Backup',
    image: './screenshots/memory-backup.png',
    alt: 'NEURA Persistent Memory view showing secret guard, local-only storage toggle, approved preferences, and Convex private cloud backup',
    caption:
      'Store approved preferences and workflow context locally by default. A built-in security guard automatically blocks API keys, passwords, tokens, and payment credentials before opt-in Convex sync.',
  },
  {
    id: 'marketplace',
    tab: 'Community Marketplace',
    tag: 'Audited Import',
    title: 'Community Marketplace',
    windowLabel: 'NEURA Desktop - Community Marketplace Audit',
    image: './screenshots/marketplace.png',
    alt: 'NEURA Community Marketplace modal displaying required permissions, bound variables, and full step audit before importing',
    caption:
      'Review every required permission, bound input variable, and complete step-by-step audit trail before importing a shared workflow into your Studio. Importing never auto-executes.',
  },
]

interface Capability {
  index: string
  title: string
  subtitle: string
  description: string
  icon: ReactNode
}

const CAPABILITIES: Capability[] = [
  {
    index: '01',
    title: 'See',
    subtitle: 'Live Screen Video + Gemini Vision + Screen Spotlight',
    description:
      'Streams screen context on demand, understands active windows with Gemini Vision, and highlights exact UI targets with Screen Spotlight before interacting.',
    icon: <Eye />,
  },
  {
    index: '02',
    title: 'Listen',
    subtitle: 'AssemblyAI Push-to-Talk + Spoken Replies',
    description:
      'Captures push-to-talk voice commands through AssemblyAI transcription and speaks concise execution summaries so you can steer workflows hands-free.',
    icon: <Mic />,
  },
  {
    index: '03',
    title: 'Think',
    subtitle: '6-Agent Orchestrator + Vision Drive Computer Operator',
    description:
      'Coordinates planning, perception, verification, and safety agents, falling back to Vision Drive whenever complex native or web UIs lack clean selectors.',
    icon: <Cpu />,
  },
  {
    index: '04',
    title: 'Act',
    subtitle: 'Native macOS Swift CoreGraphics + Playwright Multi-Tab Browser',
    description:
      'Executes native macOS clicks, typing, and window actions via a compiled Swift CoreGraphics helper alongside deterministic multi-tab Playwright control.',
    icon: <MousePointerClick />,
  },
  {
    index: '05',
    title: 'Learn',
    subtitle: 'Teach Once Recording + Visual Studio + Automated Schedules',
    description:
      'Turn a single recorded demonstration into a parameterized, editable workflow graph with dry-run previews, variable bindings, and recurring local schedules.',
    icon: <Workflow />,
  },
  {
    index: '06',
    title: 'Remember & Share',
    subtitle: 'Secret-Filtered Memory + Convex PrivateSync + Marketplace',
    description:
      'Retains only user-approved non-sensitive context, syncs reviewed backups privately through Convex, and lets teams audit and import community workflows safely.',
    icon: <Database />,
  },
]

const OPERATIONAL_MODES = [
  {
    name: 'Dry-Run',
    tone: 'is-safe',
    description: 'Stages the full plan and simulates every step with zero clicks, keystrokes, or mutations.',
  },
  {
    name: 'Guide',
    tone: 'is-guide',
    description: 'Highlights targets with Screen Spotlight and pauses for confirmation before each action.',
  },
  {
    name: 'Background',
    tone: 'is-bg',
    description: 'Runs approved Playwright browser workflows in managed tabs while keeping your screen free.',
  },
  {
    name: 'Drive',
    tone: 'is-drive',
    description: 'Full supervised Vision Drive & native macOS control with live trace and instant emergency halt.',
  },
] as const

const STACK_ITEMS = [
  { name: 'Electron', role: 'Desktop Shell', tone: 'indigo' },
  { name: 'React 19', role: 'UI & Studio', tone: 'indigo' },
  { name: 'TypeScript', role: 'End-to-End Strict Types', tone: 'indigo' },
  { name: 'Swift CoreGraphics', role: 'Native macOS Control', tone: 'cyan' },
  { name: 'Playwright', role: 'Multi-Tab Browser Engine', tone: 'cyan' },
  { name: 'Convex', role: 'Realtime Sync & Marketplace', tone: 'cyan' },
  { name: 'Gemini Vision', role: 'Multimodal Screen Reasoning', tone: 'indigo' },
  { name: 'AssemblyAI', role: 'Push-to-Talk Voice', tone: 'indigo' },
  { name: 'Opt-in Sentry', role: 'Privacy-Safe Diagnostics', tone: 'cyan' },
  { name: 'MIT License', role: '100% Open Source', tone: 'cyan' },
] as const

export interface LandingProps {
  onOpenWorkspace?: () => void
}

export default function Landing({ onOpenWorkspace }: LandingProps) {
  const [activeTab, setActiveTab] = useState<string>(SHOWCASE_ITEMS[0].id)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const existing = document.querySelector(`link[href="${GOOGLE_FONTS_HREF}"]`)
    if (existing) return
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = GOOGLE_FONTS_HREF
    document.head.appendChild(link)
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const currentShowcase =
    SHOWCASE_ITEMS.find((item) => item.id === activeTab) ?? SHOWCASE_ITEMS[0]
  const currentIndex = SHOWCASE_ITEMS.findIndex((item) => item.id === currentShowcase.id)

  function openDemo() {
    if (onOpenWorkspace) {
      onOpenWorkspace()
    } else {
      window.open(DEMO_VIDEO_URL, '_blank', 'noopener,noreferrer')
    }
  }

  async function copyInstallCommand() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(INSTALL_CMD)
      } else {
        throw new Error('Clipboard API unavailable')
      }
    } catch {
      const el = document.createElement('textarea')
      el.value = INSTALL_CMD
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
    }
    setCopied(true)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false)
      copyTimerRef.current = null
    }, 2200)
  }

  return (
    <div className="neura-landing">
      <header className="nl-header">
        <div className="nl-container nl-nav-inner">
          <a href="#top" className="nl-brand">
            <img src="./mark.svg" alt="NEURA mark" width="32" height="32" />
            <span className="nl-brand-text">
              <span className="nl-wordmark">NEURA</span>
              <span className="nl-tagline">Analyze · Teach once · Automate forever</span>
            </span>
          </a>

          <nav className="nl-nav-links" aria-label="Landing sections">
            <a href="#showcase">Showcase</a>
            <a href="#features">Capabilities</a>
            <a href="#safety">Safety</a>
            <a href="#stack">Stack</a>
          </nav>

          <div className="nl-nav-actions">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="nl-btn nl-btn-ghost"
            >
              <GitHubIcon />
              GitHub
            </a>
            <button type="button" className="nl-btn nl-btn-accent" onClick={openDemo}>
              <Play />
              Watch Demo
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="nl-hero">
          <div className="nl-container">
            <div className="nl-hero-top">
              <div className="nl-pill-badge">
                <NeuralOrbEmblem variant="pill" />
                <span>Open-Source Skydive AI Alternative</span>
              </div>

              <h1 className="nl-hero-title">
                Analyze. Teach once.{' '}
                <span className="nl-hero-gradient">Automate forever.</span>
              </h1>

              <p className="nl-hero-subtitle">
                NEURA is an open-source, screen-aware desktop AI computer operator that sees your
                screen, listens to voice commands, controls macOS &amp; Playwright browsers
                natively, learns workflows from a single demonstration, and syncs via Convex.
              </p>

              <div className="nl-hero-ctas">
                <button type="button" className="nl-btn nl-btn-primary" onClick={openDemo}>
                  <Play />
                  Watch Demo Video
                  <ArrowRight />
                </button>
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="nl-btn nl-btn-secondary"
                >
                  <GitHubIcon />
                  Get Started
                  <ExternalLink />
                </a>
              </div>

              <div className="nl-cli-bar" role="region" aria-label="Quick start command">
                <span className="nl-cli-prompt" aria-hidden="true">
                  <Terminal />$
                </span>
                <code className="nl-cli-code">{INSTALL_CMD}</code>
                <button
                  type="button"
                  className={copied ? 'nl-copy-btn is-copied' : 'nl-copy-btn'}
                  onClick={() => void copyInstallCommand()}
                  aria-label="Copy quick start command"
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="nl-window-frame">
              <div className="nl-window-bar">
                <span className="nl-window-dots" aria-hidden="true">
                  <span className="nl-dot-close" />
                  <span className="nl-dot-min" />
                  <span className="nl-dot-max" />
                </span>
                <span className="nl-window-title">
                  NEURA Desktop - Dashboard &amp; Live Execution Panel
                </span>
                <span className="nl-window-status">Verified Capture</span>
              </div>
              <img
                src="./screenshots/dashboard.png"
                alt="NEURA Desktop Dashboard showing command prompt, operational mode switcher, and staged 4-step execution plan"
                className="nl-hero-screenshot"
                loading="eager"
              />
            </div>
          </div>
        </section>

        {/* Interactive Real App Screenshot Showcase */}
        <section id="showcase" className="nl-section" data-testid="landing-showcase">
          <div className="nl-container">
            <div className="nl-section-head">
              <span className="nl-eyebrow">01 · Interactive App Showcase</span>
              <h2 className="nl-section-title">Real surfaces. Zero mockups.</h2>
              <p className="nl-section-lead">
                Inspect five high-DPI captures directly from the running NEURA desktop application,
                from staged command execution and Teach-Once visual graphs to the floating HUD
                and audited Marketplace imports.
              </p>
            </div>

            <div className="nl-showcase-tabs" role="tablist" aria-label="NEURA app screenshots">
              {SHOWCASE_ITEMS.map((item) => {
                const selected = item.id === currentShowcase.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    id={`tab-${item.id}`}
                    aria-selected={selected}
                    aria-controls={`panel-${item.id}`}
                    className="nl-showcase-tab"
                    onClick={() => setActiveTab(item.id)}
                  >
                    {item.tab}
                  </button>
                )
              })}
            </div>

            <div
              id={`panel-${currentShowcase.id}`}
              role="tabpanel"
              aria-labelledby={`tab-${currentShowcase.id}`}
              className="nl-showcase-stage"
            >
              <div className="nl-window-bar nl-showcase-chrome">
                <span className="nl-window-dots" aria-hidden="true">
                  <span className="nl-dot-close" />
                  <span className="nl-dot-min" />
                  <span className="nl-dot-max" />
                </span>
                <span className="nl-window-title">{currentShowcase.windowLabel}</span>
                <span className="nl-showcase-counter">
                  0{currentIndex + 1} / 0{SHOWCASE_ITEMS.length}
                </span>
              </div>

              <div className="nl-showcase-media">
                <img
                  key={currentShowcase.id}
                  src={currentShowcase.image}
                  alt={currentShowcase.alt}
                  className={
                    currentShowcase.portrait ? 'nl-showcase-img is-portrait' : 'nl-showcase-img'
                  }
                />
              </div>

              <div className="nl-showcase-caption">
                <div className="nl-showcase-caption-copy">
                  <div className="nl-showcase-caption-meta">
                    <span className="nl-showcase-tag">{currentShowcase.tag}</span>
                    <h3 className="nl-showcase-title">{currentShowcase.title}</h3>
                  </div>
                  <p className="nl-showcase-desc">{currentShowcase.caption}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 6 Core Capabilities Grid */}
        <section id="features" className="nl-section">
          <div className="nl-container">
            <div className="nl-section-head">
              <span className="nl-eyebrow">02 · Core Capabilities</span>
              <h2 className="nl-section-title">A complete computer operator loop.</h2>
              <p className="nl-section-lead">
                Six tightly integrated subsystems let NEURA perceive what is on screen, plan safely
                across desktop and browser surfaces, and remember only what you approve.
              </p>
            </div>

            <div className="nl-cap-grid">
              {CAPABILITIES.map((cap) => (
                <article key={cap.title} className="nl-cap-card">
                  <div className="nl-cap-top">
                    <span className="nl-cap-icon" aria-hidden="true">
                      {cap.icon}
                    </span>
                    <span className="nl-cap-index">{cap.index}</span>
                  </div>
                  <h3 className="nl-cap-title">{cap.title}</h3>
                  <div className="nl-cap-subtitle">{cap.subtitle}</div>
                  <p className="nl-cap-body">{cap.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Safety-First Governance Strip */}
        <section id="safety" className="nl-section">
          <div className="nl-container">
            <div className="nl-section-head">
              <span className="nl-eyebrow">03 · Safety-First Governance</span>
              <h2 className="nl-section-title">Human approval at every boundary.</h2>
              <p className="nl-section-lead">
                Desktop automation should never feel like handing over root access. NEURA enforces
                graduated autonomy modes, typed UI primitives, secret filtering, and an instant
                hardware stop.
              </p>
            </div>

            <div className="nl-safety-panel">
              <div className="nl-modes-strip">
                <div className="nl-modes-label">4 Operational Modes</div>
                <div className="nl-modes-grid">
                  {OPERATIONAL_MODES.map((mode) => (
                    <div key={mode.name} className="nl-mode-card">
                      <span className={`nl-mode-badge ${mode.tone}`}>{mode.name}</span>
                      <p>{mode.description}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="nl-invariants-grid">
                <div className="nl-invariant">
                  <span className="nl-invariant-icon" aria-hidden="true">
                    <ShieldCheck />
                  </span>
                  <div>
                    <h3>Zero Arbitrary Shell Execution</h3>
                    <p>
                      Every desktop and browser action flows through typed, permission-checked
                      Playwright and Swift CoreGraphics primitives, never arbitrary shell command
                      execution.
                    </p>
                  </div>
                </div>

                <div className="nl-invariant">
                  <span className="nl-invariant-icon" aria-hidden="true">
                    <Lock />
                  </span>
                  <div>
                    <h3>Secret &amp; Password Blocking</h3>
                    <p>
                      Built-in redaction guards automatically detect and block API keys, passwords,
                      bearer tokens, and payment credentials from entering persistent memory or
                      cloud sync.
                    </p>
                  </div>
                </div>

                <div className="nl-invariant">
                  <span className="nl-invariant-icon" aria-hidden="true">
                    <CloudCog />
                  </span>
                  <div>
                    <h3>Review-Before-Transfer Convex Backup</h3>
                    <p>
                      Workflows and memory stay local-only by default. Opt in to Private Cloud
                      Backup to review every item before syncing to your Convex backend.
                    </p>
                  </div>
                </div>

                <div className="nl-invariant">
                  <span className="nl-invariant-icon is-stop" aria-hidden="true">
                    <OctagonAlert />
                  </span>
                  <div>
                    <h3>Global Emergency Stop</h3>
                    <p>
                      Press <span className="nl-kbd">⌘⇧⎋</span> or double-tap{' '}
                      <span className="nl-kbd">ESC×2</span> from any window, or click the
                      persistent crimson Stop button, to freeze active automation immediately.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Open-Source Tech Stack & CTA */}
        <section id="stack" className="nl-section">
          <div className="nl-container">
            <div className="nl-section-head">
              <span className="nl-eyebrow">04 · Open-Source Stack</span>
              <h2 className="nl-section-title">Built in the open. Verifiable end to end.</h2>
              <p className="nl-section-lead">
                Every layer of NEURA, from the Swift CoreGraphics bridge and Playwright browser
                controller to the Convex realtime sync backend, is inspectable and MIT licensed.
              </p>
            </div>

            <div className="nl-stack-grid" aria-label="Technology stack">
              {STACK_ITEMS.map((item) => (
                <div key={item.name} className="nl-stack-badge">
                  <span
                    className={
                      item.tone === 'indigo' ? 'nl-stack-dot is-indigo' : 'nl-stack-dot is-cyan'
                    }
                    aria-hidden="true"
                  />
                  <strong>{item.name}</strong>
                  <span className="nl-stack-role">· {item.role}</span>
                </div>
              ))}
            </div>

            <div className="nl-cta-banner">
              <div className="nl-cta-lead">
                <div className="nl-cta-orb-wrap" aria-hidden="true">
                  <NeuralOrbEmblem variant="cta" />
                </div>
                <div className="nl-cta-copy">
                  <span className="nl-eyebrow">Full HD Walkthrough</span>
                  <h2>See NEURA automate real macOS apps live.</h2>
                  <p>
                    Watch the full walkthrough video covering Voice commands, Teach Once &amp;
                    Workflow Studio, Gemini Screen Vision, Convex backup, and native Clean Share.
                  </p>
                </div>
              </div>
              <div className="nl-cta-actions">
                <button type="button" className="nl-btn nl-btn-primary" onClick={openDemo}>
                  <Play />
                  Watch Demo Video
                  <ArrowRight />
                </button>
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="nl-btn nl-btn-secondary"
                >
                  <GitHubIcon />
                  Star on GitHub
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="nl-footer">
        <div className="nl-container nl-footer-inner">
          <div className="nl-footer-brand">
            <img src="./mark.svg" alt="" width="24" height="24" />
            <span>NEURA · Open-Source Desktop AI Computer Operator · MIT License</span>
          </div>

          <div className="nl-footer-links">
            <button type="button" className="nl-footer-link" onClick={openDemo}>
              Demo Video
            </button>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a href={BUILDBREAK_URL} target="_blank" rel="noreferrer">
              Build Break
            </a>
          </div>
        </div>
      </footer>
    </div>
  )
}
