// 잇닿 검증 재측정 비교 — 지난 결과 JSON 과 이번 결과 JSON 에서 달라진 칸만 표로 낸다.
//
// 사용: node scripts/review/measure-diff.mjs <지난 JSON> <이번 JSON> [--all]
//       node scripts/review/measure-diff.mjs <JSON> --runs      (worker 전용: 같은 측정 안 1회차 ↔ 2회차)
//
// 표는 둘로 나뉜다.
//   핵심 숫자  — 클릭·탭·입력 칸·화면 수·단계·이탈 신호·첫 화면 문구. 이 표가 '달라졌다/그대로다'의 판정 근거다.
//   참고 값    — 시연 자료와 잰 시각에 따라 바뀌는 값(목록 건수·화면 길이·한도 표시 등). 바뀌어도 제품이 바뀐 것은 아닐 수 있다.
//                예: 근무 찾기 건수는 15시가 지나면 저녁 근무가 빠져 줄어든다(2026-12-04 5건 → 1건).
// 그 밖의 규칙
// - 잴 때마다 바뀌는 값(시각·파일 경로·걸린 시간)은 비교에서 뺀다 → VOLATILE. --all 이면 그것도 보여 준다.
// - 목록은 이름표(step · target@size · text)로 짝을 맞춘다. 중간에 한 줄이 늘어도 뒤가 전부 '달라짐'이 되지 않는다.
// - 글자 목록(steps·screens 등)은 빠진 것(−)과 생긴 것(+)만 적는다.
// - 단계·화면이 통째로 생기거나 없어지면 한 줄로 묶는다("단계 전체(12칸)").
// - 새로 재기 시작한 칸인데 값이 없으면(null) 줄로 적지 않고 마지막 줄에 개수만 센다.
// - worker 결과의 2회차 이후(runs[1]…)는 재현 확인용이라 비교하지 않는다(재현 여부는 summary.signals 에 있다).
// - --runs 에서 달라지는 칸은 '원래 흔들리는 값'이다. 지난번 ↔ 이번 비교에 그 칸이 나오면 변화로 치지 않는다.
// - 과업에 partial 이 붙어 있으면 그 과업의 클릭 수는 '줄어든 것'이 아니라 '끝까지 못 잰 것'이다.
// 마지막 줄: "핵심 N칸 중 달라진 것 M · 참고 값 달라진 것 K · 새 칸 A · 없어진 칸 R · 뺀 값 S"
import {readFileSync} from 'node:fs';

const args = process.argv.slice(2);
const ALL = args.includes('--all');
const RUNS = args.includes('--runs');
const files = args.filter((a) => !a.startsWith('--'));
if ((RUNS && files.length !== 1) || (!RUNS && files.length !== 2)) {
  console.error('사용: node scripts/review/measure-diff.mjs <지난 JSON> <이번 JSON> [--all]\n      node scripts/review/measure-diff.mjs <worker JSON> --runs');
  process.exit(2);
}

const VOLATILE = /^(measuredAt|startedAt|shotsDir|screenshot|screenshots|shot|index|ms|.*Ms)$/;
// 판정에 쓰는 칸. 여기에 안 걸리는 칸은 '참고 값'으로 간다.
const STEP_KEYS = '(step|path|taps|performed|basis|inputs|fileInputs|ctaInView|entry|landed)';
const CORE = [
  /^tasks\.[^.]+\.(clicks|plannedClicks|inputs|screens|steps|screenCount|ok|error|partial)$/, // admin 과업
  /^summary\./, // worker 합계·이탈 신호
  new RegExp(`^(runs\\[[^\\]]+\\]\\.)?flows\\.[^.\\[]+\\[.+\\]\\.${STEP_KEYS}$`), // worker 단계(--runs 에서는 runs[…] 없이 나온다)
  /^(runs\[[^\]]+\]\.)?(errors|pageErrors)$/,
  /^results\[/, // marketing 첫 화면(정적인 화면이라 위치까지 본다)
  /^viewports$/,
];
const isCore = (key) => CORE.some((re) => re.test(key));
let skipped = 0;

function label(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.step === 'string') return o.step;
  if (typeof o.target === 'string' && typeof o.size === 'string') return `${o.target}@${o.size}`;
  if (typeof o.text === 'string') return o.text;
  return null;
}

function flatten(value, prefix, out) {
  if (Array.isArray(value)) {
    if (value.every((x) => x === null || typeof x !== 'object')) { out.set(prefix, value); return; }
    const seen = new Map();
    value.forEach((item, i) => {
      if (!ALL && !RUNS && prefix === 'runs' && i > 0) { skipped++; return; }
      let key = label(item) ?? String(i);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n > 1) key += `#${n}`;
      flatten(item, `${prefix}[${key}]`, out);
    });
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (!ALL && VOLATILE.test(k)) { skipped++; continue; }
      flatten(v, prefix ? `${prefix}.${k}` : k, out);
    }
    return;
  }
  out.set(prefix, value);
}

