import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  MemoryStore,
  containsSensitiveData,
  redactSensitiveData,
} from './memoryStore'
import type { Action, Driver, Observation, RecordedEvent, WorkflowRunEvent } from './types'
import {
  CURATED_WORKFLOWS,
  WorkflowStore,
  compileRecordedEvents,
  parseImportedWorkflow,
  replayWorkflow,
  substituteVariables,
  workflowDefinitionSchema,
} from './workflowEngine'

function makeRecording(): RecordedEvent[] {
  const base = 1_760_000_000_000
  return [
    {
      id: 'evt-1',
      timestamp: base,
      surface: 'browser',
      kind: 'type',
      targetLabel: 'Search keyboards',
      selector: '#query',
      value: 'mech',
      windowTitle: 'Switchboard • Keyboard finder',
    },
    {
      id: 'evt-2',
      timestamp: base + 100,
      surface: 'browser',
      kind: 'type',
      targetLabel: 'Search keyboards',
      selector: '#query',
      value: 'mechanical',
      windowTitle: 'Switchboard • Keyboard finder',
    },
    {
      id: 'evt-3',
      timestamp: base + 200,
      surface: 'browser',
      kind: 'type',
      targetLabel: 'Maximum price (INR)',
      selector: '#limit',
      value: '5000',
      windowTitle: 'Switchboard • Keyboard finder',
    },
    {
      id: 'evt-4',
      timestamp: base + 300,
      surface: 'browser',
      kind: 'click',
      targetLabel: 'Search',
      role: 'button',
      windowTitle: 'Switchboard • Keyboard finder',
    },
    {
      id: 'evt-5',
      timestamp: base + 400,
      surface: 'browser',
      kind: 'click',
      targetLabel: 'Compare top three',
      selector: '#compare',
      role: 'button',
      windowTitle: 'Comparing three keyboards',
    },
  ]
}

function createSwitchboardFakeDriver(options?: {
  compareButtonLabel?: string
  omitCompareSelector?: boolean
  comparisonSummary?: string
}) {
  let queryValue = ''
  let limitValue = ''
  let searched = false
  let comparing = false
  const actions: Action[] = []

  const getObservation = (): Observation => {
    const compareLabel = options?.compareButtonLabel ?? 'Compare top three'
    const summaryText = comparing
      ? (options?.comparisonSummary ?? `Comparing three keyboards for ${queryValue} under ${limitValue}`)
      : searched
        ? `3 keyboards found for ${queryValue} <= ${limitValue}`
        : '6 keyboards found'

    return {
      title: 'Switchboard • Keyboard finder',
      text: summaryText,
      controls: [
        { id: 'ctrl-query', role: 'textbox', label: 'Search keyboards', selector: '#query' },
        { id: 'ctrl-limit', role: 'textbox', label: 'Maximum price (INR)', selector: '#limit' },
        { id: 'ctrl-search', role: 'button', label: 'Search' },
        {
          id: 'ctrl-compare',
          role: 'button',
          label: compareLabel,
          selector: options?.omitCompareSelector ? undefined : '#compare',
        },
      ],
    }
  }

  const driver: Driver = {
    observe: vi.fn(async () => getObservation()),
    act: vi.fn(async (action: Action) => {
      actions.push(action)
      if (action.kind === 'type' && action.target === 'ctrl-query') {
        queryValue = action.text
        return `Typed "${action.text}"`
      }
      if (action.kind === 'type' && action.target === 'ctrl-limit') {
        limitValue = action.text
        return `Typed "${action.text}"`
      }
      if (action.kind === 'click' && action.target === 'ctrl-search') {
        searched = true
        return 'Search submitted'
      }
      if (action.kind === 'click' && action.target === 'ctrl-compare') {
        comparing = true
        return 'Comparison ready'
      }
      throw new Error(`Unexpected action: ${JSON.stringify(action)}`)
    }),
    close: vi.fn(async () => {}),
  }

  return { driver, actions }
}

