import { useMemo, useState, type FormEvent } from 'react'
import { Pencil, Percent, Plus, Trash2 } from 'lucide-react'
import { ITEM_KINDS, type Item, type ItemKind } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatPct, formatQty, formatRs } from '../lib/numbers'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Td, Th } from '../components/ui'
import { Empty, SearchBox, Toggle } from '../components/common'
import { ItemSelect, MoneyInput, QtyInput } from '../components/pickers'

const kindLabel = (k: ItemKind) => ITEM_KINDS.find((x) => x.value === k)!.label
const KIND_TONE = { dish: 'green', ready: 'neutral', ingredient: 'amber' } as const

export function ItemsPage() {
  const items = useLoad(() => api('items.list', { includeInactive: true }), [])
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<ItemKind | ''>('')
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [bulk, setBulk] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (items.data ?? []).filter((i) => (showInactive || i.isActive) && (!kind || i.kind === kind) && (!q || i.name.toLowerCase().includes(q) || (i.categoryName ?? '').toLowerCase().includes(q)))
  }, [items.data, search, kind, showInactive])

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Items & menu" subtitle="Everything you buy and sell. Dishes are made from a recipe of ingredients."
        actions={<>
          <Button variant="secondary" onClick={() => setBulk(true)}><Percent size={16} />Change prices</Button>
          <Button onClick={() => setEditing('new')}><Plus size={16} />Add item</Button>
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search items" />
        <Select value={kind} onChange={(e) => setKind(e.target.value as ItemKind | '')} className="w-48">
          <option value="">All kinds</option>
          {ITEM_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </Select>
        <Toggle checked={showInactive} onChange={setShowInactive} label="Show inactive items" />
      </div>
      <Notice message={notice} />
      <ErrorBox message={items.error} />
      <Card className="mt-3">
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Item</Th><Th>Kind</Th><Th>Category</Th><Th className="text-right">Sale price</Th><Th className="text-right">Cost</Th><Th className="text-right">Margin</Th><Th className="text-right">Stock</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((i) => {
              const margin = i.kind !== 'ingredient' && i.salePrice > 0 ? (i.salePrice - i.unitCost) / i.salePrice : null
              return (
                <tr key={i.id} className={`hover:bg-stone-50 ${i.isActive ? '' : 'text-stone-400'}`}>
                  <Td className="font-medium">
                    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: i.categoryColor ?? '#d6d3d1' }} />
                    {i.name}{i.code && <span className="ml-1.5 text-xs text-stone-400">[{i.code}]</span>}
                    {!i.isActive && <Badge>inactive</Badge>}
                    {i.kind === 'dish' && !i.recipe.length && <Badge tone="amber">no recipe</Badge>}
                  </Td>
                  <Td><Badge tone={KIND_TONE[i.kind]}>{kindLabel(i.kind)}</Badge></Td>
                  <Td>{i.categoryName ?? '—'}</Td>
                  <Td className="text-right tabular-nums">{i.kind === 'ingredient' ? '—' : formatRs(i.salePrice)}</Td>
                  <Td className="text-right tabular-nums text-stone-600">{formatRs(i.unitCost)}<span className="text-xs text-stone-400">/{i.unitShort}</span></Td>
                  <Td className={`text-right tabular-nums ${margin !== null && margin < 0.2 ? 'text-red-600' : 'text-stone-600'}`}>{margin === null ? '—' : formatPct(margin)}</Td>
                  <Td className="text-right tabular-nums">{i.stock === null ? <span className="text-xs text-stone-400">from recipe</span> : `${formatQty(i.stock)} ${i.unitShort}`}</Td>
                  <Td className="text-right"><Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(i)}><Pencil size={15} />Edit</Button></Td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {items.data && !rows.length && <Empty>No items found. Click <b>Add item</b> to create your menu.</Empty>}
      </Card>
      {editing && <ItemDialog item={editing === 'new' ? null : editing} allItems={items.data ?? []} onClose={() => setEditing(null)}
        onSaved={(it) => { setEditing(null); setNotice(`Saved ${it.name}`); items.reload() }} />}
      {bulk && <BulkPriceDialog items={(items.data ?? []).filter((i) => i.kind !== 'ingredient' && i.isActive)} onClose={() => setBulk(false)}
        onDone={(n) => { setBulk(false); setNotice(`${n} price(s) changed`); items.reload() }} />}
    </div>
  )
}

