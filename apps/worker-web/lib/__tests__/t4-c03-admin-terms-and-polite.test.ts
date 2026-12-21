import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MANAGE_SECTIONS } from '../../../admin-web/lib/manage-menu';

const readAdmin = (path: string) => readFileSync(new URL('../../../admin-web/' + path, import.meta.url), 'utf8');

it('관리자 홈과 관리 메뉴가 설정 화면과 같은 상시 근로자 수 용어를 쓴다', () => {
  const home = readAdmin('app/page.tsx');
  expect(home).toContain('상시 근로자 충족');
  expect(home).toContain('상시 근로자 수를 먼저 입력해 주세요');
  expect(home).toContain('상시 근로자 수가 있어야 등록 직원과 비교해 부족 인원을 계산할 수 있어요.');
  expect(home).not.toContain('기준 총원 충족');
  expect(home).not.toContain('사업장 총원을 먼저 입력해 주세요');

  const settingsSection = MANAGE_SECTIONS.find((section) => section.slug === 'settings');
  expect(settingsSection?.description).toContain('상시 근로자 수');
  expect(settingsSection?.description).not.toContain('운영 기준 총원');
});

it('관리자 화면의 남은 명령조(~세요)와 운영자 점검 금지어(소개)를 제거한다', () => {
  expect(readAdmin('app/settings/FacilityProfileForm.tsx')).toContain('입원실이 없으면 비워 두셔도 돼요');
  expect(readAdmin('app/settings/FacilityProfileForm.tsx')).not.toContain('비워 두세요');

  expect(readAdmin('app/shifts/new/NewShiftForm.tsx')).toContain('주요 업무를 선택해 주세요');
  expect(readAdmin('app/shifts/new/NewShiftForm.tsx')).not.toContain('선택하세요');

  expect(readAdmin('components/ContractRangePicker.tsx')).toContain('을 선택해 주세요');
  expect(readAdmin('components/ContractRangePicker.tsx')).not.toContain('선택하세요');

  expect(readAdmin('app/gig-pay/PayPeriodPanel.tsx')).toContain('프리랜서 계약일 때만 켜 주세요.');
  expect(readAdmin('app/gig-pay/PayPeriodPanel.tsx')).not.toContain('켜세요.');

  expect(readAdmin('app/operations/page.tsx')).toContain('지원 현황을 확인해 주세요');
  expect(readAdmin('app/operations/page.tsx')).not.toContain('확인하세요');

  const opsHealth = readAdmin('lib/ops-health.ts');
  expect(opsHealth).toContain("'서비스 안내'");
  expect(opsHealth).not.toContain('소개 페이지');
});
