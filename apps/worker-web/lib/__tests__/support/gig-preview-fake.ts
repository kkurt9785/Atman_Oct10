// 시험용 가짜 gig_pay_preview — supabase/migrations/20261223030000_money_core.sql 의 gig_recorded_pay_items 와 같은 규칙.
// 앱 코드는 이 계산을 하지 않는다(금액은 DB 한 곳). 실제 DB 값은 supabase/tests/money_core_transaction.sql 이 확인한다
// (U-W16 G1~G9 · U-W17 W1 · U-W20·W21 · U-X1 · U-X11 · A-11 짧은 근무 · 1판 대조). 여기서는 보드가 DB 값을 그대로 옮기는지만 본다.
import type { GigPayLine, GigPayPreview, GigPayPreviewer } from '../../../../admin-web/lib/db/gig-payouts';

export type FakeAttendance = {
  id: string; work_date: string; check_in_at: string | null; check_out_at: string | null; break_minutes: number | null;
  pay_basis_snapshot?: string | null; pay_rate_snapshot?: number | null;
};

const RATES: Record<number, number> = { 2026: 10320, 2027: 10700 };
const kstYear = (ms: number) => new Date(ms + 9 * 3600_000).getUTCFullYear();

function reference(checkIn: number, checkOut: number): number | null {
  // 자정 정각 퇴근은 다음 해를 넣지 않는다. JS 시각은 ms 까지라 '퇴근 − 1µs' 대신 1ms 를 뺀다(µs 경계는 SQL 시험이 본다)
  const first = kstYear(checkIn), last = Math.max(first, kstYear(checkOut - 1));
  let max = 0;
  for (let year = first; year <= last; year++) { if (!RATES[year]) return null; max = Math.max(max, RATES[year]); }
  return max;
}

export function fakeGigPreview(rows: FakeAttendance[]): GigPayPreviewer & { calls: string[][] } {
  const calls: string[][] = [];
  const previewer = async (ids: string[]): Promise<GigPayPreview> => {
    calls.push([...ids]);
    const picked = rows.filter(row => ids.includes(row.id));
    const work = picked.map(row => {
      const inMs = row.check_in_at ? Date.parse(row.check_in_at) : NaN, outMs = row.check_out_at ? Date.parse(row.check_out_at) : NaN;
      const elapsed = Number.isFinite(inMs) && Number.isFinite(outMs) ? Math.round((outMs - inMs) / 60000) : null;
      const minutes = elapsed === null ? null : Math.max(0, elapsed - Math.min(elapsed, Math.max(0, row.break_minutes ?? 0)));
      const basis = row.pay_basis_snapshot ?? null, rate = row.pay_rate_snapshot ?? null;
      const priced = (basis === 'hourly' || basis === 'daily') && rate !== null && rate > 0 && elapsed !== null && outMs >= inMs;
      const ref = basis === 'hourly' && elapsed !== null ? reference(inMs, outMs) : null;
      const shortfallRaw = priced && basis === 'hourly' && ref !== null && ref > rate! ? minutes! * (ref - rate!) : 0;
      return { row, elapsed, minutes, basis, rate, priced, ref, shortfallRaw };
    });
    const groups = new Map<string, { basis: string; rate: number; minutes: number; dates: Set<string> }>();
    for (const w of work.filter(w => w.priced)) {
      const key = `${w.basis}|${w.rate}`;
      const group = groups.get(key) ?? groups.set(key, { basis: w.basis!, rate: w.rate!, minutes: 0, dates: new Set() }).get(key)!;
      group.minutes += w.minutes!; group.dates.add(w.row.work_date);
    }
    const items = [...groups.values()].sort((a, b) => a.basis < b.basis ? -1 : a.basis > b.basis ? 1 : a.rate - b.rate).map(g => ({
      payBasis: g.basis as 'hourly' | 'daily', payRate: g.rate, workedMinutes: g.minutes, workedDays: g.dates.size,
      amount: g.basis === 'hourly' ? Math.round(g.minutes * g.rate / 60) : g.dates.size * g.rate,
    }));
    const below = work.filter(w => w.shortfallRaw > 0);
    const lines: GigPayLine[] = work.map(w => ({
      attendanceId: w.row.id, workDate: w.row.work_date, payBasis: w.basis, payRate: w.rate, workedMinutes: w.priced ? w.minutes! : 0,
      minimumReference: w.priced ? w.ref : null, shortfall: Math.round(w.shortfallRaw / 60), needsReview: !w.priced,
      breakExceedsWork: w.elapsed !== null && Math.max(0, w.row.break_minutes ?? 0) > w.elapsed,
    }));
    return {
      amount: items.reduce((sum, item) => sum + item.amount, 0), items, lines,
      workedMinutes: work.reduce((sum, w) => sum + (w.minutes ?? 0), 0),
      workedDays: new Set(picked.map(row => row.work_date)).size,
      breakMinutes: work.reduce((sum, w) => sum + (w.minutes === null ? 0 : Math.max(0, w.elapsed!) - w.minutes), 0),
      shortfallTotal: Math.round(below.reduce((sum, w) => sum + w.shortfallRaw, 0) / 60), belowMinimumCount: below.length,
      minimumReference: below.length ? Math.max(...below.map(w => w.ref!)) : null,
      unknownYearCount: work.filter(w => w.priced && w.basis === 'hourly' && w.ref === null).length,
      reviewIds: work.filter(w => !w.priced).map(w => w.row.id), breakExceedsCount: work.filter(w => w.priced && w.elapsed !== null && Math.max(0, w.row.break_minutes ?? 0) > w.elapsed).length,
    };
  };
  return Object.assign(previewer, { calls });
}
