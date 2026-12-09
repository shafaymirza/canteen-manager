import { REPORTS, reasonLabel, type DashboardData, type DateRange, type ReportId, type ReportResult } from '@shared/api'
import { addDays, localDate } from '@shared/dates'
import { formatDay, formatRs } from '@shared/format'
import { getDb } from '../db/database'
import { ENTRY_SQL, listAccounts } from './accounts'
import { assert } from './core'
import { listCustomers, listSuppliers } from './parties'
import { listItems } from './catalog'
import { stockLevels } from './stock'

const one = <T>(sql: string, ...p: unknown[]): T => getDb().prepare(sql).get(...p) as T
const all = <T>(sql: string, ...p: unknown[]): T[] => getDb().prepare(sql).all(...p) as T[]

const LIVE = 's.voided_at IS NULL'

function salesTotals(from: string, to: string) {
  return one<{ bills: number; gross: number; discount: number; tax: number; total: number; cost: number }>(`
    SELECT COUNT(*) AS bills, COALESCE(SUM(s.subtotal), 0) AS gross, COALESCE(SUM(s.discount), 0) AS discount, COALESCE(SUM(s.tax), 0) AS tax,
           COALESCE(SUM(s.total), 0) AS total, COALESCE(SUM((SELECT SUM(l.cost) FROM sale_lines l WHERE l.sale_id = s.id)), 0) AS cost
      FROM sales s WHERE ${LIVE} AND s.date BETWEEN ? AND ?`, from, to)
}
const expensesTotal = (from: string, to: string): number =>
  one<{ t: number }>('SELECT COALESCE(SUM(amount), 0) AS t FROM expenses WHERE voided_at IS NULL AND date BETWEEN ? AND ?', from, to).t
const adjustmentsTotal = (from: string, to: string): number =>
  one<{ t: number }>("SELECT COALESCE(SUM(value), 0) AS t FROM adjustments WHERE voided_at IS NULL AND reason <> 'opening' AND date BETWEEN ? AND ?", from, to).t

/** Items sold whose cost is not (fully) known, which makes profit look too high, and what to do about each. */
export function costProblems(from: string, to: string): { name: string; amount: number; fix: string }[] {
  const items = new Map(listItems(true).map((i) => [i.id, i]))
  return all<{ id: number; name: string; amount: number; bad: number }>(`
    SELECT l.item_id AS id, i.name, SUM(l.amount) AS amount,
           SUM(l.cost = 0 OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.line_id = l.id AND m.cost IS NULL)) AS bad
      FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN items i ON i.id = l.item_id
     WHERE ${LIVE} AND l.amount > 0 AND s.date BETWEEN ? AND ? GROUP BY l.item_id ORDER BY amount DESC`, from, to)
    .filter((r) => r.bad > 0 || items.get(r.id)?.missingCosts.length)
    .map((r) => {
      const it = items.get(r.id)!
      const fix = it.kind === 'dish' && !it.recipe.length ? 'add its recipe' : it.missingCosts.length ? `add the buying price of ${it.missingCosts.join(', ')}` : 'it was sold before its cost was entered'
      return { name: r.name, amount: r.amount, fix }
    })
}

/** Net sales (after discount, before tax) − cost of what was sold. */
const grossProfit = (t: ReturnType<typeof salesTotals>): number => t.gross - t.discount - t.cost

