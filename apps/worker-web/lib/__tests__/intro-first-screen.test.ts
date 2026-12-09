import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { selectionLabel } from '@/app/intro/demo-selection-params';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const panel = read('app/intro/DemoLaunchPanel.tsx');
const share = read('app/intro/DemoSharePanel.tsx');
const selection = read('app/intro/DemoSelection.tsx');
const page = read('app/intro/page.tsx');
const count = (source: string, pattern: RegExp) => (source.match(pattern) ?? []).length;

// 바닥: 사장님 /intro 첫 화면에서 방문자만 정할 수 있는 것은 둘 — 더 볼지(시연 열기)·유형(scripts/review/floor-marketing.json M7)
describe('/intro 첫 화면 시연 선택판 — 누를 것 둘 (2026-12-09, 전에는 8~11)', () => {
  const open = panel.indexOf('{chooserOpen && (');
  const close = panel.indexOf('      )}', open);
  const always = panel.slice(0, open) + panel.slice(close);
  const chooser = panel.slice(open, close);

  it('접힌 상태에서 누를 수 있는 것은 유형 바꾸기 버튼 하나와 시연 링크 하나', () => {
    expect(open).toBeGreaterThan(0);
    expect(close).toBeGreaterThan(open);
    expect(count(always, /<button\b/g)).toBe(1);
    expect(count(always, /<a\b/g)).toBe(1);
    expect(always).toContain('aria-expanded={chooserOpen}');
    expect(always).toContain('유형 바꾸기');
    expect(always).toContain('설치 없이 시연하기 →');
    expect(always).toContain('href={demoHref}');
  });

  it('유형 버튼과 역할을 바꾸는 길은 펼쳤을 때만 나온다', () => {
    expect(chooser).toContain('(role === \'admin\' ? TYPES : WORKER_TYPES).map');
    expect(chooser).toContain('onClick={() => choose(item.id)}');
    expect(chooser).toContain("setRole(role === 'admin' ? 'worker' : 'admin')");
    expect(chooser).toContain('근무자 화면 보기');
    expect(chooser).toContain('사장님·관리자 화면 보기');
    // 유형을 고르면 접는다 — 펼친 채로 두면 첫 화면이 다시 길어진다
    expect(panel).toMatch(/function choose\(id: DemoKind\) \{\s*setKind\(id\);\s*setChooserOpen\(false\);/);
  });

  it('홈 화면 추가·공유·QR 은 선택판에 두지 않는다', () => {
    expect(panel).not.toMatch(/<details|<summary|InstallAppButton|QRCode|navigator\.share|install=1/);
    expect(panel).not.toContain('어떤 화면을 볼까요?');
  });

  it('머리에는 선택판 말고 누를 것이 없다(영상으로 내려가는 링크를 뺐다)', () => {
    const header = page.slice(page.indexOf('<header'), page.indexOf('</header>'));
    expect(header).toContain('<DemoLaunchPanel />');
    expect(count(header, /<a\b|<button\b|<Link\b/g)).toBe(0);
    expect(page).not.toContain('먼저 영상으로 보기');
  });
});

describe('/intro 선택판에서 뺀 것은 아래에 그대로 있다', () => {
  it('공유·QR 은 영상 아래 묶음에서, 고른 역할·유형의 주소로', () => {
    expect(page.indexOf('<DemoSharePanel />')).toBeGreaterThan(page.indexOf('<section id="admin-demo"'));
    expect(share).toContain('const url = `https://itdot.co.kr/intro?role=${role}&kind=${kind}`;');
    expect(share).toContain('선택한 시연 공유');
    expect(share).toContain('다른 기기에서 보기 · QR');
    expect(share).toContain('공유 주소');
  });

  it('홈 화면 추가는 선택한 시연 계속하기 묶음에서, 역할에 맞는 앱으로', () => {
    expect(selection).toContain('href="https://admin.itdot.co.kr/login?install=1"');
    expect(selection).toContain('<InstallAppButton label="근무자 앱 홈 화면에 추가"');
    expect(count(page, /<SelectedDemoActions\b/g)).toBe(2);
  });

  it('아래쪽 유형 바꾸기 링크는 선택판으로 올려 보내면서 펼친다', () => {
    expect(selection).toContain('<a href="#demo-start" onClick={() => setChooserOpen(true)}');
    expect(panel).toContain('<section id="demo-start"');
  });
});

describe('고른 시연의 이름표', () => {
  it('사장님 쪽은 유형마다, 단기·행사는 사장님으로 부른다', () => {
    expect(selectionLabel('admin', 'hospital')).toBe('병원·의원 관리자');
    expect(selectionLabel('admin', 'pharmacy')).toBe('약국 관리자');
    expect(selectionLabel('admin', 'care')).toBe('요양병원 관리자');
    expect(selectionLabel('admin', 'gigworker')).toBe('단기·행사 사장님');
  });
  it('근무자 쪽은 병원·약국 / 단기·행사 둘로만 나눈다', () => {
    for (const kind of ['hospital', 'pharmacy', 'care'] as const) expect(selectionLabel('worker', kind)).toBe('병원·약국 근무자');
    expect(selectionLabel('worker', 'gigworker')).toBe('단기·행사 근무자');
  });
});
