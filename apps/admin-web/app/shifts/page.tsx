import Link from 'next/link';
import { getShifts, getExpiredOpenShifts, ShiftRow } from '@/lib/db/shifts';
import { Card } from '@/components/ui';
import { won, formatDate } from '@/lib/format';
import { CancelButton } from './CancelButton';
import { ExpiredShiftBanner } from './ExpiredShiftBanner';
import { OperationsFlow } from '@/components/OperationsFlow';
import { toneOf } from '@/brand-palette';

const ROLE_LABEL: Record<string, string> = { rn: '간호사', na: '간호조무사', dental_hygienist: '치과위생사', pharmacist: '약사', pharmacy_staff: '약국 전산·사무직', any: '무관' };

const STATUS_STYLE: Record<string, string> = {
  open:        'bg-info-light text-info',
  matched:     'bg-success-light text-success',
  in_progress: toneOf('working'), // 두 앱 공통 표: 근무 중 = 파랑
  completed:   toneOf('completed'),
  cancelled:   toneOf('cancelled'),
};
const STATUS_LABEL: Record<string, string> = {
  open:        '모집 중',
  matched:     '채용 확정',
  in_progress: '근무 중',
  completed:   '완료',
  cancelled:   '취소됨',
};

function ShiftCard({ s }: { s: ShiftRow }) {
  const timeRange = `${s.start_time.slice(0, 5)} – ${s.end_time.slice(0, 5)}`;
  const isCancellable = s.status === 'open' || s.status === 'matched';

  return (
    <Card className="mb-3 shadow-sm">
      <div className="flex items-start justify-between mb-2">
        <div className="min-w-0 flex-1">
          <p className="text-label text-sub">{formatDate(s.shift_date)} · {ROLE_LABEL[s.required_role]}</p>
          <p className="text-title font-bold text-ink mt-0.5"><span className="whitespace-nowrap">{timeRange}</span>{s.is_overnight && <span className="ml-1 whitespace-nowrap text-label font-bold text-sub">(익일)</span>}</p>
        </div>
        <div className="flex items-center gap-2 ml-3 flex-shrink-0">
          <span className={`whitespace-nowrap text-label font-bold px-3 py-1 rounded-full ${STATUS_STYLE[s.status]}`}>
            {STATUS_LABEL[s.status]}
          </span>
          {isCancellable && <CancelButton shiftId={s.id} matched={s.status === 'matched'} />}
        </div>
      </div>
      {s.department && (
        <p className="text-label text-sub mb-1">{s.department}</p>
      )}
      {s.audience === 'targeted' && <p className="mb-1 inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-[0.8125rem] font-extrabold text-primary">요청받은 분만 보는 결원 근무</p>}
      <p className="text-body text-ink line-clamp-2">{s.description}</p>
      <div className="mt-3 pt-3 border-t border-line">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label text-sub">{s.hourly_wage.toLocaleString('ko-KR')}원/시간</span>
          <span className="text-body font-extrabold text-primary">{won(s.estimated_total_pay)}</span>
        </div>
        {s.status !== 'cancelled' && (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            {s.status === 'open' && s.audience !== 'invited' ? (
              <Link href={`/vacancy?shift=${s.id}`} className="inline-flex min-h-11 items-center gap-1.5 text-[0.75rem] font-bold text-primary">
                <span>사람 골라 요청</span>
                <span className="font-medium text-sub">· 먼저 수락하면 확정돼요</span>
              </Link>
            ) : <span />}
            <Link href={`/shifts/new?copy=${s.id}`} className="inline-flex min-h-11 items-center px-1.5 text-[0.75rem] font-bold text-sub">조건 복사</Link>
          </div>
        )}
      </div>
    </Card>
  );
}

export default async function ShiftsPage({ searchParams }: { searchParams: Promise<{ cancelled?: string }> }) {
  const [shifts, expiredShifts, params] = await Promise.all([getShifts(), getExpiredOpenShifts(), searchParams]);

  return (
    <main className="px-4 pb-24">
      {params.cancelled === '1' && <p role="status" className="mt-3 rounded-xl border border-success/30 bg-success-light px-4 py-3 text-[0.8125rem] font-bold text-success">공고를 취소하고 지원자·확정 근무자에게 알렸어요.</p>}
      <div className="flex items-center justify-between px-1 mt-2 mb-2">
        <h1 className="text-display font-extrabold text-ink">공고</h1>
        <Link
          href="/shifts/new"
          className="flex items-center gap-1.5 bg-primary text-white text-body font-bold px-4 py-2.5 rounded-xl active:opacity-90"
        >
          <span className="text-xl leading-none">+</span>
          <span>새 공고</span>
        </Link>
      </div>
      <div className="flex justify-end mb-1 px-1">
        <Link href="/operations" className="flex min-h-11 items-center text-label font-bold text-primary">반복 일정·미충원 관리 →</Link>
      </div>
      <div className="mb-4"><OperationsFlow active="recruit"/></div>

      <ExpiredShiftBanner shifts={expiredShifts} />

      {shifts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 gap-3">
          <span className="text-5xl">📋</span>
          <p className="text-title font-bold text-ink">올린 공고가 없어요</p>
          <p className="text-body text-sub text-center">새 공고를 올리면<br />자동으로 근무자에게 알림이 가요</p>
          <Link
            href="/shifts/new"
            className="mt-3 flex items-center justify-center min-h-tap rounded-xl bg-primary text-white text-body font-bold px-8 active:opacity-90"
          >
            첫 공고 올리기
          </Link>
        </div>
      ) : (
        shifts.map((s) => <ShiftCard key={s.id} s={s} />)
      )}
    </main>
  );
}
