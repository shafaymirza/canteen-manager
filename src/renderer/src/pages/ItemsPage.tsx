import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowRight, Check, ChefHat, Pencil, Percent, Plus, ShoppingBag } from 'lucide-react'
import type { Item, ItemInput, ItemKind } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatPct, formatRs } from '../lib/numbers'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Td, Th } from '../components/ui'
import { Empty, SearchBox, Tabs, Toggle } from '../components/common'
import { MoneyInput, QtyInput } from '../components/pickers'
import { RecipeEditor, recipeRow, type RecipeRow } from '../components/recipe'

type TabId = 'menu' | 'buy' | 'batch'
const onMenu = (i: Item) => i.kind !== 'ingredient' && !i.isPrep
const weBuy = (i: Item) => i.kind !== 'dish'

/** What still has to be done before this item's profit can be trusted. */
function todo(i: Item): string | null {
  if (onMenu(i) && !i.salePrice) return 'Set the sale price'
  if (i.kind === 'dish' && !i.recipe.length) return 'Add the recipe'
  if (!i.missingCosts.length) return null
  if (i.kind !== 'dish') return 'Set the buying price'
  return `Set price of ${i.missingCosts[0]}${i.missingCosts.length > 1 ? ` + ${i.missingCosts.length - 1} more` : ''}`
}
const margin = (i: Item) => (i.salePrice > 0 ? (i.salePrice - i.unitCost) / i.salePrice : 0)

const inputOf = (i: Item): ItemInput => ({
  id: i.id, name: i.name, kind: i.kind, categoryId: i.categoryId, unitId: i.unitId, code: i.code, salePrice: i.salePrice, reorderLevel: i.reorderLevel, isActive: i.isActive,
  showOnCounter: i.showOnCounter, sort: i.sort, isPrep: i.isPrep, recipeYield: i.recipeYield, startCost: i.startCost, recipe: i.recipe.map((r) => ({ itemId: r.itemId, qty: r.qty }))
})

type Editing = { item: Item | null; type: 'menu' | 'buy' | 'batch' }

