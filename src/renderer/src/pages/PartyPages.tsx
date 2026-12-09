import { useMemo, useState, type FormEvent } from 'react'
import { FileText, HandCoins, Pencil, Plus } from 'lucide-react'
import type { AccountOption, Customer, PartyType, Payment, Supplier } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatDay, formatRs, today } from '../lib/numbers'
import { can, useSession } from '../lib/session'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, SearchBox, Stat, Toggle } from '../components/common'
import { MoneyInput } from '../components/pickers'
import { PayPicker } from '../components/pay'
import { newPay, payFrom, payParts } from '../lib/pay'

// ================================================================= customers

export function CustomersPage() {
  const { user } = useSession()
  const list = useLoad(() => api('customers.list', { includeInactive: true }), [])
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Customer | 'new' | null>(null)
  const [statement, setStatement] = useState<Customer | null>(null)
  const [paying, setPaying] = useState<Customer | null>(null)
  const rows = useMemo(() => (list.data ?? []).filter((c) => !search || c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search)), [list.data, search])
  const due = (list.data ?? []).reduce((s, c) => s + Math.max(0, c.balance), 0)

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Customers (khata)" subtitle="Staff, students or offices who eat on credit and pay later."
        actions={<Button onClick={() => setEditing('new')}><Plus size={16} />Add customer</Button>} />
      <div className="mb-4 grid grid-cols-3 gap-4">
        <Stat label="Customers" value={String((list.data ?? []).filter((c) => c.isActive).length)} />
        <Stat label="Total they owe" value={formatRs(due)} tone="amber" />
        <Stat label="With a balance" value={String((list.data ?? []).filter((c) => c.balance > 0).length)} />
      </div>
      <div className="mb-4"><SearchBox value={search} onChange={setSearch} placeholder="Search name or phone" /></div>
      <ErrorBox message={list.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Name</Th><Th>Type</Th><Th>Phone</Th><Th className="text-right">Credit limit</Th><Th className="text-right">Owes us</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((c) => (
              <tr key={c.id} className={c.isActive ? '' : 'text-stone-400'}>
                <Td className="font-medium">{c.name}{!c.isActive && <Badge>inactive</Badge>}</Td><Td>{c.type}</Td><Td>{c.phone}</Td>
                <Td className="text-right tabular-nums text-stone-600">{c.creditLimit ? formatRs(c.creditLimit) : 'No limit'}</Td>
                <Td className={`text-right font-semibold tabular-nums ${c.balance > 0 ? 'text-amber-700' : c.balance < 0 ? 'text-emerald-700' : ''}`}>{formatRs(c.balance)}</Td>
                <Td className="whitespace-nowrap text-right">
                  {can(user, 'payments.manage') && <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setPaying(c)}><HandCoins size={14} />Receive</Button>}
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setStatement(c)}><FileText size={14} />Statement</Button>
                  <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(c)} aria-label="Edit"><Pencil size={15} /></Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !rows.length && <Empty>No customers yet.</Empty>}
      </Card>
      {editing && <CustomerDialog c={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />}
      {statement && <StatementDialog type="customer" id={statement.id} name={statement.name} onClose={() => setStatement(null)} />}
      {paying && <PaymentDialog partyType="customer" partyId={paying.id} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); list.reload() }} />}
    </div>
  )
}

