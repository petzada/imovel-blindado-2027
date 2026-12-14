import { useOutletContext } from "react-router-dom"
import type { Me } from "@/lib/api/types"

export function useAccount() {
  return useOutletContext<Me & { refreshMe: () => void }>()
}
