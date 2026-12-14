import { Suspense, useEffect, useRef, useState } from "react"
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom"
import { BookOpen, Building2, Calculator, CalendarDays, ChartPie, FileUp, House, LogOut, Menu, Scale, UserRound, Users } from "lucide-react"
import { getMe } from "@/lib/api/me"
import { authClient } from "@/lib/auth-client"
import { useResource } from "@/hooks/useResource"
import { Logo } from "./brand/Logo"
import { LegalDisclaimer } from "./brand/LegalDisclaimer"
import { Button } from "./ui/button"
import { Badge } from "./ui/badge"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog"
import { Failure, Loading } from "./RequestState"

export const sections = [
  { path: "holding", label: "PF × Holding", icon: Building2 },
  { path: "90-91", label: "90 × 91 dias", icon: CalendarDays },
  { path: "conjuges", label: "Cônjuges", icon: Users },
  { path: "markup", label: "Preço da diária", icon: Calculator },
  { path: "art-487", label: "Art. 487", icon: Scale },
  { path: "csv", label: "Importar CSV", icon: FileUp },
  { path: "guia", label: "Guia", icon: BookOpen },
  { path: "conta", label: "Minha conta", icon: UserRound },
]
const primary = [
  { path: "", label: "Painel", icon: ChartPie },
  { path: "imoveis", label: "Imóveis", icon: House },
]

function links(items: typeof sections, close?: () => void) {
  return items.map(({ path, icon: Icon, label }) =>
    <NavLink key={path} end={path !== "guia"} to={path ? "/app/" + path : "/app"} onClick={close}
      className="flex min-h-11 items-center justify-center gap-2 rounded-control px-2 text-sm font-medium hover:bg-muted aria-[current=page]:bg-primary aria-[current=page]:text-white lg:justify-start lg:gap-3 lg:px-4">
      <Icon size={19} aria-hidden />{label}
    </NavLink>)
}

export function AppLayout() {
  const me = useResource(getMe)
  const navigate = useNavigate()
  const [menu, setMenu] = useState(false)
  const [logout, setLogout] = useState<"idle" | "busy" | "error">("idle")
  const main = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useEffect(() => {
    main.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [pathname, !!me.data])

  async function signOut() {
    setLogout("busy")
    try {
      const result = await authClient.signOut()
      if (result.error && result.error.status !== 401) throw result.error
      navigate("/login", { replace: true })
    } catch { setLogout("error") }
  }

  if (me.failed) return <Failure subject="sua conta" retry={me.retry} />
  if (!me.data) return <Loading />
  const { entitlement } = me.data
  const needsPlan = entitlement.tier === "FREE" && /^\/app(?:\/imoveis)?\/?$/.test(pathname)
  return <>
    <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-card focus:p-3">Pular para o conteúdo</a>
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-[1200px] items-center gap-2 px-4 py-3 sm:px-6">
        <Logo className="text-base sm:text-xl" />
        <Badge variant={entitlement.isProActive ? "pro" : "secondary"}>
          {{ FREE: "Grátis", LITE: "Lite", PRO: "Pro" }[entitlement.tier]}
        </Badge>
        <Button className="ml-auto px-2" variant="ghost" loading={logout === "busy"} onClick={signOut}>
          <LogOut aria-hidden />Sair
        </Button>
      </div>
      {logout === "error" && <p role="alert" className="text-center text-danger">Falha ao sair. Tente novamente.</p>}
    </header>
    <div className="mx-auto grid max-w-[1200px] gap-8 px-4 pt-6 pb-28 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:py-8">
      <nav aria-label="Principal" className="hidden space-y-1 lg:block">
        {links(primary)}<hr className="my-4" />{links(sections)}
      </nav>
      <div className="min-w-0">
        <main tabIndex={-1} ref={main} id="conteudo" className="space-y-5 outline-none">
          {needsPlan ? <>
            <h1 className="text-2xl font-semibold">Simulação de imóveis · 2027</h1>
            <p>O painel fiscal e o cadastro de imóveis estão disponíveis nos planos Lite e Pro.</p>
            <Button asChild><Link to="/app/conta">Ver minha conta</Link></Button>
          </> : <Suspense fallback={<Loading />}><Outlet context={{ ...me.data, refreshMe: me.retry }} /></Suspense>}
        </main>
        <footer className="mt-10 border-t pt-5"><LegalDisclaimer variant="compact" /></footer>
      </div>
    </div>
    <nav aria-label="Principal" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 border-t bg-card p-2 pb-[max(.5rem,env(safe-area-inset-bottom))] lg:hidden">
      {links(primary)}
      <Dialog open={menu} onOpenChange={setMenu}>
        <DialogTrigger asChild><Button variant="ghost"><Menu aria-hidden />Menu</Button></DialogTrigger>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Menu</DialogTitle>
          <nav aria-label="Outras páginas">{links(sections, () => setMenu(false))}</nav>
        </DialogContent>
      </Dialog>
    </nav>
  </>
}
