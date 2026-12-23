'use client';
import type { ReactNode } from 'react';
import type { WorkerRole } from '@/lib/roles';

const ROLES: Array<{
  id: WorkerRole;
  title: string;
  desc: string;
  icon: ReactNode;
}> = [
  {
    id: 'rn',
    // 직군 이름은 앱 어디서나 lib/roles.ts 의 WORKER_ROLE_LABEL 과 같은 한글 하나(2026-12-22 깎기 8, 전에는 여기만 '간호사 (RN)')
    title: '간호사',
    desc: '정규간호사 면허 소지자',
    icon: (
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
        <circle cx="14" cy="14" r="14" fill="#EFEBFD"/>
        <path d="M14 8v12M8 14h12" stroke="#4A2FD0" strokeWidth="2.5" strokeLinecap="round"/>
      </svg>
    ),
  },
  {
    id: 'na',
    title: '간호조무사',
    desc: '간호조무사 자격증 소지자',
    icon: (
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
        <circle cx="14" cy="14" r="14" fill="#F4F5F8"/>
        <path d="M14 9.5C12.067 9.5 10.5 11.067 10.5 13c0 1.038.45 1.97 1.167 2.614L10 19h8l-1.667-3.386A3.496 3.496 0 0017.5 13c0-1.933-1.567-3.5-3.5-3.5z" stroke="#4E5968" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
      </svg>
    ),
  },
  {
    // 깎기 11(12/23): 주 타겟이 요양병원이라 요양보호사를 간호조무사 바로 아래로 — 375×667 첫 화면에서 잘려 '내 직군이 없나' 하고 멈췄다(순서만, 값 그대로)
    id: 'care_worker',
    title: '요양보호사',
    desc: '요양보호사 자격증 소지자 · 요양병원·주야간보호',
    icon: <span className="flex h-7 w-7 items-center justify-center rounded-full bg-orange-50 text-[16px]" aria-hidden>🤝</span>,
  },
  {
    id: 'pharmacist',
    title: '약사',
    desc: '약사 면허 소지자 · 대체·계약·주말 근무',
    icon: <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-50 text-[16px]" aria-hidden>⚕</span>,
  },
  {
    id: 'pharmacy_staff',
    title: '약국 전산·사무직',
    desc: '전산 입력 보조·서류·재고·매대·고객 안내',
    icon: <span className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-50 text-[16px]" aria-hidden>⌨</span>,
  },
  {
    // 치과 의원 직원. 자격 확인은 사업장이 하므로 가입 때 서류를 받지 않는다.
    id: 'dental_hygienist',
    title: '치과위생사',
    desc: '치과 의원·병원 진료 보조·예방 처치',
    icon: <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-50 text-[16px]" aria-hidden>🦷</span>,
  },
  {
    // 초대받은 직원이 조리·영양·사무·시설처럼 위 목록에 없는 일을 할 때의 자리.
    // 자격 확인은 사업장이 이미 했으므로 서류를 받지 않는다.
    id: 'other',
    title: '기타 직군',
    desc: '조리·영양·사무·시설 등 · 사업장이 자격을 확인해요',
    icon: <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-[16px]" aria-hidden>🧩</span>,
  },
];

// 직군을 누르면 바로 다음 화면으로 넘어간다 — '다음 단계' 버튼을 없앴다(2026-12-09, 누르는 곳 2 → 1).
// current: 뒤로 돌아왔을 때 앞서 고른 직군을 표시한다.
export function RoleSelect({ current = null, onNext }: { current?: WorkerRole | null; onNext: (role: WorkerRole) => void }) {
  return (
    <div className="flex flex-col min-h-screen px-6 pt-14 pb-10">
      <p className="text-[13px] font-medium text-tertiary mb-2">기본 선택 / 정보 입력</p>
      <h1 className="text-[28px] font-bold text-ink letter-tight mb-2">어떤 자격이신가요?</h1>
      <p className="text-[15px] text-sub mb-6">하나를 누르면 바로 다음으로 넘어가요.</p>

      <div className="flex flex-col gap-4 flex-1">
        {ROLES.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={current === r.id}
            onClick={() => onNext(r.id)}
            className={`flex items-center gap-5 p-6 rounded-card border-2 transition-all text-left active:border-primary active:bg-primary-light ${
              current === r.id
                ? 'border-primary bg-primary-light'
                : 'border-line bg-white'
            }`}
            style={{ minHeight: 90 }}
          >
            {r.icon}
            <div>
              <p className={`text-[18px] font-bold ${current === r.id ? 'text-primary' : 'text-ink'}`}>{r.title}</p>
              <p className="text-[14px] text-sub mt-0.5">{r.desc}</p>
            </div>
          </button>
        ))}
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-[12px] leading-5 text-amber-800">
          약국 전산·사무직은 조제·의약품 판매·복약지도 등 약사 면허 업무를 수행하지 않습니다.
        </p>
      </div>
    </div>
  );
}
