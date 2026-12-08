// 잇닿 검증 — 바닥값 비교. 과업마다 '지금 값'을 '사람이 꼭 해야 하는 최소(바닥값)'와 견준다.
//
// 사용: node scripts/review/measure-floor.mjs <결과 폴더>
//   scripts/review/floor-<영역>.json 과 <결과 폴더>/<영역>-measure.json 이 둘 다 있는 영역을 표로 낸다.
//   바닥값 파일 형식과 세는 법은 README 0절.
// 규칙
// - 지금 값(now)은 결과 JSON 의 칸 이름(measure-diff.mjs 가 쓰는 이름 그대로)이거나 그 목록(더한다).
//   숫자를 직접 적은 것은 눌러서 못 잰 '코드 기준' 값이다 — 다시 재도 저절로 바뀌지 않으므로 표에 '코드'라고 붙인다.
// - 바닥값은 must 의 개수(count 가 있으면 그 합)다. 숫자를 따로 받지 않는다 — 이름 없는 바닥은 없다.
//   바닥이 0 이면 must: [] 에 zeroFact(사람이 할 것이 없는 까닭이 되는 사실 번호)를 단다. 0 에도 까닭이 있어야 한다.
// - must 의 fact 와 zeroFact 는 facts 에 있는 번호여야 한다. 기댈 사실이 없는 바닥은 바닥이 아니다.
// - 칸을 못 찾으면 그 과업은 '못 잼'이다(0 으로 치지 않는다).
// - 지금 < 바닥이면 바닥을 잘못 셌거나 덜 잰 것이다 → '바닥 아래'로 표시하고 군더더기 합에 넣지 않는다.
//   다만 지금 흐름에 꼭 있어야 할 것이 빠진 것이면 missing(must 의 what 목록)에 적는다 — 그 수만큼은 경고 없이 '빠진 것'으로 센다.
// - waste(군더더기 갈래)의 합이 지금 − 바닥과 다르면 경고한다. 갈래가 안 붙은 군더더기가 있다는 뜻이다.
// 끝나는 값: 0 = 경고 없음, 1 = 경고 있음, 2 = 볼 영역이 하나도 없음.
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {cellLabel} from './measure-common.mjs';

const AREAS = ['admin', 'worker', 'marketing'];
const MUST_KINDS = ['입력', '결정', '법', '확인'];
const WASTE_KINDS = ['이동', '다시 묻기', '나눠 묻기', '미리 묻기', '이유 못 찾음'];

const outDir = process.argv[2];
if (!outDir || outDir.startsWith('-')) {
  console.error('사용: node scripts/review/measure-floor.mjs <결과 폴더>\n  예: node scripts/review/measure-floor.mjs docs/review/2026-12-07');
  process.exit(2);
}
const floorDir = process.env.FLOOR_DIR || path.dirname(fileURLToPath(import.meta.url));

function cells(value, prefix = '', out = new Map()) {
  if (Array.isArray(value)) {
    if (value.every((x) => x === null || typeof x !== 'object')) { out.set(prefix, value); return out; }
    const seen = new Map();
    value.forEach((item, i) => {
      let key = cellLabel(item) ?? String(i);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n > 1) key += `#${n}`;
      cells(item, `${prefix}[${key}]`, out);
    });
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) cells(v, prefix ? `${prefix}.${k}` : k, out);
    return out;
  }
  out.set(prefix, value);
  return out;
}

const count = (items) => (items ?? []).reduce((sum, x) => sum + (x.count ?? 1), 0);
const cell = (s) => String(s).replace(/\s+/g, ' ').replace(/\|/g, '/');
const warnings = [];
let seen = 0;

