import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export function Logo({ className, ...props }: Omit<ComponentProps<"span">, "children">) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-xl tracking-tight text-primary", className)} {...props}>
      <svg aria-hidden="true" viewBox="0 0 32 36" className="h-8 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round">
        <path d="M16 2 29 7v10c0 8-6 13-13 17C9 30 3 25 3 17V7Z" />
        <path d="m8 16 8-7 8 7M11 14v8h10v-8M16 22v-5" />
      </svg>
      <span>Imóvel<strong className="font-bold">Blindado</strong></span>
    </span>
  )
}
