export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly issues: string[] = [],
    readonly detail: Record<string, unknown> = {}) {
    super(code)
  }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.body) headers.set("Content-Type", "application/json")
  const response = await fetch(path, { ...options, headers, credentials: "include" })
  if (!response.ok) {
    if (response.status === 401) window.location.replace("/login")
    const body = await response.json().catch(() => null)
    throw new ApiError(response.status, body?.code ?? "HTTP_ERROR", body?.issues, body ?? {})
  }
  if (response.status === 204) return undefined as T
  return response.json()
}
