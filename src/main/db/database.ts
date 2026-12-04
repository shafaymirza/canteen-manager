import Database from 'better-sqlite3'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { LATEST_VERSION, runMigrations } from './schema'

let db: Database.Database | null = null

export const BACKUP_PREFIX = 'canteen-'

export function stamp(d = new Date()): string {
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** With `upgradeBackupFolder`, a database of an earlier version is copied there before it is upgraded. */
export function openDatabase(file: string, upgradeBackupFolder?: string): Database.Database {
  mkdirSync(dirname(file), { recursive: true })
  db = new Database(file)
  const version = db.pragma('user_version', { simple: true }) as number
  if (version > LATEST_VERSION) {
    db.close()
    db = null
    throw new Error('This data was saved by a newer version of Canteen Manager. Please install the latest version.')
  }
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  if (upgradeBackupFolder && version > 0 && version < LATEST_VERSION) {
    mkdirSync(upgradeBackupFolder, { recursive: true })
    let to = join(upgradeBackupFolder, `${BACKUP_PREFIX}${stamp()}.db`)
    for (let i = 2; existsSync(to); i++) to = join(upgradeBackupFolder, `${BACKUP_PREFIX}${stamp()}-${i}.db`)
    db.prepare('VACUUM INTO ?').run(to)
  }
  runMigrations(db)
  return db
}

export function getDb(): Database.Database {
  if (!db) throw new Error('Database is not open')
  return db
}

export function closeDatabase(): void {
  db?.close()
  db = null
}

/** Runs `fn` in one transaction: everything is saved, or nothing is. */
export function tx<T>(fn: () => T): T {
  return getDb().transaction(fn)()
}

export const nowIso = (): string => new Date().toISOString()

/** Writes one line to the audit log. */
export function audit(userId: number | null, action: string, entity?: string, entityId?: number | null, note?: string): void {
  getDb()
    .prepare('INSERT INTO audit_log (at, user_id, action, entity, entity_id, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(nowIso(), userId, action, entity ?? null, entityId ?? null, note ?? null)
}

export function getState(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM app_state WHERE key = ?').get(key) as { value: string | null } | undefined
  return row?.value ?? null
}

export function setState(key: string, value: string | null): void {
  getDb().prepare('INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}
