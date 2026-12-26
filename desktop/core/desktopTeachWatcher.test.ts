import { describe, expect, it, vi } from 'vitest'
import {
  DesktopTeachWatcher,
  SENSITIVE_APP_BUNDLES,
  isSensitiveBrowserUrl,
  parseBrowserActivityToEvent,
} from './desktopTeachWatcher'
import type { FrontmostAppInfo, RecordedEvent } from './types'

function makeFrontmost(appName: string, bundleId: string, windowTitle = ''): FrontmostAppInfo {
  return {
    appName,
    bundleId,
    windowTitle,
    displayWidth: 1440,
    displayHeight: 900,
    scaleFactor: 2,
  }
}

describe('desktopTeachWatcher', () => {
  it('parses search URLs from Google, GitHub, YouTube, npm, Reddit, DuckDuckGo, and Wikipedia into browser_search events', () => {
    const github = parseBrowserActivityToEvent(
      'Google Chrome',
      'https://github.com/search?q=electron+ipc',
      'Search · electron ipc - Google Chrome',
      1000,
    )
    expect(github).toMatchObject({
      surface: 'browser',
      kind: 'browser_search',
      appName: 'Google Chrome',
      site: 'github',
      value: 'electron ipc',
      url: 'https://github.com/search?q=electron+ipc',
    })

    const youtube = parseBrowserActivityToEvent(
      'Brave Browser',
      'https://www.youtube.com/results?search_query=typescript+tips',
      'typescript tips - YouTube',
      1001,
    )
    expect(youtube).toMatchObject({
      kind: 'browser_search',
      appName: 'Brave Browser',
      site: 'youtube',
      value: 'typescript tips',
    })

    const google = parseBrowserActivityToEvent(
      'Safari',
      'https://www.google.com/search?q=vitest+fake+timers',
      'vitest fake timers - Google Search',
      1002,
    )
    expect(google).toMatchObject({
      kind: 'browser_search',
      appName: 'Safari',
      site: 'google',
      value: 'vitest fake timers',
    })

    const npm = parseBrowserActivityToEvent(
      'Google Chrome',
      'https://www.npmjs.com/search?q=zod',
      'zod - npm search',
      1003,
    )
    expect(npm).toMatchObject({ kind: 'browser_search', site: 'npm', value: 'zod' })

    const reddit = parseBrowserActivityToEvent(
      'Google Chrome',
      'https://www.reddit.com/search/?q=macOS+automation',
      'Reddit',
      1004,
    )
    expect(reddit).toMatchObject({
      kind: 'browser_search',
      site: 'reddit',
      value: 'macOS automation',
    })

    const ddg = parseBrowserActivityToEvent(
      'Brave Browser',
      'https://duckduckgo.com/?q=privacy+search',
      'DuckDuckGo',
      1005,
    )
    expect(ddg).toMatchObject({
      kind: 'browser_search',
      site: 'duckduckgo',
      value: 'privacy search',
    })

    const wikiArticle = parseBrowserActivityToEvent(
      'Safari',
      'https://en.wikipedia.org/wiki/TypeScript',
      'TypeScript - Wikipedia',
      1006,
    )
    expect(wikiArticle).toMatchObject({
      kind: 'browser_search',
      site: 'wikipedia',
      value: 'TypeScript',
    })

    const wikiQuery = parseBrowserActivityToEvent(
      'Safari',
      'https://en.wikipedia.org/w/index.php?search=Ada+Lovelace',
      'Wikipedia',
      1007,
    )
    expect(wikiQuery).toMatchObject({
      kind: 'browser_search',
      site: 'wikipedia',
      value: 'Ada Lovelace',
    })
  })

  it('parses regular HTTPS URLs into browser_tab events and ignores non-HTTP schemes', () => {
    const withTitle = parseBrowserActivityToEvent(
      'Google Chrome',
      'https://docs.vitest.dev/guide/',
      'Getting Started | Vitest - Google Chrome',
      2000,
    )
    expect(withTitle).toMatchObject({
      surface: 'browser',
      kind: 'browser_tab',
      appName: 'Google Chrome',
      value: 'Getting Started | Vitest',
      url: 'https://docs.vitest.dev/guide/',
    })

    const hostFallback = parseBrowserActivityToEvent(
      'Safari',
      'https://www.typescriptlang.org/docs/',
      '',
      2001,
    )
    expect(hostFallback).toMatchObject({
      kind: 'browser_tab',
      appName: 'Safari',
      value: 'typescriptlang.org',
      url: 'https://www.typescriptlang.org/docs/',
    })

    expect(parseBrowserActivityToEvent('Google Chrome', 'chrome://settings', 'Settings')).toBeNull()
    expect(parseBrowserActivityToEvent('Safari', 'about:blank', '')).toBeNull()
  })

  it('blocks sensitive browser URLs and denylisted macOS apps like Terminal and Keychain', async () => {
    expect(SENSITIVE_APP_BUNDLES).toEqual([
      'com.apple.Terminal',
      'com.googlecode.iterm2',
      'com.apple.keychainaccess',
      'com.apple.Passwords',
      'com.apple.systempreferences',
    ])

    const sensitiveUrls = [
      'https://github.com/login',
      'https://accounts.google.com/signin/v2',
      'https://auth.example.com/oauth/authorize',
      'https://example.com/reset-password',
      'https://app.example.com/security/2fa',
      'https://shop.example.com/checkout',
      'https://online.mybank.com/banking/accounts',
      'https://pay.example.com/payment/confirm',
      'https://vault.bitwarden.com/#/',
    ]
    for (const url of sensitiveUrls) {
      expect(isSensitiveBrowserUrl(url)).toBe(true)
      expect(parseBrowserActivityToEvent('Google Chrome', url, 'Sensitive')).toBeNull()
    }

    expect(isSensitiveBrowserUrl('https://docs.python.org/3/')).toBe(false)

    const emitted: RecordedEvent[] = []
    const apps: FrontmostAppInfo[] = [
      makeFrontmost('Terminal', 'com.apple.Terminal', 'zsh'),
      makeFrontmost('iTerm2', 'com.googlecode.iterm2', 'bash'),
      makeFrontmost('Keychain Access', 'com.apple.keychainaccess', 'login'),
      makeFrontmost('Passwords', 'com.apple.Passwords', 'Passwords'),
      makeFrontmost('System Settings', 'com.apple.systempreferences', 'Privacy'),
    ]
    let idx = 0

    const watcher = new DesktopTeachWatcher({
      pollFrontmost: async () => apps[idx++] ?? null,
      onEvent: (ev) => emitted.push(ev),
    })

    for (let i = 0; i < apps.length; i++) {
      await watcher.pollOnce()
    }

    expect(emitted).toHaveLength(0)
  })

  it('skips NEURA and Electron host windows via self-filtering', async () => {
    const emitted: RecordedEvent[] = []
    const apps: FrontmostAppInfo[] = [
      makeFrontmost('NEURA', 'ai.neura.desktop', 'NEURA Command Bar'),
      makeFrontmost('Electron', 'com.github.Electron', 'NEURA'),
      makeFrontmost('Notes', 'com.apple.Notes', 'Meeting Notes'),
    ]
    let idx = 0

    const watcher = new DesktopTeachWatcher({
      pollFrontmost: async () => apps[idx++] ?? null,
      onEvent: (ev) => emitted.push(ev),
    })

    await watcher.pollOnce()
    await watcher.pollOnce()
    await watcher.pollOnce()

    expect(emitted).toHaveLength(1)
    expect(emitted[0]).toMatchObject({
      kind: 'open_app',
      appName: 'Notes',
      surface: 'mac',
    })
  })

  it('deduplicates consecutive identical app and browser URL polls', async () => {
    const emitted: RecordedEvent[] = []
    const sequence: Array<{ app: FrontmostAppInfo; browserUrl?: string; browserTitle?: string }> = [
      { app: makeFrontmost('Notes', 'com.apple.Notes', 'Todo') },
      { app: makeFrontmost('Notes', 'com.apple.Notes', 'Todo') }, // duplicate app
      {
        app: makeFrontmost('Google Chrome', 'com.google.Chrome', 'GitHub'),
        browserUrl: 'https://github.com/search?q=skydive',
        browserTitle: 'GitHub Search',
      },
      {
        app: makeFrontmost('Google Chrome', 'com.google.Chrome', 'GitHub'),
        browserUrl: 'https://github.com/search?q=skydive', // duplicate URL
        browserTitle: 'GitHub Search',
      },
      {
        app: makeFrontmost('Google Chrome', 'com.google.Chrome', 'Docs'),
        browserUrl: 'https://react.dev/learn', // new URL -> emits browser_tab
        browserTitle: 'Quick Start – React',
      },
    ]
    let idx = 0

    const watcher = new DesktopTeachWatcher({
      pollFrontmost: async () => sequence[idx]?.app ?? null,
      pollBrowserUrl: async () => {
        const item = sequence[idx]
        return item?.browserUrl ? { url: item.browserUrl, title: item.browserTitle } : null
      },
      onEvent: (ev) => emitted.push(ev),
    })

    for (let i = 0; i < sequence.length; i++) {
      idx = i
      await watcher.pollOnce()
    }

    expect(emitted).toHaveLength(3)
    expect(emitted[0]).toMatchObject({ kind: 'open_app', appName: 'Notes' })
    expect(emitted[1]).toMatchObject({
      kind: 'browser_search',
      appName: 'Google Chrome',
      site: 'github',
      value: 'skydive',
    })
    expect(emitted[2]).toMatchObject({
      kind: 'browser_tab',
      appName: 'Google Chrome',
      value: 'Quick Start – React',
      url: 'https://react.dev/learn',
    })
  })

  it('respects pause() and resume() lifecycle controls', async () => {
    const emitted: RecordedEvent[] = []
    let currentApp = makeFrontmost('Finder', 'com.apple.finder', 'Downloads')
    const pollFrontmost = vi.fn(async () => currentApp)

    const watcher = new DesktopTeachWatcher({
      pollFrontmost,
      onEvent: (ev) => emitted.push(ev),
    })

    await watcher.pollOnce()
    expect(emitted).toHaveLength(1)

    watcher.pause()
    expect(watcher.getState().paused).toBe(true)

    currentApp = makeFrontmost('Slack', 'com.tinyspeck.slackmacgap', 'General')
    const whilePaused = await watcher.pollOnce()
    expect(whilePaused).toBeNull()
    expect(emitted).toHaveLength(1)
    expect(pollFrontmost).toHaveBeenCalledTimes(1)

    watcher.resume()
    expect(watcher.getState().paused).toBe(false)

    await watcher.pollOnce()
    expect(emitted).toHaveLength(2)
    expect(emitted[1]).toMatchObject({ kind: 'open_app', appName: 'Slack' })

    watcher.stop()
    expect(watcher.getState().active).toBe(false)
  })
})
