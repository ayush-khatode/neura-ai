import { expect, it } from 'vitest'
import { isRecipe, validateName, validatePrefix, validateSteps } from './recipe'

const steps = [
  { op: 'load', source: 'active' },
  { op: 'filter', status: 'paid' },
  { op: 'hide', column: 'internal_note' },
  { op: 'group', by: 'channel' },
  { op: 'chart', kind: 'bar' },
  { op: 'preview' },
]

it('accepts partial teaching sequences but requires a complete recording to save', () => {
  for (let count = 0; count < steps.length; count++) {
    const recording = steps.slice(0, count)
    expect(validatePrefix(recording)).toEqual(recording)
    expect(() => validateSteps(recording)).toThrow(/six/)
  }
  expect(validateSteps(steps)).toEqual(steps)
})

it('rejects side effects, hard-coded inputs, arbitrary selectors and gaps', () => {
  expect(() => validatePrefix([{ op: 'load', source: 'a' }])).toThrow(/step 1/)
  expect(() => validatePrefix([{ ...steps[0], selector: 'button' }])).toThrow(/step 1/)
  expect(() => validatePrefix([steps[0], steps[0]])).toThrow(/step 2/)
  expect(() => validateSteps([...steps.slice(0, 5), { op: 'approve' }])).toThrow(/step 6/)
  expect(() => validateSteps([...steps, { op: 'send' }])).toThrow()
  expect(() => validateSteps(Array(6))).toThrow(/step 1/)
})

it('normalizes names and rejects blank, invisible or oversized names', () => {
  expect(validateName('  Daily    sales  ')).toBe('Daily sales')
  expect(validateName('बिक्री')).toBe('बिक्री')
  for (const name of [null, '', '   ', '...', 'x'.repeat(49), 'a\u200bb', 'a\nb']) {
    expect(() => validateName(name)).toThrow()
  }
})

it('rejects malformed recipes from browser storage', () => {
  const valid = { name: 'Sales', steps, version: 1, updatedAt: Date.now() }
  expect(isRecipe(valid)).toBe(true)
  for (const change of [
    { version: 1.1 },
    { updatedAt: -1 },
    { name: '  Sales' },
    { steps: [] },
    { dataset: 'b' },
  ])
    expect(isRecipe({ ...valid, ...change })).toBe(false)
})
