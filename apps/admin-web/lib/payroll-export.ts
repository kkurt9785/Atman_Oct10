import type { StaffWagePaymentRow } from './db/payroll';
import { hours, won } from './format';
import { kstDate } from './attendance-export';

// 화면과 CSV 모두 RPC가 준 실제 구간·금액을 표시한다. 구간별 원 단위 반올림도 DB 몫이다.
export function segmentText(s:StaffWagePaymentRow['segments'][number]){
  const unit={hourly:'시급',daily:'일급',monthly:'월급'}[s.pay_basis];
  const period=s.first_work_date?`${s.first_work_date}${s.last_work_date!==s.first_work_date?'~'+s.last_work_date:''} · `:'';
  if(s.amount===null)return `${period}${unit} ${won(s.pay_rate)} · ${hours(s.minutes)} · ${s.days}일`;
  const quantity=s.pay_basis==='hourly'?` × ${hours(s.minutes)}`:s.pay_basis==='daily'?` × ${s.days}일`:'';
  const result=s.pay_basis==='monthly'?'':` = ${won(s.amount)}`;
  return `${period}${unit} ${won(s.pay_rate)}${quantity}${result}`;
}

export function staffExportAmounts(row: Pick<StaffWagePaymentRow, 'saved' | 'status' | 'needsProration' | 'grossAmount' | 'netAmount'>) {
  const confirmed = row.saved && ['approved', 'exported', 'paid'].includes(row.status);
  return {
    gross: !confirmed&&row.needsProration?'':row.grossAmount ?? '',
    net: confirmed ? row.netAmount ?? '' : '',
    basis: confirmed ? '확정' : row.status === 'config_required' ? '급여 기준 설정 필요'
      : row.needsProration ? '최종 세전액 입력 필요' : '검토 전 · 예상액(지급액 아님)',
  };
}

// 급여 CSV(검토·세무 전달용). 내부 ID 열은 빼고 상태는 화면과 같은 한글로, 직원 행에는 한 달 근태 요약을 붙인다(2026-11-10 치과원장 QA)
export const PAYROLL_EXPORT_HEADER = ['구분', '급여 기간·근무일', '대상자', '근무시간', '출근일수', '지각(회)', '조퇴(회)', '결근(일)', '휴가 사용(일)', '급여 미반영 기록(건)', '세전 예상액', '지급 예정액', '공제 확인', '지급 상태', '지급 예정일', '은행', '계좌 끝 4자리', '지급 완료일', '금액 검토 기준', '적용 구간·계산식', '확인 사항'];

export const PAYROLL_STATUS_LABEL: Record<string, string> = { collecting: '집계 중', draft: '검토 전', approved: '지급 승인', exported: '이체 준비', paid: '지급 완료', worker_confirmed: '입금 확인', disputed: '확인 요청', cancelled: '취소', config_required: '급여 기준 설정 필요' };
export const DEDUCTION_STATUS_LABEL: Record<string, string> = { unconfirmed: '미확정 · 사업장 확인 필요', confirmed: '사업장 확인', hospital_confirmed: '사업장 확인', not_applicable: '해당 없음' };

export type StaffExportStats = { attendDays: number; lateCount: number; earlyLeaveCount: number; absentDays: number };

type StaffSchedule = { work_weekdays: number[]; updated_at: string };

type ApprovedLeave = {
  start_date: string; end_date: string; created_at: string; requested_minutes: number;
  facility_staff: StaffSchedule | StaffSchedule[] | null;
};

