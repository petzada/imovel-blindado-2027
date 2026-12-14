import { api } from "./client"
import type { Portfolio, PropertyDTO, PropertyInput } from "./types"

const path = "/api/portfolio/properties"
export const getPortfolio = (signal: AbortSignal) => api<Portfolio>(path, { signal })
export const saveProperty = (input: PropertyInput, id?: string) =>
  api<{ property: PropertyDTO }>(id ? path + "/" + encodeURIComponent(id) : path, {
    method: id ? "PATCH" : "POST", body: JSON.stringify(input),
  })
export const deleteProperty = (id: string) =>
  api<void>(path + "/" + encodeURIComponent(id), { method: "DELETE" })
