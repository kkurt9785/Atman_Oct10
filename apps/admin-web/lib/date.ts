const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function todayKST(date = new Date()): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function yesterdayKST(date = new Date()): string {
  return new Date(date.getTime() + KST_OFFSET_MS - DAY_MS).toISOString().slice(0, 10);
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
