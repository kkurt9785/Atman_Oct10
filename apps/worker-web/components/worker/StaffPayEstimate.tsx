'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { watchWorkerQuery } from '@/lib/worker-account';
import { supabase } from '@/lib/supabase';
import {
  blockerCodes,
  loadMyStaffMonthPay,
  openAttendanceCount,
  outsideContractNotice,
  payMonthKST,
  segmentLine,
  staffHolidayLines,
  staffLeaveLines,
  workedTimeLabel,
  type StaffPayCardData,
} from '@/lib/staff-pay-estimate';

// 직원(월급·시급·일급)의 이번 달 급여 카드 — 급여 화면(/earnings) 맨 위(돈 P0 조각 5).
// 계산·최저임금 비교·확정 판정은 모두 DB 함수 public.my_staff_month_pay(p_month) 한 곳에서만 하고,
// 화면은 로그인한 근무자 본인의 결과만 그대로 표시한다. 장애 시 0원이나 임의 계산으로 대체하지 않는다.

type Period = ReturnType<typeof payMonthKST>;
type State =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error' }
  | { status: 'ready'; cards: StaffPayCardData[]; period: Period };

const FROZEN_STATUS_LABEL: Record<string, string> = {
  approved: '승인 완료',
  exported: '이체 준비',
  paid: '지급 완료',
};

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
const signedWon = (value: number) => `${value > 0 ? '+' : value < 0 ? '-' : ''}${Math.abs(Math.round(value)).toLocaleString('ko-KR')}원`;

/** 직원 연결이 없으면 아무것도 그리지 않는다 — 공고 근무만 하는 사람의 급여 화면은 지금까지와 같다 */
export function StaffPayEstimate() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [retry, setRetry] = useState(0);

  useEffect(() => watchWorkerQuery(supabase, () => setState({ status: 'loading' }), async (read) => {
    setState({ status: 'loading' });
    if (!read.user) { setState({ status: 'none' }); return; }
    const period = payMonthKST();
    const cards = await loadMyStaffMonthPay(supabase, period.periodMonth, read);
    if (!read.current()) return;
    if (!cards.length) { setState({ status: 'none' }); return; }
    setState({ status: 'ready', cards, period });
  }, () => setState({ status: 'error' })), [retry]);

  if (state.status === 'none') return null;
  if (state.status === 'loading') {
    return (
      <section className="mx-5 mt-5 rounded-2xl bg-white p-5 text-[13px] text-sub shadow-card" role="status">
        이번 달 예상 급여를 불러오는 중이에요…
      </section>
    );
  }
  // 못 읽었을 때 0원을 보여 주지 않는다 — 금액을 모르는 것과 0원은 다르다
  if (state.status === 'error') {
    return (
      <section role="alert" className="mx-5 mt-5 rounded-2xl bg-white p-5 shadow-card">
        <p className="text-[15px] font-extrabold text-ink">이번 달 예상 급여를 불러오지 못했어요</p>
        <p className="mt-1 text-[13px] leading-5 text-sub">잠시 후 다시 확인해 주세요. 급여 금액은 사업장에 물어봐도 돼요.</p>
        <button
          type="button"
          onClick={() => setRetry((value) => value + 1)}
          className="mt-2 min-h-11 text-[13px] font-bold text-primary"
        >
          다시 불러오기
        </button>
      </section>
    );
  }

  return (
    <>
      {state.cards.map((card) => renderStaffPayCard({
        card,
        label: state.period.label,
        periodMonth: state.period.periodMonth,
        endDate: state.period.endDate,
      }))}
    </>
  );
}

// 검증-조각45r-e-v1 §5: 관리자 화면·CSV 와 같은 근태 기록 안내(휴게 초과·계약 밖 날짜). 금액·식에는 영향이 없다.
function breakExceedsNotice(card: StaffPayCardData) {
  if (card.breakExceedsCount <= 0) return null;
  return (
    <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
      휴게 시간이 근무 시간보다 길게 기록된 근태가 {card.breakExceedsCount}건{card.breakExceedsDates?.length ? `(${card.breakExceedsDates.join(', ')})` : ''} 있어요. 사업장에 확인해 주세요.
    </p>
  );
}

