// Actual share-entry component; no production API or account writes.
// /intro 는 10/23 부터 async 서버 페이지(searchParams)라 페이지 함수를 직접 호출해 결과 트리를 마운트한다.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] || 'playwright-core');
const { build } = require('../apps/worker-web/node_modules/esbuild');
const app = path.resolve('apps/worker-web');
const bundle = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import Intro from './app/intro/page';import{usePwaInstall}from'./lib/pwa-install';function App({tree}){usePwaInstall();return tree}(async()=>{const q=Object.fromEntries(new URLSearchParams(location.search));const tree=await Intro({searchParams:Promise.resolve(q)});createRoot(document.getElementById('root')).render(<App tree={tree}/>);})();`, loader: 'tsx', resolveDir: app }, bundle: true, write: false, platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'next-link', setup(b) { b.onResolve({filter:/^next\/link$/},()=>({path:'link',namespace:'mock'})); b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"import React from 'react';export default function Link(props){return React.createElement('a',props)}",resolveDir:app})); } }] });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  for (const width of [360, 390, 1024]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://localhost:31999/intro?role=worker&kind=gigworker');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const start = page.getByRole('link', { name: '설치 없이 시연하기 →' });
    const toggle = page.getByRole('button', { name: '유형 바꾸기', exact: true });
    const panel = page.locator('#demo-start');
    const openChooser = async () => { if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click(); };
    await page.waitForFunction(() => document.querySelector('a')?.getAttribute('href') === '/gig/demo');
    // 첫 화면 선택판에서 누를 것은 둘(시연 열기·유형 바꾸기) — 2026-12-09
    assert.equal(await panel.locator('a,button,summary').count(), 2);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.getByText('먼저 영상으로 보기').count(), 0);
    await openChooser();
    await page.getByRole('button', { name: '병원·약국 근무', exact: true }).click();
    assert.equal(await start.getAttribute('href'), '/demo');
    // 유형을 고르면 다시 접힌다
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await panel.locator('a,button,summary').count(), 2);
    for (const link of await page.getByRole('link', { name: '선택한 시연 계속하기 →' }).all()) assert.equal(await link.getAttribute('href'), '/demo');
    assert.equal(await page.locator('a[href*="admin.itdot.co.kr/login"]').count(), 0);
    // 역할을 바꾸는 길은 '유형 바꾸기' 안에 있다
    await openChooser();
    await page.getByRole('button', { name: '사장님·관리자 화면 보기', exact: true }).click();
    for (const [label, kind] of [['병원·의원','hospital'],['약국','pharmacy'],['요양병원','care'],['단기·행사','gigworker']]) {
      await openChooser();
      await page.getByRole('button', { name: label, exact: true }).click();
      assert.equal(await start.getAttribute('href'), `https://admin.itdot.co.kr/login?demo=${kind}`);
      for (const link of await page.getByRole('link', { name: '선택한 시연 계속하기 →' }).all()) assert.equal(await link.getAttribute('href'), `https://admin.itdot.co.kr/login?demo=${kind}`);
    }
    await panel.getByText('단기·행사 사장님 화면').waitFor();
    // 홈 화면 추가는 아래 '선택한 시연 계속하기' 묶음에 있다(첫 화면 선택판에서는 뺐다)
    const installLinks = await page.getByRole('link', { name: '관리자 앱 홈 화면에 추가 →' }).all();
    assert.ok(installLinks.length >= 1);
    for (const link of installLinks) assert.equal(await link.getAttribute('href'), 'https://admin.itdot.co.kr/login?install=1');
    // 공유·QR 은 영상 아래 묶음에 있다
    await page.getByRole('button', { name: '다른 기기에서 보기 · QR' }).click();
    assert.equal(await page.getByRole('textbox', { name: '공유 주소' }).inputValue(), 'https://itdot.co.kr/intro?role=admin&kind=gigworker');
    // 아래쪽 '사업장 유형 바꾸기 ↑' 는 선택판으로 올려 보내면서 펼쳐 준다
    await page.getByRole('link', { name: '사업장 유형 바꾸기 ↑' }).first().click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await page.getByRole('button', { name: '근무자 화면 보기', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: '공유 주소' }).inputValue(), 'https://itdot.co.kr/intro?role=worker&kind=gigworker');
    assert.equal(await page.getByRole('link', { name: '관리자 앱 홈 화면에 추가 →' }).count(), 0);
    await page.getByRole('button', { name: '근무자 앱 홈 화면에 추가', exact: true }).first().waitFor();
    assert.equal(await page.locator('a[href*="admin.itdot.co.kr/login"]').count(), 0);
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px: two first-screen actions, six demo routes, correct install origin, QR updates`);
    await page.close();
  }
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
  await page.goto('http://localhost:31999/intro');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.getByRole('button',{name:'유형 바꾸기',exact:true}).waitFor();
  const captured = await page.evaluate(() => {
    window.prompts = 0;
    const event = new Event('beforeinstallprompt',{cancelable:true});
    event.prompt = async () => { window.prompts++; };
    event.userChoice = Promise.resolve({outcome:'accepted'});
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(captured,true);
  await page.getByRole('button',{name:'유형 바꾸기',exact:true}).click();
  await page.getByRole('button',{name:'근무자 화면 보기',exact:true}).click();
  await page.getByRole('button',{name:'근무자 앱 홈 화면에 추가',exact:true}).first().click();
  assert.equal(await page.evaluate(()=>window.prompts),1);
  console.log('PASS first-arrival install event retained across role switch');
  await page.close();
} finally { await browser.close(); }
