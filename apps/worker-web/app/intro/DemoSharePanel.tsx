'use client';

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useDemoSelection } from './DemoSelection';

// 고른 시연을 다른 사람·다른 기기로 넘기는 곳. 써 보기 전에는 필요 없어 첫 화면(시연 선택판)에서 내렸다(2026-12-09).
export function DemoSharePanel() {
  const { role, kind } = useDemoSelection();
  const [message, setMessage] = useState('');
  const [qrOpen, setQrOpen] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const url = `https://itdot.co.kr/intro?role=${role}&kind=${kind}`;

  // 선택(역할·유형)이 바뀔 때만 안내문을 지운다. QR 열기/닫기는 공유 결과 안내문을 지우면 안 된다(클립보드 거부 폴백이 QR을 여는 흐름).
  useEffect(() => { setMessage(''); }, [url]);
  useEffect(() => {
    if (qrOpen && canvas.current) {
      void QRCode.toCanvas(canvas.current, url, { width: 176, margin: 2 })
        .catch(() => setMessage('QR을 만들지 못했어요. 아래 링크를 복사해 주세요.'));
    }
  }, [url, qrOpen]);

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: '잇닿 시연', text: '가입·설치 없이 먼저 사용해 보세요.', url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setMessage('선택한 시연 링크를 복사했어요.');
    } catch {
      setMessage('아래 주소를 길게 누르거나 선택해서 복사해 주세요.');
      setQrOpen(true);
    }
  }

  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-[12px] leading-5 text-sub">같이 볼 사람에게 보내거나 다른 기기에서 열어요.</p>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => void share()} className="min-h-11 flex-1 rounded-xl bg-bg px-2 text-[12px] font-bold text-sub">선택한 시연 공유</button>
        <button type="button" aria-expanded={qrOpen} onClick={() => setQrOpen(!qrOpen)} className="min-h-11 flex-1 rounded-xl bg-bg px-2 text-[12px] font-bold text-sub">{qrOpen ? 'QR 닫기' : '다른 기기에서 보기 · QR'}</button>
      </div>
      {qrOpen && <div className="mt-3 flex flex-col items-center"><canvas ref={canvas} aria-label="선택한 시연 링크 QR" /><label className="w-full text-[11px] text-sub">공유 주소<input readOnly value={url} onFocus={(event) => event.target.select()} className="mt-1 w-full rounded-lg border border-line p-2 text-[12px]" /></label></div>}
      <p role="status" className="mt-2 text-[12px] text-primary">{message}</p>
    </div>
  );
}
