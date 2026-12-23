import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export const steps = v.array(
  v.union(
    v.object({ op: v.literal('load'), source: v.literal('active') }),
    v.object({ op: v.literal('filter'), status: v.literal('paid') }),
    v.object({ op: v.literal('hide'), column: v.literal('internal_note') }),
    v.object({ op: v.literal('group'), by: v.union(v.literal('region'), v.literal('channel')) }),
    v.object({ op: v.literal('chart'), kind: v.literal('bar') }),
    v.object({ op: v.literal('preview') }),
  ),
)

export const recipe = v.object({
  name: v.string(),
  version: v.number(),
  steps,
  updatedAt: v.number(),
})

export default defineSchema({
  workflows: defineTable({
    sessionHash: v.string(),
    ...recipe.fields,
  })
    .index('by_session', ['sessionHash'])
    .index('by_updated', ['updatedAt']),
  voiceQuota: defineTable({
    utcDay: v.number(),
    daily: v.number(),
    nextAt: v.number(),
  }),
})
