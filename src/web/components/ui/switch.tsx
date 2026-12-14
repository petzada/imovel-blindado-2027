import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-switch"
import { cn } from "@/lib/utils"

export function Switch({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return (
    <Primitive.Root className={cn("group grid size-11 shrink-0 place-items-center rounded-control", className)} {...props}>
      <span className="flex h-6 w-11 items-center rounded-full bg-muted-foreground p-0.5 group-data-[state=checked]:bg-accent">
        <Primitive.Thumb className="size-5 rounded-full bg-card transition-transform data-[state=checked]:translate-x-5" />
      </span>
    </Primitive.Root>
  )
}
