import { QTY_SCALE, type DateRange, type Purchase, type PurchaseInput, type Sale, type SaleInput, type SaleListRow } from '@shared/api'
import { localDate } from '@shared/dates'
import { audit, getDb, nowIso, tx } from '../db/database'
import { getSetting } from './admin'
import { checkParts, partsOf, setEntries, sumParts, voidEntries } from './accounts'
import { AppError, assert, date, DuplicateError, hasPermission, int, money, text } from './core'
import { customerBalance } from './parties'
import { explode } from './recipes'
import { addMovement, avgCostOf, recomputeCost, removeMovements, stockOf } from './stock'

const lineAmount = (qty: number, price: number): number => Math.round((qty * price) / QTY_SCALE)
const nextNo = (table: 'sales' | 'purchases'): number => (getDb().prepare(`SELECT COALESCE(MAX(no), 0) + 1 AS n FROM ${table}`).get() as { n: number }).n
const fmtQty = (q: number): string => String(q / QTY_SCALE)

// ================================================================= purchases

export function getPurchase(id: number): Purchase {
  const r = getDb().prepare(`SELECT p.*, s.name AS supplier_name, u.full_name AS by_name FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
                               LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ?`).get(id) as Record<string, never> | undefined
  assert(r, 'Purchase not found')
  return mapPurchase(r, linesOfPurchase(id))
}

function linesOfPurchase(id: number) {
  return (getDb().prepare(`SELECT l.item_id, i.name, u.short, l.qty, l.unit_cost, l.amount FROM purchase_lines l JOIN items i ON i.id = l.item_id JOIN units u ON u.id = i.unit_id
                             WHERE l.purchase_id = ? ORDER BY l.id`).all(id) as Record<string, never>[])
    .map((l) => ({ itemId: l['item_id'], itemName: l['name'], unitShort: l['short'], qty: l['qty'], unitCost: l['unit_cost'], amount: l['amount'] }))
}

const mapPurchase = (r: Record<string, never>, lines: Purchase['lines']): Purchase => ({
  id: r['id'], no: r['no'], date: r['date'], supplierId: r['supplier_id'], supplierName: r['supplier_name'], billNo: r['bill_no'], total: r['total'], paid: r['paid'], payments: partsOf('purchase', r['id']),
  note: r['note'], voidedAt: r['voided_at'], voidReason: r['void_reason'], createdBy: r['by_name'], createdAt: r['created_at'], lines
})

export function listPurchases(a: DateRange & { supplierId?: number }): Purchase[] {
  const rows = getDb().prepare(`SELECT p.*, s.name AS supplier_name, u.full_name AS by_name FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
                                  LEFT JOIN users u ON u.id = p.created_by WHERE p.date BETWEEN ? AND ? AND (? IS NULL OR p.supplier_id = ?) ORDER BY p.date DESC, p.no DESC`)
    .all(a.from, a.to, a.supplierId ?? null, a.supplierId ?? null) as Record<string, never>[]
  return rows.map((r) => mapPurchase(r, linesOfPurchase(r['id'])))
}

export function lastPurchaseCost(itemId: number): number | null {
  const r = getDb().prepare(`SELECT l.unit_cost FROM purchase_lines l JOIN purchases p ON p.id = l.purchase_id WHERE l.item_id = ? AND p.voided_at IS NULL ORDER BY p.date DESC, p.id DESC LIMIT 1`).get(itemId) as { unit_cost: number } | undefined
  return r?.unit_cost ?? null
}

