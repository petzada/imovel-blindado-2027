import type { ReactNode } from "react"
import { LockKeyhole } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type ProLockProps = {
  locked: boolean
  feature: string
  children: ReactNode
  onUpgrade: () => void
  className?: string
}

export function ProLock({ locked, feature, children, onUpgrade, className }: ProLockProps) {
  if (!locked) return children

  return (
    <div className={cn("relative isolate grid min-w-0 overflow-hidden rounded-panel border bg-card", className)}>
      <div inert aria-hidden="true" className="pointer-events-none col-start-1 row-start-1 min-w-0 opacity-40 blur-sm select-none">
        {children}
      </div>
      <div className="z-10 col-start-1 row-start-1 grid place-items-center p-4">
        <div className="grid max-w-sm justify-items-center gap-3 rounded-panel border bg-card p-5 text-center shadow-panel">
          <LockKeyhole aria-hidden className="size-6 text-pro" />
          <p className="font-semibold wrap-anywhere">{feature}</p>
          <Button variant="pro" onClick={onUpgrade} aria-label={`Conhecer o plano Pro para acessar ${feature}`}>
            Conhecer o plano Pro
          </Button>
        </div>
      </div>
    </div>
  )
}
