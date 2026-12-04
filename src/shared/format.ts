import { QTY_SCALE, type ColumnType } from './api'

const nf2 = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const nfMoney = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const nfQty = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 3 })

/** 123450 paisa → "Rs 1,234.50" (whole rupees show without decimals: "Rs 1,234"). */
export const formatRs = (paisa: number | null | undefined): string => {
  if (paisa === null || paisa === undefined) return '—'
  const neg = paisa < 0
  const v = Math.abs(paisa) / 100
  const s = Number.isInteger(v) ? nf2.format(v) : nfMoney.format(v)
  return `${neg ? '−' : ''}Rs ${s}`
}

/** Plain number of rupees, e.g. "1,234.5". */
export const rupees = (paisa: number): string => nf2.format(paisa / 100)

/** 1500 → "1.5" (thousandths of a unit). */
export const formatQty = (q: number | null | undefined): string => (q === null || q === undefined ? '—' : nfQty.format(q / QTY_SCALE))

export const formatPct = (f: number): string => `${(f * 100).toFixed(1)}%`

export const formatDay = (d: string): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : d

export const formatDateTime = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) : '—'

export function formatCell(v: string | number | null | undefined, type: ColumnType): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'string' && type !== 'date') return v
  switch (type) {
    case 'money': return formatRs(Number(v))
    case 'qty': return formatQty(Number(v))
    case 'int': return String(v)
    case 'pct': return formatPct(Number(v))
    case 'date': return formatDay(String(v))
    default: return String(v)
  }
}

/** Plain value for CSV (no "Rs", no thousands separators). */
export function csvCell(v: string | number | null | undefined, type: ColumnType): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (type === 'money') return (v / 100).toFixed(2)
  if (type === 'qty') return String(v / QTY_SCALE)
  if (type === 'pct') return (v * 100).toFixed(1)
  return String(v)
}
