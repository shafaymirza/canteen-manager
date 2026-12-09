import type { ReportResult, Sale } from '@shared/api'
import { DEVELOPER_CREDIT } from '@shared/brand'
import { csvCell, formatCell, formatDateTime, formatQty, formatRs, rupees } from '@shared/format'
import type { SettingsMap } from '@shared/settings'

const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const page = (title: string, css: string, body: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`

// ---------------------------------------------------------------- receipt

export function receiptHtml(sale: Sale, s: SettingsMap): string {
  const paper = String(s['receipt.paper'] ?? '80mm')
  const width = paper === '58mm' ? '48mm' : paper === '80mm' ? '72mm' : '120mm'
  const small = paper === '58mm'
  const css = `
    @page { margin: ${paper === 'A4' || paper === 'A5' ? '12mm' : '2mm'}; }
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; font-size: ${small ? 10 : 12}px; color: #000; margin: 0; }
    .r { width: ${width}; margin: 0 auto; }
    .c { text-align: center; } .b { font-weight: 700; }
    h1 { font-size: ${small ? 14 : 17}px; margin: 0 0 2px; text-align: center; }
    .muted { font-size: ${small ? 9 : 11}px; }
    hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; }
    td { padding: 1px 0; vertical-align: top; }
    td.n { text-align: right; white-space: nowrap; padding-left: 4px; }
    .tot td { font-size: ${small ? 12 : 14}px; font-weight: 700; padding-top: 3px; }
    .void { border: 2px solid #000; text-align: center; font-weight: 700; padding: 3px; margin: 4px 0; }`
  const due = sale.total - sale.paid
  const lines = sale.lines.map((l) => `
    <tr><td colspan="2">${esc(l.name)}</td></tr>
    <tr><td class="muted">&nbsp;&nbsp;${formatQty(l.qty)} × ${rupees(l.price)}</td><td class="n">${rupees(l.amount)}</td></tr>`).join('')
  const row = (label: string, v: string, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="n">${v}</td></tr>`
  const body = `<div class="r">
    <h1>${esc(s['business.name'])}</h1>
    ${s['business.address'] ? `<div class="c muted">${esc(s['business.address'])}</div>` : ''}
    ${s['business.phone'] ? `<div class="c muted">Ph: ${esc(s['business.phone'])}</div>` : ''}
    ${s['receipt.header'] ? `<div class="c muted">${esc(s['receipt.header'])}</div>` : ''}
    <hr>
    <table><tr><td>Bill # <span class="b">${sale.no}</span></td><td class="n">${esc(formatDateTime(sale.at))}</td></tr>
    ${sale.customerName ? `<tr><td colspan="2">Customer: ${esc(sale.customerName)}</td></tr>` : ''}
    ${sale.createdBy ? `<tr><td colspan="2" class="muted">Cashier: ${esc(sale.createdBy)}</td></tr>` : ''}</table>
    ${sale.voidedAt ? `<div class="void">VOID — ${esc(sale.voidReason)}</div>` : ''}
    <hr><table>${lines}</table><hr>
    <table>
      ${sale.subtotal !== sale.total ? row('Subtotal', rupees(sale.subtotal)) : ''}
      ${sale.discount ? row('Discount', `−${rupees(sale.discount)}`) : ''}
      ${sale.tax ? row('Tax', rupees(sale.tax)) : ''}
      ${row('TOTAL', formatRs(sale.total), 'tot')}
      ${sale.payments.map((p) => row(`Paid: ${esc(p.accountName)}`, rupees(p.amount))).join('')}
      ${sale.received > 0 ? row('Cash received', rupees(sale.received)) + row('Change', rupees(sale.change)) : ''}
      ${due > 0 ? row('Added to khata', rupees(due), 'b') : ''}
    </table>
    ${sale.note ? `<hr><div class="muted">${esc(sale.note)}</div>` : ''}
    <hr>
    ${s['receipt.footer'] ? `<div class="c">${esc(s['receipt.footer']).replace(/\n/g, '<br>')}</div>` : ''}
    <div class="c muted" style="margin-top:4px;font-size:8px">${DEVELOPER_CREDIT.split(' | ').map((x) => `<span style="white-space:nowrap">${esc(x)}</span>`).join(' | ')}</div>
  </div>`
  return page(`Bill ${sale.no}`, css, body)
}

/** A made-up bill, to try out the printer. */
export function testReceiptHtml(s: SettingsMap): string {
  const line = (name: string, qty: number, price: number) => ({ itemId: 0, name, unitShort: '', qty: qty * 1000, price, amount: qty * price, cost: 0 })
  return receiptHtml({
    id: 0, no: 0, date: '', at: new Date().toISOString(), customerId: null, customerName: null, subtotal: 32000, discount: 0, tax: 0, total: 32000,
    payments: [{ accountId: 0, accountName: 'Cash', kind: 'cash', amount: 32000 }], paid: 32000, received: 50000, change: 18000, note: 'TEST PRINT — not a real bill', cost: 0,
    voidedAt: null, voidReason: null, createdBy: null, lines: [line('Tea (cup)', 2, 6000), line('Samosa', 4, 5000)]
  }, s)
}

// ---------------------------------------------------------------- report

export function reportHtml(r: ReportResult, s: SettingsMap): string {
  const css = `
    @page { size: A4; margin: 12mm; }
    body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #1c1917; }
    h1 { font-size: 18px; margin: 0; } h2 { font-size: 14px; margin: 2px 0 0; font-weight: 600; }
    .sub { color: #57534e; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; border-bottom: 2px solid #1c1917; padding: 4px 6px; font-size: 10px; text-transform: uppercase; }
    td { border-bottom: 1px solid #e7e5e4; padding: 4px 6px; }
    .n { text-align: right; white-space: nowrap; }
    tfoot td { font-weight: 700; border-top: 2px solid #1c1917; border-bottom: none; }
    .sum { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
    .sum div { border: 1px solid #d6d3d1; border-radius: 6px; padding: 6px 10px; } .sum b { display: block; font-size: 13px; }
    .note { border: 1px solid #a8a29e; border-radius: 6px; padding: 6px 10px; margin-bottom: 8px; }
    .foot { margin-top: 14px; color: #78716c; font-size: 9px; display: flex; justify-content: space-between; }`
  const num = (t: string) => t !== 'text' && t !== 'date'
  const head = r.columns.map((c) => `<th class="${num(c.type) ? 'n' : ''}">${esc(c.label)}</th>`).join('')
  const rows = r.rows.map((row) => `<tr>${r.columns.map((c) => `<td class="${num(c.type) ? 'n' : ''}">${esc(formatCell(row[c.key], c.type))}</td>`).join('')}</tr>`).join('')
  const totals = r.totals ? `<tfoot><tr>${r.columns.map((c) => `<td class="${num(c.type) ? 'n' : ''}">${esc(formatCell(r.totals![c.key], c.type))}</td>`).join('')}</tr></tfoot>` : ''
  const summary = r.summary ? `<div class="sum">${r.summary.map((x) => `<div>${esc(x.label)}<b>${esc(formatCell(x.value, x.type))}</b></div>`).join('')}</div>` : ''
  const notes = (r.notes ?? []).map((n) => `<div class="note"><b>${esc(n.title)}</b>${n.lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>`).join('')
  const body = `<h1>${esc(s['business.name'])}</h1><h2>${esc(r.title)}</h2><div class="sub">${esc(r.subtitle)}</div>${notes}${summary}
    <table><thead><tr>${head}</tr></thead><tbody>${rows || `<tr><td colspan="${r.columns.length}">Nothing in this period.</td></tr>`}</tbody>${totals}</table>
    <div class="foot"><span>Printed ${esc(formatDateTime(new Date().toISOString()))}</span><span>${esc(DEVELOPER_CREDIT)}</span></div>`
  return page(r.title, css, body)
}

export function reportCsv(r: ReportResult): string {
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const lines = [r.columns.map((c) => q(c.label)).join(',')]
  for (const row of r.rows) lines.push(r.columns.map((c) => q(csvCell(row[c.key], c.type))).join(','))
  if (r.totals) lines.push(r.columns.map((c) => q(csvCell(r.totals![c.key] ?? '', c.type))).join(','))
  if (r.summary) for (const x of r.summary) lines.push(`${q(x.label)},${q(csvCell(x.value, x.type))}`)
  return '﻿' + lines.join('\r\n')
}
