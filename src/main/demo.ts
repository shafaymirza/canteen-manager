import { QTY_SCALE } from '@shared/api'
import { addDays, localDate } from '@shared/dates'
import { getDb } from './db/database'
import { saveUser, setupOwner, updateSettings } from './services/admin'
import { saveItem } from './services/catalog'
import { setCurrentUser } from './services/core'
import { savePurchase, saveSale } from './services/documents'
import { saveCustomer, saveExpense, savePayment, saveSupplier } from './services/parties'
import { saveAdjustment } from './services/stock'

/** Bump when the sample data changes, so existing demos start over with the new data. */
export const DEMO_VERSION = '1'
export const DEMO_LOGINS = [{ username: 'owner', password: 'owner123', role: 'Owner' }, { username: 'cashier', password: 'cashier123', role: 'Cashier' }]

const Q = (n: number) => Math.round(n * QTY_SCALE)
const RS = (n: number) => Math.round(n * 100)

/** Fills an empty demo database with a few weeks of believable canteen activity. */
export function seedDemo(): void {
  const owner = setupOwner({ canteenName: 'Campus Canteen (Demo)', fullName: 'Demo Owner', username: 'owner', password: 'owner123' })
  const me = owner.id
  const db = getDb()
  updateSettings(me, { 'business.address': 'Main Block, City Campus', 'business.phone': '0300-0000000', 'receipt.footer': 'Thank you! Please come again.' })
  const cashierRole = (db.prepare("SELECT id FROM roles WHERE code = 'cashier'").get() as { id: number }).id
  saveUser(me, { username: 'cashier', fullName: 'Ali (Cashier)', roleId: cashierRole, isActive: true, password: 'cashier123' })
  db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'cashier'").run()

  const unit = (short: string) => (db.prepare('SELECT id FROM units WHERE short = ?').get(short) as { id: number }).id
  const cat = (name: string) => (db.prepare("SELECT id FROM categories WHERE name = ? AND kind = 'item'").get(name) as { id: number }).id
  const expCat = (name: string) => (db.prepare("SELECT id FROM categories WHERE name = ? AND kind = 'expense'").get(name) as { id: number }).id

  const item = (name: string, kind: 'ingredient' | 'ready' | 'dish', category: string, u: string, price: number, reorder = 0, recipe: [number, number][] = []) =>
    saveItem(me, { name, kind, categoryId: cat(category), unitId: unit(u), salePrice: RS(price), reorderLevel: Q(reorder), isActive: true, showOnCounter: kind !== 'ingredient',
      recipe: recipe.map(([itemId, qty]) => ({ itemId, qty: Q(qty) })) }).id

  // Ingredients
  const milk = item('Milk', 'ingredient', 'Dairy', 'L', 0, 10)
  const tea = item('Tea leaves', 'ingredient', 'Grocery & spices', 'kg', 0, 1)
  const sugar = item('Sugar', 'ingredient', 'Grocery & spices', 'kg', 0, 5)
  const flour = item('Flour (atta)', 'ingredient', 'Raw materials', 'kg', 0, 10)
  const oil = item('Cooking oil', 'ingredient', 'Raw materials', 'L', 0, 5)
  const potato = item('Potatoes', 'ingredient', 'Raw materials', 'kg', 0, 5)
  const rice = item('Rice', 'ingredient', 'Raw materials', 'kg', 0, 10)
  const chicken = item('Chicken', 'ingredient', 'Raw materials', 'kg', 0, 5)
  const bread = item('Bread loaf', 'ingredient', 'Bakery', 'pc', 0, 5)
  const egg = item('Eggs', 'ingredient', 'Dairy', 'dz', 0, 2)
  const spices = item('Mixed spices', 'ingredient', 'Grocery & spices', 'kg', 0, 0.5)
  const cups = item('Disposable cups', 'ingredient', 'Packaging', 'pc', 0, 100)

  // Ready items
  const cola = item('Cola 345ml', 'ready', 'Cold drinks', 'btl', 100, 24)
  const water = item('Mineral water 500ml', 'ready', 'Cold drinks', 'btl', 60, 24)
  const juice = item('Juice pack', 'ready', 'Cold drinks', 'pkt', 50, 12)
  const chips = item('Chips packet', 'ready', 'Snacks', 'pkt', 50, 20)
  const biscuit = item('Biscuits', 'ready', 'Snacks', 'pkt', 40, 20)
  const choc = item('Chocolate bar', 'ready', 'Sweets', 'pc', 120, 10)

  // Dishes
  const dTea = item('Tea (cup)', 'dish', 'Hot drinks', 'cup', 60, 0, [[milk, 0.15], [tea, 0.008], [sugar, 0.015], [cups, 1]])
  item('Doodh patti', 'dish', 'Hot drinks', 'cup', 80, 0, [[milk, 0.22], [tea, 0.01], [sugar, 0.02], [cups, 1]])
  const samosa = item('Samosa', 'dish', 'Snacks', 'pc', 50, 0, [[flour, 0.04], [potato, 0.05], [oil, 0.02], [spices, 0.002]])
  const fries = item('French fries', 'dish', 'Snacks', 'plate', 150, 0, [[potato, 0.25], [oil, 0.05], [spices, 0.002]])
  const biryani = item('Chicken biryani', 'dish', 'Meals', 'plate', 250, 0, [[rice, 0.15], [chicken, 0.1], [oil, 0.02], [spices, 0.008]])
  const sandwich = item('Egg sandwich', 'dish', 'Snacks', 'pc', 120, 0, [[bread, 0.25], [egg, 1 / 12], [spices, 0.001]])
  const paratha = item('Paratha', 'dish', 'Meals', 'pc', 40, 0, [[flour, 0.08], [oil, 0.015]])

  const s1 = saveSupplier(me, { name: 'Fresh Dairy Co.', phone: '0301-1111111', address: 'Milk Market', openingBalance: 0, notes: '', isActive: true }).id
  const s2 = saveSupplier(me, { name: 'City Wholesale', phone: '0302-2222222', address: 'Grocery Bazaar', openingBalance: RS(5000), notes: 'Pays on Fridays', isActive: true }).id
  const s3 = saveSupplier(me, { name: 'Beverage Distributor', phone: '0303-3333333', address: '', openingBalance: 0, notes: '', isActive: true }).id
  const c1 = saveCustomer(me, { name: 'Mr. Ahmed (Staff)', phone: '0311-1234567', type: 'Staff', creditLimit: RS(50000), openingBalance: 0, notes: '', isActive: true }).id
  const c2 = saveCustomer(me, { name: 'Sara (Student)', phone: '', type: 'Student', creditLimit: RS(20000), openingBalance: RS(300), notes: '', isActive: true }).id
  saveCustomer(me, { name: 'Admin Office', phone: '', type: 'Department', creditLimit: 0, openingBalance: 0, notes: 'Monthly bill', isActive: true })

  const today = localDate()
  const start = addDays(today, -20)
  // Opening stock
  for (const [id, qty, cost] of [[cups, 500, 2], [spices, 2, 1200], [tea, 2, 1800], [sugar, 10, 150], [oil, 10, 520], [choc, 20, 90]] as [number, number, number][]) {
    saveAdjustment(me, { date: start, itemId: id, qty: Q(qty), reason: 'opening', unitCost: RS(cost), note: '' })
  }

  // Deterministic "random" so the demo is the same every time.
  let seed = 7
  const rnd = (n: number) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n) }
  const menu = [[dTea, 60, 30], [samosa, 50, 20], [fries, 150, 6], [biryani, 250, 8], [sandwich, 120, 6], [paratha, 40, 10], [cola, 100, 10], [water, 60, 8], [juice, 50, 6], [chips, 50, 10], [biscuit, 40, 6], [choc, 120, 3]] as const

  for (let d = 0; d <= 20; d++) {
    const day = addDays(start, d)
    if (d % 3 === 0) {
      savePurchase(me, { date: day, supplierId: s1, billNo: `FD-${100 + d}`, paid: d % 6 === 0 ? RS(4000) : 0, note: '',
        lines: [{ itemId: milk, qty: Q(40), unitCost: RS(200) }, { itemId: egg, qty: Q(5), unitCost: RS(330) }] })
      savePurchase(me, { date: day, supplierId: s2, billNo: '', paid: RS(3000), note: '',
        lines: [{ itemId: flour, qty: Q(20), unitCost: RS(120 + (d % 2) * 5) }, { itemId: potato, qty: Q(25), unitCost: RS(70) }, { itemId: rice, qty: Q(10), unitCost: RS(330) },
          { itemId: chicken, qty: Q(6), unitCost: RS(560) }, { itemId: bread, qty: Q(10), unitCost: RS(150) }, { itemId: oil, qty: Q(5), unitCost: RS(520) }] })
    }
    if (d % 5 === 0) {
      savePurchase(me, { date: day, supplierId: s3, billNo: `BV-${d}`, paid: RS(2000), note: '',
        lines: [{ itemId: cola, qty: Q(48), unitCost: RS(78) }, { itemId: water, qty: Q(48), unitCost: RS(40) }, { itemId: juice, qty: Q(24), unitCost: RS(38) },
          { itemId: chips, qty: Q(40), unitCost: RS(38) }, { itemId: biscuit, qty: Q(30), unitCost: RS(30) }] })
    }
    // Sales through the day
    const bills = 25 + rnd(20)
    for (let b = 0; b < bills; b++) {
      const lines = new Map<number, { itemId: number; qty: number; price: number }>()
      const n = 1 + rnd(3)
      for (let k = 0; k < n; k++) {
        const [id, price, weight] = menu[rnd(menu.length)]
        if (rnd(30) > weight + 10) continue
        const l = lines.get(id) ?? { itemId: id, qty: 0, price: RS(price) }
        l.qty += Q(1 + rnd(2))
        lines.set(id, l)
      }
      if (!lines.size) continue
      const credit = rnd(12) === 0
      saveSale(me, { date: day, customerId: credit ? (rnd(2) ? c1 : c2) : null, discount: 0, paymentMethod: credit ? 'credit' : rnd(8) === 0 ? 'card' : 'cash', paid: 0, lines: [...lines.values()] })
    }
    if (d % 4 === 2) saveAdjustment(me, { date: day, itemId: milk, qty: -Q(1 + rnd(2)), reason: 'wastage', note: 'Milk went sour' })
    if (d % 7 === 1) saveExpense(me, { date: day, categoryId: expCat('Gas'), amount: RS(2500), paidTo: 'Gas cylinder', method: 'cash', note: '' })
    if (d % 10 === 4) savePayment(me, { date: day, partyType: 'supplier', partyId: s1, amount: RS(10000), method: 'cash', note: '' })
  }
  saveExpense(me, { date: addDays(today, -15), categoryId: expCat('Rent'), amount: RS(25000), paidTo: 'Landlord', method: 'bank', note: 'Monthly rent' })
  saveExpense(me, { date: addDays(today, -10), categoryId: expCat('Electricity'), amount: RS(8400), paidTo: 'Electric company', method: 'cash', note: '' })
  saveExpense(me, { date: addDays(today, -5), categoryId: expCat('Salaries & wages'), amount: RS(30000), paidTo: 'Kitchen staff', method: 'cash', note: '' })
  savePayment(me, { date: addDays(today, -3), partyType: 'customer', partyId: c1, amount: RS(500), method: 'cash', note: 'Part payment' })
  setCurrentUser(null)
}
