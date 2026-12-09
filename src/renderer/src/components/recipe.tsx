import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { Item } from '@shared/api'
import { formatRs } from '../lib/numbers'
import { Button, Input, Select } from './ui'
import { ItemSelect, QtyInput } from './pickers'

export interface RecipeRow { key: number; itemId: number | null; qty: number | null }
let nextKey = 1
export const recipeRow = (itemId: number | null = null, qty: number | null = null): RecipeRow => ({ key: nextKey++, itemId, qty })

/** Kitchens measure in grams and millilitres. Amounts are kept in thousandths, so 1 kg = 1000 is already grams. */
export const smallUnit = (unitShort: string | undefined): string | null => {
  const u = (unitShort ?? '').toLowerCase()
  return u === 'kg' ? 'grams' : u === 'l' || u === 'ltr' ? 'ml' : null
}

function Amount({ item, value, onChange }: { item: Item | undefined; value: number | null; onChange: (q: number | null) => void }) {
  const small = smallUnit(item?.unitShort)
  const [text, setText] = useState(value === null ? '' : String(value))
  if (!small) return <QtyInput value={value} onChange={onChange} className="w-24" placeholder="How much" />
  return (
    <Input value={text} inputMode="numeric" placeholder="How much" className="w-24" aria-label="How much"
      onChange={(e) => { setText(e.target.value); const n = Number(e.target.value.trim()); onChange(e.target.value.trim() && Number.isInteger(n) && n > 0 ? n : null) }} />
  )
}

/** The ingredient lines of a recipe. */
export function RecipeEditor({ rows, onChange, items, copyFrom, onNew, onSetPrice }: {
  rows: RecipeRow[]; onChange: (rows: RecipeRow[]) => void; items: Item[]; copyFrom: Item[]
  onNew: () => void; onSetPrice: (item: Item) => void
}) {
  const set = (i: number, patch: Partial<RecipeRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  return (
    <div className="space-y-2">
      {!rows.length && (
        <div className="rounded-md border border-dashed border-stone-300 px-4 py-5 text-center text-sm text-stone-600">
          What goes into it? Add each ingredient and how much is used.
        </div>
      )}
      {rows.length > 0 && <div className="flex gap-2 text-xs text-stone-500"><span className="flex-1">Ingredient</span><span className="w-40">How much</span><span className="w-24 text-right">Costs</span><span className="w-5" /></div>}
      {rows.map((r, i) => {
        const it = items.find((x) => x.id === r.itemId)
        const taken = new Set(rows.filter((_, k) => k !== i).map((x) => x.itemId))
        const incomplete = it && it.missingCosts.length > 0
        return (
          <div key={r.key} className="flex items-center gap-2">
            <ItemSelect items={items.filter((x) => !taken.has(x.id))} value={r.itemId} onChange={(id) => set(i, { itemId: id, qty: null })} className="min-w-0 flex-1 w-full" placeholder="Choose ingredient…" />
            <div className="flex w-40 items-center gap-1.5"><Amount key={`${r.key}-${r.itemId}`} item={it} value={r.qty} onChange={(q) => set(i, { qty: q })} /><span className="text-xs text-stone-600">{it ? smallUnit(it.unitShort) ?? it.unitShort : ''}</span></div>
            <span className="w-24 text-right text-sm tabular-nums">
              {incomplete
                ? it.kind === 'dish' ? <span className="text-xs text-amber-700">no price yet</span> : <button type="button" onClick={() => onSetPrice(it)} className="text-xs font-semibold text-amber-700 underline">Set price</button>
                : it && r.qty ? formatRs(Math.round((r.qty * it.unitCost) / 1000)) : ''}
            </span>
            <button type="button" aria-label="Remove ingredient" className="w-5 text-stone-400 hover:text-red-600" onClick={() => onChange(rows.filter((_, k) => k !== i))}><Trash2 size={15} /></button>
          </div>
        )
      })}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="button" variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => onChange([...rows, recipeRow()])}><Plus size={14} />Add ingredient</Button>
        <Button type="button" variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={onNew}>Not in the list? Create it</Button>
        {!rows.length && copyFrom.length > 0 && (
          <Select value="" aria-label="Copy a recipe" className="w-52 py-1.5 text-xs"
            onChange={(e) => { const from = copyFrom.find((x) => x.id === Number(e.target.value)); if (from) onChange(from.recipe.map((l) => recipeRow(l.itemId, l.qty))) }}>
            <option value="">Copy recipe from…</option>
            {copyFrom.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
        )}
      </div>
    </div>
  )
}
