// /intro 의 ?role=&kind= 해석 — 서버 페이지(page.tsx)와 클라이언트 선택(DemoSelection.tsx)이 같이 쓴다
export const TYPES = [
  { id: 'hospital', label: '병원·의원' },
  { id: 'pharmacy', label: '약국' },
  { id: 'care', label: '요양병원' },
  { id: 'gigworker', label: '단기·행사' },
] as const;
export type DemoKind = typeof TYPES[number]['id'];
export type Role = 'admin' | 'worker';

/** QR·공유 링크의 ?role=&kind= — 서버에서 읽어 첫 HTML 의 선택과 CTA 주소를 맞춘다. 대소문자·공백·중복 파라미터 허용 */
export function parseDemoSelection(role: unknown, kind: unknown): { role: Role; kind: DemoKind } {
  const first = (value: unknown) => String(Array.isArray(value) ? value[0] ?? '' : value ?? '').trim().toLowerCase();
  const r = first(role);
  const k = first(kind);
  return { role: r === 'worker' ? 'worker' : 'admin', kind: TYPES.find(type => type.id === k)?.id ?? 'hospital' };
}

/**
 * 공유·QR 링크(?role=&kind=)마다 탭 제목·카톡 미리보기가 그 화면 머리글과 같은 말을 하게 한다(2026-12-08 QA3).
 * 근무자 링크에 사장님 요금('30일 무료')이 보이면 안 되고, 단기·행사에는 '30일'이 없어야 한다.
 */
export function introMeta(selection: { role: Role; kind: DemoKind }): { title: string; description: string; image: string } {
  if (selection.role === 'worker') {
    return {
      title: '일한 시간, 받을 금액까지 내 폰에서 바로',
      description: selection.kind === 'gigworker'
        ? '사장님이 보낸 초대 링크로 앱 설치 없이 시작해요. 출근하기·퇴근하기만 누르면 시간과 금액이 계산돼요. 근무자는 무료예요.'
        : '출근하기·퇴근하기만 누르면 시간과 금액이 계산돼요. 근무자는 무료예요. 가입·설치 없이 먼저 시연해 보세요.',
      image: 'intro-worker.png',
    };
  }
  if (selection.kind === 'gigworker') {
    return {
      title: '단기·행사 근무 출퇴근·지급, 단톡·엑셀 없이',
      description: '초대 링크를 보내면 근무자가 수락하고 출근하기로 기록돼요. 근무자 10명까지 기간 제한 없이 무료예요. 가입·설치 없이 먼저 시연해 보세요.',
      image: 'intro-gig.png',
    };
  }
  return {
    title: '월말 근태·급여 정리, 엑셀 없이',
    description: '직원이 출근하기·퇴근하기만 누르면 월 근태와 지급 금액이 계산돼 있어요. 30일 무료, 채용 수수료는 0원이에요. 가입·설치 없이 먼저 시연해 보세요.',
    image: 'intro-owner.png',
  };
}

/** 지금 고른 시연의 이름표. 단기·행사는 앱 문구와 같이 '사장님'(병원·약국·요양병원은 그대로 '관리자') */
export function selectionLabel(role: Role, kind: DemoKind): string {
  if (role === 'admin') return kind === 'gigworker' ? '단기·행사 사장님' : `${TYPES.find(type => type.id === kind)?.label} 관리자`;
  return kind === 'gigworker' ? '단기·행사 근무자' : '병원·약국 근무자';
}
