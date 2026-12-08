// 초대 토큰은 UUID 다. 모양이 다르면 서버(uuid 인자)가 형식 오류를 내 '연결 상태' 안내로 떨어지므로, 서버에 묻기 전에 이 함수로 거른다.
export function isInviteToken(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// 초대 링크(또는 토큰만) → 토큰. 사장님이 보낸 카톡 문자 전체를 복사해 와도 그 안의 링크를 찾아낸다.
export function parseInviteToken(value: string): string | null {
  const text = value.trim();
  if (isInviteToken(text)) return text;
  const candidate = text.match(/https?:\/\/\S+/)?.[0] ?? text;
  try {
    const url = new URL(candidate);
    // 잇닿 주소의 토큰만 받는다 — 다른 사이트 주소의 ?token= 을 잇닿 초대로 열지 않는다(2026-12-08 QA2). localhost 는 로컬 개발용
    if (!isItdotHost(url.hostname)) return null;
    return url.searchParams.get('token');
  } catch { return null; }
}

function isItdotHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'itdot.co.kr' || host.endsWith('.itdot.co.kr') || host === 'localhost' || host === '127.0.0.1';
}
