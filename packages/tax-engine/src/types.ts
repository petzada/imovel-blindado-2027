/**
 * Tipos estritos do motor fiscal `@imovelblindado/tax-engine`.
 *
 * Convenção monetária:
 * - Todos os valores monetários (`*Brl`, `*Monthly`, `*Annual`, receitas, despesas, impostos)
 *   estão em **reais (BRL)** como `number`, com arredondamento para 2 casas decimais nas saídas.
 * - Todas as alíquotas e frações (`*Rate`, `*Fraction`, `*Percent` decimal) estão em escala decimal
 *   (ex.: `0.063` = `6,30%`, `0.5` = `50%`), salvo quando explicitamente nomeado `*PercentPoints`.
 * - Todos os objetos de entrada e saída são estritamente serializáveis em JSON (sem `Date`, `Map`, `Set` ou funções).
 */

/** Tipo de locação para fins de LC 214/2025 (Art. 253, 260 e 261). */
export type PropertyRentalType = "SHORT_STAY" | "RESIDENTIAL_LONG" | "COMMERCIAL";

/** Cenário de alíquota padrão plena do IVA dual em 2033 (CBS + IBS). */
export type IvaScenario = "CONSERVATIVE" | "BASE" | "STRESSED";

/** Semáforo de enquadramento PF (Art. 251 §§ 1º e 2º da LC 214/2025). */
export type PfTriggerStatus = "GREEN" | "YELLOW" | "RED";

/** Regime tributário do fornecedor para cálculo realista de créditos CBS/IBS. */
export type SupplierTaxRegime = "REGULAR" | "SIMPLES_NACIONAL" | "PF_MEI";

/** Despesa operacional elegível ou não para crédito de CBS/IBS. */
export interface CreditableExpense {
  /** Descrição opcional da despesa (ex.: "Comissão Airbnb", "Energia elétrica"). */
  description?: string;
  /** Valor mensal da despesa em reais (BRL). */
  amountMonthly: number;
  /** Regime tributário do fornecedor. */
  supplierRegime: SupplierTaxRegime;
  /**
   * Alíquota de crédito customizada (decimal). Quando omitida:
   * - `REGULAR`: usa a alíquota padrão de crédito do ano (`cbsRate` em 2027-2028; `cbsRate + ibsRate` em 2029+)
   * - `SIMPLES_NACIONAL`: usa padrão conservador (`0.02` = 2%)
   * - `PF_MEI`: `0`
   */
  customCreditRate?: number;
}

/** Imóvel no portfólio para simulação mensal/anual. */
export interface PropertyInput {
  /** Identificador único do imóvel. */
  id: string;
  /** Nome amigável do imóvel (ex.: "Studio Jardins 01"). */
  name: string;
  /** Modalidade de locação. */
  rentalType: PropertyRentalType;
  /**
   * Receita bruta mensal de aluguel ou diárias em reais (BRL), excluindo taxa de limpeza separada.
   * Em `RESIDENTIAL_LONG` e `COMMERCIAL`, exclui IPTU e condomínio pagos diretamente pelo locatário (Art. 255 §2º).
   */
  monthlyRentGross: number;
  /**
   * Taxa de limpeza mensal cobrada do hóspede em reais (BRL).
   * Em `SHORT_STAY`, compõe a receita bruta para gatilho Art. 251, base CBS/IBS e Carnê-Leão.
   */
  monthlyCleaningFeeGross?: number;
  /** Valor de mercado / venal estimado do imóvel em reais (BRL), usado para ITBI/cartório na Holding. */
  marketValue?: number;
  /**
   * Fração tributável do imóvel pertencente ao contribuinte avaliado (0 a 1; padrão `1`).
   * Em copropriedade 50%/50% (Art. 263 §3º), cada cônjuge detém `0.5`.
   */
  taxableFraction?: number;
  /** Despesas mensais dedutíveis no Carnê-Leão (IPTU pago pelo locador) em reais (BRL). */
  monthlyIptu?: number;
  /** Despesas mensais dedutíveis no Carnê-Leão (condomínio pago pelo locador) em reais (BRL). */
  monthlyCondo?: number;
  /** Taxa de administração ou comissão de plataforma (Airbnb/Booking) mensal em reais (BRL). */
  monthlyPlatformOrAdminFee?: number;
  /** Contas de consumo (água, luz, gás, internet) pagas pelo locador em reais (BRL). */
  monthlyUtilities?: number;
  /** Despesas avulsas com diarista (não dedutível no Carnê-Leão; gera alerta de malha fina). */
  monthlyCleanerPf?: number;
  /** Gastos mensais com enxoval/utensílios (não dedutível no Carnê-Leão; gera alerta). */
  monthlyLinenAndSupplies?: number;
  /** Gastos mensais com reforma/mobília (não dedutível no Carnê-Leão; gera alerta). */
  monthlyRenovationFurniture?: number;
  /** Despesas detalhadas para cálculo de créditos de CBS/IBS no regime regular. */
  creditableExpenses?: CreditableExpense[];
  /**
   * Override opcional de crédito mensal de CBS/IBS já apurado em reais (BRL).
   * Se fornecido, prevalece sobre `creditableExpenses`.
   */
  monthlyIbsCbsCreditOverride?: number;
}

