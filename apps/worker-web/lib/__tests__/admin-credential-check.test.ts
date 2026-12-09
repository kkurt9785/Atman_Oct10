import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const card = read('admin-web/app/applications/ApplicantCard.tsx');
const home = read('admin-web/app/page.tsx');
const apps = read('admin-web/lib/db/applications.ts');
const migration = read('../supabase/migrations/20261209110000_application_prior_facility_credential.sql');

// 바닥: 자격 확인이 필요한 지원자 한 명 — 자격이 맞고 받기로 정함 1(scripts/review/floor-admin.json T3R).
// 2026-12-09 7 → 3: 홈에서 그 목록으로 1 · 수락으로 시트 1 · '자격 확인하고 채용 확정' 1
describe('관리자 자격 확인 — 홈에서 바로, 사진은 카드에, 확인과 확정은 한 번에', () => {
  it('홈은 확인할 사람이 있을 때만 \'자격 확인 필요\' 줄을 세우고 그 필터로 바로 연다', () => {
    expect(home).toContain('getCredentialCheckCount().catch(() => 0)');
    expect(home).toMatch(/credentialCheckCount>0\?\[\{label:'자격 확인 필요'[^\]]*href:'\/applications\?filter=needs_check'\}\]:\[\]/);
    // 표시는 DOM 에 그대로 나가는 요소(section)에 — Card 는 id·className 밖의 속성을 버린다
    expect(home).toContain('<section className="mt-4" data-credential-check={credentialCheckCount}>');
    expect(home).not.toMatch(/<Card[^>]*data-credential-check/);
    expect(apps).toContain(".eq('credential_review_status', 'pending_facility_check')");
  });

  it('지원자 카드에 면허 사진을 바로 보이고, 누르면 크게 본다', () => {
    expect(card).toMatch(/<img src=\{applicant\.licensePhotoUrl\} alt="" loading="lazy"/);
    expect(card).toContain('크게 보기');
    expect(card).not.toContain('사진 보기 →');
  });

  it('체크 칸 없이 버튼 하나가 자격 확인과 채용 확정을 함께 한다(감사 기록은 그대로)', () => {
    expect(card).not.toMatch(/type="checkbox"/);
    expect(card).toContain("needsFacilityCredentialCheck ? '자격 확인하고 채용 확정' : '채용 확정하기'");
    // 확인 RPC 는 확인이 필요한 지원에만 — 이미 확인된 지원에 다시 부르면 감사로그가 중복된다
    expect(card).toMatch(/acceptApplication\(\s*applicant\.applicationId, shiftId, applicant\.workerId,\s*needsFacilityCredentialCheck,/);
    expect(card).toContain('<option value="original_document">원본 확인</option>');
    expect(card).toContain('감사 기록에 남아요');
  });

  it('같은 사업장이 이미 확인한 사람은 지원할 때 그 확인 기록을 이어받는다(PGlite 시험: scripts/qa-application-credential-pglite.mjs)', () => {
    expect(migration).toContain("AND a.credential_review_status = 'facility_confirmed'");
    expect(migration).toContain("v_worker.role IN ('rn', 'na', 'pharmacist')");
    expect(migration).toContain('NEW.credential_confirmed_by := v_prior.credential_confirmed_by;');
    expect(migration).toContain("fs.status = 'active'");
    // 면허·자격 서류가 만료됐으면 이어받지 않는다(다시 확인)
    expect(migration).toContain("c.credential_type IN ('nursing_license', 'na_certificate', 'pharmacist_license')");
    expect(migration).toContain('IF v_facility_id IS NOT NULL AND NOT v_expired THEN');
  });
});
