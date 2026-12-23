import { describe, expect, it } from 'vitest'
import type { Step } from './recipe'
import { draftCopy, formatINR, parseSalesCsv, reportFor } from './report'

function steps(by: 'region' | 'channel'): Step[] {
  return [
    { op: 'load', source: 'active' },
    { op: 'filter', status: 'paid' },
    { op: 'hide', column: 'internal_note' },
    { op: 'group', by },
    { op: 'chart', kind: 'bar' },
    { op: 'preview' },
  ]
}

describe('active sales report', () => {
  it('changes only the requested output at each demonstration step', () => {
    const actions = steps('region')
    const at = (length: number) => reportFor('a', actions.slice(0, length))
    const source = at(0)
    expect(source.rows).toHaveLength(6)
    expect(source).toMatchObject({
      paidCount: 4,
      totalINR: 30000,
      notesHidden: false,
      by: null,
      groups: {},
      chart: false,
      preview: false,
    })
    expect(at(1)).toEqual(source)
    expect(at(2).rows).toEqual(source.rows.filter((row) => row.status === 'paid'))
    expect(at(2).rows[0]?.internal_note).toBe('sample-01')
    expect(at(3).notesHidden).toBe(true)
    expect(at(3).rows.every((row) => !('internal_note' in row))).toBe(true)
    expect(at(3).groups).toEqual({})
    expect(at(4)).toMatchObject({ by: 'region', chart: false })
    expect(at(5)).toEqual({ ...at(4), chart: true })
    expect(draftCopy(at(5))).toBe('')
    expect(at(6)).toEqual({ ...at(5), preview: true })
    expect(at(0)).toEqual(source)
  })

  it.each([
    {
      dataset: 'a',
      count: 4,
      total: 30000,
      region: { North: 15000, South: 7000, West: 8000 },
      channel: { Web: 20000, Store: 10000 },
    },
    {
      dataset: 'b',
      count: 5,
      total: 36000,
      region: { North: 8000, South: 20000, West: 8000 },
      channel: { Web: 21000, Store: 15000 },
    },
  ] as const)('derives both breakdowns from the paid rows of $dataset', (expected) => {
    for (const by of ['region', 'channel'] as const) {
      const report = reportFor(expected.dataset, steps(by))
      expect(report.paidCount).toBe(expected.count)
      expect(report.totalINR).toBe(expected.total)
      expect(report.groups).toEqual(expected[by])
      const copy = draftCopy(report)
      expect(copy).toContain(formatINR(expected.total))
      expect(copy).toContain(`${expected.count} orders`)
      expect(copy).not.toMatch(/internal_note|sample-/)
      for (const [key, amount] of Object.entries(expected[by])) {
        expect(copy).toContain(`${key} (${formatINR(amount)})`)
      }
    }
  })

  it('does not let changes to a rendered row leak into the next run', () => {
    const view = reportFor('a', [])
    view.rows[0]!.amount_inr = 0
    expect(reportFor('a', steps('region')).totalINR).toBe(30000)
    expect(formatINR(30000)).toBe('₹30,000')
  })

  it('rejects a skipped operation rather than preparing a draft', () => {
    expect(() => reportFor('b', [{ op: 'preview' }])).toThrow(/step 1/)
  })
})

describe('bundled CSV validation', () => {
  const header = 'order_id,region,channel,status,amount_inr,internal_note'
  it.each(['', '-5', '2.5', '1e3', '9007199254740992'])('rejects invalid amount "%s"', (amount) => {
    expect(() => parseSalesCsv(`${header}\nA01,North,Web,paid,${amount},note`)).toThrow(/line 2/)
  })

  it('rejects duplicate orders even with CRLF line endings', () => {
    const row = 'A01,North,Web,paid,12000,note'
    expect(() => parseSalesCsv([header, row, row].join('\r\n'))).toThrow(/line 3/)
  })
})
