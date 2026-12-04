import { useState } from 'react'
import { Ban, Pencil, Printer } from 'lucide-react'
import { PAYMENT_METHODS, type Sale } from '@shared/api'
import { api, errorMessage } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { formatDateTime, formatQty, formatRs } from '../lib/numbers'
import { can, useSession } from '../lib/session'
import { Badge, Button, Card, ErrorBox, Modal, PageHeader, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, SearchBox, Stat, VoidDialog } from '../components/common'
import { PosPage } from './PosPage'

const methodLabel = (m: string) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m

export function SalesPage() {
  const { user } = useSession()
  const [range, setRange] = useState(lastDays(1))
  const [search, setSearch] = useState('')
  const list = useLoad(() => api('sales.list', { ...range, search }), [range.from, range.to, search])
  const [open, setOpen] = useState<Sale | null>(null)
  const [editing, setEditing] = useState<Sale | null>(null)
  const [voiding, setVoiding] = useState<Sale | null>(null)
  const [error, setError] = useState<string | null>(null)

  const show = async (id: number) => {
    try { setOpen(await api('sales.get', { id })) } catch (e) { setError(errorMessage(e)) }
  }
  const live = (list.data ?? []).filter((s) => !s.voidedAt)
  const total = live.reduce((s, x) => s + x.total, 0)

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Sales history" subtitle="Every bill. Open one to reprint, edit or void it." />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <DateRangeFilter value={range} onChange={setRange} />
        <SearchBox value={search} onChange={setSearch} placeholder="Bill no., customer or item" />
      </div>
      <div className="mb-4 grid grid-cols-3 gap-4">
        <Stat label="Bills" value={String(live.length)} />
        <Stat label="Total sales" value={formatRs(total)} tone="brand" />
        <Stat label="Voided bills" value={String((list.data ?? []).length - live.length)} tone={(list.data ?? []).length - live.length ? 'red' : undefined} />
      </div>
      <ErrorBox message={list.error ?? error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Bill</Th><Th>Time</Th><Th>Customer</Th><Th className="text-right">Items</Th><Th>Payment</Th><Th className="text-right">Total</Th><Th>Cashier</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {list.data?.map((s) => (
              <tr key={s.id} className={`cursor-pointer hover:bg-brand-50/50 ${s.voidedAt ? 'text-stone-400 line-through' : ''}`} onClick={() => void show(s.id)}>
                <Td className="font-semibold">#{s.no}</Td>
                <Td>{formatDateTime(s.at)}</Td>
                <Td>{s.customerName ?? <span className="text-stone-400">Walk-in</span>}</Td>
                <Td className="text-right">{s.itemCount}</Td>
                <Td>{methodLabel(s.paymentMethod)}{s.paymentMethod === 'credit' && s.paid < s.total && <Badge tone="amber">on khata</Badge>}</Td>
                <Td className="text-right font-medium tabular-nums">{formatRs(s.total)}</Td>
                <Td className="text-stone-500">{s.createdBy}</Td>
                <Td>{s.voidedAt && <Badge tone="red">Void</Badge>}</Td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.length && <Empty>No bills in this period.</Empty>}
      </Card>

      {open && (
        <Modal title={`Bill #${open.no}`} onClose={() => setOpen(null)} width="max-w-xl">
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-stone-600">
              <span>{formatDateTime(open.at)}</span><span>{open.customerName ?? 'Walk-in customer'}</span>
              <span>{methodLabel(open.paymentMethod)}</span><span>By {open.createdBy}</span>
            </div>
            {open.voidedAt && <ErrorBox message={`Voided ${formatDateTime(open.voidedAt)}: ${open.voidReason}`} />}
            <table className="w-full">
              <thead className="border-b border-stone-200"><tr><Th className="px-0">Item</Th><Th className="text-right">Qty</Th><Th className="text-right">Price</Th><Th className="pr-0 text-right">Amount</Th></tr></thead>
              <tbody>{open.lines.map((l, i) => (
                <tr key={i}><Td className="px-0 py-1.5">{l.name}</Td><Td className="py-1.5 text-right">{formatQty(l.qty)} {l.unitShort}</Td><Td className="py-1.5 text-right">{formatRs(l.price)}</Td><Td className="py-1.5 pr-0 text-right">{formatRs(l.amount)}</Td></tr>
              ))}</tbody>
            </table>
            <dl className="ml-auto w-64 space-y-1 border-t border-stone-200 pt-2">
              <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatRs(open.subtotal)}</dd></div>
              {open.discount > 0 && <div className="flex justify-between"><dt>Discount</dt><dd>− {formatRs(open.discount)}</dd></div>}
              {open.tax > 0 && <div className="flex justify-between"><dt>Tax</dt><dd>{formatRs(open.tax)}</dd></div>}
              <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd>{formatRs(open.total)}</dd></div>
              {open.paymentMethod === 'credit' && <div className="flex justify-between text-amber-700"><dt>On khata</dt><dd>{formatRs(open.total - open.paid)}</dd></div>}
              {can(user, 'reports.view') && <div className="flex justify-between text-stone-500"><dt>Cost / profit</dt><dd>{formatRs(open.cost)} / {formatRs(open.subtotal - open.discount - open.cost)}</dd></div>}
            </dl>
            {open.note && <p className="text-stone-600">Note: {open.note}</p>}
            <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
              <Button variant="secondary" onClick={() => api('sales.print', { id: open.id }).catch((e) => setError(errorMessage(e)))}><Printer size={16} />Print</Button>
              {!open.voidedAt && can(user, 'sales.edit') && <>
                <Button variant="secondary" onClick={() => { setEditing(open); setOpen(null) }}><Pencil size={16} />Edit</Button>
                <Button variant="danger" onClick={() => { setVoiding(open); setOpen(null) }}><Ban size={16} />Void</Button>
              </>}
            </div>
          </div>
        </Modal>
      )}
      {editing && (
        <Modal title={`Edit bill #${editing.no}`} onClose={() => setEditing(null)} width="max-w-[1200px]">
          <div className="-m-5 h-[78vh]"><PosPage editSale={editing} onDone={() => { setEditing(null); list.reload() }} /></div>
        </Modal>
      )}
      {voiding && (
        <VoidDialog title={`Void bill #${voiding.no}`} description={<>The bill stays in the records marked VOID. Its stock goes back and it no longer counts in sales. Total {formatRs(voiding.total)}.</>}
          onClose={() => setVoiding(null)} onConfirm={async (reason) => { await api('sales.void', { id: voiding.id, reason }); setVoiding(null); list.reload() }} />
      )}
    </div>
  )
}
