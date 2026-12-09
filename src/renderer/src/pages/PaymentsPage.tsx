import { useState } from 'react'
import { Ban, Pencil, Plus } from 'lucide-react'
import { paymentLabel, type PartyType, type Payment } from '@shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { formatDay, formatRs } from '../lib/numbers'
import { can, useSession } from '../lib/session'
import { Badge, Button, Card, ErrorBox, PageHeader, Select, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, Stat, VoidDialog } from '../components/common'
import { PaymentDialog } from './PartyPages'

export function PaymentsPage() {
  const { user } = useSession()
  // Payments are entered on the Customers and Suppliers pages; the button is only for someone who cannot open those.
  const entryElsewhere = can(user, 'customers.manage') && can(user, 'suppliers.manage')
  const [range, setRange] = useState(lastDays(30))
  const [type, setType] = useState<PartyType | ''>('')
  const list = useLoad(() => api('payments.list', { ...range, partyType: type || undefined }), [range.from, range.to, type])
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Payment | null>(null)
  const [voiding, setVoiding] = useState<Payment | null>(null)
  const live = (list.data ?? []).filter((p) => !p.voidedAt)
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Payment history" subtitle={`Money received from customers (khata) and paid to suppliers.${entryElsewhere ? ' To add one, open Customers and press Receive, or Suppliers and press Pay.' : ''}`}
        actions={entryElsewhere ? undefined : <Button onClick={() => setAdding(true)}><Plus size={16} />New payment</Button>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <DateRangeFilter value={range} onChange={setRange} />
        <Select value={type} onChange={(e) => setType(e.target.value as PartyType | '')} className="w-48">
          <option value="">All payments</option><option value="customer">Received from customers</option><option value="supplier">Paid to suppliers</option>
        </Select>
      </div>
      <div className="mb-4 grid grid-cols-3 gap-4">
        <Stat label="Received" value={formatRs(live.filter((p) => p.partyType === 'customer').reduce((s, p) => s + p.amount, 0))} tone="green" />
        <Stat label="Paid out" value={formatRs(live.filter((p) => p.partyType === 'supplier').reduce((s, p) => s + p.amount, 0))} tone="red" />
      </div>
      <ErrorBox message={list.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Date</Th><Th>Type</Th><Th>Name</Th><Th>Cash / bank</Th><Th className="text-right">Amount</Th><Th>Note</Th><Th>By</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {list.data?.map((p) => (
              <tr key={p.id} className={p.voidedAt ? 'text-stone-400' : ''}>
                <Td>{formatDay(p.date)}</Td>
                <Td>{p.partyType === 'customer' ? <Badge tone="green">Received</Badge> : <Badge tone="amber">Paid</Badge>}</Td>
                <Td className="font-medium">{p.partyName}</Td><Td>{paymentLabel(p.payments, 0, formatRs)}</Td>
                <Td className="text-right font-medium tabular-nums">{formatRs(p.amount)}</Td><Td className="text-stone-600">{p.note}</Td><Td className="text-stone-500">{p.createdBy}</Td>
                <Td className="whitespace-nowrap text-right">{p.voidedAt ? <Badge tone="red">Void</Badge> : <><Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(p)} aria-label="Edit"><Pencil size={15} /></Button><Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => setVoiding(p)} aria-label="Void"><Ban size={15} /></Button></>}</Td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.length && <Empty>No payments in this period.</Empty>}
      </Card>
      {adding && <PaymentDialog onClose={() => setAdding(false)} onSaved={() => { setAdding(false); list.reload() }} />}
      {editing && <PaymentDialog payment={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />}
      {voiding && <VoidDialog title="Void payment" description={`${voiding.partyName}, ${formatRs(voiding.amount)}. The balance goes back to what it was.`} onClose={() => setVoiding(null)}
        onConfirm={async (reason) => { await api('payments.void', { id: voiding.id, reason }); setVoiding(null); list.reload() }} />}
    </div>
  )
}
