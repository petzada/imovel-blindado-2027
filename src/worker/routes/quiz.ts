import {
  type HoldingVerdictCode,
  type PfTriggerStatus,
  type PropertyInput,
  type PropertyRentalType,
  runFullSimulation,
} from "@imovelblindado/tax-engine";
import { and, desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { createDb, emailLogs, ipcaHistory, quizSessions } from "../db";
import type { Env } from "../env";
import {
  buildUnsubscribeUrl,
  emailRecipientKey,
  renderQuizResultEmail,
  TEMPLATE_QUIZ_RESULT_FULL,
} from "../lib/email-templates";
import { type FetchLike, sendEmail } from "../lib/millionsend";
import { runInWaitUntil, sendMetaCapiEvent } from "../lib/tracking-capi";
import { verifyTurnstileToken } from "../lib/turnstile";
import { createIpRateLimitMiddleware } from "../middleware/rate-limit";
import type { AppBindings } from "../middleware/require-auth";
import {
  FALLBACK_IPCA_CUMULATIVE_FACTOR,
  FALLBACK_IPCA_REFERENCE_MONTH,
} from "./cron-ipca";

export const QUIZ_SESSION_COOKIE = "ib_quiz";
const QUIZ_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 dias
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ---------------------------------------------------------------------------
// Tipos públicos do contrato do Quiz (6 etapas — Doc 04 §1)
// ---------------------------------------------------------------------------

export const QUIZ_PROPERTY_RANGES = [
  "1_2",
  "3",
  "4_6",
  "7_PLUS",
  "ALREADY_PJ",
] as const;
export type QuizPropertyRange = (typeof QUIZ_PROPERTY_RANGES)[number];

export const QUIZ_ANNUAL_REVENUE_RANGES = [
  "UP_TO_150K",
  "150K_TO_260K",
  "260K_TO_400K",
  "ABOVE_400K",
] as const;
export type QuizAnnualRevenueRange = (typeof QUIZ_ANNUAL_REVENUE_RANGES)[number];

export const QUIZ_RENTAL_PROFILES = [
  "SHORT_STAY",
  "MIXED",
  "LONG_TERM",
] as const;
export type QuizRentalProfile = (typeof QUIZ_RENTAL_PROFILES)[number];

export const QUIZ_OTHER_INCOME_RANGES = [
  "NONE",
  "UP_TO_7350",
  "ABOVE_7350",
  "ABOVE_600K_YEAR",
] as const;
export type QuizOtherIncomeRange = (typeof QUIZ_OTHER_INCOME_RANGES)[number];

export const QUIZ_DECLARATION_STATUSES = [
  "CARNE_LEAO_MONTHLY",
  "ANNUAL_OR_ACCOUNTANT",
  "NOT_STRUCTURED",
] as const;
export type QuizDeclarationStatus = (typeof QUIZ_DECLARATION_STATUSES)[number];

export interface QuizAnswers {
  /** Etapa 1: Quantos imóveis distintos no mesmo CPF (ou já PJ/Holding). */
  propertyRange?: QuizPropertyRange;
  /** Etapa 2: Faturamento bruto anual aproximado (diárias + taxa de limpeza). */
  annualRevenueRange?: QuizAnnualRevenueRange;
  /** Etapa 3: Perfil predominante das locações. */
  rentalProfile?: QuizRentalProfile;
  /** Etapa 4: Outra fonte de renda tributável na PF. */
  otherIncomeRange?: QuizOtherIncomeRange;
  /** Etapa 5: Como declara hoje as receitas de Airbnb/temporada. */
  declarationStatus?: QuizDeclarationStatus;
  /** Etapa 6: E-mail do lead (obrigatório na etapa 6; sem nome nem WhatsApp). */
  email?: string;
}

export interface QuizUtmInput {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
}

export interface PreDiagnosis {
  ipcaReferenceMonth: string;
  ipcaFactor: number;
  assumedInputs: {
    propertyCount: number;
    alreadyUsesPj: boolean;
    annualRevenueBrl: number;
    monthlyRevenueBrl: number;
    rentalProfile: QuizRentalProfile;
    otherMonthlyIncomeBrl: number;
  };
  pfTrigger: {
    status: PfTriggerStatus;
    isPfTaxpayerIbsCbs: boolean;
    thresholdRevenueAnnual: number;
    surgeThresholdRevenueAnnual: number;
    socialReducerMonthly: number;
    revenueRatio: number;
    message: string;
  };
  estimatedIbsCbs: {
    year2027Annual: number;
    year2027Monthly: number;
    year2033Annual: number;
    year2033Monthly: number;
    effectiveRate2027: number;
    effectiveRate2033: number;
  };
  pfVsHolding: {
    year2027: {
      pfTotalAnnual: number;
      pfTotalMonthly: number;
      pfEffectiveRate: number;
      holdingTotalAnnual: number;
      holdingTotalMonthly: number;
      holdingEffectiveRate: number;
      annualSavingsWithHolding: number;
    };
    year2033: {
      pfTotalAnnual: number;
      pfTotalMonthly: number;
      pfEffectiveRate: number;
      holdingTotalAnnual: number;
      holdingTotalMonthly: number;
      holdingEffectiveRate: number;
      annualSavingsWithHolding: number;
    };
    yearlyProjection: Array<{
      year: number;
      pfIbsCbsAnnual: number;
      pfTotalAnnual: number;
      holdingIbsCbsAnnual: number;
      holdingTotalAnnual: number;
      annualSavingsWithHolding: number;
    }>;
    totalOperationalSavings2027To2033: number;
    totalNetSavings2027To2033: number;
    transitionCostEstimated: number;
    bestOptionSavings2027Annual: number;
    bestOptionSavings2027To2033: number;
    firstAdvantageousYear: number | null;
  };
  recommendation: {
    verdict: HoldingVerdictCode;
    headline: string;
    summary: string;
    highlights: string[];
  };
}

export interface QuizSessionResponse {
  quizSessionId: string;
  step: number;
  completed: boolean;
  preDiagnosis: PreDiagnosis | null;
  leadEventId: string | null;
}

export interface QuizRouteDeps {
  fetchImpl?: FetchLike;
  now?: () => number;
}

// ---------------------------------------------------------------------------
// Tabelas de valores representativos documentados (faixa -> valor numérico)
// ---------------------------------------------------------------------------

export const PROPERTY_RANGE_REPRESENTATIVE: Record<
  QuizPropertyRange,
  { count: number; alreadyUsesPj: boolean }
> = {
  "1_2": { count: 2, alreadyUsesPj: false },
  "3": { count: 3, alreadyUsesPj: false },
  "4_6": { count: 5, alreadyUsesPj: false },
  "7_PLUS": { count: 8, alreadyUsesPj: false },
  ALREADY_PJ: { count: 4, alreadyUsesPj: true },
};

export const ANNUAL_REVENUE_REPRESENTATIVE_BRL: Record<
  QuizAnnualRevenueRange,
  number
> = {
  UP_TO_150K: 120_000,
  "150K_TO_260K": 216_000,
  "260K_TO_400K": 336_000,
  ABOVE_400K: 540_000,
};

export const OTHER_INCOME_REPRESENTATIVE_MONTHLY_BRL: Record<
  QuizOtherIncomeRange,
  number
> = {
  NONE: 0,
  UP_TO_7350: 6_000,
  ABOVE_7350: 15_000,
  ABOVE_600K_YEAR: 55_000,
};

/** Fração estimada da receita bruta de Short-Stay atribuível à taxa de limpeza. */
export const DEFAULT_SHORT_STAY_CLEANING_SHARE = 0.12;

interface StoredQuizAnswers {
  answers: QuizAnswers;
  currentStep: number;
  completedAt?: number;
  leadEventId?: string;
  // Campos compatíveis com `provisioning.ts` (migração automática quiz -> properties)
  propertyCount?: number;
  annualRevenueBrl?: number;
  monthlyRevenueBrl?: number;
  rentalType?: PropertyRentalType;
  properties?: Array<{
    name: string;
    rentalType: PropertyRentalType;
    monthlyGrossCents: number;
    monthlyCleaningFeeCents: number;
  }>;
}

interface StoredComputedPreview {
  leadEventId: string | null;
  preDiagnosis: PreDiagnosis;
}

const PROPERTY_RANGE_SET = new Set<string>(QUIZ_PROPERTY_RANGES);
const ANNUAL_REVENUE_SET = new Set<string>(QUIZ_ANNUAL_REVENUE_RANGES);
const RENTAL_PROFILE_SET = new Set<string>(QUIZ_RENTAL_PROFILES);
const OTHER_INCOME_SET = new Set<string>(QUIZ_OTHER_INCOME_RANGES);
const DECLARATION_STATUS_SET = new Set<string>(QUIZ_DECLARATION_STATUSES);

const ALLOWED_ANSWER_KEYS = new Set<string>([
  "propertyRange",
  "annualRevenueRange",
  "rentalProfile",
  "otherIncomeRange",
  "declarationStatus",
  "email",
]);

/** Campos legados removidos do formulário de captura: ignorados silenciosamente e nunca persistidos. */
const IGNORED_LEGACY_ANSWER_KEYS = new Set<string>([
  "name",
  "phone",
  "whatsapp",
]);

function parseCookieMap(cookieHeader: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        map.set(key, decodeURIComponent(val));
      } catch {
        map.set(key, val);
      }
    }
  }
  return map;
}

