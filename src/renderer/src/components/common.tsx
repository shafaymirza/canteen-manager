import { useState, type FormEvent, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import type { DateRange } from '@shared/api'
import { localDate } from '@shared/dates'
import { daysAgo } from '../lib/numbers'
import { Button, ErrorBox, Field, Input, Modal } from './ui'

export const lastDays = (n: number): DateRange => ({ from: daysAgo(n - 1), to: localDate() })

const PRESETS: { label: string; range: () => DateRange }[] = [
  { label: 'Today', range: () => lastDays(1) },
  { label: 'Yesterday', range: () => ({ from: daysAgo(1), to: daysAgo(1) }) },
  { label: '7 days', range: () => lastDays(7) },
  { label: '30 days', range: () => lastDays(30) },
  { label: 'This month', range: () => ({ from: `${localDate().slice(0, 7)}-01`, to: localDate() }) },
  { label: 'This year', range: () => ({ from: `${localDate().slice(0, 4)}-01-01`, to: localDate() }) }
]

export function DateRangeFilter({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="From"><Input type="date" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} className="w-40" /></Field>
      <Field label="To"><Input type="date" value={value.to} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} className="w-40" /></Field>
      <div className="flex flex-wrap gap-1 pb-0.5">
        {PRESETS.map((p) => {
          const r = p.range()
          const active = r.from === value.from && r.to === value.to
          return (
            <Button key={p.label} type="button" variant={active ? 'primary' : 'secondary'} className="px-2.5 py-1.5 text-xs" onClick={() => onChange(r)}>
              {p.label}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

/** Asks for a reason, then calls onConfirm(reason). Used for voiding records. */
export function VoidDialog({ title, description, onClose, onConfirm }: {
  title: string; description: ReactNode; onClose: () => void; onConfirm: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onConfirm(reason)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="text-sm text-stone-600">{description}</div>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus placeholder="e.g. entered twice" /></Field>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={busy}>Void</Button>
        </div>
      </form>
    </Modal>
  )
}

export function Stat({ label, value, tone, hint, icon }: { label: string; value: string; tone?: 'amber' | 'red' | 'green' | 'brand'; hint?: string; icon?: ReactNode }) {
  const color = tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : tone === 'green' ? 'text-emerald-700' : tone === 'brand' ? 'text-brand-700' : 'text-stone-900'
  return (
    <div className="rounded-lg border border-stone-200 bg-white px-4 py-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-stone-500">{icon}{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${color}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-stone-500">{hint}</div>}
    </div>
  )
}

export function SearchBox({ value, onChange, placeholder, className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
  return (
    <div className={`relative ${className ?? 'w-72'}`}>
      <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-stone-400" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? 'Search…'} className="w-full pl-9" autoFocus={autoFocus} />
    </div>
  )
}

/** Simple "Are you sure?" dialog. */
export function Confirm({ title, children, confirmLabel = 'OK', danger, onClose, onConfirm }: {
  title: string; children: ReactNode; confirmLabel?: string; danger?: boolean; onClose: () => void; onConfirm: () => Promise<void> | void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="text-stone-700">{children}</div>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} disabled={busy} onClick={async () => {
            setBusy(true)
            try { await onConfirm() } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) }
          }}>{confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  )
}

/** Tabs across the top of a page. */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="mb-6 flex gap-1 border-b border-stone-300">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${value === t.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-stone-600 hover:text-stone-900'}`}>{t.label}</button>
      ))}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-stone-500">{children}</div>
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-brand-600" />
      <span>
        <span className="font-medium text-stone-800">{label}</span>
        {hint && <span className="block text-xs text-stone-500">{hint}</span>}
      </span>
    </label>
  )
}
