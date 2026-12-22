// 확정된 공고 근무를 폰 달력에 넣는 파일(.ics) — 고리 1차(2026-12-22).
// 초대 근무 답장 카드(gig-return.ts returnCalendar)와 같은 규칙: 서버에 보내지 않고 이 기기에서 파일만 만든다.
// 달력에는 시간과 일반 제목만 넣는다(사업장 이름·주소·금액은 넣지 않는다 — 달력이 다른 앱·계정과 공유될 수 있다).
// 웹 푸시를 허용하지 않은 근무자도 폰 달력의 30분 전 알림은 받는다. 알림 문구가 잇닿을 다시 열 이유(출근하기)를 알려 준다.
export type CalendarShift = { id: string; shift_date: string; start_time: string; end_time: string };

const DAY_MS = 86_400_000;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
// 끝 시각은 24:00(:00) 도 받는다 — 다음 날 00:00 으로 본다
const END_HHMM = /^(?:([01]\d|2[0-3]):[0-5]\d|24:00)(?::[0-5]\d)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// SEQUENCE 기준점. 다시 받은 파일이 앞선 파일보다 큰 SEQUENCE 를 갖게 분 단위로 센다(2026-01-01 UTC 부터, 2^31 안).
const SEQUENCE_EPOCH = Date.UTC(2026, 0, 1);

/** RFC 5545 TEXT 값 이스케이프(\\ ; , 줄바꿈). */
export function escapeIcsText(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** RFC 5545 3.1 줄 접기: 한 줄 75바이트(UTF-8) 이하, 이어지는 줄은 공백 한 칸으로 시작. 한글 등 여러 바이트 글자를 가운데서 자르지 않는다. */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
      limit = 74; // 이어지는 줄 앞 공백 1바이트
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export function shiftCalendar(shift: CalendarShift, origin: string, now = new Date()): string | null {
  if (!DATE.test(shift.shift_date) || !HHMM.test(shift.start_time) || !END_HHMM.test(shift.end_time)) return null;
  if (!/^[a-z0-9-]+$/i.test(shift.id)) return null;
  const day = Date.parse(`${shift.shift_date}T00:00:00+09:00`);
  const start = Date.parse(`${shift.shift_date}T${shift.start_time.slice(0, 5)}:00+09:00`);
  let end = shift.end_time.startsWith('24:00')
    ? day + DAY_MS
    : Date.parse(`${shift.shift_date}T${shift.end_time.slice(0, 5)}:00+09:00`);
  if (!Number.isFinite(day) || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (end <= start) end += DAY_MS; // 야간 근무(다음 날 끝남)
  const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const link = `${origin.replace(/\/$/, '')}/applications`;
  const sequence = Math.max(0, Math.floor((now.getTime() - SEQUENCE_EPOCH) / 60_000));
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//itdot//Worker//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    // UID 는 근무 id 로 고정하고 SEQUENCE 를 올린다 — 근무가 바뀐 뒤 다시 받으면 달력 앱이 새 일정이 아니라 같은 일정의 고친 판으로 본다
    `UID:shift-${shift.id}@itdot.co.kr`, `SEQUENCE:${sequence}`, `DTSTAMP:${utc(now.getTime())}`, `DTSTART:${utc(start)}`, `DTEND:${utc(end)}`,
    `SUMMARY:${escapeIcsText('잇닿 근무')}`, `URL:${link}`,
    `DESCRIPTION:${escapeIcsText(`출근하기·퇴근하기는 잇닿에서 눌러 주세요. 근무가 바뀌거나 취소되면 달력도 고쳐 주세요. ${link}`)}`, 'CLASS:PRIVATE',
    'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcsText('30분 뒤 근무 시작이에요. 도착하면 잇닿에서 출근하기를 눌러 주세요.')}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/** 달력 버튼을 보여 줄 확정 근무: 시작 전이고, 사업장 취소·출근 기록이 없을 때만. */
export function canAddToCalendar(startsAt: number, flags: { cancelled: boolean; checkedIn: boolean }, now = Date.now()) {
  return Number.isFinite(startsAt) && startsAt > now && !flags.cancelled && !flags.checkedIn;
}
