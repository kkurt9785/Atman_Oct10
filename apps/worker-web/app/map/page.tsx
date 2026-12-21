'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { isLocationAllowed } from '@/lib/consents';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import { FacilityFlagBadges } from '@/components/shifts/PublicFlags';
import { supabase } from '@/lib/supabase';
import type { Shift } from '@/app/shifts/page';
import { dateLabel, facilityName, timeLabel, hasStarted } from '@/lib/shift-display';
import { cellKey, slotOf } from '@/lib/roster';

declare global {
  interface Window { kakao?: any }
}

type Point = { shift_id:string; lat:number; lng:number };
type Position = { lat:number; lng:number };
type PointGroup = { lat:number; lng:number; shifts:Shift[] };

function getPosition():Promise<Position|null>{
  return new Promise((resolve)=>{
    if(!navigator.geolocation){ resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      p=>resolve({lat:p.coords.latitude,lng:p.coords.longitude}),
      ()=>resolve(null),
      {enableHighAccuracy:true,timeout:8000,maximumAge:30000},
    );
  });
}

export default function ShiftMapPage(){
  const mapEl=useRef<HTMLDivElement>(null);
  const mapRef=useRef<any>(null);
  const [shifts,setShifts]=useState<Shift[]>([]);
  const [points,setPoints]=useState<Point[]>([]);
  const [position,setPosition]=useState<Position|null>(null);
  const [selected,setSelected]=useState<Shift|null>(null);
  const [selectedGroup,setSelectedGroup]=useState<Shift[]>([]);
  const [applyTarget,setApplyTarget]=useState<Shift|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [locationOk,setLocationOk]=useState(false);
  const [locating,setLocating]=useState(false);
  const active=useRef(false);

  useEffect(()=>{
    active.current=true;
    let cancelled=false;
    void (async()=>{
    const {data:{user}}=await supabase.auth.getUser();
    if(cancelled)return;
    if(!user){window.localStorage.setItem('atman_auth_next','/map');window.location.href='/';return;}
    // 위치는 '내 위치'를 누를 때만 가져온다(위치정보 이용약관) — 처음엔 등록한 활동 지역 기준 공고
    void isLocationAllowed().then(allowed=>{if(!cancelled)setLocationOk(allowed);});
    const {data:rows,error:shiftError}=await supabase.rpc('get_nearby_open_shifts_secure',{
      p_lat:null,p_lng:null,p_pref_labels:null,
    });
    if(shiftError){setError('지도에 표시할 공고를 불러오지 못했어요.');setLoading(false);return;}
    const mapped=(((rows??[]) as Record<string,unknown>[]).map(row=>({
      ...row,
      facilities:{name:row.facility_name as string,address_text:row.address_text as string|null},
      distance_km:typeof row.distance_m==='number'?row.distance_m/1000:null,
    })) as unknown as Shift[]).filter(shift=>!hasStarted(shift));
    // 홈·근무 찾기와 같은 기준 — 이미 지원한 공고와 확정 근무가 있는 시간대는 지도에서도 뺀다(지도에서 지원하면 '이미 지원' 오류가 나던 문제)
    const {data:worker}=await supabase.from('workers').select('id').eq('auth_user_id',user.id).maybeSingle();
    const hidden=new Set<string>();const busy=new Set<string>();
    if(worker){
      type AppRow={shift_id:string;status:string;shifts:{shift_date:string;start_time:string}|{shift_date:string;start_time:string}[]|null};
      const {data:apps}=await supabase.from('shift_applications').select('shift_id,status,shifts(shift_date,start_time)').eq('worker_id',worker.id).in('status',['applied','accepted']);
      for(const app of (apps??[]) as unknown as AppRow[]){
        hidden.add(app.shift_id);
        const s=Array.isArray(app.shifts)?app.shifts[0]:app.shifts;
        if(app.status==='accepted'&&s)busy.add(cellKey(s.shift_date,slotOf(s.start_time)));
      }
    }
    const visible=mapped.filter(shift=>!hidden.has(shift.id)&&!busy.has(cellKey(shift.shift_date,slotOf(shift.start_time))));
    setShifts(visible);
    if(visible.length){
      const {data:coords,error:pointError}=await supabase.rpc('get_shift_map_points_secure',{p_shift_ids:visible.slice(0,100).map(s=>s.id)});
      if(pointError)setError('사업장 위치를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      else setPoints((coords??[]) as Point[]);
    }
    setLoading(false);
    })();
    return ()=>{cancelled=true;active.current=false;};
  },[]);

  useEffect(()=>{
    if(loading||!mapEl.current)return;
    const key=process.env.NEXT_PUBLIC_KAKAO_JS_KEY;
    if(!key){setError('지금은 지도를 쓸 수 없어요. 목록으로 봐 주세요.');return;}
    const draw=()=>{
      window.kakao.maps.load(()=>{
        if(!mapEl.current)return;
        const center=position??points[0]??{lat:37.5665,lng:126.9780};
        const map=new window.kakao.maps.Map(mapEl.current,{center:new window.kakao.maps.LatLng(center.lat,center.lng),level:6});
        mapRef.current=map;
        if(position){
          const content='<div style="width:18px;height:18px;border:4px solid white;border-radius:50%;background:#1B64DA;box-shadow:0 1px 5px #555"></div>';
          new window.kakao.maps.CustomOverlay({map,position:new window.kakao.maps.LatLng(position.lat,position.lng),content,yAnchor:.5,xAnchor:.5});
        }
        const groups=new Map<string,PointGroup>();
        points.forEach(point=>{
          const shift=shifts.find(s=>s.id===point.shift_id);
          if(!shift)return;
          const key=`${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
          const group=groups.get(key)??{lat:point.lat,lng:point.lng,shifts:[]};
          group.shifts.push(shift);
          groups.set(key,group);
        });
        groups.forEach(group=>{
          const marker=new window.kakao.maps.Marker({map,position:new window.kakao.maps.LatLng(group.lat,group.lng)});
          window.kakao.maps.event.addListener(marker,'click',()=>{
            setSelectedGroup(group.shifts);
            setSelected(group.shifts[0]??null);
          });
        });
      });
    };
    if(window.kakao?.maps){draw();return;}
    const existing=document.querySelector<HTMLScriptElement>('script[data-atman-kakao-map]');
    if(existing){existing.addEventListener('load',draw,{once:true});return;}
    const script=document.createElement('script');
    script.dataset.atmanKakaoMap='true';
    script.src=`https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false`;
    script.async=true;script.onload=draw;script.onerror=()=>setError('지도를 불러오지 못했어요.');
    document.head.appendChild(script);
  },[loading,points,position,shifts]);

  async function moveToMe(){
    if(!locationOk||locating)return;
    setLocating(true);
    try{
      const allowed=await isLocationAllowed();
      if(!active.current)return;
      if(!allowed){
        setLocationOk(false);
        setPosition(null);
        setError('위치정보 이용 동의를 확인할 수 없어요. 내 정보에서 동의 상태를 확인해 주세요.');
        return;
      }
      const here=position??await getPosition();
      if(!active.current)return;
      if(!here){setError('위치를 가져올 수 없어요. 휴대폰 설정에서 위치 권한을 허용해 주세요.');return;}
      setError('');
      if(!position)setPosition(here);
      if(mapRef.current)mapRef.current.panTo(new window.kakao.maps.LatLng(here.lat,here.lng));
    }finally{
      if(active.current)setLocating(false);
    }
  }

  return <main className="min-h-screen bg-bg pb-24">
    <header className="px-5 pt-10 pb-4 bg-white flex items-end justify-between"><div><p className="text-[13px] font-bold text-primary">내 주변 의료 사업장</p><h1 className="text-[26px] font-extrabold">공고 지도</h1></div><Link href="/shifts" className="h-10 px-4 rounded-xl border border-line flex items-center text-[13px] font-bold">목록 보기</Link></header>
    <div className="relative">
      <div ref={mapEl} className="h-[calc(100vh-190px)] min-h-[480px] bg-[#eef2f5]"/>
      {loading&&<div className="absolute inset-0 z-20 bg-white/80 flex items-center justify-center text-sub">지도를 준비하고 있어요...</div>}
      {locationOk&&<button disabled={locating} onClick={moveToMe} className="absolute right-4 top-4 z-10 w-11 h-11 rounded-full bg-white shadow-card text-xl" aria-label="현재 위치">◎</button>}
      <div className="absolute left-4 top-4 z-10 rounded-full bg-white/95 shadow px-3 py-2 text-[12px] font-bold">공고 {shifts.length}건</div>
    </div>
    {error&&<p role="alert" className="mx-4 mt-3 rounded-xl bg-red-50 text-red-600 p-3 text-[13px] font-bold">{error}</p>}
    {selected&&<section className="fixed bottom-[72px] inset-x-4 mx-auto max-w-[440px] z-20 bg-white rounded-2xl shadow-xl p-4"><button onClick={()=>{setSelected(null);setSelectedGroup([]);}} className="absolute right-4 top-3 text-sub">✕</button><p className="text-[12px] text-primary font-bold">{dateLabel(selected.shift_date)} · {timeLabel(selected)}</p><h2 className="text-[17px] font-extrabold mt-1 pr-6">{facilityName(selected)}</h2><FacilityFlagBadges facilityId={selected.facility_id}/>{selectedGroup.length>1&&<label className="block mt-3 text-[12px] font-bold text-sub">이 사업장의 공고 {selectedGroup.length}건<select value={selected.id} onChange={event=>setSelected(selectedGroup.find(shift=>shift.id===event.target.value)??selected)} className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-ink">{selectedGroup.map(shift=><option key={shift.id} value={shift.id}>{dateLabel(shift.shift_date)} · {timeLabel(shift)} · {shift.department??'업무 협의'}</option>)}</select></label>}<p className="text-[13px] text-sub mt-2">{selected.department??'업무 협의'} · 약 {selected.distance_km?.toFixed(1)??'-'}km</p><div className="flex items-center justify-between mt-3 pt-3 border-t border-line"><b className="text-[18px]">{selected.estimated_total_pay.toLocaleString('ko-KR')}원</b><button onClick={()=>setApplyTarget(selected)} className="h-11 px-5 rounded-xl bg-primary text-white font-bold">공고 상세</button></div></section>}
    {applyTarget&&<ApplySheet shift={applyTarget} onClose={()=>setApplyTarget(null)} onApplied={()=>{setShifts(v=>v.filter(s=>s.id!==applyTarget.id));setPoints(v=>v.filter(p=>p.shift_id!==applyTarget.id));setApplyTarget(null);setSelected(null);setSelectedGroup([]);}}/>}
  </main>;
}
