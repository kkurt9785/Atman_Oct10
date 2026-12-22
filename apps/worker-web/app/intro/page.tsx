import type { Metadata } from 'next';
import Link from 'next/link';
import { DemoLaunchPanel } from './DemoLaunchPanel';
import { DemoSharePanel } from './DemoSharePanel';
import { DemoSelectionProvider, SelectedDemoActions } from './DemoSelection';
import { ForGigKind } from './ForGigKind';
import { introMeta, parseDemoSelection } from './demo-selection-params';
import { BusinessInfo } from '@/components/legal/BusinessInfo';

type IntroSearchParams = Promise<{ role?: string | string[]; kind?: string | string[] }>;

// QR 카드·카톡 링크의 목적지. 로그인 없이 열린다. ?role=&kind= 를 서버에서 읽어 첫 HTML 부터 선택·CTA 를 맞추므로 요청마다 렌더한다.
// 탭 제목·카톡 미리보기도 링크의 역할·유형에 맞춘다(미리보기 이미지는 scripts/make-og-intro.mjs 로 만든다).
export async function generateMetadata({ searchParams }: { searchParams: IntroSearchParams }): Promise<Metadata> {
  const params = await searchParams;
  const meta = introMeta(parseDemoSelection(params.role, params.kind));
  const title = `잇닿 — ${meta.title}`;
  return {
    title,
    description: meta.description,
    alternates: { canonical: 'https://itdot.co.kr/intro' },
    openGraph: {
      title,
      description: meta.description,
      url: 'https://itdot.co.kr/intro',
      type: 'website',
      images: [{ url: `https://itdot.co.kr/og/${meta.image}`, width: 1200, height: 630, alt: meta.title }],
    },
    robots: { index: true, follow: true },
  };
}

// 단기·행사 영상은 근무자 화면 영상이라 사장님·근무자 둘 다 같은 것을 본다
const GIG_VIDEO = (
  <>
    {/* 단기 사장님 영상은 아직 없다 — 근무자 화면 영상(/gig/demo 와 같은 파일)이라고 그대로 밝힌다 */}
    <p className="text-[13px] font-bold text-primary">단기·행사 · 근무자 화면 참고 영상</p>
    <h2 id="admin-demo-title" className="mt-1 text-[20px] font-extrabold text-ink">
      초대부터 지급 확인까지,
      <br />
      근무자 화면으로 보세요
    </h2>
    <p className="mt-2 text-[13px] leading-5 text-sub">
      사장님이 보낸 초대 링크를 근무자가 열어 수락하고, 출근하기와 사장님과의 대화, 지급 확인까지 이어지는 근무자 쪽 화면이에요.
    </p>
    <div className="mt-5 overflow-hidden rounded-card border border-line bg-black shadow-card">
      <video
        className="block aspect-[9/16] w-full bg-black"
        controls
        playsInline
        preload="metadata"
        poster="/demo/itdot-gig-demo-poster.jpg"
        aria-label="잇닿 단기·행사 근무자 화면 시연 영상"
      >
        <source src="/demo/itdot-gig-demo.mp4" type="video/mp4" />
        이 브라우저에서는 영상을 재생할 수 없어요.
      </video>
    </div>
    <p className="mt-3 text-center text-[13px] text-tertiary">약 1분 · 소리와 함께 보시면 흐름을 더 쉽게 이해할 수 있어요.</p>
  </>
);

const POINTS = [
  {
    icon: '📋',
    title: '공고부터 지원 수락까지 빠르게',
    body: '날짜와 시간만 정하면 공고가 열리고, 지원자를 보고 수락 한 번이면 근무가 확정돼요. 지원자에게 일일이 연락할 필요가 없어요.',
  },
  {
    icon: '🔁',
    title: '결원은 전화 대신 대타 승인 1번',
    body: '확정 근무자가 못 오게 되면 함께 일해 본 근무자가 대신 맡겠다고 하고, 사업장은 승인 한 번이면 근무자가 바뀌어요.',
  },
  {
    icon: '📍',
    title: '출퇴근과 월 근태를 함께',
    body: '직원이 출근하기를 누르면 위치·동적 QR로 자동 기록돼요. 장부·엑셀 없이 지각·조퇴·휴가까지 한 달 단위로 확인해요.',
  },
  {
    icon: '₩',
    title: '지급 확인까지 하나의 기록으로',
    body: '확정 근태로 예상 금액이 계산돼 있어 계산기를 두드릴 필요가 없어요. 사업장이 직접 지급하고 상태만 기록하면 근무자도 바로 확인해요.',
  },
];

