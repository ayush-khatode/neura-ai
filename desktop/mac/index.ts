import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolveMacHelperPath } from './helperPath'
import type { Driver, FrontmostAppInfo, Observation } from '../core/types'

type WindowChoice = { id: string; title: string }
type PermissionsReply = { accessibility: boolean; screenRecording: boolean }
type Reply = {
  error?: string
  windows?: WindowChoice[]
  observation?: Observation
  revision?: string
  result?: string
  permissions?: PermissionsReply
  frontmost?: FrontmostAppInfo
}

const SHORTCUT_MODIFIERS = new Set(['cmd', 'command', 'meta', 'shift', 'alt', 'option', 'ctrl', 'control'])
const SHORTCUT_PRIMARY_KEYS = new Set([
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm',
  'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  'return', 'enter', 'escape', 'esc', 'tab', 'space', 'backspace', 'delete',
  'up', 'down', 'left', 'right', 'slash', 'period', 'comma', 'minus', 'equal', 'plus',
])

const HELPER_PATH = () => resolveMacHelperPath('neura-window')

export function isMacHelperBuilt(): boolean {
  return existsSync(HELPER_PATH())
}

export async function checkMacPermissions(): Promise<PermissionsReply> {
  if (process.platform !== 'darwin' || !isMacHelperBuilt()) {
    return { accessibility: false, screenRecording: false }
  }
  try {
    const reply = await request({ operation: 'permissions' })
    return {
      accessibility: Boolean(reply.permissions?.accessibility),
      screenRecording: Boolean(reply.permissions?.screenRecording),
    }
  } catch {
    return { accessibility: false, screenRecording: false }
  }
}

// Each request gets a fresh helper. No socket, persistent screen stream, command
// interpreter or user data on the command line. The helper inherits no API keys.
function request(message: object, signal?: AbortSignal): Promise<Reply> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const helper = execFile(
      HELPER_PATH(),
      [],
      {
        encoding: 'utf8', timeout: 12_000, maxBuffer: 6 * 1024 * 1024,
        env: { PATH: '/usr/bin:/bin' }, signal, killSignal: 'SIGKILL',
      },
      (error, stdout) => {
        if (signal?.aborted) return reject(signal.reason)
        if (error) return reject(new Error(error.code === 'ENOENT'
          ? 'Build the macOS window helper before choosing a window.'
          : 'Window helper failed or timed out. Check the window before retrying.'))
        try {
          const reply: Reply = JSON.parse(stdout)
          if (reply.error) return reject(new Error(reply.error))
          resolve(reply)
        } catch {
          reject(new Error('Invalid response from the window helper.'))
        }
      },
    )
    helper.stdin?.on('error', () => reject(new Error('Window helper closed unexpectedly.')))
    helper.stdin?.end(JSON.stringify(message))
  })
}

export async function listWindows(): Promise<WindowChoice[]> {
  if (process.platform !== 'darwin') throw new Error('Window control requires macOS 14 or later.')
  return (await request({ operation: 'list' })).windows ?? []
}

export async function getFrontmostApp(signal?: AbortSignal): Promise<FrontmostAppInfo> {
  if (process.platform !== 'darwin') throw new Error('Frontmost app inspection requires macOS 14 or later.')
  const reply = await request({ operation: 'frontmost' }, signal)
  if (!reply.frontmost) throw new Error('Could not inspect the frontmost application.')
  return reply.frontmost
}

export async function performDesktopClick(
  params: { x: number; y: number; doubleClick?: boolean },
  signal?: AbortSignal,
): Promise<string> {
  if (
    typeof params.x !== 'number' ||
    typeof params.y !== 'number' ||
    !Number.isFinite(params.x) ||
    !Number.isFinite(params.y) ||
    params.x < 0 ||
    params.y < 0
  ) {
    throw new Error('Invalid click coordinates. Coordinates must be finite non-negative numbers.')
  }
  if (process.platform !== 'darwin') throw new Error('Desktop click requires macOS 14 or later.')
  const reply = await request(
    {
      operation: 'desktop_click',
      action: {
        kind: 'desktop_click',
        x: params.x,
        y: params.y,
        doubleClick: Boolean(params.doubleClick),
      },
    },
    signal,
  )
  if (!reply.result) throw new Error('Could not complete desktop click.')
  return reply.result
}

export async function performDesktopType(
  params: { text: string; pressEnter?: boolean },
  signal?: AbortSignal,
): Promise<string> {
  if (typeof params.text !== 'string' || params.text.length === 0) {
    throw new Error('Text to type must not be empty.')
  }
  if (params.text.length > 2000) {
    throw new Error('Text to type exceeds the 2000-character safety limit.')
  }
  if (process.platform !== 'darwin') throw new Error('Desktop typing requires macOS 14 or later.')
  const reply = await request(
    {
      operation: 'desktop_type',
      action: {
        kind: 'desktop_type',
        text: params.text,
        pressEnter: Boolean(params.pressEnter),
      },
    },
    signal,
  )
  if (!reply.result) throw new Error('Could not complete desktop typing.')
  return reply.result
}

