import type {
  ActiveProLedgerSummary,
  ComputedIpcaPoint,
  IpcaRepository,
} from "../routes/cron-ipca";

export class FakeIpcaRepository implements IpcaRepository {
  public readonly history = new Map<
    string,
    ComputedIpcaPoint & { syncedAt: number }
  >();
  public readonly emailLogs = new Map<
    string,
    { millionsendId: string; sentAt: number }
  >();
  public activeProUsers: ActiveProLedgerSummary[] = [];

  constructor(
    initialPoints: Array<ComputedIpcaPoint & { syncedAt?: number }> = []
  ) {
    for (const point of initialPoints) {
      this.history.set(point.yearMonth, {
        ...point,
        syncedAt: point.syncedAt ?? 0,
      });
    }
  }

  async getLatestIpca(): Promise<ComputedIpcaPoint | null> {
    if (this.history.size === 0) return null;
    const latestKey = Array.from(this.history.keys()).sort().at(-1)!;
    const item = this.history.get(latestKey)!;
    return {
      yearMonth: item.yearMonth,
      monthlyRate: item.monthlyRate,
      cumulativeFactor: item.cumulativeFactor,
    };
  }

  async upsertIpcaPoints(
    points: ComputedIpcaPoint[],
    syncedAt: number
  ): Promise<void> {
    for (const point of points) {
      this.history.set(point.yearMonth, {
        ...point,
        syncedAt,
      });
    }
  }

  async listActiveProAnnualRevenues(
    _year: string,
    _nowMs: number
  ): Promise<ActiveProLedgerSummary[]> {
    return this.activeProUsers;
  }

  async hasEmailBeenSent(
    recipientKey: string,
    templateKey: string
  ): Promise<boolean> {
    return this.emailLogs.has(`${recipientKey}::${templateKey}`);
  }

  async claimEmailSend(
    recipientKey: string,
    templateKey: string,
    sentAt: number
  ): Promise<boolean> {
    const key = `${recipientKey}::${templateKey}`;
    if (this.emailLogs.has(key)) return false;
    this.emailLogs.set(key, { millionsendId: "", sentAt });
    return true;
  }

  async releaseEmailClaim(
    recipientKey: string,
    templateKey: string
  ): Promise<void> {
    this.emailLogs.delete(`${recipientKey}::${templateKey}`);
  }

  async recordEmailSent(
    recipientKey: string,
    templateKey: string,
    millionsendId: string,
    sentAt: number
  ): Promise<void> {
    const key = `${recipientKey}::${templateKey}`;
    this.emailLogs.set(key, { millionsendId, sentAt });
  }
}
