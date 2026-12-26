import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import type {
  Action,
  BrowserTabInfo,
  Control,
  Driver,
  Observation,
  PageExtraction,
  RecordedEvent,
} from '../core/types'
import { resolveTarget, routePage, type Target } from './network'

export interface BrowserDriver extends Driver {
  getUrl(): string
  getTitle(): Promise<string>
  navigate(url: string, signal?: AbortSignal): Promise<{ title: string; url: string }>
  openTab(url?: string, signal?: AbortSignal): Promise<BrowserTabInfo>
  listTabs(): Promise<BrowserTabInfo[]>
  switchTab(index: number): Promise<BrowserTabInfo>
  fillForm(
    fields: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ filled: string[]; skipped: string[] }>
  extractPage(signal?: AbortSignal): Promise<PageExtraction>
  screenshot(signal?: AbortSignal): Promise<string>
  startRecording(onEvent?: (event: RecordedEvent) => void): Promise<void>
  pauseRecording(): void
  resumeRecording(): void
  stopRecording(): RecordedEvent[]
  getRecordedEvents(): RecordedEvent[]
  readonly page?: Page
}

type SnapshotEntry = {
  id: string
  selector: string
  label: string
  role: string
  revision: number
}

type ObservedControlRaw = {
  role: string
  label: string
  selector: string
}

type RawRecordPayload = {
  kind: 'click' | 'doubleClick' | 'type' | 'scroll' | 'navigate'
  targetLabel?: string
  selector?: string
  role?: string
  value?: string
  url?: string
  windowTitle?: string
  inputType?: string
  autocomplete?: string
  fieldHints?: string
}

const OBSERVE_TEXT_LIMIT = 16_000
const EXTRACT_SUMMARY_LIMIT = 4_000
const SCROLL_DELTA_PX = 520
const HIGHLIGHT_DURATION_MS = 2500

const SENSITIVE_OBSERVE_RE = /password|passcode|one.time.code|security.code|otp|cvv|secret|api.key|credit.card|pin/i
const SENSITIVE_RECORD_RE = /password|passcode|one.time.code|security.code|otp|cvv|credit|card|secret|token|pin|ssn|auth/i
const SENSITIVE_AUTOCOMPLETE_RE = /current-password|new-password|one-time-code|cc-/i

function isSensitiveRecordPayload(payload: RawRecordPayload): boolean {
  if (payload.inputType && payload.inputType.toLowerCase() === 'password') return true
  if (payload.autocomplete && SENSITIVE_AUTOCOMPLETE_RE.test(payload.autocomplete)) return true
  if (payload.kind === 'type') {
    const combined = [payload.targetLabel, payload.selector, payload.fieldHints].filter(Boolean).join(' ')
    if (SENSITIVE_RECORD_RE.test(combined)) return true
  }
  return false
}

