import Link from 'next/link';
import { Card } from '@/components/ui';
import { getWorkforcePool } from '@/lib/db/workforce';
import { hours, formatShortDate } from '@/lib/format';
import { getAdminContext } from '@/lib/admin-auth';
import { getShop } from '@/lib/db/shop';
import { redirect } from 'next/navigation';
import { ManageBackLink } from '@/components/ManageBackLink';
import { facilityTypeLabel } from '@/lib/facility-label';
import { ROLE_FULL_LABEL } from '@/lib/constants';
import { roleToneOf } from '@/brand-palette';
import { getWorkerNotes } from '@/lib/db/worker-notes';
import { WorkerNote } from './WorkerNote';

const ROLE_LABEL = ROLE_FULL_LABEL;
const CREDENTIAL_STYLE = {
  valid: 'bg-success-light text-success',
  expiring: 'bg-amber-100 text-amber-700',
  expired: 'bg-red-50 text-red-600',
  missing: 'bg-line text-sub',
  unknown: 'bg-amber-100 text-amber-700',
} as const;
const CREDENTIAL_LABEL = { valid: '서류 유효', expiring: '30일 내 만료', expired: '만료 서류 확인', missing: '만료정보 없음', unknown: '서류 확인 불가' } as const;

export default async function WorkforcePage() {
  const context = await getAdminContext();
  if (!context || context.accessRole === 'sales') {
    return <main className="px-4"><Card className="mt-8 py-10 text-center"><p className="text-body font-bold">인력 운영 권한이 필요해요</p><p className="text-label text-sub mt-2">사업장 소유자 또는 운영 담당자에게 요청해 주세요.</p></Card></main>;
  }
  const [poolResult,shop] = await Promise.all([getWorkforcePool().then(members => ({ members, failed: false })).catch(() => ({ members: [], failed: true })),getShop()]);
  if (shop?.mode === 'gig') redirect('/');
  if (poolResult.failed) return <main className="px-4 pb-28"><ManageBackLink href="/more/operations" label="인력 운영" /><Card className="mt-5 py-8 text-center"><h1 className="text-title font-bold">근무 이력을 불러오지 못했어요</h1><p role="alert" className="mt-2 text-label text-sub">기존 근무 이력은 변경되지 않았어요. 잠시 후 다시 확인해 주세요.</p><a href="/workforce" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 font-bold text-white">다시 불러오기</a></Card></main>;
  const members = poolResult.members;
  // 메모는 owner·operator 만(RLS·화면 둘 다 — super 는 숨김). 표가 없거나 읽기 실패면 null → 메모 줄을 숨긴다(고리 2차 ②)
  const canNote = context.accessRole === 'owner' || context.accessRole === 'operator';
  const notes = canNote && members.length > 0 ? await getWorkerNotes(context.accessToken, context.facilityId).catch(() => null) : null;
  const facilityWord=facilityTypeLabel(shop?.facilityType);
  const active = members.filter((member) => member.status === 'active' && !member.credentialBlocked);
  const needsAttention = members.filter((member) => member.credentialStatus === 'expired' || member.credentialStatus === 'expiring');

  return (
    <main className="px-4 pb-28">
      <ManageBackLink href="/more/operations" label="인력 운영" />
      <div className="mt-3 mb-5 px-1">
        <p className="text-label font-bold text-primary">우리 {facilityWord} 근무 이력</p>
        <h1 className="text-display font-extrabold text-ink mt-1">함께한 근무자</h1>
        <p className="text-label text-sub mt-2 leading-5">함께 근무를 마친 사람이 여기에 보여요. 공개 공고 없이도 이 근무자에게 다시 요청할 수 있어요.</p>
      </div>

      {members.some(member => member.credentialStatus === 'unknown') && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4 text-label text-amber-800">서류 상태를 확인하지 못해 지금은 근무를 다시 요청할 수 없어요. <a href="/workforce" className="font-bold underline">다시 확인하기</a></p>}

      <div className="grid grid-cols-3 gap-2 mb-5">
        <Card className="p-3"><p className="text-[0.8125rem] text-sub">전체</p><p className="text-title font-extrabold mt-1">{members.length}명</p></Card>
        <Card className="p-3"><p className="text-[0.8125rem] text-sub">초대 가능</p><p className="text-title font-extrabold text-primary mt-1">{active.length}명</p></Card>
        <Card className="p-3"><p className="text-[0.8125rem] text-sub">자격 확인</p><p className={`text-title font-extrabold mt-1 ${needsAttention.length>0?'text-warn':'text-ink'}`}>{needsAttention.length}건</p></Card>
      </div>

      {members.length === 0 ? (
        <Card className="py-10 text-center">
          <p className="text-title font-bold text-ink">아직 함께한 근무자가 없어요</p>
          <p className="text-label text-sub mt-2 leading-5">첫 근무가 완료되면 이곳에 자동으로 쌓이고,<br />다음 근무를 바로 요청할 수 있어요.</p>
          <Link href="/shifts/new" className="inline-flex mt-5 h-11 px-5 items-center rounded-xl bg-primary text-white text-label font-bold">첫 근무자 모집하기</Link>
        </Card>
      ) : (
        <div className="space-y-3">
          {members.map((member) => {
            const inviteHref = `/shifts/new?workerId=${encodeURIComponent(member.workerId)}`;
            return (
              <Card key={member.poolId} className="shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-body font-extrabold text-ink">{member.name}</p>
                      <span className={`text-[0.8125rem] font-bold rounded-full px-2 py-0.5 ${roleToneOf(member.role)}`}>{ROLE_LABEL[member.role]}</span>
                    </div>
                    <p className="text-label text-sub mt-1">완료 {member.completedShiftCount}회{member.totalWorkedMinutes>0?` · 누적 ${hours(member.totalWorkedMinutes)}`:''}</p>
                    {member.lastWorkedAt && <p className="text-[0.8125rem] text-sub mt-1">최근 근무 {formatShortDate(member.lastWorkedAt)}</p>}
                  </div>
                  <span className={`shrink-0 text-[0.8125rem] font-bold rounded-full px-2.5 py-1 ${CREDENTIAL_STYLE[member.credentialStatus]}`}>
                    {CREDENTIAL_LABEL[member.credentialStatus]}
                  </span>
                </div>

                {member.credentialExpiresAt && (
                  <p className="mt-3 rounded-xl bg-bg px-3 py-2 text-label text-sub">
                    {member.credentialLabel} 유효기간 · <b className="text-ink">{member.credentialExpiresAt}</b>
                  </p>
                )}
                {(member.experienceYears || member.departmentTags.length > 0) && (
                  <p className="text-label text-sub mt-3">
                    {[member.experienceYears, ...member.departmentTags.slice(0, 3)].filter(Boolean).join(' · ')}
                  </p>
                )}

                {canNote && notes && <WorkerNote workerId={member.workerId} workerName={member.name} initialNote={notes.get(member.workerId) ?? ''} />}

                <Link
                  href={inviteHref}
                  tabIndex={member.status !== 'active' || member.credentialBlocked ? -1 : undefined}
                  aria-disabled={member.status !== 'active' || member.credentialBlocked}
                  className={`mt-4 h-11 rounded-xl flex items-center justify-center text-label font-extrabold ${member.status === 'active' && !member.credentialBlocked ? 'bg-primary text-white' : 'bg-line text-sub pointer-events-none'}`}
                >
                  {member.credentialStatus === 'unknown' ? '서류 확인 후 요청 가능' : member.credentialBlocked ? '자격 갱신 후 요청 가능' : '다시 요청하기'}
                </Link>
                {member.status === 'active' && !member.credentialBlocked && (
                  <p className="mt-1.5 text-center text-[0.8125rem] text-sub">수락하면 한 번 더 확정해요</p>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </main>
  );
}
