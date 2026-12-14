import Papa from "papaparse";
import {
  type AirbnbDateFormat,
  type AirbnbListingAggregate,
  type AirbnbLocale,
  type AirbnbMonthlyAggregate,
  type AirbnbParsedReservation,
  type AirbnbParseResult,
  type AirbnbParseWarning,
  type AirbnbStayClassification,
  parseMoneyToCents,
} from "./airbnb-csv";

export type BookingParseResult = AirbnbParseResult;

type BookingColumnKey =
  | "bookNumber"
  | "checkIn"
  | "checkOut"
  | "status"
  | "price"
  | "commission"
  | "propertyName"
  | "cleaningFee"
  | "nights";

const BOOKING_HEADER_ALIASES: Record<
  BookingColumnKey,
  { pt: string[]; en: string[] }
> = {
  bookNumber: {
    pt: [
      "numero da reserva",
      "n da reserva",
      "codigo da reserva",
      "id da reserva",
      "reserva",
    ],
    en: [
      "book number",
      "booking number",
      "reservation number",
      "confirmation number",
      "reference number",
    ],
  },
  checkIn: {
    pt: [
      "check-in",
      "checkin",
      "chegada",
      "data de chegada",
      "data de entrada",
      "entrada",
    ],
    en: ["check-in", "checkin", "arrival", "arrival date", "check in"],
  },
  checkOut: {
    pt: [
      "check-out",
      "checkout",
      "saida",
      "data de saida",
      "data de partida",
      "partida",
    ],
    en: ["check-out", "checkout", "departure", "departure date", "check out"],
  },
  status: {
    pt: ["status", "estado", "situacao", "status da reserva"],
    en: ["status", "reservation status", "booking status"],
  },
  price: {
    pt: [
      "preco",
      "valor",
      "valor total",
      "preco total",
      "valor original",
      "valor final",
      "receita bruta",
    ],
    en: [
      "price",
      "total price",
      "amount",
      "original amount",
      "final amount",
      "gross amount",
    ],
  },
  commission: {
    pt: [
      "valor da comissao",
      "comissao",
      "taxa de comissao",
      "taxa booking",
      "taxa de servico",
    ],
    en: ["commission amount", "commission", "service fee", "booking fee"],
  },
  propertyName: {
    pt: [
      "nome da acomodacao",
      "acomodacao",
      "nome da propriedade",
      "propriedade",
      "unidade",
      "tipo de unidade",
      "imovel",
      "anuncio",
    ],
    en: [
      "property name",
      "accommodation",
      "accommodation name",
      "unit type",
      "unit name",
      "room type",
      "listing",
    ],
  },
  cleaningFee: {
    pt: ["taxa de limpeza", "taxa limpeza", "limpeza"],
    en: ["cleaning fee"],
  },
  nights: {
    pt: ["noites", "numero de noites", "diarias", "qtd noites"],
    en: ["nights", "room nights", "number of nights"],
  },
};

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveBookingColumns(headers: string[]): {
  map: Partial<Record<BookingColumnKey, string>>;
  locale: AirbnbLocale;
} {
  const map: Partial<Record<BookingColumnKey, string>> = {};
  let ptHits = 0;
  let enHits = 0;

  for (const originalHeader of headers) {
    const norm = normalizeHeader(originalHeader);
    for (const key of Object.keys(
      BOOKING_HEADER_ALIASES
    ) as BookingColumnKey[]) {
      if (map[key]) continue;
      const aliases = BOOKING_HEADER_ALIASES[key];
      const isPt = aliases.pt.includes(norm);
      const isEn = aliases.en.includes(norm);
      if (isPt && !isEn) {
        map[key] = originalHeader;
        ptHits++;
        break;
      }
      if (isEn && !isPt) {
        map[key] = originalHeader;
        enHits++;
        break;
      }
      if (isPt && isEn) {
        map[key] = originalHeader;
        break;
      }
    }
  }

  const locale: AirbnbLocale =
    ptHits > enHits ? "pt-BR" : enHits > ptHits ? "en" : "unknown";
  return { map, locale };
}

function expandYear(year: number): number {
  if (year < 100) {
    return year >= 70 ? 1900 + year : 2000 + year;
  }
  return year;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  janeiro: 1,
  january: 1,
  fev: 2,
  fevereiro: 2,
  feb: 2,
  february: 2,
  mar: 3,
  marco: 3,
  march: 3,
  abr: 4,
  abril: 4,
  apr: 4,
  april: 4,
  mai: 5,
  maio: 5,
  may: 5,
  jun: 6,
  junho: 6,
  june: 6,
  jul: 7,
  julho: 7,
  july: 7,
  ago: 8,
  agosto: 8,
  aug: 8,
  august: 8,
  set: 9,
  setembro: 9,
  sep: 9,
  sept: 9,
  september: 9,
  out: 10,
  outubro: 10,
  oct: 10,
  october: 10,
  nov: 11,
  novembro: 11,
  november: 11,
  dez: 12,
  dezembro: 12,
  dec: 12,
  december: 12,
};