function CustomerDialog({ c, onClose, onSaved }: { c: Customer | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: c?.name ?? '', phone: c?.phone ?? '', type: c?.type ?? '', creditLimit: c?.creditLimit ?? 0, openingBalance: c?.openingBalance ?? 0, notes: c?.notes ?? '', isActive: c?.isActive ?? true })
  const { busy, error, run, duplicate } = useAction()
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api('customers.save', { id: c?.id, ...f, allowDuplicate: duplicate }); onSaved() }) }
  return (
    <Modal title={c ? `Edit ${c.name}` : 'Add customer'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Type" hint="e.g. Staff, Student, Office"><Input value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} list="ctypes" /></Field>
          <Field label="Credit limit (Rs)" hint="0 = no limit"><MoneyInput value={f.creditLimit} onChange={(v) => setF({ ...f, creditLimit: v ?? 0 })} /></Field>
          <Field label="Opening balance (Rs)" hint="What they owed before you started"><MoneyInput value={f.openingBalance} onChange={(v) => setF({ ...f, openingBalance: v ?? 0 })} allowNegative /></Field>
        </div>
        <datalist id="ctypes"><option>Staff</option><option>Student</option><option>Office</option><option>Department</option></datalist>
        <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <Toggle checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" />
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}

// ================================================================= suppliers

export function SuppliersPage() {
  const { user } = useSession()
  const list = useLoad(() => api('suppliers.list', { includeInactive: true }), [])
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null)
  const [statement, setStatement] = useState<Supplier | null>(null)
  const [paying, setPaying] = useState<Supplier | null>(null)
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Suppliers" subtitle="Who you buy from, and how much you owe them."
        actions={<Button onClick={() => setEditing('new')}><Plus size={16} />Add supplier</Button>} />
      <div className="mb-4 grid grid-cols-3 gap-4">
        <Stat label="Suppliers" value={String((list.data ?? []).filter((s) => s.isActive).length)} />
        <Stat label="We owe in total" value={formatRs((list.data ?? []).reduce((s, x) => s + Math.max(0, x.balance), 0))} tone="amber" />
      </div>
      <ErrorBox message={list.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Name</Th><Th>Phone</Th><Th>Address</Th><Th className="text-right">We owe</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {list.data?.map((s) => (
              <tr key={s.id} className={s.isActive ? '' : 'text-stone-400'}>
                <Td className="font-medium">{s.name}{!s.isActive && <Badge>inactive</Badge>}</Td><Td>{s.phone}</Td><Td className="text-stone-600">{s.address}</Td>
                <Td className={`text-right font-semibold tabular-nums ${s.balance > 0 ? 'text-amber-700' : ''}`}>{formatRs(s.balance)}</Td>
                <Td className="whitespace-nowrap text-right">
                  {can(user, 'payments.manage') && <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setPaying(s)}><HandCoins size={14} />Pay</Button>}
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setStatement(s)}><FileText size={14} />Statement</Button>
                  <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(s)} aria-label="Edit"><Pencil size={15} /></Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.length && <Empty>No suppliers yet.</Empty>}
      </Card>
      {editing && <SupplierDialog s={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />}
      {statement && <StatementDialog type="supplier" id={statement.id} name={statement.name} onClose={() => setStatement(null)} />}
      {paying && <PaymentDialog partyType="supplier" partyId={paying.id} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); list.reload() }} />}
    </div>
  )
}

