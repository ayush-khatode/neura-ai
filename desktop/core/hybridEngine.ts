import type { BrowserDriver } from '../browser/index'
import type {
  Action,
  Driver,
  HybridEngineKind,
  HybridRouteDecision,
  Surface,
} from './types'

export type SelectExecutionEngineInput = {
  goal: string
  surface?: Surface
  hasBrowser?: boolean
  hasMacHelper?: boolean
  hasPythonRuntime?: boolean
}

export type PythonDesktopRuntime = {
  executeAction: (action: string, params: Record<string, unknown>) => Promise<unknown>
}

export type HybridExecutorDrivers = {
  browser?: BrowserDriver
  mac?: Driver
  folder?: Driver
  python?: PythonDesktopRuntime
}

export type HybridExecutionResult = {
  engine: HybridEngineKind
  result: string
  verified: boolean
}

const FOLDER_RE =
  /\b(?:organi[sz]e|sort|tidy|clean\s*up|group|categorize)\b.*\b(?:folder|directory|downloads|files)\b|\b(?:folder|directory)\b.*\b(?:organi[sz]e|sort|tidy|clean\s*up|group|categorize)\b/i

const VISION_ONLY_RE =
  /\b(?:what(?:'s|\s+is)\s+on\s+(?:my|the)\s+screen|explain\s+(?:this|the)\s+(?:error|screen|warning|dialog|message)|analy[sz]e\s+(?:my|the|this)\s+screen|describe\s+(?:my|the|this)\s+screen|read\s+(?:my|the)\s+screen|look\s+at\s+(?:my|the)\s+screen|inspect\s+(?:my|the)\s+screen|what\s+am\s+i\s+looking\s+at)\b/i

const WEB_BROWSER_RE =
  /\b(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:com|org|net|io|dev|ai|app|gov|edu|invalid)\b|browser|webpage|web\s*page|website|url|catalog|switchboard|playwright|dom|tab|tabs|new\s+tab|switch\s+tab|fill\s+(?:out\s+)?(?:the\s+)?form|submit\s+(?:the\s+)?form|extract\s+(?:the\s+)?(?:page|table|links|headings|data)|scrape|search\s+(?:for|the\s+web|google|catalog|keyboards|products)|navigate\s+to)\b/i

const PYTHON_DESKTOP_RE =
  /\b(?:(?:open|launch|start|quit)\s+(?:calculator|notes|terminal|finder|slack|spotify|safari|chrome|vscode|vs\s*code|textedit|calendar|mail|messages|preview|system\s+settings|app|application)|(?:press|hit|send|trigger)\s+(?:the\s+)?(?:shortcut|hotkey|key|keys|cmd|command|ctrl|control|alt|option|shift|enter|escape)|(?:cmd|command|ctrl|control)\+[a-z0-9]+|move\s+mouse|mouse\s+(?:move|click|drag|scroll)|cursor\s+to|click\s+at\s+\(?\d+|right\s*click|drag\s+and\s+drop)\b/i

const MAC_AX_RE =
  /\b(?:macos|mac\s+window|native\s+(?:window|app|menu|dialog)|accessibility|ax\s*tree|finder\s+window|window\s+title|menu\s+bar|toolbar|sidebar\s+in)\b/i

export function selectExecutionEngine(input: SelectExecutionEngineInput): HybridRouteDecision {
  const goal = input.goal.trim()
  const { surface, hasBrowser, hasMacHelper, hasPythonRuntime } = input

  // 1. Explicit folder surface
  if (surface === 'folder') {
    return {
      engine: 'folder',
      reason: 'Folder surface explicitly selected for file organization.',
      confidence: 0.95,
    }
  }

  // 2. Explicit browser surface -> always DOM-first Playwright
  if (surface === 'browser') {
    return {
      engine: 'playwright',
      reason: 'Browser surface selected; using DOM-first Playwright engine for deterministic selectors.',
      confidence: 0.95,
    }
  }

  // 3. Explicit mac surface -> Accessibility helper (or Python fallback)
  if (surface === 'mac') {
    if (hasMacHelper !== false) {
      return {
        engine: 'mac-ax',
        reason: 'macOS surface selected; routing to native Accessibility (AX) driver.',
        confidence: 0.92,
      }
    }
    if (hasPythonRuntime) {
      return {
        engine: 'python-desktop',
        reason: 'macOS surface selected without AX helper; falling back to Python desktop runtime.',
        confidence: 0.8,
      }
    }
    return {
      engine: 'mac-ax',
      reason: 'macOS surface selected; defaulting to native Accessibility engine.',
      confidence: 0.72,
    }
  }

  // 4. Folder organization goal
  if (FOLDER_RE.test(goal)) {
    return {
      engine: 'folder',
      reason: 'Goal explicitly requests organizing or sorting a folder.',
      confidence: 0.93,
    }
  }

  // 5. Pure read-only screen Q&A
  if (VISION_ONLY_RE.test(goal)) {
    return {
      engine: 'vision-only',
      reason: 'Goal is a read-only screen understanding question requiring no UI mutations.',
      confidence: 0.92,
    }
  }

  // 6. DOM-first Playwright preference for web/browser/URL/search/catalog/tab/extract/form tasks
  if (WEB_BROWSER_RE.test(goal) && hasBrowser !== false) {
    return {
      engine: 'playwright',
      reason: 'Web/browser goal detected; preferring DOM-first Playwright over pixel or OS automation.',
      confidence: 0.95,
    }
  }

  // 7. OS-level app launching / mouse / keyboard shortcuts
  if (PYTHON_DESKTOP_RE.test(goal)) {
    if (hasPythonRuntime === true) {
      return {
        engine: 'python-desktop',
        reason: 'Goal targets OS-level app launch, keyboard shortcut, or mouse control via Python desktop runtime.',
        confidence: 0.9,
      }
    }
    if (hasMacHelper === true || (process.platform === 'darwin' && hasMacHelper !== false)) {
      return {
        engine: 'mac-ax',
        reason: 'Python desktop runtime unavailable; falling back to native macOS Accessibility engine.',
        confidence: 0.78,
      }
    }
    return {
      engine: 'python-desktop',
      reason: 'Goal targets OS-level desktop automation.',
      confidence: 0.7,
    }
  }

  // 8. Native macOS window targeting
  if (MAC_AX_RE.test(goal)) {
    if (hasMacHelper === true || (hasMacHelper === undefined && process.platform === 'darwin')) {
      return {
        engine: 'mac-ax',
        reason: 'Goal targets a native macOS window; routing to Accessibility (AX) driver.',
        confidence: 0.9,
      }
    }
    if (hasPythonRuntime === true) {
      return {
        engine: 'python-desktop',
        reason: 'macOS Accessibility helper unavailable; falling back to Python desktop runtime.',
        confidence: 0.76,
      }
    }
  }

  // 9. Graceful fallback based on available runtimes
  if (hasBrowser === true) {
    return {
      engine: 'playwright',
      reason: 'Defaulting to DOM-first Playwright engine based on available browser runtime.',
      confidence: 0.65,
    }
  }
  if (hasMacHelper === true) {
    return {
      engine: 'mac-ax',
      reason: 'Defaulting to native macOS Accessibility driver based on available helper.',
      confidence: 0.65,
    }
  }
  if (hasPythonRuntime === true) {
    return {
      engine: 'python-desktop',
      reason: 'Defaulting to Python desktop runtime based on available capability.',
      confidence: 0.65,
    }
  }

  return {
    engine: 'vision-only',
    reason: 'No execution driver matched or available; falling back to read-only vision mode.',
    confidence: 0.5,
  }
}

function mapActionToPython(action: Action): { name: string; params: Record<string, unknown> } {
  switch (action.kind) {
    case 'click':
      return { name: 'click', params: { target: action.target } }
    case 'doubleClick':
      return { name: 'double_click', params: { target: action.target } }
    case 'highlight':
      return { name: 'highlight', params: { target: action.target } }
    case 'type':
      return { name: 'type_text', params: { target: action.target, text: action.text } }
    case 'scroll':
      return { name: 'scroll', params: { direction: action.direction } }
    case 'organize':
      return { name: 'organize', params: {} }
    case 'answer':
      return { name: 'answer', params: { text: action.text } }
  }
}

function normalizePythonOutput(raw: unknown): { result: string; verified: boolean } {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return {
      result: trimmed || 'Executed Python desktop action.',
      verified: trimmed.length > 0,
    }
  }
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    const explicitVerified =
      typeof record.verified === 'boolean'
        ? record.verified
        : typeof record.ok === 'boolean'
          ? record.ok
          : typeof record.success === 'boolean'
            ? record.success
            : true
    const message =
      typeof record.result === 'string'
        ? record.result
        : typeof record.message === 'string'
          ? record.message
          : typeof record.output === 'string'
            ? record.output
            : JSON.stringify(record)
    return {
      result: message,
      verified: explicitVerified,
    }
  }
  return {
    result: raw == null ? 'Executed Python desktop action.' : String(raw),
    verified: raw !== false,
  }
}

