// Play 앱(TWA, apps/worker-android)에 '굳는 값'과 심사에 걸리는 공개 파일을 지킨다(2026-12-22 스토어 정리).
// AAB 에 들어간 값은 웹 배포로 못 고친다 — 웹 쪽과 어긋나면 새 AAB + 심사가 필요하다.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const repo = (path: string) => new URL('../../../../' + path, import.meta.url);
const text = (path: string) => readFileSync(repo(path), 'utf8');
const json = (path: string) => JSON.parse(text(path));

const twa = json('apps/worker-android/twa-manifest.json');
const gradle = text('apps/worker-android/app/build.gradle');
const webManifest = json('apps/worker-web/public/manifest.json');

// 투명 PNG(8비트 RGBA, 비월) 를 픽셀로 푼다 — 의존성 없이 알림 아이콘을 검사하려고.
function decodeRgbaPng(buf: Buffer) {
  expect(buf.subarray(1, 4).toString('latin1')).toBe('PNG');
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  const bitDepth = buf[24], colorType = buf[25], interlace = buf[28];
  expect({ bitDepth, colorType, interlace }).toEqual({ bitDepth: 8, colorType: 6, interlace: 0 });
  const idat: Buffer[] = [];
  for (let at = 8; at < buf.length;) {
    const len = buf.readUInt32BE(at), type = buf.subarray(at + 4, at + 8).toString('latin1');
    if (type === 'IDAT') idat.push(buf.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4, out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= 4 ? out[y * stride + x - 4] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? out[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      out[y * stride + x] = (v + pred) & 0xff;
    }
  }
  return { width, height, pixels: out };
}

describe('알림 단색 아이콘(흰 사각형 문제)', () => {
  it('TWA 와 웹 manifest 가 같은 단색 아이콘을 가리키고, 그 파일이 사이트에 있다', () => {
    expect(twa.monochromeIconUrl).toBe('https://itdot.co.kr/icon-monochrome.png');
    expect(webManifest.icons).toContainEqual(expect.objectContaining({ src: '/icon-monochrome.png', purpose: 'monochrome' }));
    expect(existsSync(repo('apps/worker-web/public/icon-monochrome.png'))).toBe(true);
    // build.gradle 은 고칠 곳이 없다 — AndroidManifest 의 SMALL_ICON 이 drawable 을 가리킨다
    expect(text('apps/worker-android/app/src/main/AndroidManifest.xml')).toMatch(/trusted\.SMALL_ICON"\s+android:resource="@drawable\/ic_notification_icon"/);
  });

  it.each([
    ['apps/worker-web/public/icon-monochrome.png', 192],
    ['apps/worker-android/app/src/main/res/drawable-mdpi/ic_notification_icon.png', 24],
    ['apps/worker-android/app/src/main/res/drawable-hdpi/ic_notification_icon.png', 36],
    ['apps/worker-android/app/src/main/res/drawable-xhdpi/ic_notification_icon.png', 48],
    ['apps/worker-android/app/src/main/res/drawable-xxhdpi/ic_notification_icon.png', 72],
    ['apps/worker-android/app/src/main/res/drawable-xxxhdpi/ic_notification_icon.png', 96],
  ])('%s 는 흰색 + 투명뿐이고 사각형으로 꽉 차지 않는다', (path, size) => {
    const { width, height, pixels } = decodeRgbaPng(readFileSync(repo(path)));
    expect([width, height]).toEqual([size, size]);
    let visible = 0, colored = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] === 0) continue;
      visible++;
      if (pixels[i] < 250 || pixels[i + 1] < 250 || pixels[i + 2] < 250) colored++;
    }
    expect(colored).toBe(0);
    const ratio = visible / (width * height);
    expect(ratio).toBeGreaterThan(0.3);
    expect(ratio).toBeLessThan(0.7); // 옛 아이콘(파란 사각형)은 거의 꽉 찬다
  });
});

describe('주소로 열리는 공개 그림(카톡 미리보기·심사)', () => {
  it("og-image.png 는 '매칭 수수료 0원' 옛 판이 아니고 근무자 그림과 같다", () => {
    const sha = (path: string) => createHash('sha256').update(readFileSync(repo(path))).digest('hex');
    expect(sha('apps/worker-web/public/og-image.png')).not.toBe('ba34dd3a79e6f639917f354ece14ec7e3b3e1aecb10e3e508450b69fc1ad90c0');
    expect(sha('apps/worker-web/public/og-image.png')).toBe(sha('apps/worker-web/public/og/intro-worker.png'));
  });

  it('미리보기 그림을 만드는 스크립트 문구에 금지어가 없다', () => {
    const cards = text('scripts/make-og-intro.mjs').split('const CARDS = [')[1].split('];')[0];
    expect(cards).not.toMatch(/매칭|중개|소개|추천/);
    expect(cards).toContain("'../og-image.png'");
  });
});

