import { formatMonth } from "@/lib/format"
import type { ReactNode } from "react"
import { Document, Page, StyleSheet, Text, View, pdf } from "@react-pdf/renderer"
import { IVA_2033_TARGET_RATES } from "@tax-engine/index"
import { legalDisclaimer } from "@/components/brand/LegalDisclaimer"
import { formatBRL as money, formatPercent as percent } from "@/lib/utils"
import type { DossierData } from "./dossier-data"

const styles = StyleSheet.create({
  page: { padding: 44, fontFamily: "Helvetica", color: "#14283D", fontSize: 11, lineHeight: 1.4 },
  bar: { flexDirection: "row", justifyContent: "space-between", fontSize: 10, color: "#006960", fontFamily: "Helvetica-Bold" },
  title: { fontFamily: "Helvetica-Bold", fontSize: 25, color: "#143B59", marginTop: 20, marginBottom: 10 },
  heading: { fontFamily: "Helvetica-Bold", fontSize: 14, color: "#143B59", marginTop: 18, marginBottom: 6 },
  note: { fontSize: 10, color: "#46596C", marginTop: 7 },
  row: { flexDirection: "row", borderBottom: "0.7 solid #D5DFE6", paddingVertical: 5, paddingHorizontal: 6, fontSize: 10 },
  label: { backgroundColor: "#EAF0F4", fontFamily: "Helvetica-Bold" },
  footer: { position: "absolute", bottom: 30, left: 44, right: 44, borderTop: "1 solid #D5DFE6", paddingTop: 9 },
})
const signals = {
  GREEN: ["Baixo risco", "#11613F", "#E5F5EC"],
  YELLOW: ["Atenção", "#784700", "#FFF3D6"],
  RED: ["Gatilho atingido", "#A22632", "#FFEBED"],
}

function Sheet({ data, number, title, children }: { data: DossierData; number: number; title: string; children: ReactNode }) {
  return <Page size="A4" style={styles.page} wrap={false}>
    <View style={styles.bar}><Text>IMÓVELBLINDADO 2027</Text><Text>SIMULAÇÃO FISCAL   /   0{number}</Text></View>
    <Text style={styles.title}>{title}</Text>
    {children}
    <View style={[styles.bar, styles.footer]}>
      <Text>Gerado em {data.generatedOn.split("-").reverse().join("/")}   ·   Motor {data.engineVersion}</Text>
      <Text>Dossiê Executivo   /   {number} de 4</Text>
    </View>
  </Page>
}

function Row({ cells, header = false }: { cells: string[]; header?: boolean }) {
  return <View style={header ? [styles.row, styles.label] : styles.row}>
    {cells.map((cell, i) => <Text key={i} style={{
      flexGrow: i === 0 && cells.length < 4 ? 1.5 : 1, flexBasis: 0, textAlign: i ? "right" : "left",
    }}>{cell}</Text>)}
  </View>
}

const checklist = [
  ["Enquadramento da pessoa física", "Quais receitas e imóveis entram na contagem por CPF em 2026 e 2027? Confronte contratos e extratos com os dois tetos do art. 251."],
  ["CNPJ técnico e emissão fiscal", "Em que data surgiriam obrigações de cadastro, emissão de NFS-e e recolhimento? Quem acompanha os prazos?"],
  ["Cadastro Imobiliário Brasileiro (CIB)", "Os identificadores, endereços e titulares coincidem com as matrículas e os cadastros municipais?"],
  ["Contratos e repasses", "A cláusula de exclusão de IPTU e condomínio reflete quem paga essas despesas? Quais comprovantes devem ser guardados?"],
  ["Créditos de CBS e IBS", "Quais notas de limpeza e reforma permitem crédito? Confirme o regime de cada fornecedor e os valores aproveitáveis."],
  ["Regime de bens", "A escritura e o regime de bens sustentam as frações simuladas? Há usufruto, doação ou custo de transferência a considerar?"],
  ["Estrutura patrimonial", "Qual é a base municipal do ITBI? Revise custos de abertura, contabilidade, outras rendas, distribuição de lucros e IRPFM."],
  ["Prazo das locações", "O uso efetivo e os contratos justificam o cenário acima de 90 dias? Há contratos antigos a examinar pelo art. 487?"],
]