function detectBookingDateFormat(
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

  if (
    isoCount > 0 &&
    dmyUnambiguous === 0 &&
    mdyUnambiguous === 0 &&
    slashAmbiguous === 0
  ) {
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

function parseBookingDate(
  raw: string | undefined,
  format: AirbnbDateFormat
): { isoDate: string; yearMonth: string; utcMs: number } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    year = Number.parseInt(isoMatch[1]!, 10);
    month = Number.parseInt(isoMatch[2]!, 10);
    day = Number.parseInt(isoMatch[3]!, 10);
  } else {
    const slashMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
    if (slashMatch) {
      const first = Number.parseInt(slashMatch[1]!, 10);
      const second = Number.parseInt(slashMatch[2]!, 10);
      year = expandYear(Number.parseInt(slashMatch[3]!, 10));
      if (format === "MDY") {
        month = first;
        day = second;
      } else {
        day = first;
        month = second;
      }
    } else {
      // Formatos textuais: "12 Jan 2027", "12 de jan. de 2027", "Jan 12, 2027"
      const norm = normalizeHeader(trimmed);
      const dmyText = norm.match(/^(\d{1,2})\s+(?:de\s+)?([a-z]+)\s+(?:de\s+)?(\d{4})/);
      const mdyText = norm.match(/^([a-z]+)\s+(\d{1,2})\s+(\d{4})/);
      if (dmyText) {
        day = Number.parseInt(dmyText[1]!, 10);
        month = MONTH_NAME_MAP[dmyText[2]!] ?? null;
        year = Number.parseInt(dmyText[3]!, 10);
      } else if (mdyText) {
        month = MONTH_NAME_MAP[mdyText[1]!] ?? null;
        day = Number.parseInt(mdyText[2]!, 10);
        year = Number.parseInt(mdyText[3]!, 10);
      }
    }
  }

  if (
    year === null ||
    month === null ||
    day === null ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  const utcMs = Date.UTC(year, month - 1, day);
  const ym = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
  return {
    isoDate: `${ym}-${String(day).padStart(2, "0")}`,
    yearMonth: ym,
    utcMs,
  };
}

function classifyBookingStatus(
  rawStatus: string | undefined
): "COUNT" | "CANCELLED" | "IGNORE" {
  const norm = normalizeHeader(rawStatus ?? "");
  if (!norm) return "IGNORE";

  if (
    norm === "ok" ||
    norm === "concluida" ||
    norm === "concluido" ||
    norm === "completed" ||
    norm === "stayed"
  ) {
    return "COUNT";
  }

  if (
    norm.includes("cancel") ||
    norm.includes("no show") ||
    norm.includes("no-show") ||
    norm.includes("nao compareceu")
  ) {
    return "CANCELLED";
  }

  return "IGNORE";
}

function formatBrl(cents: number): string {
  const reais = (cents / 100).toFixed(2).replace(".", ",");
  return `R$ ${reais.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

/**
 * Parser resiliente (PT-BR e EN) do relatório de reservas/extrato do Booking.com
 * retornando o mesmo contrato de `parseAirbnbCsv` (`AirbnbParseResult`).
 * - Calcula noites via `check-out − check-in` (UTC).
 * - Considera apenas reservas `ok` / `Concluída` (cancelamentos e no-shows são
 *   ignorados com warning explícito).
 * - Separa receita bruta (`Price`/`Preço`), comissão (`Commission amount`/`Valor da comissão`)
 *   e eventual taxa de limpeza.
 * - Classifica automaticamente `<= 90` noites (`SHORT_STAY`) vs `> 90` noites (`RESIDENTIAL_LONG`).
 */
export function parseBookingCsv(text: string): BookingParseResult {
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
  const { map: cols, locale } = resolveBookingColumns(headers);
  const warnings: AirbnbParseWarning[] = [];

  if (!cols.checkIn || !cols.price || !cols.status) {
    warnings.push({
      code: "MISSING_COLUMNS",
      message:
        "Colunas esperadas do CSV do Booking.com não foram encontradas (Check-in/Arrival, Status e Preço/Price).",
    });
  }

  const allRawDates: string[] = [];
  for (const row of parsed.data) {
    const ci = cols.checkIn ? row[cols.checkIn] : undefined;
    const co = cols.checkOut ? row[cols.checkOut] : undefined;
    if (ci && ci.trim()) allRawDates.push(ci);
    if (co && co.trim()) allRawDates.push(co);
  }
  const { format: dateFormat, ambiguous: dateAmbiguous } =
    detectBookingDateFormat(allRawDates, locale);
  if (dateAmbiguous) {
    warnings.push({
      code: "DATE_FORMAT_AMBIGUOUS",
      message: `Todas as datas possuem dia <= 12; formato inferido como ${dateFormat === "MDY" ? "mm/dd/aaaa (EN)" : "dd/mm/aaaa (PT-BR)"} com base no idioma do cabeçalho.`,
    });
  }

  const reservations: AirbnbParsedReservation[] = [];
  let ignoredRowsCount = 0;
  let cancelledRowsIgnoredCount = 0;

  for (let i = 0; i < parsed.data.length; i++) {
    const row = parsed.data[i]!;
    const statusClass = classifyBookingStatus(
      cols.status ? row[cols.status] : undefined
    );

    if (statusClass !== "COUNT") {
      ignoredRowsCount++;
      if (statusClass === "CANCELLED") {
        cancelledRowsIgnoredCount++;
      }
      continue;
    }

    const checkInParsed = parseBookingDate(
      cols.checkIn ? row[cols.checkIn] : undefined,
      dateFormat
    );
    if (!checkInParsed) {
      ignoredRowsCount++;
      continue;
    }

    const checkOutParsed = parseBookingDate(
      cols.checkOut ? row[cols.checkOut] : undefined,
      dateFormat
    );

    let nights = 0;
    if (checkOutParsed && checkOutParsed.utcMs > checkInParsed.utcMs) {
      nights = Math.round(
        (checkOutParsed.utcMs - checkInParsed.utcMs) / (24 * 60 * 60 * 1000)
      );
    } else if (cols.nights) {
      const parsedNights = Number.parseInt((row[cols.nights] ?? "").trim(), 10);
      if (Number.isFinite(parsedNights) && parsedNights > 0) {
        nights = parsedNights;
      }
    }

    const classification: AirbnbStayClassification =
      nights > 90 ? "RESIDENTIAL_LONG" : "SHORT_STAY";

    const listingRaw = cols.propertyName
      ? (row[cols.propertyName] ?? "").trim()
      : "";
    const listing = listingRaw || "Acomodação sem nome";

    const confirmationCode = cols.bookNumber
      ? (row[cols.bookNumber] ?? "").trim() || null
      : null;

    const rawPriceCents = cols.price
      ? parseMoneyToCents(row[cols.price], locale)
      : 0;
    const platformFeeCents = cols.commission
      ? Math.abs(parseMoneyToCents(row[cols.commission], locale))
      : 0;
    const cleaningFeeCents = cols.cleaningFee
      ? Math.max(0, parseMoneyToCents(row[cols.cleaningFee], locale))
      : 0;

    // No relatório Booking.com, Preço/Price é a receita bruta cobrada do hóspede.
    const grossRentCents = Math.max(0, rawPriceCents - cleaningFeeCents);
    const totalGrossCents = grossRentCents + cleaningFeeCents;
    const netPayoutCents = totalGrossCents - platformFeeCents;

    reservations.push({
      rowIndex: i + 2,
      kind: "RESERVATION",
      confirmationCode,
      listing,
      startDate: checkInParsed.isoDate,
      yearMonth: checkInParsed.yearMonth,
      nights,
      classification,
      grossRentCents,
      cleaningFeeCents,
      platformFeeCents,
      totalGrossCents,
      netPayoutCents,
    });
  }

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

    const isOver90 = r.classification === "RESIDENTIAL_LONG";
    if (isOver90) totalStaysOver90d++;
    else totalStaysShortCount++;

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
    if (isOver90) m.staysOver90d++;
    else m.staysShortCount++;
    m.reservationsCount++;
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
    if (isOver90) l.staysOver90d++;
    else l.staysShortCount++;
    l.reservationsCount++;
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

  if (ignoredRowsCount > 0) {
    const cancelNote =
      cancelledRowsIgnoredCount > 0
        ? ` (${cancelledRowsIgnoredCount} reserva(s) cancelada(s)/no-show ignoradas)`
        : "";
    warnings.push({
      code: "ROWS_IGNORED",
      message: `${ignoredRowsCount} linha(s) foram ignoradas no processamento${cancelNote}.`,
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
    payoutRowsIgnoredCount: 0,
    warnings,
  };
}
