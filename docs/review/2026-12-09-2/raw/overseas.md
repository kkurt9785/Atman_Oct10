> 조사 에이전트(해외) 원자료 — 재확인 전. 결론에 쓴 칸은 ../benchmark.md 의 "다시 열어 확인한 것"만이다(2026-12-09).

# 해외 유사 서비스 조사 — 정산·근태 정정·자격 확인·공고·계좌 (2026-12-09)

> 범위: 해외만. Homebase · Connecteam · ShiftKey · Clipboard · IntelyCare(CareRev 인수) · Instawork · Indeed Flex · Timee. Q1·Q2는 목록 서비스만으로 부족해 **When I Work**를 더했다(Deputy 도움말은 403이라 쓰지 않음).
> 지난 조사(2026-12-04)에서 다룬 근무자 신원·면허 확인 수단, 즐겨찾기·다시 부르기, 무료 단계는 다시 하지 않았다.
> 표시: `[snippet]` = 공식 페이지가 막혀(401·403·JS) 검색 요약으로만 봄. `(2024)`·`(2023)` = 2025년 이전 자료. 표시한 칸은 근거로 쓰지 않는다.
> 확인일은 전부 2026-12-09. 가입·로그인·입력은 하지 않았다.

---

## Q1 정산 — 승인·마감·지급 단계

