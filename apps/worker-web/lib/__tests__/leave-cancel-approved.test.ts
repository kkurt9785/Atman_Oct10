// 승인한 휴가 취소(결정 카드 4 · 권장안 A+, 2026-12-23) 시험.
// 실제 DB 동작(잠금·잔여 복원·음수 금지·이중 취소)은 supabase/tests/staff_leave_cancel_approved_transaction.sql 이 로컬 DB 사본에서 본다.
// 여기서는 화면·서버 액션의 입력 규칙, 액션 → RPC 연결, 근무자 화면 규칙, 마이그레이션 글자 계약을 본다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ rpc: vi.fn(), authorize: vi.fn(), revalidate: vi.fn(), nudge: vi.fn(), today: '2026-12-23' }));
vi.mock('../../../admin-web/lib/admin-auth', () => ({ requireAdminContext: state.authorize, getAdminContext: async () => null }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => null, userClient: () => ({ rpc: state.rpc }) }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ assertNotDemoFacility: vi.fn() }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ requireStaffCapacity: vi.fn() }));
vi.mock('../../../admin-web/lib/notify-nudge', () => ({ nudgeNotificationDispatch: state.nudge }));
vi.mock('../../../admin-web/lib/date', async (load) => ({ ...(await load<Record<string, unknown>>()), todayKST: () => state.today }));
vi.mock('next/cache', () => ({ revalidatePath: state.revalidate }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: state.revalidate }));

import {
  BUSINESS_CANCEL_WARNING, LEAVE_CANCEL_REASONS, leaveCancelInputError, leaveCancelReasonAllowed, leaveCancelReasonLabel, leaveCancelResultMessage,
} from '../../../admin-web/lib/leave-cancel';
import { cancelApprovedLeaveAction, declineLeaveCancelRequestAction, runWorkforceAction } from '../../../admin-web/lib/actions/clinic-workforce';
import { canRequestLeaveCancel, leaveCancelNote, leaveCancelWindowStart, leaveStatusText, mergeLeaveLists, LEAVE_CANCEL_REASON_LABEL } from '../leave-cancel-request';

const repo = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8');
const migration = repo('supabase/migrations/20261223130000_staff_leave_cancel_approved.sql');
const rollback = repo('supabase/rollback/20261223130000_승인휴가취소_되돌림.sql');
const fn = (name: string) => {
  const start = migration.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return migration.slice(start, migration.indexOf('\n$$;', start));
};
const form = (values: Record<string, string>) => { const data = new FormData(); for (const [k, v] of Object.entries(values)) data.set(k, v); return data; };

beforeEach(() => {
  state.rpc.mockReset(); state.authorize.mockReset(); state.revalidate.mockReset(); state.nudge.mockReset();
  state.authorize.mockResolvedValue({ facilityId: 'facility', accessToken: 'token', user: { id: 'admin' }, accessRole: 'owner' });
  state.rpc.mockResolvedValue({ data: { status: 'cancelled', restored_minutes: 480 }, error: null });
  state.today = '2026-12-23';
});

