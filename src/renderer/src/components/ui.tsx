import type { ButtonHTMLAttributes, ComponentProps, ReactNode, SelectHTMLAttributes } from 'react'
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ')

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-600/50',
  secondary: 'bg-white text-stone-800 border border-stone-300 hover:bg-stone-50 disabled:opacity-50',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:opacity-50',
  ghost: 'text-stone-700 hover:bg-stone-200/70 disabled:opacity-50'
}

export function Button({
  variant = 'primary', className, ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed',
        VARIANTS[variant], className
      )}
    />
  )
}

const fieldBase =
  'rounded-md border border-stone-300 bg-white px-3 py-2 text-sm shadow-xs focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 disabled:bg-stone-100'

/** Full width unless the caller gives an explicit width class (w-28, w-44…). */
const fieldClass = (className?: string) =>
  cx(fieldBase, /(^|\s)w-/.test(className ?? '') ? undefined : 'w-full', className)

export const Input = ({ className, ...props }: ComponentProps<'input'>) => (
  <input {...props} className={fieldClass(className)} />
)

export const Select = ({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...props} className={fieldClass(className)} />
)

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-stone-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
    </label>
  )
}

export const Card = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cx('rounded-lg border border-stone-200 bg-white shadow-sm', className)}>{children}</div>
)

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null
  return <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{message}</div>
}

export function Notice({ message }: { message: string | null }) {
  if (!message) return null
  return <div role="status" className="rounded-md border border-brand-100 bg-brand-50 px-3 py-2 text-sm text-brand-700">{message}</div>
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'green' | 'red' | 'amber'; children: ReactNode }) {
  const tones = {
    neutral: 'bg-stone-100 text-stone-700',
    green: 'bg-brand-50 text-brand-700',
    red: 'bg-red-50 text-red-700',
    amber: 'bg-amber-50 text-amber-800'
  }
  return <span className={cx('inline-block rounded px-2 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold text-stone-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-stone-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2 whitespace-nowrap">{actions}</div>}
    </div>
  )
}

/** Open dialogs, newest last: Escape closes only the one on top (a voucher opened over a statement, say). */
const openModals: symbol[] = []

export function Modal({
  title, onClose, children, width = 'max-w-lg'
}: { title: string; onClose: () => void; children: ReactNode; width?: string }) {
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose }, [onClose])
  // Registered once, so the order of open dialogs stays the order they were opened in.
  useEffect(() => {
    const me = Symbol('modal')
    openModals.push(me)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && openModals[openModals.length - 1] === me) close.current() }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      openModals.splice(openModals.indexOf(me), 1)
    }
  }, [])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx('max-h-[90vh] w-full overflow-y-auto rounded-lg bg-white shadow-xl', width)}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="rounded p-1 text-stone-500 hover:bg-stone-100">
            <X size={18} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export const Th = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <th className={cx('px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-stone-500', className)}>{children}</th>
)
export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <td className={cx('px-4 py-3 text-sm', className)}>{children}</td>
)
