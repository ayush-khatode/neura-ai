import type {
  PermissionStatus,
  PrivacySettings,
  PrivacyShortcuts,
  PrivacyStatusState,
  ShortcutConflict,
} from './types'

export const CLEAN_SHARE_WINDOW_TITLE = 'NEURA - Clean Share'

export const DEFAULT_PRIVACY_SHORTCUTS: PrivacyShortcuts = {
  togglePrivacy: 'CommandOrControl+Shift+P',
  hideAssistant: 'CommandOrControl+Shift+H',
  toggleCleanShare: 'CommandOrControl+Shift+S',
}

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  enabled: false,
  selectedDisplayId: null,
  suppressNotifications: true,
  overlayOpacity: 0.96,
  shortcuts: { ...DEFAULT_PRIVACY_SHORTCUTS },
}

export const PRIVACY_SHORTCUT_LABELS: Record<keyof PrivacyShortcuts, string> = {
  togglePrivacy: 'Toggle Privacy Mode',
  hideAssistant: 'Hide Assistant',
  toggleCleanShare: 'Toggle Clean Share',
}

export type PrivacyStateTone = 'muted' | 'indigo' | 'emerald' | 'amber' | 'crimson'

export type PrivacyStateMeta = {
  label: string
  shortLabel: string
  description: string
  tone: PrivacyStateTone
}

export const PRIVACY_STATE_META: Record<PrivacyStatusState, PrivacyStateMeta> = {
  privacy_off: {
    label: 'Privacy Mode Off',
    shortLabel: 'Off',
    description:
      'Standard desktop mode. NEURA windows appear normally during screen sharing and recording.',
    tone: 'muted',
  },
  privacy_enabled: {
    label: 'Privacy Mode Enabled',
    shortLabel: 'Privacy On',
    description:
      'OS window capture protection is active on this platform. Behavior can vary by capture tool; verify with a test share or use Clean Share for verified window-share filtering.',
    tone: 'indigo',
  },
  clean_share_active: {
    label: 'Clean Share Active',
    shortLabel: 'Clean Share',
    description:
      'Clean Share is streaming your display via ScreenCaptureKit with NEURA windows excluded. Select the "NEURA - Clean Share" window in your meeting app for verified window-share filtering.',
    tone: 'emerald',
  },
  permission_required: {
    label: 'Permission Required',
    shortLabel: 'Permission',
    description:
      'Screen Recording permission is required for Clean Share filtering. Grant access in System Settings > Privacy & Security > Screen Recording, then retry.',
    tone: 'amber',
  },
  protection_limited: {
    label: 'Capture Protection Limited',
    shortLabel: 'Limited',
    description:
      'OS setContentProtection is best-effort on modern macOS and entire-screen capture may still include NEURA windows. Start Clean Share for verified window-share filtering.',
    tone: 'amber',
  },
  sharing_interrupted: {
    label: 'Sharing Interrupted',
    shortLabel: 'Interrupted',
    description:
      'The Clean Share stream stopped unexpectedly (display change, revoked permission, or helper exit). Restart Clean Share before continuing your shared window.',
    tone: 'crimson',
  },
}

const MIN_OVERLAY_OPACITY = 0.45
const MAX_OVERLAY_OPACITY = 1.0
const MAX_ACCELERATOR_LENGTH = 64
const SAFE_ACCELERATOR_RE = /^[A-Za-z0-9+ ]+$/

const MODIFIER_ORDER = ['CommandOrControl', 'Alt', 'Shift'] as const
type CanonicalModifier = (typeof MODIFIER_ORDER)[number]

const MODIFIER_CANONICAL_MAP: Record<string, CanonicalModifier> = {
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  cmd: 'CommandOrControl',
  command: 'CommandOrControl',
  meta: 'CommandOrControl',
  super: 'CommandOrControl',
  ctrl: 'CommandOrControl',
  control: 'CommandOrControl',
  alt: 'Alt',
  option: 'Alt',
  altgr: 'Alt',
  shift: 'Shift',
}

type RawModifierGroup = 'command' | 'control' | 'commandorcontrol' | 'alt' | 'shift'

const RAW_MODIFIER_GROUP_MAP: Record<string, RawModifierGroup> = {
  commandorcontrol: 'commandorcontrol',
  cmdorctrl: 'commandorcontrol',
  cmd: 'command',
  command: 'command',
  meta: 'command',
  super: 'command',
  ctrl: 'control',
  control: 'control',
  alt: 'alt',
  option: 'alt',
  altgr: 'alt',
  shift: 'shift',
}

