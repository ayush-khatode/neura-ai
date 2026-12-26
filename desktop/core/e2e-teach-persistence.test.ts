import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateExecutionPlan } from './planner'
import type { Action, Driver, Observation, RecordedEvent, WorkflowRunEvent } from './types'
import { compileRecordedEvents, replayWorkflow, WorkflowStore } from './workflowEngine'
import { generateWorkflowFromPrompt } from './workflowGenerator'
import { WorkflowVersionStore } from './workflowVersions'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'neura-e2e-teach-persist-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('NEURA E2E: Teach -> Compile -> Persist -> Restart -> Match -> Replay -> Version Rollback', () => {
  it('teaches macOS Brave/GitHub workflow, persists across restart, matches planner goal with extracted variable, and replays with "react" instead of "convex"', async () => {
    const dir = makeTempDir()
    const workflowFile = join(dir, 'workflows.json')

    // 1. Simulate passive macOS Teach events
    const taughtEvents: RecordedEvent[] = [
      {
        id: 'evt-1',
        timestamp: 1_760_000_001_000,
        surface: 'mac',
        kind: 'open_app',
        appName: 'Brave Browser',
        targetLabel: 'Brave Browser',
      },
      {
        id: 'evt-2',
        timestamp: 1_760_000_002_000,
        surface: 'mac',
        kind: 'browser_search',
        appName: 'Brave Browser',
        site: 'github',
        value: 'convex',
        windowTitle: 'GitHub',
      },
    ]

    // 2. Compile recorded events into a parameterized macOS workflow
    const compiled = compileRecordedEvents({
      name: 'GitHub Research',
      events: taughtEvents,
      surface: 'mac',
    })

    expect(compiled.surface).toBe('mac')
    expect(compiled.variables).toHaveLength(1)
    expect(compiled.variables[0]!.defaultValue).toBe('convex')
    const queryVarKey = compiled.variables[0]!.key

    // 3. Persist to WorkflowStore, then simulate Electron restart with a brand-new WorkflowStore
    const initialStore = new WorkflowStore(workflowFile)
    const saved = initialStore.save(compiled)

    const reloadedStore = new WorkflowStore(workflowFile)
    const reloadedWorkflow = reloadedStore.get(saved.id)
    expect(reloadedWorkflow).toBeDefined()
    expect(reloadedWorkflow!.name).toBe('GitHub Research')

    // 4. Match the persisted workflow via generateExecutionPlan and extract the new variable value
    const plan = await generateExecutionPlan({
      goal: 'Repeat GitHub Research for react',
      workflows: reloadedStore.list(),
      provider: 'direct',
    })

    expect(plan.mode).toBe('workflow')
    expect(plan.matchedWorkflowId).toBe(saved.id)
    expect(plan.extractedVariables).toBeDefined()
    expect(plan.extractedVariables![queryVarKey]).toBe('react')

    // 5. Replay the reloaded workflow with extracted variables and verify "react" replaces "convex"
    const desktopCalls: Array<{
      actionKind?: string
      targetLabel?: string
      selector?: string
      resolvedValue: string
    }> = []

    const mockDriver: Driver = {
      observe: vi.fn(async (): Promise<Observation> => ({
        title: 'GitHub - Search react',
        text: 'GitHub repository results for react',
        controls: [],
      })),
      act: vi.fn(async () => 'ok'),
      close: vi.fn(async () => {}),
    }

    const runEvents: WorkflowRunEvent[] = []
    const replayResult = await replayWorkflow({
      workflow: reloadedWorkflow!,
      variables: plan.extractedVariables!,
      driver: mockDriver,
      executeDesktopStep: async (step, resolvedValue) => {
        desktopCalls.push({
          actionKind: step.actionKind,
          targetLabel: step.targetLabel,
          selector: step.selector,
          resolvedValue,
        })
        return `Executed ${step.actionKind}: ${resolvedValue}`
      },
      gate: {
        emit: (evt) => runEvents.push(evt),
        approve: async () => {},
        wait: async () => {},
      },
      signal: new AbortController().signal,
    })

    expect(replayResult.completedSteps).toBe(reloadedWorkflow!.steps.length)
    expect(desktopCalls).toEqual([
      {
        actionKind: 'open_app',
        targetLabel: 'Brave Browser',
        selector: undefined,
        resolvedValue: 'Brave Browser',
      },
      {
        actionKind: 'browser_search',
        targetLabel: 'Brave Browser',
        selector: 'github',
        resolvedValue: 'react',
      },
    ])
    expect(desktopCalls.some((c) => c.resolvedValue === 'convex')).toBe(false)
    expect(runEvents.some((e) => e.status === 'verified')).toBe(true)
  })

  it('generates a workflow from natural language, saves v1 and v2 with snapshots, reloads from disk, and restores v1', async () => {
    const dir = makeTempDir()
    const workflowFile = join(dir, 'workflows.json')
    const versionFile = join(dir, 'workflow-versions.json')

    // 1. Generate v1 from natural language
    const generated = await generateWorkflowFromPrompt({
      prompt: 'Open Brave, go to GitHub, and search for convex',
      name: 'GitHub Repo Finder',
    })

    const store = new WorkflowStore(workflowFile)
    const versionStore = new WorkflowVersionStore(versionFile)

    const savedV1 = store.save(generated)
    const snapV1 = versionStore.recordSnapshot(savedV1, 'Initial generated v1')
    expect(snapV1.version).toBe(1)

    // 2. Mutate workflow to v2, save, and snapshot
    const mutatedV2 = store.save({
      ...savedV1,
      name: 'GitHub Repo Finder (Updated)',
      description: 'Updated workflow defaulting to vitest',
      version: 2,
      variables: savedV1.variables.map((v) =>
        v.key === 'query' ? { ...v, defaultValue: 'vitest' } : v,
      ),
    })
    const snapV2 = versionStore.recordSnapshot(mutatedV2, 'Updated default query to vitest')
    expect(snapV2.version).toBe(2)

    // 3. Reload both stores from disk (simulating full app restart)
    const reloadedStore = new WorkflowStore(workflowFile)
    const reloadedVersions = new WorkflowVersionStore(versionFile)

    const currentOnDisk = reloadedStore.get(savedV1.id)
    expect(currentOnDisk?.name).toBe('GitHub Repo Finder (Updated)')
    expect(currentOnDisk?.variables[0]?.defaultValue).toBe('vitest')

    const history = reloadedVersions.listVersions(savedV1.id)
    expect(history.map((h) => h.version)).toEqual([2, 1])

    // 4. Roll back to v1 via WorkflowVersionStore and persist restored v3
    const restored = reloadedVersions.restoreVersion(savedV1.id, 1)
    expect(restored.name).toBe('GitHub Repo Finder')
    expect(restored.variables[0]?.defaultValue).toBe('convex')
    expect(restored.version).toBe(3)

    reloadedStore.save(restored)
    reloadedVersions.recordSnapshot(restored, 'Restored from v1')

    const finalStore = new WorkflowStore(workflowFile)
    const finalWorkflow = finalStore.get(savedV1.id)
    expect(finalWorkflow?.name).toBe('GitHub Repo Finder')
    expect(finalWorkflow?.variables[0]?.defaultValue).toBe('convex')
    expect(finalWorkflow?.version).toBe(3)
  })

  it('compiles browser Teach events, persists across restart, replays with overrides, and strictly rejects sensitive/password targets', async () => {
    const dir = makeTempDir()
    const workflowFile = join(dir, 'workflows.json')

    const browserEvents: RecordedEvent[] = [
      {
        id: 'b-1',
        timestamp: 1_760_000_010_000,
        surface: 'browser',
        kind: 'type',
        targetLabel: 'Search keyboards',
        selector: '#query',
        value: 'mechanical',
      },
      {
        id: 'b-2',
        timestamp: 1_760_000_011_000,
        surface: 'browser',
        kind: 'type',
        targetLabel: 'Maximum price (INR)',
        selector: '#limit',
        value: '5000',
      },
      {
        id: 'b-3',
        timestamp: 1_760_000_012_000,
        surface: 'browser',
        kind: 'click',
        targetLabel: 'Search',
      },
      {
        id: 'b-4',
        timestamp: 1_760_000_013_000,
        surface: 'browser',
        kind: 'click',
        targetLabel: 'Compare top three',
        selector: '#compare',
        windowTitle: 'Switchboard',
      },
    ]

    const compiled = compileRecordedEvents({
      name: 'Switchboard Filter',
      events: browserEvents,
      surface: 'browser',
    })

    expect(compiled.surface).toBe('browser')
    expect(compiled.variables).toHaveLength(2)
    expect(compiled.steps.some((s) => s.kind === 'approval')).toBe(true)

    const store1 = new WorkflowStore(workflowFile)
    const saved = store1.save(compiled)

    const store2 = new WorkflowStore(workflowFile)
    const reloaded = store2.get(saved.id)!
    expect(reloaded.surface).toBe('browser')
    expect(reloaded.steps).toHaveLength(compiled.steps.length)

    // Replay reloaded browser workflow with overridden variables
    const executedActions: Action[] = []
    let approvals = 0
    const mockBrowserDriver: Driver = {
      observe: vi.fn(async (): Promise<Observation> => ({
        title: 'Switchboard',
        text: 'Switchboard keyboard catalog Comparing three keyboards',
        controls: [
          { id: 'c-query', role: 'textbox', label: 'Search keyboards', selector: '#query' },
          { id: 'c-limit', role: 'textbox', label: 'Maximum price (INR)', selector: '#limit' },
          { id: 'c-search', role: 'button', label: 'Search' },
          { id: 'c-compare', role: 'button', label: 'Compare top three', selector: '#compare' },
        ],
      })),
      act: vi.fn(async (action: Action) => {
        executedActions.push(action)
        return `acted:${action.kind}`
      }),
      close: vi.fn(async () => {}),
    }

    const replayResult = await replayWorkflow({
      workflow: reloaded,
      variables: {
        query: 'wireless',
        maxPrice: '4500',
      },
      driver: mockBrowserDriver,
      gate: {
        emit: () => {},
        approve: async () => {
          approvals++
        },
        wait: async () => {},
      },
      signal: new AbortController().signal,
    })

    expect(replayResult.completedSteps).toBe(reloaded.steps.length)
    expect(approvals).toBe(1)
    expect(executedActions).toContainEqual({ kind: 'type', target: 'c-query', text: 'wireless' })
    expect(executedActions).toContainEqual({ kind: 'type', target: 'c-limit', text: '4500' })

    // Sensitive/password targets must be strictly rejected across compile, generate, and persist boundaries
    expect(() =>
      compileRecordedEvents({
        name: 'Bad Login Capture',
        surface: 'browser',
        events: [
          {
            id: 'bad-1',
            timestamp: Date.now(),
            surface: 'browser',
            kind: 'type',
            targetLabel: 'Password',
            selector: '#password',
            value: 'hunter2',
          },
        ],
      }),
    ).toThrow(/sensitive field/i)

    await expect(
      generateWorkflowFromPrompt({
        prompt: 'Open Brave and enter my password into login',
      }),
    ).rejects.toThrow(/rejected/i)

    expect(() =>
      store2.save({
        ...reloaded,
        id: 'wf-sensitive-save',
        steps: [
          {
            id: 'step-pw',
            kind: 'action',
            title: 'Type into Password field',
            description: 'Attempt to target password',
            actionKind: 'type',
            targetLabel: 'Password',
            selector: '#password',
            valueTemplate: 'test',
            position: { x: 60, y: 120 },
          },
        ],
      }),
    ).toThrow(/sensitive field/i)
  })
})
