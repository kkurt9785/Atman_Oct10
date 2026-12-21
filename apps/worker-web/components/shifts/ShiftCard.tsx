'use client';

import type { Shift } from '@/app/shifts/page';
import { slotLabel } from '@/lib/work-agenda';
import { overlapsNightPremium } from '@/lib/shared/gig-pay/shift-pay';
import { areaLabel, dateLabel, distanceKm, facilityName, mobilityLabel, timeLabel } from '@/lib/shift-display';
import { SHIFT_ROLE_LABEL } from '@/lib/roles';
import { PublicFlagBadges } from '@/components/shifts/PublicFlags';
import type { PublicFlags } from '@/lib/public-flags';

// 공고 카드 한 장 — 근무 찾기(/shifts)와 홈의 '나에게 맞는 근무'가 같이 쓴다(2026-12-09, 홈에서 바로 지원).
export function ShiftCard({ shift, onApply, onFacility, showRole = false, flags }: { shift: Shift; onApply: () => void; onFacility: () => void; showRole?: boolean; flags?: PublicFlags | null }) {
  const pay = shift.estimated_total_pay.toLocaleString('ko-KR');
  const area = areaLabel(shift);
  const facility = Array.isArray(shift.facilities) ? shift.facilities[0] : shift.facilities;
  const isPharmacy = facility?.facility_type === 'pharmacy'
    || shift.required_role === 'pharmacist'
    || shift.required_role === 'pharmacy_staff';

  return (
    <div className="bg-white rounded-card shadow-card p-4 mb-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[13px] font-bold text-primary">{dateLabel(shift.shift_date)}</span>
        {/* 로그인하면 목록이 이미 내 직군 공고만 — 직군 배지는 둘러보기이거나 직군을 가리지 않는 공고에만 */}
        {(showRole || shift.required_role === 'any') && (
          <span className="text-[12px] font-bold text-primary bg-primary-light px-2.5 py-1 rounded-full">
            {SHIFT_ROLE_LABEL[shift.required_role]}
          </span>
        )}
      </div>

      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[16px] font-extrabold text-ink truncate">{facilityName(shift)}</p>
        <button
          onClick={(e) => { e.stopPropagation(); onFacility(); }}
          className="shrink-0 ml-2 -my-3 -mr-2 min-h-11 min-w-11 px-2 text-[12px] font-semibold text-primary"
        >
          정보 ›
        </button>
      </div>

      <p className="text-[20px] font-extrabold text-ink leading-tight">{timeLabel(shift)}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">{slotLabel(shift.start_time, shift.required_role)}</span>
        {area&&<span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-bold text-sub">📍 {area}</span>}
        {distanceKm(shift) != null && <span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-bold text-sub">{mobilityLabel(shift)}</span>}
        {shift.department&&<span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-bold text-sub">{shift.department}</span>}
        {/* 직업안정법 §25 공표 정보 — 사업장 시트를 거치지 않고 바로 지원할 수 있어 카드에도 보인다(전문은 지원 시트) */}
        <PublicFlagBadges flags={flags} />
      </div>

      {/* 시급 / 예상 지급액 + 지원 버튼 */}
      <div className="flex items-center justify-between mt-3 pt-3 border-t border-line">
        <div>
          <p className="text-[11px] text-tertiary">예상 지급액 · 시급 {shift.hourly_wage.toLocaleString('ko-KR')}원{overlapsNightPremium(shift.start_time, shift.end_time) ? ' · 야간 가산 별도' : ''}</p>
          <p className="text-[20px] font-extrabold text-ink">₩{pay}</p>
        </div>
        <button
          onClick={onApply}
          className="h-12 whitespace-nowrap px-5 bg-primary text-white text-[15px] font-bold rounded-btn shadow-btn active:opacity-80"
        >
          지원하기
        </button>
      </div>

    </div>
  );
}
