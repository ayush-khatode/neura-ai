import type { UpdateCheckResult } from './types'

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export type UpdateCheckOptions = {
  currentVersion: string
  repo?: string
  fetchImpl?: FetchLike
  signal?: AbortSignal
  timeoutMs?: number
}

const DEFAULT_REPO = 'ayushonwork15-sys/neura'
const DEFAULT_TIMEOUT_MS = 10_000
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const SEMVER_PATTERN = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

type ParsedSemver = {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

function parseSemver(version: string): ParsedSemver {
  const trimmed = version.trim()
  const match = SEMVER_PATTERN.exec(trimmed)
  if (!match) {
    throw new Error(`Invalid semver version: "${version}"`)
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2] ?? 0),
    patch: Number(match[3] ?? 0),
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a)
  const pb = parseSemver(b)

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1

  const aPre = pa.prerelease
  const bPre = pb.prerelease
  if (aPre.length === 0 && bPre.length === 0) return 0
  if (aPre.length === 0) return 1
  if (bPre.length === 0) return -1

  const len = Math.max(aPre.length, bPre.length)
  for (let i = 0; i < len; i++) {
    const idA = aPre[i]
    const idB = bPre[i]
    if (idA === undefined) return -1
    if (idB === undefined) return 1
    if (idA === idB) continue

    const aNum = /^\d+$/.test(idA)
    const bNum = /^\d+$/.test(idB)
    if (aNum && bNum) {
      const diff = Number(idA) - Number(idB)
      if (diff !== 0) return diff > 0 ? 1 : -1
      continue
    }
    if (aNum) return -1
    if (bNum) return 1
    return idA > idB ? 1 : -1
  }

  return 0
}

function normalizeVersionTag(tag: string): string {
  return tag.trim().replace(/^v/i, '')
}

export async function checkForNeuraUpdate(
  options: UpdateCheckOptions,
): Promise<UpdateCheckResult> {
  const checkedAt = Date.now()
  const currentVersion = normalizeVersionTag(options.currentVersion)
  const repo = (options.repo ?? DEFAULT_REPO).trim()
  const fallbackReleaseUrl = `https://github.com/${repo}/releases`

  if (!REPO_PATTERN.test(repo) || repo.includes('..')) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: `https://github.com/${DEFAULT_REPO}/releases`,
      checkedAt,
      error: 'Invalid GitHub repository identifier.',
    }
  }

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  const onExternalAbort = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort()
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`
    const response = await fetchImpl(apiUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'NEURA-Desktop-Updater',
      },
      signal: controller.signal,
    })

    if (response.status === 404) {
      return {
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: fallbackReleaseUrl,
        checkedAt,
        error: 'No published releases found yet for this repository.',
      }
    }

    if (!response.ok) {
      return {
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: fallbackReleaseUrl,
        checkedAt,
        error: `GitHub releases API returned HTTP ${response.status}.`,
      }
    }

    const payload = (await response.json()) as {
      tag_name?: string
      name?: string
      html_url?: string
      body?: string | null
    }
    const rawTag = (payload?.tag_name ?? payload?.name ?? '').trim()
    if (!rawTag) {
      return {
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: fallbackReleaseUrl,
        checkedAt,
        error: 'Latest GitHub release response did not include a version tag.',
      }
    }

    const latestVersion = normalizeVersionTag(rawTag)
    const releaseUrl =
      typeof payload.html_url === 'string' && payload.html_url.startsWith('https://github.com/')
        ? payload.html_url
        : fallbackReleaseUrl
    const releaseNotes =
      typeof payload.body === 'string' && payload.body.trim().length > 0
        ? payload.body.trim().slice(0, 1500)
        : undefined

    let updateAvailable = false
    try {
      updateAvailable = compareSemver(latestVersion, currentVersion) > 0
    } catch {
      return {
        currentVersion,
        latestVersion,
        updateAvailable: false,
        releaseUrl,
        ...(releaseNotes ? { releaseNotes } : {}),
        checkedAt,
        error: `Unable to compare release version "${latestVersion}" against "${currentVersion}".`,
      }
    }

    return {
      currentVersion,
      latestVersion,
      updateAvailable,
      releaseUrl,
      ...(releaseNotes ? { releaseNotes } : {}),
      checkedAt,
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: fallbackReleaseUrl,
      checkedAt,
      error: `Unable to check for updates (offline or request failed: ${reason}).`,
    }
  } finally {
    clearTimeout(timer)
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort)
    }
  }
}
