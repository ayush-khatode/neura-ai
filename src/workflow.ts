import type { Step } from './recipe'
import { FileSpreadsheet, ListFilter, Columns3, Group, ChartColumn, Mail } from 'lucide-react'

type Action = { step: Step; label: string }
export const actions: Action[][] = [
  [{ step: { op: 'load', source: 'active' }, label: 'Open report' }],
  [{ step: { op: 'filter', status: 'paid' }, label: 'Paid only' }],
  [{ step: { op: 'hide', column: 'internal_note' }, label: 'Hide notes' }],
  [
    { step: { op: 'group', by: 'region' }, label: 'By region' },
    { step: { op: 'group', by: 'channel' }, label: 'By channel' },
  ],
  [{ step: { op: 'chart', kind: 'bar' }, label: 'Create chart' }],
  [{ step: { op: 'preview' }, label: 'Preview draft' }],
]
export const icons = [FileSpreadsheet, ListFilter, Columns3, Group, ChartColumn, Mail]
export const labels = [
  'Open active report',
  'Filter paid orders',
  'Hide internal notes',
  'Group sales',
  'Create bar chart',
  'Preview draft',
]
export function stepName(step: Step | undefined, i: number) {
  return step?.op === 'group' ? 'Group by ' + step.by : labels[i]
}

const key = 'neura.sales.session.v1'
export function sessionToken() {
  const value = localStorage.getItem(key)
  if (value && /^[a-f0-9]{64}$/.test(value)) return value
  return rotateToken()
}
export function rotateToken() {
  const value = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
  localStorage.setItem(key, value)
  return value
}
