/**
 * Back-end self-test: runs the real services against throwaway databases.
 *   npm run selftest
 */
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REPORTS } from '../src/shared/api'
import { localDate } from '../src/shared/dates'
import { closeDatabase, getDb, openDatabase } from '../src/main/db/database'
import { runMigrations } from '../src/main/db/schema'
import { listRoles, login, logout, needsSetup, saveRole, saveUser, seedDefaults, setupOwner, updateSettings } from '../src/main/services/admin'
import { accountOptions, accountStatement, listAccounts, saveAccount, saveTransfer, voidTransfer } from '../src/main/services/accounts'
import { bulkPrice, getItem, saveItem, saveUnit } from '../src/main/services/catalog'
import { requirePermission, setCurrentUser } from '../src/main/services/core'
import { getSale, savePurchase, saveSale, voidPurchase, voidSale } from '../src/main/services/documents'
import { customerStatement, listCustomers, listSuppliers, saveCustomer, savePayment, saveSupplier, supplierStatement, voidPayment, saveExpense } from '../src/main/services/parties'
import { dashboard, runReport } from '../src/main/services/reports'
import { saveAdjustment, stockCount, stockLevels, stockOf, voidAdjustment, stockMovements } from '../src/main/services/stock'
import { receiptHtml, reportCsv, reportHtml } from '../src/main/print/templates'
import { getAllSettings } from '../src/main/services/admin'
import { listItems } from '../src/main/services/catalog'
import { addStarterMenu, starterMenu } from '../src/main/services/starter'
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

  // ------------------------------------------------------------ cash & banks
  check('a new database has just the cash account', accountOptions().length === 1 && accountOptions()[0].kind === 'cash')
  const cash = accountOptions()[0].id
  const bank = saveAccount(me, { name: 'Meezan Bank', accountNo: 'PK-001', openingBalance: 500000, isActive: true }).id
  const bank2 = saveAccount(me, { name: 'HBL', accountNo: '', openingBalance: 0, isActive: true }).id
  throws('duplicate bank name', () => saveAccount(me, { name: ' meezan  bank ', accountNo: '', openingBalance: 0, isActive: true }), /already exists/)
  throws('duplicate account number', () => saveAccount(me, { name: 'Other', accountNo: 'pk001', openingBalance: 0, isActive: true }), /account number/)
  throws('cash account cannot be closed', () => saveAccount(me, { id: cash, name: 'Cash', accountNo: '', openingBalance: 0, isActive: false }), /cannot be closed/)
  const C = (amount: number) => [{ accountId: cash, amount }]
  const B = (amount: number) => [{ accountId: bank, amount }]
  const bal = (id: number) => listAccounts().find((a) => a.id === id)!.balance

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
  savePurchase(me, { date: today, supplierId: sup, billNo: '1', payments: [], note: '', lines: [{ itemId: milk, qty: Q(10), unitCost: 20000 }, { itemId: cola, qty: Q(24), unitCost: 8000 }, { itemId: sugar, qty: Q(5), unitCost: 15000 }] })
  const p2 = savePurchase(me, { date: today, supplierId: sup, billNo: '2', payments: C(100000), note: '', lines: [{ itemId: milk, qty: Q(10), unitCost: 22000 }] })
  check('milk stock after purchases', stockOf(milk) === Q(20), stockOf(milk))
  check('milk average cost 210', getItem(milk).avgCost === 21000, getItem(milk).avgCost)
  check('purchase total', p2.total === 220000)
  // opening 1000 + first purchase (200000+192000+75000) + second (220000 − 100000 paid)
  check('supplier balance', listSuppliers().find((s) => s.id === sup)!.balance === 100000 + 467000 + 120000, listSuppliers()[0].balance)
  throws('cash purchase must be fully paid', () => savePurchase(me, { date: today, supplierId: null, billNo: '', payments: [], note: '', lines: [{ itemId: milk, qty: 1000, unitCost: 100 }] }), /fully paid/)
  throws('cannot purchase a dish', () => savePurchase(me, { date: today, supplierId: null, billNo: '', payments: C(100), note: '', lines: [{ itemId: tea, qty: 1000, unitCost: 100 }] }), /recipe/)

  // edit purchase 2: cost 240 → average (10×200 + 10×240) / 20 = 220
  savePurchase(me, { id: p2.id, date: today, supplierId: sup, billNo: '2', payments: C(100000), note: '', lines: [{ itemId: milk, qty: Q(10), unitCost: 24000 }] })
  check('average cost follows an edited purchase', getItem(milk).avgCost === 22000, getItem(milk).avgCost)

  // ------------------------------------------------------------ sales use recipes
  const sale = saveSale(me, { customerId: null, discount: 0, payments: C(22000), received: 50000, lines: [{ itemId: tea, qty: Q(2), price: 6000 }, { itemId: cola, qty: Q(1), price: 10000 }] })
  check('sale total', sale.total === 22000, sale.total)
  check('change', sale.change === 28000)
  check('dish sale uses milk from its recipe', stockOf(milk) === Q(20) - Q(0.3), stockOf(milk))
  check('dish sale uses sugar', stockOf(sugar) === Q(5) - Q(0.04))
  check('ready item sale reduces its stock', stockOf(cola) === Q(23))
  // cost: tea 2 × (0.15 L × 220 + 0.02 kg × 150) = 2 × (33 + 3) = 72 rupees... in paisa 7200; cola 8000
  check('sale cost recorded', sale.cost === 6600 + 600 + 8000, sale.cost)
  check('sale numbering', sale.no === 1)
  throws('ingredient cannot be sold', () => saveSale(me, { customerId: null, discount: 0, payments: [], lines: [{ itemId: milk, qty: 1000, price: 100 }] }), /ingredient/)
  throws('discount above bill', () => saveSale(me, { customerId: null, discount: 999999, payments: [], lines: [{ itemId: cola, qty: 1000, price: 10000 }] }), /Discount/)

  voidSale(me, sale.id, 'test')
  check('void restores stock', stockOf(milk) === Q(20) && stockOf(cola) === Q(24))
  throws('void twice', () => voidSale(me, sale.id, 'again'), /Already/)
  check('voided sale keeps its record', !!getSale(sale.id).voidedAt)

  // ------------------------------------------------------------ edit a sale
  const s2 = saveSale(me, { customerId: null, discount: 1000, payments: B(29000), lines: [{ itemId: cola, qty: Q(3), price: 10000 }] })
  check('discount applied', s2.total === 29000)
  const s2e = saveSale(me, { id: s2.id, customerId: null, discount: 0, payments: B(20000), lines: [{ itemId: cola, qty: Q(2), price: 10000 }] })
  check('edited sale keeps its number', s2e.no === s2.no && s2e.total === 20000)
  check('edited sale stock', stockOf(cola) === Q(22))

  // ------------------------------------------------------------ customers & khata
  const cust = saveCustomer(me, { name: 'Ahmed', phone: '', type: 'Staff', creditLimit: 30000, openingBalance: 5000, notes: '', isActive: true }).id
  saveSale(me, { customerId: cust, discount: 0, payments: C(2000), lines: [{ itemId: tea, qty: Q(3), price: 6000 }] })
  check('khata balance', listCustomers().find((c) => c.id === cust)!.balance === 5000 + 18000 - 2000)
  throws('credit limit enforced', () => saveSale(me, { customerId: cust, discount: 0, payments: [], lines: [{ itemId: cola, qty: Q(2), price: 10000 }] }), /credit limit/)
  throws('credit needs a customer', () => saveSale(me, { customerId: null, discount: 0, payments: [], lines: [{ itemId: cola, qty: Q(1), price: 10000 }] }), /customer/)
  const pay = savePayment(me, { date: today, partyType: 'customer', partyId: cust, amount: 10000, payments: C(10000), note: '' })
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
  throws('selling more than stock is blocked when not allowed', () => saveSale(me, { customerId: null, discount: 0, payments: C(5000000), lines: [{ itemId: cola, qty: Q(500), price: 10000 }] }), /Not enough Cola/)
  updateSettings(me, { 'sales.allow_no_stock': true, 'sales.tax_percent': 5 })
  const taxed = saveSale(me, { customerId: null, discount: 0, payments: C(10500), lines: [{ itemId: cola, qty: Q(1), price: 10000 }] })
  check('sales tax', taxed.tax === 500 && taxed.total === 10500)
  updateSettings(me, { 'sales.tax_percent': 0 })

  // ------------------------------------------------------------ voiding a purchase
  const p3 = savePurchase(me, { date: today, supplierId: sup, billNo: '', payments: [], note: '', lines: [{ itemId: cola, qty: Q(12), unitCost: 9000 }] })
  const colaBefore = stockOf(cola)
  voidPurchase(me, p3.id, 'returned')
  check('void purchase removes stock', stockOf(cola) === colaBefore - Q(12))

  // ------------------------------------------------------------ prices
  check('bulk price +10%', bulkPrice(me, { itemIds: [tea, cola], mode: 'percent', value: 10, roundTo: 500 }) === 2)
  check('rounded new price', getItem(tea).salePrice === 6500 && getItem(cola).salePrice === 11000, [getItem(tea).salePrice, getItem(cola).salePrice])

  // ------------------------------------------------------------ expenses, reports, dashboard
  const gas = (db.prepare("SELECT id FROM categories WHERE kind = 'expense' AND name = 'Gas'").get() as { id: number }).id
  saveExpense(me, { date: today, categoryId: gas, amount: 250000, paidTo: 'Gas co', payments: C(250000), note: '' })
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

  // ------------------------------------------------------------ part cash, part bank
  {
    const c0 = bal(cash), b0 = bal(bank), h0 = bal(bank2)
    const price = getItem(cola).salePrice
    const buy = (payments: { accountId: number; amount: number }[], extra = {}) => saveSale(me, { customerId: null, discount: 0, payments, lines: [{ itemId: cola, qty: Q(2), price }], ...extra })
    const split = buy([...C(12000), ...B(price * 2 - 12000)], { received: 15000 })
    check('split sale: cash part in the drawer, bank part in the bank', bal(cash) === c0 + 12000 && bal(bank) === b0 + price * 2 - 12000)
    check('split sale: change is from the cash part', split.change === 3000 && split.payments.length === 2)
    check('receipt shows both parts', /Paid: Cash/.test(receiptHtml(split, getAllSettings())) && /Paid: Meezan Bank/.test(receiptHtml(split, getAllSettings())))
    throws('overpaid bill', () => buy([...C(price * 2), ...B(1)]), /more than/)
    throws('underpaid bill without a customer', () => buy(C(100)), /customer/)
    throws('cash received less than the cash part', () => buy([...C(12000), ...B(price * 2 - 12000)], { received: 11000 }), /less than/)
    throws('unknown bank', () => buy([{ accountId: 999, amount: price * 2 }]), /bank/)
    saveSale(me, { id: split.id, customerId: null, discount: 0, payments: [{ accountId: bank2, amount: price * 2 }], lines: [{ itemId: cola, qty: Q(2), price }] })
    check('editing a sale moves the money to the new account', bal(cash) === c0 && bal(bank) === b0 && bal(bank2) === h0 + price * 2)
    voidSale(me, split.id, 'x')
    check('voiding a sale takes the money back out', bal(bank2) === h0)
    check('voided bill still shows how it was paid', getSale(split.id).payments.length === 1)
    const kh = saveSale(me, { customerId: cust, discount: 0, payments: [...C(2000), ...B(3000)], lines: [{ itemId: tea, qty: Q(1), price: 6500 }] })
    check('part cash, part bank, rest on khata', kh.paid === 5000 && kh.total - kh.paid === 1500)
    const rcv = savePayment(me, { date: today, partyType: 'customer', partyId: cust, amount: 1500, payments: [...C(500), ...B(1000)], note: '' })
    check('customer payment split', rcv.payments.length === 2 && bal(cash) === c0 + 2500 && bal(bank) === b0 + 4000)
    throws('split must add up', () => savePayment(me, { date: today, partyType: 'customer', partyId: cust, amount: 1500, payments: C(500), note: '', allowDuplicate: true }), /add up/)
    throws('same payment twice warns', () => savePayment(me, { date: today, partyType: 'customer', partyId: cust, amount: 1500, payments: C(1500), note: '' }), /already recorded/)
    const again = savePayment(me, { date: today, partyType: 'customer', partyId: cust, amount: 1500, payments: C(1500), note: '', allowDuplicate: true })
    voidPayment(me, again.id, 'x')
    const tr = saveTransfer(me, { date: today, fromId: cash, toId: bank2, amount: 1000, note: '' })
    check('transfer moves money', bal(cash) === c0 + 1500 && bal(bank2) === h0 + 1000)
    throws('same transfer twice warns', () => saveTransfer(me, { date: today, fromId: cash, toId: bank2, amount: 1000, note: '' }), /already recorded/)
    voidTransfer(me, tr.id, 'x')
    check('voided transfer undone', bal(cash) === c0 + 2500 && bal(bank2) === h0)
    saveTransfer(me, { date: today, fromId: null, toId: cash, amount: 700, note: 'owner' })
    check('money added by the owner', bal(cash) === c0 + 3200)
    saveAccount(me, { id: bank2, name: 'HBL', accountNo: '', openingBalance: 0, isActive: false })
    throws('closed bank cannot be used', () => buy([{ accountId: bank2, amount: price * 2 }]), /closed/)
  }

  // ------------------------------------------------------------ reports agree with each other
  {
    saveSale(me, { customerId: null, discount: 777, payments: C(6500 * 3 + 11000 - 777), lines: [{ itemId: tea, qty: Q(3), price: 6500 }, { itemId: cola, qty: Q(1), price: 11000 }] })
    const rep = (id: (typeof REPORTS)[number]['id']) => runReport({ id, from: today, to: today })
    const d = rep('daily_sales').totals!, n = (v: unknown) => Number(v)
    check('cash + bank + khata = total sales', n(d['cash']) + n(d['bank']) + n(d['khata']) === n(d['total']), d)
    check('sales by payment adds up to total sales', rep('sales_by_payment').totals!['amount'] === d['total'])
    for (const id of ['sales_by_item', 'sales_by_category'] as const) {
      const t = rep(id).totals!
      check(`${id} profit and discount match`, t['profit'] === d['profit'] && t['discount'] === d['discount'] && t['net'] === n(d['gross']) - n(d['discount']), { t, d })
    }
    check('gross profit matches P&L', rep('profit_loss').rows.find((r) => r['line'] === 'Gross profit')!['amount'] === d['profit'])
    const sumRep = rep('accounts_summary')
    for (const a of listAccounts()) {
      const r = sumRep.rows.find((x) => x['name'] === a.name)!
      check(`${a.name}: summary closing = balance`, r['closing'] === a.balance, r)
      check(`${a.name}: summary adds up`, n(r['opening']) + n(r['sales']) + n(r['received']) + n(r['moved_in']) - n(r['purchases']) - n(r['suppliers']) - n(r['expenses']) - n(r['moved_out']) === n(r['closing']), r)
      const st = accountStatement({ id: a.id, from: today, to: today })
      check(`${a.name}: statement closing = balance`, st.closing === a.balance && st.opening === a.openingBalance)
    }
    const book = rep('account_book').totals!
    check('cash & bank book matches balances', n(book['money_in']) - n(book['money_out']) === listAccounts().reduce((s, a) => s + a.balance - a.openingBalance, 0))
    const dd = dashboard()
    check('dashboard cash and bank', dd.cashBalance === bal(cash) && dd.bankBalance === bal(bank) + bal(bank2))
  }

  // ------------------------------------------------------------ nothing entered twice
  throws('extra spaces do not make a new item', () => saveItem(me, { name: '  Sugar ', kind: 'ingredient', categoryId: null, unitId: unit('kg'), salePrice: 0, reorderLevel: 0, isActive: true, showOnCounter: false }), /already exists/)
  throws('same supplier bill twice', () => savePurchase(me, { date: today, supplierId: sup, billNo: '2', payments: [], note: '', lines: [{ itemId: milk, qty: 1000, unitCost: 100 }] }), /already entered/)
  throws('same item twice on a purchase', () => savePurchase(me, { date: today, supplierId: sup, billNo: '77', payments: [], note: '', lines: [{ itemId: milk, qty: 1000, unitCost: 100 }, { itemId: milk, qty: 1000, unitCost: 100 }] }), /twice/)
  throws('same expense twice warns', () => saveExpense(me, { date: today, categoryId: gas, amount: 250000, paidTo: 'gas CO', payments: C(250000), note: '' }), /already recorded/)
  throws('opening stock once per item', () => saveAdjustment(me, { date: today, itemId: sugar, qty: Q(1), reason: 'opening', unitCost: 1, note: '' }), /already entered/)
  throws('two units with the same short name', () => saveUnit(me, { name: 'Kilo', short: 'KG', allowDecimal: true, isActive: true }), /already uses/)
  saveCustomer(me, { name: 'Phone A', phone: '0300-1234567', type: '', creditLimit: 0, openingBalance: 0, notes: '', isActive: true })
  throws('same phone warns', () => saveCustomer(me, { name: 'Phone B', phone: '03001234567', type: '', creditLimit: 0, openingBalance: 0, notes: '', isActive: true }), /phone/)

  // ------------------------------------------------------------ roles & permissions
  const cashierRole = listRoles().find((r) => r.code === 'cashier')!
  saveUser(me, { username: 'cash1', fullName: 'Cashier One', roleId: cashierRole.id, isActive: true, password: 'pass1234' })
  throws('owner cannot be removed', () => saveUser(me, { id: me, username: 'boss', fullName: 'Owner', roleId: cashierRole.id, isActive: true }), /owner/)
  logout()
  const cashierId = login({ username: 'cash1', password: 'pass1234' }).id
  db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'cash1'").run()
  throws('cashier cannot see reports', () => requirePermission('reports.view'), /permission/)
  throws('cashier cannot change price', () => saveSale(cashierId, { customerId: null, discount: 0, payments: [], lines: [{ itemId: cola, qty: Q(1), price: 1 }] }), /not allowed/)
  const cs = saveSale(cashierId, { customerId: null, discount: 0, payments: C(11000), lines: [{ itemId: cola, qty: Q(1), price: 11000 }] })
  check('cashier can sell at list price', cs.total === 11000)
  logout()
  login({ username: 'boss', password: 'secret123' })
  saveRole(me, { id: cashierRole.id, name: 'Cashier', permissions: ['pos.sell', 'sales.price_change'] })
  check('role permissions editable', listRoles().find((r) => r.id === cashierRole.id)!.permissions.includes('sales.price_change'))
  setCurrentUser(null)
  closeDatabase()

  // ------------------------------------------------------------ costing: worked out by hand, in rupees
  {
    openDatabase(join(dir, 'cost.db'))
    seedDefaults()
    const me = setupOwner({ canteenName: 'C', fullName: 'O', username: 'o', password: 'secret123' }).id
    const db = getDb()
    const u = (s: string) => (db.prepare('SELECT id FROM units WHERE short = ?').get(s) as { id: number }).id
    const cash = accountOptions()[0].id
    const R = (n: number) => Math.round(n * 100)
    const day1 = '2026-01-01', day2 = '2026-01-02', day3 = '2026-01-03'
    const base = { categoryId: null, reorderLevel: 0, isActive: true }
    const ing = (name: string, unit: string, startCost = 0) => saveItem(me, { ...base, name, kind: 'ingredient', unitId: u(unit), salePrice: 0, showOnCounter: false, startCost: R(startCost) }).id
    const dish = (name: string, price: number, recipe: [number, number][], extra = {}) => saveItem(me, { ...base, name, kind: 'dish', unitId: u('plate'), salePrice: R(price), showOnCounter: price > 0, recipe: recipe.map(([itemId, q]) => ({ itemId, qty: Q(q) })), ...extra }).id
    const buy = (date: string, itemId: number, qty: number, cost: number, id?: number) => savePurchase(me, { id, date, supplierId: null, billNo: '', payments: [{ accountId: cash, amount: R(qty * cost) }], note: '', allowDuplicate: true, lines: [{ itemId, qty: Q(qty), unitCost: R(cost) }] })
    const sell = (date: string, itemId: number, qty: number) => { const p = getItem(itemId).salePrice; return saveSale(me, { date, customerId: null, discount: 0, payments: [{ accountId: cash, amount: p * qty }], lines: [{ itemId, qty: Q(qty), price: p }] }) }
    const cost = (id: number) => getSale(id).cost
    const pl = (line: string, from = day1, to = day3) => (runReport({ id: 'profit_loss', from, to }).rows.find((r) => r['line'] === line)?.['amount'] ?? null) as number | null
    const warn = (from = day1, to = day3) => runReport({ id: 'profit_loss', from, to }).notes!.filter((n) => n.tone === 'warning').flatMap((n) => n.lines)

    const bun = ing('Bun', 'pc'), fillet = ing('Fillet', 'pc'), oil = ing('Oil', 'L')
    const zinger = dish('Zinger', 380, [[bun, 1], [fillet, 1], [oil, 0.05]])
    check('missing costs are named', getItem(zinger).missingCosts.join() === 'Bun,Fillet,Oil', getItem(zinger).missingCosts)

    // Sold before any price is known: warned, then put right by itself.
    const early = sell(day1, zinger, 2)
    check('sale with no known cost', early.cost === 0)
    check('profit report warns', warn().length === 1 && /Zinger.*Bun, Fillet, Oil/.test(warn()[0]), warn())
    check('dashboard counts the problem', dashboard().costProblems === 0 && runReport({ id: 'profit_loss', from: day2, to: day3 }).notes!.every((n) => n.tone === 'info'))
    buy(day1, bun, 10, 30); buy(day1, fillet, 10, 130)
    check('still warns about the oil', /buying price of Oil$/.test(warn()[0]), warn())
    const oilBill = buy(day1, oil, 10, 600)
    check('early sale gets its cost: 2 x (30 + 130 + 0.05 x 600)', cost(early.id) === R(380), cost(early.id))
    check('warning gone', warn().length === 0, warn())
    check('profit 760 - 380', pl('Gross profit') === R(380))
    check('cost shown on the menu', getItem(zinger).unitCost === R(190) && !getItem(zinger).missingCosts.length)

    // A wrong price corrected later.
    buy(day1, oil, 10, 500, oilBill.id)
    check('corrected price corrects past sales: 2 x 185', cost(early.id) === R(370), cost(early.id))
    // A dearer purchase changes later sales only: buns (8 x 30 + 8 x 40) / 16 = 35
    buy(day2, bun, 8, 40)
    const late = sell(day2, zinger, 1)
    check('new average cost from the new purchase: 35 + 130 + 25', cost(late.id) === R(190), cost(late.id))
    check('earlier sale keeps its own cost', cost(early.id) === R(370))

    // Kitchen batch inside a dish, and a recipe that makes many servings.
    const tikka = dish('Tikka', 0, [[fillet, 4], [oil, 0.2]], { isPrep: true, recipeYield: Q(2) })           // (520 + 100) / 2 = 310 each
    const wrap = dish('Wrap', 250, [[tikka, 0.1], [bun, 1]])                                                    // 31 + 35 = 66
    check('batch cost per unit', getItem(tikka).unitCost === R(310), getItem(tikka).unitCost)
    check('dish made from a batch', getItem(wrap).unitCost === R(66), getItem(wrap).unitCost)
    const f0 = stockOf(fillet), o0 = stockOf(oil), b0 = stockOf(bun)
    const wr = sell(day2, wrap, 2)
    check('selling it uses the raw ingredients', f0 - stockOf(fillet) === Q(0.4) && o0 - stockOf(oil) === Q(0.02) && b0 - stockOf(bun) === Q(2))
    check('and records their cost', cost(wr.id) === R(132), cost(wr.id))
    const soup = dish('Soup', 200, [[fillet, 5], [oil, 0.5]], { recipeYield: Q(10) })                           // (650 + 250) / 10 = 90
    check('recipe for 10 cups, cost per cup', getItem(soup).unitCost === R(90), getItem(soup).unitCost)
    check('selling 3 cups', cost(sell(day2, soup, 3).id) === R(270))
    throws('a batch cannot be sold', () => saveSale(me, { customerId: null, discount: 0, payments: [], lines: [{ itemId: tikka, qty: 1000, price: 0 }] }), /batch/)
    throws('a batch cannot contain itself', () => saveItem(me, { ...getItem(tikka), recipe: [{ itemId: tikka, qty: 1 }] }), /own recipe/)
    const gravy = dish('Gravy', 0, [[tikka, 1]], { isPrep: true })
    throws('nor in a circle', () => saveItem(me, { ...getItem(tikka), recipe: [{ itemId: gravy, qty: 1 }] }), /own recipe/)
    throws('a dish cannot go in a recipe', () => dish('Bad', 1, [[wrap, 1]]), /is a dish/)
    throws('the unit of a used ingredient is fixed', () => saveItem(me, { ...getItem(oil), unitId: u('kg') }), /unit cannot change/)

    // A dish sold without a recipe, which is added afterwards.
    const tea = dish('Tea', 60, [])
    const t1 = sell(day2, tea, 4)
    check('no recipe warns', warn().some((l) => /Tea.*recipe/.test(l)), warn())
    const before = stockOf(oil)
    saveItem(me, { ...getItem(tea), recipe: [{ itemId: oil, qty: Q(0.01) }] })
    check('adding the recipe puts past sales right', cost(t1.id) === R(20) && before - stockOf(oil) === Q(0.04), [cost(t1.id), before - stockOf(oil)])
    check('no warnings left', warn().length === 0, warn())

    // A buying price typed on the item counts until the first purchase.
    const box = ing('Box', 'pc', 15)
    const fries = dish('Fries', 100, [[box, 1]])
    const fr = sell(day2, fries, 1)
    check('typed buying price is used', cost(fr.id) === R(15) && getItem(box).costFromPurchases === false)
    buy(day3, box, 10, 18)
    check('then the purchase takes over, for later sales', cost(sell(day3, fries, 1).id) === R(18) && cost(fr.id) === R(15) && getItem(box).costFromPurchases)

    // The oil: what was really used, found by counting.
    const expect = stockOf(oil)
    stockCount(me, { date: day3, note: '', counts: [{ itemId: oil, counted: expect - Q(1.5) }, { itemId: bun, counted: stockOf(bun) }] })
    const usage = runReport({ id: 'item_usage', from: day1, to: day3 })
    const row = usage.rows.find((r) => r['name'] === 'Oil')!
    check('extra oil: 1.5 L at 500', row['extra'] === Q(1.5) && row['cost'] === R(750), row)
    check('really used = start + bought - left', (row['opening'] as number) + (row['bought'] as number) - (row['actual'] as number) === stockOf(oil) && row['left'] === stockOf(oil), row)
    check('counted and matching', usage.rows.find((r) => r['name'] === 'Bun')!['extra'] === 0)
    check('not counted', usage.rows.find((r) => r['name'] === 'Fillet')!['extra'] === null)
    check('extra cost comes off the profit', pl('Wastage & stock adjustments') === -R(750) && usage.totals!['cost'] === R(750))

    // Every rupee spent on stock is in the cost of sales, in wastage, or still in stock.
    const spent = runReport({ id: 'purchases', from: day1, to: day3 }).totals!['total'] as number
    const inStock = stockLevels().reduce((s, r) => s + r.value, 0)
    const used = -(pl('Less: cost of items sold') ?? 0)
    // (one box was sold at its typed price of 15 before any was bought: it is outside the purchases)
    check('money spent = cost sold + wastage + stock left', Math.abs(spent - (used + R(750) + inStock)) <= R(18), { spent, used, inStock })
    saveExpense(me, { date: day3, categoryId: (db.prepare("SELECT id FROM categories WHERE name = 'Gas'").get() as { id: number }).id, amount: R(100), paidTo: '', payments: [{ accountId: cash, amount: R(100) }], note: '' })
    check('net profit by hand', pl('Net profit') === R(380 * 3 + 250 * 2 + 200 * 3 + 60 * 4 + 100 * 2) - R(370 + 190 + 132 + 270 + 20 + 15 + 18) - R(750) - R(100), pl('Net profit'))

    // Counted since: a recipe added later does not charge twice.
    const s4 = dish('Late', 50, [])
    const ls = sell(day3, s4, 2)
    const o3 = stockOf(oil)
    saveItem(me, { ...getItem(s4), recipe: [{ itemId: oil, qty: Q(0.1) }] })
    check('already counted, so not taken again', stockOf(oil) === o3 && cost(ls.id) === 0)

    // The canteen's menu.
    check('menu is offered', starterMenu(me).offered)
    const n = addStarterMenu(me)
    check('menu added', n === 29 + 14, n)
    check('menu is not added twice', addStarterMenu(me) === 0 && !starterMenu(me).offered)
    const zb = listItems().find((i) => i.name === 'Crispy Zinger Burger')!
    check('menu prices', zb.salePrice === R(380) && listItems().find((i) => i.name === 'Loaded Fries')!.salePrice === R(400))
    check('no guessed costs in real use', zb.unitCost === 0 && zb.missingCosts.length === 7, zb.missingCosts)
    check('item without a price is not on the counter', listItems().find((i) => i.name === 'Chicken Cheese Box Patty')!.showOnCounter === false)
    setCurrentUser(null)
    closeDatabase()
  }

  // ------------------------------------------------------------ full demo data
  openDatabase(join(dir, 'demo.db'))
  seedDefaults()
  seedDemo()
  const demo = dashboard()
  check('demo data loads', demo.last7.some((d) => d.sales > 0), demo.last7)
  for (const r of REPORTS) runReport({ id: r.id, from: '2000-01-01', to: today })
  {
    // In a month of demo trading too: opening stock + purchases = cost of sales + wastage + what is left.
    const d = getDb()
    const val = (sql: string) => (d.prepare(sql).get() as { v: number }).v
    const inn = val('SELECT SUM(qty * unit_cost / 1000.0) AS v FROM stock_movements WHERE unit_cost IS NOT NULL')
    const sold = val('SELECT SUM(l.cost) AS v FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE s.voided_at IS NULL')
    const lost = -val("SELECT SUM(value) AS v FROM adjustments WHERE voided_at IS NULL AND reason <> 'opening'")
    const left = stockLevels(true).reduce((s, r) => s + (r.qty * r.avgCost) / 1000, 0)
    console.log(`  demo stock: in ${Math.round(inn / 100)}, sold ${Math.round(sold / 100)}, lost ${Math.round(lost / 100)}, left ${Math.round(left / 100)}, gap ${((inn - sold - lost - left) / 100).toFixed(2)}; menu ${listItems().filter((i) => i.kind === 'dish').map((i) => `${i.name} ${i.unitCost / 100}`).join(', ')}`)
    check('demo: stock money adds up', Math.abs(inn - sold - lost - left) < inn * 0.005, { inn, sold, lost, left })
    check('demo: no sale without a cost', runReport({ id: 'profit_loss', from: '2000-01-01', to: today }).notes!.every((n) => n.tone === 'info'))
    check('demo: profitable', dashboard().last7.every((x) => x.profit > 0))
  }
  check('demo accounts stay above zero', listAccounts().every((a) => a.balance >= 0), listAccounts())
  closeDatabase()

  // ------------------------------------------------------------ upgrading a version 1 database
  {
    const old = new Database(join(dir, 'old.db'))
    runMigrations(old, 1)
    old.exec(`
      INSERT INTO roles (code, name, is_system) VALUES ('owner', 'Owner', 1), ('manager', 'Manager', 0);
      INSERT INTO role_permissions VALUES (2, 'reports.view');
      INSERT INTO settings VALUES ('receipt.auto_print', 'true'), ('sales.default_payment', '"card"');
      INSERT INTO categories (name, kind) VALUES ('Rent', 'expense');
      INSERT INTO customers (name, created_at) VALUES ('K', 'x');
      INSERT INTO sales (no, date, at, customer_id, subtotal, total, payment_method, paid, created_at, updated_at, voided_at) VALUES
        (1, '2026-01-01', 'x', NULL, 1000, 1000, 'cash', 1000, 'x', 'x', NULL), (2, '2026-01-01', 'x', NULL, 2000, 2000, 'card', 2000, 'x', 'x', NULL),
        (3, '2026-01-01', 'x', 1, 5000, 5000, 'credit', 400, 'x', 'x', NULL), (4, '2026-01-01', 'x', NULL, 9000, 9000, 'cash', 9000, 'x', 'x', 'x');
      INSERT INTO purchases (no, date, total, paid, created_at, updated_at) VALUES (1, '2026-01-01', 300, 300, 'x', 'x');
      INSERT INTO payments (date, party_type, party_id, amount, method, created_at) VALUES ('2026-01-02', 'customer', 1, 600, 'bank', 'x');
      INSERT INTO expenses (date, category_id, amount, method, created_at) VALUES ('2026-01-02', 1, 150, 'cash', 'x');`)
    old.close()
    openDatabase(join(dir, 'old.db'), join(dir, 'bk'))
    seedDefaults()
    const acc = listAccounts()
    check('upgrade: cash and bank balances', acc.length === 2 && acc[0].balance === 1000 + 400 - 300 - 150 && acc[1].balance === 2000 + 600, acc)
    check('upgrade: settings and permissions', getAllSettings()['sales.default_payment'] === 'bank' && listRoles().find((r) => r.code === 'manager')!.permissions.includes('accounts.manage'))
    const t = runReport({ id: 'daily_sales', from: '2026-01-01', to: '2026-01-01' }).totals!
    check('upgrade: reports', t['cash'] === 1400 && t['bank'] === 2000 && t['khata'] === 4600, t)
    closeDatabase()
  }

  console.log(`✓ All ${passed} checks passed`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  try { closeDatabase() } catch { /* closed */ }
  rmSync(dir, { recursive: true, force: true })
}
