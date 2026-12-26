import { describe, expect, it } from 'vitest'
import {
  CLEAN_SHARE_WINDOW_TITLE,
  DEFAULT_PRIVACY_SETTINGS,
  DEFAULT_PRIVACY_SHORTCUTS,
  PRIVACY_STATE_META,
  clampOverlayOpacity,
  computePrivacyStatusState,
  detectPrivacyShortcutConflicts,
  isValidAccelerator,
  mergePrivacySettings,
  normalizeAccelerator,
  type ComputePrivacyStatusInput,
} from './privacyMode'
import type { PrivacyStatusState } from './types'

const BASE_STATUS_INPUT: ComputePrivacyStatusInput = {
  platform: 'darwin',
  privacyEnabled: false,
  cleanShareActive: false,
  cleanShareInterrupted: false,
  screenRecordingPermission: 'granted',
  helperBuilt: true,
  captureProtectionApplied: true,
}

describe('Privacy Mode state machine & honest copy', () => {
  it('reaches all 6 PrivacyStatusState values deterministically in priority order', () => {
    // 1. privacy_off
    const off = computePrivacyStatusState({ ...BASE_STATUS_INPUT, privacyEnabled: false })
    expect(off.state).toBe('privacy_off')

    // 2. privacy_enabled (non-macOS with capture protection applied)
    const enabled = computePrivacyStatusState({
      ...BASE_STATUS_INPUT,
      platform: 'win32',
      privacyEnabled: true,
      captureProtectionApplied: true,
    })
    expect(enabled.state).toBe('privacy_enabled')

    // 3. protection_limited (macOS best-effort setContentProtection without Clean Share)
    const limitedMac = computePrivacyStatusState({
      ...BASE_STATUS_INPUT,
      platform: 'darwin',
      privacyEnabled: true,
      captureProtectionApplied: true,
    })
    expect(limitedMac.state).toBe('protection_limited')
    expect(limitedMac.captureProtectionNote).toContain(CLEAN_SHARE_WINDOW_TITLE)

    // 3b. protection_limited (non-macOS when capture protection failed to apply)
    const limitedFallback = computePrivacyStatusState({
      ...BASE_STATUS_INPUT,
      platform: 'linux',
      privacyEnabled: true,
      captureProtectionApplied: false,
    })
    expect(limitedFallback.state).toBe('protection_limited')

    // 4. permission_required (privacy enabled + Screen Recording denied)
    const permissionRequired = computePrivacyStatusState({
      ...BASE_STATUS_INPUT,
      privacyEnabled: true,
      screenRecordingPermission: 'denied',
    })
    expect(permissionRequired.state).toBe('permission_required')

    // 5. clean_share_active (takes precedence over privacy_off / permission / limited)
    const cleanShare = computePrivacyStatusState({
      ...BASE_STATUS_INPUT,
      privacyEnabled: true,
      cleanShareActive: true,
    })
    expect(cleanShare.state).toBe('clean_share_active')

    // 6. sharing_interrupted (highest priority, overrides cleanShareActive)
    const interrupted = computePrivacyStatusState({
      ...BASE_STATUS_INPUT,
      privacyEnabled: true,
      cleanShareActive: true,
      cleanShareInterrupted: true,
    })
    expect(interrupted.state).toBe('sharing_interrupted')
  })

  it('mentions building the native helper when helperBuilt is false on macOS', () => {
    const res = computePrivacyStatusState({
      ...BASE_STATUS_INPUT,
      platform: 'darwin',
      privacyEnabled: true,
      helperBuilt: false,
      captureProtectionApplied: true,
    })
    expect(res.state).toBe('protection_limited')
    expect(res.captureProtectionNote.toLowerCase()).toContain('helper')
  })

  it('defines exact required labels and never uses misleading "Invisible" or "Fully Protected" copy', () => {
    const expectedLabels: Record<PrivacyStatusState, string> = {
      privacy_off: 'Privacy Mode Off',
      privacy_enabled: 'Privacy Mode Enabled',
      clean_share_active: 'Clean Share Active',
      permission_required: 'Permission Required',
      protection_limited: 'Capture Protection Limited',
      sharing_interrupted: 'Sharing Interrupted',
    }

    const states = Object.keys(expectedLabels) as PrivacyStatusState[]
    expect(Object.keys(PRIVACY_STATE_META).sort()).toEqual([...states].sort())

    const forbiddenPhrases = [/invisible/i, /fully\s+protected/i]

    for (const state of states) {
      const meta = PRIVACY_STATE_META[state]
      expect(meta.label).toBe(expectedLabels[state])
      expect(meta.shortLabel.trim().length).toBeGreaterThan(0)
      expect(meta.description.trim().length).toBeGreaterThan(10)

      for (const pattern of forbiddenPhrases) {
        expect(meta.label).not.toMatch(pattern)
        expect(meta.shortLabel).not.toMatch(pattern)
        expect(meta.description).not.toMatch(pattern)
      }
    }

    // Also verify all computed captureProtectionNote strings avoid misleading claims
    const sampleInputs: ComputePrivacyStatusInput[] = [
      { ...BASE_STATUS_INPUT, privacyEnabled: false },
      { ...BASE_STATUS_INPUT, platform: 'win32', privacyEnabled: true },
      { ...BASE_STATUS_INPUT, platform: 'darwin', privacyEnabled: true, helperBuilt: true },
      { ...BASE_STATUS_INPUT, platform: 'darwin', privacyEnabled: true, helperBuilt: false },
      { ...BASE_STATUS_INPUT, platform: 'linux', privacyEnabled: true, captureProtectionApplied: false },
      { ...BASE_STATUS_INPUT, privacyEnabled: true, screenRecordingPermission: 'denied' },
      { ...BASE_STATUS_INPUT, privacyEnabled: true, cleanShareActive: true },
      { ...BASE_STATUS_INPUT, privacyEnabled: true, cleanShareInterrupted: true },
    ]

    for (const sample of sampleInputs) {
      const { captureProtectionNote } = computePrivacyStatusState(sample)
      for (const pattern of forbiddenPhrases) {
        expect(captureProtectionNote).not.toMatch(pattern)
      }
    }
  })
})

