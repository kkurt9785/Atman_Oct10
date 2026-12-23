import Link from 'next/link';
import { DynamicQrPanel } from './DynamicQrPanel';
import { getFacilityProfile } from '@/lib/actions/facility';
import { getShop } from '@/lib/db/shop';
import { ManageBackLink } from '@/components/ManageBackLink';
import { AttendanceTabs } from '@/components/AttendanceTabs';
import { workerShellPaths } from '@/lib/facility-mode';
import { BetaGuide } from '@/components/BetaGuide';
import { isGuidePeriod } from '@/lib/db/guide';

import { attendanceLabel } from '@/lib/attendance-options';

export default async function AttendanceQrPage(){
  const [profile,shop]=await Promise.all([getFacilityProfile(),getShop()]);
  const workerOrigin=process.env.NEXT_PUBLIC_WORKER_WEB_URL
    ?? (process.env.NODE_ENV === 'production' ? 'https://itdot.co.kr' : 'http://localhost:3003');
  const facilityWord=shop?.facilityType==='pharmacy'?'약국':shop?.facilityType==='care_hospital'?'요양병원':shop?.mode==='gig'?'현장':shop?.facilityType==='small_hospital'?'병원·의원':'병원';
  // 긱워커 근무지의 QR 은 워커 앱의 긱 셸(/gig)로 연다. 의료 셸(/workplace)로 열면 긱워커는 다시 /gig 로 튕긴다.
  const workerPath=workerShellPaths(shop?.mode??'medical').attendance;
  const mode=profile?.attendance_mode??'gps_or_qr';
  const networkCount=profile?.allowed_ips?.length??0;
  const gpsEnabled=['gps','gps_qr','gps_or_qr'].includes(mode);
  // 위치가 오지 않으면 QR 보완 해제·강화 인증에서도 현장 QR을 사용할 수 있다.
  const qrEnabled=gpsEnabled||mode==='qr';
  const networkEnabled=mode==='network'||(networkCount>0&&['gps','gps_or_qr'].includes(mode));
  const showGuide=(gpsEnabled||qrEnabled)&&await isGuidePeriod();
  const guideSteps=[
    { text: mode==='gps'||(mode==='gps_or_qr'&&!profile?.qr_fallback_enabled)
      ? '근무자가 출근이나 퇴근 버튼을 1초간 누르면 위치를 확인해요.'
      : '근무자가 아래 QR을 찍고 근무자 앱에서 출근이나 퇴근 버튼을 1초간 눌러요.' },
    { text: mode==='gps_qr'
      ? '위치가 잡히면 위치와 QR을 함께 확인해요. 위치 동의를 철회했거나 위치가 잡히지 않으면 QR로 대신해요.'
      : gpsEnabled ? '위치 동의를 철회했거나 위치가 안 잡히면 현장 QR로 대신해요. QR은 60초마다 바뀌어요.'
      : 'QR은 60초마다 바뀌어요. 출퇴근 시간에는 이 화면을 띄워 두세요.' },
    { text: '찍힌 기록은 바로 확인할 수 있어요.', href: '/timesheet', cta: '오늘 근태 보기' },
  ];
  return <main className="px-4 pb-28">
    <ManageBackLink href={shop?.mode==='gig'?'/more':'/more/operations'} label={shop?.mode==='gig'?'관리':'인력 운영'} />
    <AttendanceTabs active="auth"/>
    <div className="mt-3 px-1"><p className="text-label font-bold text-primary">오늘 출퇴근을 한 곳에서</p><h1 className="text-display font-extrabold">출퇴근 인증센터</h1><p className="text-label text-sub mt-1">QR은 이 화면에 띄워두고, 위치·Wi-Fi 인증은 직원이 근무자 앱에서 출퇴근 버튼을 누르면 작동해요.</p></div>
    {showGuide&&<BetaGuide id="admin-attendance" className="mt-4" title="출퇴근은 이렇게 찍어요" steps={guideSteps} />}
    <section className="mt-4 rounded-2xl bg-ink p-4 text-white print:hidden">
      <div className="flex items-start justify-between gap-3"><div><p className="text-[0.8125rem] font-bold text-white/60">현재 운영 방식</p><p className="mt-1 text-[1rem] font-extrabold">{attendanceLabel(mode,profile?.qr_fallback_enabled??true)}</p></div><span className="shrink-0 rounded-full bg-emerald-400/20 px-2.5 py-1 text-[0.8125rem] font-bold text-emerald-200">사용 중</span></div>
      <div className="mt-3 flex gap-2"><Link href="/settings?section=attendance" className="flex h-11 flex-1 items-center justify-center rounded-lg bg-white/10 text-[0.75rem] font-bold">인증방식 변경</Link><Link href="/timesheet" className="flex h-11 flex-1 items-center justify-center rounded-lg bg-white text-[0.75rem] font-bold text-ink">오늘 근태 보기</Link></div>
    </section>
    {qrEnabled?<DynamicQrPanel workerOrigin={workerOrigin} workerPath={workerPath}/>:<section className="mt-5 rounded-2xl border border-line bg-white p-5 text-center print:hidden"><p className="text-title font-extrabold">동적 QR은 현재 사용 안 함</p><p className="mt-2 text-[0.75rem] leading-5 text-sub">현재 정책에서 QR을 사용하지 않아 QR 화면을 숨겼어요.</p><Link href="/settings?section=attendance" className="mt-3 inline-flex h-11 items-center rounded-xl bg-primary px-4 text-[0.75rem] font-bold text-white">QR 인증 켜기</Link></section>}
    <section className="mt-5 print:hidden">
      <div className="mb-3 flex items-end justify-between px-1"><div><h2 className="text-title font-extrabold">인증 방법</h2><p className="mt-1 text-[0.75rem] text-sub">현재 설정에서 쓸 수 있는 방법을 확인해 주세요.</p></div></div>
      <div className="space-y-2">
        <article className={`rounded-2xl border bg-white p-4 ${gpsEnabled?'border-primary/30':'border-line opacity-65'}`}><div className="flex gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-xl">📍</span><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><b className="text-[0.875rem]">위치 원터치</b><span className={`text-[0.8125rem] font-bold ${gpsEnabled?'text-success':'text-sub'}`}>{gpsEnabled?`사용 중 · ${profile?.gps_radius_meters??30}m`:'사용 안 함'}</span></div><p className="mt-1 text-[0.75rem] leading-5 text-sub">위치 인증을 쓰면 출근과 퇴근 버튼을 누른 순간에만 위치를 확인해요.</p></div></div></article>
        <article className={`rounded-2xl border bg-white p-4 ${qrEnabled?'border-primary/30':'border-line opacity-65'}`}><div className="flex gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/5 text-xl">▦</span><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><b className="text-[0.875rem]">동적 QR</b><span className={`text-[0.8125rem] font-bold ${qrEnabled?'text-success':'text-sub'}`}>{qrEnabled?'사용 중':'사용 안 함'}</span></div><p className="mt-1 text-[0.75rem] leading-5 text-sub">실내 GPS가 불안정할 때 카메라로 스캔해요. 60초마다 자동 갱신돼요.</p></div></div></article>
        <article className={`rounded-2xl border bg-white p-4 ${networkEnabled?'border-primary/30':'border-line opacity-65'}`}><div className="flex gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-xl">📡</span><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><b className="text-[0.875rem]">{facilityWord} Wi-Fi</b><span className={`text-[0.8125rem] font-bold ${networkEnabled?'text-success':'text-amber-600'}`}>{networkEnabled?`사용 중 · ${networkCount}개`:'등록 필요'}</span></div><p className="mt-1 text-[0.75rem] leading-5 text-sub">등록된 {facilityWord} Wi-Fi에서 근무자 앱의 출퇴근 버튼을 누르면 인증해요.</p>{!networkCount&&<Link href="/settings?section=attendance" className="mt-2 inline-block text-[0.75rem] font-bold text-primary">현재 Wi-Fi 등록하기 →</Link>}</div></div></article>
      </div>
      <details className="mt-3 rounded-xl bg-bg p-3"><summary className="cursor-pointer text-[0.75rem] font-bold text-sub">관리자가 직접 처리하는 건 언제 쓰나요?</summary><p className="mt-2 text-[0.75rem] leading-5 text-sub">위치·QR·Wi-Fi가 모두 안 될 때만, 오늘 근태 화면에서 그 사람 카드의 [직접 처리]를 눌러 출근·퇴근을 넣어 주세요. 누가 언제 처리했는지 기록에 남아요.</p></details>
    </section>
    <Link href="/timesheet" className="mt-4 h-12 rounded-xl border border-line bg-white flex items-center justify-center font-bold print:hidden">오늘 근태로 돌아가기</Link>
  </main>;
}
