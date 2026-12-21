'use client';

import type { Shift } from '@/app/shifts/page';
import { slotLabel } from '@/lib/work-agenda';
import { overlapsNightPremium } from '@/lib/shared/gig-pay/shift-pay';
import { areaLabel, dateLabel, distanceKm, facilityName, mobilityLabel, timeLabel } from '@/lib/shift-display';
import { payBasisLabel } from '@/lib/shift-pay-basis';
import { SHIFT_ROLE_LABEL } from '@/lib/roles';
import { PublicFlagBadges } from '@/components/shifts/PublicFlags';
import type { PublicFlags } from '@/lib/public-flags';

// 홈과 근무 찾기에서 같은 공고를 보여 준다. 지원은 상세에서 확인한 뒤에만 한다.
export function ShiftCard({ shift, onApply, onFacility, showRole = false, flags }: { shift: Shift; onApply: () => void; onFacility: () => void; showRole?: boolean; flags?: PublicFlags | null }) {
  const name = facilityName(shift);
  const details = [areaLabel(shift), Number.isFinite(distanceKm(shift)) && mobilityLabel(shift), shift.department].filter(Boolean);
  const basis = payBasisLabel(shift);

  return (
    <article className="mb-3 rounded-card border border-line bg-white px-4 py-3 shadow-card">
      <div className="flex flex-wrap items-center gap-2 text-[13px] font-bold text-primary">
        <span className="rounded-lg bg-primary-light px-2 py-1">{dateLabel(shift.shift_date)} · {slotLabel(shift.start_time, shift.required_role)}</span>
        {(showRole || shift.required_role === 'any') && <span>{SHIFT_ROLE_LABEL[shift.required_role]}</span>}
        <PublicFlagBadges flags={flags} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[17px] font-extrabold text-ink" title={name}>{name}</p>
        <button
          type="button" aria-label={`${name} 정보`}
          onClick={(e) => { e.stopPropagation(); onFacility(); }}
          className="min-h-11 min-w-11 shrink-0 px-1 text-[13px] font-bold text-primary"
        >
          정보 ›
        </button>
      </div>
      {details.length > 0 && <p className="text-[13px] text-sub">{details.join(' · ')}</p>}
      <div className="mt-3 rounded-xl bg-primary-light px-3 py-2.5">
        <p className="text-[19px] font-extrabold tabular-nums text-ink">{timeLabel(shift)}</p>
        {basis && <p className="mt-0.5 text-[13px] font-bold text-primary">{basis}</p>}
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-sub">세전 예상 · 시급 {shift.hourly_wage.toLocaleString('ko-KR')}원</p>
          <p className="mt-0.5 text-[21px] font-extrabold leading-tight tabular-nums text-ink">{shift.estimated_total_pay.toLocaleString('ko-KR')}원</p>
        </div>
        <button type="button" onClick={onApply} className="min-h-12 rounded-btn bg-primary px-4 text-sm font-bold text-white active:opacity-80">
          공고 상세
        </button>
      </div>
      <p className="mt-2 text-xs leading-5 text-sub">
        {overlapsNightPremium(shift.start_time, shift.end_time) && '야간 가산 별도 · '}공제 후 금액은 사업장이 확인해요.
      </p>
    </article>
  );
}
