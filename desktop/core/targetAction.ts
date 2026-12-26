import type { Driver } from './types'

type Intent = { kind: 'type'; text: string } | { kind: 'click' | 'doubleClick' }

/** Resolve a planned control in the latest selected-window/DOM revision. */
export async function actOnControl(driver: Driver, hint: string, intent: Intent, signal: AbortSignal) {
  signal.throwIfAborted()
  const { controls } = await driver.observe(false, signal)
  signal.throwIfAborted()
  const normalized = hint.trim().toLowerCase()
  const candidates = controls.filter(c =>
    intent.kind !== 'type' || /^(textbox|searchbox|textfield|textarea|combobox)$/i.test(c.role),
  )
  const matches = normalized
    ? candidates.filter(c => c.id === hint || c.label.trim().toLowerCase() === normalized)
    : intent.kind === 'type' ? candidates : []
  if (matches.length !== 1) {
    throw new Error('Select a single matching control on the connected target before continuing.')
  }
  return driver.act({ ...intent, target: matches[0].id }, signal)
}
