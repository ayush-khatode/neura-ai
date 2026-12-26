import { describe, expect, it } from 'vitest'
import {
  checkMacPermissions,
  getFrontmostApp,
  isMacHelperBuilt,
  openWindow,
  performDesktopClick,
  performDesktopScroll,
  performDesktopShortcut,
  performDesktopType,
} from './index'

describe('desktop/mac helper integration', () => {
  it('reports whether the macOS helper binary is built', () => {
    const built = isMacHelperBuilt()
    expect(typeof built).toBe('boolean')
    if (process.platform === 'darwin') {
      expect(built).toBe(true)
    }
  })

  it('returns boolean permission flags from checkMacPermissions()', async () => {
    const perms = await checkMacPermissions()
    expect(typeof perms.accessibility).toBe('boolean')
    expect(typeof perms.screenRecording).toBe('boolean')
  })

  it('rejects invalid window IDs in openWindow()', async () => {
    await expect(openWindow('bad-id')).rejects.toThrow('Select an available window.')
    await expect(openWindow('')).rejects.toThrow('Select an available window.')
    await expect(openWindow('zzzz'.repeat(16))).rejects.toThrow('Select an available window.')
  })

  it('returns valid display dimensions and app info from getFrontmostApp()', async () => {
    if (process.platform !== 'darwin') {
      await expect(getFrontmostApp()).rejects.toThrow(/macOS/i)
      return
    }
    const front = await getFrontmostApp()
    expect(typeof front.appName).toBe('string')
    expect(typeof front.bundleId).toBe('string')
    expect(typeof front.windowTitle).toBe('string')
    expect(front.displayWidth).toBeGreaterThan(0)
    expect(front.displayHeight).toBeGreaterThan(0)
    expect(front.scaleFactor).toBeGreaterThan(0)
  })

  it('validates invalid shortcuts and blocks destructive system shortcuts', async () => {
    await expect(performDesktopShortcut({ keys: [] })).rejects.toThrow(/1 and 4 keys/i)
    await expect(
      performDesktopShortcut({ keys: ['cmd', 'shift', 'alt', 'ctrl', 'a'] }),
    ).rejects.toThrow(/1 and 4 keys/i)
    await expect(performDesktopShortcut({ keys: ['cmd'] })).rejects.toThrow(/non-modifier key/i)
    await expect(performDesktopShortcut({ keys: ['cmd', 'f99'] })).rejects.toThrow(/Unsupported shortcut key/i)
    await expect(performDesktopShortcut({ keys: ['cmd', 'q'] })).rejects.toThrow(/Blocked destructive shortcut/i)
    await expect(performDesktopShortcut({ keys: ['ctrl', 'cmd', 'q'] })).rejects.toThrow(/Blocked system-lock shortcut/i)
    await expect(performDesktopShortcut({ keys: ['cmd', 'option', 'esc'] })).rejects.toThrow(/Blocked system force-quit shortcut/i)
  })

  it('validates empty and oversized text in performDesktopType() and bad coordinates/scroll', async () => {
    await expect(performDesktopType({ text: '' })).rejects.toThrow(/must not be empty/i)
    await expect(performDesktopType({ text: 'a'.repeat(2001) })).rejects.toThrow(/2000-character/i)
    await expect(performDesktopClick({ x: -5, y: 100 })).rejects.toThrow(/Invalid click coordinates/i)
    await expect(performDesktopClick({ x: Number.NaN, y: 100 })).rejects.toThrow(/Invalid click coordinates/i)
    await expect(
      performDesktopScroll({ direction: 'sideways' as 'up' }),
    ).rejects.toThrow(/Invalid scroll direction/i)
  })
})
