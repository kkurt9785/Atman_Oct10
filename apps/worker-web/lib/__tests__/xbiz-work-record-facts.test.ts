import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { workerFacts, facilityFacts, windowStart, type AssignmentRecord } from '../../../../packages/gig-pay/work-record-facts';

const NOW = '2027-01-31T12:00:00+09:00';
const r = (startAt: string, status: AssignmentRecord['status'], extra: Partial<AssignmentRecord> = {}): AssignmentRecord => ({ startAt: `${startAt}T09:00:00+09:00`, status, ...extra });
const done3 = [r('2027-01-05', 'completed'), r('2027-01-06', 'completed'), r('2027-01-07', 'completed')];

describe('근무 기록 사실 표시 — 점수·비율 없이 건수만 (2판 XBIZ-B)', () => {
  it('사업장 취소는 근무자 기록에 넣지 않고, 90일 지난 기록은 빼며, 직전 취소를 따로 센다', () => {
    const facts = workerFacts([
      r('2027-01-05', 'completed', { checkInAt: '2027-01-05T08:55:00+09:00' }),
      r('2027-01-06', 'completed', { checkInAt: '2027-01-06T09:15:00+09:00' }),
      r('2027-01-07', 'completed', { checkInAt: '2027-01-07T09:00:00+09:00' }),
      r('2027-01-08', 'facility_cancelled', { cancelledAt: '2027-01-08T07:00:00+09:00' }),
      r('2027-01-09', 'worker_cancelled', { cancelledAt: '2027-01-08T20:00:00+09:00' }),
      r('2027-01-20', 'worker_cancelled', { cancelledAt: '2027-01-15T20:00:00+09:00' }),
      r('2026-09-01', 'no_show'),
    ], NOW);
    expect(facts).toMatchObject({ completed: 3, lateArrivals: 1, lateCancels: 1, earlyCancels: 1, noShows: 0, cancelTimeUnknown: 0, cancelledByFacility: 1, enoughRecords: true });
    expect(facts.line).toBe('최근 90일 · 근무 3건 완료 · 직전 취소 1건 · 무단결근 0건');
    expect(facts.line).not.toMatch(/%|점|등급/);
  });
  it('완료 3건 미만은 판단하지 않는다', () => {
    expect(workerFacts([r('2027-01-05', 'completed'), r('2027-01-06', 'no_show')], NOW).line).toBe('아직 기록이 적어요 · 최근 90일 근무 1건 완료');
  });
  it('아직 오지 않은 근무를 미리 취소한 것도 취소한 날 기준으로 센다', () => {
    expect(workerFacts([r('2027-02-10', 'worker_cancelled', { cancelledAt: '2027-01-30T09:00:00+09:00' })], NOW).earlyCancels).toBe(1);
  });

  it('반례(04-1): 취소 시각이 없으면 직전 취소로 세지 않는다 — 근무자', () => {
    for (const cancelledAt of [null, undefined, '', 'not-a-date']) {
      const facts = workerFacts([...done3, r('2027-01-15', 'worker_cancelled', { cancelledAt })], NOW);
      expect([facts.lateCancels, facts.earlyCancels, facts.cancelTimeUnknown]).toEqual([0, 0, 1]);
      expect(facts.line).toBe('최근 90일 · 근무 3건 완료 · 직전 취소 0건 · 무단결근 0건');
    }
  });
  it('반례(04-1): 취소 시각이 없으면 직전 취소로 세지 않는다 — 사업장', () => {
    const facts = facilityFacts([...done3, r('2027-01-15', 'facility_cancelled', { cancelledAt: null })], [], '2027-01-31');
    expect([facts.confirmed, facts.lateCancels, facts.cancelTimeUnknown]).toEqual([4, 0, 1]);
    expect(facts.line).toBe('최근 90일 · 확정 근무 4건 · 직전 취소 0건 · 지급 기록 없음');
    // 시각이 있는 직전 취소는 그대로 센다
    expect(facilityFacts([r('2027-01-15', 'facility_cancelled', { cancelledAt: '2027-01-15T07:00:00+09:00' })], [], '2027-01-31').lateCancels).toBe(1);
  });

  it('반례(04-2): 사업장 집계는 KST 날짜로 가른다 — 1/31 기준 90일 = 11/3~1/31', () => {
    expect(windowStart('2027-01-31', 90)).toBe('2026-11-03');
    const at = (iso: string): AssignmentRecord => ({ startAt: iso, status: 'completed' });
    const count = (iso: string) => facilityFacts([at(iso)], [], '2027-01-31').confirmed;
    expect(count('2027-02-01T08:30:00+09:00')).toBe(0); // KST 다음 날 아침(UTC 로는 1/31) — 전에는 1
    expect(count('2027-02-01T00:00:00+09:00')).toBe(0);
    expect(count('2027-01-31T23:59:00+09:00')).toBe(1);
    expect(count('2026-11-03T08:30:00+09:00')).toBe(1); // 90번째 날 아침 — 전에는 0
    expect(count('2026-11-03T00:00:00+09:00')).toBe(1);
    expect(count('2026-11-02T23:59:00+09:00')).toBe(0);
  });
  it('반례(04-2): 지급 기록과 근무자 집계도 같은 KST 날짜 경계를 쓴다', () => {
    const pay = (workEndDate: string) => facilityFacts([], [{ workEndDate, dueDate: '2027-01-31', paidDate: '2027-01-31' }], '2027-01-31').paidOnTime;
    expect([pay('2026-11-02'), pay('2026-11-03'), pay('2027-01-31'), pay('2027-02-01')]).toEqual([0, 1, 1, 0]);
    const worker = (iso: string) => workerFacts([{ startAt: iso, status: 'no_show' }], NOW).noShows;
    expect([worker('2026-11-02T23:59:00+09:00'), worker('2026-11-03T00:00:00+09:00'), worker('2027-01-31T11:59:00+09:00'), worker('2027-01-31T12:01:00+09:00')]).toEqual([0, 1, 1, 0]);
  });

  it('반례(2판 검증 v1): 없는 날짜·날짜만 있는 취소 시각도 시각 모름으로 센다', () => {
    for (const cancelledAt of ['2027-02-29T07:00:00+09:00', '2027-03-01', '2027-03-01T25:00:00+09:00', '2027-03-01T07:00:00']) {
      const rec: AssignmentRecord = { startAt: '2027-03-01T09:00:00+09:00', status: 'worker_cancelled', cancelledAt };
      const w = workerFacts([rec], '2027-03-02T12:00:00+09:00');
      expect([w.lateCancels, w.cancelTimeUnknown]).toEqual([0, 1]);
      const f = facilityFacts([{ ...rec, status: 'facility_cancelled' }], [], '2027-03-02');
      expect([f.lateCancels, f.cancelTimeUnknown]).toEqual([0, 1]);
    }
    expect(workerFacts([{ startAt: '2027-03-01T09:00:00+09:00', status: 'worker_cancelled', cancelledAt: '2027-03-01T07:00:00Z' }], '2027-03-02T12:00:00+09:00').earlyCancels).toBe(0);
  });
  it('사업장 기록: 직전 취소·늦은 지급·지급까지 걸린 날', () => {
    const facts = facilityFacts([
      r('2027-01-05', 'completed'), r('2027-01-06', 'completed'),
      r('2027-01-08', 'facility_cancelled', { cancelledAt: '2027-01-08T07:00:00+09:00' }),
      r('2027-01-09', 'worker_cancelled', { cancelledAt: '2027-01-09T07:00:00+09:00' }),
    ], [
      { workEndDate: '2027-01-05', dueDate: '2027-01-10', paidDate: '2027-01-07' },
      { workEndDate: '2027-01-06', dueDate: '2027-01-10', paidDate: '2027-01-12' },
      { workEndDate: '2027-01-10', dueDate: '2027-01-20', paidDate: null },
    ], '2027-01-31');
    expect(facts).toMatchObject({ confirmed: 4, lateCancels: 1, paidOnTime: 1, paidLate: 1, overdueUnpaid: 1, medianDaysToPay: 4 });
    expect(facts.line).toBe('최근 90일 · 확정 근무 4건 · 직전 취소 1건 · 지급 2건 중 늦은 지급 1건 · 지금 늦은 지급 1건 · 보통 근무 뒤 4일 안에 지급');
  });
  it('지급 기록이 없으면 지급 일수를 지어내지 않는다', () => {
    expect(facilityFacts([], [], '2027-01-31').line).toBe('최근 90일 · 확정 근무 0건 · 직전 취소 0건 · 지급 기록 없음');
  });

  it('시연 유지: 앱 화면·API 코드가 이 함수를 아직 부르지 않는다(시연 흐름·되살리기 그대로)', () => {
    const roots = ['app', 'components', 'lib'].flatMap(dir => [join(__dirname, '../..', dir), join(__dirname, '../../../admin-web', dir)]);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '__tests__') continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /work-record-facts/.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    roots.forEach(walk);
    expect(hits).toEqual([]);
  });
});

