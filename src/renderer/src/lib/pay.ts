import type { AccountOption, PaymentPart } from '@shared/api'

export type PayMode = 'cash' | 'bank' | 'split' | 'credit'

/**
 * How something is paid. In `split` the two amounts always add up to the total: the one typed last is kept and the
 * other is worked out. In `credit` (khata) both are what is paid now, and the rest is owed.
 */
export interface Pay { mode: PayMode; bankId: number | null; cash: number | null; bank: number | null; typed: 'cash' | 'bank' }

export const newPay = (mode: PayMode = 'cash'): Pay => ({ mode, bankId: null, cash: null, bank: null, typed: 'cash' })

const isCash = (accounts: AccountOption[], id: number) => accounts.find((a) => a.id === id)?.kind === 'cash'

/** Loads a saved document's payment for editing. */
export function payFrom(parts: PaymentPart[], due: number, accounts: AccountOption[]): Pay {
  const c = parts.filter((p) => isCash(accounts, p.accountId)).reduce((s, p) => s + p.amount, 0)
  const bankParts = parts.filter((p) => !isCash(accounts, p.accountId))
  const b = bankParts.reduce((s, p) => s + p.amount, 0)
  const mode: PayMode = due > 0 ? 'credit' : c && b ? 'split' : b ? 'bank' : 'cash'
  return { mode, bankId: bankParts[0]?.accountId ?? null, cash: c || null, bank: b || null, typed: 'cash' }
}

/** Open banks, plus the one already chosen (which may have been closed since). */
export const banksFor = (accounts: AccountOption[], pay: Pay): AccountOption[] => accounts.filter((a) => a.kind === 'bank' && (a.isActive || a.id === pay.bankId))

export const bankOf = (accounts: AccountOption[], pay: Pay): number | null => pay.bankId ?? banksFor(accounts, pay)[0]?.id ?? null

/** The cash and bank amounts for a given total. */
export function payAmounts(p: Pay, total: number): { cash: number; bank: number } {
  switch (p.mode) {
    case 'cash': return { cash: total, bank: 0 }
    case 'bank': return { cash: 0, bank: total }
    case 'credit': return { cash: p.cash ?? 0, bank: p.bank ?? 0 }
    case 'split': return p.typed === 'cash' ? { cash: p.cash ?? 0, bank: total - (p.cash ?? 0) } : { cash: total - (p.bank ?? 0), bank: p.bank ?? 0 }
  }
}

/** The payment parts to save. Throws an Error with a message for the user if something is missing. */
export function payParts(p: Pay, total: number, accounts: AccountOption[]): PaymentPart[] {
  const { cash, bank } = payAmounts(p, total)
  if (cash < 0 || bank < 0) throw new Error('The cash and bank amounts are more than the total')
  if (p.mode === 'split' && (cash === 0 || bank === 0)) throw new Error('Enter how much is paid in cash and how much by bank')
  if (p.mode === 'credit' && cash + bank > total) throw new Error('Paid now is more than the total')
  const out: PaymentPart[] = []
  if (cash > 0) out.push({ accountId: accounts.find((a) => a.kind === 'cash')!.id, amount: cash })
  if (bank > 0) {
    const id = bankOf(accounts, p)
    if (!id) throw new Error('Choose the bank')
    out.push({ accountId: id, amount: bank })
  }
  return out
}
