'use client';
import { useRef, useState } from 'react';
import { runGigPayAction } from './actions';

type Assignment = { id: string; title: string; starts_on: string; ends_on: string; work_weekdays: number[] };
export function AttendanceTermsForm({ attendanceId, workDate, assignmentId, assignments }: {
  attendanceId: string; workDate: string; assignmentId: string | null; assignments: Assignment[];
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const busy = useRef(false);
  const weekday = new Date(`${workDate}T00:00:00Z`).getUTCDay() || 7;
  const choices = assignments.filter(item => item.starts_on <= workDate && item.ends_on >= workDate && item.work_weekdays.includes(weekday));
  async function submit(form: FormData) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError('');
    try {
      const result = await runGigPayAction('confirm_terms', form);
      if (result.ok) setDone(true);
      else setError(result.error ?? '급여 기준을 저장하지 못했어요. 다시 시도해 주세요.');
    } catch { setError('저장 결과를 확인하지 못했어요. 화면을 새로고침한 뒤 확인해 주세요.'); }
    finally { busy.current = false; setPending(false); }
  }
  if (done) return <p role="status" className="mt-2 text-sm font-bold text-emerald-700">{workDate} 급여 기준을 확인했어요.</p>;
  const input = 'mt-1 min-h-11 w-full rounded-lg border border-line bg-white px-3 text-sm';
  return <form action={submit} aria-busy={pending} className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
    <p className="text-sm font-bold">{workDate} 근무의 급여 기준 확인</p>
    <p className="mt-1 text-[0.8125rem] leading-5 text-sub">그날 약속한 금액을 확인해 입력해 주세요. 확인 사유도 함께 남아요.</p>
    <input type="hidden" name="attendance_id" value={attendanceId} />
    <fieldset disabled={pending} className="mt-2 space-y-2">
      <label className="block text-[0.8125rem] font-bold">근무 건<select name="assignment_id" defaultValue={choices.some(item => item.id === assignmentId) ? assignmentId! : ''} className={input}>
        <option value="">근무 건 연결 없이 확인</option>{choices.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[0.8125rem] font-bold">급여 기준<select name="pay_basis" defaultValue="hourly" className={input}><option value="hourly">시급</option><option value="daily">일급</option></select></label>
        <label className="block min-w-0 text-[0.8125rem] font-bold">금액(원)<input name="pay_rate" type="number" min="1" max="2147483647" step="1" required className={input} /></label>
      </div>
      <label className="block text-[0.8125rem] font-bold">확인 사유<input name="reason" required minLength={5} maxLength={500} placeholder="예: 행사 담당자와 당시 시급 확인" className={input} /></label>
      <button className="min-h-11 w-full rounded-lg bg-primary px-3 text-sm font-bold text-white disabled:opacity-50">{pending ? '저장 중이에요…' : '급여 기준 확인하고 저장'}</button>
    </fieldset>
    {error && <p role="alert" className="mt-2 text-sm font-bold text-red-600">{error}</p>}
  </form>;
}