const show = (v) => {
  if (v === undefined) return '(없음)';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  const one = s.replace(/\s+/g, ' ').replace(/\|/g, '/');
  return one.length > 110 ? `${one.slice(0, 107)}…` : one;
};

function listChange(a, b) {
  const minus = a.filter((x) => !b.includes(x));
  const plus = b.filter((x) => !a.includes(x));
  if (!minus.length && !plus.length) return a.length === b.length ? ['(순서만 바뀜)', '(순서만 바뀜)'] : [`${a.length}개`, `${b.length}개`];
  return [minus.length ? minus.map((x) => `− ${show(x)}`).join(' ; ') : '—', plus.length ? plus.map((x) => `+ ${show(x)}`).join(' ; ') : '—'];
}

// 한쪽에만 있는 칸이 속한 '통째로 생기거나 없어진' 묶음(이름표가 붙은 단계·화면)을 찾는다. 없으면 null.
function wholeGroup(key, other) {
  let at = -1;
  for (;;) {
    at = key.indexOf(']', at + 1);
    if (at === -1) return null;
    const prefix = key.slice(0, at + 1);
    if (key.length === prefix.length) return null;
    let found = false;
    for (const k of other.keys()) { if (k.startsWith(`${prefix}.`) || k === prefix) { found = true; break; } }
    if (!found) return prefix;
  }
}

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
let before; let after; let headA = '지난번'; let headB = '이번';
if (RUNS) {
  const runs = read(files[0]).runs;
  if (!Array.isArray(runs) || runs.length < 2) { console.error('runs 가 2개 이상 있는 결과(worker)만 볼 수 있어요.'); process.exit(2); }
  [before, after] = [runs[0], runs[1]]; headA = '1회차'; headB = '2회차';
} else {
  [before, after] = [read(files[0]), read(files[1])];
}
const A = new Map(); const B = new Map();
flatten(before, '', A); flatten(after, '', B);

const core = []; const ref = [];
let added = 0; let removed = 0; let addedEmpty = 0; let coreChanged = 0; let refChanged = 0;
const groups = new Map(); // 묶음 이름 → {side, count, core}
const push = (key, a, b) => { if (isCore(key)) { core.push([key, a, b]); coreChanged++; } else { ref.push([key, a, b]); refChanged++; } };

for (const key of new Set([...A.keys(), ...B.keys()])) {
  const a = A.get(key); const b = B.get(key);
  if (!B.has(key) || !A.has(key)) {
    const gone = !B.has(key);
    if (gone) removed++; else added++;
    const group = wholeGroup(key, gone ? B : A);
    if (group) {
      const g = groups.get(group) ?? {gone, count: 0, core: false};
      g.count++; g.core ||= isCore(key);
      groups.set(group, g);
      continue;
    }
    if (!gone && (b === null || b === '' || (Array.isArray(b) && !b.length))) { addedEmpty++; continue; }
    (isCore(key) ? core : ref).push(gone ? [key, show(a), '(없어짐)'] : [key, '(없었음)', show(b)]);
    continue;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (JSON.stringify(a) !== JSON.stringify(b)) push(key, ...listChange(a, b));
    continue;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) push(key, show(a), show(b));
}
for (const [group, g] of groups) {
  const row = g.gone ? [`${group} 전체(${g.count}칸)`, '있음', '(없어짐)'] : [`${group} 전체(${g.count}칸)`, '(없었음)', '있음'];
  (g.core ? core : ref).push(row);
}

function table(title, rows) {
  if (!rows.length) return;
  console.log(`\n### ${title}\n| 항목 | ${headA} | ${headB} |\n|---|---|---|`);
  for (const [k, a, b] of rows) console.log(`| ${k} | ${a} | ${b} |`);
}
if (!core.length && !ref.length) console.log('달라진 칸이 없어요.');
table('핵심 숫자', core);
table('참고 값 — 시연 자료·잰 시각에 따라 바뀜', ref);

const allKeys = new Set([...A.keys(), ...B.keys()]);
const coreTotal = [...allKeys].filter(isCore).length;
console.log(`\n핵심 ${coreTotal}칸 중 달라진 것 ${coreChanged} · 참고 값 달라진 것 ${refChanged} · 새 칸 ${added}${addedEmpty ? `(값 없음 ${addedEmpty})` : ''} · 없어진 칸 ${removed} · 뺀 값 ${skipped}`);
