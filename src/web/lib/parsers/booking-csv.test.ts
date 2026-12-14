/// <reference types="node" />
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseBookingCsv } from "./booking-csv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readFixture(name: string): string {
  return readFileSync(path.resolve(__dirname, "__fixtures__", name), "utf8");
}

describe("parseBookingCsv — PT-BR fixture", () => {
  it("conta apenas ok/Concluída, calcula noites check-out - check-in, detecta >90d e avisa cancelamentos", () => {
    const csv = readFixture("booking-ptbr.csv");
    const result = parseBookingCsv(csv);

    expect(result.localeDetected).toBe("pt-BR");
    expect(result.dateFormatDetected).toBe("DMY");
    expect(result.reservations).toHaveLength(3);
    expect(result.ignoredRowsCount).toBe(2); // 1 Cancelada + 1 Não compareceu
    expect(result.distinctListingsCount).toBe(3);
    expect(result.distinctListings).toEqual([
      "Casa Floripa Lagoa",
      "Loft Pinheiros Paulista",
      "Studio Copacabana Vista Mar",
    ]);

    // 15/01 -> 20/01 = 5 noites (SHORT_STAY)
    const r1 = result.reservations.find((r) => r.confirmationCode === "4100293841")!;
    expect(r1.startDate).toBe("2027-01-15");
    expect(r1.yearMonth).toBe("2027-01");
    expect(r1.nights).toBe(5);
    expect(r1.classification).toBe("SHORT_STAY");
    expect(r1.grossRentCents).toBe(250_000);
    expect(r1.platformFeeCents).toBe(37_500);
    expect(r1.netPayoutCents).toBe(212_500);

    // 01/02/2027 -> 10/05/2027 = 98 noites (RESIDENTIAL_LONG)
    const rLong = result.reservations.find((r) => r.confirmationCode === "4100293843")!;
    expect(rLong.nights).toBe(98);
    expect(rLong.classification).toBe("RESIDENTIAL_LONG");
    expect(rLong.grossRentCents).toBe(1_200_000);
    expect(rLong.platformFeeCents).toBe(180_000);

    expect(result.totals.staysShortCount).toBe(2);
    expect(result.totals.staysOver90d).toBe(1);
    expect(result.totals.nightsCount).toBe(5 + 98 + 3);
    expect(result.totals.totalGrossCents).toBe(1_630_000);
    expect(result.totals.platformFeeCents).toBe(244_500);

    expect(result.months).toHaveLength(2);
    expect(result.months[0]!.yearMonth).toBe("2027-01");
    expect(result.months[1]!.yearMonth).toBe("2027-02");

    expect(result.warnings.some((w) => w.code === "ROWS_IGNORED")).toBe(true);
    expect(result.warnings.some((w) => w.code === "OVER_90D_DETECTED")).toBe(true);
  });
});

describe("parseBookingCsv — EN fixture", () => {
  it("parseia colunas EN, ignora cancelled_by_guest/no_show e detecta estadia >90d", () => {
    const csv = readFixture("booking-en.csv");
    const result = parseBookingCsv(csv);

    expect(result.localeDetected).toBe("en");
    expect(result.dateFormatDetected).toBe("ISO");
    expect(result.reservations).toHaveLength(2);
    expect(result.ignoredRowsCount).toBe(2);
    expect(result.distinctListings).toEqual([
      "Copacabana Ocean Studio",
      "Floripa Beach House",
    ]);

    const r1 = result.reservations[0]!;
    expect(r1.confirmationCode).toBe("5200112233");
    expect(r1.nights).toBe(5);
    expect(r1.classification).toBe("SHORT_STAY");
    expect(r1.grossRentCents).toBe(150_000);
    expect(r1.platformFeeCents).toBe(22_500);

    // 2027-02-01 -> 2027-05-05 = 93 noites (> 90)
    const r2 = result.reservations[1]!;
    expect(r2.confirmationCode).toBe("5200112235");
    expect(r2.nights).toBe(93);
    expect(r2.classification).toBe("RESIDENTIAL_LONG");
    expect(r2.grossRentCents).toBe(950_000);
    expect(r2.platformFeeCents).toBe(142_500);

    const ignoredWarning = result.warnings.find((w) => w.code === "ROWS_IGNORED");
    expect(ignoredWarning?.message).toContain("2 reserva(s) cancelada(s)/no-show");
  });

  it("retorna estrutura vazia com warning MISSING_COLUMNS para CSV vazio", () => {
    const result = parseBookingCsv("   ");
    expect(result.reservations).toHaveLength(0);
    expect(result.warnings[0]?.code).toBe("MISSING_COLUMNS");
  });
});