/** Alíquotas nominais e efetivas do IVA dual (CBS + IBS) para um ano específico. */
export interface IvaYearRates {
  year: number;
  scenario: IvaScenario;
  cbsRate: number;
  ibsRate: number;
  standardRate: number;
  longTermEffectiveRate: number;
  shortStayEffectiveRate: number;
  /** Alíquota padrão de crédito para fornecedor no Regime Regular. */
  regularSupplierCreditRate: number;
  isProjected: boolean;
}

/** Limiares indexados pelo fator IPCA acumulado (BCB SGS 433). */
export interface IndexedThresholds {
  ipcaFactor: number;
  pfThresholdProperties: number;
  pfThresholdRevenueAnnual: number;
  pfSurgeThresholdRevenueAnnual: number;
  socialReducerMonthly: number;
}

// ============================================================================
// Módulo A — Gatilho PF (Art. 251 §§ 1º e 2º)
// ============================================================================

export interface PfTriggerInput {
  /** Quantidade de imóveis distintos locados no ano-calendário anterior (`N_prev`). */
  previousYearProperties: number;
  /** Receita bruta total de locação no ano-calendário anterior em reais (`R_prev`). */
  previousYearRevenue: number;
  /** Quantidade de imóveis distintos locados no ano-calendário corrente (`N_curr`). */
  currentYearProperties: number;
  /** Receita bruta acumulada de locação no ano-calendário corrente em reais (`R_curr`). */
  currentYearRevenue: number;
  /** Fator IPCA acumulado desde jan/2025 (ex.: `1.0892`). */
  ipcaFactor: number;
}

export type PfTriggerReason =
  | "NONE"
  | "PREVIOUS_YEAR_EXCEEDED"
  | "CURRENT_YEAR_SURGE_20PCT"
  | "BOTH";

export interface PfTriggerResult {
  isPfTaxpayerIbsCbs: boolean;
  triggeredByPreviousYear: boolean;
  triggeredByCurrentYearSurge: boolean;
  triggerReason: PfTriggerReason;
  status: PfTriggerStatus;
  thresholdProperties: number;
  thresholdRevenueAnnual: number;
  surgeThresholdRevenueAnnual: number;
  /** Razão `currentYearRevenue / thresholdRevenueAnnual` (decimal). */
  currentYearRevenueRatio: number;
  /** Razão `previousYearRevenue / thresholdRevenueAnnual` (decimal). */
  previousYearRevenueRatio: number;
  /** Mensagem explicativa pronta para exibição na UI e PDF. */
  message: string;
}

// ============================================================================
// Módulo B — CBS + IBS por Imóvel
// ============================================================================

