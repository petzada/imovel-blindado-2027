import { useState } from "react"
import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"

export default function CheckoutFront() {
  const [bump, setBump] = useState(false)
  return <Page title="Guia Interativo ImóvelBlindado 2027 + Web App Lite Vitalício" step="Passo 1 de 2 · Confira seu pedido">
    <p>R$ 97 em pagamento único. Inclui 6 módulos do guia, diagnóstico de até 4 imóveis e comparação PF × Holding para 2027.</p>
    <Payment bump={bump}>
      <div className="grid gap-3 rounded-panel border-2 border-pro bg-pro-soft p-4">
        <label className="flex cursor-pointer items-start gap-3 font-bold">
          <input className="mt-1 size-5 shrink-0" type="checkbox" checked={bump} onChange={e => setBump(e.target.checked)} />
          <span>SIM! Quero adicionar o Kit Blindagem Carnê-Leão Airbnb + Cláusulas de Contrato &gt; 90 Dias por apenas + R$ 47 <s className="font-normal">(de R$ 147)</s></span>
        </label>
        <ul className="list-disc space-y-2 pl-5 text-sm">
          <li><strong>Checklist Verde/Amarelo/Vermelho de Deduções no Carnê-Leão (DARF 0190):</strong> saiba exatamente quais comprovantes guardar (IPTU, condomínio, comissão Airbnb, contas) e o que nunca lançar para evitar malha fina.</li>
          <li><strong>Guia Visual do Extrato Airbnb/Booking:</strong> como separar diária, limpeza e comissão em 5 minutos.</li>
          <li><strong>Minuta Comentada de Cláusulas para Média Duração (&gt; 90 dias):</strong> cláusulas de prazo ininterrupto e segregação expressa de IPTU/condomínio (Art. 255 §2º) para levar ao seu advogado.</li>
        </ul>
      </div>
    </Payment>
  </Page>
}
