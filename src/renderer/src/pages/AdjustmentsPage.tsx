import { useState, type FormEvent } from 'react'
import { Ban, Pencil, Plus } from 'lucide-react'
import { ADJUSTMENT_REASONS, reasonLabel, type Adjustment, type AdjustmentReason } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatDay, formatQty, formatRs, today } from '../lib/numbers'
import { can, useSession } from '../lib/session'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, Stat, VoidDialog } from '../components/common'
import { ItemSelect, MoneyInput, QtyInput } from '../components/pickers'

/** Wastage and other stock adjustments. With `opening`, the same screen manages opening stock. */
export function AdjustmentsPage({ opening = false }: { opening?: boolean }) {
  const { user } = useSession()
  const [range, setRange] = useState(opening ? { from: '2000-01-01', to: today() } : lastDays(30))
  const list = useLoad(() => api('adjustments.list', { ...range, reason: opening ? 'opening' : 'not_opening' }), [range.from, range.to, opening])
  const [editing, setEditing] = useState<Adjustment | 'new' | null>(null)
  const [voiding, setVoiding] = useState<Adjustment | null>(null)
  const live = (list.data ?? []).filter((a) => !a.voidedAt)
  const losses = live.filter((a) => a.value < 0).reduce((s, a) => s + a.value, 0)

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title={opening ? 'Opening stock' : 'Wastage & adjustments'}
        subtitle={opening ? 'What you already had in the store when you started using the software, with its cost.' : 'Stock that was spoiled, damaged, used by staff, or corrected — anything that is not a sale or purchase.'}
        actions={<Button onClick={() => setEditing('new')}><Plus size={16} />{opening ? 'Add opening stock' : 'Record wastage / adjustment'}</Button>} />
      {!opening && <div className="mb-4"><DateRangeFilter value={range} onChange={setRange} /></div>}
      {!opening && can(user, 'reports.view') && (
        <div className="mb-4 grid grid-cols-3 gap-4">
          <Stat label="Entries" value={String(live.length)} />
          <Stat label="Stock lost (at cost)" value={formatRs(-losses)} tone="red" />
          <Stat label="Net effect" value={formatRs(live.reduce((s, a) => s + a.value, 0))} />
        </div>
      )}
      <ErrorBox message={list.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Date</Th><Th>Item</Th>{!opening && <Th>Reason</Th>}<Th className="text-right">Quantity</Th>{opening && <Th className="text-right">Cost / unit</Th>}<Th className="text-right">Value</Th><Th>Note</Th><Th>By</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {list.data?.map((a) => (
              <tr key={a.id} className={a.voidedAt ? 'text-stone-400' : ''}>
                <Td>{formatDay(a.date)}</Td>
                <Td className="font-medium">{a.itemName}</Td>
                {!opening && <Td>{reasonLabel(a.reason)}</Td>}
                <Td className={`text-right tabular-nums ${a.qty < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{a.qty > 0 ? '+' : ''}{formatQty(a.qty)} {a.unitShort}</Td>
                {opening && <Td className="text-right tabular-nums">{formatRs(a.unitCost)}</Td>}
                <Td className="text-right tabular-nums">{formatRs(a.value)}</Td>
                <Td className="text-stone-600">{a.note}</Td>
                <Td className="text-stone-500">{a.createdBy}</Td>
                <Td className="whitespace-nowrap text-right">
                  {a.voidedAt ? <Badge tone="red">Void</Badge> : <>
                    <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(a)} aria-label="Edit"><Pencil size={15} /></Button>
                    <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => setVoiding(a)} aria-label="Void"><Ban size={15} /></Button>
                  </>}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.length && <Empty>{opening ? 'No opening stock entered yet.' : 'Nothing recorded in this period.'}</Empty>}
      </Card>
      {editing && <AdjustmentDialog opening={opening} adj={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />}
      {voiding && <VoidDialog title="Void entry" description={`${voiding.itemName}: the stock change is undone.`} onClose={() => setVoiding(null)}
        onConfirm={async (reason) => { await api('adjustments.void', { id: voiding.id, reason }); setVoiding(null); list.reload() }} />}
    </div>
  )
}

export function OpeningStockPage() {
  return <AdjustmentsPage opening />
}

function AdjustmentDialog({ opening, adj, onClose, onSaved }: { opening: boolean; adj: Adjustment | null; onClose: () => void; onSaved: () => void }) {
  const items = useLoad(() => api('items.list', { includeInactive: !!adj }), [])
  const stocked = (items.data ?? []).filter((i) => i.kind !== 'dish')
  const [date, setDate] = useState(adj?.date ?? today())
  const [itemId, setItemId] = useState<number | null>(adj?.itemId ?? null)
  const [reason, setReason] = useState<AdjustmentReason>(adj?.reason ?? (opening ? 'opening' : 'wastage'))
  const [direction, setDirection] = useState<'in' | 'out'>(adj && adj.qty > 0 ? 'in' : 'out')
  const [qty, setQty] = useState<number | null>(adj ? Math.abs(adj.qty) : null)
  const [unitCost, setUnitCost] = useState<number | null>(adj?.unitCost ?? null)
  const [note, setNote] = useState(adj?.note ?? '')
  const { busy, error, setError, run, duplicate } = useAction()
  const def = ADJUSTMENT_REASONS.find((r) => r.value === reason)
  const dir = opening ? 'in' : def?.direction === 'both' ? direction : def?.direction ?? 'out'
  const it = stocked.find((i) => i.id === itemId)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!itemId) return setError('Choose an item')
    if (!qty) return setError('Enter the quantity')
    if (opening && unitCost === null) return setError('Enter the cost per unit')
    void run(async () => {
      await api('adjustments.save', { id: adj?.id, date, itemId, qty: dir === 'out' ? -qty : qty, reason, note, unitCost: opening ? unitCost : null, allowDuplicate: duplicate })
      onSaved()
    })
  }
  return (
    <Modal title={adj ? 'Edit entry' : opening ? 'Add opening stock' : 'Record wastage / adjustment'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
          {!opening && (
            <Field label="Reason">
              <Select value={reason} onChange={(e) => setReason(e.target.value as AdjustmentReason)}>
                {ADJUSTMENT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
            </Field>
          )}
        </div>
        <Field label="Item"><ItemSelect items={stocked.filter((i) => i.isActive || i.id === itemId)} value={itemId} onChange={setItemId} /></Field>
        {it && <p className="-mt-2 text-xs text-stone-500">In stock now: {formatQty(it.stock)} {it.unitShort}</p>}
        {!opening && def?.direction === 'both' && (
          <div className="flex gap-2">
            <Button type="button" variant={direction === 'out' ? 'primary' : 'secondary'} onClick={() => setDirection('out')}>Remove from stock</Button>
            <Button type="button" variant={direction === 'in' ? 'primary' : 'secondary'} onClick={() => setDirection('in')}>Add to stock</Button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Quantity ${dir === 'out' ? 'removed' : 'added'}${it ? ` (${it.unitShort})` : ''}`}><QtyInput value={qty} onChange={setQty} allowDecimal={it?.unitAllowDecimal ?? true} /></Field>
          {opening && <Field label="Cost per unit (Rs)"><MoneyInput value={unitCost} onChange={setUnitCost} /></Field>}
        </div>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={opening ? '' : 'e.g. milk went sour'} /></Field>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}
