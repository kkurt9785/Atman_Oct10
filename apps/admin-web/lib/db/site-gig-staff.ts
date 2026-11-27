import { getFacilityAccessRole, requireAdminSession } from '../admin-auth';
import { getGigBetaStatus } from '../billing-gates';
import { listAccessibleFacilities } from '../facility';
import { isGigworkerFacility } from '../facility-mode';
import { adminClient, userClient } from '../supabase';
import { readAllRows } from './read-all-rows';

type StaffSite = { id: string; name: string; address: string; gig: boolean; locked: boolean };
export type SiteWorkerRoster = StaffSite & {
  workers: { id: string; name: string; linked: boolean }[] | null;
};

export async function getStaffSites(userId: string): Promise<StaffSite[]> {
  const facilities = await listAccessibleFacilities();
  const service = adminClient();
  if (!service) throw new Error('현장을 불러오지 못했어요.');
  const sites = await Promise.all(facilities.map(async (facility): Promise<StaffSite | null> => {
    const id = String(facility.id);
    if (!await getFacilityAccessRole(userId, id)) return null;
    const gig = isGigworkerFacility(facility);
    const locked = gig && !facility.is_demo && (await getGigBetaStatus(service, id)).locked;
    return { id, name: String(facility.name), address: String(facility.address_text ?? ''), gig, locked };
  }));
  return sites.filter((site): site is StaffSite => site !== null)
    .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.address.localeCompare(b.address, 'ko'));
}

export async function getSiteWorkerRosters(): Promise<SiteWorkerRoster[]> {
  const session = await requireAdminSession();
  const sites = await getStaffSites(session.user.id);
  const scoped = userClient(session.accessToken);
  if (!scoped) throw new Error('현장별 근무자를 불러오지 못했어요.');
  return Promise.all(sites.map(async site => {
    if (site.locked) return { ...site, workers: null };
    const { data } = await readAllRows(() => scoped.from('facility_staff')
      .select('id,name,worker_id').eq('facility_id', site.id).eq('worker_kind', 'gig').neq('status', 'ended'));
    const workers = data.map(row => ({ id: row.id, name: String(row.name), linked: Boolean(row.worker_id) }));
    workers.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return { ...site, workers };
  }));
}
