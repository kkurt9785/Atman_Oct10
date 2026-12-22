import { COMPANY } from '@/lib/company';

// 사업자 정보 표기 — 서비스 이름(잇닿)과 사업자(케셰르)가 같은 주체라는 걸 보여 주는 글.
// 카카오 비즈니스 채널 심사가 이 글로 '채널 이름 ↔ 사업자'를 확인한다. 이름표 없이
// '잇닿 · 케셰르 · 대표 …' 한 줄로 적었을 때 두 번 반려됐다(2026-12-16).
// 그래서 ① '운영하는 서비스' 문장 ② 항목 이름표(상호·대표·사업자등록번호·주소)는 빼지 않는다.
// 직업정보제공사업 신고번호는 시행령 제28조 제5호 표시 — 번호가 lib/company.ts 에 들어오면 이 줄이 생긴다.
// 관리자 앱(apps/admin-web/components/BusinessInfo.tsx)도 같은 표기를 쓴다.
export function BusinessInfo({ className = '', phone = false }: { className?: string; phone?: boolean }) {
  return (
    <div className={className}>
      <p>{COMPANY.service}은 {COMPANY.name}가 운영하는 서비스입니다.</p>
      <p>상호 {COMPANY.name} | 대표 {COMPANY.ceo} | 사업자등록번호 {COMPANY.brn}</p>
      <p>주소 {COMPANY.address}{phone ? ` | 문의 ${COMPANY.phone}` : ''}</p>
      {COMPANY.jobInfoReportNo && <p>직업정보제공사업 신고번호 {COMPANY.jobInfoReportNo}</p>}
    </div>
  );
}
