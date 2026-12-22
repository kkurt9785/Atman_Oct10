// 가입 때 활동 지역을 묻지 않는다(2026-12-09). 이 기본값으로 시작하고, 근무 찾기 > 지역 설정(/settings/location)에서 바꾼다.
// 지역 화면(components/onboarding/ActivityArea.tsx)이 처음 골라 두던 값과 같다 — 좌표는 lib/service-areas.ts 의 AREA_COORDS['수원 팔달구'].
export const DEFAULT_AREA = { label: '수원 팔달구', radius_km: 5, lat: 37.2636, lng: 127.0305 };

/** 화면 안내용: '수원 팔달구·반경 5km' */
export const DEFAULT_AREA_TEXT = `${DEFAULT_AREA.label}·반경 ${DEFAULT_AREA.radius_km}km`;
