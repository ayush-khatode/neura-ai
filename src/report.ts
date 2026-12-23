import salesA from './data/sales-a.csv?raw'
import salesB from './data/sales-b.csv?raw'
import { validatePrefix, type Step } from './recipe'

export type Dataset = 'a' | 'b'

export interface SalesRow {
  order_id: string
  region: string
  channel: string
  status: 'paid' | 'pending' | 'refunded'
  amount_inr: number
  internal_note?: string
}

export interface Report {
  rows: SalesRow[]
  paidCount: number
  totalINR: number
  groups: Record<string, number>
  by: 'region' | 'channel' | null
  notesHidden: boolean
  chart: boolean
  preview: boolean
}

const header = 'order_id,region,channel,status,amount_inr,internal_note'

// Deliberately limited to the bundled unquoted CSV format, with whole rupee amounts.
export function parseSalesCsv(csv: string): SalesRow[] {
  const [columns, ...lines] = csv.trimEnd().split(/\r?\n/)
  if (columns !== header || lines.length === 0 || csv.includes('"')) {
    throw new Error('Expected an unquoted sales CSV with the six demo columns and at least one order.')
  }
  const seen = new Set<string>()
  return lines.map((line, index) => {
    const cells = line.split(',')
    const [order_id, region, channel, status, amount = '', internal_note = ''] = cells
    if (
      cells.length !== 6 ||
      !order_id ||
      seen.has(order_id) ||
      !region ||
      !channel ||
      (status !== 'paid' && status !== 'pending' && status !== 'refunded') ||
      !/^\d+$/.test(amount) ||
      !Number.isSafeInteger(Number(amount))
    ) {
      throw new Error(`Invalid sales data on line ${index + 2}.`)
    }
    seen.add(order_id)
    return { order_id, region, channel, status, amount_inr: Number(amount), internal_note }
  })
}

const sources = { a: parseSalesCsv(salesA), b: parseSalesCsv(salesB) }

export function reportFor(dataset: Dataset, steps: readonly Step[]): Report {
  const prefix = validatePrefix(steps)
  const source = sources[dataset]
  const paid = source.filter((row) => row.status === 'paid')
  const totalINR = paid.reduce((sum, row) => sum + row.amount_inr, 0)
  if (!Number.isSafeInteger(totalINR)) throw new Error('The sales total exceeds the supported range.')

  // The source preview includes all orders. Only paid orders contribute to revenue.
  const visible = prefix.some((step) => step.op === 'filter') ? paid : source
  const notesHidden = prefix.some((step) => step.op === 'hide')
  const rows = visible.map((row) => {
    const displayed = { ...row }
    if (notesHidden) delete displayed.internal_note
    return displayed
  })
  const by = prefix.find((step) => step.op === 'group')?.by ?? null
  const sums = new Map<string, number>()
  if (by) {
    for (const row of paid) {
      const key = row[by]
      sums.set(key, (sums.get(key) ?? 0) + row.amount_inr)
    }
  }
  return {
    rows,
    totalINR,
    paidCount: paid.length,
    by,
    groups: Object.fromEntries(sums),
    notesHidden,
    chart: prefix.some((step) => step.op === 'chart'),
    preview: prefix.some((step) => step.op === 'preview'),
  }
}

const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

export function formatINR(amount: number): string {
  return rupees.format(amount)
}

const list = new Intl.ListFormat('en', { type: 'conjunction' })

export function draftCopy(report: Report): string {
  if (!report.preview || !report.by) return ''
  const groups = Object.entries(report.groups).map(([name, amount]) => `${name} (${formatINR(amount)})`)
  return `Paid sales totaled ${formatINR(report.totalINR)} across ${report.paidCount} orders. The breakdown by ${report.by} was ${list.format(groups)}.`
}
