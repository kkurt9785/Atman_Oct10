'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { acceptApplication, rejectApplication } from './actions';
import type { Applicant } from '@/lib/db/applications';
import { won } from '@/lib/format';
import { kstDateTime } from '@/lib/date';
import { roleToneOf } from '@/brand-palette';

// 깎기 9(12/22): 'RN'·'NA' 약어 → 근무자 앱과 같은 직군 이름(lib/constants ROLE_FULL_LABEL 과 같은 말)
const ROLE_LABEL: Record<string, string> = { rn: '간호사', na: '간호조무사', dental_hygienist: '치과위생사', pharmacist: '약사', pharmacy_staff: '약국 전산·사무직' };

function km(m: number | null) {
  if (m == null) return null;
  return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`;
}

export function ApplicantCard({
  applicant,
  shiftId,
  estimatedPay,
  shiftDate,
  startTime,
  endTime,
  requiredRole,
  disabled,
}: {
  applicant: Applicant;
  shiftId: string;
  estimatedPay: number;
  shiftDate: string;
  startTime: string;
  endTime: string;
  requiredRole: string;
  disabled: boolean;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState<'accept' | 'reject' | null>(null);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [credentialVerificationMethod, setCredentialVerificationMethod] = useState('original_document');
  const [actionError, setActionError] = useState('');

  function openAcceptConfirm() {
    // 이미 확인된 지원(사업장 확인·플랫폼 확인)은 확인 RPC 를 다시 부르지 않는다 — 감사로그가 중복된다(needsFacilityCredentialCheck 가 false)
    setCredentialVerificationMethod('original_document');
    setActionError('');
    setConfirmOpen(true);
  }

  async function handleAccept() {
    setLoading('accept');
    setActionError('');
    try {
      const result = await acceptApplication(
        applicant.applicationId, shiftId, applicant.workerId,
        needsFacilityCredentialCheck,
        credentialVerificationMethod,
      );
      if (!result.ok) {
        setActionError(result.message);
        return;
      }
      setConfirmOpen(false);
      router.refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '수락 처리에 실패했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setLoading(null);
    }
  }

  async function handleReject() {
    setLoading('reject');
    setActionError('');
    try {
      const result = await rejectApplication(applicant.applicationId);
      if (result && result.ok === false) {
        setActionError(result.message);
        return;
      }
      router.refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '거절 처리에 실패했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setLoading(null);
    }
  }

  const hasLicense = applicant.licenseNumber || applicant.licensePhotoUrl;
  const hasProfile = hasLicense || applicant.experienceYears || applicant.lastWorkplace || applicant.departmentTags?.length;
  // 서버가 기록한 검토 상태를 우선 신뢰한다. 다른 관리자가 이미 확인했다면 재확인을 요구하지 않는다
  // (중복 확인은 감사로그를 중복 생성한다).
  const alreadyConfirmed = applicant.credentialReviewStatus === 'facility_confirmed'
    || applicant.credentialReviewStatus === 'platform_verified';
  const needsFacilityCredentialCheck = (applicant.role === 'rn' || applicant.role === 'na' || applicant.role === 'pharmacist')
    && applicant.verificationStatus !== 'approved'
    && !alreadyConfirmed;
  const verificationMethodLabel: Record<string, string> = {
    original_document: '원본 확인',
    official_lookup: '공식 조회',
    internal_hr_process: '병원 내부 절차',
  };

  const confirmedAt = alreadyConfirmed && applicant.credentialConfirmedAt
    ? new Date(applicant.credentialConfirmedAt) : null;
  const method = alreadyConfirmed && verificationMethodLabel[applicant.credentialVerificationMethod ?? ''];
  const hasTime = confirmedAt && Number.isFinite(confirmedAt.getTime());

  return (
    <div className="py-4 px-5">
      {actionError && (
        <p role="alert" className="mb-2 rounded-xl bg-red-50 text-red-600 text-[0.8125rem] font-bold px-3 py-2">{actionError}</p>
      )}
      {/* 상단: 이름 + 역할 + 거리 + 버튼 */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-bg flex items-center justify-center text-xl flex-shrink-0">👤</div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[0.9375rem] font-bold text-ink">{applicant.name}</span>
              {applicant.isDemo && (
                <span className="text-[0.8125rem] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded">
                  시연
                </span>
              )}
              <span className={`text-[0.8125rem] font-bold px-2 py-0.5 rounded-full ${roleToneOf(applicant.role)}`}>
                {ROLE_LABEL[applicant.role] ?? applicant.role}
              </span>
              {/* 인증 표시는 하나만 — 예전엔 '✓인증'과 '✓ 사업장 확인 · 완료'가 함께 붙었다. 필터 이름(자격 확인 필요/완료)과 같은 말로 */}
              {needsFacilityCredentialCheck
                ? <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[0.8125rem] font-bold text-amber-700">자격 확인 필요</span>
                : (alreadyConfirmed || applicant.verificationStatus === 'approved') && <span className="whitespace-nowrap rounded-full bg-success-light px-2 py-0.5 text-[0.8125rem] font-bold text-success">✓ 자격 확인</span>}
            </div>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              {applicant.distanceMeters != null && (
                <span className="text-[0.8125rem] text-sub">{km(applicant.distanceMeters)}</span>
              )}

            </div>
          </div>
        </div>

        <div className="flex gap-2 flex-shrink-0 ml-2">
          <button
            onClick={handleReject}
            disabled={disabled || loading != null}
            className="h-11 px-4 rounded-lg border border-line text-sub text-[0.8125rem] font-semibold disabled:opacity-40 active:bg-bg"
          >
            {loading === 'reject' ? '...' : '거절'}
          </button>
          <button
            onClick={openAcceptConfirm}
            disabled={disabled || loading != null}
            aria-label={`${applicant.name} 지원 수락`}
            data-demo-target="accept-application"
            className="h-11 px-4 rounded-lg bg-primary text-white text-[0.8125rem] font-semibold disabled:opacity-40 active:opacity-80"
          >
            수락
          </button>
        </div>
      </div>

      {(method || hasTime) && (
        <p className="mt-2 flex flex-wrap gap-x-1 text-[0.8125rem] leading-5 text-sub">
          <span>{method || '자격 확인 시각'}</span>
          {hasTime && <time dateTime={confirmedAt.toISOString()}>
            {confirmedAt.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (한국 시간)
          </time>}
        </p>
      )}

      {/* 프로필 정보 */}
      {hasProfile && (
        <div className="mt-3 ml-[52px] flex flex-col gap-1.5">
          {/* 면허증 / 이력서 (사무직은 이력서가 license_photo_url에 저장됨) */}
          {hasLicense && (
            <div className="flex items-center gap-2">
              <span className="text-[0.8125rem] text-sub w-12 flex-shrink-0">{applicant.role === 'pharmacy_staff' ? '이력서' : '면허증'}</span>
              {applicant.licensePhotoUrl ? (
                <>
                  {/* 사진을 카드에 바로 보인다 — 전에는 '사진 보기'를 눌러 열고 닫아야 했다(2026-12-09, 자격 확인 7 → 3). 누르면 크게 */}
                  <button
                    type="button"
                    onClick={() => setLicenseOpen(true)}
                    aria-label={`${applicant.role === 'pharmacy_staff' ? '이력서' : '면허증'} 크게 보기`}
                    className="flex items-center gap-2 text-left"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={applicant.licensePhotoUrl} alt="" loading="lazy" className="h-16 w-24 rounded-lg border border-line bg-bg object-cover" />
                    <span className="text-[0.8125rem] font-semibold text-sub">{applicant.licenseNumber ? <>번호 <b className="text-ink">{applicant.licenseNumber}</b><br/></> : null}눌러서 크게 보기</span>
                  </button>
                  {licenseOpen && (
                    <div
                      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
                      onClick={() => setLicenseOpen(false)}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={applicant.licensePhotoUrl}
                        alt={applicant.role === 'pharmacy_staff' ? '이력서' : '면허증'}
                        className="max-w-full max-h-[80vh] rounded-xl object-contain"
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                  )}
                </>
              ) : (
                <span className="text-[0.8125rem] font-semibold text-ink">{applicant.licenseNumber}</span>
              )}
            </div>
          )}

          {/* 경력 + 최근 근무지 */}
          {(applicant.experienceYears || applicant.lastWorkplace) && (
            <div className="flex items-start gap-2">
              <span className="text-[0.8125rem] text-sub w-12 flex-shrink-0 pt-0.5">경력</span>
              <span className="text-[0.8125rem] text-ink">
                {[applicant.experienceYears, applicant.lastWorkplace].filter(Boolean).join(' · ')}
              </span>
            </div>
          )}

          {/* 부서 태그 */}
          {applicant.departmentTags && applicant.departmentTags.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[0.8125rem] text-sub w-12 flex-shrink-0">부서</span>
              <div className="flex flex-wrap gap-1">
                {applicant.departmentTags.map((tag) => (
                  <span key={tag} className="text-[0.8125rem] font-semibold bg-bg text-sub px-2 py-0.5 rounded-full">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 프로필 미등록 안내 */}
      {!hasProfile && (
        <p className="mt-2 ml-[52px] text-[0.8125rem] text-sub">프로필 카드 미등록</p>
      )}

      {confirmOpen && (
        <>
          <div className="fixed inset-0 bg-black/40 z-40" onClick={() => setConfirmOpen(false)} />
          <div className="fixed bottom-0 inset-x-0 mx-auto max-w-app bg-white rounded-t-3xl z-50 px-5 pt-6 pb-10">
            <div className="w-10 h-1 bg-line rounded-full mx-auto mb-5" />
            <p className="text-[1.25rem] font-extrabold text-ink">채용을 확정할까요?</p>
            <p className="text-[0.875rem] text-sub mt-1">
              확정하면 근무자에게 바로 알림이 가요.
            </p>

            <div className="bg-bg rounded-2xl p-4 mt-5 space-y-2">
              <div className="flex justify-between text-[0.8125rem]">
                <span className="text-sub">선택 근무자</span>
                <span className="font-bold text-ink">{applicant.name}</span>
              </div>
              <div className="flex justify-between text-[0.8125rem]">
                <span className="text-sub">사업장 직접 지급 예상액</span>
                <span className="font-bold text-primary">{won(estimatedPay)}</span>
              </div>
              <div className="flex justify-between gap-4 text-[0.8125rem]
              ">
                <span className="text-sub">근무 일정</span>
                <span className="text-right font-bold text-ink">{shiftDate} · {startTime.slice(0, 5)}–{endTime.slice(0, 5)}{endTime < startTime && ' (익일)'}</span>
              </div>
              <div className="flex justify-between text-[0.8125rem]">
                <span className="text-sub">직무</span>
                <span className="font-bold text-ink">{ROLE_LABEL[requiredRole] ?? requiredRole}</span>
              </div>
            </div>
            <p className="text-[0.8125rem] text-sub mt-3">잇닿 이용료는 이 임금과 별도로 월 이용료 청구서에 반영돼요.</p>

            {/* 깎기 9(12/22): 확정 직전에 보는 기록이라 펼치지 않아도 방식·시각이 보이게(1클릭 줄임). 관리자 ID 는 감사용이라 작게 접어 둔다 */}
            {alreadyConfirmed && (
              <section data-credential-record="1" aria-label="사업장 확인 기록" className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <p className="text-[0.8125rem] font-extrabold text-emerald-700">✓ 사업장 확인 기록</p>
                <p className="mt-1 text-[0.8125rem] leading-5 text-emerald-800">확인 방식: {verificationMethodLabel[applicant.credentialVerificationMethod ?? ''] ?? '기존 확인 기록'}</p>
                {/* 깎기 10(12/23): 기록이 비어 있는 줄(시각·관리자가 없을 때 '없음'이라 적던 줄)은 그리지 않는다 — 확정 직전에 읽을 것만 남김(표시만) */}
                {applicant.credentialConfirmedAt && <p className="text-[0.8125rem] leading-5 text-emerald-800">확인 시각: {kstDateTime(applicant.credentialConfirmedAt)}</p>}
                {applicant.credentialConfirmedBy && <details className="mt-1">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center text-[0.8125rem] font-bold text-emerald-700">확인한 관리자 보기</summary>
                  <p className="break-all text-[0.8125rem] leading-5 text-emerald-700">확인 관리자 ID: {applicant.credentialConfirmedBy}</p>
                </details>}
              </section>
            )}

            {/* 자격 확인과 채용 확정을 버튼 하나로(2026-12-09). 체크 칸을 따로 누르던 것을 버튼 문구가 대신한다 —
                누르면 '면접·채용 과정에서 자격을 확인했어요'와 확인 방법·관리자·시각이 감사 기록에 남는다(confirm_application_credential) */}
            {needsFacilityCredentialCheck && (
              <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-[0.875rem] font-bold text-ink">채용 전에 면허·자격을 확인해 주세요</p>
                <p className="mt-1 text-[0.8125rem] leading-5 text-sub">아래 버튼을 누르면 ‘면접·채용 과정에서 자격을 확인했어요’로 확인 방법·관리자·시각이 감사 기록에 남아요.</p>
                <label className="mt-3 block text-[0.8125rem] font-bold text-sub">확인 방법
                  <select value={credentialVerificationMethod} onChange={(event) => setCredentialVerificationMethod(event.target.value)} className="mt-1 h-11 w-full rounded-xl border border-amber-200 bg-white px-3 text-[0.8125rem] font-semibold text-ink">
                    <option value="original_document">원본 확인</option>
                    <option value="official_lookup">공식 조회</option>
                    <option value="internal_hr_process">병원 내부 절차</option>
                  </select>
                </label>
              </div>
            )}

            <div className="mt-5 flex flex-col gap-2">
                <button
                  onClick={handleAccept}
                  disabled={loading != null}
                  className="w-full h-14 bg-primary text-white text-[1rem] font-extrabold rounded-2xl disabled:opacity-50"
                >
                  {loading === 'accept' ? '확정 중...' : needsFacilityCredentialCheck ? '자격 확인하고 채용 확정' : '채용 확정하기'}
                </button>
              <button
                onClick={() => setConfirmOpen(false)}
                className="w-full h-12 text-[0.875rem] font-semibold text-sub"
              >
                닫기
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
