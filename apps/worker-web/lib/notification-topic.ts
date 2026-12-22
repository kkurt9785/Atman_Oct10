import type { Notice } from './notification-scope';

// 알림함 두 갈래(고리 1차, 2026-12-22): '내 근무·돈'(확정·출퇴근·지급·채팅·자격) / '새 공고·대타'(내가 고른 지역·직군의 새 공고, 동료의 대타 요청).
// 서버·DB 는 그대로다. 이미 받은 알림을 화면에서만 나눈다 — 푸시 자체를 나눠 끄는 것은 서버 수신자 함수가 바뀌는 일이라 따로 설계했다.
// 판단 기준은 notification-destination.ts 와 같다: 반복근무 요청(shift.invited)은 data.type 이 new_shift 여도 '내 근무'다.
export type NoticeTopic = 'mine' | 'jobs';
export type NoticeTopicFilter = 'all' | NoticeTopic;

const JOB_TYPES = new Set(['new_shift', 'urgent_shift', 'new_shift_batch']);
// 대타 쪽 세 종류(요청·요청 취소·내 맡기 거절)는 누르면 모두 대타 목록(/cover)으로 간다(notification-destination.ts byKind).
// 열리는 화면과 갈래를 맞춰 '새 공고·대타'에 둔다. 내가 맡은 대타가 확정된 것(shift.cover_approved)은 내 근무에서 보므로 '내 근무·돈'.
const JOB_EVENTS = new Set(['shift.created', 'shift.urgent', 'shift.cover_requested', 'shift.cover_cancelled', 'shift.cover_claim_rejected']);

export function noticeTopic(notice: Pick<Notice, 'event_type' | 'data'>): NoticeTopic {
  const event = notice.event_type ?? '';
  if (event === 'shift.invited') return 'mine';
  const type = typeof notice.data?.type === 'string' ? notice.data.type : '';
  if (JOB_EVENTS.has(event) || JOB_TYPES.has(type)) return 'jobs';
  return 'mine';
}

export const NOTICE_TOPIC_LABEL: Record<NoticeTopicFilter, string> = {
  all: '전체',
  mine: '내 근무·돈',
  jobs: '새 공고·대타',
};

/** 칩 옆 숫자: 안 읽은 알림만 센다(읽은 알림까지 세면 숫자가 계속 커져 누를 이유가 흐려진다). */
export function unreadByTopic(rows: readonly Pick<Notice, 'event_type' | 'data' | 'read_at'>[]) {
  const counts = { mine: 0, jobs: 0 };
  for (const row of rows) if (!row.read_at) counts[noticeTopic(row)] += 1;
  return counts;
}

export function filterByTopic<T extends Pick<Notice, 'event_type' | 'data'>>(rows: readonly T[], filter: NoticeTopicFilter): T[] {
  return filter === 'all' ? [...rows] : rows.filter(row => noticeTopic(row) === filter);
}
