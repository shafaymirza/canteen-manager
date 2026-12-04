import { useMemo, useState } from 'react'
import { History } from 'lucide-react'
import type { StockRow } from '@shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { formatDay, formatQty, formatRs } from '../lib/numbers'
import { can, useSession } from '../lib/session'
import { Badge, Button, Card, ErrorBox, Modal, PageHeader, Select, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays, SearchBox, Stat } from '../components/common'

export function StockPage() {
  const { user } = useSession()
  const showCost = can(user, 'reports.view')
  const stock = useLoad(() => api('stock.levels'), [])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'' | 'low' | 'out'>('')
  const [history, setHistory] = useState<StockRow | null>(null)

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (stock.data ?? []).filter((r) => (!q || r.name.toLowerCase().includes(q) || (r.categoryName ?? '').toLowerCase().includes(q))
      && (!status || (status === 'low' ? r.status !== 'ok' : r.status === 'out')))
  }, [stock.data, search, status])
  const value = (stock.data ?? []).reduce((s, r) => s + r.value, 0)

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Stock" subtitle="What is in the store right now. Stock changes with purchases, sales, wastage and counts." />
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Items in stock" value={String((stock.data ?? []).filter((r) => r.qty > 0).length)} />
        <Stat label="Low stock" value={String((stock.data ?? []).filter((r) => r.status === 'low').length)} tone="amber" />
        <Stat label="Out of stock" value={String((stock.data ?? []).filter((r) => r.status === 'out').length)} tone="red" />
        {showCost && <Stat label="Stock value (at cost)" value={formatRs(value)} tone="brand" />}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search stock" />
        <Select value={status} onChange={(e) => setStatus(e.target.value as '' | 'low' | 'out')} className="w-48">
          <option value="">All items</option><option value="low">Low or out of stock</option><option value="out">Out of stock only</option>
        </Select>
      </div>
      <ErrorBox message={stock.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Item</Th><Th>Category</Th><Th className="text-right">In stock</Th><Th className="text-right">Reorder at</Th>
            {showCost && <><Th className="text-right">Avg cost</Th><Th className="text-right">Value</Th></>}<Th>Status</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((r) => (
              <tr key={r.itemId} className="hover:bg-stone-50">
                <Td className="font-medium">{r.name}<span className="ml-1.5 text-xs text-stone-400">{r.kind === 'ingredient' ? 'ingredient' : 'ready item'}</span></Td>
                <Td>{r.categoryName ?? '—'}</Td>
                <Td className={`text-right font-medium tabular-nums ${r.qty < 0 ? 'text-red-600' : ''}`}>{formatQty(r.qty)} {r.unitShort}</Td>
                <Td className="text-right tabular-nums text-stone-500">{r.reorderLevel ? `${formatQty(r.reorderLevel)} ${r.unitShort}` : '—'}</Td>
                {showCost && <><Td className="text-right tabular-nums text-stone-600">{formatRs(r.avgCost)}</Td><Td className="text-right tabular-nums">{formatRs(r.value)}</Td></>}
                <Td>{r.status === 'ok' ? <Badge tone="green">OK</Badge> : r.status === 'low' ? <Badge tone="amber">Low</Badge> : <Badge tone="red">Out</Badge>}</Td>
                <Td className="text-right"><Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setHistory(r)}><History size={14} />History</Button></Td>
              </tr>
            ))}
          </tbody>
        </table>
        {stock.data && !rows.length && <Empty>No stocked items found. Dishes have no stock of their own — their ingredients do.</Empty>}
      </Card>
      {history && <MovementsDialog row={history} onClose={() => setHistory(null)} />}
    </div>
  )
}

function MovementsDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const [range, setRange] = useState(lastDays(30))
  const mv = useLoad(() => api('stock.movements', { itemId: row.itemId, ...range }), [range.from, range.to])
  return (
    <Modal title={`${row.name} — stock history`} onClose={onClose} width="max-w-3xl">
      <div className="space-y-4">
        <DateRangeFilter value={range} onChange={setRange} />
        <ErrorBox message={mv.error} />
        <div className="max-h-[55vh] overflow-y-auto rounded border border-stone-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-stone-50"><tr><Th>Date</Th><Th>What</Th><Th className="text-right">In</Th><Th className="text-right">Out</Th><Th className="text-right">Balance</Th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {mv.data?.map((m) => (
                <tr key={m.id} className={m.id === 0 ? 'bg-stone-50 text-stone-500' : ''}>
                  <Td className="py-1.5">{formatDay(m.date)}</Td><Td className="py-1.5">{m.ref}</Td>
                  <Td className="py-1.5 text-right tabular-nums text-emerald-700">{m.qty > 0 ? formatQty(m.qty) : ''}</Td>
                  <Td className="py-1.5 text-right tabular-nums text-red-600">{m.qty < 0 ? formatQty(-m.qty) : ''}</Td>
                  <Td className="py-1.5 text-right font-medium tabular-nums">{formatQty(m.balance)} {row.unitShort}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  )
}
