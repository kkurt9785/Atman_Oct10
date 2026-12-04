// Render the real workroom components with local fixtures. No backend requests.
// node scripts/qa-workroom-layout-ui.mjs /absolute/path/to/playwright-core
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = process.cwd();
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] || 'playwright-core');
const { build } = require('../apps/worker-web/node_modules/esbuild');
const output = await mkdtemp(path.join(tmpdir(), 'itdot-workroom-layout-'));
const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const results = [];
const cases = [
  { width: 375, height: 667, demo: true, long: false },
  { width: 375, height: 667, demo: false, long: false },
  { width: 390, height: 844, demo: true, long: false },
  { width: 390, height: 844, demo: false, long: false },
  { width: 375, height: 667, demo: true, long: true },
  { width: 1440, height: 900, demo: false, long: false },
];

try {
  for (const kind of ['admin', 'worker']) {
    const app = path.join(root, `apps/${kind}-web`);
    const cssDir = path.join(app, '.next/static/css');
    const css = (await Promise.all((await readdir(cssDir))
      .filter(file => file.endsWith('.css'))
      .map(file => readFile(path.join(cssDir, file), 'utf8'))))
      .join('\n').replace(/@import\s+[^;]+;/g, '');

    for (const variant of kind === 'worker' ? ['gig', 'medical'] : ['gig']) {
      for (const scenario of cases) {
        const { width, height, demo, long } = scenario;
        const label = `${kind}-${variant}-${width}-${demo ? 'demo' : 'real'}${long ? '-long' : ''}`;
        const lastBody = `12번째 메시지: ${long ? '긴 메시지도 마지막 줄을 읽을 수 있어야 해요. '.repeat(30) : '오늘 근무 시간이 맞는지 확인해 주세요.'}`;
        const messages = Array.from({ length: 12 }, (_, i) => ({
          id: `message-${i}`, facility_id: 'facility', staff_id: 'staff',
          sender_type: i % 2 ? 'worker' : 'admin', sender_user_id: i % 2 ? 'me' : 'other',
          sender_name: i % 2 ? '근무자' : '사장님', message_type: 'message',
          body: i === 11 ? lastBody : `${i + 1}번째 메시지: 오늘 근무 시간이 맞는지 확인해 주세요.`,
          metadata: {}, created_at: new Date(Date.UTC(2026, 10, 20, 0, i)).toISOString(),
        }));
        const mocks = {
          'next/link': `import React from 'react'; export default function Link({ href, children, ...props }) { return <a href={href} {...props}>{children}</a>; }`,
          'next/navigation': `const params = new URLSearchParams('facility=facility&draft=출근 기록을 확인해 주세요'); export const useSearchParams = () => params;`,
          '@/components/BackButton': `export const BackButton = () => null;`,
          '@/components/invite/GigInviteAction': `export const GigInviteAction = () => null;`,
          '@/components/safety/MessageSafetyActions': `export const MessageSafetyActions = () => null;`,
          '@/lib/worker-mode': `export const isGigKind = () => ${variant === 'gig'};`,
          '@/lib/nav-badges': `export const badgeText = String; export const NAV_BADGES_EVENT = 'navbadges';`,
          '@/lib/workroom-messages': `export const loadWorkroomPage = async () => ({ messages: ${JSON.stringify(messages)}, hasMore: false });`,
        };
        const supabaseMock = `
          const channel = {
            on(event, options, callback) { if (options.table === 'facility_workroom_messages') window.qaIncoming = callback; return this; },
            subscribe() { return this; }
          };
          const query = { select() { return this; }, eq() { return this; }, is() { return this; }, maybeSingle: async () => ({ data: { id: 'worker' }, error: null }) };
          export const supabase = {
            auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), getUser: async () => ({ data: { user: { id: 'me' } }, error: null }) },
            from: () => query, channel: () => channel, removeChannel: async () => {},
            rpc: async (name) => ({ data: name === 'get_my_workrooms_v2' ? [{ facility_id: 'facility', facility_name: '가을 행사장', staff_id: 'staff', worker_kind: 'gig', member_count: 3 }] : [], error: null })
          };
        `;
        mocks['@/lib/supabase'] = supabaseMock;
        mocks['@/lib/supabase-browser'] = supabaseMock;
        const component = kind === 'worker'
          ? `import { WorkerWorkroom as Chat } from './components/workroom/WorkerWorkroom';`
          : `import { WorkroomClient as Chat } from './app/workroom/WorkroomClient';`;
        const props = kind === 'worker'
          ? `variant="${variant}"`
          : `facilityId="facility" facilityName="가을 행사장" members={[{ id: 'staff', name: '김하늘', workerLinked: true }]} initialStaffId="staff"`;
        const bundle = await build({
          stdin: { contents: `import React from 'react'; import { createRoot } from 'react-dom/client'; ${component} createRoot(document.getElementById('root')).render(<Chat ${props} />);`, loader: 'tsx', resolveDir: app },
          bundle: true, write: false, jsx: 'automatic', platform: 'browser',
          define: { 'process.env.NODE_ENV': '"development"' },
          plugins: [{ name: 'fixtures', setup(b) {
            b.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'fixture' } : undefined);
            b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: app }));
          } }],
        });
        const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => route.abort());
        // Reproduce RootLayout, the authenticated shell padding, and the fixed overlays.
        const before = kind === 'worker'
          ? `<body class="bg-bg min-h-screen flex justify-center"><div class="w-full max-w-app min-h-screen bg-white relative overflow-x-hidden"><div><div class="pb-[calc(var(--bottom-nav-height)+8px+env(safe-area-inset-bottom))]">`
          : `<body><div class="mx-auto min-h-screen bg-bg pb-[calc(var(--bottom-nav-height)+2rem+env(safe-area-inset-bottom))] max-w-5xl"><header class="sticky top-0 z-10 flex h-16 bg-bg">관리자 헤더</header>`;
        const after = kind === 'worker'
          ? `</div>${demo ? '<div class="h-20"></div>' : ''}</div></div>`
          : `${demo ? '<div class="h-16"></div>' : ''}</div>`;
        await page.setContent(`<html lang="ko"><head><meta name="viewport" content="width=device-width, initial-scale=1"/></head>${before}<div id="root"></div>${after}<nav style="position:fixed;left:0;right:0;bottom:0;height:64px;background:white;z-index:40">하단 내비게이션</nav>${demo ? '<div data-qa-demo style="position:fixed;left:12px;right:12px;bottom:72px;height:56px;background:#192331;color:white;z-index:40">시연 안내</div>' : ''}</body></html>`);
        await page.addStyleTag({ content: css });
        await page.addStyleTag({ content: `:root { --demo-bar: ${demo ? 64 : 0}px; }` });
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        await page.getByText(lastBody, { exact: true }).waitFor();

        async function verifyVisible(body) {
          // Include smooth scrolling and the ResizeObserver's first delivery.
          await page.waitForFunction(text => {
            const message = [...document.querySelectorAll('div')].find(element => element.textContent === text);
            const composer = document.querySelector('textarea')?.closest('section');
            if (!message || !composer) return false;
            const m = message.getBoundingClientRect(), c = composer.getBoundingClientRect();
            return m.bottom <= c.top - 4 && m.bottom > 0;
          }, body, { timeout: 4000 });
          const metrics = await page.evaluate(text => {
            const message = [...document.querySelectorAll('div')].find(element => element.textContent === text);
            const input = document.querySelector('textarea');
            const composer = input.closest('section');
            const send = composer.querySelector('button');
            const m = message.getBoundingClientRect(), c = composer.getBoundingClientRect(), s = send.getBoundingClientRect();
            const overlay = document.querySelector('[data-qa-demo]') || document.querySelector('nav');
            return { messageBottom: m.bottom, composerTop: c.top, sendBottom: s.bottom, overlayTop: overlay.getBoundingClientRect().top, overflow: document.documentElement.scrollWidth > innerWidth };
          }, body);
          assert.ok(metrics.messageBottom <= metrics.composerTop - 4, `${label}: latest message hidden`);
          assert.ok(metrics.sendBottom <= metrics.overlayTop, `${label}: send button hidden`);
          assert.equal(metrics.overflow, false, `${label}: horizontal overflow`);
          return metrics;
        }
        const initial = await verifyVisible(lastBody);
        // A new incoming message must also remain above the sticky composer.
        const incomingBody = '새 대화: 방금 들어온 메시지의 마지막 줄도 보여야 해요.';
        await page.evaluate(body => window.qaIncoming({ new: { id: 'incoming', facility_id: 'facility', staff_id: 'staff', sender_type: 'admin', sender_user_id: 'other', sender_name: '사장님', message_type: 'message', body, metadata: {}, created_at: '2026-11-20T01:00:00Z' } }), incomingBody);
        const incoming = await verifyVisible(incomingBody);
        if (kind === 'admin') {
          // Expanding the composer should recalculate the reserved space.
          await page.getByRole('button', { name: '✓ 출석 확인 요청' }).click();
          await verifyVisible(incomingBody);
          await page.getByRole('button', { name: '취소', exact: true }).click();
          await verifyVisible(incomingBody);
        }
        assert.deepEqual(errors, [], `${label}: browser errors`);
        await page.screenshot({ path: path.join(output, `${label}.png`) });
        results.push({ kind, variant, ...scenario, initial, incoming, status: 'passed' });
        await page.close();
      }
    }
  }
  console.log(JSON.stringify({ results, screenshots: output, backendRequests: 0 }, null, 2));
} finally {
  await browser.close();
}
