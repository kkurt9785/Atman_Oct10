import Link from 'next/link';
import { Card } from '@/components/ui';
import { missingCheckoutHref, MISSING_CHECKOUT_LIST_LIMIT, suggestedCheckOut, type MissingCheckout } from '@/lib/missing-checkouts';
import { localInput } from '@/lib/attendance-correction';
import { HistoryActionForm } from '@/app/attendance-history/HistoryActionForm';

// 위에서부터 이 수만큼은 이 카드에서 바로 퇴근시간을 넣는다(2026-12-09, 근태 정정 7 → 4). 나머지는 근태 기록으로 간다
const INLINE_LIMIT = 3;
const AUTO_REASON = '퇴근 기록 누락 보완';

const dateLabel = (ymd: string) =>
  new Date(`${ymd}T12:00:00+09:00`).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' });
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });

// 퇴근 가능 시간이 지나도록 퇴근 기록이 없는 근태 — 날짜와 상관없이 오래된 순으로 보여 준다(D2).
// 근무자는 더 이상 스스로 퇴근을 찍을 수 없어서, 퇴근시간을 넣어야 근무시간이 급여에 들어간다.
export function MissingCheckoutCard({ items, total }: { items: MissingCheckout[]; total: number }) {
  if (total === 0) return null;
  return (
    <Card className="mt-4 border border-amber-200 p-0 overflow-hidden" id="missing-checkout">
      <div className="bg-amber-50 px-4 py-3">
        <p className="text-[0.8125rem] font-bold text-amber-700">조치 필요 · 오래된 순</p>
        <h2 className="mt-0.5 text-body font-extrabold text-ink">퇴근 기록이 없는 근무 {total}건</h2>
        <p className="mt-1 text-[0.8125rem] leading-5 text-sub">퇴근 가능 시간이 지나 본인이 더 찍을 수 없어요. 퇴근시간을 넣어야 근무시간이 급여에 반영돼요.</p>
      </div>
      <ul className="divide-y divide-line">
        {items.map((row, index) => index < INLINE_LIMIT ? (
          // 예정 퇴근 시각을 미리 채운 퇴근 칸 + 저장 — 근태 내역으로 가서 '기록 수정'을 펼치고 사유를 적던 것을 여기서 끝낸다.
          // 사유는 사실 그대로('퇴근 기록 누락 보완') 기록된다. 출근·휴게는 저장된 값을 그대로 보낸다(고치려면 근태 기록에서)
          <li key={`${row.kind}-${row.id}`} className="px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-body font-bold text-ink">{row.name}{row.kind === 'shift' && <span className="ml-1.5 rounded bg-bg px-1.5 py-0.5 text-[0.8125rem] font-bold text-sub">공고 근무</span>}</p>
                <p className="mt-0.5 text-[0.8125rem] text-sub">{dateLabel(row.workDate)} · 출근 {timeLabel(row.checkInAt)}{row.scheduledEnd ? ` · 예정 퇴근 ${row.scheduledEnd.slice(0, 5)}` : ''}{row.kind === 'staff' && row.breakMinutes ? ` · 휴게 ${row.breakMinutes}분` : ''}</p>
              </div>
              <Link href={missingCheckoutHref(row)} className="-my-3 flex min-h-11 shrink-0 items-center text-[0.8125rem] font-bold text-sub">근태 기록 ›</Link>
            </div>
            <HistoryActionForm kind={row.kind === 'staff' ? 'correct' : 'correct-shift'} className="mt-2">
              <input type="hidden" name="attendance_id" value={row.id} />
              {row.kind === 'staff' && <><input type="hidden" name="month" value={row.workDate.slice(0, 7)} /><input type="hidden" name="break_minutes" value={row.breakMinutes ?? 0} /></>}
              <input type="hidden" name="check_in" value={localInput(row.checkInAt)} />
              <input type="hidden" name="reason" value={AUTO_REASON} />
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1 text-[0.8125rem] text-sub">퇴근<input type="datetime-local" name="check_out" required defaultValue={suggestedCheckOut({ workDate: row.workDate, scheduledStart: row.scheduledStart ?? null, scheduledEnd: row.scheduledEnd })} className="mt-1 h-11 w-full rounded-lg border border-line px-2" /></label>
                <button className="h-11 shrink-0 rounded-xl bg-primary px-3 text-[0.8125rem] font-bold text-white">이 시각으로 저장</button>
              </div>
              <p className="mt-1 text-[0.8125rem] text-sub">사유 ‘{AUTO_REASON}’으로 수정 이력에 남아요.</p>
            </HistoryActionForm>
          </li>
        ) : (
          <li key={`${row.kind}-${row.id}`}>
            <Link href={missingCheckoutHref(row)} className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-2.5 active:bg-bg">
              <div className="min-w-0">
                <p className="text-body font-bold text-ink">
                  {row.name}
                  {row.kind === 'shift' && <span className="ml-1.5 rounded bg-bg px-1.5 py-0.5 text-[0.8125rem] font-bold text-sub">공고 근무</span>}
                </p>
                <p className="mt-0.5 text-[0.8125rem] text-sub">
                  {dateLabel(row.workDate)} · 출근 {timeLabel(row.checkInAt)}
                  {row.scheduledEnd ? ` · 예정 퇴근 ${row.scheduledEnd.slice(0, 5)}` : ''}
                </p>
              </div>
              <span className="shrink-0 text-[0.8125rem] font-bold text-primary">퇴근시간 입력 ›</span>
            </Link>
          </li>
        ))}
      </ul>
      {total > items.length && (
        <p className="border-t border-line px-4 py-2.5 text-[0.8125rem] text-sub">
          오래된 {Math.min(items.length, MISSING_CHECKOUT_LIST_LIMIT)}건만 보여요. 정리하면 다음 건이 올라와요.
        </p>
      )}
    </Card>
  );
}
