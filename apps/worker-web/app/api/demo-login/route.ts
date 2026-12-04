import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const GIG_DEMO_EMAIL = 'worker-gig-demo@demo.atman.co.kr';
const ALLOWED = new Set([
  ...Array.from({ length: 6 }, (_, index) => `worker-demo-${index + 1}@demo.atman.co.kr`),
  GIG_DEMO_EMAIL,
]);
const attempts = new Map<string, { count: number; resetAt: number }>();

function rateLimited(request: NextRequest) {
  const key = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  current.count += 1;
  return current.count > 10;
}

export async function POST(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN !== '1') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (rateLimited(request)) {
    return NextResponse.json({ error: '잠시 후 다시 시도해 주세요.' }, { status: 429 });
  }
  const body = await request.json().catch(() => ({})) as { email?: unknown; code?: unknown };
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  const isGigworkerDemo = code === 'GIG2026';
  const email = isGigworkerDemo
    ? GIG_DEMO_EMAIL
    : typeof body.email === 'string' ? body.email.toLowerCase() : '';
  const password = process.env.DEMO_ACCOUNT_PASSWORD;
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!ALLOWED.has(email) || !password || !url || !anon) {
    return NextResponse.json({ error: '시연 로그인을 쓸 수 없어요.' }, { status: 403 });
  }
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    return NextResponse.json({ error: '시연 로그인에 실패했어요. 잠시 후 다시 눌러 주세요.' }, { status: 401 });
  }
  let gigInviteToken: string | null = null;
  let gigResume = false;
  if (isGigworkerDemo) {
    const { data: inviteToken, error: inviteError } = await client.rpc('reset_gigworker_invite_demo');
    if (inviteError || typeof inviteToken !== 'string') {
      // 실패 문장을 버리지 않는다 — 2026-11-17~12-04 동안 이 503 의 원인(근태 정정 이력이 초기화를 막음)을 서버 기록에서 볼 수 없었다.
      console.error('[demo-login] reset_gigworker_invite_demo 실패', inviteError?.code ?? 'no-token', inviteError?.message ?? typeof inviteToken);
      return NextResponse.json({ error: '시연 초대를 준비하지 못했어요. 잠시 뒤 다시 시도해 주세요.' }, { status: 503 });
    }
    gigInviteToken = inviteToken;
    const { data: linked, error: linkedError } = await client.from('facility_staff').select('id')
      .eq('id', '20260922-0000-4000-8000-000000000004').not('worker_id', 'is', null).maybeSingle();
    if (linkedError) {
      console.error('[demo-login] 진행 중 시연 확인 실패', linkedError.code, linkedError.message);
      return NextResponse.json({ error: '진행 중인 시연을 확인하지 못했어요.' }, { status: 503 });
    }
    gigResume = Boolean(linked);
  }
  const { error: readinessError } = await client.rpc('prepare_my_demo_worker');
  if (readinessError) {
    console.error('[demo-login] prepare_my_demo_worker 실패', readinessError.code, readinessError.message);
    return NextResponse.json({ error: '시연 근무 시간을 준비하지 못했어요. 잠시 후 다시 시도해 주세요.' }, { status: 503 });
  }
  return NextResponse.json({
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    gigInviteToken,
    gigResume,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
