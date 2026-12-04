import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { FlaskConical, KeyRound, UtensilsCrossed } from 'lucide-react'
import { PASSWORD_MIN_LENGTH, type SessionUser } from '@shared/api'
import { APP_NAME, DEVELOPER } from '@shared/brand'
import type { SettingsMap } from '@shared/settings'
import { api, errorMessage } from './lib/api'
import { SessionContext } from './lib/session'
import { Shell } from './Shell'
import { Button, ErrorBox, Field, Input, Modal, Notice } from './components/ui'

type Status = { needsSetup: boolean; user: SessionUser | null; version: string; demo: boolean }

export function App() {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [settings, setSettings] = useState<SettingsMap>({})

  useEffect(() => { api('app.status').then(setStatus).catch((e) => setError(errorMessage(e))) }, [])

  const setUser = useCallback((user: SessionUser | null) => setStatus((s) => (s ? { ...s, needsSetup: false, user } : s)), [])
  const reloadSettings = useCallback(() => { api('settings.public').then(setSettings).catch(() => undefined) }, [])
  useEffect(() => { if (status?.user) reloadSettings() }, [status?.user, reloadSettings])

  const signOut = useCallback(async (reason?: string) => {
    await api('auth.logout', { reason }).catch(() => undefined)
    setNotice(reason === 'Inactivity' ? 'You were signed out because the app was not used for a while.' : null)
    setUser(null)
  }, [setUser])

  if (error) return <div className="p-8"><ErrorBox message={error} /></div>
  if (!status) return null

  let screen: ReactNode
  if (status.needsSetup) screen = <SetupPage onDone={setUser} />
  else if (!status.user) screen = <LoginPage onLogin={(u) => { setNotice(null); setUser(u) }} notice={notice} version={status.version} demo={status.demo} />
  else if (status.user.mustChangePassword) screen = <ChangePasswordPage user={status.user} onDone={setUser} onCancel={() => void signOut()} />
  else {
    screen = (
      <SessionContext.Provider value={{ user: status.user, settings, setUser, signOut, reloadSettings }}>
        <Shell version={status.version} />
      </SessionContext.Provider>
    )
  }
  if (!status.demo) return screen
  return (
    <div className="flex h-full flex-col">
      <DemoBanner />
      <div className="min-h-0 flex-1">{screen}</div>
    </div>
  )
}

function DemoBanner() {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex shrink-0 items-center gap-3 bg-amber-400 px-4 py-1.5 text-sm text-amber-950">
      <FlaskConical size={16} />
      <span><strong>DEMO</strong> — sample data only. Nothing here is real.</span>
      <button className="ml-auto rounded px-2 py-0.5 text-xs font-semibold underline hover:bg-amber-300" onClick={() => setConfirm(true)}>Reset demo data</button>
      {confirm && (
        <Modal title="Reset demo data" onClose={() => setConfirm(false)}>
          <div className="space-y-4 text-sm">
            <p>Throws away everything entered in the demo and starts again with fresh sample data. The app restarts.</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button>
              <Button onClick={() => { setBusy(true); void api('demo.reset') }} disabled={busy}>{busy ? 'Restarting…' : 'Reset demo'}</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand-50 via-stone-100 to-stone-200 p-6">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-lg"><UtensilsCrossed size={28} /></div>
          <h1 className="text-2xl font-semibold text-stone-900">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-stone-600">{subtitle}</p>}
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm">{children}</div>
        <div className="mt-6 text-center text-xs text-stone-500">{footer}<div>Designed and developed by {DEVELOPER.name} · {DEVELOPER.phone}</div></div>
      </div>
    </div>
  )
}

function SetupPage({ onDone }: { onDone: (u: SessionUser) => void }) {
  const [f, setF] = useState({ canteenName: '', fullName: '', username: '', password: '', confirm: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (f.password !== f.confirm) return setError('The two passwords do not match')
    setBusy(true)
    setError(null)
    try { onDone(await api('auth.setup', f)) } catch (err) { setError(errorMessage(err)); setBusy(false) }
  }
  return (
    <AuthLayout title={`Welcome to ${APP_NAME}`} subtitle="First, set up your canteen and the owner account.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Canteen name"><Input value={f.canteenName} onChange={set('canteenName')} required autoFocus placeholder="e.g. Campus Canteen" /></Field>
        <Field label="Your name"><Input value={f.fullName} onChange={set('fullName')} required /></Field>
        <Field label="Username" hint="Used to sign in. Letters and numbers, no spaces."><Input value={f.username} onChange={set('username')} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Password" hint={`At least ${PASSWORD_MIN_LENGTH} characters`}><Input type="password" value={f.password} onChange={set('password')} required /></Field>
          <Field label="Confirm password"><Input type="password" value={f.confirm} onChange={set('confirm')} required /></Field>
        </div>
        <ErrorBox message={error} />
        <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Setting up…' : 'Start using Canteen Manager'}</Button>
      </form>
    </AuthLayout>
  )
}

function LoginPage({ onLogin, notice, version, demo }: { onLogin: (u: SessionUser) => void; notice: string | null; version: string; demo: boolean }) {
  const [username, setUsername] = useState(demo ? 'owner' : '')
  const [password, setPassword] = useState(demo ? 'owner123' : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try { onLogin(await api('auth.login', { username, password })) } catch (err) { setError(errorMessage(err)); setBusy(false) }
  }
  return (
    <AuthLayout title={APP_NAME} subtitle="Sign in to continue" footer={<div className="mb-1">Version {version}</div>}>
      <form onSubmit={submit} className="space-y-4">
        <Notice message={notice} />
        {demo && <Notice message="Demo sign-ins: owner / owner123 or cashier / cashier123" />}
        <Field label="Username"><Input value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <ErrorBox message={error} />
        <Button type="submit" className="w-full" disabled={busy}><KeyRound size={16} />{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
    </AuthLayout>
  )
}

export function ChangePasswordForm({ onDone, submitLabel = 'Change password' }: { onDone: (u: SessionUser) => void; submitLabel?: string }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (next !== confirm) return setError('The new passwords do not match')
    setBusy(true)
    setError(null)
    try {
      const u = await api('auth.changePassword', { current, next })
      setCurrent(''); setNext(''); setConfirm('')
      onDone(u)
    } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Current password"><Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></Field>
      <Field label="New password" hint={`At least ${PASSWORD_MIN_LENGTH} characters`}><Input type="password" value={next} onChange={(e) => setNext(e.target.value)} required /></Field>
      <Field label="Confirm new password"><Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>
      <ErrorBox message={error} />
      <Button type="submit" disabled={busy}>{submitLabel}</Button>
    </form>
  )
}

function ChangePasswordPage({ user, onDone, onCancel }: { user: SessionUser; onDone: (u: SessionUser) => void; onCancel: () => void }) {
  return (
    <AuthLayout title={`Hello, ${user.fullName}`} subtitle="Please choose a new password before you continue.">
      <ChangePasswordForm onDone={onDone} submitLabel="Save and continue" />
      <button onClick={onCancel} className="mt-4 text-sm text-stone-500 underline">Sign out</button>
    </AuthLayout>
  )
}