function buildQuizCookieHeader(env: Env, requestUrl: string, id: string): string {
  const isHttps =
    requestUrl.startsWith("https://") ||
    (env.BETTER_AUTH_URL ?? "").startsWith("https://");
  const attrs = [
    `${QUIZ_SESSION_COOKIE}=${encodeURIComponent(id)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${QUIZ_COOKIE_MAX_AGE_SECONDS}`,
    ...(isHttps ? ["Secure"] : []),
  ];
  return attrs.join("; ");
}

function getClientIp(headers: Headers): string | undefined {
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    undefined
  );
}

function cleanOptionalString(
  raw: unknown,
  maxLength: number,
  fieldName: string,
  issues: string[],
): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    issues.push(`${fieldName} deve ser string`);
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) {
    issues.push(`${fieldName} excede ${maxLength} caracteres`);
    return undefined;
  }
  return trimmed;
}

function validateAnswersPatch(
  raw: unknown,
  issues: string[],
): QuizAnswers {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.push("answers deve ser um objeto");
    return {};
  }

  const obj = raw as Record<string, unknown>;
  const patch: QuizAnswers = {};

  for (const key of Object.keys(obj)) {
    if (!ALLOWED_ANSWER_KEYS.has(key) && !IGNORED_LEGACY_ANSWER_KEYS.has(key)) {
      issues.push(`answers.${key} não é um campo permitido`);
    }
  }

  if (obj.propertyRange !== undefined) {
    if (
      typeof obj.propertyRange !== "string" ||
      !PROPERTY_RANGE_SET.has(obj.propertyRange)
    ) {
      issues.push(
        `answers.propertyRange deve ser um de: ${QUIZ_PROPERTY_RANGES.join(", ")}`,
      );
    } else {
      patch.propertyRange = obj.propertyRange as QuizPropertyRange;
    }
  }

  if (obj.annualRevenueRange !== undefined) {
    if (
      typeof obj.annualRevenueRange !== "string" ||
      !ANNUAL_REVENUE_SET.has(obj.annualRevenueRange)
    ) {
      issues.push(
        `answers.annualRevenueRange deve ser um de: ${QUIZ_ANNUAL_REVENUE_RANGES.join(", ")}`,
      );
    } else {
      patch.annualRevenueRange =
        obj.annualRevenueRange as QuizAnnualRevenueRange;
    }
  }

  if (obj.rentalProfile !== undefined) {
    if (
      typeof obj.rentalProfile !== "string" ||
      !RENTAL_PROFILE_SET.has(obj.rentalProfile)
    ) {
      issues.push(
        `answers.rentalProfile deve ser um de: ${QUIZ_RENTAL_PROFILES.join(", ")}`,
      );
    } else {
      patch.rentalProfile = obj.rentalProfile as QuizRentalProfile;
    }
  }

  if (obj.otherIncomeRange !== undefined) {
    if (
      typeof obj.otherIncomeRange !== "string" ||
      !OTHER_INCOME_SET.has(obj.otherIncomeRange)
    ) {
      issues.push(
        `answers.otherIncomeRange deve ser um de: ${QUIZ_OTHER_INCOME_RANGES.join(", ")}`,
      );
    } else {
      patch.otherIncomeRange = obj.otherIncomeRange as QuizOtherIncomeRange;
    }
  }

  if (obj.declarationStatus !== undefined) {
    if (
      typeof obj.declarationStatus !== "string" ||
      !DECLARATION_STATUS_SET.has(obj.declarationStatus)
    ) {
      issues.push(
        `answers.declarationStatus deve ser um de: ${QUIZ_DECLARATION_STATUSES.join(", ")}`,
      );
    } else {
      patch.declarationStatus =
        obj.declarationStatus as QuizDeclarationStatus;
    }
  }

  if (obj.email !== undefined && obj.email !== null && obj.email !== "") {
    if (typeof obj.email !== "string") {
      issues.push("answers.email deve ser string");
    } else {
      const normalizedEmail = obj.email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(normalizedEmail) || normalizedEmail.length > 180) {
        issues.push("answers.email inválido");
      } else {
        patch.email = normalizedEmail;
      }
    }
  }

  return patch;
}

