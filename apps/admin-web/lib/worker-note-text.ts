// '함께한 근무자' 메모 글자 규칙(고리 2차 ②). DB 도 같은 규칙을 둔다: 앞뒤 공백 정리 뒤 1~200자(facility_worker_notes_note_len).
export const WORKER_NOTE_MAX = 200;
export const WORKER_NOTE_HINT = '업무 사실만 적어 주세요(예: 3병동 경험, 야간 선호). 근무자에게는 보이지 않아요.';

// 줄바꿈·연속 공백을 한 칸으로, 앞뒤 공백을 떼고 200자에서 자른다. 빈 문자열이면 '메모 지우기'다.
export function normalizeWorkerNote(input: string): string {
  return input.replace(/\s+/g, ' ').trim().slice(0, WORKER_NOTE_MAX);
}