export interface PropertyIbsCbsInput {
  /** Ano-calendário da apuração (ex.: `2027`..`2033`). */
  year: number;
  /** Cenário do IVA para 2029–2033 (padrão `"BASE"`). */
  scenario?: IvaScenario;
  /** Fator IPCA acumulado desde jan/2025. */
  ipcaFactor: number;
  /** Modalidade de locação do imóvel. */
  rentalType: PropertyRentalType;
  /** Aluguel/diárias brutas mensais em reais (BRL). */
  monthlyRentGross: number;
  /** Taxa de limpeza mensal cobrada do hóspede em reais (BRL). */
  monthlyCleaningFeeGross?: number;
  /** Fração tributável do imóvel pertencente ao contribuinte (0 a 1; padrão `1`). */
  taxableFraction?: number;
  /** Se o contribuinte é sujeito à CBS/IBS (PF enquadrada ou PJ/Holding). Padrão `true`. */
  isTaxpayer?: boolean;
  /** Despesas para apuração de crédito CBS/IBS. */
  creditableExpenses?: CreditableExpense[];
  /** Override opcional do valor mensal de crédito CBS/IBS em reais (BRL). */
  monthlyCreditOverride?: number;
  /** Alíquota de crédito padrão para fornecedor Simples Nacional (padrão `0.02`). */
  simplesCreditRate?: number;
}

export interface PropertyIbsCbsResult {
  year: number;
  scenario: IvaScenario;
  rentalType: PropertyRentalType;
  isTaxpayer: boolean;
  taxableFraction: number;
  /** Base bruta elegível total do imóvel (100%) em reais/mês. */
  grossEligibleBase: number;
  /** Base bruta proporcional à fração tributável em reais/mês. */
  proportionalGrossBase: number;
  /** Redutor Social aplicado (já proporcional à fração tributável) em reais/mês. */
  socialReducerApplied: number;
  /** Base líquida de cálculo (`>= 0`) em reais/mês. */
  netTaxableBase: number;
  /** Alíquota nominal padrão do ano (CBS + IBS). */
  standardRate: number;
  /** Alíquota efetiva após redução setorial (70% longa / 40% temporada). */
  effectiveRate: number;
  /** Débito bruto de CBS/IBS antes de créditos em reais/mês. */
  grossDebit: number;
  /** Créditos de CBS/IBS apurados (já proporcionais à fração tributável) em reais/mês. */
  credits: number;
  /** IBS/CBS líquido a recolher (`>= 0`) em reais/mês. */
  netTaxMonthly: number;
  /** IBS/CBS líquido anualizado (`netTaxMonthly * 12`) em reais/ano. */
  netTaxAnnual: number;
}

// ============================================================================
// Módulo C — IRPF 2026/2027 (Lei 15.270/2025), Carnê-Leão e IRPFM
// ============================================================================

export interface IrpfMonthlyOptions {
  /**
   * Quando `true`, aplica o desconto simplificado mensal de R$ 607,20 se for
   * superior às `legalDeductions` informadas. Padrão `false` (para preservar a
   * aplicação direta sobre a base líquida do Carnê-Leão).
   */
  useSimplifiedDiscount?: boolean;
  /** Deduções legais mensais da PF (INSS, dependentes, pensão) em reais (BRL). */
  legalDeductions?: number;
}

export interface IrpfMonthlyBreakdown {
  grossTaxableIncome: number;
  deductionApplied: number;
  usedSimplifiedDiscount: boolean;
  calculationBase: number;
  tableTax: number;
  law15270Reducer: number;
  finalTax: number;
  effectiveRate: number;
}

export interface CarneLeaoAuditWarning {
  code: "CLEANER_PF_NOT_DEDUCTIBLE" | "LINEN_NOT_DEDUCTIBLE" | "RENOVATION_NOT_DEDUCTIBLE";
  amountMonthly: number;
  message: string;
}

export interface CarneLeaoInput {
  /** Receita bruta mensal de aluguéis/diárias recebidas de PF em reais (BRL). */
  monthlyRentGross: number;
  /** Taxa de limpeza mensal cobrada do hóspede em reais (BRL). */
  monthlyCleaningFeeGross?: number;
  /** IPTU mensal pago pelo locador em reais (BRL). */
  monthlyIptu?: number;
  /** Condomínio mensal pago pelo locador em reais (BRL). */
  monthlyCondo?: number;
  /** Taxa de administração / comissão Airbnb mensal em reais (BRL). */
  monthlyPlatformOrAdminFee?: number;
  /** Contas (água, luz, gás, internet) do imóvel locado pagas pelo locador em reais (BRL). */
  monthlyUtilities?: number;
  /** Gastos com diarista avulsa PF (não dedutível; gera alerta). */
  monthlyCleanerPf?: number;
  /** Gastos com enxoval (não dedutível; gera alerta). */
  monthlyLinenAndSupplies?: number;
  /** Gastos com reforma/mobília (não dedutível; gera alerta). */
  monthlyRenovationFurniture?: number;
  /** Outra renda tributável mensal da PF (salário, pró-labore, consultoria) em reais (BRL). */
  otherMonthlyTaxableIncome?: number;
  /** Opções de desconto simplificado no cálculo do IRPF. */
  irpfOptions?: IrpfMonthlyOptions;
}

