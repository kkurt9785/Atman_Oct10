import { describe, expect, it, vi } from 'vitest';
import { attendanceLocationPlan, parseAttendanceQr } from '../attendance-qr';
import { canOfferAttendanceQr } from '../attendance-feedback';
import { attendanceLabel, recommendedModes } from '../../../admin-web/lib/attendance-options';
import { attendanceReviews, needsAttendanceReview } from '../../../admin-web/lib/attendance-review';
import { withAttendanceReview } from '../../../admin-web/lib/db/with-attendance-review';
import { readAllRows } from '../../../admin-web/lib/db/read-all-rows';

describe('인증 방식 선택과 동적 QR', () => {
  it('추천 카드와 설정 목록은 같은 모드와 이름을 쓴다', () => {
    expect(recommendedModes.map(p => p.mode)).toEqual(['gps_or_qr','gps']);
    for (const option of recommendedModes) expect(attendanceLabel(option.mode,true)).toBe(option.title);
    expect(attendanceLabel('gps_or_qr',false)).not.toContain('QR');
  });
  it.each(['gps','gps_or_qr','gps_qr'])('%s 동의 철회·측정 실패는 보완 해제 상태에서도 QR을 제시한다', mode => {
    expect(canOfferAttendanceQr('LOCATION_CONSENT_REQUIRED',mode,false)).toBe(true);
    expect(canOfferAttendanceQr('GPS_ERROR',mode,false,true)).toBe(true);
    expect(canOfferAttendanceQr('OUT_OF_RANGE',mode,false,false)).toBe(false);
    expect(canOfferAttendanceQr('GPS_ACCURACY_LOW',mode,false,false)).toBe(false);
    expect(canOfferAttendanceQr('TIME_NOT_ALLOWED',mode,true,true)).toBe(false);
  });
  it.each(['network','admin'])('%s 전용은 위치 동의와 무관하게 QR을 제시하지 않는다', mode => {
    expect(canOfferAttendanceQr('LOCATION_CONSENT_REQUIRED',mode,true,true)).toBe(false);
    expect(canOfferAttendanceQr('GPS_ERROR',mode,true,true)).toBe(false);
  });
  it.each(['gps','gps_or_qr','gps_qr'])('%s 동의 철회 뒤 QR을 읽었으면 위치 측정 없이 넘긴다', async mode => {
    const consent=vi.fn(async()=>({location:false}));
    expect(await attendanceLocationPlan(mode,false,false,false,consent)).toBe('offerQr');
    expect(await attendanceLocationPlan(mode,false,true,false,consent)).toBe('skip');
    expect(consent).toHaveBeenCalledTimes(2);
  });
  it('강화 인증에서 동의 조회 실패와 철회를 구분하고 동의한 경우 위치를 확인한다',async()=>{
    expect(await attendanceLocationPlan('gps_qr',true,true,false,async()=>{throw new Error('offline');})).toBe('unavailable');
    expect(await attendanceLocationPlan('gps_qr',true,true,false,async()=>({location:true}))).toBe('measure');
  });
  it('동적 QR 우선 선택에서는 별도 위치 측정 없이 인증하고 일반 버튼은 GPS를 확인한다',async()=>{
    const consent=vi.fn(async()=>({location:true}));
    expect(await attendanceLocationPlan('gps_or_qr',true,true,false,consent)).toBe('skip');
    expect(consent).not.toHaveBeenCalled();
    expect(await attendanceLocationPlan('gps_or_qr',true,false,false,consent)).toBe('measure');
    expect(consent).toHaveBeenCalledTimes(1);
  });
  it.each(['/gig','/workplace'])('관리자 QR에서 %s 근무지와 토큰만 가져온다', path => {
    expect(parseAttendanceQr('https://local.test'+path+'?attendanceToken=demo%2Bqr&facility=demo','https://local.test'))
      .toEqual({token:'demo+qr',facility:'demo'});
  });
  it.each(['invalid','https://elsewhere.test/gig?attendanceToken=x&facility=y','https://local.test/gig?attendanceToken=x','https://local.test/jobs?attendanceToken=x&facility=y'])('잘못된 링크는 사용하지 않는다 (%s)', raw => {
    expect(parseAttendanceQr(raw,'https://local.test')).toBeNull();
  });
});

describe('확인 필요 사유', () => {
  it('등록한 네 사유만 표시하고 좌표·IP·기기 원문·중복은 제거한다', () => {
    const reasons=attendanceReviews(['NETWORK_IP_CHANGED','SHARED_DEVICE','GPS_ACCURACY_ODD','IMPOSSIBLE_TRAVEL',
      'SHARED_DEVICE','latitude=37','client_ip','device_hash','__proto__',{longitude:127}]);
    expect(reasons).toHaveLength(4);
    expect(reasons.join(' ')).not.toMatch(/37|127|client_ip|device_hash|__proto__/);
    expect(attendanceReviews(null)).toEqual([]);
    expect(attendanceReviews('SHARED_DEVICE')).toEqual([]);
  });
  it('완료 근태를 확인 필요에도 넣되 근무 상태는 그대로 둔다', () => {
    const row={status:'completed',lateMinutes:0,earlyLeaveMinutes:0};
    expect(needsAttendanceReview(row)).toBe(false);
    expect(needsAttendanceReview({...row,reviews:attendanceReviews(['SHARED_DEVICE'])})).toBe(true);
    expect(needsAttendanceReview({...row,lateMinutes:1})).toBe(true);
  });
  it('새 열만 없는 구버전에서 기존 열로 한 번 다시 읽는다', async () => {
    const read=vi.fn(async (suffix:string) => ({error:suffix?{code:'42703',message:'column review_reasons does not exist'}:null}));
    expect(await withAttendanceReview(read)).toEqual({error:null});
    expect(read.mock.calls).toEqual([[',review_reasons'],['']]);
  });
  it('월 목록의 페이지 조회 오류에서도 없는 열만 복구한다', async () => {
    const read=vi.fn((suffix:string) => readAllRows(() => {
      const request: ReturnType<Parameters<typeof readAllRows<{id:string}>>[0]>=Object.assign(Promise.resolve({data:[] as {id:string}[],error:suffix?{code:'42703',message:'column review_reasons does not exist'}:null}),
        {order:()=>request,limit:()=>request,gt:()=>request});
      return request;
    }));
    expect(await withAttendanceReview(read)).toEqual({data:[],error:null});
    expect(read.mock.calls).toEqual([[',review_reasons'],['']]);
  });
  it('권한 오류나 다른 열 오류를 숨기지 않는다', async () => {
    const read=vi.fn(async () => ({error:{code:'42501',message:'review_reasons'}}));
    expect((await withAttendanceReview(read)).error.code).toBe('42501');
    expect(read).toHaveBeenCalledTimes(1);
    await expect(withAttendanceReview(async () => {throw new Error('offline');})).rejects.toThrow('offline');
  });
});
