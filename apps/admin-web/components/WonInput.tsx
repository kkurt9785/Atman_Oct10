'use client';

import { useEffect, useRef, useState } from 'react';

// 금액 입력칸: 입력하는 동안 '2,500,000 원'처럼 천 단위 쉼표와 원 단위를 보여 주고,
// 폼에는 숫자만(2500000) 보낸다 — 서버·DB 가 받는 값은 그대로다(깎기 8 ②, 2026-12-22).
// 0 개수를 잘못 넣어 25만/2,500만으로 저장하는 실수를 화면에서 바로 알아보게 하려는 것.
// type="number" 는 쉼표를 못 넣어서, 보이는 칸은 숫자 자판(inputMode)의 글자 칸 + 이름 붙은 숨은 칸으로 나눴다.
// min·max·required 는 보이는 칸의 브라우저 확인(setCustomValidity)으로 그대로 막는다.
const MAX_INT = 2147483647;

export function WonInput({ name, defaultValue, min, max = MAX_INT, required, placeholder, className = '', ariaLabel }: {
  name: string; defaultValue?: number | string | null; min?: number; max?: number; required?: boolean;
  placeholder?: string; className?: string; ariaLabel?: string;
}) {
  const initial = defaultValue === null || defaultValue === undefined ? '' : String(defaultValue).replace(/\D/g, '');
  const [digits, setDigits] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const value = digits ? Number(digits) : null;
  const shown = value === null ? '' : value.toLocaleString('ko-KR');
  const message = value === null ? '' : min !== undefined && value < min ? `${min.toLocaleString('ko-KR')}원 이상으로 넣어 주세요.` : value > max ? `${max.toLocaleString('ko-KR')}원 이하로 넣어 주세요.` : '';
  useEffect(() => { ref.current?.setCustomValidity(message); }, [message]);
  // 바깥 여백(mt-*)은 감싼 칸으로 옮겨 '원' 글자가 입력칸 가운데에 오게 한다
  const margin = className.match(/(^|\s)(mt-[\w.[\]-]+)/)?.[2] ?? '';
  const inputClass = className.replace(/(^|\s)mt-[\w.[\]-]+/, ' ').trim();
  return <span className={`relative block ${margin}`}>
    <input ref={ref} type="text" inputMode="numeric" autoComplete="off" enterKeyHint="done"
      value={shown} required={required} placeholder={placeholder} aria-label={ariaLabel}
      onChange={(event) => setDigits(event.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 10))}
      className={`${inputClass} pr-8 text-right tabular-nums`} />
    <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-label font-bold text-sub">원</span>
    <input type="hidden" name={name} value={digits} />
  </span>;
}
