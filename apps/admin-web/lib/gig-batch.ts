import { withholding } from './withholding';

export type BatchCandidate = { staffId: string; name: string; amount: number };
export const MAX_GIG_BATCH = 200;

// 지급 가능 판정은 서버의 payoutBlocker가 맡아요. 여기서는 화면에 있는 대상만 더 좁혀요.
export function planGigBatch(items: BatchCandidate[], selected: ReadonlySet<string>, withhold: boolean) {
  const rows = items.filter(item => selected.has(item.staffId));
  const ids = new Set(rows.map(row => row.staffId));
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.name.trim(), (counts.get(item.name.trim()) ?? 0) + 1);
  const ambiguous = rows.some(row => (counts.get(row.name.trim()) ?? 0) > 1);
  const valid = !ambiguous && rows.length > 0 && rows.length <= MAX_GIG_BATCH && ids.size === rows.length &&
    rows.every(row => Number.isSafeInteger(row.amount) && row.amount > 0);
  const taxes = rows.map(row => withholding(row.amount, withhold));
  return {
    rows, ambiguous,
    payload: valid ? rows.map(({ staffId, amount }) => ({ staffId, expectedAmount: amount })) : [],
    gross: rows.reduce((sum, row) => sum + row.amount, 0),
    deducted: taxes.reduce((sum, tax) => sum + tax.total, 0),
    net: taxes.reduce((sum, tax) => sum + tax.net, 0),
  };
}

/** 같은 근무자 묶음인지 — 같은 명단을 다시 고르면 공제·메모·예정 입력을 지우지 않는다(깎기2 9번). */
export function sameSelection(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  return a.size === b.size && [...a].every(id => b.has(id));
}
