import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-checkbox"
import { Check, Minus } from "lucide-react"
import { cn } from "@/lib/utils"

export function Checkbox({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return (
    <Primitive.Root className={cn("group grid size-11 shrink-0 place-items-center rounded-control", className)} {...props}>
      <span className="grid size-5 place-items-center rounded border border-input text-white group-hover:border-primary group-aria-invalid:border-danger group-data-[state=checked]:bg-primary group-data-[state=indeterminate]:bg-primary">
        <Primitive.Indicator>
          <Minus aria-hidden size={16} className="hidden group-data-[state=indeterminate]:block" />
          <Check aria-hidden size={16} className="group-data-[state=indeterminate]:hidden" />
        </Primitive.Indicator>
      </span>
    </Primitive.Root>
  )
}
