import { QTY_SCALE } from '@shared/api'
import { getDb } from '../db/database'

/*
 * Recipes. A dish's recipe lists what goes into `recipe_yield` servings of it. Besides ingredients it may use
 * kitchen batches (dishes marked is_prep, such as a pot of gravy), which have recipes of their own.
 * Batches hold no stock: selling a dish takes the raw ingredients, all the way down.
 */

interface Node { name: string; isDish: boolean; yield: number; cost: number }

function load(): { items: Map<number, Node>; lines: Map<number, { itemId: number; qty: number }[]> } {
  const items = new Map<number, Node>()
  for (const r of getDb().prepare('SELECT id, name, kind, recipe_yield, avg_cost FROM items').all() as { id: number; name: string; kind: string; recipe_yield: number; avg_cost: number }[]) {
    items.set(r.id, { name: r.name, isDish: r.kind === 'dish', yield: r.recipe_yield, cost: r.avg_cost })
  }
  const lines = new Map<number, { itemId: number; qty: number }[]>()
  for (const r of getDb().prepare('SELECT dish_id, item_id, qty FROM recipe_lines ORDER BY id').all() as { dish_id: number; item_id: number; qty: number }[]) {
    lines.set(r.dish_id, [...(lines.get(r.dish_id) ?? []), { itemId: r.item_id, qty: r.qty }])
  }
  return { items, lines }
}

export interface CostBook {
  /** Paisa per one unit or serving (not rounded). */
  cost(id: number): number
  /** What has no cost yet, anywhere down the recipe: those make the cost too low. */
  missing(id: number): string[]
}

export function costBook(): CostBook {
  const { items, lines } = load()
  const done = new Map<number, { cost: number; missing: string[] }>()
  const work = (id: number): { cost: number; missing: string[] } => {
    const known = done.get(id)
    if (known) return known
    const it = items.get(id)
    if (!it) return { cost: 0, missing: [] }
    let out: { cost: number; missing: string[] }
    if (!it.isDish) out = { cost: it.cost, missing: it.cost > 0 ? [] : [it.name] }
    else {
      const missing = new Set<string>()
      let cost = 0
      for (const l of lines.get(id) ?? []) {
        const x = work(l.itemId)
        cost += (l.qty * x.cost) / QTY_SCALE
        x.missing.forEach((m) => missing.add(m))
      }
      if (!lines.get(id)?.length) missing.add(it.name)
      out = { cost: (cost * QTY_SCALE) / it.yield, missing: [...missing] }
    }
    done.set(id, out)
    return out
  }
  return { cost: (id) => work(id).cost, missing: (id) => work(id).missing }
}

/** The raw ingredients (and ready items) that go into `qty` of a dish, in thousandths. */
export function explode(dishId: number, qty: number): Map<number, number> {
  const { items, lines } = load()
  const out = new Map<number, number>()
  const add = (id: number, q: number): void => {
    const it = items.get(id)!
    if (!it.isDish) { out.set(id, (out.get(id) ?? 0) + q); return }
    for (const l of lines.get(id) ?? []) add(l.itemId, (l.qty * q) / it.yield)
  }
  add(dishId, qty)
  for (const [id, q] of out) out.set(id, Math.round(q))
  return out
}

/** Does `id` contain `target`, directly or through its batches? */
export function contains(id: number, target: number): boolean {
  if (id === target) return true
  const lines = getDb().prepare('SELECT item_id FROM recipe_lines WHERE dish_id = ?').all(id) as { item_id: number }[]
  return lines.some((l) => contains(l.item_id, target))
}
