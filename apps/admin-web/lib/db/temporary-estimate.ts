import { todayKST } from '../date';
import { getStaffSites } from './site-gig-staff';
import { userClient } from '../supabase';
import { readAllRows } from './read-all-rows';
import { summarizeEstimateRoster, type EstimateAssignment, type EstimateSite } from '../estimate-roster';

export async function getEstimateSites(userId: string): Promise<EstimateSite[]> {
  const sites = await getStaffSites(userId);
  return sites.filter(site => !site.locked).map(({ id, name }) => ({ id, name }));
}

export async function getEstimateRoster(token: string, sites: EstimateSite[], start: string, end: string) {
  const db = userClient(token);
  if (!db) throw new Error('근무표를 불러오지 못했어요.');
  const results = await Promise.all(sites.map(async site => {
    const { data } = await readAllRows(() => db.from('gig_assignments')
      .select('id,facility_id,staff_id,starts_on,ends_on,work_weekdays,source,facility_staff!inner(name,worker_id,status,worker_kind,updated_at)')
      .eq('facility_id', site.id).eq('facility_staff.worker_kind', 'gig').neq('status', 'cancelled')
      .lte('starts_on', end).gte('ends_on', start));
    const rows: EstimateAssignment[] = data.flatMap(row => {
      const staff = Array.isArray(row.facility_staff) ? row.facility_staff[0] : row.facility_staff;
      if (!staff) return [];
      const endedOn = staff.status === 'ended' ? todayKST(new Date(staff.updated_at)) : null;
      return [{ ...row, facility_staff: staff, ends_on: endedOn && endedOn < row.ends_on ? endedOn : row.ends_on }];
    });
    // 실제 배정이 선택 기간 밖에 있어도 등록 때 만들어진 기본 일정이 되살아나면 안 된다.
    const fallback = [...new Set(rows.filter(row => row.source === 'staff_compat' && row.facility_staff.worker_id).map(row => row.staff_id))];
    const explicit = new Set<string>();
    for (let i = 0; i < fallback.length; i += 100) {
      const { data: assigned } = await readAllRows(() => db.from('gig_assignments').select('id,staff_id')
        .eq('facility_id', site.id).in('staff_id', fallback.slice(i, i + 100)).neq('source', 'staff_compat')
        .neq('status', 'cancelled'));
      for (const row of assigned) explicit.add(row.staff_id);
    }
    return { rows, explicit };
  }));
  return summarizeEstimateRoster(sites, results.flatMap(result => result.rows), new Set(results.flatMap(result => [...result.explicit])), start, end);
}
