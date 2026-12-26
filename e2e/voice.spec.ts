import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'

// This opt-in smoke test sends a synthetic clip to the live speech service.
const clip = process.env.SYNTHETIC_VOICE_WAV
if (clip) {
  test.use({
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--use-file-for-fake-audio-capture=' + resolve(clip),
      ],
    },
  })
  test('transcribes a synthetic microphone recording without starting a workflow', async ({ page }) => {
    await page.goto('./')
    await page.getByRole('button', { name: 'Voice test' }).click()
    await page.getByRole('button', { name: 'Record voice test' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Stop and transcribe' })).toBeVisible()
    await expect(dialog.locator('.result')).toContainText(/run daily sales/i, { timeout: 24000 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Start teaching' })).toBeEnabled()
  })
}
