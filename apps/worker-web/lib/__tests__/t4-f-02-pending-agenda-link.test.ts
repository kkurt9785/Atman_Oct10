import React from 'react';
import { afterAll, expect, it, vi } from 'vitest';
import { PendingAgendaLink } from '@/components/worker/WorkAgenda';
import type { AgendaItem } from '../work-agenda';

vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/components/attendance/AttendanceActionButton', () => ({ AttendanceActionButton: () => null }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = require('react-dom/server');
const render = (...items: Pick<AgendaItem, 'kind' | 'href'>[]): string =>
  renderToStaticMarkup(React.createElement(PendingAgendaLink, { items }));
const invite = { kind: 'invited', href: '/applications#application-a' } as const;
const waiting = { kind: 'pending', href: '/applications#application-b' } as const;
const confirmed = { kind: 'confirmed', href: '/applications#application-c' } as const;

it('수락 요청만 한 건이면 확정 일정이 함께 있어도 그 요청 상세로 가요', () => {
  const html = render(confirmed, invite);
  expect(html).toContain('href="/applications#application-a"');
  expect(html).toContain('수락 요청 1건');
  expect(html).not.toContain('사업장 확인 중');
});

it('사업장 확인 중인 지원만 있으면 목록으로 가고 요청이 없으면 링크를 숨겨요', () => {
  const html = render(waiting);
  expect(html).toContain('href="/applications"');
  expect(html).toContain('사업장 확인 중 1건');
  expect(html).not.toContain('수락 요청');
  expect(render(confirmed)).toBe('');
  expect(render()).toBe('');
});

it('요청 여러 건이나 지원과 섞인 목록은 상태별 건수를 보여 주고 전체 화면으로 가요', () => {
  const two = render(invite, { ...invite, href: '/applications#application-d' });
  expect(two).toContain('href="/applications"');
  expect(two).toContain('수락 요청 2건');
  const mixed = render(invite, waiting);
  expect(mixed).toContain('href="/applications"');
  expect(mixed).toContain('사업장 확인 중 1건 · 수락 요청 1건');
});
