import { getAdminContext } from '../admin-auth';
import { adminClient } from '../supabase';
import { getWorkforcePool } from './workforce';

type PreviousTerms = { date: string; start: string; end: string; wage: number };
export type RepeatInvite = {
  id: string;
  name: string;
  facilityId: string;
  role: string;
  previous: PreviousTerms | null;
};

const minute = /^([01]\d|2[0-3]):[0-5]\d(?::00(?:\.0+)?)?$/;

// 이름과 직군은 현재 사업장 이력에서 얻는다. URL로 받은 이름이나 다른 사람의 공고를 쓰지 않는다.
export async function getRepeatInvite(workerId: string): Promise<RepeatInvite | null> {
  const context = await getAdminContext();
  if (!context || !['owner', 'operator', 'super'].includes(context.accessRole) || !workerId) return null;
  const members = await getWorkforcePool(workerId);
  const member = members.find(row => row.workerId === workerId);
  if (!member || member.status !== 'active' || member.credentialBlocked || member.credentialStatus === 'unknown'
    || member.completedShiftCount < 1) return null;
  const invite: RepeatInvite = {
    id: member.workerId, name: member.name, role: member.role, facilityId: context.facilityId, previous: null,
  };
  // 이력이 없거나 시간이 분 단위가 아니면 직접 입력한다. 자유 문구·부서·안내는 가져오지 않는다.
  const sb = adminClient();
  if (!sb) return invite;
  const { data, error } = await sb.from('shift_applications')
    .select('shifts!inner(facility_id,shift_date,required_role,start_time,end_time,hourly_wage,status)')
    .eq('worker_id', workerId).eq('status', 'completed').not('checked_out_at', 'is', null)
    .eq('shifts.facility_id', context.facilityId)
    .order('checked_out_at', { ascending: false }).limit(1).maybeSingle();
  const last = Array.isArray(data?.shifts) ? data.shifts[0] : data?.shifts;
  if (error || !last || last.facility_id !== context.facilityId || last.status === 'cancelled'
    || last.required_role !== member.role || !minute.test(last.start_time) || !minute.test(last.end_time)
    || last.start_time.slice(0, 5) === last.end_time.slice(0, 5)
    || !Number.isSafeInteger(last.hourly_wage) || last.hourly_wage <= 0) return invite;
  invite.previous = {
    date: last.shift_date, start: last.start_time.slice(0, 5), end: last.end_time.slice(0, 5), wage: last.hourly_wage,
  };
  return invite;
}
