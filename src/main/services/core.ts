import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { PASSWORD_MIN_LENGTH, type SessionUser } from '@shared/api'
import { isDateString } from '@shared/dates'
import { ALL_PERMISSIONS, OWNER_ROLE, type Permission } from '@shared/permissions'
import { getDb } from '../db/database'

// ---------------------------------------------------------------- errors & validation

/** An error whose message is safe and meant to be shown to the user. */
export class AppError extends Error {}

/** "This looks already entered." The screen shows it, and saving again with `allowDuplicate` goes ahead. */
export class DuplicateError extends AppError {}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new AppError(message)
}

export const text = (v: unknown, label: string, max = 200, required = true): string => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (required) assert(s.length > 0, `${label} is required`)
  assert(s.length <= max, `${label} is too long (at most ${max} characters)`)
  return s
}

/** A name: like text, with runs of spaces made one, so "Tea  Cup" and "Tea Cup" cannot both exist. */
export const nameText = (v: unknown, label: string, max = 100): string => text(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, label, max)

export const int = (v: unknown, label: string, opts: { min?: number; max?: number } = {}): number => {
  assert(typeof v === 'number' && Number.isInteger(v), `${label} must be a whole number`)
  const n = v as number
  if (opts.min !== undefined) assert(n >= opts.min, `${label} must be at least ${opts.min}`)
  if (opts.max !== undefined) assert(n <= opts.max, `${label} is too large`)
  return n
}

/** Money in paisa, 0 or more (or any sign if `signed`). */
export const money = (v: unknown, label: string, signed = false): number =>
  int(v, label, signed ? { min: -1e13, max: 1e13 } : { min: 0, max: 1e13 })

export const date = (v: unknown, label = 'Date'): string => {
  assert(isDateString(v), `${label} is not a valid date`)
  return v
}

export const idOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)

// ---------------------------------------------------------------- passwords

const N = 16384, R = 8, P = 1, KEYLEN = 64, MAXMEM = 64 * 1024 * 1024

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM })
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$')
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, n, r, p, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt') return false
  const expected = Buffer.from(hash, 'base64')
  const actual = scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM })
  return timingSafeEqual(expected, actual)
}

export function validateNewPassword(password: unknown): string {
  assert(typeof password === 'string' && password.length >= PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  return password
}

// ---------------------------------------------------------------- session

/** The signed-in user's id. Lives only in the main process; the screen never holds it. */
let currentUserId: number | null = null
export const setCurrentUser = (id: number | null): void => { currentUserId = id }

export function rolePermissions(roleId: number, roleCode: string): Permission[] {
  if (roleCode === OWNER_ROLE) return [...ALL_PERMISSIONS]
  const valid = new Set<string>(ALL_PERMISSIONS)
  return (getDb().prepare('SELECT permission FROM role_permissions WHERE role_id = ?').all(roleId) as { permission: string }[])
    .map((r) => r.permission)
    .filter((p): p is Permission => valid.has(p))
}

export function loadSessionUser(id: number): SessionUser | null {
  const row = getDb()
    .prepare(`SELECT u.id, u.username, u.full_name, u.role_id, u.is_active, u.must_change_password, r.code AS role_code, r.name AS role_name
                FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`)
    .get(id) as { id: number; username: string; full_name: string; role_id: number; is_active: number; must_change_password: number; role_code: string; role_name: string } | undefined
  if (!row || !row.is_active) return null
  return {
    id: row.id, username: row.username, fullName: row.full_name, roleId: row.role_id, roleCode: row.role_code, roleName: row.role_name,
    permissions: rolePermissions(row.role_id, row.role_code), mustChangePassword: !!row.must_change_password
  }
}

/** Re-read on every call so a deactivated user or changed role takes effect at once. */
export function currentUser(): SessionUser | null {
  if (currentUserId === null) return null
  const u = loadSessionUser(currentUserId)
  if (!u) currentUserId = null
  return u
}

export function requireUser(): SessionUser {
  const u = currentUser()
  if (!u) throw new AppError('Please sign in again')
  return u
}

export function requirePermission(p: Permission): SessionUser {
  const u = requireUser()
  if (u.mustChangePassword) throw new AppError('Please change your password first')
  if (!u.permissions.includes(p)) throw new AppError('You do not have permission to do this')
  return u
}

export const hasPermission = (p: Permission): boolean => currentUser()?.permissions.includes(p) ?? false
