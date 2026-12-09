import { QTY_SCALE } from '@shared/api'
import { addDays, localDate } from '@shared/dates'
import { getDb } from './db/database'
import { saveUser, setupOwner, updateSettings } from './services/admin'
import { accountOptions, saveAccount, saveTransfer } from './services/accounts'
import { getItem, saveItem } from './services/catalog'
import { setCurrentUser } from './services/core'
import { savePurchase, saveSale } from './services/documents'
import { saveCustomer, saveExpense, savePayment, saveSupplier } from './services/parties'
import { addStarterMenu, INGREDIENTS } from './services/starter'
import { saveAdjustment, stockCount, stockOf } from './services/stock'

/** Bump when the sample data changes, so existing demos start over with the new data. */
export const DEMO_VERSION = '5'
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
  const chicken = item('Chicken (with bone)', 'ingredient', 'Raw materials', 'kg', 0, 5)
  const bread = item('Bread loaf', 'ingredient', 'Bakery', 'pc', 0, 5)
  const egg = item('Eggs', 'ingredient', 'Dairy', 'pc', 0, 24)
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
  const biryani = item('Chicken biryani', 'dish', 'Meals', 'plate', 250, 0, [[rice, 0.15], [chicken, 0.1], [oil, 0.02], [spices, 0.008]])
  const sandwich = item('Egg sandwich', 'dish', 'Snacks', 'pc', 120, 0, [[bread, 0.25], [egg, 1], [spices, 0.001]])
  const paratha = item('Paratha', 'dish', 'Meals', 'pc', 40, 0, [[flour, 0.08], [oil, 0.015]])

  // The canteen's own menu
  addStarterMenu(me, { samplePrices: true })
  const idOf = (name: string) => (db.prepare('SELECT id FROM items WHERE name = ?').get(name) as { id: number }).id
  saveItem(me, { ...getItem(idOf('Chicken Cheese Box Patty')), salePrice: RS(120), showOnCounter: true })

  const s1 = saveSupplier(me, { name: 'Fresh Dairy Co.', phone: '0301-1111111', address: 'Milk Market', openingBalance: 0, notes: '', isActive: true }).id
  const s2 = saveSupplier(me, { name: 'City Wholesale', phone: '0302-2222222', address: 'Grocery Bazaar', openingBalance: RS(5000), notes: 'Pays on Fridays', isActive: true }).id
  const s3 = saveSupplier(me, { name: 'Beverage Distributor', phone: '0303-3333333', address: '', openingBalance: 0, notes: '', isActive: true }).id
  const c1 = saveCustomer(me, { name: 'Mr. Ahmed (Staff)', phone: '0311-1234567', type: 'Staff', creditLimit: RS(80000), openingBalance: 0, notes: '', isActive: true }).id
  const c2 = saveCustomer(me, { name: 'Sara (Student)', phone: '', type: 'Student', creditLimit: RS(60000), openingBalance: RS(300), notes: '', isActive: true }).id
  saveCustomer(me, { name: 'Admin Office', phone: '', type: 'Department', creditLimit: 0, openingBalance: 0, notes: 'Monthly bill', isActive: true })

  // Where the money is: the cash drawer and the owner's banks.
  const cash = accountOptions().find((a) => a.kind === 'cash')!.id
  saveAccount(me, { id: cash, name: 'Cash', accountNo: '', openingBalance: RS(60000), isActive: true })
  const meezan = saveAccount(me, { name: 'Meezan Bank', accountNo: '0101-0000001', openingBalance: RS(180000), isActive: true }).id
  const hbl = saveAccount(me, { name: 'HBL', accountNo: '0202-0000002', openingBalance: RS(15000), isActive: true }).id
  const wallet = saveAccount(me, { name: 'Easypaisa', accountNo: '', openingBalance: 0, isActive: true }).id
  const from = (accountId: number, amount: number) => [{ accountId, amount }]

  const today = localDate()
  const start = addDays(today, -20)
  // Opening stock
  for (const [id, qty, cost] of [[cups, 500, 2], [spices, 2, 1200], [tea, 2, 1800], [sugar, 10, 150], [oil, 10, 520], [choc, 20, 90]] as [number, number, number][]) {
    saveAdjustment(me, { date: start, itemId: id, qty: Q(qty), reason: 'opening', unitCost: RS(cost), note: '' })
  }

  // Deterministic "random" so the demo is the same every time.
  let seed = 7
  const rnd = (n: number) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n) }
  const menu: [number, number, number][] = [[dTea, 60, 30], [samosa, 50, 20], [biryani, 250, 8], [sandwich, 120, 6], [paratha, 40, 10], [cola, 100, 10], [water, 60, 8], [juice, 50, 6], [chips, 50, 10], [biscuit, 40, 6], [choc, 120, 3],
    ...([['Chicken Cheese Roll', 150], ['Chicken Cheese Box Patty', 120], ['Albaik Nuggets', 150], ['Masala Fries', 200], ['Curly Fries', 300], ['Chicken Corn Soup', 200], ['Egg Fried Rice with Manchurian', 350],
      ['Vegetable Chowmein', 350], ['Chicken Tikka Wrap', 250], ['Chicken Classic Burger', 250], ['Crispy Zinger Burger', 380], ['Loaded Fries', 400]] as [string, number][]).map(([n, p]) => [idOf(n), p, 9] as [number, number, number])]

  // What the canteen buys, from whom, at what cost, and how much it likes to hold (a few days' worth).
  const STOCK_PLAN: [item: number, supplier: number, cost: number, target: number, whole: boolean][] = [
    [milk, s1, 200, 60, false], [egg, s1, 28, 90, true],
    [flour, s2, 120, 30, false], [potato, s2, 70, 40, false], [rice, s2, 330, 20, false], [chicken, s2, 560, 12, false], [bread, s2, 150, 15, false],
    [oil, s2, 520, 30, false], [sugar, s2, 150, 10, false], [tea, s2, 1800, 2, false], [spices, s2, 1200, 2, false], [cups, s2, 2, 600, true],
    [cola, s3, 78, 120, true], [water, s3, 40, 96, true], [juice, s3, 38, 72, true], [chips, s3, 38, 96, true], [biscuit, s3, 30, 72, true], [choc, s3, 90, 36, true],
    ...INGREDIENTS.filter(([n]) => !['Cooking oil', 'Eggs', 'Rice', 'Mixed spices'].includes(n)).map(([n, u, , price]) => [idOf(n), s2, price, u === 'pc' ? (n === 'Frozen nuggets' ? 240 : 80) : /spice|masala|Cornflour/i.test(n) ? 2 : 8, u === 'pc'] as [number, number, number, number, boolean])
  ]
  let billNo = 100

  for (let d = 0; d <= 20; d++) {
    const day = addDays(start, d)
    // Every other morning, top up whatever is running low, one bill per supplier.
    if (d % 2 === 0) {
      for (const supplier of [s1, s2, s3]) {
        const lines = STOCK_PLAN.filter(([id, sup, , target]) => sup === supplier && stockOf(id) < Q(target * 0.6))
          .map(([id, , cost, target, whole]) => {
            const need = Q(target) - Math.max(0, stockOf(id))
            return { itemId: id, qty: whole ? Math.ceil(need / QTY_SCALE) * QTY_SCALE : need, unitCost: RS(cost * (1 + (d % 4) * 0.01)) }
          })
        if (!lines.length) continue
        const total = lines.reduce((s, l) => s + Math.round((l.qty * l.unitCost) / QTY_SCALE), 0)
        savePurchase(me, { date: day, supplierId: supplier, billNo: `B-${billNo++}`, payments: from(supplier === s3 ? meezan : cash, supplier === s2 ? total : Math.round(total * 0.6 / 100) * 100), note: '', lines })
      }
    }
    // Sales through the day
    const bills = 70 + rnd(30)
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
      const total = [...lines.values()].reduce((s, l) => s + Math.round((l.qty * l.price) / QTY_SCALE), 0)
      const how = rnd(10)
      const bank = [meezan, hbl, wallet][rnd(3)]
      const half = Math.round(total / 200) * 100
      const payments = credit ? [] : how === 0 ? from(bank, total) : how === 1 && total > RS(100) ? [...from(cash, half), ...from(bank, total - half)] : from(cash, total)
      saveSale(me, { date: day, customerId: credit ? (rnd(2) ? c1 : c2) : null, discount: 0, payments, lines: [...lines.values()] })
    }
    if (d % 4 === 2) saveAdjustment(me, { date: day, itemId: milk, qty: -Q(1 + rnd(2)), reason: 'wastage', note: 'Milk went sour' })
    if (d % 7 === 1) saveExpense(me, { date: day, categoryId: expCat('Gas'), amount: RS(2500), paidTo: 'Gas cylinder', payments: from(cash, RS(2500)), note: '' })
    if (d % 10 === 4) savePayment(me, { date: day, partyType: 'supplier', partyId: s1, amount: RS(10000), payments: from(hbl, RS(10000)), note: '' })
  }
  // Last night's count: a little more was used than the recipes say.
  const short = (id: number, less: number) => ({ itemId: id, counted: Math.max(0, stockOf(id) - Q(less)) })
  stockCount(me, { date: today, note: 'Stock count', counts: [short(oil, 2.4), short(spices, 0.15), short(idOf('Chicken (boneless)'), 0.6), short(idOf('Mozzarella cheese'), 0.2), short(rice, 0), short(egg, 3), short(idOf('Burger bun'), 2)] })
  saveExpense(me, { date: addDays(today, -15), categoryId: expCat('Rent'), amount: RS(18000), paidTo: 'Landlord', payments: from(meezan, RS(18000)), note: 'Monthly rent' })
  saveExpense(me, { date: addDays(today, -10), categoryId: expCat('Electricity'), amount: RS(8400), paidTo: 'Electric company', payments: from(cash, RS(8400)), note: '' })
  saveExpense(me, { date: addDays(today, -5), categoryId: expCat('Salaries & wages'), amount: RS(30000), paidTo: 'Kitchen staff', payments: from(cash, RS(30000)), note: '' })
  savePayment(me, { date: addDays(today, -3), partyType: 'customer', partyId: c1, amount: RS(500), payments: [...from(cash, RS(300)), ...from(wallet, RS(200))], note: 'Part payment' })
  saveTransfer(me, { date: addDays(today, -4), fromId: cash, toId: meezan, amount: RS(20000), note: 'Cash deposited' })
  saveTransfer(me, { date: addDays(today, -2), fromId: cash, toId: null, amount: RS(5000), note: 'Owner took home' })
  setCurrentUser(null)
}
