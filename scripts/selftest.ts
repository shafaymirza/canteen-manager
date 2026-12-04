/**
 * Back-end self-test: runs the real services against throwaway databases.
 *   npm run selftest
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REPORTS } from '../src/shared/api'
import { localDate } from '../src/shared/dates'
import { closeDatabase, getDb, openDatabase } from '../src/main/db/database'
import { listRoles, login, logout, needsSetup, saveRole, saveUser, seedDefaults, setupOwner, updateSettings } from '../src/main/services/admin'
import { bulkPrice, getItem, saveItem } from '../src/main/services/catalog'
import { requirePermission, setCurrentUser } from '../src/main/services/core'
import { getSale, savePurchase, saveSale, voidPurchase, voidSale } from '../src/main/services/documents'
import { customerStatement, listCustomers, listSuppliers, saveCustomer, savePayment, saveSupplier, supplierStatement, voidPayment, saveExpense } from '../src/main/services/parties'
import { dashboard, runReport } from '../src/main/services/reports'
import { saveAdjustment, stockCount, stockOf, voidAdjustment, stockMovements } from '../src/main/services/stock'
import { receiptHtml, reportCsv, reportHtml } from '../src/main/print/templates'
import { getAllSettings } from '../src/main/services/admin'
import { seedDemo } from '../src/main/demo'

let passed = 0
function check(name: string, cond: unknown, detail?: unknown): void {
  if (!cond) {
    console.error(`✗ ${name}`, detail ?? '')
    process.exitCode = 1
    throw new Error(`Failed: ${name}`)
  }
  passed++
}
function throws(name: string, fn: () => unknown, match?: RegExp): void {
  try { fn() } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    check(name, !match || match.test(msg), msg)
    return
  }
  check(name, false, 'did not throw')
}

const dir = mkdtempSync(join(tmpdir(), 'canteen-test-'))
try {
  // ------------------------------------------------------------ setup
  openDatabase(join(dir, 'test.db'))
  seedDefaults()
  check('needs setup at first', needsSetup())
  const owner = setupOwner({ canteenName: 'Test Canteen', fullName: 'Owner', username: 'Boss', password: 'secret123' })
  check('owner has every permission', owner.permissions.includes('settings.manage') && owner.username === 'boss')
  throws('setup only once', () => setupOwner({ canteenName: 'x', fullName: 'x', username: 'x', password: 'secret123' }))
  logout()
  throws('wrong password rejected', () => login({ username: 'boss', password: 'nope' }), /Wrong/)
  const me = login({ username: 'BOSS', password: 'secret123' }).id

  const db = getDb()
  const unit = (s: string) => (db.prepare('SELECT id FROM units WHERE short = ?').get(s) as { id: number }).id
  const today = localDate()
  const Q = (n: number) => Math.round(n * 1000)

  // ------------------------------------------------------------ items
  const milk = saveItem(me, { name: 'Milk', kind: 'ingredient', categoryId: null, unitId: unit('L'), salePrice: 0, reorderLevel: Q(5), isActive: true, showOnCounter: false }).id
  const sugar = saveItem(me, { name: 'Sugar', kind: 'ingredient', categoryId: null, unitId: unit('kg'), salePrice: 0, reorderLevel: 0, isActive: true, showOnCounter: false }).id
  const cola = saveItem(me, { name: 'Cola', kind: 'ready', categoryId: null, unitId: unit('btl'), salePrice: 10000, reorderLevel: Q(6), isActive: true, showOnCounter: true }).id
  const tea = saveItem(me, { name: 'Tea', kind: 'dish', categoryId: null, unitId: unit('cup'), salePrice: 6000, reorderLevel: 0, isActive: true, showOnCounter: true,
    recipe: [{ itemId: milk, qty: Q(0.15) }, { itemId: sugar, qty: Q(0.02) }] }).id
  throws('duplicate item name', () => saveItem(me, { name: 'milk', kind: 'ingredient', categoryId: null, unitId: unit('L'), salePrice: 0, reorderLevel: 0, isActive: true, showOnCounter: false }), /already exists/)
  throws('dish cannot contain a dish', () => saveItem(me, { name: 'Tea2', kind: 'dish', categoryId: null, unitId: unit('cup'), salePrice: 1, reorderLevel: 0, isActive: true, showOnCounter: true, recipe: [{ itemId: tea, qty: 1000 }] }), /dish/)
  check('dish has its recipe', getItem(tea).recipe.length === 2)

  // ------------------------------------------------------------ purchases & average cost
  const sup = saveSupplier(me, { name: 'Dairy', phone: '', address: '', openingBalance: 100000, notes: '', isActive: true }).id
  savePurchase(me, { date: today, supplierId: sup, billNo: '1', paid: 0, note: '', lines: [{ itemId: milk, qty: Q(10), unitCost: 20000 }, { itemId: cola, qty: Q(24), unitCost: 8000 }, { itemId: sugar, qty: Q(5), unitCost: 15000 }] })
  const p2 = savePurchase(me, { date: today, supplierId: sup, billNo: '2', paid: 100000, note: '', lines: [{ itemId: milk, qty: Q(10), unitCost: 22000 }] })
  check('milk stock after purchases', stockOf(milk) === Q(20), stockOf(milk))
  check('milk average cost 210', getItem(milk).avgCost === 21000, getItem(milk).avgCost)
  check('purchase total', p2.total === 220000)
  // opening 1000 + first purchase (200000+192000+75000) + second (220000 − 100000 paid)
  check('supplier balance', listSuppliers().find((s) => s.id === sup)!.balance === 100000 + 467000 + 120000, listSuppliers()[0].balance)
  throws('cash purchase must be fully paid', () => savePurchase(me, { date: today, supplierId: null, billNo: '', paid: 0, note: '', lines: [{ itemId: milk, qty: 1000, unitCost: 100 }] }), /fully paid/)
  throws('cannot purchase a dish', () => savePurchase(me, { date: today, supplierId: null, billNo: '', paid: 100, note: '', lines: [{ itemId: tea, qty: 1000, unitCost: 100 }] }), /recipe/)

  // edit purchase 2: cost 240 → average (10×200 + 10×240) / 20 = 220
  savePurchase(me, { id: p2.id, date: today, supplierId: sup, billNo: '2', paid: 100000, note: '', lines: [{ itemId: milk, qty: Q(10), unitCost: 24000 }] })
  check('average cost follows an edited purchase', getItem(milk).avgCost === 22000, getItem(milk).avgCost)

  // ------------------------------------------------------------ sales use recipes
  const sale = saveSale(me, { customerId: null, discount: 0, paymentMethod: 'cash', received: 50000, lines: [{ itemId: tea, qty: Q(2), price: 6000 }, { itemId: cola, qty: Q(1), price: 10000 }] })
  check('sale total', sale.total === 22000, sale.total)
  check('change', sale.change === 28000)
  check('dish sale uses milk from its recipe', stockOf(milk) === Q(20) - Q(0.3), stockOf(milk))
  check('dish sale uses sugar', stockOf(sugar) === Q(5) - Q(0.04))
  check('ready item sale reduces its stock', stockOf(cola) === Q(23))
  // cost: tea 2 × (0.15 L × 220 + 0.02 kg × 150) = 2 × (33 + 3) = 72 rupees... in paisa 7200; cola 8000
  check('sale cost recorded', sale.cost === 6600 + 600 + 8000, sale.cost)
  check('sale numbering', sale.no === 1)
  throws('ingredient cannot be sold', () => saveSale(me, { customerId: null, discount: 0, paymentMethod: 'cash', lines: [{ itemId: milk, qty: 1000, price: 100 }] }), /ingredient/)
  throws('discount above bill', () => saveSale(me, { customerId: null, discount: 999999, paymentMethod: 'cash', lines: [{ itemId: cola, qty: 1000, price: 10000 }] }), /Discount/)

  voidSale(me, sale.id, 'test')
  check('void restores stock', stockOf(milk) === Q(20) && stockOf(cola) === Q(24))
  throws('void twice', () => voidSale(me, sale.id, 'again'), /Already/)
  check('voided sale keeps its record', !!getSale(sale.id).voidedAt)

  // ------------------------------------------------------------ edit a sale
  const s2 = saveSale(me, { customerId: null, discount: 1000, paymentMethod: 'card', lines: [{ itemId: cola, qty: Q(3), price: 10000 }] })
  check('discount applied', s2.total === 29000)
  const s2e = saveSale(me, { id: s2.id, customerId: null, discount: 0, paymentMethod: 'card', lines: [{ itemId: cola, qty: Q(2), price: 10000 }] })
  check('edited sale keeps its number', s2e.no === s2.no && s2e.total === 20000)
  check('edited sale stock', stockOf(cola) === Q(22))

  // ------------------------------------------------------------ customers & khata
  const cust = saveCustomer(me, { name: 'Ahmed', phone: '', type: 'Staff', creditLimit: 30000, openingBalance: 5000, notes: '', isActive: true }).id
  saveSale(me, { customerId: cust, discount: 0, paymentMethod: 'credit', paid: 2000, lines: [{ itemId: tea, qty: Q(3), price: 6000 }] })
  check('khata balance', listCustomers().find((c) => c.id === cust)!.balance === 5000 + 18000 - 2000)
  throws('credit limit enforced', () => saveSale(me, { customerId: cust, discount: 0, paymentMethod: 'credit', lines: [{ itemId: cola, qty: Q(2), price: 10000 }] }), /credit limit/)
  throws('credit needs a customer', () => saveSale(me, { customerId: null, discount: 0, paymentMethod: 'credit', lines: [{ itemId: cola, qty: Q(1), price: 10000 }] }), /customer/)
  const pay = savePayment(me, { date: today, partyType: 'customer', partyId: cust, amount: 10000, method: 'cash', note: '' })
  check('payment reduces khata', listCustomers().find((c) => c.id === cust)!.balance === 11000)
  const st = customerStatement({ id: cust, from: today, to: today })
  check('statement closing equals balance', st.closing === 11000 && st.opening === 5000, st)
  voidPayment(me, pay.id, 'mistake')
  check('voided payment back on khata', listCustomers().find((c) => c.id === cust)!.balance === 21000)
  check('supplier statement', supplierStatement({ id: sup, from: today, to: today }).closing === listSuppliers().find((s) => s.id === sup)!.balance)

  // ------------------------------------------------------------ adjustments & counts
  const before = stockOf(milk)
  throws('wastage must be negative', () => saveAdjustment(me, { date: today, itemId: milk, qty: Q(1), reason: 'wastage', note: '' }), /negative/)
  throws('dish has no stock to adjust', () => saveAdjustment(me, { date: today, itemId: tea, qty: -Q(1), reason: 'wastage', note: '' }), /recipe/)
  const w = saveAdjustment(me, { date: today, itemId: milk, qty: -Q(2), reason: 'wastage', note: 'sour' })
  check('wastage reduces stock', stockOf(milk) === before - Q(2))
  check('wastage valued at average cost', w.value === -44000, w.value)
  voidAdjustment(me, w.id, 'oops')
  check('void wastage restores stock', stockOf(milk) === before)
  const changed = stockCount(me, { date: today, note: '', counts: [{ itemId: milk, counted: Q(15) }, { itemId: cola, counted: stockOf(cola) }] })
  check('stock count only posts differences', changed === 1)
  check('stock count sets the counted quantity', stockOf(milk) === Q(15))
  const mv = stockMovements({ itemId: milk, from: today, to: today })
  check('movement history ends at stock', mv[mv.length - 1].balance === Q(15))
  saveAdjustment(me, { date: today, itemId: sugar, qty: Q(1), reason: 'opening', unitCost: 30000, note: '' })
  check('opening stock changes average cost', getItem(sugar).avgCost > 15000)

  // ------------------------------------------------------------ no-stock rule
  updateSettings(me, { 'sales.allow_no_stock': false })
  throws('selling more than stock is blocked when not allowed', () => saveSale(me, { customerId: null, discount: 0, paymentMethod: 'cash', lines: [{ itemId: cola, qty: Q(500), price: 10000 }] }), /Not enough Cola/)
  updateSettings(me, { 'sales.allow_no_stock': true, 'sales.tax_percent': 5 })
  const taxed = saveSale(me, { customerId: null, discount: 0, paymentMethod: 'cash', lines: [{ itemId: cola, qty: Q(1), price: 10000 }] })
  check('sales tax', taxed.tax === 500 && taxed.total === 10500)
  updateSettings(me, { 'sales.tax_percent': 0 })

  // ------------------------------------------------------------ voiding a purchase
  const p3 = savePurchase(me, { date: today, supplierId: sup, billNo: '', paid: 0, note: '', lines: [{ itemId: cola, qty: Q(12), unitCost: 9000 }] })
  const colaBefore = stockOf(cola)
  voidPurchase(me, p3.id, 'returned')
  check('void purchase removes stock', stockOf(cola) === colaBefore - Q(12))

  // ------------------------------------------------------------ prices
  check('bulk price +10%', bulkPrice(me, { itemIds: [tea, cola], mode: 'percent', value: 10, roundTo: 500 }) === 2)
  check('rounded new price', getItem(tea).salePrice === 6500 && getItem(cola).salePrice === 11000, [getItem(tea).salePrice, getItem(cola).salePrice])

  // ------------------------------------------------------------ expenses, reports, dashboard
  const gas = (db.prepare("SELECT id FROM categories WHERE kind = 'expense' AND name = 'Gas'").get() as { id: number }).id
  saveExpense(me, { date: today, categoryId: gas, amount: 250000, paidTo: 'Gas co', method: 'cash', note: '' })
  for (const r of REPORTS) {
    const res = runReport({ id: r.id, from: today, to: today })
    check(`report ${r.id} runs`, Array.isArray(res.rows) && res.columns.length > 0)
    check(`report ${r.id} csv`, reportCsv(res).length > 0 && reportHtml(res, getAllSettings()).includes('<table>'))
  }
  const pl = runReport({ id: 'profit_loss', from: today, to: today })
  const net = pl.rows.find((r) => r['line'] === 'Net profit')!['amount'] as number
  const sales = runReport({ id: 'daily_sales', from: today, to: today }).totals!
  check('net profit = gross profit + adjustments − expenses', net === (sales['profit'] as number) + (pl.rows.find((r) => r['line'] === 'Wastage & stock adjustments')!['amount'] as number) - 250000, { net, sales })
  const dash = dashboard()
  check('dashboard sales today', dash.salesToday === sales['total'] && dash.billsToday === sales['bills'])
  check('receipt prints', receiptHtml(getSale(taxed.id), getAllSettings()).includes('TOTAL'))

  // ------------------------------------------------------------ roles & permissions
  const cashierRole = listRoles().find((r) => r.code === 'cashier')!
  saveUser(me, { username: 'cash1', fullName: 'Cashier One', roleId: cashierRole.id, isActive: true, password: 'pass1234' })
  throws('owner cannot be removed', () => saveUser(me, { id: me, username: 'boss', fullName: 'Owner', roleId: cashierRole.id, isActive: true }), /owner/)
  logout()
  const cashierId = login({ username: 'cash1', password: 'pass1234' }).id
  db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'cash1'").run()
  throws('cashier cannot see reports', () => requirePermission('reports.view'), /permission/)
  throws('cashier cannot change price', () => saveSale(cashierId, { customerId: null, discount: 0, paymentMethod: 'cash', lines: [{ itemId: cola, qty: Q(1), price: 1 }] }), /not allowed/)
  const cs = saveSale(cashierId, { customerId: null, discount: 0, paymentMethod: 'cash', lines: [{ itemId: cola, qty: Q(1), price: 11000 }] })
  check('cashier can sell at list price', cs.total === 11000)
  logout()
  login({ username: 'boss', password: 'secret123' })
  saveRole(me, { id: cashierRole.id, name: 'Cashier', permissions: ['pos.sell', 'sales.price_change'] })
  check('role permissions editable', listRoles().find((r) => r.id === cashierRole.id)!.permissions.includes('sales.price_change'))
  setCurrentUser(null)
  closeDatabase()

  // ------------------------------------------------------------ full demo data
  openDatabase(join(dir, 'demo.db'))
  seedDefaults()
  seedDemo()
  const demo = dashboard()
  check('demo data loads', demo.last7.some((d) => d.sales > 0), demo.last7)
  for (const r of REPORTS) runReport({ id: r.id, from: '2000-01-01', to: today })
  closeDatabase()

  console.log(`✓ All ${passed} checks passed`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  try { closeDatabase() } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true })
}
