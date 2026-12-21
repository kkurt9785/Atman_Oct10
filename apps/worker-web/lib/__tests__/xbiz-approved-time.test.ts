import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { approvedShiftTime, assertApprovable, scheduledBreakOverlapMs, type ExtraApproval } from '../../../../packages/gig-pay/approved-time';
import { estimatedShiftPay } from '../shared/gig-pay/shift-pay';
import { calculateRecordedPay } from '../shared/gig-pay/recorded-pay';

const at = (time: string) => `2027-01-15T${time}+09:00`;
const WAGE = 10320;
const base = (checkIn: string, checkOut: string, approval: ExtraApproval | null, breakMinutes: number | null = null, start = '09:00:00', end = '18:00:00') =>
  ({ scheduledStartAt: at(start), scheduledEndAt: at(end), checkInAt: at(checkIn), checkOutAt: at(checkOut), breakMinutes, approval, hourlyWage: WAGE });
const recordedNow = (checkIn: string, checkOut: string, breakMinutes: number | null) =>
  calculateRecordedPay([{ work_date: '2027-01-15', status: 'completed', check_in_at: at(checkIn), check_out_at: at(checkOut), break_minutes: breakMinutes, pay_basis_snapshot: 'hourly', pay_rate_snapshot: WAGE }]).amount;

// 금액 예시 표(out/2판/XBIZ-A-결과.md 의 02 표와 같은 값). 예정 09:00~18:00(예정 휴게 60분), 시급 10,320원.
// [번호, 출근, 퇴근, 승인, 기록 휴게, 상태, 정산(pay, 고르기 전 null), 화면 예상액, 모두 인정, 인정 안 함, minute_round 정산]
type Row = [string, string, string, ExtraApproval | null, number | null, 'ready' | 'needs_decision', number | null, number, number, number, number | null];
const cases: Row[] = [
  ['01 정시', '09:00:00', '18:00:00', null, null, 'ready', 82560, 82560, 82560, 82560, 82560],
  ['02 08~20 고르기 전', '08:00:00', '20:00:00', null, null, 'needs_decision', null, 113520, 113520, 82560, null],
  ['03 08~20 늦게만 인정', '08:00:00', '20:00:00', { earlyMinutes: 0, lateMinutes: 'all' }, null, 'ready', 103200, 103200, 113520, 82560, 103200],
  ['04 08~20 모두 인정', '08:00:00', '20:00:00', { earlyMinutes: 'all', lateMinutes: 'all' }, null, 'ready', 113520, 113520, 113520, 82560, 113520],
  ['05 08~20 인정 안 함', '08:00:00', '20:00:00', { earlyMinutes: 0, lateMinutes: 0 }, null, 'ready', 82560, 82560, 113520, 82560, 82560],
  ['06 20분 지각', '09:20:00', '18:00:00', null, null, 'ready', 79120, 79120, 79120, 79120, 79120],
  ['07 17:29:59 퇴근', '09:00:00', '17:29:59', null, null, 'ready', 77398, 77398, 77398, 77398, 77400],
  ['08 17:30:00 퇴근', '09:00:00', '17:30:00', null, null, 'ready', 77400, 77400, 77400, 77400, 77400],
  ['09 12:59:59 퇴근', '09:00:00', '12:59:59', null, null, 'ready', 41278, 41278, 41278, 41278, 41280],
  ['10 13:00:00 퇴근', '09:00:00', '13:00:00', null, null, 'ready', 41280, 41280, 41280, 41280, 41280],
  ['11 30분 연장에 45분 인정', '09:00:00', '18:30:00', { earlyMinutes: 0, lateMinutes: 45 }, null, 'ready', 87720, 87720, 87720, 82560, 87720],
  ['17 2시간 일찍 퇴근(예정 휴게 60 — 지금 DB 67,080 보다 5,160원 적음, H2 ④ 결과)', '09:00:00', '16:00:00', null, null, 'ready', 61920, 61920, 61920, 61920, 61920],
  ['12 반례 앞뒤 30초·휴게 60 고르기 전', '08:59:30', '18:00:30', null, 60, 'needs_decision', null, 82732, 82732, 82560, null],
  ['13 반례 앞뒤 30초·휴게 60 모두 인정', '08:59:30', '18:00:30', { earlyMinutes: 'all', lateMinutes: 'all' }, 60, 'ready', 82732, 82732, 82732, 82560, 82732],
  ['14 반례 앞뒤 29초·휴게 60 고르기 전', '08:59:31', '18:00:29', null, 60, 'needs_decision', null, 82727, 82727, 82560, null],
  ['15 반례 앞뒤 29초·휴게 60 모두 인정', '08:59:31', '18:00:29', { earlyMinutes: 'all', lateMinutes: 'all' }, 60, 'ready', 82727, 82727, 82727, 82560, 82732],
  ['16 반례 앞뒤 29초·휴게 60 인정 안 함', '08:59:31', '18:00:29', { earlyMinutes: 0, lateMinutes: 0 }, 60, 'ready', 82560, 82560, 82727, 82560, 82560],
];

