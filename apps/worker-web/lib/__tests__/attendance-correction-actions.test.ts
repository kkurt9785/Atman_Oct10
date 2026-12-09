import { beforeEach, describe, expect, it, vi } from 'vitest';
import { correctedInstant, localInput } from '../../../admin-web/lib/attendance-correction';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), current: vi.fn(), userClient: vi.fn(), authorize: vi.fn(), revalidate: vi.fn() }));
vi.mock('@/lib/admin-auth', () => ({ requireAdminContext: mocks.authorize }));
vi.mock('@/lib/supabase', () => ({ userClient: mocks.userClient }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }));
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => ({ unstable_rethrow: () => undefined }));
// Admin-local aliases are checked by the admin tsconfig, not worker's aliases.
const modulePath='../../../admin-web/app/attendance-history/actions';
const {correctStaffAttendanceAction,setAttendancePeriodAction,runAttendanceHistoryAction}=await import(modulePath);
function form(){const data=new FormData();for(const [key,value] of Object.entries({attendance_id:'attendance-1',month:'2020-02',check_in:'2020-02-10T09:00',check_out:'2020-02-10T18:00',break_minutes:'0',reason:'직원 요청으로 기록 보완',action:'close'}))data.set(key,value);return data;}
beforeEach(()=>{
  vi.clearAllMocks();mocks.authorize.mockResolvedValue({facilityId:'facility-1',accessToken:'user-jwt',user:{id:'user-1'}});
  mocks.userClient.mockReturnValue({rpc:mocks.rpc,from:mocks.from});mocks.rpc.mockResolvedValue({error:null});
  // 수정 전에 그 기록의 지금 값을 읽는다(같은 사용자 권한). 기본은 '저장된 값 없음'
  const table:any={select:()=>table,eq:()=>table,maybeSingle:mocks.current};
  mocks.from.mockReturnValue(table);mocks.current.mockResolvedValue({data:null,error:null});
});
describe('근태 수정의 사용자 권한 RPC',()=>{
  it('사용자 JWT로 수정과 이력을 하나의 RPC에 전달하고 0분 휴게를 보존한다',async()=>{
    await correctStaffAttendanceAction(form());
    expect(mocks.userClient).toHaveBeenCalledWith('user-jwt');
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('correct_staff_attendance',{
      p_facility_id:'facility-1',p_attendance_id:'attendance-1',p_month:'2020-02-01',
      p_check_in:'2020-02-10T00:00:00.000Z',p_check_out:'2020-02-10T09:00:00.000Z',p_break_minutes:0,p_reason:'직원 요청으로 기록 보완',
    });
    expect(mocks.revalidate).toHaveBeenCalledWith('/gig-pay');
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('staff_attendances');
  });
  // 2026-12-09 사용자 결정 — 수정 사유는 선택. 비우면 DB 가 '사유 없이 수정'으로 남긴다(20261209120000). 500자를 넘으면 막는다
  it('사유를 비워도 수정을 보내고, 500자를 넘는 사유만 막는다',async()=>{
    const empty=form();empty.set('reason','');
    await correctStaffAttendanceAction(empty);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('correct_staff_attendance',expect.objectContaining({p_reason:''}));
    const short=form();short.set('reason','누락');
    await correctStaffAttendanceAction(short);
    expect(mocks.rpc).toHaveBeenLastCalledWith('correct_staff_attendance',expect.objectContaining({p_reason:'누락'}));
    const long=form();long.set('reason','가'.repeat(501));
    await expect(correctStaffAttendanceAction(long)).rejects.toThrow('수정 시간·휴게시간을 확인해 주세요.');
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  // 2026-11-17 단기 근로 QA M1 — 출근 칸만 고쳤는데 퇴근 11:29:42 가 11:29:00 이 돼 인정 분이 1분 달라졌다
  it('손대지 않은 칸은 저장된 시각을 초까지 그대로 보내고, 고친 칸만 보내 온 값을 쓴다',async()=>{
    mocks.current.mockResolvedValue({data:{check_in_at:'2020-02-10T02:24:07.5+00:00',check_out_at:'2020-02-10T02:29:42.123456+00:00'},error:null});
    const data=form();data.set('check_in','2020-02-10T11:00');data.set('check_out','2020-02-10T11:29');
    await correctStaffAttendanceAction(data);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('correct_staff_attendance',expect.objectContaining({p_check_in:'2020-02-10T02:00:00.000Z',p_check_out:'2020-02-10T02:29:42.123456+00:00'}));
  });
  it('저장된 값을 읽지 못하면 저장하지 않는다',async()=>{
    mocks.current.mockResolvedValue({data:null,error:{message:'offline'}});
    await expect(correctStaffAttendanceAction(form())).rejects.toThrow('저장하지 못했어요');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('DB 지급 보호 메시지를 전달하고 성공 갱신을 하지 않는다',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'P0001',message:'지급에 포함된 근태는 수정할 수 없어요.'}});
    await expect(correctStaffAttendanceAction(form())).rejects.toThrow('지급에 포함');
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('빈 휴게 입력을 0분으로 간주하지 않는다',async()=>{
    const data=form();data.set('break_minutes','');
    await expect(correctStaffAttendanceAction(data)).rejects.toThrow('휴게시간');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('권한 검사 실패 시 DB를 호출하지 않는다',async()=>{
    mocks.authorize.mockRejectedValue(new Error('권한 없음'));
    await expect(correctStaffAttendanceAction(form())).rejects.toThrow('권한');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('월 마감도 같은 사용자 권한의 원자적 RPC를 사용한다',async()=>{
    await setAttendancePeriodAction(form());
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('set_attendance_period_state',{p_facility_id:'facility-1',p_month:'2020-02-01',p_action:'close',p_reason:'직원 요청으로 기록 보완'});
  });
});

// 2026-11-17 단기 근로 QA M2 — 던진 사유는 운영 빌드에서 영어 문장으로 가려진다. 폼은 결과({ ok, error })로 받는다
describe('근태 내역 폼에 돌려주는 결과',()=>{
  it('성공하면 ok 를 돌려주고 화면을 갱신한다',async()=>{
    await expect(runAttendanceHistoryAction('correct',form())).resolves.toEqual({ok:true});
    expect(mocks.revalidate).toHaveBeenCalledWith('/attendance-history');
  });
  it('DB 가 준 거절 사유를 던지지 않고 그대로 돌려준다',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'P0001',message:'지급에 포함된 근태는 수정할 수 없어요.'}});
    await expect(runAttendanceHistoryAction('correct',form())).resolves.toEqual({ok:false,error:'지급에 포함된 근태는 수정할 수 없어요.'});
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('월 마감의 거절 사유도 같은 길로 돌려준다',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'P0001',message:'퇴근 누락·승인 대기 기록 2건을 먼저 정리해 주세요.'}});
    await expect(runAttendanceHistoryAction('period',form())).resolves.toEqual({ok:false,error:'퇴근 누락·승인 대기 기록 2건을 먼저 정리해 주세요.'});
  });
  it('DB 사유가 없는 저장 실패는 액션의 한국어 문구로',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'XX000',message:'internal error'}});
    await expect(runAttendanceHistoryAction('correct',form())).resolves.toEqual({ok:false,error:'근태 수정과 이력을 저장하지 못했어요. 다시 확인해 주세요.'});
  });
  it('문구 없는 실패는 기본 문구로',async()=>{
    mocks.authorize.mockRejectedValue('boom');
    await expect(runAttendanceHistoryAction('correct',form())).resolves.toEqual({ok:false,error:'저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.'});
  });
});

