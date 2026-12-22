import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 깎기 9(2026-12-22) — 동작은 그대로, 펼치기·갈림길·약어만 줄였다.
const read = (path: string) => readFileSync(new URL('../../../admin-web/' + path, import.meta.url), 'utf8');

describe('깎기 9 관리자', () => {
  it('채용 확정 시트: 사업장 확인 기록(방식·시각)은 펼치지 않아도 보이고, 관리자 ID 만 접어 둔다', () => {
    const card = read('app/applications/ApplicantCard.tsx');
    expect(card).toContain('data-credential-record="1"');
    expect(card).not.toContain('>사업장 확인 기록 보기</summary>');
    const record = card.slice(card.indexOf('data-credential-record'), card.indexOf('</section>', card.indexOf('data-credential-record')));
    expect(record.indexOf('확인 방식:')).toBeLessThan(record.indexOf('<details'));
    expect(record.indexOf('확인 시각:')).toBeLessThan(record.indexOf('<details'));
    expect(record.indexOf('확인 관리자 ID:')).toBeGreaterThan(record.indexOf('<details'));
  });

  it('직군 이름에 RN·NA 약어가 없다(근무자 앱과 같은 이름)', () => {
    for (const file of ['app/applications/ApplicantCard.tsx', 'lib/constants.ts', 'lib/db/staff.ts', 'app/shifts/new/NewShiftForm.tsx']) {
      const src = read(file);
      expect(src, file).not.toMatch(/'간호사 \(RN\)'|'간호조무사 \(NA\)'|rn: 'RN'|na: 'NA'/);
    }
  });

  it('홈의 직원 등록 입구는 등록 양식(#staff-register)으로 바로 간다', () => {
    const home = read('app/page.tsx');
    expect(home).toContain('<Link href="/staff#staff-register"');
    expect(home).toContain("registeredShortage > 0 ? '/staff#staff-register'");
    expect(read('app/staff/page.tsx')).toContain('<OpenOnHash />');
  });

  it('사업장 등록: 검색창은 처음부터 열려 있고 누르면 병원·의원·약국을 고른 것으로 본다(단기·행사 버튼은 그대로)', () => {
    const page = read('app/setup/claim-facility/page.tsx');
    expect(page).toContain("onFocus={() => { if (entryChoice === null) setEntryChoice('recruit'); }}");
    expect(page).toContain('disabled={entryChoice !== null && !canSearch}');
    expect(page).toContain("onClick={()=>chooseEntry('gigworker')}");
    expect(page).toContain("if (entryChoice==='gigworker') return <GigworkerWorkspaceStart");
  });
});
