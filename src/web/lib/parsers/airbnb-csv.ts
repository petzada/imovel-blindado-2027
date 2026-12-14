import Papa from "papaparse";

export type AirbnbRowKind = "RESERVATION" | "ADJUSTMENT" | "RESOLUTION";
export type AirbnbStayClassification = "SHORT_STAY" | "RESIDENTIAL_LONG";
export type AirbnbLocale = "pt-BR" | "en" | "unknown";
export type AirbnbDateFormat = "DMY" | "MDY" | "ISO";

export interface AirbnbParsedReservation {
  rowIndex: number;
  kind: AirbnbRowKind;
  confirmationCode: string | null;
  listing: string;
  startDate: string; // YYYY-MM-DD
  yearMonth: string; // YYYY-MM
  nights: number;
  classification: AirbnbStayClassification;
  grossRentCents: number;
  cleaningFeeCents: number;
  platformFeeCents: number;
  totalGrossCents: number;
  netPayoutCents: number;
}

export interface AirbnbMonthlyAggregate {
  yearMonth: string; // YYYY-MM
  grossRentCents: number;
  cleaningFeeCents: number;
  platformFeeCents: number;
  totalGrossCents: number;
  nightsCount: number;
  staysShortCount: number;
  staysOver90d: number;
  reservationsCount: number;
  distinctListings: string[];
}

export interface AirbnbListingAggregate {
  listing: string;
  grossRentCents: number;
  cleaningFeeCents: number;
  platformFeeCents: number;
  totalGrossCents: number;
  nightsCount: number;
  staysShortCount: number;
  staysOver90d: number;
  reservationsCount: number;
  predominantRentalType: AirbnbStayClassification;
}

export interface AirbnbParseWarning {
  code:
    | "CLEANING_FEE_IMPACT"
    | "ROWS_IGNORED"
    | "OVER_90D_DETECTED"
    | "DATE_FORMAT_AMBIGUOUS"
    | "NEGATIVE_ADJUSTMENT"
    | "MISSING_COLUMNS";
  message: string;
}

export interface AirbnbParseResult {
  localeDetected: AirbnbLocale;
  dateFormatDetected: AirbnbDateFormat;
  distinctListings: string[];
  distinctListingsCount: number;
  reservations: AirbnbParsedReservation[];
  months: AirbnbMonthlyAggregate[];
  byListing: AirbnbListingAggregate[];
  totals: {
    grossRentCents: number;
    cleaningFeeCents: number;
    platformFeeCents: number;
    totalGrossCents: number;
    nightsCount: number;
    staysShortCount: number;
    staysOver90d: number;
    cleaningFeeSharePct: number;
  };
  ignoredRowsCount: number;
  payoutRowsIgnoredCount: number;
  warnings: AirbnbParseWarning[];
}

type ColumnKey =
  | "type"
  | "startDate"
  | "date"
  | "nights"
  | "listing"
  | "confirmationCode"
  | "amount"
  | "grossEarnings"
  | "serviceFee"
  | "cleaningFee";

const HEADER_ALIASES: Record<ColumnKey, { pt: string[]; en: string[] }> = {
  type: {
    pt: ["tipo"],
    en: ["type"],
  },
  startDate: {
    pt: ["data de inicio", "data inicio", "check-in", "checkin"],
    en: ["start date", "check-in", "checkin"],
  },
  date: {
    pt: ["data", "data do pagamento"],
    en: ["date"],
  },
  nights: {
    pt: ["noites", "numero de noites", "qtd noites"],
    en: ["nights", "number of nights"],
  },
  listing: {
    pt: ["anuncio", "imovel", "propriedade"],
    en: ["listing", "property"],
  },
  confirmationCode: {
    pt: ["codigo de confirmacao", "codigo confirmacao"],
    en: ["confirmation code"],
  },
  amount: {
    pt: ["valor", "valor liquido"],
    en: ["amount"],
  },
  grossEarnings: {
    pt: ["ganhos brutos", "receita bruta", "valor bruto"],
    en: ["gross earnings"],
  },
  serviceFee: {
    pt: [
      "taxa de servico",
      "taxa de servico do anfitriao",
      "taxa servico",
      "comissao",
    ],
    en: ["service fee", "host service fee", "host fee"],
  },
  cleaningFee: {
    pt: ["taxa de limpeza", "taxa limpeza", "limpeza"],
    en: ["cleaning fee"],
  },
};

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function resolveColumns(headers: string[]): {
  map: Partial<Record<ColumnKey, string>>;
  locale: AirbnbLocale;
} {
  const map: Partial<Record<ColumnKey, string>> = {};
  let ptHits = 0;
  let enHits = 0;

  for (const originalHeader of headers) {
    const norm = normalizeHeader(originalHeader);
    for (const key of Object.keys(HEADER_ALIASES) as ColumnKey[]) {
      if (map[key]) continue;
      const aliases = HEADER_ALIASES[key];
      if (aliases.pt.includes(norm)) {
        map[key] = originalHeader;
        ptHits++;
        break;
      }
      if (aliases.en.includes(norm)) {
        map[key] = originalHeader;
        enHits++;
        break;
      }
    }
  }

  const locale: AirbnbLocale =
    ptHits > enHits ? "pt-BR" : enHits > ptHits ? "en" : "unknown";

  return { map, locale };
}

