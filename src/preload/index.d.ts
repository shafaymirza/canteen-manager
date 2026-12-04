import type { ApiResponse } from '../shared/api'

declare global {
  interface Window {
    bridge: { call: (method: string, args?: unknown) => Promise<ApiResponse<unknown>> }
  }
}

export {}
