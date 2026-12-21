import { expect, it } from 'vitest';
import { planGigBatch } from '../../../admin-web/lib/gig-batch';

const items = [54000, 88000, 123450].map((amount, i) => ({ staffId: String(i), name: '근무자' + i, amount }));
it('명단에서 빠진 사람을 ID로 구분하고 고른 금액만 전송해요', () => {
  const result = planGigBatch(items, new Set(['0', '2', 'removed']), false);
  expect(result.payload).toEqual([{ staffId: '0', expectedAmount: 54000 }, { staffId: '2', expectedAmount: 123450 }]);
  expect([result.gross, result.deducted, result.net]).toEqual([177450, 0, 177450]);
});
it('공제는 근무자별로 계산한 뒤 합쳐요', () => {
  const result = planGigBatch(items, new Set(['0', '2']), true);
  expect([result.gross, result.deducted, result.net]).toEqual([177450, 5850, 171600]);
});
it('0명, 중복 ID, 0원은 전송 목록을 만들지 않아요', () => {
  expect(planGigBatch(items, new Set(), false).payload).toEqual([]);
  expect(planGigBatch([...items, items[0]], new Set(['0']), false).payload).toEqual([]);
  expect(planGigBatch([{ ...items[0], amount: 0 }], new Set(['0']), false).payload).toEqual([]);
});
it('200명까지 한 번에 기록할 수 있어요', () => {
  const many = Array.from({ length: 201 }, (_, i) => ({ ...items[0], staffId: String(i), name: '근무자' + i }));
  const ids = new Set(many.map(item => item.staffId));
  expect(planGigBatch(many, ids, false).payload).toEqual([]);
  ids.delete('200');
  expect(planGigBatch(many, ids, false).payload).toHaveLength(200);
});

it('동명이인이 있으면 해당 근무자는 개인별 기록으로 안내해요', () => {
  const same = [...items, { ...items[0], staffId: 'another' }];
  expect(planGigBatch(same, new Set(['0']), false).payload).toEqual([]);
  expect(planGigBatch(same, new Set(['1', '2']), false).payload).toHaveLength(2);
});
