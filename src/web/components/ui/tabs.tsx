import type { ComponentProps } from "react"
import * as Primitive from "@radix-ui/react-tabs"
import { cn } from "@/lib/utils"

export function TabsList({ className, ...props }: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List className={cn("flex flex-wrap gap-1 rounded-panel bg-muted p-1 data-[orientation=vertical]:flex-col", className)} {...props} />
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger className={cn("min-h-11 min-w-11 rounded-control px-4 py-2 text-sm font-medium text-muted-foreground hover:text-primary data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-panel data-[state=active]:font-bold", className)} {...props} />
}

export function TabsContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Content className={cn("mt-4 min-w-0", className)} {...props} />
}

export const Tabs = Primitive.Root
