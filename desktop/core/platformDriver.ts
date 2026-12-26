import { containsSensitiveData } from './memoryStore'
import type { PlatformCapabilities } from './types'

export type PlatformAction =
  | { kind: 'open_app'; app: string }
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right'; doubleClick?: boolean }
  | { kind: 'type'; text: string }
  | { kind: 'scroll'; deltaY: number; x?: number; y?: number }
  | { kind: 'shortcut'; keys: string[] }

export type Win32CommandSpec = {
  file: 'powershell.exe'
  args: string[]
  description: string
}

export type LinuxCommandSpec = {
  file: 'xdotool' | 'gtk-launch' | 'wmctrl'
  args: string[]
  description: string
}

export const ALLOWLISTED_APPS = [
  'Calculator',
  'Notepad',
  'Brave Browser',
  'Google Chrome',
  'Visual Studio Code',
  'Explorer',
] as const

type AllowedAppName = (typeof ALLOWLISTED_APPS)[number]

const WIN32_APP_MAP: Record<string, { canonical: AllowedAppName; executable: string }> = {
  calculator: { canonical: 'Calculator', executable: 'calc.exe' },
  notepad: { canonical: 'Notepad', executable: 'notepad.exe' },
  'brave browser': { canonical: 'Brave Browser', executable: 'brave.exe' },
  'google chrome': { canonical: 'Google Chrome', executable: 'chrome.exe' },
  'visual studio code': { canonical: 'Visual Studio Code', executable: 'code' },
  explorer: { canonical: 'Explorer', executable: 'explorer.exe' },
}

const LINUX_APP_MAP: Record<string, { canonical: AllowedAppName; desktopId: string }> = {
  calculator: { canonical: 'Calculator', desktopId: 'org.gnome.Calculator' },
  notepad: { canonical: 'Notepad', desktopId: 'org.gnome.TextEditor' },
  'brave browser': { canonical: 'Brave Browser', desktopId: 'brave-browser' },
  'google chrome': { canonical: 'Google Chrome', desktopId: 'google-chrome' },
  'visual studio code': { canonical: 'Visual Studio Code', desktopId: 'code' },
  explorer: { canonical: 'Explorer', desktopId: 'org.gnome.Nautilus' },
}

const MODIFIER_ALIASES: Record<string, 'ctrl' | 'alt' | 'shift' | 'meta'> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  super: 'meta',
  win: 'meta',
}

const SPECIAL_KEY_MAP: Record<string, { win32: string; linux: string }> = {
  enter: { win32: '{ENTER}', linux: 'Return' },
  return: { win32: '{ENTER}', linux: 'Return' },
  tab: { win32: '{TAB}', linux: 'Tab' },
  esc: { win32: '{ESC}', linux: 'Escape' },
  escape: { win32: '{ESC}', linux: 'Escape' },
  space: { win32: ' ', linux: 'space' },
  backspace: { win32: '{BACKSPACE}', linux: 'BackSpace' },
  delete: { win32: '{DELETE}', linux: 'Delete' },
  del: { win32: '{DELETE}', linux: 'Delete' },
  up: { win32: '{UP}', linux: 'Up' },
  down: { win32: '{DOWN}', linux: 'Down' },
  left: { win32: '{LEFT}', linux: 'Left' },
  right: { win32: '{RIGHT}', linux: 'Right' },
  home: { win32: '{HOME}', linux: 'Home' },
  end: { win32: '{END}', linux: 'End' },
  pageup: { win32: '{PGUP}', linux: 'Page_Up' },
  pagedown: { win32: '{PGDN}', linux: 'Page_Down' },
  f1: { win32: '{F1}', linux: 'F1' },
  f2: { win32: '{F2}', linux: 'F2' },
  f3: { win32: '{F3}', linux: 'F3' },
  f4: { win32: '{F4}', linux: 'F4' },
  f5: { win32: '{F5}', linux: 'F5' },
  f6: { win32: '{F6}', linux: 'F6' },
  f7: { win32: '{F7}', linux: 'F7' },
  f8: { win32: '{F8}', linux: 'F8' },
  f9: { win32: '{F9}', linux: 'F9' },
  f10: { win32: '{F10}', linux: 'F10' },
  f11: { win32: '{F11}', linux: 'F11' },
  f12: { win32: '{F12}', linux: 'F12' },
}

