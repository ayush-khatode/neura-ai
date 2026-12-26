import { createHash, pbkdf2Sync } from 'node:crypto'
import type { WorkspaceProfile } from './types'

const HANDLE_PATTERN = /^[a-z0-9_-]{3,32}$/
const PBKDF2_ITERATIONS = 120_000
const PBKDF2_KEYLEN = 32
const PBKDF2_DIGEST = 'sha256'
const SALT_PREFIX = 'neura-workspace-v1:'
const MIN_PASSPHRASE_LENGTH = 8
const PAIRING_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'

export type DerivedWorkspaceCredentials = {
  workspaceId: string
  syncToken: string
  pairingCode: string
}

export function validateWorkspaceHandle(handle: string): string {
  if (typeof handle !== 'string') {
    throw new Error('Workspace handle must be a string.')
  }
  const normalized = handle.trim().toLowerCase()
  if (normalized.length < 3 || normalized.length > 32) {
    throw new Error('Workspace handle must be between 3 and 32 characters.')
  }
  if (!HANDLE_PATTERN.test(normalized)) {
    throw new Error(
      'Workspace handle may only contain lowercase letters, numbers, underscores, and hyphens.',
    )
  }
  return normalized
}

function formatPairingCode(seed: Buffer): string {
  const letters = [
    PAIRING_LETTERS[seed[0] % PAIRING_LETTERS.length],
    PAIRING_LETTERS[seed[1] % PAIRING_LETTERS.length],
    PAIRING_LETTERS[seed[2] % PAIRING_LETTERS.length],
  ].join('')
  const digits = [seed[3] % 10, seed[4] % 10, seed[5] % 10].join('')
  return `${letters}-${digits}`
}

export function deriveWorkspaceCredentials(
  handle: string,
  passphrase: string,
): DerivedWorkspaceCredentials {
  const normalizedHandle = validateWorkspaceHandle(handle)
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Workspace passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`)
  }

  const salt = `${SALT_PREFIX}${normalizedHandle}`
  const syncToken = pbkdf2Sync(
    passphrase,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST,
  ).toString('hex')

  const workspaceHash = createHash('sha256')
    .update(`${normalizedHandle}:${syncToken}`)
    .digest('hex')
  const workspaceId = `ws_${workspaceHash.slice(0, 16)}`

  const pairingSeed = createHash('sha256')
    .update(`neura-pairing-v1:${workspaceId}:${syncToken}`)
    .digest()
  const pairingCode = formatPairingCode(pairingSeed)

  return {
    workspaceId,
    syncToken,
    pairingCode,
  }
}

export function createGuestWorkspaceProfile(cloudEnabled = false): WorkspaceProfile {
  return {
    signedIn: false,
    handle: 'guest',
    displayName: 'Local Guest',
    workspaceId: 'ws_local_guest',
    cloudEnabled: Boolean(cloudEnabled),
    lastUpdatedAt: Date.now(),
  }
}

export function createSignedInWorkspaceProfile(input: {
  handle: string
  passphrase: string
  displayName?: string
  cloudEnabled?: boolean
}): { profile: WorkspaceProfile; syncToken: string } {
  const normalizedHandle = validateWorkspaceHandle(input.handle)
  const { workspaceId, syncToken, pairingCode } = deriveWorkspaceCredentials(
    normalizedHandle,
    input.passphrase,
  )
  const cleanDisplayName = (input.displayName ?? '').trim() || normalizedHandle
  const profile: WorkspaceProfile = {
    signedIn: true,
    handle: normalizedHandle,
    displayName: cleanDisplayName.slice(0, 48),
    workspaceId,
    pairingCode,
    cloudEnabled: Boolean(input.cloudEnabled),
    lastUpdatedAt: Date.now(),
  }
  return { profile, syncToken }
}
