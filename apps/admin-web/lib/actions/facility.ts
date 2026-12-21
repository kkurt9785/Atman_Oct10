'use server';

import { assertNotDemoFacility } from '../demo-guard';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { headers } from 'next/headers';
import { getAdminContext, requireAdminContext, requireAdminSession, setFacilityContextCookie } from '../admin-auth';
import { issueAdminInvite, readAdminInvite } from '../admin-invite';
import { adminClient, userClient } from '../supabase';
import { STALE_FORM_MESSAGE, checkFormFacility, parseEmployeeCount, parseProfileRevision, parseSavePart } from '../facility-headcount';

export type FacilityProfile = {
  // H10: 이 화면을 연 사업장. 저장 때 숨은 칸으로 돌려보내, 그사이 선택 사업장이 바뀌었으면 저장하지 않는다
  facility_id: string;
  employee_count: number | null;
  // H10: 화면을 연 때의 소개 판 번호(facilities.profile_revision). 소개 저장 때 DB 판과 다르면 DB 가 거절한다
  profile_revision: number;
  bed_count: number | null;
  main_department: string | null;
  has_parking: boolean;
  has_meals: boolean;
  has_uniform: boolean;
  emr_system: string | null;
  intro: string | null;
  pharmacy_type: string | null;
  pharmacy_system: string | null;
  average_daily_prescriptions: number | null;
  handover_minutes: number | null;
  attendance_mode: 'gps'|'gps_qr'|'qr'|'network'|'admin'|'gps_or_qr';
  gps_radius_meters: number;
  max_gps_accuracy_meters: number;
  qr_fallback_enabled: boolean;
  check_in_before_minutes: number;
  check_in_after_minutes: number;
  check_out_before_minutes: number;
  check_out_after_minutes: number;
  late_grace_minutes: number;
  early_leave_grace_minutes: number;
  allowed_ips: string[];
};

export async function getFacilityProfile(): Promise<FacilityProfile | null> {
  const context = await requireAdminContext();
  const sb = adminClient();
  if (!sb) return null;

  const [{ data, error },{data:attendance,error:attendanceError}] = await Promise.all([sb
    .from('facilities')
    .select('employee_count, profile_revision, bed_count, main_department, has_parking, has_meals, has_uniform, emr_system, intro, pharmacy_type, pharmacy_system, average_daily_prescriptions, handover_minutes')
    .eq('id', context.facilityId)
    .single(),sb.from('facility_attendance_settings').select('*').eq('facility_id',context.facilityId).maybeSingle()]);

  // 조회 실패를 기본값(빈칸·30m)으로 꾸미지 않는다 — 꾸민 값의 폼을 저장하면 실제 설정을 덮는다(H10 U-H7).
  if (error || !data || attendanceError) {
    console.error('[getFacilityProfile]', error ?? attendanceError);
    return null;
  }
  return {...data,
    facility_id:context.facilityId,
    profile_revision:Number(data.profile_revision??0),
    attendance_mode:attendance?.authentication_mode??'gps_or_qr',
    gps_radius_meters:attendance?.gps_radius_meters??30,
    max_gps_accuracy_meters:attendance?.max_gps_accuracy_meters??80,
    qr_fallback_enabled:attendance?.qr_fallback_enabled??true,
    check_in_before_minutes:attendance?.check_in_before_minutes??60,
    check_in_after_minutes:attendance?.check_in_after_minutes??60,
    check_out_before_minutes:attendance?.check_out_before_minutes??60,
    check_out_after_minutes:attendance?.check_out_after_minutes??120,
    late_grace_minutes:attendance?.late_grace_minutes??20,
    early_leave_grace_minutes:attendance?.early_leave_grace_minutes??10,
    allowed_ips:attendance?.allowed_ips??[],
  } as FacilityProfile;
}

type SaveFacilitySettingsResult = {
  ok: boolean; demo?: boolean; message?: string;
  profile_revision?: number; employee_count?: number | null; is_5plus?: boolean;
};

