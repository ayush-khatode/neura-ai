import crypto from 'node:crypto'
import { z } from 'zod'
import {
  buildSafeSearchUrl,
  validateMacBrowser,
  type SupportedMacBrowser,
  type SupportedSearchSite,
} from './macBrowserSearch'
import { containsSensitiveData } from './memoryStore'
import { APPROVED_APPS, evaluateSafeArithmetic, type ApprovedApp } from './planner'
import type { WorkflowDefinition, WorkflowStep, WorkflowVariable } from './types'
import { parseImportedWorkflow, workflowDefinitionSchema } from './workflowEngine'

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'
const GEMINI_TIMEOUT_MS = 5_000
const MAX_PROMPT_LENGTH = 2_000

const UNSAFE_PROMPT_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-[a-z]*[rf][a-z]*/i, reason: 'destructive file deletion command' },
  { pattern: /\bsudo\b/i, reason: 'privileged sudo execution' },
  { pattern: /\b(?:ba|z|da|k|c)?sh\s+-c\b/i, reason: 'arbitrary shell command execution' },
  { pattern: /\b(?:curl|wget)\b[^|]*\|\s*(?:ba|z)?sh\b/i, reason: 'remote script piping into shell' },
  { pattern: /\|\s*(?:ba|z)?sh\b/i, reason: 'shell pipeline execution' },
  { pattern: /\b(?:powershell|pwsh|cmd\.exe|command\s+prompt)\b/i, reason: 'shell/PowerShell access' },
  { pattern: /\b(?:terminal|iterm2?|hyper|alacritty|kitty)\b/i, reason: 'terminal application access' },
  {
    pattern: /\b(?:mkfs|dd\s+if=|format\s+[a-z]:|shutdown\b|reboot\b|chmod\s+777|chown\s+-R)\b/i,
    reason: 'destructive system command',
  },
  {
    pattern: /\b(?:os\.system|subprocess\.(?:run|popen|call)|child_process|eval\s*\(|new\s+Function|require\s*\(|import\s*\()\b/i,
    reason: 'arbitrary code execution',
  },
  { pattern: /<\s*script\b|javascript\s*:/i, reason: 'script injection pattern' },
  {
    pattern: /\b(?:run|execute)\s+(?:shell|bash|zsh|whoami|id\b|cat\s+\/etc|ls\s+-|ifconfig|netstat|nc\s+|python3?\s+-c|node\s+-e)/i,
    reason: 'shell command invocation',
  },
  { pattern: /\bcurl\s+/i, reason: 'disallowed curl command' },
]

const SENSITIVE_PROMPT_KEYWORD_PATTERN =
  /\b(?:password|passwd|passcode|otp|one[ -]?time[ -]?code|cvv|cvc|secret(?:[ _-]?key)?|api[ _-]?key|access[ _-]?token|auth[ _-]?token|private[ _-]?key|credit[ _-]?card|bank[ _-]?account)\b/i

const SITE_LABELS: Record<SupportedSearchSite, string> = {
  github: 'GitHub',
  youtube: 'YouTube',
  google: 'Google',
  wikipedia: 'Wikipedia',
  npm: 'npm',
  reddit: 'Reddit',
  duckduckgo: 'DuckDuckGo',
}

const WELL_KNOWN_TAB_URLS: Record<string, string> = {
  github: 'https://github.com',
  youtube: 'https://www.youtube.com',
  google: 'https://www.google.com',
  wikipedia: 'https://www.wikipedia.org',
  gmail: 'https://mail.google.com',
  linkedin: 'https://www.linkedin.com',
  reddit: 'https://www.reddit.com',
  notion: 'https://www.notion.so',
  figma: 'https://www.figma.com',
  chatgpt: 'https://chatgpt.com',
  convex: 'https://dashboard.convex.dev',
  npm: 'https://www.npmjs.com',
}

const APP_ALIASES: ReadonlyArray<{ pattern: RegExp; app: ApprovedApp }> = [
  { pattern: /\bcalculator\b/i, app: 'Calculator' },
  { pattern: /\btext\s*edit\b/i, app: 'TextEdit' },
  { pattern: /\bnotes\b/i, app: 'Notes' },
  { pattern: /\bnotepad\b/i, app: 'Notepad' },
  { pattern: /\bfinder\b/i, app: 'Finder' },
  { pattern: /\b(?:visual\s+studio\s+code|vs\s*code)\b/i, app: 'Visual Studio Code' },
  { pattern: /\bspotify\b/i, app: 'Spotify' },
  { pattern: /\bcalendar\b/i, app: 'Calendar' },
  { pattern: /\bpreview\b/i, app: 'Preview' },
  { pattern: /\bbrave(?:\s+browser)?\b/i, app: 'Brave Browser' },
  { pattern: /\b(?:google\s+)?chrome\b/i, app: 'Google Chrome' },
  { pattern: /\bsafari\b/i, app: 'Safari' },
]

const enrichmentResponseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(500),
  variableLabels: z.record(z.string().min(1).max(48), z.string().trim().min(1).max(100)).optional(),
})

const geminiEnvelopeSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(
            z.object({
              text: z.string().optional(),
              thought: z.boolean().optional(),
            }),
          ),
        }),
      }),
    )
    .min(1),
})

const ENRICHMENT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
  },
  required: ['name', 'description'],
  additionalProperties: false,
}

const ENRICHMENT_SYSTEM_PROMPT = `You refine workflow titles and descriptions for NEURA, a desktop automation tool.
Return ONLY valid JSON with keys "name" (concise title, max 80 chars) and "description" (1 clear sentence, max 240 chars).
NEVER include code, shell commands, URLs, credentials, or new workflow actions.`

function createWorkflowId(): string {
  return `wf-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
}

function assertSafeText(text: string, fieldLabel: string): void {
  for (const rule of UNSAFE_PROMPT_PATTERNS) {
    if (rule.pattern.test(text)) {
      throw new Error(`Workflow ${fieldLabel} rejected (${rule.reason}).`)
    }
  }
  if (containsSensitiveData(text) || SENSITIVE_PROMPT_KEYWORD_PATTERN.test(text)) {
    throw new Error(
      `Workflow ${fieldLabel} rejected: secrets, API keys, passwords, and sensitive credentials are not permitted.`,
    )
  }
}

function isSafeMetadataString(text: string): boolean {
  if (!text.trim()) return false
  for (const rule of UNSAFE_PROMPT_PATTERNS) {
    if (rule.pattern.test(text)) return false
  }
  if (containsSensitiveData(text) || SENSITIVE_PROMPT_KEYWORD_PATTERN.test(text)) {
    return false
  }
  return true
}

function positionSteps(rawSteps: Array<Omit<WorkflowStep, 'position'>>): WorkflowStep[] {
  return rawSteps.map((step, index) => ({
    ...step,
    position: { x: 60 + index * 260, y: 120 },
  }))
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function detectMacBrowser(prompt: string): SupportedMacBrowser | null {
  if (/\bbrave(?:\s+browser)?\b/i.test(prompt)) return validateMacBrowser('Brave Browser')
  if (/\b(?:google\s+)?chrome\b/i.test(prompt)) return validateMacBrowser('Google Chrome')
  if (/\bsafari\b/i.test(prompt)) return validateMacBrowser('Safari')
  return null
}

function normalizeSearchSite(raw?: string): SupportedSearchSite {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'github':
      return 'github'
    case 'youtube':
      return 'youtube'
    case 'wikipedia':
    case 'wiki':
      return 'wikipedia'
    case 'npm':
    case 'npmjs':
      return 'npm'
    case 'reddit':
      return 'reddit'
    case 'duckduckgo':
    case 'ddg':
      return 'duckduckgo'
    case 'google':
    default:
      return 'google'
  }
}

function cleanQuery(raw: string): string {
  const stripped = raw
    .replace(/\s+(?:in|on|using|with)\s+(?:brave(?:\s+browser)?|(?:google\s+)?chrome|safari)\s*$/i, '')
    .replace(/[?.!,;:]+$/, '')
    .trim()
  return stripWrappingQuotes(stripped)
}

function tryBuildSwitchboardComparison(
  prompt: string,
  customName: string | undefined,
  now: number,
): WorkflowDefinition | null {
  const mentionsSwitchboard = /\bswitchboard\b/i.test(prompt)
  const mentionsKeyboard = /\bkeyboards?\b/i.test(prompt)
  const mentionsComparisonOrBudget =
    /\b(?:compare|comparison|catalog|under|below|max(?:imum)?|budget|price|inr|rs\.?|₹)\b/i.test(
      prompt,
    )

  if (!mentionsSwitchboard && !(mentionsKeyboard && mentionsComparisonOrBudget)) {
    return null
  }

  // Extract price ceiling (default 5000)
  const priceMatch =
    prompt.match(
      /\b(?:under|below|max(?:imum)?(?:\s+price)?|up\s+to|budget|less\s+than)\s*(?:rs\.?|inr|₹|\$)?\s*(\d{2,7})\b/i,
    ) ?? prompt.match(/(?:rs\.?|inr|₹|\$)\s*(\d{2,7})\b/i)
  const maxPrice = priceMatch?.[1] ?? '5000'

  // Extract keyboard style/query (e.g. "mechanical" from "Compare mechanical keyboards under 5000")
  let query = 'mechanical'
  const beforeKeyboard = prompt.match(
    /(?:compare|find|search|filter|browse|show|for)?\s+([a-z0-9%+-]+(?:\s+[a-z0-9%+-]+)?)\s+keyboards?\b/i,
  )
  if (beforeKeyboard?.[1]) {
    const cleaned = beforeKeyboard[1]
      .replace(
        /^(?:compare|find|search|filter|browse|show|switchboard|the|top|best|all|some|for|a|an)\s+/i,
        '',
      )
      .replace(/^(?:compare|find|search|filter|browse|show|switchboard|the|top|best|all|some|for|a|an)\s+/i, '')
      .trim()
    if (cleaned && !/^(?:under|below|max|with|in|on)$/i.test(cleaned)) {
      query = cleaned
    }
  } else {
    const forMatch = prompt.match(
      /\bfor\s+([a-z0-9%+-]+(?:\s+[a-z0-9%+-]+)?)(?:\s+(?:under|below|max|keyboards?))?/i,
    )
    if (forMatch?.[1]?.trim()) {
      query = forMatch[1].trim()
    }
  }

  const variables: WorkflowVariable[] = [
    {
      key: 'query',
      label: 'Search query',
      defaultValue: query,
      description: 'Catalog keyword or keyboard style to filter by',
    },
    {
      key: 'maxPrice',
      label: 'Maximum price (INR)',
      defaultValue: maxPrice,
      description: 'Upper price ceiling for catalog comparison',
    },
  ]

  const steps = positionSteps([
    {
      id: 'step-input',
      kind: 'input',
      title: 'Catalog filter inputs',
      description: 'Configure search query and maximum price before running.',
    },
    {
      id: 'step-type-query',
      kind: 'action',
      title: 'Enter {{query}} into Search keyboards',
      description: 'Type {{query}} into the catalog search box.',
      actionKind: 'type',
      targetLabel: 'Search keyboards',
      selector: '#query',
      valueTemplate: '{{query}}',
      variableKey: 'query',
    },
    {
      id: 'step-type-price',
      kind: 'action',
      title: 'Enter {{maxPrice}} into Maximum price (INR)',
      description: 'Type {{maxPrice}} into the maximum price limit field.',
      actionKind: 'type',
      targetLabel: 'Maximum price (INR)',
      selector: '#limit',
      valueTemplate: '{{maxPrice}}',
      variableKey: 'maxPrice',
    },
    {
      id: 'step-click-search',
      kind: 'action',
      title: 'Click Search',
      description: 'Filter catalog items matching {{query}} under {{maxPrice}}.',
      actionKind: 'click',
      targetLabel: 'Search',
    },
    {
      id: 'step-approval-compare',
      kind: 'approval',
      title: 'Approve top-three comparison',
      description: 'Review filtered results before clicking Compare top three.',
    },
    {
      id: 'step-click-compare',
      kind: 'action',
      title: 'Click Compare top three',
      description: 'Build side-by-side comparison of the top three filtered results.',
      actionKind: 'click',
      targetLabel: 'Compare top three',
      selector: '#compare',
    },
    {
      id: 'step-verify',
      kind: 'verify',
      title: 'Verify comparison table',
      description: 'Confirm the side-by-side keyboard comparison is visible.',
      expectedText: 'Comparing three keyboards',
    },
  ])

  const defaultName = `Compare ${query.charAt(0).toUpperCase()}${query.slice(1)} Keyboards`
  return {
    id: createWorkflowId(),
    name: customName || defaultName,
    description: `Search the Switchboard browser catalog for {{query}} keyboards under {{maxPrice}} and compare the top three results.`,
    surface: 'browser',
    targetUrl: '',
    category: 'research',
    version: 1,
    author: 'NEURA Generator',
    permissions: [
      'Read visible page controls',
      'Type into non-sensitive fields',
      'Click visible buttons',
      'Pause for human approval before high-impact actions',
    ],
    variables,
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'imported',
  }
}

function tryBuildBrowserSearch(
  prompt: string,
  customName: string | undefined,
  now: number,
): WorkflowDefinition | null {
  if (!/\b(?:search|look\s+up)\b/i.test(prompt)) {
    return null
  }

  const browser = detectMacBrowser(prompt)
  let site: SupportedSearchSite | null = null
  let rawQuery: string | null = null

  // Pattern A: "search [on|in] <site> for <query>"
  const siteThenQuery = prompt.match(
    /\b(?:search|look\s+up)\s+(?:(?:on|in)\s+)?(github|youtube|google|wikipedia|wiki|npm|npmjs|reddit|duckduckgo|ddg)\s+for\s+(.+)$/i,
  )
  if (siteThenQuery?.[1] && siteThenQuery[2]) {
    site = normalizeSearchSite(siteThenQuery[1])
    rawQuery = siteThenQuery[2]
  }

  // Pattern B: "search [for] <query> on|in <site>"
  if (!rawQuery) {
    const queryThenSite = prompt.match(
      /\b(?:search|look\s+up)(?:\s+for)?\s+(.+?)\s+(?:on|in)\s+(github|youtube|google|wikipedia|wiki|npm|npmjs|reddit|duckduckgo|ddg)\b/i,
    )
    if (queryThenSite?.[1] && queryThenSite[2]) {
      rawQuery = queryThenSite[1]
      site = normalizeSearchSite(queryThenSite[2])
    }
  }

  // Pattern C: "... go to <site>, and search [for] <query>" or "Open <browser> and search [for] <query>"
  if (!rawQuery) {
    const generalSearch = prompt.match(/\b(?:search|look\s+up)\s+(?:for\s+)?(.+)$/i)
    if (generalSearch?.[1]) {
      const beforeSearch = prompt.slice(0, generalSearch.index ?? 0)
      const siteMention = beforeSearch.match(
        /\b(github|youtube|google|wikipedia|wiki|npm|npmjs|reddit|duckduckgo|ddg)\b/i,
      )
      if (siteMention?.[1] || browser) {
        site = normalizeSearchSite(siteMention?.[1])
        rawQuery = generalSearch[1]
      }
    }
  }

  if (!rawQuery) return null
  const query = cleanQuery(rawQuery)
  if (!query) return null

  const resolvedBrowser: SupportedMacBrowser = browser ?? 'Brave Browser'
  const resolvedSite: SupportedSearchSite = site ?? 'google'
  // Validate query & site through macBrowserSearch safety checks
  buildSafeSearchUrl(resolvedSite, query)

  const siteLabel = SITE_LABELS[resolvedSite]
  const variables: WorkflowVariable[] = [
    {
      key: 'query',
      label: `${siteLabel} search query`,
      defaultValue: query,
      description: `Reusable search query for ${siteLabel}`,
    },
  ]

  const steps = positionSteps([
    {
      id: 'step-input',
      kind: 'input',
      title: 'Search inputs',
      description: `Configure the ${siteLabel} search query before running.`,
    },
    {
      id: 'step-open-browser',
      kind: 'action',
      title: `Open ${resolvedBrowser}`,
      description: `Launch or focus ${resolvedBrowser}.`,
      actionKind: 'open_app',
      targetLabel: resolvedBrowser,
      valueTemplate: resolvedBrowser,
      requiresApproval: true,
    },
    {
      id: 'step-browser-search',
      kind: 'action',
      title: `Search ${siteLabel} for {{query}}`,
      description: `Navigate to ${siteLabel} in ${resolvedBrowser} and search for {{query}}.`,
      actionKind: 'browser_search',
      targetLabel: resolvedBrowser,
      selector: resolvedSite,
      valueTemplate: '{{query}}',
      variableKey: 'query',
      requiresApproval: true,
    },
    {
      id: 'step-verify',
      kind: 'verify',
      title: `Verify ${siteLabel} search results`,
      description: `Confirm ${resolvedBrowser} displays ${siteLabel} results for {{query}}.`,
      expectedText: '{{query}}',
    },
  ])

  return {
    id: createWorkflowId(),
    name: customName || `${siteLabel} Search`,
    description: `Open ${resolvedBrowser}, navigate to ${siteLabel}, and search for {{query}}.`,
    surface: 'mac',
    targetUrl: '',
    category: resolvedSite === 'github' || resolvedSite === 'npm' ? 'development' : 'research',
    version: 1,
    author: 'NEURA Generator',
    permissions: [
      'Read visible window controls',
      'Open allowlisted macOS apps',
      'Switch or search browser tabs',
      'Pause for human approval before high-impact actions',
    ],
    variables,
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'imported',
  }
}

function tryBuildBrowserTab(
  prompt: string,
  customName: string | undefined,
  now: number,
): WorkflowDefinition | null {
  const browser = detectMacBrowser(prompt)
  if (!browser) return null

  const tabMatch =
    prompt.match(
      /\b(?:and|then)\s+(?:in\s+(?:brave(?:\s+browser)?|(?:google\s+)?chrome|safari)\s+)?(?:switch\s+to|go\s+to|visit|navigate\s+to|select|focus|open|show|find)\s+(?:the\s+|my\s+)?(.+?)(?:\s+tab)?\s*$/i,
    ) ??
    prompt.match(
      /\b(?:switch\s+to|go\s+to|select|focus|open|show|find)\s+(?:the\s+|my\s+)?([^,.!?]+?)\s+tab\b/i,
    ) ??
    prompt.match(/\btab\s+(?:called|named|for|with|about)?\s*["']?([^"'.!?]+)["']?/i)

  if (!tabMatch?.[1]) return null

  const tabQuery = stripWrappingQuotes(
    tabMatch[1]
      .replace(/\b(?:in\s+)?(?:brave(?:\s+browser)?|(?:google\s+)?chrome|safari)\b/gi, '')
      .replace(/^(?:and\s+|then\s+)?(?:switch\s+to|go\s+to|open|select|focus|show|find)\s+/i, '')
      .replace(/^(?:the|a|an|my)\s+/i, '')
      .replace(/[?.!,;:]+$/, '')
      .trim(),
  )

  if (!tabQuery || tabQuery.length > 120) return null

  let url: string | undefined
  const explicitUrl = tabQuery.match(/https?:\/\/[^\s]+/i)
  if (explicitUrl) {
    url = explicitUrl[0]
  } else if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/[^\s]*)?$/i.test(tabQuery)) {
    url = `https://${tabQuery}`
  } else {
    const key = tabQuery.toLowerCase().replace(/\s+/g, '')
    url = WELL_KNOWN_TAB_URLS[key]
  }

  const variables: WorkflowVariable[] = [
    {
      key: 'tab',
      label: 'Browser tab',
      defaultValue: tabQuery,
      description: `Tab title or site to open or focus in ${browser}`,
    },
  ]

  const steps = positionSteps([
    {
      id: 'step-input',
      kind: 'input',
      title: 'Tab target input',
      description: `Configure the tab name or URL to focus in ${browser}.`,
    },
    {
      id: 'step-open-browser',
      kind: 'action',
      title: `Open ${browser}`,
      description: `Bring ${browser} to the foreground.`,
      actionKind: 'open_app',
      targetLabel: browser,
      valueTemplate: browser,
      requiresApproval: true,
    },
    {
      id: 'step-browser-tab',
      kind: 'action',
      title: `Switch to {{tab}} tab in ${browser}`,
      description: `Focus or open the {{tab}} tab in ${browser}.`,
      actionKind: 'browser_tab',
      targetLabel: browser,
      ...(url ? { selector: url } : {}),
      valueTemplate: '{{tab}}',
      variableKey: 'tab',
      requiresApproval: true,
    },
    {
      id: 'step-verify',
      kind: 'verify',
      title: 'Verify {{tab}} tab is active',
      description: `Confirm ${browser} focused the {{tab}} tab.`,
      expectedText: '{{tab}}',
    },
  ])

  return {
    id: createWorkflowId(),
    name: customName || `${tabQuery} Tab in ${browser}`,
    description: `Open ${browser} and switch to or open the {{tab}} tab.`,
    surface: 'mac',
    targetUrl: '',
    category: 'productivity',
    version: 1,
    author: 'NEURA Generator',
    permissions: [
      'Read visible window controls',
      'Open allowlisted macOS apps',
      'Switch or search browser tabs',
      'Pause for human approval before high-impact actions',
    ],
    variables,
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'imported',
  }
}

