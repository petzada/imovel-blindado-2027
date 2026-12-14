import type {
  IrpfMonthlyOptions,
  IvaScenario,
  PropertyInput,
  SimulateSpouseSplitInput,
  SpouseCpfSummary,
  SpouseProfile,
  SpouseSplitResult,
} from "../types.js";
import { clampNonNegative, roundCurrency } from "../utils/rounding.js";
import { calculateCarneLeao } from "./carne-leao.js";
import { calculatePropertyIbsCbs } from "./ibs-cbs.js";
import { evaluatePfTrigger } from "./pf-trigger.js";

const SPOUSE_LEGAL_WARNING =
  "A simples redistribuição no IRPF não altera a titularidade real nem a contagem de imóveis em comunhão parcial/universal. Valide escritura, regime de bens e eventual usufruto/doação (ITCMD) com seu advogado.";

interface AllocatedProperty {
  property: PropertyInput;
  fraction: number;
}

function getPropertyMonthlyGross(property: PropertyInput): number {
  return (
    clampNonNegative(property.monthlyRentGross) +
    (property.rentalType === "SHORT_STAY"
      ? clampNonNegative(property.monthlyCleaningFeeGross ?? 0)
      : 0)
  );
}

/**
 * Avalia um único CPF recebendo uma lista de imóveis (cada um com sua fração ideal).
 */
function evaluateSingleCpf(params: {
  label: "CPF_A" | "CPF_B";
  profile: SpouseProfile;
  allocated: readonly AllocatedProperty[];
  year: number;
  scenario: IvaScenario;
  ipcaFactor: number;
  irpfOptions?: IrpfMonthlyOptions;
}): SpouseCpfSummary {
  const extraCount = Math.max(0, Math.floor(params.profile.extraPrivatePropertiesCount ?? 0));
  const extraAnnualRev = clampNonNegative(params.profile.extraPrivateAnnualRevenue ?? 0);

  // Regra legal: cada imóvel em que o CPF tem fração (> 0) conta como 1 imóvel distinto!
  const portfolioCount = params.allocated.filter((a) => a.fraction > 0).length;
  const totalPropertiesCount = portfolioCount + extraCount;

  const portfolioMonthlyGross = params.allocated.reduce(
    (acc, a) => acc + getPropertyMonthlyGross(a.property) * a.fraction,
    0,
  );
  const totalAnnualGross = portfolioMonthlyGross * 12 + extraAnnualRev;

  const rawTrigger = evaluatePfTrigger({
    previousYearProperties: totalPropertiesCount,
    previousYearRevenue: totalAnnualGross,
    currentYearProperties: totalPropertiesCount,
    currentYearRevenue: totalAnnualGross,
    ipcaFactor: params.ipcaFactor,
  });

  const isTaxpayer =
    params.profile.forceIsTaxpayerIbsCbs !== undefined
      ? params.profile.forceIsTaxpayerIbsCbs
      : rawTrigger.isPfTaxpayerIbsCbs;

  const trigger =
    params.profile.forceIsTaxpayerIbsCbs !== undefined
      ? {
          ...rawTrigger,
          isPfTaxpayerIbsCbs: isTaxpayer,
          status: isTaxpayer ? ("RED" as const) : rawTrigger.status,
        }
      : rawTrigger;

  const ibsCbsMonthlyExact = isTaxpayer
    ? params.allocated.reduce((acc, a) => {
        const res = calculatePropertyIbsCbs({
          year: params.year,
          scenario: params.scenario,
          ipcaFactor: params.ipcaFactor,
          rentalType: a.property.rentalType,
          monthlyRentGross: a.property.monthlyRentGross,
          monthlyCleaningFeeGross: a.property.monthlyCleaningFeeGross,
          taxableFraction: a.fraction,
          isTaxpayer: true,
          creditableExpenses: a.property.creditableExpenses,
          monthlyCreditOverride: a.property.monthlyIbsCbsCreditOverride,
        });
        return acc + res.netTaxMonthly;
      }, 0)
    : 0;

  const carneLeao = calculateCarneLeao({
    monthlyRentGross: params.allocated.reduce(
      (acc, a) => acc + clampNonNegative(a.property.monthlyRentGross) * a.fraction,
      0,
    ),
    monthlyCleaningFeeGross: params.allocated.reduce(
      (acc, a) =>
        acc +
        (a.property.rentalType === "SHORT_STAY"
          ? clampNonNegative(a.property.monthlyCleaningFeeGross ?? 0) * a.fraction
          : 0),
      0,
    ),
    monthlyIptu: params.allocated.reduce(
      (acc, a) => acc + clampNonNegative(a.property.monthlyIptu ?? 0) * a.fraction,
      0,
    ),
    monthlyCondo: params.allocated.reduce(
      (acc, a) => acc + clampNonNegative(a.property.monthlyCondo ?? 0) * a.fraction,
      0,
    ),
    monthlyPlatformOrAdminFee: params.allocated.reduce(
      (acc, a) =>
        acc + clampNonNegative(a.property.monthlyPlatformOrAdminFee ?? 0) * a.fraction,
      0,
    ),
    monthlyUtilities: params.allocated.reduce(
      (acc, a) => acc + clampNonNegative(a.property.monthlyUtilities ?? 0) * a.fraction,
      0,
    ),
    otherMonthlyTaxableIncome: params.profile.otherMonthlyTaxableIncome,
    irpfOptions: params.irpfOptions,
  });

  const ibsCbsAnnualExact = ibsCbsMonthlyExact * 12;
  const totalTaxAnnualExact = ibsCbsAnnualExact + carneLeao.marginalIrpfAnnual;

  return {
    label: params.label,
    propertiesCount: totalPropertiesCount,
    annualGrossRevenue: roundCurrency(totalAnnualGross),
    trigger,
    ibsCbsMonthly: roundCurrency(ibsCbsMonthlyExact),
    ibsCbsAnnual: roundCurrency(ibsCbsAnnualExact),
    irpfMarginalMonthly: carneLeao.marginalIrpfMonthly,
    irpfMarginalAnnual: carneLeao.marginalIrpfAnnual,
    totalTaxAnnual: roundCurrency(totalTaxAnnualExact),
  };
}

