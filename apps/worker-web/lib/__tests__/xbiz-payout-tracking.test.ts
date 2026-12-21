import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { trackPayout, delayInterest, addDays, noticeKey } from '../../../../packages/gig-pay/payout-tracking';

// 근무 끝 2027-01-15 → 법정 기한 2027-01-29.
// [예정일, 지급 시각, 오늘, 금액, 단계, 늦은 날, 지연이자, 안내(받는 쪽:종류)]
const cases: [string | null, string | null, string, number, string, number, number, string[]][] = [
  ['2027-01-20', null, '2027-01-18', 82560, 'upcoming', 0, 0, []],
  ['2027-01-20', null, '2027-01-19', 82560, 'upcoming', 0, 0, ['facility:d-1']],
  ['2027-01-20', null, '2027-01-20', 82560, 'due_today', 0, 0, ['facility:d0']],
  ['2027-01-20', null, '2027-01-21', 82560, 'late', 1, 0, ['facility:late1', 'worker:late1']],
  ['2027-01-20', null, '2027-01-27', 82560, 'late', 7, 0, ['facility:late7']],
  ['2027-01-20', null, '2027-01-30', 82560, 'late', 10, 45, ['facility:legal', 'worker:legal']],
  ['2027-01-20', null, '2027-02-14', 82560, 'late', 25, 723, []],
  ['2027-01-20', '2027-01-20T10:00:00+09:00', '2027-01-25', 82560, 'paid_on_time', 0, 0, []],
  ['2027-01-20', '2027-01-19T23:30:00Z', '2027-01-25', 82560, 'paid_on_time', 0, 0, []],
  ['2027-01-20', '2027-02-14T10:00:00+09:00', '2027-02-14', 82560, 'paid_late', 25, 723, ['worker:interest']],
  [null, null, '2027-01-30', 82560, 'late', 1, 45, ['facility:legal', 'worker:legal']],
  ['2027-02-10', null, '2027-01-20', 82560, 'upcoming', 0, 0, ['facility:agreement']],
  ['2027-01-20', null, '2027-04-30', 1000000, 'late', 100, 49863, []],
  // 반려 사유(03-1) 반례: 예정일을 법정 기한 뒤(2/10)로 잡아도 기한 다음 날 안내·지연이자를 건너뛰지 않는다
  ['2027-02-10', null, '2027-01-29', 82560, 'upcoming', 0, 0, ['facility:agreement']],
  ['2027-02-10', null, '2027-01-30', 82560, 'upcoming', 0, 45, ['facility:agreement', 'facility:legal', 'worker:legal']],
  ['2027-02-10', null, '2027-02-09', 82560, 'upcoming', 0, 497, ['facility:agreement', 'facility:d-1']],
  ['2027-02-10', null, '2027-02-10', 82560, 'due_today', 0, 542, ['facility:agreement', 'facility:d0']],
  ['2027-02-10', '2027-02-10T10:00:00+09:00', '2027-02-10', 82560, 'paid_on_time', 0, 542, ['worker:interest']],
];

const track = (payAt: string | null, paidAt: string | null, today: string, amount: number, payoutId = 'p-1') =>
  trackPayout({ payoutId, workEndDate: '2027-01-15', payAt, paidAt, status: paidAt ? 'paid' : 'scheduled', amount, today });

