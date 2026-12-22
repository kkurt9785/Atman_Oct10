import Link from 'next/link';
import { getShop } from '@/lib/db/shop';
import { getRepeatInvite } from '@/lib/db/repeat-invite';
import NewShiftForm from './NewShiftForm';
import { adminClient } from '@/lib/supabase';
import { getCurrentFacilityId } from '@/lib/facility';
import { OperationsFlow } from '@/components/OperationsFlow';
import { publicPostingBlockReason, type PostingFacility } from '@/lib/posting-gate';
import { getAdminContext } from '@/lib/admin-auth';
import { getWorkerNotes } from '@/lib/db/worker-notes';

export default async function NewShiftPage({searchParams}:{searchParams:Promise<{copy?:string;workerId?:string;workerName?:string}>}) {
  const {copy:requestedCopy,workerId,workerName}=await searchParams;
  const privateRequest = workerId !== undefined || workerName !== undefined;
  const [shop,facilityId]=await Promise.all([getShop(),getCurrentFacilityId()]);
  const sb=adminClient();
  let query=!privateRequest&&sb&&facilityId?sb.from('shifts')
    .select('required_role,start_time,end_time,hourly_wage,description,department,notes')
    .eq('facility_id',facilityId).neq('status','cancelled'):null;
  if(query)query=requestedCopy?query.eq('id',requestedCopy):query.order('created_at',{ascending:false});
  // 국세청 휴업·폐업·미확인 사업장은 끝까지 채운 뒤에야 막혔다(2026-11-05 QA) — 들어올 때 같은 판정(posting-gate)으로 먼저 알린다.
  // '*' 로 읽어 게재 판정에 쓰는 컬럼이 늘어도 조회가 깨지지 않게 한다. 조회 실패는 막지 않고 등록 때 서버가 다시 판정한다
  const [{data:recent},{data:gateFacility,error:gateError}]=await Promise.all([
    query?query.limit(1).maybeSingle():Promise.resolve({data:null}),
    sb&&facilityId?sb.from('facilities').select('*').eq('id',facilityId).maybeSingle():Promise.resolve({data:null,error:null}),
  ]);
  const postingBlocked=gateFacility&&!gateError?publicPostingBlockReason(gateFacility as PostingFacility):null;
  const ntsBlocked=['closed','suspended','unknown'].includes(String((gateFacility as PostingFacility|null)?.business_status??''));
  if (shop && shop.approvedAt === null && shop.registrationSource.startsWith('self_')) {
    return <main className="px-4 pt-2"><OperationsFlow active="recruit" compact/>
      <section className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-5">
        <p className="text-[0.9375rem] font-bold text-amber-800">사업장 확인이 끝나면 공고를 올릴 수 있어요</p>
        <p className="mt-2 text-[0.8125rem] leading-5 text-amber-700">잇닿이 사업장 정보를 확인하는 중이에요(보통 1영업일). 그동안 직원 등록과 출퇴근 인증 설정을 먼저 해두면 확인 즉시 모집을 시작할 수 있어요.</p>
        <div className="mt-4 flex gap-2">
          <Link href="/staff" className="h-11 flex-1 rounded-xl bg-primary text-center text-[0.875rem] font-bold leading-[44px] text-white">직원 등록하기</Link>
          {!shop.brnSubmitted && !shop.brnDocumentPath && <Link href="/settings?section=brn" className="h-11 flex-1 rounded-xl border border-amber-300 bg-white text-center text-[0.875rem] font-bold leading-[44px] text-amber-800">사업자 서류 올리기</Link>}
        </div>
      </section></main>;
  }
  if (postingBlocked) {
    return <main className="px-4 pt-2"><OperationsFlow active="recruit" compact/>
      <section role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-5">
        <p className="text-[0.9375rem] font-bold text-red-700">지금은 공고를 올릴 수 없어요</p>
        <p className="mt-2 text-[0.8125rem] leading-5 text-red-700">{postingBlocked}</p>
        <div className="mt-4 flex gap-2">
          {ntsBlocked
            ? <Link href="/settings?section=brn" className="flex h-11 flex-1 items-center justify-center rounded-xl bg-red-600 text-[0.875rem] font-bold text-white">사업자 서류 확인</Link>
            : <a href="tel:01090455699" className="flex h-11 flex-1 items-center justify-center rounded-xl bg-red-600 text-[0.875rem] font-bold text-white">고객센터 전화 문의</a>}
          <Link href="/staff" className="flex h-11 flex-1 items-center justify-center rounded-xl border border-red-200 bg-white text-[0.875rem] font-bold text-red-700">직원 관리로</Link>
        </div>
      </section></main>;
  }
  const invite = privateRequest && typeof workerId === 'string' && shop?.mode === 'medical'
    ? await getRepeatInvite(workerId).catch(() => null) : null;
  if (privateRequest && (!invite || invite.facilityId !== facilityId)) {
    return <main className="p-5">
      <p role="alert" className="font-bold">요청할 근무자를 확인할 수 없어요. 근무 이력과 자격 상태를 확인해 주세요.</p>
      <Link href="/workforce" className="flex min-h-12 items-center font-bold text-primary">함께한 근무자 보기 →</Link>
    </main>;
  }
  // 다시 요청할 때 우리 메모를 읽기 전용으로 위에 보여 준다(고리 2차 ②). owner·operator 만 읽힌다(RLS) — 그 밖이면 숨김
  const context = invite ? await getAdminContext().catch(() => null) : null;
  const inviteNote = invite && context && facilityId && ['owner','operator'].includes(context.accessRole)
    ? (await getWorkerNotes(context.accessToken, facilityId, [invite.id]).catch(() => null))?.get(invite.id) ?? null : null;
  return <><div className="px-4 pt-2"><OperationsFlow active="recruit" compact/>{inviteNote && <p className="mt-3 rounded-xl bg-bg px-3 py-2 text-label text-ink"><b className="mr-1 text-sub">우리 메모</b>{inviteNote}</p>}</div><NewShiftForm key={JSON.stringify([facilityId,invite?.id,requestedCopy])} invitedWorker={invite} facilityType={shop?.facilityType ?? 'clinic'} recentShift={recent as any} copiedShift={Boolean(requestedCopy&&recent)} /></>;
}