for (const area of AREAS) {
  const floorFile = path.join(floorDir, `floor-${area}.json`);
  const resultFile = path.join(outDir, `${area}-measure.json`);
  if (!existsSync(floorFile)) { console.log(`\n### ${area} — 바닥값 없음(${path.basename(floorFile)}). 그 영역 스킬의 전체 모드에서 세운다.`); continue; }
  if (!existsSync(resultFile)) { console.log(`\n### ${area} — 이 폴더에 측정 결과가 없어 못 봄(${path.basename(resultFile)}).`); continue; }
  seen++;
  const floor = JSON.parse(readFileSync(floorFile, 'utf8'));
  const map = cells(JSON.parse(readFileSync(resultFile, 'utf8')));
  const facts = floor.facts ?? [];
  const assumedFacts = facts.filter((f) => f.kind === '가정').length;
  for (const f of facts) if (!f.basis) warnings.push(`${area} 사실 ${f.id}: 근거(basis)가 비어 있어요. 근거를 못 대면 kind 를 '가정'으로 하고 확인할 방법을 적어요.`);
  const factIds = new Set(facts.map((f) => f.id));

  console.log(`\n### ${area} — 바닥값 세운 날 ${floor.decidedOn ?? '(없음)'} · 단위 ${floor.unit ?? '동작'} · 사실 ${facts.length}개 중 가정 ${assumedFacts}`);
  console.log('| 과업 | 지금 | 바닥 | 군더더기 | 얼마나 자주 | 바닥에 든 것 | 군더더기 갈래 |\n|---|---|---|---|---|---|---|');
  let wasteSum = 0; let atFloor = 0; let unmeasured = 0;
  for (const task of floor.tasks ?? []) {
    const name = `${task.id} ${task.name ?? ''}`.trim();
    const must = task.must ?? [];
    const floorN = count(must);
    for (const m of must) if (!MUST_KINDS.includes(m.kind)) warnings.push(`${area} ${task.id}: 바닥에 든 것 '${m.what}'의 갈래 '${m.kind}'는 ${MUST_KINDS.join('·')} 가운데 하나여야 해요.`);
    for (const w of task.waste ?? []) if (!WASTE_KINDS.includes(w.kind)) warnings.push(`${area} ${task.id}: 군더더기 '${w.what}'의 갈래 '${w.kind}'는 ${WASTE_KINDS.join('·')} 가운데 하나여야 해요.`);
    if (!must.length && !task.zeroFact) warnings.push(`${area} ${task.id}: 바닥에 든 것(must)이 비어 있어요. 바닥이 0 이면 zeroFact 에 그 까닭이 되는 사실 번호를 적어요.`);
    for (const m of must) if (!factIds.has(m.fact)) warnings.push(`${area} ${task.id}: 바닥에 든 것 '${m.what}'이 기댄 사실 '${m.fact ?? '(없음)'}'이 facts 에 없어요.`);
    if (task.zeroFact && !factIds.has(task.zeroFact)) warnings.push(`${area} ${task.id}: zeroFact '${task.zeroFact}'가 facts 에 없어요.`);

    let now = 0; const missing = []; let byCode = false;
    for (const src of Array.isArray(task.now) ? task.now : [task.now]) {
      if (typeof src === 'number') { now += src; byCode = true; continue; }
      const v = map.get(src);
      if (typeof v === 'number') now += v; else missing.push(src);
    }
    const mustText = must.map((m) => `${m.what}(${m.kind}${(m.count ?? 1) > 1 ? ` ×${m.count}` : ''})`).join(' · ') || (task.zeroFact ? `없음(사실 ${task.zeroFact})` : '—');
    const wasteText = (task.waste ?? []).map((w) => `${w.what}(${w.kind}${(w.count ?? 1) > 1 ? ` ×${w.count}` : ''})`).join(' · ') || '—';
    const missing_ = task.missing ?? [];
    for (const w of missing_) if (!must.some((m) => m.what === w)) warnings.push(`${area} ${task.id}: missing '${w}'이 must 에 없어요(must 의 what 을 그대로 적어요).`);
    const missingN = must.filter((m) => missing_.includes(m.what)).reduce((sum, m) => sum + (m.count ?? 1), 0);
    const floorText = `${floorN}${task.assumed ? '(가정)' : ''}${missingN ? ` · 빠진 것 ${missingN}` : ''}`;
    if (task.now === undefined || missing.length) {
      unmeasured++;
      if (missing.length) warnings.push(`${area} ${task.id}: 결과에 없는 칸 ${missing.join(', ')}`);
      console.log(`| ${cell(name)} | 못 잼 | ${floorText} | — | ${cell(task.often ?? '—')} | ${cell(mustText)} | ${cell(wasteText)} |`);
      continue;
    }
    const gap = now - floorN; // 군더더기 = 지금 − (바닥 − 빠진 것) = gap + missingN
    const nowText = `${now}${byCode ? '(코드)' : ''}`;
    if (gap + missingN < 0) {
      warnings.push(`${area} ${task.id}: 지금 ${now} < 바닥 ${floorN}. 바닥을 잘못 셌거나 덜 잰 거예요.`);
      console.log(`| ${cell(name)} | ${nowText} | ${floorText} | 바닥 아래(확인) | ${cell(task.often ?? '—')} | ${cell(mustText)} | ${cell(wasteText)} |`);
      continue;
    }
    const waste = gap + missingN;
    if (waste === 0 && missingN === 0) atFloor++;
    wasteSum += waste;
    const wasteN = count(task.waste);
    if (wasteN !== waste) warnings.push(`${area} ${task.id}: 군더더기 ${waste} 가운데 갈래를 붙인 것은 ${wasteN}. 차이 ${waste - wasteN}.`);
    console.log(`| ${cell(name)} | ${nowText} | ${floorText} | ${waste} | ${cell(task.often ?? '—')} | ${cell(mustText)} | ${cell(wasteText)} |`);
  }
  console.log(`\n과업 ${(floor.tasks ?? []).length}개 · 군더더기 합 ${wasteSum} · 바닥에 닿은 과업 ${atFloor} · 못 잼 ${unmeasured}`);
}

console.log(`\n### 경고 ${warnings.length}개`);
for (const w of warnings) console.log(`- ${w}`);
process.exit(seen === 0 ? 2 : warnings.length ? 1 : 0);
