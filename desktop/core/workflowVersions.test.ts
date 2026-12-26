import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkflowDefinition } from './types'
import { MAX_VERSIONS_PER_WORKFLOW, WorkflowVersionStore } from './workflowVersions'

const tempDirs: string[] = []

function makeTempFile(name = 'workflow-versions.json'): string {
  const dir = mkdtempSync(join(tmpdir(), 'neura-wf-versions-'))
  tempDirs.push(dir)
  return join(dir, name)
}

function makeWorkflow(overrides: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  const now = Date.now()
  return {
    id: 'wf-test-1',
    name: 'GitHub Search',
    description: 'Search GitHub repositories',
    surface: 'mac',
    targetUrl: '',
    category: 'development',
    version: 1,
    author: 'Tester',
    permissions: ['Open allowlisted macOS apps', 'Switch or search browser tabs'],
    variables: [
      {
        key: 'query',
        label: 'GitHub search query',
        defaultValue: 'convex',
      },
    ],
    steps: [
      {
        id: 'step-open',
        kind: 'action',
        title: 'Open Brave Browser',
        description: 'Open Brave Browser',
        actionKind: 'open_app',
        targetLabel: 'Brave Browser',
        valueTemplate: 'Brave Browser',
        position: { x: 60, y: 120 },
      },
      {
        id: 'step-search',
        kind: 'action',
        title: 'Search GitHub for {{query}}',
        description: 'Search GitHub for {{query}}',
        actionKind: 'browser_search',
        targetLabel: 'Brave Browser',
        selector: 'github',
        valueTemplate: '{{query}}',
        variableKey: 'query',
        position: { x: 320, y: 120 },
      },
    ],
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'recorded',
    ...overrides,
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('WorkflowVersionStore', () => {
  it('records snapshots, persists atomically with 0o600 mode, and lists newest versions first across reload', () => {
    const filePath = makeTempFile()
    const store = new WorkflowVersionStore(filePath)

    const v1 = makeWorkflow({ name: 'GitHub Search v1' })
    const s1 = store.recordSnapshot(v1, 'Initial save')
    expect(s1.version).toBe(1)
    expect(s1.note).toBe('Initial save')

    // Mutate caller object to ensure deep-clone isolation
    v1.name = 'Mutated After Snapshot'
    v1.variables[0]!.defaultValue = 'mutated'

    const v2 = makeWorkflow({
      name: 'GitHub Search v2',
      version: 2,
      variables: [{ key: 'query', label: 'GitHub search query', defaultValue: 'vitest' }],
    })
    const s2 = store.recordSnapshot(v2, 'Switched default to vitest')
    expect(s2.version).toBe(2)

    // Verify 0o600 permissions on POSIX filesystems
    if (process.platform !== 'win32') {
      const mode = statSync(filePath).mode & 0o777
      expect(mode).toBe(0o600)
    }

    // Reload from disk in a brand-new instance
    const reloaded = new WorkflowVersionStore(filePath)
    const versions = reloaded.listVersions('wf-test-1')
    expect(versions).toHaveLength(2)
    expect(versions[0]!.version).toBe(2)
    expect(versions[0]!.snapshot.variables[0]!.defaultValue).toBe('vitest')
    expect(versions[1]!.version).toBe(1)
    expect(versions[1]!.snapshot.name).toBe('GitHub Search v1')
    expect(versions[1]!.snapshot.variables[0]!.defaultValue).toBe('convex')
  })

  it('deduplicates identical consecutive version snapshots without inflating history', () => {
    const filePath = makeTempFile()
    const store = new WorkflowVersionStore(filePath)

    const wf = makeWorkflow()
    const first = store.recordSnapshot(wf, 'Initial snapshot')
    const duplicate = store.recordSnapshot({ ...wf, updatedAt: Date.now() + 5_000 })

    expect(duplicate.version).toBe(first.version)
    expect(store.listVersions(wf.id)).toHaveLength(1)

    // Modifying content creates a new version cleanly
    const updated = store.recordSnapshot({ ...wf, description: 'Updated description' })
    expect(updated.version).toBe(2)
    expect(store.listVersions(wf.id)).toHaveLength(2)
  })

  it('prunes oldest snapshots beyond the 15-version limit per workflow', () => {
    const filePath = makeTempFile()
    const store = new WorkflowVersionStore(filePath)

    for (let i = 1; i <= 20; i++) {
      store.recordSnapshot(
        makeWorkflow({
          name: `GitHub Search rev ${i}`,
          version: i,
        }),
        `Revision ${i}`,
      )
    }

    const versions = store.listVersions('wf-test-1')
    expect(versions).toHaveLength(MAX_VERSIONS_PER_WORKFLOW)
    expect(versions[0]!.version).toBe(20)
    expect(versions[versions.length - 1]!.version).toBe(6)

    // Verify pruning persisted on reload
    const reloaded = new WorkflowVersionStore(filePath)
    const reloadedVersions = reloaded.listVersions('wf-test-1')
    expect(reloadedVersions).toHaveLength(15)
    expect(reloadedVersions[0]!.version).toBe(20)
    expect(reloadedVersions[14]!.version).toBe(6)
  })

  it('restores an older version as a deep clone with version = latestVersion + 1 and fresh updatedAt', () => {
    const filePath = makeTempFile()
    const store = new WorkflowVersionStore(filePath)

    store.recordSnapshot(
      makeWorkflow({
        name: 'Original Name',
        variables: [{ key: 'query', label: 'Query', defaultValue: 'convex' }],
        updatedAt: 1_000,
      }),
      'v1',
    )
    store.recordSnapshot(
      makeWorkflow({
        name: 'Updated Name',
        version: 2,
        variables: [{ key: 'query', label: 'Query', defaultValue: 'react' }],
        updatedAt: 2_000,
      }),
      'v2',
    )

    const beforeRestore = Date.now()
    const restored = store.restoreVersion('wf-test-1', 1)

    expect(restored.name).toBe('Original Name')
    expect(restored.variables[0]!.defaultValue).toBe('convex')
    expect(restored.version).toBe(3)
    expect(restored.updatedAt).toBeGreaterThanOrEqual(beforeRestore)

    // Mutating restored object does not mutate stored v1 snapshot
    restored.name = 'Locally Edited'
    expect(store.listVersions('wf-test-1').find((v) => v.version === 1)?.snapshot.name).toBe(
      'Original Name',
    )

    expect(() => store.restoreVersion('wf-test-1', 99)).toThrow(/Version 99 not found/i)
    expect(() => store.restoreVersion('wf-missing', 1)).toThrow(/No version history/i)
  })

  it('deletes all versions for a workflow and recovers cleanly from a corrupt file', () => {
    const filePath = makeTempFile()
    const store = new WorkflowVersionStore(filePath)

    store.recordSnapshot(makeWorkflow({ id: 'wf-a', name: 'Workflow A' }))
    store.recordSnapshot(makeWorkflow({ id: 'wf-b', name: 'Workflow B' }))

    store.deleteWorkflowVersions('wf-a')
    expect(store.listVersions('wf-a')).toEqual([])
    expect(store.listVersions('wf-b')).toHaveLength(1)

    const reloaded = new WorkflowVersionStore(filePath)
    expect(reloaded.listVersions('wf-a')).toEqual([])
    expect(reloaded.listVersions('wf-b')).toHaveLength(1)

    // Corrupt file should load cleanly as empty instead of crashing
    writeFileSync(filePath, '{corrupt json', 'utf8')
    const recovered = new WorkflowVersionStore(filePath)
    expect(recovered.listVersions('wf-b')).toEqual([])
  })
})
