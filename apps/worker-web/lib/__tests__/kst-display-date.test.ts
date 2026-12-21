import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kstDate as workerKstDate, kstDateTime as workerKstDateTime, kstTime as workerKstTime } from '../date';
import { kstDate as adminKstDate, kstDateTime as adminKstDateTime, kstTime as adminKstTime } from '../../../admin-web/lib/date';

// 2026-12-21T16:30:00Z = 한국 12/22(화) 01:30 = 로스앤젤레스 12/21(월) 08:30.
// 기기 시간대가 해외여도 화면에는 한국 날짜(12/22)가 나와야 한다.
const INSTANT = '2026-12-21T16:30:00Z';

describe('화면 날짜·시각은 기기 시간대와 상관없이 한국 시간', () => {
  let savedTz: string | undefined;
  beforeEach(() => { savedTz = process.env.TZ; process.env.TZ = 'America/Los_Angeles'; });
  afterEach(() => { if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz; });

  it('전제: 해외 시간대에서 시간대 없이 쓰면 하루 전 날짜가 나온다', () => {
    expect(new Date(INSTANT).getDate()).toBe(21);
    expect(new Date(INSTANT).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })).toBe('12월 21일');
  });

  for (const [app, kstDate, kstTime, kstDateTime] of [
    ['worker-web', workerKstDate, workerKstTime, workerKstDateTime],
    ['admin-web', adminKstDate, adminKstTime, adminKstDateTime],
  ] as const) {
    it(`${app}: 지원일(월·일)은 한국 날짜 12월 22일`, () => {
      expect(kstDate(INSTANT, { month: 'long', day: 'numeric' })).toBe('12월 22일');
    });
    it(`${app}: 옵션 없는 날짜는 2026. 12. 22.`, () => {
      expect(kstDate(INSTANT)).toBe('2026. 12. 22.');
    });
    it(`${app}: 시각은 한국 01:30`, () => {
      expect(kstTime(INSTANT, { hour: '2-digit', minute: '2-digit', hour12: false })).toBe('01:30');
    });
    it(`${app}: 날짜+시각도 한국 기준 12. 22. 01:30`, () => {
      const text = kstDateTime(INSTANT, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      expect(text).toContain('12. 22.');
      expect(text).toContain('01:30');
      expect(kstDateTime(new Date(INSTANT))).toContain('2026. 12. 22.');
    });
    it(`${app}: timeZone 을 넘겨도 한국 시간으로 고정`, () => {
      // 타입상 막혀 있지만 런타임에서도 덮어쓰지 못한다.
      const opts = { month: 'long', day: 'numeric', timeZone: 'UTC' } as unknown as Intl.DateTimeFormatOptions;
      expect(kstDate(INSTANT, opts as never)).toBe('12월 22일');
    });
  }
});