function validateUtm(raw: unknown, issues: string[]): QuizUtmInput {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    issues.push("utm deve ser um objeto");
    return {};
  }
  const obj = raw as Record<string, unknown>;
  return {
    source: cleanOptionalString(obj.source, 200, "utm.source", issues),
    medium: cleanOptionalString(obj.medium, 200, "utm.medium", issues),
    campaign: cleanOptionalString(obj.campaign, 200, "utm.campaign", issues),
    content: cleanOptionalString(obj.content, 200, "utm.content", issues),
    term: cleanOptionalString(obj.term, 200, "utm.term", issues),
  };
}

function parseStoredAnswers(rawJson: string): StoredQuizAnswers {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const nestedAnswers =
        parsed.answers &&
        typeof parsed.answers === "object" &&
        !Array.isArray(parsed.answers)
          ? (parsed.answers as QuizAnswers)
          : {};
      return {
        answers: nestedAnswers,
        currentStep:
          typeof parsed.currentStep === "number" &&
          Number.isInteger(parsed.currentStep)
            ? parsed.currentStep
            : 1,
        completedAt:
          typeof parsed.completedAt === "number"
            ? parsed.completedAt
            : undefined,
        leadEventId:
          typeof parsed.leadEventId === "string"
            ? parsed.leadEventId
            : undefined,
      };
    }
  } catch {
    // Fallback vazio
  }
  return { answers: {}, currentStep: 1 };
}

function parseStoredPreview(rawJson: string | null): StoredComputedPreview | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Partial<StoredComputedPreview>;
    if (parsed && parsed.preDiagnosis) {
      return {
        leadEventId:
          typeof parsed.leadEventId === "string" ? parsed.leadEventId : null,
        preDiagnosis: parsed.preDiagnosis,
      };
    }
  } catch {
    // Ignora JSON malformado
  }
  return null;
}

