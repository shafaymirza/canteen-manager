import type { Permission } from './permissions'
import type { SettingsMap, SettingValue } from './settings'

/*
 * Units used everywhere:
 *   money    – integer paisa (Rs 1 = 100)
 *   quantity – integer thousandths of the item's unit (1 kg = 1000, 1 piece = 1000)
 *   cost     – paisa per one whole unit
 *   dates    – 'YYYY-MM-DD' local; timestamps ISO
 */

export const PASSWORD_MIN_LENGTH = 6
export const QTY_SCALE = 1000

// ---------------------------------------------------------------- people & access

export interface SessionUser {
  id: number
  username: string
  fullName: string
  roleId: number
  roleCode: string
  roleName: string
  permissions: Permission[]
  mustChangePassword: boolean
}

export interface UserRow {
  id: number
  username: string
  fullName: string
  roleId: number
  roleName: string
  isActive: boolean
  lastLoginAt: string | null
  createdAt: string
}

export interface RoleRow {
  id: number
  code: string
  name: string
  isSystem: boolean
  permissions: Permission[]
  userCount: number
}

export interface AuditRow {
  id: number
  at: string
  username: string | null
  action: string
  entity: string | null
  entityId: number | null
  note: string | null
}

// ---------------------------------------------------------------- catalogue

export type ItemKind = 'ingredient' | 'ready' | 'dish'
export const ITEM_KINDS: { value: ItemKind; label: string; hint: string }[] = [
  { value: 'ready', label: 'Ready item', hint: 'Bought and sold as it is (cold drinks, chips, biscuits)' },
  { value: 'dish', label: 'Dish / menu item', hint: 'Made in the kitchen from a recipe (tea, samosa, biryani)' },
  { value: 'ingredient', label: 'Ingredient', hint: 'Bought and used in recipes, not sold directly (flour, oil, milk)' }
]

export interface Unit { id: number; name: string; short: string; allowDecimal: boolean; isActive: boolean; itemCount: number }

export type CategoryKind = 'item' | 'expense'
export interface Category { id: number; name: string; kind: CategoryKind; color: string; sort: number; isActive: boolean; useCount: number }

export interface RecipeLine { itemId: number; itemName: string; unitShort: string; qty: number; avgCost: number }

export interface Item {
  id: number
  name: string
  kind: ItemKind
  categoryId: number | null
  categoryName: string | null
  categoryColor: string | null
  unitId: number
  unitShort: string
  unitAllowDecimal: boolean
  code: string | null
  salePrice: number
  reorderLevel: number
  avgCost: number
  /** Cost of one unit/serving: average cost for stocked items, recipe cost for dishes. */
  unitCost: number
  /** Null for dishes (they have no stock of their own). */
  stock: number | null
  isActive: boolean
  showOnCounter: boolean
  sort: number
  /** A kitchen batch (gravy, marinated chicken): a dish used in other recipes, not sold. */
  isPrep: boolean
  /** How many servings (thousandths) the recipe makes. */
  recipeYield: number
  recipe: RecipeLine[]
  /** Buying price typed on the item, used until the first purchase. */
  startCost: number
  /** True once a purchase or opening stock sets the cost. */
  costFromPurchases: boolean
  /** What still has no cost, so this item's cost is too low. Empty when the cost is complete. */
  missingCosts: string[]
}

export interface ItemInput {
  id?: number
  name: string
  kind: ItemKind
  categoryId: number | null
  unitId: number
  code?: string | null
  salePrice: number
  reorderLevel: number
  isActive: boolean
  showOnCounter: boolean
  sort?: number
  /** Dishes only. */
  recipe?: { itemId: number; qty: number }[]
  recipeYield?: number
  isPrep?: boolean
  startCost?: number
}

// ---------------------------------------------------------------- parties

export interface Supplier { id: number; name: string; phone: string; address: string; openingBalance: number; notes: string; isActive: boolean; balance: number }
export type SupplierInput = Omit<Supplier, 'id' | 'balance'> & { id?: number; allowDuplicate?: boolean }

