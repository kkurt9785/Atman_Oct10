// 잇닿 검증 측정 스크립트(admin·worker·marketing-measure.mjs) 공통 — 실행 인자와 브라우저 찾기.
//
// 세 스크립트 모두 같은 방식으로 돌린다:
//   node scripts/review/<이름>-measure.mjs <결과 폴더>
//   → <결과 폴더>/<이름>-measure.json, 스크린샷 <결과 폴더>/shots/<이름>/
// 결과 JSON 이 이미 있으면 멈춘다. 지난 결과는 다음 비교의 기준값이라 덮어쓰지 않는다
// (같은 날 두 번째로 재면 폴더 이름 끝에 -2 를 붙인다. 정말 덮어쓸 때만 OVERWRITE=1).
import {createRequire} from 'node:module';
import {existsSync, mkdirSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// playwright-core 는 이 레포에 설치돼 있지 않다(새로 설치하지 않는다).
// 찾는 순서: PLAYWRIGHT_CORE 환경변수 → 평소 require 탐색 → 이 PC 에 있는 자리.
export function loadChromium() {
  const require = createRequire(import.meta.url);
  const candidates = [process.env.PLAYWRIGHT_CORE, 'playwright-core', path.join(os.homedir(), 'lumenix/main/node_modules/playwright-core')].filter(Boolean);
  for (const candidate of candidates) {
    try { return require(candidate).chromium; } catch { /* 다음 후보 */ }
  }
  console.error('playwright-core 를 찾지 못했어요. PLAYWRIGHT_CORE=<폴더 경로> 로 알려 주세요.');
  process.exit(2);
}

// 목록 안 항목에 붙이는 이름표(step · target@size · text). 없으면 null → 순번을 쓴다.
// measure-diff 와 measure-floor 가 같은 칸 이름(예: flows.signup[terms].taps)을 쓰도록 여기 한곳에 둔다.
export function cellLabel(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.step === 'string') return o.step;
  if (typeof o.target === 'string' && typeof o.size === 'string') return `${o.target}@${o.size}`;
  if (typeof o.text === 'string') return o.text;
  return null;
}

// name: 'admin' | 'worker' | 'marketing'
export function resolveOut(name) {
  const dir = process.argv[2];
  if (!dir || dir.startsWith('-')) {
    console.error(`사용: node scripts/review/${name}-measure.mjs <결과 폴더>\n  예: node scripts/review/${name}-measure.mjs docs/review/2026-12-05`);
    process.exit(2);
  }
  const outDir = path.resolve(dir);
  const json = path.join(outDir, `${name}-measure.json`);
  if (existsSync(json) && process.env.OVERWRITE !== '1') {
    console.error(`이미 있어요: ${json}\n지난 결과는 기준값이라 덮어쓰지 않아요. 다른 폴더를 주세요(같은 날 두 번째면 끝에 -2).`);
    process.exit(2);
  }
  const shots = path.join(outDir, 'shots', name);
  mkdirSync(shots, {recursive: true});
  return {outDir, json, shots};
}

// 맨 마지막에, 결과 JSON 을 저장한 뒤에 부른다(닫기를 먼저 기다리면 결과를 못 쓴다).
// 시스템 Chrome 은 자기가 꺼진 뒤에도 따라 뜬 프로세스(chrome_crashpad_handler·GoogleUpdater)가 출력 통로를 쥐고 있어
// browser.close() 가 끝나지 않을 때가 있다 — 2026-12-04 재측정에서 세 스크립트가 화면은 다 찍고도 10분 넘게 멈춰 결과가 안 남았다.
// 그래서 닫기는 5초만 기다리고 끝낸다. 측정 중 오류가 있었으면 process.exitCode = 1 을 먼저 넣어 둔다.
export async function closeAndExit(browser) {
  await Promise.race([browser.close().catch(() => {}), new Promise((done) => setTimeout(done, 5000))]);
  process.exit(process.exitCode ?? 0);
}
