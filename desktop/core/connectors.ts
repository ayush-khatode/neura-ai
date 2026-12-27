import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { containsSensitiveData } from './memoryStore'
import type { ConnectorActionResult, ConnectorId, ConnectorInfo } from './types'

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export type ConnectorConfigInput = {
  token?: string
  webhookUrl?: string
  clear?: boolean
}

export type ConnectorRunInput = {
  id: ConnectorId
  action: string
  params: Record<string, string>
  approved?: boolean
}

export type ConnectorRegistryOptions = {
  fetchImpl?: FetchLike
  reportsDir?: string
  timeoutMs?: number
}

type StoredConnectorConfig = {
  token?: string
  webhookUrl?: string
}

type ConnectorDescriptor = Omit<ConnectorInfo, 'configured'>

const CONNECTOR_CATALOG: ReadonlyArray<ConnectorDescriptor> = [
  {
    id: 'github',
    name: 'GitHub',
    description: 'Search public repositories and inspect repository metadata without authentication.',
    category: 'dev',
    requiresAuth: false,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'search_repos',
        label: 'Search Repositories',
        mutating: false,
        placeholder: 'e.g. electron desktop assistant',
      },
      {
        name: 'get_repo_info',
        label: 'Get Repository Info',
        mutating: false,
        placeholder: 'owner/repo',
      },
    ],
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    description: 'Look up concise topic summaries from Wikipedia REST API with zero setup.',
    category: 'research',
    requiresAuth: false,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'lookup_topic',
        label: 'Lookup Topic',
        mutating: false,
        placeholder: 'e.g. WebAssembly',
      },
    ],
  },
  {
    id: 'local-reports',
    name: 'Local Reports',
    description: 'Save sanitized Markdown reports directly to your local NEURA reports directory.',
    category: 'workspace',
    requiresAuth: false,
    requiresApprovalToWrite: false,
    actions: [
      {
        name: 'save_report',
        label: 'Save Markdown Report',
        mutating: true,
        placeholder: 'filename (letters, numbers, -, _)',
      },
    ],
  },
  {
    id: 'notion',
    name: 'Notion',
    description: 'Search workspace pages and create new Notion pages (approval required for writes).',
    category: 'workspace',
    requiresAuth: true,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'search_pages',
        label: 'Search Pages',
        mutating: false,
        placeholder: 'Search query',
      },
      {
        name: 'create_page',
        label: 'Create Page',
        mutating: true,
        placeholder: 'Page title & parentId',
      },
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Send notifications via an incoming Slack webhook (approval required).',
    category: 'messaging',
    requiresAuth: true,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'post_message',
        label: 'Post Message',
        mutating: true,
        placeholder: 'Message text',
      },
    ],
  },
  {
    id: 'linear',
    name: 'Linear',
    description: 'List engineering issues and create new issues via GraphQL (approval required for writes).',
    category: 'dev',
    requiresAuth: true,
    requiresApprovalToWrite: true,
    actions: [
      {
        name: 'list_issues',
        label: 'List Issues',
        mutating: false,
        placeholder: 'Optional filter text',
      },
      {
        name: 'create_issue',
        label: 'Create Issue',
        mutating: true,
        placeholder: 'Issue title & teamId',
      },
    ],
  },
]

const CATALOG_BY_ID = new Map<ConnectorId, ConnectorDescriptor>(
  CONNECTOR_CATALOG.map((item) => [item.id, item]),
)

const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const SLACK_WEBHOOK_PREFIX = 'https://hooks.slack.com/services/'
const DEFAULT_TIMEOUT_MS = 10_000