| 서비스 | 관찰(무엇을 어떻게) | 이유 갈래 + 근거 | 출처 URL · 확인일 |
|---|---|---|---|
| **Connecteam** | 단계가 **셋으로 나뉜다**: ① 근무자 제출(선택, "강력 권장") → ② 관리자 **승인**(승인하면 그 급여 기간의 날짜가 자동 잠김) → ③ 내보내기 → ④ **급여 기간 닫기**(별도 단계, "내보낸 뒤에" 하라고 안내). 닫기·다시 열기는 별도 권한(Payroll Manager)이 있어야 하고, 닫을 때만 **날짜 범위를 보여 주는 확인창**이 뜬다. 승인 버튼은 '급여 기간'을 볼 때만 나오고 임의 날짜 범위에서는 안 나온다[snippet]. 시작점은 대시보드 카드가 아니라 Timesheets 탭의 **승인 진행 막대**(제출·승인 인원 수)와, 관리자에게 가는 "승인하세요" **급여 알림**(설정) | 사람의 한계(실수로 고침): "Approving a timesheet helps prevent accidental edits so the hours you export match what you reviewed and approved." · 단계 분리·권한 분리는 그 회사 사정(여러 관리자가 있는 조직, 외부 급여 프로그램으로 내보내는 구조) | help.connecteam.com/en/articles/5439640-approving-employee-timesheets-for-payroll (2026-11-03) · help.connecteam.com/en/articles/4301600-preparing-for-payroll-from-a-to-z-with-connecteam (2026-11-03) |
| **Homebase** | 근태 승인과 급여 실행이 **따로**다. 근태: 관리자가 "review, approve, and lock" 한 뒤 급여를 돌린다(승인 = 잠금, Approve All로 기간 전체)[snippet: 승인=잠금·Approve All 세부]. 급여(Homebase Payroll): Start Payroll → 시간·휴가 확인 → 기타 수당 → 실수령액 확인 → **Review & Submit 요약 화면 → Submit Payroll**. 초안을 만드는 순간 **모든 근태 카드가 잠긴다**. 제출 뒤 상태는 Pending → Processing(은행 마감 7pm ET 이후 수정 불가)[snippet] | 돈·법: Homebase가 사업주 계좌에서 ACH로 인출하고 세금을 처리하므로 은행 마감·잠금이 필요하다("Automatically Withdraw" 금액을 요약 화면에 표시). 잠금은 사람의 한계(늦게 고친 시간이 급여에 섞임) | joinhomebase.com/timesheets · support.joinhomebase.com/s/article/Run-a-regular-on-cycle-payroll (2025-08-28) · support.joinhomebase.com/hc/en-us/articles/235231007 [snippet, 401] |
| **When I Work** | 승인은 **선택 단계**("Approving timesheets is an optional step")이고 사람별로 한다. 급여 기간 **닫기(Close Period)가 별도 버튼**이고, 닫을 때 빠진 기록이 빨갛게 표시돼 채우거나 승인해야 닫힌다 → 그다음 **Export Period Hours**(엑셀 또는 급여 연동). 상태는 열림(빈 원)/닫힘(체크 원) 두 개. 확인창 언급 없음 | 그 회사 사정(외부 급여 프로그램으로 내보내는 근태 앱). 닫기 = 사람의 한계(닫은 뒤 바뀌는 것 방지: "Closing prevents further changes") | help.wheniwork.com/articles/close-and-export-payroll/ (2026-04-13) · help.wheniwork.com/articles/approve-users-timesheets/ (2023) |
| **Instawork** | 사업장이 따로 '승인'하지 않아도 된다. 매주 **월 9시 초안 근태표 메일** → 월 23:59까지 대시보드에서 고칠 것만 고침 → "If no changes are made, the draft timesheet will be finalized as is" → 화 13시 청구 금액 메일. 상태: 초안 → 확정 → 청구 | 돈: 플랫폼이 사업장에 청구하고 근무자에게 지급하므로 주 단위로 끊어야 한다 · 사람의 한계(미룸): 손대지 않으면 그대로 확정 | help.instawork.com/en/articles/11089767-how-to-review-draft-timesheets (2026-09-11) |
| **Indeed Flex** | Timesheets 탭 → 지난주 날짜 → **"Needs Approval" 필터** → 출퇴근·휴게 고침 → Approve. 기한은 **다음 주 화요일 23:59 CST**, 넘기면 **승인한 것으로 본다**(deemed approved). 승인은 "documented hours are correct" 확인이자 청구 승인 | 돈: 약관상 승인 = 청구 근거("authorizes Flex to bill") · 사람의 한계(미룸): 기한 넘기면 자동 승인 | indeedflex.com/legal/client-terms/ (2025-07-17) · indeedflex.com/faq/how-do-i-manage-timesheets/ (2024) |
| **Timee** | 정정이 있을 때만 사업장이 승인한다. 관리화면에서 근무 일시·휴게·**합계 보수**를 보고 승인/거절. 승인하려면 **'最終確認'(최종 확인) 체크 → '承認する'** 두 동작, 거절은 **사유 입력 필수**. 이 승인이 곧 **보수 확정**(승인 = 정산 확정이 한 동작) · 한 번 승인하면 사업장이 취소 못 함[snippet] | 돈: 확정되면 Timee가 근무자에게 바로 송금(立替)하고 30% 수수료를 매기므로 되돌릴 수 없다 · 사람의 한계(실수) 때문에 최종 확인 체크를 둔다 | timee.co.jp/client/step/step05/ · clients-help.timee.co.jp/hc/ja/articles/16930628121241 [snippet, 403] |
| **ShiftKey** | 근무자가 제출한 인보이스(출퇴근 기록)를 시설이 승인하면 지급된다. **위치 기반 기록은 자동 승인 대상**, 오류가 있거나 서명 방식이면 사람이 검토(보통 24시간 안)[snippet] | 돈(시설 청구·근무자 지급) · 이유 세부 미확인 | help.shiftkey.com/en/articles/4727467 [snippet] · shiftkey.com/facilities/facility-quick-start-guide ("Review and approve a completed shift" 항목만 확인) |
| **Clipboard** | 근무 뒤 시설이 근태표를 승인하고 차팅 완료를 확인하면 지급·청구가 따른다 | 돈(시설 청구) | clipboard.com/healthcare-staffing-app (Reviewed 2026-10-22) |

**Q1 요약**: 플랫폼이 돈을 받고 주는 곳(Instawork·Indeed Flex·Timee·Homebase Payroll)은 **기한·자동 확정·은행 마감** 때문에 상태가 많다. 돈을 안 만지는 근태 앱(Connecteam·When I Work)은 승인과 '기간 닫기'를 나누는데, 이유는 여러 관리자·외부 급여 프로그램이다. "지급 완료" 상태를 따로 두는 곳은 찾지 못했다(Homebase의 Pending/Processing은 [snippet]). 두 번 확인은 **되돌릴 수 없는 순간에만** 있다(Timee 최종 확인 체크, Connecteam 기간 닫기 확인창, Homebase 제출 전 요약 화면).

---

## Q2 근태 정정 — 누락·조기 퇴근·지각

