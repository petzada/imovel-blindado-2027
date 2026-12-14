import { lazy, Suspense } from "react"
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom"
import { AppLayout, sections } from "@/components/AppLayout"
import { Loading } from "@/components/RequestState"

const QuizFlow = lazy(() => import("@/routes/QuizFlow"))
const CheckoutSaas = lazy(() => import("@/routes/CheckoutSaas"))
const CheckoutFront = lazy(() => import("@/routes/CheckoutFront"))
const OtoOffer = lazy(() => import("@/routes/OtoOffer"))
const DownsellOffer = lazy(() => import("@/routes/DownsellOffer"))
const CheckEmail = lazy(() => import("@/routes/CheckEmail"))
const Login = lazy(() => import("@/routes/Login"))
const Dashboard = lazy(() => import("@/routes/Dashboard"))
const Portfolio = lazy(() => import("@/routes/Portfolio"))
const GuideViewer = lazy(() => import("@/routes/GuideViewer"))
const ComingSoon = lazy(() => import("@/components/ComingSoon"))
const simulators = new Map([
  ["art-487", lazy(() => import("@/routes/Art487Tool"))],
  ["csv", lazy(() => import("@/routes/CsvImporter"))],
  ["conta", lazy(() => import("@/routes/AccountBilling"))],
  ["holding", lazy(() => import("@/routes/HoldingCompare"))],
  ["90-91", lazy(() => import("@/routes/Stay91Simulator"))],
  ["conjuges", lazy(() => import("@/routes/SpouseOptimizer"))],
  ["markup", lazy(() => import("@/routes/MarkupCalculator"))],
])

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/quiz" element={<QuizFlow />} />
          <Route path="/saas/checkout" element={<CheckoutSaas />} />
          <Route path="/checkout" element={<CheckoutFront />} />
          <Route path="/oferta-pro" element={<OtoOffer />} />
          <Route path="/oferta-especial" element={<DownsellOffer />} />
          <Route path="/verifique-email" element={<CheckEmail />} />
          <Route path="/login" element={<Login />} />
          <Route path="/app" element={<AppLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="imoveis" element={<Portfolio />} />
            <Route path="guia/:slug?" element={<GuideViewer />} />
            {sections.filter(section => section.path !== "guia").map(({ path, label }) => {
              const Simulator = simulators.get(path)
              return <Route key={path} path={path} element={Simulator ? <Simulator /> : <ComingSoon title={label} />} />
            })}
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

export default App
