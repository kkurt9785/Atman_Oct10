'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { type GigReturn, replyResult, returnCalendar, returnSummary } from '@/lib/gig-return';
import { workerQuery, type WorkerRead } from '@/lib/worker-account';
import { supabase } from '@/lib/supabase';

export function GigReturnCard({ row, reload }: { row: GigReturn; reload: () => void }) {
  const { terms: t } = row;
  const { when, pay } = returnSummary(t);
  const busy = useRef(false);
  const [status, setStatus] = useState<'ready' | 'busy' | 'done' | 'refresh' | 'unknown'>(row.replied ? 'done' : 'ready');
  async function reply() {
    if (busy.current || status !== 'ready' || row.overlaps || row.replied) return;
    busy.current = true;
    setStatus('busy');
    try {
      const { data, error } = await supabase.rpc('reply_my_gig_return', { p_terms: t });
      setStatus(error ? 'unknown' : replyResult(data));
    } catch { setStatus('unknown'); }
    finally { busy.current = false; }
  }
  const [calendarNote, setCalendarNote] = useState('');
  function downloadCalendar() {
    try {
      const file = returnCalendar(t, crypto.randomUUID());
      if (!file) throw new Error();
      const url = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'itdot-shift.ics';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setCalendarNote('받은 파일을 달력에서 열어 저장하고 알림 시간을 확인해 주세요.');
    } catch {
      setCalendarNote('파일을 만들지 못했어요. 달력에 직접 일정을 추가해 주세요.');
    }
  }
  const done = status === 'done';
  return <article className="mt-3 rounded-2xl bg-white p-4 shadow-sm [overflow-wrap:anywhere]">
    <p className="text-[13px] font-bold text-primary">다시 함께하는 근무 · {t.site}</p>
    <h3 className="mt-1 text-[18px] font-extrabold text-ink">{t.title}</h3>
    <p className="mt-2 text-[14px] font-bold text-ink">{when}</p>
    <p className="mt-1 text-[14px] text-sub">{pay}</p>
    <div role="status" className="mt-3 text-[13px] leading-5 text-sub">
      {done && row.overlaps ? '수락 답장을 보냈지만 다른 근무와 시간이 겹쳐요. 대화로 일정을 조율해 주세요.'
        : done ? '수락 답장을 보냈어요. 일정이 바뀌면 대화로 알려 주세요.'
        : row.overlaps ? '다른 근무와 시간이 겹쳐요. 대화로 일정을 조율해 주세요.'
        : status === 'refresh' ? '일정이나 조건이 달라졌어요. 다시 확인해 주세요.'
        : status === 'unknown' ? '답장 결과를 확인하지 못했어요. 다시 불러와 주세요.'
        : '이미 배정된 하루 근무예요. 수락하면 이 사업장과의 대화에 답장이 남아요.'}
    </div>
    <div className="mt-2 flex flex-wrap gap-2">
      <Link className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-line px-3 text-[13px] font-bold text-sub" href={`/gig/workroom?facility=${encodeURIComponent(t.facilityId)}`}>{done ? '답장 보기' : '대화로 조율'}</Link>
      {!done && !row.overlaps && (status === 'refresh' || status === 'unknown'
        ? <button type="button" className="min-h-11 flex-1 rounded-xl bg-primary px-3 text-[14px] font-bold text-white" onClick={reload}>다시 불러오기</button>
        : <button type="button" className="min-h-11 flex-1 rounded-xl bg-primary px-3 text-[14px] font-bold text-white disabled:opacity-60" disabled={status === 'busy'} onClick={() => void reply()}>{status === 'busy' ? '보내고 있어요' : '수락 답장 보내기'}</button>)}
    </div>
    {done && !row.overlaps && <div className="mt-2">
      <button type="button" onClick={downloadCalendar} className="min-h-11 w-full rounded-xl bg-primary/5 px-3 text-[14px] font-bold text-primary">달력 파일 받기 · 30분 전 알림</button>
      <p className="mt-2 text-[13px] leading-5 text-sub">달력에서 저장하고 알림을 허용해야 해요. 일정이 바뀌면 달력도 직접 고쳐 주세요.</p>
      {calendarNote && <p role="status" className="mt-2 text-[13px] font-bold text-sub">{calendarNote}</p>}
    </div>}
  </article>;
}

export function GigReturnCards({ read }: { read: WorkerRead }) {
  const [rows, setRows] = useState<GigReturn[]>([]);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reload = () => setAttempt(n => n + 1);
  useEffect(() => {
    let live = true;
    setRows([]); setError(false);
    void (async () => {
      try {
        const { data, error } = await workerQuery(read, supabase.rpc('my_gig_return_shifts'));
        if (error || !Array.isArray(data)) throw new Error();
        if (live && read.current()) setRows(data as GigReturn[]);
      } catch { if (live && read.current()) setError(true); }
    })();
    return () => { live = false; };
  }, [attempt, read]);
  if (error) return <button type="button" className="mt-3 min-h-11 w-full rounded-xl bg-white text-sm text-primary" onClick={reload}>근무 답장을 불러오지 못했어요 · 다시 시도</button>;
  return <GigReturnList rows={rows} reload={reload} />;
}

export function GigReturnList({ rows, reload }: { rows: GigReturn[]; reload: () => void }) {
  if (!rows.length) return null;
  // 다시 불러올 때만 답장할 수 있는 첫 근무를 앞으로 옮겨요. 나머지는 시간순을 유지해요.
  const first = Math.max(0, rows.findIndex(row => !row.replied && !row.overlaps));
  const others = rows.filter((_, index) => index !== first);
  const overlaps = others.filter(row => row.overlaps).length;
  const card = (row: GigReturn) => <GigReturnCard key={row.terms.id + ':' + row.terms.revision} row={row} reload={reload} />;
  return <section aria-label="다시 함께하는 근무">
    {card(rows[first])}
    {others.length > 0 && <details>
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold text-primary">
        다른 근무 답장 {others.length}건 보기{overlaps > 0 && ` · 일정 조율 ${overlaps}건`}
      </summary>
      {others.map(card)}
    </details>}
    <Link href="/gig/settings" className="flex min-h-11 items-center justify-center text-[13px] font-bold text-primary">출근 알림 설정 · 이 기기에서 허용해야 해요</Link>
  </section>;
}
