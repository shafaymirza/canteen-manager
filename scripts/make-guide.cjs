/** Prints docs/client-guide.html to a PDF:  npx electron scripts/make-guide.cjs "<output.pdf>" */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false })
  await w.loadFile(path.join(__dirname, '..', 'docs', 'client-guide.html'))
  fs.writeFileSync(process.argv[2], await w.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }))
  app.quit()
})
