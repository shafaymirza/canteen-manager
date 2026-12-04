import { resolve } from 'node:path'
import { builtinModules } from 'node:module'
import { defineConfig } from 'vite'

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, '../src/shared') } },
  build: {
    ssr: true,
    outDir: resolve(import.meta.dirname, '../out/selftest'),
    emptyOutDir: true,
    rollupOptions: {
      input: { selftest: resolve(import.meta.dirname, 'selftest.ts') },
      external: ['better-sqlite3', 'electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: { format: 'cjs', entryFileNames: '[name].cjs' }
    }
  }
})
