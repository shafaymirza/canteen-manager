import { BrowserWindow, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { AppError } from '../services/core'

/** Loads HTML into a hidden window, runs `fn` on it, and closes it. */
async function withPage<T>(html: string, fn: (w: BrowserWindow) => Promise<T>): Promise<T> {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  try {
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    return await fn(w)
  } finally {
    w.destroy()
  }
}

/** Paper for a thermal roll (in microns): as wide as the roll and as long as the bill, so no paper is wasted. */
async function rollSize(w: BrowserWindow, mm: number): Promise<{ width: number; height: number }> {
  const px = await w.webContents.executeJavaScript('document.body.scrollHeight') as number
  return { width: mm * 1000, height: Math.max(50_000, Math.ceil(px * 264.6) + 8_000) }
}

export type Paper = 'A4' | 'A5' | '80mm' | '58mm'
const isRoll = (p: Paper): p is '80mm' | '58mm' => p === '80mm' || p === '58mm'

export function printHtml(html: string, opts: { silent?: boolean; printer?: string; paper: Paper }): Promise<void> {
  return withPage(html, async (w) => {
    const paper = opts.paper
    const pageSize = isRoll(paper) ? await rollSize(w, parseInt(paper)) : paper
    const printers = await w.webContents.getPrintersAsync()
    if (!printers.length) throw new AppError('No printer is set up on this computer. Add your printer in Windows Settings first.')
    if (opts.silent && opts.printer && !printers.some((p) => p.name === opts.printer)) {
      throw new AppError(`The printer "${opts.printer}" was not found. Choose your printer in Settings.`)
    }
    await new Promise<void>((resolve, reject) => {
      w.webContents.print(
        { silent: !!opts.silent, printBackground: true, deviceName: opts.printer && printers.some((p) => p.name === opts.printer) ? opts.printer : undefined, pageSize, margins: { marginType: isRoll(paper) ? 'none' : 'default' } },
        (ok, reason) => {
          // Cancelling the print dialog is not an error.
          if (ok || /cancel/i.test(reason)) resolve()
          else reject(new AppError(`Could not print: ${reason || 'check that the printer is on and has paper'}`))
        }
      )
    })
  })
}

/** The bill exactly as it goes to the thermal printer, as a PDF (used by the self-test tour). */
export function rollPdf(html: string, mm: number): Promise<Buffer> {
  return withPage(html, async (w) => {
    const s = await rollSize(w, mm)
    return w.webContents.printToPDF({ pageSize: { width: s.width / 25_400, height: s.height / 25_400 }, margins: { top: 0, bottom: 0, left: 0, right: 0 }, printBackground: true })
  })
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
