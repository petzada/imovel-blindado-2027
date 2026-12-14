import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-slider"
import { cn } from "@/lib/utils"

type SliderProps = ComponentProps<typeof Primitive.Root> & { thumbLabels?: string[] }

export function Slider({ className, value, defaultValue, min = 0, thumbLabels, "aria-label": label, "aria-labelledby": labelledBy, ...props }: SliderProps) {
  const values = value ?? defaultValue ?? [min]
  return (
    <Primitive.Root
      className={cn("relative flex min-h-11 w-full touch-none items-center px-[22px] select-none data-[orientation=vertical]:h-48 data-[orientation=vertical]:w-11 data-[orientation=vertical]:flex-col data-[orientation=vertical]:px-0 data-[orientation=vertical]:py-[22px]", className)}
      min={min}
      value={value}
      defaultValue={defaultValue}
      {...props}
    >
      <Primitive.Track className="relative grow rounded-full bg-border data-[orientation=horizontal]:h-2 data-[orientation=vertical]:w-2">
        <Primitive.Range className="absolute rounded-full bg-accent data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full" />
      </Primitive.Track>
      {values.map((_, index) => (
        <Primitive.Thumb
          key={index}
          aria-label={thumbLabels?.[index] ?? label}
          aria-labelledby={thumbLabels?.[index] ? undefined : labelledBy}
          className="grid size-11 place-items-center rounded-full after:size-5 after:rounded-full after:border-2 after:border-accent after:bg-card"
        />
      ))}
    </Primitive.Root>
  )
}
