import { SUPPORTED_MAC_BROWSERS } from './macBrowserSearch'
import type { SupportedSearchSite } from './macBrowserSearch'
import type { FrontmostAppInfo, RecordedEvent } from './types'

export const SENSITIVE_APP_BUNDLES = [
  'com.apple.Terminal',
  'com.googlecode.iterm2',
  'com.apple.keychainaccess',
  'com.apple.Passwords',
  'com.apple.systempreferences',
] as const

const SENSITIVE_BUNDLE_SET = new Set<string>(SENSITIVE_APP_BUNDLES.map((b) => b.toLowerCase()))

const SENSITIVE_APP_NAMES = new Set<string>([
  'terminal',
  'iterm',
  'iterm2',
  'keychain access',
  'passwords',
  'system settings',
  'system preferences',
  '1password',
  'bitwarden',
  'lastpass',
  'dashlane',
])

const SELF_APP_NAMES = new Set<string>(['electron', 'neura'])

const KNOWN_BROWSER_NAMES = new Set<string>([
  ...SUPPORTED_MAC_BROWSERS.map((b) => b.toLowerCase()),
  'arc',
  'firefox',
  'microsoft edge',
])

const SENSITIVE_SUBSTRING_PATTERN =
  /(?:login|log-in|signin|sign-in|sign_in|oauth|password|passwd|checkout|banking|payment|payments|vault|1password|bitwarden|lastpass|keychain|webauthn|passkey)/i

const SENSITIVE_BOUNDARY_PATTERN =
  /(?:^|[^a-z0-9])(?:bank|2fa|mfa|otp|totp|sso|saml|auth)(?:[^a-z0-9]|$)/i

const SENSITIVE_QUERY_PARAM_PATTERN =
  /^(?:password|passwd|passcode|otp|2fa|mfa|totp|token|secret|cvv|card_number|ssn)$/i

let eventSeq = 0

function nextEventId(timestamp: number): string {
  return `teach-${timestamp}-${++eventSeq}`
}

export function isSensitiveBrowserUrl(url: string): boolean {
  if (typeof url !== 'string' || !url.trim()) {
    return false
  }

  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return false
  }

  const hostAndPath = `${parsed.hostname}${parsed.pathname}${parsed.hash}`
  if (SENSITIVE_SUBSTRING_PATTERN.test(hostAndPath) || SENSITIVE_BOUNDARY_PATTERN.test(hostAndPath)) {
    return true
  }

  for (const [key, value] of parsed.searchParams.entries()) {
    if (SENSITIVE_QUERY_PARAM_PATTERN.test(key)) {
      return true
    }
    if (
      /^(?:action|mode|page|step|flow|intent)$/i.test(key) &&
      (SENSITIVE_SUBSTRING_PATTERN.test(value) || SENSITIVE_BOUNDARY_PATTERN.test(value))
    ) {
      return true
    }
  }

  return false
}

