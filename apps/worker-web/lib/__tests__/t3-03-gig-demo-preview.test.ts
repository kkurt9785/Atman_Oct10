import React, { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const demoState = vi.hoisted(() => ({ value: 'gig' as 'gig' | 'medical' | false }));
vi.mock('@/lib/demo-session', () => ({ useDemoSession: () => demoState.value }));
vi.mock('next/link', () => ({ default: 'a' }));

import { GigDemoPreview } from '@/components/gig/GigDemoPreview';

vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = require('react-dom/server');
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('T3-03 초대 근무 수락 전 시연 예시 탭별 분리 및 기본 접힘', () => {
  beforeEach(() => { demoState.value = 'gig'; });

  it('오늘 탭(today)은 기본 접힘이고 하루 근무 카드만 포함하며 사업장 선택·지급 기록을 중복 노출하지 않는다', () => {
    const html: string = renderToStaticMarkup(createElement(GigDemoPreview, { today: '2026-12-21', tab: 'today' }));
    const details = html.match(/<details\b([^>]*)>/);
    expect(details).not.toBeNull();
    expect(details![1]).not.toMatch(/\bopen\b/);
    expect(html).toContain('hidden group-open:block');
    expect(html).toContain('수락 후 오늘 근무 예시 보기');
    expect(html).toContain('다시 함께하는 근무');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('지급 기록과 수락 조건');
    expect(html).not.toContain('매칭');
  });

  it('근태·지급 탭(settlement)은 기본 접힘이고 지급·수락 기록만 포함하며 오늘 근무 카드를 중복 노출하지 않는다', () => {
    const html: string = renderToStaticMarkup(createElement(GigDemoPreview, { today: '2026-12-21', tab: 'settlement' }));
    const details = html.match(/<details\b([^>]*)>/);
    expect(details).not.toBeNull();
    expect(details![1]).not.toMatch(/\bopen\b/);
    expect(html).toContain('hidden group-open:block');
    expect(html).toContain('수락 후 지급·수락 기록 예시 보기');
    expect(html).toContain('지급 기록과 수락 조건');
    expect(html).not.toContain('다시 함께하는 근무');
    expect(html).not.toContain('수락 답장 보내기');
  });

  it('시연 계정이 아니면 아무것도 그리지 않고, 두 탭 페이지가 각자의 역할을 넘긴다', () => {
    demoState.value = false;
    expect(renderToStaticMarkup(createElement(GigDemoPreview, { tab: 'today' }))).toBe('');
    expect(read('app/gig/page.tsx')).toContain('<GigDemoPreview tab="today" />');
    expect(read('app/gig/settlement/page.tsx')).toContain('<GigDemoPreview tab="settlement" />');
  });
});
