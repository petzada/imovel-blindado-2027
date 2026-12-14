import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"

export function DialogOverlay({ className, ...props }: ComponentProps<typeof Primitive.Overlay>) {
  return <Primitive.Overlay className={cn("fixed inset-0 z-40 bg-foreground/55", className)} {...props} />
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("grid gap-2 pr-10", className)} {...props} />
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-2 sm:flex-row sm:justify-end", className)} {...props} />
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title className={cn("text-xl font-semibold tracking-tight", className)} {...props} />
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description className={cn("text-sm leading-relaxed text-muted-foreground", className)} {...props} />
}

export const Dialog = Primitive.Root
export const DialogTrigger = Primitive.Trigger
export const DialogClose = Primitive.Close
export const DialogPortal = Primitive.Portal

export function DialogContent({ className, children, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <Primitive.Content
        className={cn("fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-1/2 gap-5 overflow-y-auto rounded-panel border bg-card p-5 shadow-overlay sm:p-6", className)}
        {...props}
      >
        {children}
        <DialogClose aria-label="Fechar" className="absolute top-2 right-2 grid size-11 place-items-center rounded-control hover:bg-muted">
          <X aria-hidden size={20} />
        </DialogClose>
      </Primitive.Content>
    </DialogPortal>
  )
}
