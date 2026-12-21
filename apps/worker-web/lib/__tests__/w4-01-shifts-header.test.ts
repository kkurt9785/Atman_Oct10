import { readFileSync } from 'node:fs';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ShiftsPage, { type Shift } from '@/app/shifts/page';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/use-sheet-back', () => ({ useSheetBackClose: vi.fn() }));
vi.mock('@/lib/public-flags', () => ({ loadPublicFlags: async () => new Map() }));
vi.mock('@/components/shifts/ShiftCard', () => ({ ShiftCard: () => null }));
vi.mock('@/components/shifts/ApplySheet', () => ({ ApplySheet: () => null }));
vi.mock('@/components/shifts/FacilitySheet', () => ({ FacilitySheet: () => null }));

const getUser = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getUser }, from, rpc } }));

const state: unknown[] = [];
const effects: Array<() => void> = [];
let cursor = 0;

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useMemo: (fn: () => unknown) => fn(),
  useEffect: (fn: () => void) => effects.push(fn),
  useState(initial: unknown) {
    const i = cursor++;
    if (i >= state.length) state.push(initial);
    return [state[i], (value: unknown) => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
  },
}));

function elements(node: React.ReactNode): React.ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  return React.isValidElement<{ children?: React.ReactNode }>(node) ? [node, ...elements(node.props.children)] : [];
}

function renderPage() {
  cursor = effects.length = 0;
  return elements(ShiftsPage());
}

const sampleShift: Shift = {
  id: 'shift-1',
  facility_id: 'fac-1',
  shift_date: '2026-12-22',
  start_time: '08:00:00',
  end_time: '16:00:00',
  required_role: 'na',
  is_overnight: false,
  hourly_wage: 14000,
  estimated_total_pay: 105000,
  description: '',
  department: '내과',
  notes: null,
  facilities: { name: '잇닿 샘물병원', address_text: '경기도 수원시 영통구' },
};

function mockWorkerQueries(labels: string[]) {
  getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
  from.mockImplementation((table: string) => {
    if (table === 'workers') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: 'w1', role: 'na', verification_status: 'approved' },
              error: null,
            }),
          }),
        }),
      };
    }
    if (table === 'shift_applications') {
      return {
        select: () => ({
          eq: () => ({
            in: async () => ({ data: [], error: null }),
          }),
        }),
      };
    }
    if (table === 'worker_location_prefs') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { locations: labels.map((label) => ({ label })) },
              error: null,
            }),
          }),
        }),
      };
    }
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
  });
  rpc.mockResolvedValue({
    data: [{ ...sampleShift, facility_name: '잇닿 샘물병원', address_text: '경기도 수원시 영통구', distance_m: 1200 }],
    error: null,
  });
}

beforeEach(() => {
  state.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { location: { search: '' } });
});

afterEach(() => vi.unstubAllGlobals());

describe('W4-01 공고 목록 머리·필터 중복 정리', () => {
  it('단일 지역 설정이면 설정한 지역 중복 칩 없이 지역명 1개만 표시한다', async () => {
    mockWorkerQueries(['수원 영통구']);
    renderPage();
    for (const effect of effects) effect();
    await new Promise((r) => setTimeout(r, 0));
    const tree = renderPage();
    const chipLabels = tree
      .filter((el) => Array.isArray(el.props.options))
      .flatMap((el) => (el.props.options as Array<{ label: string }>).map((o) => o.label));
    expect(chipLabels).toContain('수원 영통구');
    expect(chipLabels).not.toContain('설정한 지역');
    expect(chipLabels).not.toContain('두 지역 함께');
    const buttonTexts = tree
      .filter((el) => el.type === 'button')
      .map((el) => String(el.props.children ?? ''));
    expect(buttonTexts.some((t) => t.includes('접기'))).toBe(false);
  });

  it('두 지역이 설정되면 두 지역 함께 칩과 각 지역 칩을 모두 표시한다', async () => {
    mockWorkerQueries(['수원 영통구', '용인 기흥구']);
    renderPage();
    for (const effect of effects) effect();
    await new Promise((r) => setTimeout(r, 0));
    const tree = renderPage();
    const chipLabels = tree
      .filter((el) => Array.isArray(el.props.options))
      .flatMap((el) => (el.props.options as Array<{ label: string }>).map((o) => o.label));
    expect(chipLabels).toContain('두 지역 함께');
    expect(chipLabels).toContain('수원 영통구');
    expect(chipLabels).toContain('용인 기흥구');
  });

  it('중복 정렬 설명·목록 소제목·접기 버튼을 제거하고 DemoBar 여백과 공제 고지 줄을 유지한다', () => {
    const src = read('app/shifts/page.tsx');
    expect(src).toContain('pb-[calc(2.5rem+var(--demo-bar,0px))]');
    expect(src).toContain('{payNotice.header}');
    expect(src).not.toContain('근무 날짜·시작 시간이 빠른 순서');
    expect(src).not.toContain('시간당 금액이 높은 순서');
    expect(src).not.toContain('날짜별 근무');
    expect(src).not.toContain('{filterTitle} 접기');
    expect(src).not.toContain('설정한 지역');
    expect(src).not.toMatch(/매칭|중개|소개|추천/);
  });
});
