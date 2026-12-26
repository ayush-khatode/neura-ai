import { describe, expect, it } from 'vitest'
import {
  createGuestWorkspaceProfile,
  createSignedInWorkspaceProfile,
  deriveWorkspaceCredentials,
  validateWorkspaceHandle,
} from './workspaceAuth'

describe('workspaceAuth PBKDF2 multi-device pairing', () => {
  it('derives deterministic identical workspaceId, syncToken, and pairingCode across devices', () => {
    const deviceA = deriveWorkspaceCredentials('Team_Neura-01', 'correct-horse-battery-staple')
    const deviceB = deriveWorkspaceCredentials('  team_neura-01 ', 'correct-horse-battery-staple')

    expect(deviceA).toEqual(deviceB)
    expect(deviceA.syncToken).toMatch(/^[a-f0-9]{64}$/)
    expect(deviceA.workspaceId).toMatch(/^ws_[a-f0-9]{16}$/)
    expect(deviceA.pairingCode).toMatch(/^[A-Z]{3}-\d{3}$/)
  })

  it('produces completely different tokens and workspaceIds for different passphrases or handles', () => {
    const credsA = deriveWorkspaceCredentials('alpha_team', 'passphrase-one-123')
    const credsB = deriveWorkspaceCredentials('alpha_team', 'passphrase-two-123')
    const credsC = deriveWorkspaceCredentials('beta_team', 'passphrase-one-123')

    expect(credsA.syncToken).not.toBe(credsB.syncToken)
    expect(credsA.workspaceId).not.toBe(credsB.workspaceId)
    expect(credsA.syncToken).not.toBe(credsC.syncToken)
    expect(credsA.workspaceId).not.toBe(credsC.workspaceId)
  })

  it('validates workspace handles strictly (3..32 lowercase [a-z0-9_-])', () => {
    expect(validateWorkspaceHandle('Neura_Ops-9')).toBe('neura_ops-9')
    expect(validateWorkspaceHandle('abc')).toBe('abc')
    expect(validateWorkspaceHandle('a'.repeat(32))).toBe('a'.repeat(32))

    expect(() => validateWorkspaceHandle('ab')).toThrow(/between 3 and 32/i)
    expect(() => validateWorkspaceHandle('a'.repeat(33))).toThrow(/between 3 and 32/i)
    expect(() => validateWorkspaceHandle('bad handle')).toThrow(/only contain/i)
    expect(() => validateWorkspaceHandle('bad@email.com')).toThrow(/only contain/i)
    expect(() => validateWorkspaceHandle('../escape')).toThrow(/only contain/i)
  })

  it('rejects passphrases shorter than 8 characters', () => {
    expect(() => deriveWorkspaceCredentials('valid_team', 'short7!')).toThrow(/at least 8/i)
    expect(() => deriveWorkspaceCredentials('valid_team', '')).toThrow(/at least 8/i)
  })

  it('never exposes the plaintext passphrase in derived credentials or workspace profiles', () => {
    const secretPassphrase = 'UltraSecretPassphrase!2026'
    const creds = deriveWorkspaceCredentials('privacy_ws', secretPassphrase)
    const { profile, syncToken } = createSignedInWorkspaceProfile({
      handle: 'privacy_ws',
      passphrase: secretPassphrase,
      displayName: 'Privacy Workspace',
      cloudEnabled: true,
    })

    const serializedCreds = JSON.stringify(creds)
    const serializedProfile = JSON.stringify(profile)

    expect(serializedCreds).not.toContain(secretPassphrase)
    expect(serializedProfile).not.toContain(secretPassphrase)
    expect(serializedProfile).not.toContain(syncToken)
    expect(profile.signedIn).toBe(true)
    expect(profile.workspaceId).toBe(creds.workspaceId)
    expect(profile.pairingCode).toBe(creds.pairingCode)
  })

  it('creates clean local guest workspace profiles', () => {
    const guestOffline = createGuestWorkspaceProfile()
    expect(guestOffline.signedIn).toBe(false)
    expect(guestOffline.handle).toBe('guest')
    expect(guestOffline.cloudEnabled).toBe(false)

    const guestCloud = createGuestWorkspaceProfile(true)
    expect(guestCloud.signedIn).toBe(false)
    expect(guestCloud.cloudEnabled).toBe(true)
  })
})
