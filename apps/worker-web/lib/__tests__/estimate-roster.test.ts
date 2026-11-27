import { expect, it } from 'vitest';
import { summarizeEstimateRoster, type EstimateAssignment } from '../../../admin-web/lib/estimate-roster';

const sites = [{id:'a', name:'강남'}, {id:'b', name:'성수'}];
function row(site: string, staff: string, worker: string | null, extra: Partial<EstimateAssignment> = {}): EstimateAssignment {
  return {facility_id:site, staff_id:staff, starts_on:'2026-11-27', ends_on:'2026-12-05', work_weekdays:[5],
    source:'admin', facility_staff:{worker_id:worker, name:staff}, ...extra};
}
const tally = (rows: EstimateAssignment[], explicit = new Set<string>()) =>
  summarizeEstimateRoster(sites, rows, explicit, '2026-11-27', '2026-11-27');

it('counts 6 + 6 with two shared accounts as ten, even with repeated assignments', () => {
  const a = Array.from({length:6}, (_,i) => row('a','a'+i,'w'+i));
  const b = Array.from({length:6}, (_,i) => row('b','b'+i,'w'+(i+4)));
  expect(tally([...a,...b,a[0]])).toMatchObject({people:10,repeated:2,counts:[{count:6},{count:6}]});
});
it('does not merge names and flags a matching name when an account is missing', () => {
  const a=row('a','a',null,{facility_staff:{worker_id:null,name:'김하나'}});
  const b=row('b','b','w',{facility_staff:{worker_id:'w',name:'김하나'}});
  expect(tally([a,a,b])).toMatchObject({people:2,repeated:0,review:[{name:'김하나',sites:['강남','성수']}]});
});
it('skips invite-only and overridden fallback schedules, weekdays and dates outside the requested range', () => {
  expect(tally([row('a','invite',null,{source:'staff_compat'}),row('a','shadow','w',{source:'staff_compat'}),
    row('b','weekend','w2',{work_weekdays:[6,7]}),row('a','later','w3',{starts_on:'2026-12-01'}),
    row('a','linked','w4',{source:'staff_compat'}),row('b','real',null)],new Set(['shadow'])))
    .toMatchObject({people:2,counts:[{count:1},{count:1}]});
});
