import { describe, expect, it } from 'vitest'
import {
  buildLinuxActionSpec,
  buildWin32ActionSpec,
  getPlatformCapabilities,
} from './platformDriver'

describe('platformDriver cross-platform capabilities and safe argv builders', () => {
  it('reports accurate capabilities for darwin, win32, and linux', () => {
    const macBuilt = getPlatformCapabilities('darwin', true)
    expect(macBuilt.driverName).toBe('macOS Swift CoreGraphics + Accessibility')
    expect(macBuilt.nativeControlAvailable).toBe(true)
    expect(macBuilt.verifiedOnHost).toBe(true)

    const macUnbuilt = getPlatformCapabilities('darwin', false)
    expect(macUnbuilt.nativeControlAvailable).toBe(false)
    expect(macUnbuilt.verifiedOnHost).toBe(true)

    const win = getPlatformCapabilities('win32')
    expect(win.driverName).toBe('Windows PowerShell + Win32 SendInput (Experimental)')
    expect(win.verifiedOnHost).toBe(false)

    const linux = getPlatformCapabilities('linux')
    expect(linux.driverName).toBe('Linux xdotool + wmctrl (Experimental)')
    expect(linux.verifiedOnHost).toBe(false)
  })

  it('builds safe Windows PowerShell argv specs for allowlisted apps, clicks, typing, scrolling, and shortcuts', () => {
    const openSpec = buildWin32ActionSpec({ kind: 'open_app', app: 'Calculator' })
    expect(openSpec.file).toBe('powershell.exe')
    expect(openSpec.args).toContain('-NoProfile')
    expect(openSpec.args[openSpec.args.length - 1]).toContain("Start-Process -FilePath 'calc.exe'")

    const clickSpec = buildWin32ActionSpec({ kind: 'click', x: 320, y: 240 })
    expect(clickSpec.file).toBe('powershell.exe')
    expect(clickSpec.args[clickSpec.args.length - 1]).toContain('SetCursorPos(320, 240)')

    const typeSpec = buildWin32ActionSpec({ kind: 'type', text: "Hello; $(Remove-Item -Recurse)" })
    expect(typeSpec.file).toBe('powershell.exe')
    // Raw text is Base64 encoded so PowerShell metacharacters are never interpolated
    expect(typeSpec.args[typeSpec.args.length - 1]).not.toContain('Remove-Item')
    expect(typeSpec.args[typeSpec.args.length - 1]).toContain('FromBase64String')

    const scrollSpec = buildWin32ActionSpec({ kind: 'scroll', deltaY: 240 })
    expect(scrollSpec.file).toBe('powershell.exe')
    expect(scrollSpec.args[scrollSpec.args.length - 1]).toContain('mouse_event(0x0800')

    const shortcutSpec = buildWin32ActionSpec({ kind: 'shortcut', keys: ['Ctrl', 'C'] })
    expect(shortcutSpec.file).toBe('powershell.exe')
    expect(shortcutSpec.description).toContain('ctrl+c')
  })

  it('builds safe Linux xdotool and gtk-launch argv specs with option terminators', () => {
    const openSpec = buildLinuxActionSpec({ kind: 'open_app', app: 'Visual Studio Code' })
    expect(openSpec.file).toBe('gtk-launch')
    expect(openSpec.args).toEqual(['code'])

    const clickSpec = buildLinuxActionSpec({ kind: 'click', x: 100, y: 200, doubleClick: true })
    expect(clickSpec.file).toBe('xdotool')
    expect(clickSpec.args).toEqual(['mousemove', '--sync', '100', '200', 'click', '--repeat', '2', '1'])

    const typeSpec = buildLinuxActionSpec({ kind: 'type', text: '--flag-like-text' })
    expect(typeSpec.file).toBe('xdotool')
    expect(typeSpec.args).toEqual(['type', '--clearmodifiers', '--', '--flag-like-text'])

    const scrollSpec = buildLinuxActionSpec({ kind: 'scroll', deltaY: -360 })
    expect(scrollSpec.file).toBe('xdotool')
    expect(scrollSpec.args).toEqual(['click', '--repeat', '3', '4'])

    const shortcutSpec = buildLinuxActionSpec({ kind: 'shortcut', keys: ['Ctrl', 'Shift', 'L'] })
    expect(shortcutSpec.file).toBe('xdotool')
    expect(shortcutSpec.args).toEqual(['key', '--clearmodifiers', '--', 'ctrl+shift+l'])
  })

  it('rejects unallowlisted apps such as cmd.exe, bash, and Terminal on both platforms', () => {
    for (const forbidden of ['cmd.exe', 'powershell.exe', 'bash', 'Terminal', 'sh', 'calc.exe; whoami']) {
      expect(() => buildWin32ActionSpec({ kind: 'open_app', app: forbidden })).toThrow(/allowlist/i)
      expect(() => buildLinuxActionSpec({ kind: 'open_app', app: forbidden })).toThrow(/allowlist/i)
    }
  })

  it('rejects destructive shortcuts and sensitive credentials in typed text', () => {
    expect(() => buildWin32ActionSpec({ kind: 'shortcut', keys: ['Alt', 'F4'] })).toThrow(
      /destructive/i,
    )
    expect(() =>
      buildLinuxActionSpec({ kind: 'shortcut', keys: ['Ctrl', 'Alt', 'Delete'] }),
    ).toThrow(/destructive/i)
    expect(() => buildLinuxActionSpec({ kind: 'shortcut', keys: ['Cmd', 'Q'] })).toThrow(
      /destructive/i,
    )
    expect(() => buildLinuxActionSpec({ kind: 'shortcut', keys: ['Win', 'R'] })).toThrow(
      /destructive/i,
    )

    expect(() =>
      buildWin32ActionSpec({
        kind: 'type',
        text: 'sk-proj-0000000000fakekey1234567890',
      }),
    ).toThrow(/sensitive data/i)
    expect(() =>
      buildLinuxActionSpec({
        kind: 'type',
        text: 'password: supersecretvalue',
      }),
    ).toThrow(/sensitive data/i)
  })
})
