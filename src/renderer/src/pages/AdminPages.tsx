import { useEffect, useState, type FormEvent } from 'react'
import { DatabaseBackup, FolderOpen, KeyRound, Pencil, Plus, Printer, RotateCcw, Save } from 'lucide-react'
import { PASSWORD_MIN_LENGTH, type RoleRow, type UserRow } from '@shared/api'
import { OWNER_ROLE, PERMISSIONS, type Permission } from '@shared/permissions'
import { SETTINGS, type SettingsMap } from '@shared/settings'
import { api, errorMessage } from '../lib/api'
import { useAction, useLoad } from '../lib/hooks'
import { formatDateTime } from '../lib/numbers'
import { useSession } from '../lib/session'
import { ChangePasswordForm } from '../App'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Td, Th } from '../components/ui'
import { Confirm, DateRangeFilter, Empty, lastDays, Toggle } from '../components/common'

// ================================================================= users

export function UsersPage() {
  const users = useLoad(() => api('users.list'), [])
  const roles = useLoad(() => api('roles.list'), [])
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null)
  const [resetting, setResetting] = useState<UserRow | null>(null)
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Users" subtitle="Everyone who signs in. Each person gets their own account so the audit log shows who did what."
        actions={<Button onClick={() => setEditing('new')}><Plus size={16} />Add user</Button>} />
      <ErrorBox message={users.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Name</Th><Th>Username</Th><Th>Role</Th><Th>Last sign-in</Th><Th>Status</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {users.data?.map((u) => (
              <tr key={u.id} className={u.isActive ? '' : 'text-stone-400'}>
                <Td className="font-medium">{u.fullName}</Td><Td>{u.username}</Td><Td>{u.roleName}</Td><Td>{formatDateTime(u.lastLoginAt)}</Td>
                <Td>{u.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</Td>
                <Td className="whitespace-nowrap text-right">
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setResetting(u)}><KeyRound size={14} />Reset password</Button>
                  <Button variant="ghost" className="px-2 py-1" onClick={() => setEditing(u)} aria-label="Edit"><Pencil size={15} /></Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {editing && <UserDialog u={editing === 'new' ? null : editing} roles={roles.data ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); users.reload() }} />}
      {resetting && <ResetDialog u={resetting} onClose={() => setResetting(null)} />}
    </div>
  )
}

function UserDialog({ u, roles, onClose, onSaved }: { u: UserRow | null; roles: RoleRow[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ fullName: u?.fullName ?? '', username: u?.username ?? '', roleId: u?.roleId ?? roles.find((r) => r.code === 'cashier')?.id ?? 0, isActive: u?.isActive ?? true, password: '' })
  const { busy, error, run } = useAction()
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api('users.save', { id: u?.id, ...f, password: u ? undefined : f.password }); onSaved() }) }
  return (
    <Modal title={u ? `Edit ${u.fullName}` : 'Add user'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Full name"><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Username"><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required /></Field>
          <Field label="Role"><Select value={f.roleId} onChange={(e) => setF({ ...f, roleId: Number(e.target.value) })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        </div>
        {!u && <Field label="First password" hint={`At least ${PASSWORD_MIN_LENGTH} characters. They will be asked to change it when they first sign in.`}><Input type="text" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>}
        <Toggle checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} label="Active" hint="Inactive users cannot sign in" />
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}

function ResetDialog({ u, onClose }: { u: UserRow; onClose: () => void }) {
  const [password, setPassword] = useState('')
  const [done, setDone] = useState(false)
  const { busy, error, run } = useAction()
  return (
    <Modal title={`Reset password — ${u.fullName}`} onClose={onClose}>
      {done ? <div className="space-y-4"><Notice message="Password reset. They must change it when they next sign in." /><div className="flex justify-end"><Button onClick={onClose}>Close</Button></div></div> : (
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('users.resetPassword', { id: u.id, password }); setDone(true) }) }} className="space-y-4">
          <Field label="New temporary password"><Input value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /></Field>
          <ErrorBox message={error} />
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Reset</Button></div>
        </form>
      )}
    </Modal>
  )
}

// ================================================================= roles

export function RolesPage() {
  const roles = useLoad(() => api('roles.list'), [])
  const [editing, setEditing] = useState<RoleRow | 'new' | null>(null)
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Roles & permissions" subtitle="Decide what each kind of user can do. The Owner role can always do everything."
        actions={<Button onClick={() => setEditing('new')}><Plus size={16} />Add role</Button>} />
      <ErrorBox message={roles.error} />
      <div className="grid gap-4 lg:grid-cols-2">
        {roles.data?.map((r) => (
          <Card key={r.id} className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <div><span className="font-semibold">{r.name}</span> <span className="text-xs text-stone-500">· {r.userCount} user(s)</span></div>
              {r.code !== OWNER_ROLE ? <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setEditing(r)}><Pencil size={14} />Edit</Button> : <Badge>Everything</Badge>}
            </div>
            <div className="flex flex-wrap gap-1">{r.permissions.map((p) => <Badge key={p} tone="green">{PERMISSIONS[p]}</Badge>)}</div>
          </Card>
        ))}
      </div>
      {editing && <RoleDialog role={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); roles.reload() }} />}
    </div>
  )
}

