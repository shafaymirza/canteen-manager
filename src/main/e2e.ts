import { app, BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDb } from './db/database'
import { rollPdf } from './print/printing'
import { receiptHtml } from './print/templates'
import { listAccounts } from './services/accounts'
import { getPublicSettings } from './services/admin'
import { getSale } from './services/documents'

/**
 * Screen test (only when CANTEEN_E2E=<folder> is set, never with the owner's real data): uses the app the way a person
 * would, checks what was saved, and writes screenshots and log.txt. `firstRun` starts from an empty database.
 */
export function runE2E(win: BrowserWindow, outDir: string, firstRun: boolean): void {
  mkdirSync(outDir, { recursive: true })
  const log: string[] = []
  let passed = 0
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log.push(`[${e.level}] ${e.message}`) })
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const check = (name: string, ok: unknown, detail?: unknown) => { if (ok) passed++; else log.push(`FAILED: ${name} ${detail === undefined ? '' : JSON.stringify(detail)}`) }
  const alerts = () => js<string>(`[...document.querySelectorAll('[role=alert]')].map(e => e.textContent).join(' | ')`)
  const shot = async (name: string, expectAlert = false) => {
    await wait(700)
    await win.webContents.capturePage() // the first picture of a covered window can be an old one
    await wait(250)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    const err = await alerts()
    if (err && !expectAlert) log.push(`[${name}] alert: ${err}`)
  }
  // Within the top dialog if one is open, else the whole page.
  const ROOT = `([...document.querySelectorAll('[role=dialog]')].pop() ?? document)`
  const click = async (text: string, selector = 'button', root = ROOT): Promise<void> => {
    const ok = await js<boolean>(`(() => { const all = [...${root}.querySelectorAll(${JSON.stringify(selector)})].filter(e => !e.disabled); const t = ${JSON.stringify(text)};
      const b = all.find(e => e.textContent.trim() === t || e.getAttribute('aria-label') === t) ?? all.find(e => e.textContent.trim().startsWith(t)); if (b) b.click(); return !!b })()`)
    if (!ok) log.push(`FAILED: cannot find "${text}" to click`)
    await wait(450)
  }
  const nav = (label: string) => click(label, 'aside button', 'document')
  const close = () => click('Close')
  /** Types into (or selects in) the box under the label starting with `label`. */
  const fill = async (label: string, value: string): Promise<void> => {
    const ok = await js<boolean>(`(() => { const l = [...${ROOT}.querySelectorAll('label')].find(x => x.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l?.querySelector('input,select,textarea'); if (!el) return false;
      el.focus(); const v = el.tagName === 'SELECT' ? [...el.options].find(o => o.text.startsWith(${JSON.stringify(value)}))?.value : ${JSON.stringify(value)}; if (v === undefined) return false;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); el.blur(); return true })()`)
    if (!ok) log.push(`FAILED: cannot fill "${label}" with "${value}"`)
    await wait(250)
  }
  const val = (label: string) => js<string | null>(`[...${ROOT}.querySelectorAll('label')].find(x => x.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('input,select')?.value ?? null`)
  const hasText = (t: string) => js<boolean>(`document.body.innerText.includes(${JSON.stringify(t)})`)
  const tile = (name: string) => click(name, 'main section:first-child button', 'document')
  const bal = (name: string) => listAccounts().find((a) => a.name === name)?.balance ?? NaN
  const lastSale = () => getSale((getDb().prepare('SELECT MAX(id) AS id FROM sales').get() as { id: number }).id)
  const count = (table: string) => (getDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

  const everyPage = async () => {
    const pages = await js<string[]>(`[...document.querySelectorAll('aside button')].map(b => b.textContent.trim()).filter(t => t !== 'Sign out')`)
    check('no two menu entries have the same name', new Set(pages).size === pages.length, pages)
    let i = 1
    for (const p of pages) {
      await nav(p)
      await shot(`${String(i).padStart(2, '0')}-${p.replace(/[^a-z]+/gi, '-').toLowerCase()}`)
      for (const t of await js<string[]>(`[...document.querySelectorAll('[role=tab]')].slice(1).map(b => b.textContent.trim())`)) {
        await click(t, '[role=tab]')
        await shot(`${String(i).padStart(2, '0')}-${t.replace(/[^a-z]+/gi, '-').toLowerCase()}`)
      }
      i++
    }
    await nav('Reports')
    for (const r of await js<string[]>(`[...document.querySelectorAll('main aside button')].map(b => b.textContent.trim())`)) {
      await click(r, 'main aside button', 'document')
      const err = await alerts()
      check(`report "${r}" opens`, !err, err)
    }
  }

  const newOwner = async () => {
    await shot('00-setup')
    await fill('Canteen name', 'First Run Canteen')
    await fill('Your name', 'New Owner')
    await fill('Username', 'boss')
    const labels = await js<string[]>(`[...document.querySelectorAll('label')].map(l => l.textContent.trim())`)
    for (const l of labels.filter((x) => /password/i.test(x))) await fill(l, 'secret123')
    await js(`document.querySelector('form')?.requestSubmit()`)
    await wait(1500)
    check('setup signs in', await hasText('First Run Canteen'), await alerts())
    await everyPage()
    // A brand-new owner: add an item, a bank, opening stock, and sell it.
    await nav('Items & menu'); await shot('40-menu-offer'); await click('Add my menu'); await wait(800); await shot('40-menu-added')
    check('menu added in one click', count('items') === 43, count('items'))
    await click('Add menu item'); await click('We buy it ready'); await fill('Name', 'Cola'); await fill('Measured in', 'Bottle'); await fill('Sale price', '100'); await shot('40-ready-item'); await click('Save item')
    check('ready item saved', count('items') === 44, await alerts())
    // type the buying prices straight into the list
    await click('Buying prices', '[role=tab]')
    const price = async (name: string, rs: string) => {
      await js(`(() => { const i = [...document.querySelectorAll('tr')].find(r => r.textContent.startsWith(${JSON.stringify(name)})).querySelector('input'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(rs)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`)
      await wait(120); await js(`document.activeElement.blur()`); await wait(500)
    }
    for (const [n, p] of [['Burger bun', '30'], ['Frozen zinger fillet', '130'], ['Cheese slice', '25'], ['Mixed vegetables', '100'], ['Mayonnaise', '400'], ['Cooking oil', '600'], ['Burger box', '15']]) await price(n, p)
    await shot('40-buying-prices')
    await click('Menu (what', '[role=tab]'); await wait(300)
    const zinger = await js<string>(`[...document.querySelectorAll('tr')].find(r => r.textContent.includes('Crispy Zinger')).textContent`)
    // 30 + 130 + 25 + 30 g x 100 + 25 g x 400 + 50 ml x 600 + 15 = 243
    check('zinger cost worked out from the typed prices', /Rs 243/.test(zinger) && /Rs 137/.test(zinger), zinger)
    await js(`[...document.querySelectorAll('tr')].find(r => r.textContent.includes('Crispy Zinger')).click()`); await wait(600); await shot('40-recipe')
    // change the oil from 50 to 60 ml
    await js(`(() => { const rows = [...document.querySelectorAll('[role=dialog] select')].filter(s => s.selectedOptions[0]?.text.startsWith('Cooking oil')); const i = rows[0].parentElement.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '60'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await wait(300); check('profit updates while typing', await hasText('Rs 249'))
    await click('Not in the list'); await fill('Name', 'Pickle'); await fill('Pay (Rs)', '500'); await fill('For how many', '5'); await shot('40-new-ingredient'); await click('Save item'); await wait(700)
    await js(`(() => { const i = [...document.querySelectorAll('[role=dialog] input[placeholder="How much"]')].pop(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '10'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await wait(300); check('new ingredient costs 10 g x 100 = Rs 1', await hasText('Rs 250'))
    await click('Save item'); await wait(700)
    // a new dish cooked by the pot
    await click('Add menu item'); await fill('Name', 'Pot soup'); await fill('Sale price', '50'); await fill('This recipe makes', '10'); await click('Add ingredient')
    await js(`(() => { const s = document.querySelector('[role=dialog] select[class*=min-w]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, [...s.options].find(o => o.text.startsWith('Cooking oil')).value); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await wait(300)
    await js(`(() => { const i = document.querySelector('[role=dialog] input[placeholder="How much"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '500'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await wait(300); await shot('40-pot'); check('pot of 10: 500 ml x 600 / 10 = Rs 30 each', await hasText('Rs 20 (40.0%)')); await click('Save item'); await wait(600)
    check('dish saved', count('items') === 46, [count('items'), await alerts()])
    // the batch tab, and a sale with a missing cost
    await click('Kitchen batches', '[role=tab]'); await shot('40-batches')
    await nav('New sale'); await wait(600); await tile('Loaded Fries'); await click('Save, no print'); await wait(600)
    await nav('Dashboard'); await wait(500); check('dashboard warns about profit', await hasText('The profit shown is too high')); await shot('40-dashboard-warning')
    await nav('Reports'); await click('Profit & loss', 'main aside button', 'document'); await wait(400); check('profit report says what is missing', await hasText('Loaded Fries')); await shot('40-profit-warning')

    await nav('Cash & banks'); await click('Add bank'); await fill('Bank name', 'Meezan Bank'); await fill('Opening balance', '5000'); await click('Save')
    check('first bank saved', bal('Meezan Bank') === 500000)
    await nav('Stock'); await click('Opening stock', '[role=tab]'); await click('Add opening stock'); await fill('Item', 'Cola'); await fill('Quantity', '10'); await fill('Cost per unit', '70'); await click('Save')
    await nav('New sale'); await wait(500); await tile('Cola'); await click('Save, no print')
    await wait(500)
    check('first sale saved in cash', count('sales') === 2 && bal('Cash') === 50000)
    await shot('41-first-sale')
    await nav('Dashboard'); await shot('42-first-dashboard')
  }

  const demo = async () => {
    await shot('00-login')
    await click('Sign in')
    await wait(1200)
    await everyPage()

    // ---- add a bank, and the same one again
    await nav('Cash & banks'); await click('Add bank'); await fill('Bank name', 'Test Bank'); await fill('Opening balance', '1000'); await click('Save')
    check('bank added', bal('Test Bank') === 100000)
    await click('Add bank'); await fill('Bank name', ' test  bank'); await click('Save'); await shot('30-duplicate-bank', true)
    check('same bank refused', /already exists/.test(await alerts())); await close()
    await click('Move money'); await fill('From', 'Cash'); await fill('To', 'Test Bank'); await fill('Amount', '500'); await shot('31-move-money'); await click('Save')
    check('cash deposited in the bank', bal('Test Bank') === 150000)

    // ---- part cash, part bank
    await nav('New sale'); await wait(700)
    let cash0 = bal('Cash'), bank0 = bal('Test Bank')
    const n0 = count('sales')
    await tile('Chicken biryani'); await tile('Cola 345ml')
    await click('Cash + Bank'); await fill('Which bank', 'Test Bank'); await fill('In cash', '200')
    check('bank part is worked out', (await val('By bank')) === '150', await val('By bank'))
    await fill('Cash received', '500'); await shot('32-split-sale')
    await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Save, no print')); b.click(); b.click() })()`)
    await wait(800)
    const sp = lastSale()
    check('double click saves one bill', count('sales') === n0 + 1, count('sales') - n0)
    check('split bill saved', sp.total === 35000 && sp.payments.length === 2 && bal('Cash') === cash0 + 20000 && bal('Test Bank') === bank0 + 15000, sp.payments)
    check('change is worked out', sp.change === 30000, sp.change)
    await shot('33-split-saved')
    check('counter is cleared for the next customer', await hasText('Tap an item') || await hasText('saved'))

    // ---- bank only, typing the bank amount, and a split that is too much
    await tile('Cola 345ml'); await click('Bank'); await fill('Which bank', 'Test Bank'); await click('Save, no print'); await wait(600)
    check('bank sale', lastSale().payments[0]?.accountName === 'Test Bank' && bal('Test Bank') === bank0 + 25000)
    await tile('Cola 345ml'); await click('Cash + Bank'); await fill('By bank', '70')
    check('cash part is worked out', (await val('In cash')) === '30', await val('In cash'))
    await fill('By bank', '170'); await click('Save, no print')
    check('too much is refused', /more than/.test(await alerts()), await alerts())
    await fill('By bank', '')
    await click('Save, no print')
    check('split with nothing by bank is refused', /how much/.test(await alerts()), await alerts())
    // ---- khata
    await click('Khata'); await click('Save, no print')
    check('khata needs a customer', /customer/i.test(await alerts()))
    await fill('Customer', 'Admin Office'); await fill('Paid now in cash', '40'); await shot('34-khata'); await click('Save, no print'); await wait(600)
    const kh = lastSale()
    check('khata sale part paid', kh.customerName === 'Admin Office' && kh.paid === 4000 && kh.total === 10000, kh)
    // ---- Enter in an empty search adds nothing
    await js(`(() => { const i = document.querySelector('main input'); i.focus(); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
    await wait(300)
    check('Enter with nothing typed adds nothing', !(await js<boolean>(`!!document.querySelector('[aria-label=More]')`)))

    // ---- edit that split bill, then void it
    cash0 = bal('Cash'); bank0 = bal('Test Bank')
    await nav('Sales history'); await wait(600); await shot('35-sales-history')
    await click(`#${sp.no}`, 'td'); await wait(500); await shot('36-bill'); await click('Edit'); await wait(900)
    check('edit shows the split', (await val('In cash')) === '200' && (await val('By bank')) === '150', [await val('In cash'), await val('By bank')])
    await shot('37-edit-bill')
    await click('Cash'); await click('Save changes'); await wait(800)
    check('edited bill is all cash now', getSale(sp.id).payments.length === 1 && bal('Cash') === cash0 + 15000 && bal('Test Bank') === bank0 - 15000, [getSale(sp.id).payments, await alerts()])
    await click(`#${sp.no}`, 'td'); await wait(500); await click('Void'); await fill('Reason', 'test'); await click('Void'); await wait(600)
    check('voided bill leaves the cash', bal('Cash') === cash0 - 20000)

    // ---- purchase paid half by bank; same bill again
    cash0 = bal('Cash'); bank0 = bal('Test Bank')
    const buy = async () => {
      await nav('Purchases'); await click('New purchase'); await wait(500)
      await fill('Supplier', 'City Wholesale'); await fill('Supplier bill no.', 'TB-1')
      await js(`(() => { const set = (el, v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) };
        const row = document.querySelector('[role=dialog] tbody tr'); const sel = row.querySelector('select'); set(sel, [...sel.options].find(o => o.text.startsWith('Sugar')).value) })()`)
      await wait(500)
      await js(`(() => { const set = (el, v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) };
        const i = document.querySelectorAll('[role=dialog] tbody tr input'); set(i[0], '2'); set(i[1], '150') })()`)
      await wait(300)
    }
    await buy(); await click('Cash + Bank'); await fill('Which bank', 'Test Bank'); await fill('In cash', '100'); await shot('38-purchase'); await click('Save purchase'); await wait(600)
    check('purchase paid part cash, part bank', bal('Cash') === cash0 - 10000 && bal('Test Bank') === bank0 - 20000, [bal('Cash') - cash0, bal('Test Bank') - bank0, await alerts()])
    await buy(); await click('Save purchase'); await wait(500)
    check('same supplier bill refused', /already entered/.test(await alerts()), await alerts()); await close()

    // ---- expense twice: warned once, saved on the second press
    const e0 = count('expenses')
    for (let i = 0; i < 2; i++) {
      await nav('Expenses'); await click('Add expense'); await fill('Category', 'Water'); await fill('Amount', '321'); await fill('Paid to', 'Tanker'); await click('Save'); await wait(400)
    }
    check('same expense warns first', count('expenses') === e0 + 1 && /already recorded/.test(await alerts()), await alerts())
    await click('Save'); await wait(400)
    check('and can still be saved', count('expenses') === e0 + 2)

    // ---- receive from a customer, part cash part bank; then edit it
    cash0 = bal('Cash'); bank0 = bal('Test Bank')
    await nav('Customers (khata)'); await wait(400)
    await js(`[...document.querySelectorAll('tr')].find(r => r.textContent.includes('Admin Office')).querySelector('button').click()`)
    await wait(600); await fill('Amount', '60'); await click('Cash + Bank'); await fill('Which bank', 'Test Bank'); await fill('In cash', '10'); await shot('39-receive'); await click('Save payment'); await wait(500)
    check('customer payment split', bal('Cash') === cash0 + 1000 && bal('Test Bank') === bank0 + 5000, await alerts())
    await nav('Payment history'); await wait(400); await click('Edit'); await wait(600)
    check('payment edit shows the split', (await val('In cash')) === '10', await val('In cash'))
    await click('Cash'); await click('Save payment'); await wait(500)
    check('edited payment is all cash', bal('Cash') === cash0 + 6000 && bal('Test Bank') === bank0, await alerts())

    await nav('Cash & banks'); await wait(400); await click('Statement'); await shot('43-cash-statement'); await close()
    await nav('Reports'); await click('Sales by cash', 'main aside button', 'document'); await shot('44-sales-by-payment')
    await click('Expected vs actual', 'main aside button', 'document'); await shot('48-usage')
    await click('Profit & loss', 'main aside button', 'document'); await shot('49-profit')
    await click('Cash & bank summary', 'main aside button', 'document'); await shot('45-accounts-summary')
    await click('Daily sales', 'main aside button', 'document'); await shot('46-daily-sales')
    await click('Sales by item', 'main aside button', 'document'); await shot('47-sales-by-item')

    // ---- the bill as it goes to the thermal printer
    const s = getPublicSettings()
    writeFileSync(join(outDir, '50-bill-80mm.pdf'), await rollPdf(receiptHtml(sp, s), 80))
    writeFileSync(join(outDir, '51-bill-58mm.pdf'), await rollPdf(receiptHtml(sp, { ...s, 'receipt.paper': '58mm' }), 58))

    // ---- a small laptop screen
    win.unmaximize(); await wait(300); win.setContentSize(1024, 640); await wait(300); await nav('New sale'); await wait(600); await tile('Cola 345ml'); await click('Cash + Bank'); await shot('52-small-screen')
    win.setContentSize(1440, 860)
    // ---- the cashier sees only what they should
    await nav('Sign out'); await wait(800); await fill('Username', 'cashier'); await fill('Password', 'cashier123'); await click('Sign in'); await wait(1200)
    const menu = await js<string[]>(`[...document.querySelectorAll('aside button')].map(b => b.textContent.trim())`)
    check('cashier has no money pages', !menu.some((m) => /banks|Reports|Expenses/.test(m)), menu)
    await nav('New sale'); await wait(600); await tile('Cola 345ml'); await click('Cash + Bank'); await fill('In cash', '50'); await shot('53-cashier'); await click('Save, no print'); await wait(600)
    check('cashier can take part cash, part bank', lastSale().payments.length === 2 && lastSale().createdBy === 'Ali (Cashier)', await alerts())
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      win.unmaximize()
      win.setContentSize(1440, 860)
      await wait(900)
      await (firstRun ? newOwner() : demo())
    } catch (e) {
      log.push(`FAILED: crashed: ${e instanceof Error ? e.stack : String(e)}`)
    } finally {
      writeFileSync(join(outDir, 'log.txt'), `${log.join('\n') || 'no errors'}\n${passed} checks passed\n`)
      app.exit(0)
    }
  })
}
