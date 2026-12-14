import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"

export default function OtoOffer() {
  return <Page step="Passo 2 de 2 — Seu Acesso Lite já está garantido! Antes de entrar no painel, leia esta condição única:"
    title="Em 2027 a conta parece leve (6,30%) — mas de 2029 a 2033 ela salta para ~16,5% e o veredito PF × Holding pode INVERTER.">
    <p>Você acabou de investir R$ 97 no Plano Lite. <strong>Apenas nesta tela</strong>, nós <strong>abatemos 100% dos seus R$ 97</strong> do preço público da licença anual do <strong>ImóvelBlindado PRO</strong> (de <s>R$ 397/ano</s> por apenas <strong>R$ 297/ano</strong> — menos de R$ 24,75/mês).</p>
    <h2 className="text-lg font-bold">O que você desbloqueia AGORA no Plano PRO:</h2>
    <ol className="list-decimal space-y-3 pl-5">
      <li><strong>Imóveis ilimitados + Curva 2027 → 2033</strong> (veja o ano exato em que a Holding passa a valer a pena — ou deixa de valer).</li>
      <li><strong>Motor Completo da Lei 15.270/2025 + ITBI:</strong> calcula IRRF 10% sobre dividendos &gt; R$ 50k/mês, IRPFM &gt; R$ 600k/ano, créditos CBS e payback real do ITBI em meses.</li>
      <li><strong>Importador CSV do Airbnb em 1 Clique</strong> (+ Booking em atualização automática): suba o extrato mensal e veja o <strong>Termômetro de Gatilho + IPCA oficial do Banco Central</strong> e o resumo pronto do <strong>Carnê-Leão (DARF 0190)</strong> em 30 segundos.</li>
      <li><strong>Otimizador de Divisão entre Cônjuges (Copropriedade 50/50 Art. 263 §3º + Titularidade Individual) + Calculadora de Markup de Diária</strong> (quanto ajustar sua diária para proteger seu lucro líquido).</li>
      <li><strong>Dossiê Executivo PDF (4 páginas) pronto para enviar ao Contador/Advogado</strong> (+ Aba Avançada Art. 487 de 3,65% inclusa na atualização da 2ª quinzena).</li>
    </ol>
    <Payment plan="PRO_ANNUAL_297" decline={{ url: "/oferta-especial",
      text: "Não obrigado, prefiro ficar apenas com a versão Lite de até 4 imóveis sem importador CSV, sem projeção 2027–2033 e sem Dossiê PDF." }} />
  </Page>
}
