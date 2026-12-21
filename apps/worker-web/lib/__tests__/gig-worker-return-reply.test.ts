import { describe, expect, it } from 'vitest';
import { replyResult, returnCalendar, returnSummary, type GigReturnTerms } from '../gig-return';

const shift: GigReturnTerms = { id: 'a', staffId: 's', facilityId: 'f', site: '한결', title: '진열',
  date: '2026-12-21', start: '09:00:00', end: '13:00:00', breakMinutes: 30, basis: 'hourly', rate: 14000, revision: '1' };

describe('하루 근무 수락 답장', () => {
  it('사업장이 배정한 날짜와 단가, 휴게를 함께 보여 줘요', () => {
    expect(returnSummary(shift)).toEqual({ when: '2026-12-21 (월) · 09:00–13:00', pay: '시급 14,000원 · 휴게 30분' });
  });
  it('밤 근무와 일급을 구분하고 휴게 0분도 보여 줘요', () => {
    expect(returnSummary({ ...shift, start: '23:00:00', end: '03:00:00', basis: 'daily', rate: 82000, breakMinutes: 0 }))
      .toEqual({ when: '2026-12-21 (월) · 23:00–03:00 (다음 날)', pay: '일급 82,000원 · 휴게 0분' });
  });
  it('이미 보낸 답장을 다시 보내지 않고 바뀐 조건은 다시 확인해요', () => {
    expect(['sent', 'already', 'stale', 'overlap', null, 'failed'].map(replyResult))
      .toEqual(['done', 'done', 'refresh', 'refresh', 'unknown', 'unknown']);
  });
  it('한국 시각으로 연도를 넘는 근무에 30분 전 달력 알림을 넣고 금액·사업장은 내보내지 않아요', () => {
    const file = returnCalendar({ ...shift, date: '2026-12-31', start: '22:00:00', end: '10:00:00' }, 'event-1')!;
    expect(file).toContain('DTSTART:20261231T130000Z\r\nDTEND:20270101T010000Z');
    expect(file).toContain('TRIGGER:-PT30M');
    expect(file).not.toMatch(/한결|14000|진열/);
    expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
  it('잘못된 날짜나 줄바꿈이 섞인 식별자로 달력 파일을 만들지 않아요', () => {
    expect(returnCalendar({ ...shift, date: 'bad' }, 'event-1')).toBeNull();
    expect(returnCalendar(shift, 'bad\nUID:extra')).toBeNull();
  });
});
