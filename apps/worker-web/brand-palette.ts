// 잇닿 색 팔레트 (기본색 A '남보라 통합', 2026-12-22 확정 · 이 주석은 v2.2 기준, v2.3 에서 직군 표 추가) — 카카오 채널 남보라 #4A2FD0 → #33209E → #1C1250 + 피치 #FFB59E → #FFA8C8.
// 바탕은 중성 회색 #F4F5F8(보랏빛 없음). primary-light 는 '선택'에만, 정보 상자는 bg. TWA 상단·스플래시·theme-color 는 deep #1C1250.
// 근무자·관리자 앱이 같은 값을 쓴다(두 앱의 이 파일은 똑같이 유지).
// 대비(WCAG 2.x, 4.5:1 기준): 흰 글씨/primary 8.05 · primary/bg 7.38 · primary-dark/primary-light 9.76 · 흰 글씨/deep 16.78 · 피치/deep 9.87.
// 피치는 흰 바탕 글자로 쓰지 않는다(1.70) — deep 면 위 강조에만.
export const brand = {
  primary: '#4A2FD0',
  'primary-dark': '#33209E', // 눌림·선택된 칩 글자
  'primary-light': '#EFEBFD', // 선택된 칩·탭 바탕 — 선택에만. 바탕과 1.07 이라 진한 primary 1px 테두리를 꼭 같이(.chip-selected)
  deep: '#1C1250', // 진한 면(예시 카드·근무표 카드·시연 띠)
  peach: '#FFB59E', // deep 위 강조 전용
  'peach-pink': '#FFA8C8',
  bg: '#F4F5F8', // 바탕·정보 상자(중성 회색)
  ink: '#191F28',
  sub: '#4E5968',
  tertiary: '#556170', // 흰 6.31 · bg 5.78 (옛 #6B7684 는 회색 위 4.19)
  line: '#E5E8EB',
  kakao: '#FEE500',
  // 장식색 — 상태와 섞지 않는다(직군 칩·휴가 칸). 글자/연한 바탕 6.65 · 6.09. 직군은 아래 roleTone, 휴가는 tone.leave
  'deco-slate': '#3E5470', 'deco-slate-light': '#E9EEF4',
  'deco-apricot': '#9A3F1C', 'deco-apricot-light': '#FFF0E8',
  // 상태 4색 — 글자(기본)·연한 바탕(-light). 흰 바탕·연한 바탕·/15 반투명 바탕 모두 5:1 이상
  success: '#006544', 'success-light': '#E7F7EF',
  warning: '#8A4B00', 'warning-light': '#FFF3DB',
  danger: '#B42318', 'danger-light': '#FDECEA',
  info: '#1D5CA8', 'info-light': '#EAF2FC',
  warn: '#B42318', // 옛 이름(실제 뜻은 위험). 새 코드는 danger 를 쓴다
} as const;

// Tailwind 기본 색 이름(red·amber·emerald …)을 상태 4색 단계로 바꿔 끼운다.
// 화면 코드는 그대로 두고, 같은 뜻이 같은 색으로 보이게 한다. 규칙: 400 이상 위 흰 글씨 5:1 이상, 600~900 글자는 50·100 바탕 위 5:1 이상.
const danger = { 50: '#FDECEA', 100: '#FBDAD6', 200: '#F4B8B1', 300: '#EA9188', 400: '#CC3226', 500: '#C0281C', 600: '#B42318', 700: '#962016', 800: '#7A1A13', 900: '#5E140F' };
const warning = { 50: '#FFF3DB', 100: '#FFE8BC', 200: '#F7D08A', 300: '#ECB65A', 400: '#B45309', 500: '#A34B00', 600: '#944800', 700: '#8A4B00', 800: '#6F3C00', 900: '#573000' };
const success = { 50: '#E7F7EF', 100: '#CDEEDC', 200: '#A3DDBF', 300: '#6CC497', 400: '#127A4E', 500: '#0B7047', 600: '#006F48', 700: '#006544', 800: '#00513A', 900: '#003F2D' };
const info = { 50: '#EAF2FC', 100: '#D6E5F8', 200: '#B2CCF0', 300: '#86AEE5', 400: '#2F6DBE', 500: '#2463B4', 600: '#1D5CA8', 700: '#184E90', 800: '#143F75', 900: '#10325C' };

export const statusScales = {
  red: danger, rose: danger,
  amber: warning, orange: warning, yellow: warning,
  emerald: success, green: success,
  // 보라 계열은 새 primary 와 겹치므로 '정보' 파랑으로(초대 대기·휴가·이체 준비)
  blue: info, sky: info, violet: info, purple: info, indigo: info,
  teal: { 600: '#0F766E' }, // 직군 칩 teal-600/teal-50 3.59 → 5.25
};