const MODIFIER_ORDER: ReadonlyArray<'ctrl' | 'alt' | 'shift' | 'meta'> = [
  'ctrl',
  'alt',
  'shift',
  'meta',
]

const DESTRUCTIVE_SHORTCUTS = new Set([
  'alt+f4',
  'ctrl+alt+delete',
  'ctrl+alt+backspace',
  'ctrl+shift+q',
  'meta+q',
  'alt+meta+escape',
  'meta+r',
  'meta+l',
])

const MAX_COORD = 16_384
const MAX_TYPE_LENGTH = 1_000

export function getPlatformCapabilities(
  platform: NodeJS.Platform = process.platform,
  macHelperBuilt = false,
): PlatformCapabilities {
  if (platform === 'darwin') {
    const ready = Boolean(macHelperBuilt)
    return {
      platform: 'darwin',
      driverName: 'macOS Swift CoreGraphics + Accessibility',
      nativeControlAvailable: ready,
      verifiedOnHost: true,
      supportedActions: [
        'open_app',
        'click',
        'type',
        'scroll',
        'shortcut',
        'screenshot',
        'frontmost_app',
        'displays',
      ],
      notes: ready
        ? 'Native Swift CoreGraphics + Accessibility helper is built and verified on macOS.'
        : 'macOS native Swift helper is not built yet. Run `npm run build:mac` to enable native control.',
    }
  }

  if (platform === 'win32') {
    return {
      platform: 'win32',
      driverName: 'Windows PowerShell + Win32 SendInput (Experimental)',
      nativeControlAvailable: false,
      verifiedOnHost: false,
      supportedActions: ['open_app', 'click', 'type', 'scroll', 'shortcut'],
      notes:
        'Experimental Windows PowerShell + Win32 SendInput adapter with strict allowlist and zero shell interpolation (not yet verified on this host).',
    }
  }

  if (platform === 'linux') {
    return {
      platform: 'linux',
      driverName: 'Linux xdotool + wmctrl (Experimental)',
      nativeControlAvailable: false,
      verifiedOnHost: false,
      supportedActions: ['open_app', 'click', 'type', 'scroll', 'shortcut'],
      notes:
        'Experimental Linux xdotool + gtk-launch + wmctrl adapter for X11 sessions (not yet verified on this host).',
    }
  }

  return {
    platform,
    driverName: `Unsupported Platform (${platform})`,
    nativeControlAvailable: false,
    verifiedOnHost: false,
    supportedActions: [],
    notes: `Native desktop automation is not available on platform "${platform}".`,
  }
}

