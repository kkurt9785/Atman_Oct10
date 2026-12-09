import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { benefitBoard, fullAlert, minuteOf, monthEndAlert, newlyFull, nowHint, performanceAmount, planTier, PLANS, type BenefitTx, type PlanCard } from './benefits.core';
import { cardProgress } from './finance';
import type { Card, Expense } from './model';

const plan = PLANS['shinhan-dplus'];
const card: PlanCard = { id: 'd', benefit_plan: 'shinhan-dplus', plan_start_month: '2026-12-01', excluded_categories: ['관리비', '세금', '상품권'] };
let n = 0;
// A collected Shinhan approval: the time sits in the message text, as in a real push.
const pay = (date: string, time: string, title: string, amount: number, category = '식비', extra: Partial<BenefitTx> = {}): BenefitTx =>
  ({ id: `t${++n}`, card_id: 'd', date, title, amount, category, kind: 'expense', source: 'push', raw_text: `신한카드(0351)승인 김*한 ${amount.toLocaleString('ko-KR')}원(일시불)${date.slice(5).replace('-', '/')} ${time} ${title}`, ...extra });
const group = (b: ReturnType<typeof benefitBoard>, id: string) => b!.groups.find(g => g.id === id)!;

describe('shared copy', () => {
  it('the functions use the same file', () => {
    expect(readFileSync(new URL('../supabase/functions/_shared/benefits.core.ts', import.meta.url), 'utf8')).toBe(readFileSync(new URL('./benefits.core.ts', import.meta.url), 'utf8'));
  });
});

describe('tier', () => {
  it('a new card runs on the first tier in its registration month and the next, whatever last month was', () => {
    expect(planTier(plan, 0, '2026-12', '2026-12-01')).toBe(1);
    expect(planTier(plan, 0, '2027-01', '2026-12-01')).toBe(1);
    expect(planTier(plan, 850000, '2027-01', '2026-12-01')).toBe(2); // 80만 reached in December → January already on tier 2
    expect(planTier(plan, 0, '2027-02', '2026-12-01')).toBe(0);
    expect(planTier(plan, 785000, '2027-02', '2026-12-01')).toBe(1); // 80만 spent but 가스 1.5만 does not count
    expect(planTier(plan, 1800000, '2027-02', null)).toBe(4);
  });
  it('last month counts without 관리비 and gas, like the card company', () => {
    const txs = [pay('2027-01-03', '12:00', '식당', 785000), pay('2027-01-20', '09:00', '서울도시가스', 15000, '관리비')];
    expect(performanceAmount(card, txs, '2027-01')).toBe(785000);
    expect(benefitBoard(card, txs, '2027-02')!.tier).toBe(1);
  });
  it('matches the app card progress', () => {
    const c = { ...card, family_id: 'f', name: 'D+', holder: '', budget: 0, credit_limit: 0, perf_override_month: '2027-01-01', perf_override_amount: 300000, perf_override_date: '2027-01-10' } as Card;
    const txs = [pay('2027-01-05', '12:00', '식당', 50000), pay('2027-01-15', '12:00', '식당', 70000), pay('2027-01-16', '12:00', '세무서', 9000, '세금')];
    expect(performanceAmount(c, txs, '2027-01')).toBe(cardProgress(c, txs as unknown as Expense[], '2027-01').amount);
  });
});