function extractCalculatorExpression(prompt: string): { expression: string; result: number } | null {
  const mentionsCalc = /\bcalculator\b/i.test(prompt) || /\b(?:calculate|compute|evaluate|solve)\b/i.test(prompt)
  if (!mentionsCalc) return null

  const patterns: RegExp[] = [
    /\b(?:calculate|compute|evaluate|solve)\s+(.+?)(?:\s+(?:in|on|using|with)\s+(?:the\s+)?calculator)?\s*[?.!]*$/i,
    /\bcalculator\b.*?\b(?:and|to)\s+(?:calculate|compute|evaluate|solve|do|find|type|enter)\s+(.+?)\s*[?.!]*$/i,
    /(-?\(?\s*\d+(?:\.\d+)?(?:\s*(?:\+|-|\*|\/|×|÷|x|multiplied\s+by|divided\s+by|times|plus|minus|over)\s*\(?-?\d+(?:\.\d+)?\)?)+)/i,
  ]

  for (const pattern of patterns) {
    const match = prompt.match(pattern)
    const candidate = match?.[1]?.trim()
    if (!candidate) continue
    const result = evaluateSafeArithmetic(candidate)
    if (result !== null) {
      return { expression: candidate, result }
    }
  }
  return null
}

function tryBuildApprovedAppWorkflow(
  prompt: string,
  customName: string | undefined,
  now: number,
): WorkflowDefinition | null {
  // Calculator arithmetic workflow
  const calc = extractCalculatorExpression(prompt)
  if (calc) {
    const variables: WorkflowVariable[] = [
      {
        key: 'expression',
        label: 'Math expression',
        defaultValue: calc.expression,
        description: 'Arithmetic expression to evaluate in Calculator',
      },
    ]

    const steps = positionSteps([
      {
        id: 'step-input',
        kind: 'input',
        title: 'Calculation input',
        description: 'Configure the arithmetic expression to evaluate in Calculator.',
      },
      {
        id: 'step-open-app',
        kind: 'action',
        title: 'Open Calculator',
        description: 'Launch the approved Calculator application.',
        actionKind: 'open_app',
        targetLabel: 'Calculator',
        valueTemplate: 'Calculator',
        requiresApproval: true,
      },
      {
        id: 'step-type-expression',
        kind: 'action',
        title: 'Type {{expression}} into Calculator',
        description: 'Enter {{expression}}= into Calculator to compute the result.',
        actionKind: 'type',
        targetLabel: 'Calculator',
        valueTemplate: '{{expression}}=',
        variableKey: 'expression',
        requiresApproval: true,
      },
      {
        id: 'step-verify',
        kind: 'verify',
        title: 'Verify Calculator output',
        description: 'Confirm Calculator displays the evaluated result.',
        expectedText: 'Calculator',
      },
    ])

    return {
      id: createWorkflowId(),
      name: customName || 'Calculator Expression',
      description: `Open Calculator, type {{expression}}, and verify the calculation result.`,
      surface: 'mac',
      targetUrl: '',
      category: 'productivity',
      version: 1,
      author: 'NEURA Generator',
      permissions: [
        'Read visible window controls',
        'Open allowlisted macOS apps',
        'Type into non-sensitive fields',
        'Pause for human approval before high-impact actions',
      ],
      variables,
      steps,
      createdAt: now,
      updatedAt: now,
      runCount: 0,
      source: 'imported',
    }
  }

  let matchedApp: ApprovedApp | null = null
  for (const alias of APP_ALIASES) {
    if (alias.pattern.test(prompt)) {
      matchedApp = alias.app
      break
    }
  }
  if (!matchedApp || !(APPROVED_APPS as readonly string[]).includes(matchedApp)) {
    return null
  }

  const writeMatch = prompt.match(
    /\b(?:and|then|to)\s+(?:write|type|enter|draft|add|jot\s+down|paste)\s+(.+?)\s*[.!?]*$/i,
  )
  const rawText = writeMatch?.[1] ? stripWrappingQuotes(writeMatch[1]) : ''

  if (rawText) {
    const editorTarget =
      matchedApp === 'Notes'
        ? 'Note editor'
        : matchedApp === 'TextEdit' || matchedApp === 'Notepad'
          ? 'Document editor'
          : `${matchedApp} input`

    const variables: WorkflowVariable[] = [
      {
        key: 'text',
        label: 'Text to write',
        defaultValue: rawText,
        description: `Reusable content to type into ${matchedApp}`,
      },
    ]

    const steps = positionSteps([
      {
        id: 'step-input',
        kind: 'input',
        title: `${matchedApp} text input`,
        description: `Configure the text to enter into ${matchedApp}.`,
      },
      {
        id: 'step-open-app',
        kind: 'action',
        title: `Open ${matchedApp}`,
        description: `Launch the approved ${matchedApp} application.`,
        actionKind: 'open_app',
        targetLabel: matchedApp,
        valueTemplate: matchedApp,
        requiresApproval: true,
      },
      {
        id: 'step-type-text',
        kind: 'action',
        title: `Type {{text}} into ${editorTarget}`,
        description: `Enter {{text}} into ${matchedApp}.`,
        actionKind: 'type',
        targetLabel: editorTarget,
        valueTemplate: '{{text}}',
        variableKey: 'text',
        requiresApproval: true,
      },
      {
        id: 'step-verify',
        kind: 'verify',
        title: `Verify text in ${matchedApp}`,
        description: `Confirm {{text}} appears in ${matchedApp}.`,
        expectedText: '{{text}}',
      },
    ])

    return {
      id: createWorkflowId(),
      name: customName || `${matchedApp} Quick Note`,
      description: `Open ${matchedApp}, write {{text}}, and verify the entry.`,
      surface: 'mac',
      targetUrl: '',
      category: matchedApp === 'Visual Studio Code' ? 'development' : 'productivity',
      version: 1,
      author: 'NEURA Generator',
      permissions: [
        'Read visible window controls',
        'Open allowlisted macOS apps',
        'Type into non-sensitive fields',
        'Pause for human approval before high-impact actions',
      ],
      variables,
      steps,
      createdAt: now,
      updatedAt: now,
      runCount: 0,
      source: 'imported',
    }
  }

  // Open approved app only
  const steps = positionSteps([
    {
      id: 'step-open-app',
      kind: 'action',
      title: `Open ${matchedApp}`,
      description: `Launch the approved ${matchedApp} application.`,
      actionKind: 'open_app',
      targetLabel: matchedApp,
      valueTemplate: matchedApp,
      requiresApproval: true,
    },
    {
      id: 'step-verify',
      kind: 'verify',
      title: `Verify ${matchedApp} is open`,
      description: `Confirm ${matchedApp} is running and visible.`,
      expectedText: matchedApp,
    },
  ])

  return {
    id: createWorkflowId(),
    name: customName || `Open ${matchedApp}`,
    description: `Launch ${matchedApp} and verify the application window is visible.`,
    surface: 'mac',
    targetUrl: '',
    category: matchedApp === 'Visual Studio Code' ? 'development' : 'productivity',
    version: 1,
    author: 'NEURA Generator',
    permissions: [
      'Read visible window controls',
      'Open allowlisted macOS apps',
      'Pause for human approval before high-impact actions',
    ],
    variables: [],
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'imported',
  }
}

function buildGenericResearchWorkflow(
  prompt: string,
  customName: string | undefined,
  now: number,
): WorkflowDefinition {
  const cleaned = cleanQuery(
    prompt
      .replace(/^(?:please\s+)?(?:help\s+me\s+)?(?:research|find|look\s+up|learn\s+about|explore|investigate)\s+/i, '')
      .trim() || prompt,
  ).slice(0, 200)

  const query = cleaned || prompt.slice(0, 200)
  buildSafeSearchUrl('google', query)

  const variables: WorkflowVariable[] = [
    {
      key: 'query',
      label: 'Research query',
      defaultValue: query,
      description: 'Topic or search query to look up on Google',
    },
  ]

  const steps = positionSteps([
    {
      id: 'step-input',
      kind: 'input',
      title: 'Research inputs',
      description: 'Configure the research query before running.',
    },
    {
      id: 'step-open-browser',
      kind: 'action',
      title: 'Open Brave Browser',
      description: 'Bring Brave Browser to the foreground.',
      actionKind: 'open_app',
      targetLabel: 'Brave Browser',
      valueTemplate: 'Brave Browser',
      requiresApproval: true,
    },
    {
      id: 'step-browser-search',
      kind: 'action',
      title: 'Search Google for {{query}}',
      description: 'Search Google in Brave Browser for {{query}}.',
      actionKind: 'browser_search',
      targetLabel: 'Brave Browser',
      selector: 'google',
      valueTemplate: '{{query}}',
      variableKey: 'query',
      requiresApproval: true,
    },
    {
      id: 'step-verify',
      kind: 'verify',
      title: 'Verify research results',
      description: 'Confirm Google search results for {{query}} are visible.',
      expectedText: '{{query}}',
    },
  ])

  return {
    id: createWorkflowId(),
    name: customName || 'Web Research Workflow',
    description: `Open Brave Browser and research {{query}} on Google.`,
    surface: 'mac',
    targetUrl: '',
    category: 'research',
    version: 1,
    author: 'NEURA Generator',
    permissions: [
      'Read visible window controls',
      'Open allowlisted macOS apps',
      'Switch or search browser tabs',
      'Pause for human approval before high-impact actions',
    ],
    variables,
    steps,
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    source: 'imported',
  }
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced?.[1]?.trim() ?? trimmed
}

export async function enrichCompiledWorkflow(input: {
  workflow: WorkflowDefinition
  apiKey?: string
  model?: string
  fetchImpl?: typeof fetch
}): Promise<WorkflowDefinition> {
  const apiKey = input.apiKey?.trim()
  if (!apiKey) {
    return input.workflow
  }

  const model = (input.model?.trim() || DEFAULT_GEMINI_MODEL).trim()
  if (!/^gemini-[a-zA-Z0-9._-]{1,96}$/.test(model)) {
    return input.workflow
  }

  const fetcher = input.fetchImpl ?? globalThis.fetch
  if (typeof fetcher !== 'function') {
    return input.workflow
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS)

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    const payload = {
      systemInstruction: { parts: [{ text: ENRICHMENT_SYSTEM_PROMPT }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: JSON.stringify({
                currentName: input.workflow.name,
                currentDescription: input.workflow.description,
                surface: input.workflow.surface,
                variables: input.workflow.variables.map((v) => ({
                  key: v.key,
                  label: v.label,
                })),
                steps: input.workflow.steps.map((s) => ({
                  kind: s.kind,
                  actionKind: s.actionKind,
                  title: s.title,
                })),
              }),
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: ENRICHMENT_JSON_SCHEMA,
        maxOutputTokens: 256,
        temperature: 0.2,
      },
    }

    const response = await fetcher(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      redirect: 'error',
      body: JSON.stringify(payload),
      signal: controller.signal,
    })

    if (!response.ok) {
      return input.workflow
    }

    const rawBody: unknown = await response.json()
    const envelope = geminiEnvelopeSchema.safeParse(rawBody)
    if (!envelope.success) {
      return input.workflow
    }

    const textParts = envelope.data.candidates[0]!.content.parts
      .filter((part) => !part.thought && typeof part.text === 'string' && part.text.trim().length > 0)
      .map((part) => part.text!.trim())
    if (textParts.length === 0) {
      return input.workflow
    }

    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(stripJsonFence(textParts.join('\n')))
    } catch {
      return input.workflow
    }

    const validatedMeta = enrichmentResponseSchema.safeParse(parsedJson)
    if (!validatedMeta.success) {
      return input.workflow
    }

    const { name, description, variableLabels } = validatedMeta.data
    if (!isSafeMetadataString(name) || !isSafeMetadataString(description)) {
      return input.workflow
    }

    const updatedVariables = input.workflow.variables.map((variable) => {
      const candidateLabel = variableLabels?.[variable.key]
      if (candidateLabel && isSafeMetadataString(candidateLabel)) {
        return { ...variable, label: candidateLabel }
      }
      return { ...variable }
    })

    const enriched: WorkflowDefinition = {
      ...input.workflow,
      name,
      description,
      variables: updatedVariables,
      steps: input.workflow.steps.map((step) => ({
        ...step,
        position: { ...step.position },
      })),
      permissions: [...input.workflow.permissions],
      updatedAt: Date.now(),
    }

    return workflowDefinitionSchema.parse(enriched)
  } catch {
    return input.workflow
  } finally {
    clearTimeout(timer)
  }
}