/**
 * Converte string monetária PT-BR (`1.234,56`, `-150,00`, `R$ 2.500,00`) ou EN
 * (`1,234.56`, `$2,500.00`) em centavos inteiros.
 */
export function parseMoneyToCents(
  raw: string | number | null | undefined,
  localeHint: AirbnbLocale = "unknown"
): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.round(raw * 100) : 0;
  }
  if (!raw) return 0;
  let cleaned = String(raw)
    .replace(/\u00A0/g, " ")
    .replace(/[R$€£US\s]|BRL|USD|EUR/gi, "")
    .trim();

  if (!cleaned || cleaned === "-" || cleaned === "--") return 0;

  // Parênteses contábeis: (150.00) -> -150.00
  let negative = false;
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    negative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (cleaned.startsWith("-")) {
    negative = true;
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.startsWith("+")) {
    cleaned = cleaned.slice(1).trim();
  }

  // Mantém apenas dígitos, pontos e vírgulas
  cleaned = cleaned.replace(/[^0-9.,]/g, "");
  if (!cleaned) return 0;

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  let normalized: string;

  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // Formato PT-BR: 1.234,56
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      // Formato EN: 1,234.56
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    const afterComma = cleaned.slice(lastComma + 1);
    const commaCount = (cleaned.match(/,/g) ?? []).length;
    if (commaCount === 1 && afterComma.length <= 2) {
      normalized = cleaned.replace(",", ".");
    } else {
      // Separador de milhar EN: 1,200 ou 1,200,000
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (lastDot !== -1) {
    const afterDot = cleaned.slice(lastDot + 1);
    const dotCount = (cleaned.match(/\./g) ?? []).length;
    if (dotCount > 1) {
      // Separador de milhar PT-BR: 1.234.567
      normalized = cleaned.replace(/\./g, "");
    } else if (afterDot.length === 3 && localeHint === "pt-BR") {
      // Ex.: 1.200 em CSV PT-BR sem casas decimais
      normalized = cleaned.replace(/\./g, "");
    } else {
      normalized = cleaned;
    }
  } else {
    normalized = cleaned;
  }

  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) return 0;
  const cents = Math.round(parsed * 100);
  return negative ? -Math.abs(cents) : cents;
}

function expandYear(year: number): number {
  if (year < 100) {
    return year >= 70 ? 1900 + year : 2000 + year;
  }
  return year;
}