describe('stamps', () => {
  it('lunch fills the time plan by count: five 1만 원 lunches on the first tier', () => {
    const txs = ['02', '03', '04', '07', '08'].map(d => pay(`2026-12-${d}`, '12:30', '백청우칼국수', 32000));
    const b = benefitBoard(card, txs, '2026-12');
    expect(group(b, 'time')).toMatchObject({ cap: 5000, used: 5000, stamps: 5, left: 0, full: true });
    const before = benefitBoard(card, txs.slice(0, 4), '2026-12');
    expect(group(before, 'time')).toMatchObject({ left: 1, full: false });
    expect(newlyFull(before, b).map(g => g.id)).toEqual(['time']);
    expect(fullAlert(b!, newlyFull(before, b)).title).toBe('신한 D+ 점심·카페·편의점·배달 도장 다 찼어요');
  });
  it('outside the hours, on the same day, or under a non-listed cafe nothing is used', () => {
    const txs = [
      pay('2026-12-02', '16:10', '김밥천국', 12000), // lunch window closed at 15:00
      pay('2026-12-02', '12:00', '칼국수', 12000), pay('2026-12-02', '13:00', '국밥', 12000), // second restaurant that day
      pay('2026-12-03', '10:00', '동네카페', 6000, '카페'), // only the six listed cafe brands
      pay('2026-12-03', '10:30', '스타벅스 강남점', 6000, '카페'),
      pay('2026-12-03', '20:00', 'CU 수원점', 4000), pay('2026-12-03', '21:00', '배달의민족', 25000),
    ];
    const b = benefitBoard(card, txs, '2026-12')!;
    expect(b.hits.map(h => [h.area, h.discount])).toEqual([['음식점', 1000], ['카페', 600], ['편의점', 400], ['배달앱', 1000]]);
  });
  it('a hand-typed record without a time is never guessed into a time window', () => {
    const t = { ...pay('2026-12-02', '12:00', '칼국수', 12000), raw_text: null, source: 'manual' };
    expect(minuteOf(t)).toBeNull();
    expect(benefitBoard(card, [t], '2026-12')!.hits).toEqual([]);
    expect(minuteOf({ ...t, source: 'push', created_at: '2026-12-02T03:31:00Z' })).toBe(12 * 60 + 31); // arrival time in KST
  });
  it('shopping: 5만 원 per payment, the first tier holds three, the 1st doubles the first one', () => {
    const txs = [pay('2026-12-01', '11:00', '이마트 수원점', 80000), pay('2026-12-05', '11:00', '쿠팡', 50000, '쇼핑'), pay('2026-12-06', '11:00', '올리브영', 30000, '쇼핑')];
    const b = benefitBoard(card, txs, '2026-12')!;
    expect(b.hits.map(h => h.discount)).toEqual([10000, 5000]); // 5만 × 10% × 2 on Plan Day, then the cap (1.5만) runs out
    expect(group(b, 'daily')).toMatchObject({ cap: 15000, used: 15000, full: true });
    expect(b.cashback).toEqual({ done: true, date: '2026-12-01', title: '이마트 수원점' });
  });
  it('excludes canceled, interest-free installment and 이마트24', () => {
    const txs = [pay('2026-12-09', '11:00', '롯데마트', 50000, '식비', { canceled_by: 'x' }), { ...pay('2026-12-10', '11:00', '이마트', 50000), raw_text: '신한카드 승인 50,000원 무이자 3개월 12/10 11:00 이마트' }, pay('2026-12-11', '20:00', '이마트24', 12000)];
    const b = benefitBoard(card, txs, '2026-12')!;
    expect(b.hits.map(h => h.area)).toEqual(['편의점']);
    expect(b.cashback.done).toBe(false);
  });
  it('gas and phone autopay share the monthly cap', () => {
    const txs = [pay('2027-04-20', '09:00', '서울도시가스', 15000, '관리비'), pay('2027-04-21', '09:00', 'SKT 통신요금', 70000, '통신'), pay('2027-04-22', '09:00', 'KT', 30000, '통신')];
    const b = benefitBoard({ ...card, plan_start_month: '2026-12-01' }, [...txs, pay('2027-03-05', '12:00', '식당', 500000)], '2027-04')!;
    expect(b.tier).toBe(1);
    expect(b.hits.map(h => [h.area, h.discount])).toEqual([['공과금 자동납부', 1500], ['통신 자동납부', 3500]]); // 5천 cap, phone once a month
  });
  it('below the first tier there is nothing to stamp', () => {
    const b = benefitBoard(card, [pay('2027-02-03', '12:00', '칼국수', 12000)], '2027-02')!;
    expect(b.tier).toBe(0);
    expect(b.hits).toEqual([]);
    expect(monthEndAlert(b, '2027-02-25')).toBeNull();
  });
});

describe('reminders', () => {
  it('the 25th lists open stamps and the won left', () => {
    const b = benefitBoard(card, [pay('2026-12-02', '12:00', '칼국수', 12000), pay('2026-12-03', '11:00', '이마트', 50000)], '2026-12')!;
    expect(monthEndAlert(b, '2026-12-25')).toEqual({ title: '신한 D+ 도장이 남았어요', body: '점심·카페·편의점·배달 4번 · 마트·온라인·올리브영 2번 · 남은 7일 안에 신한 D+로 결제하면 14,000원 더 받아요.' });
  });
  it('the board header says what D+ pays for now and skips what today already used', () => {
    const b = benefitBoard(card, [pay('2026-12-09', '12:00', '칼국수', 12000)], '2026-12', '2026-12-09')!;
    expect(nowHint(b, new Date(2026, 11, 9, 13, 5))).toBe('지금 13:05 · 15시까지 카페는 신한 D+로 (1만 원 이상이면 1,000원)');
    expect(nowHint(b, new Date(2026, 11, 9, 19, 0))).toBe('지금 19:00 · 22시까지 편의점·배달앱은 신한 D+로 (1만 원 이상이면 1,000원)');
    expect(nowHint(b, new Date(2026, 11, 9, 16, 0))).toBeNull();
  });
});
