import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dateKST } from '../date';
import { daysUntil, expiringCredentialText, findExpiringCredentials, type MyCredential } from '../credential-expiry';

const root = join(__dirname, '..', '..');
const approved = (type: string, expires_at: string | null): MyCredential => ({ credential_type: type, expires_at, verification_status: 'approved' });

describe('고리 3차 ④ 내 서류 끝나는 날', () => {
  it('30일 경계: 30일 뒤는 보이고 31일 뒤는 안 보인다', () => {
    const today = '2026-12-01';
    expect(findExpiringCredentials([approved('na_certificate', '2026-12-31')], today)).toHaveLength(1);
    expect(findExpiringCredentials([approved('na_certificate', '2027-01-01')], today)).toHaveLength(0);
    expect(daysUntil('2026-12-31', today)).toBe(30);
  });

  it('오늘 끝나는 서류는 보이고, 이미 지난 서류·만료일 없는 서류·확인 전 서류는 안 보인다', () => {
    const today = '2026-12-22';
    expect(findExpiringCredentials([approved('health_check', '2026-12-22')], today).map(i => i.days)).toEqual([0]);
    expect(findExpiringCredentials([approved('health_check', '2026-12-21')], today)).toHaveLength(0);
    expect(findExpiringCredentials([approved('nursing_license', null)], today)).toHaveLength(0);
    expect(findExpiringCredentials([{ credential_type: 'health_check', expires_at: '2026-12-30', verification_status: 'pending' }], today)).toHaveLength(0);
  });

  it('같은 종류를 새로 받아 확인을 마쳤으면 지난 서류로는 안 띄운다(사업장 기준과 같음)', () => {
    const today = '2026-12-22';
    expect(findExpiringCredentials([approved('na_certificate', '2026-12-31'), approved('na_certificate', '2028-12-31')], today)).toHaveLength(0);
    // 다른 종류는 따로 본다 · 가장 먼저 끝나는 것이 앞
    const items = findExpiringCredentials([approved('health_check', '2027-01-15'), approved('na_certificate', '2026-12-31')], today);
    expect(items.map(i => i.type)).toEqual(['na_certificate', 'health_check']);
  });

  it('KST 경계: UTC 12월 21일 15시(= KST 22일 0시)에는 오늘이 22일이라 1월 21일까지 보인다', () => {
    const atKstMidnight = new Date('2026-12-21T15:00:00Z');
    const justBefore = new Date('2026-12-21T14:59:59Z');
    expect(dateKST(0, atKstMidnight)).toBe('2026-12-22');
    expect(dateKST(0, justBefore)).toBe('2026-12-21');
    const rows = [approved('health_check', '2027-01-21')];
    expect(findExpiringCredentials(rows, dateKST(0, justBefore))).toHaveLength(0); // 31일 남음
    expect(findExpiringCredentials(rows, dateKST(0, atKstMidnight))).toHaveLength(1); // 30일 남음
    // 끝나는 날 다음 KST 0시가 되면 사라진다
    const lastDay = [approved('health_check', '2026-12-22')];
    expect(findExpiringCredentials(lastDay, dateKST(0, new Date('2026-12-22T14:59:59Z')))).toHaveLength(1);
    expect(findExpiringCredentials(lastDay, dateKST(0, new Date('2026-12-22T15:00:00Z')))).toHaveLength(0);
  });

  it('문구는 해요체·받침에 맞는 조사', () => {
    expect(expiringCredentialText({ type: 'na_certificate', label: '간호조무사 자격증', expiresAt: '2026-12-31', days: 9 })).toBe('간호조무사 자격증이 12월 31일에 끝나요');
    expect(expiringCredentialText({ type: 'cpr_cert', label: 'CPR·BLS 수료증', expiresAt: '2027-01-05', days: 14 })).toBe('CPR·BLS 수료증이 1월 5일에 끝나요');
    expect(expiringCredentialText({ type: 'health_check', label: '건강진단서(보건증)', expiresAt: '2027-01-05', days: 0 })).toBe('건강진단서(보건증)가 오늘(1월 5일) 끝나요');
  });

  it('홈 카드: 서류 올리기 화면으로 가고, 누름 영역 44px·글자 13px 이상·statusTone warning 색', () => {
    const card = readFileSync(join(root, 'components/worker/HomeCredentialCard.tsx'), 'utf8');
    expect(card).toContain('href="/settings/profile"');
    expect(card).toContain('min-h-11');
    expect(card).toContain('tone.warning');
    expect(card).not.toMatch(/text-\[(1[0-2]|[0-9])px\]/);
    expect(card).not.toMatch(/매칭/);
    expect(readFileSync(join(root, 'app/home/page.tsx'), 'utf8')).toContain('<HomeCredentialCard />');
  });

  it('서류 올리기 화면에 주민등록번호 뒷자리 가리기 안내가 있다', () => {
    for (const file of ['app/settings/profile/page.tsx', 'components/onboarding/LicenseUpload.tsx']) {
      expect(readFileSync(join(root, file), 'utf8')).toContain('주민등록번호 뒷자리는 가리고 찍어 주세요.');
    }
  });
});
