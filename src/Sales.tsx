import {
  ArrowRight,
  ChartNoAxesColumn,
  Check,
  FileSpreadsheet,
  Rows3,
  RotateCcw,
  Mail,
  ShoppingBag,
  Wallet,
} from 'lucide-react'
import { type Dataset, draftCopy, formatINR, reportFor } from './report'
import type { Step } from './recipe'
import { actions, icons } from './workflow'

function Trend({ values }: { values: number[] }) {
  const points = values.reduce<number[]>((s, n) => [...s, s[s.length - 1] + n], [0])
  const path = points
    .map((v, i) => (i ? 'L' : 'M') + (i * 120) / values.length + ',' + (48 - (v * 42) / points.at(-1)!))
    .join(' ')
  return (
    <svg
      className="trend"
      viewBox="0 0 128 56"
      role="img"
      aria-label="Cumulative paid revenue in order sequence"
    >
      <defs>
        <linearGradient id="fade" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#7357f6" stopOpacity=".25" />
          <stop offset="1" stopColor="#7357f6" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path fill="url(#fade)" d={path + 'L120,56 H0 Z'} />
      <path
        d={path}
        fill="none"
        stroke="#7256ec"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx="120" cy="6" r="4" fill="#7256ec" stroke="white" strokeWidth="1.4" />
    </svg>
  )
}
type Props = {
  dataset: Dataset
  steps: Step[]
  perform: (step: Step) => void
  restart: () => void
  locked: boolean
}
export function Sales({ dataset, steps, perform, restart, locked }: Props) {
  const original = reportFor(dataset, [])
  const report = reportFor(dataset, steps)
  const { rows, by, groups } = report
  const index = steps.length
  const Icon = icons[index]
  const max = Math.max(...Object.values(groups))
  return (
    <section className="sales" aria-label="Sales report">
      <div className="stats">
        <article className="panel metric">
          <div>
            <span>
              <Wallet />
              Paid revenue
            </span>
            <strong>{formatINR(report.totalINR)}</strong>
          </div>
          <Trend values={original.rows.filter((r) => r.status === 'paid').map((r) => r.amount_inr)} />
        </article>
        <article className="panel metric">
          <div>
            <span>
              <ShoppingBag />
              Paid orders
            </span>
            <strong>
              {report.paidCount} <small>of {original.rows.length}</small>
            </strong>
          </div>
          <div
            className="ring"
            style={{
              background:
                'conic-gradient(#1eb38c ' +
                (report.paidCount / original.rows.length) * 100 +
                '%, #e2f4ee 0)',
            }}
          >
            <b>{Math.round((report.paidCount / original.rows.length) * 100)}%</b>
          </div>
        </article>
      </div>
      <article className="panel orders">
        <div className="table-head">
          <span className="file">
            <FileSpreadsheet />
            sales-{dataset}.csv
          </span>
          <span className="chip">{rows.length} orders</span>
          {index > 0 && !locked && (
            <button className="quiet small restart" onClick={restart}>
              <RotateCcw />
              Restart
            </button>
          )}
          <div className="actions" aria-live="polite">
            {Icon ? (
              <>
                <span>
                  <Icon />
                  {index === 0
                    ? 'Source preview'
                    : index === 3
                      ? 'Group sales by'
                      : 'Step ' + (index + 1) + ' of 6'}
                </span>
                <div>
                  {actions[index].map((action) => (
                    <button
                      key={action.label}
                      onClick={() => perform(action.step)}
                      disabled={locked}
                      className="tint"
                    >
                      {action.label}
                      <ArrowRight />
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <span className="complete">
                <Check />
                Report prepared
              </span>
            )}
          </div>
        </div>
        {by && (
          <div className="breakdown">
            <h3>
              <ChartNoAxesColumn />
              Sales by {by}
            </h3>
            {Object.entries(groups).map(([key, value]) => (
              <div className="bar" key={key}>
                <span>{key}</span>
                {report.chart ? (
                  <div>
                    <i style={{ width: (value / max) * 100 + '%' }} />
                  </div>
                ) : (
                  <div />
                )}
                <b>{formatINR(value)}</b>
              </div>
            ))}
          </div>
        )}
        {report.preview && (
          <div className="draft">
            <h3>
              <Mail />
              Daily sales report
            </h3>
            <p>{draftCopy(report)}</p>
            <small>Draft preview only. No email will be sent.</small>
          </div>
        )}
        <div className="scroll" tabIndex={0} aria-label="Orders" role="region">
          <table data-testid="orders">
            <thead>
              <tr>
                <th>Order ID</th>
                <th>Region</th>
                <th>Channel</th>
                <th>Status</th>
                {!report.notesHidden && <th>Internal note</th>}
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.order_id}>
                  <td>#{r.order_id}</td>
                  <td>{r.region}</td>
                  <td>{r.channel}</td>
                  <td>
                    <span className={'status ' + r.status}>{r.status}</span>
                  </td>
                  {!report.notesHidden && <td className="note">{r.internal_note}</td>}
                  <td>{formatINR(r.amount_inr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
      <small className="legend">
        <Rows3 />
        Sample data · Amounts in INR
      </small>
    </section>
  )
}
