import { api } from "./client"
import type { Me } from "./types"

export const getMe = (signal: AbortSignal) => api<Me>("/api/me", { signal })