describe('재도전 XBIZ-B: 없는 날짜·날짜만 있는 취소 시각은 직전 취소로 단정하지 않는다', () => {
  const start = '2027-03-01T09:00:00+09:00';
  const done = [1, 2, 3].map(d => ({ startAt: `2027-02-0${d}T09:00:00+09:00`, status: 'completed' as const }));
  for (const cancelledAt of ['2027-02-29T07:00:00+09:00', '2027-03-01', '2027-02-30T07:00:00Z', '2027-03-01T07:00:00']) {
    it(`cancelledAt=${cancelledAt}`, () => {
      const w = workerFacts([...done, { startAt: start, status: 'worker_cancelled', cancelledAt }], '2027-03-02T12:00:00+09:00');
      expect([w.lateCancels, w.earlyCancels, w.cancelTimeUnknown]).toEqual([0, 0, 1]);
      const f = facilityFacts([...done, { startAt: start, status: 'facility_cancelled', cancelledAt }], [], '2027-03-02');
      expect([f.lateCancels, f.cancelTimeUnknown]).toEqual([0, 1]);
    });
  }
  it('시각이 제대로 있으면 그대로 직전 취소로 센다', () => {
    const w = workerFacts([...done, { startAt: start, status: 'worker_cancelled', cancelledAt: '2027-03-01T07:00:00+09:00' }], '2027-03-02T12:00:00+09:00');
    expect([w.lateCancels, w.cancelTimeUnknown]).toEqual([1, 0]);
  });
  it('없는 지급 날짜(2027-02-29)는 지어내지 않고 빼며 멈추지 않는다', () => {
    const f = facilityFacts([], [{ workEndDate: '2027-02-20', dueDate: '2027-02-28', paidDate: '2027-02-29' }], '2027-03-02');
    expect([f.paidOnTime, f.paidLate, f.medianDaysToPay]).toEqual([0, 0, null]);
  });
  it('보류고침 XBIZ-B-04: DB TIMESTAMPTZ 4~6자리 소수초(.123000·.123456)의 취소·출근·완료 시각이 누락되지 않는다', () => {
    for (const cancelledAt of ['2027-03-01T07:00:00.123+09:00', '2027-03-01T07:00:00.123000+09:00', '2027-03-01T07:00:00.123456+09:00']) {
      const w = workerFacts([...done, { startAt: start, status: 'worker_cancelled', cancelledAt }], '2027-03-02T12:00:00+09:00');
      expect([w.lateCancels, w.cancelTimeUnknown]).toEqual([1, 0]);
      const f = facilityFacts([...done, { startAt: start, status: 'facility_cancelled', cancelledAt }], [], '2027-03-02');
      expect([f.lateCancels, f.cancelTimeUnknown]).toEqual([1, 0]);
    }
    const ts6Start = '2027-01-15T09:00:00.123000+09:00';
    expect(workerFacts([{ startAt: ts6Start, status: 'completed' }], NOW).completed).toBe(1);
    expect(facilityFacts([{ startAt: ts6Start, status: 'completed' }], [], '2027-01-31').confirmed).toBe(1);
    // 기존 앱 시험(attendance-correction-actions.test.ts:103)과 같은 6자리 소수초 형식
    const late = workerFacts([{ startAt: '2026-11-17T02:00:00+00:00', status: 'completed', checkInAt: '2026-11-17T02:29:42.123456+00:00' }], NOW);
    expect([late.completed, late.lateArrivals]).toEqual([1, 1]);
  });
});