// 근무자용 — 근무자 앱에서 지금 되는 것만. 근무 찾기는 공개 공고가 쌓이기 전이라 내세우지 않는다(2026-12-07 첫 화면 결정과 같음).
const WORKER_POINTS = [
  {
    icon: '📍',
    title: '출근하기·퇴근하기 한 번으로 기록',
    body: '현장에서 출근하기를 길게 누르면 위치로 기록돼요. 위치가 불안정한 실내에서는 사업장 화면의 QR로 보완해요.',
  },
  {
    icon: '₩',
    title: '일한 시간과 받을 금액을 바로 확인',
    body: '근태가 쌓이면 일한 시간과 예상 금액이 계산돼 있어요. 사업장이 지급하고 기록하면 지급 완료로 바로 보여요.',
  },
  {
    icon: '🗓️',
    title: '내 근무표와 휴가 신청도 앱에서',
    body: '병원·의원·약국 직원이라면 근무지에서 받은 초대 링크로 연결해 근무표·남은 연차·휴가 신청을 바로 써요.',
  },
  {
    icon: '💬',
    title: '사업장과 대화, 번호 교환 없이',
    body: '근무지 대화방에서 공지와 대화를 주고받아요. 전화번호는 서로 공개되지 않아요.',
  },
];

const WORKER_GIG_POINTS = [
  {
    icon: '🔗',
    title: '초대 링크로 조건 먼저 보고 수락',
    body: '사장님이 보낸 초대 링크를 열면 앱 설치 없이 근무 날짜·시간·시급을 먼저 보고, 카카오로 가입해 수락해요.',
  },
  WORKER_POINTS[0],
  WORKER_POINTS[1],
  WORKER_POINTS[3],
];

// 단기·행사(긱 모드) 사장님용 — 지금 실제로 되는 것만. 공고·구인, 송금, 신고 자료(CSV)는 긱 모드에 없으니 쓰지 않는다.
const GIG_POINTS = [
  {
    icon: '🗓️',
    title: '근무 만들기는 기간·요일·시급만',
    body: '하루 행사든 7일 팝업이든 기간과 요일, 출퇴근 시간, 시급을 정하면 1인·전체 예상 인건비가 바로 보여요(주휴수당 별도).',
  },
  {
    icon: '🔗',
    title: '근무자는 초대 링크·QR로 연결',
    body: '카톡으로 초대 링크를 보내거나 QR을 보여 주면, 근무자는 앱 설치 없이 근무 조건을 먼저 보고 카카오로 가입해 수락해요. 전화번호는 서로 공개되지 않아요.',
  },
  {
    icon: '📍',
    title: '출근하기 한 번으로 출퇴근 기록',
    body: '근무자가 현장에서 출근하기를 길게 누르면 위치로 기록되고, 실내처럼 위치가 불안정하면 사장님 화면의 QR로 보완해요. 지각·미출근은 근태 화면에서 바로 확인해요.',
  },
  {
    icon: '₩',
    title: '지급 기록과 공지·대화까지 한곳에서',
    body: '정산 기간을 고르면 근무시간과 시급으로 금액이 계산돼 있고, 지급 완료·지급 예정을 기록하면 근무자도 앱에서 바로 확인해요. 공지와 근무자별 대화도 같은 앱에서 해요. 임금은 사장님이 직접 지급해요.',
  },
];