export async function generateWorkflowFromPrompt(input: {
  prompt: string
  name?: string
  apiKey?: string
  model?: string
  fetchImpl?: typeof fetch
}): Promise<WorkflowDefinition> {
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  if (!prompt) {
    throw new Error('Workflow prompt cannot be empty.')
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(`Workflow prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`)
  }
  assertSafeText(prompt, 'prompt')

  const customName = input.name?.trim() || undefined
  if (customName) {
    if (customName.length > 120) {
      throw new Error('Workflow name must be 120 characters or fewer.')
    }
    assertSafeText(customName, 'name')
  }

  const now = Date.now()
  let generated: WorkflowDefinition =
    tryBuildSwitchboardComparison(prompt, customName, now) ??
    tryBuildBrowserSearch(prompt, customName, now) ??
    tryBuildBrowserTab(prompt, customName, now) ??
    tryBuildApprovedAppWorkflow(prompt, customName, now) ??
    buildGenericResearchWorkflow(prompt, customName, now)

  if (input.apiKey?.trim()) {
    const enriched = await enrichCompiledWorkflow({
      workflow: generated,
      apiKey: input.apiKey,
      model: input.model,
      fetchImpl: input.fetchImpl,
    })
    generated = customName ? { ...enriched, name: customName } : enriched
  }

  return parseImportedWorkflow(JSON.stringify(generated))
}