export function validateSlackWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed.startsWith(SLACK_WEBHOOK_PREFIX)) {
    throw new Error(`Slack webhook URL must start strictly with ${SLACK_WEBHOOK_PREFIX}`)
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Slack webhook URL is not a valid URL.')
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'hooks.slack.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    !parsed.pathname.startsWith('/services/')
  ) {
    throw new Error(`Slack webhook URL must be a clean HTTPS URL under ${SLACK_WEBHOOK_PREFIX}`)
  }
  const suffix = parsed.pathname.slice('/services/'.length)
  if (!suffix || suffix.includes('..') || !/^[A-Za-z0-9/_-]+$/.test(suffix)) {
    throw new Error('Slack webhook URL path after /services/ is invalid.')
  }
  return trimmed
}

export function sanitizeReportFilename(rawName: string): string {
  const trimmed = rawName.trim()
  if (!trimmed) {
    throw new Error('Report filename is required.')
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0')
  ) {
    throw new Error('Invalid report filename: path traversal characters are not allowed.')
  }
  const withoutExt = trimmed.replace(/\.md$/i, '')
  const sanitized = withoutExt
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64)

  if (!sanitized) {
    throw new Error('Report filename must contain at least one letter or number.')
  }
  return `${sanitized}.md`
}

function makeResult(
  connectorId: ConnectorId,
  action: string,
  ok: boolean,
  summary: string,
  data?: unknown,
): ConnectorActionResult {
  return {
    connectorId,
    action,
    ok,
    summary,
    ...(data !== undefined ? { data } : {}),
    timestamp: Date.now(),
  }
}

export class ConnectorRegistry {
  private readonly fetchImpl: FetchLike
  private readonly reportsDir: string
  private readonly timeoutMs: number
  private readonly configs = new Map<ConnectorId, StoredConnectorConfig>()