// H10: 세 폼(소개 / 출퇴근 / 통합)의 쓰기는 DB RPC public.save_facility_settings 하나에서 한 트랜잭션으로 한다.
// 앱은 직접 UPDATE·UPSERT 하지 않는다. 권한·시연·저장 구분·인원 필수·판 번호 비교·감사 기록은 DB 가 다시 확인한다.
export async function saveFacilityProfile(formData: FormData): Promise<{ profileRevision: number }> {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  // 시연 사업장은 칸 검사·다른 조회보다 먼저 막는다 — 시연 방문자는 입력 오류가 아니라 '시연에서는 저장되지 않아요' 안내를 본다.
  await assertNotDemoFacility(context.facilityId);

  // 저장 구분이 없거나(1판 화면 — 숨은 칸의 옛 상시 근로자 수·소개까지 보냄) 모르는 값이면 아무것도 쓰지 않고 새로 고침을 안내한다.
  const part = parseSavePart(formData.get('save_part'));
  if (!part) throw new Error(STALE_FORM_MESSAGE);
  // 화면을 연 사업장과 지금 저장 대상(선택 쿠키) 사업장이 다르면 저장하지 않는다 — 판 번호는 사업장마다 0 에서 시작하므로
  // 판 번호만으로는 A 를 연 옛 화면이 B 의 인원·소개를 덮는 것을 못 막는다(조각 1 v1 반려 근거 1). 세 폼 모두 같다.
  const facilityCheck = checkFormFacility(formData.get('expected_facility_id'), context.facilityId);
  if (!facilityCheck.ok) throw new Error(facilityCheck.error);
  const writeProfile = part !== 'attendance';
  const writeAttendance = part !== 'profile';

  let profile: Record<string, unknown> | null = null;
  let expectedRevision: number | null = null;
  if (writeProfile) {
    const revision = parseProfileRevision(formData.get('expected_profile_revision'));
    if (!revision.ok) throw new Error(revision.error);
    expectedRevision = revision.value;
    // 상시 근로자 수는 필수(H10 ①) — 클라이언트가 보낸 필수 표시와 상관없이 서버가 늘 검사한다(DB 도 다시 검사).
    const employee = parseEmployeeCount(formData.get('employee_count'));
    if (!employee.ok) throw new Error(employee.error);
    const bedRaw = String(formData.get('bed_count') ?? '').trim();
    const bedCount = bedRaw ? Number.parseInt(bedRaw, 10) : null;
    if (bedCount !== null && (!Number.isInteger(bedCount) || bedCount < 0 || bedCount > 10000)) {
      throw new Error('병상 수를 다시 확인해 주세요.');
    }
    const prescriptionRaw=String(formData.get('average_daily_prescriptions')??'').trim();
    const averageDailyPrescriptions=prescriptionRaw?Number.parseInt(prescriptionRaw,10):null;
    const handoverRaw=String(formData.get('handover_minutes')??'').trim();
    const handoverMinutes=handoverRaw?Number.parseInt(handoverRaw,10):null;
    if(averageDailyPrescriptions!==null&&(!Number.isInteger(averageDailyPrescriptions)||averageDailyPrescriptions<0||averageDailyPrescriptions>10000))throw new Error('일평균 처방전 수를 확인해 주세요.');
    if(handoverMinutes!==null&&(!Number.isInteger(handoverMinutes)||handoverMinutes<0||handoverMinutes>240))throw new Error('인수인계 시간을 확인해 주세요.');
    profile = {
      employee_count: employee.value,
      bed_count: bedCount,
      main_department: String(formData.get('main_department') ?? ''),
      has_parking: formData.get('has_parking') === 'on',
      has_meals: formData.get('has_meals') === 'on',
      has_uniform: formData.get('has_uniform') === 'on',
      emr_system: String(formData.get('emr_system') ?? ''),
      intro: String(formData.get('intro') ?? ''),
      pharmacy_type: String(formData.get('pharmacy_type') ?? ''),
      pharmacy_system: String(formData.get('pharmacy_system') ?? ''),
      average_daily_prescriptions: averageDailyPrescriptions,
      handover_minutes: handoverMinutes,
    };
  }

  let attendance: Record<string, unknown> | null = null;
  if (writeAttendance) {
    const num = (key: string, fallback: number) => Number(formData.get(key) ?? fallback);
    attendance = {
      authentication_mode: String(formData.get('attendance_mode') ?? 'gps_or_qr'),
      gps_radius_meters: num('gps_radius_meters', 30),
      max_gps_accuracy_meters: num('max_gps_accuracy_meters', 80),
      qr_fallback_enabled: formData.get('qr_fallback_enabled') === 'on',
      check_in_before_minutes: num('check_in_before_minutes', 60),
      check_in_after_minutes: num('check_in_after_minutes', 60),
      check_out_before_minutes: num('check_out_before_minutes', 60),
      check_out_after_minutes: num('check_out_after_minutes', 120),
      late_grace_minutes: num('late_grace_minutes', 20),
      early_leave_grace_minutes: num('early_leave_grace_minutes', 10),
    };
  }

  const session = await requireAdminSession();
  const sb = userClient(session.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const { data, error } = await sb.rpc('save_facility_settings', {
    p_facility_id: context.facilityId,
    p_save_part: part,
    p_expected_profile_revision: expectedRevision,
    p_profile: profile,
    p_attendance: attendance,
  });
  if (error) throw new Error(error.message || '저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
  const result = data as SaveFacilitySettingsResult | null;
  if (!result?.ok) throw new Error(result?.message ?? '저장하지 못했어요. 잠시 후 다시 시도해 주세요.');

  revalidatePath('/settings');
  return { profileRevision: Number(result.profile_revision ?? expectedRevision ?? 0) };
}

const MAX_WORKPLACE_IPS = 5;

async function requestPublicIp(): Promise<string | null> {
  const h = await headers();
  const raw = h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? '';
  const ip = raw.trim();
  if (!ip || ip === '127.0.0.1' || ip === '::1') return null;
  return ip.slice(0, 45);
}

// 관리자가 사업장 와이파이에서 누르면, 그 요청의 공인 IP를 인증 네트워크로 등록.
// 워커의 출퇴근 RPC(Supabase)도 같은 회선으로 나가므로 공인 IP가 일치한다.
export async function registerWorkplaceNetwork(): Promise<{ ip: string; allowed_ips: string[] }> {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  await assertNotDemoFacility(context.facilityId);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');

  const ip = await requestPublicIp();
  if (!ip) throw new Error('지금 연결된 Wi-Fi를 확인하지 못했어요. 사업장 Wi-Fi에 연결한 뒤 다시 눌러 주세요.');

  const { data: settings } = await sb.from('facility_attendance_settings')
    .select('allowed_ips').eq('facility_id', context.facilityId).maybeSingle();
  const current: string[] = settings?.allowed_ips ?? [];
  const next = current.includes(ip) ? current : [...current, ip].slice(-MAX_WORKPLACE_IPS);

  const { error } = await sb.from('facility_attendance_settings').upsert({
    facility_id: context.facilityId, allowed_ips: next,
    updated_by: context.user.id, updated_at: new Date().toISOString(),
  }, { onConflict: 'facility_id' });
  if (error) throw new Error(error.message);

  const { error: auditError } = await sb.from('audit_logs').insert({
    actor_type: 'admin', actor_id: context.user.id,
    action: 'facility.workplace_network.register',
    entity_type: 'facility', entity_id: context.facilityId,
    after_data: { ip, allowed_ips: next },
  });
  if (auditError) console.error('[registerWorkplaceNetwork] audit log failed', auditError);

  revalidatePath('/settings');
  return { ip, allowed_ips: next };
}

export async function clearWorkplaceNetworks(): Promise<void> {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  await assertNotDemoFacility(context.facilityId);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');

  const { error } = await sb.from('facility_attendance_settings').upsert({
    facility_id: context.facilityId, allowed_ips: [],
    updated_by: context.user.id, updated_at: new Date().toISOString(),
  }, { onConflict: 'facility_id' });
  if (error) throw new Error(error.message);

  const { error: auditError } = await sb.from('audit_logs').insert({
    actor_type: 'admin', actor_id: context.user.id,
    action: 'facility.workplace_network.clear',
    entity_type: 'facility', entity_id: context.facilityId,
    after_data: { allowed_ips: [] },
  });
  if (auditError) console.error('[clearWorkplaceNetworks] audit log failed', auditError);

  revalidatePath('/settings');
}

export type FacilityAdminRow = {
  userId: string;
  email: string;
  role: 'owner' | 'operator' | 'sales' | 'super';
  canViewPayroll: boolean;
  // 소유자가 초대 링크로 들인 운영 관리자 — 소유자가 직접 내보낼 수 있다
  invited: boolean;
};

// 소유자·전체 관리(super)만 관리자 목록을 본다. 그 외 등급에는 null (섹션 미노출).
export async function getFacilityAdmins(): Promise<FacilityAdminRow[] | null> {
  const context = await getAdminContext();
  if (!context || (context.accessRole !== 'owner' && context.accessRole !== 'super')) return null;
  const sb = adminClient();
  if (!sb) return null;

  const [{ data: facility }, { data: delegated }, invitedIds] = await Promise.all([
    sb.from('facilities').select('admin_user_id').eq('id', context.facilityId).maybeSingle(),
    sb.from('facility_admin_access').select('user_id, access_role, can_view_payroll')
      .eq('facility_id', context.facilityId).order('created_at'),
    invitedAdminIds(sb, context.facilityId),
  ]);

  const rows: FacilityAdminRow[] = [];
  const ids = [
    ...(facility?.admin_user_id ? [{ id: facility.admin_user_id as string, role: 'owner' as const, canView: true }] : []),
    ...(delegated ?? []).map((d) => ({
      id: d.user_id as string,
      role: d.access_role as 'operator' | 'sales' | 'super',
      canView: d.can_view_payroll === true,
    })),
  ];
  for (const entry of ids) {
    if (rows.some((r) => r.userId === entry.id)) continue;
    const { data } = await sb.auth.admin.getUserById(entry.id);
    // 카카오로 가입한 계정은 이메일이 없을 수 있어 이름(닉네임)으로 대신 보여 준다
    const meta = (data?.user?.user_metadata ?? {}) as Record<string, unknown>;
    const label = data?.user?.email || [meta.name, meta.nickname, meta.full_name].find((v): v is string => typeof v === 'string' && v.trim().length > 0) || '알 수 없음';
    rows.push({ userId: entry.id, email: label, role: entry.role, canViewPayroll: entry.canView, invited: entry.role === 'operator' && invitedIds.has(entry.id) });
  }
  return rows;
}

// ── 운영 관리자 초대(소유자가 직접) ──────────────────────────────────────────
// 소유자가 24시간·1회용 링크를 만들어 보내면, 받은 사람이 관리자 앱에 로그인한 뒤 열어 참여한다.
// 급여 열람은 꺼진 채로 들어오고, 소유자가 관리자 권한에서 따로 켠다.
const MAX_INVITED_OPERATORS = 5;
const INVITE_INVALID = '초대 링크가 올바르지 않거나 기한이 지났어요. 소유자에게 새 링크를 받아 주세요.';
const INVITE_CLOSED = '이 초대는 더 이상 쓸 수 없어요. 소유자에게 새 링크를 받아 주세요.';

type ServiceClient = NonNullable<ReturnType<typeof adminClient>>;

async function invitedAdminIds(sb: ServiceClient, facilityId: string): Promise<Set<string>> {
  const { data } = await sb.from('audit_logs').select('actor_id')
    .eq('action', 'facility.admin_invite.accept').eq('entity_type', 'facility').eq('entity_id', facilityId);
  return new Set((data ?? []).map((row) => row.actor_id as string).filter(Boolean));
}

async function operatorCount(sb: ServiceClient, facilityId: string): Promise<number> {
  const { count, error } = await sb.from('facility_admin_access').select('user_id', { count: 'exact', head: true })
    .eq('facility_id', facilityId).eq('access_role', 'operator');
  if (error) throw new Error('관리자 수를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  return count ?? 0;
}

export async function createAdminInvite(): Promise<{ token: string; expiresAt: string }> {
  const context = await requireAdminContext(['owner']);
  await assertNotDemoFacility(context.facilityId);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  if (await operatorCount(sb, context.facilityId) >= MAX_INVITED_OPERATORS) {
    throw new Error(`운영 관리자는 ${MAX_INVITED_OPERATORS}명까지 둘 수 있어요. 안 쓰는 관리자를 먼저 내보내 주세요.`);
  }

  const invite = issueAdminInvite(context.facilityId, context.user.id);
  // 만든 기록이 있어야만 받아들인다 — 기록을 못 남기면 링크도 내주지 않는다
  const { error } = await sb.from('audit_logs').insert({
    actor_type: 'admin', actor_id: context.user.id,
    action: 'facility.admin_invite.create',
    entity_type: 'facility', entity_id: context.facilityId,
    after_data: { nonce: invite.nonce, expires_at: invite.expiresAt },
  });
  if (error) throw new Error('초대 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
  return { token: invite.token, expiresAt: invite.expiresAt };
}

type InviteState = { sb: ServiceClient; userId: string; facilityId: string; facilityName: string; nonce: string; alreadyMember: boolean };

async function loadAdminInvite(token: string): Promise<InviteState> {
  const session = await requireAdminSession();
  // 시연 계정은 여러 사람이 같이 쓴다 — 실제 사업장 권한을 주지 않는다
  if (session.user.email?.endsWith('@demo.atman.co.kr')) throw new Error('시연 계정으로는 참여할 수 없어요. 내 계정으로 로그인한 뒤 다시 열어 주세요.');
  const invite = readAdminInvite(String(token ?? ''));
  if (!invite) throw new Error(INVITE_INVALID);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');

  const { data: facility } = await sb.from('facilities')
    .select('id, name, admin_user_id, is_demo, is_active, deleted_at').eq('id', invite.facilityId).maybeSingle();
  // 초대한 사람이 지금도 소유자인 운영 중 사업장만
  if (!facility || !facility.is_active || facility.deleted_at || facility.is_demo || facility.admin_user_id !== invite.issuedBy) throw new Error(INVITE_CLOSED);
  if (facility.admin_user_id === session.user.id) throw new Error('이미 이 사업장의 소유자예요.');

  const [{ data: created }, { data: used }, { data: member }] = await Promise.all([
    sb.from('audit_logs').select('id').eq('action', 'facility.admin_invite.create')
      .eq('entity_id', facility.id).contains('after_data', { nonce: invite.nonce }).limit(1),
    sb.from('audit_logs').select('actor_id').eq('action', 'facility.admin_invite.accept')
      .eq('entity_id', facility.id).contains('after_data', { nonce: invite.nonce }).limit(1),
    sb.from('facility_admin_access').select('user_id').eq('facility_id', facility.id).eq('user_id', session.user.id).maybeSingle(),
  ]);
  if (!created?.length) throw new Error(INVITE_CLOSED);
  // 한 번 쓴 링크는 쓴 사람이 지금도 관리자일 때만 다시 열린다 — 내보낸 관리자가 옛 링크로 되돌아오지 못하게
  const usedBy = used?.[0]?.actor_id as string | undefined;
  if (usedBy && (usedBy !== session.user.id || !member)) throw new Error('이미 사용한 초대 링크예요. 소유자에게 새 링크를 받아 주세요.');

  return { sb, userId: session.user.id, facilityId: facility.id as string, facilityName: facility.name as string, nonce: invite.nonce, alreadyMember: Boolean(member) };
}

export async function previewAdminInvite(token: string): Promise<{ facilityName: string; alreadyMember: boolean }> {
  const state = await loadAdminInvite(token);
  return { facilityName: state.facilityName, alreadyMember: state.alreadyMember };
}

export async function acceptAdminInvite(token: string): Promise<{ facilityName: string }> {
  const state = await loadAdminInvite(token);
  const { sb } = state;
  if (!state.alreadyMember) {
    if (await operatorCount(sb, state.facilityId) >= MAX_INVITED_OPERATORS) throw new Error('이 사업장은 운영 관리자가 가득 찼어요. 소유자에게 알려 주세요.');
    // 사용 기록을 먼저 남겨 같은 링크가 두 번 쓰이지 않게 한다
    const { error: auditError } = await sb.from('audit_logs').insert({
      actor_type: 'admin', actor_id: state.userId,
      action: 'facility.admin_invite.accept',
      entity_type: 'facility', entity_id: state.facilityId,
      after_data: { nonce: state.nonce },
    });
    if (auditError) throw new Error('참여하지 못했어요. 잠시 후 다시 시도해 주세요.');
    const { error } = await sb.from('facility_admin_access')
      .upsert({ user_id: state.userId, facility_id: state.facilityId, access_role: 'operator', can_view_payroll: false }, { onConflict: 'user_id,facility_id', ignoreDuplicates: true });
    if (error) throw new Error('참여하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  await setFacilityContextCookie(state.facilityId, state.userId);
  revalidatePath('/', 'layout');
  return { facilityName: state.facilityName };
}

// 소유자가 초대 링크로 들인 운영 관리자만 내보낸다(잇닿 운영 계정은 여기서 못 지운다)
export async function removeInvitedAdmin(targetUserId: string): Promise<void> {
  const context = await requireAdminContext(['owner']);
  await assertNotDemoFacility(context.facilityId);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  if (!(await invitedAdminIds(sb, context.facilityId)).has(targetUserId)) throw new Error('초대 링크로 들어온 관리자만 내보낼 수 있어요.');

  const { data: removed, error } = await sb.from('facility_admin_access').delete()
    .eq('facility_id', context.facilityId).eq('user_id', targetUserId).eq('access_role', 'operator')
    .select('user_id');
  if (error) throw new Error(error.message);
  if (!removed?.length) throw new Error('이미 내보낸 관리자예요.');

  const { error: auditError } = await sb.from('audit_logs').insert({
    actor_type: 'admin', actor_id: context.user.id,
    action: 'facility.admin_invite.remove',
    entity_type: 'facility', entity_id: context.facilityId,
    after_data: { target_user_id: targetUserId },
  });
  if (auditError) console.error('[removeInvitedAdmin] audit log failed', auditError);

  revalidatePath('/settings');
}

export async function setAdminPayrollVisibility(targetUserId: string, allow: boolean): Promise<void> {
  const context = await requireAdminContext(['owner', 'super']);
  await assertNotDemoFacility(context.facilityId);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');

  const { data: updated, error } = await sb.from('facility_admin_access')
    .update({ can_view_payroll: allow })
    .eq('facility_id', context.facilityId).eq('user_id', targetUserId)
    .select('user_id');
  if (error) throw new Error(error.message);
  if (!updated?.length) throw new Error('이 사업장의 운영 관리자가 아니에요.');

  const { error: auditError } = await sb.from('audit_logs').insert({
    actor_type: 'admin', actor_id: context.user.id,
    action: 'facility.payroll_visibility.update',
    entity_type: 'facility', entity_id: context.facilityId,
    after_data: { target_user_id: targetUserId, can_view_payroll: allow },
  });
  if (auditError) console.error('[setAdminPayrollVisibility] audit log failed', auditError);

  revalidatePath('/settings');
  revalidatePath('/payroll');
  revalidatePath('/');
}

// ── 사업장 기본 정보·위치(핀) ─────────────────────────────────────────────
export type FacilityLocation = { name: string; addressText: string; phone: string; lng: number | null; lat: number | null };

export async function getFacilityLocation(): Promise<FacilityLocation | null> {
  const context = await requireAdminContext();
  const session = await requireAdminSession();
  const sb = userClient(session.accessToken);
  if (!sb) return null;
  const { data, error } = await sb.rpc('get_facility_location', { p_facility_id: context.facilityId });
  const row = (data as Array<{ name: string; address_text: string | null; contact_phone: string | null; lng: number | null; lat: number | null }> | null)?.[0];
  if (error || !row) return null;
  return { name: row.name, addressText: row.address_text ?? '', phone: row.contact_phone ?? '', lng: row.lng, lat: row.lat };
}

export async function saveFacilityLocation(input: { name: string; addressText: string; phone: string; lng: number; lat: number }): Promise<{ ok: boolean; error?: string }> {
  try {
    const context = await requireAdminContext(['owner', 'operator', 'super']);
    await assertNotDemoFacility(context.facilityId);
    const session = await requireAdminSession();
    const sb = userClient(session.accessToken);
    if (!sb) return { ok: false, error: '서버 설정을 확인해 주세요.' };
    const { error } = await sb.rpc('update_facility_location', {
      p_facility_id: context.facilityId, p_name: input.name, p_address_text: input.addressText, p_phone: input.phone,
      p_lng: input.lng, p_lat: input.lat,
    });
    if (error) return { ok: false, error: error.message.replace(/^.*?: /, '') };
    revalidatePath('/settings'); revalidatePath('/');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '저장하지 못했어요.' };
  }
}

// 서버 액션이 던진 오류 문구는 운영 빌드에서 'An error occurred in the Server Components render…'로 가려진다.
// 화면이 입력 오류·시연 안내를 그대로 보이도록 결과로 돌려준다(로그인 만료 같은 이동은 그대로 던진다).
type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };
async function asResult<T>(run: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, error: error instanceof Error ? error.message : '처리하지 못했어요. 잠시 후 다시 시도해 주세요.' };
  }
}
export async function saveFacilityProfileResult(formData: FormData) { return asResult(() => saveFacilityProfile(formData)); }
export async function registerWorkplaceNetworkResult() { return asResult(() => registerWorkplaceNetwork()); }
export async function clearWorkplaceNetworksResult() { return asResult(() => clearWorkplaceNetworks()); }
export async function setAdminPayrollVisibilityResult(targetUserId: string, allow: boolean) { return asResult(() => setAdminPayrollVisibility(targetUserId, allow)); }
export async function createAdminInviteResult() { return asResult(() => createAdminInvite()); }
export async function previewAdminInviteResult(token: string) { return asResult(() => previewAdminInvite(token)); }
export async function acceptAdminInviteResult(token: string) { return asResult(() => acceptAdminInvite(token)); }
export async function removeInvitedAdminResult(targetUserId: string) { return asResult(() => removeInvitedAdmin(targetUserId)); }