export interface CarneLeaoResult {
  grossRentalRevenueMonthly: number;
  allowedDeductionsMonthly: number;
  nonDeductibleReportedMonthly: number;
  rentalTaxableBaseMonthly: number;
  /** DARF 0190 calculado isoladamente sobre a base do aluguel (reais/mês). */
  isolatedDarf0190Monthly: number;
  /** IRPF mensal sobre a outra renda sem os aluguéis (reais/mês). */
  irpfWithoutRentalMonthly: number;
  /** IRPF mensal combinado (outra renda + base do aluguel) (reais/mês). */
  irpfWithRentalMonthly: number;
  /** IRPF marginal real causado pelos aluguéis (reais/mês). */
  marginalIrpfMonthly: number;
  /** IRPF marginal anual (`marginalIrpfMonthly * 12`) (reais/ano). */
  marginalIrpfAnnual: number;
  /** DARF 0190 acumulado no ano (`isolatedDarf0190Monthly * 12`) (reais/ano). */
  isolatedDarf0190Annual: number;
  /** Diferença a pagar (ou restituir se negativo) na Declaração Anual (reais/ano). */
  annualAdjustmentDifference: number;
  /** Alertas automáticos de risco de malha fina. */
  auditWarnings: CarneLeaoAuditWarning[];
}

export interface IrpfmInput {
  /** Renda global anual sujeita ao piso mínimo (salários + aluguéis líquidos PF + dividendos) em reais. */
  annualGlobalIncome: number;
  /** IRPF já pago na PF ao longo do ano (retido na fonte + Carnê-Leão + ajuste) em reais. */
  annualIrpfPaid: number;
  /** IRRF de 10% retido na fonte sobre dividendos mensais > R$ 50.000 da mesma PJ (soma anual) em reais. */
  annualDividendIrrfWithheld?: number;
  /** Crédito redutor de bitributação PJ (trava de teto combinado de 34% — Lei 15.270/2025) em reais. */
  pjDoubleTaxationCredit?: number;
}

export interface IrpfmResult {
  annualGlobalIncome: number;
  minimumRate: number;
  minimumFloorTax: number;
  totalCreditsAndTaxesPaid: number;
  /** Complemento de IRPFM a pagar sem aplicação da trava de teto PJ (cenário padrão conservador). */
  complementStandard: number;
  /** Complemento de IRPFM considerando o crédito redutor de bitributação PJ informado. */
  complementWithCapCredit: number;
}

// ============================================================================
// Módulo D — Comparativo PF × Holding Patrimonial (Lucro Presumido)
// ============================================================================

export interface HoldingCostsConfig {
  /** Contabilidade mensal da Holding em reais (padrão `600`). */
  monthlyAccountingFee?: number;
  /** Custo único de abertura + certificado digital em reais (padrão `3500`). */
  setupAndCertificateCost?: number;
  /** Alíquota de ITBI na integralização dos imóveis (decimal; padrão `0.03`). */
  itbiRate?: number;
  /** Alíquota estimada de registro em cartório (decimal; padrão `0.01`). */
  notaryRegistryRate?: number;
  /**
   * Override opcional do custo total de transição (abertura + ITBI + cartório) em reais.
   * Útil para simulações rápidas quando o valor venal não é detalhado por imóvel.
   */
  transitionCostOverride?: number;
  /** Percentual do lucro distribuível sacado mensalmente pelo sócio (0 a 1; padrão `1`). */
  dividendDistributionRatio?: number;
  /** Crédito mensal de CBS/IBS exclusivo da PJ quando difere da PF (opcional). */
  pjMonthlyIbsCbsCreditOverride?: number;
  /** Alíquota de crédito padrão para fornecedor Simples Nacional (padrão `0.02`). */
  simplesCreditRate?: number;
}

