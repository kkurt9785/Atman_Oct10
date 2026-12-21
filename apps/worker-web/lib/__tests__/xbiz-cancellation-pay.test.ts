import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cancellationPay, compensationFor, type CancelCause } from '../../../../packages/gig-pay/cancellation-pay';

// 예정 2027-01-15 09:00 시작. [이름, 원인, 취소 시각, 예정 지급액, 일한 만큼, 5인 이상, 확정, 기대 보상, 기대 합계, 기대 근거]
// 금액 예시 표(out/2판/XBIZ-A-결과.md)와 같은 값. 1~12 = v1 예시(그대로), 13~17 = 검증 v1·v2 반례(일한 만큼 > 예정).
const S = '2027-01-15T09:00:00+09:00';
type Row = [string, CancelCause, string, number, number, boolean, boolean, number, number, string];
const cancellationCases: Row[] = [
  ['01 사업장 3일 전', 'facility', '2027-01-12T09:00:00+09:00', 82560, 0, true, true, 0, 0, 'none'],
  ['02 사업장 24시간 1분 전', 'facility', '2027-01-14T08:59:00+09:00', 82560, 0, true, true, 0, 0, 'none'],
  ['03 사업장 23시간 59분 전', 'facility', '2027-01-14T09:01:00+09:00', 82560, 0, true, true, 57792, 57792, 'legal_floor'],
  ['04 사업장 2시간 전', 'facility', '2027-01-15T07:00:00+09:00', 82560, 0, true, true, 57792, 57792, 'legal_floor'],
  ['05 사업장 30분 전(5인 미만)', 'facility', '2027-01-15T08:30:00+09:00', 82560, 0, false, true, 57792, 57792, 'itdot_rule'],
  ['06 출근 3시간 뒤 조기 종료', 'facility', '2027-01-15T12:00:00+09:00', 82560, 30960, true, true, 36120, 67080, 'legal_floor'],
  ['07 일급 15만 1시간 전', 'facility', '2027-01-15T08:00:00+09:00', 150000, 0, true, true, 105000, 105000, 'legal_floor'],
  ['08 근무자 2시간 전', 'worker', '2027-01-15T07:00:00+09:00', 82560, 0, true, true, 0, 0, 'none'],
  ['09 무단결근', 'no_show', S, 82560, 0, true, true, 0, 0, 'none'],
  ['10 정전 1시간 전', 'force_majeure', '2027-01-15T08:00:00+09:00', 82560, 0, true, true, 0, 0, 'review'],
  ['11 확정 전 닫기', 'facility', '2027-01-15T08:00:00+09:00', 82560, 0, true, false, 0, 0, 'none'],
  ['12 4시간 근무 12시간 전', 'facility', '2027-01-14T21:00:00+09:00', 41280, 0, true, true, 28896, 28896, 'legal_floor'],
  ['13 반례: 사업장 19시 종료·일한 90,000 > 예정', 'facility', '2027-01-15T19:00:00+09:00', 82560, 90000, true, true, 0, 90000, 'legal_floor'],
  ['14 반례: 근무자 19시 종료·일한 90,000', 'worker', '2027-01-15T19:00:00+09:00', 82560, 90000, true, true, 0, 90000, 'none'],
  ['15 반례: 정전 19시 종료·일한 90,000', 'force_majeure', '2027-01-15T19:00:00+09:00', 82560, 90000, true, true, 0, 90000, 'review'],
  ['16 일한 만큼 = 예정(82,560) 뒤 사업장 종료', 'facility', '2027-01-15T18:00:00+09:00', 82560, 82560, true, true, 0, 82560, 'legal_floor'],
  ['17 예정 1원 남기고 사업장 종료', 'facility', '2027-01-15T17:59:00+09:00', 82560, 82559, true, true, 1, 82560, 'legal_floor'],
];

