import { QTY_SCALE } from '@shared/api'
import { audit, getDb, getState, setState, tx } from '../db/database'
import { saveItem } from './catalog'

/*
 * This canteen's own menu, with a suggested recipe for each item. The quantities are sensible starting points for the
 * owner to correct. Buying prices are left empty in real use: the owner types those.
 */

export type Ingredient = [name: string, unit: 'kg' | 'L' | 'pc', category: string, samplePrice: number]
export const INGREDIENTS: Ingredient[] = [
  ['Chicken (boneless)', 'kg', 'Raw materials', 1000], ['Frozen zinger fillet', 'pc', 'Raw materials', 120], ['Frozen chicken patty', 'pc', 'Raw materials', 70],
  ['Frozen nuggets', 'pc', 'Raw materials', 14], ['Frozen fries', 'kg', 'Raw materials', 420], ['Frozen curly fries', 'kg', 'Raw materials', 850],
  ['Cooking oil', 'L', 'Raw materials', 520], ['Rice', 'kg', 'Raw materials', 330], ['Noodles', 'kg', 'Raw materials', 450], ['Mixed vegetables', 'kg', 'Raw materials', 160],
  ['Corn', 'kg', 'Raw materials', 400], ['Cornflour', 'kg', 'Grocery & spices', 350], ['Eggs', 'pc', 'Dairy', 28], ['Yogurt', 'kg', 'Dairy', 250], ['Mozzarella cheese', 'kg', 'Dairy', 1500],
  ['Cheese slice', 'pc', 'Dairy', 25], ['Burger bun', 'pc', 'Bakery', 30], ['Tortilla wrap', 'pc', 'Bakery', 35], ['Roll paratha', 'pc', 'Bakery', 25], ['Patty pastry sheet', 'pc', 'Bakery', 12],
  ['Mayonnaise', 'kg', 'Grocery & spices', 550], ['Ketchup & sauces', 'kg', 'Grocery & spices', 400], ['Soya & chilli sauce', 'L', 'Grocery & spices', 350],
  ['Mixed spices', 'kg', 'Grocery & spices', 1200], ['Tikka masala', 'kg', 'Grocery & spices', 1500],
  ['Burger box', 'pc', 'Packaging', 14], ['Food box', 'pc', 'Packaging', 18], ['Soup cup', 'pc', 'Packaging', 12], ['Wrapping paper', 'pc', 'Packaging', 4]
]

interface Dish { name: string; price: number; category: string; unit: 'plate' | 'pc' | 'cup' | 'kg'; makes?: number; prep?: boolean; recipe: [name: string, qty: number][] }
const DISHES: Dish[] = [
  // Kitchen batches first: other recipes use them.
  { name: 'Tikka chicken (cooked)', price: 0, category: 'Meals', unit: 'kg', makes: 1, prep: true, recipe: [['Chicken (boneless)', 1.2], ['Yogurt', 0.15], ['Tikka masala', 0.05], ['Cooking oil', 0.05]] },
  { name: 'Manchurian gravy', price: 0, category: 'Meals', unit: 'kg', makes: 2, prep: true,
    recipe: [['Chicken (boneless)', 0.8], ['Eggs', 2], ['Cornflour', 0.1], ['Ketchup & sauces', 0.5], ['Soya & chilli sauce', 0.1], ['Mixed vegetables', 0.2], ['Mixed spices', 0.02], ['Cooking oil', 0.25]] },

  { name: 'Chicken Cheese Roll', price: 150, category: 'Snacks', unit: 'pc', recipe: [['Roll paratha', 1], ['Chicken (boneless)', 0.05], ['Mozzarella cheese', 0.015], ['Ketchup & sauces', 0.01], ['Cooking oil', 0.03], ['Wrapping paper', 1]] },
  { name: 'Chicken Cheese Box Patty', price: 0, category: 'Snacks', unit: 'pc', recipe: [['Patty pastry sheet', 2], ['Chicken (boneless)', 0.04], ['Mozzarella cheese', 0.015], ['Mixed spices', 0.002], ['Cooking oil', 0.03], ['Wrapping paper', 1]] },
  { name: 'Albaik Nuggets', price: 150, category: 'Snacks', unit: 'plate', recipe: [['Frozen nuggets', 5], ['Cooking oil', 0.03], ['Ketchup & sauces', 0.02], ['Food box', 1]] },
  { name: 'Masala Fries', price: 200, category: 'Snacks', unit: 'plate', recipe: [['Frozen fries', 0.2], ['Cooking oil', 0.04], ['Mixed spices', 0.004], ['Food box', 1]] },
  { name: 'Curly Fries', price: 300, category: 'Snacks', unit: 'plate', recipe: [['Frozen curly fries', 0.18], ['Cooking oil', 0.04], ['Mixed spices', 0.002], ['Food box', 1]] },
  { name: 'Loaded Fries', price: 400, category: 'Snacks', unit: 'plate', recipe: [['Frozen fries', 0.22], ['Tikka chicken (cooked)', 0.06], ['Mozzarella cheese', 0.03], ['Mayonnaise', 0.03], ['Cooking oil', 0.04], ['Food box', 1]] },
  { name: 'Chicken Corn Soup', price: 200, category: 'Meals', unit: 'cup', makes: 10, recipe: [['Chicken (boneless)', 0.5], ['Corn', 0.3], ['Eggs', 4], ['Cornflour', 0.15], ['Soya & chilli sauce', 0.05], ['Mixed spices', 0.02], ['Soup cup', 10]] },
  { name: 'Egg Fried Rice with Manchurian', price: 350, category: 'Meals', unit: 'plate', recipe: [['Rice', 0.15], ['Eggs', 1], ['Mixed vegetables', 0.05], ['Soya & chilli sauce', 0.01], ['Cooking oil', 0.02], ['Manchurian gravy', 0.2], ['Food box', 1]] },
  { name: 'Vegetable Chowmein', price: 350, category: 'Meals', unit: 'plate', recipe: [['Noodles', 0.15], ['Mixed vegetables', 0.12], ['Soya & chilli sauce', 0.03], ['Cooking oil', 0.03], ['Mixed spices', 0.003], ['Food box', 1]] },
  { name: 'Chicken Tikka Wrap', price: 250, category: 'Meals', unit: 'pc', recipe: [['Tortilla wrap', 1], ['Tikka chicken (cooked)', 0.07], ['Mixed vegetables', 0.04], ['Mayonnaise', 0.02], ['Wrapping paper', 1]] },
  { name: 'Chicken Classic Burger', price: 250, category: 'Meals', unit: 'pc', recipe: [['Burger bun', 1], ['Frozen chicken patty', 1], ['Cheese slice', 1], ['Mixed vegetables', 0.03], ['Mayonnaise', 0.02], ['Cooking oil', 0.02], ['Burger box', 1]] },
  { name: 'Crispy Zinger Burger', price: 380, category: 'Meals', unit: 'pc', recipe: [['Burger bun', 1], ['Frozen zinger fillet', 1], ['Cheese slice', 1], ['Mixed vegetables', 0.03], ['Mayonnaise', 0.025], ['Cooking oil', 0.05], ['Burger box', 1]] }
]

