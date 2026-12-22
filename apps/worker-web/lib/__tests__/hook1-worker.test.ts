import { describe, expect, it } from 'vitest';
import { filterByTopic, noticeTopic, unreadByTopic } from '../notification-topic';
import { canAddToCalendar, escapeIcsText, foldIcsLine, shiftCalendar } from '../shift-calendar';
import { noticeDestination } from '../notification-destination';

const n = (event_type: string, data: Record<string, unknown> | null, read_at: string | null = null) => ({ id: event_type, title: '', body: '', created_at: '2026-12-22T00:00:00Z', event_type, data, read_at });

describe('고리 1차 ① 알림함 두 갈래', () => {
  it('새 공고·긴급·묶음·동료 대타 요청은 새 공고·대타', () => {
    expect(noticeTopic(n('shift.created', { type: 'new_shift', shiftId: 's1' }))).toBe('jobs');
    expect(noticeTopic(n('shift.urgent', { type: 'urgent_shift' }))).toBe('jobs');
    expect(noticeTopic(n('digest', { type: 'new_shift_batch' }))).toBe('jobs');
    expect(noticeTopic(n('shift.cover_requested', { url: '/cover' }))).toBe('jobs');
  });
  it('반복근무 요청은 data.type 이 new_shift 여도 내 근무(알림을 누르면 내 근무로 가는 것과 같다)', () => {
    const invited = n('shift.invited', { type: 'new_shift', shiftId: 's9' });
    expect(noticeTopic(invited)).toBe('mine');
    expect(noticeDestination(invited, 'medical')).toBe('/applications');
  });
  it('대타 요청 취소·내 맡기 거절은 누르면 /cover 로 가므로 새 공고·대타(열리는 화면과 갈래가 같다)', () => {
    for (const e of ['shift.cover_cancelled', 'shift.cover_claim_rejected', 'shift.cover_requested']) {
      const row = n(e, null);
      expect(noticeTopic(row)).toBe('jobs');
      expect(noticeDestination(row, 'medical')).toBe('/cover');
    }
  });
  it('내가 맡은 대타 확정은 내 근무로 가므로 내 근무·돈', () => {
    const row = n('shift.cover_approved', null);
    expect(noticeTopic(row)).toBe('mine');
    expect(noticeDestination(row, 'medical')).toBe('/applications');
  });
  it('확정·출퇴근·지급·채팅·자격·결원 요청·모르는 종류는 내 근무·돈(잃지 않게 기본값)', () => {
    for (const e of ['shift.accepted', 'attendance.reminder', 'attendance.no_show', 'payout.due', 'chat.message', 'credential.approve', 'shift.vacancy_invited', 'shift.cover_approved', 'something.new']) {
      expect(noticeTopic(n(e, null))).toBe('mine');
    }
  });
  it('안 읽은 것만 센다 · 전체는 순서 그대로', () => {
    const rows = [n('shift.created', { type: 'new_shift' }), n('payout.due', {}), n('shift.accepted', {}, '2026-12-22T01:00:00Z'), n('shift.urgent', {}, null)];
    expect(unreadByTopic(rows)).toEqual({ mine: 1, jobs: 2 });
    expect(filterByTopic(rows, 'all')).toEqual(rows);
    expect(filterByTopic(rows, 'mine').map(r => r.event_type)).toEqual(['payout.due', 'shift.accepted']);
    expect(filterByTopic(rows, 'jobs').map(r => r.event_type)).toEqual(['shift.created', 'shift.urgent']);
  });
});