describe('수정 폼이 손대지 않은 시각의 초를 지킨다',()=>{
  const stored='2026-11-17T02:29:42.123456+00:00'; // 한국 시간 11:29:42
  it('폼에 넣는 값은 한국 시간, 분까지',()=>{
    expect(localInput(stored)).toBe('2026-11-17T11:29');
    expect(localInput(null)).toBe('');
  });
  it('보내 온 값이 저장된 값과 분까지 같으면 저장된 값을 그대로 쓴다',()=>{
    expect(correctedInstant('2026-11-17T11:29',stored)).toBe(stored);
    expect(correctedInstant('2026-11-17T11:29','2026-11-17T11:29:59+09:00')).toBe('2026-11-17T11:29:59+09:00');
  });
  it('분이 다르면 보내 온 값(00초)을 쓴다',()=>{
    expect(correctedInstant('2026-11-17T11:00',stored)).toBe('2026-11-17T02:00:00.000Z');
    expect(correctedInstant('2026-11-17T11:30',stored)).toBe('2026-11-17T02:30:00.000Z');
  });
  it('저장된 값이 없으면 보내 온 값을 쓴다',()=>{
    expect(correctedInstant('2026-11-17T18:00',null)).toBe('2026-11-17T09:00:00.000Z');
  });
  it('비교는 한국 시간 기준이다(자정 직후 기록은 UTC 로 전날)',()=>{
    const midnight='2026-11-16T15:00:30+00:00'; // 한국 시간 11/17 00:00:30
    expect(correctedInstant('2026-11-17T00:00',midnight)).toBe(midnight);
    expect(correctedInstant('2026-11-16T15:00',midnight)).toBe('2026-11-16T06:00:00.000Z');
  });
  it('시각이 아닌 값은 null',()=>{
    expect(correctedInstant('abc',stored)).toBeNull();
    expect(correctedInstant('',null)).toBeNull();
  });
});
