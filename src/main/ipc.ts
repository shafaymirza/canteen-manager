import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { rm } from 'node:fs/promises'
import type { ApiArgs, ApiMethod, ApiResponse, ApiResult } from '@shared/api'
import type { Permission } from '@shared/permissions'
import { backupFolder, backupInfo, backupNow, restoreBackup } from './backup'
import { closeDatabase, getDb } from './db/database'
import { IS_DEMO } from './mode'
import { printHtml, savePdf, saveText, type Paper } from './print/printing'
import { receiptHtml, reportCsv, reportHtml, testReceiptHtml } from './print/templates'
import {
  changeOwnPassword, getAllSettings, getPublicSettings, listAudit, listRoles, listUsers, login, logout, needsSetup, resetPassword,
  saveRole, saveUser, setupOwner, updateSettings
} from './services/admin'
import { bulkPrice, getItem, listCategories, listItems, listUnits, saveCategory, saveItem, saveUnit } from './services/catalog'
import { accountOptions, accountStatement, listAccounts, listTransfers, saveAccount, saveTransfer, voidTransfer } from './services/accounts'
import { AppError, currentUser, DuplicateError, requirePermission, requireUser } from './services/core'
import { getPurchase, getSale, lastPurchaseCost, listPurchases, listSales, savePurchase, saveSale, voidPurchase, voidSale } from './services/documents'
import {
  customerStatement, listCustomers, listExpenses, listPayments, listSuppliers, saveCustomer, saveExpense, savePayment, saveSupplier,
  supplierStatement, voidExpense, voidPayment
} from './services/parties'
import { dashboard, runReport } from './services/reports'
import { starterMenu } from './services/starter'
import { listAdjustments, saveAdjustment, stockCount, stockLevels, stockMovements, voidAdjustment } from './services/stock'
import { REPORTS } from '@shared/api'

/**
 * access: 'public' = no sign-in needed (setup and sign-in only); 'user' = anyone signed in;
 * a Permission = the signed-in user's role must have it. `actor` is the signed-in user's id.
 */
type Access = 'public' | 'user' | Permission | Permission[]
type Handler<K extends ApiMethod> = { access: Access; run: (args: ApiArgs<K>, actor: number, win: BrowserWindow | null) => ApiResult<K> | Promise<ApiResult<K>> }