| 서비스 | 관찰(무엇을 어떻게) | 이유 갈래 + 근거 | 출처 URL · 확인일 |
|---|---|---|---|
| **When I Work** | **대시보드 'Attendance Notices' 카드**에 최근 7일 예외가 날짜별로 쌓인다(늦은 출근·이른 퇴근·늦은 퇴근·출근 누락·노쇼·위치 불일치 등). 카드 안에서 바로 **Edit Time**(저장하면 알림이 지워지고 그 기록이 승인됨), 승인, 메시지, **Create time entry**. 근태표에서는 **Show Shifts → 예정 근무 정보로 기록 자동 생성**(예정 시각을 채워 줌). 기록마다 Details 열에서 **수정 이력**(언제·어떻게 생겼나·누가 고쳤나). 사유 입력은 필수 아님(메모는 선택) | 사람의 한계(잊음·늦게 발견): 알림 설정 "Notify users when they miss a clock in/out" | help.wheniwork.com/articles/attendance-notices-computer/ (2025-03-12) · help.wheniwork.com/articles/reviewing-users-time-sheets-computer/ (2026-03-25) · help.wheniwork.com/articles/viewing-the-timesheet-edit-history/ (2026-04-13) |
| **Connecteam** | 두 곳에서 처리: ① **Today 탭**(실시간 명단, 빠른 필터 '늦음·늦은 출근·퇴근 안 함')에서 골라 **Add Shift**(출퇴근 잊은 사람) ② 근태표의 **Issues 열**(빨간 느낌표) → Review → 승인/거절 또는 무시. 시간은 근태표에서 **칸을 눌러 바로 고침**. 관리자가 고친 칸은 주황 점, 만든 칸은 파란 점, 마우스를 올리면 누가·언제. **감사 기록(Audit log) 내보내기**. 사유 필수 여부는 문서에 없음(관리자 메모는 있음). **예정 종료 시각에 자동 퇴근** 처리 설정(또는 N분 뒤) | 사람의 한계(퇴근 찍기를 잊음): 문서 제목이 "Can I Prevent Employees From Forgetting to Clock Out?" | help.connecteam.com/en/articles/6198031-the-time-clock-s-today-tab · …/6653444-how-to-edit-an-employee-s-timesheet · …/9313978 (2025-11-06) · …/8283183 (2026-01-15) · …/4301600 (2026-11-03) |
| **Homebase** | 누락 출퇴근·휴게를 **자동 표시**해 "급여 때가 아니라 바로" 고치게 한다. 근태표 Issues 열에 경고 아이콘(퇴근 누락·노쇼·휴게 누락). 근무자는 자기 기록을 못 고치고 관리자에게 요청. 정정은 "full audit trail"로 남고 Essentials 이상은 **관리자 수정 보고서**. Plus 이상은 **근무 끝에 자동 퇴근** | 사람의 한계(잊음): "flags missed punches before payroll so you can fix them" · 법(미국 노동 기록 준수): "All corrections are tracked for compliance" — 조문 미제시 | joinhomebase.com/free-employee-attendance-software · joinhomebase.com/time-clock · joinhomebase.com/timesheets · support.joinhomebase.com/s/article/Timesheet-Columns (2026-11-10) |
| **Indeed Flex** | 'Missing time' 상태면 고쳐야만 승인된다. 기한까지 승인 안 하면 **근무자가 찍은 출퇴근 시각 그대로** 자동 승인 | 돈·사람의 한계(Q1과 같음) | indeedflex.com/faq/how-do-i-manage-timesheets/ (2024) |
| **Instawork** | 근무자가 근무 끝 12시간 안에 시간 정정 요청(사유·증빙은 권장, 필수 아님). 사업장 대시보드 **맨 위 배너에 "N명이 시간 조정 요청"** → 현재 청구 시간 vs 제안 시간·근무자 사유·차이를 한 화면에 보고 승인/거절. **3일 안에 안 하면 자동 승인**(근무자 쪽으로) | 사람의 한계(미룸) · 돈(승인하면 그 시간으로 청구) | help.instawork.com/en/articles/3838890 (2026-05-07) · help.instawork.com/en/articles/3758225-how-to-review-disputes (2024) |
| **Timee** | 근무자가 정정 요청 → 사업장이 승인(최종 확인 체크)/거절(**사유 필수**). 시작 전·시작 5분 안·종료 15분 전 안의 출퇴근은 **예정 시각으로 자동 맞춤**[snippet] | 돈(보수 확정 = 송금) · 사람의 한계(작은 차이로 매번 정정하지 않게)[snippet] | timee.co.jp/client/step/step05/ · clients-help.timee.co.jp/hc/ja/articles/16712869010969 [snippet] |

