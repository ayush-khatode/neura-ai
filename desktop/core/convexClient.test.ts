import { getFunctionName, type FunctionReference } from 'convex/server'
import { describe, expect, it, vi } from 'vitest'
import { NeuraConvexBridge, slugifyWorkflowName, type ConvexClientLike } from './convexClient'
import { MemoryStore } from './memoryStore'
import type { WorkflowDefinition } from './types'
import { CURATED_WORKFLOWS, WorkflowStore } from './workflowEngine'

const VALID_CONVEX_URL = 'https://neura-demo-123.convex.cloud'
const VALID_SESSION_TOKEN = 'a'.repeat(64)

function makeSampleWorkflow(overrides: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  const now = 1_760_000_100_000
  return {
    id: 'wf-clean-demo',
    name: 'GitHub Issue Triage',
    description: 'Search open GitHub issues and highlight unlabeled tickets.',
    surface: 'browser',
    targetUrl: 'https://github.com/neura/demo/issues',
    category: 'development',
    version: 1,
    author: 'Ayush',
    permissions: ['Read visible page controls', 'Click visible buttons'],
    variables: [
      {
        key: 'label',
        label: 'Filter label',
        defaultValue: 'bug',
      },
    ],
    steps: [
      {
        id: 'step-1',
        kind: 'action',
        title: 'Filter issues',
        description: 'Type {{label}} into filter box.',
        actionKind: 'type',
        targetLabel: 'Filter',
        selector: '#js-issues-search',
        valueTemplate: '{{label}}',
        variableKey: 'label',
        position: { x: 80, y: 120 },
      },
      {
        id: 'step-2',
        kind: 'verify',
        title: 'Verify filtered list',
        description: 'Confirm issues list loaded.',
        expectedText: 'Issues',
        position: { x: 320, y: 120 },
      },
    ],
    createdAt: now,
    updatedAt: now,
    runCount: 1,
    source: 'recorded',
    ...overrides,
  }
}

type MockCloudState = {
  workflows: Map<string, Record<string, unknown>>
  memories: Map<string, Record<string, unknown>>
  marketplace: Map<
    string,
    {
      slug: string
      name: string
      description: string
      category: WorkflowDefinition['category']
      author: string
      version: number
      permissions: string[]
      workflowJson: string
      downloads: number
      ratingSum: number
      ratingCount: number
      averageRating: number
      publishedAt: number
      updatedAt: number
    }
  >
  runs: Array<Record<string, unknown>>
}

