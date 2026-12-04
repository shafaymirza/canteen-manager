import { useEffect, useState } from 'react'
import type { Item } from '@shared/api'
import { parseQty, parseRs, qtyText, rsText } from '../lib/numbers'
import { Input, Select } from './ui'

/** Item dropdown grouped by category. */
export function ItemSelect({ items, value, onChange, className, placeholder = 'Choose item…' }: {
  items: Item[]; value: number | null; onChange: (id: number | null) => void; className?: string; placeholder?: string
}) {
  const groups = new Map<string, Item[]>()
  for (const it of items) {
    const g = it.categoryName ?? 'No category'
    groups.set(g, [...(groups.get(g) ?? []), it])
  }
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} className={className}>
      <option value="">{placeholder}</option>
      {[...groups.entries()].map(([g, list]) => (
        <optgroup key={g} label={g}>
          {list.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.unitShort})</option>)}
        </optgroup>
      ))}
    </Select>
  )
}

/** Rupee amount input. Calls onChange with paisa, or null while the text is not a valid amount. */
export function MoneyInput({ value, onChange, className, allowNegative, placeholder, autoFocus }: {
  value: number | null; onChange: (paisa: number | null) => void; className?: string; allowNegative?: boolean; placeholder?: string; autoFocus?: boolean
}) {
  const [text, setText] = useState(value === null ? '' : rsText(value))
  useEffect(() => {
    if (value === null) return
    if (parseRs(text, { allowNegative }) !== value) setText(rsText(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <Input value={text} inputMode="decimal" placeholder={placeholder ?? '0'} className={className} autoFocus={autoFocus}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value.trim() === '' ? null : parseRs(e.target.value, { allowNegative })) }} />
  )
}

/** Quantity input (thousandths). */
export function QtyInput({ value, onChange, className, allowNegative, allowDecimal = true, placeholder, autoFocus }: {
  value: number | null; onChange: (q: number | null) => void; className?: string; allowNegative?: boolean; allowDecimal?: boolean; placeholder?: string; autoFocus?: boolean
}) {
  const [text, setText] = useState(value === null ? '' : qtyText(value))
  useEffect(() => {
    if (value === null) return
    if (parseQty(text, { allowNegative, allowDecimal }) !== value) setText(qtyText(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <Input value={text} inputMode="decimal" placeholder={placeholder ?? '0'} className={className} autoFocus={autoFocus}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value.trim() === '' ? null : parseQty(e.target.value, { allowNegative, allowDecimal })) }} />
  )
}