**Q2 요약**: 예외는 **대시보드 목록에서 바로 고치는 방식**(When I Work 카드, Instawork 배너, Connecteam Today·Issues)이 흔하다. 예정 시각으로 채우는 장치는 "예정 근무로 기록 만들기"(When I Work)·"예정 종료에 자동 퇴근"(Connecteam·Homebase)·"작은 차이 자동 맞춤"(Timee)로 있다. **관리자 정정 사유를 필수로 받는 곳은 찾지 못했다** — 사유 필수는 **거절**할 때다(Timee 정정 거절, Connecteam 서류 반려). 수정 이력은 Connecteam·When I Work·Homebase 모두 있다.

---

## Q3 시설 쪽 자격 확인

| 서비스 | 관찰(무엇을 어떻게) | 이유 갈래 + 근거 | 출처 URL · 확인일 |
|---|---|---|---|
| **Clipboard** | 시설에는 **확인 단계가 없다**. 플랫폼이 "checks every license and certification before a professional can pick up your shift", 시설은 역할별 최소 자격만 정한다. 근무자가 잡으면 끝("When you book a shift, it's yours, no one needs to approve it") | 돈: 마켓플레이스가 '바로 채움'을 판다 · 사람의 한계(급함) | clipboard.com/healthcare-staffing-app (Reviewed 2026-10-22) |
| **ShiftKey** | 플랫폼이 면허를 먼저 확인해야 입찰 가능. 서류는 플랫폼에 한 번 보관돼 **새 시설마다 다시 내지 않는다**. 시설 전용 서류(예방접종·교육 수료)는 한 번 올리면 **그 시설 근무가 열린다**. 시설은 요청을 받을 때 자격·평점·신뢰 점수를 보고 수락. **Admin Assist**: 즐겨찾기만 / 신뢰 점수 90·80·70 이상 / 누구나 중 골라 **자동 수락** | 돈(빨리 채우기) · 사람의 한계(관리자가 바빠 요청을 쌓아 둠 — 글은 "focus on other duties") | shiftkey.com/resources/blog/how-to-easily-manage-your-credentials-on-shiftkey (2026-01-15) · …/essential-tips-for-professionals-using-shiftkey (2026-07-20) · …/admin-assist-the-convenience-you-want-with-the-control-you-need (2025-08-28) |
| **CareRev**(IntelyCare) | 주 면허는 Primary Source Verification 필수. 징계·제한 이력은 **시설이 검토·승인**하고, 그 승인 기록은 CareRev가 보관 | 법(미국 주 면허 확인 기준 — 정책 문서가 'required'라고만 씀, 조문 미제시) | carerev.com/resources/credentialing-policy (2026-06-18) |
| **Connecteam** | 근무자가 서류를 올리면 문서 화면 오른쪽 위 **'Pending Requests' 창**에 "관리자 승인 대기"로 모인다 → 하나씩 승인/반려. **반려하면 사유 입력 창이 뜬다**(근무자에게 감). 서류별로 "Require review for uploaded documents" 켬. 일괄 승인·카드 위 바로 보기는 문서에 없음 | 사람의 한계(만료·누락 놓침) · 그 회사 사정(플랜: 근무자 업로드는 Advanced 이상) | help.connecteam.com/en/articles/9490810-approve-or-decline-pending-documents (2026-11-03) · connecteam.com/hr-people-management/documents/ |
| **Timee** | 사업자가 공고 틀에서 필요 자격을 정하면 그 자격증 사진을 등록한 워커만 지원 가능. 개호 24~27종은 Timee가 **눈으로** 확인(행정 DB 대조·원본 감정은 안 함). 사업자는 **매칭 뒤 '공고 상세 → 자격 정보'에서 자격증 사진**을 본다. 당일 자격증 회수·확인 기능(2025-02)[전부 snippet] | 법(일본 개호 인력 배치 기준 추정 — 미확인) | clients-help.timee.co.jp/hc/ja/articles/48483926959513 [snippet, 403] · …/43504750018585 [snippet, 403] |
| Instawork·Indeed Flex·IntelyCare | 플랫폼(Ops·면접)이 확인. 사업장 쪽 확인 화면은 공식 자료에서 못 찾음 | — | (지난 조사 2026-12-04 참고) |

