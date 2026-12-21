import { payoutDateKST } from './shared/gig-pay/calculation';
import type { GigPayout } from './db/gig-payouts';

type Entry = Pick<GigPayout, 'staffId' | 'status' | 'paidAt' | 'amount' | 'withholdingAmount' | 'netAmount' | 'workerConfirmStatus'>;
export type MonthSheet = {
  month: string; workers: number; count: number; gross: number; deducted: number; net: number;
  received: number; missing: number; waiting: number; inconsistent: number;
};

function emptySheet(month: string): MonthSheet {
  return { month, workers: 0, count: 0, gross: 0, deducted: 0, net: 0, received: 0, missing: 0, waiting: 0, inconsistent: 0 };
}

// 지급 완료 시각의 한국 날짜로만 모아요. 예정일·근무월로 대체하지 않아요.
// 근무자 ID는 인원 계산에만 쓰고 브라우저에는 월별 합계만 전달해요.
export function buildGigMonths(entries: Entry[], currentMonth: string) {
  const grouped = new Map<string, MonthSheet>([[currentMonth, emptySheet(currentMonth)]]);
  const workers = new Map<string, Set<string>>();
  let undated = 0;
  for (const entry of entries) {
    if (entry.status !== 'paid') continue;
    const month = payoutDateKST(entry.paidAt, null).slice(0, 7);
    if (!month) { undated++; continue; }
    const sheet = grouped.get(month) ?? emptySheet(month);
    const ids = workers.get(month) ?? new Set<string>();
    ids.add(entry.staffId);
    workers.set(month, ids);
    sheet.workers = ids.size;
    sheet.count++;
    if (entry.workerConfirmStatus === 'received') sheet.received++;
    else if (entry.workerConfirmStatus === 'missing') sheet.missing++;
    else sheet.waiting++;
    const { amount, withholdingAmount, netAmount } = entry;
    if (![amount, withholdingAmount, netAmount].every(n => Number.isSafeInteger(n) && n >= 0) ||
        amount - withholdingAmount !== netAmount) {
      sheet.inconsistent++;
    } else {
      sheet.gross += amount; sheet.deducted += withholdingAmount; sheet.net += netAmount;
    }
    grouped.set(month, sheet);
  }
  return { sheets: [...grouped.values()].sort((a, b) => b.month.localeCompare(a.month)), undated };
}

export const monthWon = (v: number) => `${v.toLocaleString('ko-KR')}원`;

export function monthText(facility: string, sheet: MonthSheet) {
  if (sheet.inconsistent || !sheet.count) return '';
  return [
    `${facility.replace(/[\r\n]+/g, ' ')} · ${sheet.month} 단기 근무 지급 정리`,
    '한국 시간으로 이체 완료를 기록한 달 기준이에요. 지급 예정과 취소는 제외해요.',
    `근무자 ${sheet.workers}명 · 지급 완료 ${sheet.count}건`,
    `세전 ${monthWon(sheet.gross)} · 공제 ${monthWon(sheet.deducted)} · 실지급 ${monthWon(sheet.net)}`,
    `입금 확인 ${sheet.received}건 · 확인 대기 ${sheet.waiting}건 · 미입금 응답 ${sheet.missing}건`,
    '은행의 이체 증빙이나 근무일 기준 신고 자료로 쓸 수 없어요.',
  ].join('\n');
}

/** 접힌 '월말 지급 정리 한 장' 줄 — 펼치지 않고 달·건수·실지급·미입금 응답을 본다(깎기2 9번). 펼친 칸이 합계를 숨기는 조건이면 여기서도 숨긴다. */
export function monthSummaryLine(sheet: MonthSheet, undated: number) {
  const parts = [`${sheet.month} 완료 ${sheet.count}건`];
  if (sheet.count && !undated && !sheet.inconsistent) parts.push(`실지급 ${monthWon(sheet.net)}`);
  if (sheet.count) parts.push(`미입금 응답 ${sheet.missing}건`);
  return parts.join(' · ');
}
