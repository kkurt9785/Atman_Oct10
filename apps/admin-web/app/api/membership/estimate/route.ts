import { NextRequest, NextResponse } from 'next/server';
import { getAdminContext } from '@/lib/admin-auth';
import { getShop } from '@/lib/db/shop';
import { getEstimateRoster, getEstimateSites } from '@/lib/db/temporary-estimate';
import { estimateDays, TEMPORARY_MAX_DAYS } from '@/lib/pricing-proposal';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
  const context = await getAdminContext();
  if (!context) return json({ error: '관리자 로그인이 필요해요.' }, 401);
  if ((await getShop())?.mode !== 'gig') return json({ error: '단기근무 현장에서 확인해 주세요.' }, 403);
  const params = request.nextUrl.searchParams;
  const start = params.get('start') ?? '', end = params.get('end') ?? '';
  const days = estimateDays(start, end);
  const ids = new Set(params.getAll('site'));
  if (!days || days > TEMPORARY_MAX_DAYS || !ids.size) return json({ error: '현장과 14일 이내의 이용 기간을 선택해 주세요.' }, 400);
  try {
    const available = await getEstimateSites(context.user.id);
    const selected = available.filter(site => ids.has(site.id));
    if (selected.length !== ids.size) return json({ error: '선택한 현장의 조회 권한을 다시 확인해 주세요.' }, 403);
    return json(await getEstimateRoster(context.accessToken, selected, start, end));
  } catch {
    return json({ error: '근무표를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' }, 503);
  }
}