describe('assetlinks.json', () => {
  it('패키지 이름이 TWA 와 같고 지문이 SHA-256 형식이다', () => {
    const [statement] = json('apps/worker-web/public/.well-known/assetlinks.json');
    expect(statement.relation).toEqual(['delegate_permission/common.handle_all_urls']);
    expect(statement.target.namespace).toBe('android_app');
    expect(statement.target.package_name).toBe(twa.packageId);
    expect(statement.target.sha256_cert_fingerprints.length).toBeGreaterThan(0);
    for (const fp of statement.target.sha256_cert_fingerprints) expect(fp).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });
});

describe('AAB 에 굳는 값이 웹·생성 파일과 어긋나지 않는다', () => {
  const gradleValue = (key: string) => gradle.match(new RegExp(`${key}:\\s*'([^']*)'`))?.[1];

  it('패키지·이름·시작 주소', () => {
    expect(twa.packageId).toBe('kr.co.itdot.worker');
    expect(gradle).toContain(`applicationId "${twa.packageId}"`);
    expect(gradleValue('name')).toBe(twa.name);
    expect(gradleValue('launcherName')).toBe(twa.launcherName);
    expect(gradleValue('launchUrl')).toBe(twa.startUrl);
    expect(twa.host).toBe('itdot.co.kr');
  });

  // 기본색 A(2026-12-22): 상단 띠(deep)와 미리보기 강조색(primary)은 다른 묶음이다 — scripts/android/brand-color.mjs 의 BRAND_SPOTS 와 같은 자리.
  const hex = (v: string | undefined) => v?.toUpperCase();
  const barValues = () => [
    twa.themeColor,
    gradleValue('themeColor'),
    webManifest.theme_color,
    json('apps/worker-web/public/gig-manifest.json').theme_color,
    text('apps/worker-web/app/layout.tsx').match(/themeColor:\s*'(#[0-9A-Fa-f]{6})'/)?.[1],
  ].map(hex);
  const palette = text('apps/worker-web/brand-palette.ts');
  const paletteHex = (key: string) => hex(palette.match(new RegExp(`\\n\\s*'?${key}'?:\\s*'(#[0-9A-Fa-f]{6})'`))?.[1]);
  const ogValue = () => hex(text('scripts/make-og-intro.mjs').match(/const BRAND_PRIMARY = '(#[0-9A-Fa-f]{6})'/)?.[1]);

  it('상단 띠 색(bar)이 TWA·Gradle·웹 manifest·초대 근무 manifest·viewport 5곳에서 같다', () => {
    const values = barValues();
    expect(values.every(Boolean), `상단 띠 자리를 못 찾았어요: ${values.join(', ')}`).toBe(true);
    expect(new Set(values).size, `상단 띠 색이 자리마다 달라요: ${values.join(', ')} — node scripts/android/brand-color.mjs --bar <#RRGGBB>`).toBe(1);
    expect(values[0], '상단 띠는 brand-palette.ts 의 deep 과 같아야 해요').toBe(paletteHex('deep'));
  });

  it('미리보기 강조색(og)은 brand-palette.ts 의 primary 와 같다(상단 띠와는 다른 묶음)', () => {
    const og = ogValue();
    expect(og).toMatch(/^#[0-9A-F]{6}$/);
    expect(og, `미리보기 강조색이 primary 와 달라요 — node scripts/android/brand-color.mjs --og <#RRGGBB>`).toBe(paletteHex('primary'));
  });

  it('바로가기 이름·주소가 TWA·Gradle·웹 manifest 에서 같다', () => {
    // 고리 3차 ①: 바로가기 주소에 ?from=shortcut 이 붙으므로 경로+쿼리로 비교한다
    const pq = (url: string) => { const u = new URL(url, 'https://itdot.co.kr'); return u.pathname + u.search; };
    const fromTwa = twa.shortcuts.map((s: { name: string; url: string }) => [s.name, pq(s.url)]);
    const fromWeb = webManifest.shortcuts.map((s: { name: string; url: string }) => [s.name, pq(s.url)]);
    const fromGradle = [...gradle.matchAll(/\[name:'([^']+)', short_name:'[^']+', url:'([^']+)'/g)].map((m) => [m[1], pq(m[2])]);
    expect(fromGradle).toEqual(fromTwa);
    expect(fromWeb).toEqual(fromTwa);
  });
});
