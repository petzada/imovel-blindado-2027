import { Component, lazy, Suspense, useState, type ReactNode } from "react"
import { Link, useOutletContext, useParams } from "react-router-dom"
import { CheckCircle2, ChevronRight } from "lucide-react"
import catalog from "../../shared/guides.json"
import { Failure, Loading } from "@/components/RequestState"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import type { Me } from "@/lib/api/types"

class ReadingBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <Failure subject="o texto" retry={() => window.location.reload()} />
      : this.props.children
  }
}

const { modules, kit } = catalog
const root = "/app/guia"

// Uma leitura por montagem. Não reutilizar o texto entre sessões ou slugs.
function PaidReading({ slug, inKit, children }: { slug: string; inKit: boolean; children: ReactNode }) {
  const [Reading] = useState(() => lazy(async () => {
    const { loadGuide } = await import("@/content/loadGuide")
    const Content = await loadGuide(slug)
    return { default: ({ children }: { children: ReactNode }) => Content
      ? <><Content />{children}</>
      : <Button asChild><Link to={inKit ? "/app/conta?offer=BUMP_KIT" : "/app/conta?upgrade=GUIDE"}>
          {inKit ? "Ver oferta do Kit Blindagem" : "Conhecer o plano Pro"}
        </Link></Button> }
  }))
  return <ReadingBoundary><Suspense fallback={<Loading />}><Reading>{children}</Reading></Suspense></ReadingBoundary>
}

function readProgress(key: string): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    return Array.isArray(data) ? data.filter(value => typeof value === "string") : []
  } catch { return [] }
}

export default function GuideViewer() {
  const { user, entitlement } = useOutletContext<Me>()
  const { slug } = useParams()
  const inKit = slug === "kit" || kit.some(item => item.slug === slug)
  if (!inKit && entitlement.tier === "FREE") return <>
    <h1 className="text-2xl font-semibold">Guia de locação · 2027</h1>
    <p>Os seis módulos estão disponíveis nos planos Lite e Pro.</p>
    <Button asChild><Link to="/app/conta?upgrade=GUIDE">Conhecer o plano Pro</Link></Button>
    <Button asChild><Link to={root + "/kit"}>Kit Blindagem</Link></Button>
  </>
  return <Reader key={user.id} storageKey={"guide:v1:" + user.id} slug={slug}
    inKit={inKit} locked={inKit && !entitlement.hasBumpKit} />
}

function Reader({ storageKey, slug, inKit, locked }: {
  storageKey: string; slug?: string; inKit: boolean; locked: boolean
}) {
  const [done, setDone] = useState(() => readProgress(storageKey))
  const [temporary, setTemporary] = useState(false)
  const items = inKit ? kit : modules
  const count = items.filter(item => done.includes(item.slug)).length
  const index = items.findIndex(item => item.slug === slug)
  const current = items[index]
  const previous = items[index - 1]
  const next = items[index + 1]
  const summary = inKit ? root + "/kit" : root
  const complete = !!slug && done.includes(slug)

  function toggle() {
    if (!slug) return
    const updated = complete ? done.filter(id => id !== slug) : [...done, slug]
    setDone(updated)
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated))
      setTemporary(false)
    } catch { setTemporary(true) }
  }

  return <div className="mx-auto max-w-prose space-y-5">
    <nav aria-label="Biblioteca" className="grid grid-cols-2 rounded-panel bg-muted p-1">
      {([[root, "Guia 2027"], [root + "/kit", "Kit Blindagem"]] as const).map(([url, label]) =>
        <Link key={url} to={url} aria-current={summary === url ? "page" : undefined}
          className="flex min-h-11 items-center justify-center rounded-control text-sm font-semibold hover:underline aria-[current=page]:bg-card aria-[current=page]:text-accent aria-[current=page]:shadow-panel">{label}</Link>)}
    </nav>
    {locked ? <section className="space-y-4 rounded-panel border bg-card p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Kit por R$ 47,00 com 1 clique</h1>
      <p>Confira os comprovantes do Carnê-Leão, concilie os repasses das plataformas e leve ao advogado uma minuta para locações acima de 90 dias.</p>
      <Button asChild><Link to="/app/conta?offer=BUMP_KIT">Ver oferta do Kit Blindagem</Link></Button>
    </section> : <>
      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          {current ? <Button asChild variant="link" className="px-0"><Link to={summary}>Voltar ao sumário</Link></Button>
            : <span>Progresso neste dispositivo</span>}
          <span role="status">{count} de {items.length} concluídos</span>
        </div>
        <Progress value={count} max={items.length} aria-label="Textos concluídos" />
        {temporary && <p role="alert">O navegador não salvou o progresso. As alterações valem só nesta sessão.</p>}
      </div>
      {current ? <>
        <article className="space-y-4 rounded-panel border bg-card p-4 leading-6 sm:p-6">
          <header className="space-y-1">
            <p className="text-sm font-semibold text-accent">{inKit ? "Kit" : "Módulo"} {index + 1} · {current.minutes} min</p>
            <h1 className="text-2xl font-semibold sm:text-[32px] sm:leading-10">{current.title}</h1>
          </header>
          <PaidReading key={current.slug} slug={current.slug} inKit={inKit}>
            <Button className="w-full" variant={complete ? "secondary" : "default"} aria-pressed={complete} onClick={toggle}>
              <CheckCircle2 aria-hidden />{complete ? "Concluído · Desfazer" : "Marcar como concluído"}
            </Button>
          </PaidReading>
        </article>
        <nav aria-label="Navegar entre textos" className="grid grid-cols-2 gap-3">
          <Button variant="outline" asChild><Link to={previous ? root + "/" + previous.slug : summary}>{previous ? "Anterior" : "Sumário"}</Link></Button>
          <Button variant="outline" asChild><Link to={next ? root + "/" + next.slug : summary}>{next ? "Próximo" : "Sumário"}</Link></Button>
        </nav>
      </> : <>
        <h1 className="text-2xl font-semibold sm:text-[32px]">{inKit ? "Kit Blindagem" : "Guia de locação · 2027"}</h1>
        {slug && slug !== "kit" && <p role="alert">Texto não encontrado. Escolha um item do sumário.</p>}
        <ol className="divide-y overflow-hidden rounded-panel border bg-card shadow-panel">
          {items.map(({ slug, title, minutes }, i) => <li key={slug}>
            <Link className="flex items-center gap-3 p-4 hover:bg-muted focus-visible:-outline-offset-4" to={root + "/" + slug}>
              <span className="fiscal-nums font-semibold text-accent">{String(i + 1).padStart(2, "0")}</span>
              <span className="flex-1 font-semibold">{title}
                <span className="block text-sm font-normal text-muted-foreground">{minutes} min{done.includes(slug) && " · Concluído"}</span>
              </span>
              {done.includes(slug) ? <CheckCircle2 aria-hidden className="text-success" /> : <ChevronRight aria-hidden />}
            </Link>
          </li>)}
        </ol>
      </>}
    </>}
  </div>
}
