// 고리 3차 ①③(2026-12-22 사용자 '고리 3차 전부 추천대로').
// ① 앱 아이콘 길게 누르기 바로가기: 출근하기·내 근무가 앞에, 근무 찾기·초대 근무는 그대로 — TWA·Gradle·웹 manifest·생성 XML 이 같아야 한다.
// ③ 관리자 근태 '퇴근 완료' 줄의 '다음 근무 요청' — 확인 시트를 거쳐 기존 요청 화면(/shifts/new?workerId=)으로만 간다.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { isMedicalShellPath } from '@/lib/worker-mode';
import { gigPathFor } from '@/lib/notification-scope';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));

const repo = (path: string) => new URL('../../../../' + path, import.meta.url);
const text = (path: string) => readFileSync(repo(path), 'utf8');
const json = (path: string) => JSON.parse(text(path));
const pathAndQuery = (url: string) => { const u = new URL(url, 'https://itdot.co.kr'); return u.pathname + u.search; };

const EXPECTED = [
  ['출근하기', '/workplace?from=shortcut'],
  ['내 근무', '/applications?from=shortcut'],
  ['근무 찾기', '/home'],
  ['초대 근무', '/gig'],
];

describe('① 아이콘 바로가기', () => {
  it('TWA·Gradle·웹 manifest·설치본 manifest 가 같은 4개를 같은 순서로 가진다', () => {
    const twa = json('apps/worker-android/twa-manifest.json').shortcuts.map((s: { name: string; url: string }) => [s.name, pathAndQuery(s.url)]);
    const web = json('apps/worker-web/public/manifest.json').shortcuts.map((s: { name: string; url: string }) => [s.name, s.url]);
    const raw = json('apps/worker-android/app/src/main/res/raw/web_app_manifest.json').shortcuts.map((s: { name: string; url: string }) => [s.name, s.url]);
    const gradle = [...text('apps/worker-android/app/build.gradle').matchAll(/\[name:'([^']+)', short_name:'[^']+', url:'([^']+)', icon:'([^']+)'\]/g)];
    expect(twa).toEqual(EXPECTED);
    expect(web).toEqual(EXPECTED);
    expect(raw).toEqual(EXPECTED);
    expect(gradle.map((m) => [m[1], pathAndQuery(m[2])])).toEqual(EXPECTED);
    // Android 바로가기는 4개까지(build.gradle 의 assert 와 같은 한도)
    expect(gradle.length).toBeLessThanOrEqual(4);
  });

  it('바로가기 이름은 짧은 글자로, 매칭 같은 표현이 없다', () => {
    for (const [name] of EXPECTED) {
      expect(name.length).toBeLessThanOrEqual(12);
      expect(name).not.toMatch(/매칭|추천|맞춤/);
    }
  });

  it('Gradle 이 가리키는 아이콘 파일이 모든 해상도에 있고, 생성 XML 도 같은 주소를 가진다', () => {
    const gradle = [...text('apps/worker-android/app/build.gradle').matchAll(/icon:'(shortcut_\d)'/g)].map((m) => m[1]);
    for (const dpi of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
      for (const icon of gradle) expect(existsSync(repo(`apps/worker-android/app/src/main/res/drawable-${dpi}/${icon}.png`)), `${dpi}/${icon}`).toBe(true);
    }
    const xml = [...text('apps/worker-android/app/src/main/res/xml/shortcuts.xml').matchAll(/android:data='https:\/\/itdot\.co\.kr([^']+)'/g)].map((m) => m[1]);
    expect(xml).toEqual(EXPECTED.map(([, url]) => url));
  });

  it('바로가기로 온 두 제품 사용자는 마지막 모드가 초대 근무면 셸 가드가 /gig 로 보낸다(자동 출근 없음)', () => {
    const guard = text('apps/worker-web/components/WorkerShellGuard.tsx');
    expect(guard).toContain("get('from') === 'shortcut' && getGigworkerModePreference()");
    expect(guard).not.toMatch(/check_in|checkIn\(|\.rpc\(/);
  });

  it('출근하기·내 근무 주소는 실제 화면이고, 초대 근무만 쓰는 사람은 셸 가드가 /gig 로 보낸다', () => {
    expect(existsSync(repo('apps/worker-web/app/workplace/page.tsx'))).toBe(true);
    expect(existsSync(repo('apps/worker-web/app/applications/page.tsx'))).toBe(true);
    // 출근 화면: 직원 출퇴근과 '오늘 확정된 공고 근무'의 출근 단추가 이 화면에 있다
    expect(text('apps/worker-web/app/workplace/page.tsx')).toContain('오늘 확정된 공고 근무');
    expect(isMedicalShellPath('/workplace')).toBe(true);
    expect(isMedicalShellPath('/applications')).toBe(true);
    expect(gigPathFor('/workplace')).toBe('/gig');
    expect(gigPathFor('/applications')).toBe('/gig');
  });
});

describe('③ 퇴근 완료 줄의 다음 근무 요청', () => {
  const sheet = text('apps/admin-web/app/timesheet/NextShiftRequest.tsx');
  const dashboard = text('apps/admin-web/app/timesheet/AttendanceDashboard.tsx');

  it('퇴근 완료 + 공고 근무 줄에서만, 초대 근무 사업장이 아닐 때만 보인다', () => {
    expect(dashboard).toContain("person.status==='completed'&&shiftRow&&!isGigworker&&<NextShiftRequest workerId={shiftRow.id}");
  });

  it('누르면 바로 기존 요청 화면으로 간다(결정 카드 4 → 1). 요청을 보내지는 않는다', () => {
    expect(sheet).toContain('/shifts/new?workerId=${encodeURIComponent(workerId)}');
    expect(sheet).not.toContain('showModal');
    // 새 RPC·DB 호출이 없다
    expect(sheet).not.toMatch(/supabase|\.rpc\(|fetch\(|WorkforceActionForm/);
  });

  it('문구는 해요체이고 매칭 표현이 없으며, 누름 영역은 44px 이상이다', () => {
    const korean = [...sheet.matchAll(/>([^<>{}]*[가-힣][^<>{}]*)</g)].map((m) => m[1].trim()).filter(Boolean);
    expect(korean.length).toBeGreaterThan(0);
    for (const line of korean) expect(line).not.toMatch(/매칭|추천|맞춤/);
    expect(sheet).not.toMatch(/text-\[(0\.(6|7)\d*rem|1[0-2]px)\]|text-xs/);
    for (const button of sheet.matchAll(/<(button|Link)[^>]*className="([^"]+)"/g)) expect(button[2]).toMatch(/min-h-1[12]/);
  });
});