const NAMED_KEY_ALIASES: Record<string, string> = {
  space: 'space',
  tab: 'tab',
  escape: 'escape',
  esc: 'escape',
  enter: 'enter',
  return: 'enter',
  backspace: 'backspace',
  delete: 'delete',
  insert: 'insert',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pagedown: 'pagedown',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  plus: 'plus',
  minus: 'minus',
  comma: 'comma',
  period: 'period',
  slash: 'slash',
  backslash: 'backslash',
  capslock: 'capslock',
  numlock: 'numlock',
  scrolllock: 'scrolllock',
  printscreen: 'printscreen',
  num0: 'num0',
  num1: 'num1',
  num2: 'num2',
  num3: 'num3',
  num4: 'num4',
  num5: 'num5',
  num6: 'num6',
  num7: 'num7',
  num8: 'num8',
  num9: 'num9',
  numdec: 'numdec',
  numadd: 'numadd',
  numsub: 'numsub',
  nummult: 'nummult',
  numdiv: 'numdiv',
  volumeup: 'volumeup',
  volumedown: 'volumedown',
  volumemute: 'volumemute',
  medianexttrack: 'medianexttrack',
  mediaprevioustrack: 'mediaprevioustrack',
  mediastop: 'mediastop',
  mediaplaypause: 'mediaplaypause',
}

const SINGLE_KEY_RE = /^[a-z0-9]$/
const FUNCTION_KEY_RE = /^f([1-9]|1[0-9]|2[0-4])$/

function canonicalizeKeyToken(lowerToken: string): string | null {
  if (SINGLE_KEY_RE.test(lowerToken) || FUNCTION_KEY_RE.test(lowerToken)) {
    return lowerToken
  }
  return NAMED_KEY_ALIASES[lowerToken] ?? null
}

export function clampOverlayOpacity(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_PRIVACY_SETTINGS.overlayOpacity
  }
  const clamped = Math.min(MAX_OVERLAY_OPACITY, Math.max(MIN_OVERLAY_OPACITY, value))
  return Math.round(clamped * 100) / 100
}

export function normalizeAccelerator(accel: string): string {
  if (typeof accel !== 'string') return ''
  const trimmed = accel.trim()
  if (!trimmed) return ''

  const rawParts = trimmed
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

  if (rawParts.length === 0) return ''

  const modifiers = new Set<CanonicalModifier>()
  const keys: string[] = []

  for (const part of rawParts) {
    const lower = part.toLowerCase()
    const mod = MODIFIER_CANONICAL_MAP[lower]
    if (mod) {
      modifiers.add(mod)
    } else {
      const canonicalKey = canonicalizeKeyToken(lower) ?? lower
      keys.push(canonicalKey)
    }
  }

  const orderedModifiers = MODIFIER_ORDER.filter((m) => modifiers.has(m))
  return [...orderedModifiers, ...keys].join('+')
}

export function isValidAccelerator(accel: string): boolean {
  if (typeof accel !== 'string') return false
  const trimmed = accel.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_ACCELERATOR_LENGTH) return false
  if (!SAFE_ACCELERATOR_RE.test(trimmed)) return false

  const rawParts = trimmed.split('+')
  if (rawParts.length < 2) return false

  const parts = rawParts.map((part) => part.trim())
  if (parts.some((part) => part.length === 0 || part.includes(' '))) return false

  const modifierParts = parts.slice(0, -1)
  const keyPart = parts[parts.length - 1]
  const seenGroups = new Set<RawModifierGroup>()

  for (const modPart of modifierParts) {
    const lower = modPart.toLowerCase()
    const group = RAW_MODIFIER_GROUP_MAP[lower]
    if (!group) return false
    if (seenGroups.has(group)) return false
    if (
      (group === 'commandorcontrol' && (seenGroups.has('command') || seenGroups.has('control'))) ||
      ((group === 'command' || group === 'control') && seenGroups.has('commandorcontrol'))
    ) {
      return false
    }
    seenGroups.add(group)
  }

  if (seenGroups.size === 0) return false

  const keyLower = keyPart.toLowerCase()
  if (MODIFIER_CANONICAL_MAP[keyLower]) return false
  return canonicalizeKeyToken(keyLower) !== null
}

