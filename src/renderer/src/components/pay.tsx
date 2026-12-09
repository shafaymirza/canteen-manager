import { useEffect, useState } from 'react'
import { BookUser, Landmark, Split, Wallet } from 'lucide-react'
import type { AccountOption } from '@shared/api'
import { formatRs, parseRs, rsText } from '../lib/numbers'
import { banksFor, bankOf, payAmounts, type Pay, type PayMode } from '../lib/pay'
import { Input, Select } from './ui'

const MODES: { mode: PayMode; label: string; icon: typeof Wallet }[] = [
  { mode: 'cash', label: 'Cash', icon: Wallet },
  { mode: 'bank', label: 'Bank', icon: Landmark },
  { mode: 'split', label: 'Cash + Bank', icon: Split },
  { mode: 'credit', label: 'Khata', icon: BookUser }
]

/** Money box that shows `value` unless the user is typing in it. */
function AmountBox({ value, onChange, label }: { value: number; onChange: (paisa: number | null) => void; label: string }) {
  const [text, setText] = useState(rsText(value, true))
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) setText(rsText(value, true)) }, [value, focused])
  return (
    <label className="text-xs text-stone-600">{label}
      <Input value={text} inputMode="decimal" placeholder="0" className={`mt-0.5 py-1.5 ${value < 0 ? 'text-red-600' : ''}`}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value)
          const v = parseRs(e.target.value, { emptyIsZero: true })
          if (v !== null) onChange(v)
        }} />
    </label>
  )
}

/** Choose cash, a bank, or part cash and part bank — and, where `allowCredit`, khata. */
export function PayPicker({ pay, onChange, total, accounts, allowCredit = false }: {
  pay: Pay; onChange: (p: Pay) => void; total: number; accounts: AccountOption[]; allowCredit?: boolean
}) {
  const banks = banksFor(accounts, pay)
  const modes = MODES.filter((m) => allowCredit || m.mode !== 'credit')
  const amounts = payAmounts(pay, total)
  const noBanks = accounts.length > 0 && !banks.length
  const usesBank = pay.mode === 'bank' || pay.mode === 'split' || pay.mode === 'credit'
  return (
    <div className="space-y-2">
      <div className={`grid gap-1.5 ${modes.length === 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {modes.map(({ mode, label, icon: Icon }) => (
          <button type="button" key={mode} aria-pressed={pay.mode === mode}
            onClick={() => onChange({ ...pay, mode, ...(mode !== pay.mode ? { cash: null, bank: null, typed: 'cash' as const } : {}) })}
            className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-md border px-1 py-2 text-xs font-semibold ${pay.mode === mode ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'}`}>
            <Icon size={14} />{label}
          </button>
        ))}
      </div>
      {usesBank && noBanks && pay.mode !== 'credit' && <p className="text-xs text-amber-700">No bank added yet. The owner can add banks in <b>Cash &amp; banks</b>.</p>}
      {usesBank && !noBanks && (
        <label className="block text-xs text-stone-600">Which bank
          <Select value={bankOf(accounts, pay) ?? ''} onChange={(e) => onChange({ ...pay, bankId: Number(e.target.value) })} className="mt-0.5 py-1.5" aria-label="Which bank">
            {banks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.isActive ? '' : ' (closed)'}</option>)}
          </Select>
        </label>
      )}
      {(pay.mode === 'split' || pay.mode === 'credit') && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <AmountBox key={`c${pay.mode}`} label={pay.mode === 'credit' ? 'Paid now in cash (Rs)' : 'In cash (Rs)'} value={amounts.cash} onChange={(v) => onChange({ ...pay, cash: v, typed: 'cash' })} />
            {!noBanks && <AmountBox key={`b${pay.mode}`} label={pay.mode === 'credit' ? 'Paid now by bank (Rs)' : 'By bank (Rs)'} value={amounts.bank} onChange={(v) => onChange({ ...pay, bank: v, typed: 'bank' })} />}
          </div>
          {pay.mode === 'split' && (amounts.cash < 0 || amounts.bank < 0) && <p className="text-xs text-red-600">That is more than the total of {formatRs(total)}.</p>}
          {pay.mode === 'credit' && <p className="text-xs text-amber-700">Goes on khata: <b>{formatRs(total - amounts.cash - amounts.bank)}</b></p>}
        </>
      )}
    </div>
  )
}