export function savePurchase(actor: number, a: PurchaseInput): Purchase {
  const day = date(a.date)
  const supplierId = a.supplierId ?? null
  if (supplierId) assert(getDb().prepare('SELECT 1 FROM suppliers WHERE id = ?').get(supplierId), 'Choose a supplier')
  assert(Array.isArray(a.lines) && a.lines.length > 0, 'Add at least one item')
  const seen = new Set<number>()
  const lines = a.lines.map((l, i) => {
    const it = getDb().prepare('SELECT name, kind FROM items WHERE id = ?').get(l.itemId) as { name: string; kind: string } | undefined
    assert(it, `Choose the item on line ${i + 1}`)
    assert(it.kind !== 'dish', `${it.name} is a dish made from a recipe. Buy its ingredients instead.`)
    const qty = int(l.qty, `Quantity of ${it.name}`, { min: 1, max: 1e12 })
    const unitCost = money(l.unitCost, `Cost of ${it.name}`)
    assert(!seen.has(l.itemId), `${it.name} is on this purchase twice. Put it on one line.`)
    seen.add(l.itemId)
    let amount = lineAmount(qty, unitCost)
    if (l.amount !== undefined) {
      const typed = money(l.amount, `Total of ${it.name}`)
      assert(Math.abs(typed - amount) <= qty / QTY_SCALE / 2 + 1, `The total of ${it.name} does not match its quantity and price`)
      amount = typed
    }
    return { itemId: l.itemId, qty, unitCost, amount }
  })
  const total = lines.reduce((s, l) => s + l.amount, 0)
  const parts = checkParts(a.payments, 'purchase', a.id)
  const paid = sumParts(parts)
  assert(paid <= total, 'Amount paid cannot be more than the bill total')
  if (!supplierId) assert(paid === total, 'Without a supplier the purchase must be fully paid. Choose a supplier to buy on credit.')
  const billNo = text(a.billNo, 'Bill number', 40, false)
  const note = text(a.note, 'Note', 300, false)
  if (supplierId && billNo) {
    const same = getDb().prepare('SELECT no FROM purchases WHERE supplier_id = ? AND bill_no = ? COLLATE NOCASE AND voided_at IS NULL AND id <> ?').get(supplierId, billNo, a.id ?? 0) as { no: number } | undefined
    assert(!same, `Bill ${billNo} of this supplier is already entered as purchase #${same?.no}`)
  } else if (!a.id && !a.allowDuplicate) {
    const same = getDb().prepare('SELECT no FROM purchases WHERE date = ? AND supplier_id IS ? AND total = ? AND voided_at IS NULL').get(day, supplierId, total) as { no: number } | undefined
    if (same) throw new DuplicateError(`Purchase #${same.no} on this date has the same supplier and total. If this is really a second one, press Save again.`)
  }

  const id = tx(() => {
    let id = a.id
    const touched: number[] = []
    if (id) {
      const before = getPurchase(id)
      assert(!before.voidedAt, 'This purchase has been voided')
      touched.push(...removeMovements('purchase', id))
      getDb().prepare('DELETE FROM purchase_lines WHERE purchase_id = ?').run(id)
      getDb().prepare('UPDATE purchases SET date = ?, supplier_id = ?, bill_no = ?, total = ?, paid = ?, note = ?, updated_at = ? WHERE id = ?')
        .run(day, supplierId, billNo, total, paid, note, nowIso(), id)
    } else {
      id = Number(getDb().prepare('INSERT INTO purchases (no, date, supplier_id, bill_no, total, paid, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(nextNo('purchases'), day, supplierId, billNo, total, paid, note, actor, nowIso(), nowIso()).lastInsertRowid)
    }
    for (const l of lines) {
      getDb().prepare('INSERT INTO purchase_lines (purchase_id, item_id, qty, unit_cost, amount) VALUES (?, ?, ?, ?, ?)').run(id, l.itemId, l.qty, l.unitCost, l.amount)
      addMovement(l.itemId, day, l.qty, l.unitCost, 'purchase', id)
      touched.push(l.itemId)
    }
    setEntries('purchase', id, day, parts, -1)
    recomputeCost(touched)
    audit(actor, a.id ? 'Purchase edited' : 'Purchase entered', 'purchases', id, `Total ${total / 100}, paid ${paid / 100}`)
    return id
  })
  return getPurchase(id)
}

export function voidPurchase(actor: number, id: number, reason: string): void {
  const why = text(reason, 'Reason', 300)
  tx(() => {
    const p = getPurchase(id)
    assert(!p.voidedAt, 'Already voided')
    getDb().prepare('UPDATE purchases SET voided_at = ?, void_reason = ? WHERE id = ?').run(nowIso(), why, id)
    recomputeCost(removeMovements('purchase', id))
    voidEntries('purchase', id)
    audit(actor, 'Purchase voided', 'purchases', id, `#${p.no}: ${why}`)
  })
}

// ================================================================= sales

const SALE_SQL = `SELECT s.*, c.name AS customer_name, u.full_name AS by_name, (SELECT COALESCE(SUM(l.cost), 0) FROM sale_lines l WHERE l.sale_id = s.id) AS cost
                    FROM sales s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN users u ON u.id = s.created_by`

export function getSale(id: number): Sale {
  const r = getDb().prepare(`${SALE_SQL} WHERE s.id = ?`).get(id) as Record<string, never> | undefined
  assert(r, 'Sale not found')
  const lines = (getDb().prepare(`SELECT l.*, u.short FROM sale_lines l JOIN items i ON i.id = l.item_id JOIN units u ON u.id = i.unit_id WHERE l.sale_id = ? ORDER BY l.id`).all(id) as Record<string, never>[])
    .map((l) => ({ itemId: l['item_id'], name: l['name'], unitShort: l['short'], qty: l['qty'], price: l['price'], amount: l['amount'], cost: l['cost'] }))
  const payments = partsOf('sale', id)
  const cash = sumParts(payments.filter((p) => p.kind === 'cash'))
  return {
    id: r['id'], no: r['no'], date: r['date'], at: r['at'], customerId: r['customer_id'], customerName: r['customer_name'],
    subtotal: r['subtotal'], discount: r['discount'], tax: r['tax'], total: r['total'], payments, paid: r['paid'],
    received: r['received'], change: Math.max(0, r['received'] - cash), note: r['note'], cost: r['cost'],
    voidedAt: r['voided_at'], voidReason: r['void_reason'], createdBy: r['by_name'], lines
  }
}

export function listSales(a: DateRange & { search?: string }): SaleListRow[] {
  const q = (a.search ?? '').trim()
  const num = /^\d+$/.test(q) ? Number(q) : null
  const rows = getDb().prepare(`SELECT s.id, s.no, s.date, s.at, c.name AS customer_name, s.total, s.paid, s.voided_at, u.full_name AS by_name,
                                       (SELECT COUNT(*) FROM sale_lines l WHERE l.sale_id = s.id) AS n
                                  FROM sales s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN users u ON u.id = s.created_by
                                 WHERE ${num !== null ? 's.no = @num' : 's.date BETWEEN @from AND @to'}
                                   AND (@q = '' OR @num IS NOT NULL OR c.name LIKE '%' || @q || '%' OR EXISTS (SELECT 1 FROM sale_lines l WHERE l.sale_id = s.id AND l.name LIKE '%' || @q || '%'))
                                 ORDER BY s.no DESC LIMIT 2000`).all({ from: a.from, to: a.to, q, num }) as Record<string, never>[]
  return rows.map((r) => ({
    id: r['id'], no: r['no'], date: r['date'], at: r['at'], customerName: r['customer_name'], itemCount: r['n'], total: r['total'],
    payments: partsOf('sale', r['id']), paid: r['paid'], voidedAt: r['voided_at'], createdBy: r['by_name']
  }))
}

interface PreparedLine { itemId: number; name: string; qty: number; price: number; amount: number; cost: number; uses: Map<number, number>; costs: Map<number, number> }

function prepareLines(input: SaleInput['lines'], editing: boolean): PreparedLine[] {
  assert(Array.isArray(input) && input.length > 0, 'Add at least one item to the bill')
  const canChangePrice = hasPermission('sales.price_change')
  return input.map((l) => {
    const it = getDb().prepare('SELECT id, name, kind, is_prep, sale_price, is_active FROM items WHERE id = ?').get(l.itemId) as
      { id: number; is_prep: number; name: string; kind: string; sale_price: number; is_active: number } | undefined
    assert(it, 'An item on the bill no longer exists')
    assert(it.kind !== 'ingredient', `${it.name} is an ingredient and cannot be sold. Change it to a ready item to sell it.`)
    assert(!it.is_prep, `${it.name} is a kitchen batch and cannot be sold by itself`)
    assert(it.is_active || editing, `${it.name} is not on sale any more`)
    const qty = int(l.qty, `Quantity of ${it.name}`, { min: 1, max: 1e9 })
    const price = money(l.price, `Price of ${it.name}`)
    if (price !== it.sale_price && !canChangePrice && !editing) throw new AppError(`You are not allowed to change the price of ${it.name}`)
    const uses = it.kind === 'ready' ? new Map([[it.id, qty]]) : explode(it.id, qty)
    const costs = new Map([...uses].map(([id, q]) => [id, (q * avgCostOf(id)) / QTY_SCALE]))
    const cost = Math.round([...costs.values()].reduce((s, c) => s + c, 0))
    return { itemId: it.id, name: it.name, qty, price, amount: lineAmount(qty, price), cost, uses, costs }
  })
}

export function saveSale(actor: number, a: SaleInput): Sale {
  const editing = !!a.id
  const lines = prepareLines(a.lines, editing)
  const subtotal = lines.reduce((s, l) => s + l.amount, 0)
  const discount = money(a.discount ?? 0, 'Discount')
  assert(discount <= subtotal, 'Discount cannot be more than the bill')
  if (discount > 0 && !editing) assert(hasPermission('sales.price_change'), 'You are not allowed to give discounts')
  const taxPct = Number(getSetting<number>('sales.tax_percent') ?? 0)
  const tax = Math.round(((subtotal - discount) * taxPct) / 100)
  const total = subtotal - discount + tax
  const customerId = a.customerId ?? null
  let customer: { name: string; credit_limit: number; is_active: number } | undefined
  if (customerId) {
    customer = getDb().prepare('SELECT name, credit_limit, is_active FROM customers WHERE id = ?').get(customerId) as typeof customer
    assert(customer, 'Customer not found')
  }
  const parts = checkParts(a.payments, 'sale', a.id)
  const paid = sumParts(parts)
  assert(paid <= total, 'The payment is more than the bill total')
  if (paid < total) assert(customer, 'The bill is not fully paid. Choose the customer to put the rest on their khata.')
  const cashPart = sumParts(parts.filter((p) => p.kind === 'cash'))
  const received = cashPart > 0 ? money(a.received ?? 0, 'Cash received') : 0
  if (received > 0) assert(received >= cashPart, 'Cash received is less than the cash to pay')
  const note = text(a.note ?? '', 'Note', 300, false)
  const day = a.date ? date(a.date) : localDate()

  const id = tx(() => {
    let id = a.id
    const touched: number[] = []
    if (id) {
      const before = getSale(id)
      assert(!before.voidedAt, 'This sale has been voided')
      touched.push(...removeMovements('sale', id))
      getDb().prepare('DELETE FROM sale_lines WHERE sale_id = ?').run(id)
    }
    // Credit limit (checked against the balance without this bill).
    if (paid < total && customer && customer.credit_limit > 0) {
      const old = id ? getDb().prepare('SELECT total - paid AS d FROM sales WHERE id = ? AND customer_id = ?').get(id, customerId) as { d: number } | undefined : undefined
      const balanceBefore = customerBalance(customerId!) - (old?.d ?? 0)
      assert(balanceBefore + (total - paid) <= customer.credit_limit,
        `${customer.name}'s khata would go over the credit limit of Rs ${(customer.credit_limit / 100).toLocaleString()} (now Rs ${(balanceBefore / 100).toLocaleString()})`)
    }
    // Stock check, if the owner does not allow selling below zero.
    if (!getSetting<boolean>('sales.allow_no_stock')) {
      const need = new Map<number, number>()
      for (const l of lines) for (const [item, q] of l.uses) need.set(item, (need.get(item) ?? 0) + q)
      for (const [item, q] of need) {
        const have = stockOf(item)
        if (have < q) {
          const n = getDb().prepare('SELECT i.name, u.short FROM items i JOIN units u ON u.id = i.unit_id WHERE i.id = ?').get(item) as { name: string; short: string }
          throw new AppError(`Not enough ${n.name} in stock: need ${fmtQty(q)} ${n.short}, have ${fmtQty(have)} ${n.short}`)
        }
      }
    }
    if (id) {
      getDb().prepare(`UPDATE sales SET date = ?, customer_id = ?, subtotal = ?, discount = ?, tax = ?, total = ?, paid = ?, received = ?, note = ?, updated_at = ? WHERE id = ?`)
        .run(day, customerId, subtotal, discount, tax, total, paid, received, note, nowIso(), id)
    } else {
      id = Number(getDb().prepare(`INSERT INTO sales (no, date, at, customer_id, subtotal, discount, tax, total, paid, received, note, created_by, created_at, updated_at)
                                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(nextNo('sales'), day, nowIso(), customerId, subtotal, discount, tax, total, paid, received, note, actor, nowIso(), nowIso()).lastInsertRowid)
    }
    for (const l of lines) {
      const lineId = Number(getDb().prepare('INSERT INTO sale_lines (sale_id, item_id, name, qty, price, amount, cost) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, l.itemId, l.name, l.qty, l.price, l.amount, l.cost).lastInsertRowid)
      for (const [item, q] of l.uses) { addMovement(item, day, -q, null, 'sale', id, { lineId, cost: l.costs.get(item) || null }); touched.push(item) }
    }
    setEntries('sale', id, day, parts, 1)
    if (editing) recomputeCost(touched)
    if (editing) audit(actor, 'Sale edited', 'sales', id, `Total ${total / 100}`)
    return id
  })
  return getSale(id)
}

export function voidSale(actor: number, id: number, reason: string): void {
  const why = text(reason, 'Reason', 300)
  tx(() => {
    const s = getSale(id)
    assert(!s.voidedAt, 'Already voided')
    getDb().prepare('UPDATE sales SET voided_at = ?, void_reason = ? WHERE id = ?').run(nowIso(), why, id)
    recomputeCost(removeMovements('sale', id))
    voidEntries('sale', id)
    audit(actor, 'Sale voided', 'sales', id, `Bill #${s.no} (Rs ${s.total / 100}): ${why}`)
  })
}