export interface Customer { id: number; name: string; phone: string; type: string; creditLimit: number; openingBalance: number; notes: string; isActive: boolean; balance: number }
export type CustomerInput = Omit<Customer, 'id' | 'balance'> & { id?: number; allowDuplicate?: boolean }

export interface StatementRow { date: string; at: string; type: string; ref: string; debit: number; credit: number; balance: number; note: string }
export interface Statement { name: string; opening: number; rows: StatementRow[]; closing: number }

// ---------------------------------------------------------------- documents

export interface PurchaseLine { itemId: number; itemName: string; unitShort: string; qty: number; unitCost: number; amount: number }
export interface Purchase {
  id: number; no: number; date: string; supplierId: number | null; supplierName: string | null
  billNo: string; total: number; paid: number; payments: PaymentPartView[]; note: string
  voidedAt: string | null; voidReason: string | null; createdBy: string | null; createdAt: string
  lines: PurchaseLine[]
}
export interface PurchaseInput {
  id?: number; date: string; supplierId: number | null; billNo: string; payments: PaymentPart[]; note: string; allowDuplicate?: boolean
  /** `amount` is the line total as typed, when the price per unit was worked out from it (it may be a paisa or so off qty x unitCost). */
  lines: { itemId: number; qty: number; unitCost: number; amount?: number }[]
}

// ---------------------------------------------------------------- cash & bank accounts

/** Where money is kept: the cash drawer (exactly one) and any number of banks / wallets. */
export type AccountKind = 'cash' | 'bank'
export interface AccountOption { id: number; name: string; kind: AccountKind; isActive: boolean }
export interface Account extends AccountOption { accountNo: string; openingBalance: number; balance: number; inToday: number; outToday: number }
export interface AccountInput { id?: number; name: string; accountNo: string; openingBalance: number; isActive: boolean }

/** One part of a payment: so much into / out of this account. A bill paid half in cash, half by bank has two. */
export interface PaymentPart { accountId: number; amount: number }
export interface PaymentPartView extends PaymentPart { accountName: string; kind: AccountKind }

/** Money moved between accounts, or put in / taken out by the owner (one side empty). */
export interface Transfer {
  id: number; date: string; fromId: number | null; fromName: string | null; toId: number | null; toName: string | null
  amount: number; note: string; voidedAt: string | null; voidReason: string | null; createdBy: string | null
}
export interface TransferInput { id?: number; date: string; fromId: number | null; toId: number | null; amount: number; note: string; allowDuplicate?: boolean }

export interface AccountStatementRow { id: number; date: string; what: string; ref: string; moneyIn: number; moneyOut: number; balance: number }
export interface AccountStatement { name: string; opening: number; rows: AccountStatementRow[]; closing: number }

/** "Cash" for one account; "Cash Rs 500 + HBL Rs 300" when split. `due` is what went on the khata. */
export function paymentLabel(parts: PaymentPartView[], due: number, fmt: (paisa: number) => string): string {
  const all = [...parts.map((p) => ({ name: p.accountName, amount: p.amount })), ...(due > 0 ? [{ name: 'Khata', amount: due }] : [])]
  return all.length === 1 ? all[0].name : all.map((x) => `${x.name} ${fmt(x.amount)}`).join(' + ')
}

// ---------------------------------------------------------------- sales

export interface SaleLine { itemId: number; name: string; unitShort: string; qty: number; price: number; amount: number; cost: number }
export interface Sale {
  id: number; no: number; date: string; at: string
  customerId: number | null; customerName: string | null
  subtotal: number; discount: number; tax: number; total: number
  payments: PaymentPartView[]; paid: number; received: number; change: number
  note: string; cost: number
  voidedAt: string | null; voidReason: string | null; createdBy: string | null
  lines: SaleLine[]
}
export interface SaleInput {
  id?: number; date?: string
  customerId: number | null
  discount: number
  /** What was paid now and into which account. Anything short of the total goes on the customer's khata. */
  payments: PaymentPart[]
  /** Cash handed over, for the change shown on the receipt. */
  received?: number
  note?: string
  lines: { itemId: number; qty: number; price: number }[]
}
export interface SaleListRow {
  id: number; no: number; date: string; at: string; customerName: string | null; itemCount: number
  total: number; payments: PaymentPartView[]; paid: number; voidedAt: string | null; createdBy: string | null
}