/**
 * Encontra a alocação ótima de imóveis individuais (`100% CPF A` ou `100% CPF B`)
 * minimizando o imposto anual combinado (IBS/CBS + IRPF marginal).
 */
function optimizeIndividualAllocation(params: {
  properties: readonly PropertyInput[];
  spouseA: SpouseProfile;
  spouseB: SpouseProfile;
  year: number;
  scenario: IvaScenario;
  ipcaFactor: number;
  irpfOptions?: IrpfMonthlyOptions;
}): {
  cpfAPropertyIds: string[];
  cpfBPropertyIds: string[];
  cpfA: SpouseCpfSummary;
  cpfB: SpouseCpfSummary;
} {
  const n = params.properties.length;

  const evaluateMask = (assignToB: readonly boolean[]) => {
    const allocA: AllocatedProperty[] = [];
    const allocB: AllocatedProperty[] = [];
    const idsA: string[] = [];
    const idsB: string[] = [];

    for (let i = 0; i < n; i++) {
      const prop = params.properties[i]!;
      if (assignToB[i]) {
        allocB.push({ property: prop, fraction: 1 });
        idsB.push(prop.id);
      } else {
        allocA.push({ property: prop, fraction: 1 });
        idsA.push(prop.id);
      }
    }

    const cpfA = evaluateSingleCpf({
      label: "CPF_A",
      profile: params.spouseA,
      allocated: allocA,
      year: params.year,
      scenario: params.scenario,
      ipcaFactor: params.ipcaFactor,
      irpfOptions: params.irpfOptions,
    });
    const cpfB = evaluateSingleCpf({
      label: "CPF_B",
      profile: params.spouseB,
      allocated: allocB,
      year: params.year,
      scenario: params.scenario,
      ipcaFactor: params.ipcaFactor,
      irpfOptions: params.irpfOptions,
    });

    return {
      cpfAPropertyIds: idsA,
      cpfBPropertyIds: idsB,
      cpfA,
      cpfB,
      combinedTax: cpfA.totalTaxAnnual + cpfB.totalTaxAnnual,
    };
  };

  if (n <= 12) {
    let best = evaluateMask(new Array<boolean>(n).fill(false));
    const totalMasks = 1 << n;
    for (let mask = 1; mask < totalMasks; mask++) {
      const assignToB = new Array<boolean>(n);
      for (let bit = 0; bit < n; bit++) {
        assignToB[bit] = ((mask >> bit) & 1) === 1;
      }
      const candidate = evaluateMask(assignToB);
      if (candidate.combinedTax < best.combinedTax) {
        best = candidate;
      }
    }
    return best;
  }

  const sortedIndices = params.properties
    .map((p, idx) => ({ idx, gross: getPropertyMonthlyGross(p) }))
    .sort((a, b) => b.gross - a.gross);

  const maskTop3InB = new Array<boolean>(n).fill(false);
  const maxFreeInB = Math.max(0, 3 - (params.spouseB.extraPrivatePropertiesCount ?? 0));
  for (let i = 0; i < Math.min(maxFreeInB, sortedIndices.length); i++) {
    maskTop3InB[sortedIndices[i]!.idx] = true;
  }

  const maskTop3InA = new Array<boolean>(n).fill(true);
  const maxFreeInA = Math.max(0, 3 - (params.spouseA.extraPrivatePropertiesCount ?? 0));
  for (let i = 0; i < Math.min(maxFreeInA, sortedIndices.length); i++) {
    maskTop3InA[sortedIndices[i]!.idx] = false;
  }

  const maskBalanced = new Array<boolean>(n).fill(false);
  let sumA = 0;
  let sumB = 0;
  for (const item of sortedIndices) {
    if (sumA <= sumB) {
      maskBalanced[item.idx] = false;
      sumA += item.gross;
    } else {
      maskBalanced[item.idx] = true;
      sumB += item.gross;
    }
  }

  const candidates = [
    evaluateMask(maskTop3InB),
    evaluateMask(maskTop3InA),
    evaluateMask(maskBalanced),
  ];
  candidates.sort((a, b) => a.combinedTax - b.combinedTax);
  return candidates[0]!;
}

