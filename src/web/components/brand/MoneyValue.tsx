import type { ComponentProps } from "react"
import { cn, formatBRL } from "@/lib/utils"

const tones = {
  default: "text-foreground",
  muted: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
}

export type MoneyValueProps = Omit<ComponentProps<"span">, "children"> & {
  value: number
  tone?: keyof typeof tones
}

export function MoneyValue({ value, tone = "default", className, ...props }: MoneyValueProps) {
  return (
    <span className={cn("fiscal-nums whitespace-nowrap", tones[tone], className)} {...props}>
      {formatBRL(value)}
    </span>
  )
}
