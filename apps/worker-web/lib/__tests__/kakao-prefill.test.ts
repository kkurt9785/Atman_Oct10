import { afterEach, describe, expect, it, vi } from 'vitest';
import { kakaoAccountPrefill, kakaoMetadataPrefill } from '../kakao-prefill';
import { rememberKakaoSignup, takeKakaoSignup } from '../kakao-signup';
import { POST } from '@/app/api/kakao-token/route';
import { GET } from '@/app/api/onboarding/kakao/route';

const getUser = vi.hoisted(() => vi.fn());
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser } }) }));

const account = {
  name: ' 시연자 ', phone_number: '+82 10-0000-0000',
  birthyear: '2000', birthday: '0229', birthday_type: 'SOLAR',
};
const all = { name: '시연자', phone: '01000000000', birth: '20000229' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('카카오 가입 초깃값', () => {
  it('실명·한국 휴대폰·양력 생년월일만 가져온다', () => {
    expect(kakaoMetadataPrefill({ kakao_account: account })).toEqual(all);
    expect(kakaoMetadataPrefill({ ...account, name_needs_agreement: false })).toEqual(all);
    expect(kakaoAccountPrefill({ phone_number: '010-0000-0000' })).toEqual({ phone: all.phone });
  });

  it('Supabase의 닉네임·사진과 미동의 정보는 실명이나 다른 칸에 넣지 않는다', () => {
    expect(kakaoMetadataPrefill({ name: '별명', full_name: '별명', profile_nickname: '별명' })).toEqual({});
    expect(kakaoAccountPrefill({ ...account, name_needs_agreement: true,
      phone_number_needs_agreement: true, birthyear_needs_agreement: true })).toEqual({});
    for (const value of [null, {}, [], 1, '시연']) expect(kakaoAccountPrefill(value)).toEqual({});
  });

  it('누락·오류는 해당 칸만 비운다', () => {
    expect(kakaoAccountPrefill({ ...account, name: '<시연>', phone_number: '01000000000x' }))
      .toEqual({ birth: all.birth });
    expect(kakaoAccountPrefill({ ...account, name: '김', phone_number: '+1 10-0000-0000', birthday: '0230' })).toEqual({});
    for (const change of [{ birthyear: undefined }, { birthday: 229 }, { birthday: '0230' },
      { birthyear: '2001' }, { birthday_type: 'LUNAR' }, { birthday_needs_agreement: true },
      { birthyear: '2016' }, { birthyear: '1926', birthday: '0101' }]) {
      expect(kakaoAccountPrefill({ ...account, ...change }, new Date('2026-12-21T00:00:00Z')))
        .toEqual({ name: all.name, phone: all.phone });
    }
  });

  it('탭 안에서 같은 사용자에게만 한 번 전달하며 만료되면 비운다', () => {
    vi.useFakeTimers();
    rememberKakaoSignup('a', all, ['name']);
    expect(takeKakaoSignup('b')).toBeUndefined();
    expect(takeKakaoSignup('a')).toBeUndefined();
    rememberKakaoSignup('a', all, ['name']);
    expect(takeKakaoSignup('a')?.prefill).toEqual(all);
    expect(takeKakaoSignup('a')).toBeUndefined();
    rememberKakaoSignup('a', all, ['name']);
    vi.advanceTimersByTime(61_000);
    expect(takeKakaoSignup('a')).toBeUndefined();
  });
});

describe('가입 정보 서버 검사', () => {
  it('요청자의 카카오 메타데이터만 검사하고 응답을 캐시하지 않는다', async () => {
    const request = new Request('http://localhost/api/onboarding/kakao', { headers: { Authorization: 'Bearer local-test' } });
    const user = { id: 'user1', app_metadata: { provider: 'kakao' }, user_metadata: { kakao_account: account } };
    getUser.mockResolvedValueOnce({ data: { user } });
    const response = await GET(request);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ userId: 'user1', prefill: all });
    getUser.mockResolvedValueOnce({ data: { user: { ...user, app_metadata: { provider: 'email' } } } });
    expect(await (await GET(request)).json()).toEqual({ userId: 'user1', prefill: {} });
    expect((await GET(new Request(request.url))).status).toBe(401);
  });

  async function exchange(scope: string, fail = false) {
    const mock = vi.fn().mockResolvedValueOnce(Response.json({ id_token: 'local-id', access_token: 'local-access', scope }));
    if (fail) mock.mockRejectedValueOnce(new Error('timeout'));
    else mock.mockResolvedValueOnce(Response.json({ kakao_account: account }));
    vi.stubGlobal('fetch', mock);
    const response = await POST(new Request('http://localhost/api/kakao-token', {
      method: 'POST', body: JSON.stringify({ code: 'local-code', redirectUri: 'http://localhost/auth/callback' }),
    }));
    return { data: await response.json(), mock };
  }

  it('신청 전과 동의 거절 때는 로그인 결과를 유지하고 프로필을 조회하지 않는다', async () => {
    const { data, mock } = await exchange('openid profile_nickname profile_image');
    expect(mock).toHaveBeenCalledTimes(1);
    expect(data).toEqual({ id_token: 'local-id', prefill: {}, signupKeys: [] });
  });

  it('동의한 키만 조회하고 사용하며, 생일 단독으로는 생년월일을 만들지 않는다', async () => {
    const { data, mock } = await exchange('openid name birthday');
    expect(new URL(mock.mock.calls[1][0]).searchParams.get('property_keys')).toBe('["kakao_account.name"]');
    expect(data).toEqual({ id_token: 'local-id', prefill: { name: all.name }, signupKeys: ['name'] });
  });

  it('전체 동의와 조회 오류 모두 기존 ID 토큰을 보존하고 액세스 토큰을 내보내지 않는다', async () => {
    const scope = 'openid name phone_number birthyear birthday';
    for (const fail of [false, true]) {
      const { data } = await exchange(scope, fail);
      expect(data.id_token).toBe('local-id');
      expect(data.prefill).toEqual(fail ? {} : all);
      expect(JSON.stringify(data)).not.toContain('local-access');
    }
  });
});