describe('사유 3종 — 고를 수 있는 조건', () => {
  it('사유는 근무자 요청·동의 / 그날 실제로 근무함 / 사업장 사정 셋뿐이다', () => {
    expect(LEAVE_CANCEL_REASONS.map((r) => r.code)).toEqual(['worker_request', 'worked', 'business']);
    expect(leaveCancelReasonLabel('business')).toBe('사업장 사정(시기 변경)');
    expect(leaveCancelReasonLabel('other')).toBeNull();
    // 근무자 화면 이름표와 같다
    for (const reason of LEAVE_CANCEL_REASONS) expect(LEAVE_CANCEL_REASON_LABEL[reason.code]).toBe(reason.label);
  });
  it('① 은 언제나, ② 는 시작한 휴가(오늘 포함)만, ③ 은 시작 전 휴가만', () => {
    const today = '2026-12-23';
    expect(leaveCancelReasonAllowed('worker_request', '2026-12-28', today)).toBe(true);
    expect(leaveCancelReasonAllowed('worker_request', '2026-12-01', today)).toBe(true);
    expect(leaveCancelReasonAllowed('worked', '2026-12-22', today)).toBe(true);
    expect(leaveCancelReasonAllowed('worked', '2026-12-23', today)).toBe(true);
    expect(leaveCancelReasonAllowed('worked', '2026-12-24', today)).toBe(false);
    expect(leaveCancelReasonAllowed('business', '2026-12-24', today)).toBe(true);
    expect(leaveCancelReasonAllowed('business', '2026-12-23', today)).toBe(false);
    expect(leaveCancelReasonAllowed('business', '2026-12-22', today)).toBe(false);
  });
  it('③ 은 사유 글 5자 이상, 경고 문구는 짧고 항 번호가 없다', () => {
    const base = { reasonCode: 'business', startDate: '2026-12-28', today: '2026-12-23' };
    expect(leaveCancelInputError({ ...base, reason: '' })).toContain('5자 이상');
    expect(leaveCancelInputError({ ...base, reason: ' 인원부족 ' })).toContain('5자 이상');
    expect(leaveCancelInputError({ ...base, reason: '같은 날 2명 결근' })).toBeNull();
    expect(BUSINESS_CANCEL_WARNING).toContain("'사업 운영에 막대한 지장'이 있을 때만");
    expect(BUSINESS_CANCEL_WARNING).not.toMatch(/제\s*\d+\s*조|[①-⑳]/);
    expect(BUSINESS_CANCEL_WARNING.length).toBeLessThan(80);
  });
  it('모르는 사유·너무 긴 글은 거절', () => {
    expect(leaveCancelInputError({ reasonCode: 'other', reason: '', startDate: '2026-12-28', today: '2026-12-23' })).toBe('취소 사유를 골라 주세요.');
    expect(leaveCancelInputError({ reasonCode: 'worker_request', reason: 'x'.repeat(301), startDate: '2026-12-28', today: '2026-12-23' })).toContain('300자');
  });
});

