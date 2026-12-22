#!/usr/bin/env node
// 잇닿 근무자 앱 — 알림(상태 표시줄) 단색 아이콘을 만들어요. 색은 쓰지 않아요(흰색 + 투명).
//
// 왜: 안드로이드는 알림 작은 아이콘의 '알파(투명도)'만 보고 흰색으로 칠해요. 지금처럼 파란 사각형 아이콘을 쓰면
//     상태 표시줄에 흰 사각형만 보여요. 로고 모양(사각형 두 개, 겹친 칸은 비움)만 흰색으로 남긴 PNG 가 필요해요.
//
// 사용법: node scripts/android/make-monochrome-icon.mjs
//   1) apps/worker-web/public/icon-monochrome.png (192×192) — 사이트에 올라가는 원본.
//      twa-manifest.json 의 monochromeIconUrl 과 worker-web manifest.json 의 purpose:"monochrome" 이 이 파일을 가리켜요.
//   2) apps/worker-android/app/src/main/res/drawable-*/ic_notification_icon.png (24·36·48·72·96)
//      Bubblewrap 이 monochromeIconUrl 에서 받아 만드는 파일과 같은 크기예요. 사이트 배포 전에도 AAB 에 바로 들어가게 미리 넣어 둬요.
//
// 모양: public/icon-512.png 의 로고 좌표(뒤 사각형 122~292, 앞 사각형 218~390, 겹친 칸 218~292)를
//       96칸 위 8~88 로 옮겼어요(안드로이드 알림 아이콘 24dp 중 바깥 2dp 는 비움 규칙과 같은 비율).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(resolve(repoRoot, 'apps/worker-web/package.json'));
const sharp = require('sharp');

const S = 80 / (390 - 122); // 로고 폭 268px → 80칸
const at = (v) => +(8 + (v - 122) * S).toFixed(2);
const len = (v) => +(v * S).toFixed(2);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
  <defs><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="96" height="96">
    <rect x="0" y="0" width="96" height="96" fill="#fff"/>
    <rect x="${at(218)}" y="${at(218)}" width="${len(74)}" height="${len(74)}" rx="${len(18)}" fill="#000"/>
  </mask></defs>
  <g mask="url(#m)" fill="#fff">
    <rect x="${at(122)}" y="${at(122)}" width="${len(170)}" height="${len(170)}" rx="${len(42)}"/>
    <rect x="${at(218)}" y="${at(218)}" width="${len(172)}" height="${len(172)}" rx="${len(46)}"/>
  </g>
</svg>`;

async function render(size, out) {
  mkdirSync(dirname(out), { recursive: true });
  await sharp(Buffer.from(svg), { density: 72 * (size / 96) * 4 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(out);
  console.log(`만들었어요: ${out.replace(`${repoRoot}/`, '')} (${size}×${size})`);
}

await render(192, resolve(repoRoot, 'apps/worker-web/public/icon-monochrome.png'));
const DRAWABLES = { mdpi: 24, hdpi: 36, xhdpi: 48, xxhdpi: 72, xxxhdpi: 96 };
for (const [dpi, size] of Object.entries(DRAWABLES)) {
  await render(size, resolve(repoRoot, `apps/worker-android/app/src/main/res/drawable-${dpi}/ic_notification_icon.png`));
}