export function dashboard(): DashboardData {
  const today = localDate()
  const monthStart = `${today.slice(0, 7)}-01`
  const t = salesTotals(today, today)
  const m = salesTotals(monthStart, today)
  const accounts = listAccounts()
  const cash = accounts.filter((x) => x.kind === 'cash')
  const banks = accounts.filter((x) => x.kind === 'bank')
  const add = (list: typeof accounts, k: 'balance' | 'inToday' | 'outToday') => list.reduce((s, x) => s + x[k], 0)
  const last7: DashboardData['last7'] = []
  for (let i = 6; i >= 0; i--) {
    const d = addDays(today, -i)
    const s = salesTotals(d, d)
    last7.push({ date: d, sales: s.total, profit: grossProfit(s) })
  }
  return {
    today,
    salesToday: t.total,
    billsToday: t.bills,
    profitToday: grossProfit(t),
    cashBalance: add(cash, 'balance'),
    cashInToday: add(cash, 'inToday'),
    cashOutToday: add(cash, 'outToday'),
    bankBalance: add(banks, 'balance'),
    bankInToday: add(banks, 'inToday'),
    bankOutToday: add(banks, 'outToday'),
    expensesToday: expensesTotal(today, today),
    salesMonth: m.total,
    profitMonth: grossProfit(m) + adjustmentsTotal(monthStart, today) - expensesTotal(monthStart, today),
    customerDue: listCustomers(true).reduce((s, c) => s + Math.max(0, c.balance), 0),
    supplierDue: listSuppliers(true).reduce((s, c) => s + Math.max(0, c.balance), 0),
    lowStock: stockLevels().filter((r) => r.status !== 'ok' && (r.reorderLevel > 0 || r.qty < 0)).slice(0, 12),
    topItems: all<{ name: string; qty: number; amount: number }>(`
      SELECT l.name, SUM(l.qty) AS qty, SUM(l.amount) AS amount FROM sale_lines l JOIN sales s ON s.id = l.sale_id
       WHERE ${LIVE} AND s.date = ? GROUP BY l.item_id ORDER BY amount DESC LIMIT 6`, today),
    last7,
    costProblems: costProblems(monthStart, today).length
  }
}

// ---------------------------------------------------------------- reports

const range = (a: DateRange): string => (a.from === a.to ? a.from : `${a.from} to ${a.to}`)
const sum = (rows: Record<string, unknown>[], key: string): number => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0)

/**
 * The bills' discounts shared out over their items (rounded so they add up exactly), and each row's profit and share,
 * so that the totals agree with the sales summary and the profit & loss.
 */
function finishSales(rows: Record<string, number | string>[], from: string, to: string): Record<string, number> {
  const discount = salesTotals(from, to).discount
  for (const r of rows) r['discount'] = Math.round(Number(r['discount']))
  if (rows.length) rows[0]['discount'] = Number(rows[0]['discount']) + discount - sum(rows, 'discount')
  for (const r of rows) {
    r['net'] = Number(r['amount']) - Number(r['discount'])
    r['profit'] = r['net'] - Number(r['cost'])
  }
  const net = sum(rows, 'net')
  for (const r of rows) r['share'] = net ? Number(r['net']) / net : 0
  return { amount: sum(rows, 'amount'), discount, net, cost: sum(rows, 'cost'), profit: sum(rows, 'profit'), share: net ? 1 : 0 }
}

function profitNotes(from: string, to: string): ReportResult['notes'] {
  const bad = costProblems(from, to)
  const last = one<{ d: string | null }>('SELECT MAX(date) AS d FROM stock_counts WHERE date <= ?', to).d
  return [
    ...(bad.length ? [{ tone: 'warning' as const, title: `The profit below is too high: ${bad.length} item${bad.length === 1 ? ' was' : 's were'} sold without a complete cost. Fix in Items & menu:`,
      lines: bad.map((b) => `${b.name} (${formatRs(b.amount)} sold): ${b.fix}`) }] : []),
    ...(last === to ? [] : [{ tone: 'info' as const, title: last ? `Stock was last counted on ${formatDay(last)}. For the exact profit, do a stock count on the last day of the period.` : 'Stock has not been counted yet. The profit is a close estimate; a stock count on the last day of the period makes it exact.', lines: [] }])
  ]
}

