'use client';

import type { Shift } from '@/app/shifts/page';
import { slotLabel } from '@/lib/work-agenda';
import { overlapsNightPremium } from '@/lib/shared/gig-pay/shift-pay';
import { areaLabel, dateLabel, distanceKm, facilityName, mobilityLabel, timeLabel } from '@/lib/shift-display';
import { DEDUCTION_NOTICE, payBasisLabel } from '@/lib/shift-pay-basis';
import { SHIFT_ROLE_LABEL } from '@/lib/roles';
import { PublicFlagBadges } from '@/components/shifts/PublicFlags';
import type { PublicFlags } from '@/lib/public-flags';

// 홈과 근무 찾기에서 같은 공고를 보여 준다. 지원은 상세에서 확인한 뒤에만 한다.
export function ShiftCard({
  shift, onApply, slotName, onFacility, showRole = false, flags, showDeductionNotice = true, showPayBasis = true,
}: {
  shift: Shift; slotName?: string; onApply: () => void; onFacility: () => void; showRole?: boolean; flags?: PublicFlags | null; showDeductionNotice?: boolean; showPayBasis?: boolean;
}) {
  const name = facilityName(shift);
  const date = dateLabel(shift.shift_date);
  const time = timeLabel(shift);
  const details = [areaLabel(shift), Number.isFinite(distanceKm(shift)) && mobilityLabel(shift), shift.department].filter(Boolean);
  const basis = showPayBasis ? payBasisLabel(shift) : null;
  const nightPremium = overlapsNightPremium(shift.start_time, shift.end_time);

  return (
    <article className="mb-3 rounded-card border border-line bg-white px-4 py-3 shadow-card">
      <div className="flex flex-wrap items-center gap-2 text-[13px] leading-normal font-bold text-primary">
        <span className="rounded-lg bg-primary-light px-2 py-1">{date} · {slotName ?? slotLabel(shift.start_time, shift.required_role)}</span>
        {(showRole || shift.required_role === 'any') && <span>{SHIFT_ROLE_LABEL[shift.required_role]}</span>}
        {nightPremium && <span className="rounded-lg bg-amber-50 px-2 py-1 text-xs leading-normal font-bold text-amber-800">야간 가산 별도</span>}
        <PublicFlagBadges flags={flags} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[17px] leading-snug font-extrabold text-ink" title={name}>{name}</p>
        <button
          type="button" aria-label={`${name} 정보`}
          onClick={(e) => { e.stopPropagation(); onFacility(); }}
          className="min-h-11 min-w-11 shrink-0 px-1 text-[13px] leading-normal font-bold text-primary"
        >
          정보 ›
        </button>
      </div>
      {details.length > 0 && <p className="text-[13px] leading-normal text-sub">{details.join(' · ')}</p>}
      <div className="mt-3 rounded-xl bg-primary-light px-3 py-2.5">
        <p className="text-[19px] leading-snug font-extrabold tabular-nums text-ink">{time}</p>
        {basis && <p className="mt-0.5 text-[13px] leading-normal font-bold text-primary">{basis}</p>}
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs leading-normal text-sub">세전 예상 · 시급 {shift.hourly_wage.toLocaleString('ko-KR')}원</p>
          <p className="mt-0.5 text-[21px] font-extrabold leading-tight tabular-nums text-ink">{shift.estimated_total_pay.toLocaleString('ko-KR')}원</p>
        </div>
        <button
          type="button"
          aria-label={`공고 상세 · ${name} ${date} ${time}`}
          onClick={onApply}
          className="min-h-12 rounded-btn bg-primary px-4 text-sm leading-normal font-bold text-white active:opacity-80"
        >
          공고 상세
        </button>
      </div>
      {showDeductionNotice && (
        <p className="mt-2 text-xs leading-normal text-sub">
          {DEDUCTION_NOTICE}
        </p>
      )}
    </article>
  );
}
