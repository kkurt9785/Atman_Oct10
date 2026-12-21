import type { SupabaseClient } from '@supabase/supabase-js';
import { isValidDate, type ContractPeriod } from '../fixed-term-contract';

// 같은 사업장·같은 사람의 지난 기간제·임시 계약(끝난 행 포함)을 모은다 — 기간제법 제4조 '계속근로한 총기간'은
// 반복 갱신을 합쳐 센다(2판: 화면·갱신이 지금 행만 보고 2년을 넘기던 것).
// 같은 사람 = 같은 근무자 계정(worker_id) 또는 같은 전화번호(숫자만, 9자리 이상).
// facility_staff 는 (facility_id, worker_id) 가 유일하므로, 실제로 이어 붙는 것은 연결 전에 전화번호로 등록했다가
// 끝난 행이다. 전화번호도 계정도 없는 행은 이어 붙일 근거가 없어 지금 행만으로 센다(화면에 그대로 둔다).
export type ContractPerson = {
  id: string;
  workerId?: string | null;
  phone?: string | null;
};

export type HistoryRow = {
  id: string; worker_id: string | null; phone: string | null;
  engagement_type: string; contract_start: string | null; contract_end: string | null;
};

export const phoneKey = (phone: string | null | undefined) => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 9 ? digits : null;
};

/** 순수 함수: 사람마다 지난 계약 기간(자기 행 제외) */
export function groupContractHistory(people: ContractPerson[], rows: HistoryRow[]): Map<string, ContractPeriod[]> {
  const out = new Map<string, ContractPeriod[]>();
  for (const person of people) {
    const phone = phoneKey(person.phone);
    const periods: ContractPeriod[] = [];
    for (const row of rows) {
      if (row.id === person.id) continue;
      if (!['fixed_term', 'temporary'].includes(row.engagement_type)) continue;
      if (!isValidDate(row.contract_start) || !isValidDate(row.contract_end)) continue;
      const sameWorker = Boolean(person.workerId) && row.worker_id === person.workerId;
      const samePhone = phone !== null && phoneKey(row.phone) === phone;
      if (sameWorker || samePhone) periods.push({ start: row.contract_start, end: row.contract_end });
    }
    out.set(person.id, periods);
  }
  return out;
}

/** 같은 사업장의 기간제·임시 계약 행 전체(끝난 행·미래 계약 포함). 갱신 액션은 이 목록을 고쳐 가며 다음 사람을 계산한다 */
export async function loadContractHistoryRows(sb: SupabaseClient, facilityId: string): Promise<HistoryRow[]> {
  const { data, error } = await sb.from('facility_staff')
    .select('id,worker_id,phone,engagement_type,contract_start,contract_end')
    .eq('facility_id', facilityId)
    .in('engagement_type', ['fixed_term', 'temporary']);
  if (error) throw new Error('지난 계약 기록을 불러오지 못했어요.');
  return ((data ?? []) as HistoryRow[]).map(row => ({ ...row }));
}

export async function loadContractHistories(sb: SupabaseClient, facilityId: string, people: ContractPerson[]) {
  if (!people.length) return new Map<string, ContractPeriod[]>();
  return groupContractHistory(people, await loadContractHistoryRows(sb, facilityId));
}
