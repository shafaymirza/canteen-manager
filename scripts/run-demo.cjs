/**
 * Starts the app in demo mode (separate sample database, no cloud sync):
 *   npm.cmd run demo
 * The real data is never opened. Delete "%APPDATA%\Canteen Manager Demo" to remove the demo entirely.
 */
const { spawn } = require('node:child_process')
const path = require('node:path')

const bin = path.join(__dirname, '..', 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
// 'preview' builds everything first and runs that build. (The dev server would refresh only the screens when
// code changes, leaving the old back end running underneath them.)
const child = spawn(process.execPath, [bin, 'preview'], {
  cwd: path.join(__dirname, '..'),
  stdio: 'inherit',
  env: { ...process.env, CANTEEN_DEMO: '1' }
})
child.on('exit', (code) => process.exit(code ?? 0))
