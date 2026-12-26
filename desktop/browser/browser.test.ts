import { afterEach, describe, expect, it } from 'vitest'
import type { RecordedEvent } from '../core/types'
import { openBrowser, type BrowserDriver } from './index'
import { browserUrlAllowed } from './network'

describe('Playwright BrowserDriver & Teach-Mode Recorder', () => {
  let driver: BrowserDriver | undefined
  const signal = new AbortController().signal

  afterEach(async () => {
    if (driver) {
      await driver.close()
      driver = undefined
    }
  })

  it('observes the Switchboard catalog and finds its interactive controls', async () => {
    driver = await openBrowser('', { headless: true })

    expect(driver.getUrl()).toBe('https://catalog.neura.invalid/')
    expect(await driver.getTitle()).toContain('Switchboard')

    const obs = await driver.observe(false, signal)
    const labels = obs.controls.map((c) => c.label)

    expect(labels).toContain('Search keyboards')
    expect(labels).toContain('Maximum price (INR)')
    expect(labels).toContain('Search')
    expect(labels).toContain('Compare top three')

    const searchInput = obs.controls.find((c) => c.label === 'Search keyboards')
    const priceInput = obs.controls.find((c) => c.label === 'Maximum price (INR)')
    const searchBtn = obs.controls.find((c) => c.label === 'Search')

    expect(searchInput?.role).toBe('searchbox')
    expect(priceInput?.role).toBe('textbox')
    expect(searchBtn?.role).toBe('button')
  }, 30_000)

  it('filters keyboards by type and price, then enters comparison mode', async () => {
    driver = await openBrowser('', { headless: true })

    const initial = await driver.observe(false, signal)
    const queryCtrl = initial.controls.find((c) => c.label === 'Search keyboards')!
    const limitCtrl = initial.controls.find((c) => c.label === 'Maximum price (INR)')!
    const searchCtrl = initial.controls.find((c) => c.label === 'Search')!

    const typeQuery = await driver.act({ kind: 'type', target: queryCtrl.id, text: 'mechanical' }, signal)
    expect(typeQuery).toContain('mechanical')

    const typeLimit = await driver.act({ kind: 'type', target: limitCtrl.id, text: '5000' }, signal)
    expect(typeLimit).toContain('5000')

    const clickSearch = await driver.act({ kind: 'click', target: searchCtrl.id }, signal)
    expect(clickSearch).toContain('Search')

    const filtered = await driver.observe(false, signal)
    expect(filtered.text).toContain('3 keyboards found')
    expect(filtered.text).toContain('Pico 61')
    expect(filtered.text).toContain('Arc 75')
    expect(filtered.text).toContain('Dune 87')
    expect(filtered.text).not.toContain('Fern 98')
    expect(filtered.text).not.toContain('Lilt 68')

    const compareCtrl = filtered.controls.find((c) => c.label === 'Compare top three')!
    await driver.act({ kind: 'click', target: compareCtrl.id }, signal)

    const compared = await driver.observe(false, signal)
    expect(compared.text).toContain('Comparing three keyboards')
    expect(compared.controls.some((c) => c.label === 'Show results')).toBe(true)
  }, 30_000)

  it('captures a real PNG screenshot when observe(true) is called', async () => {
    driver = await openBrowser('', { headless: true })

    const obs = await driver.observe(true, signal)
    expect(obs.image).toBeDefined()
    expect(obs.image!.length).toBeGreaterThan(500)

    const bytes = Buffer.from(obs.image!, 'base64')
    // Verify PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
    expect(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
  }, 30_000)

  it('highlights a control and scrolls the page', async () => {
    driver = await openBrowser('', { headless: true })
    const obs = await driver.observe(false, signal)
    const searchBtn = obs.controls.find((c) => c.label === 'Search')!

    const highlightRes = await driver.act({ kind: 'highlight', target: searchBtn.id }, signal)
    expect(highlightRes).toContain('Search')

    const isHighlighted = await driver.page!.evaluate(
      (sel) => document.querySelector(sel)?.getAttribute('data-neura-highlighted'),
      searchBtn.selector!,
    )
    expect(isHighlighted).toBe('true')

    // Ensure the page is tall enough to scroll and verify scrolling works
    await driver.page!.evaluate(() => {
      const spacer = document.createElement('div')
      spacer.style.height = '2000px'
      document.body.appendChild(spacer)
    })

    const downRes = await driver.act({ kind: 'scroll', direction: 'down' }, signal)
    expect(downRes).toContain('Scrolled down')
    const scrollAfterDown = await driver.page!.evaluate(() => window.scrollY)
    expect(scrollAfterDown).toBeGreaterThan(0)

    const upRes = await driver.act({ kind: 'scroll', direction: 'up' }, signal)
    expect(upRes).toContain('Scrolled up')
    const scrollAfterUp = await driver.page!.evaluate(() => window.scrollY)
    expect(scrollAfterUp).toBe(0)

    // Stale target check
    await expect(driver.act({ kind: 'click', target: 'b999' }, signal)).rejects.toThrow(
      'Stale target. Observe again.',
    )
  }, 30_000)

  it('records live Teach-Mode type and click events and skips paused interactions', async () => {
    driver = await openBrowser('', { headless: true })
    const streamed: RecordedEvent[] = []

    await driver.startRecording((evt) => streamed.push(evt))

    const page = driver.page!
    await page.locator('#query').fill('mechanical')
    await page.locator('#limit').fill('5000')
    await page.locator('#finder button').click()

    // Pause recording and perform an interaction that must be skipped
    driver.pauseRecording()
    await page.locator('#compare').click()

    // Resume recording and click back to results
    driver.resumeRecording()
    await page.locator('#compare').click()

    const events = driver.stopRecording()
    expect(events.length).toBe(streamed.length)
    expect(driver.getRecordedEvents().length).toBe(events.length)

    const typeEvents = events.filter((e) => e.kind === 'type')
    const clickEvents = events.filter((e) => e.kind === 'click')

    expect(typeEvents.length).toBe(2)
    expect(typeEvents[0]).toMatchObject({
      surface: 'browser',
      kind: 'type',
      targetLabel: 'Search keyboards',
      selector: '#query',
      role: 'searchbox',
      value: 'mechanical',
    })
    expect(typeEvents[1]).toMatchObject({
      surface: 'browser',
      kind: 'type',
      targetLabel: 'Maximum price (INR)',
      selector: '#limit',
      role: 'textbox',
      value: '5000',
    })

    // First click is Search, paused click ("Compare top three") was skipped, resumed click ("Show results") captured
    expect(clickEvents.map((e) => e.targetLabel)).toEqual(['Search', 'Show results'])
    expect(clickEvents[0]?.selector).toBeTruthy()
    expect(clickEvents[1]?.selector).toBe('#compare')
  }, 30_000)

  it('guards against sensitive and password fields in observe, act, and Teach-Mode recording', async () => {
    driver = await openBrowser('', { headless: true })
    const page = driver.page!

    // Inject a password field and a sensitive OTP field into the page
    await page.evaluate(() => {
      const form = document.getElementById('finder')!
      const pwdLabel = document.createElement('label')
      pwdLabel.textContent = 'Account password'
      const pwd = document.createElement('input')
      pwd.type = 'password'
      pwd.id = 'secret-pwd'
      pwdLabel.appendChild(pwd)
      form.appendChild(pwdLabel)

      const otpLabel = document.createElement('label')
      otpLabel.textContent = 'One-time OTP code'
      const otp = document.createElement('input')
      otp.type = 'text'
      otp.id = 'otp-field'
      otpLabel.appendChild(otp)
      form.appendChild(otpLabel)
    })

    // Observe must exclude both sensitive fields
    const obs = await driver.observe(false, signal)
    const labels = obs.controls.map((c) => c.label)
    expect(labels).not.toContain('Account password')
    expect(labels).not.toContain('One-time OTP code')

    // Teach-Mode recording must never record password or sensitive inputs
    await driver.startRecording()
    await page.locator('#secret-pwd').fill('SuperSecret123!')
    await page.locator('#otp-field').fill('482910')
    const recorded = driver.stopRecording()
    expect(recorded).toHaveLength(0)

    // Even if a previously observed input is mutated into a password field, act('type') must refuse
    const queryCtrl = obs.controls.find((c) => c.label === 'Search keyboards')!
    await page.evaluate(() => {
      const el = document.getElementById('query') as HTMLInputElement
      el.type = 'password'
    })
    await expect(
      driver.act({ kind: 'type', target: queryCtrl.id, text: 'secret-value' }, signal),
    ).rejects.toThrow(/sensitive|password/i)
  }, 30_000)

  it('enforces SSRF and sensitive-URL protections via browserUrlAllowed', async () => {
    expect(await browserUrlAllowed('http://127.0.0.1')).toBe(false)
    expect(await browserUrlAllowed('https://example.com/login')).toBe(false)
    expect(await browserUrlAllowed('')).toBe(true)
  })

  it('extracts structured headings, product table, safe links, and cleaned summaryText via extractPage()', async () => {
    driver = await openBrowser('', { headless: true })

    // Inject a safe link, a javascript: link, and a password input with a value to verify safety rules
    await driver.page!.evaluate(() => {
      const main = document.querySelector('main')!
      const safeLink = document.createElement('a')
      safeLink.href = 'https://catalog.neura.invalid/guide'
      safeLink.textContent = 'Buying guide'
      main.appendChild(safeLink)

      const jsLink = document.createElement('a')
      jsLink.href = 'javascript:alert(1)'
      jsLink.textContent = 'Dangerous JS Link'
      main.appendChild(jsLink)

      const pwd = document.createElement('input')
      pwd.type = 'password'
      pwd.value = 'TopSecretPassword999!'
      main.appendChild(pwd)
    })

    const extracted = await driver.extractPage(signal)
    expect(extracted.title).toContain('Switchboard')
    expect(extracted.url).toBe('https://catalog.neura.invalid/')
    expect(extracted.headings).toContain('Find a keyboard')
    expect(extracted.headings.some((h) => h.includes('6 keyboards found'))).toBe(true)

    expect(extracted.tables.length).toBeGreaterThanOrEqual(1)
    const productTable = extracted.tables[0]!
    expect(productTable[0]).toEqual(['Model', 'Price', 'Type', 'Layout', 'Connection'])
    expect(productTable.some((row) => row[0] === 'Pico 61' && row[2] === 'Mechanical')).toBe(true)

    expect(extracted.links.some((l) => l.text === 'Buying guide' && l.href.includes('/guide'))).toBe(true)
    expect(extracted.links.some((l) => l.href.toLowerCase().startsWith('javascript:'))).toBe(false)

    expect(extracted.summaryText.length).toBeGreaterThan(20)
    expect(extracted.summaryText.length).toBeLessThanOrEqual(4000)
    expect(extracted.summaryText).not.toContain('TopSecretPassword999!')
  }, 30_000)

  it('fills non-sensitive form fields case-insensitively and blocks sensitive fields via fillForm()', async () => {
    driver = await openBrowser('', { headless: true })

    // Inject a password field to ensure fillForm skips/blocks it
    await driver.page!.evaluate(() => {
      const form = document.getElementById('finder')!
      const label = document.createElement('label')
      label.textContent = 'Account password'
      const pwd = document.createElement('input')
      pwd.type = 'password'
      pwd.id = 'form-pwd'
      label.appendChild(pwd)
      form.appendChild(label)
    })

    const result = await driver.fillForm(
      {
        'search keyboards': 'mechanical',
        'Maximum price': '5000',
        'Account password': 'should-not-be-typed',
        'Unknown field': 'ignored',
      },
      signal,
    )

    expect(result.filled).toEqual(['search keyboards', 'Maximum price'])
    expect(result.skipped).toEqual(['Account password', 'Unknown field'])

    const values = await driver.page!.evaluate(() => ({
      query: (document.getElementById('query') as HTMLInputElement).value,
      limit: (document.getElementById('limit') as HTMLInputElement).value,
      pwd: (document.getElementById('form-pwd') as HTMLInputElement).value,
    }))

    expect(values.query).toBe('mechanical')
    expect(values.limit).toBe('5000')
    expect(values.pwd).toBe('')
  }, 30_000)

  it('manages multiple tabs via openTab, listTabs, switchTab and invalidates stale snapshots', async () => {
    driver = await openBrowser('', { headless: true })

    // Observe tab 0 and mutate its input so we can distinguish tab 0 from tab 1
    const tab0Obs = await driver.observe(false, signal)
    const tab0Search = tab0Obs.controls.find((c) => c.label === 'Search keyboards')!
    await driver.act({ kind: 'type', target: tab0Search.id, text: 'tab-zero' }, signal)

    // Open a second tab (empty URL defaults to Switchboard catalog)
    const tab1 = await driver.openTab('', signal)
    expect(tab1.index).toBe(1)
    expect(tab1.active).toBe(true)
    expect(tab1.url).toBe('https://catalog.neura.invalid/')
    expect(tab1.title).toContain('Switchboard')

    // Previous tab's control ID must be invalidated after opening/switching tab
    await expect(driver.act({ kind: 'click', target: tab0Search.id }, signal)).rejects.toThrow(
      'Stale target. Observe again.',
    )

    const tabsAfterOpen = await driver.listTabs()
    expect(tabsAfterOpen).toHaveLength(2)
    expect(tabsAfterOpen[0]).toMatchObject({ index: 0, active: false })
    expect(tabsAfterOpen[1]).toMatchObject({ index: 1, active: true })

    // Switch back to tab 0 and verify its DOM state persisted while snapshot was invalidated
    const switched = await driver.switchTab(0)
    expect(switched.index).toBe(0)
    expect(switched.active).toBe(true)

    const tabsAfterSwitch = await driver.listTabs()
    expect(tabsAfterSwitch[0]?.active).toBe(true)
    expect(tabsAfterSwitch[1]?.active).toBe(false)

    const tab0QueryVal = await driver.page!.evaluate(
      () => (document.getElementById('query') as HTMLInputElement).value,
    )
    expect(tab0QueryVal).toBe('tab-zero')

    // Verify screenshot() returns valid base64 PNG
    const shot = await driver.screenshot(signal)
    const bytes = Buffer.from(shot, 'base64')
    expect(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
  }, 30_000)

  it('rejects SSRF and credential URLs in navigate() while allowing safe catalog navigation', async () => {
    driver = await openBrowser('', { headless: true })

    await expect(driver.navigate('http://127.0.0.1', signal)).rejects.toThrow(
      /public HTTPS page|Only public internet destinations/i,
    )
    await expect(driver.navigate('https://user:pass@example.com', signal)).rejects.toThrow(
      /public HTTPS page/i,
    )
    await expect(driver.openTab('http://127.0.0.1', signal)).rejects.toThrow(
      /public HTTPS page|Only public internet destinations/i,
    )

    // Safe empty navigation reloads the local Switchboard catalog cleanly
    const nav = await driver.navigate('', signal)
    expect(nav.url).toBe('https://catalog.neura.invalid/')
    expect(nav.title).toContain('Switchboard')
  }, 30_000)
})
