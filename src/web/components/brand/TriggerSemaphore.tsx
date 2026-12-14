import { CircleCheck, OctagonAlert, TriangleAlert } from "lucide-react"
import { cn } from "@/lib/utils"

const indicators = {
  GREEN: { icon: CircleCheck, text: "Baixo risco", style: "bg-success-soft text-success" },
  YELLOW: { icon: TriangleAlert, text: "Atenção", style: "bg-warning-soft text-warning" },
  RED: { icon: OctagonAlert, text: "Gatilho atingido", style: "bg-danger-soft text-danger" },
}

export type TriggerSemaphoreProps = {
  status: keyof typeof indicators
  label: string
  description?: string
  className?: string
}

export function TriggerSemaphore({ status, label, description, className }: TriggerSemaphoreProps) {
  const { icon: Icon, text, style } = indicators[status]
  return (
    <div role="status" aria-atomic="true" className={cn("flex items-start gap-3 rounded-panel p-4", style, className)}>
      <Icon aria-hidden className="size-6 shrink-0" />
      <div className="min-w-0">
        <p className="font-semibold">{text}{label && label !== text && ` — ${label}`}</p>
        {description && <p className="fiscal-nums mt-1 text-sm leading-relaxed">{description}</p>}
      </div>
    </div>
  )
}