const fileName = (title: string, ext: string, a: { from: string; to: string }) => `${title} ${a.from}${a.to !== a.from ? ` to ${a.to}` : ''}.${ext}`.replace(/[\\/:*?"<>|]/g, '-')
const reportTitle = (id: string) => REPORTS.find((r) => r.id === id)?.label ?? 'Report'

async function printBill(html: string): Promise<void> {
  const s = getPublicSettings()
  await printHtml(html, { silent: !s['receipt.ask_printer'], printer: String(s['receipt.printer'] ?? ''), paper: String(s['receipt.paper']) as Paper })
}

const handlers: { [K in ApiMethod]: Handler<K> } = {
  'app.status': { access: 'public', run: () => ({ needsSetup: needsSetup(), user: currentUser(), version: app.getVersion(), demo: IS_DEMO }) },
  'demo.reset': {
    access: 'user',
    run: async () => {
      if (!IS_DEMO) throw new AppError('Only available in the demo')
      const file = getDb().name
      closeDatabase()
      for (const ext of ['', '-wal', '-shm']) await rm(file + ext, { force: true })
      setTimeout(() => { app.relaunch(); app.exit(0) }, 200)
    }
  },

  'auth.setup': { access: 'public', run: (a) => setupOwner(a) },
  'auth.login': { access: 'public', run: (a) => login(a) },
  'auth.logout': { access: 'public', run: (a) => logout(a ? a.reason : undefined) },
  'auth.changePassword': { access: 'user', run: (a) => changeOwnPassword(a) },

  'settings.public': { access: 'user', run: () => getPublicSettings() },
  'settings.all': { access: 'settings.manage', run: () => getAllSettings() },
  'settings.update': { access: 'settings.manage', run: (a, actor) => updateSettings(actor, a) },

  'users.list': { access: 'users.manage', run: () => listUsers() },
  'users.save': { access: 'users.manage', run: (a, actor) => saveUser(actor, a) },
  'users.resetPassword': { access: 'users.manage', run: (a, actor) => resetPassword(actor, a) },
  'roles.list': { access: ['users.manage', 'roles.manage'], run: () => listRoles() },
  'roles.save': { access: 'roles.manage', run: (a, actor) => saveRole(actor, a) },
  'audit.list': { access: 'audit.view', run: (a) => listAudit(a ?? {}) },

  'units.list': { access: 'user', run: () => listUnits() },
  'units.save': { access: 'items.manage', run: (a, actor) => saveUnit(actor, a) },
  'categories.list': { access: 'user', run: (a) => listCategories(a ? a.kind : undefined) },
  'categories.save': { access: 'items.manage', run: (a, actor) => saveCategory(actor, a) },

  'items.list': { access: 'user', run: (a) => listItems(a ? !!a.includeInactive : false) },
  'items.get': { access: 'user', run: (a) => getItem(a.id) },
  'items.save': { access: 'items.manage', run: (a, actor) => saveItem(actor, a) },
  'items.starter': { access: 'items.manage', run: (a, actor) => starterMenu(actor, a ? a.action : undefined) },
  'items.bulkPrice': { access: 'items.manage', run: (a, actor) => bulkPrice(actor, a) },

  'suppliers.list': { access: ['suppliers.manage', 'purchases.manage', 'payments.manage'], run: (a) => listSuppliers(a ? !!a.includeInactive : false) },
  'suppliers.save': { access: 'suppliers.manage', run: (a, actor) => saveSupplier(actor, a) },
  'suppliers.statement': { access: ['suppliers.manage', 'payments.manage'], run: (a) => supplierStatement(a) },
  'customers.list': { access: 'user', run: (a) => listCustomers(a ? !!a.includeInactive : false) },
  'customers.save': { access: 'customers.manage', run: (a, actor) => saveCustomer(actor, a) },
  'customers.statement': { access: ['customers.manage', 'payments.manage'], run: (a) => customerStatement(a) },

  'purchases.list': { access: 'purchases.manage', run: (a) => listPurchases(a) },
  'purchases.get': { access: 'purchases.manage', run: (a) => getPurchase(a.id) },
  'purchases.save': { access: 'purchases.manage', run: (a, actor) => savePurchase(actor, a) },
  'purchases.void': { access: 'purchases.manage', run: (a, actor) => voidPurchase(actor, a.id, a.reason) },
  'purchases.lastCost': { access: 'purchases.manage', run: (a) => lastPurchaseCost(a.itemId) },

  'sales.list': { access: 'sales.view', run: (a) => listSales(a) },
  'sales.get': { access: ['sales.view', 'pos.sell'], run: (a) => getSale(a.id) },
  'sales.save': {
    access: 'pos.sell',
    run: (a, actor) => {
      if (a.id) requirePermission('sales.edit')
      return saveSale(actor, a)
    }
  },
  'sales.void': { access: 'sales.edit', run: (a, actor) => voidSale(actor, a.id, a.reason) },
  'sales.print': { access: ['pos.sell', 'sales.view'], run: (a) => printBill(receiptHtml(getSale(a.id), getPublicSettings())) },
  'printers.list': {
    access: 'settings.manage',
    run: async (_a, _u, win) => (await win?.webContents.getPrintersAsync() ?? []).map((p) => ({ name: p.name, label: p.displayName || p.name }))
  },
  'printers.test': { access: 'settings.manage', run: () => printBill(testReceiptHtml(getPublicSettings())) },

  'accounts.options': { access: 'user', run: () => accountOptions() },
  'accounts.list': { access: 'accounts.manage', run: () => listAccounts() },
  'accounts.save': { access: 'accounts.manage', run: (a, actor) => saveAccount(actor, a) },
  'accounts.statement': { access: 'accounts.manage', run: (a) => accountStatement(a) },
  'transfers.list': { access: 'accounts.manage', run: (a) => listTransfers(a) },
  'transfers.save': { access: 'accounts.manage', run: (a, actor) => saveTransfer(actor, a) },
  'transfers.void': { access: 'accounts.manage', run: (a, actor) => voidTransfer(actor, a.id, a.reason) },

  'stock.levels': { access: ['stock.view', 'stock.adjust', 'purchases.manage'], run: (a) => stockLevels(a ? !!a.includeInactive : false) },
  'stock.movements': { access: ['stock.view', 'stock.adjust'], run: (a) => stockMovements(a) },
  'adjustments.list': { access: 'stock.adjust', run: (a) => listAdjustments(a) },
  'adjustments.save': { access: 'stock.adjust', run: (a, actor) => saveAdjustment(actor, a) },
  'adjustments.void': { access: 'stock.adjust', run: (a, actor) => voidAdjustment(actor, a.id, a.reason) },
  'stock.count': { access: 'stock.adjust', run: (a, actor) => stockCount(actor, a) },

  'expenses.list': { access: 'expenses.manage', run: (a) => listExpenses(a) },
  'expenses.save': { access: 'expenses.manage', run: (a, actor) => saveExpense(actor, a) },
  'expenses.void': { access: 'expenses.manage', run: (a, actor) => voidExpense(actor, a.id, a.reason) },
  'payments.list': { access: 'payments.manage', run: (a) => listPayments(a) },
  'payments.save': { access: 'payments.manage', run: (a, actor) => savePayment(actor, a) },
  'payments.void': { access: 'payments.manage', run: (a, actor) => voidPayment(actor, a.id, a.reason) },

  'dashboard.get': { access: 'dashboard.view', run: () => dashboard() },
  'reports.run': { access: 'reports.view', run: (a) => runReport(a) },
  'reports.exportCsv': { access: 'reports.view', run: (a, _u, win) => saveText(reportCsv(runReport(a)), fileName(reportTitle(a.id), 'csv', a), win) },
  'reports.exportPdf': { access: 'reports.view', run: (a, _u, win) => savePdf(reportHtml(runReport(a), getAllSettings()), fileName(reportTitle(a.id), 'pdf', a), win) },
  'reports.print': { access: 'reports.view', run: (a) => printHtml(reportHtml(runReport(a), getAllSettings()), { paper: 'A4' }) },

  'backup.info': { access: 'settings.manage', run: () => backupInfo() },
  'backup.now': { access: 'settings.manage', run: () => backupNow() },
  'backup.restore': {
    access: 'settings.manage',
    run: async (a) => {
      await restoreBackup(a.name)
      setTimeout(() => { app.relaunch(); app.exit(0) }, 300)
    }
  },
  'backup.openFolder': { access: 'settings.manage', run: async () => { await shell.openPath(backupFolder()) } },
  'backup.chooseFolder': {
    access: 'settings.manage',
    run: async (_a, _u, win) => {
      const opts = { properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? null : r.filePaths[0] ?? null
    }
  }
}

function checkAccess(access: Access): number {
  if (access === 'public') return currentUser()?.id ?? 0
  if (access === 'user') return requireUser().id
  const list = Array.isArray(access) ? access : [access]
  const u = requireUser()
  if (u.mustChangePassword) throw new AppError('Please change your password first')
  if (!list.some((p) => u.permissions.includes(p))) throw new AppError('You do not have permission to do this')
  return u.id
}

export function registerIpc(): void {
  ipcMain.handle('api', async (e, method: string, args: unknown): Promise<ApiResponse<unknown>> => {
    const h = (handlers as Record<string, Handler<ApiMethod>>)[method]
    if (!h) return { ok: false, error: `Unknown request: ${method}` }
    try {
      const actor = checkAccess(h.access)
      const data = await h.run(args as never, actor, BrowserWindow.fromWebContents(e.sender))
      return { ok: true, data: data ?? null }
    } catch (err) {
      if (err instanceof DuplicateError) return { ok: false, error: err.message, code: 'duplicate' }
      if (err instanceof AppError) return { ok: false, error: err.message }
      const msg = err instanceof Error ? err.message : String(err)
      if (/UNIQUE constraint/i.test(msg)) return { ok: false, error: 'That name or number is already used' }
      console.error(`[api] ${method} failed`, err)
      return { ok: false, error: 'Something went wrong. Nothing was saved. Please try again.' }
    }
  })
}
