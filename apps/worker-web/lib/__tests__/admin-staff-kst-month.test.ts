// 단기인력 근태의 '이번 달 근무 분'(wage_calculations.calculated_at) 월 하한은 한국 시간 1일 00:00 이다.
// 급여 화면 요약(lib/db/payroll.ts 의 같은 질의)과 같은 기준. 시간대를 고정하지 않는다 — TZ 세 가지로 돌린다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { todayKST, kstMonthStartISO } from '../../../admin-web/lib/date';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const staffSrc = read('../../../admin-web/lib/db/staff.ts');
const payrollSrc = read('../../../admin-web/lib/db/payroll.ts');
// staff.ts 와 같은 방식으로 하한 문자열을 만든다.
const lowerBound = (now: Date) => `${todayKST(now).slice(0, 7)}-01T00:00:00+09:00`;
// 오프셋 없는 옛 문자열을 DB(세션 시간대 UTC)가 읽은 순간.
const oldBoundAsDbReads = (now: Date) => Date.parse(`${todayKST(now).slice(0, 7)}-01T00:00:00Z`);

describe('관리자 단기인력 근태 — 급여 계산 월 경계(KST)', () => {
  it('staff.ts 는 calculated_at 하한에 +09:00 을 붙인다(급여 화면과 같은 꼴)', () => {
    expect(staffSrc).toContain(".gte('calculated_at', `${monthStart}T00:00:00+09:00`)");
    expect(staffSrc).not.toContain(".gte('calculated_at', `${monthStart}T00:00:00`)");
    expect(payrollSrc).toContain(".gte('calculated_at',`${monthStart}T00:00:00+09:00`)");
  });

  it(`1일 00:00~08:59 KST 계산분이 그달에 포함된다 (TZ=${process.env.TZ ?? '기본'})`, () => {
    for (const now of [new Date('2027-01-01T00:10:00+09:00'), new Date('2027-01-01T08:59:00+09:00'), new Date('2027-01-20T12:00:00+09:00')]) {
      const bound = lowerBound(now);
      expect(new Date(bound).toISOString()).toBe('2026-12-31T15:00:00.000Z');
      expect(new Date(bound).toISOString()).toBe(kstMonthStartISO(now));
      for (const at of ['2027-01-01T00:00:00+09:00', '2027-01-01T00:30:00+09:00', '2027-01-01T08:59:59+09:00']) {
        expect(Date.parse(at) >= Date.parse(bound)).toBe(true);
        // 옛 문자열은 1일 09:00 KST 로 읽혀 이 계산분이 빠졌다.
        expect(Date.parse(at) >= oldBoundAsDbReads(now)).toBe(false);
      }
    }
  });

  it('12/31 23:59 KST 계산분은 1월에 들어가지 않는다', () => {
    const now = new Date('2027-01-01T00:10:00+09:00');
    expect(Date.parse('2026-12-31T23:59:59+09:00') >= Date.parse(lowerBound(now))).toBe(false);
  });
});
