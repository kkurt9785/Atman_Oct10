import { toneOf } from '@/brand-palette';
import Link from 'next/link';
import { Card } from '@/components/ui';
import { getClinicStaff, type ClinicStaff } from '@/lib/db/clinic-workforce';
import { getShop } from '@/lib/db/shop';
import { getAdminContext } from '@/lib/admin-auth';
import { getCurrentFacilityId } from '@/lib/facility';
import { adminClient } from '@/lib/supabase';
import { isDemoFacility } from '@/lib/demo-guard';
import { loadContractHistories } from '@/lib/db/contract-history';
import { todayKST } from '@/lib/date';
import { normalizeWeekdayHours } from '@/lib/staff-schedule';
import { hourlyWageError, staffPayPeriod } from '@/lib/pay';
import {
  spanThrough, contractObligations, daysBetween, expiryAlerts, formatWeeklyHours, planRenewal, weeklyScheduledHours,
  type ContractPeriod, type ExpiryAlertKind,
} from '@/lib/fixed-term-contract';
import { RenewalForm } from './RenewalForm';
import { FULL_WEEK_MINUTES, grantMinutesFromDays, leaveHoursText } from '@/lib/fixed-term-contract';

// 계약 만료 30일 전 알림과 '한 번에 갱신' (T-CON, 2판). 기간제·임시 계약만 본다 — 단기 근무는 근무 일정에서 다룬다.
// 시연 사업장도 화면은 그대로 보이고, 갱신 버튼을 누르면 '시연에서는 저장되지 않아요' 안내만 나온다.
const TONE: Record<ExpiryAlertKind, { label: string; className: string }> = {
  // 두 앱 공통 표(Q10)
  over_limit: { label: '2년 넘음', className: toneOf('over_limit') },
  expired_working: { label: '계약 지남', className: toneOf('expired_working') },
  limit_soon: { label: '2년 한도', className: toneOf('limit_soon') },
  expiring: { label: '만료 예정', className: toneOf('expiring') },
};
const MONTHS = [3, 6, 12] as const;

function weeklyHoursOf(person: ClinicStaff) {
  const hours = normalizeWeekdayHours(person.weekdayHours);
  return weeklyScheduledHours(person.workWeekdays.map(day => hours[String(day)] ?? { start: person.baseStart.slice(0, 5), end: person.baseEnd.slice(0, 5) }), person.defaultBreakMinutes);
}