// Browser-side helper script installed once per document for Teach-Mode recording.
const RECORDER_INIT_SCRIPT = `(() => {
  if (window.__neuraRecorderInstalled) return;
  window.__neuraRecorderInstalled = true;

  const SENSITIVE_RE = /password|passcode|one.time.code|security.code|otp|cvv|credit|card|secret|token|pin|ssn|auth/i;
  const SENSITIVE_AC_RE = /current-password|new-password|one-time-code|cc-/i;
  const INTERACTIVE_CLICK_SELECTOR = 'button, a[href], input[type="submit"], input[type="button"], input[type="reset"], input[type="checkbox"], input[type="radio"], [role="button"], [role="link"], [role="checkbox"], [role="tab"], [role="menuitem"]';

  function escapeAttr(val) {
    return String(val).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
  }

  function cleanText(val) {
    return String(val || '').replace(/\\s+/g, ' ').trim();
  }

  function extractLabelText(labelEl) {
    if (!labelEl) return '';
    const clone = labelEl.cloneNode(true);
    clone.querySelectorAll('input, textarea, select, button').forEach((n) => n.remove());
    return cleanText(clone.textContent);
  }

  function getAccessibleLabel(el) {
    const ariaLabel = cleanText(el.getAttribute('aria-label'));
    if (ariaLabel) return ariaLabel;

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = cleanText(
        labelledBy
          .split(/\\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ')
      );
      if (text) return text;
    }

    if (el.id) {
      try {
        const forLabel = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        const txt = extractLabelText(forLabel);
        if (txt) return txt;
      } catch {}
    }

    const wrappingLabel = el.closest('label');
    if (wrappingLabel) {
      const txt = extractLabelText(wrappingLabel);
      if (txt) return txt;
    }

    if ('labels' in el && el.labels && el.labels.length > 0) {
      const txt = extractLabelText(el.labels[0]);
      if (txt) return txt;
    }

    const placeholder = cleanText(el.getAttribute('placeholder'));
    if (placeholder) return placeholder;

    const tag = el.tagName;
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'reset') {
        const val = cleanText(el.value);
        if (val) return val;
      }
    } else if (tag !== 'TEXTAREA' && tag !== 'SELECT') {
      const inner = cleanText(el.innerText || el.textContent);
      if (inner) return inner;
    }

    const title = cleanText(el.getAttribute('title'));
    if (title) return title;

    const name = cleanText(el.getAttribute('name'));
    if (name) return name;

    return '';
  }

  function normalizeRole(el) {
    const explicit = (el.getAttribute('role') || '').toLowerCase().trim();
    if (['textbox', 'searchbox', 'button', 'link', 'checkbox', 'combobox'].includes(explicit)) {
      return explicit;
    }
    const tag = el.tagName;
    if (tag === 'BUTTON') return 'button';
    if (tag === 'A') return 'link';
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'SELECT') return 'combobox';
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'search') return 'searchbox';
      if (type === 'checkbox' || type === 'radio') return 'checkbox';
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
      return 'textbox';
    }
    return explicit || tag.toLowerCase();
  }

  function computeSelector(el) {
    if (el.id) {
      const idSel = '#' + CSS.escape(el.id);
      try {
        if (document.querySelectorAll(idSel).length === 1) return idSel;
      } catch {}
    }
    const testId = el.getAttribute('data-testid');
    if (testId) {
      const testSel = '[data-testid="' + escapeAttr(testId) + '"]';
      try {
        if (document.querySelectorAll(testSel).length === 1) return testSel;
      } catch {}
    }
    const name = el.getAttribute('name');
    if (name) {
      const nameSel = el.tagName.toLowerCase() + '[name="' + escapeAttr(name) + '"]';
      try {
        if (document.querySelectorAll(nameSel).length === 1) return nameSel;
      } catch {}
    }

    const parts = [];
    let current = el;
    while (current && current.nodeType === 1 && current !== document.body && current !== document.documentElement) {
      if (current.id) {
        const anchor = '#' + CSS.escape(current.id);
        try {
          if (document.querySelectorAll(anchor).length === 1) {
            parts.unshift(anchor);
            break;
          }
        } catch {}
      }
      const tag = current.tagName.toLowerCase();
      const parent = current.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const sameTagSiblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName);
      const index = sameTagSiblings.indexOf(current) + 1;
      const role = current.getAttribute('role');
      const segment = role
        ? tag + '[role="' + escapeAttr(role) + '"]:nth-of-type(' + index + ')'
        : sameTagSiblings.length > 1
          ? tag + ':nth-of-type(' + index + ')'
          : tag + ':nth-of-type(1)';
      parts.unshift(segment);
      const candidate = parts.join(' > ');
      try {
        if (document.querySelectorAll(candidate).length === 1) return candidate;
      } catch {}
      current = parent;
    }
    return parts.join(' > ');
  }

  function isTextLikeInput(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    if (el.isContentEditable) return true;
    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden'].includes(type);
    }
    return false;
  }

  function isSensitiveElement(el, label) {
    if (!el || el.nodeType !== 1) return false;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') return true;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac && SENSITIVE_AC_RE.test(ac)) return true;
    const hints = [
      label,
      el.getAttribute('aria-label'),
      el.getAttribute('name'),
      el.getAttribute('id'),
      el.getAttribute('placeholder'),
    ].filter(Boolean).join(' ');
    return SENSITIVE_RE.test(hints);
  }

  function emit(payload) {
    if (typeof window.__neuraRecord === 'function') {
      try {
        window.__neuraRecord(payload);
      } catch {}
    }
  }

  const pendingMap = new Map();
  let lastSubmitClickTime = 0;
  let lastSubmitForm = null;

  function clearPending() {
    for (const entry of pendingMap.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    pendingMap.clear();
  }
  window.__neuraClearPending = clearPending;

  function flushInput(el) {
    const state = pendingMap.get(el);
    if (!state || !state.dirty) return;
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    state.dirty = false;
    pendingMap.delete(el);

    const label = getAccessibleLabel(el);
    if (isSensitiveElement(el, label)) return;

    const value = 'value' in el ? String(el.value ?? '') : cleanText(el.textContent);
    emit({
      kind: 'type',
      targetLabel: label,
      selector: computeSelector(el),
      role: normalizeRole(el),
      value,
      url: window.location.href,
      windowTitle: document.title,
      inputType: (el.getAttribute('type') || '').toLowerCase(),
      autocomplete: (el.getAttribute('autocomplete') || '').toLowerCase(),
      fieldHints: [el.getAttribute('name'), el.getAttribute('id'), el.getAttribute('placeholder')].filter(Boolean).join(' '),
    });
  }

  document.addEventListener('input', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLElement) || !isTextLikeInput(el)) return;
    const label = getAccessibleLabel(el);
    if (isSensitiveElement(el, label)) return;

    let state = pendingMap.get(el);
    if (!state) {
      state = { dirty: true, timer: null };
      pendingMap.set(el, state);
    }
    state.dirty = true;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => flushInput(el), 350);
  }, true);

  document.addEventListener('change', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLElement) || !isTextLikeInput(el)) return;
    const label = getAccessibleLabel(el);
    if (isSensitiveElement(el, label)) return;

    let state = pendingMap.get(el);
    if (!state) {
      state = { dirty: true, timer: null };
      pendingMap.set(el, state);
    }
    state.dirty = true;
    flushInput(el);
  }, true);

  document.addEventListener('blur', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLElement) || !pendingMap.has(el)) return;
    flushInput(el);
  }, true);

  document.addEventListener('click', (event) => {
    const rawTarget = event.target;
    if (!(rawTarget instanceof Element)) return;
    const target = rawTarget.closest(INTERACTIVE_CLICK_SELECTOR);
    if (!(target instanceof HTMLElement)) return;
    const label = getAccessibleLabel(target);
    if (isSensitiveElement(target, label)) return;

    const form = target.closest('form');
    if (form && (target.tagName === 'BUTTON' || (target.tagName === 'INPUT' && (target.getAttribute('type') || '').toLowerCase() === 'submit'))) {
      lastSubmitClickTime = Date.now();
      lastSubmitForm = form;
    }

    emit({
      kind: 'click',
      targetLabel: label,
      selector: computeSelector(target),
      role: normalizeRole(target),
      url: window.location.href,
      windowTitle: document.title,
    });
  }, true);

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    for (const el of Array.from(pendingMap.keys())) {
      if (form.contains(el)) flushInput(el);
    }
    if (lastSubmitForm === form && Date.now() - lastSubmitClickTime < 250) {
      return;
    }
    const submitBtn = form.querySelector('button:not([type]), button[type="submit"], input[type="submit"]');
    const target = submitBtn instanceof HTMLElement ? submitBtn : form;
    const label = getAccessibleLabel(target) || 'Submit';
    if (isSensitiveElement(target, label)) return;

    emit({
      kind: 'click',
      targetLabel: label,
      selector: computeSelector(target),
      role: submitBtn ? 'button' : 'button',
      url: window.location.href,
      windowTitle: document.title,
    });
  }, true);
})();`

