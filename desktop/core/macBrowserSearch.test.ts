import { describe, expect, it } from 'vitest'
import {
  SUPPORTED_MAC_BROWSERS,
  SUPPORTED_SEARCH_SITES,
  buildSafeSearchUrl,
  validateMacBrowser,
} from './macBrowserSearch'

describe('macBrowserSearch', () => {
  it('exposes the 7 supported search sites and 3 supported macOS browsers', () => {
    expect(SUPPORTED_SEARCH_SITES).toEqual([
      'github',
      'youtube',
      'google',
      'wikipedia',
      'npm',
      'reddit',
      'duckduckgo',
    ])
    expect(SUPPORTED_MAC_BROWSERS).toEqual(['Brave Browser', 'Google Chrome', 'Safari'])
  })

  it('builds safe HTTPS search URLs for all 7 supported sites', () => {
    expect(buildSafeSearchUrl('github', 'electron')).toBe('https://github.com/search?q=electron')
    expect(buildSafeSearchUrl('youtube', 'electron')).toBe(
      'https://www.youtube.com/results?search_query=electron',
    )
    expect(buildSafeSearchUrl('google', 'electron')).toBe(
      'https://www.google.com/search?q=electron',
    )
    expect(buildSafeSearchUrl('wikipedia', 'electron')).toBe(
      'https://en.wikipedia.org/w/index.php?search=electron',
    )
    expect(buildSafeSearchUrl('npm', 'electron')).toBe('https://www.npmjs.com/search?q=electron')
    expect(buildSafeSearchUrl('reddit', 'electron')).toBe(
      'https://www.reddit.com/search/?q=electron',
    )
    expect(buildSafeSearchUrl('duckduckgo', 'electron')).toBe('https://duckduckgo.com/?q=electron')
  })

  it('defaults unknown sites safely to Google search', () => {
    expect(buildSafeSearchUrl('unknown-site', 'neura ai')).toBe(
      'https://www.google.com/search?q=neura%20ai',
    )
    expect(buildSafeSearchUrl('  GITHUB  ', 'vitest')).toBe('https://github.com/search?q=vitest')
  })

  it('URL-encodes spaces and special characters and strips control characters', () => {
    expect(buildSafeSearchUrl('google', 'react hooks & state + 100% #1')).toBe(
      'https://www.google.com/search?q=react%20hooks%20%26%20state%20%2B%20100%25%20%231',
    )
    expect(buildSafeSearchUrl('github', '  hello\x00\x07\nworld  ')).toBe(
      'https://github.com/search?q=helloworld',
    )
  })

  it('rejects empty, whitespace-only, and overly long queries', () => {
    expect(() => buildSafeSearchUrl('google', '')).toThrow(/empty/i)
    expect(() => buildSafeSearchUrl('google', '   \t\r\n  ')).toThrow(/empty/i)
    expect(() => buildSafeSearchUrl('google', '\x00\x1f')).toThrow(/empty/i)
    expect(() => buildSafeSearchUrl('google', 'a'.repeat(301))).toThrow(/300/)
    expect(buildSafeSearchUrl('google', 'a'.repeat(300))).toBe(
      `https://www.google.com/search?q=${'a'.repeat(300)}`,
    )
  })

  it('rejects javascript:, file:, data:, and <script> payloads', () => {
    expect(() => buildSafeSearchUrl('google', 'javascript:alert(1)')).toThrow(/disallowed/i)
    expect(() => buildSafeSearchUrl('github', 'JAVA\x00SCRIPT:alert(1)')).toThrow(/disallowed/i)
    expect(() => buildSafeSearchUrl('google', 'file:///etc/passwd')).toThrow(/disallowed/i)
    expect(() => buildSafeSearchUrl('google', 'data:text/html,<h1>x</h1>')).toThrow(/disallowed/i)
    expect(() => buildSafeSearchUrl('youtube', '<script>alert(1)</script>')).toThrow(/disallowed/i)
    expect(() => buildSafeSearchUrl('reddit', '<  SCRIPT src="x">')).toThrow(/disallowed/i)
  })

  it('validates approved macOS browsers and rejects dangerous apps', () => {
    expect(validateMacBrowser('Brave Browser')).toBe('Brave Browser')
    expect(validateMacBrowser('Google Chrome')).toBe('Google Chrome')
    expect(validateMacBrowser('Safari')).toBe('Safari')

    expect(() => validateMacBrowser('Terminal')).toThrow(/Unsupported macOS browser/i)
    expect(() => validateMacBrowser('Keychain Access')).toThrow(/Unsupported macOS browser/i)
    expect(() => validateMacBrowser('Finder')).toThrow(/Unsupported macOS browser/i)
    expect(() => validateMacBrowser('')).toThrow(/Unsupported macOS browser/i)
  })
})