function SupplierDialog({ s, onClose, onSaved }: { s: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: s?.name ?? '', phone: s?.phone ?? '', address: s?.address ?? '', openingBalance: s?.openingBalance ?? 0, notes: s?.notes ?? '', isActive: s?.isActive ?? true })
  const { busy, error, run, duplicate } = useAction()
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api('suppliers.save', { id: s?.id, ...f, allowDuplicate: duplicate }); onSaved() }) }
  return (
    <Modal title={s ? `Edit ${s.name}` : 'Add supplier'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Opening balance (Rs)" hint="What you owed them before you started"><MoneyInput value={f.openingBalance} onChange={(v) => setF({ ...f, openingBalance: v ?? 0 })} allowNegative /></Field>
        </div>
        <Field label="Address"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <Toggle checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" />
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}

// ================================================================= shared

export function StatementDialog({ type, id, name, onClose }: { type: PartyType; id: number; name: string; onClose: () => void }) {
  const [range, setRange] = useState(lastDays(30))
  const st = useLoad(() => api(type === 'customer' ? 'customers.statement' : 'suppliers.statement', { id, ...range }), [range.from, range.to])
  return (
    <Modal title={`Statement — ${name}`} onClose={onClose} width="max-w-4xl">
      <div className="space-y-4">
        <DateRangeFilter value={range} onChange={setRange} />
        <ErrorBox message={st.error} />
        {st.data && (
          <div className="max-h-[55vh] overflow-y-auto rounded border border-stone-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-stone-50"><tr><Th>Date</Th><Th>What</Th><Th>Ref</Th><Th className="text-right">{type === 'customer' ? 'Charged' : 'Bought'}</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th></tr></thead>
              <tbody className="divide-y divide-stone-100">
                <tr className="bg-stone-50 text-stone-500"><Td className="py-1.5" /><Td className="py-1.5">Balance brought forward</Td><Td /><Td /><Td /><Td className="py-1.5 text-right font-medium">{formatRs(st.data.opening)}</Td></tr>
                {st.data.rows.map((r, i) => (
                  <tr key={i}>
                    <Td className="py-1.5">{formatDay(r.date)}</Td><Td className="py-1.5">{r.type}{r.note && <span className="text-stone-500"> — {r.note}</span>}</Td><Td className="py-1.5 text-stone-500">{r.ref}</Td>
                    <Td className="py-1.5 text-right tabular-nums">{r.debit ? formatRs(r.debit) : ''}</Td><Td className="py-1.5 text-right tabular-nums text-emerald-700">{r.credit ? formatRs(r.credit) : ''}</Td>
                    <Td className="py-1.5 text-right font-medium tabular-nums">{formatRs(r.balance)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {st.data && <div className="text-right text-lg font-semibold">{type === 'customer' ? 'Owes us' : 'We owe'}: {formatRs(st.data.closing)}</div>}
      </div>
    </Modal>
  )
}

type PaymentDialogProps = { payment?: Payment; partyType?: PartyType; partyId?: number; onClose: () => void; onSaved: () => void }

/** Receive from a customer or pay a supplier; with `payment`, edits one already recorded. */
export function PaymentDialog(props: PaymentDialogProps) {
  const accounts = useLoad(() => api('accounts.options'), [])
  if (accounts.error) return <Modal title="Payment" onClose={props.onClose}><ErrorBox message={accounts.error} /></Modal>
  return accounts.data ? <PaymentForm {...props} accounts={accounts.data} /> : null
}

function PaymentForm({ payment, partyType: givenType, partyId: givenId, accounts, onClose, onSaved }: PaymentDialogProps & { accounts: AccountOption[] }) {
  const fixedType = payment?.partyType ?? givenType
  const fixedId = givenId
  const [partyType, setPartyType] = useState<PartyType>(fixedType ?? 'customer')
  const [partyId, setPartyId] = useState<number | null>(payment?.partyId ?? fixedId ?? null)
  const customers = useLoad(() => api('customers.list', { includeInactive: true }), [])
  const suppliers = useLoad(() => api('suppliers.list', { includeInactive: true }), [])
  const [date, setDate] = useState(payment?.date ?? today())
  const [amount, setAmount] = useState<number | null>(payment?.amount ?? null)
  const [pay, setPay] = useState(payment ? payFrom(payment.payments, 0, accounts) : newPay())
  const [note, setNote] = useState(payment?.note ?? '')
  const { busy, error, setError, run, duplicate } = useAction()
  const all: (Customer | Supplier)[] = (partyType === 'customer' ? customers.data : suppliers.data) ?? []
  const parties = all.filter((p) => p.isActive || p.id === partyId || p.balance !== 0)
  const party = parties.find((p) => p.id === partyId)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!partyId) return setError(`Choose the ${partyType}`)
    if (!amount) return setError('Enter the amount')
    void run(async () => { await api('payments.save', { id: payment?.id, date, partyType, partyId, amount, payments: payParts(pay, amount, accounts), note, allowDuplicate: duplicate }); onSaved() })
  }
  return (
    <Modal title={payment ? 'Edit payment' : partyType === 'customer' ? 'Receive payment from customer' : 'Pay supplier'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {!fixedType && (
          <div className="flex gap-2">
            <Button type="button" variant={partyType === 'customer' ? 'primary' : 'secondary'} onClick={() => { setPartyType('customer'); setPartyId(null) }}>Receive from customer</Button>
            <Button type="button" variant={partyType === 'supplier' ? 'primary' : 'secondary'} onClick={() => { setPartyType('supplier'); setPartyId(null) }}>Pay a supplier</Button>
          </div>
        )}
        <Field label={partyType === 'customer' ? 'Customer' : 'Supplier'}>
          <Select value={partyId ?? ''} onChange={(e) => setPartyId(e.target.value ? Number(e.target.value) : null)} disabled={!!fixedId}>
            <option value="">Choose…</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.name} — {formatRs(p.balance)}</option>)}
          </Select>
        </Field>
        {party && <p className="-mt-2 text-sm text-stone-600">{partyType === 'customer' ? 'Owes us' : 'We owe'}: <b>{formatRs(party.balance)}</b>
          {!payment && party.balance > 0 && <button type="button" className="ml-2 text-brand-700 underline" onClick={() => setAmount(party.balance)}>use full amount</button>}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={date} required onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Amount (Rs)"><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
        </div>
        <div><div className="mb-1 text-sm font-medium text-stone-700">{partyType === 'customer' ? 'Received in' : 'Paid from'}</div><PayPicker pay={pay} onChange={setPay} total={amount ?? 0} accounts={accounts} /></div>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save payment</Button></div>
      </form>
    </Modal>
  )
}