export interface HoldingMonthlyTaxesResult {
  grossRevenueMonthly: number;
  presumedBaseIrpj: number;
  irpjBase: number;
  irpjAdditional: number;
  irpjTotal: number;
  csll: number;
  irpjCsllTotal: number;
  ibsCbsNet: number;
  accountingFee: number;
  /** Soma dos tributos + contabilidade recorrente da PJ (reais/mês). */
  totalRecurringCostMonthly: number;
  /** Lucro contábil/caixa disponível para distribuição mensal (reais/mês). */
  distributableProfitMonthly: number;
  /** Dividendo efetivamente sacado no mês (reais/mês). */
  dividendWithdrawnMonthly: number;
  /** IRRF de 10% sobre dividendos mensais > R$ 50.000 da mesma PJ (reais/mês). */
  dividendIrrfMonthly: number;
}

export interface HoldingYearlyProjection {
  year: number;
  scenario: IvaScenario;
  grossRevenueAnnual: number;
  pf: {
    isTaxpayerIbsCbs: boolean;
    irpfMarginalAnnual: number;
    ibsCbsAnnual: number;
    irpfmComplementAnnual: number;
    totalCostAnnual: number;
    totalCostMonthly: number;
    effectiveBurdenRate: number;
  };
  holding: {
    irpjCsllAnnual: number;
    ibsCbsAnnual: number;
    accountingAnnual: number;
    dividendIrrfAnnual: number;
    irpfmComplementAnnual: number;
    totalCostAnnual: number;
    totalCostMonthly: number;
    effectiveBurdenRate: number;
  };
  /** Economia anual da Holding frente à PF (`pf.totalCostAnnual - holding.totalCostAnnual`). Negativo = Holding é mais cara. */
  annualSavingsWithHolding: number;
  /** Economia acumulada de 2027 até este ano (antes do custo único de transição). */
  cumulativeOperationalSavings: number;
  /** Economia líquida acumulada descontando o custo único de transição (ITBI + cartório + abertura). */
  cumulativeNetSavingsAfterTransition: number;
}

export type HoldingVerdictCode =
  | "STAY_PF"
  | "OPEN_HOLDING"
  | "WAIT_FOR_FUTURE_YEAR";

export interface ComparePfVsHoldingInput {
  properties: PropertyInput[];
  /** Outra renda tributável mensal da PF (salário, pró-labore, etc.) em reais. */
  otherMonthlyTaxableIncome: number;
  /** Fator IPCA acumulado desde jan/2025. */
  ipcaFactor: number;
  /** Cenário do IVA para 2029–2033 (padrão `"BASE"`). */
  scenario?: IvaScenario;
  /**
   * Estado do gatilho PF no ano-base (opcional). Se omitido, é inferido a partir do
   * portfólio informado assumindo ano anterior equivalente ao portfólio atual.
   */
  pfTriggerOverride?: PfTriggerResult;
  /** Custos operacionais e de transição da Holding. */
  holdingConfig?: HoldingCostsConfig;
  /** Anos a projetar (padrão `[2027, 2028, 2029, 2030, 2031, 2032, 2033]`). */
  years?: number[];
  /** Opções de IRPF mensal. */
  irpfOptions?: IrpfMonthlyOptions;
}

export interface ComparePfVsHoldingResult {
  scenario: IvaScenario;
  ipcaFactor: number;
  pfTrigger: PfTriggerResult;
  totalPortfolioMarketValue: number;
  transitionCosts: {
    setupAndCertificate: number;
    itbi: number;
    notaryRegistry: number;
    totalTransitionCost: number;
  };
  year2027: HoldingYearlyProjection;
  year2033: HoldingYearlyProjection;
  projections: HoldingYearlyProjection[];
  /** Economia operacional acumulada em todos os anos projetados (sem descontar transição). */
  totalOperationalSavings2027To2033: number;
  /** Economia líquida acumulada em 2027–2033 já descontando ITBI + cartório + abertura. */
  totalNetSavings2027To2033: number;
  /** Payback em anos com base na economia anual de 2027 (`null` se Holding não economiza em 2027). */
  paybackYears2027: number | null;
  /** Payback em meses com base na economia anual de 2027 (`null` se Holding não economiza em 2027). */
  paybackMonths2027: number | null;
  /** Primeiro ano em que a Holding passa a ter custo operacional anual menor que a PF (`null` se nunca). */
  firstAdvantageousYear: number | null;
  verdict: HoldingVerdictCode;
  verdictHeadline: string;
  verdictExplanation: string;
}