function createMockConvexClient() {
  const state: MockCloudState = {
    workflows: new Map(),
    memories: new Map(),
    marketplace: new Map(),
    runs: [],
  }

  const query = vi.fn(async (fnRef: FunctionReference<'query'>, args: Record<string, unknown>) => {
    const name = getFunctionName(fnRef)
    if (name === 'neura:listWorkflows') {
      return Array.from(state.workflows.values())
    }
    if (name === 'neura:listMemories') {
      return Array.from(state.memories.values())
    }
    if (name === 'neura:listMarketplace') {
      return Array.from(state.marketplace.values())
    }
    throw new Error(`Unexpected query: ${name} with ${JSON.stringify(args)}`)
  })

  const mutation = vi.fn(
    async (fnRef: FunctionReference<'mutation'>, args: Record<string, unknown>) => {
      const name = getFunctionName(fnRef)
      if (name === 'neura:saveWorkflow') {
        const wf = args.workflow as Record<string, unknown>
        const id = String(wf.workflowId)
        const stored = { ...wf, updatedAt: Date.now() }
        state.workflows.set(id, stored)
        return stored
      }
      if (name === 'neura:deleteWorkflow') {
        const id = String(args.workflowId)
        return state.workflows.delete(id)
      }
      if (name === 'neura:saveMemory') {
        const id = String(args.memoryId)
        const now = Date.now()
        const stored = {
          memoryId: id,
          category: args.category,
          title: args.title,
          content: args.content,
          approved: args.approved,
          source: args.source ?? 'user',
          createdAt: now,
          updatedAt: now,
        }
        state.memories.set(id, stored)
        return stored
      }
      if (name === 'neura:deleteMemory') {
        const id = String(args.memoryId)
        return state.memories.delete(id)
      }
      if (name === 'neura:publishToMarketplace') {
        const slug = String(args.slug)
        const parsed = JSON.parse(String(args.workflowJson)) as WorkflowDefinition
        const existing = state.marketplace.get(slug)
        const now = Date.now()
        const entry = {
          slug,
          name: parsed.name,
          description: parsed.description,
          category: parsed.category,
          author: String(args.author || parsed.author),
          version: existing ? existing.version + 1 : parsed.version,
          permissions: parsed.permissions,
          workflowJson: String(args.workflowJson),
          downloads: existing ? existing.downloads : 0,
          ratingSum: existing ? existing.ratingSum : 0,
          ratingCount: existing ? existing.ratingCount : 0,
          averageRating: existing ? existing.averageRating : 0,
          publishedAt: existing ? existing.publishedAt : now,
          updatedAt: now,
        }
        state.marketplace.set(slug, entry)
        return entry
      }
      if (name === 'neura:recordMarketplaceImport') {
        const slug = String(args.slug)
        const existing = state.marketplace.get(slug)
        if (!existing) throw new Error(`Marketplace workflow "${slug}" not found.`)
        existing.downloads += 1
        return {
          slug: existing.slug,
          downloads: existing.downloads,
          workflowJson: existing.workflowJson,
        }
      }
      if (name === 'neura:rateMarketplaceWorkflow') {
        const slug = String(args.slug)
        const rating = Number(args.rating)
        const existing = state.marketplace.get(slug)
        if (!existing) throw new Error(`Marketplace workflow "${slug}" not found.`)
        existing.ratingSum += rating
        existing.ratingCount += 1
        existing.averageRating = Math.round((existing.ratingSum / existing.ratingCount) * 100) / 100
        return {
          slug: existing.slug,
          ratingSum: existing.ratingSum,
          ratingCount: existing.ratingCount,
          averageRating: existing.averageRating,
        }
      }
      if (name === 'neura:logWorkflowRun') {
        state.runs.push(args)
        return args
      }
      throw new Error(`Unexpected mutation: ${name}`)
    },
  )

  const client: ConvexClientLike = {
    query: query as unknown as ConvexClientLike['query'],
    mutation: mutation as unknown as ConvexClientLike['mutation'],
  }

  return { client, query, mutation, state }
}

describe('slugifyWorkflowName', () => {
  it('produces valid 3-64 char lowercase alphanumeric-hyphen slugs', () => {
    expect(slugifyWorkflowName('Switchboard Keyboard Research')).toBe(
      'switchboard-keyboard-research',
    )
    expect(slugifyWorkflowName('  My  Cool!! Workflow #42  ')).toBe('my-cool-workflow-42')
    expect(slugifyWorkflowName('AI')).toBe('ai-wf')
    expect(slugifyWorkflowName('!!!')).toBe('neura-workflow')
    expect(slugifyWorkflowName('a'.repeat(100)).length).toBeLessThanOrEqual(64)
  })
})

