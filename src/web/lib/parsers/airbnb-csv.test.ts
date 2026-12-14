/// <reference types="node" />
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAirbnbCsv, parseMoneyToCents } from "./airbnb-csv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readFixture(name: string): string {
  return readFileSync(path.resolve(__dirname, "__fixtures__", name), "utf8");
}

describe("parseMoneyToCents", () => {
  it("converte formatos PT-BR e EN corretamente", () => {
    expect(parseMoneyToCents("1.234,56")).toBe(123_456);
    expect(parseMoneyToCents("1,234.56")).toBe(123_456);
    expect(parseMoneyToCents("-150,00")).toBe(-15_000);
    expect(parseMoneyToCents("R$ 2.425,00")).toBe(242_500);
    expect(parseMoneyToCents("$9,700.00")).toBe(970_000);
    expect(parseMoneyToCents("(200.50)")).toBe(-20_050);
    expect(parseMoneyToCents("1.200", "pt-BR")).toBe(120_000);
    expect(parseMoneyToCents("1,200", "en")).toBe(120_000);
    expect(parseMoneyToCents("")).toBe(0);
  });
});

describe("parseAirbnbCsv — PT-BR fixture", () => {
  it("ignora Pagamento/Imposto, separa diária × limpeza × taxa, detecta >90d e agrega por mês/anúncio", () => {
    const csv = readFixture("airbnb-ptbr.csv");
    const result = parseAirbnbCsv(csv);

    expect(result.localeDetected).toBe("pt-BR");
    expect(result.dateFormatDetected).toBe("DMY");
    expect(result.payoutRowsIgnoredCount).toBe(2);
    expect(result.ignoredRowsCount).toBe(3); // 2 Pagamento + 1 Imposto
    expect(result.distinctListingsCount).toBe(3);
    expect(result.distinctListings).toEqual([
      "Casa Floripa Lagoa",
      "Loft Pinheiros Paulista",
      "Studio Copacabana Vista Mar",
    ]);

    // 3 reservas + 1 ajuste negativo + 1 pagamento de resolução
    expect(result.reservations).toHaveLength(5);

    // Reserva 1: Valor 2425 + Taxa 75 = 2500 bruto -> diária 2250 + limpeza 250
    const r1 = result.reservations[0]!;
    expect(r1.yearMonth).toBe("2027-01");
    expect(r1.grossRentCents).toBe(225_000);
    expect(r1.cleaningFeeCents).toBe(25_000);
    expect(r1.platformFeeCents).toBe(7_500);
    expect(r1.classification).toBe("SHORT_STAY");

    // Reserva 3 (95 noites -> RESIDENTIAL_LONG): Valor 7954 + Taxa 246 = 8200 -> diária 7800 + limpeza 400
    const r3 = result.reservations.find((r) => r.confirmationCode === "HMEFGH9012")!;
    expect(r3.yearMonth).toBe("2027-02");
    expect(r3.nights).toBe(95);
    expect(r3.classification).toBe("RESIDENTIAL_LONG");
    expect(r3.grossRentCents).toBe(780_000);
    expect(r3.cleaningFeeCents).toBe(40_000);
    expect(r3.platformFeeCents).toBe(24_600);

    // Agregação mensal
    expect(result.months).toHaveLength(2);
    const jan = result.months[0]!;
    expect(jan.yearMonth).toBe("2027-01");
    // Jan: r1 (2250+250) + r2 (1800+200) + ajuste de 28/01 (-150) = 4350 total (3900 diária + 450 limpeza)
    expect(jan.grossRentCents).toBe(390_000);
    expect(jan.cleaningFeeCents).toBe(45_000);
    expect(jan.platformFeeCents).toBe(13_500);
    expect(jan.totalGrossCents).toBe(435_000);
    expect(jan.nightsCount).toBe(9);
    expect(jan.staysShortCount).toBe(2);
    expect(jan.staysOver90d).toBe(0);

    const feb = result.months[1]!;
    expect(feb.yearMonth).toBe("2027-02");
    // Regime de caixa: o Pagamento de resolução lançado em 18/02 (+300) entra em fevereiro,
    // mesmo referindo-se à reserva de janeiro.
    expect(feb.grossRentCents).toBe(780_000 + 30_000);
    expect(feb.cleaningFeeCents).toBe(40_000);
    expect(feb.platformFeeCents).toBe(24_600);
    expect(feb.totalGrossCents).toBe(850_000);
    expect(feb.nightsCount).toBe(95);
    expect(feb.staysShortCount).toBe(0);
    expect(feb.staysOver90d).toBe(1);

    // Totais e warnings
    expect(result.totals.totalGrossCents).toBe(1_285_000);
    expect(result.totals.cleaningFeeCents).toBe(85_000);
    expect(result.totals.staysShortCount).toBe(2);
    expect(result.totals.staysOver90d).toBe(1);

    const warningCodes = result.warnings.map((w) => w.code);
    expect(warningCodes).toContain("CLEANING_FEE_IMPACT");
    expect(warningCodes).toContain("OVER_90D_DETECTED");
    expect(warningCodes).toContain("NEGATIVE_ADJUSTMENT");
    expect(warningCodes).toContain("ROWS_IGNORED");
  });
});

