import type { Customer, CustomerInput, DateRange, Expense, ExpenseInput, PartyType, Payment, PaymentInput, Statement, StatementRow, Supplier, SupplierInput } from '@shared/api'
import { audit, getDb, nowIso, tx } from '../db/database'
import { checkParts, partsOf, setEntries, sumParts, voidEntries } from './accounts'
import { assert, date, DuplicateError, money, nameText, text } from './core'

/** Warns when another customer / supplier already has this phone number. */
function checkPhone(table: 'customers' | 'suppliers', phone: string, a: { id?: number; allowDuplicate?: boolean }): void {
  if (a.allowDuplicate) return
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 6) return
  const other = (getDb().prepare(`SELECT name, phone FROM ${table} WHERE id <> ? AND phone <> ''`).all(a.id ?? 0) as { name: string; phone: string }[])
    .find((r) => r.phone.replace(/\D/g, '') === digits)
  if (other) throw new DuplicateError(`${other.name} already has this phone number. If this is really someone else, press Save again.`)
}

// ---------------------------------------------------------------- balances

/** What the canteen owes the supplier (positive = we owe). */
const SUPPLIER_BAL = `s.opening_balance
  + COALESCE((SELECT SUM(p.total - p.paid) FROM purchases p WHERE p.supplier_id = s.id AND p.voided_at IS NULL), 0)
  - COALESCE((SELECT SUM(y.amount) FROM payments y WHERE y.party_type = 'supplier' AND y.party_id = s.id AND y.voided_at IS NULL), 0)`

/** What the customer owes the canteen (positive = they owe). */
const CUSTOMER_BAL = `c.opening_balance
  + COALESCE((SELECT SUM(x.total - x.paid) FROM sales x WHERE x.customer_id = c.id AND x.voided_at IS NULL), 0)
  - COALESCE((SELECT SUM(y.amount) FROM payments y WHERE y.party_type = 'customer' AND y.party_id = c.id AND y.voided_at IS NULL), 0)`

// ---------------------------------------------------------------- suppliers

export function listSuppliers(includeInactive = false): Supplier[] {
  return (getDb().prepare(`SELECT s.*, ${SUPPLIER_BAL} AS balance FROM suppliers s ${includeInactive ? '' : 'WHERE s.is_active = 1'} ORDER BY s.is_active DESC, s.name`).all() as Record<string, never>[])
    .map((r) => ({ id: r['id'], name: r['name'], phone: r['phone'], address: r['address'], openingBalance: r['opening_balance'], notes: r['notes'], isActive: !!r['is_active'], balance: r['balance'] }))
}

