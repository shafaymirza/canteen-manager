import Database from 'better-sqlite3'
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { BackupInfo } from '@shared/api'
import { BACKUP_PREFIX, closeDatabase, getDb, getState, setState, stamp } from './db/database'
import { getSetting } from './services/admin'
import { AppError, assert } from './services/core'

/**
 * Automatic copies of the database to a folder on this laptop (Documents\Canteen Manager Backups
 * unless set otherwise). One copy a day while the app is used.
 */
let defaultFolder = ''
let dbPath = ''

export function initBackups(opts: { defaultFolder: string; dbPath: string }): void {
  defaultFolder = opts.defaultFolder
  dbPath = opts.dbPath
}

export function backupFolder(): string {
  return String(getSetting<string>('backup.folder') ?? '').trim() || defaultFolder
}

const NAME = new RegExp(`^${BACKUP_PREFIX}\\d{4}-\\d{2}-\\d{2}-\\d{6}(-\\d+)?\\.db$`)
const exists = (f: string) => stat(f).then(() => true, () => false)

export async function backupInfo(): Promise<BackupInfo> {
  const folder = backupFolder()
  let names: string[] = []
  try { names = (await readdir(folder)).filter((n) => NAME.test(n)) } catch { /* not created yet */ }
  const files = await Promise.all(names.map(async (n) => {
    const s = await stat(join(folder, n))
    return { name: n, sizeBytes: s.size, modifiedAt: s.mtime.toISOString() }
  }))
  files.sort((a, b) => b.name.localeCompare(a.name))
  return { folder, lastBackupAt: getState('last_backup_at'), files }
}

export async function backupNow(): Promise<BackupInfo> {
  const folder = backupFolder()
  try { await mkdir(folder, { recursive: true }) } catch { throw new AppError(`Cannot use the backup folder ${folder}. Is the drive plugged in?`) }
  let file = join(folder, `${BACKUP_PREFIX}${stamp()}.db`)
  for (let n = 2; await exists(file); n++) file = join(folder, `${BACKUP_PREFIX}${stamp()}-${n}.db`)
  await getDb().backup(file)
  setState('last_backup_at', new Date().toISOString())
  // Remove old copies, always keeping the newest 5.
  const keepDays = Math.max(3, Number(getSetting<number>('backup.keep_days') ?? 60))
  const cutoff = Date.now() - keepDays * 86_400_000
  for (const f of (await backupInfo()).files.slice(5)) if (Date.parse(f.modifiedAt) < cutoff) await rm(join(folder, f.name), { force: true })
  return backupInfo()
}

/** Backs up if the last backup is older than 20 hours. Called at start-up and every hour. */
export async function backupIfDue(): Promise<void> {
  const last = getState('last_backup_at')
  if (last && Date.now() - Date.parse(last) < 20 * 3_600_000) return
  await backupNow()
}

/** Replaces the database with a backup (after backing up the current one). The app must restart afterwards. */
export async function restoreBackup(name: string): Promise<void> {
  assert(NAME.test(name), 'Choose a backup from the list')
  const file = join(backupFolder(), basename(name))
  try {
    const test = new Database(file, { readonly: true, fileMustExist: true })
    const ok = test.pragma('quick_check', { simple: true }) === 'ok'
    const hasItems = !!test.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'items'").get()
    test.close()
    if (!ok || !hasItems) throw new Error('bad')
  } catch {
    throw new AppError('That backup file is damaged or is not a Canteen Manager backup.')
  }
  await backupNow()
  closeDatabase()
  for (const ext of ['-wal', '-shm']) await rm(dbPath + ext, { force: true })
  await copyFile(file, dbPath)
}
