import type { Observation } from './types'

export function verifyAppWindow(app: string, windows: { title: string }[]): string {
  const name = app.trim().toLowerCase()
  const match = windows.find(w => w.title.split(/\s+[-\u2014]\s+/)[0].trim().toLowerCase() === name)
  if (!name || !match) throw new Error(`No visible window belongs to "${app}".`)
  return `Verified "${match.title}" is visible.`
}

export function verifyObservedText(expected: string, observation: Observation): string {
  const evidence = [
    observation.title,
    observation.text,
    ...observation.controls.map(control => control.label),
  ].join('\n').trim()
  if (!evidence) throw new Error('The selected target provided no observable content.')
  const needle = expected.trim().toLowerCase()
  // A partial numeric match would accept 2000 when Calculator should show 200.
  const numeric = /^-?\d+(?:\.\d+)?$/.test(needle)
  const found = numeric
    ? [observation.title, observation.text].join('\n').match(/-?\d+(?:\.\d+)?/g)?.includes(needle)
    : evidence.toLowerCase().includes(needle)
  if (needle && !found) {
    throw new Error(`Expected "${expected}" in the selected target. Review the result before retrying.`)
  }
  return expected ? `Verified "${expected}" in the selected target.` : `Observed "${observation.title}".`
}
