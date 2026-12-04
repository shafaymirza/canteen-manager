import { useMemo, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatQty, parseQty, today } from '../lib/numbers'
import { Button, Card, ErrorBox, Field, Input, Notice, PageHeader, Select, Td, Th } from '../components/ui'
import { Confirm, SearchBox } from '../components/common'

export function StockCountPage() {
  const stock = useLoad(() => api('stock.levels'), [])
  const [date, setDate] = useState(today())
  const [note, setNote] = useState('Stock count')
  const [counts, setCounts] = useState<Record<number, string>>({})
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { error, setError, run } = useAction()

  const categories = useMemo(() => [...new Set((stock.data ?? []).map((r) => r.categoryName ?? 'No category'))], [stock.data])
  const rows = (stock.data ?? []).filter((r) => (!category || (r.categoryName ?? 'No category') === category) && (!search || r.name.toLowerCase().includes(search.toLowerCase())))
  const entered = Object.entries(counts).filter(([, v]) => v.trim() !== '')
  const diffs = entered.map(([id, v]) => {
    const r = stock.data?.find((x) => x.itemId === Number(id))
    const q = parseQty(v)
    return { r, q, diff: r && q !== null ? q - r.qty : null }
  })
  const changes = diffs.filter((d) => d.diff !== null && d.diff !== 0).length

  const prepare = () => {
    if (diffs.some((d) => d.q === null)) return setError('Some counts are not valid numbers')
    if (!entered.length) return setError('Type the counted quantity for at least one item')
    setError(null)
    setConfirm(true)
  }
  const submit = async () => {
    const n = await run(() => api('stock.count', { date, note, counts: diffs.map((d) => ({ itemId: d.r!.itemId, counted: d.q! })) }))
    setConfirm(false)
    if (n !== undefined) { setNotice(`Stock count saved: ${n} item(s) corrected.`); setCounts({}); stock.reload() }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Stock count" subtitle="Count what is really in the store and type it in. The software corrects the difference for you."
        actions={<Button onClick={prepare} disabled={!entered.length}><ClipboardCheck size={16} />Save count ({entered.length})</Button>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Count date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" /></Field>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} className="w-64" /></Field>
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-48"><option value="">All</option>{categories.map((c) => <option key={c}>{c}</option>)}</Select>
        </Field>
        <SearchBox value={search} onChange={setSearch} />
      </div>
      <Notice message={notice} />
      <ErrorBox message={error ?? stock.error} />
      <Card className="mt-3">
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Item</Th><Th>Category</Th><Th className="text-right">Software says</Th><Th className="w-40">Counted</Th><Th className="text-right">Difference</Th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((r) => {
              const v = counts[r.itemId] ?? ''
              const q = v.trim() ? parseQty(v) : null
              const diff = q !== null ? q - r.qty : null
              return (
                <tr key={r.itemId}>
                  <Td className="font-medium">{r.name}</Td><Td>{r.categoryName ?? '—'}</Td>
                  <Td className="text-right tabular-nums text-stone-600">{formatQty(r.qty)} {r.unitShort}</Td>
                  <Td className="py-1.5"><div className="flex items-center gap-1"><Input value={v} inputMode="decimal" onChange={(e) => setCounts({ ...counts, [r.itemId]: e.target.value })} className="py-1.5" /><span className="text-xs text-stone-500">{r.unitShort}</span></div></Td>
                  <Td className={`text-right font-medium tabular-nums ${diff === null || diff === 0 ? 'text-stone-400' : diff < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    {diff === null ? '' : diff === 0 ? 'matches' : `${diff > 0 ? '+' : ''}${formatQty(diff)}`}
                  </Td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
      {confirm && (
        <Confirm title="Save stock count" confirmLabel="Save count" onClose={() => setConfirm(false)} onConfirm={submit}>
          You counted {entered.length} item(s). {changes} will be corrected to match your count, dated {date}. Each correction is recorded under Wastage &amp; adjustments and can be voided.
        </Confirm>
      )}
    </div>
  )
}
