// itdot-marketing-hooks 재측정용 — 첫 화면 5초 테스트 캡처(읽기 전용: 운영 화면을 열고 찍기만, 클릭·로그인·발송 없음).
// 놓을 자리: .claude/skills/itdot-marketing-hooks/scripts/measure.mjs (2026-12-04 작업에선 쓰기 권한이 막혀 docs/review/2026-12-04/ 에 사본을 둠)
// 사용: node measure.mjs <스크린샷 폴더> [결과 JSON 경로]   — JSON 경로를 빼면 표준 출력. playwright-core 위치는 PLAYWRIGHT_CORE 로 바꿀 수 있다.
// 내는 것(화면 × 크기마다): 스크롤 없이 보이는 제목(h1~h3)·버튼/링크 문구(완전히 보임 / 첫 화면 끝에 걸림)와 그 개수,
//   '왜' 판단용 핵심 문구의 세로 위치(y — 첫 화면 높이보다 크면 스크롤해야 보임, null 은 페이지에 없음), og 메타, 스크린샷 경로.
// 첫 측정 결과: docs/review/2026-12-04/marketing-hooks.md
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || '/Users/kihankim/lumenix/main/node_modules/playwright-core');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = process.argv[2];
if (!SHOTS) { console.error('사용: node measure.mjs <스크린샷 폴더> [결과 JSON 경로]'); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });

const UA = {
  mobile: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  desktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
};
// who: owner(사장님) / worker(근무자). required = 합격선 '화면 2 × 크기 2'에 드는 화면, 나머지는 참고
const TARGETS = [
  { name: 'owner-intro', who: 'owner', required: true, url: 'https://itdot.co.kr/intro' },
  { name: 'worker-start', who: 'worker', required: true, url: 'https://itdot.co.kr/' },
  { name: 'owner-intro-gig', who: 'owner', required: false, url: 'https://itdot.co.kr/intro?role=admin&kind=gigworker' },
  { name: 'admin-demo', who: 'owner', required: false, url: 'https://admin.itdot.co.kr/demo' },
  { name: 'admin-login', who: 'owner', required: false, url: 'https://admin.itdot.co.kr/login' },
];
const SIZES = [
  { w: 375, h: 667, ua: UA.mobile, mobile: true },
  { w: 1280, h: 800, ua: UA.desktop, mobile: false },
];
// '왜(얻는 것)'·오퍼·금지어 문구가 어디 있는지 — 화면 문구가 바뀌면 여기만 고친다
const KEY_PHRASES = ['전화·엑셀', '버튼 몇 번', '채용 수수료', '30일 무료', '한 달 무료', '결원은 전화 대신', '시간과 금액', '소개'];

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const results = [];
try {
  for (const t of TARGETS) {
    for (const s of SIZES) {
      const ctx = await browser.newContext({ userAgent: s.ua, viewport: { width: s.w, height: s.h }, isMobile: s.mobile, hasTouch: s.mobile, deviceScaleFactor: s.mobile ? 2 : 1, locale: 'ko-KR' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      let status = null;
      try { status = (await page.goto(t.url, { waitUntil: 'networkidle', timeout: 45000 }))?.status() ?? null; }
      catch (e) { errors.push(`goto: ${e.message}`); }
      await page.waitForTimeout(1500); // 근무자 시작 화면은 로그인 확인 뒤에 그려진다
      const screenshot = resolve(SHOTS, `${t.name}-${s.w}x${s.h}.png`);
      await page.screenshot({ path: screenshot, fullPage: false });
      const fold = await page.evaluate(({ vh, phrases }) => {
        const clean = (v) => (v || '').trim().replace(/\s+/g, ' ');
        const shown = (el) => { const st = getComputedStyle(el); return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05; };
        const headings = [], buttons = [], cutButtons = [];
        for (const el of document.querySelectorAll('h1,h2,h3')) {
          const r = el.getBoundingClientRect();
          if (r.height && shown(el) && r.top < vh) headings.push({ text: clean(el.innerText), top: Math.round(r.top) });
        }
        for (const el of document.querySelectorAll('a,button,summary,[role=button]')) {
          const r = el.getBoundingClientRect();
          const text = clean(el.innerText || el.getAttribute('aria-label'));
          if (!r.height || !shown(el) || !text) continue;
          if (r.top >= 0 && r.bottom <= vh) buttons.push({ text, top: Math.round(r.top), bottom: Math.round(r.bottom) });
          else if (r.top < vh && r.bottom > vh) cutButtons.push({ text, top: Math.round(r.top) });
        }
        const phraseY = {};
        for (const ph of phrases) {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let node, y = null;
          while ((node = walker.nextNode())) {
            if (node.textContent.includes(ph) && node.parentElement && shown(node.parentElement)) { y = Math.round(node.parentElement.getBoundingClientRect().top + scrollY); break; }
          }
          phraseY[ph] = y;
        }
        const meta = (p) => document.querySelector(`meta[property="${p}"]`)?.content ?? null;
        return {
          title: document.title, finalUrl: location.href, docHeight: document.documentElement.scrollHeight,
          headings, buttons, cutButtons, phraseY,
          og: { title: meta('og:title'), description: meta('og:description'), image: meta('og:image') },
        };
      }, { vh: s.h, phrases: KEY_PHRASES });
      const keyPhrasesAboveFold = Object.entries(fold.phraseY).filter(([, y]) => y !== null && y < s.h).map(([ph]) => ph);
      results.push({ target: t.name, who: t.who, required: t.required, url: t.url, size: `${s.w}x${s.h}`, status, errors, screenshot, ...fold, keyPhrasesAboveFold, clickableAboveFold: fold.buttons.length });
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
const out = JSON.stringify({ measuredAt: new Date().toISOString(), viewports: SIZES.map((s) => `${s.w}x${s.h}`), results }, null, 2);
if (process.argv[3]) { writeFileSync(process.argv[3], out); console.error(`저장: ${process.argv[3]} (${results.length}건)`); }
else console.log(out);