// ============================================================================
// Módulo E — 90d × 91d, Divisão entre Cônjuges, Markup e Art. 487
// ============================================================================

export interface Stay91PropertyComparison {
  propertyId: string;
  propertyName: string;
  shortStayGrossMonthly: number;
  longTermGrossMonthly: number;
  shortStayIbsCbsMonthly: number;
  longTermIbsCbsMonthly: number;
  ibsCbsMonthlySavings: number;
  shortStayNetCashMonthly: number;
  longTermNetCashMonthly: number;
  netCashDifferenceMonthly: number;
  /**
   * Ponto de Indiferença: desconto percentual máximo (decimal, ex.: `0.18` = 18%) que o
   * proprietário pode conceder na receita bruta de > 90 dias para manter o MESMO lucro líquido.
   */
  indifferenceDiscountRate: number;
}

export interface Simulate90vs91DaysInput {
  properties: PropertyInput[];
  /** IDs dos imóveis a converter para longa duração (> 90d). Se omitido, converte todos os `SHORT_STAY`. */
  propertyIdsToConvert?: string[];
  /** Desconto esperado na receita bruta ao migrar para > 90d (decimal, ex.: `0.15` = -15%; padrão `0`). */
  expectedGrossDiscountRate?: number;
  /** Redução esperada nas despesas operacionais mensais (ex.: menos faxina/taxa plataforma) em decimal (padrão `0`). */
  expectedOperatingExpenseReductionRate?: number;
  /** Alíquota marginal de IR (PF ou IRPJ+CSLL na PJ) aplicável ao resultado (decimal; padrão `0.275`). */
  marginalIncomeTaxRate?: number;
  /** Se o contribuinte recolhe CBS/IBS (PF enquadrada ou PJ). Padrão `true`. */
  isIbsCbsTaxpayer?: boolean;
  /** Ano de referência (padrão `2027`). */
  year?: number;
  /** Cenário IVA (padrão `"BASE"`). */
  scenario?: IvaScenario;
  /** Fator IPCA acumulado. */
  ipcaFactor: number;
}

export interface Simulate90vs91DaysResult {
  year: number;
  scenario: IvaScenario;
  convertedCount: number;
  totalShortStayIbsCbsMonthly: number;
  totalLongTermIbsCbsMonthly: number;
  totalIbsCbsMonthlySavings: number;
  totalIbsCbsAnnualSavings: number;
  totalShortStayNetCashMonthly: number;
  totalLongTermNetCashMonthly: number;
  totalNetCashDifferenceMonthly: number;
  /** Ponto de indiferença consolidado do conjunto convertido (decimal). */
  portfolioIndifferenceDiscountRate: number;
  perProperty: Stay91PropertyComparison[];
}

export interface SpouseProfile {
  name?: string;
  /** Outra renda tributável mensal do cônjuge (salário, pró-labore) em reais. */
  otherMonthlyTaxableIncome: number;
  /** Quantidade de imóveis particulares extras que este cônjuge já possui fora do portfólio compartilhado. */
  extraPrivatePropertiesCount?: number;
  /** Receita anual de imóveis particulares extras fora do portfólio compartilhado em reais. */
  extraPrivateAnnualRevenue?: number;
  /** Força o status de contribuinte CBS/IBS deste cônjuge (útil para cenários como 4B). */
  forceIsTaxpayerIbsCbs?: boolean;
}

export interface SimulateSpouseSplitInput {
  properties: PropertyInput[];
  spouseA: SpouseProfile;
  spouseB: SpouseProfile;
  /** Ano de referência (padrão `2027`). */
  year?: number;
  /** Cenário IVA (padrão `"BASE"`). */
  scenario?: IvaScenario;
  /** Fator IPCA acumulado. */
  ipcaFactor: number;
  /** Opções de IRPF mensal. */
  irpfOptions?: IrpfMonthlyOptions;
}