// 신청 당시 DB의 종일 휴가 단위는 근무요일마다 480분이다. 부분 휴가와 시간차는 하루 안에서만 신청한다.
export function approvedLeaveMinutesInMonth(leave: ApprovedLeave, monthStart: string, monthEnd: string): number | null {
  const start = leave.start_date > monthStart ? leave.start_date : monthStart;
  const end = leave.end_date < monthEnd ? leave.end_date : monthEnd;
  if (start > end) return 0;
  if (start === leave.start_date && end === leave.end_date) return leave.requested_minutes;

  const dayMs = 86_400_000;
  const first = Date.parse(leave.start_date);
  const last = Date.parse(leave.end_date);
  const from = Date.parse(start);
  const through = Date.parse(end);
  // 옛 종일 휴가가 달력 날짜 전부를 차감했거나 매일 근무한 경우, 요일 이력이 없어도 배분할 수 있다.
  if (leave.requested_minutes === ((last - first) / dayMs + 1) * 480) {
    return ((through - from) / dayMs + 1) * 480;
  }

  const schedule = Array.isArray(leave.facility_staff) ? leave.facility_staff[0] : leave.facility_staff;
  // 승인 총분만 저장된 기록에는 수정 전 근무요일이 없다. 같은 합계라도 월별 배분이 다를 수 있다.
  if (!schedule || !(Date.parse(schedule.updated_at) <= Date.parse(leave.created_at))) return null;
  let total = 0;
  let inMonth = 0;
  for (let day = first; day <= last; day += dayMs) {
    if (!schedule.work_weekdays.includes(new Date(day).getUTCDay() || 7)) continue;
    total += 480;
    if (day >= from && day <= through) inMonth += 480;
  }
  return total === leave.requested_minutes ? inMonth : null;
}

// 휴가 사용일: 승인된 휴가 시간을 8시간 = 1일로 바꿔 소수 첫째 자리까지
export function leaveDaysText(minutes: number): number {
  return Math.round((Math.max(0, minutes) / 480) * 10) / 10;
}

export function staffExportRow(
  row: Pick<StaffWagePaymentRow, 'saved' | 'status' | 'needsProration' | 'grossAmount' | 'netAmount' | 'periodMonth' | 'workerName' | 'workedMinutes' | 'excludedRecords' | 'bankName' | 'accountLast4'>
    & Partial<Pick<StaffWagePaymentRow,'segments'|'warnings'|'stored'|'afterFreezeDiff'|'workedDays'>>,
  stats: StaffExportStats | undefined,
  leaveMinutes: number | null = 0,
): Array<string | number> {
  const amounts = staffExportAmounts(row);
  return [
    '사업장 등록 직원', row.periodMonth.slice(0, 7), row.workerName,
    `${Math.floor(row.workedMinutes / 60)}시간 ${row.workedMinutes % 60}분`,
    row.workedDays ?? stats?.attendDays ?? 0, stats?.lateCount ?? 0, stats?.earlyLeaveCount ?? 0, stats?.absentDays ?? 0, leaveMinutes === null ? '월별 사용일 확인 필요' : leaveDaysText(leaveMinutes), row.excludedRecords,
    amounts.gross, amounts.net, DEDUCTION_STATUS_LABEL[row.stored?.deduction_status??'']??'사업장 확인 필요',
    PAYROLL_STATUS_LABEL[row.status] ?? row.status, '', row.bankName ?? '', row.accountLast4 ?? '', kstDate(row.stored?.paid_at),
    row.stored?.legacy?'기존 확정 기록':amounts.basis, row.segments?.map(segmentText).join(' / ')??'',
    [...(row.warnings??[]), row.stored?.deduction_amount?`결근 공제 ${won(row.stored.deduction_amount)}`:'', row.stored?.manual_reason&&`${row.stored?.deduction_amount?'공제':'최종액'} 사유 · ${row.stored.manual_reason}`,
      row.afterFreezeDiff!=null&&`별도 정정 대상 · 차액 ${row.afterFreezeDiff>0?'+':''}${won(row.afterFreezeDiff)}`].filter(Boolean).join(' / '),
  ];
}

export function shiftExportRow(row: {
  shiftDate?: string | null; startTime?: string | null; endTime?: string | null; workerName?: string | null;
  grossAmount: number; netAmount: number; deductionStatus: string; status: string; dueDate?: string | null;
  bankName?: string | null; accountLast4?: string | null; paidDate: string;
}): Array<string | number> {
  return [
    '공고 지원 인력', row.shiftDate ?? '', row.workerName ?? '근무자',
    `${row.startTime?.slice(0, 5) ?? ''}~${row.endTime?.slice(0, 5) ?? ''}`,
    '', '', '', '', '', '',
    row.grossAmount, row.netAmount, DEDUCTION_STATUS_LABEL[row.deductionStatus] ?? row.deductionStatus, PAYROLL_STATUS_LABEL[row.status] ?? row.status,
    row.dueDate ?? '', row.bankName ?? '', row.accountLast4 ?? '', row.paidDate, '저장된 지급 요청 · 지급상태 확인', '', '',
  ];
}
