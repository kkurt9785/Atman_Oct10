// Canonical recorded-pay rules. Mirror in both apps' lib/shared/gig-pay/.
import { isAttendanceCovered, type PayoutCoverage } from './calculation';
export type PayItem = {
  payBasis: 'hourly' | 'daily'; payRate: number;
  workedMinutes: number; workedDays: number; amount: number;
};
export type PayRecord = {
  id?: string; work_date: string; status: string;
  check_in_at: string | null; check_out_at: string | null; break_minutes: number | null;
  pay_basis_snapshot?: string | null; pay_rate_snapshot?: number | null;
};
export type LedgerRateCoverage = PayoutCoverage & { pay_basis: string; pay_rate: number; calculation_items?: PayItem[] };

// Legacy paid/scheduled work has no new attendance snapshot. Its own saved ledger
// can supply a uniform rate for display; today's staff/project settings cannot.
export function withLedgerTerms<T extends PayRecord>(row: T, payouts: LedgerRateCoverage[]): T {
  if (row.pay_rate_snapshot != null || row.pay_basis_snapshot != null) return row;
  const matches = payouts.filter(payout => isAttendanceCovered({ id: row.id ?? '', work_date: row.work_date, check_out_at: row.check_out_at }, [payout]));
  if (matches.length !== 1 || (matches[0].calculation_items?.length ?? 0) > 1) return row;
  const payout = matches[0]; const item = payout.calculation_items?.[0];
  return { ...row, pay_basis_snapshot: item?.payBasis ?? payout.pay_basis, pay_rate_snapshot: item?.payRate ?? payout.pay_rate };
}

// Round once per basis/rate group, so unchanged single-rate settlements retain their rule.
// JS Date truncates timestamps to milliseconds; the DB uses date_trunc('milliseconds') too.
export function calculateRecordedPay(rows: PayRecord[]) {
  const groups = new Map<string, { basis: 'hourly' | 'daily'; rate: number; minutes: number; dates: Set<string> }>();
  const unresolvedIds: string[] = [];
  for (const row of rows) {
    if (row.status !== 'completed' || !row.check_in_at || !row.check_out_at) continue;
    const elapsed = Date.parse(row.check_out_at) - Date.parse(row.check_in_at);
    const basis = row.pay_basis_snapshot;
    const rate = Number(row.pay_rate_snapshot);
    if (!Number.isFinite(elapsed) || elapsed < 0 || !['hourly', 'daily'].includes(basis ?? '') || !Number.isSafeInteger(rate) || rate <= 0) {
      unresolvedIds.push(row.id ?? row.work_date); continue;
    }
    const raw = Math.round(elapsed / 60000);
    const recordedBreak = Number(row.break_minutes ?? 0);
    const minutes = Math.max(0, raw - (Number.isFinite(recordedBreak) ? Math.min(raw, Math.max(0, recordedBreak)) : 0));
    const key = `${basis}:${rate}`;
    const group = groups.get(key) ?? { basis: basis as 'hourly' | 'daily', rate, minutes: 0, dates: new Set<string>() };
    group.minutes += minutes; group.dates.add(row.work_date); groups.set(key, group);
  }
  const items: PayItem[] = [...groups.values()].sort((a, b) => a.basis.localeCompare(b.basis, 'en') || a.rate - b.rate).map(group => ({
    payBasis: group.basis, payRate: group.rate, workedMinutes: group.minutes, workedDays: group.dates.size,
    amount: group.basis === 'hourly' ? Math.round(group.minutes * group.rate / 60) : group.dates.size * group.rate,
  }));
  return { items, amount: items.reduce((sum, item) => sum + item.amount, 0), unresolvedIds };
}

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
const hours = (minutes: number) => `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}`;
export function payItemLabel(item: Pick<PayItem, 'payBasis' | 'payRate' | 'workedMinutes' | 'workedDays'>) {
  return item.payBasis === 'hourly' ? `시급 ${won(item.payRate)} × ${hours(item.workedMinutes)}` : `일급 ${won(item.payRate)} × ${item.workedDays}일`;
}