describe('NeuraConvexBridge', () => {
  it('supports PrivateSync review -> backup -> restore (restored memory starts approved: false) -> delete cloud copy', async () => {
    const workflows = new WorkflowStore(null)
    const memories = new MemoryStore(null)
    const { client, state } = createMockConvexClient()

    const savedWf = workflows.save(makeSampleWorkflow())
    const savedMem = memories.save({
      category: 'preference',
      title: 'Browser preference',
      content: 'Prefer Brave Browser for research workflows.',
      approved: true,
    })

    const bridge = new NeuraConvexBridge({
      convexUrl: VALID_CONVEX_URL,
      token: VALID_SESSION_TOKEN,
      workflows,
      memories,
      isCloudBackupEnabled: () => true,
      client,
    })

    // 1. Review local & remote items
    const initialReview = await bridge.reviewBackup()
    expect(initialReview.destination).toBe(VALID_CONVEX_URL)
    expect(initialReview.local.some((i) => i.type === 'workflow' && i.value.id === savedWf.id)).toBe(
      true,
    )
    expect(initialReview.local.some((i) => i.type === 'memory' && i.value.id === savedMem.id)).toBe(
      true,
    )
    expect(initialReview.remote).toHaveLength(0)

    // 2. Backup workflow & memory to cloud
    const wfBackup = await bridge.transferBackup('backup', 'workflow', savedWf.id)
    expect(wfBackup.message).toMatch(/backed up/i)
    const memBackup = await bridge.transferBackup('backup', 'memory', savedMem.id)
    expect(memBackup.message).toMatch(/backed up/i)
    expect(state.workflows.has(savedWf.id)).toBe(true)
    expect(state.memories.has(savedMem.id)).toBe(true)

    // 3. Delete local copies, review remote, and restore both
    workflows.delete(savedWf.id)
    memories.delete(savedMem.id)
    expect(memories.list()).toHaveLength(0)

    const remoteReview = await bridge.reviewBackup()
    expect(remoteReview.remote).toHaveLength(2)

    const wfRestore = await bridge.transferBackup('restore', 'workflow', savedWf.id)
    expect(wfRestore.message).toMatch(/restored/i)
    const memRestore = await bridge.transferBackup('restore', 'memory', savedMem.id)
    expect(memRestore.message).toMatch(/restored/i)

    const restoredMemories = memories.list()
    expect(restoredMemories).toHaveLength(1)
    // Restored memory MUST start unapproved for safety review
    expect(restoredMemories[0]!.approved).toBe(false)
    expect(restoredMemories[0]!.title).toBe('Browser preference')

    // 4. Re-review and delete cloud copies
    await bridge.reviewBackup()
    const wfDelete = await bridge.transferBackup('delete', 'workflow', savedWf.id)
    expect(wfDelete.message).toMatch(/deleted/i)
    const memDelete = await bridge.transferBackup('delete', 'memory', savedMem.id)
    expect(memDelete.message).toMatch(/deleted/i)
    expect(state.workflows.size).toBe(0)
    expect(state.memories.size).toBe(0)
  })

  it('rejects backing up when localOnly is true (cloud backup disabled) and rejects sensitive API keys', async () => {
    const workflows = new WorkflowStore(null)
    const memories = new MemoryStore(null)
    const { client, mutation } = createMockConvexClient()

    let localOnly = true
    const bridge = new NeuraConvexBridge({
      convexUrl: VALID_CONVEX_URL,
      token: VALID_SESSION_TOKEN,
      workflows,
      memories,
      isCloudBackupEnabled: () => !localOnly,
      client,
    })

    // Local-only blocks review and transfer and run logging
    await expect(bridge.reviewBackup()).rejects.toThrow(/local-only/i)
    const runLogResult = await bridge.logWorkflowRun({
      workflowId: 'wf-clean-demo',
      runId: 'run-1',
      status: 'completed',
      variables: {},
      completedSteps: 2,
      totalSteps: 2,
      summary: 'Done',
      startedAt: 1000,
      finishedAt: 2000,
    })
    expect(runLogResult).toBeNull()
    expect(mutation).not.toHaveBeenCalled()

    // Turn off local-only and attempt to back up a workflow containing a sensitive API key
    localOnly = false
    const secretWf = workflows.save(
      makeSampleWorkflow({
        id: 'wf-secret-leak',
        name: 'Leaky Workflow',
        description: 'Uses AIzaSyD1234567890abcdefghijklmno123456 directly',
      }),
    )

    await bridge.reviewBackup()
    await expect(bridge.transferBackup('backup', 'workflow', secretWf.id)).rejects.toThrow(
      /sensitive data/i,
    )
    expect(mutation).not.toHaveBeenCalled()
  })

  it('merges cloud marketplace entries with curated templates and preserves real downloads and averageRating', async () => {
    const workflows = new WorkflowStore(null)
    const memories = new MemoryStore(null)
    const { client, state } = createMockConvexClient()

    // Cloud entry overriding a curated template by slug + a brand-new community workflow
    const overrideWf = makeSampleWorkflow({
      id: 'tpl-keyboard-research',
      name: 'Switchboard Keyboard Research',
      description: 'Updated cloud version of Switchboard Keyboard Research.',
      version: 3,
      author: 'Community Pro',
    })
    state.marketplace.set('tpl-keyboard-research', {
      slug: 'tpl-keyboard-research',
      name: overrideWf.name,
      description: overrideWf.description,
      category: overrideWf.category,
      author: 'Community Pro',
      version: 3,
      permissions: overrideWf.permissions,
      workflowJson: JSON.stringify(overrideWf),
      downloads: 42,
      ratingSum: 19,
      ratingCount: 4,
      averageRating: 4.75,
      publishedAt: 1_760_000_200_000,
      updatedAt: 1_760_000_300_000,
    })

    const communityWf = makeSampleWorkflow({
      id: 'github-issue-triage',
      name: 'GitHub Issue Triage',
      author: 'DevOps Guild',
      version: 2,
    })
    state.marketplace.set('github-issue-triage', {
      slug: 'github-issue-triage',
      name: communityWf.name,
      description: communityWf.description,
      category: communityWf.category,
      author: 'DevOps Guild',
      version: 2,
      permissions: communityWf.permissions,
      workflowJson: JSON.stringify(communityWf),
      downloads: 18,
      ratingSum: 23,
      ratingCount: 5,
      averageRating: 4.6,
      publishedAt: 1_760_000_400_000,
      updatedAt: 1_760_000_500_000,
    })

    const bridge = new NeuraConvexBridge({
      convexUrl: VALID_CONVEX_URL,
      token: VALID_SESSION_TOKEN,
      workflows,
      memories,
      isCloudBackupEnabled: () => true,
      client,
    })

    const merged = await bridge.listMarketplace(CURATED_WORKFLOWS)

    // Total = 2 cloud entries + (CURATED_WORKFLOWS.length - 1 overridden)
    expect(merged).toHaveLength(CURATED_WORKFLOWS.length + 1)

    const overridden = merged.find((w) => w.id === 'tpl-keyboard-research')
    expect(overridden).toBeDefined()
    expect(overridden?.author).toBe('Community Pro')
    expect(overridden?.version).toBe(3)
    expect(overridden?.runCount).toBe(42)
    expect(overridden?.rating).toBe(4.75)

    const community = merged.find((w) => w.id === 'github-issue-triage')
    expect(community).toBeDefined()
    expect(community?.runCount).toBe(18)
    expect(community?.rating).toBe(4.6)

    // Remaining curated entries stay present
    expect(merged.some((w) => w.id === 'tpl-folder-organizer')).toBe(true)
  })

  it('validates and publishes clean workflows while rejecting workflows containing secret keys', async () => {
    const workflows = new WorkflowStore(null)
    const memories = new MemoryStore(null)
    const { client, mutation } = createMockConvexClient()

    const bridge = new NeuraConvexBridge({
      convexUrl: VALID_CONVEX_URL,
      token: VALID_SESSION_TOKEN,
      workflows,
      memories,
      isCloudBackupEnabled: () => true,
      client,
    })

    const clean = makeSampleWorkflow({ name: 'Daily PR Review Helper' })
    const published = await bridge.publishWorkflow(clean, 'Ayush K')
    expect(published).toEqual({
      slug: 'daily-pr-review-helper',
      name: 'Daily PR Review Helper',
      version: 1,
    })

    const withOpenAiSecret = makeSampleWorkflow({
      name: 'Secret Workflow',
      description: 'Token sk-live-1234567890abcdefghijklmnop embedded',
    })
    await expect(bridge.publishWorkflow(withOpenAiSecret)).rejects.toThrow(/sensitive data/i)

    const withGeminiSecretInVar = makeSampleWorkflow({
      name: 'Another Secret Workflow',
      variables: [
        {
          key: 'query',
          label: 'Query',
          defaultValue: 'AIzaSyA1234567890abcdefghijklmno12345',
        },
      ],
    })
    await expect(bridge.publishWorkflow(withGeminiSecretInVar)).rejects.toThrow(/sensitive data/i)

    // Only the clean workflow triggered a publish mutation
    expect(mutation).toHaveBeenCalledTimes(1)
  })

  it('validates 1..5 rating range and returns updated averageRating', async () => {
    const workflows = new WorkflowStore(null)
    const memories = new MemoryStore(null)
    const { client } = createMockConvexClient()

    const bridge = new NeuraConvexBridge({
      convexUrl: VALID_CONVEX_URL,
      token: VALID_SESSION_TOKEN,
      workflows,
      memories,
      isCloudBackupEnabled: () => true,
      client,
    })

    const wf = makeSampleWorkflow({ name: 'Rating Target Workflow' })
    const published = await bridge.publishWorkflow(wf)

    // Invalid ratings rejected before hitting Convex
    await expect(bridge.rateWorkflow(published.slug, 0)).rejects.toThrow(/1 and 5/i)
    await expect(bridge.rateWorkflow(published.slug, 6)).rejects.toThrow(/1 and 5/i)
    await expect(bridge.rateWorkflow(published.slug, 3.5)).rejects.toThrow(/1 and 5/i)

    const first = await bridge.rateWorkflow(published.slug, 5)
    expect(first).toEqual({
      slug: published.slug,
      averageRating: 5,
      ratingCount: 1,
    })

    const second = await bridge.rateWorkflow(published.slug, 4)
    expect(second).toEqual({
      slug: published.slug,
      averageRating: 4.5,
      ratingCount: 2,
    })
  })
})
