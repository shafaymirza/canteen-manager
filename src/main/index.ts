import { app, BrowserWindow, dialog, shell } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { backupIfDue, initBackups } from './backup'
import { closeDatabase, openDatabase } from './db/database'
import { DEMO_VERSION, seedDemo } from './demo'
import { registerIpc } from './ipc'
import { IS_DEMO } from './mode'
import { logout, seedDefaults } from './services/admin'
import { runE2E } from './e2e'

// The screen test runs on the demo, or (first-run test, from source only) on a throwaway database. Never on real data.
const E2E = IS_DEMO || (!app.isPackaged && process.env['CANTEEN_DB']) ? process.env['CANTEEN_E2E'] : undefined

// The demo keeps everything in its own folder, apart from the real data.
if (E2E) {
  app.setPath('userData', join(E2E, 'userdata'))
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion') // keeps drawing when other windows cover it
}
else if (IS_DEMO) app.setPath('userData', join(app.getPath('appData'), 'Canteen Manager Demo'))

// One running copy at a time, so two windows never write to the database at once.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let win: BrowserWindow | null = null

  const createWindow = (): void => {
    win = new BrowserWindow({
      width: 1366,
      height: 820,
      minWidth: 1024,
      minHeight: 640,
      show: false,
      autoHideMenuBar: true,
      title: IS_DEMO ? 'Canteen Manager — DEMO' : 'Canteen Manager',
      webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    })
    win.once('ready-to-show', () => { win?.maximize(); win?.show() })
    win.on('closed', () => {
      win = null
      for (const w of BrowserWindow.getAllWindows()) w.destroy()
      app.quit()
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    const devUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined
    const appUrl = devUrl ?? pathToFileURL(join(__dirname, '../renderer/index.html')).href
    win.webContents.on('will-navigate', (e, url) => {
      if (url.split('#')[0] !== appUrl.split('#')[0] && !(devUrl && url.startsWith(devUrl))) e.preventDefault()
    })
    if (E2E) runE2E(win, E2E, !IS_DEMO)
    void win.loadURL(appUrl)
  }

  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    const dbFile = IS_DEMO
      ? join(app.getPath('userData'), 'data', 'canteen-demo.db')
      : process.env['CANTEEN_DB'] ?? join(app.getPath('userData'), 'data', 'canteen.db')
    const demoMarker = join(dbFile, '..', 'demo-version.txt')
    if (IS_DEMO && existsSync(dbFile)) {
      let made = ''
      try { made = readFileSync(demoMarker, 'utf8').trim() } catch { /* older demo */ }
      if (made !== DEMO_VERSION) for (const ext of ['', '-wal', '-shm']) rmSync(dbFile + ext, { force: true })
    }
    const fresh = !existsSync(dbFile)
    const backups = IS_DEMO ? join(app.getPath('userData'), 'backups') : join(app.getPath('documents'), 'Canteen Manager Backups')
    try {
      openDatabase(dbFile, IS_DEMO ? undefined : backups)
      seedDefaults()
    } catch (e) {
      dialog.showErrorBox('Canteen Manager could not open its data', `${e instanceof Error ? e.message : String(e)}\n\nYour data is safe. Please contact the developer.`)
      app.exit(1)
      return
    }
    if (IS_DEMO && fresh) {
      seedDemo()
      writeFileSync(demoMarker, DEMO_VERSION)
    }
    initBackups({ defaultFolder: backups, dbPath: dbFile })
    registerIpc()
    createWindow()

    if (!IS_DEMO && !E2E) {
      const backup = () => backupIfDue().catch((e) => console.error('[backup] failed', e))
      setTimeout(backup, 15_000)
      setInterval(backup, 3_600_000)
    }
  })

  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    try {
      logout('App closed')
      closeDatabase()
    } catch {
      // already closed (e.g. while restoring a backup)
    }
  })
}
