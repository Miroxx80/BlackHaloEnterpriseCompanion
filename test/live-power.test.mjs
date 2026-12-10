// Tests für "Live lesen" ab 0.3.11 (Mining 0.4.0): Sparmodus-Fix (slowPc über den Median), Leistung "Power" (gelbe
// Vorschau, Burst im 1-s-Takt, Korrekturen K/Y/P, Konto total), Einstellung und Zeitleisten-Log. Die Tests für den
// Modus "Sparsam" (Verhalten bis 0.3.10) stehen unverändert in test/live-scan.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { startApp } from '../dist/core/app.js';
import { ScanScheduler } from '../dist/modules/mining/livePacing.js';
import { LiveScanVoter, PAIR_HOLD_MS } from '../dist/modules/mining/liveScan.js';

// ---------- Sparmodus-Fix (beide Modi) ----------
/** Warme Lesungen (CPU ms) aus einem echten App-Lauf (Testrechner, BlackHaloOCR, ohne Radar, Stein alle ~30 s). */
const WARM_REAL = [732, 984, 762, 691, 987, 1034, 876, 726, 981, 1021, 866, 626, 726, 1020, 1063, 1063, 1095, 828, 818, 655, 766, 897, 912, 732, 736, 639, 675, 726, 674, 632, 582, 643, 616];

/** slowPc nach jeder warmen Lesung der Folge (Kosten × f, Prüfung tick ms): Anzahl Lesungen im alten Takt. */
function slowRun(seq, f = 1, tick = 7) {
  const s = new ScanScheduler();
  let t = 0;
  let on = 0;
  s.read((t += 1000), 1000, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 1000 }); // kalt
  for (const c of seq) {
    s.tick(t, tick);
    s.read((t += 1500), c * f, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: c * f });
    if (s.slowPc) on++;
  }
  return { on, last: s.slowPc };
}

test('S12 Sparmodus-Fix: normale warme Lesungen (Median ~0,8 s) nie im alten Takt, langsamer PC weiter', () => {
  // Bis 0.3.10 entschied die teuerste der letzten 10 Lesungen mit Faktor 0,8: dieselbe Folge lief 16/32 Lesungen im
  // alten Takt. Jetzt Median mit 0,85 (Schwelle bei Prüfungen à 7 ms: 1156 ms Median).
  assert.equal(slowRun(WARM_REAL).on, 0, 'echte Folge ×1');
  assert.equal(slowRun(WARM_REAL, 1.15).on, 0, 'echte Folge ×1,15');
  // ×1,5 (langsamer PC, Median der Folge ~1,2 s): die teuren Abschnitte im alten Takt (gemessen 22/33)
  const slow = slowRun(WARM_REAL, 1.5).on;
  assert.ok(slow >= 15 && slow < WARM_REAL.length, `×1,5: ${slow}/${WARM_REAL.length}`);
  assert.equal(slowRun(WARM_REAL, 2).on, WARM_REAL.length, '×2 immer');
  assert.equal(slowRun(Array(12).fill(1400)).on, 12, 'konstant 1400 ms: alter Takt (wie bisher)');
  assert.equal(slowRun(Array(12).fill(1200)).last, true, 'Grenzfall 1200 ms: alter Takt (wie bisher)');
  // Ein Ausreißer unter normalen Lesungen schaltet nicht mehr um (bis 0.3.10: zehn Lesungen lang alter Takt)
  assert.equal(slowRun([800, 820, 790, 1500, 810, 805, 830, 800]).on, 0, 'Ausreißer');
});

