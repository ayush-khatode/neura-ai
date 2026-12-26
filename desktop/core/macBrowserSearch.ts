export const SUPPORTED_SEARCH_SITES = [
  'github',
  'youtube',
  'google',
  'wikipedia',
  'npm',
  'reddit',
  'duckduckgo',
] as const

export type SupportedSearchSite = (typeof SUPPORTED_SEARCH_SITES)[number]

export const SUPPORTED_MAC_BROWSERS = [
  'Brave Browser',
  'Google Chrome',
  'Safari',
] as const

export type SupportedMacBrowser = (typeof SUPPORTED_MAC_BROWSERS)[number]

const MAX_QUERY_LENGTH = 300

const UNSAFE_QUERY_PATTERNS: ReadonlyArray<RegExp> = [
  /javascript\s*:/i,
  /file\s*:/i,
  /data\s*:/i,
  /<\s*script\b/i,
]

const SEARCH_URL_BUILDERS: Record<SupportedSearchSite, (encodedQuery: string) => string> = {
  github: (q) => `https://github.com/search?q=${q}`,
  youtube: (q) => `https://www.youtube.com/results?search_query=${q}`,
  google: (q) => `https://www.google.com/search?q=${q}`,
  wikipedia: (q) => `https://en.wikipedia.org/w/index.php?search=${q}`,
  npm: (q) => `https://www.npmjs.com/search?q=${q}`,
  reddit: (q) => `https://www.reddit.com/search/?q=${q}`,
  duckduckgo: (q) => `https://duckduckgo.com/?q=${q}`,
}

export function buildSafeSearchUrl(site: string, query: string): string {
  if (typeof query !== 'string') {
    throw new Error('Search query must be a non-empty string.')
  }

  // Strip ASCII control characters before validation and encoding.
  const cleanQuery = query.replace(/[\x00-\x1F\x7F]/g, '').trim()

  if (!cleanQuery) {
    throw new Error('Search query must not be empty.')
  }

  if (cleanQuery.length > MAX_QUERY_LENGTH) {
    throw new Error(`Search query must be ${MAX_QUERY_LENGTH} characters or fewer.`)
  }

  for (const pattern of UNSAFE_QUERY_PATTERNS) {
    if (pattern.test(query) || pattern.test(cleanQuery)) {
      throw new Error('Search query contains a disallowed URL scheme or script pattern.')
    }
  }

  const normalizedSite = typeof site === 'string' ? site.trim().toLowerCase() : 'google'
  const builder =
    (SEARCH_URL_BUILDERS as Record<string, ((encodedQuery: string) => string) | undefined>)[
      normalizedSite
    ] ?? SEARCH_URL_BUILDERS.google

  return builder(encodeURIComponent(cleanQuery))
}

export function validateMacBrowser(appName: string): SupportedMacBrowser {
  const normalized = typeof appName === 'string' ? appName.trim() : ''
  if ((SUPPORTED_MAC_BROWSERS as readonly string[]).includes(normalized)) {
    return normalized as SupportedMacBrowser
  }
  throw new Error(
    `Unsupported macOS browser "${appName}". Allowed browsers: ${SUPPORTED_MAC_BROWSERS.join(', ')}.`,
  )
}
