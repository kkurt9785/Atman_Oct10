// 요금제 '이번 달 사용량'의 월 경계는 한국 시간 1일 00:00 이다(서버 시간대가 UTC·서울·LA 어느 것이어도).
// 시간대를 고정하지 않는다 — TZ=UTC·Asia/Seoul·America/Los_Angeles 로 각각 돌려 같은 결과가 나와야 한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { kstMonthStartISO } from '../../../admin-web/lib/date';

// 회원권 화면 질의(.gte('occurred_at', 하한))와 같은 판정: 그 달 하한 이상, 다음 달 하한 미만.
const countsInMonthOf = (occurredAt: string, monthOf: string) => {
  const t = Date.parse(occurredAt);
  const start = Date.parse(kstMonthStartISO(new Date(monthOf)));
  const kst = new Date(Date.parse(monthOf) + 9 * 3600e3);
  const nextMonthOf = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() + 1, 15)).toISOString();
  const end = Date.parse(kstMonthStartISO(new Date(nextMonthOf)));
  return t >= start && t < end;
};
// DB consume_service_plan_usage 의 경계: date_trunc('month', timezone('Asia/Seoul', t)) — KST 연·월이 같으면 같은 달.
const dbMonthOf = (at: string) => new Date(Date.parse(at) + 9 * 3600e3).toISOString().slice(0, 7);
// 옛 계산을 Vercel(UTC) 서버에서 돌린 값 — new Date(y, m, 1) 이 UTC 로 해석된 것과 같다.
const oldUtcServerStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

describe('관리자 요금제 사용량 — 한국 시간 월 경계', () => {
  it(`1일 00:00 KST 는 전날 15:00 UTC 다 (TZ=${process.env.TZ ?? '기본'})`, () => {
    expect(kstMonthStartISO(new Date('2027-01-01T00:00:00+09:00'))).toBe('2026-12-31T15:00:00.000Z');
    expect(kstMonthStartISO(new Date('2027-01-01T08:59:59+09:00'))).toBe('2026-12-31T15:00:00.000Z');
    expect(kstMonthStartISO(new Date('2027-01-31T23:59:59+09:00'))).toBe('2026-12-31T15:00:00.000Z');
    expect(kstMonthStartISO(new Date('2026-12-31T23:59:59+09:00'))).toBe('2026-11-30T15:00:00.000Z');
    expect(kstMonthStartISO(new Date('2027-03-01T00:00:00+09:00'))).toBe('2027-02-28T15:00:00.000Z');
  });

  it('1일 00:00~08:59 KST 사용은 그달에 잡히고 DB 한도 계산과 같은 달이다', () => {
    for (const usage of ['2027-01-01T00:00:00+09:00', '2027-01-01T00:30:00+09:00', '2027-01-01T08:59:59+09:00']) {
      expect(dbMonthOf(usage)).toBe('2027-01');
      expect(countsInMonthOf(usage, '2027-01-01T00:00:00+09:00')).toBe(true); // 1일 자정 직후에 열어도
      expect(countsInMonthOf(usage, '2027-01-01T08:59:00+09:00')).toBe(true); // 1일 9시 전에 열어도
      expect(countsInMonthOf(usage, '2027-01-20T12:00:00+09:00')).toBe(true);
      expect(countsInMonthOf(usage, '2026-12-31T23:30:00+09:00')).toBe(false);
      // 옛 계산(UTC 서버)으로는 1월 중에 봐도 하한이 1일 09:00 KST 라 빠졌다.
      const oldStart = oldUtcServerStart(new Date('2027-01-20T12:00:00+09:00'));
      expect(oldStart).toBe('2027-01-01T00:00:00.000Z');
      expect(Date.parse(usage) >= Date.parse(oldStart)).toBe(false);
    }
  });

  it('1일 00:00~08:59 KST 에 화면을 열면 지난달이 아니라 이번 달만 보인다', () => {
    const viewedAt = new Date('2027-01-01T08:00:00+09:00');
    expect(kstMonthStartISO(viewedAt)).toBe('2026-12-31T15:00:00.000Z');
    expect(countsInMonthOf('2026-12-15T12:00:00+09:00', viewedAt.toISOString())).toBe(false);
    // 옛 계산(UTC 서버)은 이 시각을 아직 12월로 보고 12월 사용 전체를 '이번 달'로 보였다.
    expect(oldUtcServerStart(viewedAt)).toBe('2026-12-01T00:00:00.000Z');
  });

  it('12월 31일 23:59 KST 사용은 12월에 잡히고 1월에는 안 잡힌다', () => {
    const usage = '2026-12-31T23:59:59+09:00';
    expect(dbMonthOf(usage)).toBe('2026-12');
    expect(countsInMonthOf(usage, '2026-12-01T00:00:00+09:00')).toBe(true);
    expect(countsInMonthOf(usage, '2027-01-01T00:30:00+09:00')).toBe(false);
  });

  it('회원권 화면은 한국 시간 월 하한을 쓴다', () => {
    const page = readFileSync(fileURLToPath(new URL('../../../admin-web/app/membership/page.tsx', import.meta.url)), 'utf8');
    expect(page).toContain(".gte('occurred_at',kstMonthStartISO())");
    expect(page).not.toMatch(/new Date\(new Date\(\)\.getFullYear\(\),new Date\(\)\.getMonth\(\),1\)/);
  });
});
