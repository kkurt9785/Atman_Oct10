'use client';

import { createContext, useContext, useState } from 'react';

// 취소·반려 결과 문구를 목록 위에 남긴다. 처리하면 그 줄(양식)이 목록에서 바뀌거나 빠져 양식 안 문구가 사라지기 때문
const NoticeContext = createContext<(message: string) => void>(() => undefined);

export function LeaveCancelNoticeProvider({ children }:{ children:React.ReactNode }){
  const [message,setMessage]=useState('');
  return <NoticeContext.Provider value={setMessage}>
    {message&&<p role="status" className="mt-3 rounded-xl bg-success-light px-4 py-3 text-label font-bold text-success">{message}</p>}
    {children}
  </NoticeContext.Provider>;
}

export const useLeaveCancelNotice = () => useContext(NoticeContext);
