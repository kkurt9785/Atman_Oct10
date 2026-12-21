import { cache } from 'react';
import { adminClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { todayKST } from '../date';
import { adminGuideLastDay, guideOpenOn } from '../guide-window';

// 지금 사업장에 베타 기간 사용 안내를 띄울지. 조회가 실패하면 안내만 빠지고 화면은 그대로 뜬다.
export const isGuidePeriod = cache(async (): Promise<boolean> => {
  try {
    const facilityId = await getCurrentFacilityId();
    const sb = adminClient();
    if (!sb || !facilityId) return false;
    const [{ data: facility }, { data: subs }] = await Promise.all([
      sb.from('facilities').select('is_demo, created_at').eq('id', facilityId).maybeSingle(),
      sb.from('facility_subscriptions').select('trial_ends_at').eq('facility_id', facilityId)
        .in('status', ['active', 'past_due', 'pending']).not('trial_ends_at', 'is', null)
        .order('trial_ends_at', { ascending: false }).limit(1),
    ]);
    if (!facility) return false;
    const lastDay = adminGuideLastDay({
      isDemo: Boolean((facility as { is_demo?: boolean | null }).is_demo),
      createdAt: (facility as { created_at?: string | null }).created_at ?? null,
      trialEndsAt: (subs?.[0] as { trial_ends_at?: string | null } | undefined)?.trial_ends_at ?? null,
    });
    return guideOpenOn(todayKST(), lastDay);
  } catch {
    return false;
  }
});

// 홈에서만 시연 안내를 생략한다. 휴무일에도 완료한 안내가 다시 뜨지 않도록
// 오늘 기록이 없을 때는 이 사업장의 직원 출근 이력을 한 건만 확인한다.
export async function needsHomeGuide(isDemo: boolean, staff: { workerId: string | null; workerKind: string; checkInAt: string | null }[]) {
  if (isDemo || !(await isGuidePeriod())) return false;
  if (!staff.some(row => row.workerId)) return true;
  if (staff.some(row => row.workerKind === 'staff' && row.checkInAt)) return false;
  try {
    const facilityId = await getCurrentFacilityId();
    const sb = adminClient();
    if (!facilityId || !sb) return true;
    const { data, error } = await sb.from('staff_attendances').select('id,facility_staff!inner(worker_kind)')
      .eq('facility_id', facilityId).eq('facility_staff.worker_kind', 'staff').not('check_in_at', 'is', null).limit(1);
    return Boolean(error) || !data?.length;
  } catch {
    return true;
  }
}
