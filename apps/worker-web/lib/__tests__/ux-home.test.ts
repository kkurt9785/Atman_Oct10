import { readFileSync } from 'node:fs';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeShiftPicks } from '@/components/worker/HomeShiftPicks';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { homeRoster } from '../home-roster';
import { applyToShift } from '../shifts';

const { renderToStaticMarkup }: { renderToStaticMarkup: (node: React.ReactNode) => string } = require('react-dom/server');
const now = new Date('2026-12-20T22:00:00+09:00');
const read = (file: string) => readFileSync(new URL('../../../../' + file, import.meta.url), 'utf8');
const revive = read('apps/admin-web/lib/demo/revive-showcase.ts');
const openTimes = revive.slice(revive.indexOf('const open: Record'), revive.indexOf('return (kind ==='));
const starts = Array.from(openTimes.matchAll(/\['(\d{2}:\d{2})',/g), ([, start_time]) => ({ shift_date: '2026-12-21', start_time }));
it.each(['rn', 'na', 'pharmacist', 'pharmacy_staff'])('시연 %s · 되살린 3교대 공고와 한국 날짜 7일 경계', role => {
  expect(starts).toHaveLength(3);
  expect(read('scripts/setup_demo_worker_accounts.py')).toContain('"' + role + '"');
  const cells = homeRoster([
    { shift_date: '2026-12-27', start_time: '07:00' },
    { shift_date: '2026-12-26', start_time: '23:00' },
    ...starts,
  ], role, now);
  expect(cells.map(c => c.name)).toEqual(role.startsWith('pharm') ? ['오전', '오후', '야간'] : ['데이', '이브닝', '나이트']);
  expect(cells.map(c => c.count)).toEqual([1, 1, 2]);
  expect(cells.map(c => c.first)).toEqual(['내일 07:00', '내일 15:00', '내일 23:00']);
});

// 2026-12-22 깎기 8: 홈 공고는 '내 조건 공고 · 날짜순' 두 장 — 지난 근무와 같은 시간 공고('27')를 이력으로 한 장 더 붙이던 것은 뺐다.
// 실제 홈·시트의 핸들러를 실행한다. 조회·지원은 로컬 응답으로만 대체한다.
const rows = ['20', '23', '26', '27', '21', '19'].map((day, i) => ({
  id: day, facility_id: 'f' + day, required_role: 'rn', shift_date: '2026-12-' + day,
  start_time: '23:00', end_time: '07:00', is_overnight: true, estimated_total_pay: 0, hourly_wage: 0,
  notes: 'DEMO-SHOWCASE-OPEN-' + i,
}));
const loadFlagsMock = vi.hoisted(() => vi.fn(async () => new Map()));
vi.mock('../shifts', () => ({ applyToShift: vi.fn() }));
vi.mock('../supabase', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
  rpc: async () => ({ data: rows }),
  from: (table: string) => ({
    select() { return this; }, eq() { return this; }, not() { return this; }, order() { return this; }, limit() { return this; },
    in: async () => ({ data: [{ shift_id: '21' }] }),
    maybeSingle: async () => ({ data: table === 'workers' ? { id: 'self', role: 'rn' } : { shifts: rows[3] } }),
  }),
} }));
vi.mock('../public-flags', () => ({ loadPublicFlags: loadFlagsMock }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/components/shifts/ShiftCard', () => ({ ShiftCard: () => null }));
vi.mock('@/components/shifts/FacilitySheet', () => ({ FacilitySheet: () => null }));
vi.mock('@/components/shifts/PublicFlags', () => ({ PublicFlagNotes: () => null }));
vi.mock('@/components/shifts/ReportPostingForm', () => ({ ReportPostingForm: () => null }));
vi.mock('@/components/worker/PushNudge', () => ({ PushNudge: () => null }));

// node 환경에서 두 컴포넌트의 상태를 따로 유지한다.
function hooks() { return { values: [] as unknown[], effects: [] as Array<() => void>, index: 0 }; }
let home = hooks(), sheet = hooks(), active = home;
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const { values } = active, i = active.index++;
    if (i >= values.length) values[i] = initial;
    return [values[i], (v: unknown) => { values[i] = typeof v === 'function' ? v(values[i]) : v; }];
  },
  useMemo: (fn: () => unknown) => fn(),
  useRef(initial: unknown) { return active.values[active.index++] ??= { current: initial }; },
  useEffect(fn: () => void) { active.effects.push(fn); },
}));
function elements(node: React.ReactNode): React.ReactElement[] {
  return React.Children.toArray(node).flatMap(child =>
    React.isValidElement<{ children?: React.ReactNode }>(child) ? [child, ...elements(child.props.children)] : []);
}
const refresh = vi.fn();
function renderHome() {
  active = home;
  active.index = active.effects.length = 0;
  return elements(HomeShiftPicks({ onApplied: refresh }));
}
function renderSheet() {
  const props = renderHome().find(e => e.type === ApplySheet)!.props;
  active = sheet;
  active.index = active.effects.length = 0;
  return elements(ApplySheet(props));
}
function content(node: React.ReactNode) {
  return renderToStaticMarkup(node).replace(/<[^>]+>/g, '');
}
async function simulateApply(result: Awaited<ReturnType<typeof applyToShift>>) {
  vi.mocked(applyToShift).mockResolvedValueOnce(result);
  const button = renderSheet().find(e => e.type === 'button' && !e.props.disabled && content(e).endsWith('지원하기'));
  await button!.props.onClick();
}
function summary() {
  const tree = renderHome();
  return {
    roster: content(tree.find(e => e.type === 'dl')),
    cards: tree.filter(e => e.type === ShiftCard).map(e => e.props.shift.id),
    dialog: tree.some(e => e.type === ApplySheet),
  };
}
describe('홈에서 지원 창 닫기', () => {
  let back: () => void;
  let keyDown: (event: { key: string; preventDefault: () => void }) => void;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    vi.stubGlobal('React', React);
    vi.stubGlobal('window', {
      history: { pushState: vi.fn() },
      addEventListener: (event: string, fn: () => void) => { if (event === 'popstate') back = fn; },
    });
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', {
      body: { style: {} },
      addEventListener: (event: string, fn: typeof keyDown) => { if (event === 'keydown') keyDown = fn; },
    });
    home = hooks(); sheet = hooks(); refresh.mockClear(); loadFlagsMock.mockClear();
    renderHome();
    home.effects.forEach(fn => fn());
    await new Promise(resolve => setImmediate(resolve));
    expect(summary()).toEqual({ roster: '데이0건이브닝0건나이트3건오늘 23:00', cards: ['20', '23'], dialog: false });
    const homeTree = renderHome();
    const firstCard = homeTree.find(e => e.type === ShiftCard)!;
    expect(firstCard.props.slotName).toBe('나이트');
    expect(firstCard.props.showDeductionNotice).toBe(false);
    expect(content(homeTree[0])).toContain('공제 후 금액은 사업장이 확인해요.');
    firstCard.props.onApply();
    const openedTree = renderHome();
    expect(openedTree.find(e => e.type === ApplySheet)?.props.slotName).toBe('나이트');
    home.effects[0](); // useSheetBackClose가 기록을 쌓는다.
    renderSheet();
    sheet.effects.forEach(fn => fn()); // 공표 조회·키보드 닫기
    await new Promise(resolve => setImmediate(resolve));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it.each(['확인', '배경', '뒤로 가기', 'Escape'])('성공 뒤 %s · 첫 공고만 빼고 일정은 한 번 갱신한다', async close => {
    await simulateApply({ ok: true, applicationId: 'test' });
    const success = renderSheet();
    expect(summary().dialog).toBe(true);
    if (close === '뒤로 가기') back();
    else if (close === 'Escape') keyDown({ key: 'Escape', preventDefault: vi.fn() });
    else if (close === '배경') success.find(e => e.type === 'div' && e.props.onClick)!.props.onClick();
    else success.find(e => e.props.children === '확인')!.props.onClick();
    expect(summary()).toEqual({ roster: '데이0건이브닝0건나이트2건12/23 23:00', cards: ['23', '26'], dialog: false });
    // 앞으로 당겨진 셋째 카드(f26) 공표 정보를 다시 조회한다.
    home.effects.at(-1)!();
    await new Promise(resolve => setImmediate(resolve));
    expect(loadFlagsMock).toHaveBeenLastCalledWith(['f23', 'f26']);
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('T3-02b · 공제 안내 → 첫 공고 카드 → 7일 요약 순서(375×667 첫 화면에서 첫 공고가 요약보다 먼저)', () => {
    const tree = renderHome();
    const notice = tree.findIndex(e => e.type === 'p' && content(e).includes('공제 후 금액은 사업장이 확인해요.'));
    const firstCard = tree.findIndex(e => e.type === ShiftCard);
    const lastCard = tree.findLastIndex(e => e.type === ShiftCard);
    const roster = tree.findIndex(e => e.type === 'div' && e.props['data-home-roster'] === '1');
    expect(notice).toBeGreaterThanOrEqual(0);
    expect(firstCard).toBeGreaterThan(notice);
    expect(roster).toBeGreaterThan(lastCard);
    expect(content(tree[roster])).toContain('오늘부터 7일 · 첫 시작 시각');
  });
  it('일반 오류는 시연 제한으로 바꾸지 않고 재시도를 허용한다', async () => {
    await simulateApply({ ok: false, message: '연결이 끊겼어요.' });
    const labels = content(renderSheet()[0]);
    expect(labels).toContain('다시 시도');
    expect(labels).not.toContain('시연에서는 할 수 없어요');
    expect(refresh).not.toHaveBeenCalled();
  });
  it('성공 전 취소는 집계와 일정을 바꾸지 않는다', () => {
    renderSheet().find(e => e.props.children === '취소')!.props.onClick();
    expect(summary()).toEqual({ roster: '데이0건이브닝0건나이트3건오늘 23:00', cards: ['20', '23'], dialog: false });
    expect(refresh).not.toHaveBeenCalled();
  });
  it.each(['시연에서는 지원할 수 없어요.', 'DEMO_BLOCKED'])('%s · 시연 제한은 안내하고 공고를 남긴다', async message => {
    await simulateApply({ ok: false, message });
    const labels = content(renderSheet()[0]);
    expect(labels).toContain('시연에서는 할 수 없어요');
    expect(labels).not.toContain('지원 실패');
    expect(labels).not.toContain('다시 시도');
    back();
    expect(summary().cards).toEqual(['20', '23']);
    expect(refresh).not.toHaveBeenCalled();
  });
});