**Q3 요약**: 미국 의료 인력 앱은 **확인을 플랫폼이 하고 시설은 기준만 정한다** — 그래서 "확인 + 수락" 같은 시설 화면이 아예 없다(Clipboard). 시설이 직접 보는 곳(Connecteam·Timee)은 **대기 목록 한 곳에 모으고, 반려할 때 사유를 받는다**. "이 시설이 이미 확인한 사람은 다음에 건너뛴다"를 그 말로 쓴 곳은 없고, 가까운 것은 ShiftKey의 '시설 전용 서류는 한 번 올리면 그 시설 근무가 열림'과 '즐겨찾기만 자동 수락'이다.

---

## Q4 공고 다시 올리기

| 서비스 | 관찰(무엇을 어떻게) | 이유 갈래 + 근거 | 출처 URL · 확인일 |
|---|---|---|---|
| **Instawork** | 공고를 올릴 때 **"템플릿으로 저장할까요?"** → 다음에 "rebook the same shifts in just a few clicks". 같은 흐름의 **'직원 고르기' 단계에서 "Request from roster"**(단골 중 골라 알림). 새 공고는 **단골에게 먼저** 알린 뒤 일반 배정. 반복 일정 토글. 초안은 한 번에 하나 | 사람의 한계(같은 내용 반복 입력) · 돈(채움 속도) | help.instawork.com/en/articles/4819315-how-do-i-post-a-shift (2025-12-09) · help.instawork.com/en/articles/6610633-build-a-roster-of-your-favorite-pros (2026-09-11) |
| **ShiftKey** | 근무 화면에서 바로 **Send Shift**(한 명씩 골라 초대, 전에 요청했던 사람 포함) 또는 프로필에서 "Invite Professional". **Broadcast**: 48시간 안 근무를 즐겨찾기 또는 자격 되는 사람에게 한 번에(최대 50명). 새 근무를 만들면서 바로 초대 가능. 복제·템플릿 언급 없음 | 사람의 한계(급함: 48시간 안) | shiftkey.com/resources/blog/fill-last-minute-shifts-quickly (2025-10-07) |
| **Connecteam** | **지난주 복사**(게시 안 된 상태로), 한 사람만 복사, **복제·여러 개 복제**, 반복 근무, 근무·하루·주 **템플릿**. 게시해야 직원에게 알림 | 사람의 한계(반복 입력) | help.connecteam.com/en/articles/6453945-how-do-i-copy-shifts (2026-11-03) · help.connecteam.com/en/articles/3524929-schedule-templates[snippet] |
| **Homebase** | 톱니 → **"Copy week to"**(부서·역할·사람 골라) → 고치고 게시. **주 단위 템플릿** 저장·적용(적용하면 초안, 게시해야 반영) | 사람의 한계(반복 입력) | support.joinhomebase.com/s/article/How-to-Create-Templates-Copy-Schedules (2026-11-04) |
| **Clipboard** | 한 건 또는 **한 달치 묶음**으로 올림. 즐겨찾기 근무자를 다음 근무에 초대, 이미 그 시설에서 일한 사람에게 먼저 보임 | 돈(채움 속도) | clipboard.com/healthcare-staffing-app (Reviewed 2026-10-22) |
| **Timee** | **공고 틀(求人のひな形)**을 만들고 고쳐 쓴다(필요 자격도 틀에 지정)[snippet] | 이유 미확인 | clients-help.timee.co.jp/hc/ja/articles/48483926959513 [snippet] |

**Q4 요약**: "지난 공고 복사/템플릿"과 "올리면서 단골에게 보내기"가 **한 흐름 안에 같이** 있는 곳은 Instawork(템플릿 저장 + 같은 마법사 안 Request from roster)와 ShiftKey(근무 화면의 Send Shift·Broadcast)다. 근태 앱은 복사 → 초안 → 게시(게시가 곧 알림).

---

## Q5 근무자 계좌·면허 입력 시점