export interface SpouseCpfSummary {
  label: "CPF_A" | "CPF_B";
  propertiesCount: number;
  annualGrossRevenue: number;
  trigger: PfTriggerResult;
  ibsCbsMonthly: number;
  ibsCbsAnnual: number;
  irpfMarginalMonthly: number;
  irpfMarginalAnnual: number;
  totalTaxAnnual: number;
}

export interface SpouseSplitResult {
  year: number;
  scenario: IvaScenario;
  /** Linha de base: 100% dos imóveis concentrados no CPF A. */
  baselineSingleCpf: {
    cpfA: SpouseCpfSummary;
    totalTaxAnnual: number;
    ibsCbsAnnual: number;
  };
  /** Modo A — Copropriedade / Comunhão de Bens 50%/50% (Art. 263 §3º LC 214/2025). */
  modeACoOwnership: {
    cpfA: SpouseCpfSummary;
    cpfB: SpouseCpfSummary;
    combinedIbsCbsMonthly: number;
    combinedIbsCbsAnnual: number;
    combinedIrpfMarginalAnnual: number;
    combinedTotalTaxAnnual: number;
    annualSavingsVsBaseline: number;
    ibsCbsAnnualSavingsVsBaseline: number;
  };
  /** Modo B — Titularidade Individual / Usufruto Exclusivo (alocação otimizada buscando <= 3 imóveis por CPF). */
  modeBIndividualOwnership: {
    cpfAPropertyIds: string[];
    cpfBPropertyIds: string[];
    cpfA: SpouseCpfSummary;
    cpfB: SpouseCpfSummary;
    combinedIbsCbsMonthly: number;
    combinedIbsCbsAnnual: number;
    combinedIrpfMarginalAnnual: number;
    combinedTotalTaxAnnual: number;
    annualSavingsVsBaseline: number;
    ibsCbsAnnualSavingsVsBaseline: number;
  };
  /** Alerta jurídico obrigatório (LC 214/2025 Art. 263 §3º + regime de bens). */
  legalWarning: string;
}

export interface DailyMarkupInput {
  /** Diária atual cobrada do hóspede em reais (BRL). */
  currentDailyRate: number;
  /** Taxa percentual da plataforma (ex.: `0.15` para 15% do Airbnb). */
  platformFeeRate: number;
  /**
   * Alíquota efetiva de CBS/IBS aplicável (decimal).
   * Se omitida, é calculada automaticamente a partir de `year`, `scenario` e `rentalType`.
   */
  effectiveIbsCbsRate?: number;
  /** Ano de referência quando `effectiveIbsCbsRate` não é fornecida (padrão `2027`). */
  year?: number;
  /** Cenário IVA (padrão `"BASE"`). */
  scenario?: IvaScenario;
  /** Modalidade de locação (padrão `"SHORT_STAY"`). */
  rentalType?: PropertyRentalType;
  /** Alíquota marginal de IR sobre o lucro líquido (opcional, padrão `0`; ex.: `0.275`). */
  marginalIncomeTaxRate?: number;
}

export interface DailyMarkupResult {
  currentDailyRate: number;
  platformFeeRate: number;
  effectiveIbsCbsRate: number;
  marginalIncomeTaxRate: number;
  /** Lucro líquido por diária antes da CBS/IBS (em reais). */
  baselineNetPerDaily: number;
  /** Nova diária necessária para preservar o mesmo lucro líquido (em reais). */
  newDailyRate: number;
  /** Acréscimo absoluto em reais por diária. */
  absoluteIncrease: number;
  /** Reajuste percentual necessário (decimal; ex.: `0.08005` = +8,01%). */
  percentageIncreaseRate: number;
}

