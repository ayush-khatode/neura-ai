import { ConvexHttpClient } from 'convex/browser'
import { api } from '../../convex/_generated/api'
import { containsSensitiveData, type MemoryStore } from './memoryStore'
import {
  PrivateSync,
  backupEndpoint,
  type BackupItem,
  type BackupList,
  type Transfer,
} from './privateSync'
import type { WorkflowDefinition } from './types'
import { parseImportedWorkflow, type WorkflowStore } from './workflowEngine'

export type ConvexClientLike = Pick<ConvexHttpClient, 'query' | 'mutation'>

export type NeuraConvexBridgeOptions = {
  convexUrl: string
  token: string
  workflows: WorkflowStore
  memories: MemoryStore
  isCloudBackupEnabled: () => boolean
  client?: ConvexClientLike
}

export type WorkflowRunLogParams = {
  workflowId: string
  runId: string
  status: 'running' | 'completed' | 'failed' | 'stopped'
  variables?: Record<string, string>
  variablesJson?: string
  completedSteps: number
  totalSteps: number
  summary: string
  startedAt: number
  finishedAt: number
}

function hasSensitiveString(value: unknown): boolean {
  if (typeof value === 'string') return containsSensitiveData(value)
  if (Array.isArray(value)) return value.some(hasSensitiveString)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some(hasSensitiveString)
  }
  return false
}

/**
 * Converts a workflow name into a valid marketplace slug:
 * lowercase alphanumeric + hyphens, 3–64 characters, matching `/^[a-z0-9][a-z0-9-]{2,63}$/`.
 */
export function slugifyWorkflowName(name: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

  let slug = normalized.slice(0, 64).replace(/-+$/g, '')
  if (!slug) {
    return 'neura-workflow'
  }
  if (slug.length < 3) {
    slug = `${slug}-wf`
  }
  return slug.slice(0, 64)
}

export class NeuraConvexBridge {
  readonly destination: string
  private readonly client: ConvexClientLike
  private readonly token: string
  private readonly isCloudBackupEnabled: () => boolean
  private readonly privateSync: PrivateSync

  constructor(options: NeuraConvexBridgeOptions) {
    this.destination = backupEndpoint(options.convexUrl)
    this.token = options.token
    this.isCloudBackupEnabled = options.isCloudBackupEnabled
    this.client = options.client ?? new ConvexHttpClient(this.destination)
    this.privateSync = new PrivateSync(
      this.client,
      this.token,
      { workflows: options.workflows, memories: options.memories },
      this.isCloudBackupEnabled,
    )
  }

  async reviewBackup(): Promise<BackupList> {
    return this.privateSync.review(this.destination)
  }

  async transferBackup(
    direction: Transfer,
    type: BackupItem['type'],
    id: string,
  ): Promise<{ message: string }> {
    const message = await this.privateSync.transfer(direction, type, id)
    return { message }
  }

  async listMarketplace(curatedFallback: WorkflowDefinition[]): Promise<WorkflowDefinition[]> {
    let cloudEntries
    try {
      cloudEntries = await this.client.query(api.neura.listMarketplace, {})
    } catch {
      return curatedFallback.map((wf) => ({ ...wf }))
    }

    const merged: WorkflowDefinition[] = []
    const cloudSlugs = new Set<string>()

    for (const entry of cloudEntries) {
      try {
        const parsed = parseImportedWorkflow(entry.workflowJson)
        const normalizedSlug = entry.slug.trim().toLowerCase()
        cloudSlugs.add(normalizedSlug)
        merged.push({
          ...parsed,
          id: entry.slug,
          author: entry.author,
          version: entry.version,
          runCount: entry.downloads,
          rating: entry.averageRating,
          createdAt: entry.publishedAt ?? parsed.createdAt,
          updatedAt: entry.updatedAt ?? parsed.updatedAt,
        })
      } catch {
        // Skip malformed cloud marketplace entries safely
      }
    }

    for (const curated of curatedFallback) {
      const idSlug = curated.id.trim().toLowerCase()
      const nameSlug = slugifyWorkflowName(curated.name)
      if (!cloudSlugs.has(idSlug) && !cloudSlugs.has(nameSlug)) {
        merged.push({ ...curated })
      }
    }

    return merged
  }

  async publishWorkflow(
    workflow: WorkflowDefinition,
    author?: string,
  ): Promise<{ slug: string; name: string; version: number }> {
    if (hasSensitiveString(workflow)) {
      throw new Error(
        'Cannot publish workflow containing sensitive data, API keys, passwords, or secrets.',
      )
    }

    const validated = parseImportedWorkflow(JSON.stringify(workflow))
    if (hasSensitiveString(validated)) {
      throw new Error(
        'Cannot publish workflow containing sensitive data, API keys, passwords, or secrets.',
      )
    }

    const slug = slugifyWorkflowName(validated.name)
    const cleanAuthor = author?.trim() || validated.author
    const published = await this.client.mutation(api.neura.publishToMarketplace, {
      slug,
      author: cleanAuthor,
      workflowJson: JSON.stringify(validated),
    })

    return {
      slug: published.slug,
      name: published.name,
      version: published.version,
    }
  }

  async recordImport(slug: string): Promise<{
    slug: string
    downloads: number
    workflowJson: string
  }> {
    const normalizedSlug = slug.trim().toLowerCase()
    if (!normalizedSlug) {
      throw new Error('Marketplace slug is required.')
    }
    return this.client.mutation(api.neura.recordMarketplaceImport, {
      slug: normalizedSlug,
    })
  }

  async rateWorkflow(
    slug: string,
    rating: number,
  ): Promise<{ slug: string; averageRating: number; ratingCount: number }> {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new Error('Rating must be an integer between 1 and 5.')
    }
    const normalizedSlug = slug.trim().toLowerCase()
    if (!normalizedSlug) {
      throw new Error('Marketplace slug is required.')
    }
    const result = await this.client.mutation(api.neura.rateMarketplaceWorkflow, {
      slug: normalizedSlug,
      rating,
    })
    return {
      slug: result.slug,
      averageRating: result.averageRating,
      ratingCount: result.ratingCount,
    }
  }

  async logWorkflowRun(params: WorkflowRunLogParams) {
    if (!this.isCloudBackupEnabled()) {
      return null
    }
    const variablesJson = params.variablesJson ?? JSON.stringify(params.variables ?? {})
    return this.client.mutation(api.neura.logWorkflowRun, {
      token: this.token,
      workflowId: params.workflowId,
      runId: params.runId,
      status: params.status,
      variablesJson,
      completedSteps: params.completedSteps,
      totalSteps: params.totalSteps,
      summary: params.summary,
      startedAt: params.startedAt,
      finishedAt: params.finishedAt,
    })
  }
}
