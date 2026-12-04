import { BrowserWindow, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { AppError } from '../services/core'

/** Loads HTML into a hidden window, runs `fn` on it, and closes it. */
async function withPage<T>(html: string, fn: (w: BrowserWindow) => Promise<T>): Promise<T> {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
  try {
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    return await fn(w)
  } finally {
    w.destroy()
  }
}

export function printHtml(html: string, opts: { silent?: boolean; printer?: string; pageSize?: 'A4' | 'A5' } = {}): Promise<void> {
  return withPage(html, (w) => new Promise<void>((resolve, reject) => {
    w.webContents.print(
      { silent: !!opts.silent, printBackground: true, deviceName: opts.printer || undefined, pageSize: opts.pageSize, margins: { marginType: opts.pageSize ? 'default' : 'none' } },
      (ok, reason) => {
        // Cancelling the print dialog is not an error.
        if (ok || /cancel/i.test(reason)) resolve()
        else reject(new AppError(`Could not print: ${reason}`))
      }
    )
  }))
}

export async function savePdf(html: string, suggestedName: string, parent: BrowserWindow | null): Promise<string | null> {
  const pick = parent
    ? await dialog.showSaveDialog(parent, { defaultPath: suggestedName, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    : await dialog.showSaveDialog({ defaultPath: suggestedName, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (pick.canceled || !pick.filePath) return null
  const pdf = await withPage(html, (w) => w.webContents.printToPDF({ pageSize: 'A4', printBackground: true }))
  await writeFile(pick.filePath, pdf)
  return pick.filePath
}

export async function saveText(content: string, suggestedName: string, parent: BrowserWindow | null): Promise<string | null> {
  const opts = { defaultPath: suggestedName, filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }] }
  const pick = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts)
  if (pick.canceled || !pick.filePath) return null
  await writeFile(pick.filePath, content, 'utf8')
  return pick.filePath
}
