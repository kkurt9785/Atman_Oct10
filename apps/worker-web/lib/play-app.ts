// Play 스토어 앱(TWA, apps/worker-android) 안에서 열렸는지 판정한다.
// TWA 는 크롬과 저장소를 같이 쓰므로 localStorage 표시는 일반 크롬 탭까지 번진다 — 탭(세션)마다 따로인 sessionStorage 에만 둔다.
//  · 앱 실행·바로가기·앱으로 연 링크: 크롬이 첫 문서의 referrer 를 android-app://<패키지>/ 로 준다
//  · startUrl 을 /?app=play 로 바꾼 AAB 라면 그 표시도 받는다(지금 AAB 의 startUrl 은 '/')
// 실기기 내부 테스트에서 '내 정보'에 리워드 카드가 안 보이는지로 확인한다.
import { ANDROID_APP } from './android-app';

const KEY = 'itdot_play_app';

export function detectPlayAppLaunch(referrer: string, search: string) {
  return referrer.startsWith(`android-app://${ANDROID_APP.packageId}`) || new URLSearchParams(search).get('app') === 'play';
}

/** 첫 문서에서 한 번 불러 표시를 남긴다(ClientLayout). */
export function markPlayAppLaunch() {
  if (typeof window === 'undefined') return;
  try {
    if (detectPlayAppLaunch(document.referrer, window.location.search)) window.sessionStorage.setItem(KEY, '1');
  } catch { /* 저장소를 못 쓰면 웹으로 본다 */ }
}

export function isPlayApp() {
  if (typeof window === 'undefined') return false;
  try {
    if (detectPlayAppLaunch(document.referrer, window.location.search)) return true;
    return window.sessionStorage.getItem(KEY) === '1';
  } catch { return false; }
}
