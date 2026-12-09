import { useState, type FormEvent } from 'react'
import { ArrowLeftRight, Ban, FileText, Landmark, Pencil, Plus, Wallet } from 'lucide-react'
import type { Account, Transfer } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatDay, formatRs, today } from '../lib/numbers'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, Stat, Toggle, VoidDialog } from '../components/common'
import { MoneyInput } from '../components/pickers'

/** The cash drawer and the owner's banks: balances, statements, and moving money between them. */
export function AccountsPage() {
  const accounts = useLoad(() => api('accounts.list'), [])
  const [range, setRange] = useState(lastDays(30))
  const transfers = useLoad(() => api('transfers.list', range), [range.from, range.to])
  const [editing, setEditing] = useState<Account | 'new' | null>(null)
  const [statement, setStatement] = useState<Account | null>(null)
  const [moving, setMoving] = useState<Transfer | 'new' | null>(null)
  const [voiding, setVoiding] = useState<Transfer | null>(null)
  const list = accounts.data ?? []
  const sum = (kind: 'cash' | 'bank') => list.filter((a) => a.kind === kind).reduce((s, a) => s + a.balance, 0)
  const done = () => { setEditing(null); setMoving(null); setVoiding(null); accounts.reload(); transfers.reload() }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Cash & banks" subtitle="Where your money is. Add each of your banks here, then choose them when you sell, buy or pay."
        actions={<>
          <Button variant="secondary" onClick={() => setMoving('new')}><ArrowLeftRight size={16} />Move money</Button>
          <Button onClick={() => setEditing('new')}><Plus size={16} />Add bank</Button>
        </>} />
      <div className="mb-4 grid grid-cols-3 gap-4">
        <Stat label="Cash in hand" value={formatRs(sum('cash'))} icon={<Wallet size={13} />} />
        <Stat label="In banks" value={formatRs(sum('bank'))} icon={<Landmark size={13} />} />
        <Stat label="Total money" value={formatRs(sum('cash') + sum('bank'))} tone="brand" />
      </div>
      <ErrorBox message={accounts.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Account</Th><Th>Account no.</Th><Th className="text-right">In today</Th><Th className="text-right">Out today</Th><Th className="text-right">Balance</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {list.map((a) => (
              <tr key={a.id} className={a.isActive ? '' : 'text-stone-400'}>
                <Td className="font-medium">{a.kind === 'cash' ? <Wallet size={15} className="mr-2 inline text-stone-500" /> : <Landmark size={15} className="mr-2 inline text-stone-500" />}{a.name} {!a.isActive && <Badge>closed</Badge>}</Td>
                <Td className="text-stone-600">{a.accountNo}</Td>
                <Td className="text-right tabular-nums text-emerald-700">{a.inToday ? formatRs(a.inToday) : ''}</Td>
                <Td className="text-right tabular-nums text-red-600">{a.outToday ? formatRs(a.outToday) : ''}</Td>
                <Td className={`text-right font-semibold tabular-nums ${a.balance < 0 ? 'text-red-600' : ''}`}>{formatRs(a.balance)}</Td>
                <Td className="whitespace-nowrap text-right">
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setStatement(a)}><FileText size={14} />Statement</Button>
                  <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(a)} aria-label={`Edit ${a.name}`}><Pencil size={15} /></Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <h2 className="mt-8 mb-3 font-semibold">Money moved, added or taken out</h2>
      <div className="mb-3"><DateRangeFilter value={range} onChange={setRange} /></div>
      <ErrorBox message={transfers.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Date</Th><Th>From</Th><Th>To</Th><Th className="text-right">Amount</Th><Th>Note</Th><Th>By</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {transfers.data?.map((t) => (
              <tr key={t.id} className={t.voidedAt ? 'text-stone-400' : ''}>
                <Td>{formatDay(t.date)}</Td><Td>{t.fromName ?? <span className="text-stone-500">Owner (added)</span>}</Td><Td>{t.toName ?? <span className="text-stone-500">Owner (taken out)</span>}</Td>
                <Td className="text-right font-medium tabular-nums">{formatRs(t.amount)}</Td><Td className="text-stone-600">{t.note}</Td><Td className="text-stone-500">{t.createdBy}</Td>
                <Td className="whitespace-nowrap text-right">{t.voidedAt ? <Badge tone="red">Void</Badge> : <>
                  <Button variant="ghost" className="px-2 py-1" onClick={() => setMoving(t)} aria-label="Edit"><Pencil size={15} /></Button>
                  <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => setVoiding(t)} aria-label="Void"><Ban size={15} /></Button>
                </>}</Td>
              </tr>
            ))}
          </tbody>
        </table>
        {transfers.data && !transfers.data.length && <Empty>Nothing in this period.</Empty>}
      </Card>

      {editing && <AccountDialog acc={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={done} />}
      {statement && <AccountStatementDialog acc={statement} onClose={() => setStatement(null)} />}
      {moving && <TransferDialog tr={moving === 'new' ? null : moving} accounts={list} onClose={() => setMoving(null)} onSaved={done} />}
      {voiding && <VoidDialog title="Void entry" description={`${formatRs(voiding.amount)}. The balances go back to what they were.`} onClose={() => setVoiding(null)}
        onConfirm={async (reason) => { await api('transfers.void', { id: voiding.id, reason }); done() }} />}
    </div>
  )
}

function AccountDialog({ acc, onClose, onSaved }: { acc: Account | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: acc?.name ?? '', accountNo: acc?.accountNo ?? '', openingBalance: acc?.openingBalance ?? 0, isActive: acc?.isActive ?? true })
  const { busy, error, run } = useAction()
  const cash = acc?.kind === 'cash'
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api('accounts.save', { id: acc?.id, ...f }); onSaved() }) }
  return (
    <Modal title={acc ? `Edit ${acc.name}` : 'Add bank'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={cash ? 'Name' : 'Bank name'} hint={cash ? undefined : 'e.g. Meezan Bank, HBL, Easypaisa, JazzCash'}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          {!cash && <Field label="Account number (optional)"><Input value={f.accountNo} onChange={(e) => setF({ ...f, accountNo: e.target.value })} /></Field>}
          <Field label="Opening balance (Rs)" hint={cash ? 'Cash in the drawer when you started' : 'Money in the bank when you started'}><MoneyInput value={f.openingBalance} onChange={(v) => setF({ ...f, openingBalance: v ?? 0 })} allowNegative /></Field>
        </div>
        {!cash && acc && <Toggle checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" hint="Turn off if you no longer use this bank. Its old records stay." />}
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}

type MoveKind = 'transfer' | 'in' | 'out'

function TransferDialog({ tr, accounts, onClose, onSaved }: { tr: Transfer | null; accounts: Account[]; onClose: () => void; onSaved: () => void }) {
  const usable = accounts.filter((a) => a.isActive || a.id === tr?.fromId || a.id === tr?.toId)
  const cashId = accounts.find((a) => a.kind === 'cash')?.id ?? null
  const [kind, setKind] = useState<MoveKind>(tr ? (tr.fromId === null ? 'in' : tr.toId === null ? 'out' : 'transfer') : usable.length > 1 ? 'transfer' : 'in')
  const [from, setFrom] = useState<number | null>(tr?.fromId ?? cashId)
  const [to, setTo] = useState<number | null>(tr?.toId ?? usable.find((a) => a.kind === 'bank')?.id ?? cashId)
  const [date, setDate] = useState(tr?.date ?? today())
  const [amount, setAmount] = useState<number | null>(tr?.amount ?? null)
  const [note, setNote] = useState(tr?.note ?? '')
  const { busy, error, setError, run, duplicate } = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!amount) return setError('Enter the amount')
    void run(async () => {
      await api('transfers.save', { id: tr?.id, date, fromId: kind === 'in' ? null : from, toId: kind === 'out' ? null : to, amount, note, allowDuplicate: duplicate })
      onSaved()
    })
  }
  const pick = (value: number | null, set: (id: number) => void) => (
    <Select value={value ?? ''} onChange={(e) => set(Number(e.target.value))}>{usable.map((a) => <option key={a.id} value={a.id}>{a.name} — {formatRs(a.balance)}</option>)}</Select>
  )
  const kinds: [MoveKind, string][] = [['transfer', 'Between accounts'], ['in', 'Add money'], ['out', 'Take money out']]
  return (
    <Modal title={tr ? 'Edit entry' : 'Move money'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex gap-2">{kinds.map(([k, label]) => <Button key={k} type="button" variant={kind === k ? 'primary' : 'secondary'} className="flex-1 px-2" onClick={() => setKind(k)}>{label}</Button>)}</div>
        <p className="text-xs text-stone-500">{kind === 'transfer' ? 'For example, cash deposited into the bank.' : kind === 'in' ? 'Your own money put into the business.' : 'Money you took for yourself. Not for expenses or supplier payments: those have their own pages.'}</p>
        <div className="grid grid-cols-2 gap-3">
          {kind !== 'in' && <Field label="From">{pick(from, setFrom)}</Field>}
          {kind !== 'out' && <Field label="To">{pick(to, setTo)}</Field>}
          <Field label="Amount (Rs)"><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        </div>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}

function AccountStatementDialog({ acc, onClose }: { acc: Account; onClose: () => void }) {
  const [range, setRange] = useState(lastDays(30))
  const st = useLoad(() => api('accounts.statement', { id: acc.id, ...range }), [range.from, range.to])
  return (
    <Modal title={`Statement — ${acc.name}`} onClose={onClose} width="max-w-4xl">
      <div className="space-y-4">
        <DateRangeFilter value={range} onChange={setRange} />
        <ErrorBox message={st.error} />
        {st.data && (
          <>
            <div className="max-h-[55vh] overflow-y-auto rounded border border-stone-200">
              <table className="report w-full text-sm">
                <thead className="sticky top-0 bg-stone-50"><tr><Th>Date</Th><Th>What</Th><Th>Details</Th><Th className="text-right">In</Th><Th className="text-right">Out</Th><Th className="text-right">Balance</Th></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  <tr className="bg-stone-50 text-stone-500"><Td className="py-1.5" /><Td className="py-1.5">Balance brought forward</Td><Td /><Td /><Td /><Td className="py-1.5 text-right font-medium">{formatRs(st.data.opening)}</Td></tr>
                  {st.data.rows.map((r) => (
                    <tr key={r.id}>
                      <Td className="py-1.5">{formatDay(r.date)}</Td><Td className="py-1.5">{r.what}</Td><Td className="py-1.5 text-stone-500">{r.ref}</Td>
                      <Td className="py-1.5 text-right tabular-nums text-emerald-700">{r.moneyIn ? formatRs(r.moneyIn) : ''}</Td><Td className="py-1.5 text-right tabular-nums text-red-600">{r.moneyOut ? formatRs(r.moneyOut) : ''}</Td>
                      <Td className="py-1.5 text-right font-medium tabular-nums">{formatRs(r.balance)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-right text-lg font-semibold">Balance: {formatRs(st.data.closing)}</div>
          </>
        )}
      </div>
    </Modal>
  )
}
