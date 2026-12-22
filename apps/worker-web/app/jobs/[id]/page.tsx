import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { roleToneOf } from '@/brand-palette';
import { estimatedShiftPay, overlapsNightPremium } from '@/lib/shared/gig-pay/shift-pay';
import {
  getPublicShift, getPublicShiftFlags, roleLabel, facilityLabel, formatDate, hhmm, shiftHours,
} from '@/lib/public-jobs';
import { PublicJobApplyLink } from './PublicJobApplyLink';

export const revalidate = 300;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const shift = await getPublicShift(id);
  if (!shift) return { title: '공고를 찾을 수 없어요 | 잇닿' };

  const title = `${shift.region ? `${shift.region} ` : ''}${roleLabel(shift.required_role)} 대타 — ${formatDate(shift.shift_date)} | 잇닿`;
  const description = `${shift.facility_name}(${facilityLabel(shift.facility_type)}) ${formatDate(shift.shift_date)} ${hhmm(shift.start_time)}~${hhmm(shift.end_time)} 근무, 시급 ${shift.hourly_wage.toLocaleString('ko-KR')}원. 임금은 사업장 직접 지급, 채용 수수료 없음.`;
  return {
    title,
    description,
    alternates: { canonical: `https://itdot.co.kr/jobs/${id}` },
    openGraph: { title, description, url: `https://itdot.co.kr/jobs/${id}`, type: 'article' },
    robots: { index: true, follow: true },
  };
}

export default async function PublicJobDetail({ params }: Props) {
  const { id } = await params;
  const shift = await getPublicShift(id);
  if (!shift) notFound();
  const flags = await getPublicShiftFlags(id);

  const hours = shiftHours(shift.start_time, shift.end_time);
  // 사장님 앱과 같은 식(휴게 차감). DB 값이 있으면 그대로, 없을 때만 계산
  const pay = shift.estimated_total_pay ?? estimatedShiftPay(shift.start_time, shift.end_time, shift.hourly_wage) ?? Math.round(shift.hourly_wage * hours);
  const datePosted = new Date(Date.parse(shift.created_at) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // 구글 구인정보 리치결과용 구조화 데이터
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: `${roleLabel(shift.required_role)} 단기 근무`,
    description:
      shift.description ??
      `${shift.facility_name} ${formatDate(shift.shift_date)} ${hhmm(shift.start_time)}~${hhmm(shift.end_time)} 근무`,
    datePosted,
    validThrough: `${shift.shift_date}T23:59:59+09:00`,
    employmentType: 'PART_TIME',
    hiringOrganization: {
      '@type': 'Organization',
      name: shift.facility_name,
    },
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: shift.region ?? '대한민국',
        addressCountry: 'KR',
      },
    },
    baseSalary: {
      '@type': 'MonetaryAmount',
      currency: 'KRW',
      value: { '@type': 'QuantitativeValue', value: shift.hourly_wage, unitText: 'HOUR' },
    },
  };

  return (
    <main className="min-h-screen bg-white px-5 pb-24 pt-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Link href="/jobs" className="text-[13px] font-bold text-sub">
        ← 공고 목록
      </Link>

      <span className={`mt-5 inline-block rounded-full px-3 py-1 text-[12px] font-bold ${roleToneOf(shift.required_role)}`}>
        {roleLabel(shift.required_role)}
      </span>
      <h1 className="mt-3 text-[22px] font-extrabold leading-7 text-ink letter-tight">
        {shift.facility_name}
      </h1>
      <p className="mt-1 text-[13px] text-tertiary">
        {facilityLabel(shift.facility_type)}
        {shift.region ? ` · ${shift.region}` : ''}
        {shift.department ? ` · ${shift.department}` : ''}
      </p>

      <dl className="mt-6 divide-y divide-line rounded-card border border-line">
        <div className="flex items-center justify-between px-4 py-3">
          <dt className="text-[13px] text-sub">근무일</dt>
          <dd className="text-[14px] font-bold text-ink">{formatDate(shift.shift_date)}</dd>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <dt className="text-[13px] text-sub">근무시간</dt>
          <dd className="text-[14px] font-bold text-ink">
            {hhmm(shift.start_time)}~{hhmm(shift.end_time)} ({hours}시간)
          </dd>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <dt className="text-[13px] text-sub">시급</dt>
          <dd className="text-[14px] font-extrabold text-primary">
            {shift.hourly_wage.toLocaleString('ko-KR')}원
          </dd>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <dt className="text-[13px] text-sub">세전 예상액</dt>
          <dd className="text-[14px] font-bold text-ink">{pay.toLocaleString('ko-KR')}원</dd>
        </div>
      </dl>
      {overlapsNightPremium(shift.start_time, shift.end_time) && <p className="mt-2 px-1 text-[12px] leading-5 text-sub">밤 10시~아침 6시에 일한 시간은 5인 이상 사업장이면 정산 때 50%가 더해져요. 세전 예상액에는 빠져 있어요.</p>}

      {(flags?.wage_arrears || flags?.industrial_accident) && (
        <section className="mt-4 space-y-2" aria-label="구인자 공표 정보">
          {flags?.wage_arrears && <p className="rounded-card bg-amber-50 p-3 text-[13px] font-bold leading-5 text-amber-800">고용노동부가 임금체불 사업주 명단을 공개 중인 사업장이에요. 지원 전 근무 조건과 지급 방식을 꼭 확인해 주세요.</p>}
          {flags?.industrial_accident && <p className="rounded-card bg-amber-50 p-3 text-[13px] font-bold leading-5 text-amber-800">최근 3년 산업재해 발생건수가 공표된 사업장이에요.</p>}
        </section>
      )}

      {shift.description && (
        <section className="mt-6">
          <h2 className="text-[15px] font-bold text-ink">근무 내용</h2>
          <p className="mt-2 whitespace-pre-line text-[14px] leading-6 text-sub">
            {shift.description}
          </p>
        </section>
      )}

      <p className="mt-6 rounded-card bg-bg p-4 text-[12px] leading-5 text-sub">
        사업장이 근무자에게 임금을 직접 지급해요. 잇닿은 채용 성사에 따른 수수료를 받지
        않아요. 지원할 공고는 근무자가 직접 고르고, 채용 여부는 사업장이 결정해요.
        공고 내용이 사실과 다르면 로그인 후 공고의 사업장 정보에서 신고할 수 있어요.
      </p>

      <div className="fixed inset-x-0 bottom-0 mx-auto max-w-app border-t border-line bg-white px-5 py-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <PublicJobApplyLink shiftId={shift.id}/>
      </div>
    </main>
  );
}
