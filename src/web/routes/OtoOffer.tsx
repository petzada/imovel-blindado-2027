import { Check, CheckCircle2 } from "lucide-react"
import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"

const PRO_UNLOCKS = [
  {
    title: "Imóveis ilimitados + Curva 2027 → 2033",
    desc: "veja o ano exato em que a Holding passa a valer a pena — ou deixa de valer.",
  },
  {
    title: "Motor Completo da Lei 15.270/2025 + ITBI",
    desc: "calcula IRRF 10% sobre dividendos > R$ 50.000,00/mês, IRPFM > R$ 600.000,00/ano, créditos CBS e payback real do ITBI em meses.",
  },
  {
    title: "Importador CSV do Airbnb e da Booking.com",
    desc: "suba o extrato mensal e veja o Termômetro de Gatilho + IPCA oficial do Banco Central e o resumo pronto do Carnê-Leão (DARF 0190) em 30 segundos.",
  },
  {
    title: "Otimizador de Divisão entre Cônjuges + Calculadora de Markup de Diária",
    desc: "copropriedade 50/50 (Art. 263 §3º), titularidade individual e quanto ajustar sua diária para proteger seu lucro líquido.",
  },
  {
    title: "Dossiê Executivo PDF (4 páginas) pronto para enviar ao Contador/Advogado",
    desc: "inclui Aba Avançada Art. 487 (3,65%) na atualização programada da 2ª quinzena.",
  },
]

export default function OtoOffer() {
  return (
    <Page
      step="Passo 2 de 2 · Condição única para quem garantiu o Lite"
      title={
        <>
          Em 2027 a conta parece leve (6,30%) — mas de 2029 a 2033 ela salta para ~16,50% e o veredito PF × Holding pode{" "}
          <em className="text-[#0D6B53]">inverter.</em>
        </>
      }
    >
      <div className="flex items-center gap-2.5 rounded-xl border border-[#cde0d4] bg-[#e7f2eb] px-4 py-3 text-sm font-semibold text-[#0F5132]">
        <CheckCircle2 className="size-4 shrink-0 text-[#0D6B53]" aria-hidden="true" />
        <span>Seu Acesso Lite já está garantido! Antes de entrar no painel, leia esta condição única.</span>
      </div>

      <section className="grid gap-5 rounded-[18px] border border-[#dce3dd] bg-white p-5 shadow-[0_8px_30px_rgb(24_47_37/0.06)] sm:p-6">
        <p className="text-[15px] leading-relaxed text-[#32433d]">
          Você acabou de investir R$ 97,00 no Plano Lite.{" "}
          <strong className="text-[#111827]">Apenas nesta tela</strong>, nós{" "}
          <strong className="text-[#0F5132]">abatemos 100% dos seus R$ 97,00</strong> do preço público da licença anual do{" "}
          <strong className="text-[#111827]">ImóvelBlindado PRO</strong> (de{" "}
          <s className="text-[#53635e]">R$ 397,00/ano</s> por apenas{" "}
          <strong className="text-[#0F5132]">R$ 297,00/ano</strong> — menos de R$ 24,75/mês).
        </p>

        <div className="grid gap-3">
          <h2 className="font-[family-name:var(--font-serif)] text-xl font-normal tracking-[-0.02em] text-[#111827]">
            O que você desbloqueia agora no Plano PRO:
          </h2>
          <ol className="grid gap-3 text-sm leading-relaxed text-[#32433d]">
            {PRO_UNLOCKS.map((item) => (
              <li key={item.title} className="flex items-start gap-2.5">
                <Check className="mt-0.5 size-4 shrink-0 text-[#0D6B53]" aria-hidden="true" />
                <span>
                  <strong className="text-[#111827]">{item.title}:</strong> {item.desc}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <hr className="border-[#dce3dd]" />

        <Payment
          plan="PRO_ANNUAL_297"
          decline={{
            url: "/oferta-especial",
            text: "Não obrigado, prefiro ficar apenas com a versão Lite de até 4 imóveis sem importador CSV, sem projeção 2027–2033 e sem Dossiê PDF.",
          }}
        />
      </section>
    </Page>
  )
}