export default async function StaffContractsPage() {
  // 영업(sales) 계정은 /staff 와 같이 계약 만료 목록도 열지 않는다(SEC2 #2 · 12/21 사용자 승인 'sales 는 /staff 차단'의 하위 경로)
  const context = await getAdminContext();
  if (!context || context.accessRole === 'sales') {
    return <main className="px-4"><Card className="mt-8 py-10 text-center"><p className="text-body font-bold">직원 관리 권한이 필요해요</p><p className="text-label text-sub mt-2">사업장 소유자 또는 운영 담당자에게 요청해 주세요.</p></Card></main>;
  }
  const [staff, shop, facilityId] = await Promise.all([getClinicStaff(), getShop(), getCurrentFacilityId()]);
  const today = todayKST();
  const people = staff.filter(s => s.workerKind === 'staff' && ['fixed_term', 'temporary'].includes(s.engagementType));
  const sb = adminClient();
  const [histories, demo] = await Promise.all([
    sb && facilityId ? loadContractHistories(sb, facilityId, people.map(s => ({ id: s.id, workerId: s.workerId, phone: s.phone }))) : new Map<string, ContractPeriod[]>(),
    facilityId ? isDemoFacility(facilityId) : Promise.resolve(true),
  ]);
  const alerts = expiryAlerts(people.map(s => ({
    id: s.id, name: s.name, engagementType: s.engagementType, status: s.status, contractStart: s.contractStart, contractEnd: s.contractEnd,
    history: histories.get(s.id) ?? [],
  })), today);
  const byId = new Map(people.map(s => [s.id, s]));
  const renewable = alerts.filter(a => a.renewable && a.kind !== 'over_limit');
  // 30일 안에 끝나는 계약이 없을 때 가장 가까운 만료를 한 줄로 보여 준다(시연 사업장도 빈 화면으로 끝나지 않게)
  const next = people.filter(s => s.contractEnd && s.contractEnd >= today && s.status !== 'ended')
    .sort((a, b) => String(a.contractEnd).localeCompare(String(b.contractEnd)))[0];

  const list = <ul className="space-y-3">
    {alerts.map(alert => {
      const person = byId.get(alert.staffId);
      const history = histories.get(alert.staffId) ?? [];
      const weekly = person ? weeklyHoursOf(person) : 0;
      const span = person?.contractStart && person.contractEnd ? spanThrough({ start: person.contractStart, end: person.contractEnd }, history) : null;
      const duty = span ? contractObligations({ span, weeklyHours: weekly, fiveOrMore: Boolean(shop?.is5Plus), weeklyContractMinutes: person?.weeklyContractMinutes }) : null;
      const plan12 = person?.contractStart && person.contractEnd && alert.renewable ? planRenewal({ contractStart: person.contractStart, contractEnd: person.contractEnd, history }, 12, weekly) : null;
      const canRenew = renewable.includes(alert) && Boolean(person?.contractEnd);
      return <li key={alert.staffId}><Card className="p-4">
        <div className="flex items-start gap-3">
          {canRenew && <input type="checkbox" name="renew" value={`${alert.staffId}@${person?.contractEnd}`} defaultChecked={alert.kind === 'expiring'} aria-label={`${alert.name} 갱신할 사람으로 고르기`} className="mt-1 h-5 w-5 shrink-0" />}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><b className="text-body text-ink">{alert.name}</b><span className={`rounded-full px-2 py-0.5 text-[0.8125rem] font-bold ${TONE[alert.kind].className}`}>{TONE[alert.kind].label}</span><span className="text-label text-sub">{person?.contractStart} ~ {alert.end}</span></div>
            <p className="mt-1 text-label text-ink">{alert.message}</p>
            {span && span.start !== person?.contractStart && <p className="mt-1 text-[0.75rem] text-sub">지난 계약을 합쳐 {span.start}부터 이어서 세요(2년 한도 {alert.limitEnd}).</p>}
            {duty && <ul className="mt-2 space-y-0.5 text-[0.75rem] leading-5 text-sub">
              <li>주 {formatWeeklyHours(weekly)}시간 · {duty.insuranceNote}</li>
              <li>연차: {duty.annualLeaveReason}</li>
              <li>퇴직금: {duty.severanceReason}</li>
              {plan12?.severanceFromThis && <li className="font-bold text-warn">12개월 갱신하면 1년을 넘겨 퇴직금이 생겨요</li>}
              {plan12?.capped && <li className="font-bold text-warn">2년 한도라 12개월을 골라도 {plan12.newEnd}까지만({plan12.addedDays}일) 늘어나요</li>}
              {plan12 && person?.payBasis === 'hourly' && person.payRate && (() => { const period = staffPayPeriod(person.contractStart, plan12.newEnd); return hourlyWageError(person.payRate, period.start, period.end); })() && <li className="font-bold text-warn">시급 직원이라 12개월 갱신은 최저임금 기준이 있는 해까지만 저장돼요. 더 짧게 골라 주세요</li>}
              {plan12 && duty.annualLeaveDays !== null && plan12.leaveAddedDays > 0 && <li className="font-bold text-warn">12개월 갱신하면 연차가 최대 {plan12.leaveAddedDays}일{person && person.weeklyContractMinutes > 0 && person.weeklyContractMinutes < FULL_WEEK_MINUTES ? `(이 직원은 ${leaveHoursText(grantMinutesFromDays(plan12.leaveAddedDays, person.weeklyContractMinutes))})` : ''} 더 생겨요</li>}
            </ul>}
          </div>
        </div>
      </Card></li>;
    })}
  </ul>;

  const footer = renewable.length > 0 ? <div className="sticky bottom-20 mt-4 rounded-2xl border border-line bg-white p-3 shadow-lg">
    <fieldset className="flex flex-wrap items-center gap-2"><legend className="sr-only">갱신 기간</legend>
      {MONTHS.map(months => <label key={months} className="flex min-h-11 items-center gap-1.5 rounded-xl border border-line px-3 text-label font-bold text-ink"><input type="radio" name="months" value={months} defaultChecked={months === 12} />{months}개월</label>)}
    </fieldset>
    <p className="mt-2 text-[0.8125rem] leading-5 text-sub">2년을 넘기는 부분은 저장하지 않아요. 그 뒤에도 일하면 기간 없는 계약으로 바꿔 주세요(기간제법 제4조).</p>
    <button type="submit" className="mt-2 min-h-12 w-full rounded-xl bg-primary text-body font-bold text-white">고른 사람 한 번에 갱신</button>
  </div> : null;

  return <main className="mx-auto max-w-3xl px-4 pb-28">
    <header className="mt-3 mb-4 px-1">
      <Link href="/staff?view=contract" className="inline-flex min-h-11 items-center font-bold text-primary">← 직원 관리</Link>
      <h1 className="text-display font-extrabold text-ink">계약 만료</h1>
      <p className="mt-1 text-label text-sub">기간제·임시 계약 중 30일 안에 끝나거나 손봐야 하는 계약이에요. 갱신은 같은 계약을 이어서 늘려요 — 일한 기간이 끊기지 않아요.</p>
    </header>
    {demo && <p role="note" className="mb-3 rounded-xl bg-blue-50 px-3 py-2 text-label text-primary">시연 사업장이에요. 화면은 그대로 둘러볼 수 있고, 갱신은 저장되지 않아요.</p>}

    {/* 재도전: 마지막 알림을 갱신해 알림이 0건이 되어도 결과를 담은 폼이 같은 자리에 남는다(새로 고침 뒤에도 결과가 보임) */}
    <RenewalForm footer={footer}>{alerts.length === 0 ? <Card className="text-center"><p className="font-bold text-ink">30일 안에 끝나는 계약이 없어요</p><p className="mt-1 text-label text-sub">끝나기 30일 전부터 여기에 모여요.{next?.contractEnd ? ` 가장 가까운 만료는 ${next.name} · ${next.contractEnd}(D-${daysBetween(today, next.contractEnd)})예요.` : ''}</p></Card> : list}</RenewalForm>
  </main>;
}