function detectDateFormat(
  rawDates: string[],
  localeHint: AirbnbLocale
): { format: AirbnbDateFormat; ambiguous: boolean } {
  let isoCount = 0;
  let dmyUnambiguous = 0;
  let mdyUnambiguous = 0;
  let slashAmbiguous = 0;

  for (const raw of rawDates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(trimmed)) {
      isoCount++;
      continue;
    }

    const match = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
    if (!match) continue;
    const first = Number.parseInt(match[1]!, 10);
    const second = Number.parseInt(match[2]!, 10);

    if (first > 12 && second >= 1 && second <= 12) {
      dmyUnambiguous++;
    } else if (second > 12 && first >= 1 && first <= 12) {
      mdyUnambiguous++;
    } else if (first !== second && first <= 12 && second <= 12) {
      slashAmbiguous++;
    }
  }

  if (isoCount > 0 && dmyUnambiguous === 0 && mdyUnambiguous === 0 && slashAmbiguous === 0) {
    return { format: "ISO", ambiguous: false };
  }
  if (dmyUnambiguous > mdyUnambiguous) {
    return { format: "DMY", ambiguous: false };
  }
  if (mdyUnambiguous > dmyUnambiguous) {
    return { format: "MDY", ambiguous: false };
  }
  const fallback: AirbnbDateFormat = localeHint === "en" ? "MDY" : "DMY";
  return { format: fallback, ambiguous: slashAmbiguous > 0 };
}

function parseDateIso(
  raw: string | undefined,
  format: AirbnbDateFormat
): { isoDate: string; yearMonth: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1]!, 10);
    const month = Number.parseInt(isoMatch[2]!, 10);
    const day = Number.parseInt(isoMatch[3]!, 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const ym = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
    return {
      isoDate: `${ym}-${String(day).padStart(2, "0")}`,
      yearMonth: ym,
    };
  }

  const slashMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (!slashMatch) return null;

  const first = Number.parseInt(slashMatch[1]!, 10);
  const second = Number.parseInt(slashMatch[2]!, 10);
  const year = expandYear(Number.parseInt(slashMatch[3]!, 10));

  let day: number;
  let month: number;
  if (format === "MDY") {
    month = first;
    day = second;
  } else {
    day = first;
    month = second;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ym = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
  return {
    isoDate: `${ym}-${String(day).padStart(2, "0")}`,
    yearMonth: ym,
  };
}

function classifyRowType(
  rawType: string | undefined
):
  | { action: "COUNT"; kind: AirbnbRowKind }
  | { action: "IGNORE_PAYOUT" }
  | { action: "IGNORE_OTHER" } {
  const norm = normalizeHeader(rawType ?? "");
  if (!norm) return { action: "IGNORE_OTHER" };

  if (
    norm === "payout" ||
    norm === "pagamento" ||
    norm === "repasse" ||
    norm === "transfer" ||
    norm === "transferencia"
  ) {
    return { action: "IGNORE_PAYOUT" };
  }

  if (norm === "reservation" || norm === "reserva") {
    return { action: "COUNT", kind: "RESERVATION" };
  }

  if (
    norm === "adjustment" ||
    norm === "ajuste" ||
    norm === "cancellation fee" ||
    norm === "taxa de cancelamento"
  ) {
    return { action: "COUNT", kind: "ADJUSTMENT" };
  }

  if (
    norm === "resolution payout" ||
    norm === "pagamento de resolucao" ||
    norm === "resolution adjustment" ||
    norm === "ajuste de resolucao"
  ) {
    return { action: "COUNT", kind: "RESOLUTION" };
  }

  return { action: "IGNORE_OTHER" };
}

