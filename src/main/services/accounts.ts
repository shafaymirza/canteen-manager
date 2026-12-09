import type { Account, AccountInput, AccountOption, AccountStatement, DateRange, PaymentPart, PaymentPartView, Transfer, TransferInput } from '@shared/api'
import { localDate } from '@shared/dates'
import { audit, getDb, nowIso, tx } from '../db/database'
import { assert, date, DuplicateError, money, nameText, text } from './core'

export type EntrySource = 'sale' | 'purchase' | 'payment' | 'expense' | 'transfer'

// ---------------------------------------------------------------- payments of a document

/** What a document's payment was made of (amounts always positive). */
export function partsOf(source: EntrySource, sourceId: number): PaymentPartView[] {
  return getDb().prepare(`SELECT e.account_id AS accountId, ABS(e.amount) AS amount, a.name AS accountName, a.kind FROM account_entries e JOIN accounts a ON a.id = e.account_id
                            WHERE e.source = ? AND e.source_id = ? ORDER BY a.kind = 'bank', e.id`).all(source, sourceId) as PaymentPartView[]
}

export const sumParts = (parts: { amount: number }[]): number => parts.reduce((s, p) => s + p.amount, 0)

/** Validates payment parts: real accounts, no zero lines, one line per account. A closed account is allowed only if the document already used it. */
export function checkParts(input: PaymentPart[] | undefined, source: EntrySource, sourceId?: number): PaymentPartView[] {
  assert(Array.isArray(input), 'Choose how it is paid')
  const before = new Set(sourceId ? partsOf(source, sourceId).map((p) => p.accountId) : [])
  const out = new Map<number, PaymentPartView>()
  for (const p of input) {
    const amount = money(p.amount, 'Amount')
    if (amount === 0) continue
    const acc = getDb().prepare('SELECT id, name, kind, is_active FROM accounts WHERE id = ?').get(p.accountId) as { id: number; name: string; kind: 'cash' | 'bank'; is_active: number } | undefined
    assert(acc, 'Choose the bank')
    assert(acc.is_active || before.has(acc.id), `${acc.name} is closed. Choose another account.`)
    const same = out.get(acc.id)
    if (same) same.amount += amount
    else out.set(acc.id, { accountId: acc.id, amount, accountName: acc.name, kind: acc.kind })
  }
  return [...out.values()]
}

/** Replaces a document's entries in the accounts. `sign` is 1 for money coming in, -1 for money going out. */
export function setEntries(source: EntrySource, sourceId: number, day: string, parts: PaymentPart[], sign: 1 | -1): void {
  getDb().prepare('DELETE FROM account_entries WHERE source = ? AND source_id = ?').run(source, sourceId)
  const ins = getDb().prepare('INSERT INTO account_entries (account_id, date, amount, source, source_id) VALUES (?, ?, ?, ?, ?)')
  for (const p of parts) ins.run(p.accountId, day, sign * p.amount, source, sourceId)
}

/** A voided document's entries stay on record but no longer count. */
export function voidEntries(source: EntrySource, sourceId: number): void {
  getDb().prepare('UPDATE account_entries SET voided = 1 WHERE source = ? AND source_id = ?').run(source, sourceId)
}

// ---------------------------------------------------------------- accounts

/** For the payment pickers: names only, no balances. */
export function accountOptions(): AccountOption[] {
  return (getDb().prepare("SELECT id, name, kind, is_active FROM accounts ORDER BY kind = 'bank', is_active DESC, name").all() as Record<string, never>[])
    .map((r) => ({ id: r['id'], name: r['name'], kind: r['kind'], isActive: !!r['is_active'] }))
}

export function listAccounts(): Account[] {
  const today = localDate()
  return (getDb().prepare(`
    SELECT a.*, a.opening_balance + COALESCE((SELECT SUM(e.amount) FROM account_entries e WHERE e.account_id = a.id AND e.voided = 0), 0) AS balance,
           COALESCE((SELECT SUM(e.amount) FROM account_entries e WHERE e.account_id = a.id AND e.voided = 0 AND e.date = @today AND e.amount > 0), 0) AS t_in,
           COALESCE((SELECT -SUM(e.amount) FROM account_entries e WHERE e.account_id = a.id AND e.voided = 0 AND e.date = @today AND e.amount < 0), 0) AS t_out
      FROM accounts a ORDER BY a.kind = 'bank', a.is_active DESC, a.name`).all({ today }) as Record<string, never>[])
    .map((r) => ({
      id: r['id'], name: r['name'], kind: r['kind'], isActive: !!r['is_active'], accountNo: r['account_no'], openingBalance: r['opening_balance'],
      balance: r['balance'], inToday: r['t_in'], outToday: r['t_out']
    }))
}

