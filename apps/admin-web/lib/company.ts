// 사업자 정보 — 사업자등록증(2026-07-07 발급본) 그대로 적는다.
// 근무자 앱 apps/worker-web/lib/company.ts 와 값이 같아야 한다(검사: worker-web lib/__tests__/admin-terms.test.ts).
// 등록증·신고증이 바뀌면 두 파일을 함께 고친다.
export const COMPANY = {
  service: '잇닿(itdot.co.kr)',
  name: '케셰르',
  ceo: '김기한',
  brn: '481-44-01177',
  address: '경기도 수원시 권선구 경수대로 224',
  phone: '010-9045-5699',
  // 직업정보제공사업 신고번호(직업안정법 시행령 제28조 제5호). 신고확인증의 번호를 그대로 넣는다.
  // 비어 있는 동안에는 화면에 줄을 만들지 않는다.
  jobInfoReportNo: null as string | null,
};
