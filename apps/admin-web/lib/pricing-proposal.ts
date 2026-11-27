// 예상 견적 전용. 공급가 기준이며 구독과 청구에는 적용하지 않는다.
export const TEMPORARY_MAX_DAYS = 14;
export const TEMPORARY_BASE = { day: 9900, week: 39000, twoWeeks: 69000 };
export const TEMPORARY_EXTRA = { day: 500, week: 2000, twoWeeks: 3500 };

function dateValue(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : null;
}

export function estimateDays(start: string, end: string): number | null {
  const first = dateValue(start), last = dateValue(end);
  return first === null || last === null || last < first ? null : (last - first) / 86_400_000 + 1;
}

export function temporaryNet(people: number, days: number): number | null {
  if (!Number.isInteger(people) || people < 1 || people > 50 || !Number.isInteger(days) || days < 1 || days > TEMPORARY_MAX_DAYS) return null;
  const extra = Math.max(0, people - 10);
  const day = TEMPORARY_BASE.day + extra * TEMPORARY_EXTRA.day;
  const week = TEMPORARY_BASE.week + extra * TEMPORARY_EXTRA.week;
  if (days <= 7) return Math.min(days * day, week);
  if (people > 30) return null;
  const twoWeeks = TEMPORARY_BASE.twoWeeks + extra * TEMPORARY_EXTRA.twoWeeks;
  return Math.min(week + (days - 7) * day, twoWeeks);
}

export function estimateTemporary(people: number, start: string, end: string) {
  const days = estimateDays(start, end);
  if (days === null) return null;
  const net = temporaryNet(people, days);
  if (net === null) return { days, quote: null };
  const vat = Math.round(net * 0.1);
  return { days, quote: { net, vat, total: net + vat } };
}