export function saveAccount(actor: number, a: AccountInput): Account {
  const name = nameText(a.name, 'Bank name', 60)
  const accountNo = text(a.accountNo, 'Account number', 40, false)
  const opening = money(a.openingBalance ?? 0, 'Opening balance', true)
  assert(!getDb().prepare('SELECT 1 FROM accounts WHERE name = ? AND id <> ?').get(name, a.id ?? 0), 'An account with that name already exists')
  const bare = accountNo.replace(/\W/g, '').toLowerCase()
  if (bare) {
    const other = (getDb().prepare("SELECT name, account_no FROM accounts WHERE id <> ? AND account_no <> ''").all(a.id ?? 0) as { name: string; account_no: string }[])
      .find((x) => x.account_no.replace(/\W/g, '').toLowerCase() === bare)
    assert(!other, `${other?.name} already has that account number`)
  }
  const id = tx(() => {
    if (a.id) {
      const before = getDb().prepare('SELECT kind FROM accounts WHERE id = ?').get(a.id) as { kind: string } | undefined
      assert(before, 'Account not found')
      if (before.kind === 'cash') assert(a.isActive, 'The cash account cannot be closed')
      getDb().prepare('UPDATE accounts SET name = ?, account_no = ?, opening_balance = ?, is_active = ? WHERE id = ?').run(name, accountNo, opening, a.isActive ? 1 : 0, a.id)
      audit(actor, 'Account updated', 'accounts', a.id, name)
      return a.id
    }
    const id = Number(getDb().prepare("INSERT INTO accounts (name, kind, account_no, opening_balance, is_active, created_at) VALUES (?, 'bank', ?, ?, ?, ?)")
      .run(name, accountNo, opening, a.isActive ? 1 : 0, nowIso()).lastInsertRowid)
    audit(actor, 'Bank account added', 'accounts', id, name)
    return id
  })
  return listAccounts().find((x) => x.id === id)!
}

// ---------------------------------------------------------------- statement

/** Entries with what each one was. Used by the account statement and the cash & bank book. */
export const ENTRY_SQL = `
  SELECT e.id, e.date, e.account_id, a.name AS account, e.amount,
         CASE e.source
           WHEN 'sale' THEN 'Sale'
           WHEN 'purchase' THEN 'Purchase'
           WHEN 'expense' THEN 'Expense'
           WHEN 'payment' THEN CASE WHEN e.amount > 0 THEN 'Received from customer' ELSE 'Paid to supplier' END
           ELSE CASE WHEN t.from_id IS NULL THEN 'Money added' WHEN t.to_id IS NULL THEN 'Money taken out' ELSE 'Transfer' END
         END AS what,
         CASE e.source
           WHEN 'sale' THEN 'Bill #' || s.no || COALESCE(' — ' || cs.name, '')
           WHEN 'purchase' THEN 'Purchase #' || p.no || COALESCE(' — ' || sp.name, '')
           WHEN 'expense' THEN xc.name || CASE WHEN x.paid_to <> '' THEN ' — ' || x.paid_to ELSE '' END
           WHEN 'payment' THEN COALESCE(cy.name, sy.name, '')
           ELSE CASE WHEN t.from_id IS NULL OR t.to_id IS NULL THEN t.note
                     ELSE CASE WHEN e.amount > 0 THEN 'from ' || tf.name ELSE 'to ' || tt.name END || CASE WHEN t.note <> '' THEN ' — ' || t.note ELSE '' END END
         END AS ref
    FROM account_entries e JOIN accounts a ON a.id = e.account_id
    LEFT JOIN sales s ON e.source = 'sale' AND s.id = e.source_id LEFT JOIN customers cs ON cs.id = s.customer_id
    LEFT JOIN purchases p ON e.source = 'purchase' AND p.id = e.source_id LEFT JOIN suppliers sp ON sp.id = p.supplier_id
    LEFT JOIN expenses x ON e.source = 'expense' AND x.id = e.source_id LEFT JOIN categories xc ON xc.id = x.category_id
    LEFT JOIN payments y ON e.source = 'payment' AND y.id = e.source_id
    LEFT JOIN customers cy ON y.party_type = 'customer' AND cy.id = y.party_id LEFT JOIN suppliers sy ON y.party_type = 'supplier' AND sy.id = y.party_id
    LEFT JOIN account_transfers t ON e.source = 'transfer' AND t.id = e.source_id LEFT JOIN accounts tf ON tf.id = t.from_id LEFT JOIN accounts tt ON tt.id = t.to_id
   WHERE e.voided = 0`

