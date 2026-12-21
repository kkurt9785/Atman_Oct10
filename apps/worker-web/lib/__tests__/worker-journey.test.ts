import { readFileSync } from 'node:fs';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ShiftsPage from '@/app/shifts/page';
import BankSettingsPage from '@/app/settings/bank/page';
import { BankAccount } from '@/components/onboarding/BankAccount';
import { WorkerStart } from '@/components/onboarding/WorkerStart';
import { WeekRoster } from '@/components/roster/WeekRoster';
import { HomeShiftPicks } from '@/components/worker/HomeShiftPicks';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { upcomingWeek } from '@/lib/roster';
import { startKakaoLogin } from '@/lib/kakao-login';
import { useDemoSession } from '@/lib/demo-session';

const { renderToStaticMarkup } = require('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/kakao-login', () => ({ KakaoGlyph: () => null, startKakaoLogin: vi.fn() }));
vi.mock('@/lib/demo-session', () => ({ useDemoSession: vi.fn() }));
vi.mock('@/lib/use-sheet-back', () => ({ useSheetBackClose: vi.fn() }));
vi.mock('@/lib/public-flags', () => ({ loadPublicFlags: async () => new Map() }));
vi.mock('@/components/shifts/ShiftCard', () => ({ ShiftCard: () => null }));
vi.mock('@/components/shifts/ApplySheet', () => ({ ApplySheet: () => null }));
vi.mock('@/components/shifts/FacilitySheet', () => ({ FacilitySheet: () => null }));
vi.mock('@/components/BackButton', () => ({ BackButton: () => null }));
const listPublic = vi.hoisted(() => vi.fn());
const getUser = vi.hoisted(() => vi.fn().mockResolvedValue({ data: { user: null } }));
const from = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: {
  auth: { getUser }, from,
  rpc: listPublic,
} }));

// map-location.test.ts와 같이 화면 상태를 보존하며 실제 이벤트 처리기를 호출한다.
const state: unknown[] = [];
const effects: Array<() => void> = [];
let cursor = 0;
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useMemo: (fn: () => unknown) => fn(),
  useEffect: (fn: () => void) => effects.push(fn),
  useState(initial: unknown) {
    const i = cursor++;
    if (i >= state.length) state.push(initial);
    return [state[i], (value: unknown) => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
  },
}));
beforeEach(() => {
  state.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { location: { search: '' } });
});
afterEach(() => vi.unstubAllGlobals());

function elements(node: React.ReactNode): React.ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  return React.isValidElement<{ children?: React.ReactNode }>(node) ? [node, ...elements(node.props.children)] : [];
}
function render(component: () => React.ReactElement) {
  cursor = effects.length = 0;
  return elements(component());
}

