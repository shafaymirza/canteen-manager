import { app, BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Screenshot tour for testing (only when CANTEEN_E2E=<folder> is set, with the demo data):
 * signs in, opens every page, rings up a sale, saves a PNG of each and a log of any errors, then quits.
 */
export function runE2E(win: BrowserWindow, outDir: string): void {
  mkdirSync(outDir, { recursive: true })
  const log: string[] = []
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log.push(`[${e.level}] ${e.message}`) })
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const shot = async (name: string) => {
    await wait(900)
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    const err = await js<string>(`[...document.querySelectorAll('[role=alert]')].map(e => e.textContent).join(' | ')`)
    if (err) log.push(`[${name}] alert: ${err}`)
  }
  const click = (text: string, selector = 'button') =>
    js<boolean>(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim().startsWith(${JSON.stringify(text)})); if (b) { b.click(); return true } return false })()`)

  win.webContents.once('did-finish-load', async () => {
    try {
      win.setSize(1440, 900)
      await wait(800)
      await shot('00-login')
      await click('Sign in')
      await wait(1200)
      const pages = ['Dashboard', 'New sale', 'Sales history', 'Stock', 'Purchases', 'Wastage & adjustments', 'Stock count', 'Expenses', 'Payments',
        'Customers (khata)', 'Suppliers', 'Reports', 'Items & menu', 'Categories & units', 'Opening stock', 'Users', 'Roles & permissions', 'Settings', 'Backups', 'Audit log', 'My account']
      let i = 1
      for (const p of pages) {
        if (!(await click(p, 'aside button'))) log.push(`nav item not found: ${p}`)
        await shot(`${String(i++).padStart(2, '0')}-${p.replace(/[^a-z]+/gi, '-').toLowerCase()}`)
      }
      // Ring up a sale at the counter.
      await click('New sale', 'aside button')
      await wait(800)
      await js(`[...document.querySelectorAll('main section button')].filter(b => b.textContent.includes('Rs')).slice(0, 3).forEach(b => { b.click(); })`)
      await js(`[...document.querySelectorAll('main section button')].filter(b => b.textContent.includes('Rs'))[0].click()`)
      await shot('30-pos-cart')
      await js(`[...document.querySelectorAll('button')].find(b => /^Save\\s*F9/.test(b.textContent.trim()))?.click()`)
      await shot('31-pos-saved')
      // Open dialogs.
      await click('Items & menu', 'aside button'); await wait(600); await click('Add item'); await shot('32-item-dialog')
      await js(`document.querySelector('[aria-label=Close]')?.click()`)
      await click('Purchases', 'aside button'); await wait(600); await click('New purchase'); await shot('33-purchase-dialog')
      await js(`document.querySelector('[aria-label=Close]')?.click()`)
      await click('Reports', 'aside button'); await wait(600); await click('Profit & loss'); await shot('34-profit-loss')
      await click('Sales by item'); await shot('35-sales-by-item')
      // The receipt of the newest bill, as it prints on an 80 mm roll.
      const { getDb } = await import('./db/database')
      const { getSale } = await import('./services/documents')
      const { getPublicSettings } = await import('./services/admin')
      const { receiptHtml } = await import('./print/templates')
      const last = getDb().prepare('SELECT MAX(id) AS id FROM sales').get() as { id: number }
      const r = new BrowserWindow({ width: 340, height: 700, show: false })
      await r.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHtml(getSale(last.id), getPublicSettings()))}`)
      await wait(400)
      writeFileSync(join(outDir, '36-receipt.png'), (await r.webContents.capturePage()).toPNG())
      r.destroy()
    } catch (e) {
      log.push(`E2E crashed: ${e instanceof Error ? e.stack : String(e)}`)
    } finally {
      writeFileSync(join(outDir, 'log.txt'), log.join('\n') || 'no errors')
      app.exit(0)
    }
  })
}
