import { NextResponse } from 'next/server';
import { consentedPrefill, kakaoAccountPrefill, kakaoSignupKeys, type KakaoPrefill } from '@/lib/kakao-prefill';

// ID 토큰에는 이름·전화번호·생년월일이 없다. 이번에 허용된 항목만 서버에서 조회한다.
async function signupFields(accessToken: unknown, keys: string[]): Promise<KakaoPrefill> {
  if (typeof accessToken !== 'string' || !accessToken || !keys.length) return {};

  try {
    const params = new URLSearchParams({ property_keys: JSON.stringify(keys.map(key => 'kakao_account.' + key)) });
    const response = await fetch('https://kapi.kakao.com/v2/user/me?' + params, {
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      cache: 'no-store', signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return {};
    const { kakao_account } = await response.json();
    return consentedPrefill(kakaoAccountPrefill(kakao_account), keys);
  } catch {
    // 선택 정보 조회가 늦거나 실패해도 기존 카카오 로그인은 계속한다.
    return {};
  }
}

export async function POST(request: Request) {
  const { code, redirectUri } = await request.json();

  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: process.env.KAKAO_REST_API_KEY!,
    redirect_uri: redirectUri,
    code,
  });

  // 카카오 콘솔에서 Client Secret 활성화 시 필수
  if (process.env.KAKAO_CLIENT_SECRET) {
    params.set('client_secret', process.env.KAKAO_CLIENT_SECRET);
  }

  const res = await fetch('https://kauth.kakao.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params,
  });

  const data = await res.json();

  if (data.error) {
    return NextResponse.json({ error: data.error_description }, { status: 400 });
  }

  const signupKeys = kakaoSignupKeys(data.scope);
  const prefill = data.id_token ? await signupFields(data.access_token, signupKeys) : {};
  return NextResponse.json({ id_token: data.id_token, prefill, signupKeys }, { headers: { 'Cache-Control': 'no-store' } });
}
