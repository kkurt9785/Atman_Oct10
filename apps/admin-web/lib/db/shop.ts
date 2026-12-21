import { cache } from 'react';
import { adminClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { facilityModeOf, type FacilityMode } from '../facility-mode';

export type ShopInfo = {
  name: string;
  facilityType: string;
  // 병원·약국(medical)인지 긱워커 근무지(gig)인지. 화면 분기는 이 값만 본다 — lib/facility-mode.ts
  mode: FacilityMode;
  employeeCount: number | null;
  plan: 'bundle' | 'gig' | 'hr' | 'free' | 'gigworker_trial';
  // DB 생성 열 facilities.is_5plus 그대로(빈칸 = 5인 이상, H10). 다시 물어도 값이 없으면 null — false 로 바꾸지 않는다.
  is5Plus: boolean | null;
  isDemo: boolean;
  approvedAt: string | null;       // NULL = 셀프 등록 후 잇닿 승인 대기
  registrationSource: string;
  brnSubmitted: string | null;
  brnDocumentPath: string | null;
  businessStatus: string | null;        // 국세청 사업자 상태조회 결과(active/suspended/closed/unknown)
  businessStatusDetail: string | null;
};

// 한 요청 안에서 레이아웃·페이지가 같이 부르므로 요청 단위로 캐시한다.
export const getShop = cache(async (): Promise<ShopInfo | null> => {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return null;

  const facilityRes = await sb
    .from('facilities')
    .select('name, facility_type, employee_count, is_5plus, plan_code, is_demo, approved_at, registration_source, brn_submitted, brn_document_path, business_status, business_status_detail')
    .eq('id', facilityId)
    .single();

  // 조회 실패는 빈 사업장(빈칸 = 5인 이상)과 구별한다 — 값을 지어내지 않고 null 을 돌려준다.
  const f = facilityRes.error ? null : facilityRes.data;
  if (!f) return null;

  return {
    name: f.name,
    facilityType: f.facility_type,
    mode: facilityModeOf(f),
    employeeCount: f.employee_count ?? null,
    plan: (f.plan_code as ShopInfo['plan']) ?? 'free',
    // 5인 판정은 DB 생성 열 하나다(H10). 앱은 판정하지 않는다.
    is5Plus: typeof f.is_5plus === 'boolean' ? f.is_5plus : await refetchIsFivePlus(sb, facilityId),
    isDemo: f.is_demo ?? false,
    approvedAt: f.approved_at ?? null,
    registrationSource: f.registration_source ?? 'invite',
    brnSubmitted: f.brn_submitted ?? null,
    brnDocumentPath: f.brn_document_path ?? null,
    businessStatus: f.business_status ?? null,
    businessStatusDetail: f.business_status_detail ?? null,
  };
});

// 응답에 생성값이 빠졌으면 DB 에 한 번 더 묻는다. 그래도 없으면 null(모름) — 5인 미만(false)으로 꾸미지 않는다.
async function refetchIsFivePlus(sb: NonNullable<ReturnType<typeof adminClient>>, facilityId: string): Promise<boolean | null> {
  const { data, error } = await sb.from('facilities').select('is_5plus').eq('id', facilityId).maybeSingle();
  if (error || !data || typeof data.is_5plus !== 'boolean') return null;
  return data.is_5plus;
}
