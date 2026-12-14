import { api, ApiError } from "./client"
import type { LedgerSummary } from "./types"

export async function getLedger(signal: AbortSignal) {
  const year = new Date().getFullYear()
  try {
    return await api<LedgerSummary>("/api/ledger/summary?year=" + year, { signal, cache: "no-store" })
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}