export function saveSupplier(actor: number, a: SupplierInput): Supplier {
  const name = nameText(a.name, 'Supplier name', 100)
  const phone = text(a.phone, 'Phone', 40, false)
  const address = text(a.address, 'Address', 200, false)
  const notes = text(a.notes, 'Notes', 500, false)
  const opening = money(a.openingBalance ?? 0, 'Opening balance', true)
  assert(!getDb().prepare('SELECT 1 FROM suppliers WHERE name = ? AND id <> ?').get(name, a.id ?? 0), 'A supplier with that name already exists')
  checkPhone('suppliers', phone, a)
  const id = tx(() => {
    if (a.id) {
      getDb().prepare('UPDATE suppliers SET name = ?, phone = ?, address = ?, opening_balance = ?, notes = ?, is_active = ? WHERE id = ?').run(name, phone, address, opening, notes, a.isActive ? 1 : 0, a.id)
      audit(actor, 'Supplier updated', 'suppliers', a.id, name)
      return a.id
    }
    const id = Number(getDb().prepare('INSERT INTO suppliers (name, phone, address, opening_balance, notes, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(name, phone, address, opening, notes, a.isActive ? 1 : 0, nowIso()).lastInsertRowid)
    audit(actor, 'Supplier added', 'suppliers', id, name)
    return id
  })
  return listSuppliers(true).find((s) => s.id === id)!
}

// ---------------------------------------------------------------- customers

export function listCustomers(includeInactive = false): Customer[] {
  return (getDb().prepare(`SELECT c.*, ${CUSTOMER_BAL} AS balance FROM customers c ${includeInactive ? '' : 'WHERE c.is_active = 1'} ORDER BY c.is_active DESC, c.name`).all() as Record<string, never>[])
    .map((r) => ({
      id: r['id'], name: r['name'], phone: r['phone'], type: r['type'], creditLimit: r['credit_limit'], openingBalance: r['opening_balance'],
      notes: r['notes'], isActive: !!r['is_active'], balance: r['balance']
    }))
}

export const customerBalance = (id: number): number =>
  (getDb().prepare(`SELECT ${CUSTOMER_BAL} AS b FROM customers c WHERE c.id = ?`).get(id) as { b: number } | undefined)?.b ?? 0

export function saveCustomer(actor: number, a: CustomerInput): Customer {
  const name = nameText(a.name, 'Customer name', 100)
  const phone = text(a.phone, 'Phone', 40, false)
  const type = text(a.type, 'Type', 40, false)
  const notes = text(a.notes, 'Notes', 500, false)
  const limit = money(a.creditLimit ?? 0, 'Credit limit')
  const opening = money(a.openingBalance ?? 0, 'Opening balance', true)
  assert(!getDb().prepare('SELECT 1 FROM customers WHERE name = ? AND id <> ?').get(name, a.id ?? 0), 'A customer with that name already exists')
  checkPhone('customers', phone, a)
  const id = tx(() => {
    if (a.id) {
      getDb().prepare('UPDATE customers SET name = ?, phone = ?, type = ?, credit_limit = ?, opening_balance = ?, notes = ?, is_active = ? WHERE id = ?')
        .run(name, phone, type, limit, opening, notes, a.isActive ? 1 : 0, a.id)
      audit(actor, 'Customer updated', 'customers', a.id, name)
      return a.id
    }
    const id = Number(getDb().prepare('INSERT INTO customers (name, phone, type, credit_limit, opening_balance, notes, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(name, phone, type, limit, opening, notes, a.isActive ? 1 : 0, nowIso()).lastInsertRowid)
    audit(actor, 'Customer added', 'customers', id, name)
    return id
  })
  return listCustomers(true).find((c) => c.id === id)!
}

// ---------------------------------------------------------------- statements

const accountNames = (paymentId: number): string => partsOf('payment', paymentId).map((p) => p.accountName).join(' + ')

type Entry = Omit<StatementRow, 'balance'>

function buildStatement(name: string, openingBalance: number, entries: Entry[], from: string): Statement {
  entries.sort((x, y) => (x.date === y.date ? x.at.localeCompare(y.at) : x.date.localeCompare(y.date)))
  let bal = openingBalance
  let opening = openingBalance
  const rows: StatementRow[] = []
  for (const e of entries) {
    bal += e.debit - e.credit
    if (e.date < from) opening = bal
    else rows.push({ ...e, balance: bal })
  }
  return { name, opening, rows, closing: bal }
}

export function customerStatement(a: { id: number } & DateRange): Statement {
  const c = getDb().prepare('SELECT name, opening_balance FROM customers WHERE id = ?').get(a.id) as { name: string; opening_balance: number } | undefined
  assert(c, 'Customer not found')
  const entries: Entry[] = []
  for (const s of getDb().prepare('SELECT no, date, at, total, paid, note FROM sales WHERE customer_id = ? AND voided_at IS NULL AND date <= ?').all(a.id, a.to) as Record<string, never>[]) {
    entries.push({ date: s['date'], at: s['at'], type: 'Sale', ref: `Bill #${s['no']}`, debit: s['total'], credit: 0, note: s['note'] })
    if (s['paid'] > 0) entries.push({ date: s['date'], at: `${s['at']}z`, type: 'Paid at counter', ref: `Bill #${s['no']}`, debit: 0, credit: s['paid'], note: '' })
  }
  for (const p of getDb().prepare("SELECT id, date, created_at, amount, note FROM payments WHERE party_type = 'customer' AND party_id = ? AND voided_at IS NULL AND date <= ?").all(a.id, a.to) as Record<string, never>[]) {
    entries.push({ date: p['date'], at: p['created_at'], type: 'Payment received', ref: `Receipt #${p['id']} (${accountNames(p['id'])})`, debit: 0, credit: p['amount'], note: p['note'] })
  }
  return buildStatement(c.name, c.opening_balance, entries, a.from)
}

export function supplierStatement(a: { id: number } & DateRange): Statement {
  const s = getDb().prepare('SELECT name, opening_balance FROM suppliers WHERE id = ?').get(a.id) as { name: string; opening_balance: number } | undefined
  assert(s, 'Supplier not found')
  const entries: Entry[] = []
  for (const p of getDb().prepare('SELECT no, date, created_at, total, paid, bill_no, note FROM purchases WHERE supplier_id = ? AND voided_at IS NULL AND date <= ?').all(a.id, a.to) as Record<string, never>[]) {
    const ref = `Purchase #${p['no']}${p['bill_no'] ? ` (bill ${p['bill_no']})` : ''}`
    entries.push({ date: p['date'], at: p['created_at'], type: 'Purchase', ref, debit: p['total'], credit: 0, note: p['note'] })
    if (p['paid'] > 0) entries.push({ date: p['date'], at: `${p['created_at']}z`, type: 'Paid with purchase', ref, debit: 0, credit: p['paid'], note: '' })
  }
  for (const p of getDb().prepare("SELECT id, date, created_at, amount, note FROM payments WHERE party_type = 'supplier' AND party_id = ? AND voided_at IS NULL AND date <= ?").all(a.id, a.to) as Record<string, never>[]) {
    entries.push({ date: p['date'], at: p['created_at'], type: 'Payment made', ref: `Payment #${p['id']} (${accountNames(p['id'])})`, debit: 0, credit: p['amount'], note: p['note'] })
  }
  return buildStatement(s.name, s.opening_balance, entries, a.from)
}

// ---------------------------------------------------------------- payments

const PAY_SQL = `SELECT y.*, CASE y.party_type WHEN 'customer' THEN (SELECT name FROM customers WHERE id = y.party_id) ELSE (SELECT name FROM suppliers WHERE id = y.party_id) END AS party_name,
                        u.full_name AS by_name FROM payments y LEFT JOIN users u ON u.id = y.created_by`
const mapPay = (r: Record<string, never>): Payment => ({
  id: r['id'], date: r['date'], partyType: r['party_type'], partyId: r['party_id'], partyName: r['party_name'] ?? '?', amount: r['amount'], payments: partsOf('payment', r['id']),
  note: r['note'], voidedAt: r['voided_at'], voidReason: r['void_reason'], createdBy: r['by_name']
})

export function listPayments(a: DateRange & { partyType?: PartyType }): Payment[] {
  return (getDb().prepare(`${PAY_SQL} WHERE y.date BETWEEN ? AND ? AND (? IS NULL OR y.party_type = ?) ORDER BY y.date DESC, y.id DESC`)
    .all(a.from, a.to, a.partyType ?? null, a.partyType ?? null) as Record<string, never>[]).map(mapPay)
}

const getPayment = (id: number): Payment => {
  const r = getDb().prepare(`${PAY_SQL} WHERE y.id = ?`).get(id) as Record<string, never> | undefined
  assert(r, 'Payment not found')
  return mapPay(r)
}

export function savePayment(actor: number, a: PaymentInput): Payment {
  const day = date(a.date)
  assert(a.partyType === 'customer' || a.partyType === 'supplier', 'Choose who the payment is with')
  const table = a.partyType === 'customer' ? 'customers' : 'suppliers'
  const party = getDb().prepare(`SELECT name FROM ${table} WHERE id = ?`).get(a.partyId) as { name: string } | undefined
  assert(party, `Choose the ${a.partyType}`)
  const amount = money(a.amount, 'Amount')
  assert(amount > 0, 'Enter the amount')
  const parts = checkParts(a.payments, 'payment', a.id)
  assert(sumParts(parts) === amount, 'The cash and bank parts must add up to the amount')
  const note = text(a.note, 'Note', 300, false)
  if (!a.id && !a.allowDuplicate && getDb().prepare('SELECT 1 FROM payments WHERE date = ? AND party_type = ? AND party_id = ? AND amount = ? AND voided_at IS NULL').get(day, a.partyType, a.partyId, amount)) {
    throw new DuplicateError(`A payment of the same amount with ${party.name} is already recorded on this date. If this is really a second one, press Save again.`)
  }
  const sign = a.partyType === 'customer' ? 1 : -1
  const id = tx(() => {
    if (a.id) {
      const before = getPayment(a.id)
      assert(!before.voidedAt, 'This payment has been voided')
      getDb().prepare('UPDATE payments SET date = ?, party_type = ?, party_id = ?, amount = ?, note = ? WHERE id = ?').run(day, a.partyType, a.partyId, amount, note, a.id)
      setEntries('payment', a.id, day, parts, sign)
      audit(actor, 'Payment edited', 'payments', a.id, `${party.name}: ${amount / 100}`)
      return a.id
    }
    const id = Number(getDb().prepare('INSERT INTO payments (date, party_type, party_id, amount, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(day, a.partyType, a.partyId, amount, note, actor, nowIso()).lastInsertRowid)
    setEntries('payment', id, day, parts, sign)
    audit(actor, a.partyType === 'customer' ? 'Payment received' : 'Supplier paid', 'payments', id, `${party.name}: ${amount / 100}`)
    return id
  })
  return getPayment(id)
}

export function voidPayment(actor: number, id: number, reason: string): void {
  const why = text(reason, 'Reason', 300)
  tx(() => {
    const p = getPayment(id)
    assert(!p.voidedAt, 'Already voided')
    getDb().prepare('UPDATE payments SET voided_at = ?, void_reason = ? WHERE id = ?').run(nowIso(), why, id)
    voidEntries('payment', id)
    audit(actor, 'Payment voided', 'payments', id, `${p.partyName}: ${why}`)
  })
}

// ---------------------------------------------------------------- expenses

const EXP_SQL = `SELECT e.*, c.name AS category_name, u.full_name AS by_name FROM expenses e JOIN categories c ON c.id = e.category_id LEFT JOIN users u ON u.id = e.created_by`
const mapExp = (r: Record<string, never>): Expense => ({
  id: r['id'], date: r['date'], categoryId: r['category_id'], categoryName: r['category_name'], amount: r['amount'], paidTo: r['paid_to'], payments: partsOf('expense', r['id']),
  note: r['note'], voidedAt: r['voided_at'], voidReason: r['void_reason'], createdBy: r['by_name']
})

export function listExpenses(a: DateRange & { categoryId?: number }): Expense[] {
  return (getDb().prepare(`${EXP_SQL} WHERE e.date BETWEEN ? AND ? AND (? IS NULL OR e.category_id = ?) ORDER BY e.date DESC, e.id DESC`)
    .all(a.from, a.to, a.categoryId ?? null, a.categoryId ?? null) as Record<string, never>[]).map(mapExp)
}

const getExpense = (id: number): Expense => {
  const r = getDb().prepare(`${EXP_SQL} WHERE e.id = ?`).get(id) as Record<string, never> | undefined
  assert(r, 'Expense not found')
  return mapExp(r)
}

export function saveExpense(actor: number, a: ExpenseInput): Expense {
  const day = date(a.date)
  assert(getDb().prepare("SELECT 1 FROM categories WHERE id = ? AND kind = 'expense'").get(a.categoryId), 'Choose an expense category')
  const amount = money(a.amount, 'Amount')
  assert(amount > 0, 'Enter the amount')
  const paidTo = text(a.paidTo, 'Paid to', 100, false)
  const note = text(a.note, 'Note', 300, false)
  const parts = checkParts(a.payments, 'expense', a.id)
  assert(sumParts(parts) === amount, 'The cash and bank parts must add up to the amount')
  if (!a.id && !a.allowDuplicate && getDb().prepare('SELECT 1 FROM expenses WHERE date = ? AND category_id = ? AND amount = ? AND paid_to = ? COLLATE NOCASE AND voided_at IS NULL').get(day, a.categoryId, amount, paidTo)) {
    throw new DuplicateError('The same expense is already recorded on this date. If this is really a second one, press Save again.')
  }
  const id = tx(() => {
    if (a.id) {
      assert(!getExpense(a.id).voidedAt, 'This expense has been voided')
      getDb().prepare('UPDATE expenses SET date = ?, category_id = ?, amount = ?, paid_to = ?, note = ? WHERE id = ?').run(day, a.categoryId, amount, paidTo, note, a.id)
      setEntries('expense', a.id, day, parts, -1)
      audit(actor, 'Expense edited', 'expenses', a.id, `${amount / 100}`)
      return a.id
    }
    const id = Number(getDb().prepare('INSERT INTO expenses (date, category_id, amount, paid_to, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(day, a.categoryId, amount, paidTo, note, actor, nowIso()).lastInsertRowid)
    setEntries('expense', id, day, parts, -1)
    audit(actor, 'Expense added', 'expenses', id, `${amount / 100}`)
    return id
  })
  return getExpense(id)
}

export function voidExpense(actor: number, id: number, reason: string): void {
  const why = text(reason, 'Reason', 300)
  tx(() => {
    assert(!getExpense(id).voidedAt, 'Already voided')
    getDb().prepare('UPDATE expenses SET voided_at = ?, void_reason = ? WHERE id = ?').run(nowIso(), why, id)
    voidEntries('expense', id)
    audit(actor, 'Expense voided', 'expenses', id, why)
  })
}