// ---------- Power: Anzeige-Schicht der Abstimmung (liveScan.ts Regel 7) ----------
const part = (pct, ore, quality) => ({ pct, ore, quality });
const draft = (o = {}) => ({
  mass: '8095', resistance: '22', resColor: 'white', instability: '17.84', instColor: 'white', scu: '31.48', gadget: '',
  parts: [part('9.97', 'Ore_Tin', '537'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')],
  ...o,
});
const read = (o, marks = [], panelFound = true) => ({ panelFound, draft: draft(o), marks: Object.fromEntries(marks.map((k) => [k, 'check'])) });
const empty = () => ({ mass: '', resistance: '', resColor: 'white', instability: '', instColor: 'white', scu: '', gadget: '', parts: [part('', '', '')], marks: {} });
/** Ein deutlich anderer Stein als read({}) (Masse, SCU, Zeilen). */
const B = { mass: '6376', scu: '18.39', parts: [part('5.99', 'Ore_Iron', '521'), part('94.01', 'inert', '')] };
const NUMBERS_A = ['mass', 'scu', 'parts.0.pct', 'parts.1.pct', 'parts.2.pct', 'parts.0.quality', 'parts.1.quality'];
const fieldsOf = (d) => ['mass', 'resistance', 'resColor', 'instability', 'instColor', 'scu', 'gadget', ...d.parts.flatMap((_, i) => ['pct', 'ore', 'quality'].map((f) => `parts.${i}.${f}`))];

/**
 * Eine Lesung wie index.ts (Power): Schritt new/update/preview in die Felder. reported: Detektor meldete eine Änderung
 * (index.ts vergisst dann das Paar).
 */
function step(v, scan, r, at, reported = false) {
  if (reported) v.forgetPair();
  const s = v.next(structuredClone(r), scan, reported, at, reported);
  if (s.kind === 'new' || s.kind === 'update' || s.kind === 'preview') scan = structuredClone(s.scan);
  return { s, scan };
}
/** Neuer Power-Voter mit übernommenem Stein A (read({}), Paar über PAIR_HOLD_MS). */
function powerWithA() {
  const v = new LiveScanVoter();
  v.setMode('power');
  let scan = empty();
  let s;
  for (const at of [0, 1000, 2000, PAIR_HOLD_MS]) ({ s, scan } = step(v, scan, read({}), at, at === 0));
  assert.equal(s.kind, 'new');
  assert.deepEqual(scan.marks, {});
  return { v, scan };
}
/** Nutzer tippt im Feld k den Wert val (wie POST /scan). */
function type(v, scan, k, val) {
  const m = /^parts\.(\d+)\.(\w+)$/.exec(k);
  v.userOps([m ? { op: 'part', index: Number(m[1]), field: m[2], value: val } : { op: 'set', field: k, value: val }]);
  const out = structuredClone(scan);
  if (m) out.parts[Number(m[1])][m[2]] = val;
  else out[k] = val;
  delete out.marks[k];
  return out;
}

test('V1 Vorschau neu: gemeldete Lesung eines anderen Steins zeigt sofort alle Werte gelb, der Stein bleibt A', () => {
  const { v, scan } = powerWithA();
  const { s, scan: shown } = step(v, scan, read(B), 4000, true);
  assert.equal(s.kind, 'preview');
  assert.equal(s.fresh, true);
  assert.equal(shown.mass, '6376');
  assert.equal(shown.parts.length, 2);
  assert.equal(shown.parts[0].ore, 'Ore_Iron');
  for (const k of fieldsOf(shown)) if (k !== 'gadget') assert.equal(shown.marks[k], 'check', `${k} gelb`);
  assert.equal(v.rock.draft.mass, '8095', 'rock bleibt A (die Vorschau übernimmt nicht)');
  assert.equal(v.power.shown, true);
  assert.equal(v.power.fresh, true);
});

test('V2 Grün nur über die Abstimmung: vor PAIR_HOLD_MS kein grünes Feld, danach wie Sparsam', () => {
  const { v, scan: a } = powerWithA();
  let { scan } = step(v, a, read(B), 4000, true);
  const steps = [];
  for (const at of [5000, 6000, 4000 + PAIR_HOLD_MS - 1, 4000 + PAIR_HOLD_MS]) {
    let s;
    ({ s, scan } = step(v, scan, read(B), at));
    steps.push(s);
    if (at < 4000 + PAIR_HOLD_MS) assert.ok(fieldsOf(scan).every((k) => k === 'gadget' || scan.marks[k]), `${at}: noch nichts grün`);
  }
  assert.equal(steps.at(-1).kind, 'new');
  // Sparsam mit derselben Folge (ohne Vorschau): dieselben Felder und Markierungen
  const w = new LiveScanVoter();
  let ws = empty();
  for (const [r, at] of [[read({}), 0], [read({}), PAIR_HOLD_MS], [read(B), 4000], [read(B), 5000], [read(B), 6000], [read(B), 4000 + PAIR_HOLD_MS - 1], [read(B), 4000 + PAIR_HOLD_MS]]) {
    const s = w.next(structuredClone(r), ws, false, at);
    if (s.kind === 'new' || s.kind === 'update') ws = structuredClone(s.scan);
  }
  assert.deepEqual(scan, ws);
});

test('V3 Y + Rücknahme: getippte Masse wird bei einer unsicheren Meldung vorläufig gelb, nach dem Paar wieder grün', () => {
  const { v, scan: a } = powerWithA();
  let scan = type(v, a, 'mass', '8095');
  let s;
  // Gemeldete Lesung von A, alle Zahlen gelb (kein sicherer Anker): nicht sameRockStrict -> Vorschau
  ({ s, scan } = step(v, scan, read({}, NUMBERS_A), 4000, true));
  assert.equal(s.kind, 'preview');
  assert.equal(scan.mass, '8095', 'Wert unverändert');
  assert.equal(scan.marks.mass, 'check', 'vorläufig gelb');
  for (const at of [5000, 6000, 7000]) {
    ({ s, scan } = step(v, scan, read({}), at));
    assert.equal(scan.mass, '8095', `${at}: Wert nie geändert`);
  }
  assert.equal(scan.marks.mass, undefined, 'Paar desselben Steins: wieder grün');
  assert.ok(v.touched.fields.has('mass'), 'bleibt Eingabe');
});

test('V4 K wie heute: Eingabe von vor der Vorschau ersetzt (Regel 2), Eingabe während der Vorschau bleibt (Regel 5)', () => {
  const { v, scan: a } = powerWithA();
  let scan = type(v, a, 'mass', '8095');
  let s;
  ({ s, scan } = step(v, scan, read(B), 4000, true));
  assert.equal(scan.mass, '8095', 'Vorschau ändert keine Eingabe');
  assert.equal(scan.marks.mass, 'check');
  scan = type(v, scan, 'parts.0.quality', '520');
  for (const at of [5000, 6000, 7000]) ({ s, scan } = step(v, scan, read(B), at));
  assert.equal(s.kind, 'new');
  assert.equal(scan.mass, '6376', 'Paar mit sicher anderer Masse: ersetzt');
  assert.equal(scan.marks.mass, undefined);
  assert.equal(scan.parts[0].quality, '520', 'während der Vorschau getippt: bleibt');
  assert.equal(scan.marks['parts.0.quality'], 'check', 'Paar liest 521: gelb');
  // Dasselbe mit einer Qualität, die das Paar genauso liest: grün
  const w = powerWithA();
  let ws = type(w.v, w.scan, 'mass', '8095');
  ({ scan: ws } = step(w.v, ws, read(B), 4000, true));
  ws = type(w.v, ws, 'parts.0.quality', '521');
  for (const at of [5000, 6000, 7000]) ({ scan: ws } = step(w.v, ws, read(B), at));
  assert.equal(ws.parts[0].quality, '521');
  assert.equal(ws.marks['parts.0.quality'], undefined);
});

test('V5 Erster Stein mit Eingaben: die Vorschau überschreibt keine Eingabe, Regel 5 wie Sparsam', () => {
  for (const [typed, green] of [['8095', true], ['8090', false]]) {
    const v = new LiveScanVoter();
    v.setMode('power');
    v.userOps([{ op: 'reset' }, { op: 'set', field: 'mass', value: typed }]);
    let scan = { ...empty(), mass: typed };
    let s;
    ({ s, scan } = step(v, scan, read({}, ['scu']), 0, true));
    assert.equal(s.kind, 'preview');
    assert.equal(scan.mass, typed, 'Vorschau: Eingabe bleibt');
    assert.equal(scan.scu, '31.48');
    for (const at of [1000, 2000, 3000]) ({ s, scan } = step(v, scan, read({}, ['scu']), at));
    assert.equal(s.kind, 'new');
    assert.equal(scan.mass, typed);
    assert.equal(!scan.marks.mass, green, `${typed}: grün nur, wenn das Paar es genauso liest`);
    // Sparsam liefert dieselben Felder
    const w = new LiveScanVoter();
    w.userOps([{ op: 'reset' }, { op: 'set', field: 'mass', value: typed }]);
    let ws = { ...empty(), mass: typed };
    for (const at of [0, 1000, 2000, 3000]) {
      const x = w.next(read({}, ['scu']), ws, false, at);
      if (x.kind === 'new' || x.kind === 'update') ws = structuredClone(x.scan);
    }
    assert.deepEqual(scan, ws);
  }
});

test('V6 P: gemeldete Lesung desselben Steins macht grüne Felder gelb, die sie nicht sicher gleich liest', () => {
  let { v, scan } = powerWithA();
  let s;
  ({ s, scan } = step(v, scan, read({}, ['mass']), 4000, true));
  assert.equal(s.kind, 'preview');
  assert.equal(s.fresh, false);
  assert.equal(scan.marks.mass, 'check', 'Masse gelb gelesen: gelb');
  assert.equal(scan.marks.scu, undefined, 'SCU sicher gleich: bleibt grün');
  assert.equal(v.rock.marks.mass, undefined, 'rock unverändert');
  // Ohne Meldung: bleibt grün
  ({ v, scan } = powerWithA());
  ({ s, scan } = step(v, scan, read({}, ['mass']), 4000, false));
  assert.equal(scan.marks.mass, undefined);
  // Resistenz: sicher andere Farbe -> Wert und Farbe gelb; nur gelb gelesen -> bleibt grün
  ({ v, scan } = powerWithA());
  ({ scan } = step(v, scan, read({ resColor: 'green' }), 4000, true));
  assert.equal(scan.marks.resistance, 'check');
  assert.equal(scan.marks.resColor, 'check');
  ({ v, scan } = powerWithA());
  ({ scan } = step(v, scan, read({ resColor: 'green' }, ['resColor']), 4000, true));
  assert.equal(scan.marks.resistance, undefined);
  assert.equal(scan.marks.resColor, undefined);
  assert.equal(scan.resColor, 'white');
});

test('V7 gelbe Felder folgen der letzten Lesung, grüne nie', () => {
  const { v, scan: a } = powerWithA();
  let { scan } = step(v, a, read({}, ['mass']), 4000, true);
  assert.equal(scan.marks.mass, 'check');
  for (const [at, m] of [[4500, '8096'], [5000, '8097']]) {
    ({ scan } = step(v, scan, read({ mass: m, scu: '31.40' }, ['mass', 'scu']), at));
    assert.equal(scan.mass, m, 'gelb: Wert der letzten Lesung');
    assert.equal(scan.scu, '31.48', 'grün: bleibt, auch wenn gelb anders gelesen (ohne Meldung kein P)');
  }
});

test('V8 unklar während einer Vorschau: Regel 5 übernimmt (sonst blieben die Felder dauerhaft gelb)', () => {
  const unclear = { mass: '7479', parts: [part('9.97', '', ''), part('40.66', '', ''), part('49.37', 'inert', '')] };
  const marks = ['mass', 'scu', 'parts.0.pct', 'parts.1.pct', 'parts.2.pct', 'parts.0.ore', 'parts.1.ore', 'parts.0.quality', 'parts.1.quality'];
  const { v, scan: a } = powerWithA();
  let { s, scan } = step(v, a, read(unclear, marks), 4000, true);
  assert.equal(s.kind, 'preview');
  assert.equal(s.fresh, true);
  for (const at of [5000, 6000, 7000]) ({ s, scan } = step(v, scan, read(unclear, marks), at));
  assert.equal(s.kind, 'new', 'Regel 5 statt unklar/gleich');
  assert.equal(scan.mass, '7479');
  // Sparsam (ohne Vorschau): erst nach UNCLEAR_REPLACE Paaren
  const w = new LiveScanVoter();
  let ws = empty();
  const kinds = [];
  for (const [r, at] of [[read({}), 0], [read({}), 3000], [read(unclear, marks), 4000], [read(unclear, marks), 5000], [read(unclear, marks), 6000], [read(unclear, marks), 7000]]) {
    const x = w.next(structuredClone(r), ws, false, at);
    kinds.push(x.kind === 'none' ? x.why : x.kind);
    if (x.kind === 'new' || x.kind === 'update') ws = structuredClone(x.scan);
  }
  assert.equal(kinds.at(-1), 'unklar');
});

test('V9 more/greened/greenable: Kennzahlen für den Takt, gelbe Eingaben halten nicht offen', () => {
  const v = new LiveScanVoter();
  v.setMode('power');
  let scan = empty();
  ({ scan } = step(v, scan, read({}), 0, true));
  assert.deepEqual({ ...v.power }, { more: true, greened: 0, greenable: false, shown: true, fresh: true });
  ({ scan } = step(v, scan, read({}, ['scu']), 1000));
  assert.equal(v.power.greenable, false, 'wartet: noch kein Paar');
  ({ scan } = step(v, scan, read({}, ['scu']), 3000));
  assert.equal(v.power.greenable, true);
  assert.equal(v.power.more, true, 'SCU noch gelb');
  const val = (k) => (k.startsWith('parts.') ? scan.parts[Number(k.split('.')[1])][k.split('.')[2]] : scan[k]);
  assert.equal(v.power.greened, fieldsOf(scan).filter((k) => k !== 'scu' && val(k) !== '').length, 'alle Felder mit Wert außer SCU');
  ({ scan } = step(v, scan, read({}), 4000));
  assert.deepEqual([v.power.more, v.power.greened, v.power.greenable], [false, 1, true], 'SCU sicher (Wert seit 0 gleich): alles grün');
  ({ scan } = step(v, scan, read({}), 5000));
  assert.deepEqual([v.power.more, v.power.greened, v.power.greenable], [false, 0, true], 'nichts Neues');
  // Nur eine gelbe Eingabe offen (getippt, das Paar liest sicher anderes): more false, der Burst endet
  const w = new LiveScanVoter();
  w.setMode('power');
  w.userOps([{ op: 'reset' }, { op: 'set', field: 'mass', value: '8090' }]);
  let ws = { ...empty(), mass: '8090' };
  for (const [at, rep] of [[0, true], [1000, false], [3000, false]]) ({ scan: ws } = step(w, ws, read({}), at, rep));
  assert.equal(ws.mass, '8090');
  assert.equal(ws.marks.mass, 'check');
  assert.equal(w.power.more, false, 'gelbe Eingabe hält nicht offen');
});

test('V10 "Alles geprüft" + Vorschau: alles vorläufig gelb, derselbe Stein wieder grün, ein anderer ersetzt', () => {
  const setup = () => {
    const { v, scan } = powerWithA();
    v.userOps([{ op: 'unmark', sample: 's1' }], 's1');
    let s;
    let out;
    ({ s, scan: out } = step(v, scan, read({}, NUMBERS_A), 4000, true));
    assert.equal(s.kind, 'preview');
    assert.deepEqual({ ...out, marks: {} }, { ...scan, marks: {} }, 'Werte unverändert');
    assert.ok(fieldsOf(out).every((k) => k === 'gadget' || out.marks[k]), 'alles vorläufig gelb');
    return { v, scan: out };
  };
  let { v, scan } = setup();
  for (const at of [5000, 6000, 7000]) ({ scan } = step(v, scan, read({}), at));
  assert.deepEqual(scan.marks, {}, 'derselbe Stein: wieder grün');
  ({ v, scan } = setup());
  let s;
  for (const at of [5000, 6000, 8000]) ({ s, scan } = step(v, scan, read(B), at));
  assert.equal(s.kind, 'new');
  assert.equal(scan.mass, '6376', 'anderer Stein (Regel 2): ersetzt');
});

test('V11 Sparsam unberührt: Modus sparsam liefert dieselben Schritte wie bis 0.3.10, auch nach einem Umschalten', () => {
  const seq = [[read({}), 0], [read({}), 1200], [read({}), 3100], [read({}, ['mass']), 4000], [read(B), 5000], [read(B), 6000], [read(B), 8100], [read(B, ['mass']), 9000], [read({ parts: [part('', '', '')] }, [], false), 10000], [read(B), 11000], [read(B), 14500]];
  const runOf = (v) => {
    let scan = empty();
    return seq.map(([r, at], i) => {
      const s = v.next(structuredClone(r), scan, i % 3 === 0, at, i % 4 === 0);
      if (s.kind === 'new' || s.kind === 'update') scan = structuredClone(s.scan);
      return { s, scan };
    });
  };
  const plain = runOf(new LiveScanVoter());
  const back = new LiveScanVoter();
  back.setMode('power');
  back.setMode('sparsam');
  assert.deepEqual(runOf(back), plain);
  const sp = new LiveScanVoter();
  sp.setMode('sparsam');
  assert.deepEqual(runOf(sp), plain);
  assert.ok(plain.every(({ s }) => s.kind !== 'preview'));
  // Power ohne Zeit (Tests der übrigen Regeln) läuft ebenfalls wie Sparsam
  const pw = new LiveScanVoter();
  pw.setMode('power');
  let scan = empty();
  const a = seq.map(([r], i) => {
    const s = pw.next(structuredClone(r), scan, i % 3 === 0, undefined, true);
    if (s.kind === 'new' || s.kind === 'update') scan = structuredClone(s.scan);
    return s;
  });
  const b = new LiveScanVoter();
  let bs = empty();
  assert.deepEqual(a, seq.map(([r], i) => {
    const s = b.next(structuredClone(r), bs, i % 3 === 0);
    if (s.kind === 'new' || s.kind === 'update') bs = structuredClone(s.scan);
    return s;
  }));
});

// ---------- Power: Takt (livePacing.ts, Burst und Konto total) ----------
const ck = (changed = null, steady = null) => ({ changed, steady });
/** Ergebnis einer Burst-Lesung (Panel da, noch gelbe Felder, eines grün geworden). */
const res = (o = {}) => ({ outcome: 'offen', panel: true, news: false, wall: 660, more: true, greened: 1, greenable: true, ...o });
/** Takt nach einer ersten Lesung (Stein übernommen, ruhig). */
function primed(mode = 'power', opts = {}) {
  const s = new ScanScheduler({ mode, ...opts });
  s.tick(0, 7);
  assert.equal(s.decide(0, ck()), 'nachsehen');
  s.read(700, 680, 'nachsehen', { outcome: 'ruhig', panel: true, news: true, adopted: true, wall: 700 });
  return s;
}
/** Burst beginnen: Änderung bei at, erste Lesung mit Ergebnis r. */
function burst(s, at, r = {}) {
  s.tick(at, 7);
  assert.equal(s.decide(at, ck(true, false)), 'Änderung');
  const x = res(r);
  s.read(at + x.wall, 680, 'Änderung', x);
}
/** Folge-Lesung zum Termin (prüft, dass sie kommt). */
function follow(s, r = {}) {
  const at = s.burstInfo.due;
  s.tick(at - 1, 7);
  assert.equal(s.decide(at - 1, ck(false, true)), null, 'nicht vor dem Termin');
  s.tick(at, 7);
  assert.equal(s.decide(at, ck(false, true)), 'folgen');
  const x = res(r);
  s.read(at + x.wall, 680, 'folgen', x);
  return at;
}

test('S1 Sofort: Power liest eine Änderung gleich, auch wenn das Bild noch nicht stillsteht (Sparsam wartet)', () => {
  const p = primed('power');
  p.tick(2000, 7);
  assert.equal(p.decide(2000, ck(true, false)), 'Änderung');
  const s = primed('sparsam');
  s.tick(2000, 7);
  assert.equal(s.decide(2000, ck(true, false)), null, 'Sparsam: Bild bewegt sich');
  s.tick(3000, 7);
  assert.equal(s.decide(3000, ck(true, false)), 'Änderung', 'Sparsam: spätestens nach settleMaxMs');
});

test('S2 Abstand: Folge-Lesung frühestens max(1 s, 1,5 × Dauer) nach Beginn der vorigen', () => {
  const s = primed();
  burst(s, 2000, { wall: 900 });
  assert.equal(s.burstInfo.active, true);
  assert.equal(s.burstInfo.due, 2000 + 1350);
  assert.equal(s.nextDelay(3000), 250);
  assert.equal(s.nextDelay(3200), 150, 'genau zum Termin prüfen');
  const at = follow(s, { wall: 500 });
  assert.equal(at, 3350);
  assert.equal(s.burstInfo.due, 3350 + 1000, 'kurze Lesung: 1 s');
});

test('S3 Grenze 5 Lesungen, danach die Regeln von Sparsam (entscheiden bei pairAt)', () => {
  const s = primed();
  burst(s, 2000, { pairAt: 9000 });
  for (let i = 0; i < 4; i++) follow(s, { pairAt: 9000 });
  assert.equal(s.burstInfo.active, false);
  assert.equal(s.burstInfo.endReason, 'Grenze 5 Lesungen');
  const whys = [];
  for (let t = 6750; t <= 9000; t += 250) {
    s.tick(t, 7);
    const why = s.decide(t, ck(false, true));
    if (why) whys.push([t, why]);
  }
  assert.deepEqual(whys, [[9000, 'entscheiden']]);
});

test('S4 2 ohne Grün: zwei Lesungen, die grün machen könnten und nichts grün machen, beenden den Burst', () => {
  const s = primed();
  burst(s, 2000, { greened: 0 });
  follow(s, { greened: 0 });
  assert.equal(s.burstInfo.endReason, '2 ohne Grün');
  assert.equal(s.burstInfo.active, false);
  // Noch kein Paar möglich (greenable false): zählt nicht
  const w = primed();
  burst(w, 2000, { greened: 0, greenable: false });
  for (let i = 0; i < 3; i++) follow(w, { greened: 0, greenable: false });
  assert.equal(w.burstInfo.active, true);
  follow(w, { greened: 0, greenable: false });
  assert.equal(w.burstInfo.endReason, 'Grenze 5 Lesungen');
});

test('S5 Ende: alles grün, Panel weg, zweimal kein Panel; erste Lesung ohne Panel läuft weiter', () => {
  let s = primed();
  burst(s, 2000, { more: false });
  assert.equal(s.burstInfo.endReason, 'alles grün');
  s = primed();
  burst(s, 2000);
  follow(s, { panel: false });
  assert.equal(s.burstInfo.endReason, 'Panel weg');
  s = primed();
  burst(s, 2000, { panel: false });
  assert.equal(s.burstInfo.active, true, 'Panel blendet gerade ein');
  follow(s, { panel: false });
  assert.equal(s.burstInfo.endReason, 'kein Panel');
  s = primed();
  burst(s, 2000, { panel: false });
  follow(s);
  assert.equal(s.burstInfo.active, true, 'zweite Lesung mit Panel: weiter');
});

test('S6 langsame Lesungen: > 1,5 s beendet den Burst, Median über 1,5 s lässt ihn gar nicht beginnen', () => {
  const s = primed();
  burst(s, 2000, { wall: 1600 });
  assert.equal(s.burstInfo.endReason, 'Lesung > 1,5 s');
  const slow = new ScanScheduler({ mode: 'power', cpuShare: 1 });
  let t = 0;
  for (let i = 0; i < 5; i++) {
    slow.tick(t, 7);
    slow.read((t += 1600), 1600, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 1600 });
    t += 3000;
  }
  slow.tick(t, 7);
  assert.equal(slow.decide(t, ck(true, false)), null, 'kein Burst: Regeln von Sparsam (Bild bewegt sich)');
});

test('S7 Konto total: zwei Wechsel in 3 s, das Gesamtkonto kappt, kein 10-s-Fenster über 0,6 Kern + 1 Lesung', () => {
  const s = new ScanScheduler({ mode: 'power' });
  const log = [];
  const reads = [];
  let t = 0;
  let ref = 'a';
  while (t < 40_000) {
    const key = t < 10_000 ? 'a' : t < 13_000 ? 'b' : 'c';
    s.tick(t, 7);
    log.push([t, 7]);
    const why = s.decide(t, ck(key !== ref, true));
    if (why) {
      ref = key;
      s.read(t + 660, 680, why, res({ outcome: why === 'nachsehen' ? 'ruhig' : 'offen' }));
      log.push([t + 660, 680]);
      reads.push([t, why]);
      t += 660;
    }
    t += s.nextDelay(t);
  }
  const worst = Math.max(...log.map(([e]) => log.filter(([x]) => x > e - 10_000 && x <= e).reduce((a, [, c]) => a + c, 0)));
  assert.ok(worst <= 6000 + 680, `höchstes 10-s-Fenster ${worst} ms`);
  const burstReads = reads.filter(([x, w]) => x >= 10_000 && (w === 'Änderung' || w === 'folgen'));
  assert.ok(burstReads.length < 10, `zwei Bursts gekappt: ${burstReads.length} Lesungen`);
  assert.ok(burstReads[0][0] <= 10_000 + 250, `erster Wechsel sofort (${burstReads[0][0]})`);
});

test('S8 nach einem Burst ohne Grün kommt "entscheiden" bei pairAt (Sparsam-Konto nicht ausgehungert)', () => {
  const s = primed();
  burst(s, 2000, { greened: 0, pairAt: 5000 });
  const end = follow(s, { greened: 0, pairAt: 5000 }) + 660;
  assert.equal(s.burstInfo.endReason, '2 ohne Grün');
  let t = end;
  let why = null;
  while (!why && t < 20_000) {
    t += s.nextDelay(t);
    s.tick(t, 7);
    why = s.decide(t, ck(false, true));
  }
  assert.equal(why, 'entscheiden');
  assert.ok(t >= 5000 && t <= 5000 + 250, `bei ${t}`);
});

test('S9 Termin erreicht, aber nicht gelesen (Bild bitgleich): nächste Prüfung im normalen Takt, nie 0', () => {
  const s = primed();
  burst(s, 2000);
  let t = s.burstInfo.due;
  const start = t;
  for (let i = 0; i < 100; i++) {
    s.tick(t, 7);
    assert.equal(s.decide(t, ck(false, true)), 'folgen');
    const d = s.nextDelay(t);
    assert.equal(d, 250);
    t += d;
  }
  assert.equal(t - start, 100 * 250);
});

test('S10 Bremse: nach zwei Fehlalarmen kein Burst, nach etwas Neuem wieder', () => {
  const s = primed();
  burst(s, 2000, { same: true, news: false, outcome: 'ruhig' });
  assert.equal(s.burstInfo.endReason, 'Fehlalarm');
  burst(s, 4000, { same: true, news: false, outcome: 'ruhig' });
  s.tick(6000, 7);
  assert.equal(s.decide(6000, ck(true, false)), null, 'gebremst: wie Sparsam (Bild bewegt sich)');
  s.tick(6250, 7);
  assert.equal(s.decide(6250, ck(true, true)), 'Änderung');
  s.read(6910, 680, 'Änderung', res({ news: true, adopted: true, outcome: 'ruhig' }));
  assert.equal(s.burstInfo.active, false, 'gebremste Änderung ist kein Burst');
  burst(s, 9000);
  assert.equal(s.burstInfo.active, true, 'nach Neuem wieder Burst');
});

test('S11 Gesamtkonto: total = min(1, 2 × scanLiveCpuShare) Kern', () => {
  assert.equal(new ScanScheduler({ mode: 'power' }).total.cap, 6000);
  assert.equal(new ScanScheduler({ mode: 'power', cpuShare: 0.15 }).total.cap, 3000);
  assert.equal(new ScanScheduler({ mode: 'power', cpuShare: 0.7 }).total.cap, 10_000);
  assert.equal(new ScanScheduler({ cpuShare: 0.15 }).window.cap, 1500, 'Sparsam-Konto unverändert');
});

// ---------- App: Einstellung, Ablauf mit gefälschtem Bildschirm, Zeitleisten-Log ----------
const fixture = (p) => readFileSync(new URL(`./fixtures/hud/panel-2026-11-26/${p}`, import.meta.url));
const ROCK_A = 'region-dark-ice-3312kg.png';
const ROCK_B = 'region-confirmed-6079kg.png';
const screenOf = async (file) =>
  sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#202428' } })
    .composite(file ? [{ input: fixture(file), left: 1184, top: 392 }] : [])
    .png()
    .toBuffer();

/** Bildschirm wie in test/live-scan.test.mjs (nie zweimal dieselben Pixel). */
function fakeScreen(png) {
  const st = { png, raw: null, calls: 0 };
  return {
    st,
    async set(next) {
      st.png = next;
      st.raw = null;
    },
    service: {
      async capture(region) {
        st.calls++;
        return region ? sharp(st.png).extract({ left: region.x, top: region.y, width: region.width, height: region.height }).png().toBuffer() : st.png;
      },
      async captureRegion(region) {
        st.calls++;
        st.raw ??= await sharp(st.png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const { data, info } = st.raw;
        const out = Buffer.alloc(region.width * region.height * 3);
        for (let y = 0; y < region.height; y++) {
          const from = ((region.y + y) * info.width + region.x) * 3;
          data.copy(out, y * region.width * 3, from, from + region.width * 3);
        }
        out[0] = (st.calls * 7) & 255;
        return { width: region.width, height: region.height, channels: 3, data: out, method: 'Test' };
      },
    },
  };
}

/** App mit (oder ohne) Bildschirm starten; Log-Zeilen der App mitschreiben (console.log). */
async function liveApp(dataRoot, screen, mining = {}) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.map(String).join(' '));
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, mining: { scanLiveCpuShare: 1, ...mining } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
    ...(screen ? { services: { 'desktop.screen': screen.service } } : {}),
  });
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  const post = async (p, body) => {
    const res = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const inbox = [];
  ws.onmessage = (e) => inbox.push({ at: Date.now(), ...JSON.parse(e.data) });
  await new Promise((r) => (ws.onopen = r));
  const waitFor = async (pred, ms = 40000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      const m = inbox.find(pred);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('Nachricht kam nicht');
  };
  const stop = async () => {
    ws.close();
    await app.stop();
    console.log = orig;
  };
  return { app, base, post, ws, inbox, waitFor, lines, stop, get: async (p) => (await fetch(base + p)).json() };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Zeitleisten-Zeilen (ohne Zeit/Level/Bereich des Loggers). */
const timelineOf = (lines) => lines.map((l) => l.replace(/^.*?\[mining\] /, '')).filter((l) => l.startsWith('Live-Zeitleiste'));
const TIMELINE_LINE = /^Live-Zeitleiste (sparsam|power) E(\d+|-) L(\d+|-) (Änderung|Folge|entscheiden|verbessern|nachsehen) @\d\d:\d\d:\d\d\.\d{3} t\+(\d+|-) Lesung \d+ ms CPU \d+ ms -> [^·]+ grün \d+\/\d+ \(\+\d+\) gelb \d+( · (Folge in \d+ ms|Ende: [^,]+, weiter sparsam))?$/;

test('API1 POST /scan/live/mode: prüft, meldet, speichert, gilt nach Neustart, geht ohne Desktop-App', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-live-power-'));
  let a = await liveApp(dataRoot, fakeScreen(await screenOf(ROCK_A)));
  try {
    assert.equal((await a.get('/scan/live')).mode, 'sparsam', 'Standard');
    assert.equal((await a.post('/scan/live/mode', {})).status, 400);
    const bad = await a.post('/scan/live/mode', { mode: 'x' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /sparsam.*power/);
    const ok = await a.post('/scan/live/mode', { mode: 'power' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.mode, 'power');
    assert.equal((await a.get('/scan/live')).mode, 'power');
    await a.waitFor((m) => m.type === 'mining:scan-live' && m.payload.mode === 'power');
    assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'mining', 'scan-live.json'), 'utf8')), { mode: 'power' });
    assert.ok(timelineOf(a.lines).length === 0 && a.lines.some((l) => l.includes('Live lesen: Leistung Power')));
  } finally {
    await a.stop();
  }
  // Neustart: weiter power; ohne Desktop-App lässt sich die Einstellung trotzdem ändern
  a = await liveApp(dataRoot, null);
  try {
    assert.equal((await a.get('/scan/live')).mode, 'power');
    assert.equal((await a.post('/scan/live/mode', { mode: 'sparsam' })).status, 200);
    assert.equal((await a.get('/scan/live')).mode, 'sparsam');
    assert.ok(existsSync(join(dataRoot, 'mining', 'scan-live.json')));
  } finally {
    await a.stop();
  }
});