describe("parseAirbnbCsv — EN fixture", () => {
  it("detecta cabeçalho EN, datas mm/dd/yyyy, números EN e Gross earnings", () => {
    const csv = readFixture("airbnb-en.csv");
    const result = parseAirbnbCsv(csv);

    expect(result.localeDetected).toBe("en");
    expect(result.dateFormatDetected).toBe("MDY");
    expect(result.payoutRowsIgnoredCount).toBe(2);
    expect(result.ignoredRowsCount).toBe(3); // 2 Payout + 1 Pass Through Tot
    expect(result.distinctListingsCount).toBe(3);

    expect(result.months).toHaveLength(2);
    const jan = result.months[0]!;
    expect(jan.yearMonth).toBe("2027-01");
    // HMEN0001 (2700 + 300) + HMEN0002 (1350 + 150) = 4050 rent + 450 cleaning = 4500 total
    expect(jan.grossRentCents).toBe(405_000);
    expect(jan.cleaningFeeCents).toBe(45_000);
    expect(jan.platformFeeCents).toBe(13_500);
    expect(jan.totalGrossCents).toBe(450_000);
    expect(jan.nightsCount).toBe(9);
    expect(jan.staysShortCount).toBe(2);
    expect(jan.staysOver90d).toBe(0);

    const feb = result.months[1]!;
    expect(feb.yearMonth).toBe("2027-02");
    // Adjustment de 02/19 (-200) referente à reserva de janeiro cai em fevereiro (regime de caixa)
    expect(feb.grossRentCents).toBe(950_000 - 20_000);
    expect(feb.cleaningFeeCents).toBe(50_000);
    expect(feb.platformFeeCents).toBe(30_000);
    expect(feb.nightsCount).toBe(120);
    expect(feb.staysOver90d).toBe(1);

    expect(result.byListing[0]!.listing).toBe("Jardins Executive Flat");
    expect(result.byListing[0]!.predominantRentalType).toBe("RESIDENTIAL_LONG");
  });
});

describe("parseAirbnbCsv — edge cases", () => {
  it("lida com BOM UTF-8, datas ambíguas e CSV vazio", () => {
    const empty = parseAirbnbCsv("   ");
    expect(empty.months).toEqual([]);
    expect(empty.warnings[0]?.code).toBe("MISSING_COLUMNS");

    const bomCsv =
      "\uFEFFData,Tipo,Data de início,Noites,Anúncio,Valor,Taxa de serviço,Taxa de limpeza\n" +
      '05/03/2027,Reserva,05/03/2027,2,Apê Centro,"970,00","30,00","100,00"\n';
    const parsed = parseAirbnbCsv(bomCsv);
    expect(parsed.dateFormatDetected).toBe("DMY");
    expect(parsed.months[0]?.yearMonth).toBe("2027-03");
    expect(parsed.warnings.some((w) => w.code === "DATE_FORMAT_AMBIGUOUS")).toBe(
      true
    );
  });
});

describe("parseAirbnbCsv — fronteira 90/91 noites e anúncios distintos", () => {
  it("classifica 90 noites como temporada e 91 como longa duração; conta anúncios por nome", () => {
    const csv =
      "Date,Type,Start Date,Nights,Listing,Amount,Service Fee,Cleaning Fee\n" +
      '03/01/2027,Reservation,03/01/2027,90,Flat A,"9,700.00",300.00,0.00\n' +
      '03/02/2027,Reservation,03/02/2027,91,Flat B,"9,700.00",300.00,0.00\n' +
      '03/20/2027,Reservation,03/20/2027,2,Flat A,970.00,30.00,100.00\n';
    const r = parseAirbnbCsv(csv);
    expect(r.dateFormatDetected).toBe("MDY");
    expect(r.reservations.map((x) => x.classification)).toEqual([
      "SHORT_STAY",
      "RESIDENTIAL_LONG",
      "SHORT_STAY",
    ]);
    expect(r.distinctListingsCount).toBe(2);
    expect(r.months[0]?.staysOver90d).toBe(1);
    expect(r.months[0]?.staysShortCount).toBe(2);
    // 970 + 30 = 1000 bruto -> 900 diária + 100 limpeza
    expect(r.reservations[2]?.grossRentCents).toBe(90_000);
    expect(r.reservations[2]?.cleaningFeeCents).toBe(10_000);
  });
});