function RoleDialog({ role, onClose, onSaved }: { role: RoleRow | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(role?.name ?? '')
  const [perms, setPerms] = useState<Set<Permission>>(new Set(role?.permissions ?? []))
  const { busy, error, run } = useAction()
  return (
    <Modal title={role ? `Edit ${role.name}` : 'Add role'} onClose={onClose} width="max-w-xl">
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api('roles.save', { id: role?.id, name, permissions: [...perms] }); onSaved() }) }} className="space-y-4">
        <Field label="Role name"><Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
        <div className="space-y-2 rounded border border-stone-200 p-3">
          {(Object.keys(PERMISSIONS) as Permission[]).map((p) => (
            <Toggle key={p} checked={perms.has(p)} label={PERMISSIONS[p]} onChange={(v) => { const s = new Set(perms); if (v) s.add(p); else s.delete(p); setPerms(s) }} />
          ))}
        </div>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Modal>
  )
}

// ================================================================= settings

export function SettingsPage() {
  const { reloadSettings } = useSession()
  const loaded = useLoad(() => api('settings.all'), [])
  const [f, setF] = useState<SettingsMap>({})
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  useEffect(() => { if (loaded.data) setF(loaded.data) }, [loaded.data])
  const printers = useLoad(() => api('printers.list'), [])
  // Backup settings are on the Backups tab.
  const shown = SETTINGS.filter((s) => s.group !== 'Backups')
  const groups = [...new Set(shown.map((s) => s.group))]
  const store = async () => {
    setNotice(null)
    setF(await api('settings.update', Object.fromEntries(shown.map((s) => [s.key, f[s.key]]))))
    reloadSettings()
  }
  const save = () => void run(async () => { await store(); setNotice('Settings saved') })
  const testPrint = () => void run(async () => { await store(); await api('printers.test') })
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Settings" subtitle="Your canteen's details, receipts and how the counter works." actions={<Button onClick={save} disabled={busy || !loaded.data}><Save size={16} />Save settings</Button>} />
      <Notice message={notice} />
      <ErrorBox message={error ?? loaded.error} />
      <div className="mt-3 space-y-5">
        {groups.map((g) => (
          <Card key={g} className="p-5">
            <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{g}</h2>
              {g === 'Receipt' && <Button variant="secondary" onClick={testPrint} disabled={busy || !loaded.data}><Printer size={16} />Print a test bill</Button>}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {shown.filter((s) => s.group === g).map((s) => {
                const v = f[s.key]
                if (s.type === 'bool') return <div key={s.key} className="md:col-span-2"><Toggle checked={!!v} onChange={(x) => setF({ ...f, [s.key]: x })} label={s.label} hint={s.hint} /></div>
                return (
                  <Field key={s.key} label={s.label} hint={s.hint}>
                    {s.type === 'printer' ? (
                      <Select value={String(v ?? '')} onChange={(e) => setF({ ...f, [s.key]: e.target.value })}>
                        <option value="">Windows default printer</option>
                        {printers.data?.map((p) => <option key={p.name} value={p.name}>{p.label}</option>)}
                        {!!v && printers.data && !printers.data.some((p) => p.name === v) && <option value={String(v)}>{String(v)} (not connected)</option>}
                      </Select>
                    ) : s.type === 'select' ? (
                      <Select value={String(v ?? '')} onChange={(e) => setF({ ...f, [s.key]: e.target.value })}>{s.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
                    ) : s.type === 'textarea' ? (
                      <textarea value={String(v ?? '')} onChange={(e) => setF({ ...f, [s.key]: e.target.value })} rows={2} className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none" />
                    ) : (
                      <Input type={s.type === 'number' ? 'number' : 'text'} value={String(v ?? '')} min={s.min} max={s.max}
                        onChange={(e) => setF({ ...f, [s.key]: s.type === 'number' ? Number(e.target.value) : e.target.value })} />
                    )}
                  </Field>
                )
              })}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

// ================================================================= backups

export function BackupsPage() {
  const info = useLoad(() => api('backup.info'), [])
  const [notice, setNotice] = useState<string | null>(null)
  const [restore, setRestore] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const settings = useLoad(() => api('settings.all'), [])
  const [keepDays, setKeepDays] = useState('')
  useEffect(() => { if (settings.data) setKeepDays(String(settings.data['backup.keep_days'])) }, [settings.data])
  const saveKeepDays = () => void run(async () => { await api('settings.update', { 'backup.keep_days': Number(keepDays) }); setNotice('Saved') })
  const chooseFolder = () => void run(async () => {
    const folder = await api('backup.chooseFolder')
    if (!folder) return
    await api('settings.update', { 'backup.folder': folder })
    setNotice(`Backups will now be saved to ${folder}`)
    info.reload()
  })
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Backups" subtitle="All your data is kept on this laptop. A copy is made automatically every day while the app is open."
        actions={<>
          <Button variant="secondary" onClick={() => void run(() => api('backup.openFolder'))}><FolderOpen size={16} />Open folder</Button>
          <Button onClick={() => void run(async () => { await api('backup.now'); setNotice('Backup made'); info.reload() })} disabled={busy}><DatabaseBackup size={16} />Back up now</Button>
        </>} />
      <Notice message={notice} />
      <ErrorBox message={error ?? info.error} />
      {info.data && (
        <Card className="mt-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <div className="text-stone-500">Backup folder</div><div className="font-medium break-all">{info.data.folder}</div>
              <div className="mt-2 text-stone-500">Last backup: <span className="text-stone-800">{formatDateTime(info.data.lastBackupAt)}</span></div>
            </div>
            <Button variant="secondary" onClick={chooseFolder}>Change folder…</Button>
          </div>
          <div className="mt-4 flex items-end gap-2">
            <Field label="Keep backups for how many days"><Input type="number" min={3} max={3650} value={keepDays} onChange={(e) => setKeepDays(e.target.value)} className="w-28" /></Field>
            <Button variant="secondary" onClick={saveKeepDays} disabled={busy}>Save</Button>
          </div>
          <p className="mt-3 rounded bg-amber-50 p-3 text-xs text-amber-900">Tip: once a week, copy the newest backup to a USB drive or another computer. If this laptop is lost or broken, that copy is your data.</p>
        </Card>
      )}
      <Card className="mt-5">
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>Backup</Th><Th>Made</Th><Th className="text-right">Size</Th><Th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {info.data?.files.map((f) => (
              <tr key={f.name}>
                <Td className="font-mono text-xs">{f.name}</Td><Td>{formatDateTime(f.modifiedAt)}</Td><Td className="text-right">{(f.sizeBytes / 1024).toFixed(0)} KB</Td>
                <Td className="text-right"><Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setRestore(f.name)}><RotateCcw size={14} />Restore</Button></Td>
              </tr>
            ))}
          </tbody>
        </table>
        {info.data && !info.data.files.length && <Empty>No backups yet. Click Back up now.</Empty>}
      </Card>
      {restore && (
        <Confirm title="Restore backup" danger confirmLabel="Restore and restart" onClose={() => setRestore(null)}
          onConfirm={async () => { try { await api('backup.restore', { name: restore }) } catch (e) { throw new Error(errorMessage(e)) } }}>
          All data will go back to how it was in <b>{restore}</b>. Anything entered after that backup will be replaced. A copy of the current data is saved first, so this can be undone. The app restarts.
        </Confirm>
      )}
    </div>
  )
}

// ================================================================= audit & account

export function AuditPage() {
  const [range, setRange] = useState(lastDays(7))
  const log = useLoad(() => api('audit.list', { ...range, limit: 2000 }), [range.from, range.to])
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Audit log" subtitle="Who did what, and when. Nothing here can be changed." />
      <div className="mb-4"><DateRangeFilter value={range} onChange={setRange} /></div>
      <ErrorBox message={log.error} />
      <Card>
        <table className="w-full">
          <thead className="bg-stone-50"><tr><Th>When</Th><Th>User</Th><Th>Action</Th><Th>Details</Th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {log.data?.map((r) => (
              <tr key={r.id}><Td className="whitespace-nowrap">{formatDateTime(r.at)}</Td><Td>{r.username ?? '—'}</Td><Td className="font-medium">{r.action}</Td><Td className="text-stone-600">{r.note}</Td></tr>
            ))}
          </tbody>
        </table>
        {log.data && !log.data.length && <Empty>Nothing logged in this period.</Empty>}
      </Card>
    </div>
  )
}

export function AccountPage() {
  const { user, setUser } = useSession()
  const [done, setDone] = useState(false)
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="My account" subtitle={`${user.fullName} · ${user.username} · ${user.roleName}`} />
      <Card className="p-5">
        <h2 className="mb-4 font-semibold">Change my password</h2>
        {done && <div className="mb-4"><Notice message="Password changed" /></div>}
        <ChangePasswordForm onDone={(u) => { setUser(u); setDone(true) }} />
      </Card>
    </div>
  )
}