function validateCoordinate(value: number, axis: 'x' | 'y'): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Coordinate ${axis} must be a finite number.`)
  }
  const rounded = Math.round(value)
  if (rounded < 0 || rounded > MAX_COORD) {
    throw new Error(`Coordinate ${axis} must be between 0 and ${MAX_COORD}.`)
  }
  return rounded
}

function validateTypeText(text: string): string {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('Text to type must be a non-empty string.')
  }
  if (text.length > MAX_TYPE_LENGTH) {
    throw new Error(`Text to type exceeds maximum length of ${MAX_TYPE_LENGTH} characters.`)
  }
  if (text.includes('\0')) {
    throw new Error('Text to type must not contain null bytes.')
  }
  if (containsSensitiveData(text)) {
    throw new Error('Blocked typing text because sensitive data or credentials were detected.')
  }
  return text
}

function validateScrollDelta(deltaY: number): number {
  if (typeof deltaY !== 'number' || !Number.isFinite(deltaY) || Math.round(deltaY) === 0) {
    throw new Error('Scroll deltaY must be a non-zero finite number.')
  }
  const rounded = Math.round(deltaY)
  if (Math.abs(rounded) > 5_000) {
    throw new Error('Scroll deltaY must be within -5000..5000.')
  }
  return rounded
}

function validateShortcutKeys(keys: string[]): {
  modifiers: Array<'ctrl' | 'alt' | 'shift' | 'meta'>
  mainKey: string
  canonicalSignature: string
} {
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > 4) {
    throw new Error('Shortcut must specify between 1 and 4 keys.')
  }

  const modifierSet = new Set<'ctrl' | 'alt' | 'shift' | 'meta'>()
  const nonModifiers: string[] = []

  for (const raw of keys) {
    if (typeof raw !== 'string') {
      throw new Error('Each shortcut key must be a string.')
    }
    const normalized = raw.trim().toLowerCase()
    if (!normalized) {
      throw new Error('Shortcut keys cannot be empty.')
    }
    const mod = MODIFIER_ALIASES[normalized]
    if (mod) {
      modifierSet.add(mod)
      continue
    }
    if (/^[a-z0-9]$/.test(normalized) || normalized in SPECIAL_KEY_MAP) {
      const canonicalKey =
        normalized === 'del'
          ? 'delete'
          : normalized === 'esc'
            ? 'escape'
            : normalized === 'return'
              ? 'enter'
              : normalized
      nonModifiers.push(canonicalKey)
      continue
    }
    throw new Error(`Unsupported or disallowed shortcut key: "${raw}".`)
  }

  if (nonModifiers.length !== 1) {
    throw new Error('Shortcut must include exactly one primary non-modifier key.')
  }

  const modifiers = MODIFIER_ORDER.filter((m) => modifierSet.has(m))
  const mainKey = nonModifiers[0]
  const canonicalSignature = [...modifiers, mainKey].join('+')

  if (
    DESTRUCTIVE_SHORTCUTS.has(canonicalSignature) ||
    (modifierSet.has('ctrl') && modifierSet.has('alt') && /^f([1-9]|1[0-2])$/.test(mainKey))
  ) {
    throw new Error(`Blocked destructive or system-level shortcut: "${canonicalSignature}".`)
  }

  return { modifiers, mainKey, canonicalSignature }
}

function escapeWin32SendKeys(text: string): string {
  return text.replace(/[+^%~(){}[\]]/g, (ch) => `{${ch}}`)
}

function buildPowerShellArgs(script: string): string[] {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]
}

export function buildWin32ActionSpec(action: PlatformAction): Win32CommandSpec {
  switch (action.kind) {
    case 'open_app': {
      const entry = WIN32_APP_MAP[action.app.trim().toLowerCase()]
      if (!entry) {
        throw new Error(
          `App "${action.app}" is not in the Windows allowlist (${ALLOWLISTED_APPS.join(', ')}).`,
        )
      }
      const script = `Start-Process -FilePath '${entry.executable}'`
      return {
        file: 'powershell.exe',
        args: buildPowerShellArgs(script),
        description: `Launch ${entry.canonical} on Windows`,
      }
    }

    case 'click': {
      const x = validateCoordinate(action.x, 'x')
      const y = validateCoordinate(action.y, 'y')
      const isRight = action.button === 'right'
      const downFlag = isRight ? '0x0008' : '0x0002'
      const upFlag = isRight ? '0x0010' : '0x0004'
      const clicks = action.doubleClick ? 2 : 1
      const script = [
        "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\"user32.dll\")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);' -Name NeuraWin32 -Namespace Neura",
        `[Neura.NeuraWin32]::SetCursorPos(${x}, ${y}) | Out-Null`,
        `for ($i = 0; $i -lt ${clicks}; $i++) { [Neura.NeuraWin32]::mouse_event(${downFlag}, 0, 0, 0, [UIntPtr]::Zero); [Neura.NeuraWin32]::mouse_event(${upFlag}, 0, 0, 0, [UIntPtr]::Zero) }`,
      ].join('; ')
      return {
        file: 'powershell.exe',
        args: buildPowerShellArgs(script),
        description: `${action.doubleClick ? 'Double-click' : 'Click'} (${x}, ${y}) on Windows`,
      }
    }

    case 'type': {
      const text = validateTypeText(action.text)
      // Base64-encode the escaped SendKeys payload so raw text is never interpolated into PowerShell syntax.
      const encoded = Buffer.from(escapeWin32SendKeys(text), 'utf8').toString('base64')
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        `$payload = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encoded}'))`,
        '[System.Windows.Forms.SendKeys]::SendWait($payload)',
      ].join('; ')
      return {
        file: 'powershell.exe',
        args: buildPowerShellArgs(script),
        description: `Type ${text.length} characters on Windows`,
      }
    }

    case 'scroll': {
      const deltaY = validateScrollDelta(action.deltaY)
      const moveStmt =
        action.x !== undefined && action.y !== undefined
          ? `[Neura.NeuraWin32]::SetCursorPos(${validateCoordinate(action.x, 'x')}, ${validateCoordinate(action.y, 'y')}) | Out-Null; `
          : ''
      // Win32 WHEEL_DELTA is positive for scroll up, negative for scroll down.
      const wheelDelta = -deltaY
      const script = [
        "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\"user32.dll\")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);' -Name NeuraWin32 -Namespace Neura",
        `${moveStmt}[Neura.NeuraWin32]::mouse_event(0x0800, 0, 0, ${wheelDelta}, [UIntPtr]::Zero)`,
      ].join('; ')
      return {
        file: 'powershell.exe',
        args: buildPowerShellArgs(script),
        description: `Scroll deltaY=${deltaY} on Windows`,
      }
    }

    case 'shortcut': {
      const { modifiers, mainKey, canonicalSignature } = validateShortcutKeys(action.keys)
      if (modifiers.includes('meta')) {
        throw new Error(
          `Win32 SendKeys does not safely support Meta/Win shortcut "${canonicalSignature}".`,
        )
      }
      const prefix = modifiers
        .map((mod) => (mod === 'ctrl' ? '^' : mod === 'alt' ? '%' : '+'))
        .join('')
      const keyToken = SPECIAL_KEY_MAP[mainKey]?.win32 ?? mainKey
      const encoded = Buffer.from(`${prefix}${keyToken}`, 'utf8').toString('base64')
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        `$keys = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encoded}'))`,
        '[System.Windows.Forms.SendKeys]::SendWait($keys)',
      ].join('; ')
      return {
        file: 'powershell.exe',
        args: buildPowerShellArgs(script),
        description: `Send shortcut ${canonicalSignature} on Windows`,
      }
    }
  }
}