export type AdjustmentReason = 'opening' | 'wastage' | 'damage' | 'expired' | 'staff_meal' | 'kitchen_use' | 'gift' | 'count' | 'found' | 'other'
export const ADJUSTMENT_REASONS: { value: AdjustmentReason; label: string; direction: 'in' | 'out' | 'both' }[] = [
  { value: 'wastage', label: 'Wastage / spoiled', direction: 'out' },
  { value: 'damage', label: 'Damaged / broken', direction: 'out' },
  { value: 'expired', label: 'Expired', direction: 'out' },
  { value: 'staff_meal', label: 'Staff meal', direction: 'out' },
  { value: 'kitchen_use', label: 'Used in kitchen', direction: 'out' },
  { value: 'gift', label: 'Free / complimentary', direction: 'out' },
  { value: 'found', label: 'Found / returned to stock', direction: 'in' },
  { value: 'count', label: 'Stock count correction', direction: 'both' },
  { value: 'other', label: 'Other', direction: 'both' }
]
export const reasonLabel = (r: string): string =>
  r === 'opening' ? 'Opening stock' : ADJUSTMENT_REASONS.find((x) => x.value === r)?.label ?? r

export interface Adjustment {
  id: number; date: string; itemId: number; itemName: string; unitShort: string
  qty: number; unitCost: number | null; value: number; reason: AdjustmentReason; note: string
  voidedAt: string | null; voidReason: string | null; createdBy: string | null; createdAt: string
}
export interface AdjustmentInput { id?: number; date: string; itemId: number; qty: number; reason: AdjustmentReason; note: string; unitCost?: number | null; allowDuplicate?: boolean }
export interface StockCountInput { date: string; note: string; counts: { itemId: number; counted: number }[] }

export interface Expense {
  id: number; date: string; categoryId: number; categoryName: string; amount: number
  paidTo: string; payments: PaymentPartView[]; note: string
  voidedAt: string | null; voidReason: string | null; createdBy: string | null
}
export type ExpenseInput = { id?: number; date: string; categoryId: number; amount: number; paidTo: string; payments: PaymentPart[]; note: string; allowDuplicate?: boolean }

export type PartyType = 'customer' | 'supplier'
export interface Payment {
  id: number; date: string; partyType: PartyType; partyId: number; partyName: string
  amount: number; payments: PaymentPartView[]; note: string
  voidedAt: string | null; voidReason: string | null; createdBy: string | null
}
export type PaymentInput = { id?: number; date: string; partyType: PartyType; partyId: number; amount: number; payments: PaymentPart[]; note: string; allowDuplicate?: boolean }

// ---------------------------------------------------------------- stock & reports

export type StockStatus = 'ok' | 'low' | 'out'
export interface StockRow {
  itemId: number; name: string; kind: ItemKind; categoryName: string | null; unitShort: string
  qty: number; avgCost: number; value: number; reorderLevel: number; status: StockStatus; isActive: boolean
}
export interface Movement { id: number; date: string; qty: number; unitCost: number | null; source: string; sourceId: number; ref: string; balance: number }

export interface DashboardData {
  today: string
  salesToday: number
  billsToday: number
  profitToday: number
  cashBalance: number
  cashInToday: number
  cashOutToday: number
  bankBalance: number
  bankInToday: number
  bankOutToday: number
  expensesToday: number
  salesMonth: number
  profitMonth: number
  customerDue: number
  supplierDue: number
  lowStock: StockRow[]
  topItems: { name: string; qty: number; amount: number }[]
  last7: { date: string; sales: number; profit: number }[]
  /** Items sold this month whose cost is not known, so the profit looks too high. */
  costProblems: number
}