test('API2 Power mit Stein A und B: Werte nach der ersten Lesung (gelb, ohne Kennung), Eingabe bleibt, grün nach dem Paar', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-live-power-'));
  const screen = fakeScreen(await screenOf(ROCK_A));
  const a = await liveApp(dataRoot, screen);
  try {
    await a.post('/scan/live/mode', { mode: 'power' });
    a.ws.send(JSON.stringify({ type: 'mining:scan-watch', payload: { on: true } }));
    await a.post('/scan/live', { on: true });
    const first = await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live');
    const pre = first.payload.scan;
    assert.ok(!pre.ocrSample, 'Vorschau ohne Kennung');
    assert.ok(pre.mass !== '' && pre.parts.length > 1, 'Werte stehen nach der ersten Lesung');
    for (const k of ['mass', 'scu', 'resistance', 'instability']) if (pre[k] !== '') assert.equal(pre.marks[k], 'check', `${k} gelb`);
    // Eigene Eingabe während der Vorschau
    assert.equal((await a.post('/scan', { origin: 'test', base: '', ops: [{ op: 'set', field: 'mass', value: '3310' }] })).status, 200);
    const adopted = await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live' && m.payload.scan.ocrSample);
    assert.ok(adopted.at - first.at >= 2000, `grün erst nach dem Paar (${adopted.at - first.at} ms nach der Vorschau)`);
    const scan = adopted.payload.scan;
    assert.equal(scan.mass, '3310', 'Eingabe bleibt (eine Ziffer anders: kein Widerspruch, Regel 5)');
    // Grün wie beim Knopf "Screenshot einlesen" desselben Bilds (gelb höchstens dort, wo der Knopf auch gelb liefert)
    const manual = await (await fetch(`${a.base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: await screenOf(ROCK_A) })).json();
    assert.deepEqual({ ...scan, mass: '', marks: {}, ocrSample: '' }, { ...manual.draft, mass: '', marks: {}, ocrSample: '' });
    assert.ok(Object.keys(scan.marks).every((k) => k === 'mass' || manual.marks[k]), `${Object.keys(scan.marks)} ⊆ ${Object.keys(manual.marks)}`);
    // Stein B: sofort Vorschau, dann neuer Stein
    await screen.set(await screenOf(ROCK_B));
    const preB = await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live' && !m.payload.scan.ocrSample && m.at > adopted.at);
    assert.notEqual(preB.payload.scan.scu, scan.scu, 'Werte von B');
    assert.equal(preB.payload.scan.mass, '3310', 'Eingabe bleibt in der Vorschau (gelb)');
    assert.equal(preB.payload.scan.marks.mass, 'check');
    const newB = await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live' && m.payload.scan.ocrSample && m.payload.scan.ocrSample !== scan.ocrSample);
    assert.ok(newB.at > preB.at);
    assert.notEqual(newB.payload.scan.mass, '3310', 'Paar eines anderen Steins (Regel 2): ersetzt wie in Sparsam');
    const tl = timelineOf(a.lines);
    assert.ok(tl.some((l) => l.startsWith('Live-Zeitleiste power E1 L1 ')), tl.slice(0, 3).join('\n'));
    assert.ok(tl.some((l) => / -> Vorschau neu /.test(l)), 'Vorschau im Log');
    assert.ok(tl.some((l) => / -> neu /.test(l)), 'Übernahme im Log');
  } finally {
    await a.stop();
  }
});

test('LOG1 Zeitleiste: Zeilenformat, Grenze je "Live an"', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-live-power-'));
  const screen = fakeScreen(await screenOf(ROCK_A));
  const a = await liveApp(dataRoot, screen, { scanTimelineMaxLines: 2 });
  try {
    a.ws.send(JSON.stringify({ type: 'mining:scan-watch', payload: { on: true } }));
    await a.post('/scan/live', { on: true });
    await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live');
    await screen.set(await screenOf(ROCK_B));
    await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live' && Number(m.payload.scan.mass) > 5000);
    let tl = timelineOf(a.lines);
    assert.equal(tl.filter((l) => TIMELINE_LINE.test(l)).length, 2, tl.join('\n'));
    assert.equal(tl.length, 3, 'zwei Zeilen und ein Hinweis');
    assert.match(tl[0], /^Live-Zeitleiste sparsam E1 L1 nachsehen @/);
    assert.match(tl[2], /2 Zeilen erreicht/);
    // Live aus/an: wieder Zeilen
    await a.post('/scan/live', { on: false });
    await a.post('/scan/live', { on: true });
    const calls = screen.st.calls;
    for (const end = Date.now() + 10000; Date.now() < end && timelineOf(a.lines).length < 4; ) await sleep(100);
    tl = timelineOf(a.lines);
    assert.ok(screen.st.calls > calls);
    assert.match(tl[3], TIMELINE_LINE);
    assert.match(tl[3], / E1 L1 /);
  } finally {
    await a.stop();
  }
});
