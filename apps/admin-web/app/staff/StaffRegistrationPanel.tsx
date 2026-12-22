'use client';

import { useState, type ReactNode } from 'react';

export function StaffRegistrationPanel({ gigworkerMode, isGigworkerEntry, hasStaff, children }: {
  gigworkerMode: boolean;
  isGigworkerEntry: boolean;
  hasStaff: boolean;
  children: ReactNode;
}) {
  // 첫 등록 뒤 목록을 새로 읽어도 방금 만든 초대 링크가 접히지 않게 첫 진입 때만 정해요.
  // 깎기 9(12/22): 병원·약국도 아직 직원이 없으면 펼친 채 시작(첫 직원 등록 1클릭 줄임).
  const [open, setOpen] = useState(gigworkerMode ? !hasStaff : isGigworkerEntry || !hasStaff);
  // #staff-register 로 오면 접혀 있어도 staff/page.tsx 의 OpenOnHash 가 펼친다 — 홈 '＋ 직원 등록'도 그 주소로 보낸다.

  return (
    <details id="staff-register" open={open} onToggle={event => setOpen(event.currentTarget.open)}
      className="mt-5 scroll-mt-20 bg-white rounded-2xl shadow-card group">
      <summary className="list-none cursor-pointer px-5 py-4 flex items-center justify-between">
        <span className="font-bold text-body">＋ {gigworkerMode || isGigworkerEntry ? '근무자 등록·초대' : '기존 직원 직접 등록'}</span>
        <span aria-hidden="true" className="text-sub group-open:rotate-180">⌄</span>
      </summary>
      {children}
    </details>
  );
}