export type ColumnType = 'text' | 'money' | 'qty' | 'int' | 'date' | 'pct'
export interface ReportColumn { key: string; label: string; type: ColumnType }
export interface ReportResult {
  title: string
  subtitle: string
  columns: ReportColumn[]
  rows: Record<string, string | number | null>[]
  totals?: Record<string, string | number | null>
  summary?: { label: string; value: number; type: ColumnType; strong?: boolean }[]
  notes?: { tone: 'warning' | 'info'; title: string; lines: string[] }[]
}
export type ReportId =
  | 'daily_sales' | 'sales_by_item' | 'sales_by_category' | 'sales_by_payment' | 'sales_by_user'
  | 'profit_loss' | 'stock_valuation' | 'reorder' | 'purchases' | 'purchases_by_supplier'
  | 'accounts_summary' | 'account_book'
  | 'item_usage' | 'adjustments' | 'expenses_by_category' | 'expenses' | 'customer_balances' | 'supplier_balances'
export const REPORTS: { id: ReportId; label: string; group: 'Sales' | 'Profit' | 'Cash & banks' | 'Stock' | 'Purchases' | 'Expenses' | 'Balances'; dated: boolean }[] = [
  { id: 'daily_sales', label: 'Daily sales summary', group: 'Sales', dated: true },
  { id: 'sales_by_item', label: 'Sales by item', group: 'Sales', dated: true },
  { id: 'sales_by_category', label: 'Sales by category', group: 'Sales', dated: true },
  { id: 'sales_by_payment', label: 'Sales by cash / bank / khata', group: 'Sales', dated: true },
  { id: 'sales_by_user', label: 'Sales by cashier', group: 'Sales', dated: true },
  { id: 'profit_loss', label: 'Profit & loss', group: 'Profit', dated: true },
  { id: 'accounts_summary', label: 'Cash & bank summary', group: 'Cash & banks', dated: true },
  { id: 'account_book', label: 'Cash & bank book', group: 'Cash & banks', dated: true },
  { id: 'stock_valuation', label: 'Stock valuation', group: 'Stock', dated: false },
  { id: 'reorder', label: 'Low stock / reorder list', group: 'Stock', dated: false },
  { id: 'item_usage', label: 'Expected vs actual usage', group: 'Stock', dated: true },
  { id: 'adjustments', label: 'Wastage & adjustments', group: 'Stock', dated: true },
  { id: 'purchases', label: 'Purchases register', group: 'Purchases', dated: true },
  { id: 'purchases_by_supplier', label: 'Purchases by supplier', group: 'Purchases', dated: true },
  { id: 'expenses', label: 'Expenses register', group: 'Expenses', dated: true },
  { id: 'expenses_by_category', label: 'Expenses by category', group: 'Expenses', dated: true },
  { id: 'customer_balances', label: 'Customer balances (khata)', group: 'Balances', dated: false },
  { id: 'supplier_balances', label: 'Supplier balances', group: 'Balances', dated: false }
]

export interface BackupInfo { folder: string; lastBackupAt: string | null; files: { name: string; sizeBytes: number; modifiedAt: string }[] }

export interface DateRange { from: string; to: string }

// ---------------------------------------------------------------- the API

type M<A, R> = { args: A; result: R }

export interface ApiMap {
  'app.status': M<void, { needsSetup: boolean; user: SessionUser | null; version: string; demo: boolean }>
  'demo.reset': M<void, void>

  'auth.setup': M<{ canteenName: string; fullName: string; username: string; password: string }, SessionUser>
  'auth.login': M<{ username: string; password: string }, SessionUser>
  'auth.logout': M<{ reason?: string } | void, void>
  'auth.changePassword': M<{ current: string; next: string }, SessionUser>

  'settings.public': M<void, SettingsMap>
  'settings.all': M<void, SettingsMap>
  'settings.update': M<Record<string, SettingValue>, SettingsMap>

  'users.list': M<void, UserRow[]>
  'users.save': M<{ id?: number; username: string; fullName: string; roleId: number; isActive: boolean; password?: string }, UserRow>
  'users.resetPassword': M<{ id: number; password: string }, void>
  'roles.list': M<void, RoleRow[]>
  'roles.save': M<{ id?: number; name: string; permissions: Permission[] }, RoleRow>
  'audit.list': M<{ from?: string; to?: string; limit?: number }, AuditRow[]>

