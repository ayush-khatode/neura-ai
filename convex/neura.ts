import { ConvexError, v } from 'convex/values'
import { containsSensitiveData, redactSensitiveData } from '../desktop/core/memoryStore'
import { parseImportedWorkflow } from '../desktop/core/workflowEngine'
import { mutation, query } from './_generated/server'
import {
  neuraCategory,
  neuraMemoryCategory,
  neuraMemorySource,
  neuraRunStatus,
  neuraSource,
  neuraStep,
  neuraSurface,
  neuraVariable,
} from './schema'

async function hashSessionToken(token: string): Promise<string> {
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(token)) {
    throw new ConvexError('Invalid session token.')
  }
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function generateId(prefix: string): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14)
  return `${prefix}-${raw}`
}

const workflowPublicValidator = v.object({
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

const workflowInputValidator = v.object({
  workflowId: v.string(),
  name: v.string(),
  description: v.string(),
  surface: neuraSurface,
  targetUrl: v.optional(v.string()),
  category: neuraCategory,
  version: v.optional(v.number()),
  author: v.string(),
  permissions: v.array(v.string()),
  variables: v.array(neuraVariable),
  steps: v.array(neuraStep),
  runCount: v.optional(v.number()),
  source: neuraSource,
  createdAt: v.optional(v.number()),
})

const runPublicValidator = v.object({
  workflowId: v.string(),
  runId: v.string(),
  status: neuraRunStatus,
  variablesJson: v.string(),
  completedSteps: v.number(),
  totalSteps: v.number(),
  summary: v.string(),
  startedAt: v.number(),
  finishedAt: v.number(),
})

const memoryPublicValidator = v.object({
  memoryId: v.string(),
  category: neuraMemoryCategory,
  title: v.string(),
  content: v.string(),
  approved: v.boolean(),
  source: neuraMemorySource,
  createdAt: v.number(),
  updatedAt: v.number(),
})

const marketplacePublicValidator = v.object({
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
  averageRating: v.number(),
  publishedAt: v.number(),
  updatedAt: v.number(),
})

function computeAverageRating(ratingSum: number, ratingCount: number): number {
  if (ratingCount <= 0) return 0
  return Math.round((ratingSum / ratingCount) * 100) / 100
}

export const listWorkflows = query({
  args: { token: v.string() },
  returns: v.array(workflowPublicValidator),
  handler: async (ctx, args) => {
    const sessionHash = await hashSessionToken(args.token)
    const rows = await ctx.db
      .query('neuraWorkflows')
      .withIndex('by_session', (q) => q.eq('sessionHash', sessionHash))
      .take(100)

    return rows
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((row) => ({
        workflowId: row.workflowId,
        name: row.name,
        description: row.description,
        surface: row.surface,
        targetUrl: row.targetUrl,
        category: row.category,
        version: row.version,
        author: row.author,
        permissions: row.permissions,
        variables: row.variables,
        steps: row.steps,
        runCount: row.runCount,
        source: row.source,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }))
  },
})

export const saveWorkflow = mutation({
  args: {
    token: v.string(),
    workflow: workflowInputValidator,
  },
  returns: workflowPublicValidator,
  handler: async (ctx, args) => {
    const sessionHash = await hashSessionToken(args.token)
    const now = Date.now()
    const rawWorkflowId = args.workflow.workflowId.trim()
    if (!/^[a-zA-Z0-9_-]{3,80}$/.test(rawWorkflowId)) {
      throw new ConvexError('Invalid workflowId.')
    }

    let validated
    try {
      validated = parseImportedWorkflow(
        JSON.stringify({
          id: rawWorkflowId,
          name: args.workflow.name,
          description: args.workflow.description,
          surface: args.workflow.surface,
          targetUrl: args.workflow.targetUrl,
          category: args.workflow.category,
          version: args.workflow.version ?? 1,
          author: args.workflow.author,
          permissions: args.workflow.permissions,
          variables: args.workflow.variables,
          steps: args.workflow.steps,
          createdAt: args.workflow.createdAt ?? now,
          updatedAt: now,
          runCount: args.workflow.runCount ?? 0,
          source: args.workflow.source,
        }),
      )
    } catch (error) {
      throw new ConvexError(error instanceof Error ? error.message : 'Invalid workflow definition.')
    }

    const existing = await ctx.db
      .query('neuraWorkflows')
      .withIndex('by_session_workflow', (q) =>
        q.eq('sessionHash', sessionHash).eq('workflowId', rawWorkflowId),
      )
      .unique()

    const doc = {
      sessionHash,
      workflowId: rawWorkflowId,
      name: validated.name,
      description: validated.description,
      surface: validated.surface,
      targetUrl: validated.targetUrl,
      category: validated.category,
      version: existing ? Math.max(existing.version + 1, validated.version) : validated.version,
      author: validated.author,
      permissions: validated.permissions,
      variables: validated.variables,
      steps: validated.steps,
      runCount: existing ? Math.max(existing.runCount, validated.runCount) : validated.runCount,
      source: args.workflow.source,
      createdAt: existing ? existing.createdAt : validated.createdAt,
      updatedAt: now,
    }

    if (existing) {
      await ctx.db.replace('neuraWorkflows', existing._id, doc)
    } else {
      await ctx.db.insert('neuraWorkflows', doc)
    }

    const { sessionHash: _hidden, ...publicDoc } = doc
    return publicDoc
  },
})

export const deleteWorkflow = mutation({
  args: {
    token: v.string(),
    workflowId: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const sessionHash = await hashSessionToken(args.token)
    const existing = await ctx.db
      .query('neuraWorkflows')
      .withIndex('by_session_workflow', (q) =>
        q.eq('sessionHash', sessionHash).eq('workflowId', args.workflowId),
      )
      .unique()
    if (!existing) return false
    await ctx.db.delete('neuraWorkflows', existing._id)
    return true
  },
})

export const logWorkflowRun = mutation({
  args: {
    token: v.string(),
    workflowId: v.string(),
    runId: v.string(),
    status: neuraRunStatus,
    variablesJson: v.string(),
    completedSteps: v.number(),
    totalSteps: v.number(),
    summary: v.string(),
    startedAt: v.number(),
    finishedAt: v.number(),
  },
  returns: runPublicValidator,
  handler: async (ctx, args) => {
    const sessionHash = await hashSessionToken(args.token)
    const safeVariablesJson = redactSensitiveData(args.variablesJson).slice(0, 4000)
    const safeSummary = redactSensitiveData(args.summary).slice(0, 1000)

    const record = {
      sessionHash,
      workflowId: args.workflowId,
      runId: args.runId,
      status: args.status,
      variablesJson: safeVariablesJson,
      completedSteps: Math.max(0, Math.floor(args.completedSteps)),
      totalSteps: Math.max(0, Math.floor(args.totalSteps)),
      summary: safeSummary,
      startedAt: args.startedAt,
      finishedAt: args.finishedAt,
    }
    await ctx.db.insert('neuraWorkflowRuns', record)

    const workflow = await ctx.db
      .query('neuraWorkflows')
      .withIndex('by_session_workflow', (q) =>
        q.eq('sessionHash', sessionHash).eq('workflowId', args.workflowId),
      )
      .unique()
    if (workflow) {
      await ctx.db.patch('neuraWorkflows', workflow._id, {
        runCount: workflow.runCount + 1,
        updatedAt: Date.now(),
      })
    }

    const { sessionHash: _hidden, ...publicRun } = record
    return publicRun
  },
})

export const listMemories = query({
  args: {
    token: v.string(),
    category: v.optional(neuraMemoryCategory),
    approvedOnly: v.optional(v.boolean()),
  },
  returns: v.array(memoryPublicValidator),
  handler: async (ctx, args) => {
    const sessionHash = await hashSessionToken(args.token)
    const rows = await ctx.db
      .query('neuraMemories')
      .withIndex('by_session', (q) => q.eq('sessionHash', sessionHash))
      .take(100)

    return rows
      .filter((row) => {
        if (args.category && row.category !== args.category) return false
        if (args.approvedOnly && !row.approved) return false
        return true
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((row) => ({
        memoryId: row.memoryId,
        category: row.category,
        title: row.title,
        content: row.content,
        approved: row.approved,
        source: row.source,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }))
  },
})

export const saveMemory = mutation({
  args: {
    token: v.string(),
    memoryId: v.optional(v.string()),
    category: neuraMemoryCategory,
    title: v.string(),
    content: v.string(),
    approved: v.boolean(),
    source: v.optional(neuraMemorySource),
  },
  returns: memoryPublicValidator,
  handler: async (ctx, args) => {
    const sessionHash = await hashSessionToken(args.token)
    const title = args.title.trim()
    const content = args.content.trim()
    if (!title || title.length > 160) {
      throw new ConvexError('Memory title must be between 1 and 160 characters.')
    }
    if (!content || content.length > 4000) {
      throw new ConvexError('Memory content must be between 1 and 4000 characters.')
    }
    if (containsSensitiveData(title) || containsSensitiveData(content)) {
      throw new ConvexError(
        'Cannot save memory containing sensitive data, API keys, passwords, or payment details.',
      )
    }

    const now = Date.now()
    const memoryId = args.memoryId?.trim() || generateId('mem')
    const existing = await ctx.db
      .query('neuraMemories')
      .withIndex('by_session_memory', (q) =>
        q.eq('sessionHash', sessionHash).eq('memoryId', memoryId),
      )
      .unique()

    const doc = {
      sessionHash,
      memoryId,
      category: args.category,
      title,
      content,
      approved: args.approved,
      source: args.source ?? existing?.source ?? 'user',
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    }

    if (existing) {
      await ctx.db.replace('neuraMemories', existing._id, doc)
    } else {
      await ctx.db.insert('neuraMemories', doc)
    }

    const { sessionHash: _hidden, ...publicMemory } = doc
    return publicMemory
  },
})

export const deleteMemory = mutation({
  args: {
    token: v.string(),
    memoryId: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const sessionHash = await hashSessionToken(args.token)
    const existing = await ctx.db
      .query('neuraMemories')
      .withIndex('by_session_memory', (q) =>
        q.eq('sessionHash', sessionHash).eq('memoryId', args.memoryId),
      )
      .unique()
    if (!existing) return false
    await ctx.db.delete('neuraMemories', existing._id)
    return true
  },
})

export const listMarketplace = query({
  args: {
    category: v.optional(neuraCategory),
    query: v.optional(v.string()),
  },
  returns: v.array(marketplacePublicValidator),
  handler: async (ctx, args) => {
    const rows = args.category
      ? await ctx.db
          .query('neuraMarketplace')
          .withIndex('by_category', (q) => q.eq('category', args.category!))
          .order('desc')
          .take(100)
      : await ctx.db.query('neuraMarketplace').take(100)

    const term = args.query?.trim().toLowerCase() ?? ''
    return rows
      .filter((row) => {
        if (!term) return true
        return (
          row.name.toLowerCase().includes(term) ||
          row.description.toLowerCase().includes(term) ||
          row.author.toLowerCase().includes(term) ||
          row.slug.toLowerCase().includes(term)
        )
      })
      .sort((a, b) => b.downloads - a.downloads || b.publishedAt - a.publishedAt)
      .map((row) => ({
        slug: row.slug,
        name: row.name,
        description: row.description,
        category: row.category,
        author: row.author,
        version: row.version,
        permissions: row.permissions,
        workflowJson: row.workflowJson,
        downloads: row.downloads,
        ratingSum: row.ratingSum,
        ratingCount: row.ratingCount,
        averageRating: computeAverageRating(row.ratingSum, row.ratingCount),
        publishedAt: row.publishedAt,
        updatedAt: row.updatedAt,
      }))
  },
})

export const publishToMarketplace = mutation({
  args: {
    slug: v.string(),
    workflowJson: v.string(),
    author: v.optional(v.string()),
  },
  returns: marketplacePublicValidator,
  handler: async (ctx, args) => {
    const slug = args.slug.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(slug)) {
      throw new ConvexError(
        'Marketplace slug must be 3-64 lowercase letters, digits, or hyphens.',
      )
    }

    let parsed
    try {
      parsed = parseImportedWorkflow(args.workflowJson)
    } catch (error) {
      throw new ConvexError(
        error instanceof Error ? error.message : 'Invalid workflow JSON for marketplace.',
      )
    }

    const now = Date.now()
    const normalizedJson = JSON.stringify(parsed)
    const author = args.author?.trim() || parsed.author
    const existing = await ctx.db
      .query('neuraMarketplace')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .unique()

    const doc = {
      slug,
      name: parsed.name,
      description: parsed.description,
      category: parsed.category,
      author,
      version: existing ? existing.version + 1 : parsed.version,
      permissions: parsed.permissions,
      workflowJson: normalizedJson,
      downloads: existing ? existing.downloads : 0,
      ratingSum: existing ? existing.ratingSum : 0,
      ratingCount: existing ? existing.ratingCount : 0,
      publishedAt: existing ? existing.publishedAt : now,
      updatedAt: now,
    }

    if (existing) {
      await ctx.db.replace('neuraMarketplace', existing._id, doc)
    } else {
      await ctx.db.insert('neuraMarketplace', doc)
    }

    return {
      ...doc,
      averageRating: computeAverageRating(doc.ratingSum, doc.ratingCount),
    }
  },
})

export const recordMarketplaceImport = mutation({
  args: { slug: v.string() },
  returns: v.object({
    slug: v.string(),
    downloads: v.number(),
    workflowJson: v.string(),
  }),
  handler: async (ctx, args) => {
    const slug = args.slug.trim().toLowerCase()
    const existing = await ctx.db
      .query('neuraMarketplace')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .unique()
    if (!existing) {
      throw new ConvexError(`Marketplace workflow "${slug}" not found.`)
    }
    const downloads = existing.downloads + 1
    await ctx.db.patch('neuraMarketplace', existing._id, {
      downloads,
      updatedAt: Date.now(),
    })
    return {
      slug: existing.slug,
      downloads,
      workflowJson: existing.workflowJson,
    }
  },
})

export const rateMarketplaceWorkflow = mutation({
  args: {
    slug: v.string(),
    rating: v.number(),
  },
  returns: v.object({
    slug: v.string(),
    ratingSum: v.number(),
    ratingCount: v.number(),
    averageRating: v.number(),
  }),
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.rating) || args.rating < 1 || args.rating > 5) {
      throw new ConvexError('Rating must be an integer between 1 and 5.')
    }
    const slug = args.slug.trim().toLowerCase()
    const existing = await ctx.db
      .query('neuraMarketplace')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .unique()
    if (!existing) {
      throw new ConvexError(`Marketplace workflow "${slug}" not found.`)
    }
    const ratingSum = existing.ratingSum + args.rating
    const ratingCount = existing.ratingCount + 1
    await ctx.db.patch('neuraMarketplace', existing._id, {
      ratingSum,
      ratingCount,
      updatedAt: Date.now(),
    })
    return {
      slug: existing.slug,
      ratingSum,
      ratingCount,
      averageRating: computeAverageRating(ratingSum, ratingCount),
    }
  },
})
