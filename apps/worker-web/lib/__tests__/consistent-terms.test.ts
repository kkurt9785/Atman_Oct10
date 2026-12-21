import { readFileSync } from 'node:fs';
import { afterAll, expect, it, vi } from 'vitest';
import React, { createElement } from 'react';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import { MEDICAL_DEMOS } from '../demo-session';
import { WORKER_ROLE_LABEL } from '../roles';
import { AGENDA_STATUS } from '../work-agenda';
import { ROSTER_SLOTS, slotNamesForRole, slotOf } from '../roster';
import type { Shift } from '@/app/shifts/page';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/public-flags', () => ({}));
vi.mock('@/lib/push-subscribe', () => ({}));
vi.mock('@/components/worker/PushNudge', () => ({ PushNudge: () => null }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = require('react-dom/server');
const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

it('네 직군 이름은 시연 첫 화면과 갈래 전환에서 같은 사전을 쓴다', () => {
  expect(MEDICAL_DEMOS.map(demo => demo.role)).toEqual([
    WORKER_ROLE_LABEL.rn, WORKER_ROLE_LABEL.na, WORKER_ROLE_LABEL.pharmacist, WORKER_ROLE_LABEL.pharmacy_staff,
  ]);
  expect(read('app/page.tsx')).toContain(': demo.role}');
  expect(read('components/worker/ModeSwitch.tsx')).toContain('MEDICAL_DEMOS.map(demo => demo.role)');
});

it('내 근무 배지와 채용 확정 필터가 같은 상태 이름을 쓴다', () => {
  expect(AGENDA_STATUS.pending).toBe('사업장 확인 중');
  expect(AGENDA_STATUS.confirmed).toBe('채용 확정');
  expect(read('app/applications/page.tsx')).toContain("['accepted',AGENDA_STATUS.confirmed");
  expect(read('components/worker/WorkAgenda.tsx')).not.toContain('지원 대기');
});

it.each([
  ['rn', ['데이', '이브닝', '나이트']], ['na', ['데이', '이브닝', '나이트']],
  ['pharmacist', ['오전', '오후', '야간']], ['pharmacy_staff', ['오전', '오후', '야간']],
] as const)('%s 근무표·시간 필터와 직군 무관 공고 카드·상세가 같은 이름을 쓴다', (role, labels) => {
  const names = slotNamesForRole(role);
  expect(ROSTER_SLOTS.map(key => names[key])).toEqual(labels);
  const shift: Shift = { id: 's', facility_id: '', shift_date: '2026-12-21', start_time: '15:00', end_time: '18:00',
    required_role: 'any', is_overnight: false, hourly_wage: 15000, estimated_total_pay: 45000,
    description: '', department: null, notes: null, facilities: { name: '사업장' } };
  const props = { shift, slotName: names[slotOf(shift.start_time)] };
  expect(renderToStaticMarkup(createElement(ShiftCard, { ...props, onApply: vi.fn(), onFacility: vi.fn() }))).toContain(labels[1]);
  expect(renderToStaticMarkup(createElement(ApplySheet, { ...props, onApplied: vi.fn(), onClose: vi.fn() }))).toContain(labels[1]);
  const page = read('app/shifts/page.tsx');
  expect(page).toContain('slotNames={slotNames}');
  expect(page).toContain('label: slotNames[value]');
  expect(page.match(/slotName=\{slotNames\[slotOf\(/g)).toHaveLength(3);
});

it('관리자 메뉴·참여자·함께한 근무자 화면에서 다시 요청으로 안내한다', () => {
  for (const file of ['lib/manage-menu.ts', 'components/gig/GigParticipantsPanel.tsx', 'app/workforce/page.tsx']) {
    expect(read('../admin-web/' + file)).toContain('다시 요청');
  }
});

it('관리자 안내에서 명령조를 빼고 지급과 이체의 주체는 남긴다', () => {
  for (const file of ['app/attendance-history/page', 'app/demo/page', 'app/gig-pay/PayPeriodPanel',
    'app/operations/page', 'app/payroll/page', 'app/settings/AdminAccessSection',
    'app/settings/FacilityProfileForm', 'app/sites/page', 'components/ContractRangePicker']) {
    expect(read('../admin-web/' + file + '.tsx')).not.toContain('하세요.');
  }
  expect(read('../admin-web/app/payroll/page.tsx')).toContain('계좌에서 근무자에게 직접 지급해 주세요.');
});
