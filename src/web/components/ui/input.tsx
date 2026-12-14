import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn("min-h-11 w-full min-w-0 rounded-control border border-input bg-card px-3 py-2 text-base placeholder:text-muted-foreground enabled:hover:border-primary aria-invalid:border-danger aria-invalid:ring-1 aria-invalid:ring-danger", className)} {...props} />
}
