/**
 * Renders build/icon.svg to build/icon.png (512) and build/icon.ico (16–256, PNG-compressed).
 *   npx electron scripts/make-icon.cjs
 */
const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const dir = path.join(__dirname, '..', 'build')
const source = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8')
// --practice: the yellow icon of the practice mode (practice.ico only).
const practice = process.argv.includes('--practice')
const svg = practice ? source.replace('#f97316', '#fde047').replace('#c2410c', '#facc15').replace('stroke="#fff"', 'stroke="#1c1917"') : source
const SIZES = [16, 24, 32, 48, 64, 128, 256]

async function render(size) {
  const w = new BrowserWindow({ width: size, height: size, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } })
  const html = `<html><body style="margin:0;background:transparent">${svg.replace(/width="1024" height="1024"/, `width="${size}" height="${size}"`)}</body></html>`
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 150))
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  w.destroy()
  return img.resize({ width: size, height: size, quality: 'best' }).toPNG()
}

app.whenReady().then(async () => {
  const big = await render(512)
  if (!practice) fs.writeFileSync(path.join(dir, 'icon.png'), big)
  const img = nativeImage.createFromBuffer(big)
  const pngs = SIZES.map((s) => img.resize({ width: s, height: s, quality: 'best' }).toPNG())
  const header = Buffer.alloc(6 + 16 * pngs.length)
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4)
  let offset = header.length
  pngs.forEach((p, i) => {
    const s = SIZES[i], e = 6 + 16 * i
    header.writeUInt8(s >= 256 ? 0 : s, e); header.writeUInt8(s >= 256 ? 0 : s, e + 1)
    header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6)
    header.writeUInt32LE(p.length, e + 8); header.writeUInt32LE(offset, e + 12)
    offset += p.length
  })
  fs.writeFileSync(path.join(dir, practice ? 'practice.ico' : 'icon.ico'), Buffer.concat([header, ...pngs]))
  console.log(practice ? 'practice.ico written' : 'icon.png and icon.ico written')
  app.quit()
})
