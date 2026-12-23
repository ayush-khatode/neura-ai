export const RECIPE_TTL_MS = 24 * 60 * 60 * 1000
export const MAX_NAME_LENGTH = 48

export type Step =
  | { op: 'load'; source: 'active' }
  | { op: 'filter'; status: 'paid' }
  | { op: 'hide'; column: 'internal_note' }
  | { op: 'group'; by: 'region' | 'channel' }
  | { op: 'chart'; kind: 'bar' }
  | { op: 'preview' }

export type Recipe = {
  name: string
  version: number
  steps: Step[]
  updatedAt: number
}

export function validateName(value: unknown): string {
  if (typeof value !== 'string' || /\p{C}/u.test(value)) {
    throw new Error('Use visible characters in your workflow name.')
  }
  const name = value.normalize('NFC').trim().replace(/\s+/gu, ' ')
  if (!/[\p{L}\p{N}]/u.test(name) || name.length > MAX_NAME_LENGTH) {
    throw new Error(`Use a name with a letter or number and up to ${MAX_NAME_LENGTH} characters.`)
  }
  return name
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// This is an allowlist, never a source of actions for the recorder.
const allowed: Step[][] = [
  [{ op: 'load', source: 'active' }],
  [{ op: 'filter', status: 'paid' }],
  [{ op: 'hide', column: 'internal_note' }],
  [
    { op: 'group', by: 'region' },
    { op: 'group', by: 'channel' },
  ],
  [{ op: 'chart', kind: 'bar' }],
  [{ op: 'preview' }],
]

export function validatePrefix(steps: unknown): Step[] {
  if (!Array.isArray(steps) || steps.length > allowed.length) {
    throw new Error('Unexpected workflow length.')
  }
  return Array.from(steps, (input: unknown, index) => {
    const match =
      isRecord(input) &&
      allowed[index]?.find(
        (step) =>
          Object.keys(input).length === Object.keys(step).length &&
          Object.entries(step).every(
            ([key, value]) => Object.hasOwn(input, key) && input[key] === value,
          ),
      )
    if (!match) throw new Error(`Unsupported workflow action at step ${index + 1}.`)
    return { ...match }
  })
}

export function validateSteps(steps: unknown): Step[] {
  const valid = validatePrefix(steps)
  if (valid.length !== allowed.length) throw new Error('Finish all six actions before saving.')
  return valid
}

export function isRecipe(value: unknown): value is Recipe {
  if (!isRecord(value) || Object.keys(value).length !== 4) return false
  const { name, steps, version, updatedAt } = value
  if (
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    typeof updatedAt !== 'number' ||
    !Number.isSafeInteger(updatedAt) ||
    updatedAt < 0
  )
    return false
  try {
    validateSteps(steps)
    return validateName(name) === name
  } catch {
    return false
  }
}