// 상태 → 색 대응표(기본색 A 규칙 Q10, v2 에서 '한 상태 한 색'으로 다시 맞춤, v2.2 에서 미출근·출근 기록 없음을 빨강으로) — 두 앱이 같은 표를 쓴다.
// 상태 칩은 상태 4색 + 중성만(Q7). 예외 둘: primary 연한 칩은 돈 '이체 준비·지급 예정'(Q5) 하나, 휴가는 장식색 회청(Q8).
// 뜻: 회색 = 예정·끝남·닫힘 · 파랑 = 진행 중 · 호박 = 기다림·확인 필요 · 초록 = 확정·지급 완료 · 빨강 = 결근·미출근·문제.
// 화면 코드에 색을 직접 적지 말고 toneOf(상태)를 쓴다(예: 근무자 '근무 기록 없음' = toneOf('missed')).
// 이 파일의 클래스가 빌드에 남도록 tailwind.config.ts content 에 './brand-palette.ts' 를 넣었다.
export const tone = {
  success: 'bg-success-light text-success',
  warning: 'bg-warning-light text-warning',
  danger: 'bg-danger-light text-danger',
  info: 'bg-info-light text-info',
  neutral: 'bg-bg text-sub',
  exported: 'bg-primary-light text-primary-dark', // 돈 단계 '이체 준비·지급 예정'(테두리 없음 — 선택 칩과 구분)
  leave: 'bg-deco-slate-light text-deco-slate', // 휴가(장식색 회청 — 상태색과 안 겹침)
  // v2.1: 근무자가 직접 답해야 하는 요청(근무 요청·반복근무 요청·수락 요청). 호박 '지원함'(사업장 답 기다림)과 구분 — 흰 바탕 + primary 2px 테두리
  action: 'bg-white text-primary-dark ring-2 ring-inset ring-primary',
} as const;
export type Tone = keyof typeof tone;
export const statusTone: Record<string, Tone> = {
  // 근태·근무(두 앱 근태 칩·근무 일정·단기 운영판)
  scheduled: 'neutral', off: 'neutral', completed: 'neutral', done: 'neutral', staff: 'neutral', // 출근 예정·출근 전·근무 없음·완료
  working: 'info', active: 'info', // 근무 중
  checkout_pending: 'warning', review: 'warning', late: 'warning', // 승인 대기·지각(지각이 섞이면 호박)
  missed: 'danger', // 미출근·출근 기록 없음(v2.2: 결근과 같은 '문제' 빨강 — 관리자 '확인 필요'의 미출근 칩과 같은 색).
  // 관리자 오늘 근태 '미출근' 타일 숫자는 호박(v2.3) — 아직 늦지 않은 출근 예정까지 세는 칸이라 빨강이면 과장된다
  absent: 'danger', // 결근
  leave: 'leave', // 휴가
  // 공고·지원·초대 — 기다림은 호박, 확정은 초록
  applied: 'warning', pending: 'warning', invited: 'warning', invite: 'warning', needs_approval: 'warning', // 지원함·사업장 확인 중·초대 대기·승인 필요
  confirmed: 'success', accepted: 'success', linked: 'success', // 확정·이어짐
  seeking_substitute: 'info', // 대타 구하는 중(진행 중)
  rejected: 'neutral', cancelled: 'neutral', expired: 'neutral', ended: 'neutral',
  // 돈 단계(Q5): 승인 → 이체 준비 → 지급 완료. 단기 운영판의 계좌 대기·지급 확인 필요는 '확인 필요'라 호박
  approved: 'info', exported: 'exported', paid: 'success', worker_confirmed: 'success', disputed: 'danger', draft: 'neutral', collecting: 'neutral',
  bank: 'warning', pay: 'warning', payout_scheduled: 'exported',
  // 계약
  expiring: 'warning', limit_soon: 'warning', over_limit: 'danger', expired_working: 'danger',
};
export const toneOf = (status: string | null | undefined): string => tone[(status && statusTone[status]) || 'neutral'];

// 직군 칩(v2.3: 두 앱 같은 표) — 장식색이라 상태색과 섞지 않는다. RN = 회청, NA = 살구, 그 밖(약사·치과위생사·요양보호사·직군 무관 …) = 중성 회색.
// 회색 칩 대비 sub/line 5.78. 관리자 지원자 카드·인력 풀, 근무자 공고 목록·공고 상세·내 정보가 이 표를 쓴다.
export const roleTone: Record<string, string> = {
  rn: 'bg-deco-slate-light text-deco-slate',
  na: 'bg-deco-apricot-light text-deco-apricot',
};
export const roleToneOf = (role: string | null | undefined): string => (role && roleTone[role]) || 'bg-line text-sub';

