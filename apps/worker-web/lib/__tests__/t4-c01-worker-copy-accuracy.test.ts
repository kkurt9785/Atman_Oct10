import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { afterAll, expect, it, vi } from 'vitest';
import WorkerIntroPage, { metadata as workerIntroMetadata } from '@/app/worker-intro/page';

vi.mock('@/components/onboarding/WorkerStart', () => ({ WorkerStart: () => null }));
vi.mock('@/components/InstallAppButton', () => ({ InstallAppButton: () => null }));
vi.mock('@/components/legal/BusinessInfo', () => ({ BusinessInfo: () => null }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

it('지급 현황 상세의 입금 확인 버튼과 문의·확인 요청 문구를 홈과 실제 동작에 맞춘다', () => {
  const src = read('app/store/credits/page.tsx');
  expect(src).toContain('>입금 확인했어요</button>');
  expect(src).not.toContain('내 계좌 입금 확인');
  expect(src).toContain('>세전 금액</span>');
  expect(src).not.toContain('예상 세전액');
  expect(src).toContain('>사업장 채팅 열기</button>');
  expect(src).not.toContain('근무 사업장에 문의');
  // 릴리스5 문구 보완(v2 권고): 이의 버튼은 '입금 확인했어요'와 헷갈리지 않게 '문제'를 남김
  expect(src).toContain('금액·입금 문제 확인 요청');
  expect(src).toContain('급여 담당자가 확인할 내용을 5자 이상 적어 주세요.');
});

it('근무자 안내 화면은 실제 출퇴근 인증 방식과 해요체로 안내한다', () => {
  const html: string = renderToStaticMarkup(createElement(WorkerIntroPage));
  expect(workerIntroMetadata.description).toContain('지원해 보세요.');
  expect(workerIntroMetadata.description).toContain('채용 확정부터');
  expect(workerIntroMetadata.description).not.toContain('지원하세요.');
  expect(html).toContain('근무지에서 출퇴근하기');
  expect(html).toContain('사업장별 인증 방법을 확인해요');
  expect(html).toContain('사업장에 따라 위치·동적 QR·Wi-Fi로 인증하거나 관리자가 기록해요. 강화 인증은 위치와 QR이 모두 필요해요.');
  expect(html).not.toContain('실내에서 GPS가 불안정하면');
  expect(html).toContain('홈 화면에 추가해 보세요');
  expect(html).toContain('구인·구직 정보를 제공해요.');
  expect(html).not.toMatch(/제공합니다|추가하세요/);
  expect(html).not.toMatch(/매칭|중개|소개|추천/);
});

it('출퇴근·휴가 화면의 잔여 연차 차감 안내와 공개 공고 상세 문구가 실제 동작·해요체와 맞는다', () => {
  const workplace = read('app/workplace/page.tsx');
  expect(workplace).toContain('연차·반차·반반차·시간차는 승인되면 잔여 연차에서 빠져요.');
  expect(workplace).not.toContain('승인된 연차·반차만 남은 연차에서 빠져요.');
  expect(workplace).toContain('사업장 관리자에게 요청해 주세요.');
  expect(workplace).not.toContain('요청하세요.');

  const jobDetail = read('app/jobs/[id]/page.tsx');
  expect(jobDetail).toContain('>세전 예상액</dt>');
  expect(jobDetail).toContain('세전 예상액에는 빠져 있어요.');
  expect(jobDetail).toContain('지급 방식을 꼭 확인해 주세요.');
  expect(jobDetail).toContain('채용 성사에 따른 수수료를 받지');
  expect(jobDetail).not.toMatch(/확인하세요|받지\s*않습니다/);
  expect(jobDetail).not.toMatch(/매칭|중개|소개|추천/);
});
