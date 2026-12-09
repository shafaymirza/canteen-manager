import { AlertTriangle, BookUser, Landmark, Receipt, RefreshCw, TrendingUp, Truck, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { formatDay, formatQty, formatRs } from '../lib/numbers'
import { can, useSession } from '../lib/session'
import { Button, Card, ErrorBox, PageHeader, Th, Td, Badge } from '../components/ui'
import { Empty, Stat } from '../components/common'
import type { PageId } from '../Shell'

export function DashboardPage({ go }: { go: (p: PageId) => void }) {
  const { user } = useSession()
  const { data: d, error, reload, loading } = useLoad(() => api('dashboard.get'), [])
  const max = Math.max(1, ...(d?.last7.map((x) => x.sales) ?? [1]))

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Dashboard" subtitle={d ? `Today, ${formatDay(d.today)}` : undefined}
        actions={<Button variant="secondary" onClick={reload} disabled={loading}><RefreshCw size={16} />Refresh</Button>} />
      <ErrorBox message={error} />
      {d && (
        <div className="space-y-6">
          {d.costProblems > 0 && (
            <div className="flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <AlertTriangle size={18} className="shrink-0" />
              <span className="flex-1"><b>The profit shown is too high.</b> {d.costProblems} item{d.costProblems === 1 ? '' : 's'} sold this month {d.costProblems === 1 ? 'has' : 'have'} no complete cost yet.</span>
              {can(user, 'items.manage') && <Button variant="secondary" className="py-1.5" onClick={() => go('items')}>Fix it</Button>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Sales today" value={formatRs(d.salesToday)} hint={`${d.billsToday} bills`} tone="brand" icon={<Receipt size={13} />} />
            <Stat label="Profit today" value={formatRs(d.profitToday)} hint="Sales minus cost of items" tone={d.profitToday >= 0 ? 'green' : 'red'} icon={<TrendingUp size={13} />} />
            <Stat label="Cash in hand" value={formatRs(d.cashBalance)} hint={`Today: in ${formatRs(d.cashInToday)}, out ${formatRs(d.cashOutToday)}`} tone={d.cashBalance < 0 ? 'red' : undefined} icon={<Wallet size={13} />} />
            <Stat label="In banks" value={formatRs(d.bankBalance)} hint={`Today: in ${formatRs(d.bankInToday)}, out ${formatRs(d.bankOutToday)}`} tone={d.bankBalance < 0 ? 'red' : undefined} icon={<Landmark size={13} />} />
            <Stat label="Sales this month" value={formatRs(d.salesMonth)} icon={<Receipt size={13} />} />
            <Stat label="Net profit this month" value={formatRs(d.profitMonth)} hint="After wastage and expenses" tone={d.profitMonth >= 0 ? 'green' : 'red'} icon={<TrendingUp size={13} />} />
            <Stat label="Customers owe us" value={formatRs(d.customerDue)} hint="Khata total" tone={d.customerDue > 0 ? 'amber' : undefined} icon={<BookUser size={13} />} />
            <Stat label="We owe suppliers" value={formatRs(d.supplierDue)} tone={d.supplierDue > 0 ? 'amber' : undefined} icon={<Truck size={13} />} />
          </div>

          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="p-5 lg:col-span-3">
              <h2 className="mb-4 font-semibold">Last 7 days</h2>
              <div className="flex h-56 items-end gap-3">
                {d.last7.map((x) => (
                  <div key={x.date} className="flex flex-1 flex-col items-center gap-1">
                    <div className="text-[11px] font-medium tabular-nums text-stone-600">{x.sales ? formatRs(x.sales).replace('Rs ', '') : ''}</div>
                    <div className="relative w-full rounded-t-md bg-brand-200" style={{ height: `${(x.sales / max) * 170 + 2}px` }} title={`Sales ${formatRs(x.sales)}, profit ${formatRs(x.profit)}`}>
                      <div className="absolute bottom-0 w-full rounded-t-md bg-brand-600" style={{ height: `${Math.max(0, (x.profit / max) * 170)}px` }} />
                    </div>
                    <div className="text-xs text-stone-500">{new Date(`${x.date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</div>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex gap-4 text-xs text-stone-500">
                <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-brand-200" />Sales</span>
                <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-brand-600" />Profit</span>
              </div>
            </Card>
            <Card className="lg:col-span-2">
              <h2 className="border-b border-stone-200 px-5 py-3 font-semibold">Top sellers today</h2>
              {d.topItems.length ? (
                <table className="w-full">
                  <tbody className="divide-y divide-stone-100">
                    {d.topItems.map((t) => (
                      <tr key={t.name}><Td>{t.name}</Td><Td className="text-right tabular-nums text-stone-500">× {formatQty(t.qty)}</Td><Td className="text-right font-medium tabular-nums">{formatRs(t.amount)}</Td></tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty>No sales yet today.</Empty>}
            </Card>
          </div>

          <Card>
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3">
              <h2 className="flex items-center gap-2 font-semibold"><AlertTriangle size={17} className="text-amber-600" />Low stock — buy soon</h2>
              {can(user, 'stock.view', 'stock.adjust') && <Button variant="ghost" className="text-xs" onClick={() => go('stock')}>Open stock</Button>}
            </div>
            {d.lowStock.length ? (
              <table className="w-full">
                <thead className="bg-stone-50"><tr><Th>Item</Th><Th>Category</Th><Th className="text-right">In stock</Th><Th className="text-right">Reorder at</Th><Th>Status</Th></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {d.lowStock.map((r) => (
                    <tr key={r.itemId}>
                      <Td className="font-medium">{r.name}</Td><Td>{r.categoryName ?? '—'}</Td>
                      <Td className="text-right tabular-nums">{formatQty(r.qty)} {r.unitShort}</Td>
                      <Td className="text-right tabular-nums text-stone-500">{formatQty(r.reorderLevel)} {r.unitShort}</Td>
                      <Td><Badge tone={r.status === 'out' ? 'red' : 'amber'}>{r.status === 'out' ? 'Out of stock' : 'Low'}</Badge></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty>Everything is above its reorder level.</Empty>}
          </Card>
        </div>
      )}
    </div>
  )
}