function buildRepresentativeProperties(answers: QuizAnswers): {
  properties: PropertyInput[];
  propertyCount: number;
  alreadyUsesPj: boolean;
  annualRevenueBrl: number;
  monthlyRevenueBrl: number;
  rentalProfile: QuizRentalProfile;
  otherMonthlyIncomeBrl: number;
  provisioningProperties: NonNullable<StoredQuizAnswers["properties"]>;
  primaryRentalType: PropertyRentalType;
} {
  const propertyRange = answers.propertyRange ?? "3";
  const annualRevenueRange = answers.annualRevenueRange ?? "150K_TO_260K";
  const rentalProfile = answers.rentalProfile ?? "SHORT_STAY";
  const otherIncomeRange = answers.otherIncomeRange ?? "ABOVE_7350";

  const { count: propertyCount, alreadyUsesPj } =
    PROPERTY_RANGE_REPRESENTATIVE[propertyRange];
  const annualRevenueBrl = ANNUAL_REVENUE_REPRESENTATIVE_BRL[annualRevenueRange];
  const monthlyRevenueBrl = Math.round((annualRevenueBrl / 12) * 100) / 100;
  const otherMonthlyIncomeBrl =
    OTHER_INCOME_REPRESENTATIVE_MONTHLY_BRL[otherIncomeRange];

  const perPropertyMonthlyTotal = monthlyRevenueBrl / propertyCount;
  const shortStayCount =
    rentalProfile === "SHORT_STAY"
      ? propertyCount
      : rentalProfile === "LONG_TERM"
        ? 0
        : Math.ceil(propertyCount / 2);

  const properties: PropertyInput[] = [];
  const provisioningProperties: NonNullable<StoredQuizAnswers["properties"]> = [];

  for (let i = 0; i < propertyCount; i++) {
    const isShortStay = i < shortStayCount;
    const rentalType: PropertyRentalType = isShortStay
      ? "SHORT_STAY"
      : "RESIDENTIAL_LONG";

    const cleaningMonthly = isShortStay
      ? Math.round(perPropertyMonthlyTotal * DEFAULT_SHORT_STAY_CLEANING_SHARE * 100) /
        100
      : 0;
    const rentMonthly =
      Math.round((perPropertyMonthlyTotal - cleaningMonthly) * 100) / 100;

    const name = isShortStay
      ? `Imóvel Temporada ${i + 1} (Quiz)`
      : `Imóvel Longa Duração ${i + 1} (Quiz)`;

    properties.push({
      id: `quiz-prop-${i + 1}`,
      name,
      rentalType,
      monthlyRentGross: rentMonthly,
      monthlyCleaningFeeGross: cleaningMonthly,
    });

    provisioningProperties.push({
      name,
      rentalType,
      monthlyGrossCents: Math.round(rentMonthly * 100),
      monthlyCleaningFeeCents: Math.round(cleaningMonthly * 100),
    });
  }

  return {
    properties,
    propertyCount,
    alreadyUsesPj,
    annualRevenueBrl,
    monthlyRevenueBrl,
    rentalProfile,
    otherMonthlyIncomeBrl,
    provisioningProperties,
    primaryRentalType:
      rentalProfile === "LONG_TERM" ? "RESIDENTIAL_LONG" : "SHORT_STAY",
  };
}

/**
 * Calcula o Pré-Diagnóstico Parcial usando exclusivamente `@imovelblindado/tax-engine`.
 * Zero fórmula fiscal duplicada fora do motor.
 */