function ItemDialog({ item, allItems, onClose, onSaved }: { item: Item | null; allItems: Item[]; onClose: () => void; onSaved: (i: Item) => void }) {
  const units = useLoad(() => api('units.list'), [])
  const cats = useLoad(() => api('categories.list', { kind: 'item' }), [])
  const [f, setF] = useState({
    name: item?.name ?? '', kind: item?.kind ?? ('dish' as ItemKind), categoryId: item?.categoryId ?? null, unitId: item?.unitId ?? null as number | null,
    code: item?.code ?? '', salePrice: item?.salePrice ?? (null as number | null), reorderLevel: item?.reorderLevel ?? 0, isActive: item?.isActive ?? true,
    showOnCounter: item?.showOnCounter ?? true, sort: item?.sort ?? 0
  })
  const [recipe, setRecipe] = useState<{ itemId: number | null; qty: number | null }[]>(item?.recipe.map((r) => ({ itemId: r.itemId, qty: r.qty })) ?? [])
  const { busy, error, setError, run } = useAction()
  const ingredients = allItems.filter((i) => i.kind !== 'dish' && i.id !== item?.id && (i.isActive || recipe.some((r) => r.itemId === i.id)))
  const unitOf = (id: number | null) => allItems.find((i) => i.id === id)
  const recipeCost = recipe.reduce((s, r) => s + ((r.qty ?? 0) * (unitOf(r.itemId)?.avgCost ?? 0)) / 1000, 0)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!f.unitId) return setError('Choose a unit')
    if (f.kind !== 'ingredient' && f.salePrice === null) return setError('Enter the sale price')
    const lines = f.kind === 'dish' ? recipe.filter((r) => r.itemId || r.qty) : []
    if (lines.some((r) => !r.itemId || !r.qty)) return setError('Each recipe line needs an ingredient and a quantity')
    void run(async () => {
      const saved = await api('items.save', {
        id: item?.id, name: f.name, kind: f.kind, categoryId: f.categoryId, unitId: f.unitId!, code: f.code, salePrice: f.kind === 'ingredient' ? 0 : f.salePrice ?? 0,
        reorderLevel: f.kind === 'dish' ? 0 : f.reorderLevel, isActive: f.isActive, showOnCounter: f.kind !== 'ingredient' && f.showOnCounter, sort: f.sort,
        recipe: lines.map((r) => ({ itemId: r.itemId!, qty: r.qty! }))
      })
      onSaved(saved)
    })
  }

  return (
    <Modal title={item ? `Edit ${item.name}` : 'Add item'} onClose={onClose} width="max-w-2xl">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {ITEM_KINDS.map((k) => (
            <button type="button" key={k.value} onClick={() => setF({ ...f, kind: k.value })}
              className={`rounded-lg border p-3 text-left ${f.kind === k.value ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-stone-200 hover:bg-stone-50'}`}>
              <div className="text-sm font-semibold">{k.label}</div>
              <div className="mt-0.5 text-xs text-stone-500">{k.hint}</div>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></Field>
          <Field label="Category">
            <Select value={f.categoryId ?? ''} onChange={(e) => setF({ ...f, categoryId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">No category</option>
              {cats.data?.filter((c) => c.isActive || c.id === f.categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Unit" hint={f.kind === 'dish' ? 'How one serving is counted, e.g. plate or cup' : 'How you buy and count it, e.g. kg, litre, piece'}>
            <Select value={f.unitId ?? ''} onChange={(e) => setF({ ...f, unitId: e.target.value ? Number(e.target.value) : null })} required>
              <option value="">Choose unit…</option>
              {units.data?.filter((u) => u.isActive || u.id === f.unitId).map((u) => <option key={u.id} value={u.id}>{u.name} ({u.short})</option>)}
            </Select>
          </Field>
          {f.kind !== 'ingredient'
            ? <Field label="Sale price (Rs)"><MoneyInput value={f.salePrice} onChange={(v) => setF({ ...f, salePrice: v })} /></Field>
            : <div />}
          {f.kind !== 'dish' && (
            <Field label="Reorder level" hint="Warn me when stock falls to this. 0 = no warning.">
              <QtyInput value={f.reorderLevel} onChange={(v) => setF({ ...f, reorderLevel: v ?? 0 })} />
            </Field>
          )}
          <Field label="Short code (optional)" hint="Type it in the counter search to add the item fast"><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        </div>

        {f.kind === 'dish' && (
          <div className="rounded-lg border border-stone-200">
            <div className="flex items-center justify-between border-b border-stone-200 bg-stone-50 px-3 py-2">
              <div className="text-sm font-semibold">Recipe — for one serving</div>
              <Button type="button" variant="ghost" className="px-2 py-1 text-xs" onClick={() => setRecipe([...recipe, { itemId: null, qty: null }])}><Plus size={14} />Add ingredient</Button>
            </div>
            <div className="space-y-2 p-3">
              {!recipe.length && <p className="text-xs text-stone-500">No recipe: selling this dish will not use any stock. Add ingredients so stock and cost are tracked.</p>}
              {recipe.map((r, i) => {
                const ing = unitOf(r.itemId)
                return (
                  <div key={i} className="flex items-center gap-2">
                    <ItemSelect items={ingredients} value={r.itemId} onChange={(id) => setRecipe(recipe.map((x, k) => (k === i ? { ...x, itemId: id } : x)))} className="flex-1" />
                    <QtyInput value={r.qty} onChange={(q) => setRecipe(recipe.map((x, k) => (k === i ? { ...x, qty: q } : x)))} className="w-24" placeholder="Qty" />
                    <span className="w-10 text-xs text-stone-500">{ing?.unitShort}</span>
                    <span className="w-20 text-right text-xs tabular-nums text-stone-500">{ing && r.qty ? formatRs(Math.round((r.qty * ing.avgCost) / 1000)) : ''}</span>
                    <button type="button" aria-label="Remove ingredient" className="text-stone-400 hover:text-red-600" onClick={() => setRecipe(recipe.filter((_, k) => k !== i))}><Trash2 size={15} /></button>
                  </div>
                )
              })}
              {recipe.length > 0 && (
                <div className="flex justify-end gap-6 border-t border-stone-100 pt-2 text-sm">
                  <span>Cost per serving: <b>{formatRs(Math.round(recipeCost))}</b></span>
                  {f.salePrice ? <span>Profit per serving: <b className={f.salePrice - recipeCost < 0 ? 'text-red-600' : 'text-emerald-700'}>{formatRs(Math.round(f.salePrice - recipeCost))}</b></span> : null}
                </div>
              )}
              <p className="text-xs text-stone-500">Example — Tea: Milk 0.15 L, Tea leaves 0.008 kg, Sugar 0.015 kg, Disposable cups 1 pc.</p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-6">
          <Toggle checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" hint="Inactive items are hidden everywhere but kept in old records" />
          {f.kind !== 'ingredient' && <Toggle checked={f.showOnCounter} onChange={(v) => setF({ ...f, showOnCounter: v })} label="Show on the sales counter" />}
        </div>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>Save item</Button>
        </div>
      </form>
    </Modal>
  )
}

function BulkPriceDialog({ items, onClose, onDone }: { items: Item[]; onClose: () => void; onDone: (n: number) => void }) {
  const [selected, setSelected] = useState<Set<number>>(new Set(items.map((i) => i.id)))
  const [mode, setMode] = useState<'percent' | 'amount'>('percent')
  const [value, setValue] = useState('10')
  const [roundTo, setRoundTo] = useState(500)
  const { busy, error, setError, run } = useAction()
  const v = Number(value)
  const preview = (p: number) => {
    const raw = mode === 'percent' ? p * (1 + v / 100) : p + v * 100
    return Math.max(0, Math.round(raw / roundTo) * roundTo)
  }
  const submit = () => {
    if (!Number.isFinite(v) || v === 0) return setError('Enter the change, e.g. 10 or -5')
    void run(async () => onDone(await api('items.bulkPrice', { itemIds: [...selected], mode, value: mode === 'percent' ? v : Math.round(v * 100), roundTo })))
  }
  return (
    <Modal title="Change prices" onClose={onClose} width="max-w-2xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Change by">
            <Select value={mode} onChange={(e) => setMode(e.target.value as 'percent' | 'amount')} className="w-40"><option value="percent">Percent %</option><option value="amount">Rupees</option></Select>
          </Field>
          <Field label={mode === 'percent' ? 'Percent (use − to lower)' : 'Rupees (use − to lower)'}><Input value={value} onChange={(e) => setValue(e.target.value)} className="w-32" /></Field>
          <Field label="Round to">
            <Select value={roundTo} onChange={(e) => setRoundTo(Number(e.target.value))} className="w-36">
              <option value={100}>Rs 1</option><option value={500}>Rs 5</option><option value={1000}>Rs 10</option>
            </Select>
          </Field>
        </div>
        <div className="max-h-80 overflow-y-auto rounded border border-stone-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-stone-50"><tr><Th><input type="checkbox" checked={selected.size === items.length} onChange={(e) => setSelected(new Set(e.target.checked ? items.map((i) => i.id) : []))} /></Th><Th>Item</Th><Th className="text-right">Now</Th><Th className="text-right">New</Th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {items.map((i) => (
                <tr key={i.id}>
                  <Td className="py-1.5"><input type="checkbox" checked={selected.has(i.id)} onChange={(e) => { const s = new Set(selected); if (e.target.checked) s.add(i.id); else s.delete(i.id); setSelected(s) }} /></Td>
                  <Td className="py-1.5">{i.name}</Td><Td className="py-1.5 text-right">{formatRs(i.salePrice)}</Td>
                  <Td className="py-1.5 text-right font-medium">{selected.has(i.id) && Number.isFinite(v) ? formatRs(preview(i.salePrice)) : ''}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !selected.size}>Change {selected.size} price(s)</Button>
        </div>
      </div>
    </Modal>
  )
}
