import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { afterAll, expect, it, vi } from 'vitest';
import { StaffRegistrationPanel } from '../../../admin-web/app/staff/StaffRegistrationPanel';

const admin = createRequire(new URL('../../../admin-web/package.json', import.meta.url));
const React = admin('react') as typeof import('react');
const { renderToStaticMarkup } = admin('react-dom/server');
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

it.each([
  [true, true, true, false],
  [true, false, true, false],
  [true, true, false, true],
  [false, true, true, true],
  [false, false, false, true], // 깎기 9: 병원·약국도 직원이 없으면 펼친 채 시작
  [false, false, true, false],
])('등록 폼의 첫 상태 · 단기 %s, 초대 입구 %s, 명단 있음 %s → 펼침 %s', (gigworkerMode, isGigworkerEntry, hasStaff, open) => {
  const html: string = renderToStaticMarkup(React.createElement(StaffRegistrationPanel, {
    gigworkerMode, isGigworkerEntry, hasStaff, children: React.createElement('form'),
  }));
  expect(html).toContain('id="staff-register"');
  expect(html).toContain(gigworkerMode || isGigworkerEntry ? '근무자 등록·초대' : '기존 직원 직접 등록');
  expect(html).toContain('</summary><form>');
  expect(/<details [^>]*\bopen=/.test(html)).toBe(open);
});

it('목록은 현재 보이는 명단 기준이고 지급 화면의 등록 바로가기는 접힌 폼을 열어요', () => {
  const read = (path: string) => readFileSync(new URL('../../../admin-web/app/' + path, import.meta.url), 'utf8');
  const staff = read('staff/page.tsx');
  expect(staff).toContain('hasStaff={visibleStaff.length>0}');
  expect(staff).toContain('<OpenOnHash />');
  expect(read('gig-pay/page.tsx')).toContain('entry=gigworker#staff-register');
});
