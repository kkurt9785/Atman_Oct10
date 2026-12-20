import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMPANY } from '@/lib/company';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const info = read('components/legal/BusinessInfo.tsx');

// 카카오 비즈니스 채널 심사는 '채널 이름(잇닿) ↔ 사업자(케셰르)' 연결을 홈페이지 글로 확인한다.
// 이름표 없이 '잇닿 · 케셰르 · 대표 …' 한 줄로 적었을 때 두 번 반려됐다(2026-12-16).
describe('사업자 정보 표기 — 서비스 이름과 사업자를 잇는 글', () => {
  it('값은 사업자등록증 그대로', () => {
    expect(COMPANY).toMatchObject({
      service: '잇닿(itdot.co.kr)',
      name: '케셰르',
      ceo: '김기한',
      brn: '481-44-01177',
      address: '경기도 수원시 권선구 경수대로 224',
    });
  });

  it("'운영하는 서비스' 문장과 항목 이름표(상호·대표·사업자등록번호·주소)가 있다", () => {
    expect(info).toContain('{COMPANY.service}은 {COMPANY.name}가 운영하는 서비스입니다.');
    expect(info).toContain('상호 {COMPANY.name}');
    expect(info).toContain('대표 {COMPANY.ceo}');
    expect(info).toContain('사업자등록번호 {COMPANY.brn}');
    expect(info).toContain('주소 {COMPANY.address}');
  });

  it('첫 화면·소개·근무자 소개·약관 틀이 모두 같은 표기를 쓴다', () => {
    for (const file of ['app/page.tsx', 'app/intro/page.tsx', 'app/worker-intro/page.tsx', 'components/legal/LegalDoc.tsx']) {
      expect(read(file), file).toContain('<BusinessInfo');
    }
  });

  it('이름표 없는 옛 한 줄 표기가 화면에 남아 있지 않다', () => {
    for (const file of ['app/page.tsx', 'app/intro/page.tsx', 'app/worker-intro/page.tsx', 'components/legal/LegalDoc.tsx']) {
      const source = read(file);
      expect(source, file).not.toContain('· 케셰르 ·');
      expect(source, file).not.toContain('{COMPANY.service} · {COMPANY.name}');
    }
  });

  it('첫 화면의 표기는 글자만 — 누를 곳을 늘리지 않는다', () => {
    expect(info).not.toMatch(/<a\b|<Link\b|<button\b|href=/);
  });
});
