import { expect, it } from 'vitest';
import { buildGigMonths, monthText } from '../../../admin-web/lib/gig-month';

const row = { staffId: 'private-id', status: 'paid', paidAt: '2026-11-30T15:00:00Z', amount: 100000, withholdingAmount: 3300, netAmount: 96700, workerConfirmStatus: 'received' } as const;
it('한국 날짜의 자정으로 월을 나누고 여러 번 받은 근무자는 한 명으로 세요', () => {
  const { sheets } = buildGigMonths([row, { ...row, paidAt: '2026-11-30T14:59:59Z' }, { ...row, workerConfirmStatus: 'missing' },
    { ...row, staffId: 'another', workerConfirmStatus: null }, { ...row, status: 'scheduled' }, { ...row, status: 'cancelled' }], '2026-12');
  expect(sheets[0]).toEqual({ month: '2026-12', workers: 2, count: 3, gross: 300000, deducted: 9900, net: 290100,
    received: 1, missing: 1, waiting: 1, inconsistent: 0 });
  expect(sheets[1].net).toBe(96700);
  expect(monthText('행사장', sheets[0])).not.toContain('private-id');
});
it('열한 번째부터도 합계에 포함하고 완료일이 없는 기록은 별도로 세요', () => {
  const { sheets, undated } = buildGigMonths([...Array(12).fill(row), { ...row, paidAt: null }, { ...row, paidAt: 'bad' }], '2026-12');
  expect(sheets[0].count).toBe(12);
  expect(undated).toBe(2);
  expect(monthText('행사장', sheets[0])).toContain('1,160,400원');
});
it('금액 불일치와 빈 달에는 내려받을 문서를 만들지 않아요', () => {
  const { sheets } = buildGigMonths([{ ...row, netAmount: 100000 }], '2027-01');
  expect(sheets[1].inconsistent).toBe(1);
  expect(sheets.map(s => monthText('행사장', s))).toEqual(['', '']);
});