describe('지급 예정일·실지급 추적 (근로기준법 제36조·제37조, 시행령 제17조) — 2판 XBIZ-B', () => {
  it.each(cases)('예정 %s 지급 %s 오늘 %s', (payAt, paidAt, today, amount, stage, daysLate, interest, keys) => {
    const result = track(payAt, paidAt, today, amount);
    expect([result.stage, result.daysLate, result.delayInterest]).toEqual([stage, daysLate, interest]);
    expect(result.legalDueDate).toBe('2027-01-29');
    expect(result.notices.map(n => `${n.to}:${n.key.split(':')[0].replace('payout.', '')}`)).toEqual(keys);
  });

  it('반례(03-1): 2/10 예정·1/30 미지급이면 45원과 양쪽 기한 안내, 2/10 미지급이면 542원', () => {
    const jan30 = track('2027-02-10', null, '2027-01-30', 82560);
    expect([jan30.delayInterest, jan30.pastLegalDue, jan30.needsAgreement]).toEqual([45, true, true]);
    expect(jan30.notices.filter(n => n.key.startsWith('payout.legal:')).map(n => n.to)).toEqual(['facility', 'worker']);
    expect(track('2027-02-10', null, '2027-02-10', 82560).delayInterest).toBe(542);
    // 같은 날 지급한 것과 미지급의 이자가 같다(전에는 미지급 0원·지급 542원)
    expect(track('2027-02-10', '2027-02-10T10:00:00+09:00', '2027-02-10', 82560).delayInterest).toBe(542);
  });

  it('반례(03-2): 안내 키가 수신자·지급 건마다 다르다(notification_outbox.dedupe_key 전역 UNIQUE)', () => {
    const a = track('2027-01-20', null, '2027-01-21', 82560, 'payout-a');
    const b = track('2027-01-20', null, '2027-01-21', 82560, 'payout-b');
    const keys = [...a.notices, ...b.notices].map(n => n.key);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
    expect(a.notices.map(n => n.key)).toEqual(['payout.late1:payout-a:facility:2027-01-20', 'payout.late1:payout-a:worker:2027-01-20']);
    // 이미 쓰는 키(트리거 enqueue_gig_payout_notice: payout.scheduled:<id>, payout.paid:<id>:paid)와 겹치지 않는다
    const all = cases.flatMap(([payAt, paidAt, today, amount]) => track(payAt, paidAt, today, amount).notices.map(n => n.key));
    for (const k of all) expect(k).not.toMatch(/^payout\.(scheduled|paid):/);
    expect(noticeKey('legal', 'x', 'worker', '2027-01-29')).toBe('payout.legal:x:worker:2027-01-29');
    expect(() => track('2027-01-20', null, '2027-01-21', 82560, '')).toThrow();
  });

  it('반례(2판 검증 v1): 지급 완료인데 지급 시각이 없으면 미지급으로 단정하지 않는다', () => {
    for (const [payAt, today] of [['2027-01-20', '2027-01-21'], ['2027-02-10', '2027-01-30']]) {
      const r = trackPayout({ payoutId: 'p-1', workEndDate: '2027-01-15', payAt, paidAt: null, status: 'paid', amount: 82560, today });
      expect([r.stage, r.delayInterest, r.notices]).toEqual(['paid_date_unknown', 0, []]);
    }
  });
  it('취소된 지급은 안내하지 않는다', () => {
    expect(trackPayout({ payoutId: 'p-1', workEndDate: '2027-01-15', payAt: '2027-01-20', paidAt: null, status: 'cancelled', amount: 82560, today: '2027-03-01' }).notices).toEqual([]);
  });

  it('지연이자는 법정 기한 다음 날부터 연 20% 일할, 1원 미만 버림', () => {
    expect(delayInterest(365000, '2027-01-29', '2027-01-29')).toBe(0);
    expect(delayInterest(365000, '2027-01-29', '2027-01-30')).toBe(200);
    expect(addDays('2027-02-20', 14)).toBe('2027-03-06');
    expect(() => addDays('2027-02-30', 1)).toThrow();
  });

  it('시연 유지: 앱 화면·API 코드가 이 함수를 아직 부르지 않는다(시연 흐름·되살리기 그대로)', () => {
    const roots = ['app', 'components', 'lib'].flatMap(dir => [join(__dirname, '../..', dir), join(__dirname, '../../../admin-web', dir)]);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '__tests__') continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /payout-tracking/.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    roots.forEach(walk);
    expect(hits).toEqual([]);
  });
});

describe('재도전 XBIZ-B: 지급 완료인데 지급 시각을 읽을 수 없으면 미지급으로 단정하지 않는다', () => {
  for (const paidAt of [null, '', 'not-a-date', '2027-02-29T10:00:00+09:00', '2027-01-21']) {
    it(`paidAt=${JSON.stringify(paidAt)}`, () => {
      const t = trackPayout({ payoutId: 'p-1', workEndDate: '2027-01-15', payAt: '2027-01-20', paidAt, status: 'paid', amount: 82560, today: '2027-01-21' });
      expect(t.stage).toBe('paid_date_unknown');
      expect(t.notices).toEqual([]);
      const u = trackPayout({ payoutId: 'p-1', workEndDate: '2027-01-15', payAt: '2027-02-10', paidAt, status: 'paid', amount: 82560, today: '2027-01-30' });
      expect(u.stage).toBe('paid_date_unknown');
      expect(u.notices.some(n => /payout\.(legal|late1|late7|d0|d-1):/.test(n.key))).toBe(false);
    });
  }
});
