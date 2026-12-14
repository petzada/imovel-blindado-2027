/** @jsxRuntime automatic @jsxImportSource hono/jsx */
import {
  getIndexedThresholds,
  getIvaRatesForYear,
  IRPF_MONTHLY_BRACKETS_2026,
  LEGAL_CONSTANTS,
} from "@imovelblindado/tax-engine";
import { Hono } from "hono";
import { raw } from "hono/html";
import type { JSX } from "hono/jsx/jsx-runtime";
import type { AppBindings } from "../middleware/require-auth";

const PUBLISHED_DATE = "2026-12-14";
const PROJECTION_YEARS = [2027, 2028, 2029, 2030, 2031, 2032, 2033] as const;

const thresholds = getIndexedThresholds(
  LEGAL_CONSTANTS.DEFAULT_IPCA_FACTOR_DEC_2026,
);
const rampRows = PROJECTION_YEARS.map((year) => ({
  year,
  rates: getIvaRatesForYear(year, "BASE"),
}));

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

const css = `
*{box-sizing:border-box}
body{margin:0;font:16px/1.6 system-ui,"Segoe UI",Roboto,sans-serif;color:#14283d;background:#f8fafc}
header,main,footer{max-width:860px;margin:auto;padding:24px 16px}
header{display:flex;align-items:center;gap:12px;border-bottom:1px solid #d5dfe6;background:#ffffff}
header a.brand{color:#143b59;font-weight:700;font-size:18px;text-decoration:none}
header nav{margin-left:auto;display:flex;gap:12px;flex-wrap:wrap;font-size:14px}
header nav a{color:#143b59;text-decoration:none;font-weight:600}
article{background:#ffffff;border:1px solid #d5dfe6;border-radius:12px;padding:28px 24px}
h1{font-size:28px;line-height:1.25;margin:8px 0 16px;color:#0f172a}
h2{font-size:21px;line-height:1.3;margin:28px 0 12px;color:#143b59}
h3{font-size:17px;margin:20px 0 8px;color:#14283d}
p,li{max-width:72ch}
.meta{font-size:13px;color:#475569;text-transform:uppercase;letter-spacing:.04em;font-weight:600}
table{width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;overflow-x:auto;display:block}
th,td{border:1px solid #cbd5e1;padding:10px 12px;text-align:left;white-space:nowrap}
th{background:#f1f5f9;color:#0f172a;font-weight:600}
td.num,th.num{text-align:right}
blockquote{margin:16px 0;padding:12px 16px;border-left:4px solid #006960;background:#f0fdfa;color:#134e4a;font-size:15px}
.cta-box{margin:28px 0 12px;padding:20px;background:#0f172a;color:#ffffff;border-radius:10px}
.cta-box h2{color:#ffffff;margin-top:0}
.cta-box p{color:#e2e8f0}
.cta-btn{display:inline-block;background:#006960;color:#ffffff;padding:14px 22px;border-radius:8px;font-weight:600;text-decoration:none}
.cta-btn:hover{background:#00524b}
details{border:1px solid #d5dfe6;border-radius:8px;padding:12px 16px;margin:8px 0;background:#f8fafc}
summary{cursor:pointer;font-weight:600}
.related{margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;font-size:14px}
.related ul{padding-left:20px}
footer{font-size:13px;color:#475569;border-top:1px solid #e2e8f0}
`;

interface GeoArticleDef {
  slug: string;
  title: string;
  description: string;
  eyebrow: string;
  faqs: ReadonlyArray<readonly [string, string]>;
  renderBody: () => JSX.Element;
}

const RELATED_LINKS = [
  {
    href: "/reforma-tributaria-airbnb-2027",
    label: "Reforma Tributária no Airbnb em 2027 (LC 214/2025)",
  },
  {
    href: "/pf-ou-holding-aluguel-2027",
    label: "PF ou Holding Patrimonial para Aluguel em 2027?",
  },
  {
    href: "/regra-90-dias-locacao-temporada",
    label: "Regra dos 90 Dias na Locação por Temporada (Art. 253 vs. Art. 261)",
  },
  {
    href: "/carne-leao-airbnb-taxa-limpeza",
    label: "Carnê-Leão no Airbnb e a Taxa de Limpeza (DARF 0190)",
  },
] as const;