export interface Art487Input {
  /** Valor mensal do aluguel em reais (BRL). */
  monthlyRent: number;
  /** Modalidade do contrato (`RESIDENTIAL_LONG` tem Redutor Social; `COMMERCIAL` não tem). */
  rentalType: "RESIDENTIAL_LONG" | "COMMERCIAL";
  /** Data de assinatura do contrato no formato `YYYY-MM-DD`. */
  contractStartDate: string;
  /** Data de término do contrato no formato `YYYY-MM-DD`. */
  contractEndDate: string;
  /** Fator IPCA acumulado (usado no Redutor Social para contratos residenciais). */
  ipcaFactor: number;
  /** Cenário IVA para 2029–2033 (padrão `"BASE"`). */
  scenario?: IvaScenario;
  /** Crédito mensal médio estimado de CBS/IBS no regime regular em reais (padrão `0`). */
  monthlyRegularCredits?: number;
  /** Contrato registrado em cartório / elegível até 31/12/2025 (apenas informativo/elegibilidade). */
  isRegisteredBeforeDeadline?: boolean;
}

export interface Art487YearlyDetail {
  year: number;
  monthsInYear: number;
  art487Monthly: number;
  art487Annual: number;
  regularEffectiveRate: number;
  regularMonthly: number;
  regularAnnual: number;
  /** Diferença anual (`regularAnnual - art487Annual`). Positivo = Art. 487 é mais barato neste ano. */
  art487SavingsInYear: number;
}

export type Art487Verdict = "AVOID_ART487" | "CONSIDER_ART487" | "INELIGIBLE";

export interface Art487Result {
  isEligible: boolean;
  totalMonthsEvaluated: number;
  art487MonthlyTax: number;
  art487TotalTax: number;
  regularAverageMonthlyTax: number;
  regularTotalTax: number;
  /** Economia total ao optar pelo Art. 487 (`regularTotalTax - art487TotalTax`). Negativo = prejuízo. */
  netSavingsWithArt487: number;
  /** Percentual de diferença do Art. 487 em relação ao Regime Regular (positivo = mais caro). */
  art487CostDiffRate: number;
  verdict: Art487Verdict;
  warningMessage: string;
  yearlyBreakdown: Art487YearlyDetail[];
}

// ============================================================================
// Orquestrador Completo — `runFullSimulation`
// ============================================================================

export interface FullSimulationInput {
  /** Carteira de imóveis do proprietário. */
  properties: PropertyInput[];
  /** Outra renda tributável mensal da PF (salário/pró-labore) em reais. */
  otherMonthlyTaxableIncome: number;
  /** Fator IPCA acumulado desde jan/2025 (padrão referência dez/2026: `1.0892`). */
  ipcaFactor: number;
  /** Ano-base da foto principal (padrão `2027`). */
  referenceYear?: number;
  /** Cenário IVA 2029–2033 (padrão `"BASE"`). */
  scenario?: IvaScenario;
  /** Dados explícitos do ano anterior/corrente para o gatilho Art. 251 (opcional; se omitido, deriva do portfólio). */
  pfTriggerInput?: Partial<PfTriggerInput>;
  /** Configurações da Holding Patrimonial. */
  holdingConfig?: HoldingCostsConfig;
  /** Configurações do simulador 90d × 91d. */
  stay91Config?: {
    propertyIdsToConvert?: string[];
    expectedGrossDiscountRate?: number;
    expectedOperatingExpenseReductionRate?: number;
  };
  /** Dados opcionais do cônjuge para ativar a simulação Modo A + Modo B. */
  spouseSimulation?: {
    spouseA?: Partial<SpouseProfile>;
    spouseB: SpouseProfile;
  };
  /** Parâmetros opcionais da calculadora de Markup de Diária. */
  markupInput?: DailyMarkupInput;
  /** Parâmetros opcionais do comparador Art. 487. */
  art487Input?: Art487Input;
  /** Opções de IRPF mensal. */
  irpfOptions?: IrpfMonthlyOptions;
}

export interface FullSimulationResult {
  engineVersion: string;
  referenceYear: number;
  scenario: IvaScenario;
  thresholds: IndexedThresholds;
  ratesForReferenceYear: IvaYearRates;
  pfTrigger: PfTriggerResult;
  ibsCbsByProperty: PropertyIbsCbsResult[];
  ibsCbsTotalMonthly: number;
  ibsCbsTotalAnnual: number;
  carneLeao: CarneLeaoResult;
  holdingComparison: ComparePfVsHoldingResult;
  stay91Simulation: Simulate90vs91DaysResult;
  spouseSplit: SpouseSplitResult | null;
  dailyMarkup: DailyMarkupResult | null;
  art487: Art487Result | null;
}
