'use client';

import { useEffect, useRef, useState } from 'react';
import { parseAttendanceQr } from '@/lib/attendance-qr';

type Detector = new (options: { formats: string[] }) => {
  detect: (video: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
};

type Props = {
  action: 'check_in' | 'check_out';
  gig: boolean;
  onScan: (qr: { token: string; facility: string }) => void;
  // 홈 '오늘 출퇴근' 카드(한 줄 두 버튼): 바깥 칸(grid-cols-2)에 버튼은 왼쪽 칸, 열린 안내는 아래 두 칸 너비로 놓인다
  inline?: boolean;
};

export function AttendanceQr({ action, gig, onScan, inline = false }: Props) {
  const [open, setOpen] = useState(false);
  const label = action === 'check_in' ? '출근' : '퇴근';
  const video = useRef<HTMLVideoElement>(null);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const preview = video.current;
    if (!open || !preview) return;
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: number;
    const release = () => {
      stream?.getTracks().forEach(track => track.stop());
      preview.srcObject = null;
    };
    async function read(target: HTMLVideoElement) {
      const Reader = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector;
      if (!Reader || !navigator.mediaDevices?.getUserMedia) { setManual(true); return; }
      const detector = new Reader({ formats: ['qr_code'] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (stopped) { release(); return; }
      target.srcObject = stream;
      await target.play();
      async function scan() {
        if (stopped) return;
        const [code] = await detector.detect(target);
        if (stopped) return;
        if (code) {
          const qr = parseAttendanceQr(code.rawValue, window.location.origin);
          if (qr) { setOpen(false); onScan(qr); return; }
          setError('잇닿 출퇴근 QR을 다시 비춰 주세요.');
        }
        timer = window.setTimeout(() => void scan().catch(fallback), 250);
      }
      await scan();
    }
    function fallback() {
      if (stopped) return;
      release();
      setManual(true);
    }
    void read(preview).catch(fallback);
    return () => { stopped = true; window.clearTimeout(timer); release(); };
  }, [open, onScan]);

  return <div className={inline ? 'contents' : 'mt-3'}>
    <button type="button" aria-expanded={open} onClick={() => { setError(''); setManual(false); setOpen(!open); }}
      className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink ${inline ? 'whitespace-nowrap px-2 text-[14px]' : 'px-3 text-[15px]'} font-extrabold text-white`}>
      {/* 한 줄(inline)일 때 아이콘은 줄어들지 않게(shrink-0) 하고, 360px 미만 좁은 화면에서는 글자가 넘치지 않게 숨긴다 */}
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className={inline ? 'hidden shrink-0 min-[360px]:block' : undefined}>
        <path d="M2 2h6v6H2zM12 2h6v6h-6zM2 12h6v6H2zM12 11v4h3v3m3-7v4m-7 3h2m4 0h2"/>
      </svg>
      {open ? 'QR 닫기' : 'QR로 '+label+'하기'}
    </button>
    {open && <div className={`${inline ? 'col-span-2' : 'mt-2'} rounded-xl bg-bg px-4 py-3 text-[13px] font-medium leading-5 text-sub`}>
      <p role="status">{gig ? '사장님' : '관리자'} 화면의 동적 QR을 {manual ? '휴대폰 기본 카메라로 찍고 잇닿 링크를 열어 주세요.' : '아래 카메라에 비춰 주세요.'}</p>
      {!manual && <video ref={video} muted playsInline className="mt-2 aspect-video w-full rounded-lg bg-ink object-cover"/>}
      {error && <p role="alert" className="text-warn">{error}</p>}
      <p className="mt-1">QR을 읽은 뒤 {label}하기를 1초간 눌러야 기록돼요.</p>
    </div>}
  </div>;
}
