import type { AuditRow, RoleRow, SessionUser, UserRow } from '@shared/api'
import { DEFAULT_ROLES, OWNER_ROLE, PERMISSIONS, type Permission } from '@shared/permissions'
import { SETTINGS, SETTING_DEFAULTS, type SettingsMap, type SettingValue } from '@shared/settings'
import { audit, getDb, nowIso, tx } from '../db/database'
import {
  AppError, assert, currentUser, hashPassword, loadSessionUser, nameText, requireUser, setCurrentUser, text, validateNewPassword, verifyPassword
} from './core'

// ---------------------------------------------------------------- first start: defaults

const DEFAULT_UNITS: [string, string, boolean][] = [
  ['Kilogram', 'kg', true], ['Gram', 'g', true], ['Litre', 'L', true], ['Piece', 'pc', false], ['Dozen', 'dz', true],
  ['Packet', 'pkt', false], ['Bottle', 'btl', false], ['Can', 'can', false], ['Plate', 'plate', true], ['Cup', 'cup', false]
]
const DEFAULT_ITEM_CATEGORIES: [string, string][] = [
  ['Hot drinks', '#b45309'], ['Cold drinks', '#0284c7'], ['Snacks', '#ca8a04'], ['Meals', '#16a34a'], ['Bakery', '#c2410c'],
  ['Sweets', '#db2777'], ['Raw materials', '#475569'], ['Dairy', '#0891b2'], ['Grocery & spices', '#7c3aed'], ['Packaging', '#57534e']
]
const DEFAULT_EXPENSE_CATEGORIES = ['Rent', 'Electricity', 'Gas', 'Water', 'Salaries & wages', 'Repairs & maintenance', 'Transport', 'Cleaning', 'Other']

/** Fills empty lookup tables (roles, units, categories) the first time the database is opened. */
export function seedDefaults(): void {
  const db = getDb()
  tx(() => {
    if (!(db.prepare('SELECT 1 FROM roles LIMIT 1').get())) {
      for (const r of DEFAULT_ROLES) {
        const id = Number(db.prepare('INSERT INTO roles (code, name, is_system) VALUES (?, ?, ?)').run(r.code, r.name, r.code === OWNER_ROLE ? 1 : 0).lastInsertRowid)
        if (r.code !== OWNER_ROLE) for (const p of r.permissions) db.prepare('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)').run(id, p)
      }
    }
    if (!(db.prepare('SELECT 1 FROM units LIMIT 1').get())) {
      for (const [name, short, dec] of DEFAULT_UNITS) db.prepare('INSERT INTO units (name, short, allow_decimal) VALUES (?, ?, ?)').run(name, short, dec ? 1 : 0)
    }
    if (!(db.prepare('SELECT 1 FROM categories LIMIT 1').get())) {
      DEFAULT_ITEM_CATEGORIES.forEach(([name, color], i) => db.prepare("INSERT INTO categories (name, kind, color, sort) VALUES (?, 'item', ?, ?)").run(name, color, i))
      DEFAULT_EXPENSE_CATEGORIES.forEach((name, i) => db.prepare("INSERT INTO categories (name, kind, sort) VALUES (?, 'expense', ?)").run(name, i))
    }
  })
}

// ---------------------------------------------------------------- settings

export function getSetting<T extends SettingValue>(key: string): T {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return (row ? JSON.parse(row.value) : SETTING_DEFAULTS[key]) as T
}

export function getAllSettings(): SettingsMap {
  const out: SettingsMap = { ...SETTING_DEFAULTS }
  for (const r of getDb().prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]) if (r.key in SETTING_DEFAULTS) out[r.key] = JSON.parse(r.value)
  return out
}

export function getPublicSettings(): SettingsMap {
  const all = getAllSettings()
  return Object.fromEntries(SETTINGS.filter((s) => s.public).map((s) => [s.key, all[s.key]]))
}

export function updateSettings(actor: number, changes: Record<string, SettingValue>): SettingsMap {
  tx(() => {
    for (const [key, value] of Object.entries(changes ?? {})) {
      const def = SETTINGS.find((s) => s.key === key)
      assert(def, `Unknown setting ${key}`)
      let v: SettingValue = value
      if (def.type === 'number') {
        v = Number(value)
        assert(Number.isFinite(v), `${def.label} must be a number`)
        if (def.min !== undefined) assert(v >= def.min, `${def.label} must be at least ${def.min}`)
        if (def.max !== undefined) assert(v <= def.max, `${def.label} must be at most ${def.max}`)
      } else if (def.type === 'bool') v = !!value
      else {
        v = String(value ?? '').trim()
        assert(v.length <= 1000, `${def.label} is too long`)
        if (def.type === 'select') assert(def.options?.some((o) => o.value === v), `Choose a value for ${def.label}`)
      }
      getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(v))
    }
    audit(actor, 'Settings changed', 'settings', null, Object.keys(changes).join(', '))
  })
  return getAllSettings()
}

