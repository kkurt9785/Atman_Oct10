import { describe, expect, it } from 'vitest';
import { introMeta, parseDemoSelection } from '@/app/intro/demo-selection-params';

describe('/intro ?role=&kind= — 서버가 첫 HTML 을 맞추는 해석 (10/20 P0 · GPT 10/23 #2)', () => {
  it('근무자 QR 은 처음부터 근무자 선택', () => {
    expect(parseDemoSelection('worker', 'gigworker')).toEqual({ role: 'worker', kind: 'gigworker' });
    expect(parseDemoSelection('WORKER', ' Pharmacy ')).toEqual({ role: 'worker', kind: 'pharmacy' });
    expect(parseDemoSelection(['worker', 'admin'], ['care'])).toEqual({ role: 'worker', kind: 'care' });
  });
  it('없거나 모르는 값은 기존 기본값(관리자·병원)', () => {
    expect(parseDemoSelection(undefined, undefined)).toEqual({ role: 'admin', kind: 'hospital' });
    expect(parseDemoSelection('owner', 'clinic')).toEqual({ role: 'admin', kind: 'hospital' });
  });
});

describe('/intro 탭 제목·카톡 미리보기 — 링크의 역할·유형과 같은 말 (2026-12-08 QA3)', () => {
  const FORBIDDEN = /매칭|추천|중개|소개|SaaS|시프트/;
  it('근무자 링크에는 사장님 요금이 없고 근무자 무료를 말한다', () => {
    for (const kind of ['hospital', 'pharmacy', 'care', 'gigworker'] as const) {
      const meta = introMeta({ role: 'worker', kind });
      expect(meta.description).toContain('근무자는 무료');
      expect(`${meta.title} ${meta.description}`).not.toMatch(/30일|채용 수수료|10명까지/);
      expect(meta.image).toBe('intro-worker.png');
    }
  });
  it('단기·행사 사장님 링크에는 30일이 없고 10명 무료를 말한다', () => {
    const meta = introMeta({ role: 'admin', kind: 'gigworker' });
    expect(meta.description).toContain('10명까지 기간 제한 없이 무료');
    expect(`${meta.title} ${meta.description}`).not.toContain('30일');
  });
  it('병원·약국·요양 사장님 링크는 화면 제목과 같은 문장', () => {
    for (const kind of ['hospital', 'pharmacy', 'care'] as const) {
      expect(introMeta({ role: 'admin', kind }).title).toBe('월말 근태·급여 정리, 엑셀 없이');
    }
  });
  it('어느 조합에도 금지어가 없다', () => {
    for (const role of ['admin', 'worker'] as const) for (const kind of ['hospital', 'pharmacy', 'care', 'gigworker'] as const) {
      const meta = introMeta({ role, kind });
      expect(`${meta.title} ${meta.description}`).not.toMatch(FORBIDDEN);
    }
  });
});