describe('예정 밖 시간 v2 — H2 결정(자동 버림 금지·고르기 전 승인 불가·예상액은 인정 기준·휴게는 기록/예정 기준)', () => {
  it.each(cases)('%s', (_n, checkIn, checkOut, approval, breakMinutes, status, pay, estimated, all, none, minutePay) => {
    const r = approvedShiftTime(base(checkIn, checkOut, approval, breakMinutes));
    expect([r.status, r.pay, r.estimatedPay, r.payIfAllApproved, r.payIfNoneApproved]).toEqual([status, pay, estimated, all, none]);
    expect(approvedShiftTime({ ...base(checkIn, checkOut, approval, breakMinutes), rounding: 'minute_round' }).pay).toBe(minutePay);
  });

  it('반려 사유(구간별 반올림): 앞뒤 30초를 모두 인정해도 1분씩 올리지 않는다 — v1 82,904원 → 82,732원(지금 앱과 같음)', () => {
    const r = approvedShiftTime(base('08:59:30', '18:00:30', { earlyMinutes: 'all', lateMinutes: 'all' }, 60));
    expect(r.paidSeconds).toBe(481 * 60);
    expect(r.pay).toBe(82732);
    expect(r.pay).toBe(recordedNow('08:59:30', '18:00:30', 60));
  });

  it('반려 사유(구간별 반올림): 앞뒤 29초를 모두 인정하면 v1 82,560원이 아니라 실제 시간 — 지금 앱 식이면 82,732원, H4 ②면 82,727원', () => {
    const input = base('08:59:31', '18:00:29', { earlyMinutes: 'all', lateMinutes: 'all' }, 60);
    expect(approvedShiftTime({ ...input, rounding: 'minute_round' }).pay).toBe(recordedNow('08:59:31', '18:00:29', 60));
    expect(approvedShiftTime({ ...input, rounding: 'minute_round' }).pay).toBe(82732);
    // H4 ②: (540분 58초 − 60분) × 10,320 / 3,600 = 82,726.26… → 올림 82,727
    expect(approvedShiftTime(input).pay).toBe(82727);
  });

  it('반려 사유(승인 누락): 1분이 안 되는 예정 밖(58초)도 고르기 전에는 승인할 수 없다', () => {
    const r = approvedShiftTime(base('08:59:31', '18:00:29', null, 60));
    expect(r.pendingSeconds).toBe(58);
    expect(r.status).toBe('needs_decision');
    expect(r.canApprove).toBe(false);
    expect(r.pay).toBeNull();
    expect(() => assertApprovable(r)).toThrow('먼저 골라');
    const decided = approvedShiftTime(base('08:59:31', '18:00:29', { earlyMinutes: 0, lateMinutes: 1 }, 60));
    expect(decided.approvedExtraSeconds).toBe(29);
    expect(() => assertApprovable(decided)).not.toThrow();
  });

  it('반려 사유: 모두 인정 = 전체 구간을 한 번에 계산한 값(무작위 2,000건) — minute_round 는 지금 앱 calculateRecordedPay 와 같고, H4 ② 는 원시 초 합산 후 한 번 올림', () => {
    let seed = 20261222;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const clock = (sec: number) => `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
    for (let i = 0; i < 2000; i++) {
      const inSec = 7 * 3600 + rand(3 * 3600);
      const outSec = Math.min(23 * 3600 + 59 * 60, inSec + 60 + rand(13 * 3600));
      const brk = rand(4) * 30;
      const input = base(clock(inSec), clock(outSec), { earlyMinutes: 'all', lateMinutes: 'all' }, brk);
      expect(approvedShiftTime({ ...input, rounding: 'minute_round' }).pay).toBe(recordedNow(clock(inSec), clock(outSec), brk));
      const workedSec = Math.max(0, (outSec - inSec) - Math.min(outSec - inSec, brk * 60));
      expect(approvedShiftTime(input).pay).toBe(Math.ceil((workedSec * WAGE) / 3600 - 1e-9));
      const none = approvedShiftTime(base(clock(inSec), clock(outSec), { earlyMinutes: 0, lateMinutes: 0 }, brk));
      const half = approvedShiftTime(base(clock(inSec), clock(outSec), { earlyMinutes: rand(90), lateMinutes: rand(300) }, brk));
      expect(none.pay!).toBeLessThanOrEqual(half.pay!);
      expect(half.pay!).toBeLessThanOrEqual(approvedShiftTime(input).pay!);
    }
  });

  it('예상액은 인정 기준: 고르기 전 화면 예상액 = 모두 인정 금액, 정산 금액은 없음', () => {
    const r = approvedShiftTime(base('08:00:00', '20:00:00', null));
    expect(r.estimatedPay).toBe(r.payIfAllApproved);
    expect(r.pay).toBeNull();
    expect(r.facilityText).toContain('고르기 전에는 지급을 승인할 수 없어요');
  });

  it('휴게는 기록(없으면 예정) 기준: 09:00 출근, 퇴근을 1초씩 늦춰도 정산·예상액이 줄지 않는다(A-17, 09:00~21:00 전수)', () => {
    let prevPay = -1, prevEstimate = -1;
    for (let sec = 9 * 3600; sec <= 21 * 3600; sec++) {
      const out = `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      const approved = approvedShiftTime(base('09:00:00', out, { earlyMinutes: 0, lateMinutes: 'all' }));
      const undecided = approvedShiftTime(base('09:00:00', out, null));
      expect(approved.pay!).toBeGreaterThanOrEqual(prevPay);
      expect(undecided.estimatedPay).toBeGreaterThanOrEqual(prevEstimate);
      prevPay = approved.pay!; prevEstimate = undecided.estimatedPay;
    }
  });

  it('휴게: 기록이 있으면 기록, 없으면 예정 휴게(넘겨 준 값 우선) — 4시간 이하는 빼지 않는다', () => {
    expect(approvedShiftTime(base('09:00:00', '18:00:00', null, 30)).breakSource).toBe('recorded');
    expect(approvedShiftTime(base('09:00:00', '18:00:00', null, 30)).pay).toBe(87720);
    expect(approvedShiftTime({ ...base('09:00:00', '18:00:00', null), scheduledBreakMinutes: 30 }).pay).toBe(87720);
    const t = (h: string) => Date.parse(at(h));
    expect(scheduledBreakOverlapMs(t('09:00:00'), t('18:00:00'), t('09:00:00'), t('13:00:00'), 60)).toBe(0);
    expect(scheduledBreakOverlapMs(t('09:00:00'), t('18:00:00'), t('09:00:00'), t('13:30:00'), 60)).toBe(30 * 60000);
    expect(scheduledBreakOverlapMs(t('09:00:00'), t('18:00:00'), t('09:00:00'), t('18:00:00'), 60)).toBe(60 * 60000);
  });

  it('2판 반려 사유(예정 휴게 축소): 예정·실제 09:00~13:15, 예정 휴게 30분, 기록 없음 → 30분을 다 빼 225분 38,700원(공고와 같음)', () => {
    const r = approvedShiftTime({ ...base('09:00:00', '13:15:00', null, null, '09:00:00', '13:15:00'), scheduledBreakMinutes: 30 });
    expect([r.status, r.breakSource, r.breakSeconds, r.pay]).toEqual(['ready', 'scheduled', 1800, 38700]);
    expect(r.pay).toBe(estimatedShiftPay('09:00', '13:15', WAGE));
  });

  it('2판 반려 사유: 정시 출퇴근이면 예정 길이 1~719분 전부 공고 예상 지급액과 같다(시급 3종, minute_round 는 지금 공고 식과 1원도 안 다름)', () => {
    const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    for (const wage of [WAGE, 10030, 12345]) {
      for (let len = 1; len <= 719; len++) {
        const end = hhmm(9 * 60 + len);
        const input = { scheduledStartAt: at('09:00:00'), scheduledEndAt: at(`${end}:00`), checkInAt: at('09:00:00'), checkOutAt: at(`${end}:00`), breakMinutes: null, approval: null, hourlyWage: wage };
        expect(approvedShiftTime({ ...input, rounding: 'minute_round' }).pay).toBe(estimatedShiftPay('09:00', end, wage));
        if (wage === WAGE) expect(approvedShiftTime(input).pay).toBe(estimatedShiftPay('09:00', end, wage));
      }
    }
  });

  it('2판 부수 사항: 앞뒤 1ms 예정 밖도 승인은 막고 안내는 "0분"이 아니라 "1초 미만"', () => {
    const r = approvedShiftTime({ ...base('08:59:59.999', '18:00:00.001', null, 0) });
    expect(r.status).toBe('needs_decision');
    expect(r.facilityText).not.toContain('예정 밖 0분');
    expect(r.facilityText).toContain('1초 미만');
  });

  it('휴게 기록 없음: 출근을 1초씩 앞당겨도(07:00~13:00 출근) 정산이 줄지 않는다', () => {
    let prev = -1;
    for (let sec = 13 * 3600; sec >= 9 * 3600; sec--) {
      const ci = `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      const p = approvedShiftTime(base(ci, '18:00:00', null)).pay!;
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
  });

  it('인정 분이 실제보다 크면 실제까지만, 음수·NaN 은 거부', () => {
    expect(approvedShiftTime(base('08:50:00', '18:00:00', { earlyMinutes: 999, lateMinutes: 999 })).approvedExtraSeconds).toBe(600);
    expect(() => approvedShiftTime(base('08:50:00', '18:00:00', { earlyMinutes: -1, lateMinutes: 0 }))).toThrow();
    expect(() => approvedShiftTime(base('08:50:00', '18:00:00', { earlyMinutes: Number.NaN, lateMinutes: 0 }))).toThrow();
  });

  it('시연 유지: 1판 화면·API·시연 코드는 이 계산을 부르지 않는다(공개 시연 흐름·금액 그대로)', () => {
    const root = resolve(__dirname, '../../../..');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '.next' || name === '__tests__') continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /approved-time/.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    for (const app of ['apps/worker-web', 'apps/admin-web']) walk(join(root, app));
    expect(hits).toEqual([]);
  });
});
