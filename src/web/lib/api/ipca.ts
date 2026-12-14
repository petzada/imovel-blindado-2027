import { api } from "./client"
import type { Ipca } from "./types"

export const getIpca = (signal: AbortSignal) => api<Ipca>("/api/public/ipca-latest", { signal })