function findCachedChromiumExecutable(headless: boolean): string | undefined {
  const cacheDir =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
      : join(homedir(), '.cache', 'ms-playwright'))
  if (!existsSync(cacheDir)) return undefined

  let entries: string[]
  try {
    entries = readdirSync(cacheDir)
  } catch {
    return undefined
  }

  const prefixes = headless ? ['chromium_headless_shell-', 'chromium-'] : ['chromium-']
  for (const prefix of prefixes) {
    const matching = entries
      .filter((name) => name.startsWith(prefix))
      .sort((a, b) => {
        const revA = Number.parseInt(a.slice(prefix.length), 10) || 0
        const revB = Number.parseInt(b.slice(prefix.length), 10) || 0
        return revB - revA
      })

    for (const dir of matching) {
      const base = join(cacheDir, dir)
      const candidates =
        prefix === 'chromium_headless_shell-'
          ? [
              join(base, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
              join(base, 'chrome-headless-shell-mac', 'chrome-headless-shell'),
              join(base, 'chrome-headless-shell-linux', 'chrome-headless-shell'),
            ]
          : [
              join(base, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
              join(base, 'chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
              join(base, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
              join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
              join(base, 'chrome-linux', 'chrome'),
            ]
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return undefined
}

async function launchChromium(headless: boolean): Promise<Browser> {
  try {
    return await chromium.launch({ headless })
  } catch (primaryError) {
    const msg = primaryError instanceof Error ? primaryError.message : String(primaryError)
    if (!/Executable doesn't exist|ENOENT/i.test(msg)) throw primaryError

    const cachedPath = findCachedChromiumExecutable(headless)
    if (cachedPath) {
      try {
        return await chromium.launch({ headless, executablePath: cachedPath })
      } catch {
        // fall through to system Chrome channel
      }
    }

    try {
      return await chromium.launch({ headless, channel: 'chrome' })
    } catch {
      throw primaryError
    }
  }
}

export async function openBrowser(
  input: string,
  options?: { headless?: boolean },
): Promise<BrowserDriver> {
  const target = await resolveTarget(input)
  const headless = options?.headless ?? false

  let browser: Browser | undefined
  let context: BrowserContext | undefined
  let page: Page | undefined

  const pageTargets = new WeakMap<Page, Target>()
  const routedPages = new WeakSet<Page>()
  const wiredNavigationPages = new WeakSet<Page>()
  const pageLastUrls = new WeakMap<Page, string>()
  const recorderExposedPages = new WeakSet<Page>()
  const initScriptInstalledPages = new WeakSet<Page>()

  async function ensurePageRouted(targetPage: Page, nextTarget: Target): Promise<void> {
    pageTargets.set(targetPage, nextTarget)
    if (!routedPages.has(targetPage)) {
      await targetPage.route('**/*', (route) =>
        routePage(route, targetPage, pageTargets.get(targetPage) ?? nextTarget),
      )
      routedPages.add(targetPage)
    }
  }

  try {
    browser = await launchChromium(headless)
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      bypassCSP: false,
    })
    page = await context.newPage()
    await ensurePageRouted(page, target)
    await page.goto(target.url.href, { waitUntil: 'domcontentloaded' })
  } catch (error) {
    await browser?.close().catch(() => {})
    throw error
  }

  let activePage: Page = page
  const activeContext = context
  const activeBrowser = browser

  let closed = false
  let snapshotRevision = 0
  const snapshot = new Map<string, SnapshotEntry>()

  let recordingActive = false
  let recordingPaused = false
  let recordingCallback: ((event: RecordedEvent) => void) | undefined
  let recordedEvents: RecordedEvent[] = []
  let eventSeq = 0

  function attachNavigationListener(targetPage: Page): void {
    if (wiredNavigationPages.has(targetPage)) return
    wiredNavigationPages.add(targetPage)
    pageLastUrls.set(targetPage, targetPage.url())

    targetPage.on('framenavigated', (frame) => {
      if (frame !== targetPage.mainFrame()) return
      const nextUrl = frame.url()
      if (nextUrl !== pageLastUrls.get(targetPage)) {
        pageLastUrls.set(targetPage, nextUrl)
        if (targetPage === activePage) {
          snapshot.clear()
          snapshotRevision += 1
        }
        if (recordingActive && !recordingPaused && targetPage === activePage) {
          const navEvent: RecordedEvent = {
            id: `rec_${Date.now()}_${++eventSeq}`,
            timestamp: Date.now(),
            surface: 'browser',
            kind: 'navigate',
            url: nextUrl,
          }
          recordedEvents.push(navEvent)
          recordingCallback?.(navEvent)
        }
      }
    })
  }

  attachNavigationListener(activePage)

  function ensureOpen() {
    if (closed) throw new Error('Browser session is closed.')
  }

  async function observe(image: boolean, signal: AbortSignal): Promise<Observation> {
    ensureOpen()
    signal.throwIfAborted()

    const extracted = await activePage.evaluate(
      ({ textLimit, sensitivePattern, sensitiveAcPattern }) => {
        const sensitiveRe = new RegExp(sensitivePattern, 'i')
        const sensitiveAcRe = new RegExp(sensitiveAcPattern, 'i')

        function cleanText(val: string | null | undefined): string {
          return (val ?? '').replace(/\s+/g, ' ').trim()
        }

        function escapeAttr(val: string): string {
          return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
        }

        function extractLabelText(labelEl: Element | null): string {
          if (!labelEl) return ''
          const clone = labelEl.cloneNode(true) as Element
          clone.querySelectorAll('input, textarea, select, button').forEach((n) => n.remove())
          return cleanText(clone.textContent)
        }

        function getAccessibleLabel(el: HTMLElement): string {
          const ariaLabel = cleanText(el.getAttribute('aria-label'))
          if (ariaLabel) return ariaLabel

          const labelledBy = el.getAttribute('aria-labelledby')
          if (labelledBy) {
            const text = cleanText(
              labelledBy
                .split(/\s+/)
                .map((id) => document.getElementById(id)?.textContent ?? '')
                .join(' '),
            )
            if (text) return text
          }

          if (el.id) {
            try {
              const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
              const txt = extractLabelText(forLabel)
              if (txt) return txt
            } catch {
              // ignore invalid CSS escape
            }
          }

          const wrappingLabel = el.closest('label')
          if (wrappingLabel) {
            const txt = extractLabelText(wrappingLabel)
            if (txt) return txt
          }

          if ('labels' in el) {
            const labels = (el as HTMLInputElement).labels
            if (labels && labels.length > 0) {
              const txt = extractLabelText(labels[0]!)
              if (txt) return txt
            }
          }

          const placeholder = cleanText(el.getAttribute('placeholder'))
          if (placeholder) return placeholder

          const tag = el.tagName
          if (tag === 'INPUT') {
            const type = (el.getAttribute('type') || 'text').toLowerCase()
            if (type === 'submit' || type === 'button' || type === 'reset') {
              const val = cleanText((el as HTMLInputElement).value)
              if (val) return val
            }
          } else if (tag !== 'TEXTAREA' && tag !== 'SELECT') {
            const inner = cleanText(el.innerText || el.textContent)
            if (inner) return inner
          }

          const title = cleanText(el.getAttribute('title'))
          if (title) return title

          const name = cleanText(el.getAttribute('name'))
          if (name) return name

          return ''
        }

        function normalizeRole(el: HTMLElement): string {
          const explicit = (el.getAttribute('role') || '').toLowerCase().trim()
          if (['textbox', 'searchbox', 'button', 'link', 'checkbox', 'combobox'].includes(explicit)) {
            return explicit
          }
          const tag = el.tagName
          if (tag === 'BUTTON') return 'button'
          if (tag === 'A') return 'link'
          if (tag === 'TEXTAREA') return 'textbox'
          if (tag === 'SELECT') return 'combobox'
          if (tag === 'INPUT') {
            const type = (el.getAttribute('type') || 'text').toLowerCase()
            if (type === 'search') return 'searchbox'
            if (type === 'checkbox' || type === 'radio') return 'checkbox'
            if (type === 'submit' || type === 'button' || type === 'reset') return 'button'
            return 'textbox'
          }
          return 'button'
        }

        function computeSelector(el: HTMLElement): string {
          if (el.id) {
            const idSel = `#${CSS.escape(el.id)}`
            try {
              if (document.querySelectorAll(idSel).length === 1) return idSel
            } catch {
              // continue
            }
          }
          const testId = el.getAttribute('data-testid')
          if (testId) {
            const testSel = `[data-testid="${escapeAttr(testId)}"]`
            try {
              if (document.querySelectorAll(testSel).length === 1) return testSel
            } catch {
              // continue
            }
          }
          const name = el.getAttribute('name')
          if (name) {
            const nameSel = `${el.tagName.toLowerCase()}[name="${escapeAttr(name)}"]`
            try {
              if (document.querySelectorAll(nameSel).length === 1) return nameSel
            } catch {
              // continue
            }
          }

          const parts: string[] = []
          let current: HTMLElement | null = el
          while (current && current !== document.body && current !== document.documentElement) {
            if (current.id) {
              const anchor = `#${CSS.escape(current.id)}`
              try {
                if (document.querySelectorAll(anchor).length === 1) {
                  parts.unshift(anchor)
                  break
                }
              } catch {
                // continue
              }
            }
            const tag = current.tagName.toLowerCase()
            const parent: HTMLElement | null = current.parentElement
            if (!parent) {
              parts.unshift(tag)
              break
            }
            const sameTagSiblings = Array.from(parent.children).filter(
              (child) => child.tagName === current!.tagName,
            )
            const index = sameTagSiblings.indexOf(current) + 1
            const roleAttr = current.getAttribute('role')
            const segment = roleAttr
              ? `${tag}[role="${escapeAttr(roleAttr)}"]:nth-of-type(${index})`
              : `${tag}:nth-of-type(${index})`
            parts.unshift(segment)
            const candidate = parts.join(' > ')
            try {
              if (document.querySelectorAll(candidate).length === 1) return candidate
            } catch {
              // continue
            }
            current = parent
          }
          return parts.join(' > ')
        }

        function isVisible(el: HTMLElement): boolean {
          if (el.hidden || el.closest('[hidden], [aria-hidden="true"]')) return false
          const style = window.getComputedStyle(el)
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return false
          }
          const rect = el.getBoundingClientRect()
          return rect.width > 0 && rect.height > 0
        }

        function isSensitive(el: HTMLElement, label: string): boolean {
          const type = (el.getAttribute('type') || '').toLowerCase()
          if (type === 'password') return true
          const ac = (el.getAttribute('autocomplete') || '').toLowerCase()
          if (ac && sensitiveAcRe.test(ac)) return true
          const hints = [
            label,
            el.getAttribute('aria-label'),
            el.getAttribute('name'),
            el.getAttribute('id'),
            el.getAttribute('placeholder'),
          ]
            .filter(Boolean)
            .join(' ')
          return sensitiveRe.test(hints)
        }

        const rawText = (document.body?.innerText || '')
          .replace(/\r\n/g, '\n')
          .replace(/[ \t]+/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
          .slice(0, textLimit)

        const selectorQuery =
          'button, a[href], input, textarea, select, [role="button"], [role="textbox"], [role="searchbox"], [role="link"], [role="checkbox"]'
        const nodes = Array.from(document.querySelectorAll(selectorQuery))
        const controls: ObservedControlRaw[] = []

        for (const node of nodes) {
          if (!(node instanceof HTMLElement)) continue
          if (node.tagName === 'INPUT' && (node.getAttribute('type') || '').toLowerCase() === 'hidden') {
            continue
          }
          if ((node as HTMLButtonElement | HTMLInputElement).disabled === true) continue
          if (node.getAttribute('aria-disabled') === 'true') continue
          if (!isVisible(node)) continue

          const label = getAccessibleLabel(node)
          if (!label) continue
          if (isSensitive(node, label)) continue

          const role = normalizeRole(node)
          const selector = computeSelector(node)
          if (!selector) continue

          controls.push({ role, label, selector })
        }

        return {
          title: document.title || '',
          url: window.location.href,
          text: rawText,
          controls,
        }
      },
      {
        textLimit: OBSERVE_TEXT_LIMIT,
        sensitivePattern: SENSITIVE_OBSERVE_RE.source,
        sensitiveAcPattern: SENSITIVE_AUTOCOMPLETE_RE.source,
      },
    )

    signal.throwIfAborted()

    snapshotRevision += 1
    snapshot.clear()

    const controls: Control[] = extracted.controls.map((item, index) => {
      const id = `b${index}`
      snapshot.set(id, {
        id,
        selector: item.selector,
        label: item.label,
        role: item.role,
        revision: snapshotRevision,
      })
      return {
        id,
        role: item.role,
        label: item.label,
        selector: item.selector,
      }
    })

    let imageBase64: string | undefined
    if (image) {
      signal.throwIfAborted()
      const pngBuffer = await activePage.screenshot({ type: 'png' })
      signal.throwIfAborted()
      imageBase64 = pngBuffer.toString('base64')
    }

    return {
      title: extracted.title,
      text: extracted.text,
      controls,
      url: extracted.url,
      capturedAt: Date.now(),
      ...(imageBase64 ? { image: imageBase64 } : {}),
    }
  }

  async function resolveLiveTarget(targetId: string) {
    const entry = snapshot.get(targetId)
    if (!entry || entry.revision !== snapshotRevision) {
      throw new Error('Stale target. Observe again.')
    }
    const locator = activePage.locator(entry.selector)
    const count = await locator.count()
    if (count !== 1) {
      throw new Error('Stale target. Observe again.')
    }
    const visible = await locator.isVisible().catch(() => false)
    if (!visible) {
      throw new Error('Stale target. Observe again.')
    }
    return { entry, locator }
  }

  async function act(action: Action, signal: AbortSignal): Promise<string> {
    ensureOpen()
    signal.throwIfAborted()

    if (action.kind === 'scroll') {
      const delta = action.direction === 'down' ? SCROLL_DELTA_PX : -SCROLL_DELTA_PX
      const pos = await activePage.evaluate((dy) => {
        window.scrollBy(0, dy)
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
        return { scrollY: Math.round(window.scrollY), maxY: Math.round(maxY) }
      }, delta)
      signal.throwIfAborted()
      return `Scrolled ${action.direction} to y=${pos.scrollY}px (max ${pos.maxY}px).`
    }

    if (action.kind === 'answer' || action.kind === 'organize') {
      throw new Error(`Unsupported browser action: ${action.kind}`)
    }

    const { entry, locator } = await resolveLiveTarget(action.target)
    signal.throwIfAborted()

    if (action.kind === 'type') {
      const check = await locator.evaluate(
        (el, { sensitivePattern, sensitiveAcPattern }) => {
          const sensitiveRe = new RegExp(sensitivePattern, 'i')
          const sensitiveAcRe = new RegExp(sensitiveAcPattern, 'i')
          if (!(el instanceof HTMLElement)) return { ok: false, reason: 'not-element' }

          const type = (el.getAttribute('type') || '').toLowerCase()
          if (type === 'password') return { ok: false, reason: 'sensitive' }
          const ac = (el.getAttribute('autocomplete') || '').toLowerCase()
          if (ac && sensitiveAcRe.test(ac)) return { ok: false, reason: 'sensitive' }

          const labelTexts: string[] = []
          if (el.id) {
            try {
              const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
              if (forLabel?.textContent) labelTexts.push(forLabel.textContent)
            } catch {
              // ignore
            }
          }
          const wrapLabel = el.closest('label')
          if (wrapLabel?.textContent) labelTexts.push(wrapLabel.textContent)

          const hints = [
            ...labelTexts,
            el.getAttribute('aria-label'),
            el.getAttribute('name'),
            el.getAttribute('id'),
            el.getAttribute('placeholder'),
          ]
            .filter(Boolean)
            .join(' ')
          if (sensitiveRe.test(hints)) return { ok: false, reason: 'sensitive' }

          const editable =
            el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable
          if (!editable) return { ok: false, reason: 'not-editable' }

          return { ok: true, reason: '' }
        },
        {
          sensitivePattern: SENSITIVE_OBSERVE_RE.source,
          sensitiveAcPattern: SENSITIVE_AUTOCOMPLETE_RE.source,
        },
      )

      if (!check.ok) {
        if (check.reason === 'sensitive') {
          throw new Error('Cannot type into a sensitive or password field.')
        }
        throw new Error(`Target "${entry.label}" is not a supported text field.`)
      }

      signal.throwIfAborted()
      await locator.fill(action.text, { timeout: 5000 })
      signal.throwIfAborted()

      const actualValue = await locator.evaluate((el) => {
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
          return el.value
        }
        return el.textContent ?? ''
      })

      if (actualValue !== action.text) {
        throw new Error(`Failed to verify typed text for "${entry.label}".`)
      }

      return `Typed "${action.text}" into "${entry.label}" (verified).`
    }

    if (action.kind === 'click') {
      await locator.click({ timeout: 5000 })
      await activePage.waitForTimeout(120)
      signal.throwIfAborted()
      return `Clicked "${entry.label}" (${entry.role}).`
    }

    if (action.kind === 'doubleClick') {
      await locator.dblclick({ timeout: 5000 })
      await activePage.waitForTimeout(120)
      signal.throwIfAborted()
      return `Double-clicked "${entry.label}" (${entry.role}).`
    }

    if (action.kind === 'highlight') {
      await locator.evaluate((el, durationMs) => {
        if (!(el instanceof HTMLElement)) return
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })

        const prevTimer = (el as HTMLElement & { __neuraHighlightTimer?: number }).__neuraHighlightTimer
        if (prevTimer) {
          clearTimeout(prevTimer)
        } else {
          ;(el as HTMLElement & { __neuraPrevStyle?: Record<string, string> }).__neuraPrevStyle = {
            outline: el.style.outline,
            outlineOffset: el.style.outlineOffset,
            boxShadow: el.style.boxShadow,
            transition: el.style.transition,
          }
        }

        el.setAttribute('data-neura-highlighted', 'true')
        el.style.transition = 'outline-color 150ms ease, box-shadow 150ms ease'
        el.style.outline = '3px solid #7c3aed'
        el.style.outlineOffset = '3px'
        el.style.boxShadow = '0 0 0 5px rgba(34, 211, 238, 0.72), 0 0 22px rgba(124, 58, 237, 0.8)'

        const cleanupTimer = window.setTimeout(() => {
          const saved = (el as HTMLElement & { __neuraPrevStyle?: Record<string, string> }).__neuraPrevStyle
          if (saved) {
            el.style.outline = saved.outline
            el.style.outlineOffset = saved.outlineOffset
            el.style.boxShadow = saved.boxShadow
            el.style.transition = saved.transition
            delete (el as HTMLElement & { __neuraPrevStyle?: Record<string, string> }).__neuraPrevStyle
          }
          el.removeAttribute('data-neura-highlighted')
          delete (el as HTMLElement & { __neuraHighlightTimer?: number }).__neuraHighlightTimer
        }, durationMs)

        ;(el as HTMLElement & { __neuraHighlightTimer?: number }).__neuraHighlightTimer = cleanupTimer
      }, HIGHLIGHT_DURATION_MS)
      signal.throwIfAborted()
      return `Highlighted "${entry.label}" (${entry.role}).`
    }

    throw new Error('Unsupported browser action.')
  }

  async function ensureRecorderOnPage(targetPage: Page): Promise<void> {
    if (!recorderExposedPages.has(targetPage)) {
      await targetPage.exposeFunction('__neuraRecord', (payload: RawRecordPayload) => {
        if (!recordingActive || recordingPaused) return
        if (isSensitiveRecordPayload(payload)) return
        const event: RecordedEvent = {
          id: `rec_${Date.now()}_${++eventSeq}`,
          timestamp: Date.now(),
          surface: 'browser',
          kind: payload.kind,
          targetLabel: payload.targetLabel || undefined,
          selector: payload.selector || undefined,
          role: payload.role || undefined,
          ...(payload.value !== undefined ? { value: payload.value } : {}),
          url: payload.url || targetPage.url(),
          windowTitle: payload.windowTitle || undefined,
        }
        recordedEvents.push(event)
        recordingCallback?.(event)
      })
      recorderExposedPages.add(targetPage)
    }

    if (!initScriptInstalledPages.has(targetPage)) {
      await targetPage.addInitScript(RECORDER_INIT_SCRIPT)
      initScriptInstalledPages.add(targetPage)
    }

    await targetPage.evaluate(RECORDER_INIT_SCRIPT)
  }

  async function navigate(
    url: string,
    signal?: AbortSignal,
  ): Promise<{ title: string; url: string }> {
    ensureOpen()
    signal?.throwIfAborted()

    const nextTarget = await resolveTarget(url)
    signal?.throwIfAborted()

    const prevTarget = pageTargets.get(activePage)
    await ensurePageRouted(activePage, nextTarget)

    try {
      await activePage.goto(nextTarget.url.href, { waitUntil: 'domcontentloaded' })
    } catch (error) {
      if (prevTarget) pageTargets.set(activePage, prevTarget)
      throw error
    }

    signal?.throwIfAborted()
    snapshot.clear()
    snapshotRevision += 1
    pageLastUrls.set(activePage, activePage.url())

    if (recordingActive) {
      await ensureRecorderOnPage(activePage)
    }

    return {
      title: await activePage.title(),
      url: activePage.url(),
    }
  }

  async function openTab(url?: string, signal?: AbortSignal): Promise<BrowserTabInfo> {
    ensureOpen()
    signal?.throwIfAborted()

    const nextTarget = await resolveTarget(url?.trim() ? url : '')
    signal?.throwIfAborted()

    const newPage = await activeContext.newPage()
    try {
      await ensurePageRouted(newPage, nextTarget)
      await newPage.goto(nextTarget.url.href, { waitUntil: 'domcontentloaded' })
      signal?.throwIfAborted()
    } catch (error) {
      await newPage.close().catch(() => {})
      throw error
    }

    attachNavigationListener(newPage)
    activePage = newPage
    snapshot.clear()
    snapshotRevision += 1

    if (recordingActive) {
      await ensureRecorderOnPage(newPage)
    }

    await newPage.bringToFront().catch(() => {})
    const pages = activeContext.pages().filter((p) => !p.isClosed())
    const index = Math.max(0, pages.indexOf(newPage))

    return {
      index,
      title: await newPage.title(),
      url: newPage.url(),
      active: true,
    }
  }

  async function listTabs(): Promise<BrowserTabInfo[]> {
    ensureOpen()
    const pages = activeContext.pages().filter((p) => !p.isClosed())
    return Promise.all(
      pages.map(async (p, index) => ({
        index,
        title: await p.title().catch(() => ''),
        url: p.url(),
        active: p === activePage,
      })),
    )
  }

  async function switchTab(index: number): Promise<BrowserTabInfo> {
    ensureOpen()
    const pages = activeContext.pages().filter((p) => !p.isClosed())
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
      throw new Error(`Tab index ${index} is out of range (0..${Math.max(0, pages.length - 1)}).`)
    }

    activePage = pages[index]!
    snapshot.clear()
    snapshotRevision += 1
    await activePage.bringToFront().catch(() => {})

    if (recordingActive) {
      await ensureRecorderOnPage(activePage)
    }

    return {
      index,
      title: await activePage.title(),
      url: activePage.url(),
      active: true,
    }
  }

  async function fillForm(
    fields: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ filled: string[]; skipped: string[] }> {
    ensureOpen()
    const effectiveSignal = signal ?? new AbortController().signal
    effectiveSignal.throwIfAborted()

    const obs = await observe(false, effectiveSignal)
    const textControls = obs.controls.filter(
      (control) => control.role === 'textbox' || control.role === 'searchbox',
    )

    const filled: string[] = []
    const skipped: string[] = []
    const usedControlIds = new Set<string>()

    function findMatch(keyLower: string): Control | undefined {
      const available = textControls.filter((c) => !usedControlIds.has(c.id))
      const pool = available.length > 0 ? available : textControls

      return (
        pool.find((c) => c.label.toLowerCase() === keyLower) ??
        pool.find((c) => c.label.toLowerCase().startsWith(keyLower)) ??
        pool.find(
          (c) => c.label.toLowerCase().includes(keyLower) || keyLower.includes(c.label.toLowerCase()),
        )
      )
    }

    for (const [rawKey, rawValue] of Object.entries(fields)) {
      effectiveSignal.throwIfAborted()
      const trimmedKey = rawKey.trim()
      if (!trimmedKey || SENSITIVE_OBSERVE_RE.test(trimmedKey)) {
        skipped.push(rawKey)
        continue
      }

      const match = findMatch(trimmedKey.toLowerCase())
      if (!match) {
        skipped.push(rawKey)
        continue
      }

      try {
        await act({ kind: 'type', target: match.id, text: String(rawValue) }, effectiveSignal)
        usedControlIds.add(match.id)
        filled.push(rawKey)
      } catch (error) {
        if (effectiveSignal.aborted) throw error
        skipped.push(rawKey)
      }
    }

    return { filled, skipped }
  }

  async function extractPage(signal?: AbortSignal): Promise<PageExtraction> {
    ensureOpen()
    signal?.throwIfAborted()

    const extraction = await activePage.evaluate((summaryLimit) => {
      function cleanText(val: string | null | undefined): string {
        return (val ?? '').replace(/\s+/g, ' ').trim()
      }

      function isVisible(el: Element): boolean {
        if (!(el instanceof HTMLElement)) return false
        if (el.hidden || el.closest('[hidden], [aria-hidden="true"]')) return false
        const style = window.getComputedStyle(el)
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return false
        }
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      }

      const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
        .filter((el) => isVisible(el))
        .map((el) => cleanText((el as HTMLElement).innerText || el.textContent))
        .filter((text) => text.length > 0)

      const links: Array<{ text: string; href: string }> = []
      for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
        if (!isVisible(anchor)) continue
        const rawHref = (anchor.getAttribute('href') || '').trim()
        if (!rawHref || /^javascript:/i.test(rawHref)) continue
        const resolvedHref = (anchor as HTMLAnchorElement).href || rawHref
        if (/^javascript:/i.test(resolvedHref.trim())) continue
        const text =
          cleanText((anchor as HTMLElement).innerText || anchor.textContent) ||
          cleanText(anchor.getAttribute('aria-label')) ||
          rawHref
        links.push({ text, href: resolvedHref })
        if (links.length >= 200) break
      }

      const tables: string[][][] = []
      for (const table of Array.from(document.querySelectorAll('table'))) {
        if (!isVisible(table)) continue
        const rows: string[][] = []
        for (const tr of Array.from(table.querySelectorAll('tr'))) {
          const cells = Array.from(tr.querySelectorAll('th, td')).map((cell) =>
            cleanText((cell as HTMLElement).innerText || cell.textContent),
          )
          if (cells.some((c) => c.length > 0)) {
            rows.push(cells)
          }
        }
        if (rows.length > 0) {
          tables.push(rows)
        }
      }

      // innerText never exposes <input type="password"> values; additionally strip any password value artifacts.
      const rawSummary = (document.body?.innerText || '')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, summaryLimit)

      return {
        title: document.title || '',
        url: window.location.href,
        headings,
        links,
        tables,
        summaryText: rawSummary,
      }
    }, EXTRACT_SUMMARY_LIMIT)

    signal?.throwIfAborted()
    return extraction
  }

  async function screenshot(signal?: AbortSignal): Promise<string> {
    ensureOpen()
    signal?.throwIfAborted()
    const pngBuffer = await activePage.screenshot({ type: 'png' })
    signal?.throwIfAborted()
    return pngBuffer.toString('base64')
  }

  async function startRecording(onEvent?: (event: RecordedEvent) => void): Promise<void> {
    ensureOpen()
    recordedEvents = []
    recordingCallback = onEvent
    recordingActive = true
    recordingPaused = false
    await ensureRecorderOnPage(activePage)
  }

  function clearPendingOnAllPages(): void {
    if (closed) return
    for (const p of activeContext.pages()) {
      if (p.isClosed()) continue
      void p
        .evaluate(() => {
          ;(window as Window & { __neuraClearPending?: () => void }).__neuraClearPending?.()
        })
        .catch(() => {})
    }
  }

  function pauseRecording(): void {
    if (!recordingActive) return
    recordingPaused = true
    clearPendingOnAllPages()
  }

  function resumeRecording(): void {
    if (!recordingActive) return
    recordingPaused = false
  }

  function stopRecording(): RecordedEvent[] {
    recordingActive = false
    recordingPaused = false
    recordingCallback = undefined
    clearPendingOnAllPages()
    return [...recordedEvents]
  }

  function getRecordedEvents(): RecordedEvent[] {
    return [...recordedEvents]
  }

  function getUrl(): string {
    return activePage.url()
  }

  async function getTitle(): Promise<string> {
    ensureOpen()
    return activePage.title()
  }

  async function close(): Promise<void> {
    if (closed) return
    closed = true
    recordingActive = false
    recordingPaused = false
    recordingCallback = undefined
    snapshot.clear()
    for (const p of activeContext.pages()) {
      await p.close().catch(() => {})
    }
    await activeContext.close().catch(() => {})
    await activeBrowser.close().catch(() => {})
  }

  return {
    observe,
    act,
    close,
    getUrl,
    getTitle,
    navigate,
    openTab,
    listTabs,
    switchTab,
    fillForm,
    extractPage,
    screenshot,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    getRecordedEvents,
    get page() {
      return activePage
    },
  }
}
