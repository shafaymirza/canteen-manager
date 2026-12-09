import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Minus, Plus, Printer, Save, Trash2, X } from 'lucide-react'
import { QTY_SCALE, type Customer, type Item, type Sale } from '@shared/api'
import { api, errorMessage } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { formatQty, formatRs, parseQty, parseRs, qtyText, rsText } from '../lib/numbers'
import { can, useSession } from '../lib/session'
import { Button, ErrorBox, Input, Select } from '../components/ui'
import { SearchBox } from '../components/common'
import { PayPicker } from '../components/pay'
import { newPay, payAmounts, payFrom, payParts, type PayMode } from '../lib/pay'

interface CartLine { itemId: number; name: string; unitShort: string; allowDecimal: boolean; qty: number; price: number; listPrice: number }

const lineTotal = (l: CartLine) => Math.round((l.qty * l.price) / QTY_SCALE)

/**
 * The counter. Also used to edit an existing bill (from Sales history) when `editSale` is given.
 */
export function PosPage({ editSale, onDone }: { editSale?: Sale; onDone?: (printId?: number) => void } = {}) {
  const { user, settings } = useSession()
  const canPrice = can(user, 'sales.price_change')
  const items = useLoad(() => api('items.list'), [])
  const customers = useLoad(() => api('customers.list', { includeInactive: !!editSale }), [])
  const accounts = useLoad(() => api('accounts.options'), [])
  const [category, setCategory] = useState<number | 'all'>('all')
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState<CartLine[]>([])
  const [customerId, setCustomerId] = useState<number | null>(null)
  const defaultMode = (settings['sales.default_payment'] as PayMode) || 'cash'
  const [pay, setPay] = useState(newPay(defaultMode))
  const [discountText, setDiscountText] = useState('')
  const [receivedText, setReceivedText] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [last, setLast] = useState<Sale | null>(null)
  const searchRef = useRef<HTMLDivElement>(null)

  // Editing an existing bill: load it into the cart.
  useEffect(() => {
    if (!editSale || !items.data || !accounts.data) return
    setCart(editSale.lines.map((l) => {
      const it = items.data!.find((i) => i.id === l.itemId)
      return { itemId: l.itemId, name: l.name, unitShort: l.unitShort, allowDecimal: it?.unitAllowDecimal ?? true, qty: l.qty, price: l.price, listPrice: it?.salePrice ?? l.price }
    }))
    setCustomerId(editSale.customerId)
    setPay(payFrom(editSale.payments, editSale.total - editSale.paid, accounts.data))
    setDiscountText(rsText(editSale.discount, true))
    setReceivedText(rsText(editSale.received, true))
    setNote(editSale.note)
  }, [editSale, items.data, accounts.data])

  const sellable = useMemo(() => (items.data ?? []).filter((i) => i.kind !== 'ingredient' && i.showOnCounter), [items.data])
  const categories = useMemo(() => {
    const m = new Map<number, { id: number; name: string; color: string }>()
    for (const i of sellable) if (i.categoryId) m.set(i.categoryId, { id: i.categoryId, name: i.categoryName ?? '', color: i.categoryColor ?? '#64748b' })
    return [...m.values()]
  }, [sellable])
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return sellable.filter((i) => (category === 'all' || i.categoryId === category) && (!q || i.name.toLowerCase().includes(q) || (i.code ?? '').toLowerCase() === q))
  }, [sellable, category, search])

  const add = (it: Item) => {
    setError(null)
    setLast(null)
    setCart((c) => {
      const i = c.findIndex((l) => l.itemId === it.id)
      if (i >= 0) return c.map((l, k) => (k === i ? { ...l, qty: l.qty + QTY_SCALE } : l))
      return [...c, { itemId: it.id, name: it.name, unitShort: it.unitShort, allowDecimal: it.unitAllowDecimal, qty: QTY_SCALE, price: it.salePrice, listPrice: it.salePrice }]
    })
  }
  const update = (i: number, patch: Partial<CartLine>) => setCart((c) => c.map((l, k) => (k === i ? { ...l, ...patch } : l)))
  const remove = (i: number) => setCart((c) => c.filter((_, k) => k !== i))
  const clear = () => {
    setCart([]); setCustomerId(null); setDiscountText(''); setReceivedText(''); setNote(''); setError(null)
    setPay((p) => ({ ...newPay(defaultMode), bankId: p.bankId }))
  }

  const subtotal = cart.reduce((s, l) => s + lineTotal(l), 0)
  const discount = parseRs(discountText, { emptyIsZero: true }) ?? 0
  const taxPct = Number(settings['sales.tax_percent'] ?? 0)
  const tax = Math.round(((subtotal - discount) * taxPct) / 100)
  const total = Math.max(0, subtotal - discount + tax)
  const cashPart = payAmounts(pay, total).cash
  const takesCash = pay.mode === 'cash' || pay.mode === 'split'
  const received = takesCash ? parseRs(receivedText, { emptyIsZero: true }) ?? 0 : 0
  const change = cashPart >= 0 && received > cashPart ? received - cashPart : 0
  const customer: Customer | undefined = customers.data?.find((c) => c.id === customerId)

  const save = async (print: boolean) => {
    if (saving.current) return
    if (!cart.length) return setError('Add items to the bill first')
    const d = parseRs(discountText, { emptyIsZero: true })
    if (d === null) return setError('Discount is not a valid amount')
    if (d > subtotal) return setError('The discount is more than the bill')
    if (takesCash && receivedText.trim() && received < cashPart) return setError('Cash received is less than the cash to pay')
    if (pay.mode === 'credit' && !customerId) return setError('Choose the customer whose khata this goes on')
    if (!accounts.data) return setError('Please wait a moment and try again')
    saving.current = true
    setBusy(true)
    setError(null)
    try {
      const payments = payParts(pay, total, accounts.data)
      const sale = await api('sales.save', {
        id: editSale?.id, date: editSale?.date, customerId, discount: d, payments, received, note, lines: cart.map((l) => ({ itemId: l.itemId, qty: l.qty, price: l.price }))
      })
      if (editSale) { onDone?.(print ? sale.id : undefined); return }
      setLast(sale)
      clear()
      // The bill is safe already, so the counter is free for the next customer while this one prints.
      if (print) printBill(sale)
      items.reload()
      customers.reload()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const printBill = (s: Sale) => { api('sales.print', { id: s.id }).catch((e) => setError(`Bill #${s.no} is saved, but could not be printed. ${errorMessage(e)}`)) }

  // Keyboard: F2 = search, F9 = save, F10 = save & print, Esc in search clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); searchRef.current?.querySelector('input')?.focus() }
      if (e.key === 'F9') { e.preventDefault(); void save(false) }
      if (e.key === 'F10') { e.preventDefault(); void save(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className={`flex h-full ${editSale ? 'max-h-[80vh]' : ''}`}>
      {/* ------------------------------------------------ item tiles */}
      <section className="flex min-w-0 flex-1 flex-col bg-stone-100">
        <div className="flex flex-wrap items-center gap-3 border-b border-stone-200 bg-white px-5 py-3">
          {!editSale && <h1 className="mr-2 text-lg font-semibold">New sale</h1>}
          <div ref={searchRef} onKeyDown={(e) => {
            // Enter adds the item found; with nothing typed it does nothing, so a stray Enter never adds an item.
            const q = search.trim().toLowerCase()
            if (e.key === 'Enter' && q && shown.length) { add(shown.find((i) => (i.code ?? '').toLowerCase() === q) ?? shown[0]); setSearch('') }
            if (e.key === 'Escape') setSearch('')
          }}>
            <SearchBox value={search} onChange={setSearch} placeholder="Search item or code (F2) — Enter adds" className="w-80" autoFocus={!editSale} />
          </div>
        </div>
        <div className="flex gap-1.5 overflow-x-auto border-b border-stone-200 bg-white px-5 py-2 thin-scroll">
          <CatButton active={category === 'all'} onClick={() => setCategory('all')} color="#44403c">All</CatButton>
          {categories.map((c) => <CatButton key={c.id} active={category === c.id} onClick={() => setCategory(c.id)} color={c.color}>{c.name}</CatButton>)}
        </div>
        <div className="thin-scroll flex-1 overflow-y-auto p-4">
          <ErrorBox message={items.error} />
          {items.data && !sellable.length && (
            <div className="rounded-lg border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-600">
              No items to sell yet. Add your menu in <b>Setup → Items &amp; menu</b>.
            </div>
          )}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            {shown.map((it) => {
              const inCart = cart.find((l) => l.itemId === it.id)
              const low = it.kind === 'ready' && it.stock !== null && it.stock <= 0
              return (
                <button key={it.id} onClick={() => add(it)}
                  className="relative flex min-h-[92px] flex-col items-start rounded-lg border border-stone-200 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-500 hover:shadow active:translate-y-0"
                  style={{ borderLeft: `5px solid ${it.categoryColor ?? '#a8a29e'}` }}>
                  <span className="line-clamp-2 text-sm font-semibold leading-tight text-stone-900">{it.name}</span>
                  <span className="mt-auto pt-2 text-base font-bold text-brand-700">{formatRs(it.salePrice)}</span>
                  {it.kind === 'ready' && it.stock !== null && (
                    <span className={`text-[11px] ${low ? 'font-semibold text-red-600' : 'text-stone-500'}`}>{low ? 'Out of stock' : `${formatQty(it.stock)} ${it.unitShort} left`}</span>
                  )}
                  {inCart && <span className="absolute top-2 right-2 rounded-full bg-brand-600 px-2 py-0.5 text-xs font-bold text-white">{formatQty(inCart.qty)}</span>}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ the bill */}
      <section className="flex w-[420px] shrink-0 flex-col border-l border-stone-200 bg-white">
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
          <h2 className="font-semibold">{editSale ? "Items on this bill" : "Current bill"}</h2>
          {cart.length > 0 && <button onClick={clear} className="text-xs text-stone-500 hover:text-red-600">Clear all</button>}
        </div>
        <div className="thin-scroll min-h-32 flex-1 overflow-y-auto">
          {last && (
            <div className="m-3 flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <CheckCircle2 size={20} className="shrink-0" />
              <div className="flex-1">Bill <b>#{last.no}</b> saved — {formatRs(last.total)}{last.change > 0 && <> · Change <b>{formatRs(last.change)}</b></>}</div>
              <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => printBill(last)}><Printer size={14} />Print</Button>
              <button aria-label="Dismiss" onClick={() => setLast(null)}><X size={16} /></button>
            </div>
          )}
          {!cart.length && !last && <div className="px-6 py-16 text-center text-sm text-stone-500">Tap an item to add it to the bill.</div>}
          <ul className="divide-y divide-stone-100">
            {cart.map((l, i) => (
              <li key={l.itemId} className="px-4 py-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 text-sm font-medium">{l.name}</div>
                  <div className="text-sm font-semibold tabular-nums">{formatRs(lineTotal(l))}</div>
                  <button aria-label={`Remove ${l.name}`} onClick={() => remove(i)} className="text-stone-400 hover:text-red-600"><Trash2 size={15} /></button>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button aria-label="Less" className="rounded border border-stone-300 p-1 hover:bg-stone-100" onClick={() => l.qty > QTY_SCALE ? update(i, { qty: l.qty - QTY_SCALE }) : remove(i)}><Minus size={14} /></button>
                  <QtyBox value={l.qty} allowDecimal={l.allowDecimal} onChange={(q) => update(i, { qty: q })} />
                  <button aria-label="More" className="rounded border border-stone-300 p-1 hover:bg-stone-100" onClick={() => update(i, { qty: l.qty + QTY_SCALE })}><Plus size={14} /></button>
                  <span className="ml-1 text-xs text-stone-500">{l.unitShort} ×</span>
                  {canPrice
                    ? <PriceBox value={l.price} onChange={(p) => update(i, { price: p })} />
                    : <span className="text-xs text-stone-600">{formatRs(l.price)}</span>}
                  {l.price !== l.listPrice && <span className="text-[11px] text-amber-700">(list {formatRs(l.listPrice)})</span>}
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="thin-scroll min-h-0 space-y-2.5 overflow-y-auto border-t border-stone-200 bg-stone-50 px-4 pt-3 pb-2">
          <PayPicker pay={pay} onChange={(p) => { setPay(p); setError(null) }} total={total} accounts={accounts.data ?? []} allowCredit />
          <div className="grid grid-cols-2 gap-2">
            <label className={`text-xs text-stone-600 ${canPrice ? '' : 'col-span-2'}`}>Customer {pay.mode === 'credit' && <span className="text-red-600">*</span>}
              <Select value={customerId ?? ''} onChange={(e) => setCustomerId(e.target.value ? Number(e.target.value) : null)} className="mt-0.5 py-1.5">
                <option value="">Walk-in customer</option>
                {customers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </label>
            {canPrice && (
              <label className="text-xs text-stone-600">Discount (Rs)
                <Input value={discountText} onChange={(e) => setDiscountText(e.target.value)} inputMode="decimal" placeholder="0" className="mt-0.5 py-1.5" />
              </label>
            )}
            {takesCash && (
              <label className="text-xs text-stone-600">Cash received (Rs)
                <Input value={receivedText} onChange={(e) => setReceivedText(e.target.value)} inputMode="decimal" placeholder={rsText(Math.max(0, cashPart))} className="mt-0.5 py-1.5" />
              </label>
            )}
            <label className={`text-xs text-stone-600 ${takesCash ? '' : 'col-span-2'}`}>Note
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" className="mt-0.5 py-1.5" />
            </label>
          </div>
          {customer && (
            <div className="text-xs text-stone-600">
              Khata balance: <b className={customer.balance > 0 ? 'text-amber-700' : ''}>{formatRs(customer.balance)}</b>
              {customer.creditLimit > 0 && <> · limit {formatRs(customer.creditLimit)}</>}
            </div>
          )}
        </div>
        {/* The total and the Save buttons always stay in view, however small the screen. */}
        <div className="shrink-0 space-y-2 border-t border-stone-200 bg-stone-50 px-4 pt-2 pb-4">
          <dl className="space-y-0.5 text-sm">
            {total !== subtotal && <Row label="Subtotal" value={formatRs(subtotal)} />}
            {discount > 0 && <Row label="Discount" value={`− ${formatRs(discount)}`} />}
            {tax > 0 && <Row label={`Tax ${taxPct}%`} value={formatRs(tax)} />}
            <div className="flex items-baseline justify-between pt-1">
              <dt className="text-base font-semibold">Total</dt>
              <dd className="text-2xl font-bold tabular-nums text-brand-700">{formatRs(total)}</dd>
            </div>
            {change > 0 && <Row label="Change to return" value={formatRs(change)} strong />}
          </dl>
          <ErrorBox message={error} />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={busy || !cart.length} onClick={() => void save(false)} className="px-2 py-3"><Save size={17} />{editSale ? 'Save changes' : 'Save, no print'} <kbd className="text-[10px] opacity-60">F9</kbd></Button>
            <Button disabled={busy || !cart.length} onClick={() => void save(true)} className="px-2 py-3"><Printer size={17} />Save &amp; print <kbd className="text-[10px] opacity-70">F10</kbd></Button>
          </div>
        </div>
      </section>
    </div>
  )
}

function CatButton({ active, onClick, color, children }: { active: boolean; onClick: () => void; color: string; children: string }) {
  return (
    <button onClick={onClick} className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium ${active ? 'text-white' : 'bg-white text-stone-700 hover:bg-stone-50'}`}
      style={active ? { background: color, borderColor: color } : { borderColor: '#d6d3d1' }}>
      {children}
    </button>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className={`flex justify-between ${strong ? 'font-semibold text-emerald-700' : 'text-stone-600'}`}><dt>{label}</dt><dd className="tabular-nums">{value}</dd></div>
}

/** Quantity box that keeps the typed text until it is a valid number. */
function QtyBox({ value, allowDecimal, onChange }: { value: number; allowDecimal: boolean; onChange: (q: number) => void }) {
  const [text, setText] = useState(qtyText(value))
  useEffect(() => { setText(qtyText(value)) }, [value])
  return (
    <input value={text} inputMode="decimal" aria-label="Quantity"
      onChange={(e) => { setText(e.target.value); const q = parseQty(e.target.value, { allowDecimal }); if (q && q > 0) onChange(q) }}
      onBlur={() => setText(qtyText(value))}
      className="w-14 rounded border border-stone-300 px-1.5 py-0.5 text-center text-sm tabular-nums focus:border-brand-500 focus:outline-none" />
  )
}

function PriceBox({ value, onChange }: { value: number; onChange: (p: number) => void }) {
  const [text, setText] = useState(rsText(value))
  useEffect(() => { setText(rsText(value)) }, [value])
  return (
    <input value={text} inputMode="decimal" aria-label="Price"
      onChange={(e) => { setText(e.target.value); const p = parseRs(e.target.value); if (p !== null) onChange(p) }}
      onBlur={() => setText(rsText(value))}
      className="w-20 rounded border border-stone-300 px-1.5 py-0.5 text-right text-sm tabular-nums focus:border-brand-500 focus:outline-none" />
  )
}