function detectSearchSiteAndQuery(parsed: URL): { site: SupportedSearchSite; query: string } | null {
  const host = parsed.hostname.toLowerCase()
  const path = parsed.pathname.toLowerCase()

  // Google: google.com/search?q=... or google.<tld>/?q=...
  if (/(?:^|\.)google\.[a-z.]+$/.test(host)) {
    const q = parsed.searchParams.get('q')?.trim()
    if (q) {
      return { site: 'google', query: q }
    }
  }

  // GitHub: github.com/search?q=...
  if ((host === 'github.com' || host === 'www.github.com') && path.startsWith('/search')) {
    const q = parsed.searchParams.get('q')?.trim()
    if (q) {
      return { site: 'github', query: q }
    }
  }

  // YouTube: youtube.com/results?search_query=...
  if (
    (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') &&
    path.startsWith('/results')
  ) {
    const q = parsed.searchParams.get('search_query')?.trim()
    if (q) {
      return { site: 'youtube', query: q }
    }
  }

  // npm: npmjs.com/search?q=...
  if ((host === 'npmjs.com' || host === 'www.npmjs.com') && path.startsWith('/search')) {
    const q = parsed.searchParams.get('q')?.trim()
    if (q) {
      return { site: 'npm', query: q }
    }
  }

  // Reddit: reddit.com/search?q=... or /search/?q=...
  if (
    (host === 'reddit.com' || host === 'www.reddit.com' || host === 'old.reddit.com') &&
    path.startsWith('/search')
  ) {
    const q = parsed.searchParams.get('q')?.trim()
    if (q) {
      return { site: 'reddit', query: q }
    }
  }

  // DuckDuckGo: duckduckgo.com/?q=...
  if (/(?:^|\.)duckduckgo\.com$/.test(host)) {
    const q = parsed.searchParams.get('q')?.trim()
    if (q) {
      return { site: 'duckduckgo', query: q }
    }
  }

  // Wikipedia: wikipedia.org/wiki/... or ?search=...
  if (/(?:^|\.)wikipedia\.org$/.test(host)) {
    const searchParam = parsed.searchParams.get('search')?.trim()
    if (searchParam) {
      return { site: 'wikipedia', query: searchParam }
    }
    if (parsed.pathname.startsWith('/wiki/')) {
      const rawTopic = parsed.pathname.slice('/wiki/'.length)
      if (rawTopic) {
        try {
          const decoded = decodeURIComponent(rawTopic).replace(/_/g, ' ').trim()
          if (decoded && decoded.toLowerCase() !== 'main page') {
            return { site: 'wikipedia', query: decoded }
          }
        } catch {
          const fallback = rawTopic.replace(/_/g, ' ').trim()
          if (fallback) {
            return { site: 'wikipedia', query: fallback }
          }
        }
      }
    }
  }

  return null
}

function cleanPageTitle(title: string, appName: string): string {
  const trimmed = title.trim()
  if (!trimmed) return ''

  const suffixes = [
    ` - ${appName}`,
    ` \u2014 ${appName}`,
    ' - Google Chrome',
    ' - Brave',
    ' - Brave Browser',
    ' \u2014 Safari',
    ' - Safari',
  ]

  let result = trimmed
  for (const suffix of suffixes) {
    if (result.toLowerCase().endsWith(suffix.toLowerCase())) {
      result = result.slice(0, result.length - suffix.length).trim()
    }
  }
  return result
}

export function parseBrowserActivityToEvent(
  appName: string,
  url: string,
  title: string,
  timestamp: number = Date.now(),
): RecordedEvent | null {
  if (typeof url !== 'string' || !url.trim()) {
    return null
  }

  const trimmedUrl = url.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmedUrl)
  } catch {
    return null
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null
  }

  if (isSensitiveBrowserUrl(trimmedUrl)) {
    return null
  }

  const cleanApp = (appName || 'Browser').trim()
  const cleanedTitle = cleanPageTitle(title || '', cleanApp)

  const searchMatch = detectSearchSiteAndQuery(parsed)
  if (searchMatch) {
    return {
      id: nextEventId(timestamp),
      timestamp,
      surface: 'browser',
      kind: 'browser_search',
      appName: cleanApp,
      site: searchMatch.site,
      value: searchMatch.query,
      url: trimmedUrl,
      windowTitle: cleanedTitle || undefined,
      targetLabel: `${searchMatch.site}: ${searchMatch.query}`,
    }
  }

  // Regular URL -> browser_tab
  const cleanHost = parsed.hostname.replace(/^www\./i, '')
  const cleanHostOrTitle = cleanedTitle || cleanHost

  return {
    id: nextEventId(timestamp),
    timestamp,
    surface: 'browser',
    kind: 'browser_tab',
    appName: cleanApp,
    value: cleanHostOrTitle,
    url: trimmedUrl,
    windowTitle: cleanedTitle || undefined,
    targetLabel: cleanHostOrTitle,
  }
}

function isSelfApp(info: FrontmostAppInfo): boolean {
  const appLower = (info.appName || '').trim().toLowerCase()
  const bundleLower = (info.bundleId || '').trim().toLowerCase()
  if (SELF_APP_NAMES.has(appLower) || appLower.startsWith('neura ')) {
    return true
  }
  if (bundleLower === 'com.github.electron' || bundleLower.includes('neura')) {
    return true
  }
  return false
}

function isSensitiveApp(info: FrontmostAppInfo): boolean {
  const bundleLower = (info.bundleId || '').trim().toLowerCase()
  const appLower = (info.appName || '').trim().toLowerCase()
  if (bundleLower && SENSITIVE_BUNDLE_SET.has(bundleLower)) {
    return true
  }
  if (appLower && SENSITIVE_APP_NAMES.has(appLower)) {
    return true
  }
  return false
}

