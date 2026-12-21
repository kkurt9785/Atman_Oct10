'use server';

// 기간제·임시 계약 '한 번에 갱신' (T-CON, 2판 2026-12-21). 같은 행의 종료일만 늘린다 — 새 행을 만들지 않으니
// 2년 한도·퇴직금·연차를 따지는 계속 근로 기간이 끊기지 않는다(쪼개기 방지). 2년을 넘기는 갱신은 저장하지 않는다.
// 2판에서 고친 것(검증 T-CON v1·v2 반려 사유):
//  ① 같은 화면을 두 번 보내면 두 번 늘던 것 → 체크 칸 값에 '화면에서 본 종료일'을 싣고, DB 종료일이 그 값일 때만 바꾼다
//  ② 0행 수정도 성공으로 세던 것 → 바뀐 행을 돌려받아 1행일 때만 성공
//  ③ 만료된 계약을 되살려 관리 인원 한도를 넘기던 것 → 집계에 다시 들어오는 사람은 남은 자리만큼만
//  ④ 2년 한도에 잘려도 '12개월 늘렸어요'라고 하던 것 → 사람마다 실제 새 종료일과 늘어난 날 수
//  ⑤ 지난 계약을 합치지 않던 것 → 같은 사람의 지난 행(끝난 행 포함)을 이어서 2년을 센다
//  ⑥ 이름·시급 미달 사유가 주소(쿼리)에 실리던 것 → 주소로 보내지 않고 결과를 돌려준다(화면이 바로 보여 줌)
//  ⑦ 시연 사업장은 오류 대신 '시연에서는 저장되지 않아요' 안내를 돌려준다(화면·고른 값은 그대로)
import { revalidatePath } from 'next/cache';
import { requireAdminContext } from '../admin-auth';
import { DEMO_BLOCKED_MESSAGE, isDemoFacility } from '../demo-guard';
import { adminClient } from '../supabase';
import { getStaffCapacity } from '../billing-gates';
import { groupContractHistory, loadContractHistoryRows } from '../db/contract-history';
import { planRenewal } from '../fixed-term-contract';
import { hourlyWageError, staffPayPeriod } from '../pay';
import { todayKST } from '../date';

export type RenewalLine = { staffId: string; name: string; outcome: 'renewed' | 'skipped' | 'failed'; text: string };
export type RenewalResult = { ok: boolean; demo?: boolean; message: string; renewed: number; lines: RenewalLine[] };

const RENEW_MONTHS = [3, 6, 12];
// 체크 칸 값: '<직원 id>@<화면에서 본 종료일>'
function parseEntries(form: FormData) {
  const byId = new Map<string, string | null>();
  for (const raw of form.getAll('renew').map(String)) {
    const match = /^([^@\s]+)@(\d{4}-\d{2}-\d{2})$/.exec(raw);
    if (!match) continue;
    const [, id, end] = match;
    // 같은 사람이 다른 종료일로 두 번 오면 어느 화면인지 알 수 없다 — 그 사람은 건너뛴다
    byId.set(id, byId.has(id) && byId.get(id) !== end ? null : end);
  }
  return byId;
}

// 갈래 C(12/21 사용자 결정 2): 동시 갱신의 정원은 DB 가 지킨다 — 마이그레이션 20261222232000_facility_staff_capacity_guard.sql 의
// 트리거가 '집계에 다시 들어오는' 갱신·신규 등록마다 사업장 단위 pg_advisory_xact_lock 을 잡고 정원을 다시 센다(서버가 여러 대여도 같다).
// 아래 remainingSlots 는 안내 문구를 먼저 보여 주려는 앞단 확인일 뿐이다.
export async function renewFixedTermContractsAction(form: FormData): Promise<RenewalResult> {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  if (await isDemoFacility(context.facilityId)) {
    return { ok: false, demo: true, renewed: 0, lines: [], message: `${DEMO_BLOCKED_MESSAGE} 시연에서는 고른 사람과 기간만 보여 드려요.` };
  }
  return renewInFacility(context.facilityId, form);
}

