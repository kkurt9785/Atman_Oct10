'use client';
import { useEffect, useRef } from 'react';

// 아래에서 올라오는 창(지원·사업장 정보)을 연 채 폰의 뒤로 가기를 누르면 창만 닫는다.
// 전에는 기록이 없어 근무 찾기 화면을 떠나 홈으로 갔다(2026-12-08 QA2). 창을 열 때 같은 주소로 기록을 하나 쌓고,
// 뒤로 가기(popstate)면 창을 닫는다. 화면의 닫기·취소로 닫으면 쌓은 기록을 되돌려 뒤로 가기가 두 번 필요하지 않게 한다.
export function useSheetBackClose(open: boolean, close: () => void) {
  const pushed = useRef(false);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (open && !pushed.current) {
      window.history.pushState({ ...(window.history.state ?? {}), itdotSheet: true }, '');
      pushed.current = true;
    } else if (!open && pushed.current) {
      pushed.current = false;
      if (window.history.state?.itdotSheet) window.history.back();
    }
  }, [open]);

  useEffect(() => {
    const onPop = () => {
      if (!pushed.current) return;
      pushed.current = false;
      closeRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
}