export async function performDesktopShortcut(
  params: { keys: string[] },
  signal?: AbortSignal,
): Promise<string> {
  if (!Array.isArray(params.keys) || params.keys.length < 1 || params.keys.length > 4) {
    throw new Error('Shortcut must contain between 1 and 4 keys.')
  }
  const normalized: string[] = []
  let hasCmd = false
  let hasOption = false
  let hasCtrl = false
  let primaryKey: string | null = null

  for (const raw of params.keys) {
    if (typeof raw !== 'string') throw new Error('Shortcut keys must be strings.')
    const key = raw.trim().toLowerCase()
    if (!key) throw new Error('Shortcut contains an empty key name.')
    if (SHORTCUT_MODIFIERS.has(key)) {
      if (key === 'cmd' || key === 'command' || key === 'meta') hasCmd = true
      if (key === 'alt' || key === 'option') hasOption = true
      if (key === 'ctrl' || key === 'control') hasCtrl = true
      normalized.push(key)
    } else if (SHORTCUT_PRIMARY_KEYS.has(key)) {
      if (primaryKey !== null) throw new Error('Shortcut must contain exactly one non-modifier key.')
      primaryKey = key
      normalized.push(key)
    } else {
      throw new Error(`Unsupported shortcut key: "${raw}".`)
    }
  }

  if (!primaryKey) {
    throw new Error('Shortcut must include a non-modifier key.')
  }
  if (hasCmd && primaryKey === 'q') {
    throw new Error(
      hasCtrl
        ? 'Blocked system-lock shortcut (ctrl+cmd+q).'
        : 'Blocked destructive shortcut (cmd+q).',
    )
  }
  if (hasCmd && hasOption && (primaryKey === 'escape' || primaryKey === 'esc')) {
    throw new Error('Blocked system force-quit shortcut (cmd+option+esc).')
  }

  if (process.platform !== 'darwin') throw new Error('Desktop shortcuts require macOS 14 or later.')
  const reply = await request(
    {
      operation: 'desktop_shortcut',
      action: {
        kind: 'desktop_shortcut',
        keys: normalized,
      },
    },
    signal,
  )
  if (!reply.result) throw new Error('Could not complete desktop shortcut.')
  return reply.result
}

export async function performDesktopScroll(
  params: { direction: 'up' | 'down'; amount?: number },
  signal?: AbortSignal,
): Promise<string> {
  if (params.direction !== 'up' && params.direction !== 'down') {
    throw new Error('Invalid scroll direction. Use "up" or "down".')
  }
  const amount = Math.max(1, Math.min(12, Math.round(params.amount ?? 4)))
  if (process.platform !== 'darwin') throw new Error('Desktop scroll requires macOS 14 or later.')
  const reply = await request(
    {
      operation: 'desktop_scroll',
      action: {
        kind: 'desktop_scroll',
        direction: params.direction,
        amount,
      },
    },
    signal,
  )
  if (!reply.result) throw new Error('Could not complete desktop scroll.')
  return reply.result
}

export async function openWindow(id: string): Promise<Driver> {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Select an available window.')
  const session = new AbortController()
  let revision: string | undefined
  let busy = false

  async function invoke(operation: string, inner: object, signal: AbortSignal) {
    if (busy) throw new Error('Wait for the current window operation to finish.')
    const combined = AbortSignal.any([signal, session.signal])
    combined.throwIfAborted()
    busy = true
    try {
      const reply = await request({ operation, id, ...inner }, combined)
      combined.throwIfAborted()
      return reply
    } finally {
      busy = false
    }
  }

  return {
    async observe(image, signal) {
      if (busy) throw new Error('Wait for the current window operation to finish.')
      revision = undefined
      const reply = await invoke('observe', { image: image === true }, signal)
      if (!reply.observation || !reply.revision) throw new Error('Could not inspect this window.')
      revision = reply.revision
      return reply.observation
    },
    async act(action, signal) {
      if (!revision) throw new Error('Inspect the selected window before acting.')
      const expected = revision
      revision = undefined
      if (!['click', 'highlight', 'scroll', 'type'].includes(action.kind))
        throw new Error('This action is unavailable in the macOS window driver.')
      const reply = await invoke('act', { action, revision: expected }, signal)
      if (!reply.result) throw new Error('Could not verify this action. Check the selected window.')
      return reply.result
    },
    async close() {
      revision = undefined
      session.abort()
    },
  }
}
