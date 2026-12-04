import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSiteWorkerRosters } from '../../../admin-web/lib/db/site-gig-staff';

const state = vi.hoisted(() => ({
  forbidden: new Set<string>(), locked: new Set<string>(), queried: [] as string[],
  fail: false,
}));
const sites = [
  {id:'a', name:'강남', facility_type:'gigworker'}, {id:'b', name:'마포', registration_source:'gigworker_trial'},
  {id:'empty', name:'신촌', facility_type:'gigworker'}, {id:'clinic', name:'병원', facility_type:'clinic'},
];
const staff = [
  {id:'1', name:'김민수', facility_id:'a', worker_kind:'gig', worker_id:'shared', status:'active'},
  {id:'2', name:'김민수', facility_id:'b', worker_kind:'gig', worker_id:'shared', status:'active'},
  {id:'3', name:'이하나', facility_id:'b', worker_kind:'gig', worker_id:null, status:'active'},
  {id:'4', name:'종료', facility_id:'a', worker_kind:'gig', worker_id:null, status:'ended'},
  {id:'5', name:'상근', facility_id:'clinic', worker_kind:'staff', worker_id:null, status:'active'},
];

vi.mock('../../../admin-web/lib/facility', () => ({listAccessibleFacilities: async () => sites}));
vi.mock('../../../admin-web/lib/admin-auth', () => ({
  requireAdminSession: async () => ({user:{id:'manager'}, accessToken:'manager-session'}),
  getFacilityAccessRole: async (_user: string, site: string) => state.forbidden.has(site) ? null : 'owner',
}));
vi.mock('../../../admin-web/lib/billing-gates', () => ({
  getGigBetaStatus: async (_sb: unknown, site: string) => ({locked:state.locked.has(site)}),
}));
vi.mock('../../../admin-web/lib/supabase', () => ({
  adminClient: () => ({}),
  userClient: (token: string) => ({
    from: (table: string) => {
      expect(token).toBe('manager-session');
      expect(table).toBe('facility_staff');
      let rows = staff.slice();
      const query = {
        select(columns: string) { expect(columns).toBe('id,name,worker_id'); return query; },
        eq(key: keyof typeof staff[number], value: string) {
          if (key === 'facility_id') state.queried.push(value);
          rows = rows.filter(row => row[key] === value); return query;
        },
        neq(key: keyof typeof staff[number], value: string) {
          rows = rows.filter(row => row[key] !== value); return query;
        },
        order() { return query; }, limit() { return query; },
        gt(_column: string, cursor: string) { rows = rows.filter(row => row.id > cursor); return query; },
        then(resolve: (result: unknown) => void) { resolve({data:rows, error:state.fail ? Error('offline') : null}); },
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  state.forbidden.clear(); state.locked.clear(); state.queried = []; state.fail = false;
});

describe('관리자의 현장별 단기 근무자', () => {
  it('같은 계정도 현장별로 표시하고 빈 현장 및 미연결 근무자를 구분한다', async () => {
    const result = await getSiteWorkerRosters();
    expect(result.map(site => [site.id, site.workers])).toEqual([
      ['a', [{id:'1', name:'김민수', linked:true}]],
      ['b', [{id:'2', name:'김민수', linked:true}, {id:'3', name:'이하나', linked:false}]],
      ['clinic', []], ['empty', []],
    ]);
  });
  it('접근할 수 없거나 베타가 종료된 현장의 근무자 행은 읽지 않는다', async () => {
    state.forbidden.add('b'); state.locked.add('a');
    const result = await getSiteWorkerRosters();
    expect(result.map(site => [site.id, site.workers])).toEqual([['a', null], ['clinic', []], ['empty', []]]);
    expect(state.queried).not.toContain('a');
    expect(state.queried).not.toContain('b');
  });
  it('조회 실패를 0명으로 표시하지 않는다', async () => {
    state.fail = true;
    await expect(getSiteWorkerRosters()).rejects.toThrow();
  });
});