/**
 * Simulador de Divisão de Portfólio entre Cônjuges nos 2 modos jurídicos reais
 * (LC 214/2025 Art. 263 §3º + Decreto 12.955/2026):
 *
 * - **Modo A (Copropriedade / Comunhão 50%/50%):** cada imóvel conta em AMBOS os CPFs,
 *   a receita divide 50/50, e se apenas 1 cônjuge for contribuinte aplica-se tributação
 *   parcial sobre sua fração ideal com Redutor Social proporcional (`50%`).
 * - **Modo B (Titularidade Individual / Usufruto Exclusivo):** otimiza a alocação de
 *   titularidade `100% CPF A` ou `100% CPF B` buscando manter `<= 3 imóveis` por CPF.
 */
export function simulateSpouseSplit(
  input: SimulateSpouseSplitInput,
): SpouseSplitResult {
  const year = input.year ?? 2027;
  const scenario = input.scenario ?? "BASE";

  // Baseline: 100% no CPF A
  const baselineCpfA = evaluateSingleCpf({
    label: "CPF_A",
    profile: input.spouseA,
    allocated: input.properties.map((property) => ({ property, fraction: 1 })),
    year,
    scenario,
    ipcaFactor: input.ipcaFactor,
    irpfOptions: input.irpfOptions,
  });

  // Modo A — Copropriedade 50% / 50%
  const halfAllocated: AllocatedProperty[] = input.properties.map((property) => ({
    property,
    fraction: 0.5,
  }));

  const modeACpfA = evaluateSingleCpf({
    label: "CPF_A",
    profile: input.spouseA,
    allocated: halfAllocated,
    year,
    scenario,
    ipcaFactor: input.ipcaFactor,
    irpfOptions: input.irpfOptions,
  });
  const modeACpfB = evaluateSingleCpf({
    label: "CPF_B",
    profile: input.spouseB,
    allocated: halfAllocated,
    year,
    scenario,
    ipcaFactor: input.ipcaFactor,
    irpfOptions: input.irpfOptions,
  });

  const modeACombinedIbsCbsMonthly = roundCurrency(
    modeACpfA.ibsCbsMonthly + modeACpfB.ibsCbsMonthly,
  );
  const modeACombinedIbsCbsAnnual = roundCurrency(
    modeACpfA.ibsCbsAnnual + modeACpfB.ibsCbsAnnual,
  );
  const modeACombinedIrpfAnnual = roundCurrency(
    modeACpfA.irpfMarginalAnnual + modeACpfB.irpfMarginalAnnual,
  );
  const modeACombinedTotalAnnual = roundCurrency(
    modeACpfA.totalTaxAnnual + modeACpfB.totalTaxAnnual,
  );

  // Modo B — Titularidade Individual / Usufruto Exclusivo
  const modeBOpt = optimizeIndividualAllocation({
    properties: input.properties,
    spouseA: input.spouseA,
    spouseB: input.spouseB,
    year,
    scenario,
    ipcaFactor: input.ipcaFactor,
    irpfOptions: input.irpfOptions,
  });

  const modeBCombinedIbsCbsMonthly = roundCurrency(
    modeBOpt.cpfA.ibsCbsMonthly + modeBOpt.cpfB.ibsCbsMonthly,
  );
  const modeBCombinedIbsCbsAnnual = roundCurrency(
    modeBOpt.cpfA.ibsCbsAnnual + modeBOpt.cpfB.ibsCbsAnnual,
  );
  const modeBCombinedIrpfAnnual = roundCurrency(
    modeBOpt.cpfA.irpfMarginalAnnual + modeBOpt.cpfB.irpfMarginalAnnual,
  );
  const modeBCombinedTotalAnnual = roundCurrency(
    modeBOpt.cpfA.totalTaxAnnual + modeBOpt.cpfB.totalTaxAnnual,
  );

  return {
    year,
    scenario,
    baselineSingleCpf: {
      cpfA: baselineCpfA,
      totalTaxAnnual: baselineCpfA.totalTaxAnnual,
      ibsCbsAnnual: baselineCpfA.ibsCbsAnnual,
    },
    modeACoOwnership: {
      cpfA: modeACpfA,
      cpfB: modeACpfB,
      combinedIbsCbsMonthly: modeACombinedIbsCbsMonthly,
      combinedIbsCbsAnnual: modeACombinedIbsCbsAnnual,
      combinedIrpfMarginalAnnual: modeACombinedIrpfAnnual,
      combinedTotalTaxAnnual: modeACombinedTotalAnnual,
      annualSavingsVsBaseline: roundCurrency(
        baselineCpfA.totalTaxAnnual - modeACombinedTotalAnnual,
      ),
      ibsCbsAnnualSavingsVsBaseline: roundCurrency(
        baselineCpfA.ibsCbsAnnual - modeACombinedIbsCbsAnnual,
      ),
    },
    modeBIndividualOwnership: {
      cpfAPropertyIds: modeBOpt.cpfAPropertyIds,
      cpfBPropertyIds: modeBOpt.cpfBPropertyIds,
      cpfA: modeBOpt.cpfA,
      cpfB: modeBOpt.cpfB,
      combinedIbsCbsMonthly: modeBCombinedIbsCbsMonthly,
      combinedIbsCbsAnnual: modeBCombinedIbsCbsAnnual,
      combinedIrpfMarginalAnnual: modeBCombinedIrpfAnnual,
      combinedTotalTaxAnnual: modeBCombinedTotalAnnual,
      annualSavingsVsBaseline: roundCurrency(
        baselineCpfA.totalTaxAnnual - modeBCombinedTotalAnnual,
      ),
      ibsCbsAnnualSavingsVsBaseline: roundCurrency(
        baselineCpfA.ibsCbsAnnual - modeBCombinedIbsCbsAnnual,
      ),
    },
    legalWarning: SPOUSE_LEGAL_WARNING,
  };
}
