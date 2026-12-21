import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { kakaoMetadataPrefill } from '@/lib/kakao-prefill';

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return NextResponse.json({}, { status: 401, headers });
  const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).auth;
  const { data: { user }, error } = await auth.getUser(token);
  if (error || !user) return NextResponse.json({}, { status: 401, headers });
  const prefill = user.app_metadata.provider === 'kakao' ? kakaoMetadataPrefill(user.user_metadata) : {};
  return NextResponse.json({ userId: user.id, prefill }, { headers });
}
