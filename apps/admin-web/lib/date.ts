const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function todayKST(date = new Date()): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function yesterdayKST(date = new Date()): string {
  return new Date(date.getTime() + KST_OFFSET_MS - DAY_MS).toISOString().slice(0, 10);
}

// 한국 시간 이번 달 1일 00:00 을 UTC 순간(ISO)으로 돌려준다. 예: 2027-01 → '2026-12-31T15:00:00.000Z'.
// 서버 시간대(Vercel 은 UTC)의 new Date(y, m, 1) 를 쓰면 1일 00:00~09:00(KST) 사용분이 지난달로 빠진다.
// DB 의 consume_service_plan_usage 도 date_trunc('month', Asia/Seoul) 로 같은 경계를 쓴다.
export function kstMonthStartISO(date = new Date()): string {
  const kst = new Date(date.getTime() + KST_OFFSET_MS);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), 1) - KST_OFFSET_MS).toISOString();
}

// 화면 표시용 — 기기·서버 시간대와 상관없이 항상 한국 시간 기준으로 날짜·시각을 쓴다.
// (해외 기기나 UTC 서버에서 toLocale* 를 그대로 쓰면 날짜가 하루 어긋날 수 있다.)
// 옵션은 Date 의 toLocale* 와 같고, timeZone 만 Asia/Seoul 로 고정한다.
export const KST_TIME_ZONE = 'Asia/Seoul';
type DateInput = string | number | Date;
type KstFormatOptions = Omit<Intl.DateTimeFormatOptions, 'timeZone'>;

export function kstDate(value: DateInput, options: KstFormatOptions = {}): string {
  return new Date(value).toLocaleDateString('ko-KR', { ...options, timeZone: KST_TIME_ZONE });
}

export function kstTime(value: DateInput, options: KstFormatOptions = {}): string {
  return new Date(value).toLocaleTimeString('ko-KR', { ...options, timeZone: KST_TIME_ZONE });
}

export function kstDateTime(value: DateInput, options: KstFormatOptions = {}): string {
  return new Date(value).toLocaleString('ko-KR', { ...options, timeZone: KST_TIME_ZONE });
}
