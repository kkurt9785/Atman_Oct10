export type GigReturnTerms = {
  id: string; staffId: string; facilityId: string; site: string; title: string;
  date: string; start: string; end: string; breakMinutes: number;
  basis: 'hourly' | 'daily'; rate: number; revision: string;
};
export type GigReturn = { terms: GigReturnTerms; replied: boolean; overlaps: boolean };

export function returnSummary(t: GigReturnTerms) {
  const start = t.start.slice(0, 5);
  const end = t.end.slice(0, 5);
  const weekday = '일월화수목금토'[new Date(t.date + 'T00:00:00Z').getUTCDay()];
  return {
    when: `${t.date} (${weekday}) · ${start}–${end}${t.end <= t.start ? ' (다음 날)' : ''}`,
    pay: `${t.basis === 'hourly' ? '시급' : '일급'} ${t.rate.toLocaleString('ko-KR')}원 · 휴게 ${t.breakMinutes}분`,
  };
}

export function replyResult(value: unknown) {
  if (value === 'sent' || value === 'already') return 'done';
  if (value === 'stale' || value === 'overlap') return 'refresh';
  return 'unknown';
}

// A one-off local calendar copy. Only send a time range and a generic title to the calendar.
export function returnCalendar(t: GigReturnTerms, uid: string, now = new Date()) {
  const start = Date.parse(`${t.date}T${t.start}+09:00`);
  let end = Date.parse(`${t.date}T${t.end}+09:00`);
  if (end <= start) end += 86400000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !/^[a-z0-9-]+$/i.test(uid)) return null;
  const utc = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//itdot//Worker//KO', 'BEGIN:VEVENT',
    `UID:${uid}@itdot.co.kr`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(new Date(start))}`, `DTEND:${utc(new Date(end))}`,
    'SUMMARY:잇닿 근무', 'CLASS:PRIVATE', 'BEGIN:VALARM', 'TRIGGER:-PT30M',
    'ACTION:DISPLAY', 'DESCRIPTION:근무 시작 30분 전이에요.', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
