import { describe, expect, it } from 'vitest'
import { shadowRequestSchema, shadowRequestSchemas } from './ipc.js'
import {
  SHADOW_IDLE_PROMPT_MS,
  ShadowSessionManager,
  buildShadowSuggestion,
  coalesceObservedEvents,
  compileShadowTimelineToWorkflow,
  isSensitiveShadowEvent,
  shouldPromptShadowSuggestion,
} from './shadowMode.js'
import type { RecordedEvent, ShadowSessionState, ShadowTimelineStep } from './types.js'
import { workflowDefinitionSchema } from './workflowEngine.js'

function makeEvent(overrides: Partial<RecordedEvent> = {}): RecordedEvent {
  return {
    id: overrides.id ?? 'evt-1',
    timestamp: overrides.timestamp ?? 1_700_000_000_000,
    surface: overrides.surface ?? 'browser',
    kind: overrides.kind ?? 'click',
    ...overrides,
  }
}

describe('shadowMode', () => {
  it('collapses consecutive typing events on the same field into one step with the latest value', () => {
    const events: RecordedEvent[] = [
      makeEvent({
        id: 'e1',
        timestamp: 1000,
        kind: 'type',
        selector: '#search',
        targetLabel: 'Search',
        value: 'w',
      }),
      makeEvent({
        id: 'e2',
        timestamp: 1100,
        kind: 'type',
        selector: '#search',
        targetLabel: 'Search',
        value: 'wire',
      }),
      makeEvent({
        id: 'e3',
        timestamp: 1200,
        kind: 'type',
        selector: '#search',
        targetLabel: 'Search',
        value: 'wireless',
      }),
      makeEvent({
        id: 'e4',
        timestamp: 1300,
        kind: 'type',
        selector: '#max-price',
        targetLabel: 'Max price',
        value: '120',
      }),
    ]

    const timeline = coalesceObservedEvents(events)
    expect(timeline).toHaveLength(2)
    expect(timeline[0].value).toBe('wireless')
    expect(timeline[0].eventId).toBe('e3')
    expect(timeline[0].label).toBe('Type "wireless" in Search')
    expect(timeline[0].variableHint).toBe('searchQuery')
    expect(timeline[1].value).toBe('120')
    expect(timeline[1].variableHint).toBe('maxPrice')
  })

  it('collapses consecutive duplicate navigate, open_app, and browser_tab events', () => {
    const events: RecordedEvent[] = [
      makeEvent({
        id: 'n1',
        timestamp: 1000,
        kind: 'navigate',
        url: 'https://switchboard.local/',
      }),
      makeEvent({
        id: 'n2',
        timestamp: 1050,
        kind: 'navigate',
        url: 'https://switchboard.local',
      }),
      makeEvent({
        id: 'a1',
        timestamp: 1100,
        surface: 'mac',
        kind: 'open_app',
        appName: 'Brave Browser',
      }),
      makeEvent({
        id: 'a2',
        timestamp: 1150,
        surface: 'mac',
        kind: 'open_app',
        appName: 'brave browser',
      }),
      makeEvent({
        id: 't1',
        timestamp: 1200,
        surface: 'mac',
        kind: 'browser_tab',
        appName: 'Brave Browser',
        value: 'GitHub',
      }),
      makeEvent({
        id: 't2',
        timestamp: 1250,
        surface: 'mac',
        kind: 'browser_tab',
        appName: 'Brave Browser',
        value: 'github',
      }),
    ]

    const timeline = coalesceObservedEvents(events)
    expect(timeline).toHaveLength(3)
    expect(timeline[0].label).toBe('Navigate to switchboard.local')
    expect(timeline[0].eventId).toBe('n2')
    expect(timeline[1].label).toBe('Open brave browser')
    expect(timeline[1].eventId).toBe('a2')
    expect(timeline[2].actionKind).toBe('browser_tab')
    expect(timeline[2].eventId).toBe('t2')
  })

  it('formats clear human-readable labels for clicks, apps, searches, and navigation', () => {
    const timeline = coalesceObservedEvents([
      makeEvent({
        id: 'c1',
        kind: 'click',
        targetLabel: 'Compare top three',
      }),
      makeEvent({
        id: 'o1',
        surface: 'mac',
        kind: 'open_app',
        appName: 'Brave Browser',
      }),
      makeEvent({
        id: 's1',
        surface: 'mac',
        kind: 'browser_search',
        appName: 'Brave Browser',
        site: 'github',
        value: 'convex',
      }),
      makeEvent({
        id: 'nav1',
        kind: 'navigate',
        url: 'https://switchboard.local/catalog',
      }),
    ])

    expect(timeline.map((s) => s.label)).toEqual([
      'Click Compare top three',
      'Open Brave Browser',
      'Search GitHub for "convex"',
      'Navigate to switchboard.local',
    ])
  })

  it('blocks sensitive targets such as passwords, OTP, CVV, credit cards, and API keys', () => {
    const sensitiveEvents: RecordedEvent[] = [
      makeEvent({ id: 'p1', kind: 'type', targetLabel: 'Password', value: 'hunter2' }),
      makeEvent({ id: 'p2', kind: 'type', selector: 'input[type="password"]', value: 'abc123' }),
      makeEvent({ id: 'p3', kind: 'type', targetLabel: 'Enter OTP code', value: '482910' }),
      makeEvent({ id: 'p4', kind: 'type', targetLabel: 'CVV', value: '914' }),
      makeEvent({ id: 'p5', kind: 'type', targetLabel: 'Credit card number', value: '4242' }),
      makeEvent({ id: 'p6', kind: 'type', targetLabel: 'OpenAI API key', value: 'demo' }),
    ]

    for (const evt of sensitiveEvents) {
      expect(isSensitiveShadowEvent(evt)).toBe(true)
    }

    expect(coalesceObservedEvents(sensitiveEvents)).toEqual([])
  })

  it('blocks sensitive URLs and values matching containsSensitiveData', () => {
    const blocked: RecordedEvent[] = [
      makeEvent({ id: 'u1', kind: 'navigate', url: 'https://app.example.com/login' }),
      makeEvent({ id: 'u2', kind: 'navigate', url: 'https://accounts.example.com/signin' }),
      makeEvent({ id: 'u3', kind: 'navigate', url: 'https://auth.example.com/oauth/authorize' }),
      makeEvent({ id: 'u4', kind: 'navigate', url: 'https://online.mybank.com/dashboard' }),
      makeEvent({ id: 'u5', kind: 'click', targetLabel: 'Continue', url: 'https://shop.example.com/checkout' }),
      makeEvent({ id: 'u6', kind: 'navigate', url: 'https://app.example.com/reset-password' }),
      makeEvent({
        id: 'v1',
        kind: 'type',
        targetLabel: 'Notes',
        value: 'AIzaSyD-1234567890abcdefghijklmnop',
      }),
      makeEvent({
        id: 'v2',
        kind: 'type',
        targetLabel: 'Notes',
        value: 'sk-live-1234567890abcdefghijklmnop',
      }),
    ]

    for (const evt of blocked) {
      expect(isSensitiveShadowEvent(evt)).toBe(true)
    }

    const safe = makeEvent({
      id: 'ok1',
      kind: 'click',
      targetLabel: 'Compare top three',
      url: 'https://switchboard.local/keyboards',
    })
    expect(isSensitiveShadowEvent(safe)).toBe(false)
    expect(coalesceObservedEvents([...blocked, safe])).toHaveLength(1)
  })

  it('auto-flags requiresApproval for high-impact action targets only', () => {
    const timeline = coalesceObservedEvents([
      makeEvent({ id: '1', kind: 'type', targetLabel: 'Search', value: 'mechanical' }),
      makeEvent({ id: '2', kind: 'click', targetLabel: 'Compare top three' }),
      makeEvent({ id: '3', kind: 'click', targetLabel: 'Submit order' }),
      makeEvent({ id: '4', kind: 'click', targetLabel: 'Delete workspace' }),
      makeEvent({ id: '5', kind: 'click', targetLabel: 'Publish release' }),
      makeEvent({ id: '6', kind: 'click', targetLabel: 'Send invoice' }),
      makeEvent({ id: '7', kind: 'click', targetLabel: 'Transfer funds' }),
      makeEvent({ id: '8', kind: 'click', targetLabel: 'Checkout cart' }),
    ])

    expect(timeline[0].requiresApproval).toBe(false)
    expect(timeline[1].requiresApproval).toBe(false)
    expect(timeline.slice(2).every((step) => step.requiresApproval)).toBe(true)
  })

  it('infers variable hints for search, filter, price, query, and numeric limits', () => {
    const timeline = coalesceObservedEvents([
      makeEvent({ id: '1', kind: 'browser_search', site: 'github', value: 'convex' }),
      makeEvent({ id: '2', kind: 'type', targetLabel: 'Max price', value: '150' }),
      makeEvent({ id: '3', kind: 'type', targetLabel: 'Filter tag', value: 'wireless' }),
      makeEvent({ id: '4', kind: 'type', targetLabel: 'Query input', value: 'keyboards' }),
      makeEvent({ id: '5', kind: 'type', targetLabel: 'Results', value: '25' }),
    ])

    expect(timeline.map((s) => s.variableHint)).toEqual([
      'searchQuery',
      'maxPrice',
      'filter',
      'query',
      'limit',
    ])
  })

  it('builds a smart suggestion name, proactive prompt message, and detected variables', () => {
    const timeline = coalesceObservedEvents([
      makeEvent({ id: '1', surface: 'mac', kind: 'open_app', appName: 'Brave Browser', timestamp: 1000 }),
      makeEvent({
        id: '2',
        surface: 'mac',
        kind: 'browser_search',
        appName: 'Brave Browser',
        site: 'github',
        value: 'convex',
        timestamp: 2000,
      }),
    ])

    const state: ShadowSessionState = {
      sessionId: 'shadow-test-1',
      status: 'observing',
      startedAt: 900,
      lastActivityAt: 2000,
      surface: 'mac',
      targetLabel: 'Brave Browser',
      rawEventCount: 2,
      timeline,
      suggestion: null,
    }

    const suggestion = buildShadowSuggestion(state, 15_000)
    expect(suggestion).not.toBeNull()
    expect(suggestion?.suggestedName).toBe('GitHub Search in Brave')
    expect(suggestion?.promptMessage).toBe(
      'I noticed you performed 2 steps. Would you like me to save them as a workflow?',
    )
    expect(suggestion?.stepCount).toBe(2)
    expect(suggestion?.detectedVariables).toEqual([
      {
        key: 'searchQuery',
        label: 'GitHub search query',
        sampleValue: 'convex',
      },
    ])
    expect(suggestion?.generatedAt).toBe(15_000)
  })

  it('returns null suggestion for an empty timeline and uses singular copy for 1 step', () => {
    const emptyState: ShadowSessionState = {
      sessionId: 'shadow-empty',
      status: 'observing',
      startedAt: 1000,
      lastActivityAt: null,
      surface: 'browser',
      targetLabel: null,
      rawEventCount: 0,
      timeline: [],
      suggestion: null,
    }
    expect(buildShadowSuggestion(emptyState)).toBeNull()

    const singleStepTimeline = coalesceObservedEvents([
      makeEvent({
        id: 's1',
        kind: 'click',
        targetLabel: 'Refresh dashboard',
      }),
    ])
    const singleState: ShadowSessionState = {
      ...emptyState,
      lastActivityAt: 1500,
      rawEventCount: 1,
      timeline: singleStepTimeline,
    }
    const suggestion = buildShadowSuggestion(singleState)
    expect(suggestion?.promptMessage).toBe(
      'I noticed you performed 1 step. Would you like me to save them as a workflow?',
    )
    expect(suggestion?.suggestedName).toBe('Browser Automation Workflow')
  })

  it('names URL-based research flows intelligently', () => {
    const timeline = coalesceObservedEvents([
      makeEvent({
        id: '1',
        kind: 'navigate',
        url: 'https://switchboard.local/keyboards',
      }),
      makeEvent({
        id: '2',
        kind: 'type',
        targetLabel: 'Search',
        value: 'wireless',
        url: 'https://switchboard.local/keyboards',
      }),
      makeEvent({
        id: '3',
        kind: 'click',
        targetLabel: 'Compare top three',
        url: 'https://switchboard.local/keyboards',
      }),
    ])

    const state: ShadowSessionState = {
      sessionId: 'shadow-url-1',
      status: 'observing',
      startedAt: 1000,
      lastActivityAt: 3000,
      surface: 'browser',
      targetLabel: null,
      targetUrl: 'https://switchboard.local/keyboards',
      rawEventCount: 3,
      timeline,
      suggestion: null,
    }

    const suggestion = buildShadowSuggestion(state)
    expect(suggestion?.suggestedName).toBe('Switchboard Research Flow')
    expect(suggestion?.promptMessage).toBe(
      'I noticed you performed 3 steps. Would you like me to save them as a workflow?',
    )
  })

  it('evaluates idle prompt eligibility via shouldPromptShadowSuggestion', () => {
    const timeline = coalesceObservedEvents([
      makeEvent({ id: '1', kind: 'type', targetLabel: 'Search', value: 'wireless', timestamp: 10_000 }),
      makeEvent({ id: '2', kind: 'click', targetLabel: 'Compare top three', timestamp: 11_000 }),
    ])

    const baseState: ShadowSessionState = {
      sessionId: 'shadow-idle-1',
      status: 'observing',
      startedAt: 9_000,
      lastActivityAt: 11_000,
      surface: 'browser',
      targetLabel: 'Switchboard',
      rawEventCount: 2,
      timeline,
      suggestion: null,
    }

    expect(shouldPromptShadowSuggestion(baseState, 11_000 + SHADOW_IDLE_PROMPT_MS - 1)).toBe(false)
    expect(shouldPromptShadowSuggestion(baseState, 11_000 + SHADOW_IDLE_PROMPT_MS)).toBe(true)
    expect(
      shouldPromptShadowSuggestion({ ...baseState, status: 'paused' }, 11_000 + SHADOW_IDLE_PROMPT_MS),
    ).toBe(false)
    expect(
      shouldPromptShadowSuggestion(
        { ...baseState, timeline: [timeline[0]] },
        11_000 + SHADOW_IDLE_PROMPT_MS,
      ),
    ).toBe(false)
    expect(
      shouldPromptShadowSuggestion(
        { ...baseState, lastActivityAt: null },
        11_000 + SHADOW_IDLE_PROMPT_MS,
      ),
    ).toBe(false)
  })

  it('manages session lifecycle in ShadowSessionManager including pause, resume, finish, and discard', () => {
    let clock = 5_000
    const manager = new ShadowSessionManager({ now: () => clock })

    expect(manager.getState().status).toBe('idle')

    const started = manager.start({ surface: 'browser', targetLabel: 'Switchboard' })
    expect(started.status).toBe('observing')
    expect(started.sessionId).toMatch(/^shadow-/)

    clock = 6_000
    manager.observeEvent(
      makeEvent({ id: 'e1', timestamp: 6_000, kind: 'type', targetLabel: 'Search', value: 'wireless' }),
    )
    // Sensitive events must be ignored completely
    manager.observeEvent(
      makeEvent({ id: 'e-secret', timestamp: 6_500, kind: 'type', targetLabel: 'Password', value: 'topsecret' }),
    )
    expect(manager.getState().rawEventCount).toBe(1)

    // Pausing prevents further recording
    const paused = manager.pause()
    expect(paused.status).toBe('paused')
    manager.observeEvent(
      makeEvent({ id: 'e-ignored', timestamp: 7_000, kind: 'click', targetLabel: 'Should ignore' }),
    )
    expect(manager.getState().timeline).toHaveLength(1)

    // Resuming allows recording again
    clock = 8_000
    expect(manager.resume().status).toBe('observing')
    manager.observeEvent(
      makeEvent({ id: 'e2', timestamp: 8_500, kind: 'click', targetLabel: 'Compare top three' }),
    )
    expect(manager.getState().timeline).toHaveLength(2)

    // Finish transitions to ready_to_review with suggestion
    clock = 9_000
    const finished = manager.finish()
    expect(finished.status).toBe('ready_to_review')
    expect(finished.suggestion).not.toBeNull()
    expect(finished.suggestion?.promptMessage).toBe(
      'I noticed you performed 2 steps. Would you like me to save them as a workflow?',
    )

    // Discard resets back to idle
    const discarded = manager.discard()
    expect(discarded.status).toBe('idle')
    expect(discarded.timeline).toEqual([])
    expect(discarded.suggestion).toBeNull()
    expect(discarded.rawEventCount).toBe(0)
  })

  it('auto-transitions to ready_to_review when checkIdle exceeds threshold', () => {
    const manager = new ShadowSessionManager({ now: () => 1_000 })
    manager.start({ surface: 'mac', targetLabel: 'Brave Browser' })

    manager.observeEvent(
      makeEvent({ id: 'm1', surface: 'mac', timestamp: 2_000, kind: 'open_app', appName: 'Brave Browser' }),
    )
    manager.observeEvent(
      makeEvent({
        id: 'm2',
        surface: 'mac',
        timestamp: 3_000,
        kind: 'browser_search',
        appName: 'Brave Browser',
        site: 'github',
        value: 'convex',
      }),
    )

    const beforeThreshold = manager.checkIdle(3_000 + SHADOW_IDLE_PROMPT_MS - 500)
    expect(beforeThreshold.status).toBe('observing')
    expect(beforeThreshold.suggestion).toBeNull()

    const afterThreshold = manager.checkIdle(3_000 + SHADOW_IDLE_PROMPT_MS)
    expect(afterThreshold.status).toBe('ready_to_review')
    expect(afterThreshold.suggestion?.suggestedName).toBe('GitHub Search in Brave')
  })

  it('compiles an edited timeline respecting exclusion, reordering, renaming, and approval toggles', () => {
    const rawTimeline = coalesceObservedEvents([
      makeEvent({
        id: 'step-a',
        timestamp: 1000,
        kind: 'type',
        targetLabel: 'Search',
        selector: '#search',
        value: 'wireless',
        url: 'https://switchboard.local/keyboards',
      }),
      makeEvent({
        id: 'step-b',
        timestamp: 2000,
        kind: 'click',
        targetLabel: 'Noise banner close',
        selector: '.close-banner',
      }),
      makeEvent({
        id: 'step-c',
        timestamp: 3000,
        kind: 'click',
        targetLabel: 'Submit order',
        selector: '#submit-order',
      }),
      makeEvent({
        id: 'step-d',
        timestamp: 4000,
        kind: 'click',
        targetLabel: 'Export summary',
        selector: '#export-btn',
      }),
    ])

    // Exclude step-b, reorder step-d before step-c, rename labels, toggle approvals
    const editedTimeline: ShadowTimelineStep[] = [
      {
        ...rawTimeline[0],
        order: 0,
        label: 'Enter keyboard keyword',
        requiresApproval: false,
      },
      {
        ...rawTimeline[1],
        order: 1,
        included: false,
      },
      {
        ...rawTimeline[2],
        order: 3,
        label: 'Finalize order submission',
        requiresApproval: false, // user disabled approval gate
      },
      {
        ...rawTimeline[3],
        order: 2,
        label: 'Export filtered report',
        requiresApproval: true, // user enabled approval gate
      },
    ]

    const workflow = compileShadowTimelineToWorkflow({
      name: 'Keyboard Research & Export',
      description: 'Reusable research flow from Shadow Mode.',
      timeline: editedTimeline,
      surface: 'browser',
      targetUrl: 'https://switchboard.local/keyboards',
    })

    // Must pass full workflowDefinitionSchema validation
    expect(() => workflowDefinitionSchema.parse(workflow)).not.toThrow()
    expect(workflow.permissions.length).toBeGreaterThan(0)
    expect(workflow.permissions).toContain(
      'Pause for human approval before high-impact actions',
    )

    const actionSteps = workflow.steps.filter((s) => s.kind === 'action')
    expect(actionSteps).toHaveLength(3)
    expect(actionSteps.map((s) => s.title)).toEqual([
      'Enter keyboard keyword',
      'Export filtered report',
      'Finalize order submission',
    ])
    expect(actionSteps.map((s) => s.requiresApproval)).toEqual([false, true, false])

    const approvalSteps = workflow.steps.filter((s) => s.kind === 'approval')
    expect(approvalSteps).toHaveLength(1)
    expect(approvalSteps[0].title).toBe('Approve: Export filtered report')

    // All steps have strictly increasing finite x positions
    for (let i = 1; i < workflow.steps.length; i++) {
      expect(workflow.steps[i].position.x).toBeGreaterThan(workflow.steps[i - 1].position.x)
    }
  })

  it('throws a clear error when compiling a timeline with zero included steps or sensitive data', () => {
    const step = coalesceObservedEvents([
      makeEvent({ id: '1', kind: 'click', targetLabel: 'Compare' }),
    ])[0]

    expect(() =>
      compileShadowTimelineToWorkflow({
        name: 'Empty Selection',
        timeline: [{ ...step, included: false }],
      }),
    ).toThrow(/at least one step/i)

    const forgedSensitiveStep: ShadowTimelineStep = {
      ...step,
      targetLabel: 'Password',
      value: 'secret123',
      included: true,
    }
    expect(() =>
      compileShadowTimelineToWorkflow({
        name: 'Unsafe Flow',
        timeline: [forgedSensitiveStep],
      }),
    ).toThrow(/sensitive/i)
  })

  it('validates all 8 Shadow Mode IPC request schemas with Zod', () => {
    expect(shadowRequestSchemas).toHaveLength(8)

    const sampleEvent = makeEvent({
      id: 'demo-1',
      kind: 'click',
      targetLabel: 'Compare top three',
    })
    const sampleStep = coalesceObservedEvents([sampleEvent])[0]

    const validRequests = [
      { kind: 'startShadowMode', surface: 'browser', targetLabel: 'Switchboard' },
      { kind: 'pauseShadowMode' },
      { kind: 'resumeShadowMode' },
      { kind: 'finishShadowMode' },
      { kind: 'discardShadowMode' },
      { kind: 'getShadowState' },
      { kind: 'recordShadowDemoEvent', event: sampleEvent },
      {
        kind: 'saveShadowWorkflow',
        name: 'Switchboard Flow',
        description: 'Saved from shadow review',
        timeline: [sampleStep],
        surface: 'browser',
        targetUrl: 'https://switchboard.local',
      },
    ]

    for (const req of validRequests) {
      expect(shadowRequestSchema.safeParse(req).success).toBe(true)
    }

    // Invalid requests rejected
    expect(
      shadowRequestSchema.safeParse({
        kind: 'startShadowMode',
        surface: 'folder',
      }).success,
    ).toBe(false)
    expect(
      shadowRequestSchema.safeParse({
        kind: 'saveShadowWorkflow',
        name: '   ',
        timeline: [sampleStep],
      }).success,
    ).toBe(false)
    expect(
      shadowRequestSchema.safeParse({
        kind: 'saveShadowWorkflow',
        name: 'Valid Name',
        timeline: [],
      }).success,
    ).toBe(false)
    expect(
      shadowRequestSchema.safeParse({
        kind: 'saveShadowWorkflow',
        name: 'Valid Name',
        timeline: [sampleStep],
        targetUrl: 'javascript:alert(1)',
      }).success,
    ).toBe(false)
  })

  it('keeps latest label aligned when excluding an intervening step causes consecutive type collapse', () => {
    const timeline = coalesceObservedEvents([
      makeEvent({ id: 't1', timestamp: 1000, kind: 'type', selector: '#q', targetLabel: 'Search', value: 'first' }),
      makeEvent({ id: 'c1', timestamp: 2000, kind: 'click', targetLabel: 'Clear' }),
      makeEvent({ id: 't2', timestamp: 3000, kind: 'type', selector: '#q', targetLabel: 'Search', value: 'final' }),
    ])

    const edited: ShadowTimelineStep[] = [
      { ...timeline[0], label: 'Old search step' },
      { ...timeline[1], included: false },
      { ...timeline[2], label: 'Final search term' },
    ]

    const workflow = compileShadowTimelineToWorkflow({
      name: 'Collapsed Type Flow',
      timeline: edited,
    })

    const actionSteps = workflow.steps.filter((s) => s.kind === 'action')
    expect(actionSteps).toHaveLength(1)
    expect(actionSteps[0].title).toBe('Final search term')
    expect(workflow.variables[0]?.defaultValue).toBe('final')
  })
})
