'use client';

import { useState } from 'react';
import { monthSummaryLine, monthText, monthWon, type MonthSheet } from '@/lib/gig-month';

export function MonthSheetPanel({ facility, initialMonth, sheets, undated }: {
  facility: string; initialMonth: string; sheets: MonthSheet[]; undated: number;
}) {
  const [month, setMonth] = useState(initialMonth);
  const sheet = sheets.find(item => item.month === month) ?? sheets[0];
  if (!sheet) return null;
  const text = monthText(facility, sheet);
  return <details className="mb-4 rounded-2xl bg-white px-4 shadow-card">
    <summary className="cursor-pointer py-4 text-sm font-extrabold text-primary">월말 지급 정리 한 장
      <span className={`mt-0.5 block text-[0.8125rem] font-bold ${sheet.count && sheet.missing ? 'text-warn' : 'text-sub'}`}>{monthSummaryLine(sheet, undated)}</span>
    </summary>
    <div className="space-y-3 pb-4 text-sm text-sub">
      <label className="flex flex-wrap items-center justify-between gap-2 font-bold">이체 완료를 기록한 달
        <select className="min-h-11 rounded-xl border border-line bg-white px-3 text-base" value={sheet.month}
          onChange={event => setMonth(event.target.value)}>
          {sheets.map(item => <option key={item.month} value={item.month}>{item.month}</option>)}
        </select>
      </label>
      <p className="text-[0.8125rem] leading-5">한국 시간 기준이에요. 아래 정산 기간과 관계없이 이 사업장의 지급 완료 기록만 모았어요. 예정과 취소는 제외해요.</p>
      <div aria-live="polite" className="space-y-2">
        <p className="font-bold text-ink">근무자 {sheet.workers}명 · 지급 완료 {sheet.count}건</p>
        {undated ? <p role="status" className="text-warn">완료일을 모두 확인할 때까지 합계를 숨겨요.</p>
          : sheet.inconsistent ? <p role="alert" className="font-bold text-warn">금액이 맞지 않는 기록이 {sheet.inconsistent}건 있어요. 명세를 확인할 때까지 합계와 파일을 숨겨요.</p>
          : <dl className="space-y-2 rounded-xl bg-bg p-3">
            <div className="flex flex-wrap justify-between gap-2"><dt>세전</dt><dd>{monthWon(sheet.gross)}</dd></div>
            <div className="flex flex-wrap justify-between gap-2"><dt>공제</dt><dd>{monthWon(sheet.deducted)}</dd></div>
            <div className="flex flex-wrap justify-between gap-2 font-extrabold text-ink"><dt>실지급</dt><dd>{monthWon(sheet.net)}</dd></div>
          </dl>}
        <p>입금 확인 {sheet.received}건 · 확인 대기 {sheet.waiting}건 · <span className={sheet.missing ? 'font-bold text-warn' : ''}>미입금 응답 {sheet.missing}건</span></p>
      </div>
      {undated > 0 && <p role="alert" className="text-warn">전체 기간 중 완료일을 확인할 수 없는 기록 {undated}건이 있어요. 월별 집계에서 빠져 파일을 받을 수 없어요.</p>}
      <p className="text-[0.8125rem] leading-5">은행의 이체 증빙이나 근무일 기준 신고 자료로 쓸 수 없어요. 아래 지급 완료 목록에서 개인별 명세를 확인해 주세요.</p>
      {text && !undated && <a className="flex min-h-11 items-center justify-center rounded-xl bg-ink font-bold text-white"
        download={`단기근무-지급정리-${sheet.month}.txt`} href={`data:text/plain;charset=utf-8,${encodeURIComponent('\uFEFF' + text)}`}>월말 정리 받기 · TXT</a>}
    </div>
  </details>;
}