async function renewInFacility(facilityId: string, form: FormData): Promise<RenewalResult> {
  const context = { facilityId };
  const sb = adminClient();
  if (!sb) return { ok: false, renewed: 0, lines: [], message: '서버 설정을 확인해 주세요.' };
  const months = Number(form.get('months'));
  if (!RENEW_MONTHS.includes(months)) return { ok: false, renewed: 0, lines: [], message: '갱신 기간을 3·6·12개월 중에서 골라 주세요.' };
  const entries = parseEntries(form);
  if (!entries.size) return { ok: false, renewed: 0, lines: [], message: '갱신할 사람을 골라 주세요.' };
  if (entries.size > 100) return { ok: false, renewed: 0, lines: [], message: '한 번에 100명까지 갱신할 수 있어요.' };

  const { data: rows, error } = await sb.from('facility_staff')
    .select('id,name,status,worker_id,phone,worker_kind,engagement_type,contract_start,contract_end,pay_basis,pay_rate')
    .eq('facility_id', context.facilityId).in('id', [...entries.keys()]);
  if (error) return { ok: false, renewed: 0, lines: [], message: '계약을 불러오지 못했어요. 잠시 뒤 다시 해 주세요.' };
  const byId = new Map(((rows ?? []) as any[]).map(row => [row.id as string, row]));
  // 갈래 C: 같은 사업장 기간제·임시 행 전체를 한 번 읽고, 한 사람을 늘릴 때마다 이 목록의 종료일을 고친다 —
  // 같은 폼의 다음 사람(같은 전화번호·계정의 다른 행)이 앞 사람의 새 종료일로 2년을 센다(재도전 v2 반려 2)
  let historyRows: Awaited<ReturnType<typeof loadContractHistoryRows>>;
  try { historyRows = await loadContractHistoryRows(sb, context.facilityId); }
  catch { return { ok: false, renewed: 0, lines: [], message: '지난 계약 기록을 불러오지 못했어요. 잠시 뒤 다시 해 주세요.' }; }

  const today = todayKST();
  let remainingSlots: number | null = null; // 집계에 다시 들어오는 사람이 있을 때만 읽는다
  let slotLimit = 0;
  const lines: RenewalLine[] = [];
  let renewed = 0;
  for (const [id, expectedEnd] of entries) {
    const row = byId.get(id);
    if (!row) { lines.push({ staffId: id, name: '알 수 없는 직원', outcome: 'failed', text: '이 사업장 직원 목록에서 찾지 못했어요. 새로 고침해 주세요.' }); continue; }
    const name = String(row.name ?? '');
    const skip = (text: string) => lines.push({ staffId: id, name, outcome: 'skipped', text });
    const fail = (text: string) => lines.push({ staffId: id, name, outcome: 'failed', text });
    if (row.status === 'ended' || row.worker_kind === 'gig' || !['fixed_term', 'temporary'].includes(row.engagement_type)) { skip('기간제·임시 계약이 아니거나 이미 끝난 직원이에요.'); continue; }
    if (expectedEnd === null) { skip('같은 사람이 서로 다른 화면에서 두 번 골라졌어요. 새로 고침해 다시 골라 주세요.'); continue; }
    if (row.contract_end !== expectedEnd) { skip(`화면을 연 뒤 계약이 바뀌었어요(지금 종료일 ${row.contract_end ?? '없음'}). 새로 고침해 다시 골라 주세요.`); continue; }

    let plan: ReturnType<typeof planRenewal>;
    try {
      const history = groupContractHistory([{ id, workerId: row.worker_id, phone: row.phone }], historyRows).get(id) ?? [];
      plan = planRenewal({ contractStart: row.contract_start, contractEnd: row.contract_end, history }, months);
    } catch { skip('계약 시작일·종료일을 먼저 넣어 주세요.'); continue; }
    if (plan.newEnd <= row.contract_end) { skip(plan.note); continue; }

    // 시급 직원은 새 종료일까지 해마다 최저임금을 넘어야 저장된다(DB guard_year_aware_minimum_wage 와 같은 기준)
    if (row.pay_basis === 'hourly' && row.pay_rate) {
      const period = staffPayPeriod(row.contract_start, plan.newEnd);
      const wageError = hourlyWageError(row.pay_rate, period.start, period.end);
      if (wageError) { fail(wageError.includes('등록되지') ? '새 종료일이 든 해의 최저임금이 아직 없어요. 더 짧게 갱신해 주세요.' : '시급이 새 기간의 최저임금보다 낮아요. 시급을 먼저 고쳐 주세요.'); continue; }
    }

    // 종료일이 지나 관리 인원 집계에서 빠졌던 사람이 다시 들어오면 남은 자리를 쓴다(lib/billing-gates.ts getStaffCapacity 와 같은 기준)
    const rejoins = row.contract_end < today && plan.newEnd >= today;
    if (rejoins) {
      if (remainingSlots === null) {
        const capacity = await getStaffCapacity(sb, context.facilityId);
        remainingSlots = capacity.betaLocked ? 0 : capacity.remaining;
        slotLimit = capacity.limit;
      }
      if (remainingSlots <= 0) { fail(`관리 인원 ${slotLimit}명이 다 찼어요. 끝난 계약을 정리하거나 이용 현황에서 문의해 주세요.`); continue; }
    }

    const { data: changed, error: updateError } = await sb.from('facility_staff')
      .update({ contract_end: plan.newEnd, updated_at: new Date().toISOString() })
      .eq('id', id).eq('facility_id', context.facilityId).eq('contract_end', expectedEnd).neq('status', 'ended')
      .select('id');
    if (updateError) { fail(updateError.code === 'P0001' ? String(updateError.message) : '저장하지 못했어요.'); if (rejoins && String(updateError.message).includes('관리 인원')) remainingSlots = 0; continue; }
    if (!Array.isArray(changed) || changed.length !== 1) { fail('저장되지 않았어요. 다른 곳에서 먼저 바뀌었거나 퇴사 처리됐어요. 새로 고침해 주세요.'); continue; }
    if (rejoins && remainingSlots !== null) remainingSlots -= 1;
    const own = historyRows.find(item => item.id === id);
    if (own) own.contract_end = plan.newEnd;
    else historyRows.push({ id, worker_id: row.worker_id, phone: row.phone, engagement_type: row.engagement_type, contract_start: row.contract_start, contract_end: plan.newEnd });
    renewed += 1;
    lines.push({ staffId: id, name, outcome: 'renewed', text: plan.capped
      ? `${plan.newEnd}까지 ${plan.addedDays}일 늘렸어요. 고른 ${months}개월은 2년 한도(${plan.newEnd})에 걸려 다 늘리지 못했어요. 그 뒤에도 일하면 기간 없는 계약으로 바꿔 주세요.`
      : `${plan.newEnd}까지 ${months}개월 늘렸어요.` });
  }
  if (renewed > 0) { revalidatePath('/staff'); revalidatePath('/staff/contracts'); revalidatePath('/timesheet'); revalidatePath('/payroll'); revalidatePath('/'); }
  const skipped = lines.filter(line => line.outcome === 'skipped').length;
  const failed = lines.filter(line => line.outcome === 'failed').length;
  const message = renewed > 0
    ? `${renewed}명 계약을 늘렸어요${skipped + failed ? ` · ${skipped + failed}명은 그대로예요` : ''}. 바뀐 조건은 근로계약서로 근무자에게 꼭 주세요.`
    : '늘린 계약이 없어요. 아래 사유를 확인해 주세요.';
  return { ok: renewed > 0, renewed, lines, message };
}
