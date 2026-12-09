import { useState } from 'react'
import { AlertTriangle, FileDown, Info, FileSpreadsheet, Printer } from 'lucide-react'
import { REPORTS, type ReportId } from '@shared/api'
import { api, errorMessage } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { formatCell } from '../lib/numbers'
import { Button, Card, ErrorBox, Notice, PageHeader, Td, Th } from '../components/ui'
import { DateRangeFilter, Empty, lastDays } from '../components/common'

const GROUPS = [...new Set(REPORTS.map((r) => r.group))]

export function ReportsPage() {
  const [id, setId] = useState<ReportId>('daily_sales')
  const [range, setRange] = useState(lastDays(30))
  const def = REPORTS.find((r) => r.id === id)!
  const rep = useLoad(() => api('reports.run', { id, ...range }), [id, range.from, range.to])
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const act = async (fn: () => Promise<string | null | void>, done?: string) => {
    setError(null); setNotice(null)
    try { const r = await fn(); if (typeof r === 'string') setNotice(`Saved to ${r}`); else if (done) setNotice(done) } catch (e) { setError(errorMessage(e)) }
  }
  const num = (t: string) => t !== 'text' && t !== 'date'

  return (
    <div className="mx-auto flex max-w-[1400px] gap-6">
      <aside className="w-56 shrink-0">
        <h1 className="mb-4 text-xl font-semibold">Reports</h1>
        {GROUPS.map((g) => (
          <div key={g} className="mb-3">
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-stone-500">{g}</div>
            {REPORTS.filter((r) => r.group === g).map((r) => (
              <button key={r.id} onClick={() => setId(r.id)} className={`block w-full rounded-md px-2 py-1.5 text-left text-sm ${id === r.id ? 'bg-brand-600 text-white' : 'text-stone-700 hover:bg-stone-200'}`}>{r.label}</button>
            ))}
          </div>
        ))}
      </aside>
      <div className="min-w-0 flex-1">
        <PageHeader title={def.label} subtitle={rep.data?.subtitle}
          actions={<>
            <Button variant="secondary" onClick={() => act(() => api('reports.print', { id, ...range }))}><Printer size={16} />Print</Button>
            <Button variant="secondary" onClick={() => act(() => api('reports.exportPdf', { id, ...range }))}><FileDown size={16} />PDF</Button>
            <Button variant="secondary" onClick={() => act(() => api('reports.exportCsv', { id, ...range }))}><FileSpreadsheet size={16} />Excel (CSV)</Button>
          </>} />
        {def.dated && <div className="mb-4"><DateRangeFilter value={range} onChange={setRange} /></div>}
        <Notice message={notice} />
        <ErrorBox message={error ?? rep.error} />
        {rep.data?.notes?.map((n) => (
          <div key={n.title} className={`mt-3 flex gap-3 rounded-lg border p-3 text-sm ${n.tone === 'warning' ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-sky-200 bg-sky-50 text-sky-950'}`}>
            {n.tone === 'warning' ? <AlertTriangle size={18} className="mt-0.5 shrink-0" /> : <Info size={18} className="mt-0.5 shrink-0" />}
            <div><div className={n.tone === 'warning' ? 'font-semibold' : ''}>{n.title}</div>{n.lines.length > 0 && <ul className="mt-1 list-disc pl-5">{n.lines.map((l) => <li key={l}>{l}</li>)}</ul>}</div>
          </div>
        ))}
        {rep.data?.summary && (
          <div className="my-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            {rep.data.summary.map((s) => (
              <div key={s.label} className={`rounded-lg border bg-white px-4 py-3 shadow-sm ${s.strong ? 'border-brand-500' : 'border-stone-200'}`}>
                <div className="text-xs font-medium uppercase tracking-wide text-stone-500">{s.label}</div>
                <div className={`mt-1 text-xl font-semibold tabular-nums ${s.value < 0 ? 'text-red-600' : s.strong ? 'text-brand-700' : ''}`}>{formatCell(s.value, s.type)}</div>
              </div>
            ))}
          </div>
        )}
        {rep.data && (
          <Card className="mt-3 overflow-x-auto">
            <table className="report w-full">
              <thead className="bg-stone-50"><tr>{rep.data.columns.map((c) => <Th key={c.key} className={num(c.type) ? 'text-right' : ''}>{c.label}</Th>)}</tr></thead>
              <tbody className="divide-y divide-stone-100">
                {rep.data.rows.map((r, i) => {
                  const strong = id === 'profit_loss' && ['Net sales', 'Gross profit', 'Net profit'].includes(String(r['line']))
                  return (
                    <tr key={i} className={strong ? 'bg-stone-50 font-semibold' : ''}>
                      {rep.data!.columns.map((c) => {
                        const v = r[c.key]
                        return <Td key={c.key} className={`${num(c.type) ? 'whitespace-nowrap text-right tabular-nums' : c.type === 'date' ? 'whitespace-nowrap' : ''} ${typeof v === 'number' && ((v < 0 && c.type === 'money') || (id === 'item_usage' && c.key === 'cost' && v > 0)) ? 'text-red-600' : ''}`}>{formatCell(v, c.type)}</Td>
                      })}
                    </tr>
                  )
                })}
              </tbody>
              {rep.data.totals && (
                <tfoot className="border-t-2 border-stone-300 bg-stone-50 font-semibold">
                  <tr>{rep.data.columns.map((c) => <Td key={c.key} className={num(c.type) ? 'whitespace-nowrap text-right tabular-nums' : c.type === 'date' ? 'whitespace-nowrap' : ''}>{formatCell(rep.data!.totals![c.key], c.type)}</Td>)}</tr>
                </tfoot>
              )}
            </table>
            {!rep.data.rows.length && <Empty>Nothing to show for this period.</Empty>}
          </Card>
        )}
      </div>
    </div>
  )
}
