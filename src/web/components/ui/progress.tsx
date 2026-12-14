import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-progress"
import { cn } from "@/lib/utils"

export function Progress({ className, value, max = 100, ...props }: ComponentProps<typeof Primitive.Root>) {
  const limit = Number.isFinite(max) && max > 0 ? max : 100
  const current = value == null || !Number.isFinite(value) ? null : Math.min(limit, Math.max(0, value))
  return (
    <Primitive.Root
      className={cn("h-2 w-full overflow-hidden rounded-full bg-border", className)}
      value={current}
      max={limit}
      {...props}
    >
      <Primitive.Indicator
        className="h-full rounded-full bg-accent transition-[width] motion-safe:data-[state=indeterminate]:animate-pulse"
        style={{ width: current === null ? "100%" : `${(current / limit) * 100}%` }}
      />
    </Primitive.Root>
  )
}