const KEY = 'starter_menu'

/** Adds what is missing of the menu; items that already exist are left as they are. Returns how many were added. */
export function addStarterMenu(actor: number, opts: { samplePrices?: boolean } = {}): number {
  const db = getDb()
  const item = (name: string) => db.prepare('SELECT i.id, u.short FROM items i JOIN units u ON u.id = i.unit_id WHERE i.name = ?').get(name) as { id: number; short: string } | undefined
  const unit = (short: string): number => {
    const all = db.prepare('SELECT id, short FROM units ORDER BY is_active DESC').all() as { id: number; short: string }[]
    const u = all.find((x) => x.short.toLowerCase() === short.toLowerCase())
    if (u) return u.id
    return Number(db.prepare('INSERT INTO units (name, short, allow_decimal) VALUES (?, ?, ?)').run(`Unit ${short}`, short, short === 'kg' || short === 'L' ? 1 : 0).lastInsertRowid)
  }
  const category = (name: string): number | null => (db.prepare("SELECT id FROM categories WHERE kind = 'item' AND name = ?").get(name) as { id: number } | undefined)?.id ?? null
  let added = 0
  return tx(() => {
    const ids = new Map<string, number>()
    for (const [name, u, cat, price] of INGREDIENTS) {
      // The same name kept in another unit (eggs by the dozen) would make the amounts wrong, so it gets its own entry.
      let use = name
      const old = item(name)
      if (old && old.short.toLowerCase() !== u.toLowerCase()) use = `${name} (${u})`
      let id = item(use)?.id
      if (!id) {
        id = saveItem(actor, { name: use, kind: 'ingredient', categoryId: category(cat), unitId: unit(u), salePrice: 0, reorderLevel: 0, isActive: true, showOnCounter: false, startCost: opts.samplePrices ? price * 100 : 0 }).id
        added++
      }
      ids.set(name, id)
    }
    for (const d of DISHES) {
      let id = item(d.name)?.id
      if (!id) {
        id = saveItem(actor, {
          name: d.name, kind: 'dish', isPrep: d.prep, categoryId: category(d.category), unitId: unit(d.unit), salePrice: d.price * 100, reorderLevel: 0, isActive: true,
          showOnCounter: d.price > 0, recipeYield: (d.makes ?? 1) * QTY_SCALE, recipe: d.recipe.map(([n, q]) => ({ itemId: ids.get(n)!, qty: Math.round(q * QTY_SCALE) }))
        }).id
        added++
      }
      ids.set(d.name, id)
    }
    setState(KEY, 'done')
    audit(actor, 'Menu added', 'items', undefined, `${added} items`)
    return added
  })
}

export function starterMenu(actor: number, action?: 'add' | 'hide'): { offered: boolean; added: number } {
  const added = action === 'add' ? addStarterMenu(actor) : 0
  if (action) setState(KEY, 'done')
  return { offered: !getState(KEY), added }
}
