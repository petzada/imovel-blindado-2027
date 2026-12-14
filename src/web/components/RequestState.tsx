import { Button } from "./ui/button"
import { Skeleton } from "./ui/skeleton"

export function Loading() {
  return <div role="status" aria-busy="true" className="space-y-4 p-4">
    <span className="sr-only">Carregando…</span>
    <Skeleton className="h-8 w-1/2" /><Skeleton className="h-48" />
  </div>
}

export function Failure({ retry, subject }: { retry: () => void; subject: string }) {
  return <div role="alert" className="rounded-panel bg-danger-soft p-4 text-danger">
    <p>Não foi possível carregar {subject}.</p>
    <Button variant="link" onClick={retry}>Tentar novamente</Button>
  </div>
}
