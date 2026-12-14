import type { ComponentProps } from "react"
import { Slot } from "@radix-ui/react-slot"
import { LoaderCircle } from "lucide-react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

export const buttonVariants = cva(
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control text-center text-sm font-semibold transition-colors [&_svg]:size-5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "bg-muted text-foreground hover:bg-border",
        outline: "border border-input bg-card text-primary hover:bg-muted",
        ghost: "text-primary hover:bg-muted",
        link: "text-accent underline underline-offset-4 hover:text-primary",
        destructive: "bg-danger text-white hover:brightness-90",
        pro: "bg-pro text-pro-foreground hover:brightness-90",
      },
      size: {
        default: "px-4 py-2",
        sm: "px-3 py-2",
        lg: "min-h-12 px-6 py-3 text-base",
        icon: "size-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
)

export type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & (
  | { asChild?: false; loading?: boolean }
  | { asChild: true; loading?: never; disabled?: never }
)

export function Button({ className, variant, size, asChild, loading, disabled, type, children, ...props }: ButtonProps) {
  const styles = cn(buttonVariants({ variant, size }), className)
  if (asChild) return <Slot className={styles} {...props}>{children}</Slot>
  return (
    <button
      type={type ?? "button"}
      className={styles}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <LoaderCircle aria-hidden className="motion-safe:animate-spin" />}
      {children}
    </button>
  )
}
