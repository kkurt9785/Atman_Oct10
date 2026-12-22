'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { getGigworkerModePreference, loadWorkerShellContext, rememberWorkerShell, type WorkerShell } from '@/lib/worker-mode';
import { gigPathFor } from '@/lib/notification-scope';

// 셸 경계 가드. 의료 워커 셸에 긱워커만 쓰는 사람이 오면 /gig 로, 긱 셸에 긱 근무지가 없는 의료 워커가 오면 /home 으로 보낸다.
// 로그인 전이면 아무것도 하지 않는다 — 로그인 유도는 각 화면이 한다.
// 통과한 셸은 "마지막으로 쓴 셸"로 기억해, 두 제품을 다 쓰는 사람이 앱을 다시 열 때 같은 셸로 돌아오게 한다.
export function WorkerShellGuard({ shell }: { shell: WorkerShell }) {
  const path = usePathname();

  useEffect(() => {
    let active = true;
    void (async () => {
      const context = await loadWorkerShellContext().catch(() => null);
      if (!active || !context) return;
      if (shell === 'medical' && context.hasGig && !context.hasMedical) {
        // QR 스캔(/workplace?attendanceToken=)·알림 링크의 쿼리는 그대로 넘긴다.
        // 대화방·알림함은 단기 셸의 같은 화면으로 — 예전엔 전부 /gig(오늘)로 보내 출석 확인 푸시를 눌러도 확인 버튼이 없는 화면이 열렸다(11/12 알림 QA P1-3)
        window.location.replace(`${gigPathFor(window.location.pathname)}${window.location.search}`);
        return;
      }
      if (shell === 'gig' && !context.hasGig && context.hasMedical) {
        window.location.replace('/home');
        return;
      }
      // 고리 3차 ①: 앱 아이콘 바로가기(?from=shortcut)로 온 경우만, 두 제품을 다 쓰고 마지막에 초대 근무를 쓴 사람은 초대 근무의 같은 화면(/gig)으로.
      // 바로가기 주소는 설치본(AAB)에 굳으므로 갈림길은 웹(여기)에 둔다. 자동 출근은 하지 않는다.
      if (shell === 'medical' && context.hasGig && ['/workplace', '/applications'].includes(window.location.pathname) && new URLSearchParams(window.location.search).get('from') === 'shortcut' && getGigworkerModePreference()) {
        window.location.replace(gigPathFor(window.location.pathname));
        return;
      }
      // 긱 근무지가 아직 없고 의료 근거도 없는 사람은 /gig 의 "초대가 없어요" 안내를 그대로 본다.
      rememberWorkerShell(shell);
    })();
    return () => { active = false; };
  }, [shell, path]);

  return null;
}
