'use client';

import { useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { renewFixedTermContractsAction, type RenewalResult } from '@/lib/actions/fixed-term-renewal';

// 결과(사람마다 새 종료일·건너뛴 사유)는 주소에 싣지 않고 이 화면 안에서만 보여 준다(2판: 이름·사유가 주소 쿼리에 남던 것)
const OUTCOME: Record<RenewalResult['lines'][number]['outcome'], string> = { renewed: '늘림', skipped: '그대로', failed: '못 늘림' };

export function RenewalForm({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<RenewalResult | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        const next = await renewFixedTermContractsAction(form);
        setResult(next);
        // 갈래 C(반려 ③): 라우터 새로 고침(refresh)을 부르지 않는다. 액션의 revalidatePath 가 같은 응답으로 화면 자료를 새로 보내고,
        // 이 폼은 알림이 0건이어도 같은 자리에 남아(page.tsx) 결과 상자가 그대로 보인다.
      } catch (error) {
        setResult({ ok: false, renewed: 0, lines: [], message: error instanceof Error ? error.message : '갱신하지 못했어요. 잠시 뒤 다시 해 주세요.' });
      }
    });
  }

  return <form onSubmit={submit}>
    {result && <div role={result.ok || result.demo ? 'status' : 'alert'} className={`mb-3 rounded-xl px-3 py-2 text-label ${result.demo ? 'bg-blue-50 text-primary' : result.ok ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'}`}>
      <p className="font-bold">{result.message}</p>
      {result.lines.length > 0 && <ul className="mt-1 space-y-0.5">
        {result.lines.map(line => <li key={line.staffId}><b>{line.name}</b> · {OUTCOME[line.outcome]} — {line.text}</li>)}
      </ul>}
    </div>}
    {children}
    <fieldset disabled={pending} className="contents">{footer}</fieldset>
    {pending && <p role="status" className="mt-2 text-center text-label text-sub">갱신하는 중이에요…</p>}
  </form>;
}
