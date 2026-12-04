/** Runs the built self-test with Electron's Node (better-sqlite3 is compiled for Electron). */
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const electron = require('electron')
const r = spawnSync(electron, [path.join(__dirname, '..', 'out', 'selftest', 'selftest.cjs')], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
process.exit(r.status ?? 1)
