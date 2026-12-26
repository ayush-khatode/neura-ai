import { createHash, randomUUID } from 'node:crypto'
import type { ConvexHttpClient } from 'convex/browser'
import { api } from '../../convex/_generated/api'
import { containsSensitiveData, type MemoryStore } from './memoryStore'
import { parseImportedWorkflow, type WorkflowStore } from './workflowEngine'
import type { MemoryItem, WorkflowDefinition } from './types'

export type BackupItem =
  | { type: 'workflow'; value: WorkflowDefinition }
  | { type: 'memory'; value: MemoryItem }

export type BackupList = { destination: string; local: BackupItem[]; remote: BackupItem[] }
export type Transfer = 'backup' | 'restore' | 'delete'
type Local = { workflows: WorkflowStore; memories: MemoryStore }
type Client = Pick<ConvexHttpClient, 'query' | 'mutation'>

export function backupEndpoint(url: string): string {
  const target = new URL(url)
  if (target.protocol !== 'https:' || !target.hostname.endsWith('.convex.cloud') ||
    target.username || target.password || target.port || target.pathname !== '/' || target.search || target.hash) {
    throw new Error('Cloud backup requires a hosted HTTPS Convex deployment URL.')
  }
  return target.origin
}

function itemKey(item: BackupItem) {
  return item.type + '/' + item.value.id
}

export class PrivateSync {
  private reviewed = new Map<string, { item: BackupItem; side: 'local' | 'remote'; fingerprint: string }>()
  constructor(private readonly db: Client, private readonly token: string, private readonly stores: Local,
    private readonly enabled: () => boolean) {}

  private requireEnabled() {
    if (!this.enabled()) throw new Error('Turn off local-only storage to access private backup.')
  }

  private local(): BackupItem[] {
    return [
      ...this.stores.workflows.list().filter(w => w.source !== 'template').map(value => ({type:'workflow' as const, value})),
      ...this.stores.memories.list({approvedOnly:true}).map(value => ({type:'memory' as const, value})),
    ]
  }

  async review(destination: string): Promise<BackupList> {
    this.requireEnabled()
    const [workflows, memories] = await Promise.all([
      this.db.query(api.neura.listWorkflows, {token:this.token}),
      this.db.query(api.neura.listMemories, {token:this.token}),
    ])
    this.requireEnabled()
    const remote: BackupItem[] = [
      ...workflows.map(({workflowId, ...fields}) => ({type:'workflow' as const,value:{ ...fields, id:workflowId }})),
      ...memories.map(({memoryId,...fields}) => ({type:'memory' as const,value:{ ...fields,id:memoryId }})),
    ]
    const local=this.local()
    this.reviewed.clear()
    for (const side of ['local','remote'] as const) {
      for(const item of side === 'local' ? local : remote) {
        this.reviewed.set(side + '/' + itemKey(item), {side,item,fingerprint:digest(item)})
      }
    }
    return {destination,local,remote}
  }

  async transfer(direction: Transfer, type: BackupItem['type'], id: string) {
    this.requireEnabled()
    const side = direction === 'backup' ? 'local' : 'remote'
    const key = side + '/' + type + '/' + id
    const reviewed=this.reviewed.get(key)
    this.reviewed.delete(key)
    if (!reviewed) throw new Error('Refresh the list and review this item first.')
    const { item }=reviewed
    if(direction==='delete'){
      const deleted=type==='workflow'
        ? await this.db.mutation(api.neura.deleteWorkflow,{token:this.token,workflowId:id})
        : await this.db.mutation(api.neura.deleteMemory,{token:this.token,memoryId:id})
      return deleted ? 'Cloud copy deleted.' : 'The cloud copy was already absent.'
    }
    if(direction==='backup'){
      const current=this.local().find(i=>itemKey(i)===itemKey(item))
      if(!current||digest(current)!==reviewed.fingerprint)throw new Error('Local item changed. Review it again.')
      if(hasSensitiveString(item.value))throw new Error('Sensitive data detected. Remove it before backing up.')
      if(item.type==='workflow'){
        const {id:workflowId,updatedAt:_updatedAt,rating:_rating,...fields}=item.value
        await this.db.mutation(api.neura.saveWorkflow,{token:this.token,workflow:{workflowId,...fields}})
      }else{
        const {category,title,content,approved,source}=item.value
        await this.db.mutation(api.neura.saveMemory,{token:this.token,memoryId:id,category,title,content,approved,source})
      }
      return 'Selected item backed up.'
    }
    if(hasSensitiveString(item.value))throw new Error('Sensitive data detected in cloud copy.')
    // Always save a new local identity; another open window may have edited the original.
    if(item.type==='workflow'){
      const restored=parseImportedWorkflow(JSON.stringify({...item.value,id:'wf-'+randomUUID(),runCount:0}))
      this.stores.workflows.save(restored)
    }else{
      const {category,title,content,source}=item.value
      this.stores.memories.save({category,title,content,source,approved:false})
    }
    return item.type==='memory' ? 'Restored a new local memory. Review it before approving it for planning.' : 'Restored a new local workflow.'
  }
}

function hasSensitiveString(value: unknown): boolean {
  if (typeof value === 'string') return containsSensitiveData(value)
  return typeof value==='object' && value!==null && Object.values(value).some(hasSensitiveString)
}
function digest(item:BackupItem){return createHash('sha256').update(JSON.stringify(item)).digest('hex')}