  constructor(options: ConnectorRegistryOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.reportsDir = resolve(options.reportsDir ?? resolve(process.cwd(), 'reports'))
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private isConfigured(id: ConnectorId): boolean {
    const desc = CATALOG_BY_ID.get(id)
    if (!desc) return false
    if (!desc.requiresAuth) return true
    const cfg = this.configs.get(id)
    if (!cfg) return false
    if (id === 'slack') return Boolean(cfg.webhookUrl)
    return Boolean(cfg.token)
  }

  list(): ConnectorInfo[] {
    return CONNECTOR_CATALOG.map((desc) => ({
      ...desc,
      actions: desc.actions.map((a) => ({ ...a })),
      configured: this.isConfigured(desc.id),
    }))
  }

  get(id: ConnectorId): ConnectorInfo {
    const desc = CATALOG_BY_ID.get(id)
    if (!desc) {
      throw new Error(`Unknown connector: ${String(id)}`)
    }
    return {
      ...desc,
      actions: desc.actions.map((a) => ({ ...a })),
      configured: this.isConfigured(desc.id),
    }
  }

  configure(id: ConnectorId, config: ConnectorConfigInput): ConnectorInfo {
    const desc = CATALOG_BY_ID.get(id)
    if (!desc) {
      throw new Error(`Unknown connector: ${String(id)}`)
    }
    if (config.clear) {
      this.configs.delete(id)
      return this.get(id)
    }

    const next: StoredConnectorConfig = { ...this.configs.get(id) }

    if (id === 'slack') {
      if (config.webhookUrl !== undefined) {
        next.webhookUrl = validateSlackWebhookUrl(config.webhookUrl)
      }
      if (!next.webhookUrl) {
        throw new Error('Slack connector requires a valid webhookUrl.')
      }
    } else if (id === 'notion' || id === 'linear') {
      if (config.token !== undefined) {
        const trimmed = config.token.trim()
        if (!trimmed) {
          throw new Error(`${desc.name} connector requires a non-empty token.`)
        }
        next.token = trimmed
      }
      if (!next.token) {
        throw new Error(`${desc.name} connector requires a non-empty token.`)
      }
    } else if (config.token !== undefined) {
      const trimmed = config.token.trim()
      if (trimmed) next.token = trimmed
      else delete next.token
    }

    this.configs.set(id, next)
    return this.get(id)
  }

  private async fetchJson(url: string, init?: RequestInit): Promise<{ status: number; ok: boolean; body: unknown; rawText: string }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      })
      const rawText = await response.text()
      let body: unknown = null
      if (rawText) {
        try {
          body = JSON.parse(rawText)
        } catch {
          body = rawText
        }
      }
      return { status: response.status, ok: response.ok, body, rawText }
    } finally {
      clearTimeout(timer)
    }
  }

  async run(input: ConnectorRunInput): Promise<ConnectorActionResult> {
    const { id, action, params = {}, approved } = input
    const desc = CATALOG_BY_ID.get(id)
    if (!desc) {
      return makeResult(id, action, false, `Unknown connector "${String(id)}".`)
    }

    const actionMeta = desc.actions.find((a) => a.name === action)
    if (!actionMeta) {
      return makeResult(id, action, false, `Unknown action "${action}" for connector "${desc.name}".`)
    }

    if (desc.requiresAuth && !this.isConfigured(id)) {
      return makeResult(
        id,
        action,
        false,
        `${desc.name} connector is not configured. Configure credentials before running ${action}.`,
      )
    }

    if (desc.requiresApprovalToWrite && actionMeta.mutating && approved !== true) {
      return makeResult(
        id,
        action,
        false,
        `Approval required before executing mutating action ${id}.${action}.`,
      )
    }

    try {
      switch (id) {
        case 'github':
          return await this.runGitHub(action, params)
        case 'wikipedia':
          return await this.runWikipedia(action, params)
        case 'local-reports':
          return this.runLocalReports(action, params)
        case 'notion':
          return await this.runNotion(action, params)
        case 'slack':
          return await this.runSlack(action, params)
        case 'linear':
          return await this.runLinear(action, params)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return makeResult(id, action, false, `${desc.name} ${action} failed: ${message}`)
    }
  }

  private async runGitHub(action: string, params: Record<string, string>): Promise<ConnectorActionResult> {
    const token = this.configs.get('github')?.token
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'NEURA-Desktop',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }

    if (action === 'search_repos') {
      const query = (params.query ?? params.q ?? '').trim()
      if (!query) {
        return makeResult('github', action, false, 'A search query is required.')
      }
      const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=5`
      const res = await this.fetchJson(url, { method: 'GET', headers })
      if (!res.ok) {
        return makeResult('github', action, false, `GitHub search returned HTTP ${res.status}.`)
      }
      const payload = res.body as {
        total_count?: number
        items?: Array<{
          full_name?: string
          description?: string | null
          stargazers_count?: number
          language?: string | null
          html_url?: string
        }>
      }
      const items = (payload?.items ?? []).slice(0, 5).map((item) => ({
        fullName: item.full_name ?? '',
        description: item.description ?? '',
        stars: item.stargazers_count ?? 0,
        language: item.language ?? null,
        url: item.html_url ?? '',
      }))
      const lines = items.map((r) => `${r.fullName} (★ ${r.stars}) - ${r.url}`)
      const summary =
        items.length > 0
          ? `Found ${items.length} GitHub repositories for "${query}": ${lines.join('; ')}`
          : `No GitHub repositories found for "${query}".`
      return makeResult('github', action, true, summary, {
        totalCount: payload?.total_count ?? items.length,
        items,
      })
    }

    if (action === 'get_repo_info') {
      const repo = (params.repo ?? '').trim()
      if (!GITHUB_REPO_PATTERN.test(repo) || repo.includes('..')) {
        return makeResult(
          'github',
          action,
          false,
          'Repository must be in strict "owner/repo" format.',
        )
      }
      const url = `https://api.github.com/repos/${repo}`
      const res = await this.fetchJson(url, { method: 'GET', headers })
      if (!res.ok) {
        return makeResult('github', action, false, `GitHub repo lookup returned HTTP ${res.status}.`)
      }
      const payload = res.body as {
        full_name?: string
        description?: string | null
        stargazers_count?: number
        forks_count?: number
        open_issues_count?: number
        language?: string | null
        default_branch?: string
        html_url?: string
      }
      const info = {
        fullName: payload?.full_name ?? repo,
        description: payload?.description ?? '',
        stars: payload?.stargazers_count ?? 0,
        forks: payload?.forks_count ?? 0,
        openIssues: payload?.open_issues_count ?? 0,
        language: payload?.language ?? null,
        defaultBranch: payload?.default_branch ?? 'main',
        url: payload?.html_url ?? `https://github.com/${repo}`,
      }
      return makeResult(
        'github',
        action,
        true,
        `${info.fullName} (★ ${info.stars}, forks ${info.forks}): ${info.description || 'No description'} - ${info.url}`,
        info,
      )
    }

    return makeResult('github', action, false, `Unsupported GitHub action: ${action}`)
  }

  private async runWikipedia(
    action: string,
    params: Record<string, string>,
  ): Promise<ConnectorActionResult> {
    if (action !== 'lookup_topic') {
      return makeResult('wikipedia', action, false, `Unsupported Wikipedia action: ${action}`)
    }
    const topic = (params.topic ?? params.query ?? '').trim()
    if (!topic) {
      return makeResult('wikipedia', action, false, 'A Wikipedia topic is required.')
    }
    const encoded = encodeURIComponent(topic.replace(/\s+/g, '_'))
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`
    const res = await this.fetchJson(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'NEURA-Desktop',
      },
    })
    if (res.status === 404) {
      return makeResult('wikipedia', action, false, `No Wikipedia article found for "${topic}".`)
    }
    if (!res.ok) {
      return makeResult('wikipedia', action, false, `Wikipedia lookup returned HTTP ${res.status}.`)
    }
    const payload = res.body as {
      title?: string
      description?: string
      extract?: string
      content_urls?: { desktop?: { page?: string } }
    }
    const title = payload?.title ?? topic
    const extract = (payload?.extract ?? '').trim()
    const pageUrl =
      payload?.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encoded}`
    const data = {
      title,
      description: payload?.description ?? '',
      extract,
      url: pageUrl,
    }
    return makeResult('wikipedia', action, true, `${title}: ${extract || 'No summary available.'}`, data)
  }

  private runLocalReports(action: string, params: Record<string, string>): ConnectorActionResult {
    if (action !== 'save_report') {
      return makeResult('local-reports', action, false, `Unsupported Local Reports action: ${action}`)
    }
    const rawFilename = params.filename ?? params.name ?? params.title ?? ''
    const title = (params.title ?? '').trim()
    const content = (params.content ?? '').trim()

    if (!content) {
      return makeResult('local-reports', action, false, 'Report content is required.')
    }

    if (
      containsSensitiveData(content) ||
      containsSensitiveData(title) ||
      containsSensitiveData(rawFilename)
    ) {
      return makeResult(
        'local-reports',
        action,
        false,
        'Blocked saving report because sensitive data or credentials were detected.',
      )
    }

    let safeFileName: string
    try {
      safeFileName = sanitizeReportFilename(rawFilename)
    } catch (err) {
      return makeResult(
        'local-reports',
        action,
        false,
        err instanceof Error ? err.message : 'Invalid report filename.',
      )
    }

    const baseDir = resolve(this.reportsDir)
    const targetPath = resolve(baseDir, safeFileName)
    if (!targetPath.startsWith(baseDir + sep)) {
      return makeResult(
        'local-reports',
        action,
        false,
        'Blocked report write: resolved path escaped reports directory.',
      )
    }

    const markdown = title ? `# ${title}\n\n${content}\n` : `${content}\n`
    mkdirSync(baseDir, { recursive: true })
    writeFileSync(targetPath, markdown, 'utf8')

    return makeResult('local-reports', action, true, `Saved Markdown report to ${safeFileName}.`, {
      fileName: safeFileName,
      filePath: targetPath,
      bytes: Buffer.byteLength(markdown, 'utf8'),
    })
  }

  private async runNotion(action: string, params: Record<string, string>): Promise<ConnectorActionResult> {
    const token = this.configs.get('notion')?.token
    if (!token) {
      return makeResult('notion', action, false, 'Notion connector is not configured.')
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    }

    if (action === 'search_pages') {
      const query = (params.query ?? '').trim()
      const res = await this.fetchJson('https://api.notion.com/v1/search', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query,
          filter: { property: 'object', value: 'page' },
          page_size: 10,
        }),
      })
      if (!res.ok) {
        return makeResult('notion', action, false, `Notion search returned HTTP ${res.status}.`)
      }
      const payload = res.body as {
        results?: Array<{
          id?: string
          url?: string
          last_edited_time?: string
          properties?: Record<
            string,
            { type?: string; title?: Array<{ plain_text?: string }> }
          >
        }>
      }
      const pages = (payload?.results ?? []).map((page) => {
        let title = 'Untitled'
        if (page.properties) {
          for (const prop of Object.values(page.properties)) {
            if (prop?.type === 'title' && Array.isArray(prop.title)) {
              const joined = prop.title.map((t) => t.plain_text ?? '').join('').trim()
              if (joined) {
                title = joined
                break
              }
            }
          }
        }
        return {
          id: page.id ?? '',
          title,
          url: page.url ?? '',
          lastEditedTime: page.last_edited_time ?? '',
        }
      })
      return makeResult(
        'notion',
        action,
        true,
        `Found ${pages.length} Notion page${pages.length === 1 ? '' : 's'}.`,
        { pages },
      )
    }

    if (action === 'create_page') {
      const parentId = (params.parentId ?? '').trim()
      const title = (params.title ?? '').trim()
      const content = (params.content ?? '').trim()
      if (!parentId || !title) {
        return makeResult('notion', action, false, 'Notion create_page requires parentId and title.')
      }
      if (containsSensitiveData(title) || containsSensitiveData(content)) {
        return makeResult(
          'notion',
          action,
          false,
          'Blocked Notion page creation because sensitive data was detected.',
        )
      }
      const body: Record<string, unknown> = {
        parent: { page_id: parentId },
        properties: {
          title: {
            title: [{ text: { content: title } }],
          },
        },
      }
      if (content) {
        body.children = [
          {
            object: 'block',
            type: 'paragraph',
            paragraph: {
              rich_text: [{ type: 'text', text: { content } }],
            },
          },
        ]
      }
      const res = await this.fetchJson('https://api.notion.com/v1/pages', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        return makeResult('notion', action, false, `Notion create_page returned HTTP ${res.status}.`)
      }
      const created = res.body as { id?: string; url?: string }
      return makeResult('notion', action, true, `Created Notion page "${title}".`, {
        id: created?.id ?? '',
        url: created?.url ?? '',
        title,
      })
    }

    return makeResult('notion', action, false, `Unsupported Notion action: ${action}`)
  }

  private async runSlack(action: string, params: Record<string, string>): Promise<ConnectorActionResult> {
    if (action !== 'post_message') {
      return makeResult('slack', action, false, `Unsupported Slack action: ${action}`)
    }
    const webhookUrl = this.configs.get('slack')?.webhookUrl
    if (!webhookUrl) {
      return makeResult('slack', action, false, 'Slack connector is not configured.')
    }
    const validatedUrl = validateSlackWebhookUrl(webhookUrl)
    const text = (params.text ?? params.message ?? '').trim()
    if (!text) {
      return makeResult('slack', action, false, 'Slack message text is required.')
    }
    if (containsSensitiveData(text)) {
      return makeResult(
        'slack',
        action,
        false,
        'Blocked Slack message because sensitive data or credentials were detected.',
      )
    }

    const res = await this.fetchJson(validatedUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    if (!res.ok) {
      return makeResult('slack', action, false, `Slack webhook returned HTTP ${res.status}.`)
    }
    return makeResult('slack', action, true, 'Posted message to Slack webhook.', {
      delivered: true,
      length: text.length,
    })
  }

  private async runLinear(action: string, params: Record<string, string>): Promise<ConnectorActionResult> {
    const token = this.configs.get('linear')?.token
    if (!token) {
      return makeResult('linear', action, false, 'Linear connector is not configured.')
    }
    const headers: Record<string, string> = {
      Authorization: token,
      'Content-Type': 'application/json',
    }

    if (action === 'list_issues') {
      const limitRaw = Number(params.limit ?? 10)
      const first = Number.isFinite(limitRaw) ? Math.min(25, Math.max(1, Math.round(limitRaw))) : 10
      const queryText = (params.query ?? '').trim().toLowerCase()
      const query = `query ListIssues($first: Int!) {
        issues(first: $first) {
          nodes { id identifier title url state { name } }
        }
      }`
      const res = await this.fetchJson('https://api.linear.app/graphql', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, variables: { first } }),
      })
      if (!res.ok) {
        return makeResult('linear', action, false, `Linear API returned HTTP ${res.status}.`)
      }
      const payload = res.body as {
        data?: {
          issues?: {
            nodes?: Array<{
              id?: string
              identifier?: string
              title?: string
              url?: string
              state?: { name?: string }
            }>
          }
        }
        errors?: Array<{ message?: string }>
      }
      if (payload?.errors?.length) {
        return makeResult(
          'linear',
          action,
          false,
          `Linear GraphQL error: ${payload.errors[0]?.message ?? 'Unknown error'}`,
        )
      }
      const allIssues = (payload?.data?.issues?.nodes ?? []).map((node) => ({
        id: node.id ?? '',
        identifier: node.identifier ?? '',
        title: node.title ?? '',
        url: node.url ?? '',
        state: node.state?.name ?? '',
      }))
      const issues = queryText
        ? allIssues.filter(
            (item) =>
              item.title.toLowerCase().includes(queryText) ||
              item.identifier.toLowerCase().includes(queryText),
          )
        : allIssues
      return makeResult(
        'linear',
        action,
        true,
        `Retrieved ${issues.length} Linear issue${issues.length === 1 ? '' : 's'}.`,
        { issues },
      )
    }

    if (action === 'create_issue') {
      const teamId = (params.teamId ?? '').trim()
      const title = (params.title ?? '').trim()
      const description = (params.description ?? '').trim()
      if (!teamId || !title) {
        return makeResult('linear', action, false, 'Linear create_issue requires teamId and title.')
      }
      if (containsSensitiveData(title) || containsSensitiveData(description)) {
        return makeResult(
          'linear',
          action,
          false,
          'Blocked Linear issue creation because sensitive data was detected.',
        )
      }
      const mutation = `mutation CreateIssue($input: IssueCreateInput!) {
        issueCreate(input: $input) {
          success
          issue { id identifier title url }
        }
      }`
      const res = await this.fetchJson('https://api.linear.app/graphql', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query: mutation,
          variables: {
            input: {
              teamId,
              title,
              ...(description ? { description } : {}),
            },
          },
        }),
      })
      if (!res.ok) {
        return makeResult('linear', action, false, `Linear API returned HTTP ${res.status}.`)
      }
      const payload = res.body as {
        data?: {
          issueCreate?: {
            success?: boolean
            issue?: { id?: string; identifier?: string; title?: string; url?: string }
          }
        }
        errors?: Array<{ message?: string }>
      }
      if (payload?.errors?.length) {
        return makeResult(
          'linear',
          action,
          false,
          `Linear GraphQL error: ${payload.errors[0]?.message ?? 'Unknown error'}`,
        )
      }
      const created = payload?.data?.issueCreate
      if (!created?.success || !created.issue) {
        return makeResult('linear', action, false, 'Linear did not confirm issue creation.')
      }
      return makeResult(
        'linear',
        action,
        true,
        `Created Linear issue ${created.issue.identifier ?? ''}: ${created.issue.title ?? title}.`,
        created.issue,
      )
    }

    return makeResult('linear', action, false, `Unsupported Linear action: ${action}`)
  }
}
