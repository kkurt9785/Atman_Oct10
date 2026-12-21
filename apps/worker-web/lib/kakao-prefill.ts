import { toBirthDate } from './birth-date';

export type KakaoPrefill = { name?: string; phone?: string; birth?: string };

// 출생 연도와 생일은 두 항목이 함께 허용된 경우에만 조회한다.
export function kakaoSignupKeys(scope: unknown) {
  const allowed = new Set(typeof scope === 'string' ? scope.split(/[ ,]+/) : []);
  const keys = ['name', 'phone_number'].filter(key => allowed.has(key));
  if (allowed.has('birthyear') && allowed.has('birthday')) keys.push('birthyear', 'birthday');
  return keys;
}

export function consentedPrefill(prefill: KakaoPrefill, keys: string[]): KakaoPrefill {
  const result: KakaoPrefill = {};
  if (keys.includes('name') && prefill.name) result.name = prefill.name;
  if (keys.includes('phone_number') && prefill.phone) result.phone = prefill.phone;
  if (keys.includes('birthyear') && keys.includes('birthday') && prefill.birth) result.birth = prefill.birth;
  return result;
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// 서버에서 항목별로 걸러 낸 가입 초깃값이다. 본인 인증이나 연령 증명에 쓰지 않는다.
export function kakaoAccountPrefill(value: unknown, today = new Date()): KakaoPrefill {
  const account = fields(value);
  const result: KakaoPrefill = {};
  const name = typeof account.name === 'string' ? account.name.trim() : '';
  if (account.name_needs_agreement !== true && /^[\p{L}][\p{L}\p{M} .·'’-]{0,48}[\p{L}\p{M}]$/u.test(name)) {
    result.name = name;
  }

  const phone = typeof account.phone_number === 'string' ? account.phone_number.trim() : '';
  const mobile = /^(?:0|\+82[ -]?)10[ -]?(\d{4})[ -]?(\d{4})$/.exec(phone);
  if (account.phone_number_needs_agreement !== true && mobile) {
    result.phone = '010' + mobile[1] + mobile[2];
  }

  const { birthyear, birthday, birthday_type } = account;
  if (account.birthyear_needs_agreement !== true && account.birthday_needs_agreement !== true
      && (birthday_type == null || birthday_type === 'SOLAR') && account.is_leap_month !== true
      && typeof birthyear === 'string' && /^\d{4}$/.test(birthyear)
      && typeof birthday === 'string' && /^\d{4}$/.test(birthday)) {
    const birth = birthyear + birthday;
    const date = toBirthDate(birth, today);
    // 가입 RPC의 상한은 만 100세 생일 당일까지다.
    const earliest = new Date(today);
    earliest.setUTCFullYear(today.getUTCFullYear() - 100);
    if (date && date >= earliest.toISOString().slice(0, 10)) result.birth = birth;
  }
  return result;
}

// Supabase Auth의 parseKakaoIDToken은 name에 닉네임을 넣는다.
// 카카오계정의 이름으로 명시된 값만 사용하고, 일반 name·full_name은 가져오지 않는다.
export function kakaoMetadataPrefill(metadata: unknown): KakaoPrefill {
  const meta = fields(metadata);
  return kakaoAccountPrefill(meta.kakao_account ?? {
    ...meta,
    name: meta.name_needs_agreement === false ? meta.name : undefined,
  });
}
