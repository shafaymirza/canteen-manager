import { QTY_SCALE } from '@shared/api'
import { localDate } from '@shared/dates'

export { formatRs, formatQty, formatPct, formatDay, formatDateTime, formatCell, rupees } from '@shared/format'

/** Rupees typed by the user → paisa, or null if not a valid amount. Empty = 0 when `emptyIsZero`. */
export function parseRs(text: string, opts: { allowNegative?: boolean; emptyIsZero?: boolean } = {}): number | null {
  const t = text.replace(/,/g, '').trim()
  if (t === '' && opts.emptyIsZero) return 0
  const re = opts.allowNegative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/
  if (!re.test(t)) return null
  return Math.round(Number(t) * 100)
}

/** Paisa → text for an input box ("" for 0 when `blankZero`). */
export const rsText = (paisa: number, blankZero = false): string =>
  blankZero && paisa === 0 ? '' : String(Math.round(paisa) / 100)

/** Quantity typed by the user → thousandths, or null if invalid. */
export function parseQty(text: string, opts: { allowNegative?: boolean; allowDecimal?: boolean } = {}): number | null {
  const t = text.replace(/,/g, '').trim()
  const dec = opts.allowDecimal === false ? '' : '(\\.\\d{1,3})?'
  const re = new RegExp(`^${opts.allowNegative ? '-?' : ''}\\d+${dec}$`)
  if (!re.test(t)) return null
  return Math.round(Number(t) * QTY_SCALE)
}

export const qtyText = (q: number): string => String(q / QTY_SCALE)

export function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return localDate(d)
}

export const today = (): string => localDate()
