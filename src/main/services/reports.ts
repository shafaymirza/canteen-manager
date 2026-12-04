import { QTY_SCALE, REPORTS, reasonLabel, type DashboardData, type DateRange, type ReportId, type ReportResult } from '@shared/api'
import { addDays, localDate } from '@shared/dates'
import { getDb } from '../db/database'
import { assert } from './core'
import { listCustomers, listSuppliers } from './parties'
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

/** Net sales (after discount, before tax) − cost of what was sold. */
const grossProfit = (t: ReturnType<typeof salesTotals>): number => t.gross - t.discount - t.cost

export function dashboard(): DashboardData {
  const today = localDate()
  const monthStart = `${today.slice(0, 7)}-01`
  const t = salesTotals(today, today)
  const m = salesTotals(monthStart, today)
  const cashIn = one<{ t: number }>(`SELECT COALESCE(SUM(s.paid), 0) AS t FROM sales s WHERE ${LIVE} AND s.date = ? AND s.payment_method <> 'card'`, today).t
    + one<{ t: number }>("SELECT COALESCE(SUM(amount), 0) AS t FROM payments WHERE voided_at IS NULL AND party_type = 'customer' AND method = 'cash' AND date = ?", today).t
  const cashOut = one<{ t: number }>('SELECT COALESCE(SUM(paid), 0) AS t FROM purchases WHERE voided_at IS NULL AND date = ?', today).t
    + one<{ t: number }>("SELECT COALESCE(SUM(amount), 0) AS t FROM payments WHERE voided_at IS NULL AND party_type = 'supplier' AND method = 'cash' AND date = ?", today).t
    + one<{ t: number }>("SELECT COALESCE(SUM(amount), 0) AS t FROM expenses WHERE voided_at IS NULL AND method = 'cash' AND date = ?", today).t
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
    cashInToday: cashIn,
    cashOutToday: cashOut,
    expensesToday: expensesTotal(today, today),
    salesMonth: m.total,
    profitMonth: grossProfit(m) + adjustmentsTotal(monthStart, today) - expensesTotal(monthStart, today),
    customerDue: listCustomers(true).reduce((s, c) => s + Math.max(0, c.balance), 0),
    supplierDue: listSuppliers(true).reduce((s, c) => s + Math.max(0, c.balance), 0),
    lowStock: stockLevels().filter((r) => r.status !== 'ok' && (r.reorderLevel > 0 || r.qty < 0)).slice(0, 12),
    topItems: all<{ name: string; qty: number; amount: number }>(`
      SELECT l.name, SUM(l.qty) AS qty, SUM(l.amount) AS amount FROM sale_lines l JOIN sales s ON s.id = l.sale_id
       WHERE ${LIVE} AND s.date = ? GROUP BY l.item_id ORDER BY amount DESC LIMIT 6`, today),
    last7
  }
}

// ---------------------------------------------------------------- reports

