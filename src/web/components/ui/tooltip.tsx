import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-tooltip"
import { cn } from "@/lib/utils"

export const TooltipProvider = Primitive.Provider
export const Tooltip = Primitive.Root
export const TooltipTrigger = Primitive.Trigger

export function TooltipContent({ className, sideOffset = 8, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        collisionPadding={12}
        sideOffset={sideOffset}
        className={cn("z-[70] max-w-[min(18rem,85vw)] rounded-control bg-foreground px-3 py-2 text-sm text-white shadow-overlay", className)}
        {...props}
      />
    </Primitive.Portal>
  )
}