export class HybridExecutor {
  private readonly drivers: HybridExecutorDrivers

  constructor(drivers: HybridExecutorDrivers = {}) {
    this.drivers = drivers
  }

  route(goal: string, preferredSurface?: Surface): HybridRouteDecision {
    return selectExecutionEngine({
      goal,
      surface: preferredSurface,
      hasBrowser: Boolean(this.drivers.browser),
      hasMacHelper: Boolean(this.drivers.mac),
      hasPythonRuntime: Boolean(this.drivers.python),
    })
  }

  async execute(
    decision: HybridRouteDecision,
    action: Action,
    signal: AbortSignal,
  ): Promise<HybridExecutionResult> {
    signal.throwIfAborted()

    if (action.kind === 'answer') {
      return {
        engine: decision.engine,
        result: action.text,
        verified: action.text.trim().length > 0,
      }
    }

    switch (decision.engine) {
      case 'vision-only':
        throw new Error('Vision-only engine only supports read-only answer actions.')

      case 'playwright': {
        if (!this.drivers.browser) {
          throw new Error('Playwright browser driver is not configured.')
        }
        const result = await this.drivers.browser.act(action, signal)
        return {
          engine: 'playwright',
          result,
          verified: result.trim().length > 0,
        }
      }

      case 'mac-ax': {
        if (!this.drivers.mac) {
          throw new Error('macOS Accessibility driver is not configured.')
        }
        const result = await this.drivers.mac.act(action, signal)
        return {
          engine: 'mac-ax',
          result,
          verified: result.trim().length > 0,
        }
      }

      case 'folder': {
        if (!this.drivers.folder) {
          throw new Error('Folder driver is not configured.')
        }
        const result = await this.drivers.folder.act(action, signal)
        return {
          engine: 'folder',
          result,
          verified: result.trim().length > 0,
        }
      }

      case 'python-desktop': {
        if (!this.drivers.python) {
          throw new Error('Python desktop runtime is not configured.')
        }
        const mapped = mapActionToPython(action)
        const raw = await this.drivers.python.executeAction(mapped.name, mapped.params)
        signal.throwIfAborted()
        const normalized = normalizePythonOutput(raw)
        return {
          engine: 'python-desktop',
          result: normalized.result,
          verified: normalized.verified,
        }
      }
    }
  }
}
