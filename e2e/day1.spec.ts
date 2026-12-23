import { expect, test, type Page } from '@playwright/test'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

const examples = {
  region: {
    sourceRows: 6,
    paidRows: 4,
    note: 'sample-01',
    draft:
      'Paid sales totaled ₹30,000 across 4 orders. The breakdown by region was North (₹15,000), South (₹7,000), and West (₹8,000).',
  },
  channel: {
    sourceRows: 7,
    paidRows: 5,
    note: 'sample-07',
    draft:
      'Paid sales totaled ₹36,000 across 5 orders. The breakdown by channel was Web (₹21,000) and Store (₹15,000).',
  },
}

async function demonstrate(page: Page, by: keyof typeof examples, name: string) {
  const example = examples[by]
  const orders = page.getByTestId('orders')
  const rows = orders.locator('tbody tr')

  await button(page, 'Start teaching').click()
  await button(page, 'Open report').click()
  await expect(rows).toHaveCount(example.sourceRows)
  await button(page, 'Paid only').click()
  await expect(rows).toHaveCount(example.paidRows)
  await expect(orders).not.toContainText(/pending|refunded/i)
  await expect(orders).toContainText(example.note)
  await button(page, 'Hide notes').click()
  await expect(orders).not.toContainText(/sample-\d+/)
  await button(page, `By ${by}`).click()
  await button(page, 'Create chart').click()
  await button(page, 'Preview draft').click()
  await expect(page.getByText(example.draft, { exact: true })).toBeVisible()
  await button(page, 'Finish teaching').click()
  await page.getByRole('textbox', { name: 'Workflow name' }).fill(name)
  await button(page, 'Save workflow').click()
}

async function expectSaved(page: Page, name: string, by: keyof typeof examples, version: number) {
  await expect(page.getByText(name, { exact: true })).toBeVisible()
  await expect(page.getByText(`Group by ${by}`, { exact: true })).toBeVisible()
  await expect(page.getByText(`Version ${version}`)).toBeVisible()
}

test('teaches a regional report, then confirms and restores its replacement', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByText('₹30,000', { exact: true })).toBeVisible()
  await button(page, 'Dataset B').click()
  await expect(page.getByText('₹36,000', { exact: true })).toBeVisible()
  await button(page, 'Dataset A').click()

  const first = 'Regional sales summary'
  const replacement = 'Channel sales summary'
  await demonstrate(page, 'region', first)
  await expectSaved(page, first, 'region', 1)
  await page.reload()
  await expectSaved(page, first, 'region', 1)

  await button(page, 'Dataset B').click()
  await demonstrate(page, 'channel', replacement)
  await button(page, 'Replace workflow').click()
  await expectSaved(page, replacement, 'channel', 2)
  await page.reload()
  await expectSaved(page, replacement, 'channel', 2)
  await expect(page.getByText(first, { exact: true })).toHaveCount(0)
})

test('a new browser context cannot see a saved workflow', async ({ browser, page }) => {
  await page.goto('./')
  const name = 'Private regional report'
  await demonstrate(page, 'region', name)
  await expectSaved(page, name, 'region', 1)

  const other = await browser.newContext()
  try {
    const guest = await other.newPage()
    await guest.goto(page.url())
    await expect(button(guest, 'Start teaching')).toBeEnabled()
    await button(guest, 'Saved workflow').click()
    await expect(guest.getByText('No saved workflow')).toBeVisible()
    await expect(guest.getByText(name, { exact: true })).toHaveCount(0)
  } finally {
    await other.close()
  }
})

test('cancel, restart, save and reset work at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('./')
  await button(page, 'Start teaching').click()
  await expect(button(page, 'Dataset B')).toBeDisabled()
  await button(page, 'Open report').click()
  await expect(button(page, 'Finish teaching')).toBeDisabled()
  await button(page, 'Cancel teaching').click()
  await button(page, 'Discard recording').click()
  await expect(button(page, 'Dataset B')).toBeEnabled()
  await demonstrate(page, 'region', 'Mobile sales')
  await expectSaved(page, 'Mobile sales', 'region', 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await button(page, 'Saved workflow').click()
  await button(page, 'Reset demo').click()
  await button(page, 'Confirm reset').click()
  await expect(page.getByText('Demo reset')).toBeVisible()
  await page.reload()
  await button(page, 'Saved workflow').click()
  await expect(page.getByText('No saved workflow')).toBeVisible()
})

test('denied microphone leaves report controls available', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        throw new DOMException('Denied', 'NotAllowedError')
      },
    })
  })
  await page.goto('./')
  await button(page, 'Voice test').click()
  await button(page, 'Record voice test').click()
  await expect(page.getByRole('alert')).toContainText('permission was denied')
  await page.keyboard.press('Escape')
  await button(page, 'Open report').click()
  await expect(button(page, 'Paid only')).toBeEnabled()
})