export function runReport(a: { id: ReportId } & DateRange): ReportResult {
  const def = REPORTS.find((r) => r.id === a.id)
  assert(def, 'Unknown report')
  const { from, to } = a
  const sub = def.dated ? range(a) : `As of ${localDate()}`
  const base = { title: def.label, subtitle: sub }

  switch (a.id) {
    case 'daily_sales': {
      const rows = all<Record<string, number | string>>(`
        SELECT s.date, COUNT(*) AS bills, SUM(s.subtotal) AS gross, SUM(s.discount) AS discount, SUM(s.tax) AS tax, SUM(s.total) AS total,
               SUM((SELECT COALESCE(SUM(e.amount), 0) FROM account_entries e JOIN accounts ac ON ac.id = e.account_id WHERE e.source = 'sale' AND e.source_id = s.id AND e.voided = 0 AND ac.kind = 'cash')) AS cash,
               SUM((SELECT COALESCE(SUM(e.amount), 0) FROM account_entries e JOIN accounts ac ON ac.id = e.account_id WHERE e.source = 'sale' AND e.source_id = s.id AND e.voided = 0 AND ac.kind = 'bank')) AS bank,
               SUM(s.total - s.paid) AS khata,
               SUM((SELECT SUM(l.cost) FROM sale_lines l WHERE l.sale_id = s.id)) AS cost
          FROM sales s WHERE ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY s.date ORDER BY s.date`, from, to)
      for (const r of rows) r['profit'] = Number(r['gross']) - Number(r['discount']) - Number(r['cost'])
      const cols = ['bills', 'gross', 'discount', 'tax', 'total', 'cash', 'bank', 'khata', 'cost', 'profit']
      return {
        ...base,
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'bills', label: 'Bills', type: 'int' }, { key: 'gross', label: 'Gross', type: 'money' },
          { key: 'discount', label: 'Discount', type: 'money' }, { key: 'tax', label: 'Tax', type: 'money' }, { key: 'total', label: 'Total', type: 'money' },
          { key: 'cash', label: 'Cash', type: 'money' }, { key: 'bank', label: 'Bank', type: 'money' }, { key: 'khata', label: 'Khata', type: 'money' },
          { key: 'cost', label: 'Cost', type: 'money' }, { key: 'profit', label: 'Profit', type: 'money' }],
        rows, totals: Object.fromEntries([['date', 'Total'], ...cols.map((c) => [c, sum(rows, c)])])
      }
    }
    case 'sales_by_item': {
      const rows = all<Record<string, number | string>>(`
        SELECT l.name, c.name AS category, u.short AS unit, SUM(l.qty) AS qty, SUM(l.amount) AS amount, SUM(CASE WHEN s.subtotal > 0 THEN 1.0 * s.discount * l.amount / s.subtotal ELSE 0 END) AS discount, SUM(l.cost) AS cost
          FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN items i ON i.id = l.item_id LEFT JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id
         WHERE ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY l.item_id ORDER BY amount DESC`, from, to)
      const totals = finishSales(rows, from, to)
      return {
        ...base,
        columns: [{ key: 'name', label: 'Item', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'qty', label: 'Qty sold', type: 'qty' },
          { key: 'unit', label: 'Unit', type: 'text' }, { key: 'amount', label: 'Gross', type: 'money' }, { key: 'discount', label: 'Discount', type: 'money' }, { key: 'net', label: 'Net sales', type: 'money' }, { key: 'cost', label: 'Cost', type: 'money' },
          { key: 'profit', label: 'Profit', type: 'money' }, { key: 'share', label: 'Share', type: 'pct' }],
        rows, totals: { name: 'Total', ...totals }
      }
    }
    case 'sales_by_category': {
      const rows = all<Record<string, number | string>>(`
        SELECT COALESCE(c.name, 'No category') AS category, COUNT(DISTINCT l.item_id) AS items, SUM(l.amount) AS amount, SUM(CASE WHEN s.subtotal > 0 THEN 1.0 * s.discount * l.amount / s.subtotal ELSE 0 END) AS discount, SUM(l.cost) AS cost
          FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN items i ON i.id = l.item_id LEFT JOIN categories c ON c.id = i.category_id
         WHERE ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY c.id ORDER BY amount DESC`, from, to)
      const totals = finishSales(rows, from, to)
      return {
        ...base,
        columns: [{ key: 'category', label: 'Category', type: 'text' }, { key: 'items', label: 'Items', type: 'int' }, { key: 'amount', label: 'Gross', type: 'money' },
          { key: 'discount', label: 'Discount', type: 'money' }, { key: 'net', label: 'Net sales', type: 'money' },
          { key: 'cost', label: 'Cost', type: 'money' }, { key: 'profit', label: 'Profit', type: 'money' }, { key: 'share', label: 'Share', type: 'pct' }],
        rows, totals: { category: 'Total', ...totals }
      }
    }
    case 'sales_by_payment': {
      const rows = all<Record<string, number | string>>(`
        SELECT ac.name AS method, COUNT(DISTINCT s.id) AS bills, SUM(e.amount) AS amount
          FROM account_entries e JOIN sales s ON s.id = e.source_id JOIN accounts ac ON ac.id = e.account_id
         WHERE e.source = 'sale' AND e.voided = 0 AND ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY ac.id ORDER BY ac.kind = 'bank', amount DESC`, from, to)
      const k = one<{ bills: number; amount: number }>(`SELECT COUNT(*) AS bills, COALESCE(SUM(s.total - s.paid), 0) AS amount FROM sales s WHERE ${LIVE} AND s.total > s.paid AND s.date BETWEEN ? AND ?`, from, to)
      if (k.bills) rows.push({ method: 'Khata (to be paid later)', ...k })
      const t = salesTotals(from, to)
      for (const r of rows) r['share'] = t.total ? Number(r['amount']) / t.total : 0
      return {
        ...base,
        columns: [{ key: 'method', label: 'Paid into', type: 'text' }, { key: 'bills', label: 'Bills', type: 'int' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'share', label: 'Share', type: 'pct' }],
        // A bill paid part cash, part bank is counted in both rows but once in the total.
        rows, totals: { method: 'Total sales', bills: t.bills, amount: sum(rows, 'amount'), share: t.total ? 1 : 0 }
      }
    }
    case 'accounts_summary': {
      const rows = all<Record<string, number | string>>(`
        SELECT a.name, a.opening_balance + COALESCE(SUM(CASE WHEN e.date < @from THEN e.amount END), 0) AS opening,
               COALESCE(SUM(CASE WHEN e.date >= @from AND e.source = 'sale' THEN e.amount END), 0) AS sales,
               COALESCE(SUM(CASE WHEN e.date >= @from AND e.source = 'payment' AND e.amount > 0 THEN e.amount END), 0) AS received,
               COALESCE(SUM(CASE WHEN e.date >= @from AND e.source = 'transfer' AND e.amount > 0 THEN e.amount END), 0) AS moved_in,
               COALESCE(-SUM(CASE WHEN e.date >= @from AND e.source = 'purchase' THEN e.amount END), 0) AS purchases,
               COALESCE(-SUM(CASE WHEN e.date >= @from AND e.source = 'payment' AND e.amount < 0 THEN e.amount END), 0) AS suppliers,
               COALESCE(-SUM(CASE WHEN e.date >= @from AND e.source = 'expense' THEN e.amount END), 0) AS expenses,
               COALESCE(-SUM(CASE WHEN e.date >= @from AND e.source = 'transfer' AND e.amount < 0 THEN e.amount END), 0) AS moved_out,
               a.opening_balance + COALESCE(SUM(e.amount), 0) AS closing
          FROM accounts a LEFT JOIN account_entries e ON e.account_id = a.id AND e.voided = 0 AND e.date <= @to
         GROUP BY a.id ORDER BY a.kind = 'bank', a.name`, { from, to })
      const cols: [string, string][] = [['opening', 'Opening'], ['sales', 'Sales'], ['received', 'From customers'], ['moved_in', 'Moved in'], ['purchases', 'Purchases'],
        ['suppliers', 'To suppliers'], ['expenses', 'Expenses'], ['moved_out', 'Moved out'], ['closing', 'Closing']]
      return {
        ...base,
        columns: [{ key: 'name', label: 'Account', type: 'text' }, ...cols.map(([key, label]) => ({ key, label, type: 'money' as const }))],
        rows, totals: { name: 'Total', ...Object.fromEntries(cols.map(([key]) => [key, sum(rows, key)])) }
      }
    }
    case 'account_book': {
      const rows = all<Record<string, number | string>>(`${ENTRY_SQL} AND e.date BETWEEN ? AND ? ORDER BY e.date, e.id`, from, to)
        .map((r) => ({ date: r['date'], account: r['account'], what: r['what'], ref: r['ref'] ?? '', money_in: Math.max(0, Number(r['amount'])) || null, money_out: Math.max(0, -Number(r['amount'])) || null }))
      return {
        ...base,
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'account', label: 'Account', type: 'text' }, { key: 'what', label: 'What', type: 'text' },
          { key: 'ref', label: 'Details', type: 'text' }, { key: 'money_in', label: 'Money in', type: 'money' }, { key: 'money_out', label: 'Money out', type: 'money' }],
        rows, totals: { date: 'Total', money_in: sum(rows, 'money_in'), money_out: sum(rows, 'money_out') }
      }
    }
    case 'sales_by_user': {
      const rows = all<Record<string, number | string>>(`
        SELECT COALESCE(u.full_name, '—') AS user, COUNT(*) AS bills, SUM(s.discount) AS discount, SUM(s.total) AS total,
               (SELECT COUNT(*) FROM sales v WHERE v.created_by IS s.created_by AND v.voided_at IS NOT NULL AND v.date BETWEEN @from AND @to) AS voided
          FROM sales s LEFT JOIN users u ON u.id = s.created_by WHERE ${LIVE} AND s.date BETWEEN @from AND @to GROUP BY s.created_by ORDER BY total DESC`, { from, to })
      return {
        ...base,
        columns: [{ key: 'user', label: 'Cashier', type: 'text' }, { key: 'bills', label: 'Bills', type: 'int' }, { key: 'discount', label: 'Discounts given', type: 'money' },
          { key: 'total', label: 'Sales', type: 'money' }, { key: 'voided', label: 'Voided bills', type: 'int' }],
        rows, totals: { user: 'Total', bills: sum(rows, 'bills'), discount: sum(rows, 'discount'), total: sum(rows, 'total'), voided: sum(rows, 'voided') }
      }
    }
    case 'profit_loss': {
      const t = salesTotals(from, to)
      const adj = adjustmentsTotal(from, to)
      const exp = all<{ category: string; amount: number }>(`SELECT c.name AS category, SUM(e.amount) AS amount FROM expenses e JOIN categories c ON c.id = e.category_id
                                                              WHERE e.voided_at IS NULL AND e.date BETWEEN ? AND ? GROUP BY c.id ORDER BY amount DESC`, from, to)
      const expTotal = exp.reduce((s, e) => s + e.amount, 0)
      const net = t.gross - t.discount
      const gp = net - t.cost
      const rows: ReportResult['rows'] = [
        { line: 'Sales (before discount)', amount: t.gross }, { line: 'Less: discounts', amount: -t.discount }, { line: 'Net sales', amount: net },
        { line: 'Less: cost of items sold', amount: -t.cost }, { line: 'Gross profit', amount: gp },
        { line: 'Wastage & stock adjustments', amount: adj },
        ...exp.map((e) => ({ line: `Expense: ${e.category}`, amount: -e.amount })),
        { line: 'Net profit', amount: gp + adj - expTotal }
      ]
      return {
        ...base, columns: [{ key: 'line', label: '', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }], rows, notes: profitNotes(from, to),
        summary: [
          { label: 'Net sales', value: net, type: 'money' }, { label: 'Gross profit', value: gp, type: 'money' },
          { label: 'Gross margin', value: net ? gp / net : 0, type: 'pct' }, { label: 'Expenses', value: expTotal, type: 'money' },
          { label: 'Net profit', value: gp + adj - expTotal, type: 'money', strong: true }, { label: 'Sales tax collected', value: t.tax, type: 'money' }
        ]
      }
    }
    case 'stock_valuation':
    case 'reorder': {
      let rows = stockLevels().map((r) => ({ name: r.name, category: r.categoryName, kind: r.kind === 'ready' ? 'Ready item' : 'Ingredient', qty: r.qty, unit: r.unitShort,
        reorder: r.reorderLevel, avg: r.avgCost, value: r.value, status: r.status === 'ok' ? 'OK' : r.status === 'low' ? 'Low' : 'Out', short: Math.max(0, r.reorderLevel - r.qty) }))
      if (a.id === 'reorder') {
        rows = rows.filter((r) => r.status !== 'OK' && (r.reorder > 0 || r.qty < 0))
        return {
          ...base,
          columns: [{ key: 'name', label: 'Item', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'qty', label: 'In stock', type: 'qty' },
            { key: 'reorder', label: 'Reorder level', type: 'qty' }, { key: 'short', label: 'Need at least', type: 'qty' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'status', label: 'Status', type: 'text' }],
          rows
        }
      }
      return {
        ...base,
        columns: [{ key: 'name', label: 'Item', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'kind', label: 'Kind', type: 'text' },
          { key: 'qty', label: 'In stock', type: 'qty' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'avg', label: 'Avg cost', type: 'money' },
          { key: 'value', label: 'Value', type: 'money' }, { key: 'status', label: 'Status', type: 'text' }],
        rows, totals: { name: 'Total', value: sum(rows, 'value') }
      }
    }
    case 'item_usage': {
      const raw = all<{ name: string; unit: string; opening: number; bought: number; expected: number; other: number; counted: number; cost: number; last: string | null }>(`
        SELECT i.name, u.short AS unit,
               COALESCE(SUM(CASE WHEN m.date < @from THEN m.qty END), 0) AS opening,
               COALESCE(SUM(CASE WHEN m.date >= @from AND (m.source = 'purchase' OR a.reason = 'opening') THEN m.qty END), 0) AS bought,
               -COALESCE(SUM(CASE WHEN m.date >= @from AND m.source = 'sale' THEN m.qty END), 0) AS expected,
               -COALESCE(SUM(CASE WHEN m.date >= @from AND a.reason NOT IN ('opening', 'count') THEN m.qty END), 0) AS other,
               COALESCE(SUM(CASE WHEN m.date >= @from AND a.reason = 'count' THEN m.qty END), 0) AS counted,
               -COALESCE(SUM(CASE WHEN m.date >= @from AND a.reason = 'count' THEN a.value END), 0) AS cost,
               (SELECT MAX(c.date) FROM stock_counts c WHERE c.item_id = i.id AND c.date BETWEEN @from AND @to) AS last
          FROM items i JOIN units u ON u.id = i.unit_id LEFT JOIN stock_movements m ON m.item_id = i.id AND m.date <= @to
               LEFT JOIN adjustments a ON m.source = 'adjustment' AND a.id = m.source_id
         WHERE i.kind <> 'dish' GROUP BY i.id`, { from, to })
      const rows = raw.filter((r) => r.opening || r.bought || r.expected || r.other || r.counted || r.last).map((r) => ({
        name: r.name, unit: r.unit, opening: r.opening, bought: r.bought, expected: r.expected, other: r.other,
        left: r.opening + r.bought - r.expected - r.other + r.counted,
        // Only a count shows what was really used.
        actual: r.last ? r.expected + r.other - r.counted : null, extra: r.last ? 0 - r.counted : null, cost: r.last ? r.cost : null, last: r.last
      })).sort((x, y) => (y.cost ?? -Infinity) - (x.cost ?? -Infinity) || x.name.localeCompare(y.name))
      const extra = sum(rows, 'cost')
      const uncounted = rows.filter((r) => !r.last).length
      return {
        ...base,
        columns: [{ key: 'name', label: 'Item', type: 'text' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'opening', label: 'At start', type: 'qty' },
          { key: 'bought', label: 'Bought', type: 'qty' }, { key: 'expected', label: 'Should be used (recipes)', type: 'qty' }, { key: 'other', label: 'Wasted / staff', type: 'qty' },
          { key: 'left', label: 'Left', type: 'qty' }, { key: 'actual', label: 'Really used', type: 'qty' }, { key: 'extra', label: 'Extra used', type: 'qty' },
          { key: 'cost', label: 'Extra cost', type: 'money' }, { key: 'last', label: 'Counted on', type: 'date' }],
        rows, totals: { name: 'Total', cost: extra },
        notes: [{ tone: 'info', title: 'Extra used is what the stock count found missing beyond the recipes and recorded wastage: spills, big portions, waste or theft. Extra cost is already taken off your profit.',
          lines: uncounted ? [`${uncounted} item(s) were not counted in this period, so their real usage is not known. Use Stock > Stock count.`] : [] }]
      }
    }
    case 'adjustments': {
      const rows = all<Record<string, number | string>>(`
        SELECT a.date, i.name, a.reason, a.qty, u.short AS unit, a.value, a.note, COALESCE(us.full_name, '') AS user
          FROM adjustments a JOIN items i ON i.id = a.item_id JOIN units u ON u.id = i.unit_id LEFT JOIN users us ON us.id = a.created_by
         WHERE a.voided_at IS NULL AND a.reason <> 'opening' AND a.date BETWEEN ? AND ? ORDER BY a.date, a.id`, from, to)
      for (const r of rows) r['reason'] = reasonLabel(String(r['reason']))
      return {
        ...base,
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' },
          { key: 'qty', label: 'Qty', type: 'qty' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'value', label: 'Value', type: 'money' },
          { key: 'note', label: 'Note', type: 'text' }, { key: 'user', label: 'By', type: 'text' }],
        rows, totals: { date: 'Total', value: sum(rows, 'value') }
      }
    }
    case 'purchases': {
      const rows = all<Record<string, number | string>>(`
        SELECT p.date, p.no, COALESCE(s.name, 'Cash purchase') AS supplier, p.bill_no, (SELECT COUNT(*) FROM purchase_lines l WHERE l.purchase_id = p.id) AS items,
               p.total, p.paid, p.total - p.paid AS due
          FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.voided_at IS NULL AND p.date BETWEEN ? AND ? ORDER BY p.date, p.no`, from, to)
      return {
        ...base,
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'no', label: 'No.', type: 'int' }, { key: 'supplier', label: 'Supplier', type: 'text' },
          { key: 'bill_no', label: 'Bill no.', type: 'text' }, { key: 'items', label: 'Lines', type: 'int' }, { key: 'total', label: 'Total', type: 'money' },
          { key: 'paid', label: 'Paid', type: 'money' }, { key: 'due', label: 'On credit', type: 'money' }],
        rows, totals: { date: 'Total', total: sum(rows, 'total'), paid: sum(rows, 'paid'), due: sum(rows, 'due') }
      }
    }
    case 'purchases_by_supplier': {
      const rows = all<Record<string, number | string>>(`
        SELECT COALESCE(s.name, 'Cash purchases') AS supplier, COUNT(*) AS bills, SUM(p.total) AS total, SUM(p.paid) AS paid, SUM(p.total - p.paid) AS due
          FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.voided_at IS NULL AND p.date BETWEEN ? AND ? GROUP BY p.supplier_id ORDER BY total DESC`, from, to)
      return {
        ...base,
        columns: [{ key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'bills', label: 'Purchases', type: 'int' }, { key: 'total', label: 'Total', type: 'money' },
          { key: 'paid', label: 'Paid', type: 'money' }, { key: 'due', label: 'On credit', type: 'money' }],
        rows, totals: { supplier: 'Total', bills: sum(rows, 'bills'), total: sum(rows, 'total'), paid: sum(rows, 'paid'), due: sum(rows, 'due') }
      }
    }
    case 'expenses': {
      const rows = all<Record<string, number | string>>(`
        SELECT e.date, c.name AS category, e.paid_to,
               (SELECT group_concat(ac.name, ' + ') FROM account_entries x JOIN accounts ac ON ac.id = x.account_id WHERE x.source = 'expense' AND x.source_id = e.id) AS method,
               e.amount, e.note FROM expenses e JOIN categories c ON c.id = e.category_id
         WHERE e.voided_at IS NULL AND e.date BETWEEN ? AND ? ORDER BY e.date, e.id`, from, to)
      return {
        ...base,
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'paid_to', label: 'Paid to', type: 'text' },
          { key: 'method', label: 'Paid from', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'note', label: 'Note', type: 'text' }],
        rows, totals: { date: 'Total', amount: sum(rows, 'amount') }
      }
    }
    case 'expenses_by_category': {
      const rows = all<Record<string, number | string>>(`
        SELECT c.name AS category, COUNT(*) AS entries, SUM(e.amount) AS amount FROM expenses e JOIN categories c ON c.id = e.category_id
         WHERE e.voided_at IS NULL AND e.date BETWEEN ? AND ? GROUP BY c.id ORDER BY amount DESC`, from, to)
      const total = sum(rows, 'amount')
      for (const r of rows) r['share'] = total ? Number(r['amount']) / total : 0
      return {
        ...base,
        columns: [{ key: 'category', label: 'Category', type: 'text' }, { key: 'entries', label: 'Entries', type: 'int' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'share', label: 'Share', type: 'pct' }],
        rows, totals: { category: 'Total', entries: sum(rows, 'entries'), amount: total, share: total ? 1 : 0 }
      }
    }
    case 'customer_balances': {
      const rows = listCustomers(true).filter((c) => c.balance !== 0 || c.isActive)
        .map((c) => ({ name: c.name, type: c.type, phone: c.phone, limit: c.creditLimit, balance: c.balance })).sort((x, y) => y.balance - x.balance)
      return {
        ...base,
        columns: [{ key: 'name', label: 'Customer', type: 'text' }, { key: 'type', label: 'Type', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' },
          { key: 'limit', label: 'Credit limit', type: 'money' }, { key: 'balance', label: 'Owes us', type: 'money' }],
        rows, totals: { name: 'Total', balance: sum(rows, 'balance') }
      }
    }
    case 'supplier_balances': {
      const rows = listSuppliers(true).filter((s) => s.balance !== 0 || s.isActive)
        .map((s) => ({ name: s.name, phone: s.phone, balance: s.balance })).sort((x, y) => y.balance - x.balance)
      return {
        ...base,
        columns: [{ key: 'name', label: 'Supplier', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'balance', label: 'We owe', type: 'money' }],
        rows, totals: { name: 'Total', balance: sum(rows, 'balance') }
      }
    }
  }
}
