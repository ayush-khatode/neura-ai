import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  BookOpen,
  Brain,
  Command,
  CornerDownLeft,
  Crop,
  Eye,
  EyeOff,
  GitBranch,
  Layers,
  LayoutDashboard,
  Mic,
  OctagonAlert,
  Play,
  ScanEye,
  Search,
  Settings,
  Sparkles,
  Store,
  X,
  Zap,
} from 'lucide-react'
import type {
  FrontmostAppInfo,
  SkillDefinition,
  WorkflowDefinition,
} from '../../core/types'

export type CommandPaletteTab =
  | 'dashboard'
  | 'studio'
  | 'screen'
  | 'voice'
  | 'copilot'
  | 'memory'
  | 'activity'
  | 'marketplace'
  | 'settings'

export type CommandPaletteProps = {
  open: boolean
  onClose: () => void
  skills: SkillDefinition[]
  workflows: WorkflowDefinition[]
  frontmostApp?: FrontmostAppInfo | null
  hideFromScreenShare: boolean
  onNavigate: (tab: CommandPaletteTab) => void
  onRunSkill: (skill: SkillDefinition, input?: string) => Promise<void>
  onReplayWorkflow: (wf: WorkflowDefinition) => Promise<void>
  onToggleScreenSharePrivacy: () => Promise<void>
  onToggleOverlay: () => Promise<void>
  onAnalyzeScreen: () => Promise<void>
  onStartSnip?: () => Promise<void>
  onStartShadowMode?: () => Promise<void>
  onEmergencyStop: () => Promise<void>
}

type PaletteSection = 'Quick Actions' | 'Context Skills' | 'Saved Workflows' | 'Navigate'

type PaletteItem = {
  id: string
  section: PaletteSection
  title: string
  subtitle: string
  keywords: string
  badge?: {
    label: string
    tone: 'violet' | 'cyan' | 'emerald' | 'amber' | 'crimson' | 'muted'
  }
  secondaryBadge?: {
    label: string
    tone: 'violet' | 'cyan' | 'emerald' | 'amber' | 'crimson' | 'muted'
  }
  shortcut?: string
  danger?: boolean
  icon: React.ReactNode
  skill?: SkillDefinition
  execute: () => Promise<void> | void
}

const SECTION_ORDER: PaletteSection[] = [
  'Quick Actions',
  'Context Skills',
  'Saved Workflows',
  'Navigate',
]

function isSkillRelevantToApp(
  skill: SkillDefinition,
  frontmostApp?: FrontmostAppInfo | null,
): boolean {
  if (!frontmostApp || !skill.apps || skill.apps.length === 0) return false
  const appName = frontmostApp.appName.trim().toLowerCase()
  const bundleId = (frontmostApp.bundleId ?? '').trim().toLowerCase()
  const windowTitle = (frontmostApp.windowTitle ?? '').trim().toLowerCase()
  if (!appName && !bundleId) return false

  return skill.apps.some((target) => {
    const normalized = target.trim().toLowerCase()
    if (!normalized || normalized === '*' || normalized === 'any' || normalized === 'all') {
      return false
    }
    return (
      (appName.length > 0 && (appName.includes(normalized) || normalized.includes(appName))) ||
      (bundleId.length > 0 && bundleId.includes(normalized)) ||
      (windowTitle.length > 0 && windowTitle.includes(normalized))
    )
  })
}