function isKnownBrowser(appName: string): boolean {
  return KNOWN_BROWSER_NAMES.has(appName.trim().toLowerCase())
}

export type BrowserUrlInfo = {
  url: string
  title?: string
}

export type DesktopTeachWatcherOptions = {
  pollFrontmost: () => Promise<FrontmostAppInfo | null>
  pollBrowserUrl?: (appName: string) => Promise<BrowserUrlInfo | null>
  onEvent: (event: RecordedEvent) => void
  onError?: (error: unknown) => void
  intervalMs?: number
  now?: () => number
}

export type DesktopTeachWatcherState = {
  active: boolean
  paused: boolean
  intervalMs: number
  eventsEmitted: number
}

export class DesktopTeachWatcher {
  private readonly pollFrontmost: () => Promise<FrontmostAppInfo | null>
  private readonly pollBrowserUrl?: (appName: string) => Promise<BrowserUrlInfo | null>
  private readonly onEvent: (event: RecordedEvent) => void
  private readonly onError?: (error: unknown) => void
  private readonly intervalMs: number
  private readonly now: () => number

  private active = false
  private paused = false
  private inFlight = false
  private timer: ReturnType<typeof setInterval> | null = null
  private lastAppKey: string | null = null
  private lastBrowserKey: string | null = null
  private eventsEmitted = 0

  constructor(options: DesktopTeachWatcherOptions) {
    this.pollFrontmost = options.pollFrontmost
    this.pollBrowserUrl = options.pollBrowserUrl
    this.onEvent = options.onEvent
    this.onError = options.onError
    this.intervalMs = options.intervalMs ?? 1200
    this.now = options.now ?? (() => Date.now())
  }

  async pollOnce(): Promise<RecordedEvent | null> {
    if (this.paused || this.inFlight) {
      return null
    }
    this.inFlight = true

    try {
      const frontmost = await this.pollFrontmost()
      if (!frontmost || !frontmost.appName?.trim()) {
        return null
      }

      // Skip NEURA itself and Electron host
      if (isSelfApp(frontmost)) {
        return null
      }

      // Skip denylisted sensitive macOS apps
      if (isSensitiveApp(frontmost)) {
        return null
      }

      const appName = frontmost.appName.trim()
      const appKey = (frontmost.bundleId?.trim() || appName).toLowerCase()

      if (this.pollBrowserUrl && isKnownBrowser(appName)) {
        const browserInfo = await this.pollBrowserUrl(appName)
        if (browserInfo && browserInfo.url?.trim()) {
          const browserKey = `${appName.toLowerCase()}::${browserInfo.url.trim()}`
          if (browserKey === this.lastBrowserKey) {
            return null
          }

          this.lastBrowserKey = browserKey
          this.lastAppKey = appKey

          const event = parseBrowserActivityToEvent(
            appName,
            browserInfo.url,
            browserInfo.title ?? frontmost.windowTitle ?? '',
            this.now(),
          )
          if (!event) {
            return null
          }

          this.eventsEmitted += 1
          this.onEvent(event)
          return event
        }
      }

      if (appKey === this.lastAppKey) {
        return null
      }

      this.lastAppKey = appKey
      this.lastBrowserKey = null

      const ts = this.now()
      const event: RecordedEvent = {
        id: nextEventId(ts),
        timestamp: ts,
        surface: 'mac',
        kind: 'open_app',
        appName,
        windowTitle: frontmost.windowTitle?.trim() || undefined,
        targetLabel: appName,
        value: appName,
      }

      this.eventsEmitted += 1
      this.onEvent(event)
      return event
    } catch (error) {
      this.onError?.(error)
      return null
    } finally {
      this.inFlight = false
    }
  }

  start(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.active = true
    this.paused = false
    void this.pollOnce()
    this.timer = setInterval(() => {
      if (this.active && !this.paused) {
        void this.pollOnce()
      }
    }, this.intervalMs)
  }

  pause(): void {
    this.paused = true
  }

  resume(): void {
    this.paused = false
    if (this.active) {
      void this.pollOnce()
    }
  }

  stop(): void {
    this.active = false
    this.paused = false
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.lastAppKey = null
    this.lastBrowserKey = null
  }

  getState(): DesktopTeachWatcherState {
    return {
      active: this.active,
      paused: this.paused,
      intervalMs: this.intervalMs,
      eventsEmitted: this.eventsEmitted,
    }
  }
}
