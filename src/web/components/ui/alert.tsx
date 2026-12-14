import type { ComponentProps } from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

export function AlertTitle({ className, ...props }: ComponentProps<"h3">) {
  return <h3 className={cn("font-semibold", className)} {...props} />
}

export function AlertDescription({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("text-sm leading-relaxed", className)} {...props} />
}

const alertVariants = cva("grid gap-1 rounded-panel border-l-4 border-current p-4", {
  variants: {
    variant: {
      default: "bg-muted text-primary",
      success: "bg-success-soft text-success",
      warning: "bg-warning-soft text-warning",
      destructive: "bg-danger-soft text-danger",
    },
  },
  defaultVariants: { variant: "default" },
})

export function Alert({ className, variant, ...props }: ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return <div role={variant === "destructive" ? "alert" : "status"} className={cn(alertVariants({ variant }), className)} {...props} />
}
