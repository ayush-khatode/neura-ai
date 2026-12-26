import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { WorkflowDefinition, WorkflowVersionSnapshot } from './types'
import { workflowDefinitionSchema } from './workflowEngine'

export const MAX_VERSIONS_PER_WORKFLOW = 15

const workflowVersionSnapshotSchema = z.object({
  workflowId: z.string().trim().min(1).max(80),
  version: z.number().int().min(1).max(10_000),
  savedAt: z.number().finite(),
  note: z.string().max(300),
  snapshot: workflowDefinitionSchema,
})

const persistedVersionFileSchema = z.object({
  version: z.literal(1),
  workflows: z.record(z.string(), z.array(workflowVersionSnapshotSchema)),
})

function cloneWorkflow(workflow: WorkflowDefinition): WorkflowDefinition {
  return {
    ...workflow,
    permissions: [...workflow.permissions],
    variables: workflow.variables.map((v) => ({ ...v })),
    steps: workflow.steps.map((s) => ({ ...s, position: { ...s.position } })),
  }
}

function cloneSnapshot(entry: WorkflowVersionSnapshot): WorkflowVersionSnapshot {
  return {
    workflowId: entry.workflowId,
    version: entry.version,
    savedAt: entry.savedAt,
    note: entry.note,
    snapshot: cloneWorkflow(entry.snapshot),
  }
}

function workflowContentFingerprint(workflow: WorkflowDefinition): string {
  return JSON.stringify({
    name: workflow.name,
    description: workflow.description,
    surface: workflow.surface,
    targetUrl: workflow.targetUrl ?? '',
    category: workflow.category,
    author: workflow.author,
    permissions: workflow.permissions,
    variables: workflow.variables,
    steps: workflow.steps,
    source: workflow.source,
  })
}

function resolveVersionFilePath(rawPath: string): string {
  if (existsSync(rawPath)) {
    try {
      if (statSync(rawPath).isDirectory()) {
        return join(rawPath, 'workflow-versions.json')
      }
    } catch {
      // Fall through to use rawPath directly
    }
  }
  return rawPath
}

export type WorkflowVersionStoreOptions = {
  maxVersionsPerWorkflow?: number
}

export class WorkflowVersionStore {
  private readonly filePath: string
  private readonly maxVersionsPerWorkflow: number
  private versionsByWorkflow = new Map<string, WorkflowVersionSnapshot[]>()

  constructor(filePath: string, options?: WorkflowVersionStoreOptions) {
    this.filePath = resolveVersionFilePath(filePath)
    const configuredMax = options?.maxVersionsPerWorkflow ?? MAX_VERSIONS_PER_WORKFLOW
    this.maxVersionsPerWorkflow =
      Number.isFinite(configuredMax) && configuredMax >= 1
        ? Math.floor(configuredMax)
        : MAX_VERSIONS_PER_WORKFLOW
    this.load()
  }

  load(): Record<string, WorkflowVersionSnapshot[]> {
    this.versionsByWorkflow.clear()
    if (!existsSync(this.filePath)) {
      return {}
    }

    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsedJson: unknown = JSON.parse(raw)
      const parsed = persistedVersionFileSchema.safeParse(parsedJson)
      if (!parsed.success) {
        return {}
      }

      for (const [workflowId, snapshots] of Object.entries(parsed.data.workflows)) {
        const sortedAsc = snapshots
          .filter((item) => item.workflowId === workflowId)
          .sort((a, b) => a.version - b.version || a.savedAt - b.savedAt)
        const pruned =
          sortedAsc.length > this.maxVersionsPerWorkflow
            ? sortedAsc.slice(sortedAsc.length - this.maxVersionsPerWorkflow)
            : sortedAsc
        if (pruned.length > 0) {
          this.versionsByWorkflow.set(workflowId, pruned.map(cloneSnapshot))
        }
      }
    } catch {
      // Ignore corrupt files and start cleanly
      this.versionsByWorkflow.clear()
    }

    const result: Record<string, WorkflowVersionSnapshot[]> = {}
    for (const workflowId of this.versionsByWorkflow.keys()) {
      result[workflowId] = this.listVersions(workflowId)
    }
    return result
  }

  recordSnapshot(workflow: WorkflowDefinition, note?: string): WorkflowVersionSnapshot {
    const validated = workflowDefinitionSchema.parse(workflow)
    const workflowId = validated.id
    const existing = this.versionsByWorkflow.get(workflowId) ?? []
    const latest = existing.length > 0 ? existing[existing.length - 1] : undefined
    const trimmedNote = typeof note === 'string' ? note.trim().slice(0, 300) : ''

    if (
      latest &&
      workflowContentFingerprint(latest.snapshot) === workflowContentFingerprint(validated) &&
      validated.version <= latest.version &&
      (!trimmedNote || trimmedNote === latest.note)
    ) {
      return cloneSnapshot(latest)
    }

    const nextVersion = latest
      ? Math.max(validated.version, latest.version + 1)
      : Math.max(1, validated.version)
    const savedAt = Date.now()
    const snapshotWorkflow: WorkflowDefinition = {
      ...cloneWorkflow(validated),
      version: nextVersion,
    }
    const entry: WorkflowVersionSnapshot = {
      workflowId,
      version: nextVersion,
      savedAt,
      note: trimmedNote || `Saved v${nextVersion}`,
      snapshot: snapshotWorkflow,
    }

    const updated = [...existing, entry]
    const pruned =
      updated.length > this.maxVersionsPerWorkflow
        ? updated.slice(updated.length - this.maxVersionsPerWorkflow)
        : updated

    this.versionsByWorkflow.set(workflowId, pruned)
    this.persist()
    return cloneSnapshot(entry)
  }

  listVersions(workflowId: string): WorkflowVersionSnapshot[] {
    const entries = this.versionsByWorkflow.get(workflowId)
    if (!entries || entries.length === 0) {
      return []
    }
    return entries
      .slice()
      .sort((a, b) => b.version - a.version || b.savedAt - a.savedAt)
      .map(cloneSnapshot)
  }

  restoreVersion(workflowId: string, version: number): WorkflowDefinition {
    const entries = this.versionsByWorkflow.get(workflowId)
    if (!entries || entries.length === 0) {
      throw new Error(`No version history found for workflow "${workflowId}".`)
    }

    const target = entries.find((entry) => entry.version === version)
    if (!target) {
      throw new Error(`Version ${version} not found for workflow "${workflowId}".`)
    }

    const latestVersion = entries.reduce((max, entry) => Math.max(max, entry.version), 0)
    return {
      ...cloneWorkflow(target.snapshot),
      version: latestVersion + 1,
      updatedAt: Date.now(),
    }
  }

  deleteWorkflowVersions(workflowId: string): void {
    const removed = this.versionsByWorkflow.delete(workflowId)
    if (removed) {
      this.persist()
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const workflows: Record<string, WorkflowVersionSnapshot[]> = {}
    for (const [workflowId, entries] of this.versionsByWorkflow.entries()) {
      workflows[workflowId] = entries.map(cloneSnapshot)
    }

    const serialized = JSON.stringify({ version: 1, workflows }, null, 2)
    const tmpPath = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 })
      try {
        chmodSync(tmpPath, 0o600)
      } catch {
        // Ignore chmod errors on filesystems without POSIX permissions
      }
      renameSync(tmpPath, this.filePath)
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // Best-effort cleanup
      }
      throw err
    }
  }
}