export function accountStatement(a: { id: number } & DateRange): AccountStatement {
  const acc = getDb().prepare(`SELECT a.name, a.opening_balance + COALESCE((SELECT SUM(e.amount) FROM account_entries e WHERE e.account_id = a.id AND e.voided = 0 AND e.date < ?), 0) AS opening
                                 FROM accounts a WHERE a.id = ?`).get(a.from, a.id) as { name: string; opening: number } | undefined
  assert(acc, 'Account not found')
  let balance = acc.opening
  const rows = (getDb().prepare(`${ENTRY_SQL} AND e.account_id = ? AND e.date BETWEEN ? AND ? ORDER BY e.date, e.id`).all(a.id, a.from, a.to) as { id: number; date: string; what: string; ref: string | null; amount: number }[])
    .map((r) => {
      balance += r.amount
      return { id: r.id, date: r.date, what: r.what, ref: r.ref ?? '', moneyIn: Math.max(0, r.amount), moneyOut: Math.max(0, -r.amount), balance }
    })
  return { name: acc.name, opening: acc.opening, rows, closing: balance }
}

// ---------------------------------------------------------------- transfers, money added / taken out

const TR_SQL = `SELECT t.*, f.name AS from_name, o.name AS to_name, u.full_name AS by_name FROM account_transfers t LEFT JOIN accounts f ON f.id = t.from_id
                  LEFT JOIN accounts o ON o.id = t.to_id LEFT JOIN users u ON u.id = t.created_by`
const mapTr = (r: Record<string, never>): Transfer => ({
  id: r['id'], date: r['date'], fromId: r['from_id'], fromName: r['from_name'], toId: r['to_id'], toName: r['to_name'], amount: r['amount'], note: r['note'],
  voidedAt: r['voided_at'], voidReason: r['void_reason'], createdBy: r['by_name']
})

export function listTransfers(a: DateRange): Transfer[] {
  return (getDb().prepare(`${TR_SQL} WHERE t.date BETWEEN ? AND ? ORDER BY t.date DESC, t.id DESC`).all(a.from, a.to) as Record<string, never>[]).map(mapTr)
}

const getTransfer = (id: number): Transfer => {
  const r = getDb().prepare(`${TR_SQL} WHERE t.id = ?`).get(id) as Record<string, never> | undefined
  assert(r, 'Entry not found')
  return mapTr(r)
}

export function saveTransfer(actor: number, a: TransferInput): Transfer {
  const day = date(a.date)
  const amount = money(a.amount, 'Amount')
  assert(amount > 0, 'Enter the amount')
  const fromId = a.fromId ?? null, toId = a.toId ?? null
  assert(fromId || toId, 'Choose the account')
  assert(fromId !== toId, 'Choose two different accounts')
  const before = a.id ? getTransfer(a.id) : null
  assert(!before?.voidedAt, 'This entry has been voided')
  for (const id of [fromId, toId]) {
    if (!id) continue
    const acc = getDb().prepare('SELECT name, is_active FROM accounts WHERE id = ?').get(id) as { name: string; is_active: number } | undefined
    assert(acc, 'Choose the account')
    assert(acc.is_active || id === before?.fromId || id === before?.toId, `${acc.name} is closed. Choose another account.`)
  }
  const note = text(a.note, 'Note', 300, false)
  if (!a.id && !a.allowDuplicate && getDb().prepare('SELECT 1 FROM account_transfers WHERE date = ? AND from_id IS ? AND to_id IS ? AND amount = ? AND voided_at IS NULL').get(day, fromId, toId, amount)) {
    throw new DuplicateError('The same entry is already recorded on this date. If this is really a second one, press Save again.')
  }
  const id = tx(() => {
    let id = a.id
    if (id) getDb().prepare('UPDATE account_transfers SET date = ?, from_id = ?, to_id = ?, amount = ?, note = ? WHERE id = ?').run(day, fromId, toId, amount, note, id)
    else id = Number(getDb().prepare('INSERT INTO account_transfers (date, from_id, to_id, amount, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(day, fromId, toId, amount, note, actor, nowIso()).lastInsertRowid)
    getDb().prepare("DELETE FROM account_entries WHERE source = 'transfer' AND source_id = ?").run(id)
    const ins = getDb().prepare("INSERT INTO account_entries (account_id, date, amount, source, source_id) VALUES (?, ?, ?, 'transfer', ?)")
    if (fromId) ins.run(fromId, day, -amount, id)
    if (toId) ins.run(toId, day, amount, id)
    audit(actor, a.id ? 'Money transfer edited' : 'Money transfer', 'account_transfers', id, `${amount / 100}`)
    return id
  })
  return getTransfer(id)
}

export function voidTransfer(actor: number, id: number, reason: string): void {
  const why = text(reason, 'Reason', 300)
  tx(() => {
    assert(!getTransfer(id).voidedAt, 'Already voided')
    getDb().prepare('UPDATE account_transfers SET voided_at = ?, void_reason = ? WHERE id = ?').run(nowIso(), why, id)
    voidEntries('transfer', id)
    audit(actor, 'Money transfer voided', 'account_transfers', id, why)
  })
}
