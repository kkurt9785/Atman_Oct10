import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const bankForm = read('components/onboarding/BankAccount.tsx');
const homeBank = read('components/worker/HomeBankCard.tsx');
const home = read('app/home/page.tsx');
const licenseRow = read('components/settings/LicenseNumberRow.tsx');
const settings = read('app/settings/page.tsx');
const gigCard = read('components/gig/GigPayConfirmCard.tsx');
const gig = read('app/gig/page.tsx');

// 바닥(scripts/review/floor-worker.json): 계좌 = 은행 1 + 계좌번호 1 · 면허 = 번호 1 + 저장(동의 겸함) 1 · 단기 = 수락·출근·위치·퇴근·입금 확인 5
// 2026-12-09: 계좌 6 → 3 · 면허 5 → 3 · 단기 6 → 5
describe('근무자 계좌·면허·단기 입금 확인 — 필요한 곳에서 바로', () => {
  it('계좌 폼: 자주 쓰는 은행 8개는 펼친 버튼으로 바로 고르고, 나머지는 다른 은행 목록에서', () => {
    expect(bankForm).toContain("const QUICK_BANK_CODES = ['090', '092', '004', '088', '081', '020', '011', '003'] as const;");
    expect(bankForm).toContain('role="group" aria-labelledby="bank-label"');
    expect(bankForm).toContain("'다른 은행'");
    expect(bankForm).toContain('id="bank-options" role="listbox"');
    // 펼친 버튼 8개는 모두 은행 목록에 있는 코드여야 한다
    for (const code of ['090', '092', '004', '088', '081', '020', '011', '003']) expect(bankForm).toContain(`code: '${code}'`);
  });

  it('홈 계좌 칸: 확정 근무(또는 직원 연결)가 있고 계좌가 없을 때만, 시연 계정은 그리지 않는다', () => {
    expect(homeBank).toContain('if (demo !== false) return;');
    expect(homeBank).toContain(".in('status', ['accepted', 'completed'])");
    expect(homeBank).toContain('setNeeded(!bank && ((confirmed?.length ?? 0) > 0 || staffLinked));');
    expect(homeBank).not.toContain('head: true');
    expect(homeBank).toContain("supabase.rpc('upsert_my_bank_account', {");
    expect(homeBank).toContain('p_account_holder_name: name');
    expect(home).toContain('<HomeBankCard staffLinked={staffFirst === true} />');
    expect(home).toContain('data-home-bank="1"');
  });

  it('면허 번호: 면허 직군만, 내 정보에서 번호 한 칸 + 저장(가입 때와 같은 RPC), 사진은 프로필에서', () => {
    expect(licenseRow).toContain("const LICENSED = ['rn', 'na', 'pharmacist'];");
    expect(licenseRow).toContain("supabase.rpc('set_my_license_number', { p_number: value.trim() })");
    expect(licenseRow).toContain('data-license-row="1"');
    expect(licenseRow).toContain('시연 계정에서는 면허 번호를 바꿀 수 없어요.');
    expect(licenseRow).toContain('href="/settings/profile"');
    expect(settings.match(/<LicenseNumberRow role=\{role\} \/>/g)?.length).toBe(2);
  });

  it('단기 입금 확인: 지급 완료·미확인 건을 초대 근무 첫 화면에서 바로, 근태·지급 화면과 같은 RPC', () => {
    expect(gigCard).toContain(".eq('status', 'paid').is('worker_confirm_status', null)");
    expect(gigCard).toContain("supabase.rpc('confirm_my_gig_payout', { p_payout_id: item.id, p_received: received })");
    expect(gigCard).toContain('입금 확인했어요');
    expect(gigCard).toContain('아직 안 들어왔어요');
    expect(gigCard).toContain('href="/gig/settlement"');
    expect(gig).toContain('<GigPayConfirmCard staffIds={staffList.map((item) => item.id)}');
    expect(gig).toContain('data-gig-pay="1"');
  });
});
