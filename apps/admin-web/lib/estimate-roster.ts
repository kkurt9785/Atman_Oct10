import { weekdaysInPeriod } from './gig-period';

export type EstimateSite = { id: string; name: string };
export type ScheduleStaff = { worker_id: string | null; name: string };
export type EstimateAssignment = {
  facility_id: string; staff_id: string; starts_on: string; ends_on: string; work_weekdays: number[];
  source: string; facility_staff: ScheduleStaff;
};

export function summarizeEstimateRoster(sites: EstimateSite[], rows: EstimateAssignment[], explicitStaff: Set<string>, start: string, end: string) {
  const peopleBySite = new Map(sites.map(site => [site.id, new Set<string>()]));
  const people = new Set<string>();
  const byName = new Map<string, { people: Set<string>; sites: Set<string>; unlinked: boolean }>();
  for (const row of rows) {
    const site = peopleBySite.get(row.facility_id);
    if (!site) continue;
    const worker = row.facility_staff;
    if (row.source === 'staff_compat' && (!worker.worker_id || explicitStaff.has(row.staff_id))) continue;
    const weekdays = weekdaysInPeriod(row.starts_on > start ? row.starts_on : start, row.ends_on < end ? row.ends_on : end);
    if (!weekdays.some(day => row.work_weekdays.includes(day))) continue;
    const identity = worker.worker_id ? `worker:${worker.worker_id}` : `staff:${row.staff_id}`;
    if (site.has(identity)) continue;
    site.add(identity);
    people.add(identity);
    const name = worker.name.trim();
    const group = byName.get(name) ?? { people: new Set<string>(), sites: new Set<string>(), unlinked: false };
    group.people.add(identity);
    group.sites.add(row.facility_id);
    group.unlinked ||= !worker.worker_id;
    byName.set(name, group);
  }
  const counts = sites.map(site => ({ ...site, count: peopleBySite.get(site.id)!.size }));
  const review = Array.from(byName).filter(([, group]) => group.unlinked && group.people.size > 1)
    .map(([name, group]) => ({ name, sites: sites.filter(site => group.sites.has(site.id)).map(site => site.name) }));
  return { people: people.size, counts, repeated: counts.reduce((sum, site) => sum + site.count, 0) - people.size, review };
}

export type EstimateRoster = ReturnType<typeof summarizeEstimateRoster>;