describe('계좌 붙여넣기', () => {
  function form(compact = true) {
    const onNext = vi.fn();
    const controls = () => render(() => BankAccount({ onNext, compact }));
    const input = () => controls().find(e => e.props.id === 'account-number')!.props;
    const selected = () => controls().find(e => e.props['aria-pressed'] === true)?.props.children;
    function paste(text: string, start = 0, end = input().value.length) {
      const field = input();
      const preventDefault = vi.fn();
      field.onPaste({ clipboardData: { getData: () => text }, preventDefault });
      // 1판의 브라우저 기본 동작을 모의한다. 가로채지 않은 경우에만 선택 영역을 교체한다.
      if (!preventDefault.mock.calls.length) {
        field.onChange({ target: { value: field.value.slice(0, start) + text + field.value.slice(end) } });
      }
      expect(onNext).not.toHaveBeenCalled();
      return preventDefault.mock.calls.length;
    }
    return { paste, input, selected };
  }

  it.each([
    ['국민은행 123456-01-123456', '12345601123456'],
    ['신한은행 110-123-456789', '110123456789'],
    ['우리은행 1002-123-456789', '1002123456789'],
    ['농협 302-1234-5678-11', '3021234567811'],
    ['110 123 456789', '110123456789'],
    ['신한 110-123-456789 홍길동', '110123456789'],
    ['012345678901234567890', '01234567890123456789'],
    ['우리 012345678901234567890', '01234567890123456789'],
    ['우리 01234567-12345678', '0123456712345678'],
    ['우리 1234567', '1234567'],
    ['우리 0123--4567', '01234567'],
    ['신한 01234567 우리 12345678', '0123456712345678'],
  ])('정확한 한 쌍이 아니면 기존 은행을 유지하고 숫자만 받는다 — %s', (text, digits) => {
    const bank = form();
    bank.paste('토스뱅크 01234567');
    expect(bank.paste(text)).toBe(0);
    expect(bank.selected()).toBe('토스뱅크');
    expect(bank.input().value).toBe(digits);
  });

  it('목록의 은행명과 20자리 번호는 선행 0까지 그대로 채운다', () => {
    const bank = form();
    expect(bank.paste('우리 01234567890123456789')).toBe(1);
    expect(bank.selected()).toBe('우리');
    expect(bank.input().value).toBe('01234567890123456789');
  });

  it('직접 입력 뒤 번호만 붙이면 선택 영역만 바꾼다', () => {
    const bank = form();
    bank.input().onChange({ target: { value: '001-222-333' } });
    expect(bank.paste('44 55', 3, 6)).toBe(0);
    expect(bank.input().value).toBe('0014455333');
    expect(bank.selected()).toBeUndefined();
  });

  it.each([true, false])('일반·간소 폼의 22개 은행과 한 묶음은 두 칸만 채운다 (compact=%s)', compact => {
    const bank = form(compact);
    const names = [...read('components/onboarding/BankAccount.tsx').matchAll(/code: '\d+', name: '([^']+)'/g)];
    expect(names).toHaveLength(22);
    for (const [, name] of names) {
      expect(bank.paste(` ${name}\n001-234-5678 `)).toBe(1);
      expect(React.Children.toArray(bank.selected())[0]).toBe(name);
      expect(bank.input().value).toBe('0012345678');
    }
  });

  it.each(['medical', 'gig', null] as const)('계좌가 없어도 시연 또는 확인 중에는 입력 폼을 열지 않는다 (%s)', demo => {
    vi.mocked(useDemoSession).mockReturnValue(demo);
    state.push('본인', null, true); // 이름 확인, 등록 계좌 없음, 편집 요청
    const tree = render(BankSettingsPage);
    expect(tree.some(e => e.type === BankAccount)).toBe(false);
    if (demo) expect(tree.some(e => e.props.children === '시연 계정에서는 계좌를 바꿀 수 없어요.')).toBe(true);
  });
});