const range = (a: DateRange): string => (a.from === a.to ? a.from : `${a.from} to ${a.to}`)
const sum = (rows: Record<string, unknown>[], key: string): number => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0)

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
               SUM(CASE WHEN s.payment_method = 'cash' THEN s.total ELSE 0 END) AS cash,
               SUM(CASE WHEN s.payment_method = 'card' THEN s.total ELSE 0 END) AS card,
               SUM(CASE WHEN s.payment_method = 'credit' THEN s.total ELSE 0 END) AS credit,
               SUM((SELECT SUM(l.cost) FROM sale_lines l WHERE l.sale_id = s.id)) AS cost
          FROM sales s WHERE ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY s.date ORDER BY s.date`, from, to)
      for (const r of rows) r['profit'] = Number(r['gross']) - Number(r['discount']) - Number(r['cost'])
      const cols = ['bills', 'gross', 'discount', 'tax', 'total', 'cash', 'card', 'credit', 'cost', 'profit']
      return {
        ...base,
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'bills', label: 'Bills', type: 'int' }, { key: 'gross', label: 'Gross', type: 'money' },
          { key: 'discount', label: 'Discount', type: 'money' }, { key: 'tax', label: 'Tax', type: 'money' }, { key: 'total', label: 'Total', type: 'money' },
          { key: 'cash', label: 'Cash', type: 'money' }, { key: 'card', label: 'Card', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' },
          { key: 'cost', label: 'Cost', type: 'money' }, { key: 'profit', label: 'Profit', type: 'money' }],
        rows, totals: Object.fromEntries([['date', 'Total'], ...cols.map((c) => [c, sum(rows, c)])])
      }
    }
    case 'sales_by_item': {
      const rows = all<Record<string, number | string>>(`
        SELECT l.name, c.name AS category, u.short AS unit, SUM(l.qty) AS qty, SUM(l.amount) AS amount, SUM(l.cost) AS cost, SUM(l.amount) - SUM(l.cost) AS profit
          FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN items i ON i.id = l.item_id LEFT JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id
         WHERE ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY l.item_id ORDER BY amount DESC`, from, to)
      const total = sum(rows, 'amount')
      for (const r of rows) r['share'] = total ? Number(r['amount']) / total : 0
      return {
        ...base,
        columns: [{ key: 'name', label: 'Item', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'qty', label: 'Qty sold', type: 'qty' },
          { key: 'unit', label: 'Unit', type: 'text' }, { key: 'amount', label: 'Sales', type: 'money' }, { key: 'cost', label: 'Cost', type: 'money' },
          { key: 'profit', label: 'Profit', type: 'money' }, { key: 'share', label: 'Share', type: 'pct' }],
        rows, totals: { name: 'Total', amount: total, cost: sum(rows, 'cost'), profit: sum(rows, 'profit'), share: total ? 1 : 0 }
      }
    }
    case 'sales_by_category': {
      const rows = all<Record<string, number | string>>(`
        SELECT COALESCE(c.name, 'No category') AS category, COUNT(DISTINCT l.item_id) AS items, SUM(l.amount) AS amount, SUM(l.cost) AS cost, SUM(l.amount) - SUM(l.cost) AS profit
          FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN items i ON i.id = l.item_id LEFT JOIN categories c ON c.id = i.category_id
         WHERE ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY c.id ORDER BY amount DESC`, from, to)
      const total = sum(rows, 'amount')
      for (const r of rows) r['share'] = total ? Number(r['amount']) / total : 0
      return {
        ...base,
        columns: [{ key: 'category', label: 'Category', type: 'text' }, { key: 'items', label: 'Items', type: 'int' }, { key: 'amount', label: 'Sales', type: 'money' },
          { key: 'cost', label: 'Cost', type: 'money' }, { key: 'profit', label: 'Profit', type: 'money' }, { key: 'share', label: 'Share', type: 'pct' }],
        rows, totals: { category: 'Total', amount: total, cost: sum(rows, 'cost'), profit: sum(rows, 'profit'), share: total ? 1 : 0 }
      }
    }
    case 'sales_by_payment': {
      const rows = all<Record<string, number | string>>(`
        SELECT CASE s.payment_method WHEN 'cash' THEN 'Cash' WHEN 'card' THEN 'Card / online' ELSE 'Credit (khata)' END AS method,
               COUNT(*) AS bills, SUM(s.total) AS total, SUM(s.paid) AS paid, SUM(s.total - s.paid) AS due
          FROM sales s WHERE ${LIVE} AND s.date BETWEEN ? AND ? GROUP BY s.payment_method ORDER BY total DESC`, from, to)
      return {
        ...base,
        columns: [{ key: 'method', label: 'Payment', type: 'text' }, { key: 'bills', label: 'Bills', type: 'int' }, { key: 'total', label: 'Total', type: 'money' },
          { key: 'paid', label: 'Paid', type: 'money' }, { key: 'due', label: 'On khata', type: 'money' }],
        rows, totals: { method: 'Total', bills: sum(rows, 'bills'), total: sum(rows, 'total'), paid: sum(rows, 'paid'), due: sum(rows, 'due') }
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
        ...base, columns: [{ key: 'line', label: '', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }], rows,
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
      const rows = all<Record<string, number | string>>(`
        SELECT i.name, u.short AS unit,
               SUM(CASE WHEN m.source = 'purchase' THEN m.qty ELSE 0 END) AS bought,
               -SUM(CASE WHEN m.source = 'sale' THEN m.qty ELSE 0 END) AS used,
               -SUM(CASE WHEN m.source = 'adjustment' AND m.qty < 0 THEN m.qty ELSE 0 END) AS wasted,
               SUM(CASE WHEN m.source = 'sale' THEN -m.qty ELSE 0 END) * i.avg_cost / ${QTY_SCALE} AS used_value
          FROM stock_movements m JOIN items i ON i.id = m.item_id JOIN units u ON u.id = i.unit_id
         WHERE m.date BETWEEN ? AND ? GROUP BY m.item_id ORDER BY used_value DESC, i.name`, from, to)
      for (const r of rows) r['used_value'] = Math.round(Number(r['used_value']))
      return {
        ...base,
        columns: [{ key: 'name', label: 'Item', type: 'text' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'bought', label: 'Bought', type: 'qty' },
          { key: 'used', label: 'Used in sales', type: 'qty' }, { key: 'wasted', label: 'Wasted / out', type: 'qty' }, { key: 'used_value', label: 'Value used (approx.)', type: 'money' }],
        rows, totals: { name: 'Total', used_value: sum(rows, 'used_value') }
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
        SELECT e.date, c.name AS category, e.paid_to, e.method, e.amount, e.note FROM expenses e JOIN categories c ON c.id = e.category_id
         WHERE e.voided_at IS NULL AND e.date BETWEEN ? AND ? ORDER BY e.date, e.id`, from, to)
      return {
        ...base,
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'paid_to', label: 'Paid to', type: 'text' },
          { key: 'method', label: 'Paid by', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'note', label: 'Note', type: 'text' }],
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
