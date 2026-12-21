import React from 'react';
import { afterAll, expect, it, vi } from 'vitest';
import { GigReturnList } from '@/components/gig/GigReturnCard';
import type { GigReturn } from '../gig-return';

vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = require('react-dom/server');

function row(title: string, replied = false, overlaps = false): GigReturn {
  return { replied, overlaps, terms: {
    id: title, title, revision: '1', facilityId: 'site', site: '사업장', staffId: 'worker',
    date: '2026-12-25', start: '09:00', end: '14:00', breakMinutes: 30, basis: 'hourly', rate: 12000,
  } };
}
const render = (rows: GigReturn[]): string =>
  renderToStaticMarkup(React.createElement(GigReturnList, { rows, reload: vi.fn() }));

it('답장을 마친 건과 겹친 건 다음의 첫 미응답 근무를 펼치고 나머지 순서와 조율 건수를 지켜요', () => {
  const rows = [row('완료A', true), row('겹침B', false, true), row('가능C'), row('가능D')];
  const html = render(rows);
  const [first, others] = html.split('<details>');
  expect(first).toContain('가능C');
  expect(first).toContain('수락 답장 보내기');
  expect(others).toMatch(/다른 근무 답장 3건 보기 · 일정 조율 1건<\/summary>.*완료A.*겹침B.*가능D/);
  expect(others).not.toContain('가능C');
  expect(html.match(/<article/g)).toHaveLength(4);
  expect(rows[0].terms.title).toBe('완료A');
});

it('답장할 수 없으면 첫 근무를 유지하고 이미 답한 근무의 겹침도 알려요', () => {
  const html = render([row('먼저', true, true), row('다음', false, true), row('마지막', true, true)]);
  expect(html).toMatch(/먼저.*수락 답장을 보냈지만 다른 근무와 시간이 겹쳐요.*<details>.*일정 조율 2건/);
  expect(html).not.toContain('수락 답장 보내기');
  expect(html).not.toContain('달력 파일 받기');
});

it('처음부터 답장 가능하면 순서를 바꾸지 않고 빈 목록·한 건에는 펼치기를 두지 않아요', () => {
  expect(render([])).toBe('');
  expect(render([row('한 건')])).not.toContain('<details');
  const html = render([row('가능A'), row('가능B')]);
  expect(html).toMatch(/가능A.*<details>.*가능B/);
  expect(html).not.toContain('일정 조율');
});