describe('Workflow Engine', () => {
  it('compiles recorded events, deduplicates consecutive types, detects variables, and inserts approval + verify nodes', () => {
    const compiled = compileRecordedEvents({
      name: 'Keyboard Finder Flow',
      events: makeRecording(),
      surface: 'browser',
    })

    expect(compiled.source).toBe('recorded')
    expect(compiled.variables).toHaveLength(2)
    expect(compiled.variables[0]).toMatchObject({ key: 'query', defaultValue: 'mechanical' })
    expect(compiled.variables[1]).toMatchObject({ key: 'maxPrice', defaultValue: '5000' })

    // Steps: input -> type query -> type maxPrice -> click search -> approval -> click compare -> verify
    expect(compiled.steps.map((s) => s.kind)).toEqual([
      'input',
      'action',
      'action',
      'action',
      'approval',
      'action',
      'verify',
    ])

    const typeSteps = compiled.steps.filter((s) => s.actionKind === 'type')
    expect(typeSteps).toHaveLength(2)
    expect(typeSteps[0].valueTemplate).toBe('{{query}}')
    expect(typeSteps[1].valueTemplate).toBe('{{maxPrice}}')

    // Left-to-right monotonic canvas positions
    for (let i = 1; i < compiled.steps.length; i++) {
      expect(compiled.steps[i].position.x).toBeGreaterThan(compiled.steps[i - 1].position.x)
    }

    expect(compiled.permissions).toContain('Read visible page controls')
    expect(compiled.permissions).toContain('Type into non-sensitive fields')
    expect(compiled.permissions).toContain('Click visible buttons')
    expect(compiled.description).toContain('4 recorded actions')
  })

  it('replays a compiled workflow with different variables and recovers from minor UI label changes', async () => {
    const compiled = compileRecordedEvents({
      name: 'Keyboard Finder Flow',
      events: makeRecording(),
      surface: 'browser',
    })

    // Simulate minor UI drift: button text changed from "Compare top three" to "Compare Top 3" and selector removed
    const { driver, actions } = createSwitchboardFakeDriver({
      compareButtonLabel: 'Compare Top 3',
      omitCompareSelector: true,
    })

    const emitted: WorkflowRunEvent[] = []
    const approve = vi.fn(async () => {})

    const result = await replayWorkflow({
      workflow: compiled,
      variables: { query: 'wireless', maxPrice: '4500' },
      driver,
      gate: {
        emit: (evt) => emitted.push(evt),
        approve,
        wait: async () => {},
      },
      signal: new AbortController().signal,
    })

    expect(result.completedSteps).toBe(compiled.steps.length)
    expect(result.recoveredSteps).toBe(1)
    expect(approve).toHaveBeenCalledTimes(1)

    expect(actions).toEqual([
      { kind: 'type', target: 'ctrl-query', text: 'wireless' },
      { kind: 'type', target: 'ctrl-limit', text: '4500' },
      { kind: 'click', target: 'ctrl-search' },
      { kind: 'click', target: 'ctrl-compare' },
    ])

    expect(emitted.some((e) => e.status === 'recovered')).toBe(true)
    expect(result.finalObservation.text).toContain('wireless')
    expect(result.finalObservation.text).toContain('4500')
  })

  it('blocks at approval gate until user approves', async () => {
    const template = CURATED_WORKFLOWS.find((w) => w.id === 'tpl-keyboard-research')!
    const { driver, actions } = createSwitchboardFakeDriver()

    let releaseApproval!: () => void
    const approvalPending = new Promise<void>((resolve) => {
      releaseApproval = resolve
    })
    let approvalRequested = false

    const replayPromise = replayWorkflow({
      workflow: template,
      variables: { query: 'compact', maxPrice: '3500' },
      driver,
      gate: {
        emit: () => {},
        approve: async () => {
          approvalRequested = true
          await approvalPending
        },
        wait: async () => {},
      },
      signal: new AbortController().signal,
    })

    await vi.waitFor(() => expect(approvalRequested).toBe(true))
    // Before approval: search has run, compare has NOT run yet
    expect(actions.map((a) => a.kind)).toEqual(['type', 'type', 'click'])

    releaseApproval()
    const res = await replayPromise
    expect(res.completedSteps).toBe(template.steps.length)
    expect(actions).toHaveLength(4)
  })

  it('cancels cleanly when AbortSignal fires and emits stopped', async () => {
    const template = CURATED_WORKFLOWS.find((w) => w.id === 'tpl-keyboard-research')!
    const { driver, actions } = createSwitchboardFakeDriver()
    const controller = new AbortController()
    const emitted: WorkflowRunEvent[] = []

    let releaseApproval!: () => void
    const approvalGate = new Promise<void>((resolve) => {
      releaseApproval = resolve
    })

    const run = replayWorkflow({
      workflow: template,
      variables: { query: 'mechanical', maxPrice: '5000' },
      driver,
      gate: {
        emit: (evt) => emitted.push(evt),
        approve: async () => {
          controller.abort()
          releaseApproval()
          await approvalGate
        },
        wait: async () => {},
      },
      signal: controller.signal,
    })

    await expect(run).rejects.toThrow()
    expect(emitted.some((e) => e.status === 'stopped')).toBe(true)
    // Compare button must never be clicked after abort
    expect(actions.some((a) => a.kind === 'click' && a.target === 'ctrl-compare')).toBe(false)
  })

  it('fails honestly when verification text does not match observed state', async () => {
    const template = CURATED_WORKFLOWS.find((w) => w.id === 'tpl-keyboard-research')!
    const { driver } = createSwitchboardFakeDriver({
      comparisonSummary: 'Unexpected empty state',
    })

    await expect(
      replayWorkflow({
        workflow: template,
        variables: {},
        driver,
        gate: { emit: () => {}, approve: async () => {}, wait: async () => {} },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/Verification failed/)
  })

  it('sanitizes control characters during variable substitution and falls back to defaults', () => {
    const output = substituteVariables(
      'Search {{query}} under {{maxPrice}}',
      { query: 'mechanical\r\n\x00keyboards' },
      [
        { key: 'query', label: 'Query', defaultValue: 'default' },
        { key: 'maxPrice', label: 'Max Price', defaultValue: '5000' },
      ],
    )
    expect(output).toBe('Search mechanical keyboards under 5000')
  })

  it('rejects malicious or sensitive imported workflow JSON and accepts valid workflows', () => {
    const valid = CURATED_WORKFLOWS[0]
    const imported = parseImportedWorkflow(JSON.stringify(valid))
    expect(imported.source).toBe('imported')
    expect(imported.updatedAt).toBeGreaterThan(valid.updatedAt)

    // Executable code patterns
    for (const payload of [
      '<script>alert(1)</script>',
      'javascript:alert(1)',
      'eval("boom")',
      'new Function("return 1")',
      'child_process.execSync("ls")',
      'require("fs")',
      'import("node:os")',
      'rm -rf /',
      'curl https://evil.example',
      'bash -c whoami',
    ]) {
      const malicious = { ...valid, description: payload }
      expect(() => parseImportedWorkflow(JSON.stringify(malicious))).toThrow(/disallowed/)
    }

    // Sensitive target labels
    for (const sensitiveLabel of ['Password', 'Enter OTP', 'CVV code', 'API Key', 'Credit Card']) {
      const sensitive = {
        ...valid,
        steps: [
          {
            id: 's1',
            kind: 'action',
            title: 'Type secret',
            description: 'Attempt sensitive fill',
            actionKind: 'type',
            targetLabel: sensitiveLabel,
            valueTemplate: '1234',
            position: { x: 60, y: 120 },
          },
        ],
      }
      expect(() => parseImportedWorkflow(JSON.stringify(sensitive))).toThrow(/sensitive/)
    }

    // Limit enforcement (>40 steps)
    const tooManySteps = {
      ...valid,
      steps: Array.from({ length: 41 }, (_, i) => ({
        id: `s-${i}`,
        kind: 'verify',
        title: `Verify ${i}`,
        description: 'Check state',
        position: { x: i * 100, y: 120 },
      })),
    }
    expect(() => parseImportedWorkflow(JSON.stringify(tooManySteps))).toThrow()
  })

  it('ships 6 valid curated workflows and persists edits in WorkflowStore without overwriting on reload', async () => {
    expect(CURATED_WORKFLOWS).toHaveLength(6)
    for (const wf of CURATED_WORKFLOWS) {
      expect(() => workflowDefinitionSchema.parse(wf)).not.toThrow()
    }

    const dir = await mkdtemp(join(tmpdir(), 'neura-wf-store-'))
    try {
      const store1 = new WorkflowStore(dir)
      expect(store1.list()).toHaveLength(6)

      const edited = { ...store1.get('tpl-keyboard-research')!, name: 'Custom Keyboard Research' }
      store1.save(edited)
      store1.recordRun('tpl-keyboard-research')

      const exported = store1.exportJson('tpl-keyboard-research')
      expect(exported).toContain('Custom Keyboard Research')

      // Reload from disk: user edits & runCount must be preserved
      const store2 = new WorkflowStore(dir)
      expect(store2.get('tpl-keyboard-research')?.name).toBe('Custom Keyboard Research')
      expect(store2.get('tpl-keyboard-research')?.runCount).toBe(1)

      const imported = store2.importJson(
        JSON.stringify({ ...edited, id: 'wf-imported-copy', name: 'Imported Copy' }),
      )
      expect(imported.source).toBe('imported')
      expect(store2.delete('wf-imported-copy')).toBe(true)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('compiles desktop open_app + browser_search + browser_tab recorded events with automatic variable extraction and permissions', () => {
    const base = 1_760_000_100_000
    const desktopEvents: RecordedEvent[] = [
      {
        id: 'desk-1',
        timestamp: base,
        surface: 'mac',
        kind: 'open_app',
        appName: 'Brave Browser',
        targetLabel: 'Brave Browser',
      },
      {
        id: 'desk-2',
        timestamp: base + 150,
        surface: 'mac',
        kind: 'browser_search',
        appName: 'Brave Browser',
        site: 'github',
        value: 'convex',
      },
      {
        id: 'desk-3',
        timestamp: base + 300,
        surface: 'mac',
        kind: 'browser_tab',
        appName: 'Brave Browser',
        value: 'Pull Requests',
        url: 'https://github.com/pulls',
      },
    ]

    const compiled = compileRecordedEvents({
      name: 'Brave GitHub Research',
      events: desktopEvents,
      surface: 'mac',
    })

    expect(compiled.surface).toBe('mac')
    expect(compiled.variables).toHaveLength(2)
    expect(compiled.variables[0]).toMatchObject({
      key: 'searchQuery',
      defaultValue: 'convex',
    })
    expect(compiled.variables[1]).toMatchObject({
      key: 'tabQuery',
      defaultValue: 'Pull Requests',
    })

    expect(compiled.permissions).toContain('Open allowlisted macOS apps')
    expect(compiled.permissions).toContain('Switch or search browser tabs')

    const actionSteps = compiled.steps.filter((s) => s.kind === 'action')
    expect(actionSteps.map((s) => s.actionKind)).toEqual([
      'open_app',
      'browser_search',
      'browser_tab',
    ])
    expect(actionSteps[0]).toMatchObject({
      targetLabel: 'Brave Browser',
      valueTemplate: 'Brave Browser',
    })
    expect(actionSteps[1]).toMatchObject({
      targetLabel: 'Brave Browser',
      selector: 'github',
      valueTemplate: '{{searchQuery}}',
      variableKey: 'searchQuery',
    })
    expect(actionSteps[2]).toMatchObject({
      targetLabel: 'Brave Browser',
      selector: 'https://github.com/pulls',
      valueTemplate: '{{tabQuery}}',
      variableKey: 'tabQuery',
    })
  })

  it('replays compiled desktop open_app + browser_search workflow with a new query via executeDesktopStep', async () => {
    const base = 1_760_000_200_000
    const compiled = compileRecordedEvents({
      name: 'Brave GitHub Search',
      events: [
        {
          id: 'd1',
          timestamp: base,
          surface: 'mac',
          kind: 'open_app',
          appName: 'Brave Browser',
        },
        {
          id: 'd2',
          timestamp: base + 200,
          surface: 'mac',
          kind: 'browser_search',
          appName: 'Brave Browser',
          site: 'github',
          value: 'convex',
        },
      ],
      surface: 'mac',
    })

    const desktopDriver: Driver = {
      observe: vi.fn(async () => ({
        title: 'Brave Browser - GitHub Search',
        text: 'Search results for electron',
        controls: [],
      })),
      act: vi.fn(async () => 'unused'),
      close: vi.fn(async () => {}),
    }

    const executed: Array<{ actionKind?: string; target?: string; site?: string; value: string }> = []
    const emitted: WorkflowRunEvent[] = []

    const result = await replayWorkflow({
      workflow: compiled,
      variables: { searchQuery: 'electron' },
      driver: desktopDriver,
      executeDesktopStep: async (step, resolvedValue) => {
        executed.push({
          actionKind: step.actionKind,
          target: step.targetLabel,
          site: step.selector,
          value: resolvedValue,
        })
        return `Executed ${step.actionKind}: ${resolvedValue}`
      },
      gate: {
        emit: (evt) => emitted.push(evt),
        approve: async () => {},
        wait: async () => {},
      },
      signal: new AbortController().signal,
    })

    expect(result.completedSteps).toBe(compiled.steps.length)
    expect(executed).toEqual([
      {
        actionKind: 'open_app',
        target: 'Brave Browser',
        site: undefined,
        value: 'Brave Browser',
      },
      {
        actionKind: 'browser_search',
        target: 'Brave Browser',
        site: 'github',
        value: 'electron',
      },
    ])
    expect(emitted.filter((e) => e.status === 'verified')).toHaveLength(compiled.steps.length)

    // Without executeDesktopStep, replay fails clearly explaining Electron desktop execution is required
    await expect(
      replayWorkflow({
        workflow: compiled,
        variables: { searchQuery: 'electron' },
        driver: desktopDriver,
        gate: { emit: () => {}, approve: async () => {}, wait: async () => {} },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/Electron/i)
  })
})

describe('MemoryStore & Sensitive Data Protection', () => {
  it('detects and redacts API keys, bearer tokens, passwords, OTPs, credit cards, and private keys', () => {
    const secrets = [
      'My key is AIzaSyDummyKeyValue1234567890abcdef',
      'OpenAI sk-proj-1234567890abcdefghij1234',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload12345.signature123',
      'password: SuperSecretValue99',
      'OTP is 482910',
      'Card number 4242-4242-4242-4242',
      '-----BEGIN RSA PRIVATE KEY-----\nabcdef\n-----END RSA PRIVATE KEY-----',
    ]

    for (const sample of secrets) {
      expect(containsSensitiveData(sample)).toBe(true)
      const redacted = redactSensitiveData(sample)
      expect(redacted).toContain('[REDACTED]')
      expect(containsSensitiveData(redacted)).toBe(false)
    }

    expect(containsSensitiveData('Prefer mechanical keyboards under 5000 INR')).toBe(false)
  })

  it('blocks saving secrets, retrieves only relevant approved memories, and supports expiry + persistence', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'neura-mem-store-'))
    const filePath = join(dir, 'memories.json')
    try {
      const store = new MemoryStore(filePath)

      expect(() =>
        store.save({
          category: 'context',
          title: 'Gemini Key',
          content: 'AIzaSyDummyKeyValue1234567890abcdef',
          approved: true,
        }),
      ).toThrow(/sensitive/)

      expect(() =>
        store.save({
          category: 'context',
          title: 'Login',
          content: 'password = hunter2value',
          approved: true,
        }),
      ).toThrow(/sensitive/)

      store.save({
        id: 'mem-kb-approved',
        category: 'preference',
        title: 'Keyboard budget preference',
        content: 'Prefer tactile mechanical keyboards under 5000 INR with USB-C.',
        approved: true,
      })
      store.save({
        id: 'mem-kb-unapproved',
        category: 'workflow_tip',
        title: 'Unapproved keyboard suggestion',
        content: 'Always filter mechanical keyboards by Bluetooth.',
        approved: false,
        source: 'agent',
      })
      store.save({
        id: 'mem-cooking',
        category: 'context',
        title: 'Pasta recipe',
        content: 'Boil salted water for 8 minutes.',
        approved: true,
      })

      const relevant = store.retrieveRelevant('find mechanical keyboards under budget', 5)
      expect(relevant.map((m) => m.id)).toEqual(['mem-kb-approved'])

      store.updateSettings({ localOnly: true, retentionDays: 30, autoSuggest: false })
      expect(store.getSettings()).toEqual({ localOnly: true, retentionDays: 30, autoSuggest: false })

      // Reload from disk and verify persistence + expiry pruning
      const reloaded = new MemoryStore(filePath)
      expect(reloaded.list()).toHaveLength(3)
      expect(reloaded.getSettings().retentionDays).toBe(30)

      const futureNow = Date.now() + 45 * 86_400_000
      const pruned = reloaded.pruneExpired(30, futureNow)
      expect(pruned).toBe(3)
      expect(reloaded.list()).toHaveLength(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