export default async function IntroPage({ searchParams }: { searchParams: IntroSearchParams }) {
  const params = await searchParams;
  const initial = parseDemoSelection(params.role, params.kind);
  return (
    <DemoSelectionProvider key={`${initial.role}-${initial.kind}`} initialRole={initial.role} initialKind={initial.kind}><main className="min-h-screen bg-white">
      <header className="px-6 pt-8 pb-8 bg-gradient-to-b from-primary-light to-white">
        <p className="text-[13px] font-bold text-primary">잇닿 · 병원·약국부터 단기·행사 근무까지</p>
        {/* 제목은 사장님이 이미 하는 일이 줄어드는 것을 말한다(2026-12-07 사용자 결정). 무료 조건이 유형마다 달라 단기·행사는 따로 쓴다. */}
        <ForGigKind
          gig={<>
            <h1 className="mt-2 text-[28px] font-extrabold leading-[1.3] text-ink">단기·행사 근무 출퇴근·지급,<br />단톡·엑셀 없이</h1>
            <p className="mt-3 text-[14px] leading-6 text-sub">초대 링크를 보내면 근무자가 수락하고 출근하기로 기록돼요.<br />근무자 10명까지 기간 제한 없이 무료예요.</p>
          </>}
          other={<>
            <h1 className="mt-2 text-[28px] font-extrabold leading-[1.3] text-ink">월말 근태·급여 정리,<br />엑셀 없이</h1>
            <p className="mt-3 text-[14px] leading-6 text-sub">직원이 출근하기·퇴근하기만 누르면 월 근태와 지급 금액이 계산돼 있어요.<br />30일 무료, 채용 수수료는 0원이에요.</p>
          </>}
          worker={<>
            <h1 className="mt-2 text-[28px] font-extrabold leading-[1.3] text-ink">일한 시간,<br />받을 금액까지<br />내 폰에서 바로</h1>
            <p className="mt-3 text-[14px] leading-6 text-sub">출근하기·퇴근하기만 누르면 시간과 금액이 계산돼요.<br />근무자는 무료예요.</p>
          </>}
          workerGig={<>
            <h1 className="mt-2 text-[28px] font-extrabold leading-[1.3] text-ink">일한 시간,<br />받을 금액까지<br />내 폰에서 바로</h1>
            <p className="mt-3 text-[14px] leading-6 text-sub">사장님이 보낸 초대 링크로 앱 설치 없이 시작해요.<br />근무자는 무료예요.</p>
          </>}
        />
        {/* 첫 화면에서 누를 것은 시연 열기·유형 바꾸기 둘(2026-12-09). 영상은 바로 아래 구역이라 내려가는 링크를 두지 않는다 */}
        <DemoLaunchPanel />
      </header>
      <section id="admin-demo" className="border-y border-line bg-bg px-6 py-10 scroll-mt-4" aria-labelledby="admin-demo-title">
        <ForGigKind
          gig={GIG_VIDEO}
          other={<>
            <p className="text-[13px] font-bold text-primary">의료 사업장 관리자 · 참고 영상</p>
            <h2 id="admin-demo-title" className="mt-1 text-[20px] font-extrabold text-ink">
              공고부터 지급 확인까지,
              <br />
              실제 화면으로 보세요
            </h2>
            <p className="mt-2 text-[13px] leading-5 text-sub">
              빈 근무 공고를 만들고 근무자를 수락한 뒤, 출퇴근 기록과 지급 확인까지 이어지는 관리자 흐름이에요.
            </p>
            <div className="mt-5 overflow-hidden rounded-card border border-line bg-black shadow-card">
              <video
                className="block aspect-[9/16] w-full bg-black"
                controls
                playsInline
                preload="metadata"
                poster="/demo/itdot-admin-demo-poster.jpg"
                aria-label="잇닿 관리자 서비스 시연 영상"
              >
                <source src="/demo/itdot-admin-demo.mp4" type="video/mp4" />
                이 브라우저에서는 영상을 재생할 수 없어요.
              </video>
            </div>
            <p className="mt-3 text-center text-[13px] text-tertiary">약 1분 37초 · 소리와 함께 보시면 흐름을 더 쉽게 이해할 수 있어요.</p>
          </>}
          worker={<>
            <p className="text-[13px] font-bold text-primary">병원·약국 근무자 · 참고 영상</p>
            <h2 id="admin-demo-title" className="mt-1 text-[20px] font-extrabold text-ink">
              출근부터 받을 금액까지,
              <br />
              근무자 화면으로 보세요
            </h2>
            <p className="mt-2 text-[13px] leading-5 text-sub">
              출근하기·퇴근하기로 근태가 기록되고, 일한 시간과 받을 금액을 확인하는 근무자 쪽 화면이에요.
            </p>
            <div className="mt-5 overflow-hidden rounded-card border border-line bg-black shadow-card">
              <video
                className="block aspect-[9/16] w-full bg-black"
                controls
                playsInline
                preload="metadata"
                poster="/demo/itdot-worker-demo-poster.jpg"
                aria-label="잇닿 근무자 화면 시연 영상"
              >
                <source src="/demo/itdot-worker-demo.mp4" type="video/mp4" />
                이 브라우저에서는 영상을 재생할 수 없어요.
              </video>
            </div>
            <p className="mt-3 text-center text-[13px] text-tertiary">약 1분 25초 · 소리와 함께 보시면 흐름을 더 쉽게 이해할 수 있어요.</p>
          </>}
          workerGig={GIG_VIDEO}
        />
        <div className="mt-5 rounded-card bg-white p-5 shadow-card">
          <p className="text-[13px] font-extrabold text-primary">시연이 마음에 드셨나요?</p>
          <h3 className="mt-1 text-[18px] font-extrabold text-ink">선택한 화면으로 이어서 확인하세요</h3>
          <SelectedDemoActions />
          <DemoSharePanel />
        </div>
      </section>

      <section className="px-6 py-10">
        <ForGigKind
          gig={<>
            <p className="text-[13px] font-bold text-primary">단기·행사 현장 운영 흐름</p>
            <h2 className="mt-1 text-[20px] font-extrabold text-ink">근무 만들기부터 지급 기록까지 버튼 몇 번으로</h2>
            <div className="mt-5 space-y-3">
              {GIG_POINTS.map((p) => (
                <div key={p.title} className="flex gap-3 rounded-card bg-bg p-4">
                  <span className="text-[20px] leading-none">{p.icon}</span>
                  <div>
                    <p className="text-[15px] font-bold text-ink">{p.title}</p>
                    <p className="mt-1 text-[13px] leading-5 text-sub">{p.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </>}
          other={<>
            <p className="text-[13px] font-bold text-primary">하나의 운영 흐름</p>
            <h2 className="mt-1 text-[20px] font-extrabold text-ink">사람을 구한 뒤의 일까지 버튼 몇 번으로</h2>
            <div className="mt-5 space-y-3">
              {POINTS.map((p) => (
                <div key={p.title} className="flex gap-3 rounded-card bg-bg p-4">
                  <span className="text-[20px] leading-none">{p.icon}</span>
                  <div>
                    <p className="text-[15px] font-bold text-ink">{p.title}</p>
                    <p className="mt-1 text-[13px] leading-5 text-sub">{p.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </>}
          worker={<WorkerPoints points={WORKER_POINTS} />}
          workerGig={<WorkerPoints points={WORKER_GIG_POINTS} />}
        />
      </section>

      <section className="px-6 pb-10">
        <h2 className="text-[20px] font-extrabold text-ink">지금은 함께 만드는 단계예요</h2>
        <div className="mt-4 rounded-card border border-line p-5">
          <ul className="space-y-2.5 text-[13px] leading-5 text-sub">
            <ForGigKind
              gig={<li>· 단기·행사 근태는 <b className="text-ink">무료 베타</b>로 현장별 근무자 <b className="text-ink">10명</b>까지 기간 제한 없이 무료예요. 더 많은 인원이 필요하면 <a href="tel:01090455699" className="font-bold text-primary underline">010-9045-5699</a>로 문의해 주세요.</li>}
              other={<li>· 의료 사업장 관리자 가입 시 <b className="text-ink">30일 무료 체험</b>을 제공하며, 자동으로 유료 전환되지 않아요. 단기근무 요금·제공 범위는 해당 앱의 이용 안내를 확인해 주세요.</li>}
              worker={<li>· 근무자는 가입부터 출퇴근·지급 확인까지 <b className="text-ink">무료</b>예요</li>}
            />
            {/* 단기 무료 베타는 기간이 없다(2026-12-04 결정) — 병원 쪽 '시범 사업장 3개월'과 섞이지 않게 단기에선 기록 보관만 알린다 */}
            <ForGigKind
              gig={<li>· 근무지와 출퇴근 기록은 <b className="text-ink">그대로 보관</b>돼요</li>}
              other={<li>· 도입을 함께하는 <b className="text-ink">시범 사업장</b>은 초기 세팅과 3개월 이용을 지원해요</li>}
              worker={<li>· 출퇴근·근태 기록은 <b className="text-ink">그대로 보관</b>돼요</li>}
            />
            <li>· 채용이 성사돼도 <b className="text-ink">채용 수수료는 0원</b>이에요</li>
            <li>· 임금은 사업장이 근무자에게 직접 지급해요 (잇닿은 임금을 보관하지 않아요)</li>
          </ul>
        </div>
      </section>

      <section className="px-6 pb-12">
        <div className="rounded-card bg-ink px-5 py-7 text-center">
          <p className="text-[15px] font-bold text-white">내 사업장 흐름으로 직접 설명해드릴게요</p>
          <p className="mt-2 text-[13px] leading-5 text-white/70">
            병원·약국·요양병원·단기·행사 등 운영 형태를 알려주시면, 초기 세팅과 시연을 도와드려요.
          </p>
          <SelectedDemoActions dark />
          <a
            href="tel:01090455699"
            className="mt-2 flex h-12 items-center justify-center rounded-btn bg-white/10 text-[15px] font-bold text-white"
          >
            도입 상담 · 010-9045-5699
          </a>
        </div>
      </section>

      <section className="border-t border-line px-6 py-8">
        <p className="text-[15px] font-bold text-ink">일자리를 찾으시나요?</p>
        <p className="mt-1 text-[13px] leading-5 text-sub">
          간호사·간호조무사·약사·약국 사무직 공고를 확인하고 앱에서 바로 지원하세요.
        </p>
        <div className="mt-4 flex gap-2">
          <Link
            href="/jobs"
            className="flex h-11 flex-1 items-center justify-center rounded-btn border border-primary/30 text-[14px] font-bold text-primary"
          >
            공고 보기
          </Link>
          <Link
            href="/worker-intro"
            className="flex h-11 flex-1 items-center justify-center rounded-btn bg-primary text-[14px] font-bold text-white"
          >
            근무자 안내 보기
          </Link>
        </div>
      </section>

      <footer className="px-6 pb-12 pt-2">
        <BusinessInfo className="text-[12px] leading-5 text-sub [word-break:keep-all]" />
        <p className="mt-2 text-[12px] leading-5 text-tertiary">
          잇닿은 직업정보제공사업 형태로 구인·구직 정보를 제공해요. 특정 구인자와 구직자를
          직접 연결하거나 특정 상대를 권하지 않으며, 채용 성사에 따른 수수료를 받지 않아요.
        </p>
      </footer>
    </main></DemoSelectionProvider>
  );
}

function WorkerPoints({ points }: { points: { icon: string; title: string; body: string }[] }) {
  return <>
    <p className="text-[13px] font-bold text-primary">근무자 앱</p>
    <h2 className="mt-1 text-[20px] font-extrabold text-ink">출근부터 받을 금액까지 내 폰 하나로</h2>
    <div className="mt-5 space-y-3">
      {points.map((p) => (
        <div key={p.title} className="flex gap-3 rounded-card bg-bg p-4">
          <span className="text-[20px] leading-none">{p.icon}</span>
          <div>
            <p className="text-[15px] font-bold text-ink">{p.title}</p>
            <p className="mt-1 text-[13px] leading-5 text-sub">{p.body}</p>
          </div>
        </div>
      ))}
    </div>
  </>;
}
