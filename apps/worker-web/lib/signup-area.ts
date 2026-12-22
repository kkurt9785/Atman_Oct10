// 가입 마지막 화면의 활동 지역 고르기(2026-12-22 깎기 8).
// 위치는 누른 순간 브라우저에서 한 번만 읽고, 가장 가까운 서비스 지역 이름만 고른다 — 좌표는 서버로 보내지 않는다.
// 서비스 지역(ActivityArea.tsx 의 SUGGESTIONS)에서 너무 멀면 고르지 않는다: 먼 지역을 억지로 붙이면 '수원 팔달구 고정'과 같은 문제다.
export const NEAR_AREA_LIMIT_KM = 30;

type Coords = { lat: number; lng: number };

export function distanceKm(a: Coords, b: Coords): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** 내 위치에서 가장 가까운 서비스 지역. 모든 지역이 NEAR_AREA_LIMIT_KM 보다 멀면 null */
export function nearestArea(here: Coords, labels: readonly string[], coords: Record<string, Coords>): string | null {
  let best: { label: string; km: number } | null = null;
  for (const label of labels) {
    const at = coords[label];
    if (!at) continue;
    const km = distanceKm(here, at);
    if (!best || km < best.km) best = { label, km };
  }
  return best && best.km <= NEAR_AREA_LIMIT_KM ? best.label : null;
}
