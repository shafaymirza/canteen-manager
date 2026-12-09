import { QTY_SCALE, type Category, type CategoryKind, type Item, type ItemInput, type RecipeLine, type Unit } from '@shared/api'
import { audit, getDb, nowIso, tx } from '../db/database'
import { assert, idOrNull, int, money, nameText, text } from './core'
import { contains, costBook, type CostBook } from './recipes'
import { applyRecipeToPastSales, recomputeCost } from './stock'

// ---------------------------------------------------------------- units

export function listUnits(): Unit[] {
  return (getDb().prepare('SELECT u.*, (SELECT COUNT(*) FROM items i WHERE i.unit_id = u.id) AS n FROM units u ORDER BY u.is_active DESC, u.name').all() as Record<string, never>[])
    .map((r) => ({ id: r['id'], name: r['name'], short: r['short'], allowDecimal: !!r['allow_decimal'], isActive: !!r['is_active'], itemCount: r['n'] }))
}

export function saveUnit(actor: number, a: { id?: number; name: string; short: string; allowDecimal: boolean; isActive: boolean }): Unit {
  const name = nameText(a.name, 'Unit name', 40)
  const short = nameText(a.short, 'Short name', 10)
  const clash = getDb().prepare('SELECT name FROM units WHERE short = ? COLLATE NOCASE AND id <> ?').get(short, a.id ?? 0) as { name: string } | undefined
  assert(!clash, `The unit ${clash?.name} already uses "${short}"`)
  assert(!getDb().prepare('SELECT 1 FROM units WHERE name = ? AND id <> ?').get(name, a.id ?? 0), 'A unit with that name already exists')
  const id = tx(() => {
    if (a.id) {
      getDb().prepare('UPDATE units SET name = ?, short = ?, allow_decimal = ?, is_active = ? WHERE id = ?').run(name, short, a.allowDecimal ? 1 : 0, a.isActive ? 1 : 0, a.id)
      audit(actor, 'Unit updated', 'units', a.id, name)
      return a.id
    }
    const id = Number(getDb().prepare('INSERT INTO units (name, short, allow_decimal, is_active) VALUES (?, ?, ?, ?)').run(name, short, a.allowDecimal ? 1 : 0, a.isActive ? 1 : 0).lastInsertRowid)
    audit(actor, 'Unit added', 'units', id, name)
    return id
  })
  return listUnits().find((u) => u.id === id)!
}

// ---------------------------------------------------------------- categories

export function listCategories(kind?: CategoryKind): Category[] {
  return (getDb().prepare(`SELECT c.*,
      CASE c.kind WHEN 'item' THEN (SELECT COUNT(*) FROM items i WHERE i.category_id = c.id) ELSE (SELECT COUNT(*) FROM expenses e WHERE e.category_id = c.id) END AS n
      FROM categories c WHERE (? IS NULL OR c.kind = ?) ORDER BY c.kind, c.sort, c.name`).all(kind ?? null, kind ?? null) as Record<string, never>[])
    .map((r) => ({ id: r['id'], name: r['name'], kind: r['kind'], color: r['color'], sort: r['sort'], isActive: !!r['is_active'], useCount: r['n'] }))
}

export function saveCategory(actor: number, a: { id?: number; name: string; kind: CategoryKind; color: string; sort: number; isActive: boolean }): Category {
  const name = nameText(a.name, 'Category name', 60)
  assert(a.kind === 'item' || a.kind === 'expense', 'Choose a category type')
  const color = /^#[0-9a-fA-F]{6}$/.test(a.color ?? '') ? a.color : '#64748b'
  const sort = Number.isInteger(a.sort) ? a.sort : 0
  assert(!getDb().prepare('SELECT 1 FROM categories WHERE kind = ? AND name = ? AND id <> ?').get(a.kind, name, a.id ?? 0), 'A category with that name already exists')
  const id = tx(() => {
    if (a.id) {
      getDb().prepare('UPDATE categories SET name = ?, color = ?, sort = ?, is_active = ? WHERE id = ?').run(name, color, sort, a.isActive ? 1 : 0, a.id)
      audit(actor, 'Category updated', 'categories', a.id, name)
      return a.id
    }
    const id = Number(getDb().prepare('INSERT INTO categories (name, kind, color, sort, is_active) VALUES (?, ?, ?, ?, ?)').run(name, a.kind, color, sort, a.isActive ? 1 : 0).lastInsertRowid)
    audit(actor, 'Category added', 'categories', id, name)
    return id
  })
  return listCategories().find((c) => c.id === id)!
}