function formatBrl(cents: number): string {
  const reais = (cents / 100).toFixed(2).replace(".", ",");
  return `R$ ${reais.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

/**
 * Parser puro do histórico de transações CSV do Airbnb (PT-BR e EN).
 * - Ignora linhas `Payout`/`Pagamento` para evitar dupla contagem.
 * - Conta `Reserva`/`Reservation` e ajustes documentados (`Adjustment`/`Ajuste`,
 *   `Resolution Payout`/`Pagamento de resolução`, `Resolution Adjustment`/`Ajuste de resolução`).
 * - Separa diária (`grossRentCents`), taxa de limpeza (`cleaningFeeCents`) e
 *   taxa da plataforma (`platformFeeCents`).
 * - Detecta automaticamente estadias `<= 90` noites (`SHORT_STAY`) vs `> 90` noites
 *   (`RESIDENTIAL_LONG`).
 */
export function parseAirbnbCsv(text: string): AirbnbParseResult {
  const cleanText = text.replace(/^\uFEFF/, "").trim();
  if (!cleanText) {
    return {
      localeDetected: "unknown",
      dateFormatDetected: "DMY",
      distinctListings: [],
      distinctListingsCount: 0,
      reservations: [],
      months: [],
      byListing: [],
      totals: {
        grossRentCents: 0,
        cleaningFeeCents: 0,
        platformFeeCents: 0,
        totalGrossCents: 0,
        nightsCount: 0,
        staysShortCount: 0,
        staysOver90d: 0,
        cleaningFeeSharePct: 0,
      },
      ignoredRowsCount: 0,
      payoutRowsIgnoredCount: 0,
      warnings: [
        {
          code: "MISSING_COLUMNS",
          message: "O arquivo CSV está vazio.",
        },
      ],
    };
  }

  const parsed = Papa.parse<Record<string, string>>(cleanText, {
    header: true,
    skipEmptyLines: "greedy",
  });

  const headers = parsed.meta.fields ?? [];
  const { map: cols, locale } = resolveColumns(headers);
  const warnings: AirbnbParseWarning[] = [];

  if (!cols.type || (!cols.amount && !cols.grossEarnings)) {
    warnings.push({
      code: "MISSING_COLUMNS",
      message:
        "Colunas esperadas do CSV do Airbnb não foram encontradas (Tipo/Type e Valor/Amount).",
    });
  }

  // Coleta todas as datas da coluna para detecção segura de DMY vs MDY
  const allRawDates: string[] = [];
  for (const row of parsed.data) {
    const startVal = cols.startDate ? row[cols.startDate] : undefined;
    const dateVal = cols.date ? row[cols.date] : undefined;
    if (startVal && startVal.trim()) allRawDates.push(startVal);
    if (dateVal && dateVal.trim()) allRawDates.push(dateVal);
  }
  const { format: dateFormat, ambiguous: dateAmbiguous } = detectDateFormat(
    allRawDates,
    locale
  );
  if (dateAmbiguous) {
    warnings.push({
      code: "DATE_FORMAT_AMBIGUOUS",
      message: `Todas as datas possuem dia <= 12; formato inferido como ${dateFormat === "MDY" ? "mm/dd/aaaa (EN)" : "dd/mm/aaaa (PT-BR)"} com base no idioma do cabeçalho.`,
    });
  }

  const reservations: AirbnbParsedReservation[] = [];
  let ignoredRowsCount = 0;
  let payoutRowsIgnoredCount = 0;
  let hasNegativeAdjustment = false;

  for (let i = 0; i < parsed.data.length; i++) {
    const row = parsed.data[i]!;
    const rawType = cols.type ? row[cols.type] : undefined;
    const typeClass = classifyRowType(rawType);

    if (typeClass.action === "IGNORE_PAYOUT") {
      payoutRowsIgnoredCount++;
      ignoredRowsCount++;
      continue;
    }
    if (typeClass.action === "IGNORE_OTHER") {
      ignoredRowsCount++;
      continue;
    }

    const rawStart = cols.startDate ? row[cols.startDate] : undefined;
    const rawDate = cols.date ? row[cols.date] : undefined;
    // Carnê-Leão é regime de caixa: ajustes e resoluções entram no mês em que
    // foram lançados (`Data/Date`), não no mês do check-in original — senão um
    // estorno de fevereiro reabriria janeiro, cujo DARF 0190 já pode ter sido pago.
    const parsedDate =
      typeClass.kind === "RESERVATION"
        ? parseDateIso(rawStart, dateFormat) ?? parseDateIso(rawDate, dateFormat)
        : parseDateIso(rawDate, dateFormat) ?? parseDateIso(rawStart, dateFormat);
    if (!parsedDate) {
      ignoredRowsCount++;
      continue;
    }

    const listingRaw = cols.listing ? (row[cols.listing] ?? "").trim() : "";
    const listing = listingRaw || "Anúncio sem nome";
    const confirmationCode = cols.confirmationCode
      ? (row[cols.confirmationCode] ?? "").trim() || null
      : null;

    const rawNights = cols.nights ? row[cols.nights] : undefined;
    const nightsParsed = rawNights ? Number.parseInt(rawNights.trim(), 10) : 0;
    const nights =
      typeClass.kind === "RESERVATION" && Number.isFinite(nightsParsed) && nightsParsed > 0
        ? nightsParsed
        : 0;
    const classification: AirbnbStayClassification =
      nights > 90 ? "RESIDENTIAL_LONG" : "SHORT_STAY";

    const amountCents = cols.amount
      ? parseMoneyToCents(row[cols.amount], locale)
      : 0;
    const grossEarningsRaw = cols.grossEarnings ? row[cols.grossEarnings] : undefined;
    const hasGrossEarnings = Boolean(grossEarningsRaw && grossEarningsRaw.trim() !== "");
    const grossEarningsCents = hasGrossEarnings
      ? parseMoneyToCents(grossEarningsRaw, locale)
      : 0;
    const serviceFeeCents = cols.serviceFee
      ? Math.abs(parseMoneyToCents(row[cols.serviceFee], locale))
      : 0;
    const cleaningFeeCents = cols.cleaningFee
      ? Math.max(0, parseMoneyToCents(row[cols.cleaningFee], locale))
      : 0;

    // Separação diária × limpeza × taxa plataforma:
    // No CSV do Airbnb, `Amount/Valor` é o valor líquido após `Service Fee`.
    // Quando `Gross earnings` existe, ele já representa `diária + limpeza`.
    let totalGrossCents: number;
    let grossRentCents: number;
    if (typeClass.kind === "RESERVATION") {
      totalGrossCents = hasGrossEarnings
        ? grossEarningsCents
        : amountCents + serviceFeeCents;
      grossRentCents = Math.max(0, totalGrossCents - cleaningFeeCents);
      // Garante consistência quando taxa de limpeza excede total por erro de dado
      totalGrossCents = grossRentCents + cleaningFeeCents;
    } else {
      // Ajustes e resoluções (podem ser positivos ou negativos)
      totalGrossCents = hasGrossEarnings
        ? grossEarningsCents
        : amountCents + serviceFeeCents;
      grossRentCents = totalGrossCents - cleaningFeeCents;
      if (totalGrossCents < 0) {
        hasNegativeAdjustment = true;
      }
    }

    const netPayoutCents = totalGrossCents - serviceFeeCents;

    reservations.push({
      rowIndex: i + 2, // linha 1 é cabeçalho
      kind: typeClass.kind,
      confirmationCode,
      listing,
      startDate: parsedDate.isoDate,
      yearMonth: parsedDate.yearMonth,
      nights,
      classification,
      grossRentCents,
      cleaningFeeCents,
      platformFeeCents: serviceFeeCents,
      totalGrossCents,
      netPayoutCents,
    });
  }

  // Agregação por yearMonth e por anúncio
  const monthMap = new Map<
    string,
    AirbnbMonthlyAggregate & { listingSet: Set<string> }
  >();
  const listingMap = new Map<string, AirbnbListingAggregate>();
  const distinctListingSet = new Set<string>();

  let totalGrossRentCents = 0;
  let totalCleaningFeeCents = 0;
  let totalPlatformFeeCents = 0;
  let totalNightsCount = 0;
  let totalStaysShortCount = 0;
  let totalStaysOver90d = 0;

  for (const r of reservations) {
    distinctListingSet.add(r.listing);
    totalGrossRentCents += r.grossRentCents;
    totalCleaningFeeCents += r.cleaningFeeCents;
    totalPlatformFeeCents += r.platformFeeCents;
    totalNightsCount += r.nights;

    const isReservation = r.kind === "RESERVATION";
    const isOver90 = isReservation && r.classification === "RESIDENTIAL_LONG";
    const isShort = isReservation && r.classification === "SHORT_STAY";
    if (isOver90) totalStaysOver90d++;
    if (isShort) totalStaysShortCount++;

    let m = monthMap.get(r.yearMonth);
    if (!m) {
      m = {
        yearMonth: r.yearMonth,
        grossRentCents: 0,
        cleaningFeeCents: 0,
        platformFeeCents: 0,
        totalGrossCents: 0,
        nightsCount: 0,
        staysShortCount: 0,
        staysOver90d: 0,
        reservationsCount: 0,
        distinctListings: [],
        listingSet: new Set<string>(),
      };
      monthMap.set(r.yearMonth, m);
    }
    m.grossRentCents += r.grossRentCents;
    m.cleaningFeeCents += r.cleaningFeeCents;
    m.platformFeeCents += r.platformFeeCents;
    m.totalGrossCents += r.totalGrossCents;
    m.nightsCount += r.nights;
    if (isShort) m.staysShortCount++;
    if (isOver90) m.staysOver90d++;
    if (isReservation) m.reservationsCount++;
    m.listingSet.add(r.listing);

    let l = listingMap.get(r.listing);
    if (!l) {
      l = {
        listing: r.listing,
        grossRentCents: 0,
        cleaningFeeCents: 0,
        platformFeeCents: 0,
        totalGrossCents: 0,
        nightsCount: 0,
        staysShortCount: 0,
        staysOver90d: 0,
        reservationsCount: 0,
        predominantRentalType: "SHORT_STAY",
      };
      listingMap.set(r.listing, l);
    }
    l.grossRentCents += r.grossRentCents;
    l.cleaningFeeCents += r.cleaningFeeCents;
    l.platformFeeCents += r.platformFeeCents;
    l.totalGrossCents += r.totalGrossCents;
    l.nightsCount += r.nights;
    if (isShort) l.staysShortCount++;
    if (isOver90) l.staysOver90d++;
    if (isReservation) l.reservationsCount++;
  }

  const months: AirbnbMonthlyAggregate[] = Array.from(monthMap.values())
    .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth))
    .map(({ listingSet, ...rest }) => ({
      ...rest,
      distinctListings: Array.from(listingSet).sort(),
    }));

  const byListing: AirbnbListingAggregate[] = Array.from(listingMap.values())
    .map((l) => ({
      ...l,
      predominantRentalType:
        l.staysOver90d > l.staysShortCount
          ? ("RESIDENTIAL_LONG" as const)
          : ("SHORT_STAY" as const),
    }))
    .sort((a, b) => b.totalGrossCents - a.totalGrossCents);

  const distinctListings = Array.from(distinctListingSet).sort();
  const totalGrossCents = totalGrossRentCents + totalCleaningFeeCents;
  const cleaningFeeSharePct =
    totalGrossCents > 0
      ? Math.round((totalCleaningFeeCents / totalGrossCents) * 1000) / 10
      : 0;

  if (totalCleaningFeeCents > 0) {
    warnings.push({
      code: "CLEANING_FEE_IMPACT",
      message: `As taxas de limpeza somam ${formatBrl(totalCleaningFeeCents)} (${cleaningFeeSharePct}% da receita bruta) e entram integralmente na base do teto PF (R$ 240 mil × IPCA) e do Carnê-Leão.`,
    });
  }

  if (totalStaysOver90d > 0) {
    warnings.push({
      code: "OVER_90D_DETECTED",
      message: `${totalStaysOver90d} estadia(s) com mais de 90 noites foram classificadas automaticamente como longa duração (redução de 70% + Redutor Social).`,
    });
  }

  if (hasNegativeAdjustment) {
    warnings.push({
      code: "NEGATIVE_ADJUSTMENT",
      message:
        "Foram encontrados ajustes negativos (reembolsos/estornos parciais) abatidos da receita do mês correspondente.",
    });
  }

  if (ignoredRowsCount > 0) {
    const payoutNote =
      payoutRowsIgnoredCount > 0
        ? ` (${payoutRowsIgnoredCount} linha(s) de Pagamento/Payout ignoradas para evitar dupla contagem)`
        : "";
    warnings.push({
      code: "ROWS_IGNORED",
      message: `${ignoredRowsCount} linha(s) foram ignoradas no processamento${payoutNote}.`,
    });
  }

  return {
    localeDetected: locale,
    dateFormatDetected: dateFormat,
    distinctListings,
    distinctListingsCount: distinctListings.length,
    reservations,
    months,
    byListing,
    totals: {
      grossRentCents: totalGrossRentCents,
      cleaningFeeCents: totalCleaningFeeCents,
      platformFeeCents: totalPlatformFeeCents,
      totalGrossCents,
      nightsCount: totalNightsCount,
      staysShortCount: totalStaysShortCount,
      staysOver90d: totalStaysOver90d,
      cleaningFeeSharePct,
    },
    ignoredRowsCount,
    payoutRowsIgnoredCount,
    warnings,
  };
}