export function computeQuizPreDiagnosis(
  answers: QuizAnswers,
  ipca: { referenceMonth: string; cumulativeFactor: number },
): PreDiagnosis {
  const rep = buildRepresentativeProperties(answers);

  const simulation = runFullSimulation({
    properties: rep.properties,
    otherMonthlyTaxableIncome: rep.otherMonthlyIncomeBrl,
    ipcaFactor: ipca.cumulativeFactor,
    referenceYear: 2027,
    scenario: "BASE",
  });

  const y2027 = simulation.holdingComparison.year2027;
  const y2033 = simulation.holdingComparison.year2033;

  // Se já opera via PJ/Holding, a carga CBS/IBS aplicável vem da coluna holding do motor;
  // caso contrário, vem da coluna PF (que é 0 quando não enquadrado no Art. 251).
  const ibsCbs2027Annual = rep.alreadyUsesPj
    ? y2027.holding.ibsCbsAnnual
    : y2027.pf.ibsCbsAnnual;
  const ibsCbs2033Annual = rep.alreadyUsesPj
    ? y2033.holding.ibsCbsAnnual
    : y2033.pf.ibsCbsAnnual;

  const ibsCbs2027Monthly = Math.round((ibsCbs2027Annual / 12) * 100) / 100;
  const ibsCbs2033Monthly = Math.round((ibsCbs2033Annual / 12) * 100) / 100;

  const effectiveRate2027 =
    rep.annualRevenueBrl > 0
      ? Math.round((ibsCbs2027Annual / rep.annualRevenueBrl) * 10_000) / 10_000
      : 0;
  const effectiveRate2033 =
    rep.annualRevenueBrl > 0
      ? Math.round((ibsCbs2033Annual / rep.annualRevenueBrl) * 10_000) / 10_000
      : 0;

  const highlights: string[] = [];
  if (rep.alreadyUsesPj) {
    highlights.push(
      "Na PJ/Holding, a CBS+IBS incide desde o 1º imóvel (sem isenção do Art. 251).",
    );
  } else if (simulation.pfTrigger.isPfTaxpayerIbsCbs) {
    highlights.push(
      "Seu perfil estimado cruza o gatilho do Art. 251 (> 3 imóveis e receita acima do teto IPCA).",
    );
  } else if (simulation.pfTrigger.status === "YELLOW") {
    highlights.push(
      "Você está na zona de atenção do gatilho Art. 251: qualquer imóvel extra ou alta na receita dispara a CBS/IBS.",
    );
  } else {
    highlights.push(
      "Pelo perfil informado, você permanece abaixo do gatilho PF da CBS/IBS em 2027 — abrir Holding sem simular pode aumentar seu imposto.",
    );
  }

  if (rep.rentalProfile === "SHORT_STAY" || rep.rentalProfile === "MIXED") {
    highlights.push(
      "Em locações até 90 dias (Art. 253), a alíquota efetiva de CBS+IBS é o dobro da longa duração e sem Redutor Social; além disso, a taxa de limpeza soma no teto e no Carnê-Leão.",
    );
  }

  if (answers.declarationStatus === "NOT_STRUCTURED") {
    highlights.push(
      "Atenção ao cruzamento de dados e ao Carnê-Leão mensal (DARF 0190): diarista avulsa e enxoval não são dedutíveis.",
    );
  }

  return {
    ipcaReferenceMonth: ipca.referenceMonth,
    ipcaFactor: ipca.cumulativeFactor,
    assumedInputs: {
      propertyCount: rep.propertyCount,
      alreadyUsesPj: rep.alreadyUsesPj,
      annualRevenueBrl: rep.annualRevenueBrl,
      monthlyRevenueBrl: rep.monthlyRevenueBrl,
      rentalProfile: rep.rentalProfile,
      otherMonthlyIncomeBrl: rep.otherMonthlyIncomeBrl,
    },
    pfTrigger: {
      status: rep.alreadyUsesPj ? "RED" : simulation.pfTrigger.status,
      isPfTaxpayerIbsCbs: rep.alreadyUsesPj
        ? true
        : simulation.pfTrigger.isPfTaxpayerIbsCbs,
      thresholdRevenueAnnual: simulation.thresholds.pfThresholdRevenueAnnual,
      surgeThresholdRevenueAnnual:
        simulation.thresholds.pfSurgeThresholdRevenueAnnual,
      socialReducerMonthly: simulation.thresholds.socialReducerMonthly,
      revenueRatio: simulation.pfTrigger.currentYearRevenueRatio,
      message: rep.alreadyUsesPj
        ? "Operação via PJ/Holding é contribuinte de CBS+IBS desde o 1º imóvel (LC 214/2025)."
        : simulation.pfTrigger.message,
    },
    estimatedIbsCbs: {
      year2027Annual: ibsCbs2027Annual,
      year2027Monthly: ibsCbs2027Monthly,
      year2033Annual: ibsCbs2033Annual,
      year2033Monthly: ibsCbs2033Monthly,
      effectiveRate2027,
      effectiveRate2033,
    },
    pfVsHolding: {
      year2027: {
        pfTotalAnnual: y2027.pf.totalCostAnnual,
        pfTotalMonthly: y2027.pf.totalCostMonthly,
        pfEffectiveRate: y2027.pf.effectiveBurdenRate,
        holdingTotalAnnual: y2027.holding.totalCostAnnual,
        holdingTotalMonthly: y2027.holding.totalCostMonthly,
        holdingEffectiveRate: y2027.holding.effectiveBurdenRate,
        annualSavingsWithHolding: y2027.annualSavingsWithHolding,
      },
      year2033: {
        pfTotalAnnual: y2033.pf.totalCostAnnual,
        pfTotalMonthly: y2033.pf.totalCostMonthly,
        pfEffectiveRate: y2033.pf.effectiveBurdenRate,
        holdingTotalAnnual: y2033.holding.totalCostAnnual,
        holdingTotalMonthly: y2033.holding.totalCostMonthly,
        holdingEffectiveRate: y2033.holding.effectiveBurdenRate,
        annualSavingsWithHolding: y2033.annualSavingsWithHolding,
      },
      yearlyProjection: simulation.holdingComparison.projections.map((p) => ({
        year: p.year,
        pfIbsCbsAnnual: p.pf.ibsCbsAnnual,
        pfTotalAnnual: p.pf.totalCostAnnual,
        holdingIbsCbsAnnual: p.holding.ibsCbsAnnual,
        holdingTotalAnnual: p.holding.totalCostAnnual,
        annualSavingsWithHolding: p.annualSavingsWithHolding,
      })),
      totalOperationalSavings2027To2033:
        simulation.holdingComparison.totalOperationalSavings2027To2033,
      totalNetSavings2027To2033:
        simulation.holdingComparison.totalNetSavings2027To2033,
      transitionCostEstimated:
        simulation.holdingComparison.transitionCosts.totalTransitionCost,
      bestOptionSavings2027Annual: Math.abs(y2027.annualSavingsWithHolding),
      bestOptionSavings2027To2033: Math.abs(
        simulation.holdingComparison.totalOperationalSavings2027To2033,
      ),
      firstAdvantageousYear:
        simulation.holdingComparison.firstAdvantageousYear,
    },
    recommendation: {
      verdict: simulation.holdingComparison.verdict,
      headline: simulation.holdingComparison.verdictHeadline,
      summary: simulation.holdingComparison.verdictExplanation,
      highlights,
    },
  };
}