export function ItemsPage() {
  const items = useLoad(() => api('items.list', { includeInactive: true }), [])
  const starter = useLoad(() => api('items.starter'), [])
  const [tab, setTab] = useState<TabId>('menu')
  const [search, setSearch] = useState('')
  const [onlyTodo, setOnlyTodo] = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [bulk, setBulk] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, error, run } = useAction()

  const all = items.data ?? []
  const active = all.filter((i) => i.isActive)
  const inTab = (t: TabId) => (t === 'menu' ? onMenu : t === 'buy' ? weBuy : (i: Item) => i.isPrep)
  const counts = { buy: active.filter((i) => weBuy(i) && todo(i)).length, menu: active.filter((i) => onMenu(i) && todo(i)).length, batch: active.filter((i) => i.isPrep && todo(i)).length }
  const noRecipe = active.filter((i) => i.kind === 'dish' && !i.recipe.length).length
  const noPrice = active.filter((i) => onMenu(i) && !i.salePrice).length

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all.filter((i) => inTab(tab)(i) && (showInactive || i.isActive) && (!onlyTodo || todo(i)) && (!q || i.name.toLowerCase().includes(q) || (i.categoryName ?? '').toLowerCase().includes(q)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.data, tab, search, showInactive, onlyTodo])

  const open = (t: TabId, filter = false) => { setTab(t); setSearch(''); setOnlyTodo(filter) }
  const saved = (name: string) => { setNotice(`Saved: ${name}`); items.reload() }
  const addStarter = (action: 'add' | 'hide') => void run(async () => {
    await api('items.starter', { action })
    starter.reload()
    if (action === 'add') { items.reload(); setNotice(`Your menu and its ingredients are added. Now open "Buying prices" and type what you pay for each one.`) }
  })
  const edit = (i: Item) => setEditing({ item: i, type: i.isPrep ? 'batch' : i.kind === 'ingredient' ? 'buy' : 'menu' })

  const ADD = { menu: 'Add menu item', buy: 'Add ingredient', batch: 'Add kitchen batch' }
  const HELP = {
    menu: 'Everything your customers buy. Press a row to change its price or recipe.',
    buy: 'Everything you pay for. Type the price once; after that, each purchase you enter keeps it up to date.',
    batch: 'Things cooked in one go and used in many dishes, like gravy or marinated chicken. Optional.'
  }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Items & menu" subtitle="Tell the software what you sell, what goes into it and what you pay. It works out the profit on every item."
        actions={<>
          {tab === 'menu' && <Button variant="secondary" onClick={() => setBulk(true)}><Percent size={16} />Change prices</Button>}
          <Button onClick={() => setEditing({ item: null, type: tab })}><Plus size={16} />{ADD[tab]}</Button>
        </>} />

      {starter.data?.offered && (
        <div className="mb-4 flex items-center gap-4 rounded-lg border border-brand-200 bg-brand-50 p-4">
          <ChefHat className="shrink-0 text-brand-700" />
          <div className="flex-1 text-sm"><b>Add your canteen menu in one click.</b> Zinger burger, loaded fries, chowmein and the rest, with suggested recipes you can change.</div>
          <Button variant="ghost" onClick={() => addStarter('hide')} disabled={busy}>No thanks</Button>
          <Button onClick={() => addStarter('add')} disabled={busy}>Add my menu</Button>
        </div>
      )}

      {items.data && all.length > 0 && (
        <div className="mb-5 grid grid-cols-3 gap-3">
          <Step n={1} label="Buying prices" left={counts.buy} todo={`${counts.buy} to type in`} onClick={() => open('buy', counts.buy > 0)} />
          <Step n={2} label="Recipes & sale prices" left={noRecipe + noPrice} todo={`${noRecipe + noPrice} to finish`} onClick={() => open(noRecipe + noPrice > 0 || counts.batch === 0 ? 'menu' : 'batch', noRecipe + noPrice > 0)} />
          <Step n={3} label="Check your profit" left={counts.menu} todo={`${counts.menu} not ready yet`} onClick={() => open('menu')} />
        </div>
      )}

      <Tabs<TabId> tabs={[{ id: 'menu', label: 'Menu (what you sell)' }, { id: 'buy', label: 'Buying prices (what you buy)' }, { id: 'batch', label: 'Kitchen batches' }]} value={tab} onChange={(t) => open(t)} />
      <p className="-mt-3 mb-4 text-sm text-stone-600">{HELP[tab]}</p>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <SearchBox value={search} onChange={setSearch} placeholder="Search" />
        <Toggle checked={onlyTodo} onChange={setOnlyTodo} label={`Only what needs work (${counts[tab]})`} />
        <Toggle checked={showInactive} onChange={setShowInactive} label="Show switched-off items" />
      </div>
      <Notice message={notice} />
      <ErrorBox message={error ?? items.error} />
      <Card className="mt-3">
        {tab === 'buy' ? <BuyTable rows={rows} all={all} onEdit={edit} onSaved={saved} /> : <DishTable rows={rows} batch={tab === 'batch'} onEdit={edit} />}
        {items.data && !rows.length && <Empty>{onlyTodo ? 'Nothing needs work here. Well done!' : <>Nothing here yet. Press <b>{ADD[tab]}</b>.</>}</Empty>}
      </Card>

      {editing && editing.type === 'buy' && <StockDialog item={editing.item} kind={editing.item?.kind ?? 'ingredient'} onClose={() => setEditing(null)} onSaved={(i) => { setEditing(null); saved(i.name) }} />}
      {editing && editing.type !== 'buy' && <MenuDialog key={editing.item?.id ?? 'new'} item={editing.item} batch={editing.type === 'batch'} all={all} reload={items.reload} onClose={() => setEditing(null)} onSaved={(i) => { setEditing(null); saved(i.name) }} />}
      {bulk && <BulkPriceDialog items={active.filter((i) => onMenu(i) && i.salePrice > 0)} onClose={() => setBulk(false)} onDone={(n) => { setBulk(false); setNotice(`${n} price(s) changed`); items.reload() }} />}
    </div>
  )
}

