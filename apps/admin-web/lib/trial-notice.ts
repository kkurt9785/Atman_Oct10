import type { SupabaseClient } from '@supabase/supabase-js';
import { todayKST } from './date';

// 체험 끝 7일 전부터 홈에 한 장 안내(고리 1차, 2026-12-22, v8 ⑤-2 '체험·청구').
// 지금은 체험이 끝나는 것을 /membership 에 들어가야만 알 수 있다(운영 /ops/facilities 도 "고객에게 자동 알림은 보내지 않아요").
// 규칙: 날짜·남은 날·'기록은 그대로 보관'만 알린다. 카운트다운 강조·가짜 할인·닫기 숨김 같은 압박은 넣지 않는다.
export type TrialNotice = { endsAt: string; daysLeft: number; headline: string; endLabel: string };

const WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;

export function trialNotice(row: { trial_ends_at?: string | null; trial_converted_at?: string | null; status?: string | null } | null, today = todayKST()): TrialNotice | null {
  const endsAt = row?.trial_ends_at ?? null;
  if (!endsAt || row?.trial_converted_at || !/^\d{4}-\d{2}-\d{2}$/.test(endsAt)) return null;
  if (row?.status && !['active', 'pending', 'past_due'].includes(row.status)) return null;
  // 남은 날은 /membership 의 'N일 남음'과 같은 셈(오늘 포함): 마지막 날 = 1일
  const daysLeft = Math.round((Date.parse(`${endsAt}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS) + 1;
  if (!Number.isFinite(daysLeft) || daysLeft < 1 || daysLeft > WINDOW_DAYS) return null;
  const endLabel = `${Number(endsAt.slice(5, 7))}월 ${Number(endsAt.slice(8, 10))}일`;
  const headline = daysLeft === 1 ? '무료 체험이 오늘까지예요' : `무료 체험이 ${daysLeft}일 남았어요`;
  return { endsAt, daysLeft, headline, endLabel };
}

/** 홈용 조회. 실패하면 안내를 빼고 홈은 그대로 뜬다. */
export async function getTrialNotice(sb: SupabaseClient | null, facilityId: string | null | undefined): Promise<TrialNotice | null> {
  if (!sb || !facilityId) return null;
  const { data, error } = await sb.from('facility_subscriptions')
    .select('status,trial_ends_at,trial_converted_at')
    .eq('facility_id', facilityId).in('status', ['pending', 'active', 'past_due'])
    .order('updated_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return null;
  return trialNotice(data as { status?: string; trial_ends_at?: string | null; trial_converted_at?: string | null } | null);
}