// ---------------------------------------------------------------- sign-in

export const needsSetup = (): boolean => !getDb().prepare('SELECT 1 FROM users LIMIT 1').get()

export function setupOwner(a: { canteenName: string; fullName: string; username: string; password: string }): SessionUser {
  assert(needsSetup(), 'Setup has already been done')
  const name = text(a.canteenName, 'Canteen name', 100)
  const fullName = text(a.fullName, 'Your name', 100)
  const username = text(a.username, 'Username', 40).toLowerCase()
  assert(/^[a-z0-9._-]+$/.test(username), 'Username can have letters, numbers, dots, dashes and underscores only')
  const password = validateNewPassword(a.password)
  const id = tx(() => {
    const role = getDb().prepare('SELECT id FROM roles WHERE code = ?').get(OWNER_ROLE) as { id: number }
    const id = Number(getDb().prepare('INSERT INTO users (username, full_name, password_hash, role_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(username, fullName, hashPassword(password), role.id, nowIso()).lastInsertRowid)
    getDb().prepare("INSERT INTO settings (key, value) VALUES ('business.name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(name))
    audit(id, 'Owner account created', 'users', id)
    return id
  })
  setCurrentUser(id)
  return loadSessionUser(id)!
}

const MAX_ATTEMPTS = 5
const LOCK_MINUTES = 5

export function login(a: { username: string; password: string }): SessionUser {
  const username = String(a?.username ?? '').trim()
  const row = getDb().prepare('SELECT id, password_hash, is_active, failed_attempts, locked_until FROM users WHERE username = ?').get(username) as
    | { id: number; password_hash: string; is_active: number; failed_attempts: number; locked_until: string | null } | undefined
  const fail = 'Wrong username or password'
  if (!row) throw new AppError(fail)
  if (row.locked_until && Date.parse(row.locked_until) > Date.now()) {
    throw new AppError(`Too many wrong attempts. Try again in ${Math.ceil((Date.parse(row.locked_until) - Date.now()) / 60000)} minute(s).`)
  }
  if (!verifyPassword(String(a?.password ?? ''), row.password_hash)) {
    const attempts = row.failed_attempts + 1
    const lock = attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null
    getDb().prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(lock ? 0 : attempts, lock, row.id)
    audit(row.id, 'Failed sign-in', 'users', row.id)
    throw new AppError(lock ? `Too many wrong attempts. Locked for ${LOCK_MINUTES} minutes.` : fail)
  }
  if (!row.is_active) throw new AppError('This account has been deactivated')
  getDb().prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').run(nowIso(), row.id)
  audit(row.id, 'Signed in', 'users', row.id)
  setCurrentUser(row.id)
  return loadSessionUser(row.id)!
}

export function logout(reason?: string): void {
  const u = currentUser()
  if (u) audit(u.id, 'Signed out', 'users', u.id, reason)
  setCurrentUser(null)
}

export function changeOwnPassword(a: { current: string; next: string }): SessionUser {
  const u = requireUser()
  const row = getDb().prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id) as { password_hash: string }
  assert(verifyPassword(String(a?.current ?? ''), row.password_hash), 'Current password is wrong')
  const next = validateNewPassword(a.next)
  getDb().prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(next), u.id)
  audit(u.id, 'Changed own password', 'users', u.id)
  return loadSessionUser(u.id)!
}

// ---------------------------------------------------------------- users & roles

export function listUsers(): UserRow[] {
  return (getDb().prepare(`SELECT u.id, u.username, u.full_name, u.role_id, r.name AS role_name, u.is_active, u.last_login_at, u.created_at
                              FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.is_active DESC, u.full_name`).all() as Record<string, never>[])
    .map((r) => ({
      id: r['id'], username: r['username'], fullName: r['full_name'], roleId: r['role_id'], roleName: r['role_name'],
      isActive: !!r['is_active'], lastLoginAt: r['last_login_at'], createdAt: r['created_at']
    }))
}

function activeOwners(exceptUserId?: number): number {
  return (getDb().prepare(`SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = ? AND u.is_active = 1 AND u.id <> ?`)
    .get(OWNER_ROLE, exceptUserId ?? 0) as { n: number }).n
}

export function saveUser(actor: number, a: { id?: number; username: string; fullName: string; roleId: number; isActive: boolean; password?: string }): UserRow {
  const username = text(a.username, 'Username', 40).toLowerCase()
  assert(/^[a-z0-9._-]+$/.test(username), 'Username can have letters, numbers, dots, dashes and underscores only')
  const fullName = nameText(a.fullName, 'Full name', 100)
  const role = getDb().prepare('SELECT id, code FROM roles WHERE id = ?').get(a.roleId) as { id: number; code: string } | undefined
  assert(role, 'Choose a role')
  const clash = getDb().prepare('SELECT id FROM users WHERE username = ? AND id <> ?').get(username, a.id ?? 0)
  assert(!clash, 'That username is already taken')
  const id = tx(() => {
    if (a.id) {
      const before = getDb().prepare('SELECT u.id, r.code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(a.id) as { id: number; code: string } | undefined
      assert(before, 'User not found')
      if (before.code === OWNER_ROLE && (role.code !== OWNER_ROLE || !a.isActive)) {
        assert(activeOwners(a.id) > 0, 'There must always be at least one active owner')
      }
      getDb().prepare('UPDATE users SET username = ?, full_name = ?, role_id = ?, is_active = ? WHERE id = ?').run(username, fullName, role.id, a.isActive ? 1 : 0, a.id)
      audit(actor, 'User updated', 'users', a.id, username)
      return a.id
    }
    const password = validateNewPassword(a.password)
    const id = Number(getDb().prepare('INSERT INTO users (username, full_name, password_hash, role_id, is_active, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(username, fullName, hashPassword(password), role.id, a.isActive ? 1 : 0, nowIso()).lastInsertRowid)
    audit(actor, 'User created', 'users', id, username)
    return id
  })
  return listUsers().find((u) => u.id === id)!
}

export function resetPassword(actor: number, a: { id: number; password: string }): void {
  const password = validateNewPassword(a.password)
  const r = getDb().prepare('UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?').run(hashPassword(password), a.id)
  assert(r.changes === 1, 'User not found')
  audit(actor, 'Password reset', 'users', a.id)
}

export function listRoles(): RoleRow[] {
  const rows = getDb().prepare('SELECT r.id, r.code, r.name, r.is_system, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS n FROM roles r ORDER BY r.id').all() as
    { id: number; code: string; name: string; is_system: number; n: number }[]
  return rows.map((r) => ({
    id: r.id, code: r.code, name: r.name, isSystem: !!r.is_system, userCount: r.n,
    permissions: r.code === OWNER_ROLE ? (Object.keys(PERMISSIONS) as Permission[])
      : (getDb().prepare('SELECT permission FROM role_permissions WHERE role_id = ?').all(r.id) as { permission: Permission }[]).map((p) => p.permission)
  }))
}

export function saveRole(actor: number, a: { id?: number; name: string; permissions: Permission[] }): RoleRow {
  const name = nameText(a.name, 'Role name', 60)
  assert(!getDb().prepare('SELECT 1 FROM roles WHERE name = ? AND id <> ?').get(name, a.id ?? 0), 'A role with that name already exists')
  const perms = (a.permissions ?? []).filter((p) => p in PERMISSIONS)
  const id = tx(() => {
    let id = a.id
    if (id) {
      const r = getDb().prepare('SELECT code FROM roles WHERE id = ?').get(id) as { code: string } | undefined
      assert(r, 'Role not found')
      assert(r.code !== OWNER_ROLE, 'The Owner role always has every permission and cannot be changed')
      getDb().prepare('UPDATE roles SET name = ? WHERE id = ?').run(name, id)
    } else {
      id = Number(getDb().prepare('INSERT INTO roles (code, name) VALUES (?, ?)').run(`role_${Date.now()}`, name).lastInsertRowid)
    }
    getDb().prepare('DELETE FROM role_permissions WHERE role_id = ?').run(id)
    for (const p of perms) getDb().prepare('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)').run(id, p)
    audit(actor, a.id ? 'Role updated' : 'Role created', 'roles', id, name)
    return id
  })
  return listRoles().find((r) => r.id === id)!
}

export function listAudit(a: { from?: string; to?: string; limit?: number }): AuditRow[] {
  const from = a?.from ? new Date(`${a.from}T00:00:00`).toISOString() : '0000'
  const to = a?.to ? new Date(`${a.to}T23:59:59.999`).toISOString() : '9999'
  return (getDb().prepare(`SELECT l.id, l.at, u.username, l.action, l.entity, l.entity_id, l.note FROM audit_log l LEFT JOIN users u ON u.id = l.user_id
                             WHERE l.at >= ? AND l.at <= ? ORDER BY l.id DESC LIMIT ?`).all(from, to, Math.min(a?.limit ?? 500, 5000)) as Record<string, never>[])
    .map((r) => ({ id: r['id'], at: r['at'], username: r['username'], action: r['action'], entity: r['entity'], entityId: r['entity_id'], note: r['note'] }))
}
