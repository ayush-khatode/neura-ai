import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectorRegistry, validateSlackWebhookUrl } from './connectors'

describe('ConnectorRegistry', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function makeTempReportsDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'neura-reports-test-'))
    tempDirs.push(dir)
    return dir
  }

  it('lists zero-auth connectors as configured and opt-in SaaS connectors as unconfigured by default', () => {
    const registry = new ConnectorRegistry({ reportsDir: makeTempReportsDir() })
    const items = registry.list()
    const byId = new Map(items.map((c) => [c.id, c]))

    expect(byId.get('github')?.requiresAuth).toBe(false)
    expect(byId.get('github')?.configured).toBe(true)
    expect(byId.get('wikipedia')?.configured).toBe(true)
    expect(byId.get('local-reports')?.configured).toBe(true)

    expect(byId.get('notion')?.requiresAuth).toBe(true)
    expect(byId.get('notion')?.configured).toBe(false)
    expect(byId.get('slack')?.configured).toBe(false)
    expect(byId.get('linear')?.configured).toBe(false)
  })

  it('executes GitHub search_repos and get_repo_info with strict owner/repo validation', async () => {
    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.startsWith('https://api.github.com/search/repositories')) {
        return new Response(
          JSON.stringify({
            total_count: 1,
            items: [
              {
                full_name: 'ayushonwork15-sys/neura',
                description: 'Open-source desktop copilot',
                stargazers_count: 420,
                language: 'TypeScript',
                html_url: 'https://github.com/ayushonwork15-sys/neura',
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url === 'https://api.github.com/repos/ayushonwork15-sys/neura') {
        return new Response(
          JSON.stringify({
            full_name: 'ayushonwork15-sys/neura',
            description: 'Open-source desktop copilot',
            stargazers_count: 420,
            forks_count: 35,
            open_issues_count: 4,
            language: 'TypeScript',
            default_branch: 'main',
            html_url: 'https://github.com/ayushonwork15-sys/neura',
          }),
          { status: 200 },
        )
      }
      return new Response('Not Found', { status: 404 })
    })

    const registry = new ConnectorRegistry({
      fetchImpl: mockFetch,
      reportsDir: makeTempReportsDir(),
    })

    const searchRes = await registry.run({
      id: 'github',
      action: 'search_repos',
      params: { query: 'neura desktop' },
    })
    expect(searchRes.ok).toBe(true)
    expect(searchRes.summary).toContain('ayushonwork15-sys/neura')
    expect(searchRes.summary).toContain('420')
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.github.com/search/repositories?q=neura%20desktop&per_page=5',
      expect.objectContaining({ method: 'GET' }),
    )

    const repoRes = await registry.run({
      id: 'github',
      action: 'get_repo_info',
      params: { repo: 'ayushonwork15-sys/neura' },
    })
    expect(repoRes.ok).toBe(true)
    expect(repoRes.summary).toContain('forks 35')

    const badRepoRes = await registry.run({
      id: 'github',
      action: 'get_repo_info',
      params: { repo: '../etc/passwd' },
    })
    expect(badRepoRes.ok).toBe(false)
    expect(badRepoRes.summary).toMatch(/owner\/repo/i)
  })

  it('fetches clean summaries from Wikipedia REST API', async () => {
    const mockFetch = vi.fn(async (input: string | URL) => {
      expect(String(input)).toBe('https://en.wikipedia.org/api/rest_v1/page/summary/WebAssembly')
      return new Response(
        JSON.stringify({
          title: 'WebAssembly',
          description: 'Binary instruction format',
          extract: 'WebAssembly defines a portable binary-code format for executable programs.',
          content_urls: {
            desktop: { page: 'https://en.wikipedia.org/wiki/WebAssembly' },
          },
        }),
        { status: 200 },
      )
    })

    const registry = new ConnectorRegistry({
      fetchImpl: mockFetch,
      reportsDir: makeTempReportsDir(),
    })

    const res = await registry.run({
      id: 'wikipedia',
      action: 'lookup_topic',
      params: { topic: 'WebAssembly' },
    })
    expect(res.ok).toBe(true)
    expect(res.summary).toContain('WebAssembly')
    expect(res.summary).toContain('portable binary-code format')
    expect((res.data as { url: string }).url).toBe('https://en.wikipedia.org/wiki/WebAssembly')
  })

  it('saves sanitized local Markdown reports while blocking path traversal and sensitive secrets', async () => {
    const reportsDir = makeTempReportsDir()
    const registry = new ConnectorRegistry({ reportsDir })

    const okRes = await registry.run({
      id: 'local-reports',
      action: 'save_report',
      params: {
        filename: 'Weekly Launch Brief!.md',
        title: 'Weekly Launch Brief',
        content: 'All milestones are green.',
      },
    })
    expect(okRes.ok).toBe(true)
    const savedPath = join(reportsDir, 'weekly-launch-brief.md')
    expect(existsSync(savedPath)).toBe(true)
    expect(readFileSync(savedPath, 'utf8')).toContain('# Weekly Launch Brief')

    const traversalRes = await registry.run({
      id: 'local-reports',
      action: 'save_report',
      params: {
        filename: '../../escape-attempt',
        content: 'Should never be written.',
      },
    })
    expect(traversalRes.ok).toBe(false)
    expect(traversalRes.summary).toMatch(/path traversal/i)

    const secretRes = await registry.run({
      id: 'local-reports',
      action: 'save_report',
      params: {
        filename: 'secret-dump',
        content: 'Leaked Gemini key: AIzaSyD-0000000000fakekey1234567890',
      },
    })
    expect(secretRes.ok).toBe(false)
    expect(secretRes.summary).toMatch(/sensitive data/i)
    expect(existsSync(join(reportsDir, 'secret-dump.md'))).toBe(false)
  })

  it('enforces strict HTTPS hooks.slack.com/services/ validation for Slack webhooks', () => {
    const valid = ['https://hooks.slack.com', 'services', 'T00000000', 'B00000000', 'testFixturePlaceholder00'].join('/')
    expect(validateSlackWebhookUrl(valid)).toBe(valid)

    const registry = new ConnectorRegistry({ reportsDir: makeTempReportsDir() })
    expect(() =>
      registry.configure('slack', { webhookUrl: 'http://hooks.slack.com/services/T1/B1/X1' }),
    ).toThrow(/https:\/\/hooks\.slack\.com\/services\//)
    expect(() =>
      registry.configure('slack', { webhookUrl: 'https://evil.example.com/services/T1/B1/X1' }),
    ).toThrow(/https:\/\/hooks\.slack\.com\/services\//)
    expect(() =>
      registry.configure('slack', { webhookUrl: 'https://hooks.slack.com/services/' }),
    ).toThrow(/invalid/i)
  })

  it('enforces explicit approval on mutating actions (slack.post_message, linear.create_issue, notion.create_page)', async () => {
    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.startsWith('https://hooks.slack.com/services/')) {
        return new Response('ok', { status: 200 })
      }
      if (url === 'https://api.linear.app/graphql') {
        return new Response(
          JSON.stringify({
            data: {
              issueCreate: {
                success: true,
                issue: {
                  id: 'iss_1',
                  identifier: 'ENG-42',
                  title: 'Ship desktop updater',
                  url: 'https://linear.app/neura/issue/ENG-42',
                },
              },
            },
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ id: 'page_1', url: 'https://notion.so/page_1' }), {
        status: 200,
      })
    })

    const registry = new ConnectorRegistry({
      fetchImpl: mockFetch,
      reportsDir: makeTempReportsDir(),
    })

    registry.configure('slack', {
      webhookUrl: ['https://hooks.slack.com', 'services', 'T123', 'B456', 'TESTFIXTURE'].join('/'),
    })
    registry.configure('linear', { token: 'lin_api_test_token_12345' })
    registry.configure('notion', { token: 'secret_notion_test_token' })

    const unapprovedSlack = await registry.run({
      id: 'slack',
      action: 'post_message',
      params: { text: 'Release v0.2.0 is ready!' },
    })
    expect(unapprovedSlack.ok).toBe(false)
    expect(unapprovedSlack.summary).toMatch(/approval required/i)
    expect(mockFetch).not.toHaveBeenCalled()

    const approvedSlack = await registry.run({
      id: 'slack',
      action: 'post_message',
      params: { text: 'Release v0.2.0 is ready!' },
      approved: true,
    })
    expect(approvedSlack.ok).toBe(true)

    const unapprovedLinear = await registry.run({
      id: 'linear',
      action: 'create_issue',
      params: { teamId: 'team_eng', title: 'Ship desktop updater' },
      approved: false,
    })
    expect(unapprovedLinear.ok).toBe(false)
    expect(unapprovedLinear.summary).toMatch(/approval required/i)

    const approvedLinear = await registry.run({
      id: 'linear',
      action: 'create_issue',
      params: { teamId: 'team_eng', title: 'Ship desktop updater' },
      approved: true,
    })
    expect(approvedLinear.ok).toBe(true)
    expect(approvedLinear.summary).toContain('ENG-42')

    const unapprovedNotion = await registry.run({
      id: 'notion',
      action: 'create_page',
      params: { parentId: 'parent_1', title: 'Release Notes' },
    })
    expect(unapprovedNotion.ok).toBe(false)
    expect(unapprovedNotion.summary).toMatch(/approval required/i)
  })

  it('supports configuring and clearing authenticated connectors cleanly', async () => {
    const registry = new ConnectorRegistry({ reportsDir: makeTempReportsDir() })

    expect(registry.get('linear').configured).toBe(false)
    const configured = registry.configure('linear', { token: 'lin_api_demo_token' })
    expect(configured.configured).toBe(true)

    const cleared = registry.configure('linear', { clear: true })
    expect(cleared.configured).toBe(false)

    const runAfterClear = await registry.run({
      id: 'linear',
      action: 'list_issues',
      params: {},
    })
    expect(runAfterClear.ok).toBe(false)
    expect(runAfterClear.summary).toMatch(/not configured/i)
  })
})
