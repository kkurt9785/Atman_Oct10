'use client';

import { useState } from 'react';
import { shiftCalendar, type CalendarShift } from '@/lib/shift-calendar';

// 확정 근무 카드의 '폰 달력에 넣기'(고리 1차). 누르면 .ics 파일을 받고, 폰 달력 앱이 30분 전에 알려 준다.
// 초대 근무 답장 카드(GigReturnCard)의 달력 파일 받기와 같은 방식이다. 서버로 보내는 것은 없다.
export function ShiftCalendarButton({ shift }: { shift: CalendarShift }) {
  const [note, setNote] = useState('');
  function download() {
    try {
      const file = shiftCalendar(shift, window.location.origin);
      if (!file) throw new Error('calendar');
      const url = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `itdot-${shift.shift_date}.ics`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setNote('받은 파일을 열어 달력에 저장해 주세요.');
    } catch {
      setNote('파일을 만들지 못했어요. 달력에 직접 일정을 추가해 주세요.');
    }
  }
  return <div className="mt-2" data-shift-calendar="1">
    <button type="button" onClick={download} className="flex h-11 w-full items-center justify-center rounded-btn border border-line bg-white text-[14px] font-bold text-ink active:bg-bg">
      폰 달력에 넣기 · 30분 전 알림
    </button>
    {/* 누르기 전부터 보이게 — 달력은 잇닿과 자동으로 맞춰지지 않는다. 다시 받은 파일은 같은 UID·더 큰 SEQUENCE 라 고쳐 주는 달력 앱도 있지만(앱마다 다름) 화면에서 약속하지 않는다 */}
    <p className="mt-1.5 text-[12px] leading-5 text-sub">근무가 바뀌거나 취소되면 달력도 고쳐 주세요.</p>
    {note && <p role="status" className="mt-1 text-[12px] font-bold leading-5 text-sub">{note}</p>}
  </div>;
}
