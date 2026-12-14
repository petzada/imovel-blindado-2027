import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export function TableHeader({ className, ...props }: ComponentProps<"thead">) {
  return <thead className={cn("bg-muted text-muted-foreground", className)} {...props} />
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />
}

export function TableFooter({ className, ...props }: ComponentProps<"tfoot">) {
  return <tfoot className={cn("border-t-2 bg-muted font-semibold", className)} {...props} />
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn("border-b hover:bg-muted/60 data-[state=selected]:bg-muted", className)} {...props} />
}

export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return <th scope="col" className={cn("h-11 px-3 py-2 text-left font-semibold", className)} {...props} />
}

export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td className={cn("px-3 py-3 align-middle", className)} {...props} />
}

export function TableCaption({ className, ...props }: ComponentProps<"caption">) {
  return <caption className={cn("pb-3 text-left font-medium text-muted-foreground", className)} {...props} />
}

export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div className="w-full overflow-x-auto" tabIndex={0} role="region"
      aria-label={props["aria-label"] ?? "Tabela com rolagem horizontal"}>
      <table className={cn("fiscal-nums w-full text-sm", className)} {...props} />
    </div>
  )
}