function Step({ n, label, left, todo, onClick }: { n: number; label: string; left: number; todo: string; onClick: () => void }) {
  const done = left === 0
  return (
    <button onClick={onClick} className={`flex items-center gap-3 rounded-lg border bg-white p-3 text-left shadow-sm hover:bg-stone-50 ${done ? 'border-emerald-200' : 'border-amber-300'}`}>
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-900'}`}>{done ? <Check size={17} /> : n}</span>
      <span className="flex-1"><span className="block text-sm font-semibold">{label}</span><span className={`block text-xs ${done ? 'text-emerald-700' : 'text-amber-800'}`}>{done ? 'All done' : todo}</span></span>
      <ArrowRight size={16} className="text-stone-400" />
    </button>
  )
}

function DishTable({ rows, batch, onEdit }: { rows: Item[]; batch: boolean; onEdit: (i: Item) => void }) {
  return (
    <table className="w-full">
      <thead className="bg-stone-50"><tr><Th>Item</Th>{!batch && <Th className="text-right">You sell for</Th>}<Th className="text-right">It costs you</Th>{!batch && <Th className="text-right">You earn</Th>}<Th>Status</Th><Th /></tr></thead>
      <tbody className="divide-y divide-stone-100">
        {rows.map((i) => {
          const t = todo(i), m = margin(i), earn = i.salePrice - i.unitCost
          return (
            <tr key={i.id} onClick={() => onEdit(i)} className={`cursor-pointer hover:bg-stone-50 ${i.isActive ? '' : 'text-stone-400'}`}>
              <Td><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: i.categoryColor ?? '#d6d3d1' }} /><span className="font-medium">{i.name}</span>
                <span className="ml-2 text-xs text-stone-500">{[i.categoryName, i.code && `code ${i.code}`].filter(Boolean).join(' · ')}</span> {!i.isActive && <Badge>switched off</Badge>}</Td>
              {!batch && <Td className="text-right tabular-nums">{i.salePrice ? formatRs(i.salePrice) : '—'}</Td>}
              <Td className="text-right tabular-nums text-stone-600">{i.unitCost ? `${i.missingCosts.length ? 'over ' : ''}${formatRs(i.unitCost)}` : '—'}{batch && i.unitCost > 0 && <span className="text-xs text-stone-500"> per {i.unitShort}</span>}</Td>
              {!batch && <Td className={`text-right font-semibold tabular-nums ${t ? 'text-stone-400' : earn <= 0 ? 'text-red-600' : 'text-emerald-700'}`}>{t ? '?' : <>{formatRs(earn)} <span className="text-xs font-normal">({formatPct(m)})</span></>}</Td>}
              <Td>{t ? <Badge tone="amber">{t}</Badge> : batch ? <Badge tone="green">Ready</Badge> : earn <= 0 ? <Badge tone="red">Losing money</Badge> : m < 0.2 ? <Badge tone="amber">Low profit</Badge> : <Badge tone="green">Good</Badge>}</Td>
              <Td className="text-right"><Button variant="ghost" className="px-2 py-1" aria-label={`Edit ${i.name}`}><Pencil size={15} />Edit</Button></Td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function BuyTable({ rows, all, onEdit, onSaved }: { rows: Item[]; all: Item[]; onEdit: (i: Item) => void; onSaved: (name: string) => void }) {
  const usedIn = (id: number) => all.filter((d) => d.isActive && d.recipe.some((r) => r.itemId === id)).map((d) => d.name)
  return (
    <table className="w-full">
      <thead className="bg-stone-50"><tr><Th>What you buy</Th><Th className="w-80">What you pay</Th><Th>Used in</Th><Th /></tr></thead>
      <tbody className="divide-y divide-stone-100">
        {rows.map((i) => {
          const used = usedIn(i.id)
          return (
            <tr key={i.id} className={i.isActive ? '' : 'text-stone-400'}>
              <Td><span className="font-medium">{i.name}</span>{i.kind === 'ready' && <span className="ml-2 text-xs text-stone-500">sold as it is</span>} {!i.isActive && <Badge>switched off</Badge>}</Td>
              <Td className="py-1.5">{i.costFromPurchases
                ? <span className="tabular-nums">{formatRs(i.avgCost)} <span className="text-xs text-stone-500">per {i.unitShort} · from your purchases</span></span>
                : <PriceBox item={i} onSaved={onSaved} />}</Td>
              <Td className="max-w-xs truncate text-xs text-stone-600"><span title={used.join(', ')}>{used.length ? used.slice(0, 2).join(', ') + (used.length > 2 ? ` + ${used.length - 2} more` : '') : '—'}</span></Td>
              <Td className="text-right"><Button variant="ghost" className="px-2 py-1" onClick={() => onEdit(i)} aria-label={`Edit ${i.name}`}><Pencil size={15} />Edit</Button></Td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** Type a buying price straight into the list: saved on Enter or on leaving the box. */
function PriceBox({ item, onSaved }: { item: Item; onSaved: (name: string) => void }) {
  const [v, setV] = useState<number | null>(item.startCost || null)
  const { error, run } = useAction()
  const save = () => { if (v !== null && v !== item.startCost) void run(async () => { await api('items.save', { ...inputOf(item), startCost: v }); onSaved(item.name) }) }
  return (
    <>
      <div className="flex items-center gap-2" onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save() }}>
        <span className="text-xs text-stone-500">Rs</span>
        <MoneyInput value={v} onChange={setV} className={`w-28 py-1.5 ${item.startCost ? '' : '!border-amber-400 !bg-amber-50'}`} placeholder="Price" />
        <span className="text-xs text-stone-600">for 1 {item.unitShort}</span>
      </div>
      <ErrorBox message={error} />
    </>
  )
}

function useLists(defaultUnit: string, item: Item | null) {
  const units = useLoad(() => api('units.list'), [])
  const cats = useLoad(() => api('categories.list', { kind: 'item' }), [])
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? null)
  const [unitId, setUnitId] = useState<number | null>(item?.unitId ?? null)
  const unit = units.data?.find((u) => u.id === unitId)
  useEffect(() => { if (!item && units.data && unitId === null) setUnitId(units.data.find((u) => u.isActive && u.short.toLowerCase() === defaultUnit)?.id ?? null) }, [item, units.data, unitId, defaultUnit])
  const category = (
    <Field label="Category">
      <Select value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)}>
        <option value="">No category</option>
        {cats.data?.filter((c) => c.isActive || c.id === categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
    </Field>
  )
  const unitField = (label: string) => (
    <Field label={label}>
      <Select value={unitId ?? ''} onChange={(e) => setUnitId(e.target.value ? Number(e.target.value) : null)} required>
        <option value="">Choose…</option>
        {units.data?.filter((u) => u.isActive || u.id === unitId).map((u) => <option key={u.id} value={u.id}>{u.name} ({u.short})</option>)}
      </Select>
    </Field>
  )
  return { categoryId, unitId, unit, category, unitField }
}

/** Buying price, worked out from what was paid for a pack. */
function BuyingPrice({ item, unitShort, pay, qty, onPay, onQty }: { item: Item | null; unitShort: string; pay: number | null; qty: number | null; onPay: (v: number | null) => void; onQty: (v: number | null) => void }) {
  if (item?.costFromPurchases) {
    return <div className="rounded-lg bg-stone-50 p-3 text-sm">Costs you <b>{formatRs(item.avgCost)}</b> per {item.unitShort}. This is the average of your purchases and changes by itself with each one.</div>
  }
  return (
    <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
      <div className="mb-2 text-sm font-semibold">What do you pay for it?</div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Rs</span><label className="contents"><span className="sr-only">Pay (Rs)</span><MoneyInput value={pay} onChange={onPay} className="w-28" placeholder="Price" /></label>
        <span>for</span><label className="contents"><span className="sr-only">For how many</span><QtyInput value={qty} onChange={onQty} className="w-20" /></label><span>{unitShort}</span>
        {pay !== null && !!qty && qty !== 1000 && <span className="text-stone-600">= <b>{formatRs(Math.round((pay * 1000) / qty))}</b> per {unitShort}</span>}
      </div>
      <p className="mt-2 text-xs text-stone-500">For example, a 16 L tin of oil for Rs 8,000. Used until you enter your first purchase.</p>
    </div>
  )
}
const perUnit = (pay: number | null, qty: number | null) => (pay !== null && qty ? Math.round((pay * 1000) / qty) : 0)

/** An ingredient, or something bought and sold as it is. */
function StockDialog({ item, kind, onBack, onClose, onSaved }: { item: Item | null; kind: ItemKind; onBack?: () => void; onClose: () => void; onSaved: (i: Item) => void }) {
  const ready = kind === 'ready'
  const { categoryId, unitId, unit, category, unitField } = useLists(ready ? 'pc' : 'kg', item)
  const [name, setName] = useState(item?.name ?? '')
  const [salePrice, setSalePrice] = useState<number | null>(item?.salePrice || null)
  const [pay, setPay] = useState<number | null>(item?.startCost || null)
  const [qty, setQty] = useState<number | null>(1000)
  const [reorder, setReorder] = useState<number | null>(item?.reorderLevel ?? 0)
  const [code, setCode] = useState(item?.code ?? '')
  const [isActive, setActive] = useState(item?.isActive ?? true)
  const [onCounter, setOnCounter] = useState(item?.showOnCounter ?? true)
  const { busy, error, setError, run } = useAction()
  const cost = item?.costFromPurchases ? item.avgCost : perUnit(pay, qty)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!unitId) return setError('Choose how it is measured')
    if (ready && !salePrice) return setError('Enter the sale price')
    if (pay !== null && !qty) return setError('Enter how many you get for that price')
    void run(async () => onSaved(await api('items.save', {
      ...(item ? inputOf(item) : { recipe: [] }), id: item?.id, name, kind, categoryId, unitId, code, salePrice: ready ? salePrice ?? 0 : 0, reorderLevel: reorder ?? 0, isActive,
      showOnCounter: ready && onCounter, startCost: item?.costFromPurchases ? item.startCost : perUnit(pay, qty)
    })))
  }
  return (
    <Modal title={item ? item.name : ready ? 'Add menu item' : 'Add ingredient'} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder={ready ? 'e.g. Cola 345ml' : 'e.g. Cooking oil'} /></Field>
          {category}
          {unitField('Measured in')}
          {ready && <Field label="Sale price (Rs)"><MoneyInput value={salePrice} onChange={setSalePrice} /></Field>}
        </div>
        <BuyingPrice item={item} unitShort={unit?.short ?? ''} pay={pay} qty={qty} onPay={setPay} onQty={setQty} />
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Warn me when stock falls to${unit ? ` (${unit.short})` : ''}`} hint="0 = no warning"><QtyInput value={reorder} onChange={setReorder} /></Field>
          {ready && <Field label="Short code (optional)" hint="Type it at the counter to find it fast"><Input value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
        </div>
        {ready && !!salePrice && cost > 0 && <ProfitBar cost={cost} price={salePrice} />}
        {(item || ready) && <div className="flex flex-wrap gap-6">
          {item && <Toggle checked={isActive} onChange={setActive} label="Switched on" hint="Switch off instead of deleting. Old records stay." />}
          {ready && <Toggle checked={onCounter} onChange={setOnCounter} label="Show on the sales counter" />}
        </div>}
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2">{onBack && <Button type="button" variant="ghost" className="mr-auto" onClick={onBack}>Back</Button>}<Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save item</Button></div>
      </form>
    </Modal>
  )
}

function ProfitBar({ cost, price, incomplete = false }: { cost: number; price: number; incomplete?: boolean }) {
  const earn = price - cost
  const box = (label: string, value: string, tone = '') => <div className="text-center"><div className="text-xs text-stone-500">{label}</div><div className={`text-lg font-bold tabular-nums ${tone}`}>{value}</div></div>
  return (
    <div className="rounded-lg border border-stone-200 bg-stone-50 px-4 py-2.5">
      <div className="grid grid-cols-3">
        {box('You sell for', price ? formatRs(price) : '—')}
        {box('It costs you', formatRs(cost))}
        {box('You earn', price ? `${formatRs(earn)} (${formatPct(earn / price)})` : '—', incomplete ? 'text-stone-400' : earn > 0 ? 'text-emerald-700' : 'text-red-600')}
      </div>
      {incomplete && <p className="mt-1 text-center text-xs text-amber-700">Not complete yet: some ingredients have no buying price.</p>}
    </div>
  )
}

/** A dish on the menu, or a kitchen batch. */
function MenuDialog({ item, batch, all, reload, onClose, onSaved }: { item: Item | null; batch: boolean; all: Item[]; reload: () => void; onClose: () => void; onSaved: (i: Item) => void }) {
  const [ready, setReady] = useState(item?.kind === 'ready')
  const { categoryId, unitId, unit, category, unitField } = useLists(batch ? 'kg' : 'plate', item)
  const [name, setName] = useState(item?.name ?? '')
  const [salePrice, setSalePrice] = useState<number | null>(item?.salePrice || null)
  const [rows, setRows] = useState<RecipeRow[]>(() => item?.recipe.map((r) => recipeRow(r.itemId, r.qty)) ?? [])
  const [makes, setMakes] = useState<number | null>(item?.recipeYield ?? 1000)
  const [code, setCode] = useState(item?.code ?? '')
  const [isActive, setActive] = useState(item?.isActive ?? true)
  const [onCounter, setOnCounter] = useState(item ? item.showOnCounter || !item.salePrice : true)
  const [sub, setSub] = useState<Item | 'new' | null>(null)
  const { busy, error, setError, run } = useAction()
  if (ready) return <StockDialog item={item} kind="ready" onBack={item ? undefined : () => setReady(false)} onClose={onClose} onSaved={onSaved} />

  const choices = all.filter((i) => (weBuy(i) || i.isPrep) && i.id !== item?.id && (i.isActive || rows.some((r) => r.itemId === i.id))).map((i) => (i.isPrep ? { ...i, categoryName: 'Kitchen batches' } : i))
  const used = rows.map((r) => ({ r, it: choices.find((i) => i.id === r.itemId) }))
  const totalCost = used.reduce((s, { r, it }) => s + ((r.qty ?? 0) * (it?.unitCost ?? 0)) / 1000, 0)
  const cost = makes ? Math.round((totalCost * 1000) / makes) : 0
  const incomplete = used.some(({ it }) => it && it.missingCosts.length > 0)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!unitId) return setError('Choose how it is sold, under More options')
    if (!batch && !salePrice) return setError('Enter the sale price')
    const lines = rows.filter((r) => r.itemId || r.qty)
    const bad = lines.find((r) => !r.itemId || !r.qty)
    if (bad) return setError(bad.itemId ? `Enter how much ${choices.find((i) => i.id === bad.itemId)?.name ?? 'of it'} is used` : 'Choose the ingredient on each line, or remove the line')
    if (batch && !lines.length) return setError('Add what goes into this batch')
    if (!makes) return setError('Enter how many the recipe makes')
    void run(async () => onSaved(await api('items.save', {
      id: item?.id, name, kind: 'dish', isPrep: batch, categoryId, unitId, code, salePrice: batch ? 0 : salePrice ?? 0, reorderLevel: 0, isActive, showOnCounter: !batch && onCounter,
      sort: item?.sort ?? 0, recipeYield: makes, recipe: lines.map((r) => ({ itemId: r.itemId!, qty: r.qty! }))
    })))
  }

  return (
    <>
      <Modal title={item ? item.name : batch ? 'Add kitchen batch' : 'Add menu item'} onClose={onClose} width="max-w-3xl">
        <form onSubmit={submit} className="space-y-5">
          {!item && !batch && (
            <div className="grid grid-cols-2 gap-2">
              {([[false, ChefHat, 'We make it', 'Burger, fries, soup, tea'], [true, ShoppingBag, 'We buy it ready', 'Cold drink, chips, biscuits']] as const).map(([r, Icon, title, hint]) => (
                <button type="button" key={title} onClick={() => setReady(r)} className={`flex items-center gap-3 rounded-lg border p-3 text-left ${ready === r ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-stone-200 hover:bg-stone-50'}`}>
                  <Icon size={20} className="text-stone-600" /><span><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-stone-500">{hint}</span></span>
                </button>
              ))}
            </div>
          )}
          <div className={`grid gap-3 ${batch ? 'grid-cols-3' : 'grid-cols-[2fr_1fr_1fr]'}`}>
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus={!item} placeholder={batch ? 'e.g. Manchurian gravy' : 'e.g. Zinger burger'} /></Field>
            {category}
            {batch ? unitField('Measured in') : <Field label="Sale price (Rs)"><MoneyInput value={salePrice} onChange={setSalePrice} /></Field>}
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Recipe</h3>
              <label className="flex items-center gap-2 text-sm">This recipe makes <QtyInput value={makes} onChange={setMakes} className="w-20 py-1.5" /> {unit?.short ?? ''}</label>
            </div>
            <p className="mb-2 text-xs text-stone-500">{batch ? 'Enter everything for the whole pot, and how much the pot makes.' : 'Enter it for 1, or for a whole pot: for example soup for 10 cups. A sensible guess is fine; the stock count corrects it.'}</p>
            <RecipeEditor rows={rows} onChange={setRows} items={choices} copyFrom={all.filter((i) => i.kind === 'dish' && i.recipe.length > 0 && i.id !== item?.id)} onNew={() => setSub('new')} onSetPrice={(i) => setSub(all.find((x) => x.id === i.id) ?? i)} />
          </div>
          <details className="text-sm" open={!!item && (!item.isActive || !item.showOnCounter) && !batch && item.salePrice > 0}>
            <summary className="cursor-pointer text-stone-600">More options</summary>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {!batch && unitField('Sold by the')}
              {!batch && <Field label="Short code (optional)" hint="Type it at the counter to find it fast"><Input value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
              <Toggle checked={isActive} onChange={setActive} label="Switched on" hint="Switch off instead of deleting. Old records stay." />
              {!batch && <Toggle checked={onCounter} onChange={setOnCounter} label="Show on the sales counter" />}
            </div>
          </details>
          <div className="sticky bottom-0 -mx-5 -mb-5 space-y-3 border-t border-stone-200 bg-white px-5 py-3">
            {batch
              ? <p className="text-center text-sm">It costs you <b>{formatRs(cost)}</b> per {unit?.short ?? 'unit'}{incomplete && <span className="text-amber-700"> (not complete: some ingredients have no buying price)</span>}</p>
              : rows.length > 0 && <ProfitBar cost={cost} price={salePrice ?? 0} incomplete={incomplete} />}
            <ErrorBox message={error} />
            <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save item</Button></div>
          </div>
        </form>
      </Modal>
      {sub && <StockDialog item={sub === 'new' ? null : sub} kind={sub === 'new' ? 'ingredient' : sub.kind} onClose={() => setSub(null)}
        onSaved={(i) => { if (sub === 'new') setRows([...rows.filter((r) => r.itemId || r.qty), recipeRow(i.id)]); setSub(null); reload() }} />}
    </>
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
