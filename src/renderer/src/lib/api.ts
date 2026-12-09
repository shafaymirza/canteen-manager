import type { ApiArgs, ApiMethod, ApiResponse, ApiResult } from '@shared/api'

/** `code` is 'duplicate' when the same thing seems to be entered already. */
export class ApiError extends Error {
  constructor(message: string, readonly code?: string) { super(message) }
}

/** Typed call into the main process. Throws an Error with a user-friendly message on failure. */
export async function api<M extends ApiMethod>(method: M, args?: ApiArgs<M>): Promise<ApiResult<M>> {
  const res = (await window.bridge.call(method, args)) as ApiResponse<ApiResult<M>>
  if (!res.ok) throw new ApiError(res.error, res.code)
  return res.data
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))