export function CommandPalette({
  open,
  onClose,
  skills,
  workflows,
  frontmostApp,
  hideFromScreenShare,
  onNavigate,
  onRunSkill,
  onReplayWorkflow,
  onToggleScreenSharePrivacy,
  onToggleOverlay,
  onAnalyzeScreen,
  onStartSnip,
  onStartShadowMode,
  onEmergencyStop,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [pendingSkill, setPendingSkill] = useState<SkillDefinition | null>(null)
  const [skillInput, setSkillInput] = useState('')
  const [inputHint, setInputHint] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const skillInputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  // Reset state whenever modal opens/closes
  useEffect(() => {
    if (open) {
      setQuery('')
      setSelectedIndex(0)
      setPendingSkill(null)
      setSkillInput('')
      setInputHint(null)
      setBusyId(null)
      requestAnimationFrame(() => {
        searchInputRef.current?.focus()
      })
    }
  }, [open])

  // Focus appropriate input when switching between search and inline skill parameter mode
  useEffect(() => {
    if (!open) return
    requestAnimationFrame(() => {
      if (pendingSkill) {
        skillInputRef.current?.focus()
      } else {
        searchInputRef.current?.focus()
      }
    })
  }, [open, pendingSkill])

  // Ensure Escape always closes/steps back even if focus drifted outside the input
  useEffect(() => {
    if (!open) return
    function handleWindowKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      if (pendingSkill) {
        setPendingSkill(null)
        setSkillInput('')
        setInputHint(null)
      } else {
        onClose()
      }
    }
    window.addEventListener('keydown', handleWindowKeyDown)
    return () => window.removeEventListener('keydown', handleWindowKeyDown)
  }, [open, pendingSkill, onClose])

  const allItems = useMemo<PaletteItem[]>(() => {
    const quickActions: PaletteItem[] = [
      {
        id: 'quick-region-snip',
        section: 'Quick Actions',
        title: 'Quick Snip Screen Region',
        subtitle: 'Drag any area on screen for a fast, researched answer',
        keywords: 'snip region crop screenshot vision box capture research ask',
        badge: { label: 'Vision', tone: 'cyan' },
        shortcut: '⌘⇧A',
        icon: <Crop size={15} className="text-cyan" />,
        execute: async () => {
          onClose()
          if (onStartSnip) {
            await onStartSnip()
          } else {
            await onAnalyzeScreen()
          }
        },
      },
      {
        id: 'quick-shadow-mode',
        section: 'Quick Actions',
        title: 'Start Shadow Mode (Watch Me Work)',
        subtitle: 'Observe your steps passively and suggest a reusable workflow when you finish',
        keywords: 'shadow mode watch me work observe steps passively record workflow teach',
        badge: { label: 'Shadow', tone: 'violet' },
        icon: <Eye size={15} className="text-violet" />,
        execute: async () => {
          onClose()
          if (onStartShadowMode) {
            await onStartShadowMode()
          } else {
            onNavigate('studio')
          }
        },
      },
      {
        id: 'quick-meeting-copilot',
        section: 'Quick Actions',
        title: 'Open Live Meeting / Study Copilot',
        subtitle:
          'Rolling transcription, live takeaways, quick answers & Notes/Markdown export with Clean Share',
        keywords:
          'meeting study copilot transcript takeaways action items quick answers notes markdown clean share',
        badge: { label: 'Copilot', tone: 'violet' },
        icon: <BookOpen size={15} className="text-violet" />,
        execute: () => {
          onNavigate('copilot')
          onClose()
        },
      },
      {
        id: 'quick-analyze-screen',
        section: 'Quick Actions',
        title: 'Analyze Current Screen',
        subtitle: 'Capture the active display and inspect visible apps, errors, and next actions',
        keywords: 'vision capture screenshot screen analyze inspect',
        badge: { label: 'Vision', tone: 'cyan' },
        icon: <ScanEye size={15} className="text-cyan" />,
        execute: async () => {
          await onAnalyzeScreen()
          onClose()
        },
      },
      {
        id: 'quick-screen-share-privacy',
        section: 'Quick Actions',
        title: hideFromScreenShare ? 'Show NEURA in Screen Share' : 'Hide NEURA from Screen Share',
        subtitle: hideFromScreenShare
          ? 'Currently hidden from ScreenCaptureKit shares. Click to make visible'
          : 'Shield NEURA windows from macOS ScreenCaptureKit screen shares & recordings',
        keywords: 'privacy stealth hide share screen capture kit zoom meet',
        badge: {
          label: hideFromScreenShare ? 'Hidden' : 'Visible',
          tone: hideFromScreenShare ? 'emerald' : 'muted',
        },
        shortcut: '⌘⇧H',
        icon: hideFromScreenShare ? (
          <Eye size={15} className="text-emerald" />
        ) : (
          <EyeOff size={15} className="text-violet" />
        ),
        execute: async () => {
          await onToggleScreenSharePrivacy()
          onClose()
        },
      },
      {
        id: 'quick-toggle-overlay',
        section: 'Quick Actions',
        title: 'Toggle Floating Companion HUD',
        subtitle: 'Show or hide NEURA’s compact always-on-top desktop overlay',
        keywords: 'hud overlay floating window companion mini',
        badge: { label: 'HUD', tone: 'violet' },
        icon: <Layers size={15} className="text-violet" />,
        execute: async () => {
          await onToggleOverlay()
          onClose()
        },
      },
      {
        id: 'quick-emergency-stop',
        section: 'Quick Actions',
        title: 'Emergency Stop All Automation',
        subtitle: 'Immediately halt active plans, vision loops, and workflow replays',
        keywords: 'kill halt abort stop cancel emergency safety',
        badge: { label: 'Safety', tone: 'crimson' },
        shortcut: '⌘⇧.',
        danger: true,
        icon: <OctagonAlert size={15} className="text-crimson" />,
        execute: async () => {
          await onEmergencyStop()
          onClose()
        },
      },
    ]

    const rankedSkills = [...skills].sort((a, b) => {
      const aMatch = isSkillRelevantToApp(a, frontmostApp) ? 1 : 0
      const bMatch = isSkillRelevantToApp(b, frontmostApp) ? 1 : 0
      return bMatch - aMatch
    })

    const skillItems: PaletteItem[] = rankedSkills.map((skill) => {
      const matchedApp = isSkillRelevantToApp(skill, frontmostApp)
      return {
        id: `skill-${skill.id}`,
        section: 'Context Skills',
        title: skill.name,
        subtitle: skill.tagline,
        keywords: `${skill.category} ${skill.executionMode} ${skill.apps.join(' ')} ${skill.promptTemplate}`,
        badge:
          matchedApp && frontmostApp
            ? { label: `For ${frontmostApp.appName}`, tone: 'emerald' }
            : { label: skill.category, tone: 'violet' },
        secondaryBadge: skill.needsInput
          ? { label: 'Needs Input', tone: 'amber' }
          : { label: skill.executionMode, tone: 'muted' },
        icon: <Sparkles size={15} className={matchedApp ? 'text-emerald' : 'text-violet'} />,
        skill,
        execute: async () => {
          if (skill.needsInput) {
            setPendingSkill(skill)
            setSkillInput('')
            setInputHint(null)
            return
          }
          await onRunSkill(skill)
          onClose()
        },
      }
    })

    const workflowItems: PaletteItem[] = workflows.map((wf) => ({
      id: `workflow-${wf.id}`,
      section: 'Saved Workflows',
      title: wf.name,
      subtitle: wf.description || `Replay ${wf.steps.length}-step ${wf.surface} workflow`,
      keywords: `workflow replay ${wf.category} ${wf.surface} ${wf.author}`,
      badge: { label: `${wf.steps.length} steps`, tone: 'cyan' },
      secondaryBadge: { label: wf.surface, tone: 'muted' },
      icon: <Play size={15} className="text-cyan" />,
      execute: async () => {
        await onReplayWorkflow(wf)
        onClose()
      },
    }))

    const navTargets: Array<{
      tab: CommandPaletteTab
      title: string
      subtitle: string
      keywords: string
      icon: React.ReactNode
    }> = [
      {
        tab: 'dashboard',
        title: 'Command Center',
        subtitle: 'Home workspace, AI orb, and live multi-agent execution',
        keywords: 'home dashboard main orb command',
        icon: <LayoutDashboard size={15} className="text-violet" />,
      },
      {
        tab: 'studio',
        title: 'Workflow Studio',
        subtitle: 'Record, edit, schedule, and replay automations',
        keywords: 'studio workflows teach record schedule nodes',
        icon: <GitBranch size={15} className="text-violet" />,
      },
      {
        tab: 'screen',
        title: 'Screen Vision',
        subtitle: 'Live display capture, element detection, and visual Q&A',
        keywords: 'screen vision monitor display ocr elements',
        icon: <ScanEye size={15} className="text-cyan" />,
      },
      {
        tab: 'voice',
        title: 'Voice Assistant',
        subtitle: 'Hands-free speech streaming and spoken task dispatch',
        keywords: 'voice audio microphone speech assemblyai',
        icon: <Mic size={15} className="text-cyan" />,
      },
      {
        tab: 'copilot',
        title: 'Meeting Copilot',
        subtitle: 'Rolling transcript, live takeaways, action items & quick answers',
        keywords: 'copilot meeting study lecture transcript notes clean share',
        icon: <BookOpen size={15} className="text-violet" />,
      },
      {
        tab: 'memory',
        title: 'Persistent Memory',
        subtitle: 'Approved preferences, local-only privacy, and Convex backup',
        keywords: 'memory preferences privacy retention convex sync',
        icon: <Brain size={15} className="text-violet" />,
      },
      {
        tab: 'activity',
        title: 'Activity & System Health',
        subtitle: 'Persistent audit trail, circuit breakers, and subsystem health',
        keywords: 'activity audit logs health circuit breaker diagnostics',
        icon: <Activity size={15} className="text-emerald" />,
      },
      {
        tab: 'marketplace',
        title: 'Workflow Marketplace',
        subtitle: 'Browse and import curated community automation templates',
        keywords: 'marketplace templates store community import',
        icon: <Store size={15} className="text-violet" />,
      },
      {
        tab: 'settings',
        title: 'Settings & Connectors',
        subtitle: 'Providers, permissions, shortcuts, and external integrations',
        keywords: 'settings config keys connectors permissions shortcuts',
        icon: <Settings size={15} className="text-muted" />,
      },
    ]

    const navItems: PaletteItem[] = navTargets.map((target) => ({
      id: `nav-${target.tab}`,
      section: 'Navigate',
      title: `Go to ${target.title}`,
      subtitle: target.subtitle,
      keywords: `navigate tab view ${target.tab} ${target.keywords}`,
      badge: { label: 'View', tone: 'muted' },
      icon: target.icon,
      execute: () => {
        onNavigate(target.tab)
        onClose()
      },
    }))

    return [...quickActions, ...skillItems, ...workflowItems, ...navItems]
  }, [
    skills,
    workflows,
    frontmostApp,
    hideFromScreenShare,
    onStartSnip,
    onStartShadowMode,
    onAnalyzeScreen,
    onToggleScreenSharePrivacy,
    onToggleOverlay,
    onEmergencyStop,
    onRunSkill,
    onReplayWorkflow,
    onNavigate,
    onClose,
  ])

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allItems
    const terms = q.split(/\s+/).filter(Boolean)
    return allItems.filter((item) => {
      const haystack = `${item.title} ${item.subtitle} ${item.section} ${item.keywords}`.toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
  }, [allItems, query])

  const groupedSections = useMemo(() => {
    const groups: Array<{ section: PaletteSection; items: Array<{ item: PaletteItem; flatIndex: number }> }> = []
    let cursor = 0
    for (const section of SECTION_ORDER) {
      const matching = filteredItems.filter((item) => item.section === section)
      if (matching.length === 0) continue
      const indexed = matching.map((item) => {
        const entry = { item, flatIndex: cursor }
        cursor += 1
        return entry
      })
      groups.push({ section, items: indexed })
    }
    return groups
  }, [filteredItems])

  // Ordered flat list matching visual section order
  const orderedItems = useMemo(
    () => groupedSections.flatMap((group) => group.items.map((entry) => entry.item)),
    [groupedSections],
  )

  useEffect(() => {
    setSelectedIndex(0)
  }, [query, open])

  useEffect(() => {
    if (selectedIndex >= orderedItems.length && orderedItems.length > 0) {
      setSelectedIndex(orderedItems.length - 1)
    }
  }, [orderedItems.length, selectedIndex])

  useEffect(() => {
    const el = itemRefs.current[selectedIndex]
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIndex])

  async function runItem(item: PaletteItem) {
    if (busyId) return
    setBusyId(item.id)
    try {
      await item.execute()
    } finally {
      setBusyId(null)
    }
  }

  async function submitPendingSkill() {
    if (!pendingSkill || busyId) return
    const trimmed = skillInput.trim()
    if (!trimmed) {
      setInputHint('Enter a short parameter value to run this skill.')
      return
    }
    setBusyId(`skill-submit-${pendingSkill.id}`)
    try {
      await onRunSkill(pendingSkill, trimmed)
      setPendingSkill(null)
      setSkillInput('')
      setInputHint(null)
      onClose()
    } finally {
      setBusyId(null)
    }
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (orderedItems.length === 0) return
      setSelectedIndex((prev) => (prev + 1) % orderedItems.length)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (orderedItems.length === 0) return
      setSelectedIndex((prev) => (prev - 1 + orderedItems.length) % orderedItems.length)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const current = orderedItems[selectedIndex]
      if (current) {
        void runItem(current)
      }
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  function handleSkillInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      void submitPendingSkill()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setPendingSkill(null)
      setSkillInput('')
      setInputHint(null)
    }
  }

  if (!open) return null

  return (
    <div
      className="modal-backdrop"
      data-testid="command-palette"
      role="dialog"
      aria-modal="true"
      aria-label="NEURA Command Palette"
      onClick={onClose}
      style={{
        alignItems: 'flex-start',
        paddingTop: '10vh',
      }}
    >
      <div
        className="glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(660px, 100%)',
          maxHeight: '76vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: 'var(--radius-xl)',
          boxShadow: 'var(--shadow-popover)',
          border: '1px solid var(--border-default)',
          background: 'var(--bg-glass-strong)',
        }}
      >
        {/* Top Search / Skill Parameter Bar */}
        {pendingSkill ? (
          <div
            className="stack-sm"
            style={{
              padding: '16px 18px',
              borderBottom: '1px solid var(--border-subtle)',
              background: 'linear-gradient(180deg, rgba(79, 70, 229, 0.045) 0%, #ffffff 100%)',
            }}
          >
            <div className="row-between gap-sm wrap">
              <div className="row gap-xs">
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => {
                    setPendingSkill(null)
                    setSkillInput('')
                    setInputHint(null)
                  }}
                >
                  <ArrowLeft size={13} /> Back
                </button>
                <Sparkles size={15} className="text-violet" />
                <strong>{pendingSkill.name}</strong>
                <span className="pill pill-violet">{pendingSkill.category}</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={onClose}
                aria-label="Close command palette"
              >
                <X size={14} />
              </button>
            </div>

            <p className="muted-small">{pendingSkill.tagline}</p>

            <div className="row gap-sm">
              <input
                ref={skillInputRef}
                type="text"
                className="text-input flex-1"
                data-testid="command-palette-skill-input"
                value={skillInput}
                onChange={(e) => {
                  setSkillInput(e.target.value)
                  if (inputHint) setInputHint(null)
                }}
                onKeyDown={handleSkillInputKeyDown}
                placeholder={
                  pendingSkill.inputPlaceholder || 'Enter input (e.g., "convex" or "25 * 8")…'
                }
                disabled={busyId !== null}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                data-testid="command-palette-skill-run-btn"
                disabled={busyId !== null}
                onClick={() => void submitPendingSkill()}
              >
                <Zap size={13} />
                {busyId ? 'Running…' : 'Run Skill'}
              </button>
            </div>

            {inputHint && (
              <div className="muted-small text-amber" role="alert">
                {inputHint}
              </div>
            )}
          </div>
        ) : (
          <div
            className="row gap-sm"
            style={{
              padding: '13px 16px',
              borderBottom: '1px solid var(--border-subtle)',
              background: '#ffffff',
            }}
          >
            <Search size={17} className="text-muted" style={{ flexShrink: 0 }} />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="command-palette-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Run a skill, replay a workflow, toggle privacy, or jump anywhere…"
              style={{
                flex: 1,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                fontSize: '14.5px',
                color: 'var(--text-primary)',
                padding: '4px 0',
                minWidth: 0,
              }}
            />
            {query && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setQuery('')
                  searchInputRef.current?.focus()
                }}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
            <span
              className="pill pill-muted mono-small"
              style={{ fontSize: '10.5px', padding: '2px 7px' }}
            >
              ESC
            </span>
          </div>
        )}

        {/* Active Frontmost App Context Banner */}
        {!pendingSkill && frontmostApp && (
          <div
            className="row-between gap-sm wrap"
            style={{
              padding: '8px 16px',
              background: 'var(--bg-subtle)',
              borderBottom: '1px solid var(--border-subtle)',
            }}
          >
            <div className="row gap-xs" style={{ minWidth: 0 }}>
              <span className="section-mini-title">Active App</span>
              <span className="pill pill-emerald">{frontmostApp.appName}</span>
              {frontmostApp.windowTitle && (
                <span
                  className="muted-small"
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    maxWidth: '300px',
                  }}
                >
                  {frontmostApp.windowTitle}
                </span>
              )}
            </div>
            <span className="muted-small">Context skills prioritized</span>
          </div>
        )}

        {/* Grouped Command List */}
        {!pendingSkill && (
          <div
            role="listbox"
            aria-label="Command results"
            style={{
              overflowY: 'auto',
              padding: '10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              maxHeight: '52vh',
            }}
          >
            {groupedSections.length === 0 ? (
              <div className="empty-state" style={{ padding: '32px 20px' }}>
                <Command size={22} className="text-muted" />
                <strong>No matching commands</strong>
                <p className="muted-small">
                  Try searching for a skill, workflow, screen action, or workspace view.
                </p>
              </div>
            ) : (
              groupedSections.map((group) => (
                <div key={group.section} className="stack-xs">
                  <div
                    className="row-between"
                    style={{ padding: '2px 10px' }}
                  >
                    <span className="section-mini-title">{group.section}</span>
                    <span className="mono-small text-muted">{group.items.length}</span>
                  </div>

                  <div className="stack-xs" style={{ gap: '3px' }}>
                    {group.items.map(({ item, flatIndex }) => {
                      const isSelected = flatIndex === selectedIndex
                      const isBusy = busyId === item.id
                      return (
                        <button
                          key={item.id}
                          ref={(node) => {
                            itemRefs.current[flatIndex] = node
                          }}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          data-testid={`command-item-${item.id}`}
                          disabled={busyId !== null}
                          onMouseEnter={() => setSelectedIndex(flatIndex)}
                          onClick={() => void runItem(item)}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '12px',
                            padding: '9px 12px',
                            borderRadius: 'var(--radius-sm)',
                            border: isSelected
                              ? item.danger
                                ? '1px solid rgba(220, 38, 38, 0.28)'
                                : '1px solid rgba(79, 70, 229, 0.26)'
                              : '1px solid transparent',
                            background: isSelected
                              ? item.danger
                                ? 'rgba(220, 38, 38, 0.06)'
                                : 'rgba(79, 70, 229, 0.075)'
                              : 'transparent',
                            color: 'var(--text-primary)',
                            textAlign: 'left',
                            cursor: busyId ? 'wait' : 'pointer',
                            transition: 'background-color 110ms ease, border-color 110ms ease',
                          }}
                        >
                          <div className="row gap-sm" style={{ minWidth: 0, flex: 1 }}>
                            <span
                              style={{
                                width: '30px',
                                height: '30px',
                                borderRadius: '9px',
                                background: isSelected ? '#ffffff' : 'var(--bg-subtle)',
                                border: '1px solid var(--border-subtle)',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              {item.icon}
                            </span>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                style={{
                                  fontSize: '13.5px',
                                  fontWeight: 600,
                                  color: item.danger ? '#b91c1c' : 'var(--text-primary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {isBusy ? `${item.title}…` : item.title}
                              </div>
                              <div
                                className="muted-small"
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {item.subtitle}
                              </div>
                            </div>
                          </div>

                          <div className="row gap-xs" style={{ flexShrink: 0 }}>
                            {item.badge && (
                              <span className={`pill pill-${item.badge.tone}`}>
                                {item.badge.label}
                              </span>
                            )}
                            {item.secondaryBadge && (
                              <span className={`pill pill-${item.secondaryBadge.tone}`}>
                                {item.secondaryBadge.label}
                              </span>
                            )}
                            {item.shortcut && (
                              <span className="pill pill-muted mono-small">
                                {item.shortcut}
                              </span>
                            )}
                            {isSelected && (
                              <CornerDownLeft size={13} className="text-violet" />
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Footer Hints */}
        <div
          className="row-between gap-sm wrap"
          style={{
            padding: '9px 16px',
            borderTop: '1px solid var(--border-subtle)',
            background: 'var(--bg-subtle)',
          }}
        >
          <div className="row gap-sm wrap">
            <span className="muted-small row gap-xs">
              <span className="pill pill-muted mono-small" style={{ padding: '1px 6px' }}>
                ↑↓
              </span>
              Navigate
            </span>
            <span className="muted-small row gap-xs">
              <span className="pill pill-muted mono-small" style={{ padding: '1px 6px' }}>
                ↵
              </span>
              {pendingSkill ? 'Run skill' : 'Select'}
            </span>
            <span className="muted-small row gap-xs">
              <span className="pill pill-muted mono-small" style={{ padding: '1px 6px' }}>
                Esc
              </span>
              {pendingSkill ? 'Back' : 'Close'}
            </span>
          </div>

          <span className="mono-small text-muted">
            {pendingSkill
              ? `Mode: ${pendingSkill.executionMode}`
              : `${orderedItems.length} command${orderedItems.length === 1 ? '' : 's'}`}
          </span>
        </div>
      </div>
    </div>
  )
}