// 근태 달력(Q9): 결근 = 꽉 찬 빨강 칸 + 흰 글자, 지각 = 흰 칸 + 호박 테두리 + 아래 점.
// v2.1: 근무 중·휴가·예정이 모두 '연한 칸 + 진한 테두리'라 구분이 안 됐다(바탕 1.03·테두리 1.16) → 밝기와 모양을 함께 다르게.
//   근무 중 = 연한 파랑 칸 + 파랑 2px 테두리 + 오른쪽 위 파랑 점(진행 표시) · 휴가 = 회청 빗금 칸, 테두리 없음 · 예정 = 흰 칸 + 회색 점선 테두리.
//   휴가 신청 중 = 빗금 + 회청 점선 테두리(점선 = 아직 확정 전). 빗금 진한 줄(#D5DDE7) 위 회청 글자 5.66 · 옅은 줄 6.65.
const hatch = 'bg-[repeating-linear-gradient(135deg,#E9EEF4_0_3px,#D5DDE7_3px_5px)]';
const liveDot = "after:absolute after:-right-0.5 after:-top-0.5 after:h-2.5 after:w-2.5 after:rounded-full after:border-2 after:border-white after:bg-info after:content-['']";
export const attendanceDayTone: Record<string, string> = {
  completed: 'bg-primary text-white',
  working: `border-2 border-info bg-info-light text-info ${liveDot}`,
  checkout_pending: 'border border-warning bg-warning-light text-warning',
  late: 'border-2 border-warning bg-white text-warning',
  absent: 'bg-danger text-white',
  leave: `${hatch} text-deco-slate`,
  scheduled: 'border border-dashed border-tertiary bg-white text-sub',
};
// 범례 견본은 달력 칸과 같은 모양(테두리·빗금·점선). 견본 크기는 두 달력에서 h-3.5 w-3.5(빗금·점선이 보이게)
export const attendanceLegend: [string, string][] = [
  ['bg-primary', '완료'], ["relative border-2 border-info bg-info-light after:absolute after:-right-1 after:-top-1 after:h-2 after:w-2 after:rounded-full after:border after:border-white after:bg-info after:content-['']", '근무 중'], ['border-2 border-warning bg-white', '지각'],
  ['border border-warning bg-warning-light', '승인 대기'], ['bg-danger', '결근'], [hatch, '휴가'], ['border border-dashed border-tertiary bg-white', '예정'],
];
export const leaveDayTone = { approved: `${hatch} text-deco-slate`, pending: `${hatch} border border-dashed border-deco-slate text-deco-slate` } as const;
// 주말 날짜: 빨강 대신 sub 회색 굵게(Q8)
export const weekendTone = 'font-extrabold text-sub';
// 돈 단계 칩 앞 표시(Q5 '아이콘·글자 함께') — 색을 못 가려도 단계 순서가 읽히게. 글자 앞에 aria-hidden 으로 붙인다.
// v2.1: 검토 전은 '–'(○ 는 한국에서 '맞음'으로 읽힘). 연보라(exported) 칩은 늘 2 를 달아 선택 칩(연보라+테두리)과 구분
// v2.2: ①②③ 는 11~12px 칩에서 너무 작았다 → 굵은 숫자 1·2·3 을 칩 글자색 1px 동그라미에 넣는다(moneyStepMark). 끝은 ✓, 문제는 !
export const moneyStepIcon: Record<string, string> = { draft: '–', collecting: '–', approved: '1', exported: '2', payout_scheduled: '2', paid: '3', worker_confirmed: '✓', disputed: '!' };
// 단계 표시 모양 — 칩 글자 크기(em)에 맞춰 커진다. 11px 칩이면 동그라미 약 15px·숫자 11px 굵게.
// 숫자(1·2·3)만 동그라미에 넣는다. '–'·'✓'·'!' 를 동그라미에 넣으면 빼기·체크 버튼처럼 보여서 굵은 글자로만 둔다
const moneyStepRing = 'mr-1 inline-grid h-[1.4em] w-[1.4em] place-items-center rounded-full align-middle text-[1em] font-black leading-none ring-1 ring-inset ring-current';
export const moneyStepMark = (icon: string): string => (/^[0-9]$/.test(icon) ? moneyStepRing : 'mr-1 font-black');
