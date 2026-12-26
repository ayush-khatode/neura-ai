import { describe, expect, it, vi } from 'vitest'
import type { BrowserDriver } from '../browser/index'
import { HybridExecutor, selectExecutionEngine } from './hybridEngine'
import type { Action, Driver, Observation } from './types'

function createMockDriver(label: string): Driver & { actSpy: ReturnType<typeof vi.fn> } {
  const actSpy = vi.fn(async (action: Action) => `${label}:${action.kind}`)
  const obs: Observation = { title: label, text: '', controls: [] }
  return {
    actSpy,
    observe: vi.fn(async () => obs),
    act: actSpy,
    close: vi.fn(async () => {}),
  }
}

function createMockBrowserDriver(): BrowserDriver & { actSpy: ReturnType<typeof vi.fn> } {
  const base = createMockDriver('playwright')
  return {
    ...base,
    getUrl: () => 'https://catalog.neura.invalid/',
    getTitle: async () => 'Switchboard',
    navigate: vi.fn(async (url: string) => ({ title: 'Switchboard', url })),
    openTab: vi.fn(async () => ({ index: 1, title: 'Switchboard', url: 'https://catalog.neura.invalid/', active: true })),
    listTabs: vi.fn(async () => [{ index: 0, title: 'Switchboard', url: 'https://catalog.neura.invalid/', active: true }]),
    switchTab: vi.fn(async (index: number) => ({ index, title: 'Switchboard', url: 'https://catalog.neura.invalid/', active: true })),
    fillForm: vi.fn(async () => ({ filled: [], skipped: [] })),
    extractPage: vi.fn(async () => ({
      title: 'Switchboard',
      url: 'https://catalog.neura.invalid/',
      headings: [],
      links: [],
      tables: [],
      summaryText: '',
    })),
    screenshot: vi.fn(async () => ''),
    startRecording: vi.fn(async () => {}),
    pauseRecording: vi.fn(),
    resumeRecording: vi.fn(),
    stopRecording: vi.fn(() => []),
    getRecordedEvents: vi.fn(() => []),
  }
}

describe('Hybrid Execution Engine — selectExecutionEngine', () => {
  it('prefers DOM-first Playwright when surface is browser or goal involves web automation', () => {
    const bySurface = selectExecutionEngine({
      goal: 'Click the submit button',
      surface: 'browser',
      hasBrowser: true,
      hasMacHelper: true,
      hasPythonRuntime: true,
    })
    expect(bySurface.engine).toBe('playwright')
    expect(bySurface.confidence).toBe(0.95)

    const byUrlGoal = selectExecutionEngine({
      goal: 'Navigate to https://example.com and extract page headings and links',
      hasBrowser: true,
      hasMacHelper: true,
      hasPythonRuntime: true,
    })
    expect(byUrlGoal.engine).toBe('playwright')
    expect(byUrlGoal.confidence).toBe(0.95)

    const byFormGoal = selectExecutionEngine({
      goal: 'Search keyboards in the catalog, fill the form, and open a new tab',
      hasBrowser: true,
      hasMacHelper: true,
      hasPythonRuntime: true,
    })
    expect(byFormGoal.engine).toBe('playwright')
    expect(byFormGoal.confidence).toBe(0.95)
  })

  it('selects folder engine when surface is folder or goal asks to organize/sort a folder', () => {
    const bySurface = selectExecutionEngine({
      goal: 'Tidy up workspace',
      surface: 'folder',
      hasBrowser: true,
    })
    expect(bySurface.engine).toBe('folder')

    const byGoal = selectExecutionEngine({
      goal: 'Organize my Downloads folder by file type',
      hasBrowser: true,
      hasMacHelper: true,
    })
    expect(byGoal.engine).toBe('folder')
  })

  it('selects vision-only for pure read-only screen Q&A goals', () => {
    for (const goal of [
      'What is on my screen right now?',
      'Explain this error message',
      'Analyze my screen',
    ]) {
      const decision = selectExecutionEngine({
        goal,
        hasBrowser: true,
        hasMacHelper: true,
        hasPythonRuntime: true,
      })
      expect(decision.engine).toBe('vision-only')
      expect(decision.confidence).toBeGreaterThanOrEqual(0.9)
    }
  })

  it('selects mac-ax when surface is mac or goal targets a native macOS window', () => {
    const bySurface = selectExecutionEngine({
      goal: 'Click Export',
      surface: 'mac',
      hasMacHelper: true,
      hasPythonRuntime: true,
    })
    expect(bySurface.engine).toBe('mac-ax')

    const byNativeGoal = selectExecutionEngine({
      goal: 'Click the Export button in the native macOS window toolbar',
      hasMacHelper: true,
      hasPythonRuntime: true,
    })
    expect(byNativeGoal.engine).toBe('mac-ax')
  })

  it('selects python-desktop for OS-level app launching, shortcuts, and mouse actions, with mac-ax fallback', () => {
    for (const goal of ['Open Calculator', 'Press shortcut Cmd+C', 'Move mouse to 300, 200']) {
      const decision = selectExecutionEngine({
        goal,
        hasPythonRuntime: true,
        hasMacHelper: true,
      })
      expect(decision.engine).toBe('python-desktop')
    }

    const fallback = selectExecutionEngine({
      goal: 'Open Calculator',
      hasPythonRuntime: false,
      hasMacHelper: true,
    })
    expect(fallback.engine).toBe('mac-ax')
  })
})

