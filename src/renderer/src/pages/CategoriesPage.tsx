import { useState, type FormEvent } from 'react'
import { Pencil, Plus } from 'lucide-react'
import type { Category, CategoryKind, Unit } from '@shared/api'
import { api } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Td, Th } from '../components/ui'
import { Toggle } from '../components/common'

const COLORS = ['#b45309', '#0284c7', '#ca8a04', '#16a34a', '#c2410c', '#db2777', '#475569', '#0891b2', '#7c3aed', '#57534e', '#dc2626', '#0d9488']

export function CategoriesPage() {
  const cats = useLoad(() => api('categories.list'), [])
  const units = useLoad(() => api('units.list'), [])
  const [cat, setCat] = useState<Category | { kind: CategoryKind } | null>(null)
  const [unit, setUnit] = useState<Unit | 'new' | null>(null)

  const catTable = (kind: CategoryKind, title: string, hint: string) => (
    <Card>
      <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
        <div><h2 className="font-semibold">{title}</h2><p className="text-xs text-stone-500">{hint}</p></div>
        <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => setCat({ kind })}><Plus size={14} />Add</Button>
      </div>
      <table className="w-full">
        <tbody className="divide-y divide-stone-100">
          {cats.data?.filter((c) => c.kind === kind).map((c) => (
            <tr key={c.id} className={c.isActive ? '' : 'text-stone-400'}>
              <Td><span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: c.color }} />{c.name}{!c.isActive && <Badge>inactive</Badge>}</Td>
              <Td className="text-right text-xs text-stone-500">{c.useCount} {kind === 'item' ? 'items' : 'entries'}</Td>
              <Td className="w-16 text-right"><Button variant="ghost" className="px-2 py-1" onClick={() => setCat(c)} aria-label={`Edit ${c.name}`}><Pencil size={14} /></Button></Td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Categories & units" subtitle="Lists used across the app. Rename or hide anything; nothing that is in use can be lost." />
      <ErrorBox message={cats.error ?? units.error} />
      <div className="grid gap-6 lg:grid-cols-3">
        {catTable('item', 'Item categories', 'Group the menu at the counter')}
        {catTable('expense', 'Expense categories', 'Rent, electricity, salaries…')}
        <Card>
          <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
            <div><h2 className="font-semibold">Units</h2><p className="text-xs text-stone-500">How items are counted</p></div>
            <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => setUnit('new')}><Plus size={14} />Add</Button>
          </div>
          <table className="w-full">
            <thead className="bg-stone-50"><tr><Th>Unit</Th><Th>Short</Th><Th>Decimals</Th><Th /></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {units.data?.map((u) => (
                <tr key={u.id} className={u.isActive ? '' : 'text-stone-400'}>
                  <Td>{u.name}{!u.isActive && <Badge>inactive</Badge>}</Td><Td>{u.short}</Td><Td>{u.allowDecimal ? 'Yes' : 'No'}</Td>
                  <Td className="w-16 text-right"><Button variant="ghost" className="px-2 py-1" onClick={() => setUnit(u)} aria-label={`Edit ${u.name}`}><Pencil size={14} /></Button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      {cat && <CategoryDialog cat={cat} onClose={() => setCat(null)} onSaved={() => { setCat(null); cats.reload() }} />}
      {unit && <UnitDialog unit={unit === 'new' ? null : unit} onClose={() => setUnit(null)} onSaved={() => { setUnit(null); units.reload() }} />}
    </div>
  )
}

function CategoryDialog({ cat, onClose, onSaved }: { cat: Category | { kind: CategoryKind }; onClose: () => void; onSaved: () => void }) {
  const existing = 'id' in cat ? cat : null
  const [f, setF] = useState({ name: existing?.name ?? '', color: existing?.color ?? COLORS[0], sort: existing?.sort ?? 0, isActive: existing?.isActive ?? true })
  const { busy, error, run } = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => { await api('categories.save', { id: existing?.id, kind: cat.kind, ...f }); onSaved() })
  }
  return (
    <Modal title={existing ? `Edit ${existing.name}` : `Add ${cat.kind === 'item' ? 'item' : 'expense'} category`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus /></Field>
        {cat.kind === 'item' && (
          <Field label="Colour (shown on the counter)">
            <div className="flex flex-wrap gap-2">
              {COLORS.map((c) => <button type="button" key={c} aria-label={c} onClick={() => setF({ ...f, color: c })} className={`h-8 w-8 rounded-full ${f.color === c ? 'ring-2 ring-stone-900 ring-offset-2' : ''}`} style={{ background: c }} />)}
            </div>
          </Field>
        )}
        <Field label="Order" hint="Lower numbers come first"><Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Number(e.target.value) || 0 })} className="w-28" /></Field>
        <Toggle checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" />
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}

function UnitDialog({ unit, onClose, onSaved }: { unit: Unit | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: unit?.name ?? '', short: unit?.short ?? '', allowDecimal: unit?.allowDecimal ?? true, isActive: unit?.isActive ?? true })
  const { busy, error, run } = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => { await api('units.save', { id: unit?.id, ...f }); onSaved() })
  }
  return (
    <Modal title={unit ? `Edit ${unit.name}` : 'Add unit'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required autoFocus placeholder="e.g. Kilogram" /></Field>
          <Field label="Short name"><Input value={f.short} onChange={(e) => setF({ ...f, short: e.target.value })} required placeholder="e.g. kg" /></Field>
        </div>
        <Toggle checked={f.allowDecimal} onChange={(v) => setF({ ...f, allowDecimal: v })} label="Allow parts (e.g. 0.5)" hint="Off for things counted whole, like bottles or packets" />
        <Toggle checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" />
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}