const OS_RESERVED_SHORTCUTS: ReadonlyArray<{ normalized: string; label: string }> = [
  { normalized: normalizeAccelerator('CommandOrControl+Q'), label: 'OS Quit Application (CommandOrControl+Q)' },
  { normalized: normalizeAccelerator('CommandOrControl+W'), label: 'OS Close Window (CommandOrControl+W)' },
  { normalized: normalizeAccelerator('CommandOrControl+Tab'), label: 'OS App Switcher (CommandOrControl+Tab)' },
  { normalized: normalizeAccelerator('CommandOrControl+Space'), label: 'OS Spotlight / Input Switcher (CommandOrControl+Space)' },
]

const OS_RESERVED_MAP = new Map<string, string>(
  OS_RESERVED_SHORTCUTS.map((entry) => [entry.normalized, entry.label]),
)

const PRIVACY_SHORTCUT_KEYS: ReadonlyArray<keyof PrivacyShortcuts> = [
  'togglePrivacy',
  'hideAssistant',
  'toggleCleanShare',
]

export function detectPrivacyShortcutConflicts(
  shortcuts: PrivacyShortcuts,
  reserved: Array<{ label: string; accelerator: string }> = [],
): ShortcutConflict[] {
  const conflicts: ShortcutConflict[] = []
  const validNormalizedByKey = new Map<keyof PrivacyShortcuts, string>()

  const normalizedReserved = reserved
    .filter((entry) => typeof entry.accelerator === 'string' && entry.accelerator.trim().length > 0)
    .map((entry) => ({
      label: entry.label,
      accelerator: entry.accelerator.trim(),
      normalized: normalizeAccelerator(entry.accelerator),
    }))
    .filter((entry) => entry.normalized.length > 0)

  for (const key of PRIVACY_SHORTCUT_KEYS) {
    const raw = shortcuts[key]
    const accel = typeof raw === 'string' ? raw.trim() : ''

    if (!isValidAccelerator(accel)) {
      conflicts.push({
        key,
        accelerator: accel,
        reason:
          'Invalid shortcut syntax. Use at least one modifier and one key (for example, CommandOrControl+Shift+P).',
      })
      continue
    }

    const normalized = normalizeAccelerator(accel)
    validNormalizedByKey.set(key, normalized)

    const osReservedLabel = OS_RESERVED_MAP.get(normalized)
    if (osReservedLabel) {
      conflicts.push({
        key,
        accelerator: accel,
        reason: `Conflicts with system-reserved shortcut: ${osReservedLabel}.`,
      })
    }

    for (const item of normalizedReserved) {
      if (item.normalized === normalized) {
        conflicts.push({
          key,
          accelerator: accel,
          reason: `Conflicts with existing NEURA shortcut "${item.label}" (${item.accelerator}).`,
        })
      }
    }
  }

  const keysByNormalized = new Map<string, Array<keyof PrivacyShortcuts>>()
  for (const [key, normalized] of validNormalizedByKey.entries()) {
    const existing = keysByNormalized.get(normalized) ?? []
    existing.push(key)
    keysByNormalized.set(normalized, existing)
  }

  for (const [, collidingKeys] of keysByNormalized.entries()) {
    if (collidingKeys.length < 2) continue
    for (const key of collidingKeys) {
      const others = collidingKeys
        .filter((other) => other !== key)
        .map((other) => PRIVACY_SHORTCUT_LABELS[other])
      conflicts.push({
        key,
        accelerator: shortcuts[key].trim(),
        reason: `Duplicate privacy shortcut: also bound to ${others.join(' and ')}.`,
      })
    }
  }

  return conflicts
}

export type ComputePrivacyStatusInput = {
  platform: string
  privacyEnabled: boolean
  cleanShareActive: boolean
  cleanShareInterrupted: boolean
  screenRecordingPermission: PermissionStatus
  helperBuilt: boolean
  captureProtectionApplied: boolean
}

export type ComputePrivacyStatusResult = {
  state: PrivacyStatusState
  captureProtectionNote: string
}

