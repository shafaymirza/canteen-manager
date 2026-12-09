import { useState, type FormEvent } from 'react'
import { Ban, Pencil, Plus } from 'lucide-react'
import { paymentLabel, type AccountOption, type Expense } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatDay, formatRs, today } from '../lib/numbers'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, Stat, VoidDialog } from '../components/common'
import { MoneyInput } from '../components/pickers'
import { PayPicker } from '../components/pay'
import { newPay, payFrom, payParts } from '../lib/pay'

export function ExpensesPage() {
  const [range, setRange] = useState(lastDays(30))
  const [categoryId, setCategoryId] = useState<number | ''>('')
  const cats = useLoad(() => api('categories.list', { kind: 'expense' }), [])
  const accounts = useLoad(() => api('accounts.options'), [])
  const list = useLoad(() => api('expenses.list', { ...range, categoryId: categoryId || undefined }), [range.from, range.to, categoryId])
  const [editing, setEditing] = useState<Expense | 'new' | null>(null)
  const [voiding, setVoiding] = useState<Expense | null>(null)
  const live = (list.data ?? []).filter((e) => !e.voidedAt)
  const byCat = new Map<string, number>()
  for (const e of live) byCat.set(e.categoryName, (byCat.get(e.categoryName) ?? 0) + e.amount)
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Expenses" subtitle="Running costs such as rent, bills and salaries. Not for stock you buy (use Purchases) or paying suppliers (use Suppliers)."
        actions={<Button onClick={() => setEditing('new')}><Plus size={16} />Add expense</Button>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <DateRangeFilter value={range} onChange={setRange} />
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : '')} className="w-52">
          <option value="">All categories</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </div>
      <div className="mb-4 grid grid-cols-3 gap-4">
        <Stat label="Total expenses" value={formatRs(live.reduce((s, e) => s + e.amount, 0))} tone="red" />
        {top.map(([name, amt]) => <Stat key={name} label={name} value={formatRs(amt)} />)}
      </div>
      <ErrorBox message={list.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Date</Th><Th>Category</Th><Th>Paid to</Th><Th>Paid from</Th><Th className="text-right">Amount</Th><Th>Note</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {list.data?.map((e) => (
              <tr key={e.id} className={e.voidedAt ? 'text-stone-400' : ''}>
                <Td>{formatDay(e.date)}</Td><Td className="font-medium">{e.categoryName}</Td><Td>{e.paidTo}</Td><Td>{paymentLabel(e.payments, 0, formatRs)}</Td>
                <Td className="text-right font-medium tabular-nums">{formatRs(e.amount)}</Td><Td className="text-stone-600">{e.note}</Td>
                <Td className="whitespace-nowrap text-right">
                  {e.voidedAt ? <Badge tone="red">Void</Badge> : <>
                    <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(e)} aria-label="Edit"><Pencil size={15} /></Button>
                    <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => setVoiding(e)} aria-label="Void"><Ban size={15} /></Button>
                  </>}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.length && <Empty>No expenses in this period.</Empty>}
      </Card>
      {editing && accounts.data && <ExpenseDialog accounts={accounts.data} exp={editing === 'new' ? null : editing} cats={cats.data ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />}
      {voiding && <VoidDialog title="Void expense" description={`${voiding.categoryName}, ${formatRs(voiding.amount)}`} onClose={() => setVoiding(null)}
        onConfirm={async (reason) => { await api('expenses.void', { id: voiding.id, reason }); setVoiding(null); list.reload() }} />}
    </div>
  )
}

function ExpenseDialog({ exp, cats, accounts, onClose, onSaved }: { exp: Expense | null; accounts: AccountOption[]; cats: { id: number; name: string; isActive: boolean }[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ date: exp?.date ?? today(), categoryId: exp?.categoryId ?? null as number | null, amount: exp?.amount ?? null as number | null, paidTo: exp?.paidTo ?? '', note: exp?.note ?? '' })
  const [pay, setPay] = useState(exp ? payFrom(exp.payments, 0, accounts) : newPay())
  const { busy, error, setError, run, duplicate } = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!f.categoryId) return setError('Choose a category')
    if (!f.amount) return setError('Enter the amount')
    void run(async () => { await api('expenses.save', { id: exp?.id, ...f, categoryId: f.categoryId!, amount: f.amount!, payments: payParts(pay, f.amount!, accounts), allowDuplicate: duplicate }); onSaved() })
  }
  return (
    <Modal title={exp ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field>
          <Field label="Category">
            <Select value={f.categoryId ?? ''} onChange={(e) => setF({ ...f, categoryId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Choose…</option>{cats.filter((c) => c.isActive || c.id === f.categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Amount (Rs)"><MoneyInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} autoFocus /></Field>
          <Field label="Paid to"><Input value={f.paidTo} onChange={(e) => setF({ ...f, paidTo: e.target.value })} /></Field>
        </div>
        <div><div className="mb-1 text-sm font-medium text-stone-700">Paid from</div><PayPicker pay={pay} onChange={setPay} total={f.amount ?? 0} accounts={accounts} /></div>
        <Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}
