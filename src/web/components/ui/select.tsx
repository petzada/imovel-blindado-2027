import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-select"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

export function SelectLabel({ className, ...props }: ComponentProps<typeof Primitive.Label>) {
  return <Primitive.Label className={cn("px-3 py-2 text-sm font-semibold text-muted-foreground", className)} {...props} />
}

export function SelectSeparator({ className, ...props }: ComponentProps<typeof Primitive.Separator>) {
  return <Primitive.Separator className={cn("my-1 h-px bg-border", className)} {...props} />
}

export const Select = Primitive.Root
export const SelectGroup = Primitive.Group
export const SelectValue = Primitive.Value

export function SelectTrigger({ className, children, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return (
    <Primitive.Trigger
      className={cn("flex min-h-11 w-full items-center justify-between gap-2 rounded-control border border-input bg-card px-3 py-2 text-left hover:border-primary aria-invalid:border-danger data-[placeholder]:text-muted-foreground", className)}
      {...props}
    >
      {children}
      <Primitive.Icon asChild><ChevronDown aria-hidden className="size-5 shrink-0" /></Primitive.Icon>
    </Primitive.Trigger>
  )
}

export function SelectContent({ className, children, position = "popper", ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        position={position}
        sideOffset={6}
        collisionPadding={12}
        className={cn("z-[60] max-h-[min(20rem,var(--radix-select-content-available-height))] max-w-[calc(100vw-1.5rem)] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-control border bg-card shadow-overlay", className)}
        {...props}
      >
        <Primitive.Viewport className="p-1">{children}</Primitive.Viewport>
      </Primitive.Content>
    </Primitive.Portal>
  )
}

export function SelectItem({ children, className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      className={cn("relative flex min-h-11 items-center rounded-control py-2 pr-10 pl-3 outline-offset-[-3px] data-[highlighted]:bg-muted data-[state=checked]:font-semibold", className)}
      {...props}
    >
      <Primitive.ItemText>{children}</Primitive.ItemText>
      <Primitive.ItemIndicator className="absolute right-3 text-accent"><Check size={18} aria-hidden /></Primitive.ItemIndicator>
    </Primitive.Item>
  )
}