| 서비스 | 관찰(무엇을 어떻게) | 이유 갈래 + 근거 | 출처 URL · 확인일 |
|---|---|---|---|
| **Clipboard** | **첫 근무를 잡기 전에** "valid government ID and bank account information"만 내면 된다. 직군에 따라 CNA 면허 등 확인 추가 | 돈: 플랫폼이 근무자에게 직접 지급(InstantPay) | clipboard.com/for-workers |
| **ShiftKey** | 가입(온보딩) 때 **면허 번호 + 면허 주(州)**를 글로 적고, 신분증·CPR·TB는 **사진**으로 올림(흐리면 반려). **결제 수단도 온보딩 때 고름**(Wallet·직불카드·계좌) | 법(주 면허 조회에 번호·주가 필요 — 조문 미제시) · 돈(플랫폼 지급) | shiftkey.com/resources/blog/essential-tips-for-professionals-using-shiftkey (2026-07-20) |
| **Instawork** | 계좌·직불카드는 **설정 화면**에서, "Complete your account setup and add your SSN before adding your bank details". 언제까지 넣으라는 기한은 문서에 없음. 즉시 지급은 **두 번째 근무 7일 뒤부터** | 돈(플랫폼 지급·수수료 5%) · 사람의 한계(모르는 사람 못 믿음 → 즉시 지급은 실적 뒤) | help.instawork.com/en/articles/2243699 (2026-02-18) · help.instawork.com/en/articles/7245785-payment-settings-for-pros-us (2026-03-17) |
| **Indeed Flex** | 채용 **면접 때** I-9 서류와 함께 "documentation required to set up your banking information"을 가져오라. 면접에서 고용 제안 수락 시 인증 | 법: Indeed Flex가 고용주라 I-9 고용 자격 확인이 필요(약관 "contingent upon verification… Form I-9") — 계좌는 같은 자리에서 받음 | indeedflex.com/app-whats-new/what-to-expect-in-an-interview/ |
| **Homebase** | 급여(Payroll 부가 기능)를 쓰면 신규 입사 서류 묶음에 W-4·I-9와 **직접입금 양식**을 넣어 **첫 출근 전에** 휴대폰으로 받는다 | 법(W-4·I-9) · 돈(Homebase Payroll이 지급) | joinhomebase.com/blog/best-hiring-software-restaurants (2026-11-30) · support.joinhomebase.com/hc/en-us/articles/360043902451 [snippet, 401] |
| **Timee** | 일을 마친 뒤 마이페이지 '引き出す → 振込申請'에서 등록 계좌·금액 확인 → **'はい' 확인** → 즉시 송금(무료). 신청 안 하면 다음 달 15일까지 자동 송금 (2024). 계좌를 가입 때 받는지 송금 때 받는지는 공식 문구로 못 찾음 | 돈(Timee가 立替 송금) | timee.co.jp/magazine/nayami/article199/ (2024) |

**Q5 요약**: 계좌를 일찍(가입·첫 근무 전) 받는 곳은 **플랫폼이나 고용주가 직접 돈을 주는 곳**(Clipboard·ShiftKey·Indeed Flex·Homebase Payroll)이다. 면허는 ShiftKey가 **번호(+주) 글 입력과 서류 사진 둘 다** 받는다.

---

## 잇닿 단계에 쓸 만한 것