describe('근무표와 목록', () => {
  const week = upcomingWeek();
  const a = { id: 'A', shift_date: week[1].date, start_time: '07:00', end_time: '15:00' };
  const b = { ...a, id: 'B', shift_date: week[2].date };
  const page = () => render(ShiftsPage);
  const grid = () => page().find(e => e.type === WeekRoster)!;
  const cards = () => page().filter(e => e.type === ShiftCard).map(e => e.props.shift.id);
  async function reload(...rows: typeof a[]) {
    listPublic.mockResolvedValue({ data: rows });
    page();
    effects.forEach(run => run());
    await new Promise(resolve => setImmediate(resolve));
    expect(listPublic).toHaveBeenCalledWith('list_public_shifts', { p_limit: 100 });
  }

  it('약사가 홈에서 직군 무관 09시 공고를 보면 카드와 상세 모두 오전으로 표시한다', async () => {
    getUser.mockResolvedValueOnce({ data: { user: { id: 'user' } } });
    const worker = { id: 'worker', role: 'pharmacist' };
    from.mockImplementationOnce(() => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: worker }) }) }),
    })).mockImplementationOnce(() => ({
      select: () => ({ eq: () => ({ in: async () => ({ data: [] }) }) }),
    }));
    listPublic.mockResolvedValueOnce({ data: [{ ...a, start_time: '09:00', required_role: 'any' }] });
    const home = () => render(() => HomeShiftPicks({}));
    home();
    effects.forEach(run => run());
    await new Promise(resolve => setImmediate(resolve));
    const card = home().find(e => e.type === ShiftCard)!;
    expect(card.props.slotName).toBe('오전');
    card.props.onApply(); // 상세 시트만 연다.
    expect(home().find(e => e.type === ApplySheet)?.props.slotName).toBe('오전');
  });

  it('선택 동작이 없는 표는 공고·확정·지원 상태를 읽을 수 있고 버튼은 없다', () => {
    const cells = {
      [`${a.shift_date}|D`]: { count: 1 },
      [`${a.shift_date}|E`]: { count: 0, state: 'confirmed' as const },
      [`${a.shift_date}|N`]: { count: 0, state: 'applied' as const },
    };
    const html = renderToStaticMarkup(React.createElement(WeekRoster, { week, cells }));
    expect(html).not.toContain('<button');
    expect(html).toContain(`${week[1].weekday} D 근무 1건`);
    expect(html).toContain(`${week[1].weekday} E 채용 확정`);
    expect(html).toContain(`${week[1].weekday} N 사업장 확인 중`);
  });

  it('선택한 칸의 마지막 공고가 사라지면 즉시 다른 날짜를 보이고 예전 선택은 되살리지 않는다', async () => {
    await reload(a, b);
    grid().props.onSelect(a.shift_date, 'D');
    expect(cards()).toEqual(['A']);
    expect(renderToStaticMarkup(grid())).toContain('aria-pressed="true"');
    await reload(b);
    expect(cards()).toEqual(['B']);
    expect(grid().props.selected).toBeNull();
    expect(page().some(e => e.props.children === '같은 칸을 다시 누르면 전체로')).toBe(false);
    const html = renderToStaticMarkup(grid());
    expect(html).not.toContain('aria-pressed="true"');
    expect(html.match(/<button\b/g)).toHaveLength(1);
    expect(html.match(/근무 없음/g)).toHaveLength(20);
    expect(html).toContain(`${week[1].weekday} 데이 근무 없음`);
    await reload(a, b);
    expect(cards()).toEqual(['A', 'B']);
  });

  it('공고가 남아 있으면 선택을 유지하고 같은 칸을 다시 누르면 해제한다', async () => {
    await reload(a, { ...a, id: 'A2' }, b);
    grid().props.onSelect(a.shift_date, 'D');
    await reload(a, b);
    expect(cards()).toEqual(['A']);
    grid().props.onSelect(a.shift_date, 'D');
    expect(cards()).toEqual(['A', 'B']);
  });

  it('빈 목록에서 전체 근무 보기를 누르면 칸 선택도 지운다', async () => {
    await reload(a);
    grid().props.onSelect(a.shift_date, 'D');
    await reload();
    page().find(e => e.props.children === '전체 근무 보기')!.props.onClick();
    await reload(a, b);
    expect(cards()).toEqual(['A', 'B']);
  });

  it('시연 시드와 되살리기의 모집 시간대를 각각 선택할 수 있다', async () => {
    const seed = read('../../supabase/seed_demo_showcase.sql').split('open_seed AS (')[1].split('END AS start_time')[0];
    const revive = read('../admin-web/lib/demo/revive-showcase.ts').split('const open: Record')[1].split('};')[0];
    const times = [...seed.matchAll(/'(\d\d:\d\d)'::time/g)].map(match => match[1]);
    expect(times).toEqual(['15:00', '23:00', '07:00']);
    expect([...revive.matchAll(/\['(\d\d:\d\d)',/g)].map(match => match[1])).toEqual(times);
    await reload(...times.map(start_time => ({ ...a, id: start_time, start_time })));
    for (const [slot, time] of [['E', '15:00'], ['N', '23:00'], ['D', '07:00']]) {
      grid().props.onSelect(a.shift_date, slot);
      expect(cards()).toEqual([time]);
    }
  });
});

describe('근무자 안내와 시연', () => {
  it.each([false, true])('상·하단 모두 약관·방침과 시연을 유지하고 클릭할 때만 카카오로 연결한다 (dark=%s)', dark => {
    const intro = read('app/worker-intro/page.tsx');
    expect(intro.match(/<WorkerStart\b/g)).toHaveLength(2);
    expect(intro).not.toContain('href="/onboarding"');
    const start = () => render(() => WorkerStart({ dark }));
    const html = renderToStaticMarkup(start()[0]);
    expect(html).toMatch(/href="\/legal\/terms".*href="\/legal\/privacy".*동의하게 돼요.*<button.*카카오로 시작하기/s);
    expect(html).toContain('href="/demo"');
    expect(startKakaoLogin).not.toHaveBeenCalled();
    start().find(e => e.type === 'button')!.props.onClick();
    expect(startKakaoLogin).toHaveBeenCalledOnce();
    expect(start().find(e => e.type === 'button')!.props.disabled).toBe(true);
  });
});