export function buildLinuxActionSpec(action: PlatformAction): LinuxCommandSpec {
  switch (action.kind) {
    case 'open_app': {
      const entry = LINUX_APP_MAP[action.app.trim().toLowerCase()]
      if (!entry) {
        throw new Error(
          `App "${action.app}" is not in the Linux allowlist (${ALLOWLISTED_APPS.join(', ')}).`,
        )
      }
      return {
        file: 'gtk-launch',
        args: [entry.desktopId],
        description: `Launch ${entry.canonical} on Linux`,
      }
    }

    case 'click': {
      const x = validateCoordinate(action.x, 'x')
      const y = validateCoordinate(action.y, 'y')
      const buttonCode = action.button === 'right' ? '3' : '1'
      const args = ['mousemove', '--sync', String(x), String(y), 'click']
      if (action.doubleClick) {
        args.push('--repeat', '2')
      }
      args.push(buttonCode)
      return {
        file: 'xdotool',
        args,
        description: `${action.doubleClick ? 'Double-click' : 'Click'} (${x}, ${y}) on Linux`,
      }
    }

    case 'type': {
      const text = validateTypeText(action.text)
      return {
        file: 'xdotool',
        args: ['type', '--clearmodifiers', '--', text],
        description: `Type ${text.length} characters on Linux`,
      }
    }

    case 'scroll': {
      const deltaY = validateScrollDelta(action.deltaY)
      const buttonCode = deltaY > 0 ? '5' : '4'
      const repeatCount = Math.min(20, Math.max(1, Math.round(Math.abs(deltaY) / 120)))
      const args: string[] = []
      if (action.x !== undefined && action.y !== undefined) {
        args.push(
          'mousemove',
          '--sync',
          String(validateCoordinate(action.x, 'x')),
          String(validateCoordinate(action.y, 'y')),
        )
      }
      args.push('click', '--repeat', String(repeatCount), buttonCode)
      return {
        file: 'xdotool',
        args,
        description: `Scroll deltaY=${deltaY} on Linux`,
      }
    }

    case 'shortcut': {
      const { modifiers, mainKey, canonicalSignature } = validateShortcutKeys(action.keys)
      const xdoMods = modifiers.map((mod) => (mod === 'meta' ? 'super' : mod))
      const xdoMain = SPECIAL_KEY_MAP[mainKey]?.linux ?? mainKey
      const combo = [...xdoMods, xdoMain].join('+')
      return {
        file: 'xdotool',
        args: ['key', '--clearmodifiers', '--', combo],
        description: `Send shortcut ${canonicalSignature} on Linux`,
      }
    }
  }
}
