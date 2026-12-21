// 단기 근무 지급 화면이 받는 '근무자가 전달한 지급 계좌' 정리(2026-12-21 핫픽스 1).
// 계좌 한 건을 풀지 못해도(키가 다르게 암호화된 행 등) 지급 화면 전체가 죽지 않게,
// 그 근무자만 '계좌 확인 필요'(끝 4자리만)로 보이고 나머지는 그대로 보인다. 실제 사업장에도 같은 규칙이다.

export type SharedBankRpcRow = {
  staff_id: string; bank_name: string | null; account_number: string | null;
  account_last4: string | null; account_holder_name: string | null; shared_at: string | null;
};

export type SharedBankView = {
  bankName: string | null; accountNumber: string | null; accountLast4: string | null;
  accountHolderName: string | null; sharedAt: string | null;
  /** 계좌는 전달됐지만 전체 번호를 읽지 못했다 — 지급을 막고 '계좌 확인 필요'로 보인다 */
  needsCheck: boolean;
};

/** 계좌 복호화 실패(pgcrypto 'Wrong key or corrupt data' 등)·키 미설정. 권한 오류는 여기 들지 않는다(그건 그대로 오류). */
export function isBankDecryptError(message: string | null | undefined): boolean {
  return /wrong key|corrupt data|pgp_sym_decrypt|bank_encryption_key|bank encryption key/i.test(message ?? '');
}

/** RPC 행 → 근무자별 계좌. 전체 번호가 비어 있으면(DB 가 그 행만 풀지 못함) '계좌 확인 필요'로 가린다. */
export function sharedBankMap(rows: SharedBankRpcRow[] | null | undefined): Map<string, SharedBankView> {
  const out = new Map<string, SharedBankView>();
  for (const row of rows ?? []) {
    if (!row?.staff_id || out.has(row.staff_id)) continue;
    const number = typeof row.account_number === 'string' && row.account_number.trim() ? row.account_number : null;
    out.set(row.staff_id, {
      bankName: row.bank_name ?? null, accountNumber: number, accountLast4: row.account_last4 ?? null,
      accountHolderName: row.account_holder_name ?? null, sharedAt: row.shared_at ?? null, needsCheck: number == null,
    });
  }
  return out;
}

/** 예전 DB 함수(한 행 실패 = 전체 실패)가 아직 운영에 있을 때: 계좌를 전달한 근무자 전부를 '계좌 확인 필요'로만 둔다. 번호·은행은 보이지 않는다. */
export function needsCheckBankMap(staffIds: Array<string | null | undefined>): Map<string, SharedBankView> {
  const out = new Map<string, SharedBankView>();
  for (const id of staffIds) {
    if (!id || out.has(id)) continue;
    out.set(id, { bankName: null, accountNumber: null, accountLast4: null, accountHolderName: null, sharedAt: null, needsCheck: true });
  }
  return out;
}

/** 화면에 보일 가린 계좌: '카카오뱅크 ****0001' (끝 4자리가 없으면 은행만) */
export function maskedAccount(view: Pick<SharedBankView, 'bankName' | 'accountLast4'>): string {
  return [view.bankName, view.accountLast4 ? `****${view.accountLast4}` : null].filter(Boolean).join(' ');
}
