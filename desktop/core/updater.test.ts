import { describe, expect, it, vi } from 'vitest'
import { checkForNeuraUpdate, compareSemver } from './updater'

describe('updater semver and GitHub releases checker', () => {
  it('compares semver versions accurately including leading v and pre-release tags', () => {
    expect(compareSemver('v1.2.3', '1.2.3')).toBe(0)
    expect(compareSemver('1.2.4', '1.2.3')).toBe(1)
    expect(compareSemver('1.2.3', '1.3.0')).toBe(-1)
    expect(compareSemver('2.0.0', '1.9.9')).toBe(1)
    expect(compareSemver('1.0.0', '1.0.0-beta.1')).toBe(1)
    expect(compareSemver('1.0.0-alpha.2', '1.0.0-alpha.10')).toBe(-1)
    expect(compareSemver('1.0.0-beta.1', '1.0.0-alpha.9')).toBe(1)
  })

  it('detects when a newer GitHub release is available without downloading binaries', async () => {
    const mockFetch = vi.fn(async (input: string | URL) => {
      expect(String(input)).toBe(
        'https://api.github.com/repos/ayushonwork15-sys/neura/releases/latest',
      )
      return new Response(
        JSON.stringify({
          tag_name: 'v0.3.0',
          html_url: 'https://github.com/ayushonwork15-sys/neura/releases/tag/v0.3.0',
          body: 'Added connectors hub and cross-platform adapters.',
        }),
        { status: 200 },
      )
    })

    const result = await checkForNeuraUpdate({
      currentVersion: '0.1.0',
      fetchImpl: mockFetch,
    })

    expect(result.updateAvailable).toBe(true)
    expect(result.currentVersion).toBe('0.1.0')
    expect(result.latestVersion).toBe('0.3.0')
    expect(result.releaseUrl).toBe(
      'https://github.com/ayushonwork15-sys/neura/releases/tag/v0.3.0',
    )
    expect(result.releaseNotes).toContain('connectors hub')
    expect(result.error).toBeUndefined()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('reports up-to-date when current version matches or exceeds the latest release', async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          tag_name: 'v0.2.0',
          html_url: 'https://github.com/ayushonwork15-sys/neura/releases/tag/v0.2.0',
        }),
        { status: 200 },
      )
    })

    const same = await checkForNeuraUpdate({ currentVersion: '0.2.0', fetchImpl: mockFetch })
    expect(same.updateAvailable).toBe(false)
    expect(same.latestVersion).toBe('0.2.0')
    expect(same.error).toBeUndefined()

    const ahead = await checkForNeuraUpdate({ currentVersion: '0.3.0', fetchImpl: mockFetch })
    expect(ahead.updateAvailable).toBe(false)
    expect(ahead.latestVersion).toBe('0.2.0')
  })

  it('handles 404 (no published releases yet) gracefully', async () => {
    const mockFetch = vi.fn(async () => new Response('Not Found', { status: 404 }))

    const result = await checkForNeuraUpdate({
      currentVersion: '0.1.0',
      fetchImpl: mockFetch,
    })

    expect(result.updateAvailable).toBe(false)
    expect(result.latestVersion).toBeNull()
    expect(result.releaseUrl).toBe('https://github.com/ayushonwork15-sys/neura/releases')
    expect(result.error).toMatch(/no published releases/i)
  })

  it('handles offline / network failures cleanly without throwing', async () => {
    const mockFetch = vi.fn(async () => {
      throw new Error('ENOTFOUND api.github.com')
    })

    const result = await checkForNeuraUpdate({
      currentVersion: '0.1.0',
      fetchImpl: mockFetch,
    })

    expect(result.updateAvailable).toBe(false)
    expect(result.latestVersion).toBeNull()
    expect(result.error).toContain('ENOTFOUND')
  })
})