describe('HybridExecutor dispatch and verification', () => {
  const signal = new AbortController().signal

  it('dispatches actions cleanly to playwright, mac-ax, folder, python-desktop, and vision-only', async () => {
    const browser = createMockBrowserDriver()
    const mac = createMockDriver('mac-ax')
    const folder = createMockDriver('folder')
    const pythonExecute = vi.fn(async (action: string, params: Record<string, unknown>) => ({
      ok: true,
      message: `py:${action}:${String(params.target ?? params.direction ?? '')}`,
    }))

    const executor = new HybridExecutor({
      browser,
      mac,
      folder,
      python: { executeAction: pythonExecute },
    })

    // 1. Playwright dispatch
    const webRoute = executor.route('Search keyboards in the Switchboard catalog')
    expect(webRoute.engine).toBe('playwright')
    const webRes = await executor.execute(webRoute, { kind: 'click', target: 'b0' }, signal)
    expect(webRes).toEqual({ engine: 'playwright', result: 'playwright:click', verified: true })
    expect(browser.actSpy).toHaveBeenCalledTimes(1)

    // 2. mac-ax dispatch
    const macRoute = executor.route('Click Save', 'mac')
    expect(macRoute.engine).toBe('mac-ax')
    const macRes = await executor.execute(macRoute, { kind: 'click', target: 'm1' }, signal)
    expect(macRes).toEqual({ engine: 'mac-ax', result: 'mac-ax:click', verified: true })
    expect(mac.actSpy).toHaveBeenCalledTimes(1)

    // 3. folder dispatch
    const folderRoute = executor.route('Organize my Downloads folder')
    expect(folderRoute.engine).toBe('folder')
    const folderRes = await executor.execute(folderRoute, { kind: 'organize' }, signal)
    expect(folderRes).toEqual({ engine: 'folder', result: 'folder:organize', verified: true })
    expect(folder.actSpy).toHaveBeenCalledTimes(1)

    // 4. python-desktop dispatch
    const pyRoute = executor.route('Open Calculator')
    expect(pyRoute.engine).toBe('python-desktop')
    const pyRes = await executor.execute(
      pyRoute,
      { kind: 'type', target: 'calc', text: '42' },
      signal,
    )
    expect(pyRes).toEqual({ engine: 'python-desktop', result: 'py:type_text:calc', verified: true })
    expect(pythonExecute).toHaveBeenCalledWith('type_text', { target: 'calc', text: '42' })

    // 5. vision-only read-only answer dispatch
    const visionRoute = executor.route('What is on my screen?')
    expect(visionRoute.engine).toBe('vision-only')
    const visionRes = await executor.execute(
      visionRoute,
      { kind: 'answer', text: 'A terminal window showing all tests passing.' },
      signal,
    )
    expect(visionRes).toEqual({
      engine: 'vision-only',
      result: 'A terminal window showing all tests passing.',
      verified: true,
    })

    // Rejects mutating actions on vision-only engine
    await expect(
      executor.execute(visionRoute, { kind: 'click', target: 'b0' }, signal),
    ).rejects.toThrow(/read-only/i)
  })

  it('throws clear errors when the selected engine driver is not configured', async () => {
    const emptyExecutor = new HybridExecutor({})
    const webDecision = selectExecutionEngine({ goal: 'Open browser catalog', hasBrowser: true })
    await expect(
      emptyExecutor.execute(webDecision, { kind: 'click', target: 'b0' }, signal),
    ).rejects.toThrow(/browser driver is not configured/i)
  })
})
