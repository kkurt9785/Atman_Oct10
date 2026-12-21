import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('프로필 면허 파일 선택기에서 기존 형식과 HEIC·HEIF를 모두 허용한다', () => {
  const page = readFileSync(new URL('../../app/settings/profile/page.tsx', import.meta.url), 'utf8');
  const input = page.match(/<input\b[^>]*\btype="file"[^>]*>/)?.[0];
  const types = input?.match(/\baccept="([^"]+)"/)?.[1].split(',').map(type => type.trim());
  expect(types).toEqual(expect.arrayContaining([
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'image/heic', 'image/heif',
  ]));
});