const ARTICLES: Record<string, GeoArticleDef> = {
  "/reforma-tributaria-airbnb-2027": {
    slug: "/reforma-tributaria-airbnb-2027",
    eyebrow: "LC 214/2025 • Art. 251, Art. 252, Art. 253 e Art. 263 §3º",
    title:
      "Reforma Tributária no Airbnb em 2027: Alíquotas CBS/IBS, Gatilho PF e Cronograma 2027–2033",
    description:
      "Guia matemático e jurídico sobre o impacto da LC 214/2025 no aluguel por temporada (Airbnb e Booking) em 2027: gatilho de >3 imóveis e R$ 240.000 + IPCA, alíquota de 6,30% a 16,50% e copropriedade.",
    faqs: [
      [
        "Quem aluga no Airbnb na Pessoa Física paga CBS e IBS em 2027?",
        `Somente se ultrapassar os dois critérios cumulativos do Art. 251 §1º I da LC 214/2025 no ano anterior: mais de 3 imóveis distintos (4 ou mais) E receita bruta anual superior a R$ 240.000,00 corrigidos pelo IPCA (${brl(thresholds.pfThresholdRevenueAnnual)} na referência dez/2026), ou se estourar +20% no próprio ano (${brl(thresholds.pfSurgeThresholdRevenueAnnual)}) com mais de 3 imóveis (Art. 251 §2º).`,
      ],
      [
        "Qual é a alíquota efetiva de CBS + IBS no Airbnb em 2027 e em 2033?",
        "Em 2027 e 2028, com alíquota padrão fechada de 10,50% (CBS 10,40% + IBS 0,10%), a locação por temporada de até 90 dias (Art. 253) tem redução de 40% e paga 6,30% efetivos, sem Redutor Social. No cenário base de 27,50% em 2033, a alíquota efetiva sobe para 16,50%.",
      ],
      [
        "Como funciona a regra para casais com imóveis em comunhão de bens?",
        "Os limites são avaliados por CPF: cada imóvel em copropriedade conta como imóvel distinto para cada cônjuge, mas a receita bruta é dividida conforme a fração ideal (50%/50%), elevando o teto efetivo combinado do casal para cerca de R$ 522.816,00/ano (ref. dez/2026) antes que qualquer CPF ultrapasse o limite financeiro. Se apenas um cônjuge for contribuinte, o Art. 263 §3º da LC 214/2025 limita a CBS/IBS e o Redutor Social à fração ideal dele.",
      ],
    ],
    renderBody: () => (
      <>
        <p>
          A partir de <strong>1º de janeiro de 2027</strong>, a{" "}
          <strong>Lei Complementar nº 214/2025</strong> inaugura a cobrança da{" "}
          <strong>CBS (Contribuição sobre Bens e Serviços)</strong> e do{" "}
          <strong>IBS (Imposto sobre Bens e Serviços)</strong> sobre operações
          com bens imóveis (<strong>Art. 252</strong>), atingindo diretamente
          anfitriões de curta duração (Airbnb, Booking.com e locação por
          temporada até 90 dias).
        </p>

        <h2>1. Os Dois Gatilhos da Pessoa Física (Art. 251 §§ 1º e 2º)</h2>
        <blockquote>
          <strong>Resumo (paráfrase, não é transcrição literal) — LC 214/2025, Art. 251 §1º I e §2º:</strong>{" "}
          a pessoa física passa a ser contribuinte regular de IBS e CBS na locação de imóveis
          quando, no ano-calendário anterior, tiver receita bruta superior a{" "}
          <strong>R$ 240.000,00</strong> (atualizada pelo IPCA) decorrente de{" "}
          <strong>mais de 3 imóveis distintos</strong>, ou quando ultrapassar em{" "}
          <strong>20%</strong> esse limite no próprio ano-calendário com mais de
          3 imóveis.
        </blockquote>

        <table>
          <thead>
            <tr>
              <th>Parâmetro Legal (LC 214/2025)</th>
              <th class="num">Base Legal</th>
              <th class="num">Ref. Dez/2026 (IPCA 1,0892)</th>
              <th>Dispositivo</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Limite de imóveis distintos por CPF</td>
              <td class="num">&gt; 3 imóveis (4+)</td>
              <td class="num">&gt; 3 imóveis (4+)</td>
              <td>Art. 251 §1º I</td>
            </tr>
            <tr>
              <td>Teto de receita bruta anual (ano anterior)</td>
              <td class="num">R$ 240.000,00</td>
              <td class="num">{brl(thresholds.pfThresholdRevenueAnnual)}</td>
              <td>Art. 251 §1º I</td>
            </tr>
            <tr>
              <td>Gatilho de estouro no ano corrente (+20%)</td>
              <td class="num">R$ 288.000,00</td>
              <td class="num">{brl(thresholds.pfSurgeThresholdRevenueAnnual)}</td>
              <td>Art. 251 §2º</td>
            </tr>
            <tr>
              <td>Redutor Social mensal (somente residencial &gt; 90d)</td>
              <td class="num">R$ 600,00 / imóvel</td>
              <td class="num">{brl(thresholds.socialReducerMonthly)} / imóvel</td>
              <td>Art. 260</td>
            </tr>
          </tbody>
        </table>

        <h2>2. Cronograma de Alíquotas CBS + IBS (2027 → 2033)</h2>
        <p>
          Em 2027 e 2028, a alíquota padrão é fechada em{" "}
          <strong>10,50%</strong> (CBS 10,40% + IBS 0,10%). Abaixo está a rampa
          do cenário base (<strong>27,50%</strong> em 2033 = CBS 10,50% + IBS
          17,00%). Os valores de 2029 a 2033 são <strong>projeções</strong>{" "}
          sujeitas à fixação anual pelo Senado Federal:
        </p>

        <table>
          <thead>
            <tr>
              <th>Ano</th>
              <th class="num">CBS</th>
              <th class="num">IBS</th>
              <th class="num">Padrão</th>
              <th class="num">Longa Duração (&gt;90d)</th>
              <th class="num">Temporada / Airbnb (≤90d)</th>
            </tr>
          </thead>
          <tbody>
            {rampRows.map(({ year, rates }) => (
              <tr>
                <td>
                  <strong>{year}</strong>
                </td>
                <td class="num">{pct(rates.cbsRate)}</td>
                <td class="num">{pct(rates.ibsRate)}</td>
                <td class="num">{pct(rates.standardRate)}</td>
                <td class="num">{pct(rates.longTermEffectiveRate)}</td>
                <td class="num">
                  <strong>{pct(rates.shortStayEffectiveRate)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h2>3. Copropriedade e Portfólio Misto (Art. 263 §3º)</h2>
        <p>
          Na contagem do Art. 251, imóveis de temporada e de longa duração no
          mesmo CPF somam juntos (ex.: 2 Airbnbs + 2 aluguéis mensais = 4
          imóveis). Já em imóveis em <strong>copropriedade 50%/50%</strong>{" "}
          (comunhão parcial/universal), o imóvel conta como unidade distinta
          para cada cônjuge, mas a receita bruta divide pela fração ideal —
          permitindo até <strong>{brl(thresholds.pfThresholdRevenueAnnual * 2)}/ano</strong>{" "}
          combinados sem disparar o teto financeiro. Caso apenas um cônjuge seja
          contribuinte, o <strong>Art. 263 §3º</strong> limita a cobrança e o
          Redutor Social à sua fração ideal.
        </p>
      </>
    ),
  },

  "/pf-ou-holding-aluguel-2027": {
    slug: "/pf-ou-holding-aluguel-2027",
    eyebrow: "LC 214/2025 • Lei 15.270/2025 • Tema 796 STF",
    title:
      "PF ou Holding Patrimonial para Aluguel em 2027? Matemática Real com ITBI e Lei 15.270/2025",
    description:
      "Comparativo exato entre Pessoa Física e Holding no Lucro Presumido (7,68%–10,88% IRPJ+CSLL + CBS/IBS desde o 1º imóvel), custo de ITBI na integralização e tributação de dividendos (Lei 15.270/2025).",
    faqs: [
      [
        "Holding patrimonial tem isenção de CBS e IBS até 3 imóveis?",
        "Não. A isenção do Art. 251 (até 3 imóveis ou até R$ 240.000 + IPCA) vale apenas para Pessoa Física. A Pessoa Jurídica/Holding é contribuinte de CBS e IBS desde o 1º imóvel alugado.",
      ],
      [
        "Qual é a carga tributária da Holding no Lucro Presumido em 2027?",
        "Sobre a receita bruta de locação própria, incidem IRPJ (4,80%) + CSLL (2,88%) = 7,68% até R$ 62.500/mês (com adicional de 3,20% sobre o excedente, chegando a 10,88%), somados à CBS/IBS (6,30% no Airbnb ou 3,15% em longa duração em 2027, subindo até 16,50% ou 8,25% em 2033) e aos custos de contabilidade e ITBI de integralização.",
      ],
      [
        "Como a Lei 15.270/2025 afeta os dividendos da Holding?",
        "A Lei 15.270/2025 instituiu IRRF de 10% sobre dividendos mensais superiores a R$ 50.000,00 pagos pela mesma PJ à mesma PF, além do IRPFM (Imposto Mínimo Anual progressivo de 0% a 10% para renda global entre R$ 600.000,00 e R$ 1.200.000,00/ano).",
      ],
    ],
    renderBody: () => (
      <>
        <p>
          Abrir uma Holding Patrimonial no susto antes de 2027 pode custar mais
          de <strong>R$ 100.000,00</strong> no horizonte 2027–2033 a quem tem 3
          studios fora do gatilho PF (Caso 1 abaixo) — ou economizar{" "}
          <strong>R$ 46.344,00/ano</strong> a quem já opera 5 imóveis acima do
          gatilho PF e tem outra renda na faixa de 27,5% (Caso 2). A decisão depende de cruzar{" "}
          <strong>LC 214/2025</strong>, <strong>Tema 796 do STF (ITBI)</strong>{" "}
          e <strong>Lei nº 15.270/2025</strong>.
        </p>

        <h2>1. Comparativo Real: 3 Studios vs. 5 Imóveis no Airbnb</h2>
        <table>
          <thead>
            <tr>
              <th>Cenário (Ref. IPCA 1,0892)</th>
              <th class="num">Total PF 2027</th>
              <th class="num">Total Holding LP 2027</th>
              <th class="num">Total PF 2033</th>
              <th class="num">Total Holding LP 2033</th>
              <th>Veredito</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>3 studios Airbnb</strong> (R$ 27.000/mês, sem outra renda)
              </td>
              <td class="num">R$ 4.453,77/mês</td>
              <td class="num">R$ 4.124,60/mês</td>
              <td class="num">R$ 4.453,77/mês</td>
              <td class="num">R$ 7.128,00/mês</td>
              <td>
                <strong>Manter na PF</strong> (integralização ~R$ 51,5k não se paga)
              </td>
            </tr>
            <tr>
              <td>
                <strong>5 imóveis Airbnb</strong> (R$ 35.000/mês + R$ 15k salário)
              </td>
              <td class="num">R$ 8.955,00/mês</td>
              <td class="num">R$ 5.093,00/mês</td>
              <td class="num">~R$ 12.250,00/mês</td>
              <td class="num">~R$ 8.388,00/mês</td>
              <td>
                <strong>Holding compensa</strong> (economia R$ 46.344/ano)
              </td>
            </tr>
          </tbody>
        </table>

        <h2>2. Custos Ocultos na Holding (Lucro Presumido)</h2>
        <ul>
          <li>
            <strong>CBS/IBS desde o 1º imóvel:</strong> a PJ não possui a
            isenção do Art. 251. Em 2033, um portfólio de 3 studios no Airbnb
            paga 0% de CBS/IBS na PF contra 16,50% na Holding.
          </li>
          <li>
            <strong>ITBI + Cartório na integralização (Tema 796 STF):</strong>{" "}
            quando a atividade preponderante é locação imobiliária, não há
            imunidade de ITBI (o simulador usa como padrão editável 3% do valor
            venal/mercado + ~1% de cartório).
          </li>
          <li>
            <strong>IRPJ + CSLL (Lucro Presumido):</strong> base presumida de
            32% → IRPJ 4,80% + CSLL 2,88% = <strong>7,68%</strong> sobre a
            receita bruta até R$ 62.500/mês; adicional de 10% sobre o lucro
            presumido excedente a R$ 20.000/mês eleva a alíquota marginal para{" "}
            <strong>10,88%</strong>.
          </li>
        </ul>

        <h2>3. Impacto da Lei nº 15.270/2025 (Dividendos e IRPFM)</h2>
        <blockquote>
          <strong>Resumo (paráfrase) — Lei 15.270/2025:</strong> distribuição mensal de dividendos
          acima de <strong>R$ 50.000,00</strong> pela mesma PJ à mesma PF sofre{" "}
          <strong>IRRF de 10%</strong> sobre o valor total do mês. No ajuste
          anual, rendas globais acima de <strong>R$ 600.000,00/ano</strong>{" "}
          entram no <strong>IRPFM</strong> com alíquota mínima linear até{" "}
          <strong>10%</strong> em <strong>R$ 1.200.000,00/ano</strong>.
        </blockquote>
      </>
    ),
  },

  "/regra-90-dias-locacao-temporada": {
    slug: "/regra-90-dias-locacao-temporada",
    eyebrow: "LC 214/2025 • Art. 253, Art. 260, Art. 261 e Art. 487",
    title:
      "Regra dos 90 Dias na Locação por Temporada: Como 1 Dia Corta CBS/IBS pela Metade + Art. 487",
    description:
      "Entenda a regra dos 90 dias (Art. 253 vs. Art. 261 da LC 214/2025): alíquota de 6,30% vs. 3,15%, Redutor Social de R$ 653,52/mês e quando o Art. 487 (3,65% irretratável) é armadilha.",
    faqs: [
      [
        "Qual a diferença tributária entre alugar por 90 dias e por 91 dias?",
        `Locações de até 90 dias (Art. 253) pagam 60% da alíquota padrão (6,30% em 2027 e 16,50% em 2033) e NÃO têm Redutor Social. Acima de 90 dias (Art. 261), a locação residencial paga 30% da alíquota padrão (3,15% em 2027 e 8,25% em 2033) e ainda abate o Redutor Social de ${brl(thresholds.socialReducerMonthly)}/mês por imóvel (ref. dez/2026).`,
      ],
      [
        "Vale a pena optar pelo Art. 487 (alíquota fixa de 3,65%) em contratos antigos?",
        "Depende do vencimento do contrato. Para um contrato residencial de R$ 5.000/mês que vence em 2028, o Art. 487 (3,65% bruto = R$ 182,50/mês) é 33% MAIS CARO que o Regime Regular com Redutor Social (R$ 136,91/mês) — e a opção é irretratável. Já contratos comerciais longos até 2035 podem economizar mais de R$ 35.000.",
      ],
    ],
    renderBody: () => (
      <>
        <p>
          Na <strong>LC 214/2025</strong>, um único dia na duração do contrato
          divide o regime tributário ao meio. Locações residenciais de{" "}
          <strong>até 90 dias</strong> têm redução de 40% (
          <strong>Art. 253</strong>), enquanto locações{" "}
          <strong>acima de 90 dias</strong> acessam a redução de 70% (
          <strong>Art. 261</strong>) e o <strong>Redutor Social</strong> (
          <strong>Art. 260</strong>).
        </p>

        <h2>1. Comparativo Direto: ≤ 90 Dias vs. &gt; 90 Dias</h2>
        <table>
          <thead>
            <tr>
              <th>Critério Legal</th>
              <th>Curta Duração (≤ 90 dias — Art. 253)</th>
              <th>Média / Longa Duração (&gt; 90 dias — Art. 261)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Redução sobre alíquota padrão</td>
              <td>40% (paga 60% da padrão)</td>
              <td>
                <strong>70% (paga 30% da padrão)</strong>
              </td>
            </tr>
            <tr>
              <td>Alíquota efetiva em 2027–2028</td>
              <td>6,30%</td>
              <td>
                <strong>3,15%</strong>
              </td>
            </tr>
            <tr>
              <td>Alíquota efetiva em 2033 (Base 27,5%)</td>
              <td>16,50%</td>
              <td>
                <strong>8,25%</strong>
              </td>
            </tr>
            <tr>
              <td>Redutor Social (Art. 260)</td>
              <td>R$ 0,00 (vedado)</td>
              <td>
                <strong>{brl(thresholds.socialReducerMonthly)}/mês</strong> (ref. dez/2026)
              </td>
            </tr>
            <tr>
              <td>IPTU e condomínio repassados (Art. 255 §2º)</td>
              <td>Embutidos na diária fechada</td>
              <td>Excluídos da base se discriminados no contrato</td>
            </tr>
          </tbody>
        </table>

        <h2>2. A Armadilha do Art. 487 (3,65% Irretratável)</h2>
        <blockquote>
          <strong>Resumo (paráfrase) — LC 214/2025, Art. 487:</strong> contratos de
          locação de prazo determinado firmados antes de{" "}
          <strong>16/01/2025</strong> (no comercial, com registro até 31/12/2025)
          podem optar por alíquota fixa de <strong>3,65%</strong> sobre a receita bruta,{" "}
          <strong>sem créditos e sem Redutor Social</strong>, de forma{" "}
          <strong>irretratável</strong>.
        </blockquote>

        <table>
          <thead>
            <tr>
              <th>Exemplo Real (Doc 01)</th>
              <th class="num">Art. 487 (3,65% bruto)</th>
              <th class="num">Regime Regular</th>
              <th>Conclusão</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Residencial R$ 5.000/mês até 10/10/2028 (22 meses)</td>
              <td class="num">R$ 182,50/mês (R$ 4.015,00)</td>
              <td class="num">R$ 136,91/mês (R$ 3.012,11)</td>
              <td>
                <strong>NÃO optar</strong> (perda de R$ 1.002,89)
              </td>
            </tr>
            <tr>
              <td>Comercial R$ 20.000/mês até 31/12/2035 (9 anos)</td>
              <td class="num">R$ 730,00/mês fixo</td>
              <td class="num">R$ 630/mês (2027) → R$ 1.650/mês (2033+)</td>
              <td>
                <strong>Avaliar adesão</strong> (economia &gt; R$ 35.000)
              </td>
            </tr>
          </tbody>
        </table>
      </>
    ),
  },

  "/carne-leao-airbnb-taxa-limpeza": {
    slug: "/carne-leao-airbnb-taxa-limpeza",
    eyebrow: "IN RFB 1.500/2014 • Lei 15.270/2025 • DARF 0190",
    title:
      "Carnê-Leão no Airbnb e a Taxa de Limpeza: O Que Deduz, Nova Tabela IRPF e Risco de Malha Fina",
    description:
      "Guia prático do Carnê-Leão (DARF 0190) para anfitriões de Airbnb: por que a taxa de limpeza entra na receita bruta, quais deduções são aceitas e a tabela IRPF 2026/2027 com redutor da Lei 15.270/2025.",
    faqs: [
      [
        "A taxa de limpeza cobrada no Airbnb entra no Carnê-Leão e no limite de 2027?",
        "Sim. Todo valor cobrado do hóspede (diária + taxa de limpeza) compõe a receita bruta tanto para o Carnê-Leão (IRPF) quanto para o gatilho PF da LC 214/2025 (R$ 240.000 + IPCA).",
      ],
      [
        "Posso abater o pagamento da diarista avulsa no Carnê-Leão?",
        "Por padrão, não. Pela IN RFB 1.500/2014 (Art. 31) e RIR/2018, o simulador deduz apenas IPTU, condomínio, taxa de administração/comissão da plataforma e contas de consumo (água, luz, gás e internet) suportadas pelo locador. Gastos com diarista avulsa, enxoval e mobília não são aceitos pacificamente pela RFB no Carnê-Leão de aluguéis (risco de malha fina).",
      ],
      [
        "Qual é a faixa de isenção do IRPF com a Lei 15.270/2025?",
        "Pelo Art. 3º-A da Lei 9.250/95 (inserido pela Lei 15.270/2025), rendimentos tributáveis mensais até R$ 5.000,00 têm imposto zerado (redutor até R$ 312,89); de R$ 5.000,01 a R$ 7.350,00 aplica-se redutor linear decrescente; acima de R$ 7.350,00 o redutor é zero.",
      ],
    ],
    renderBody: () => (
      <>
        <p>
          O erro mais comum entre anfitriões de Airbnb na Pessoa Física é o{" "}
          <strong>duplo golpe da taxa de limpeza</strong>: o valor pago pelo
          hóspede entra integralmente na <strong>receita bruta</strong> (tanto
          no Carnê-Leão quanto no gatilho PF de{" "}
          <strong>{brl(thresholds.pfThresholdRevenueAnnual)}/ano</strong>), mas
          o pagamento à diarista avulsa <strong>não é pacificamente
          dedutível</strong> no DARF 0190 (risco de malha fina).
        </p>

        <h2>1. Matriz de Deduções no Carnê-Leão PF (IN RFB 1.500/2014)</h2>
        <table>
          <thead>
            <tr>
              <th>Despesa</th>
              <th>Status no Carnê-Leão PF</th>
              <th>Crédito CBS/IBS (Regime Regular)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>IPTU e Condomínio pagos pelo locador</td>
              <td>
                <strong>Dedutível</strong>
              </td>
              <td>Não entra nos créditos simulados</td>
            </tr>
            <tr>
              <td>Comissão Airbnb / Administradora PJ</td>
              <td>
                <strong>Dedutível</strong>
              </td>
              <td>Gera crédito se fornecedor regular (~10,4% em 2027)</td>
            </tr>
            <tr>
              <td>Água, luz, gás e internet do imóvel locado</td>
              <td>
                <strong>Dedutível</strong>
              </td>
              <td>Gera crédito com NF no regime regular</td>
            </tr>
            <tr>
              <td>Diarista avulsa (PF), enxoval e mobília</td>
              <td>
                <strong>NÃO dedutível (risco malha fina)</strong>
              </td>
              <td>0% de crédito (PF/MEI); empresa limpeza PJ c/ NF gera crédito</td>
            </tr>
          </tbody>
        </table>

        <h2>2. Tabela Progressiva Mensal IRPF 2026/2027 + Lei 15.270/2025</h2>
        <table>
          <thead>
            <tr>
              <th>Base de Cálculo Mensal (R$)</th>
              <th class="num">Alíquota</th>
              <th class="num">Parcela a Deduzir (R$)</th>
            </tr>
          </thead>
          <tbody>
            {IRPF_MONTHLY_BRACKETS_2026.map((bracket, idx) => {
              const prevLimit =
                idx === 0 ? 0 : IRPF_MONTHLY_BRACKETS_2026[idx - 1]!.upTo;
              const label =
                idx === 0
                  ? `Até ${brl(bracket.upTo)}`
                  : bracket.upTo === Number.POSITIVE_INFINITY
                    ? `Acima de ${brl(prevLimit)}`
                    : `${brl(prevLimit + 0.01)} até ${brl(bracket.upTo)}`;
              return (
                <tr>
                  <td>{label}</td>
                  <td class="num">{(bracket.rate * 100).toFixed(1).replace(".", ",")}%</td>
                  <td class="num">{brl(bracket.deduction)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p>
          <strong>Redutor Mensal (Lei nº 15.270/2025):</strong> isenção efetiva
          até <strong>R$ 5.000,00/mês</strong> (redutor de até R$ 312,89);
          transição linear de <strong>R$ 5.000,01 a R$ 7.350,00</strong> (
          <code>978,62 - 0,133145 × rendimento</code>); zero acima de{" "}
          <strong>R$ 7.350,00</strong>. Atenção: quem possui salário ou
          pró-labore soma as rendas na declaração anual, sofrendo alíquota
          marginal de até <strong>27,5%</strong> sobre o aluguel líquido.
        </p>
      </>
    ),
  },
};

export function renderGeoArticle(
  slug: string,
  origin: string,
): string | null {
  const article = ARTICLES[slug];
  if (!article) return null;

  const base = origin.replace(/\/$/, "");
  const canonicalUrl = `${base}${article.slug}`;
  const ogImage = `${base}/og/funil-a.png`;

  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.description,
    datePublished: PUBLISHED_DATE,
    dateModified: PUBLISHED_DATE,
    inLanguage: "pt-BR",
    mainEntityOfPage: canonicalUrl,
    image: ogImage,
    author: {
      "@type": "Organization",
      name: "ImóvelBlindado 2027",
      url: base,
    },
    publisher: {
      "@type": "Organization",
      name: "ImóvelBlindado 2027",
      url: base,
    },
  };

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: article.faqs.map(([question, answer]) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: {
        "@type": "Answer",
        text: answer,
      },
    })),
  };

  const page = (
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{`${article.title} | ImóvelBlindado 2027`}</title>
        <meta name="description" content={article.description} />
        <link rel="canonical" href={canonicalUrl} />
        <meta property="og:type" content="article" />
        <meta property="og:title" content={article.title} />
        <meta property="og:description" content={article.description} />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="og:image" content={ogImage} />
        <meta property="og:locale" content="pt_BR" />
        <script type="application/ld+json">
          {raw(JSON.stringify(articleSchema).replaceAll("<", "\\u003c"))}
        </script>
        <script type="application/ld+json">
          {raw(JSON.stringify(faqSchema).replaceAll("<", "\\u003c"))}
        </script>
        <style>{raw(css)}</style>
      </head>
      <body>
        <header>
          <a class="brand" href="/">
            ImóvelBlindado 2027
          </a>
          <nav aria-label="Navegação principal">
            <a href="/saas#calculadora">Calculadora Express</a>
            <a href="/quiz">Quiz Diagnóstico</a>
            <a href="/llms.txt">llms.txt</a>
          </nav>
        </header>
        <main>
          <article>
            <div class="meta">{article.eyebrow}</div>
            <h1>{article.title}</h1>
            {article.renderBody()}

            <div class="cta-box">
              <h2>Simule o Seu Portfólio em 60 Segundos (2027 → 2033)</h2>
              <p>
                Informe quantos imóveis você aluga e sua receita mensal na
                Calculadora Express do ImóvelBlindado 2027 para ver seu semáforo
                do Art. 251, o comparativo PF × Holding com ITBI e o ganho da
                regra dos 91 dias.
              </p>
              <a class="cta-btn" href="/saas#calculadora">
                Abrir Calculadora Express 60s
              </a>
            </div>

            <h2>Perguntas Frequentes</h2>
            {article.faqs.map(([q, a]) => (
              <details open>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}

            <div class="related">
              <strong>Outros guias técnicos da Reforma Tributária 2027:</strong>
              <ul>
                {RELATED_LINKS.filter((l) => l.href !== article.slug).map(
                  (link) => (
                    <li>
                      <a href={link.href}>{link.label}</a>
                    </li>
                  ),
                )}
              </ul>
            </div>
          </article>
        </main>
        <footer>
          Aviso legal: conteúdo educacional e de simulação matemática baseada na
          LC 214/2025, Lei 15.270/2025 e IN RFB 1.500/2014. Não substitui a
          apuração oficial de contador (CRC) nem parecer de advogado (OAB).
        </footer>
      </body>
    </html>
  );

  return "<!doctype html>" + page.toString();
}

export function createGeoArticleRoutes() {
  const routes = new Hono<AppBindings>();

  for (const slug of Object.keys(ARTICLES)) {
    routes.get(slug, (c) => {
      const origin = new URL(c.req.url).origin;
      const html = renderGeoArticle(slug, origin);
      if (!html) {
        return c.text("Not Found", 404);
      }
      c.header("Cache-Control", "public, max-age=3600");
      return c.html(html, 200);
    });
  }

  return routes;
}