describe('고리 1차 ② 확정 근무 폰 달력', () => {
  const shift = { id: '3f2a9c1e-0000-4000-8000-000000000001', shift_date: '2026-12-24', start_time: '07:00:00', end_time: '15:00:00' };
  const fixed = new Date('2026-12-22T03:00:00Z');
  it('한국 시간 → UTC, 30분 전 알림, 근무 id 로 고정 UID, 잇닿 주소', () => {
    const ics = shiftCalendar(shift, 'https://itdot.co.kr/', fixed)!;
    expect(ics).toContain('DTSTART:20261223T220000Z');
    expect(ics).toContain('DTEND:20261224T060000Z');
    expect(ics).toContain('TRIGGER:-PT30M');
    expect(ics).toContain(`UID:shift-${shift.id}@itdot.co.kr`);
    expect(ics).toContain('URL:https://itdot.co.kr/applications');
    expect(ics.split('\r\n')[0]).toBe('BEGIN:VCALENDAR');
  });
  it('사업장 이름·금액은 달력에 넣지 않는다', () => {
    const ics = shiftCalendar({ ...shift, facility_name: '잇닿 해솔요양병원', estimated_total_pay: 105000 } as typeof shift, 'https://itdot.co.kr', fixed)!;
    expect(ics).not.toContain('해솔');
    expect(ics).not.toContain('105');
    expect(ics).toContain('SUMMARY:잇닿 근무');
  });
  it('야간 근무는 다음 날 끝난다', () => {
    const ics = shiftCalendar({ ...shift, start_time: '23:00:00', end_time: '07:00:00' }, 'https://itdot.co.kr', fixed)!;
    expect(ics).toContain('DTSTART:20261224T140000Z');
    expect(ics).toContain('DTEND:20261224T220000Z');
  });
  it('끝 24:00 은 다음 날 00:00', () => {
    const ics = shiftCalendar({ ...shift, start_time: '16:00:00', end_time: '24:00:00' }, 'https://itdot.co.kr', fixed)!;
    expect(ics).toContain('DTSTART:20261224T070000Z');
    expect(ics).toContain('DTEND:20261224T150000Z');
    expect(shiftCalendar({ ...shift, start_time: '24:00:00', end_time: '08:00:00' }, 'https://itdot.co.kr', fixed)).toBeNull();
    expect(shiftCalendar({ ...shift, end_time: '24:30:00' }, 'https://itdot.co.kr', fixed)).toBeNull();
  });
  it('RFC 5545: 모든 줄이 75바이트 이하, 접은 줄은 공백으로 시작, 펼치면 원문, 한글이 깨지지 않는다', () => {
    const ics = shiftCalendar(shift, 'https://itdot.co.kr', fixed)!;
    const lines = ics.split('\r\n').filter(Boolean);
    const enc = new TextEncoder();
    for (const line of lines) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
    expect(lines.some(line => line.startsWith(' '))).toBe(true);
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('DESCRIPTION:출근하기·퇴근하기는 잇닿에서 눌러 주세요. 근무가 바뀌거나 취소되면 달력도 고쳐 주세요. https://itdot.co.kr/applications');
    expect(unfolded).toContain('DESCRIPTION:30분 뒤 근무 시작이에요. 도착하면 잇닿에서 출근하기를 눌러 주세요.');
    expect(unfolded).not.toContain('\uFFFD');
  });
  it('줄 접기는 여러 바이트 글자 경계에서만 자른다', () => {
    const folded = foldIcsLine('DESCRIPTION:' + '가'.repeat(60));
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    const enc = new TextEncoder();
    parts.forEach((part, i) => { expect(enc.encode(part).length).toBeLessThanOrEqual(75); if (i > 0) expect(part.startsWith(' ')).toBe(true); });
    expect(parts.map((part, i) => (i ? part.slice(1) : part)).join('')).toBe('DESCRIPTION:' + '가'.repeat(60));
    expect(foldIcsLine('SUMMARY:짧음')).toBe('SUMMARY:짧음');
    expect(escapeIcsText('a,b;c\\d\n')).toBe('a\\,b\\;c\\\\d\\n');
  });
  it('UID 는 근무마다 고정, SEQUENCE 는 나중에 받을수록 커진다', () => {
    const first = shiftCalendar(shift, 'https://itdot.co.kr', fixed)!;
    const later = shiftCalendar(shift, 'https://itdot.co.kr', new Date(fixed.getTime() + 5 * 60_000))!;
    const uid = (ics: string) => ics.match(/UID:(.+)/)![1];
    const seq = (ics: string) => Number(ics.match(/SEQUENCE:(\d+)/)![1]);
    expect(uid(first)).toBe(uid(later));
    expect(seq(later)).toBeGreaterThan(seq(first));
    expect(seq(first)).toBeLessThan(2 ** 31);
  });
  it('형식이 틀리면 파일을 만들지 않는다', () => {
    expect(shiftCalendar({ ...shift, start_time: '7시' }, 'https://itdot.co.kr', fixed)).toBeNull();
    expect(shiftCalendar({ ...shift, id: 'a b' }, 'https://itdot.co.kr', fixed)).toBeNull();
    expect(shiftCalendar({ ...shift, shift_date: '12/24' }, 'https://itdot.co.kr', fixed)).toBeNull();
  });
  it('버튼은 시작 전·취소 아님·출근 기록 없음일 때만', () => {
    const start = Date.parse('2026-12-24T07:00:00+09:00');
    const now = Date.parse('2026-12-22T12:00:00+09:00');
    expect(canAddToCalendar(start, { cancelled: false, checkedIn: false }, now)).toBe(true);
    expect(canAddToCalendar(start, { cancelled: true, checkedIn: false }, now)).toBe(false);
    expect(canAddToCalendar(start, { cancelled: false, checkedIn: true }, now)).toBe(false);
    expect(canAddToCalendar(start, { cancelled: false, checkedIn: false }, start + 1)).toBe(false);
    expect(canAddToCalendar(Number.NaN, { cancelled: false, checkedIn: false }, now)).toBe(false);
  });
});