  'units.list': M<void, Unit[]>
  'units.save': M<{ id?: number; name: string; short: string; allowDecimal: boolean; isActive: boolean }, Unit>
  'categories.list': M<{ kind?: CategoryKind } | void, Category[]>
  'categories.save': M<{ id?: number; name: string; kind: CategoryKind; color: string; sort: number; isActive: boolean }, Category>

  'items.list': M<{ includeInactive?: boolean } | void, Item[]>
  'items.get': M<{ id: number }, Item>
  'items.save': M<ItemInput, Item>
  /** The canteen's ready-made menu: is it still on offer, and add or hide it. */
  'items.starter': M<{ action: 'add' | 'hide' } | void, { offered: boolean; added: number }>
  'items.bulkPrice': M<{ itemIds: number[]; mode: 'percent' | 'amount'; value: number; roundTo: number }, number>

  'suppliers.list': M<{ includeInactive?: boolean } | void, Supplier[]>
  'suppliers.save': M<SupplierInput, Supplier>
  'suppliers.statement': M<{ id: number } & DateRange, Statement>
  'customers.list': M<{ includeInactive?: boolean } | void, Customer[]>
  'customers.save': M<CustomerInput, Customer>
  'customers.statement': M<{ id: number } & DateRange, Statement>

  'purchases.list': M<DateRange & { supplierId?: number }, Purchase[]>
  'purchases.get': M<{ id: number }, Purchase>
  'purchases.save': M<PurchaseInput, Purchase>
  'purchases.void': M<{ id: number; reason: string }, void>
  'purchases.lastCost': M<{ itemId: number }, number | null>

  'sales.list': M<DateRange & { search?: string }, SaleListRow[]>
  'sales.get': M<{ id: number }, Sale>
  'sales.save': M<SaleInput, Sale>
  'sales.void': M<{ id: number; reason: string }, void>
  'sales.print': M<{ id: number }, void>
  'printers.list': M<void, { name: string; label: string }[]>
  'printers.test': M<void, void>

  'accounts.options': M<void, AccountOption[]>
  'accounts.list': M<void, Account[]>
  'accounts.save': M<AccountInput, Account>
  'accounts.statement': M<{ id: number } & DateRange, AccountStatement>
  'transfers.list': M<DateRange, Transfer[]>
  'transfers.save': M<TransferInput, Transfer>
  'transfers.void': M<{ id: number; reason: string }, void>

  'stock.levels': M<{ includeInactive?: boolean } | void, StockRow[]>
  'stock.movements': M<{ itemId: number } & DateRange, Movement[]>
  'adjustments.list': M<DateRange & { reason?: AdjustmentReason | 'not_opening' }, Adjustment[]>
  'adjustments.save': M<AdjustmentInput, Adjustment>
  'adjustments.void': M<{ id: number; reason: string }, void>
  'stock.count': M<StockCountInput, number>

  'expenses.list': M<DateRange & { categoryId?: number }, Expense[]>
  'expenses.save': M<ExpenseInput, Expense>
  'expenses.void': M<{ id: number; reason: string }, void>
  'payments.list': M<DateRange & { partyType?: PartyType }, Payment[]>
  'payments.save': M<PaymentInput, Payment>
  'payments.void': M<{ id: number; reason: string }, void>

  'dashboard.get': M<void, DashboardData>
  'reports.run': M<{ id: ReportId } & DateRange, ReportResult>
  'reports.exportCsv': M<{ id: ReportId } & DateRange, string | null>
  'reports.exportPdf': M<{ id: ReportId } & DateRange, string | null>
  'reports.print': M<{ id: ReportId } & DateRange, void>

  'backup.info': M<void, BackupInfo>
  'backup.now': M<void, BackupInfo>
  'backup.restore': M<{ name: string }, void>
  'backup.openFolder': M<void, void>
  'backup.chooseFolder': M<void, string | null>
}

export type ApiMethod = keyof ApiMap
export type ApiArgs<K extends ApiMethod> = ApiMap[K]['args']
export type ApiResult<K extends ApiMethod> = ApiMap[K]['result']
export type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: string; code?: 'duplicate' }
