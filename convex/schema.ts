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

export const neuraSurface = v.union(v.literal('browser'), v.literal('mac'), v.literal('folder'))

export const neuraCategory = v.union(
  v.literal('research'),
  v.literal('productivity'),
  v.literal('development'),
  v.literal('documents'),
  v.literal('custom'),
)

export const neuraSource = v.union(
  v.literal('recorded'),
  v.literal('imported'),
  v.literal('template'),
)

export const neuraVariable = v.object({
  key: v.string(),
  label: v.string(),
  defaultValue: v.string(),
  description: v.optional(v.string()),
})

export const neuraStep = v.object({
  id: v.string(),
  kind: v.union(
    v.literal('input'),
    v.literal('action'),
    v.literal('condition'),
    v.literal('approval'),
    v.literal('verify'),
  ),
  title: v.string(),
  description: v.string(),
  actionKind: v.optional(
    v.union(
      v.literal('click'),
      v.literal('doubleClick'),
      v.literal('type'),
      v.literal('scroll'),
      v.literal('highlight'),
      v.literal('organize'),
      v.literal('navigate'),
      v.literal('open_app'),
      v.literal('browser_tab'),
      v.literal('browser_search'),
    ),
  ),
  targetLabel: v.optional(v.string()),
  selector: v.optional(v.string()),
  valueTemplate: v.optional(v.string()),
  variableKey: v.optional(v.string()),
  direction: v.optional(v.union(v.literal('up'), v.literal('down'))),
  expectedText: v.optional(v.string()),
  condition: v.optional(v.string()),
  requiresApproval: v.optional(v.boolean()),
  position: v.object({
    x: v.number(),
    y: v.number(),
  }),
})

export const neuraRunStatus = v.union(
  v.literal('running'),
  v.literal('completed'),
  v.literal('failed'),
  v.literal('stopped'),
)

export const neuraMemoryCategory = v.union(
  v.literal('preference'),
  v.literal('instruction'),
  v.literal('workflow_tip'),
  v.literal('context'),
)

export const neuraMemorySource = v.union(v.literal('user'), v.literal('agent'))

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
  neuraWorkflows: defineTable({
    sessionHash: v.string(),
    workflowId: v.string(),
    name: v.string(),
    description: v.string(),
    surface: neuraSurface,
    targetUrl: v.optional(v.string()),
    category: neuraCategory,
    version: v.number(),
    author: v.string(),
    permissions: v.array(v.string()),
    variables: v.array(neuraVariable),
    steps: v.array(neuraStep),
    runCount: v.number(),
    source: neuraSource,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_session', ['sessionHash'])
    .index('by_session_workflow', ['sessionHash', 'workflowId']),
  neuraWorkflowRuns: defineTable({
    sessionHash: v.string(),
    workflowId: v.string(),
    runId: v.string(),
    status: neuraRunStatus,
    variablesJson: v.string(),
    completedSteps: v.number(),
    totalSteps: v.number(),
    summary: v.string(),
    startedAt: v.number(),
    finishedAt: v.number(),
  }).index('by_session', ['sessionHash', 'startedAt']),
  neuraMemories: defineTable({
    sessionHash: v.string(),
    memoryId: v.string(),
    category: neuraMemoryCategory,
    title: v.string(),
    content: v.string(),
    approved: v.boolean(),
    source: neuraMemorySource,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_session', ['sessionHash'])
    .index('by_session_memory', ['sessionHash', 'memoryId']),
  neuraMarketplace: defineTable({
    slug: v.string(),
    name: v.string(),
    description: v.string(),
    category: neuraCategory,
    author: v.string(),
    version: v.number(),
    permissions: v.array(v.string()),
    workflowJson: v.string(),
    downloads: v.number(),
    ratingSum: v.number(),
    ratingCount: v.number(),
    publishedAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_slug', ['slug'])
    .index('by_category', ['category', 'downloads']),
})
