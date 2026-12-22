import { COMPANY } from '@/lib/company';

// 사업자 정보 표기 — 근무자 앱 components/legal/BusinessInfo.tsx 와 같은 글(이름표를 빼지 않는다).
// 직업정보제공사업 신고번호는 lib/company.ts 에 번호가 들어오면 줄이 생긴다(시행령 제28조 제5호).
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
