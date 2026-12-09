import { useState, type FormEvent } from 'react'
import { Ban, Pencil, Plus, Trash2 } from 'lucide-react'
import { paymentLabel, type AccountOption, type Purchase } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatDay, formatQty, formatRs, today, parseRs, rsText } from '../lib/numbers'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, Stat, VoidDialog } from '../components/common'
import { ItemSelect, MoneyInput, QtyInput } from '../components/pickers'
import { PayPicker } from '../components/pay'
import { newPay, payFrom, payParts } from '../lib/pay'

export function PurchasesPage() {
  const [range, setRange] = useState(lastDays(30))
  const [supplierId, setSupplierId] = useState<number | ''>('')
  const list = useLoad(() => api('purchases.list', { ...range, supplierId: supplierId || undefined }), [range.from, range.to, supplierId])
  const suppliers = useLoad(() => api('suppliers.list', { includeInactive: true }), [])
  const accounts = useLoad(() => api('accounts.options'), [])
  const [editing, setEditing] = useState<Purchase | 'new' | null>(null)
  const [voiding, setVoiding] = useState<Purchase | null>(null)
  const live = (list.data ?? []).filter((p) => !p.voidedAt)

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Purchases" subtitle="Stock bought for the canteen. Each purchase adds to stock and updates the item's average cost."
        actions={<Button onClick={() => setEditing('new')}><Plus size={16} />New purchase</Button>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <DateRangeFilter value={range} onChange={setRange} />
        <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : '')} className="w-56">
          <option value="">All suppliers</option>
          {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </div>
      <div className="mb-4 grid grid-cols-3 gap-4">
        <Stat label="Purchases" value={String(live.length)} />
        <Stat label="Total bought" value={formatRs(live.reduce((s, p) => s + p.total, 0))} tone="brand" />
        <Stat label="Bought on credit" value={formatRs(live.reduce((s, p) => s + p.total - p.paid, 0))} tone="amber" />
      </div>
      <ErrorBox message={list.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>No.</Th><Th>Date</Th><Th>Supplier</Th><Th>Items</Th><Th className="text-right">Total</Th><Th className="text-right">Paid</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {list.data?.map((p) => (
              <tr key={p.id} className={p.voidedAt ? 'text-stone-400' : ''}>
                <Td className="font-semibold">#{p.no}</Td>
                <Td>{formatDay(p.date)}</Td>
                <Td>{p.supplierName ?? <span className="text-stone-400">No supplier</span>}{p.billNo && <span className="ml-1 text-xs text-stone-400">bill {p.billNo}</span>}</Td>
                <Td className="max-w-md truncate text-stone-600">{p.lines.map((l) => `${l.itemName} ${formatQty(l.qty)}${l.unitShort}`).join(', ')}</Td>
                <Td className="text-right font-medium tabular-nums">{formatRs(p.total)}</Td>
                <Td className="text-right tabular-nums">{p.paid < p.total ? <span className="text-amber-700">{formatRs(p.paid)}</span> : formatRs(p.paid)}{p.payments.length > 0 && <div className="text-xs text-stone-500">{paymentLabel(p.payments, 0, formatRs)}</div>}</Td>
                <Td className="whitespace-nowrap text-right">
                  {p.voidedAt ? <Badge tone="red">Void: {p.voidReason}</Badge> : <>
                    <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(p)} aria-label="Edit"><Pencil size={15} /></Button>
                    <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => setVoiding(p)} aria-label="Void"><Ban size={15} /></Button>
                  </>}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.length && <Empty>No purchases in this period.</Empty>}
      </Card>
      {editing && accounts.data && <PurchaseDialog accounts={accounts.data} purchase={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />}
      {voiding && <VoidDialog title={`Void purchase #${voiding.no}`} description="Its stock is taken back out and it no longer counts in the supplier's balance."
        onClose={() => setVoiding(null)} onConfirm={async (reason) => { await api('purchases.void', { id: voiding.id, reason }); setVoiding(null); list.reload() }} />}
    </div>
  )
}

type Line = { itemId: number | null; qty: number | null; unitCost: number | null; total?: number }
const amountOf = (l: Line) => l.total ?? Math.round(((l.qty ?? 0) * (l.unitCost ?? 0)) / 1000)

/** The line total. Typing it works out the price per unit: "16 L tin, Rs 8,000". */
function TotalBox({ line, onChange }: { line: Line; onChange: (total: number) => void }) {
  const value = amountOf(line)
  const [text, setText] = useState<string | null>(null)
  return <Input value={text ?? rsText(value, true)} inputMode="decimal" placeholder="0" className="text-right" disabled={!line.qty} aria-label="Total"
    onFocus={() => setText(rsText(value, true))} onBlur={() => setText(null)}
    onChange={(e) => { setText(e.target.value); const v = parseRs(e.target.value); if (v !== null) onChange(v) }} />
}

function PurchaseDialog({ purchase, accounts, onClose, onSaved }: { purchase: Purchase | null; accounts: AccountOption[]; onClose: () => void; onSaved: () => void }) {
  const items = useLoad(() => api('items.list', { includeInactive: !!purchase }), [])
  const suppliers = useLoad(() => api('suppliers.list', { includeInactive: !!purchase }), [])
  const [date, setDate] = useState(purchase?.date ?? today())
  const [supplierId, setSupplierId] = useState<number | null>(purchase?.supplierId ?? null)
  const [billNo, setBillNo] = useState(purchase?.billNo ?? '')
  const [note, setNote] = useState(purchase?.note ?? '')
  const [lines, setLines] = useState<Line[]>(purchase?.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitCost: l.unitCost, total: l.amount })) ?? [{ itemId: null, qty: null, unitCost: null }])
  const [paid, setPaid] = useState<number | null>(purchase?.paid ?? null)
  const [paidFull, setPaidFull] = useState(purchase ? purchase.paid === purchase.total : true)
  const [pay, setPay] = useState(purchase ? payFrom(purchase.payments, 0, accounts) : newPay())
  const { busy, error, setError, run, duplicate } = useAction()
  const stocked = (items.data ?? []).filter((i) => i.kind !== 'dish')
  const total = lines.reduce((s, l) => s + amountOf(l), 0)
  const paidNow = paidFull || !supplierId ? total : paid ?? 0
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)))

  const pickItem = async (i: number, id: number | null) => {
    setLine(i, { itemId: id })
    if (id && lines[i].unitCost === null) {
      const last = await api('purchases.lastCost', { itemId: id }).catch(() => null)
      if (last !== null) setLines((ls) => ls.map((l, k) => (k === i && l.unitCost === null ? { ...l, unitCost: last } : l)))
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const used = lines.filter((l) => l.itemId || l.qty || l.unitCost)
    if (!used.length) return setError('Add at least one item')
    if (used.some((l) => !l.itemId || !l.qty || l.unitCost === null)) return setError('Each line needs an item, quantity and cost')
    if (new Set(used.map((l) => l.itemId)).size < used.length) return setError('The same item is on two lines. Put it on one line.')
    if (!paidFull && supplierId && (paid ?? 0) > total) return setError('Paid now is more than the total')
    void run(async () => {
      await api('purchases.save', { id: purchase?.id, date, supplierId, billNo, note, payments: payParts(pay, paidNow, accounts), allowDuplicate: duplicate, lines: used.map((l) => ({ itemId: l.itemId!, qty: l.qty!, unitCost: l.unitCost!, amount: l.total })) })
      onSaved()
    })
  }

  return (
    <Modal title={purchase ? `Edit purchase #${purchase.no}` : 'New purchase'} onClose={onClose} width="max-w-4xl">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-4 gap-3">
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Field label="Supplier" hint="Needed to buy on credit">
            <Select value={supplierId ?? ''} onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">No supplier / market</option>
              {suppliers.data?.filter((s) => s.isActive || s.id === supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Supplier bill no."><Input value={billNo} onChange={(e) => setBillNo(e.target.value)} /></Field>
          <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <div className="rounded-lg border border-stone-200">
          <table className="w-full">
            <thead className="bg-stone-50"><tr><Th>Item</Th><Th className="w-32">Quantity</Th><Th className="w-36">Cost per unit (Rs)</Th><Th className="w-36">or Total (Rs)</Th><Th className="w-10" /></tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const it = stocked.find((x) => x.id === l.itemId)
                return (
                  <tr key={i}>
                    <Td className="py-1.5"><ItemSelect items={stocked.filter((x) => (x.isActive || x.id === l.itemId) && !lines.some((o, k) => k !== i && o.itemId === x.id))} value={l.itemId} onChange={(id) => void pickItem(i, id)} /></Td>
                    <Td className="py-1.5"><div className="flex items-center gap-1"><QtyInput value={l.qty} onChange={(q) => setLine(i, { qty: q, total: undefined })} allowDecimal={it?.unitAllowDecimal ?? true} /><span className="text-xs text-stone-500">{it?.unitShort}</span></div></Td>
                    <Td className="py-1.5"><MoneyInput value={l.unitCost} onChange={(c) => setLine(i, { unitCost: c, total: undefined })} /></Td>
                    <Td className="py-1.5"><TotalBox line={l} onChange={(t) => l.qty && setLine(i, { total: t, unitCost: Math.round((t * 1000) / l.qty) })} /></Td>
                    <Td className="py-1.5"><button type="button" aria-label="Remove line" className="text-stone-400 hover:text-red-600" onClick={() => setLines(lines.filter((_, k) => k !== i))}><Trash2 size={15} /></button></Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-stone-200 px-4 py-2">
            <Button type="button" variant="ghost" className="text-xs" onClick={() => setLines([...lines, { itemId: null, qty: null, unitCost: null }])}><Plus size={14} />Add line</Button>
            <div className="text-lg font-semibold">Total {formatRs(total)}</div>
          </div>
        </div>
        {supplierId && (
          <div className="flex flex-wrap items-end gap-4 rounded-lg bg-stone-50 p-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={paidFull} onChange={(e) => setPaidFull(e.target.checked)} className="accent-brand-600" />Paid in full now</label>
            {!paidFull && <Field label="Paid now (Rs)" hint={`${formatRs(total - (paid ?? 0))} goes to the supplier's balance`}><MoneyInput value={paid} onChange={setPaid} className="w-40" /></Field>}
          </div>
        )}
        {paidNow > 0 && <div className="max-w-md"><div className="mb-1 text-sm font-medium text-stone-700">Paid from</div><PayPicker pay={pay} onChange={setPay} total={paidNow} accounts={accounts} /></div>}
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>Save purchase</Button>
        </div>
      </form>
    </Modal>
  )
}
