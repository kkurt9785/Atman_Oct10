// 안 A(2026-12-22): Play 앱(TWA) 안에서만 현금 리워드를 숨긴다. 웹(크롬·홈 화면 앱)은 그대로다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectPlayAppLaunch } from '../play-app';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

describe('Play 앱 판정', () => {
  it.each([
    ['android-app://kr.co.itdot.worker/', '', true],
    ['android-app://kr.co.itdot.worker', '?ref=abc', true],
    ['', '?app=play', true],
    ['https://itdot.co.kr/home', '', false],
    ['android-app://com.kakao.talk/', '', false],
    ['', '?app=web', false],
  ])('referrer=%s search=%s → %s', (referrer, search, expected) => {
    expect(detectPlayAppLaunch(referrer, search)).toBe(expected);
  });
});

describe('리워드 노출', () => {
  it('내 정보의 리워드 카드는 Play 앱에서 빠진다', () => {
    const page = read('app/settings/page.tsx');
    expect(page).toContain('const rewardsCard = playApp ? null : (');
    expect(page).toMatch(/useEffect\(\(\) => \{ setPlayApp\(isPlayApp\(\)\); \}, \[\]\)/);
  });

  it('/rewards 는 Play 앱에서 초대 코드·리워드 RPC 보다 먼저 멈춘다', () => {
    const page = read('app/rewards/page.tsx');
    const stop = page.indexOf('if(isPlayApp()){setPlayApp(true);setLoading(false);return;}');
    expect(stop).toBeGreaterThan(0);
    expect(stop).toBeLessThan(page.indexOf("localStorage.setItem('itdat_referral_code'"));
    expect(stop).toBeLessThan(page.indexOf("rpc('accept_my_worker_referral'"));
    expect(stop).toBeLessThan(page.indexOf("rpc('get_my_launch_reward_status')"));
  });

  it('표시는 sessionStorage 에만 남긴다(TWA 와 크롬이 localStorage 를 같이 써서)', () => {
    const lib = read('lib/play-app.ts');
    expect(lib).toContain('sessionStorage');
    expect(lib).not.toMatch(/localStorage\.setItem/);
    expect(read('components/ClientLayout.tsx')).toContain('markPlayAppLaunch();');
  });
});
