// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { expect, it } from 'vitest'
import { api, internal } from '../convex/_generated/api'
import schema from '../convex/schema'
import { RECIPE_TTL_MS, type Step } from '../src/recipe'

const modules = import.meta.glob('../convex/**/*.ts')
const workflows = api.workflows
const token = 'a'.repeat(64)
const other = 'b'.repeat(64)
const steps: Step[] = [
  { op: 'load', source: 'active' },
  { op: 'filter', status: 'paid' },
  { op: 'hide', column: 'internal_note' },
  { op: 'group', by: 'region' },
  { op: 'chart', kind: 'bar' },
  { op: 'preview' },
]
const first = { token, name: '  Daily   sales  ', steps, expectedVersion: null }

it('stores a recipe without exposing session identifiers or storing raw tokens', async () => {
  const t = convexTest(schema, modules)
  const saved = await t.mutation(workflows.save, first)
  expect(saved).toEqual({ name: 'Daily sales', steps, version: 1, updatedAt: expect.any(Number) })
  expect(await t.query(workflows.get, { token })).toEqual(saved)
  const row = await t.run((ctx) => ctx.db.query('workflows').unique())
  expect(row?.sessionHash).toMatch(/^[a-f0-9]{64}$/)
  expect(JSON.stringify(row)).not.toContain(token)
})

it('isolates reads, overwrites and reset by session', async () => {
  const t = convexTest(schema, modules)
  const saved = await t.mutation(workflows.save, first)
  expect(await t.query(workflows.get, { token: other })).toBeNull()
  await expect(
    t.mutation(workflows.save, { ...first, token: other, expectedVersion: 1 }),
  ).rejects.toThrow()
  await t.mutation(workflows.save, { ...first, token: other })
  await t.mutation(workflows.reset, { token: other })
  expect(await t.query(workflows.get, { token: other })).toBeNull()
  expect(await t.query(workflows.get, { token })).toEqual(saved)
})

it('requires explicit replacement and rejects stale saves', async () => {
  const t = convexTest(schema, modules)
  await t.mutation(workflows.save, first)
  await expect(t.mutation(workflows.save, first)).rejects.toThrow(/changed/)
  const next = { ...first, name: 'Revised', expectedVersion: 1 }
  const saved = await t.mutation(workflows.save, next)
  expect(saved.version).toBe(2)
  await expect(t.mutation(workflows.save, next)).rejects.toThrow(/changed/)
  expect(await t.query(workflows.get, { token })).toEqual(saved)
})

it('lets only one competing tab create the initial recording', async () => {
  const t = convexTest(schema, modules)
  const results = await Promise.allSettled([
    t.mutation(workflows.save, first),
    t.mutation(workflows.save, { ...first, name: 'Other tab' }),
  ])
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect(await t.query(workflows.get, { token })).toMatchObject({ version: 1 })
})

it('enforces session, order and name constraints even for direct mutation calls', async () => {
  const t = convexTest(schema, modules)
  for (const patch of [{ token: 'guest' }, { name: ' ' }, { steps: steps.slice(1) }, { steps: [] }])
    await expect(t.mutation(workflows.save, { ...first, ...patch })).rejects.toThrow()
  expect(await t.run((ctx) => ctx.db.query('workflows').first())).toBeNull()
})

it('purges only expired rows and rejects stale updates after expiry', async () => {
  const t = convexTest(schema, modules)
  await t.mutation(workflows.save, first)
  await t.run(async (ctx) => {
    const row = await ctx.db.query('workflows').unique()
    if (!row) throw new Error('Missing fixture')
    await ctx.db.patch('workflows', row._id, { updatedAt: Date.now() - RECIPE_TTL_MS - 1000 })
  })
  const recent = await t.mutation(workflows.save, { ...first, token: other })
  await t.mutation(internal.workflows.removeExpired, {})
  expect(await t.query(workflows.get, { token })).toBeNull()
  await expect(t.mutation(workflows.save, { ...first, expectedVersion: 1 })).rejects.toThrow(/expired/)
  expect(await t.query(workflows.get, { token: other })).toEqual(recent)
})