describe('Accelerator normalization, validation & conflict detection', () => {
  it('canonicalizes modifier aliases and key casing consistently', () => {
    expect(normalizeAccelerator('CommandOrControl+Shift+P')).toBe('CommandOrControl+Shift+p')
    expect(normalizeAccelerator('Cmd+Shift+P')).toBe('CommandOrControl+Shift+p')
    expect(normalizeAccelerator('Command+Shift+P')).toBe('CommandOrControl+Shift+p')
    expect(normalizeAccelerator('Meta+Shift+P')).toBe('CommandOrControl+Shift+p')
    expect(normalizeAccelerator('Ctrl+Shift+P')).toBe('CommandOrControl+Shift+p')
    expect(normalizeAccelerator('Control+Shift+P')).toBe('CommandOrControl+Shift+p')
    expect(normalizeAccelerator('Shift+Cmd+P')).toBe('CommandOrControl+Shift+p')
    expect(normalizeAccelerator('Option+Shift+H')).toBe('Alt+Shift+h')
    expect(normalizeAccelerator('Cmd+Shift+Esc')).toBe('CommandOrControl+Shift+escape')
  })

  it('validates Electron accelerator syntax and rejects unsafe or malformed strings', () => {
    expect(isValidAccelerator('CommandOrControl+Shift+P')).toBe(true)
    expect(isValidAccelerator('Alt+Shift+H')).toBe(true)
    expect(isValidAccelerator('Ctrl+Shift+S')).toBe(true)
    expect(isValidAccelerator('CommandOrControl+F12')).toBe(true)
    expect(isValidAccelerator('CommandOrControl+Shift+Space')).toBe(true)
    expect(isValidAccelerator('CommandOrControl+Shift+Escape')).toBe(true)

    // Invalid inputs
    expect(isValidAccelerator('')).toBe(false)
    expect(isValidAccelerator('P')).toBe(false) // missing modifier
    expect(isValidAccelerator('CommandOrControl+Shift')).toBe(false) // missing key
    expect(isValidAccelerator('CommandOrControl++P')).toBe(false) // empty segment
    expect(isValidAccelerator('Shift+Shift+P')).toBe(false) // duplicate modifier
    expect(isValidAccelerator('CommandOrControl+Cmd+P')).toBe(false) // redundant modifier
    expect(isValidAccelerator('P+CommandOrControl')).toBe(false) // key before modifier
    expect(isValidAccelerator('CommandOrControl+Shift+P; rm -rf')).toBe(false) // unsafe chars
    expect(isValidAccelerator('CommandOrControl+Shift+NotAKey')).toBe(false) // unknown key
    expect(isValidAccelerator(`CommandOrControl+${'A'.repeat(60)}`)).toBe(false) // > 64 chars
  })

  it('reports zero conflicts for default privacy shortcuts against NEURA defaults', () => {
    const conflicts = detectPrivacyShortcutConflicts(DEFAULT_PRIVACY_SHORTCUTS, [
      { label: 'Summon NEURA', accelerator: 'CommandOrControl+Shift+Space' },
      { label: 'Emergency Stop', accelerator: 'CommandOrControl+Shift+Escape' },
    ])
    expect(conflicts).toEqual([])
  })

  it('detects alias collisions among privacy shortcuts (Cmd+Shift+P vs CommandOrControl+Shift+P)', () => {
    const conflicts = detectPrivacyShortcutConflicts(
      {
        togglePrivacy: 'CommandOrControl+Shift+P',
        hideAssistant: 'Cmd+Shift+P',
        toggleCleanShare: 'CommandOrControl+Shift+S',
      },
      [],
    )
    expect(conflicts.map((c) => c.key).sort()).toEqual(['hideAssistant', 'togglePrivacy'])
    expect(conflicts.every((c) => c.reason.toLowerCase().includes('duplicate'))).toBe(true)
  })

  it('detects collisions with NEURA main and emergency shortcuts', () => {
    const conflicts = detectPrivacyShortcutConflicts(
      {
        togglePrivacy: 'Cmd+Shift+Space',
        hideAssistant: 'Ctrl+Shift+Esc',
        toggleCleanShare: 'CommandOrControl+Shift+S',
      },
      [
        { label: 'Summon NEURA', accelerator: 'CommandOrControl+Shift+Space' },
        { label: 'Emergency Stop', accelerator: 'CommandOrControl+Shift+Escape' },
      ],
    )
    expect(conflicts).toHaveLength(2)
    expect(conflicts.find((c) => c.key === 'togglePrivacy')?.reason).toContain('Summon NEURA')
    expect(conflicts.find((c) => c.key === 'hideAssistant')?.reason).toContain('Emergency Stop')
  })

  it('detects dangerous OS-reserved shortcuts across aliases', () => {
    const osReservedCases = [
      'CommandOrControl+Q',
      'Cmd+W',
      'Ctrl+Tab',
      'Meta+Space',
    ]

    for (const accel of osReservedCases) {
      const conflicts = detectPrivacyShortcutConflicts(
        {
          togglePrivacy: accel,
          hideAssistant: 'CommandOrControl+Shift+H',
          toggleCleanShare: 'CommandOrControl+Shift+S',
        },
        [],
      )
      expect(conflicts).toHaveLength(1)
      expect(conflicts[0].key).toBe('togglePrivacy')
      expect(conflicts[0].reason.toLowerCase()).toContain('system-reserved')
    }
  })

  it('reports invalid shortcut syntax cleanly', () => {
    const conflicts = detectPrivacyShortcutConflicts(
      {
        togglePrivacy: 'NotValid',
        hideAssistant: 'CommandOrControl+Shift+H',
        toggleCleanShare: 'CommandOrControl+Shift+S',
      },
      [],
    )
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].key).toBe('togglePrivacy')
    expect(conflicts[0].reason.toLowerCase()).toContain('invalid')
  })
})

