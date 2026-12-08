'use client';

import type { ReactNode } from 'react';
import { useDemoSelection } from './DemoSelection';

// /intro 에서 고른 역할·유형에 맞는 마크업을 그린다. 래퍼가 DOM 을 더하지 않는다.
// 사장님: 단기·행사면 gig, 아니면 other. 근무자: worker 를 준 곳만 근무자용으로 바꾸고(단기·행사는 workerGig, 없으면 worker),
// worker 를 주지 않은 곳은 사장님과 같은 것을 그린다. ?role=&kind= 는 서버 초기값이라 첫 HTML 부터 맞는 내용이 나온다.
// 2026-12-08 QA3: 근무자 링크에 사장님 제목·'30일 무료'가 보이던 것을 고침(전에는 업종만 보고 역할은 안 봤음).
export function ForGigKind({ gig, other, worker, workerGig }: { gig: ReactNode; other: ReactNode; worker?: ReactNode; workerGig?: ReactNode }) {
  const { role, kind } = useDemoSelection();
  if (role === 'worker' && worker !== undefined) return <>{kind === 'gigworker' ? (workerGig ?? worker) : worker}</>;
  return <>{kind === 'gigworker' ? gig : other}</>;
}
