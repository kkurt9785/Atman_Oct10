import { describe, expect, it } from 'vitest';
import { isInviteToken, parseInviteToken } from '../invite-link';

const TOKEN = '20260922-0000-4000-8000-000000000006';

describe('parseInviteToken', () => {
  it('링크 전체', () => {
    expect(parseInviteToken(`https://itdot.co.kr/gig/join?token=${TOKEN}`)).toBe(TOKEN);
  });
  it('토큰만', () => {
    expect(parseInviteToken(`  ${TOKEN} `)).toBe(TOKEN);
  });
  it('카톡 문자 전체를 복사해 와도 링크를 찾는다', () => {
    expect(parseInviteToken(`[잇닿] 팝업스토어 근무 초대예요\n아래 링크를 눌러 주세요\nhttps://itdot.co.kr/gig/join?token=${TOKEN}\n감사합니다`)).toBe(TOKEN);
  });
  it('링크가 없으면 null', () => {
    expect(parseInviteToken('안녕하세요')).toBeNull();
    expect(parseInviteToken('https://itdot.co.kr/')).toBeNull();
  });
  it('다른 사이트 주소의 token 은 초대로 열지 않는다', () => {
    expect(parseInviteToken(`https://example.com/?token=${TOKEN}`)).toBeNull();
    expect(parseInviteToken(`https://itdot.co.kr.evil.example/gig/join?token=${TOKEN}`)).toBeNull();
    expect(parseInviteToken(`https://www.itdot.co.kr/gig/join?token=${TOKEN}`)).toBe(TOKEN);
  });
  it('링크 속 토큰이 깨졌으면 그대로 돌려준다 — 초대 화면이 "링크가 올바르지 않아요"로 안내한다', () => {
    expect(parseInviteToken('https://itdot.co.kr/gig/join?token=abc123')).toBe('abc123');
  });
});

// 2026-11-17 단기 근로 QA — 깨진 초대 링크(/gig/join?token=abc123)가 '연결 상태' 문제로 안내됐다
describe('isInviteToken', () => {
  it('UUID 모양만 초대 토큰이다(대소문자 무관)', () => {
    expect(isInviteToken(TOKEN)).toBe(true);
    expect(isInviteToken(TOKEN.toUpperCase())).toBe(true);
  });
  it('모양이 다르면 서버에 묻지 않도록 거른다', () => {
    expect(isInviteToken('abc123')).toBe(false);
    expect(isInviteToken('')).toBe(false);
    expect(isInviteToken(`${TOKEN}.`)).toBe(false);
    expect(isInviteToken(TOKEN.slice(0, -1))).toBe(false);
    expect(isInviteToken(TOKEN.replace(/-/g, ''))).toBe(false);
    expect(isInviteToken('20260922-----------------------------')).toBe(false);
  });
});
