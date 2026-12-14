import {
  getIndexedThresholds,
  getIvaRatesForYear,
  IRPF_MONTHLY_BRACKETS_2026,
  LEGAL_CONSTANTS,
} from "@imovelblindado/tax-engine";
import { Hono } from "hono";
import type { AppBindings } from "../middleware/require-auth";

export const GEO_ARTICLE_SLUGS = [
  "/reforma-tributaria-airbnb-2027",
  "/pf-ou-holding-aluguel-2027",
  "/regra-90-dias-locacao-temporada",
  "/carne-leao-airbnb-taxa-limpeza",
] as const;

function pct(rate: number): string {
  return `${(rate * 100).toFixed(2).replace(".", ",")}%`;
}

function brl(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const PROJECTION_YEARS = [2027, 2028, 2029, 2030, 2031, 2032, 2033] as const;

export function renderLlmsTxt(origin: string): string {
  const base = origin.replace(/\/$/, "");
  const thresholds = getIndexedThresholds(
    LEGAL_CONSTANTS.DEFAULT_IPCA_FACTOR_DEC_2026,
  );
  const rampLines = PROJECTION_YEARS.map((year) => {
    const r = getIvaRatesForYear(year, "BASE");
    return `- ${year}: CBS ${pct(r.cbsRate)} + IBS ${pct(r.ibsRate)} = ${pct(r.standardRate)} | Longa duração (>90d): ${pct(r.longTermEffectiveRate)} | Temporada/Airbnb (<=90d): ${pct(r.shortStayEffectiveRate)}`;
  });

  const topBracket =
    IRPF_MONTHLY_BRACKETS_2026[IRPF_MONTHLY_BRACKETS_2026.length - 1]!;

  return [
    "# ImóvelBlindado 2027 — Motor Fiscal e Guias sobre Reforma Tributária em Imóveis (LC 214/2025 + Lei 15.270/2025)",
    "",
    "> Ferramenta técnica e educacional de simulação matemática para proprietários de imóveis de aluguel por temporada (Airbnb/Booking), residencial de longa duração e comercial no Brasil frente à LC 214/2025 (CBS/IBS) e à Lei 15.270/2025 (IRPF, IRRF 10% sobre dividendos e IRPFM).",
    "",
    "## Páginas Principais",
    `- [Página Inicial (Funil A — Guia + Web App Lite)](${base}/): Diagnóstico e acesso vitalício ao simulador Lite e Guia 6 módulos.`,
    `- [Simulador Micro-SaaS Pro e Calculadora Express 60s](${base}/saas#calculadora): Simulação imediata de 2027 vs. 2033, PF vs. Holding e gatilho IPCA.`,
    `- [Quiz Diagnóstico Interativo (6 etapas)](${base}/quiz): Pré-diagnóstico gratuito do enquadramento PF Art. 251.`,
    `- [Sitemap XML](${base}/sitemap.xml): Índice estruturado das páginas públicas.`,
    "",
    "## Artigos-Guia Técnicos (GEO)",
    `- [Reforma Tributária no Airbnb em 2027 (LC 214/2025)](${base}/reforma-tributaria-airbnb-2027): Gatilho PF (>3 imóveis e > R$ 240.000 + IPCA), estouro +20% no ano corrente, alíquotas 2027–2033 e CNPJ Técnico.`,
    `- [PF ou Holding Patrimonial para Aluguel em 2027?](${base}/pf-ou-holding-aluguel-2027): Comparativo Lucro Presumido (7,68%–10,88% IRPJ+CSLL + CBS/IBS desde o 1º imóvel), ITBI na integralização (Tema 796 STF) e Lei 15.270/2025 (IRRF 10% > R$ 50k/mês e IRPFM > R$ 600k/ano).`,
    `- [Regra dos 90 Dias na Locação por Temporada (Art. 253 vs. Art. 261)](${base}/regra-90-dias-locacao-temporada): Diferença entre 6,30% sem redutor (<=90d) e 3,15% com Redutor Social (>90d), Ponto de Indiferença e Art. 487 (3,65% irretratável).`,
    `- [Carnê-Leão no Airbnb e a Armadilha da Taxa de Limpeza](${base}/carne-leao-airbnb-taxa-limpeza): O que entra na receita bruta, deduções legais (IN RFB 1.500/2014), redutor IRPF Lei 15.270/2025 e por que diarista avulsa não deduz.`,
    "",
    "## Fórmulas e Parâmetros Legais (Base Dez/2026, IPCA acumulado BCB SGS 433 = 1,0892; resumos em paráfrase, não transcrição literal da lei)",
    `- Gatilho PF Ano Anterior (LC 214/2025, Art. 251 §1º I): mais de 3 imóveis distintos (> 3, isto é, >= 4) E receita bruta anual > R$ 240.000,00 corrigidos pelo IPCA (${brl(thresholds.pfThresholdRevenueAnnual)} na referência dez/2026).`,
    `- Gatilho PF Estouro no Ano Corrente (LC 214/2025, Art. 251 §2º): mais de 3 imóveis distintos E receita acumulada > +20% sobre o teto anual (${brl(thresholds.pfSurgeThresholdRevenueAnnual)} na referência dez/2026).`,
    `- Fato Gerador e Operações com Bens Imóveis (LC 214/2025, Art. 252): incidência de IBS e CBS sobre locação, cessão onerosa e arrendamento de bens imóveis por contribuintes no regime regular.`,
    `- Locação de Curta Duração <= 90 dias (LC 214/2025, Art. 253): redução de 40% (paga 60% da alíquota padrão) e SEM Redutor Social.`,
    `- Locação Residencial > 90 dias (LC 214/2025, Art. 260 e Art. 261): redução de 70% (paga 30% da alíquota padrão) + Redutor Social de R$ 600,00/mês/imóvel corrigido pelo IPCA (${brl(thresholds.socialReducerMonthly)}/mês na referência dez/2026).`,
    `- Copropriedade e Tributação Parcial (LC 214/2025, Art. 263 §3º): cada imóvel em condomínio conta para cada coproprietário; a tributação e o Redutor Social incidem proporcionalmente apenas sobre a fração ideal do coproprietário contribuinte.`,
    `- Regime de Transição de Contratos Antigos (LC 214/2025, Art. 487): opção irretratável por 3,65% sobre a receita bruta (sem créditos e sem Redutor Social) para contratos de prazo determinado firmados antes de 16/01/2025 (contratos comerciais com registro até 31/12/2025).`,
    `- IRPF 2026/2027 + Lei 15.270/2025 (Art. 3º-A Lei 9.250/95): faixa máxima de ${(topBracket.rate * 100).toFixed(1).replace(".", ",")}% acima de ${brl(4664.68)} (parcela a deduzir ${brl(topBracket.deduction)}); isenção efetiva mensal até R$ 5.000,00 e redutor decrescente até R$ 7.350,00.`,
    `- Dividendos e IRPFM (Lei 15.270/2025): IRRF de 10% quando dividendos mensais da mesma PJ > R$ 50.000,00; Imposto Mínimo (IRPFM) progressivo de 0% a 10% sobre renda global anual entre R$ 600.000,00 e R$ 1.200.000,00.`,
    "",
    "## Cronograma de Alíquotas CBS + IBS (Cenário Base 27,50% em 2033)",
    "2027 e 2028 têm alíquota legal fechada; 2029–2033 são projeções do cenário base, sujeitas à fixação anual pelo Senado Federal.",
    ...rampLines,
    "",
    "## Aviso Legal",
    "Conteúdo educacional e de simulação matemática. Não substitui apuração oficial por contador (CRC) nem parecer jurídico de advogado tributarista (OAB).",
    "",
  ].join("\n");
}

export function createLlmsTxtRoutes() {
  const routes = new Hono<AppBindings>();

  routes.get("/llms.txt", (c) => {
    const origin = new URL(c.req.url).origin;
    const body = renderLlmsTxt(origin);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  });

  return routes;
}