export function computePrivacyStatusState(
  input: ComputePrivacyStatusInput,
): ComputePrivacyStatusResult {
  if (input.cleanShareInterrupted) {
    return {
      state: 'sharing_interrupted',
      captureProtectionNote:
        'Clean Share was interrupted and is no longer streaming a filtered window. Restart Clean Share or verify Screen Recording permission before resuming.',
    }
  }

  if (input.cleanShareActive) {
    return {
      state: 'clean_share_active',
      captureProtectionNote: `Clean Share is actively filtering NEURA windows via ScreenCaptureKit. Share the "${CLEAN_SHARE_WINDOW_TITLE}" window in your meeting app for verified window-share filtering.`,
    }
  }

  if (input.privacyEnabled && input.screenRecordingPermission === 'denied') {
    return {
      state: 'permission_required',
      captureProtectionNote:
        'Screen Recording permission is denied. Best-effort OS capture protection alone cannot verify third-party capture exclusion. Grant Screen Recording access to run Clean Share.',
    }
  }

  if (!input.privacyEnabled) {
    return {
      state: 'privacy_off',
      captureProtectionNote:
        'Privacy Mode is off. NEURA windows appear normally during screen sharing and recording.',
    }
  }

  if (!input.captureProtectionApplied || input.platform === 'darwin') {
    if (input.platform === 'darwin' && !input.helperBuilt) {
      return {
        state: 'protection_limited',
        captureProtectionNote:
          'macOS setContentProtection (NSWindowSharingNone) is best-effort and entire-screen capture may ignore it. Build the native macOS helper to enable Clean Share for verified window-share filtering.',
      }
    }

    if (input.platform === 'darwin') {
      return {
        state: 'protection_limited',
        captureProtectionNote: `macOS setContentProtection (NSWindowSharingNone) is best-effort and modern ScreenCaptureKit entire-screen sharing may still include NEURA windows. Start Clean Share and share "${CLEAN_SHARE_WINDOW_TITLE}" for verified filtering.`,
      }
    }

    return {
      state: 'protection_limited',
      captureProtectionNote:
        'OS window capture protection could not be applied on this platform, so third-party screen recorders may still capture NEURA windows.',
    }
  }

  return {
    state: 'privacy_enabled',
    captureProtectionNote:
      'OS window capture protection (setContentProtection) is active on this platform. Exclusion still depends on the third-party capture API; test with your meeting app before sharing sensitive content.',
  }
}

export type PrivacySettingsPatch = Partial<Omit<PrivacySettings, 'shortcuts'>> & {
  shortcuts?: Partial<PrivacyShortcuts>
}

export function mergePrivacySettings(
  current: PrivacySettings,
  patch?: PrivacySettingsPatch | null,
): PrivacySettings {
  const baseShortcuts: PrivacyShortcuts = {
    togglePrivacy:
      typeof current.shortcuts?.togglePrivacy === 'string' && current.shortcuts.togglePrivacy.trim()
        ? current.shortcuts.togglePrivacy.trim()
        : DEFAULT_PRIVACY_SHORTCUTS.togglePrivacy,
    hideAssistant:
      typeof current.shortcuts?.hideAssistant === 'string' && current.shortcuts.hideAssistant.trim()
        ? current.shortcuts.hideAssistant.trim()
        : DEFAULT_PRIVACY_SHORTCUTS.hideAssistant,
    toggleCleanShare:
      typeof current.shortcuts?.toggleCleanShare === 'string' && current.shortcuts.toggleCleanShare.trim()
        ? current.shortcuts.toggleCleanShare.trim()
        : DEFAULT_PRIVACY_SHORTCUTS.toggleCleanShare,
  }

  const nextSelectedDisplayId =
    patch && 'selectedDisplayId' in patch
      ? typeof patch.selectedDisplayId === 'string' && patch.selectedDisplayId.trim().length > 0
        ? patch.selectedDisplayId.trim()
        : null
      : typeof current.selectedDisplayId === 'string' && current.selectedDisplayId.trim().length > 0
        ? current.selectedDisplayId.trim()
        : null

  const patchShortcuts = patch?.shortcuts
  const resolveShortcut = (
    key: keyof PrivacyShortcuts,
  ): string => {
    const incoming = patchShortcuts?.[key]
    if (typeof incoming !== 'string') return baseShortcuts[key]
    const trimmed = incoming.trim()
    return trimmed.length > 0 ? trimmed : baseShortcuts[key]
  }

  return {
    enabled: typeof patch?.enabled === 'boolean' ? patch.enabled : Boolean(current.enabled),
    selectedDisplayId: nextSelectedDisplayId,
    suppressNotifications:
      typeof patch?.suppressNotifications === 'boolean'
        ? patch.suppressNotifications
        : Boolean(current.suppressNotifications),
    overlayOpacity:
      patch?.overlayOpacity !== undefined
        ? clampOverlayOpacity(patch.overlayOpacity)
        : clampOverlayOpacity(current.overlayOpacity),
    shortcuts: {
      togglePrivacy: resolveShortcut('togglePrivacy'),
      hideAssistant: resolveShortcut('hideAssistant'),
      toggleCleanShare: resolveShortcut('toggleCleanShare'),
    },
  }
}
