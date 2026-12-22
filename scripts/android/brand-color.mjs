#!/usr/bin/env node
// 잇닿 근무자 앱 — '스토어에 굳는' 브랜드 색을 한 번에 확인하거나 바꿔요. 의존성 없음.
//
// 왜: 상단 띠 색은 Play 앱(AAB)의 상태 표시줄 색에 굳어요. 웹 manifest·화면만 바꾸고 AAB 를 그대로 두면
//     앱 위쪽 띠와 화면 색이 어긋나고, 맞추려면 새 AAB + 심사가 필요해요. 그래서 묶음 안의 자리들은 늘 같은 값이어야 해요.
//
// 묶음 두 개(기본색 A, 2026-12-22): 상단 띠와 미리보기 강조색은 일부러 다른 값이에요.
//   bar — 상단 띠(TWA·Gradle 상태 표시줄, 웹·초대 근무 manifest, viewport) 5곳  = deep    #1C1250
//   og  — 카톡 미리보기 그림 강조색(make-og-intro.mjs) 1곳                    = primary #4A2FD0
//
// 사용법
//   node scripts/android/brand-color.mjs                  묶음마다 지금 값을 보여 주고, 묶음 안에서 다르면 실패해요
//   node scripts/android/brand-color.mjs --bar '#1C1250'  상단 띠 5곳을 그 값으로 바꿔요
//   node scripts/android/brand-color.mjs --og '#4A2FD0'   미리보기 강조색 1곳을 그 값으로 바꿔요
//
// 바꾼 뒤 할 일(이 스크립트가 하지 않아요)
//   - --og 를 바꿨으면 그림 파일 다시 만들기: node scripts/make-og-intro.mjs (og 3장 + og-image.png)
//   - 아이콘(icon-*.png, 앱 아이콘 mipmap·splash·store_icon)·Play 그래픽(docs/play-store/assets)은 따로 다시 그려요
//   - --bar 를 바꿨으면 splash 배경(backgroundColor·background_color)도 같은 값인지 따로 봐요(이 스크립트 밖)
//   - worker-web 배포 → scripts/android/bubblewrap-update.sh → versionCode 올려 scripts/android/build-aab.sh
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HEX = '#[0-9A-Fa-f]{6}';

// [묶음, 파일, 그 값을 찾는 정규식(첫 묶음 = 앞부분, 둘째 = 색, 셋째 = 뒷부분), 설명]
export const BRAND_GROUPS = {
  bar: '상단 띠(상태 표시줄·주소창)',
  og: '카톡 미리보기 강조색',
};
export const BRAND_SPOTS = [
  ['bar', 'apps/worker-android/twa-manifest.json', new RegExp(`("themeColor":\\s*")(${HEX})(")`), 'AAB 상태 표시줄 색(Bubblewrap 원본)'],
  ['bar', 'apps/worker-android/app/build.gradle', new RegExp(`(themeColor:\\s*')(${HEX})(')`), 'AAB 상태 표시줄 색(생성된 Gradle)'],
  ['bar', 'apps/worker-web/public/manifest.json', new RegExp(`("theme_color":\\s*")(${HEX})(")`), '웹 앱 manifest(Bubblewrap 이 AAB 에도 넣음)'],
  ['bar', 'apps/worker-web/public/gig-manifest.json', new RegExp(`("theme_color":\\s*")(${HEX})(")`), '초대 근무 홈 화면 앱 manifest'],
  ['bar', 'apps/worker-web/app/layout.tsx', new RegExp(`(themeColor:\\s*')(${HEX})(')`), '브라우저 주소창 색(viewport)'],
  ['og', 'scripts/make-og-intro.mjs', new RegExp(`(const BRAND_PRIMARY = ')(${HEX})(')`), '카톡 미리보기 그림 강조색'],
];

export function readBrandSpots(root = repoRoot) {
  return BRAND_SPOTS.map(([group, file, re, label]) => {
    const text = readFileSync(resolve(root, file), 'utf8');
    const m = text.match(re);
    return { group, file, label, value: m ? m[2].toUpperCase() : null };
  });
}

// 묶음 안의 값이 모두 같은지 본다. 어긋난 묶음 이름 목록을 돌려준다(빈 배열 = 정상).
export function mismatchedGroups(spots) {
  return Object.keys(BRAND_GROUPS).filter((g) => {
    const values = new Set(spots.filter((s) => s.group === g).map((s) => s.value));
    return values.has(null) || values.size !== 1;
  });
}

function main(argv) {
  if (argv.length === 0) {
    const spots = readBrandSpots();
    for (const g of Object.keys(BRAND_GROUPS)) {
      console.log(`[${g}] ${BRAND_GROUPS[g]}`);
      for (const s of spots.filter((x) => x.group === g)) console.log(`  ${s.value ?? '(못 찾음)'}  ${s.file}  — ${s.label}`);
    }
    const bad = mismatchedGroups(spots);
    if (bad.length) {
      console.error(`\n[오류] 묶음 안에서 색이 달라요: ${bad.join(', ')}. node scripts/android/brand-color.mjs --${bad[0]} <#RRGGBB> 로 맞춰 주세요.`);
      process.exit(1);
    }
    console.log('\n묶음마다 같아요.');
    return;
  }
  const [flag, next] = argv;
  const group = flag?.startsWith('--') ? flag.slice(2) : null;
  if (!group || !(group in BRAND_GROUPS) || next === undefined) {
    console.error(`[오류] --bar '#RRGGBB' 또는 --og '#RRGGBB' 로 적어 주세요(묶음: ${Object.keys(BRAND_GROUPS).join(', ')}).`);
    process.exit(1);
  }
  if (!new RegExp(`^${HEX}$`).test(next)) {
    console.error(`[오류] #RRGGBB 형식으로 적어 주세요: ${next}`);
    process.exit(1);
  }
  const color = next.toUpperCase();
  const targets = BRAND_SPOTS.filter(([g]) => g === group);
  for (const [, file, re] of targets) {
    if (!re.test(readFileSync(resolve(repoRoot, file), 'utf8'))) {
      console.error(`[오류] ${file} 에서 색 자리를 못 찾았어요. 아무것도 바꾸지 않고 멈춰요.`);
      process.exit(1);
    }
  }
  for (const [, file, re] of targets) {
    const path = resolve(repoRoot, file);
    writeFileSync(path, readFileSync(path, 'utf8').replace(re, `$1${color}$3`));
    console.log(`바꿨어요: ${file} → ${color}`);
  }
  console.log(group === 'og'
    ? '\n다음: node scripts/make-og-intro.mjs 로 그림 다시 만들기 → worker-web 배포'
    : '\n다음: worker-web 배포 → bubblewrap-update.sh → versionCode 올려 build-aab.sh');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
