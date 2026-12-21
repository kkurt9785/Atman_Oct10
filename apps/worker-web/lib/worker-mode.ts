import type { User } from '@supabase/supabase-js';
import { workerAccount, workerQuery, type WorkerRead } from '@/lib/worker-account';
import { supabase } from '@/lib/supabase';

// 워커 앱은 두 제품을 한 도메인에서 서비스한다.
//   - 의료 워커 셸: 병원·약국 시프트 탐색·지원, 직원 근태(/home /shifts /applications /workplace /workroom /earnings /settings /notifications)
//   - 긱워커 셸:   초대받은 단기 근무의 출퇴근·워크룸만(/gig/*)
// 어느 셸을 보여 줄지는 이 파일 하나가 정한다. 화면에서 worker_kind 나 localStorage 를 직접 읽지 않는다.
// 긱 여부는 "사업장"이 아니라 "근무자 연결"(facility_staff.worker_kind) 기준이다 — 병원 안에도 긱 근무자가 있다.

export const GIG_KIND = 'gig';
export type WorkerKind = 'gig' | 'staff';
export const GIGWORKER_DEMO_EMAIL = 'worker-gig-demo@demo.atman.co.kr';
export const GIGWORKER_MODE_KEY = 'atman_gigworker_mode';
export const WORKER_MODE_CHANGED_EVENT = 'atman:worker-mode-changed';

export type WorkerShell = 'gig' | 'medical';
export const WORKER_SHELL_HOME: Record<WorkerShell, string> = { gig: '/gig', medical: '/home' };

// 로그인이 필요한 의료 워커 셸 경로. 긱워커만 쓰는 사람이 오면 /gig 로 보낸다.
// /shifts /map /jobs 는 비로그인 둘러보기 페이지라 가드하지 않고, /workplace/join 은 초대 수락이라 JoinInvite 가 스스로 라우팅한다.
const MEDICAL_SHELL_PREFIXES = ['/home', '/applications', '/earnings', '/rewards', '/settings', '/notifications', '/workplace', '/workroom', '/chat', '/store/credits'];

