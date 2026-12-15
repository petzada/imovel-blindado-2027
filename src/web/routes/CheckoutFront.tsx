import { Kit } from "@/components/checkout/Kit"
import { useState } from "react"
import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"

export default function CheckoutFront() {
  const [bump, setBump] = useState(false)
  return <Page title="Guia Interativo ImóvelBlindado 2027 + Web App Lite Vitalício" step="Passo 1 de 2 · Confira seu pedido">
    <p>R$ 97,00 em pagamento único. Inclui 6 módulos do guia, diagnóstico de até 4 imóveis e comparação PF × Holding para 2027.</p>
    <Payment bump={bump}>
      <Kit checked={bump} onChange={setBump} />
    </Payment>
  </Page>
}