describe('Overlay opacity clamping & settings merge', () => {
  it('clamps overlay opacity to [0.45, 1.0] rounded to 2 decimals with safe NaN fallback', () => {
    expect(clampOverlayOpacity(0.1)).toBe(0.45)
    expect(clampOverlayOpacity(1.5)).toBe(1.0)
    expect(clampOverlayOpacity(Number.NaN)).toBe(0.96)
    expect(clampOverlayOpacity(Number.POSITIVE_INFINITY)).toBe(0.96)
    expect(clampOverlayOpacity(0.834)).toBe(0.83)
    expect(clampOverlayOpacity(0.836)).toBe(0.84)
    expect(clampOverlayOpacity(0.45)).toBe(0.45)
    expect(clampOverlayOpacity(1.0)).toBe(1.0)
  })

  it('merges partial privacy settings while preserving untouched fields and sanitizing values', () => {
    const initial = {
      ...DEFAULT_PRIVACY_SETTINGS,
      enabled: true,
      selectedDisplayId: 'display-1',
      overlayOpacity: 0.88,
      shortcuts: { ...DEFAULT_PRIVACY_SHORTCUTS },
    }

    const updated = mergePrivacySettings(initial, {
      selectedDisplayId: '  display-2  ',
      overlayOpacity: 0.2,
      shortcuts: {
        hideAssistant: '  Alt+Shift+H  ',
      },
    })

    // Original object must not be mutated
    expect(initial.selectedDisplayId).toBe('display-1')
    expect(initial.shortcuts.hideAssistant).toBe(DEFAULT_PRIVACY_SHORTCUTS.hideAssistant)

    // Updated object preserves untouched fields and applies sanitized patch
    expect(updated.enabled).toBe(true)
    expect(updated.suppressNotifications).toBe(true)
    expect(updated.selectedDisplayId).toBe('display-2')
    expect(updated.overlayOpacity).toBe(0.45)
    expect(updated.shortcuts).toEqual({
      togglePrivacy: DEFAULT_PRIVACY_SHORTCUTS.togglePrivacy,
      hideAssistant: 'Alt+Shift+H',
      toggleCleanShare: DEFAULT_PRIVACY_SHORTCUTS.toggleCleanShare,
    })

    // Clearing display ID with empty string or null resets to null
    expect(mergePrivacySettings(updated, { selectedDisplayId: '   ' }).selectedDisplayId).toBeNull()
    expect(mergePrivacySettings(updated, { selectedDisplayId: null }).selectedDisplayId).toBeNull()
  })
})