export function isMedicalShellPath(path: string) {
  // Account deletion belongs to every worker, including gig-only accounts.
  if (path === '/settings/withdraw') return false;
  if (path.startsWith('/workplace/join')) return false;
  return MEDICAL_SHELL_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

type FacilityRelation = { id?: string; name?: string | null };
type StaffLinkRelation = { id?: string; status?: string | null; worker_kind?: string | null; facilities?: FacilityRelation | FacilityRelation[] | null };

export function facilityOfLink(row: unknown): FacilityRelation | null {
  const facilities = (row as StaffLinkRelation)?.facilities;
  return (Array.isArray(facilities) ? facilities[0] : facilities) ?? null;
}

// 연결 행의 근무자 종류. 값이 없으면(옛 캐시·예상 밖 행) 직원으로 본다 — 긱 셸로 잘못 보내는 것보다 안전하다.
export function kindOfLink(row: unknown): WorkerKind {
  return (row as StaffLinkRelation)?.worker_kind === GIG_KIND ? 'gig' : 'staff';
}

export function getLinkKinds(rows: unknown[] | null | undefined): WorkerKind[] {
  return (rows ?? []).map(kindOfLink);
}

export function isGigKind(kind: string | null | undefined) {
  return kind === GIG_KIND;
}

export function isGigLink(row: unknown) {
  return kindOfLink(row) === 'gig';
}

export function isGigworkerDemoEmail(email: string | null | undefined) {
  return email?.toLowerCase() === GIGWORKER_DEMO_EMAIL;
}

export function hasGigworkerLink(kinds: string[]) {
  return kinds.some(isGigKind);
}

// 'other' 는 근태 초대로 간편 가입한 사람의 직군이라 의료 워커라는 근거가 못 된다.
export function isMedicalRole(role: string | null | undefined) {
  return Boolean(role) && role !== 'other';
}

// 어딘가에 직원(staff)으로 연결돼 있는가. 종료된 직원 연결은 kinds 를 만들 때 이미 빠진다.
export function hasStaffLink(kinds: string[]) {
  return kinds.some((kind) => !isGigKind(kind));
}

// 의료 셸을 쓸 이유가 하나라도 있는가 — 어딘가에 직원(staff)으로 연결됐거나 의료 직군으로 등록했거나.
export function hasMedicalContext(kinds: string[], role: string | null | undefined) {
  return hasStaffLink(kinds) || isMedicalRole(role);
}

// 셸 이름(스위치·배지에 보이는 글자). 의료 셸은 같은 화면 묶음이지만 얼굴이 둘이다:
//   · 직원으로 연결된 사람(staffFirst) → '내 직장' — 출퇴근·휴가·급여가 먼저고 근무 찾기는 접어 둔다 (2026-11-10 치과 QA P1-12)
//   · 그 밖의 사람 → '공고 근무' (목록을 여는 메뉴는 '근무 찾기')
// 새 모드를 따로 만들지 않고 이 이름 하나로 갈린다. 화면은 loadWorkerShellContext().staffFirst 를 본다.
export type WorkerShellCopy = { label: string; detail: string };
export function workerShellCopy(shell: WorkerShell, staffFirst = false): WorkerShellCopy {
  if (shell === 'gig') return { label: '초대 근무', detail: '초대받은 근무 · 출퇴근' };
  return staffFirst
    ? { label: '내 직장', detail: '출퇴근 · 휴가 · 급여' }
    : { label: '공고 근무', detail: '병원·약국 공고 · 지원 · 출퇴근' };
}

export function getGigworkerModePreference() {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(GIGWORKER_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGigworkerModePreference(enabled: boolean) {
  if (typeof window === 'undefined') return;
  // 같은 값이면 아무 일도 하지 않는다 — 셸 가드가 화면마다 호출하므로, 여기서 캐시를 비우면 매 화면 이동이 재조회가 된다
  if (getGigworkerModePreference() === enabled) return;
  try {
    if (enabled) window.localStorage.setItem(GIGWORKER_MODE_KEY, '1');
    else window.localStorage.removeItem(GIGWORKER_MODE_KEY);
  } catch {
    // 저장이 막힌 브라우저에서도 셸 판단은 계속된다 (서버 데이터 기준으로 폴백)
  }
  window.dispatchEvent(new Event(WORKER_MODE_CHANGED_EVENT));
  invalidateWorkerShellContext();
}

// 마지막으로 쓴 셸을 기억한다. 두 제품을 다 쓰는 사람이 앱을 다시 열 때만 이 값이 쓰인다.
export function rememberWorkerShell(shell: WorkerShell) {
  setGigworkerModePreference(shell === 'gig');
}

// 셸 판정 규칙 (우선순위 순)
//   1. 긱 근무 연결이 없으면 항상 의료 셸
//   2. 긱 연결만 있고 의료 쪽 근거가 없으면 항상 긱 셸
//   3. 둘 다 있으면 마지막으로 쓴 셸
export function resolveWorkerShell(
  kinds: string[],
  role: string | null | undefined,
  preferred = getGigworkerModePreference(),
): WorkerShell {
  if (!hasGigworkerLink(kinds)) return 'medical';
  if (!hasMedicalContext(kinds, role)) return 'gig';
  return preferred ? 'gig' : 'medical';
}

export type WorkerShellContext = {
  user: User;
  role: string | null;
  kinds: WorkerKind[];
  hasGig: boolean;
  hasMedical: boolean;
  // 직원으로 연결된 사람 — 의료 셸에서 출퇴근·휴가·급여를 먼저 보여 준다
  staffFirst: boolean;
  shell: WorkerShell;
  // 알림·워크룸을 셸별로 나눌 때 쓴다 (facility_staff.id / facilities.id)
  gigStaffIds: string[];
  gigFacilityIds: string[];
};

// 캐시는 계정별이다. 같은 앱에서 계정을 바꾸면 이전 사람의 직원 연결(gigStaffIds)이 15초 동안 남아
// 알림·워크룸 분류가 틀어졌다(2026-12-21, 2판 01 검증 v2). 그래서
//   · 캐시에 계정 ID 를 같이 두고, 지금 계정과 다르면 쓰지 않는다(인수 있는 호출·없는 호출 모두)
//   · 로그아웃·계정 변경 알림(onAuthStateChange)이 오면 캐시를 버린다
type ContextCacheEntry = { userId: string; signal: AbortSignal; at: number; promise: Promise<WorkerShellContext | null> };
let contextCache: ContextCacheEntry | null = null;
const CONTEXT_TTL_MS = 15_000;

export function invalidateWorkerShellContext() {
  contextCache = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('atman:workplace-linked', invalidateWorkerShellContext);
  workerAccount(supabase).subscribe(invalidateWorkerShellContext);
}

async function fetchWorkerShellContext(user: User, read: WorkerRead): Promise<WorkerShellContext | null> {
  const { data: worker } = await workerQuery(read, supabase.from('workers').select('id,role').eq('auth_user_id', user.id).is('deleted_at', null).maybeSingle());
  // 내 연결만 — RLS 는 내가 관리하는 사업장의 직원 연결도 허용해서, 관리자를 겸하는 근무자에게 남의 연결이 섞였다(2026-12-21, 2판 01).
  // 근무자로 등록되지 않았으면 연결도 없다(남의 행으로 대신하지 않는다).
  // 종료된 긱 근무도 정산·지급 알림을 계속 볼 수 있어야 한다. 직원의 종료 관계는 셸 판단에서 제외한다.
  // facilities 임베드에 FK 힌트가 꼭 필요하다: gig_assignments·gig_bank_account_shares 가 두 테이블 모두를 참조해
  // PostgREST 가 다대다 경로로도 해석하기 때문 (힌트 없이 쓰면 'more than one relationship' 으로 조회 전체가 실패한다)
  const { data: staffLinks } = worker?.id
    ? await workerQuery(read, supabase.from('facility_staff').select('id,status,worker_kind,facilities!facility_id(id)').eq('worker_id', worker.id))
    : { data: [] as StaffLinkRelation[] };
  const links = ((staffLinks ?? []) as StaffLinkRelation[]).filter((link) => link.status !== 'ended' || isGigLink(link));
  const kinds = getLinkKinds(links);
  const role = worker?.role ?? null;
  const gigLinks = links.filter(isGigLink);
  const gigStaffIds = gigLinks.map((link) => link.id).filter((id): id is string => Boolean(id));
  const gigFacilityIds = [...new Set(gigLinks.map((link) => facilityOfLink(link)?.id).filter((id): id is string => Boolean(id)))];
  return {
    user,
    role,
    kinds,
    hasGig: hasGigworkerLink(kinds),
    hasMedical: hasMedicalContext(kinds, role),
    staffFirst: hasStaffLink(kinds),
    // 전용 긱 데모는 초대를 초기화해 아직 staff 연결이 없는 순간에도 /home 으로 새면 안 된다.
    shell: isGigworkerDemoEmail(user.email) ? 'gig' : resolveWorkerShell(kinds, role),
    gigStaffIds,
    gigFacilityIds,
  };
}

// 로그인한 워커의 셸 판단 재료를 한 번에 가져온다. 셸 안에서 화면을 옮길 때마다 다시 묻지 않도록 잠깐 캐시한다.
// 호출자가 전달한 사용자도 오래된 값일 수 있다. 진행 중인 캐시를 기다린 호출도 반환 직전에 확인한다.
export async function loadWorkerShellContext(knownUser?: User | null): Promise<WorkerShellContext | null> {
  const read = await workerAccount(supabase).begin();
  if (!read?.user || !read.current()) return null;
  const user = read.user;
  if (knownUser && knownUser.id !== user.id) return null;
  const now = Date.now();
  let cached = contextCache;
  if (!cached || cached.signal.aborted || cached.userId !== user.id || now - cached.at >= CONTEXT_TTL_MS) {
    const promise = fetchWorkerShellContext(user, read).catch((error) => {
      if (contextCache?.promise === promise) contextCache = null;
      if (error?.name === 'AbortError') return null;
      throw error;
    });
    cached = contextCache = { userId: user.id, signal: read.signal, at: now, promise };
  }
  const context = await cached.promise;
  return read.current() && await read.check() ? context : null;
}