describe('관리자 취소 액션 → cancel_approved_staff_leave', () => {
  it('권한은 소유자·운영자·최고 관리자, 사유·글을 그대로 넘긴다', async () => {
    await cancelApprovedLeaveAction(form({ request_id: 'L1', reason_code: 'business', cancel_reason: ' 같은 날 2명 결근 ', start_date: '2026-12-28' }));
    expect(state.authorize).toHaveBeenCalledWith(['owner', 'operator', 'super']);
    expect(state.rpc).toHaveBeenCalledWith('cancel_approved_staff_leave', { p_request_id: 'L1', p_reason_code: 'business', p_reason: '같은 날 2명 결근' });
    expect(state.nudge).toHaveBeenCalled();
    expect(state.revalidate).toHaveBeenCalledWith('/leave');
    expect(state.revalidate).toHaveBeenCalledWith('/payroll');
  });
  it('① 는 사유 글 없이도 되고 빈 글은 null 로 보낸다', async () => {
    await cancelApprovedLeaveAction(form({ request_id: 'L1', reason_code: 'worker_request', cancel_reason: '', start_date: '2026-12-01' }));
    expect(state.rpc).toHaveBeenCalledWith('cancel_approved_staff_leave', { p_request_id: 'L1', p_reason_code: 'worker_request', p_reason: null });
  });
  it('② 를 앞으로 휴가에, ③ 을 지난 휴가에 고르면 DB 를 부르지 않고 거절', async () => {
    await expect(cancelApprovedLeaveAction(form({ request_id: 'L1', reason_code: 'worked', start_date: '2026-12-28' }))).rejects.toThrow('이미 시작한 휴가');
    await expect(cancelApprovedLeaveAction(form({ request_id: 'L1', reason_code: 'business', cancel_reason: '같은 날 2명 결근', start_date: '2026-12-22' }))).rejects.toThrow('시작 전 휴가');
    await expect(cancelApprovedLeaveAction(form({ request_id: 'L1', reason_code: 'business', cancel_reason: '', start_date: '2026-12-28' }))).rejects.toThrow('5자 이상');
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('마감 달·급여 승인 달 거절(P0001)은 DB 문장을 그대로 보여 준다', async () => {
    state.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: '11월 근태가 마감돼 이 휴가는 취소할 수 없어요. 근태 내역에서 그 달 마감을 먼저 풀어 주세요.' } });
    const closed = await runWorkforceAction('cancel_leave', form({ request_id: 'L1', reason_code: 'worker_request', start_date: '2026-11-10' }));
    expect(closed).toEqual({ ok: false, error: '11월 근태가 마감돼 이 휴가는 취소할 수 없어요. 근태 내역에서 그 달 마감을 먼저 풀어 주세요.' });
    state.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: '10월 급여가 이미 승인돼 이 휴가는 취소할 수 없어요. 차이는 다음 달 급여에서 따로 맞춰 주세요.' } });
    const paid = await runWorkforceAction('cancel_leave', form({ request_id: 'L1', reason_code: 'worked', start_date: '2026-10-13' }));
    expect(paid.error).toContain('급여가 이미 승인돼');
    expect(state.revalidate).not.toHaveBeenCalled();
  });
  it('모르는 DB 오류는 뭉뚱그리고, 함수가 아직 없으면(PGRST202) 안내만', async () => {
    state.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'permission denied' } });
    expect((await runWorkforceAction('cancel_leave', form({ request_id: 'L1', reason_code: 'worker_request', start_date: '2026-12-28' }))).error)
      .toBe('휴가를 취소하지 못했어요. 잠시 후 다시 시도해 주세요.');
    state.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    expect((await runWorkforceAction('cancel_leave', form({ request_id: 'L1', reason_code: 'worker_request', start_date: '2026-12-28' }))).error)
      .toContain('아직 쓸 수 없어요');
  });
  it('권한이 없으면(관리자 문맥 거절) DB 를 부르지 않는다', async () => {
    state.authorize.mockRejectedValueOnce(new Error('권한이 없어요.'));
    expect(await runWorkforceAction('cancel_leave', form({ request_id: 'L1', reason_code: 'worker_request', start_date: '2026-12-28' }))).toEqual({ ok: false, error: '권한이 없어요.' });
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('취소 요청 반려 → decline_staff_leave_cancel_request', async () => {
    state.rpc.mockResolvedValueOnce({ data: true, error: null });
    await declineLeaveCancelRequestAction(form({ request_id: 'L2', requested_at: '2026-12-23T01:02:03.456789+00:00', decline_note: '그날 대체 인력이 없어요' }));
    expect(state.authorize).toHaveBeenCalledWith(['owner', 'operator', 'super']);
    expect(state.rpc).toHaveBeenCalledWith('decline_staff_leave_cancel_request',
      { p_request_id: 'L2', p_requested_at: '2026-12-23T01:02:03.456789+00:00', p_note: '그날 대체 인력이 없어요' });
  });
  it('반려는 화면이 본 요청 시각 없이는 보내지 않는다(낡은 화면 보호)', async () => {
    await expect(declineLeaveCancelRequestAction(form({ request_id: 'L2' }))).rejects.toThrow('새로고침');
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe('취소 성공 문구 — 실제로 돌려준 분에 맞춘다', () => {
  it('연차 4종: 다 돌려줌 / 일부만(clamped) / 하나도 못 돌려줌', () => {
    expect(leaveCancelResultMessage({ leave_type: 'annual', requested_minutes: 480, restored_minutes: 480, deducts_balance: true, clamped: false }))
      .toBe('휴가를 취소했어요. 잔여 8시간 돌려놨어요.');
    expect(leaveCancelResultMessage({ leave_type: 'hourly', requested_minutes: 90, restored_minutes: 90, deducts_balance: true, clamped: false }))
      .toBe('휴가를 취소했어요. 잔여 1.5시간 돌려놨어요.');
    const clamped = leaveCancelResultMessage({ leave_type: 'annual', requested_minutes: 1440, restored_minutes: 300, deducts_balance: true, clamped: true });
    expect(clamped).toContain('5시간만 돌려놨어요');
    expect(clamped).toContain('휴가 24시간 중');
    expect(leaveCancelResultMessage({ leave_type: 'annual', requested_minutes: 480, restored_minutes: 0, deducts_balance: true, clamped: true }))
      .toContain('잔여는 그대로');
  });
  it('병가·기타: 취소만', () => {
    expect(leaveCancelResultMessage({ leave_type: 'sick', requested_minutes: 960, restored_minutes: 0, deducts_balance: false, clamped: false }))
      .toBe('휴가를 취소했어요. 병가·기타 휴가라 잔여는 그대로예요.');
    expect(leaveCancelResultMessage({ leave_type: 'other', restored_minutes: 0 })).toContain('병가·기타');
  });
  it('취소 양식은 고정 문구 대신 결과로 문구를 만든다', () => {
    const formSource = repo('apps/admin-web/app/leave/LeaveCancelForm.tsx');
    expect(formSource).toContain('onSuccess={(data)=>notify(leaveCancelResultMessage(data))}');
    expect(formSource).not.toContain('연차는 잔여에 돌려놨어요');
  });
});

describe('근무자 요청 흐름 — 화면 규칙', () => {
  it('승인된 휴가만 취소 요청 버튼, 요청 중이면 다시 못 보낸다, 반려 뒤엔 다시 보낼 수 있다', () => {
    expect(canRequestLeaveCancel({ status: 'approved' })).toBe(true);
    expect(canRequestLeaveCancel({ status: 'approved', cancel_request_status: 'pending' })).toBe(false);
    expect(canRequestLeaveCancel({ status: 'approved', cancel_request_status: 'declined' })).toBe(true);
    expect(canRequestLeaveCancel({ status: 'pending' })).toBe(false);
    expect(canRequestLeaveCancel({ status: 'cancelled' })).toBe(false);
    expect(canRequestLeaveCancel({ status: 'rejected' })).toBe(false);
  });
  it('상태 글자와 설명 줄', () => {
    expect(leaveStatusText({ status: 'approved' }).label).toBe('승인');
    expect(leaveStatusText({ status: 'approved', cancel_request_status: 'pending' }).label).toBe('취소 요청 중');
    expect(leaveStatusText({ status: 'cancelled' }).label).toBe('취소됨');
    expect(leaveStatusText({ status: 'pending' }).label).toBe('대기');
    expect(leaveCancelNote({ status: 'cancelled', cancel_reason_code: 'business', cancel_reason: '같은 날 2명 결근' }))
      .toBe('관리자가 취소했어요 · 사업장 사정(시기 변경) — 같은 날 2명 결근');
    expect(leaveCancelNote({ status: 'approved', cancel_request_status: 'declined' })).toContain('휴가는 그대로');
    expect(leaveCancelNote({ status: 'cancelled' })).toBeNull(); // 대기 중에 본인이 취소한 옛 행
  });
  it('근무자 화면은 새 요청 함수를 부르고, 대기 신청 취소는 기존 함수 그대로', () => {
    const page = repo('apps/worker-web/app/workplace/page.tsx');
    expect(page).toContain("supabase.rpc('request_staff_leave_cancel',{p_request_id:id,p_note:note||null})");
    expect(page).toContain("supabase.rpc('cancel_staff_leave_request',{p_request_id:id})");
    expect(page).not.toContain('cancel_approved_staff_leave');
  });
  it('승인 휴가 목록: 최근 신청 + 취소 요청 범위(앞으로·끝난 지 30일 안)를 중복 없이', () => {
    expect(leaveCancelWindowStart('2026-12-23')).toBe('2026-11-23');
    expect(leaveCancelWindowStart('2026-03-01')).toBe('2026-01-30');
    const recent = [{ id: 'a', start_date: '2026-12-20' }, { id: 'b', start_date: '2026-12-01' }];
    const approved = [{ id: 'c', start_date: '2027-01-05' }, { id: 'b', start_date: '2026-12-01' }, { id: 'd', start_date: '2026-12-28' }];
    expect(mergeLeaveLists(recent, approved).map((r) => r.id)).toEqual(['a', 'b', 'd', 'c']);
    const page = repo('apps/worker-web/app/workplace/page.tsx');
    expect(page).toContain(".eq('status','approved').gte('end_date',leaveCancelWindowStart(todayKst))");
    expect(page).toContain('{leaveRows.map(l=>');
  });
  it('관리자 화면: 취소 요청은 30건 목록과 따로 불러 위에 늘 보이고, 반려는 요청 시각을 함께 보낸다', () => {
    const page = repo('apps/admin-web/app/leave/page.tsx');
    expect(page).toContain('getLeaveCancelRequests()');
    expect(page).toContain('취소 요청 <span className="text-warning">{cancelRequests.length}건</span>');
    expect(page).toContain('<LeaveDeclineButton requestId={r.id} requestedAt={r.cancel_requested_at}/>');
    expect(page).toContain(":r.status==='approved'&&<LeaveCancelForm");
    const db = repo('apps/admin-web/lib/db/clinic-workforce.ts');
    const list = db.slice(db.indexOf('export async function getLeaveCancelRequests'), db.indexOf('export async function getWeekLeaves'));
    expect(list).toContain(".eq('status', 'approved').eq('cancel_request_status', 'pending')");
    expect(list).not.toContain('.limit(30)');
    // 홈 '승인 대기' 숫자에도 취소 요청을 센다
    const count = db.slice(db.indexOf('export async function getPendingLeaveCount'), db.indexOf('export async function getLeaveCancelRequests'));
    expect(count).toContain(".eq('cancel_request_status', 'pending')");
    expect(count).toContain('(count ?? 0) + (cancelCount ?? 0)');
    const button = repo('apps/admin-web/app/leave/LeaveCancelForm.tsx');
    expect(button).toContain('values={{request_id:requestId,requested_at:requestedAt}}');
    const formSource = repo('apps/admin-web/app/leave/LeaveCancelForm.tsx');
    expect(formSource).toContain("code==='business'&&<p role=\"alert\"");
    expect(formSource).toContain("required={code==='business'}");
  });
});

describe('DB 계약(마이그레이션 글자)', () => {
  it('기존 함수는 다시 정의하지 않는다', () => {
    for (const old of ['cancel_staff_leave_request', 'decide_staff_leave_request', 'create_approved_staff_leave', 'calculate_staff_leave_minutes']) {
      expect(migration).not.toMatch(new RegExp(`FUNCTION public\\.${old}\\(`));
    }
  });
  it('관리자 취소: 권한 owner·operator·super, 월 잠금 → 급여 행 → 휴가 행 FOR UPDATE → approved 확인 → 잔여', () => {
    const body = fn('public.cancel_approved_staff_leave');
    expect(body).toContain("can_manage_facility(v_row.facility_id, ARRAY['owner','operator','super'])");
    const order = ["pg_advisory_xact_lock(hashtextextended('attendance-period:'", 'FROM public.staff_wage_payments p', 'WHERE id = p_request_id FOR UPDATE',
      "IF v_row.status IS DISTINCT FROM 'approved'", 'staff_leave_cancel_lock_error', 'FROM public.staff_leave_balances'].map((s) => body.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it('잔여 복원: 기록된 차감 분(requested_minutes)만, 0 아래 금지, 연차 4종만', () => {
    const body = fn('public.cancel_approved_staff_leave');
    expect(body).toContain('least(v_row.requested_minutes, greatest(v_balance.used_minutes, 0))');
    expect(body).toContain('greatest(used_minutes - v_restored, 0)');
    expect(body).toContain("v_row.leave_type IN ('annual','half_day','quarter_day','hourly')");
    expect(body).not.toContain('calculate_staff_leave_minutes');
    // 분은 소수일 수 있다(연차수당 패치 numeric(10,2)) — integer 로 받으면 97.5 → 98 로 반올림돼 잔여가 어긋난다
    expect(body).toContain('v_restored numeric := 0;');
    expect(body).not.toMatch(/v_restored\s+integer/);
  });
  it('사유 규칙: ② 는 시작한 휴가, ③ 은 시작 전 + 글 5자', () => {
    const body = fn('public.cancel_approved_staff_leave');
    expect(body).toContain("p_reason_code = 'worked' AND v_row.start_date > v_today");
    expect(body).toContain("p_reason_code = 'business' AND v_row.start_date <= v_today");
    expect(body).toContain("char_length(v_reason) < 5");
    expect(migration).toContain("CHECK (cancel_reason_code IS DISTINCT FROM 'business' OR char_length(regexp_replace(");
  });
  it('공통 잠금: 그달 급여 approved·exported·paid 또는 근태 closed 면 거절', () => {
    const body = fn('private.staff_leave_cancel_lock_error');
    expect(body).toContain("p.status IN ('approved','exported','paid')");
    expect(body).toContain("c.status = 'closed'");
  });
  it('감사 로그·근무자 알림', () => {
    expect(fn('public.cancel_approved_staff_leave')).toContain("'staff_leave.cancel_approved'");
    expect(fn('public.cancel_approved_staff_leave')).toContain("PERFORM private.notify_staff_leave_worker(v_row, 'leave.decided:'");
    expect(fn('public.request_staff_leave_cancel')).toContain("'staff_leave.cancel_requested'");
    expect(fn('public.decline_staff_leave_cancel_request')).toContain("'staff_leave.cancel_request_declined'");
  });
  it('근무자 요청: 본인 휴가만, 승인된 것만, 마감 달은 요청부터 거절, updated_at 은 안 바꾼다', () => {
    const body = fn('public.request_staff_leave_cancel');
    expect(body).toContain('s.worker_id = v_worker');
    expect(body).toContain("v_row.status <> 'approved'");
    expect(body).toContain('staff_leave_cancel_lock_error(v_row.facility_id, v_row.staff_id, v_row.start_date, v_row.end_date, true)');
    const update = body.slice(body.indexOf('UPDATE public.staff_leave_requests'), body.indexOf('WHERE id = v_row.id;'));
    expect(update).not.toContain('updated_at');
    expect(fn('public.decline_staff_leave_cancel_request')).not.toMatch(/SET[^;]*updated_at/);
  });
  it('반려는 화면이 본 요청 시각과 대조, ③ 사유 글은 앞뒤 공백류를 모두 빼고 본다', () => {
    expect(fn('public.decline_staff_leave_cancel_request')).toContain('v_row.cancel_requested_at IS DISTINCT FROM p_requested_at');
    expect(fn('public.cancel_approved_staff_leave')).toContain("regexp_replace(coalesce(p_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g')");
    expect(migration).toContain("char_length(regexp_replace(coalesce(cancel_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 5");
    expect(migration).not.toContain('btrim(');
  });
  it('anon 실행 권한을 빼고, 항 번호를 적지 않는다', () => {
    for (const sig of ['request_staff_leave_cancel(uuid, text)', 'cancel_approved_staff_leave(uuid, text, text)', 'decline_staff_leave_cancel_request(uuid, timestamptz, text)']) {
      expect(migration).toContain(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon;`);
      expect(migration).toContain(`GRANT EXECUTE ON FUNCTION public.${sig} TO authenticated;`);
    }
    expect(migration).not.toMatch(/제60조\s*[①-⑳]/);
  });
  it('되돌림 파일은 새 함수·칸을 모두 지운다', () => {
    for (const name of ['decline_staff_leave_cancel_request', 'cancel_approved_staff_leave', 'request_staff_leave_cancel', 'notify_staff_leave_worker', 'staff_leave_title', 'staff_leave_cancel_lock_error']) {
      expect(rollback).toContain(`DROP FUNCTION IF EXISTS`);
      expect(rollback).toContain(`.${name}(`);
    }
    for (const column of ['cancel_request_status', 'cancel_requested_at', 'cancel_request_note', 'cancel_reason_code', 'cancel_reason', 'cancelled_by', 'cancelled_at']) {
      expect(rollback).toContain(`DROP COLUMN IF EXISTS ${column}`);
    }
  });
});
