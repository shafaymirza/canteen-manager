import { QTY_SCALE, type Adjustment, type AdjustmentInput, type AdjustmentReason, type DateRange, type Movement, type StockCountInput, type StockRow, ADJUSTMENT_REASONS, reasonLabel } from '@shared/api'
import { audit, getDb, nowIso, tx } from '../db/database'
import { assert, date, DuplicateError, int, text } from './core'
import { explode } from './recipes'

type Source = 'purchase' | 'sale' | 'adjustment'

// ---------------------------------------------------------------- movements & cost

export function addMovement(itemId: number, day: string, qty: number, unitCost: number | null, source: Source, sourceId: number, sale?: { lineId: number; cost: number | null }): void {
  if (qty === 0) return
  getDb().prepare('INSERT INTO stock_movements (item_id, date, qty, unit_cost, source, source_id, line_id, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(itemId, day, qty, unitCost, source, sourceId, sale?.lineId ?? null, sale?.cost ?? null)
}

/** Deletes a document's movements; returns the items they touched. */
export function removeMovements(source: Source, sourceId: number): number[] {
  const ids = (getDb().prepare('SELECT DISTINCT item_id FROM stock_movements WHERE source = ? AND source_id = ?').all(source, sourceId) as { item_id: number }[]).map((r) => r.item_id)
  getDb().prepare('DELETE FROM stock_movements WHERE source = ? AND source_id = ?').run(source, sourceId)
  return ids
}

export const stockOf = (itemId: number): number =>
  (getDb().prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_movements WHERE item_id = ?').get(itemId) as { q: number }).q

interface CostRow { id: number; qty: number; unit_cost: number | null; source: Source; source_id: number; line_id: number | null; cost: number | null }

/**
 * Moving average cost, replayed over all of the item's movements in date order (a day's purchases before its sales).
 * Stock coming in with a cost (purchases, opening stock) changes the average; stock going out does not.
 *
 * Everything that went out is then given its cost again, so a purchase entered late, or a price corrected later, puts
 * right the cost of the sales and wastage it affects. What went out before any cost was known takes the first one known.
 */
export function recomputeCost(itemIds: Iterable<number>): void {
  const db = getDb()
  const rows = db.prepare('SELECT id, qty, unit_cost, source, source_id, line_id, cost FROM stock_movements WHERE item_id = ? ORDER BY date, unit_cost IS NULL, id')
  const start = db.prepare('SELECT start_cost FROM items WHERE id = ?')
  const updItem = db.prepare('UPDATE items SET avg_cost = ? WHERE id = ?')
  const updMove = db.prepare('UPDATE stock_movements SET cost = ? WHERE id = ?')
  const updAdj = db.prepare("UPDATE adjustments SET value = ? WHERE id = ? AND reason <> 'opening'")
  const updLine = db.prepare('UPDATE sale_lines SET cost = (SELECT COALESCE(ROUND(SUM(m.cost)), 0) FROM stock_movements m WHERE m.line_id = sale_lines.id) WHERE id = ?')
  const lines = new Set<number>()

  const setCost = (m: CostRow, cost: number | null): void => {
    if (m.source === 'purchase' || m.unit_cost !== null) return
    if (m.source === 'sale' && m.line_id === null) return
    if (m.cost === cost || (m.cost !== null && cost !== null && Math.abs(m.cost - cost) < 0.005)) return
    updMove.run(cost, m.id)
    if (m.source === 'sale') lines.add(m.line_id!)
    else updAdj.run(Math.sign(m.qty) * Math.round(cost ?? 0), m.source_id)
  }

  for (const id of new Set(itemIds)) {
    let qty = 0, value = 0
    let avg = (start.get(id) as { start_cost: number } | undefined)?.start_cost ?? 0 // 0 = not known
    const waiting: CostRow[] = []
    for (const m of rows.all(id) as CostRow[]) {
      if (m.unit_cost !== null && m.qty > 0) {
        if (qty <= 0 || avg <= 0) { qty += m.qty; avg = m.unit_cost; value = (qty * avg) / QTY_SCALE }
        else { value += (m.qty * m.unit_cost) / QTY_SCALE; qty += m.qty; avg = (value * QTY_SCALE) / qty }
        if (Math.round(avg) > 0) for (const w of waiting.splice(0)) setCost(w, (Math.abs(w.qty) * Math.round(avg)) / QTY_SCALE)
      } else {
        qty += m.qty
        value = (qty * avg) / QTY_SCALE
        if (Math.round(avg) > 0) setCost(m, (Math.abs(m.qty) * Math.round(avg)) / QTY_SCALE)
        else waiting.push(m)
      }
    }
    for (const w of waiting) setCost(w, null)
    updItem.run(Math.round(avg), id)
  }
  for (const l of lines) updLine.run(l)
}

/**
 * When a dish gets its recipe after it has already been sold: takes the ingredients for those sales out of stock and
 * gives the sales their cost. An ingredient counted since then is left alone, as the count has already charged for it.
 */
export function applyRecipeToPastSales(dishId: number): void {
  const db = getDb()
  const sold = db.prepare(`SELECT l.id, l.qty, s.id AS sale_id, s.date FROM sale_lines l JOIN sales s ON s.id = l.sale_id
    WHERE l.item_id = ? AND s.voided_at IS NULL AND l.cost = 0 AND NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.line_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.source = 'sale' AND m.source_id = s.id AND m.line_id IS NULL)`).all(dishId) as { id: number; qty: number; sale_id: number; date: string }[]
  const counted = db.prepare('SELECT 1 FROM stock_counts WHERE item_id = ? AND date >= ?')
  const touched = new Set<number>()
  for (const l of sold) {
    for (const [item, q] of explode(dishId, l.qty)) {
      if (counted.get(item, l.date)) continue
      addMovement(item, l.date, -q, null, 'sale', l.sale_id, { lineId: l.id, cost: null })
      touched.add(item)
    }
  }
  recomputeCost(touched)
}

export const avgCostOf = (itemId: number): number =>
  (getDb().prepare('SELECT avg_cost FROM items WHERE id = ?').get(itemId) as { avg_cost: number } | undefined)?.avg_cost ?? 0

// ---------------------------------------------------------------- stock levels

export function stockLevels(includeInactive = false): StockRow[] {
  const rows = getDb().prepare(`
    SELECT i.id, i.name, i.kind, c.name AS category, u.short, i.avg_cost, i.reorder_level, i.is_active,
           COALESCE((SELECT SUM(m.qty) FROM stock_movements m WHERE m.item_id = i.id), 0) AS qty
      FROM items i LEFT JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id
     WHERE i.kind <> 'dish' ${includeInactive ? '' : 'AND i.is_active = 1'}
     ORDER BY c.sort, c.name, i.name`).all() as Record<string, never>[]
  return rows.map((r) => {
    const qty: number = r['qty']
    const reorder: number = r['reorder_level']
    return {
      itemId: r['id'], name: r['name'], kind: r['kind'], categoryName: r['category'], unitShort: r['short'],
      qty, avgCost: r['avg_cost'], value: Math.round((Math.max(qty, 0) * r['avg_cost']) / QTY_SCALE), reorderLevel: reorder,
      status: qty <= 0 ? 'out' : reorder > 0 && qty <= reorder ? 'low' : 'ok', isActive: !!r['is_active']
    }
  })
}

export function stockMovements(a: { itemId: number } & DateRange): Movement[] {
  const db = getDb()
  const opening = (db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_movements WHERE item_id = ? AND date < ?').get(a.itemId, a.from) as { q: number }).q
  const rows = db.prepare(`
    SELECT m.id, m.date, m.qty, m.unit_cost, m.source, m.source_id,
           CASE m.source
             WHEN 'purchase' THEN 'Purchase #' || (SELECT p.no FROM purchases p WHERE p.id = m.source_id) || COALESCE(' — ' || (SELECT s.name FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = m.source_id), '')
             WHEN 'sale' THEN 'Sale #' || (SELECT s.no FROM sales s WHERE s.id = m.source_id)
             ELSE (SELECT a.reason || CASE WHEN a.note <> '' THEN ' — ' || a.note ELSE '' END FROM adjustments a WHERE a.id = m.source_id)
           END AS ref
      FROM stock_movements m WHERE m.item_id = ? AND m.date BETWEEN ? AND ? ORDER BY m.date, m.id`).all(a.itemId, a.from, a.to) as Record<string, never>[]
  let bal = opening
  const out: Movement[] = [{ id: 0, date: a.from, qty: 0, unitCost: null, source: 'opening', sourceId: 0, ref: 'Balance brought forward', balance: opening }]
  for (const r of rows) {
    bal += r['qty']
    let ref: string = r['ref'] ?? ''
    if (r['source'] === 'adjustment') { const [reason, ...rest] = ref.split(' — '); ref = [reasonLabel(reason), ...rest].join(' — ') }
    out.push({ id: r['id'], date: r['date'], qty: r['qty'], unitCost: r['unit_cost'], source: r['source'], sourceId: r['source_id'], ref, balance: bal })
  }
  return out
}

// ---------------------------------------------------------------- adjustments (wastage, opening stock, counts)

const ADJ_SQL = `SELECT a.*, i.name AS item_name, un.short, u.full_name AS by_name FROM adjustments a JOIN items i ON i.id = a.item_id
                   JOIN units un ON un.id = i.unit_id LEFT JOIN users u ON u.id = a.created_by`
const mapAdj = (r: Record<string, never>): Adjustment => ({
  id: r['id'], date: r['date'], itemId: r['item_id'], itemName: r['item_name'], unitShort: r['short'], qty: r['qty'], unitCost: r['unit_cost'],
  value: r['value'], reason: r['reason'], note: r['note'], voidedAt: r['voided_at'], voidReason: r['void_reason'], createdBy: r['by_name'], createdAt: r['created_at']
})

export function listAdjustments(a: DateRange & { reason?: AdjustmentReason | 'not_opening' }): Adjustment[] {
  const where = a.reason === 'not_opening' ? "AND a.reason <> 'opening'" : a.reason ? 'AND a.reason = @reason' : ''
  return (getDb().prepare(`${ADJ_SQL} WHERE a.date BETWEEN @from AND @to ${where} ORDER BY a.date DESC, a.id DESC`)
    .all({ from: a.from, to: a.to, reason: a.reason ?? null }) as Record<string, never>[]).map(mapAdj)
}

export const getAdjustment = (id: number): Adjustment => {
  const r = getDb().prepare(`${ADJ_SQL} WHERE a.id = ?`).get(id) as Record<string, never> | undefined
  assert(r, 'Record not found')
  return mapAdj(r)
}

function stockedItem(itemId: number): { id: number; name: string } {
  const it = getDb().prepare('SELECT id, name, kind FROM items WHERE id = ?').get(itemId) as { id: number; name: string; kind: string } | undefined
  assert(it, 'Choose an item')
  assert(it.kind !== 'dish', `${it.name} is a dish made from a recipe and has no stock of its own. Adjust its ingredients instead.`)
  return it
}

export function saveAdjustment(actor: number, a: AdjustmentInput): Adjustment {
  const day = date(a.date)
  const item = stockedItem(a.itemId)
  const qty = int(a.qty, 'Quantity', { min: -1e12, max: 1e12 })
  assert(qty !== 0, 'Quantity cannot be zero')
  const reason = a.reason
  assert(reason === 'opening' || ADJUSTMENT_REASONS.some((r) => r.value === reason), 'Choose a reason')
  const dir = ADJUSTMENT_REASONS.find((r) => r.value === reason)?.direction
  if (dir === 'out') assert(qty < 0, 'This reason takes stock out: enter the quantity as a negative number')
  if (dir === 'in' || reason === 'opening') assert(qty > 0, 'This reason adds stock: the quantity must be more than zero')
  const unitCost = reason === 'opening' ? int(a.unitCost ?? 0, 'Cost', { min: 0 }) : null
  const note = text(a.note, 'Note', 300, false)
  if (reason === 'opening') {
    assert(!getDb().prepare("SELECT 1 FROM adjustments WHERE item_id = ? AND reason = 'opening' AND voided_at IS NULL AND id <> ?").get(item.id, a.id ?? 0),
      `Opening stock of ${item.name} is already entered. Edit that entry instead of adding another.`)
  } else if (reason !== 'count' && !a.id && !a.allowDuplicate
    && getDb().prepare('SELECT 1 FROM adjustments WHERE item_id = ? AND reason = ? AND date = ? AND qty = ? AND voided_at IS NULL').get(item.id, reason, day, qty)) {
    throw new DuplicateError(`The same entry for ${item.name} is already recorded on this date. If this is really a second one, press Save again.`)
  }

  const id = tx(() => {
    let id = a.id
    if (id) {
      const before = getAdjustment(id)
      assert(!before.voidedAt, 'This record has been voided')
      removeMovements('adjustment', id)
      recomputeCost([before.itemId])
    }
    const value = Math.round((qty * (unitCost ?? avgCostOf(item.id))) / QTY_SCALE)
    if (id) {
      getDb().prepare('UPDATE adjustments SET date = ?, item_id = ?, qty = ?, unit_cost = ?, value = ?, reason = ?, note = ? WHERE id = ?')
        .run(day, item.id, qty, unitCost, value, reason, note, id)
    } else {
      id = Number(getDb().prepare('INSERT INTO adjustments (date, item_id, qty, unit_cost, value, reason, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(day, item.id, qty, unitCost, value, reason, note, actor, nowIso()).lastInsertRowid)
    }
    addMovement(item.id, day, qty, unitCost, 'adjustment', id)
    recomputeCost([item.id])
    audit(actor, a.id ? 'Stock adjustment edited' : reason === 'opening' ? 'Opening stock entered' : 'Stock adjustment', 'adjustments', id, `${item.name}: ${qty / QTY_SCALE} (${reasonLabel(reason)})`)
    return id
  })
  return getAdjustment(id)
}

export function voidAdjustment(actor: number, id: number, reason: string): void {
  const why = text(reason, 'Reason', 300)
  tx(() => {
    const a = getAdjustment(id)
    assert(!a.voidedAt, 'Already voided')
    getDb().prepare('UPDATE adjustments SET voided_at = ?, void_reason = ? WHERE id = ?').run(nowIso(), why, id)
    recomputeCost(removeMovements('adjustment', id))
    audit(actor, 'Stock adjustment voided', 'adjustments', id, `${a.itemName}: ${why}`)
  })
}

/** Physical count: posts the difference between counted and recorded stock for each item. Returns how many changed. */
export function stockCount(actor: number, a: StockCountInput): number {
  const day = date(a.date)
  const note = text(a.note, 'Note', 300, false) || 'Stock count'
  let changed = 0
  tx(() => {
    for (const c of a.counts ?? []) {
      stockedItem(c.itemId)
      const counted = int(c.counted, 'Counted quantity', { min: 0 })
      const recorded = (getDb().prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_movements WHERE item_id = ? AND date <= ?').get(c.itemId, day) as { q: number }).q
      const diff = counted - recorded
      getDb().prepare('INSERT INTO stock_counts (item_id, date, counted, recorded, at) VALUES (?, ?, ?, ?, ?)').run(c.itemId, day, counted, recorded, nowIso())
      if (diff === 0) continue
      saveAdjustment(actor, { date: day, itemId: c.itemId, qty: diff, reason: 'count', note })
      changed++
    }
  })
  return changed
}
