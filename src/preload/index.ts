import { contextBridge, ipcRenderer } from 'electron'

// The only thing the screen can reach: one call into the main process,
// where every request is permission-checked. No Node or database access here.
contextBridge.exposeInMainWorld('bridge', {
  call: (method: string, args?: unknown) => ipcRenderer.invoke('api', method, args)
})
