import { ConvexError, v } from 'convex/values'
import { RECIPE_TTL_MS, validateName, validateSteps, type Recipe } from '../src/recipe'
import { internalMutation, mutation, query, type QueryCtx } from './_generated/server'
import { recipe, steps } from './schema'

async function sessionHash(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) throw new ConvexError('Invalid demo session.')
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function lookup(ctx: QueryCtx, hash: string) {
  // One demo workflow per session, irrespective of its name.
  return ctx.db
    .query('workflows')
    .withIndex('by_session', (q) => q.eq('sessionHash', hash))
    .unique()
}

export const get = query({
  args: { token: v.string() },
  returns: v.union(recipe, v.null()),
  handler: async (ctx, { token }) => {
    const row = await lookup(ctx, await sessionHash(token))
    // The cron removes old rows so an open tab gets a reactive update too.
    if (!row) return null
    const { name, version, steps, updatedAt } = row
    return { name, version, steps, updatedAt }
  },
})

export const save = mutation({
  args: {
    token: v.string(),
    name: v.string(),
    steps,
    expectedVersion: v.union(v.number(), v.null()),
  },
  returns: recipe,
  handler: async (ctx, args) => {
    const hash = await sessionHash(args.token)
    const row = await lookup(ctx, hash)
    const updatedAt = Date.now()
    // Compare and replace in the same transaction. A stale tab may never
    // silently replace a newer recording, even after a network retry.
    const version = row?.version ?? null
    if (args.expectedVersion !== version) {
      throw new ConvexError('The saved workflow changed or expired. Review it before saving again.')
    }

    let next: Recipe
    try {
      next = {
        name: validateName(args.name),
        steps: validateSteps(args.steps),
        version: (version ?? 0) + 1,
        updatedAt,
      }
    } catch (error) {
      throw new ConvexError(error instanceof Error ? error.message : 'Invalid workflow.')
    }
    const document = { ...next, sessionHash: hash }
    if (row) await ctx.db.replace('workflows', row._id, document)
    else await ctx.db.insert('workflows', document)
    return next
  },
})

export const reset = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, { token }) => {
    const row = await lookup(ctx, await sessionHash(token))
    if (row) await ctx.db.delete('workflows', row._id)
    return null
  },
})

export const removeExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query('workflows')
      .withIndex('by_updated', (q) => q.lte('updatedAt', Date.now() - RECIPE_TTL_MS))
      .take(200)
    await Promise.all(rows.map((row) => ctx.db.delete('workflows', row._id)))
    return null
  },
})