describe('확정 근무 취소 보상 v2 (근로기준법 제46조·제20조·제43조)', () => {
  it.each(cancellationCases)('%s', (_name, cause, cancelledAt, expectedPay, workedPay, is5Plus, confirmed, compensation, total, basis) => {
    const result = cancellationPay({ confirmed, cause, scheduledStartAt: S, cancelledAt, expectedPay, workedPay, is5Plus });
    expect(result.compensation).toBe(compensation);
    expect(result.totalPay).toBe(total);
    expect(result.basis).toBe(basis);
    expect(result.penalty).toBe(0);
  });

  it('반려 사유: 일한 만큼은 어떤 원인이든 예정 지급액으로 잘리지 않는다(합계 ≥ 일한 만큼)', () => {
    const causes: CancelCause[] = ['facility', 'worker', 'no_show', 'force_majeure'];
    for (const cause of causes) {
      for (const confirmed of [true, false]) {
        for (const worked of [0, 1, 30960, 82559, 82560, 82561, 90000, 200000]) {
          const r = cancellationPay({ confirmed, cause, scheduledStartAt: S, cancelledAt: '2027-01-15T19:00:00+09:00', expectedPay: 82560, workedPay: worked, is5Plus: true });
          expect(r.workedPay).toBe(worked);
          expect(r.totalPay).toBeGreaterThanOrEqual(worked);
          expect(r.compensation).toBeGreaterThanOrEqual(0);
          expect(r.remainingPay).toBe(Math.max(0, 82560 - worked));
        }
      }
    }
  });

  it('반려 사유: 일한 만큼이 예정보다 크면 문구도 "모두 받아요"로 맞게 나온다', () => {
    const r = cancellationPay({ confirmed: true, cause: 'facility', scheduledStartAt: S, cancelledAt: '2027-01-15T19:00:00+09:00', expectedPay: 82560, workedPay: 90000, is5Plus: true });
    expect(r.workerText).toContain('90,000원을 모두 받아요');
    expect(r.workerText).not.toContain('82,560');
    expect(r.facilityText).toContain('90,000원을 그대로 지급');
  });

  it('2판 반려 사유(부동소수 1원 부족): 잔액 46,795 → 보상 32,757·합계 68,522, 잔액 83,125 → 58,188·59,063', () => {
    const a = cancellationPay({ confirmed: true, cause: 'facility', scheduledStartAt: S, cancelledAt: '2027-01-15T12:27:56+09:00', expectedPay: 82560, workedPay: 35765, is5Plus: true });
    expect([a.compensation, a.totalPay]).toEqual([32757, 68522]);
    const b = cancellationPay({ confirmed: true, cause: 'facility', scheduledStartAt: S, cancelledAt: '2027-01-15T09:05:00+09:00', expectedPay: 84000, workedPay: 875, is5Plus: true });
    expect([b.compensation, b.totalPay]).toEqual([58188, 59063]);
    expect(b.workerText).toContain('58,188원');
  });

  it('2판 반려 사유: 잔액 0~200,000원 전부 정수식 floor((잔액 × 7 + 5) / 10) 과 같다', () => {
    let mismatch = 0;
    for (let r = 0; r <= 200000; r++) if (compensationFor(r, 0.7) !== Math.floor((r * 7 + 5) / 10)) mismatch++;
    expect(mismatch).toBe(0);
    expect(compensationFor(46795, 0.7)).toBe(32757);
    expect(compensationFor(10, 0.75)).toBe(8);
    expect(compensationFor(82560, 1)).toBe(82560);
  });

  it('근무자 취소·무단결근은 기록만 남고 돈을 떼지 않는다', () => {
    expect(cancellationPay({ confirmed: true, cause: 'worker', scheduledStartAt: S, cancelledAt: '2027-01-15T07:00:00+09:00', expectedPay: 82560, is5Plus: true }).record).toBe('worker_late_cancel');
    expect(cancellationPay({ confirmed: true, cause: 'worker', scheduledStartAt: S, cancelledAt: '2027-01-13T07:00:00+09:00', expectedPay: 82560, is5Plus: true }).record).toBe('worker_cancel');
    expect(cancellationPay({ confirmed: true, cause: 'no_show', scheduledStartAt: S, cancelledAt: S, expectedPay: 82560, is5Plus: true }).workerText).toContain('위약금은 없어요');
  });

  it('보상 비율·기한은 정책으로 바꿀 수 있다', () => {
    const result = cancellationPay({ confirmed: true, cause: 'facility', scheduledStartAt: S, cancelledAt: '2027-01-13T09:00:00+09:00', expectedPay: 100000, is5Plus: true }, { compensateWithinHours: 72, rate: 1 });
    expect(result.compensation).toBe(100000);
  });

  it('시연 유지: 1판 화면·API·시연 코드는 이 계산을 부르지 않는다(공개 시연 흐름·금액 그대로)', () => {
    const root = resolve(__dirname, '../../../..');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '.next' || name === '__tests__') continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /cancellation-pay/.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    for (const app of ['apps/worker-web', 'apps/admin-web']) walk(join(root, app));
    expect(hits).toEqual([]);
  });
});