function outsideContractRecordNotice(card: StaffPayCardData) {
  if (card.outsideContractCount <= 0) return null;
  return (
    <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
      계약 기간 밖 근무 기록이 {card.outsideContractCount}건{card.outsideContractDates?.length ? `(${card.outsideContractDates.join(', ')})` : ''} 있어요. 사업장에 확인해 주세요.
    </p>
  );
}

type StaffPayCardProps = {
  card: StaffPayCardData;
  label: string;
  periodMonth: string;
  endDate: string;
};

export function StaffPayCard(props: StaffPayCardProps) {
  return renderStaffPayCard(props);
}

/** 유급휴가·무급 휴가 줄. 휴가가 없으면 아무것도 그리지 않는다 */
function leaveRows(card: StaffPayCardData) {
  const { paid, unpaid, notInFrozen, legacy } = staffLeaveLines(card);
  const holiday = staffHolidayLines(card);
  if (!paid && !unpaid && !notInFrozen && !legacy && !holiday.paid && !holiday.notInFrozen) return null;
  return (
    <div className="mt-1 space-y-0.5 text-[13px] leading-5 text-sub">
      {paid && <p>{paid}</p>}
      {holiday.paid && <p>{holiday.paid}</p>}
      {unpaid && <p>{unpaid}</p>}
      {legacy && <p>{legacy}</p>}
      {notInFrozen && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-amber-800">{notInFrozen}</p>}
      {holiday.notInFrozen && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-amber-800">{holiday.notInFrozen}</p>}
    </div>
  );
}

function renderStaffPayCard({
  card,
  label,
  periodMonth,
  endDate,
}: StaffPayCardProps) {
  const codes = blockerCodes(card);
  const openCount = openAttendanceCount(card);
  const isFrozen = card.state === 'frozen';
  const hasNoContract = codes.includes('no_contract');
  const hasConfigRequired = codes.includes('config_required');
  const hasNeedsFinalGross = codes.includes('needs_final_gross');
  const hasInitialUnconfirmed = codes.includes('initial_unconfirmed');
  const hasBelowMinimum = codes.includes('below_minimum') || card.belowMinimum.length > 0 || card.shortfallTotal > 0;
  const distinctBases = new Set(card.segments.map((segment) => segment.basis));
  const showSegments = card.segments.length > 0 && distinctBases.size === 1 && (!isFrozen || card.segments.every((segment) => segment.amount !== null));
  const isMonthlyOnly = showSegments && distinctBases.has('monthly');

  // 1) 확정 달(approved·exported·paid) — 저장된 금액만 표시하고 일할 경고를 내지 않는다(U-P10·P11)
  if (isFrozen && card.gross !== null) {
    const statusLabel = card.stored ? (FROZEN_STATUS_LABEL[card.stored.status] ?? '확정 완료') : '확정 완료';
    const netAmount = card.stored?.netAmount ?? null;
    return (
      <section key={card.staffId} aria-label={`${card.facilityName} ${label} 확정 급여`} className="mx-5 mt-5 rounded-2xl bg-white px-3 py-5 shadow-card">
        <p className="text-[13px] font-bold text-primary">{card.facilityName} · 직원 급여 · {statusLabel}</p>
        <h2 className="mt-1 text-[16px] font-extrabold text-ink">
          {label} 확정 급여 <span className="text-[13px] font-bold text-sub">(세전)</span>
        </h2>
        <p className="mt-2 overflow-x-auto whitespace-nowrap text-[28px] font-extrabold tracking-[-0.03em] text-ink">
          {won(card.gross)}
        </p>
        <p className="mt-1 text-[13px] leading-5 text-sub">
          확정 근무 {card.days}일 · {workedTimeLabel(card.minutes)}
        </p>
        {showSegments ? (
          <div className="mt-1 space-y-0.5 text-[13px] leading-5 text-sub">
            {card.segments.map((segment, index) => (
              <p key={`${segment.basis}-${segment.rate}-${segment.from ?? index}`}>
                {segmentLine(segment, card.segments.length > 1)}
              </p>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-[13px] leading-5 text-sub">
            {card.stored?.hasCalcDetail ? '사업장이 최종 금액을 확정했어요.' : '기존 확정 기록이에요.'}
          </p>
        )}
        {leaveRows(card)}
        {netAmount !== null && (
          <p className="mt-1 text-[13px] leading-5 text-sub">공제 후 지급액 {won(netAmount)}</p>
        )}
        {card.afterFreezeDiff !== null && card.afterFreezeDiff !== 0 && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            확정 뒤 단가가 바뀌어 차액 {signedWon(card.afterFreezeDiff)}은 별도 정정 대상이에요.
          </p>
        )}
        {outsideContractRecordNotice(card)}
        {breakExceedsNotice(card)}
        <p className="mt-3 border-t border-line pt-3 text-[13px] leading-5 text-sub">
          사업장이 확정한 금액이에요. 급여 문의는 사업장에 해 주세요.
        </p>
        <Link href={`/workplace?staffId=${card.staffId}`} className="mt-1 flex min-h-11 items-center text-[13px] font-bold text-primary">
          근태 내역 확인하기 →
        </Link>
      </section>
    );
  }

  // 2) N1_승03 흡수: 계약 밖 달(확정 기록 없음) — 금액·세전·0원 문구 없이 계약 기간과 근태 확인만 안내
  if (hasNoContract) {
    return (
      <section key={card.staffId} aria-label={`${card.facilityName} 이번 달 예상 급여`} className="mx-5 mt-5 rounded-2xl bg-white px-3 py-5 shadow-card">
        <p className="text-[13px] font-bold text-primary">{card.facilityName} · 직원 급여</p>
        <h2 className="mt-1 text-[16px] font-extrabold text-ink">{label}은 계약 기간이 아니에요</h2>
        <p className="mt-1 text-[13px] leading-5 text-sub">
          {outsideContractNotice(card.contractStart, card.contractEnd, periodMonth, endDate)} 날짜가 다르면 사업장에 확인해 주세요.
        </p>
        {(card.days > 0 || card.outsideContractCount > 0) && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            {card.days > 0
              ? `계약 기간 밖에 확정된 근무가 ${card.days}일 있어요. 이 근무의 급여는 사업장에 확인해 주세요.`
              : `계약 기간 밖 근무 기록이 ${card.outsideContractCount}건 있어요. 이 근무의 급여는 사업장에 확인해 주세요.`}
          </p>
        )}
        {openCount > 0 && (
          <p className="mt-2 text-[13px] leading-5 text-sub">
            아직 확정되지 않은 퇴근 기록이 {openCount}건 있어요. 사업장에 확인해 주세요.
          </p>
        )}
        <Link href={`/workplace?staffId=${card.staffId}`} className="mt-1 flex min-h-11 items-center text-[13px] font-bold text-primary">
          근태 내역 확인하기 →
        </Link>
      </section>
    );
  }

  // 3) 급여 기준 미등록
  if (hasConfigRequired) {
    return (
      <section key={card.staffId} aria-label={`${card.facilityName} 이번 달 예상 급여`} className="mx-5 mt-5 rounded-2xl bg-white px-3 py-5 shadow-card">
        <p className="text-[13px] font-bold text-primary">{card.facilityName} · 직원 급여</p>
        <h2 className="mt-1 text-[16px] font-extrabold text-ink">
          {label} 예상 급여 <span className="text-[13px] font-bold text-sub">(세전)</span>
        </h2>
        <p className="mt-2 text-[15px] font-extrabold text-ink">급여 기준이 아직 등록되지 않았어요</p>
        <p className="mt-1 text-[13px] leading-5 text-sub">
          사업장이 월급·시급을 등록하면 여기에 예상 금액이 보여요. 이번 달 확정 근무는 {card.days}일 · {workedTimeLabel(card.minutes)}이에요.
        </p>
        {openCount > 0 && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            아직 확정되지 않은 근태 기록 {openCount}건은 빠져 있어요. 사업장이 확인하면 반영돼요.
          </p>
        )}
        {card.outsideContractCount > 0 && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            계약 기간 밖 근무 기록이 {card.outsideContractCount}건{card.outsideContractDates?.length ? `(${card.outsideContractDates.join(', ')})` : ''} 있어요. 사업장에 확인해 주세요.
          </p>
        )}
        <p className="mt-3 border-t border-line pt-3 text-[13px] leading-5 text-sub">
          세금·4대 보험을 떼기 전 예상 금액이에요. 실제 받는 금액은 사업장이 월 마감 뒤에 확정해요.
        </p>
        <Link href={`/workplace?staffId=${card.staffId}`} className="mt-1 flex min-h-11 items-center text-[13px] font-bold text-primary">
          근태 내역 확인하기 →
        </Link>
      </section>
    );
  }

  // 4) 방식 혼합·월중 월급 변경·일할 등으로 자동 금액이 없는 달(U-P17 W02) — 금액·0원·계산식 금지
  if (hasNeedsFinalGross || card.gross === null) {
    return (
      <section key={card.staffId} aria-label={`${card.facilityName} 이번 달 급여 확인 중`} className="mx-5 mt-5 rounded-2xl bg-white px-3 py-5 shadow-card">
        <p className="text-[13px] font-bold text-primary">{card.facilityName} · 직원 급여</p>
        <h2 className="mt-1 text-[16px] font-extrabold text-ink">{label} 급여 확인 중</h2>
        <p className="mt-2 text-[15px] font-extrabold text-ink">관리자 확인 중이에요</p>
        <p className="mt-1 text-[13px] leading-5 text-sub">
          이번 달 급여 기준이 바뀌었거나 일할 계산이 필요해 관리자가 최종 금액을 확인하고 있어요. 이번 달 확정 근무는 {card.days}일 · {workedTimeLabel(card.minutes)}이에요.
        </p>
        {hasInitialUnconfirmed && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            첫 급여 기준의 과거 근무 적용도 함께 확인하고 있어요.
          </p>
        )}
        {hasBelowMinimum && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            최저임금 기준보다 낮은 시급 근무가 있어요.{card.shortfallTotal > 0 ? ` 기준까지 부족 예상액은 ${won(card.shortfallTotal)}이에요.` : ''} 사업장이 단가를 정정한 뒤 확정해요.
          </p>
        )}
        {openCount > 0 && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            아직 확정되지 않은 근태 기록 {openCount}건은 빠져 있어요. 사업장이 확인하면 반영돼요.
          </p>
        )}
        {card.outsideContractCount > 0 && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
            계약 기간 밖 근무 기록이 {card.outsideContractCount}건{card.outsideContractDates?.length ? `(${card.outsideContractDates.join(', ')})` : ''} 있어요. 사업장에 확인해 주세요.
          </p>
        )}
        {breakExceedsNotice(card)}
        <p className="mt-3 border-t border-line pt-3 text-[13px] leading-5 text-sub">
          세금·4대 보험을 떼기 전 기준이며, 실제 받는 금액은 사업장이 월 마감 뒤에 확정해요.
        </p>
        <Link href={`/workplace?staffId=${card.staffId}`} className="mt-1 flex min-h-11 items-center text-[13px] font-bold text-primary">
          근태 내역 확인하기 →
        </Link>
      </section>
    );
  }

  // 5) 자동 계산 가능(초안) — DB가 돌려준 세전 금액·실제 적용 구간·근무 시간·경고를 그대로 표시
  return (
    <section key={card.staffId} aria-label={`${card.facilityName} 이번 달 예상 급여`} className="mx-5 mt-5 rounded-2xl bg-white px-3 py-5 shadow-card">
      <p className="text-[13px] font-bold text-primary">{card.facilityName} · 직원 급여</p>
      <h2 className="mt-1 text-[16px] font-extrabold text-ink">
        {label} 예상 급여 <span className="text-[13px] font-bold text-sub">(세전)</span>
      </h2>
      <p className="mt-2 overflow-x-auto whitespace-nowrap text-[28px] font-extrabold tracking-[-0.03em] text-ink">
        {won(card.gross)}
      </p>
      <p className="mt-1 text-[13px] leading-5 text-sub">
        이번 달 확정 근무 {card.days}일 · {workedTimeLabel(card.minutes)}
      </p>
      {showSegments && (
        <div className="mt-1 space-y-0.5 text-[13px] leading-5 text-sub">
          {card.segments.map((segment, index) => (
            <p key={`${segment.basis}-${segment.rate}-${segment.from ?? index}`}>
              {segmentLine(segment, card.segments.length > 1)}
            </p>
          ))}
        </div>
      )}
      {leaveRows(card)}
      {!isMonthlyOnly && (
        <p className="mt-1 text-[13px] leading-5 text-sub">
          오늘까지 확정된 근태로 계산했어요. 근무가 쌓이면 금액이 늘어요.
        </p>
      )}
      {hasInitialUnconfirmed && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
          첫 급여 기준의 과거 근무 적용을 사업장이 확인하고 있어요. 확인 결과에 따라 예상 금액이 달라질 수 있어요.
        </p>
      )}
      {hasBelowMinimum && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
          최저임금 기준보다 낮은 시급 근무가 있어요.{card.shortfallTotal > 0 ? ` 기준까지 부족 예상액은 ${won(card.shortfallTotal)}이에요.` : ''} 사업장이 단가를 정정한 뒤 확정해요.
        </p>
      )}
      {openCount > 0 && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
          퇴근 미완료 또는 확인 대기 중인 근태 {openCount}건은 빠져 있어요. 사업장이 확인하면 반영돼요.
        </p>
      )}
      {card.excludedCount > 0 && (
        <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-[13px] leading-5 text-sub">
          계산에서 제외된 근태 기록이 {card.excludedCount}건 있어요.
        </p>
      )}
      {card.outsideContractCount > 0 && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
          계약 기간 밖 근무 기록이 {card.outsideContractCount}건{card.outsideContractDates?.length ? `(${card.outsideContractDates.join(', ')})` : ''} 있어요. 사업장에 확인해 주세요.
        </p>
      )}
      {card.breakExceedsCount > 0 && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] leading-5 text-amber-800">
          휴게 시간이 근무 시간보다 길게 기록된 근태가 {card.breakExceedsCount}건{card.breakExceedsDates?.length ? `(${card.breakExceedsDates.join(', ')})` : ''} 있어요. 사업장에 확인해 주세요.
        </p>
      )}
      {card.unknownYear && (
        <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-[13px] leading-5 text-sub">
          해당 연도의 최저임금 고시가 아직 등록되지 않아 최저임금 비교는 보류됐어요.
        </p>
      )}
      <p className="mt-3 border-t border-line pt-3 text-[13px] leading-5 text-sub">
        세금·4대 보험을 떼기 전 예상 금액이에요. 실제 받는 금액은 사업장이 월 마감 뒤에 확정해요.
      </p>
      <Link href={`/workplace?staffId=${card.staffId}`} className="mt-1 flex min-h-11 items-center text-[13px] font-bold text-primary">
        근태 내역 확인하기 →
      </Link>
    </section>
  );
}