// ---------------------------------------------------------------- items & recipes

const ITEM_SQL = `
  SELECT i.*, c.name AS category_name, c.color AS category_color, c.sort AS category_sort, u.short AS unit_short, u.allow_decimal,
         CASE WHEN i.kind = 'dish' THEN NULL ELSE COALESCE((SELECT SUM(m.qty) FROM stock_movements m WHERE m.item_id = i.id), 0) END AS stock,
         EXISTS (SELECT 1 FROM stock_movements m WHERE m.item_id = i.id AND m.unit_cost IS NOT NULL) AS has_cost
    FROM items i LEFT JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id`

function recipeOf(dishId: number): RecipeLine[] {
  return (getDb().prepare(`SELECT r.item_id, i.name, u.short, r.qty, i.avg_cost FROM recipe_lines r JOIN items i ON i.id = r.item_id JOIN units u ON u.id = i.unit_id
                             WHERE r.dish_id = ? ORDER BY r.id`).all(dishId) as Record<string, never>[])
    .map((r) => ({ itemId: r['item_id'], itemName: r['name'], unitShort: r['short'], qty: r['qty'], avgCost: r['avg_cost'] }))
}

function mapItem(r: Record<string, never>, withRecipe: Map<number, RecipeLine[]>, book: CostBook): Item {
  const recipe = (r['kind'] === 'dish' ? withRecipe.get(r['id']) ?? recipeOf(r['id']) : []).map((l) => ({ ...l, avgCost: Math.round(book.cost(l.itemId)) }))
  return {
    id: r['id'], name: r['name'], kind: r['kind'], categoryId: r['category_id'], categoryName: r['category_name'], categoryColor: r['category_color'],
    unitId: r['unit_id'], unitShort: r['unit_short'], unitAllowDecimal: !!r['allow_decimal'], code: r['code'], salePrice: r['sale_price'],
    reorderLevel: r['reorder_level'], avgCost: r['avg_cost'], unitCost: Math.round(book.cost(r['id'])),
    stock: r['stock'], isActive: !!r['is_active'], showOnCounter: !!r['show_on_counter'], sort: r['sort'], recipe,
    isPrep: !!r['is_prep'], recipeYield: r['recipe_yield'], startCost: r['start_cost'], costFromPurchases: !!r['has_cost'], missingCosts: book.missing(r['id'])
  }
}

export function listItems(includeInactive = false): Item[] {
  const rows = getDb().prepare(`${ITEM_SQL} ${includeInactive ? '' : 'WHERE i.is_active = 1'} ORDER BY c.sort, c.name, i.sort, i.name`).all() as Record<string, never>[]
  const recipes = new Map<number, RecipeLine[]>()
  for (const l of getDb().prepare(`SELECT r.dish_id, r.item_id, i.name, u.short, r.qty, i.avg_cost FROM recipe_lines r JOIN items i ON i.id = r.item_id
                                     JOIN units u ON u.id = i.unit_id ORDER BY r.id`).all() as Record<string, never>[]) {
    const list = recipes.get(l['dish_id']) ?? []
    list.push({ itemId: l['item_id'], itemName: l['name'], unitShort: l['short'], qty: l['qty'], avgCost: l['avg_cost'] })
    recipes.set(l['dish_id'], list)
  }
  for (const r of rows) if (r['kind'] === 'dish' && !recipes.has(r['id'])) recipes.set(r['id'], [])
  const book = costBook()
  return rows.map((r) => mapItem(r, recipes, book))
}