| 잇닿 영역 | 관찰 | 출처 서비스 | 같은 이유가 잇닿(사업장이 직접 지급, 플랫폼은 돈을 안 만짐)에도 있나 |
|---|---|---|---|
| **정산(Q1)** ① 승인과 '기간 닫기'를 하나로 | 단계 분리(승인 → 내보내기 → 닫기)는 여러 관리자·외부 급여 프로그램 때문 | Connecteam · When I Work | **없음**(그 회사 사정). 잇닿 현장은 사장님 한 명이 승인하고 바로 이체한다 → '시간 확정' 하나로 합쳐도 된다. 잠금 이유(확정 뒤 실수로 고침)는 잇닿에도 있으니 확정하면 잠그고, 풀기는 따로 둔다 |
| **정산(Q1)** ② 상태 수 줄이기 | Pending·Processing·은행 마감은 플랫폼이 돈을 옮기기 때문 | Homebase Payroll · Instawork · Timee | **없음**(돈). 잇닿은 "시간 확정 → 사장님 이체 완료 → (근무자 입금 확인)"이면 충분. 근거: 근로기준법 제43조① 직접 지급(12-04 확인) |
| **정산(Q1)** ③ 두 번 확인은 되돌릴 수 없는 순간에만 | Timee는 승인 = 보수 확정이라 '최종 확인' 체크, Connecteam은 기간 닫기에만 확인창 | Timee · Connecteam · Homebase(제출 전 요약) | **부분적으로 있음**(사람의 한계: 실수). 잇닿의 '이체 완료' 표시는 돈이 움직인 뒤의 기록이라 되돌릴 수 있게 두면 확인창이 필요 없다. 되돌릴 수 없게 만든다면 그때만 확인창 |
| **정산(Q1)** ④ 시작점 = "N건 승인 대기" | 승인 진행 막대(제출·승인 수), 관리자 승인 알림, "Needs Approval" 필터, 매주 초안 메일 | Connecteam · Indeed Flex · Instawork | **있음**(사람의 한계: 미룸). '자동 승인'은 Instawork·Indeed Flex가 **청구** 때문에 두는 것이라 잇닿엔 그 이유가 없다 → 알림·카드까지만, 자동 확정은 **사용자 결정 필요** |
| **근태 정정(Q2)** ① 대시보드 예외 목록에서 바로 고치기 | 대시보드 카드에서 Edit Time → 저장하면 알림 지움 + 승인 | When I Work(Attendance Notices) · Instawork(배너) · Connecteam(Today·Issues) | **있음**(사람의 한계: 잊음). 사장님 첫 화면 '확인할 근태 N건' 카드 → 카드 안에서 시간 고치고 확정 |
| **근태 정정(Q2)** ② 예정 시각 미리 채우기 | 예정 근무로 기록 자동 생성, 예정 종료에 자동 퇴근, 작은 차이 자동 맞춤 | When I Work · Connecteam · Homebase · Timee[snippet] | **있음**(사람의 한계). 퇴근 누락 칸에 공고의 종료 시각을 미리 넣어 두고 '그대로 확정' 한 번 |
| **근태 정정(Q2)** ③ 정정 사유 | 관리자 정정 사유 필수인 곳 없음. 사유 필수는 **거절**할 때만 | Timee(정정 거절) · Connecteam(서류 반려) | 잇닿 사장님 정정에 사유 **필수는 근거 없음**. 다만 근무자 요청을 **거절**할 때는 사유를 받는다(근무자가 이유를 알아야 다시 안 다툼 — 사람의 한계: 못 믿음) |
| **근태 정정(Q2)** ④ 수정 이력 | 누가·언제 고쳤나 표시·내보내기 | Connecteam · When I Work · Homebase | **있음**(법). 근로기준법 제42조(근로계약 서류 3년 보존)·제48조(임금대장) — **이번에 조문 원문은 다시 열지 않음** |
| **자격 확인(Q3)** ① 확인 대기 목록 한 곳 | 서류 대기 목록에서 하나씩 승인/반려, 반려 시 사유 | Connecteam | **있음**. 잇닿은 플랫폼이 자동 조회할 길이 없어(12-04 조사) **사장님이 확인해야** 한다. 이유는 의료법 제27조 무면허 의료행위 금지 쪽 책임(조문 재확인 안 함) |
| **자격 확인(Q3)** ② "이미 확인한 사람은 건너뛰기" | 서류는 한 번 보관해 새 시설마다 다시 안 냄. 시설 전용 서류는 한 번 올리면 그 시설 근무가 열림. 즐겨찾기만 자동 수락 | ShiftKey | **있음**(사람의 한계: 매번 같은 확인은 귀찮음). 같은 사업장이 이미 확인(방법·날짜 기록)했고 만료 전이면 다음 지원 카드에 '확인됨'만 보이고 수락 한 번. 단 **자동 수락은 사용자 결정 필요**(12-04 '피할 것 ②'와 겹침 — 사장님이 직접 고른 단골만이면 선 안) |
| **자격 확인(Q3)** ③ "확인 + 수락" 한 동작 | 이것을 그대로 하는 곳은 못 찾음. Clipboard는 시설 확인 단계를 **없애서** 합쳤다(플랫폼이 확인하니까) | Clipboard | **이유가 다름**. 잇닿은 플랫폼이 확인할 수 없어 없앨 수는 없다. 합치기는 잇닿이 정할 일(근거 서비스 없음) |
| **공고(Q4)** ① 지난 공고 복사/템플릿 | 올릴 때 템플릿 저장 → 몇 번 눌러 다시 올림. 지난주 복사 → 초안 → 게시 | Instawork · Connecteam · Homebase · Timee[snippet] | **있음**(사람의 한계: 반복 입력). '지난 공고로 다시 올리기' |
| **공고(Q4)** ② 같은 화면에서 단골에게 보내기 | 공고 마법사 안 '직원 고르기'에 Request from roster, 근무 화면의 Send Shift·Broadcast to Favorites | Instawork · ShiftKey | **있음**(사람의 한계: 급함). 사장님이 직접 고른 단골만 — 12-04 '가져올 것 ②'와 같은 선 |
| **계좌·면허(Q5)** ① 계좌는 늦게 | 일찍 받는 곳은 플랫폼·고용주가 직접 지급하기 때문 | Clipboard · ShiftKey · Indeed Flex · Homebase Payroll | **없음**(돈·법이 다름). 잇닿은 돈을 안 보내므로 가입 때 받을 이유가 없다 → **첫 근무 확정 뒤 또는 사장님이 이체할 때** 받는 쪽이 맞다 |
| **계좌·면허(Q5)** ② 면허는 번호 + 사진 둘 다 | 번호(+주)는 글로, 서류는 사진 | ShiftKey (국내는 12-04 조사의 모약) | **있음**(법). 보건복지부 '기관조회'에 면허번호가 필요하고(12-04 확인), 사진은 사장님이 눈으로 볼 때 쓴다 |