function Dossier({ data: d }: { data: DossierData }) {
  const { trigger, comparison: c, stay, split, markup } = d
  const [label, color, backgroundColor] = signals[trigger.status]
  const { pf, holding } = c.year2027
  const costs = c.transitionCosts
  return <Document title="Dossiê Executivo · ImóvelBlindado 2027" language="pt-BR">
    <Sheet data={d} number={1} title="Dossiê Executivo · 2027">
      <Text>Portfólio com {d.portfolioSize} imóvel(is)   /   {d.count} com participação do titular</Text>
      <View style={{ backgroundColor, color, padding: 18, marginTop: 22 }}>
        <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 17 }}>Art. 251   /   {label}</Text>
        <Text style={{ marginTop: 7 }}>{trigger.message}</Text>
      </View>
      <Text style={styles.heading}>Receita anual estimada do titular</Text>
      <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 26 }}>{money(d.annual)}</Text>
      <Text style={styles.note}>A simulação repete os valores mensais de 2026 em 2027 e considera a fração cadastrada em cada imóvel, incluindo a limpeza nas locações de temporada.</Text>
      <Text style={styles.heading}>Correção pelo IPCA   /   BCB · SGS 433</Text>
      <Row cells={["Mês de referência", formatMonth(d.referenceMonth)]} />
      <Row cells={["Fator acumulado", String(d.factor).replace(".", ",")]} />
      <Row cells={["Teto anual corrigido", money(trigger.thresholdRevenueAnnual)]} />
      <Row cells={["Limite adicional de 120%", money(trigger.surgeThresholdRevenueAnnual)]} />
      <Text style={styles.heading}>Aviso legal   /   CRC e OAB</Text>
      <Text style={styles.note}>{legalDisclaimer}</Text>
    </Sheet>
    <Sheet data={d} number={2} title="PF × Holding · 2027–2033">
      <Text>Imóveis integrais em um CPF ou uma holding no lucro presumido. IVA padrão em 2033 de {percent(IVA_2033_TARGET_RATES[d.scenario])}.</Text>
      <Text style={styles.note}>Outras rendas tributáveis de {money(d.otherMonthlyTaxableIncome)}/mês e créditos da PJ de {money(d.credits)}/mês.</Text>
      <Text style={styles.heading}>Custos anuais antes da transição</Text>
      <Row header cells={["Ano", "Pessoa física", "Holding", "Saldo PF - PJ"]} />
      {c.projections.map(p => <Row key={p.year} cells={[String(p.year), money(p.pf.totalCostAnnual), money(p.holding.totalCostAnnual), money(p.annualSavingsWithHolding)]} />)}
      <Text style={styles.heading}>Memória de 2027   /   Lei nº 15.270/2025</Text>
      <Row header cells={["Componente anual", "Pessoa física", "Holding"]} />
      <Row cells={["IRPF marginal / IRPJ + CSLL", money(pf.irpfMarginalAnnual), money(holding.irpjCsllAnnual)]} />
      <Row cells={["CBS e IBS", money(pf.ibsCbsAnnual), money(holding.ibsCbsAnnual)]} />
      <Row cells={["Contabilidade", "—", money(holding.accountingAnnual)]} />
      <Row cells={["IRRF sobre dividendos (10%)", "—", money(holding.dividendIrrfAnnual)]} />
      <Row cells={["Complemento de IRPFM", money(pf.irpfmComplementAnnual), money(holding.irpfmComplementAnnual)]} />
      <Text style={styles.heading}>Transição e retorno</Text>
      <Text>ITBI de {money(costs.itbi)}, cartório de {money(costs.notaryRegistry)} e abertura de {money(costs.setupAndCertificate)}. Total de {money(costs.totalTransitionCost)}.</Text>
      <Text style={styles.note}>Payback pelo saldo de 2027 · {c.paybackMonths2027 === null ? "Sem retorno estimado" : c.paybackMonths2027.toLocaleString("pt-BR") + " meses"}</Text>
      {d.missingValue && <Text style={styles.note}>Há imóveis sem valor de mercado. A estimativa da transição está incompleta.</Text>}
      <Row header cells={["Saldo acumulado após a transição", money(c.totalNetSavings2027To2033)]} />
    </Sheet>
    <Sheet data={d} number={3} title="Cenários de otimização · 2027">
      <Text style={styles.heading}>Temporada × locação residencial</Text>
      {stay.convertedCount ? <>
        <Text>Conversão de {stay.convertedCount} imóvel(is) da carteira integral, sem desconto de receita ou redução de despesas.</Text>
        <Row header cells={["Valores mensais", "Até 90 dias", "A partir de 91 dias"]} />
        <Row cells={["CBS e IBS", money(stay.totalShortStayIbsCbsMonthly), money(stay.totalLongTermIbsCbsMonthly)]} />
        <Row cells={["Caixa líquido", money(stay.totalShortStayNetCashMonthly), money(stay.totalLongTermNetCashMonthly)]} />
        <Text style={styles.note}>Desconto de indiferença · {percent(stay.portfolioIndifferenceDiscountRate)}</Text>
      </> : <Text>Sem imóveis de temporada para converter.</Text>}
      <Text style={styles.heading}>Cônjuges   /   Art. 263, § 3º</Text>
      {split && <>
        <Text>Hipóteses sem imóveis extras e sem outras rendas para o segundo CPF.</Text>
        <Row header cells={["Titularidade", "CBS e IBS anuais", "Tributos anuais"]} />
        <Row cells={["Tudo no CPF A", money(split.baselineSingleCpf.ibsCbsAnnual), money(split.baselineSingleCpf.totalTaxAnnual)]} />
        <Row cells={["Modo A · 50% para cada CPF", money(split.modeACoOwnership.combinedIbsCbsAnnual), money(split.modeACoOwnership.combinedTotalTaxAnnual)]} />
        <Row cells={["Modo B · Bens individuais", money(split.modeBIndividualOwnership.combinedIbsCbsAnnual), money(split.modeBIndividualOwnership.combinedTotalTaxAnnual)]} />
        <Text style={styles.note}>{split.legalWarning}</Text>
      </>}
      <Text style={styles.heading}>Markup de diária</Text>
      {markup ? <>
        <Text>Exemplo ilustrativo pelo enquadramento do titular, com comissão de {percent(markup.platformFeeRate)} e CBS/IBS de {percent(markup.effectiveIbsCbsRate)}.</Text>
        <Row cells={["Diária de referência", money(markup.currentDailyRate)]} />
        <Row cells={["Reajuste para manter o líquido", percent(markup.percentageIncreaseRate)]} />
        <Row header cells={["Diária simulada", money(markup.newDailyRate)]} />
      </> : <Text>Não se aplica a esta carteira sem locação de temporada.</Text>}
    </Sheet>
    <Sheet data={d} number={4} title="Checklist para a reunião">
      <Text>Leve os contratos, as matrículas, os extratos e as notas fiscais ao contador ou advogado. Marque cada ponto após a conferência.</Text>
      {checklist.map(([title, question]) => <View key={title} style={{ flexDirection: "row", marginTop: 17 }}>
        <View style={{ width: 12, height: 12, border: "1 solid #718293", marginRight: 12, marginTop: 2 }} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: "Helvetica-Bold" }}>{title}</Text>
          <Text style={styles.note}>{question}</Text>
        </View>
      </View>)}
    </Sheet>
  </Document>
}

export function generateDossierPdf(data: DossierData): Promise<Blob> {
  return pdf(<Dossier data={data} />).toBlob()
}
