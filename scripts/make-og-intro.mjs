// /intro 카톡·링크 미리보기 이미지(1200×630) 세 장을 만든다 — 사장님(병원·약국·요양) · 단기·행사 사장님 · 근무자.
// 문구는 apps/worker-web/app/intro/demo-selection-params.ts 의 introMeta 와 같은 말이어야 한다(바꾸면 둘 다 바꾼다).
// 실행: node scripts/make-og-intro.mjs  →  apps/worker-web/public/og/intro-{owner,gig,worker}.png + public/og-image.png
// public/og-image.png 는 어디서도 참조하지 않지만 주소로는 열린다(옛 카톡 공유·심사자). 옛 판은 '매칭 수수료 0원'(금지어)이라
// 2026-12-22 부터 근무자 그림(intro-worker)과 같은 판으로 덮어 둔다. 지우면 옛 링크 미리보기가 빈 칸이 된다.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadChromium, CHROME } from './review/measure-common.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'apps/worker-web/public/og');
const icon = `data:image/png;base64,${readFileSync(path.join(root, 'apps/worker-web/public/icon-192.png')).toString('base64')}`;

// 미리보기 강조색(기본색 A: 남보라 primary) — 이 한 줄만 바꾸거나 node scripts/android/brand-color.mjs --og '#RRGGBB' 로 바꾼다.
// 상단 띠 색(TWA·manifest·viewport, 기본색 A: deep #1C1250)과는 다른 묶음이다.
const BRAND_PRIMARY = '#4A2FD0';

const WORKER = { lines: ['일한 시간, 받을 금액까지', '<em>내 폰에서 바로</em>'], sub: '출근하기·퇴근하기만 누르면 계산돼요 · 근무자는 무료' };
const CARDS = [
  { file: 'intro-owner.png', lines: ['월말 근태·급여 정리,', '<em>엑셀 없이</em>'], sub: '30일 무료 · 채용 수수료 0원 · 설치 없이 먼저 시연' },
  { file: 'intro-gig.png', lines: ['단기·행사 출퇴근·지급,', '<em>단톡·엑셀 없이</em>'], sub: '근무자 10명까지 기간 제한 없이 무료' },
  { file: 'intro-worker.png', ...WORKER },
  { file: '../og-image.png', ...WORKER },
];

const html = (card) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1200px;height:630px;background:#fff;font-family:"Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif;}
  .wrap{height:630px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;}
  h1{margin:0;font-size:76px;line-height:1.22;font-weight:800;letter-spacing:-2px;color:#191F28;}
  h1 em{font-style:normal;color:${BRAND_PRIMARY};}
  p{margin:34px 0 0;font-size:34px;font-weight:600;color:#4E5968;letter-spacing:-0.5px;}
  .brand{position:absolute;bottom:40px;left:0;right:0;display:flex;align-items:center;justify-content:center;gap:10px;font-size:26px;font-weight:800;color:#191F28;}
  .brand img{width:34px;height:34px;border-radius:8px;}
</style></head><body><div class="wrap"><h1>${card.lines.join('<br>')}</h1><p>${card.sub}</p></div>
<div class="brand"><img src="${icon}" alt="">잇닿</div></body></html>`;

const chromium = loadChromium();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const card of CARDS) {
    await page.setContent(html(card), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(out, card.file) });
    console.log('저장', path.join('apps/worker-web/public/og', card.file));
  }
} finally {
  await Promise.race([browser.close().catch(() => {}), new Promise((done) => setTimeout(done, 5000))]);
}