---

## 못 찾은 것

- **막혀서 못 연 공식 페이지**
  - Homebase 도움말 `hc/en-us/...` 경로 전부 401(근태 승인 = 잠금, Approve All, 급여 Pending/Processing은 [snippet]). `s/article/...` 경로는 열렸다.
  - ShiftKey 도움말(help.shiftkey.com/s/...)은 화면이 스크립트로만 그려져 내용이 안 보임 — 시설의 자격 보기 화면, 시프트 승인 화면, 인보이스 승인 단계 미확인.
  - Clipboard 시설 도움말(support.clipboardhealth.com) 403 — 근태표 서명·정정(클락아웃 수정), 공고 올리기 단계는 [snippet].
  - Timee 사업자·워커 헬프센터 403 — 자격증 확인 위치, 공고 틀, 자동 맞춤 규칙, 계좌 등록 시점은 [snippet] 또는 (2024).
  - IntelyCare 공식 도움말 403 — 5개 질문 모두 IntelyCare 자체 자료 없음(CareRev 정책 문서 하나만).
  - Deputy 도움말 403 — 쓰지 않음.
- **공식 자료에 없음**
  - 관리자 근태 정정에 **사유를 필수로** 받는 서비스(목록 + When I Work 범위).
  - "지급 완료"를 따로 표시하는 상태, 지급 표시 전 두 번 확인(돈을 만지지 않는 근태 앱 기준).
  - 시설 지원자 카드에 **면허 사진·번호가 바로 보이는** 화면(Timee의 '매칭 뒤 공고 상세 → 자격 정보'가 가장 가깝지만 [snippet]).
  - "확인 + 수락" 한 동작, "이 시설이 확인한 사람은 다음엔 건너뜀"을 그 말로 쓴 곳.
  - Indeed Flex의 공고 복사·다시 예약 기능(공식 앱 페이지가 바뀌어 AI 도우미 설명만 있음).
  - Instawork·Clipboard·Timee가 계좌를 **가입 때** 받는지 **첫 지급 때** 받는지(Clipboard는 '첫 근무 잡기 전'까지만 확인).
- **오래된 자료(근거로 안 씀)**: Indeed Flex 근태 FAQ(2024-10), Instawork 분쟁 검토(2024-10), When I Work 승인 문서(2023-04), Timee 송금 기사(2024-10). Indeed Flex는 약관(2025-07-17)으로 같은 내용(화요일 기한·간주 승인)을 다시 확인했다.
- **한국 법 조문**: 근로기준법 제43조는 12-04 확인분을 썼다. 제42조·제48조·의료법 제27조는 이번에 원문을 다시 열지 않았다 — 결론에 쓰기 전에 law.go.kr에서 확인 필요.
