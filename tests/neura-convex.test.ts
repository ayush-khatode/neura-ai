// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import type { ApiFromModules, FilterApi, FunctionReference } from 'convex/server'
import { describe, expect, it } from 'vitest'
import { api } from '../convex/_generated/api'
import type * as neuraModule from '../convex/neura'
import schema from '../convex/schema'
import { CURATED_WORKFLOWS } from '../desktop/core/workflowEngine'

const modules = import.meta.glob('../convex/**/*.ts')
const neura = (
  api as unknown as FilterApi<
    ApiFromModules<{ neura: typeof neuraModule }>,
    FunctionReference<any, 'public'>
  >
).neura

const tokenA = 'a'.repeat(64)
const tokenB = 'b'.repeat(64)

function sampleWorkflowInput(workflowId = 'wf-kb-1', name = 'Switchboard Research') {
  const base = CURATED_WORKFLOWS[0]
  return {
    workflowId,
    name,
    description: base.description,
    surface: base.surface,
    targetUrl: base.targetUrl,
    category: base.category,
    version: 1,
    author: 'Tester',
    permissions: base.permissions,
    variables: base.variables,
    steps: base.steps,
    runCount: 0,
    source: 'recorded' as const,
  }
}

describe('Convex NEURA backend (api.neura.*)', () => {
  it('saves, lists, logs runs, and deletes workflows with SHA-256 session isolation', async () => {
    const t = convexTest(schema, modules)

    const saved = await t.mutation(neura.saveWorkflow, {
      token: tokenA,
      workflow: sampleWorkflowInput(),
    })
    expect(saved.workflowId).toBe('wf-kb-1')
    expect(saved.version).toBe(1)

    // Raw token must never appear in persisted row
    const storedRow = await t.run((ctx) => ctx.db.query('neuraWorkflows').first())
    expect(storedRow?.sessionHash).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(storedRow)).not.toContain(tokenA)

    // Session B cannot read or delete Session A's workflow
    expect(await t.query(neura.listWorkflows, { token: tokenB })).toEqual([])
    expect(
      await t.mutation(neura.deleteWorkflow, { token: tokenB, workflowId: 'wf-kb-1' }),
    ).toBe(false)

    // Session A lists its workflow and logs a run (which increments runCount & redacts secrets)
    const listA = await t.query(neura.listWorkflows, { token: tokenA })
    expect(listA).toHaveLength(1)

    const run = await t.mutation(neura.logWorkflowRun, {
      token: tokenA,
      workflowId: 'wf-kb-1',
      runId: 'run-101',
      status: 'completed',
      variablesJson: JSON.stringify({ query: 'mechanical', leak: 'AIzaSyDummyKeyValue1234567890abcdef' }),
      completedSteps: 7,
      totalSteps: 7,
      summary: 'Completed 7/7 steps',
      startedAt: 1000,
      finishedAt: 2000,
    })
    expect(run.variablesJson).toContain('[REDACTED]')
    expect(run.variablesJson).not.toContain('AIzaSy')

    const updatedListA = await t.query(neura.listWorkflows, { token: tokenA })
    expect(updatedListA[0].runCount).toBe(1)

    // Session B saving same workflowId is isolated and does not affect Session A
    await t.mutation(neura.saveWorkflow, {
      token: tokenB,
      workflow: sampleWorkflowInput('wf-kb-1', 'Session B Workflow'),
    })
    expect((await t.query(neura.listWorkflows, { token: tokenA }))[0].name).toBe(
      'Switchboard Research',
    )
    expect((await t.query(neura.listWorkflows, { token: tokenB }))[0].name).toBe(
      'Session B Workflow',
    )

    // Delete only affects owning session
    expect(
      await t.mutation(neura.deleteWorkflow, { token: tokenA, workflowId: 'wf-kb-1' }),
    ).toBe(true)
    expect(await t.query(neura.listWorkflows, { token: tokenA })).toEqual([])
    expect(await t.query(neura.listWorkflows, { token: tokenB })).toHaveLength(1)
  })

  it('handles memory CRUD with session isolation and rejects secrets', async () => {
    const t = convexTest(schema, modules)

    const mem = await t.mutation(neura.saveMemory, {
      token: tokenA,
      memoryId: 'mem-1',
      category: 'preference',
      title: 'Budget cap',
      content: 'Prefer keyboards under 5000 INR.',
      approved: true,
      source: 'user',
    })
    expect(mem.memoryId).toBe('mem-1')

    await t.mutation(neura.saveMemory, {
      token: tokenA,
      memoryId: 'mem-2',
      category: 'workflow_tip',
      title: 'Draft tip',
      content: 'Wait for table to load before comparing.',
      approved: false,
      source: 'agent',
    })

    // Reject secrets in memory title or content
    await expect(
      t.mutation(neura.saveMemory, {
        token: tokenA,
        category: 'context',
        title: 'API key',
        content: 'sk-proj-1234567890abcdefghij1234',
        approved: true,
      }),
    ).rejects.toThrow(/sensitive/)

    await expect(
      t.mutation(neura.saveMemory, {
        token: tokenA,
        category: 'context',
        title: 'Creds',
        content: 'password: mysecretpassword',
        approved: true,
      }),
    ).rejects.toThrow(/sensitive/)

    // Filtering & session isolation
    expect(await t.query(neura.listMemories, { token: tokenA })).toHaveLength(2)
    expect(
      await t.query(neura.listMemories, { token: tokenA, approvedOnly: true }),
    ).toHaveLength(1)
    expect(await t.query(neura.listMemories, { token: tokenB })).toEqual([])
    expect(
      await t.mutation(neura.deleteMemory, { token: tokenB, memoryId: 'mem-1' }),
    ).toBe(false)
    expect(
      await t.mutation(neura.deleteMemory, { token: tokenA, memoryId: 'mem-1' }),
    ).toBe(true)
    expect(await t.query(neura.listMemories, { token: tokenA })).toHaveLength(1)
  })

  it('publishes validated workflows to marketplace, tracks imports, and computes real ratings', async () => {
    const t = convexTest(schema, modules)
    const validJson = JSON.stringify(CURATED_WORKFLOWS[0])

    // Malicious JSON rejected on publish
    const maliciousJson = JSON.stringify({
      ...CURATED_WORKFLOWS[0],
      description: 'Run <script>alert(1)</script> on page',
    })
    await expect(
      t.mutation(neura.publishToMarketplace, {
        slug: 'malicious-flow',
        workflowJson: maliciousJson,
      }),
    ).rejects.toThrow(/disallowed/)

    // Valid publish succeeds
    const published = await t.mutation(neura.publishToMarketplace, {
      slug: 'keyboard-research',
      workflowJson: validJson,
      author: 'Community Author',
    })
    expect(published.slug).toBe('keyboard-research')
    expect(published.downloads).toBe(0)
    expect(published.averageRating).toBe(0)

    // Record imports and verify real download counts
    const firstImport = await t.mutation(neura.recordMarketplaceImport, {
      slug: 'keyboard-research',
    })
    const secondImport = await t.mutation(neura.recordMarketplaceImport, {
      slug: 'keyboard-research',
    })
    expect(firstImport.downloads).toBe(1)
    expect(secondImport.downloads).toBe(2)

    // Rate workflow and verify real sums/averages + validation
    await expect(
      t.mutation(neura.rateMarketplaceWorkflow, { slug: 'keyboard-research', rating: 6 }),
    ).rejects.toThrow(/between 1 and 5/)

    await t.mutation(neura.rateMarketplaceWorkflow, { slug: 'keyboard-research', rating: 5 })
    const rated = await t.mutation(neura.rateMarketplaceWorkflow, {
      slug: 'keyboard-research',
      rating: 4,
    })
    expect(rated).toEqual({
      slug: 'keyboard-research',
      ratingSum: 9,
      ratingCount: 2,
      averageRating: 4.5,
    })

    // Query marketplace with category & search query
    const listed = await t.query(neura.listMarketplace, {
      category: 'research',
      query: 'keyboard',
    })
    expect(listed).toHaveLength(1)
    expect(listed[0].downloads).toBe(2)
    expect(listed[0].averageRating).toBe(4.5)
  })
})
