import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React from 'react';
import ShiftMapPage from '@/app/map/page';

const allowed = vi.hoisted(() => vi.fn());
vi.mock('@/lib/consents', () => ({ isLocationAllowed: allowed }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'worker' } } }) },
  rpc: async () => ({ data: [] }),
  from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null }) }),
} }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/components/shifts/ApplySheet', () => ({ ApplySheet: () => null }));
vi.mock('@/components/shifts/PublicFlags', () => ({ FacilityFlagBadges: () => null }));

// DOM 없이 실제 페이지의 초기 효과와 현재 위치 버튼을 실행한다.
const state: unknown[] = [];
let cursor = 0;
const effects: Array<() => void | (() => void)> = [];
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (fn: typeof effects[number]) => effects.push(fn),
  useState(initial: unknown) {
    const i = cursor++;
    if (i >= state.length) state.push(initial);
    return [state[i], (value: unknown) => { state[i] = value; }];
  },
  useRef(initial: unknown) {
    const i = cursor++;
    return state[i] ??= { current: initial };
  },
}));
const gps = vi.fn((ok: PositionCallback) => ok({ coords: { latitude: 1, longitude: 2 } } as GeolocationPosition));
function button() {
  cursor = 0;
  const map = ShiftMapPage().props.children[1];
  return React.Children.toArray(map.props.children).find(child =>
    React.isValidElement(child) && child.props['aria-label'] === '현재 위치'
  ) as React.ReactElement<{onClick: () => Promise<void>; disabled: boolean}> | undefined;
}
const flush = () => new Promise(resolve => setImmediate(resolve));
beforeEach(() => {
  state.length = effects.length = 0;
  allowed.mockReset();
  gps.mockClear();
  vi.stubGlobal('React', React);
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: gps } });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('공고를 다 읽어도 첫 동의 응답 대기 중과 거절 후에는 현재 위치를 쓸 수 없다', async () => {
  let answer!: (v: boolean) => void;
  allowed.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  expect(button()).toBeUndefined();
  effects[0]();
  await flush();
  expect(allowed).toHaveBeenCalledOnce();
  expect(button()).toBeUndefined();
  answer(false);
  await flush();
  expect(button()).toBeUndefined();
  expect(gps).not.toHaveBeenCalled();
});

it('누를 때 다시 확인하고 그 사이 철회했으면 기기 위치를 요청하지 않는다', async () => {
  let answer!: (v: boolean) => void;
  allowed.mockResolvedValueOnce(true).mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  button();
  effects[0]();
  await flush();
  const pending = button()!.props.onClick();
  expect(button()!.props.disabled).toBe(true);
  expect(gps).not.toHaveBeenCalled();
  answer(false);
  await pending;
  expect(button()).toBeUndefined();
  expect(gps).not.toHaveBeenCalled();
});

it('허용하면 위치를 얻고 이미 얻은 위치를 다시 쓸 때도 동의를 조회한다', async () => {
  allowed.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  button();
  effects[0]();
  await flush();
  await button()!.props.onClick();
  expect(gps).toHaveBeenCalledOnce();
  await button()!.props.onClick();
  expect(allowed).toHaveBeenCalledTimes(3);
  expect(button()).toBeUndefined();
  expect(gps).toHaveBeenCalledOnce();
});

it('버튼을 누르고 재확인 중 지도를 떠나면 위치를 요청하지 않는다', async () => {
  allowed.mockResolvedValue(true);
  button();
  const leave = effects[0]();
  await flush();
  const pending = button()!.props.onClick();
  leave?.();
  await pending;
  expect(gps).not.toHaveBeenCalled();
});
