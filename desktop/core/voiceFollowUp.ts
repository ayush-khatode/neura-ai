import type { FrontmostAppInfo } from './types'

export type SupportedVoiceBrowser = 'Brave Browser' | 'Google Chrome' | 'Safari'

export type SupportedVoiceSite =
  | 'youtube'
  | 'github'
  | 'google'
  | 'wikipedia'
  | 'npm'
  | 'reddit'
  | 'duckduckgo'

export type VoiceSessionContext = {
  lastBrowser: SupportedVoiceBrowser | null
  lastSite: SupportedVoiceSite | null
  lastApp: string | null
  lastCommand: string | null
  updatedAt: number
}

export type FollowUpResolution = {
  resolvedCommand: string
  rewritten: boolean
  reason?: string
  nextContext: VoiceSessionContext
}

export const VOICE_CONTEXT_TTL_MS = 10 * 60 * 1000

const STOP_LISTENING_PATTERNS: ReadonlyArray<RegExp> = [
  /^\s*(?:please\s+)?(?:neura\s+)?(?:stop\s+listening|stop\s+voice(?:\s+mode)?|stop\s+continuous(?:\s+voice)?)\b/i,
  /^\s*(?:please\s+)?(?:neura\s+)?(?:turn\s+off|disable|end|pause)\s+(?:continuous\s+)?(?:voice|listening|mic|microphone)\b/i,
  /^\s*(?:please\s+)?(?:neura\s+)?(?:go\s+to\s+sleep|sleep\s+now|mute\s+(?:mic|microphone)|that'?s\s+all\s+neura)\b/i,
]

const SITE_KEYWORDS: ReadonlyArray<{ pattern: RegExp; site: SupportedVoiceSite }> = [
  { pattern: /\byoutube\b/i, site: 'youtube' },
  { pattern: /\bgithub\b/i, site: 'github' },
  { pattern: /\bwikipedia\b|\bwiki\b/i, site: 'wikipedia' },
  { pattern: /\bnpmjs\b|\bnpm\b/i, site: 'npm' },
  { pattern: /\breddit\b/i, site: 'reddit' },
  { pattern: /\bduckduckgo\b|\bddg\b/i, site: 'duckduckgo' },
  { pattern: /\bgoogle\b/i, site: 'google' },
]

const WELL_KNOWN_TAB_SITES =
  /\b(youtube|github|google|wikipedia|wiki|chatgpt|gmail|linkedin|reddit|twitter|notion|figma|convex|npm)\b/i

export function createEmptyVoiceContext(now = Date.now()): VoiceSessionContext {
  return {
    lastBrowser: null,
    lastSite: null,
    lastApp: null,
    lastCommand: null,
    updatedAt: now,
  }
}

export function isStopListeningCommand(transcript: string): boolean {
  const clean = transcript.trim().replace(/[?.!,;:]+$/, '').trim()
  if (!clean) return false
  return STOP_LISTENING_PATTERNS.some((pattern) => pattern.test(clean))
}

export function detectBrowserFromText(text: string): SupportedVoiceBrowser | null {
  if (/\bbrave(?:\s+browser)?\b/i.test(text)) return 'Brave Browser'
  if (/\b(?:google\s+)?chrome\b/i.test(text)) return 'Google Chrome'
  if (/\bsafari\b/i.test(text)) return 'Safari'
  return null
}

export function detectSiteFromText(text: string): SupportedVoiceSite | null {
  for (const entry of SITE_KEYWORDS) {
    if (entry.pattern.test(text)) return entry.site
  }
  return null
}

function detectBrowserFromFrontmost(frontmost?: FrontmostAppInfo | null): SupportedVoiceBrowser | null {
  if (!frontmost?.appName) return null
  return detectBrowserFromText(frontmost.appName)
}

function detectSiteFromFrontmost(frontmost?: FrontmostAppInfo | null): SupportedVoiceSite | null {
  if (!frontmost?.windowTitle) return null
  return detectSiteFromText(frontmost.windowTitle)
}

function cleanQueryPhrase(raw: string): string {
  return raw
    .trim()
    .replace(/[?.!,;:]+$/, '')
    .replace(/^(?:for\s+|about\s+|the\s+|a\s+|an\s+)/i, '')
    .replace(/^(?:specific\s+)?(?:youtube\s+)?(?:video|song|track|channel|tutorial|repo|repository|article|topic)\s+(?:called\s+|named\s+|about\s+|for\s+|on\s+)?/i, '')
    .replace(/^(?:for\s+|about\s+)/i, '')
    .replace(/\s+(?:video|on\s+youtube|on\s+github|on\s+google|on\s+wikipedia|on\s+reddit)$/i, '')
    .trim()
}

export function extractVoiceContextFromCommand(
  command: string,
  prev?: VoiceSessionContext | null,
  frontmost?: FrontmostAppInfo | null,
  now = Date.now(),
): VoiceSessionContext {
  const base =
    prev && now - prev.updatedAt <= VOICE_CONTEXT_TTL_MS
      ? prev
      : createEmptyVoiceContext(now)

  const mentionedBrowser = detectBrowserFromText(command)
  const mentionedSite = detectSiteFromText(command)

  const appMatch = command.match(
    /\b(?:open|launch|start|switch\s+to|focus)\s+(?:the\s+)?(calculator|notes|text\s*edit|notepad|finder|spotify|calendar|preview|visual\s+studio\s+code|vs\s*code|brave(?:\s+browser)?|(?:google\s+)?chrome|safari)\b/i,
  )
  const nextBrowser = mentionedBrowser ?? base.lastBrowser ?? detectBrowserFromFrontmost(frontmost)
  const nextSite = mentionedSite ?? (mentionedBrowser ? base.lastSite : base.lastSite ?? detectSiteFromFrontmost(frontmost))
  const nextApp = mentionedBrowser ?? appMatch?.[1]?.trim() ?? base.lastApp ?? frontmost?.appName ?? null

  return {
    lastBrowser: nextBrowser,
    lastSite: nextSite,
    lastApp: nextApp,
    lastCommand: command.trim() || base.lastCommand,
    updatedAt: now,
  }
}

export function resolveFollowUpVoiceCommand(
  transcript: string,
  prevContext?: VoiceSessionContext | null,
  frontmost?: FrontmostAppInfo | null,
  now = Date.now(),
): FollowUpResolution {
  const clean = transcript.trim().replace(/\s+/g, ' ')
  const freshBase =
    prevContext && now - prevContext.updatedAt <= VOICE_CONTEXT_TTL_MS
      ? prevContext
      : createEmptyVoiceContext(now)

  if (!clean) {
    return {
      resolvedCommand: '',
      rewritten: false,
      nextContext: freshBase,
    }
  }

  const activeBrowser =
    detectBrowserFromText(clean) ?? freshBase.lastBrowser ?? detectBrowserFromFrontmost(frontmost)
  const activeSite =
    detectSiteFromText(clean) ?? freshBase.lastSite ?? detectSiteFromFrontmost(frontmost)

  const explicitlyNamesBrowser = Boolean(detectBrowserFromText(clean))
  const explicitlyNamesOtherApp =
    /\b(?:open|launch|start)\s+(?:the\s+)?(calculator|notes|text\s*edit|notepad|finder|spotify|calendar|preview|visual\s+studio\s+code|vs\s*code)\b/i.test(
      clean,
    )

  // If the user explicitly named a browser or another desktop app, keep as-is and just update context.
  if (explicitlyNamesBrowser || explicitlyNamesOtherApp) {
    const nextContext = extractVoiceContextFromCommand(clean, freshBase, frontmost, now)
    return {
      resolvedCommand: clean,
      rewritten: false,
      nextContext,
    }
  }

  // Follow-up 1: User says "search <query>" / "search a video <query>" / "find <query>" / "play <query>"
  // without repeating the browser (e.g. right after opening YouTube in Brave).
  const searchFollowUpMatch =
    clean.match(
      /^(?:please\s+)?(?:now\s+|and\s+|then\s+)?(?:search|look\s+up|find|play|watch)\s+(.+)$/i,
    ) ?? null

  if (searchFollowUpMatch?.[1] && activeBrowser) {
    const rawTail = searchFollowUpMatch[1].trim()
    const explicitSiteInTail = detectSiteFromText(rawTail)
    const targetSite: SupportedVoiceSite =
      explicitSiteInTail ??
      (/\b(?:video|song|music|trailer|channel|watch|play)\b/i.test(clean)
        ? 'youtube'
        : activeSite ?? 'google')

    const query = cleanQueryPhrase(rawTail)
    if (query) {
      const resolvedCommand = `Open ${activeBrowser} and search ${targetSite} for ${query}`
      return {
        resolvedCommand,
        rewritten: true,
        reason: `Follow-up in ${activeBrowser} (${targetSite})`,
        nextContext: {
          lastBrowser: activeBrowser,
          lastSite: targetSite,
          lastApp: activeBrowser,
          lastCommand: resolvedCommand,
          updatedAt: now,
        },
      }
    }
  }

  // Follow-up 2: User says "open new tab github" / "go to wikipedia" / "switch to youtube tab"
  // while a browser is active in context.
  const tabFollowUpMatch = clean.match(
    /^(?:please\s+)?(?:now\s+|and\s+|then\s+)?(?:open|go\s+to|visit|navigate\s+to|switch\s+to)\s+(?:(?:a|the)\s+)?(?:new\s+tab\s+(?:for\s+|to\s+|of\s+|with\s+)?)?(.+?)(?:\s+tab)?$/i,
  )
  if (tabFollowUpMatch?.[1] && activeBrowser) {
    const candidate = tabFollowUpMatch[1].trim().replace(/[?.!,;:]+$/, '')
    const looksLikeSiteOrUrl =
      WELL_KNOWN_TAB_SITES.test(candidate) ||
      /^https?:\/\//i.test(candidate) ||
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)+/i.test(candidate) ||
      /\btab\b/i.test(clean)

    if (looksLikeSiteOrUrl && candidate) {
      const targetSite = detectSiteFromText(candidate) ?? activeSite
      const resolvedCommand = `Open ${activeBrowser} and go to ${candidate}`
      return {
        resolvedCommand,
        rewritten: true,
        reason: `Follow-up tab in ${activeBrowser}`,
        nextContext: {
          lastBrowser: activeBrowser,
          lastSite: targetSite,
          lastApp: activeBrowser,
          lastCommand: resolvedCommand,
          updatedAt: now,
        },
      }
    }
  }

  const nextContext = extractVoiceContextFromCommand(clean, freshBase, frontmost, now)
  return {
    resolvedCommand: clean,
    rewritten: false,
    nextContext,
  }
}

export function formatVoiceContextBadge(context: VoiceSessionContext | null): string | null {
  if (!context) return null
  if (context.lastBrowser && context.lastSite) {
    return `${context.lastBrowser} · ${context.lastSite}`
  }
  if (context.lastBrowser) return context.lastBrowser
  if (context.lastApp) return context.lastApp
  return null
}