export function createQuizRoutes(deps: QuizRouteDeps = {}) {
  const routes = new Hono<AppBindings>();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  const quizRateLimit = createIpRateLimitMiddleware(
    (env) => env.QUIZ_RATE_LIMITER,
    "quiz",
  );
  routes.use("/api/quiz/*", quizRateLimit);

  // -------------------------------------------------------------------------
  // GET /api/quiz/session
  // -------------------------------------------------------------------------
  routes.get("/api/quiz/session", async (c) => {
    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const sessionId = cookies.get(QUIZ_SESSION_COOKIE)?.trim();
    if (!sessionId) {
      return c.json({ code: "QUIZ_SESSION_NOT_FOUND" }, 404);
    }

    const db = createDb(c.env.DB);
    const row = (
      await db
        .select()
        .from(quizSessions)
        .where(eq(quizSessions.id, sessionId))
        .limit(1)
    )[0];

    if (!row) {
      return c.json({ code: "QUIZ_SESSION_NOT_FOUND" }, 404);
    }

    const stored = parseStoredAnswers(row.answersJson);
    const preview = parseStoredPreview(row.computedPreviewJson);
    const completed = Boolean(preview && stored.completedAt);

    return c.json({
      quizSessionId: row.id,
      step: stored.currentStep,
      completed,
      answers: stored.answers,
      preDiagnosis: preview?.preDiagnosis ?? null,
      leadEventId: preview?.leadEventId ?? stored.leadEventId ?? null,
    });
  });

  // -------------------------------------------------------------------------
  // POST /api/quiz/session
  // -------------------------------------------------------------------------
  routes.post("/api/quiz/session", async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json(
          { code: "VALIDATION_ERROR", issues: ["Corpo JSON inválido"] },
          400,
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400,
      );
    }

    const issues: string[] = [];
    const step = body.step;
    if (
      typeof step !== "number" ||
      !Number.isInteger(step) ||
      step < 1 ||
      step > 6
    ) {
      issues.push("step deve ser um inteiro entre 1 e 6");
    }

    const answersPatch =
      body.answers === undefined && step === 6 && typeof body.email === "string"
        ? {}
        : validateAnswersPatch(body.answers, issues);

    // Aceita também `email` na raiz na etapa 6 (além de `answers.email`)
    if (
      answersPatch.email === undefined &&
      body.email !== undefined &&
      body.email !== null &&
      body.email !== ""
    ) {
      if (typeof body.email !== "string") {
        issues.push("email deve ser string");
      } else {
        const normalizedRootEmail = body.email.trim().toLowerCase();
        if (
          !EMAIL_REGEX.test(normalizedRootEmail) ||
          normalizedRootEmail.length > 180
        ) {
          issues.push("email inválido");
        } else {
          answersPatch.email = normalizedRootEmail;
        }
      }
    }

    const utm = validateUtm(body.utm, issues);
    const fbpInput = cleanOptionalString(body.fbp, 200, "fbp", issues);
    const fbcInput = cleanOptionalString(body.fbc, 200, "fbc", issues);
    const gclidInput = cleanOptionalString(body.gclid, 200, "gclid", issues);
    const eventSourceUrl = cleanOptionalString(
      body.eventSourceUrl,
      500,
      "eventSourceUrl",
      issues,
    );

    if (issues.length > 0) {
      return c.json({ code: "VALIDATION_ERROR", issues }, 400);
    }

    const validStep = step as number;
    const clientIp = getClientIp(c.req.raw.headers);

    if (validStep === 6) {
      const turnstileToken =
        typeof body.turnstileToken === "string"
          ? body.turnstileToken
          : c.req.header("cf-turnstile-response");
      const turnstile = await verifyTurnstileToken(
        turnstileToken,
        clientIp,
        c.env.TURNSTILE_SECRET_KEY,
        c.env,
        fetchImpl,
      );
      if (!turnstile.ok) {
        return c.json(
          {
            code: "TURNSTILE_FAILED",
            errorCodes: turnstile.errorCodes ?? ["verification-failed"],
          },
          400,
        );
      }
    }

    const db = createDb(c.env.DB);
    const nowMs = now();
    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const cookieSessionId = cookies.get(QUIZ_SESSION_COOKIE)?.trim();

    let existingRow: typeof quizSessions.$inferSelect | undefined;
    if (cookieSessionId) {
      existingRow = (
        await db
          .select()
          .from(quizSessions)
          .where(eq(quizSessions.id, cookieSessionId))
          .limit(1)
      )[0];
    }

    const existingStored = existingRow
      ? parseStoredAnswers(existingRow.answersJson)
      : { answers: {}, currentStep: 1 };
    const existingPreview = existingRow
      ? parseStoredPreview(existingRow.computedPreviewJson)
      : null;

    const mergedAnswers: QuizAnswers = {
      ...existingStored.answers,
      ...answersPatch,
    };
    // Garante que campos legados (name/phone/whatsapp) nunca sejam persistidos
    delete (mergedAnswers as Record<string, unknown>).name;
    delete (mergedAnswers as Record<string, unknown>).phone;
    delete (mergedAnswers as Record<string, unknown>).whatsapp;

    const effectiveEmail =
      mergedAnswers.email ?? existingRow?.email?.trim().toLowerCase() ?? null;

    if (validStep === 6) {
      // O Pré-Diagnóstico só é calculado com as 5 respostas reais (nada de
      // valores-padrão silenciosos no motor fiscal).
      const missingSteps: string[] = [];
      if (!mergedAnswers.propertyRange) missingSteps.push("answers.propertyRange (etapa 1)");
      if (!mergedAnswers.annualRevenueRange) missingSteps.push("answers.annualRevenueRange (etapa 2)");
      if (!mergedAnswers.rentalProfile) missingSteps.push("answers.rentalProfile (etapa 3)");
      if (!mergedAnswers.otherIncomeRange) missingSteps.push("answers.otherIncomeRange (etapa 4)");
      if (!mergedAnswers.declarationStatus) missingSteps.push("answers.declarationStatus (etapa 5)");
      if (missingSteps.length > 0) {
        return c.json(
          {
            code: "VALIDATION_ERROR",
            issues: missingSteps.map((f) => `${f} é obrigatório para concluir a etapa 6`),
          },
          400,
        );
      }
      if (!effectiveEmail || !EMAIL_REGEX.test(effectiveEmail)) {
        return c.json(
          {
            code: "VALIDATION_ERROR",
            issues: [
              "answers.email válido é obrigatório para concluir a etapa 6",
            ],
          },
          400,
        );
      }
      mergedAnswers.email = effectiveEmail;
    }

    const hasAllFiveAnswers = Boolean(
      mergedAnswers.propertyRange &&
        mergedAnswers.annualRevenueRange &&
        mergedAnswers.rentalProfile &&
        mergedAnswers.otherIncomeRange &&
        mergedAnswers.declarationStatus,
    );
    const isCompletingStep5 = validStep === 5 && hasAllFiveAnswers;
    const isCompletingWithEmail = validStep === 6 && Boolean(effectiveEmail);
    const alreadyCompleted = Boolean(existingPreview?.preDiagnosis);
    const completed =
      alreadyCompleted || isCompletingStep5 || isCompletingWithEmail;

    let preDiagnosis: PreDiagnosis | null =
      existingPreview?.preDiagnosis ?? null;
    let leadEventId: string | null =
      existingPreview?.leadEventId ?? existingStored.leadEventId ?? null;
    let shouldDispatchLeadCapi = false;

    if (completed && hasAllFiveAnswers) {
      const latestIpcaRow = (
        await db
          .select()
          .from(ipcaHistory)
          .orderBy(desc(ipcaHistory.yearMonth))
          .limit(1)
      )[0];
      const ipca = {
        referenceMonth:
          latestIpcaRow?.yearMonth ?? FALLBACK_IPCA_REFERENCE_MONTH,
        cumulativeFactor:
          latestIpcaRow?.cumulativeFactor ?? FALLBACK_IPCA_CUMULATIVE_FACTOR,
      };
      preDiagnosis = computeQuizPreDiagnosis(mergedAnswers, ipca);
    }

    // ID da sessão definido antes da gravação: o event_id do Lead é
    // determinístico `lead_{quizSessionId}` (Doc 06 §1 — deduplicação Pixel ↔ CAPI)
    // e só é emitido quando há captura de e-mail explícita (etapa 6 opcional).
    const sessionId = existingRow?.id ?? crypto.randomUUID();
    if (isCompletingWithEmail && !leadEventId) {
      leadEventId = `lead_${sessionId}`;
      shouldDispatchLeadCapi = true;
    }

    const rep = buildRepresentativeProperties(mergedAnswers);
    const nextStep = Math.max(existingStored.currentStep, validStep);
    const nextStoredAnswers: StoredQuizAnswers = {
      answers: mergedAnswers,
      currentStep: nextStep,
      ...(completed
        ? { completedAt: existingStored.completedAt ?? nowMs }
        : {}),
      ...(leadEventId ? { leadEventId } : {}),
      propertyCount: rep.propertyCount,
      annualRevenueBrl: rep.annualRevenueBrl,
      monthlyRevenueBrl: rep.monthlyRevenueBrl,
      rentalType: rep.primaryRentalType,
      properties: rep.provisioningProperties,
    };

    const nextComputedPreviewJson = preDiagnosis
      ? JSON.stringify({
          leadEventId: leadEventId ?? null,
          preDiagnosis,
        } satisfies StoredComputedPreview)
      : existingRow?.computedPreviewJson ?? null;

    // First-touch attribution: só grava UTMs/fbp/fbc/gclid se ainda não houver valor salvo.
    const resolvedFbp =
      existingRow?.fbp || fbpInput || cookies.get("_fbp")?.trim() || null;
    const resolvedFbc =
      existingRow?.fbc || fbcInput || cookies.get("_fbc")?.trim() || null;
    const resolvedGclid = existingRow?.gclid || gclidInput || null;

    const resolvedUtmSource = existingRow?.utmSource || utm.source || null;
    const resolvedUtmMedium = existingRow?.utmMedium || utm.medium || null;
    const resolvedUtmCampaign = existingRow?.utmCampaign || utm.campaign || null;
    const resolvedUtmContent = existingRow?.utmContent || utm.content || null;
    const resolvedUtmTerm = existingRow?.utmTerm || utm.term || null;

    if (existingRow) {
      const updateValues = {
        email: effectiveEmail,
        phone: null,
        utmSource: resolvedUtmSource,
        utmMedium: resolvedUtmMedium,
        utmCampaign: resolvedUtmCampaign,
        utmContent: resolvedUtmContent,
        utmTerm: resolvedUtmTerm,
        fbp: resolvedFbp,
        fbc: resolvedFbc,
        gclid: resolvedGclid,
        answersJson: JSON.stringify(nextStoredAnswers),
        computedPreviewJson: nextComputedPreviewJson,
      };
      if (shouldDispatchLeadCapi) {
        // Claim atômico do Lead: só quem gravar o primeiro leadEventId dispara a
        // CAPI (dois POSTs simultâneos da etapa 6 não geram 2 Leads).
        const claimed = await db
          .update(quizSessions)
          .set(updateValues)
          .where(
            and(
              eq(quizSessions.id, sessionId),
              sql`json_extract(${quizSessions.computedPreviewJson}, '$.leadEventId') IS NULL`,
            ),
          )
          .returning({ id: quizSessions.id });
        if (claimed.length === 0) {
          shouldDispatchLeadCapi = false;
          const winner = (
            await db
              .select()
              .from(quizSessions)
              .where(eq(quizSessions.id, sessionId))
              .limit(1)
          )[0];
          const winnerPreview = parseStoredPreview(
            winner?.computedPreviewJson ?? null,
          );
          if (winnerPreview) {
            leadEventId = winnerPreview.leadEventId;
            preDiagnosis = winnerPreview.preDiagnosis;
          }
        }
      } else {
        await db
          .update(quizSessions)
          .set(updateValues)
          .where(eq(quizSessions.id, sessionId));
      }
    } else {
      await db.insert(quizSessions).values({
        id: sessionId,
        email: effectiveEmail,
        phone: null,
        utmSource: resolvedUtmSource,
        utmMedium: resolvedUtmMedium,
        utmCampaign: resolvedUtmCampaign,
        utmContent: resolvedUtmContent,
        utmTerm: resolvedUtmTerm,
        fbp: resolvedFbp,
        fbc: resolvedFbc,
        gclid: resolvedGclid,
        answersJson: JSON.stringify(nextStoredAnswers),
        computedPreviewJson: nextComputedPreviewJson,
        convertedUserId: null,
        createdAt: nowMs,
      });
    }

    c.header(
      "Set-Cookie",
      buildQuizCookieHeader(c.env, c.req.url, sessionId),
      { append: true },
    );

    if (shouldDispatchLeadCapi && leadEventId && effectiveEmail) {
      const userAgent = c.req.header("user-agent") ?? undefined;
      const sourceUrl = eventSourceUrl || c.req.header("referer") || undefined;

      runInWaitUntil(
        c,
        sendMetaCapiEvent(
          c.env,
          {
            eventName: "Lead",
            eventId: leadEventId,
            eventSourceUrl: sourceUrl,
            userData: {
              email: effectiveEmail,
              clientIpAddress: clientIp ?? null,
              clientUserAgent: userAgent ?? null,
              fbp: resolvedFbp,
              fbc: resolvedFbc,
            },
            customData: {
              currency: "BRL",
              value: 0,
              contentName: "quiz_web2app_r1",
            },
          },
          fetchImpl,
        ),
      );
    }

    // E-mail "Seu resultado completo" 1x via MillionSend (claim atômico em email_logs)
    if (completed && preDiagnosis && effectiveEmail) {
      const recipientKey = emailRecipientKey(effectiveEmail);
      let claimedResultEmail = false;
      try {
        await db.insert(emailLogs).values({
          recipientKey,
          templateKey: TEMPLATE_QUIZ_RESULT_FULL,
          millionsendId: null,
          sentAt: nowMs,
        });
        claimedResultEmail = true;
      } catch {
        // Já enviado anteriormente para este e-mail -> não reenvia
        claimedResultEmail = false;
      }

      if (claimedResultEmail) {
        const baseUrl = (
          c.env.BETTER_AUTH_URL?.trim() || new URL(c.req.url).origin
        ).replace(/\/$/, "");
        const resultUrl = `${baseUrl}/checkout`;
        const diagnosisSnapshot = preDiagnosis;
        const emailSnapshot = effectiveEmail;

        runInWaitUntil(
          c,
          (async () => {
            try {
              const unsubscribeUrl = await buildUnsubscribeUrl(
                c.env,
                emailSnapshot,
              );
              const rendered = renderQuizResultEmail({
                ipcaReferenceMonth: diagnosisSnapshot.ipcaReferenceMonth,
                ipcaFactor: diagnosisSnapshot.ipcaFactor,
                assumedInputs: diagnosisSnapshot.assumedInputs,
                pfTrigger: diagnosisSnapshot.pfTrigger,
                estimatedIbsCbs: diagnosisSnapshot.estimatedIbsCbs,
                pfVsHolding: diagnosisSnapshot.pfVsHolding,
                recommendation: diagnosisSnapshot.recommendation,
                resultUrl,
                unsubscribeUrl,
              });
              const sent = await sendEmail(
                c.env,
                {
                  to: emailSnapshot,
                  subject: rendered.subject,
                  html: rendered.html,
                  text: rendered.text,
                  idempotencyKey: `quiz-result:${sessionId}`,
                },
                fetchImpl,
              );
              await db
                .update(emailLogs)
                .set({ millionsendId: sent.id })
                .where(
                  and(
                    eq(emailLogs.recipientKey, recipientKey),
                    eq(emailLogs.templateKey, TEMPLATE_QUIZ_RESULT_FULL),
                  ),
                );
            } catch (err) {
              console.error(
                "[quiz] falha ao enviar e-mail de resultado completo",
                err instanceof Error ? err.message : String(err),
              );
              try {
                await db
                  .delete(emailLogs)
                  .where(
                    and(
                      eq(emailLogs.recipientKey, recipientKey),
                      eq(emailLogs.templateKey, TEMPLATE_QUIZ_RESULT_FULL),
                    ),
                  );
              } catch {
                // Ignora falha ao liberar claim
              }
            }
          })(),
        );
      }
    }

    const response: QuizSessionResponse = {
      quizSessionId: sessionId,
      step: nextStep,
      completed,
      preDiagnosis,
      leadEventId,
    };

    return c.json(response);
  });

  return routes;
}