export function getItem(id: number): Item {
  const r = getDb().prepare(`${ITEM_SQL} WHERE i.id = ?`).get(id) as Record<string, never> | undefined
  assert(r, 'Item not found')
  return mapItem(r, new Map(), costBook())
}

export function saveItem(actor: number, a: ItemInput): Item {
  const name = nameText(a.name, 'Item name', 100)
  assert(['ingredient', 'ready', 'dish'].includes(a.kind), 'Choose what kind of item this is')
  const unit = getDb().prepare('SELECT id, allow_decimal FROM units WHERE id = ?').get(a.unitId) as { id: number; allow_decimal: number } | undefined
  assert(unit, 'Choose a unit')
  const categoryId = idOrNull(a.categoryId)
  if (categoryId) assert(getDb().prepare("SELECT 1 FROM categories WHERE id = ? AND kind = 'item'").get(categoryId), 'Choose a category')
  const salePrice = money(a.salePrice, 'Sale price')
  const isPrep = a.kind === 'dish' && !!a.isPrep
  const onCounter = a.kind !== 'ingredient' && !isPrep && a.showOnCounter
  if (onCounter && a.isActive) assert(salePrice > 0, 'Enter the sale price')
  const recipeYield = a.kind === 'dish' ? int(a.recipeYield ?? QTY_SCALE, 'Number the recipe makes', { min: 1, max: 1e9 }) : QTY_SCALE
  const startCost = a.kind === 'dish' ? 0 : money(a.startCost ?? 0, 'Buying price')
  const reorder = int(a.reorderLevel ?? 0, 'Reorder level', { min: 0 })
  const code = text(a.code ?? '', 'Code', 20, false) || null
  assert(!getDb().prepare('SELECT 1 FROM items WHERE name = ? AND id <> ?').get(name, a.id ?? 0), 'An item with that name already exists')
  if (code) assert(!getDb().prepare('SELECT 1 FROM items WHERE code = ? COLLATE NOCASE AND id <> ?').get(code, a.id ?? 0), 'Another item already uses that code')

  const recipe = a.kind === 'dish' ? (a.recipe ?? []) : []
  const seen = new Set<number>()
  for (const l of recipe) {
    const ing = getDb().prepare('SELECT kind, name, is_prep FROM items WHERE id = ?').get(l.itemId) as { kind: string; name: string; is_prep: number } | undefined
    assert(ing, 'Choose each recipe ingredient')
    assert(ing.kind !== 'dish' || ing.is_prep, `${ing.name} is a dish; a recipe can only use ingredients, ready items and kitchen batches`)
    assert(!a.id || !contains(l.itemId, a.id), `${name} cannot be in its own recipe`)
    assert(!seen.has(l.itemId), `${ing.name} is in the recipe twice`)
    seen.add(l.itemId)
    int(l.qty, `Quantity of ${ing.name}`, { min: 1 })
  }

  const id = tx(() => {
    let id = a.id
    if (id) {
      const before = getDb().prepare('SELECT kind, sale_price, unit_id, is_prep FROM items WHERE id = ?').get(id) as { kind: string; sale_price: number; unit_id: number; is_prep: number } | undefined
      assert(before, 'Item not found')
      const inRecipe = !!getDb().prepare('SELECT 1 FROM recipe_lines WHERE item_id = ?').get(id)
      if (before.unit_id !== unit.id) {
        assert(!inRecipe && !getDb().prepare('SELECT 1 FROM stock_movements WHERE item_id = ?').get(id), 'The unit cannot change once the item is in recipes or has stock, as every amount would become wrong. Make a new item with the right unit instead.')
      }
      if (before.is_prep && !isPrep) assert(!inRecipe, 'This batch is used in other recipes, so it must stay a kitchen batch')
      if (!before.is_prep && isPrep) assert(!getDb().prepare('SELECT 1 FROM sale_lines WHERE item_id = ?').get(id), 'This dish has been sold, so it cannot become a kitchen batch')
      if (before.kind !== a.kind) {
        if (a.kind === 'dish') assert(!getDb().prepare('SELECT 1 FROM stock_movements WHERE item_id = ?').get(id), 'This item has stock records, so it cannot become a dish')
        else assert(!getDb().prepare('SELECT 1 FROM sale_lines WHERE item_id = ?').get(id) || before.kind !== 'dish', 'This dish has been sold, so it cannot become a stocked item. Make a new item instead.')
        if (a.kind === 'dish') assert(!inRecipe, 'This item is used in a recipe, so it cannot become a dish')
      }
      getDb().prepare(`UPDATE items SET name = ?, kind = ?, category_id = ?, unit_id = ?, code = ?, sale_price = ?, reorder_level = ?, is_active = ?, show_on_counter = ?, sort = ?, is_prep = ?, recipe_yield = ?, start_cost = ?, updated_at = ? WHERE id = ?`)
        .run(name, a.kind, categoryId, unit.id, code, salePrice, reorder, a.isActive ? 1 : 0, onCounter ? 1 : 0, a.sort ?? 0, isPrep ? 1 : 0, recipeYield, startCost, nowIso(), id)
      audit(actor, 'Item updated', 'items', id, before.sale_price !== salePrice ? `${name}: price ${before.sale_price / 100} → ${salePrice / 100}` : name)
    } else {
      id = Number(getDb().prepare(`INSERT INTO items (name, kind, category_id, unit_id, code, sale_price, reorder_level, is_active, show_on_counter, sort, is_prep, recipe_yield, start_cost, created_at, updated_at)
                                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(name, a.kind, categoryId, unit.id, code, salePrice, reorder, a.isActive ? 1 : 0, onCounter ? 1 : 0, a.sort ?? 0, isPrep ? 1 : 0, recipeYield, startCost, nowIso(), nowIso()).lastInsertRowid)
      audit(actor, 'Item added', 'items', id, name)
    }
    getDb().prepare('DELETE FROM recipe_lines WHERE dish_id = ?').run(id)
    for (const l of recipe) getDb().prepare('INSERT INTO recipe_lines (dish_id, item_id, qty) VALUES (?, ?, ?)').run(id, l.itemId, l.qty)
    if (a.kind !== 'dish') recomputeCost([id])
    else if (recipe.length && !isPrep) applyRecipeToPastSales(id)
    return id
  })
  return getItem(id)
}

/** Raises or lowers the sale price of many items at once. Returns how many changed. */
export function bulkPrice(actor: number, a: { itemIds: number[]; mode: 'percent' | 'amount'; value: number; roundTo: number }): number {
  assert(Array.isArray(a.itemIds) && a.itemIds.length > 0, 'Select the items to change')
  assert(Number.isFinite(a.value) && a.value !== 0, 'Enter the change')
  const roundTo = Math.max(1, Math.round(a.roundTo || 100))
  let n = 0
  tx(() => {
    for (const id of a.itemIds) {
      const it = getDb().prepare('SELECT name, sale_price FROM items WHERE id = ?').get(id) as { name: string; sale_price: number } | undefined
      if (!it) continue
      const raw = a.mode === 'percent' ? it.sale_price * (1 + a.value / 100) : it.sale_price + a.value
      const next = Math.max(0, Math.round(raw / roundTo) * roundTo)
      if (next === it.sale_price) continue
      getDb().prepare('UPDATE items SET sale_price = ?, updated_at = ? WHERE id = ?').run(next, nowIso(), id)
      audit(actor, 'Price changed', 'items', id, `${it.name}: ${it.sale_price / 100} → ${next / 100}`)
      n++
    }
  })
  return n
}
