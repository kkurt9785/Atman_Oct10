import { userClient } from '../supabase';

// '함께한 근무자' 메모(2026-12-22 고리 2차 ②). 표 facility_worker_notes — owner·operator 만 읽고 쓴다(RLS), 근무자에게 안 보인다.
// 사용자 토큰으로 읽어 RLS 가 그대로 걸린다. 표가 아직 없거나(DB 반영 전) 읽기에 실패하면 null — 화면은 메모 줄을 숨긴다.
export { WORKER_NOTE_MAX, WORKER_NOTE_HINT, normalizeWorkerNote } from '../worker-note-text';

export async function getWorkerNotes(accessToken: string, facilityId: string, workerIds?: string[]): Promise<Map<string, string> | null> {
  const sb = userClient(accessToken);
  if (!sb || !facilityId) return null;
  let query = sb.from('facility_worker_notes').select('worker_id,note').eq('facility_id', facilityId);
  if (workerIds) {
    if (workerIds.length === 0) return new Map();
    query = query.in('worker_id', workerIds);
  }
  const { data, error } = await query.limit(1000);
  if (error) return null;
  return new Map(((data ?? []) as Array<{ worker_id: string; note: string }>).map((row) => [row.worker_id, row.note]));
}
