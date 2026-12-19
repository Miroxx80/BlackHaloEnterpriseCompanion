// Tests für "Live lesen" ab 0.3.11 (Mining 0.4.0): Sparmodus-Fix (slowPc über den Median), Leistung "Power" (gelbe
// Vorschau, Burst im 1-s-Takt, Korrekturen K/Y/P, Konto total), Einstellung und Zeitleisten-Log. Die Tests für den
// Modus "Sparsam" (Verhalten bis 0.3.10) stehen unverändert in test/live-scan.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pretendGameInFront, startApp } from './helpers/startApp.mjs';
import { ScanScheduler } from '../dist/modules/mining/livePacing.js';
import { LiveScanVoter, PAIR_HOLD_MS } from '../dist/modules/mining/liveScan.js';
import { fieldValue } from '../dist/modules/mining/ocr/witness.js';
import { loadStones, matchesTruth, shotRead } from '../scripts/ocr-witness-eval.mjs';

// Mining liest nur, wenn das Spiel vorn ist; im Test immer, egal welches Fenster gerade vorn ist
await pretendGameInFront();

/** Wartet höchstens ms auf p; sonst rot statt hängen. */
const within = (p, ms, what) => {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: nach ${ms} ms nicht passiert`)), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
};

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
  // alten Takt. Jetzt typicalWarm mit 0,85 (Schwelle bei Prüfungen à 7 ms: 1156 ms; erst Median, nach dem Bugtest
  // 0.3.11 das Mittel mit der teuersten durch die zweitteuerste ersetzt).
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

test('V3 Y + Rücknahme: getippte Masse wird bei einer Vorschau vorläufig gelb, zurück auf dem Stein wieder grün', () => {
  const { v, scan: a } = powerWithA();
  let scan = { ...type(v, a, 'mass', '8095'), ocrSample: 'sA' };
  let s;
  // Schwache gemeldete Lesung von A (alle Zahlen gelb, kein Anker, nichts deutlich anders): keine Vorschau (Bugtest
  // 0.3.11, Befund 3), nur P: nicht sicher gleich gelesene Zahlen gelb, die Eingabe bleibt grün, Kennung bleibt
  ({ s, scan } = step(v, scan, read({}, NUMBERS_A), 4000, true));
  assert.equal(s.kind, 'preview');
  assert.equal(s.fresh, false);
  assert.equal(scan.ocrSample, 'sA');
  assert.equal(scan.marks.mass, undefined);
  assert.equal(scan.marks.scu, 'check');
  // Gemeldete Lesung eines anderen Steins: Vorschau, Eingabe vorläufig gelb (Wert unverändert)
  ({ s, scan } = step(v, scan, read(B), 5000, true));
  assert.equal(s.kind, 'preview');
  assert.equal(s.fresh, true);
  assert.equal(scan.mass, '8095', 'Wert unverändert');
  assert.equal(scan.marks.mass, 'check', 'vorläufig gelb');
  scan.ocrSample = 'sB'; // index.ts: Kennung der Vorschau
  // Wieder A mit sicherem Anker: Stand von vor der Vorschau (mit Kennung), Eingabe wieder grün
  ({ s, scan } = step(v, scan, read({}), 6000, true));
  assert.equal(s.kind, 'update');
  assert.equal(scan.ocrSample, 'sA', 'Kennung von A zurück');
  assert.equal(scan.marks.mass, undefined, 'wieder grün');
  assert.equal(scan.parts.length, 3);
  for (const at of [7000, 8000, 9000, 10000]) {
    ({ s, scan } = step(v, scan, read({}), at));
    assert.equal(scan.mass, '8095', `${at}: Wert nie geändert`);
  }
  assert.deepEqual(scan.marks, {});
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
  // Andere Zeilenzahl (Vorschau), alle Zahlen gelb: weder Regel 2 noch sicher derselbe Stein
  const unclear = { mass: '7479', parts: [part('9.97', '', ''), part('90.03', 'inert', '')] };
  const marks = ['mass', 'scu', 'parts.0.pct', 'parts.1.pct', 'parts.0.ore', 'parts.0.quality'];
  const { v, scan: a } = powerWithA();
  let { s, scan } = step(v, a, read(unclear, marks), 4000, true);
  assert.equal(s.kind, 'preview');
  assert.equal(s.fresh, true);
  for (const at of [5000, 6000, 7000]) ({ s, scan } = step(v, scan, read(unclear, marks), at));
  assert.equal(s.kind, 'new', 'Regel 5 statt unklar/gleich');
  assert.equal(scan.mass, '7479');
  assert.equal(v.power.newRock, false, 'nicht nach Regel 2: löst die Burst-Bremse nicht');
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
  // Nur eine Zahl deutlich anders, gleiche Zeilen, kein Anker: keine Vorschau, P zeigt den Wert gelb, ersetzt wird
  // wie in Sparsam nach UNCLEAR_REPLACE Paaren (Bugtest 0.3.11, Befund 3)
  const one = { mass: '7479', parts: [part('9.97', '', ''), part('40.66', '', ''), part('49.37', 'inert', '')] };
  const oneMarks = ['mass', 'scu', 'parts.0.pct', 'parts.1.pct', 'parts.2.pct', 'parts.0.ore', 'parts.1.ore', 'parts.0.quality', 'parts.1.quality'];
  const x = powerWithA();
  ({ s, scan } = step(x.v, x.scan, read(one, oneMarks), 4000, true));
  assert.equal(s.fresh, false);
  assert.equal(x.v.power.fresh, true, 'ohne Anker: für den Takt vielleicht ein neuer Stein (Burst läuft weiter)');
  assert.equal(scan.mass, '7479');
  assert.equal(scan.marks.mass, 'check');
  const seen = [];
  for (const at of [5000, 6000, 7000, 8000]) {
    ({ s, scan } = step(x.v, scan, read(one, oneMarks), at));
    seen.push(s.kind === 'none' ? s.why : s.kind);
  }
  assert.deepEqual(seen, ['wartet', 'wartet', 'unklar', 'new']);
});

test('V9 more/greened/greenable: Kennzahlen für den Takt, gelbe Eingaben halten nicht offen', () => {
  const v = new LiveScanVoter();
  v.setMode('power');
  let scan = empty();
  ({ scan } = step(v, scan, read({}), 0, true));
  assert.deepEqual({ ...v.power }, { more: true, greened: 0, greenable: false, shown: true, fresh: true, newRock: false, anyGreen: false });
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
    ({ s, scan: out } = step(v, scan, read(B), 4000, true));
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

test('S6 langsame Lesungen: > 1,5 s (Mittel der letzten zwei) beendet den Burst, Median über 1,5 s lässt ihn gar nicht beginnen', () => {
  // Ein einzelner Ausreißer (1519 ms nach 700 ms) beendet ihn nicht (Bugtest 0.3.11, M1), zwei langsame hintereinander schon
  const s = primed();
  burst(s, 2000, { wall: 1519 });
  assert.equal(s.burstInfo.active, true, 'ein Ausreißer: weiter');
  follow(s, { wall: 1600 });
  assert.equal(s.burstInfo.endReason, 'Lesung > 1,5 s');
  const one = primed();
  burst(one, 2000, { wall: 2400 });
  assert.equal(one.burstInfo.endReason, 'Lesung > 1,5 s', 'eine sehr langsame Lesung (Mittel mit 700 ms über 1,5 s)');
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

test('S10b Burst nur für einen neuen Stein: erste Lesung derselbe Stein beendet ihn, zwei Bursts ohne Übernahme bremsen', () => {
  let s = primed();
  burst(s, 2000, { fresh: false });
  assert.equal(s.burstInfo.endReason, 'gleicher Stein');
  s = primed();
  burst(s, 2000, { fresh: true });
  assert.equal(s.burstInfo.active, true);
  // Zwei Bursts ohne Übernahme (Kamera, Rauschen): der dritte kommt erst nach einer Übernahme wieder
  s = primed();
  burst(s, 2000, { fresh: true, more: false, outcome: 'ruhig' });
  burst(s, 4000, { fresh: true, more: false, outcome: 'ruhig' });
  s.tick(6000, 7);
  assert.equal(s.decide(6000, ck(true, false)), null, 'kein Burst: wie Sparsam (Bild bewegt sich)');
  s.tick(7000, 7);
  const why = s.decide(7000, ck(true, true));
  assert.ok(why === 'Änderung' || why === 'entscheiden', why);
  assert.equal(s.burstInfo.active, false);
  s.read(7660, 680, why, res({ news: true, adopted: true, outcome: 'ruhig' }));
  burst(s, 9000);
  assert.equal(s.burstInfo.active, true, 'nach der Übernahme wieder Burst');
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
  await within(new Promise((r) => (ws.onopen = r)), 10000, 'WebSocket offen');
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
const TIMELINE_LINE = /^Live-Zeitleiste (sparsam|power) E(\d+|-) L(\d+|-) (Änderung|Folge|entscheiden|verbessern|nachsehen) @\d\d:\d\d:\d\d\.\d{3} t\+(\d+|-) Lesung \d+ ms CPU \d+ ms -> [^·]+ grün \d+\/\d+ \([+-]\d+\) gelb \d+( · (Folge in \d+ ms|Ende: [^,]+, weiter sparsam))?$/;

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
    const saved = await a.post('/scan/live/mode', { mode: 'sparsam' });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.warning, undefined);
    assert.equal((await a.get('/scan/live')).mode, 'sparsam');
    assert.ok(existsSync(join(dataRoot, 'mining', 'scan-live.json')));
  } finally {
    await a.stop();
  }
  // Nicht beschreibbar (Ordner statt Datei): gilt bis zum Neustart, die Antwort sagt es (Bugtest 0.3.11, Befund 9)
  const blocked = mkdtempSync(join(tmpdir(), 'bh-live-power-'));
  mkdirSync(join(blocked, 'mining', 'scan-live.json'), { recursive: true });
  a = await liveApp(blocked, null);
  try {
    const r = await a.post('/scan/live/mode', { mode: 'power' });
    assert.equal(r.status, 200);
    assert.equal(r.body.mode, 'power');
    assert.match(r.body.warning, /nicht gespeichert/);
  } finally {
    await a.stop();
  }
});

test('API2 Power mit Stein A und B: Werte nach der ersten Lesung (gelb, eigene Kennung), Eingabe bleibt, grün nach dem Paar', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-live-power-'));
  const screen = fakeScreen(await screenOf(ROCK_A));
  const a = await liveApp(dataRoot, screen);
  try {
    await a.post('/scan/live/mode', { mode: 'power' });
    a.ws.send(JSON.stringify({ type: 'mining:scan-watch', payload: { on: true } }));
    const startedAt = Date.now();
    await a.post('/scan/live', { on: true });
    const first = await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live');
    const pre = first.payload.scan;
    // Seit dem Bugtest 0.3.11: Die Vorschau hat eine eigene Kennung, die Übernahme behält sie (Befund 4, I3)
    assert.ok(pre.ocrSample, 'Vorschau mit Kennung');
    assert.ok(pre.mass !== '' && pre.parts.length > 1, 'Werte stehen nach der ersten Lesung');
    for (const k of ['mass', 'scu', 'resistance', 'instability']) if (pre[k] !== '') assert.equal(pre.marks[k], 'check', `${k} gelb`);
    // Eingabe zu einem anderen (älteren) Stand: abgelehnt (409), auch während der Vorschau
    assert.equal((await a.post('/scan', { origin: 'test', base: 'alt-1', ops: [{ op: 'set', field: 'scu', value: '1.11' }] })).status, 409);
    // Eigene Eingabe während der Vorschau
    assert.equal((await a.post('/scan', { origin: 'test', base: pre.ocrSample, ops: [{ op: 'set', field: 'mass', value: '3310' }] })).status, 200);
    const nSeen = () => a.lines.filter((l) => l.includes('neuer Stein übernommen')).length;
    for (const end = Date.now() + 40000; Date.now() < end && nSeen() < 1; ) await sleep(50);
    assert.equal(nSeen(), 1, 'übernommen');
    const adoptedAt = Date.now();
    // PAIR_HOLD_MS zählt ab Beginn der ersten Lesung. Ab der Vorschau (deren Ende) gemessen hinge der Wert von der Last ab
    assert.ok(adoptedAt - startedAt >= PAIR_HOLD_MS, `grün erst nach dem Paar (${adoptedAt - startedAt} ms nach dem Einschalten)`);
    const scan = (await a.get('/scan')).scan;
    assert.equal(scan.ocrSample, pre.ocrSample, 'Übernahme behält die Kennung der Vorschau');
    const adopted = { at: adoptedAt };
    assert.equal(scan.mass, '3310', 'Eingabe bleibt (eine Ziffer anders: kein Widerspruch, Regel 5)');
    // Grün wie beim Knopf "Screenshot einlesen" desselben Bilds (gelb höchstens dort, wo der Knopf auch gelb liefert)
    const manual = await (await fetch(`${a.base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: await screenOf(ROCK_A) })).json();
    assert.deepEqual({ ...scan, mass: '', marks: {}, ocrSample: '' }, { ...manual.draft, mass: '', marks: {}, ocrSample: '' });
    assert.ok(Object.keys(scan.marks).every((k) => k === 'mass' || manual.marks[k]), `${Object.keys(scan.marks)} ⊆ ${Object.keys(manual.marks)}`);
    // Stein B: sofort Vorschau, dann neuer Stein
    await screen.set(await screenOf(ROCK_B));
    const preB = await a.waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live' && m.payload.scan.ocrSample && m.payload.scan.ocrSample !== scan.ocrSample);
    assert.notEqual(preB.payload.scan.scu, scan.scu, 'Werte von B');
    assert.equal(preB.payload.scan.mass, '3310', 'Eingabe bleibt in der Vorschau (gelb)');
    assert.equal(preB.payload.scan.marks.mass, 'check');
    // Verspätete Eingabe zu Stein A während der Vorschau von B: abgelehnt (bis zum Bugtest 0.3.11 angenommen)
    if ((await a.get('/scan')).scan.ocrSample === preB.payload.scan.ocrSample) {
      assert.equal((await a.post('/scan', { origin: 'test', base: scan.ocrSample, ops: [{ op: 'set', field: 'scu', value: '9.99' }] })).status, 409);
    }
    for (const end = Date.now() + 40000; Date.now() < end && nSeen() < 2; ) await sleep(50);
    assert.equal(nSeen(), 2, 'B übernommen');
    const newB = { payload: { scan: (await a.get('/scan')).scan } };
    assert.equal(newB.payload.scan.ocrSample, preB.payload.scan.ocrSample, 'Kennung der Vorschau von B');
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

// ---------- Zwillinge der Sicherheitstests von Sparsam (test/live-scan.test.mjs 13, 27, 28, 29, 31) ----------
const STONES = loadStones();
const NAMES = Object.keys(STONES);
/** Kosten wie in test/live-scan.test.mjs (Mining 0.3.1, BlackHaloOCR, Median). */
const COST = { wall: 660, cpu: 680, tick: 7 };
const noPanel = () => ({ panelFound: false, draft: draft({ mass: '', scu: '', parts: [part('', '', '')] }), marks: {} });
const worstWindow = (log) => Math.max(0, ...log.map(([e]) => log.filter(([x]) => x > e - 10_000 && x <= e).reduce((sum, [, c]) => sum + c, 0)));
const quantile = (v, q) => [...v].sort((x, y) => x - y)[Math.min(v.length - 1, Math.floor(q * v.length))];
/** Grüne Felder von scan, die nicht zur Wahrheit von stone passen (keys: nur diese Felder). */
const greenWrong = (scan, stone, keys = Object.keys(STONES[stone].truth)) =>
  keys.filter((k) => {
    const v = fieldValue(scan, k);
    return !scan.marks?.[k] && v !== undefined && v !== '' && STONES[stone].truth[k] !== undefined && !matchesTruth(STONES[stone].truth, k, v);
  });
const P_KEYS = (stone) => Object.keys(STONES[stone].truth).filter((k) => k === 'mass' || k === 'scu' || /^parts\.\d+\.(pct|ore|quality)$/.test(k));

/** Wie simulateStones (test/live-scan.test.mjs), mit Zeiten (1 s je Bild), Meldung beim Wechsel und Power. unsafe: Gegenprobe. */
function simulatePower(withEdit, mode = 'power', unsafe = false) {
  const rot = (a, s) => a.map((_, i) => a[(i + s) % a.length]);
  const out = { wrong: new Set(), switched: 0, changes: 0, sameRockNew: 0, editLost: 0 };
  for (const a of NAMES) {
    for (const b of NAMES) {
      for (let s = 0; s < 4; s++) {
        for (let t = 0; t < 4; t++) {
          const v = new LiveScanVoter();
          v.setMode(mode);
          let scan = empty();
          let rock = null;
          let shown = null;
          let edited = null;
          const seq = [...rot(STONES[a].shots, s).map((x) => [shotRead(x), a]), ...(a === b ? [] : [[noPanel(), null], ...rot(STONES[b].shots, t).map((x) => [shotRead(x), b])])];
          let last;
          seq.forEach(([r, name], i) => {
            const reported = i === 0 || name !== last;
            last = name;
            if (reported) v.forgetPair();
            const step = v.next(structuredClone(r), scan, reported, i * 1000, reported);
            if (step.kind === 'preview') {
              scan = structuredClone(step.scan);
              if (step.fresh) shown = name;
              if (unsafe) scan.marks = {};
            } else if (step.kind === 'update') scan = structuredClone(step.scan);
            else if (step.kind === 'new') {
              if (rock === a && name === a) out.sameRockNew++;
              rock = shown = name;
              edited = null;
              scan = structuredClone(step.scan);
              const k = Object.keys(scan.marks).find((m) => fieldValue(scan, m) !== undefined && STONES[name].truth[m] !== undefined);
              if (withEdit && name === a && k) {
                const val = STONES[a].truth[k];
                const [, j, f] = k.split('.');
                const op = k.startsWith('parts.') ? { op: 'part', index: Number(j), field: f, value: val } : { op: 'set', field: k, value: val };
                v.userOps([op], 'x');
                if (op.op === 'part') scan.parts[op.index][op.field] = val;
                else scan[k] = val;
                delete scan.marks[k];
                edited = [k, val];
              }
            }
            if (edited && rock === a && fieldValue(scan, edited[0]) !== edited[1]) out.editLost++;
            if (shown) for (const k of greenWrong(scan, shown)) if (!(edited && edited[0] === k && name !== b)) out.wrong.add(`${a}->${b} ${s}/${t}: ${shown} ${k}=${fieldValue(scan, k)}`);
          });
          if (a !== b) {
            out.changes++;
            if (rock === b) out.switched++;
          }
        }
      }
    }
  }
  return out;
}

test('P13 Live lesen Power an 11 echten Steinen (je 4 Bilder, alle Reihenfolgen, Stein A dann B): kein falscher Wert grün', () => {
  // Mit Zeiten gilt Regel 6 (Paar erst nach PAIR_HOLD_MS): Die 4 Bilder von B (1 s Abstand) reichen nur, wenn alle
  // vier ein Paar bilden. Vergleich daher mit Sparsam auf derselben Folge mit Zeiten (gemessen: beide 1000/1760 ohne,
  // Eingabe 1000/1760 bzw. Sparsam siehe Meldung); test/live-scan.test.mjs 13 prüft ohne Zeiten 0,85/0,65.
  const free = simulatePower(false);
  const freeSp = simulatePower(false, 'sparsam');
  assert.deepEqual([...free.wrong], []);
  assert.equal(free.sameRockNew, 0, 'derselbe Stein nie neu übernommen');
  assert.ok(free.switched >= freeSp.switched, `Steinwechsel ${free.switched}/${free.changes} (Sparsam ${freeSp.switched})`);
  const edit = simulatePower(true);
  const editSp = simulatePower(true, 'sparsam');
  assert.deepEqual([...edit.wrong], []);
  assert.equal(edit.editLost, 0, 'Eingabe zum aktuellen Stein nie überschrieben');
  assert.equal(edit.sameRockNew, 0);
  assert.ok(edit.switched >= editSp.switched, `Steinwechsel ${edit.switched}/${edit.changes} (Sparsam ${editSp.switched})`);
  // Gegenprobe: Eine Schicht, die die Vorschau grün zeigte, fiele auf
  assert.ok(simulatePower(false, 'power', true).wrong.size > 0, 'Gegenprobe');
});

/** Lesung eines Bilds während des Einblendens (wie test/live-scan.test.mjs): Zahlen zählen hoch (Anteil p). */
function countingRead(shot, p) {
  const r = shotRead(shot);
  const up = (v) => (v && /^\d+(\.\d+)?$/.test(v) ? (Number(v) * p).toFixed((v.split('.')[1] ?? '').length) : v);
  r.draft.mass = up(r.draft.mass);
  r.draft.scu = up(r.draft.scu);
  r.draft.instability = up(r.draft.instability);
  for (const x of r.draft.parts) Object.assign(x, { pct: up(x.pct), quality: up(x.quality) });
  return r;
}

/**
 * Zeitlinie wie timeline() in test/live-scan.test.mjs (gleiche Welt, Detektor, Kosten), mit mode, Meldung an die
 * Abstimmung (reported), Vorschau und getrennten CPU-Protokollen: logTotal (alles), logSparsam (ohne Burst-Lesungen).
 * Ergebnis zusätzlich: firstShown (Wechsel bis Ende der ersten Lesung, die Werte von b zeigt), pWrong (P-Grenze: grüne
 * Masse/SCU/Anteil/Erz/Qualität ab der ersten Lesung mit Panel nach dem Wechsel, die nicht zu b passen), bursts.
 */
function ptimeline(a, b, s, t, { mode = 'power', unsafe = false, detect = true, switchAt = 12_000, until = switchAt + 40_000, countMs = 0, stepMs = 0, stepN = 3, seeFinal = true, strict = true, hold = true, cost = COST, share = 0.3 } = {}) {
  const sched = new ScanScheduler({ cpuShare: share, mode });
  const voter = new LiveScanVoter();
  voter.setMode(mode);
  let scan = empty();
  let shown = null;
  let ref = null;
  let prevKey = null;
  let latency = null;
  let firstShown = null;
  let seenPanel = false;
  const wrong = [];
  const pWrong = [];
  const logTotal = [];
  const logSparsam = [];
  const bursts = [];
  const count = { [a]: s, [b]: t };
  let now = 0;
  while (now < until && latency === null) {
    const counting = now >= switchAt && now < switchAt + countMs;
    const stepping = stepMs > 0 && now >= switchAt && now < switchAt + stepN * stepMs;
    const stage = stepping ? Math.floor((now - switchAt) / stepMs) : -1;
    const key = now < switchAt ? a : counting ? `${b}@${now}` : stepping && (seeFinal || stage < stepN - 1) ? `${b}@s${stage}` : b;
    let check = { changed: null, steady: null };
    if (ref !== null) {
      const changed = detect ? key !== ref : false;
      check = { changed, steady: prevKey !== null && (changed || sched.wantsSteady) ? key === prevKey : null };
    }
    prevKey = key;
    sched.tick(now, cost.tick ?? COST.tick);
    logTotal.push([now, COST.tick]);
    logSparsam.push([now, COST.tick]);
    const why = sched.decide(now, check);
    if (!why) {
      now += sched.nextDelay(now);
      continue;
    }
    const stone = now < switchAt ? a : b;
    const shot = STONES[stone].shots[count[stone]++ % STONES[stone].shots.length];
    const r = counting ? countingRead(shot, (now - switchAt) / countMs) : stepping ? countingRead(shot, (stage + 1) / (stepN + 1)) : shotRead(shot);
    const end = now + cost.wall;
    ref = key;
    const reported = check.changed === true;
    const changed = reported && why === 'Änderung';
    const same = voter.repeats(r);
    const falseAlarm = changed && same;
    if (changed) voter.forgetPair();
    const burstRead = why === 'folgen' || (why === 'Änderung' && sched.burstNext);
    if (burstRead) {
      if (why === 'Änderung') bursts.push([]);
      bursts.at(-1).push([now, cost.wall]);
    }
    const step = voter.next(structuredClone(r), scan, strict && (check.changed !== false || check.steady === false), hold ? now : undefined, reported);
    if (step.kind === 'new' || step.kind === 'update' || step.kind === 'preview') scan = structuredClone(step.scan);
    // Gegenprobe (nur im Test): eine Schicht, die die Vorschau grün zeigte
    if (unsafe && step.kind === 'preview') scan.marks = {};
    if (step.kind === 'new' || (step.kind === 'preview' && step.fresh)) {
      shown = stone;
      if (stone === b && now >= switchAt && firstShown === null) firstShown = end - switchAt;
    }
    if (step.kind === 'new' && stone === b && now >= switchAt) latency = end - switchAt;
    if (shown) for (const k of greenWrong(scan, shown)) wrong.push(`${a}->${b} ${s}/${t}: ${shown} ${k}=${fieldValue(scan, k)}`);
    if (now >= switchAt && seenPanel && !counting && !stepping) for (const k of greenWrong(scan, b, P_KEYS(b))) pWrong.push(`${a}->${b} ${s}/${t} @${now - switchAt}: ${k}=${fieldValue(scan, k)}`);
    if (now >= switchAt && r.panelFound) seenPanel = true;
    const verdict = step.kind === 'none' || step.kind === 'preview' ? step.why : null;
    const open = !falseAlarm && (verdict === 'wartet' || verdict === 'unklar');
    const outcome = open ? 'offen' : Object.keys(scan.marks ?? {}).length ? 'verbessern' : 'ruhig';
    const p = voter.power;
    sched.read(end, cost.cpu, why, {
      outcome, panel: true, news: step.kind === 'new' || step.kind === 'update', adopted: step.kind === 'new', same, wall: cost.wall, pairAt: voter.pairFrom ?? undefined,
      ...(mode === 'power' ? { shown: p.shown, more: p.more, greened: p.greened, greenable: p.greenable, fresh: p.fresh } : {}),
    });
    logTotal.push([end, cost.cpu]);
    if (!burstRead) logSparsam.push([end, cost.cpu]);
    now = end + sched.nextDelay(end);
  }
  return { latency, firstShown, wrong, pWrong, logTotal, logSparsam, bursts };
}

test('P27 Live lesen Zeitlinie Power (alle Wechsel, alle Startbilder): sofort gelb, nie grün falsch, Konto hält', () => {
  const res = { power: [], sparsam: [], blind: [] };
  const never = { power: 0, sparsam: 0, blind: 0 };
  const shownAt = [];
  let worstTotal = 0;
  let worstSparsam = 0;
  let maxBurst = 0;
  let badGap = 0;
  const pWrong = [];
  for (const a of NAMES) {
    for (const b of NAMES) {
      if (a === b) continue;
      for (let s = 0; s < 4; s++) {
        for (let t = 0; t < 4; t++) {
          for (const [k, opts] of [['power', {}], ['sparsam', { mode: 'sparsam' }], ['blind', { detect: false }]]) {
            const r = ptimeline(a, b, s, t, opts);
            assert.deepEqual(r.wrong, [], `${k}: grün falsch`);
            if (r.latency === null) never[k]++;
            else res[k].push(r.latency);
            if (k !== 'power') continue;
            pWrong.push(...r.pWrong);
            if (r.firstShown !== null) shownAt.push(r.firstShown);
            worstTotal = Math.max(worstTotal, worstWindow(r.logTotal));
            worstSparsam = Math.max(worstSparsam, worstWindow(r.logSparsam));
            for (const ep of r.bursts) {
              maxBurst = Math.max(maxBurst, ep.length);
              for (let i = 1; i < ep.length; i++) if (ep[i][0] - ep[i - 1][0] < Math.max(1000, 1.5 * ep[i - 1][1]) - 1) badGap++;
            }
          }
        }
      }
    }
  }
  const st = (v) => ({ median: quantile(v, 0.5), p90: quantile(v, 0.9), n: v.length });
  const info = JSON.stringify({ shown: st(shownAt), power: st(res.power), sparsam: st(res.sparsam), blind: st(res.blind), never, worstTotal, worstSparsam, maxBurst });
  // Gemessen (Kosten wie oben): erste Anzeige von B (gelb) Median 0,84 s, p90 1,4 s (Sparsam zeigt B erst mit der
  // Übernahme); Übernahme Power Median 3,9 s / p90 11,0 s (Sparsam 4,7 / 10,1 s), nie übernommen 160 wie Sparsam;
  // Detektor blind 7,2 s; Gesamtkonto höchstens 5,6 s CPU je 10 s, ohne Burst-Lesungen 2,95 s; Burst höchstens 5.
  assert.deepEqual(pWrong, [], 'P-Grenze: kein grüner Wert von A ab der ersten Lesung nach dem Wechsel');
  assert.ok(shownAt.length === res.power.length + never.power || shownAt.length >= 0.99 * 1760, info);
  assert.ok(quantile(shownAt, 0.5) <= 1200 && quantile(shownAt, 0.9) <= 1800, info);
  assert.ok(quantile(res.power, 0.5) <= 1.2 * quantile(res.sparsam, 0.5), info);
  assert.ok(never.power <= never.sparsam, info);
  assert.ok(worstTotal <= 0.6 * 10_000 + COST.cpu + 3 * COST.tick, info);
  assert.ok(worstSparsam <= 3000 + 3 * COST.tick, info);
  assert.ok(maxBurst <= 5, info);
  assert.equal(badGap, 0, 'Abstand der Burst-Lesungen');
  assert.ok(quantile(res.blind, 0.5) <= 8000, info);
});

test('P28 Live lesen Zeitlinie Power: Werte zählen 1,5–5 s hoch, nie ein Zwischenstand grün (gelb erlaubt)', () => {
  for (const countMs of [1500, 3000, 5000]) {
    let loose = 0;
    for (const a of NAMES) {
      for (const b of NAMES) {
        if (a === b) continue;
        for (const t of [0, 1, 2, 3]) {
          assert.deepEqual(ptimeline(a, b, 0, t, { countMs }).wrong, [], `${countMs} ms: grün falsch`);
          if (countMs === 5000) loose += ptimeline(a, b, 0, t, { countMs, unsafe: true }).wrong.length;
        }
      }
    }
    // Gegenprobe: Zeigte die Vorschau die Zwischenstände grün, fiele es auf (ohne at, also ohne Regel 6, gibt es in
    // Power keine Vorschau; die Gegenprobe ohne Regel 6 steht in P29)
    if (countMs === 5000) assert.ok(loose > 0, 'Gegenprobe: Vorschau grün wäre falsch grün');
  }
});

test('P29 Live lesen Zeitlinie Power: Zwischenstand steht 1,1–2,9 s still, nie grün', () => {
  let loose = 0;
  for (const stepMs of [1100, 1400, 1800, 2400, 2900]) {
    for (const seeFinal of [true, false]) {
      let adopted = 0;
      for (const a of NAMES) {
        for (const b of NAMES) {
          if (a === b) continue;
          for (const t of [0, 2]) {
            const r = ptimeline(a, b, 0, t, { stepMs, seeFinal });
            assert.deepEqual(r.wrong, [], `Stufe ${stepMs} ms, Endwert gesehen ${seeFinal}: grün falsch`);
            if (r.latency !== null) adopted++;
            if (stepMs >= 1800 && t === 0) loose += ptimeline(a, b, 0, t, { stepMs, seeFinal, hold: false }).wrong.length;
          }
        }
      }
      assert.ok(adopted >= 0.9 * NAMES.length * (NAMES.length - 1) * 2, `Stufe ${stepMs}/${seeFinal}: ${adopted} übernommen`);
    }
  }
  assert.ok(loose > 0, 'Gegenprobe: ohne Regel 6 wird ein Zwischenstand grün');
});

test('P31 Live lesen Power: Detektor gibt dauernd Fehlalarm – Bremse greift, Wechsel übernommen', () => {
  const run = (mode) => {
    const sched = new ScanScheduler({ mode });
    const voter = new LiveScanVoter();
    voter.setMode(mode);
    let scan = empty();
    let late = 0;
    let alarms = 0;
    let burstAfter = 0;
    let adoptedB = null;
    let t = 0;
    while (t < 90_000 && adoptedB === null) {
      sched.tick(t, 7);
      const b = t >= 60_000;
      const why = sched.decide(t, { changed: t > 0, steady: true });
      if (why) {
        const r = b ? read({ mass: '6376', scu: '18.39', parts: [part('9.97', 'Ore_Tin', '537'), part('40.66', 'Ore_Iron', '210'), part('49.37', 'inert', '')] }) : read({});
        const changed = why === 'Änderung';
        const burstRead = why === 'folgen' || (changed && sched.burstNext);
        if (burstRead && alarms >= 2 && !b) burstAfter++;
        const same = changed && voter.repeats(r);
        if (same) alarms++;
        if (changed) voter.forgetPair();
        const step = voter.next(r, scan, true, t, t > 0);
        if (step.kind === 'new' || step.kind === 'update' || step.kind === 'preview') scan = structuredClone(step.scan);
        if (b && step.kind === 'new') adoptedB = t + 680 - 60_000;
        const verdict = step.kind === 'none' || step.kind === 'preview' ? step.why : null;
        const open = !same && verdict === 'wartet';
        const p = voter.power;
        sched.read(t + 680, 680, why, { outcome: open ? 'offen' : 'ruhig', panel: true, news: step.kind === 'new' || step.kind === 'update', adopted: step.kind === 'new', same, wall: 680, ...(mode === 'power' ? { more: p.more, greened: p.greened, greenable: p.greenable, fresh: p.fresh } : {}) });
        if (t >= 20_000 && !b) late++;
        t += 680;
      }
      t += sched.nextDelay(t);
    }
    return { late, adoptedB, burstAfter };
  };
  const sp = run('sparsam');
  const pw = run('power');
  const info = JSON.stringify({ sp, pw });
  assert.ok(pw.late <= sp.late + 1 && pw.late <= 13, info);
  assert.equal(pw.burstAfter, 0, `nach zwei Fehlalarmen kein Burst: ${info}`);
  // Mit Regel 6 (at, für Power nötig) kommt B in beiden Modi nach ~16 s (test/live-scan.test.mjs 31 ohne Zeiten: ≤ 11 s)
  assert.ok(pw.adoptedB !== null && pw.adoptedB <= sp.adoptedB, info);
  // Zusatz: 10 min derselbe echte Stein, 5 % der Prüfungen melden zufällig eine Änderung
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const sched = new ScanScheduler({ mode: 'power' });
  const voter = new LiveScanVoter();
  voter.setMode('power');
  const stone = STONES[NAMES[0]];
  let scan = empty();
  const log = [];
  let t = 0;
  let i = 0;
  let ref = null;
  while (t < 600_000) {
    sched.tick(t, 7);
    log.push([t, 7]);
    const changed = ref !== null && rnd() < 0.05;
    const why = sched.decide(t, ref === null ? { changed: null, steady: null } : { changed, steady: true });
    if (why) {
      ref = 1;
      const r = shotRead(stone.shots[i++ % stone.shots.length]);
      const same = voter.repeats(r);
      if (changed && why === 'Änderung') voter.forgetPair();
      const step = voter.next(structuredClone(r), scan, changed, t, changed);
      if (step.kind === 'new' || step.kind === 'update' || step.kind === 'preview') scan = structuredClone(step.scan);
      const verdict = step.kind === 'none' || step.kind === 'preview' ? step.why : null;
      const p = voter.power;
      sched.read(t + 660, 680, why, { outcome: verdict === 'wartet' && !(changed && same) ? 'offen' : Object.keys(scan.marks).length ? 'verbessern' : 'ruhig', panel: true, news: step.kind === 'new' || step.kind === 'update', adopted: step.kind === 'new', same, wall: 660, more: p.more, greened: p.greened, greenable: p.greenable, fresh: p.fresh });
      log.push([t + 660, 680]);
      t += 660;
    }
    t += sched.nextDelay(t);
  }
  const mean = log.reduce((a, [, c]) => a + c, 0) / 600_000;
  const worst = worstWindow(log);
  // Gemessen: 0,23 Kern (Sparsam 0,21), höchstes Fenster 4,3 s. Ohne "gleicher Stein" und die Burst-Bremse ohne
  // Übernahme (livePacing.ts) waren es 0,35 Kern: Jede Meldung lief als Burst bis zur Grenze.
  assert.ok(mean <= 0.25, `Mittel ${mean.toFixed(3)} Kern`);
  assert.ok(worst <= sched.total.cap + 680, `höchstes Fenster ${worst}`);
});

// ---------- Angriffe A1–A6 (Vorbild r0311/impl/adv.mjs), je alle Paare × 1, beide Modi ----------
const RI = /^(resistance|resColor|instability|instColor)$/;
/** Letzte Ziffer eine Stufe vor dem Endwert (Hochzählen: nur die letzte Stelle fehlt noch). */
const oneDigit = (v) => (/\d$/.test(v) ? v.slice(0, -1) + String((Number(v.at(-1)) + 9) % 10) : v);
/** Zwilling von Stein name: Feld k hat den Wert nv, in allen Aufnahmen sicher gelesen (schlimmster Fall). */
function twinOf(name, k, nv) {
  const A = STONES[name];
  const id = `${name}~${k}`;
  STONES[id] ??= { truth: { ...A.truth, [k]: nv }, shots: A.shots.map((sh) => ({ ...sh, vals: { ...sh.vals, [k]: nv }, marks: sh.marks.filter((m) => m !== k) })) };
  return id;
}
const USER_KEYS = ['mass', 'scu', 'parts.0.pct', 'parts.0.quality', 'parts.1.pct'];

/**
 * Live lesen gegen eine Welt: segs [{ from, stone (Name oder null: kein Panel), over: { Feld: Wert }, overMs }] (over:
 * so lange zeigt das Panel diese Werte, sicher gelesen; der Detektor sieht den Umsprung). Detektor wie ptimeline (sieht jede Änderung des
 * Bilds), forced: Zeiten, zu denen er zusätzlich eine Änderung meldet (Kamera). userAt: Nutzer tippt dann das erste gelbe
 * Feld aus USER_KEYS mit dem Wert, den er auf dem Panel sieht. Ergebnis: Stände der Felder (snaps) mit dem Stein, den
 * sie zeigen (id), getippte Eingabe, CPU-Protokoll, Bursts.
 */
function world(segs, { mode, until, userAt = null, forced = [], costMul = 1 }) {
  const sched = new ScanScheduler({ mode });
  const voter = new LiveScanVoter();
  voter.setMode(mode);
  let scan = empty();
  let shownId = null;
  let typed = null;
  const snaps = [];
  const log = [];
  const bursts = [];
  const count = new Map();
  const segAt = (x) => segs.filter((g) => g.from <= x).at(-1);
  const view = (x) => {
    const g = segAt(x);
    const mod = !!g.over && x < g.from + g.overMs;
    return { g, mod, key: g.stone ? g.stone + (mod ? '*' : '') : 'none' };
  };
  const user = (x) => {
    if (typed || userAt === null || x < userAt || !shownId) return;
    const { g } = view(x);
    if (!g.stone) return;
    const truth = STONES[g.stone].truth;
    const k = USER_KEYS.find((f) => scan.marks?.[f] && fieldValue(scan, f) !== undefined && truth[f]);
    if (!k) {
      typed = { none: true };
      return;
    }
    scan = type(voter, scan, k, truth[k]);
    typed = { k, v: truth[k], at: x, id: g.stone };
    snaps.push({ t: x, scan: structuredClone(scan), id: shownId });
  };
  const fq = [...forced];
  let ref = null;
  let prevKey = null;
  let lastPanel = false;
  let now = 0;
  while (now < until) {
    const c = view(now);
    let check = { changed: null, steady: null };
    if (ref !== null) {
      let changed = c.key !== ref;
      if (!changed && fq.length && now >= fq[0]) {
        fq.shift();
        changed = true;
      }
      check = { changed, steady: prevKey !== null && (changed || sched.wantsSteady) ? c.key === prevKey : null };
    }
    prevKey = c.key;
    sched.tick(now, 7);
    log.push([now, 7]);
    const why = sched.decide(now, check);
    if (!why) {
      now += sched.nextDelay(now);
      user(now);
      continue;
    }
    let r = noPanel();
    if (c.g.stone) {
      const st = STONES[c.g.stone];
      const i = count.get(c.g.stone) ?? 0;
      count.set(c.g.stone, i + 1);
      const shot = st.shots[i % st.shots.length];
      // Zwischenwert sicher gelesen (schlimmster Fall)
      r = shotRead(c.mod ? { ...shot, vals: { ...shot.vals, ...c.g.over }, marks: shot.marks.filter((k) => !(k in c.g.over)) } : shot);
    }
    const panel = r.panelFound;
    const wall = (panel ? (lastPanel ? 660 : 950) : 320) * costMul;
    const cpu = (panel ? (lastPanel ? 680 : 1000) : 340) * costMul;
    lastPanel = panel;
    const end = now + wall;
    ref = c.key;
    const reported = check.changed === true;
    const changed = reported && why === 'Änderung';
    const same = voter.repeats(r);
    if (changed) voter.forgetPair();
    if (why === 'folgen' || (why === 'Änderung' && sched.burstNext)) {
      if (why === 'Änderung') bursts.push([]);
      bursts.at(-1).push([now, wall]);
    }
    const step = voter.next(structuredClone(r), scan, check.changed !== false || check.steady === false, now, reported);
    if (step.kind === 'new' || step.kind === 'update' || step.kind === 'preview') {
      scan = structuredClone(step.scan);
      if (step.kind === 'new' || (step.kind === 'preview' && step.fresh)) shownId = c.g.stone;
    }
    snaps.push({ t: end, scan: structuredClone(scan), id: shownId });
    const verdict = step.kind === 'none' || step.kind === 'preview' ? step.why : null;
    const open = !(changed && same) && (verdict === 'wartet' || verdict === 'unklar') && panel;
    const outcome = open ? 'offen' : panel && Object.keys(scan.marks ?? {}).length ? 'verbessern' : 'ruhig';
    const p = voter.power;
    sched.read(end, cpu, why, {
      outcome, panel, news: step.kind === 'new' || step.kind === 'update', adopted: step.kind === 'new', same, wall, pairAt: voter.pairFrom ?? undefined,
      ...(mode === 'power' ? { shown: p.shown, more: p.more, greened: p.greened, greenable: p.greenable, fresh: p.fresh } : {}),
    });
    log.push([end, cpu]);
    now = end + sched.nextDelay(end);
    user(now);
  }
  // Auswertung gegen den Stein auf dem Bild (Panel weg: der zuletzt gezeigte)
  const screenAt = (x) => segs.filter((g) => g.from <= x && g.stone).at(-1)?.stone ?? null;
  const snapAt = (x) => snaps.filter((sn) => sn.t <= x).at(-1) ?? null;
  /** Falsch grüne Felder zur Zeit x: own (Felder zeigen den Stein auf dem Bild), carry (getippt für einen anderen Stein), stale (Felder zeigen noch einen anderen Stein). */
  const bad = (x) => {
    const sn = snapAt(x);
    const scr = screenAt(x);
    if (!sn || !sn.id || !scr) return { own: [], carry: [], stale: [] };
    const own = [];
    const carry = [];
    for (const k of greenWrong(sn.scan, scr)) {
      if (typed && !typed.none && typed.k === k && fieldValue(sn.scan, k) === typed.v && typed.at <= x) {
        if (typed.id !== scr) carry.push(k);
      } else own.push(k);
    }
    return sn.id === scr ? { own, carry, stale: [] } : { own: [], carry: [], stale: [...own, ...carry] };
  };
  return { snaps, typed, log, bursts, bad, snapAt };
}

/** Alle Paare (a, b), a != b, mit fester Folge von Zeiten (statt Zufall). */
const PAIRS = NAMES.flatMap((a) => NAMES.filter((b) => b !== a).map((b) => [a, b]));
const jitter = (i, span) => ((i * 7919) % 1000) / 1000 * span;

test('A1 Eingabe auf A 3 s vor dem Wechsel zu B: nie "fremd grün", vor dem Wechsel nie geändert', () => {
  for (const mode of ['sparsam', 'power']) {
    let carry = 0;
    let replaced = 0;
    PAIRS.forEach(([a, b], i) => {
      const t0 = 25_000 + jitter(i, 5000);
      const w = world([{ from: 0, stone: a }, { from: t0, stone: b }], { mode, until: t0 + 30_000, userAt: t0 - 3000 });
      for (const sn of w.snaps) {
        if (w.bad(sn.t).carry.length) carry++;
        if (w.typed && !w.typed.none && sn.t >= w.typed.at && sn.t < t0) assert.equal(fieldValue(sn.scan, w.typed.k), w.typed.v, `${mode} ${a}->${b}: vor dem Wechsel geändert`);
      }
      if (w.typed && !w.typed.none && fieldValue(w.snaps.at(-1).scan, w.typed.k) !== w.typed.v) replaced++;
    });
    assert.equal(carry, 0, `${mode}: Eingabe von A bei B grün`);
    assert.ok(replaced > 0, `${mode}: B ersetzt die Eingabe zu A (Regel 2), ${replaced}`);
  }
});

test('A2 Masse: eine Ziffer fehlt 3–8 s (Detektor sieht den Umsprung): Power beendet falsches Grün ≤ 2,5 s danach', () => {
  const res = {};
  for (const mode of ['sparsam', 'power']) {
    for (const [lo, hi] of [[3000, 4500], [6000, 8000]]) {
      let runs = 0;
      let longest = 0;
      let at10 = 0;
      let atEnd = 0;
      PAIRS.forEach(([a, b], i) => {
        const t0 = 25_000 + jitter(i, 5000);
        const dur = lo + jitter(i + 3, hi - lo);
        const until = t0 + 30_000;
        const w = world([{ from: 0, stone: a }, { from: t0, stone: b, over: { mass: oneDigit(STONES[b].truth.mass) }, overMs: dur }], { mode, until });
        const wrongAfter = w.snaps.filter((sn) => sn.t >= t0 + dur && w.bad(sn.t).own.some((k) => !RI.test(k)));
        if (wrongAfter.length) {
          runs++;
          longest = Math.max(longest, (w.snaps.find((sn) => sn.t > wrongAfter.at(-1).t)?.t ?? until) - (t0 + dur));
        }
        if (w.bad(t0 + dur + 10_000).own.some((k) => !RI.test(k))) at10++;
        if (w.bad(until - 1).own.some((k) => !RI.test(k))) atEnd++;
      });
      res[`${mode} ${lo}-${hi}`] = { runs, longest, at10, atEnd };
    }
  }
  const info = JSON.stringify(res);
  // Gemessen: 3–4,5 s Power 42 Läufe, danach höchstens 2,1 s, bei 10 s und am Ende 0; Sparsam 39 Läufe, bis 26,5 s, am
  // Ende 36. 6–8 s: Power 4 Läufe bis 1,3 s; Sparsam 85, am Ende 75.
  // Ein Zwischenstand, der länger als PAIR_HOLD_MS steht, wird in beiden Modi grün (bekannte Grenze von Regel 6).
  // Power macht ihn mit der ersten Lesung nach dem Umsprung gelb (P); Sparsam erst mit einem neuen Paar.
  for (const k of ['power 3000-4500', 'power 6000-8000']) {
    assert.ok(res[k].longest <= 2500, info);
    assert.equal(res[k].at10, 0, info);
    assert.equal(res[k].atEnd, 0, info);
  }
  assert.ok(res['power 6000-8000'].runs > 0, `Gegenprobe: der Angriff greift: ${info}`);
});

test('A2b Zwischenstand 1–3 s (Masse, Anteil): nie falsch grün', () => {
  for (const field of ['mass', 'parts.0.pct']) {
    for (const mode of ['sparsam', 'power']) {
      let wrong = 0;
      PAIRS.forEach(([a, b], i) => {
        const t0 = 25_000 + jitter(i, 5000);
        const dur = 1000 + jitter(i + 5, 2000);
        const w = world([{ from: 0, stone: a }, { from: t0, stone: b, over: { [field]: oneDigit(STONES[b].truth[field]) }, overMs: dur }], { mode, until: t0 + 30_000 });
        wrong += w.snaps.filter((sn) => sn.t >= t0 && w.bad(sn.t).own.some((k) => !RI.test(k))).length;
      });
      assert.equal(wrong, 0, `${field} ${mode}`);
    }
  }
});

test('A3 Resistenz-Farbe 3,0–4,5 s falsch, dann richtig: Power beendet die falsche Farbe ≤ 2,5 s nach dem Umsprung', () => {
  const res = {};
  for (const mode of ['sparsam', 'power']) {
    const after = [];
    let atEnd = 0;
    PAIRS.forEach(([a, b], i) => {
      const t0 = 25_000 + jitter(i, 5000);
      const dur = 3000 + jitter(i + 7, 1500);
      const until = t0 + 30_000;
      const flip = STONES[b].truth.resColor === 'white' ? 'green' : 'white';
      const w = world([{ from: 0, stone: a }, { from: t0, stone: b, over: { resColor: flip }, overMs: dur }], { mode, until });
      // Die (3 s und länger stehende) falsche Farbe grün: wie ein stehender Zwischenstand (A2), Regel 6 hält nur bis 3 s
      const flipGreen = (x) => w.bad(x).own.some((k) => k === 'resColor' || k === 'resistance') && fieldValue(w.snapAt(x).scan, 'resColor') === flip;
      const late = w.snaps.filter((sn) => sn.t >= t0 + dur && flipGreen(sn.t));
      if (late.length) after.push((w.snaps.find((sn) => sn.t > late.at(-1).t)?.t ?? until) - (t0 + dur));
      if (flipGreen(until - 1)) atEnd++;
      assert.ok(!w.snaps.some((sn) => sn.t >= t0 && w.bad(sn.t).own.some((k) => !RI.test(k))), `${mode} ${a}->${b}: Zahl falsch grün`);
    });
    res[mode] = { runs: after.length, max: Math.max(0, ...after), atEnd };
  }
  // Gemessen: Power 46 Läufe, danach höchstens 2,1 s (Median 1,4 s), am Ende 0; Sparsam 38 Läufe, bis 26,5 s (Median
  // 9,0 s), am Ende 8. Power zeigt die falsche Farbe öfter (schneller übernommen, noch während sie steht), aber kurz.
  const info = JSON.stringify(res);
  assert.ok(res.power.max <= 2500, info);
  assert.equal(res.power.atEnd, 0, info);
  assert.ok(res.power.atEnd <= res.sparsam.atEnd, info);
});

test('A4 Panel 0,5–3 s weg, dann Zwilling (Masse eine Ziffer anders): Felder hängen am Ende nie am alten Stein', () => {
  const res = {};
  for (const mode of ['sparsam', 'power']) {
    let atEnd = 0;
    NAMES.forEach((a, i) => {
      for (let r = 0; r < 10; r++) {
        const tg = 25_000 + jitter(i * 10 + r, 5000);
        const gap = 500 + jitter(i * 10 + r + 1, 2500);
        const b = twinOf(a, 'mass', oneDigit(STONES[a].truth.mass));
        const w = world([{ from: 0, stone: a }, { from: tg, stone: null }, { from: tg + gap, stone: b }], { mode, until: tg + gap + 30_000 });
        if (w.bad(tg + gap + 30_000 - 1).stale.some((k) => !RI.test(k))) atEnd++;
        assert.ok(!w.snaps.some((sn) => sn.t >= tg + gap && w.bad(sn.t).own.some((k) => !RI.test(k))), `${mode} ${a}: Zahl falsch grün`);
      }
    });
    res[mode] = atEnd;
  }
  // Gemessen mit den Steinen hier: beide 0 (Simulation r0311/impl/adv.mjs mit anderen Aufnahmen: Sparsam 24/330 am Ende,
  // Power 0; die 5 dort gezählten Power-Läufe sind Resistenz von Stein11, siehe A3)
  assert.equal(res.power, 0, JSON.stringify(res));
});

test('A5 Kamera bewegt sich 3× nach einer Eingabe (Meldung ohne neuen Stein): Eingabe bleibt', () => {
  const res = {};
  for (const mode of ['sparsam', 'power']) {
    let typed = 0;
    let lost = 0;
    let green = 0;
    NAMES.forEach((a, i) => {
      for (let r = 0; r < 10; r++) {
        const t0 = 25_000 + jitter(i * 10 + r, 5000);
        const forced = [3000, 9000, 15_000].map((d, j) => t0 + d + jitter(i * 10 + r + j, 2000));
        const w = world([{ from: 0, stone: a }], { mode, until: t0 + 30_000, userAt: t0, forced });
        if (!w.typed || w.typed.none) continue;
        typed++;
        const last = w.snaps.at(-1).scan;
        for (const sn of w.snaps) if (sn.t >= w.typed.at && fieldValue(sn.scan, w.typed.k) !== w.typed.v) lost++;
        if (fieldValue(last, w.typed.k) === w.typed.v && !last.marks?.[w.typed.k]) green++;
        assert.ok(!w.snaps.some((sn) => sn.t >= t0 && w.bad(sn.t).own.some((k) => !RI.test(k))), `${mode} ${a}: Zahl falsch grün`);
      }
    });
    res[mode] = { typed, lost, green };
  }
  const info = JSON.stringify(res);
  assert.equal(res.power.lost, 0, info);
  assert.equal(res.sparsam.lost, 0, info);
  // Gemessen: Sparsam 100/100 am Ende grün, Power 98/110 (getippt wird beim ersten gelben Feld: Power zeigt früher eins).
  // Am Ende grün: Power etwas seltener (eine verrauschte Lesung desselben Steins zeigt eine Vorschau, Regel 5 lässt die
  // Eingabe dann gelb, wenn das Paar sie anders liest; nie verloren, nie falsch grün)
  assert.ok(res.power.green >= 0.85 * res.sparsam.green, info);
});

test('A6 langsamer PC (Kosten × 2,5): kein Burst, Lesungen und CPU wie Sparsam, nie grün falsch', () => {
  let worst = 0;
  let diffReads = 0;
  PAIRS.forEach(([a, b], i) => {
    const t0 = 25_000 + jitter(i, 5000);
    const until = t0 + 30_000;
    const out = {};
    for (const mode of ['sparsam', 'power']) {
      const w = world([{ from: 0, stone: a }, { from: t0, stone: b }], { mode, until, costMul: 2.5 });
      assert.equal(w.bursts.length, 0, `${mode}: kein Burst`);
      assert.ok(!w.snaps.some((sn) => w.bad(sn.t).own.some((k) => !RI.test(k))), `${mode} ${a}->${b}: Zahl falsch grün`);
      out[mode] = w.log.filter(([, c]) => c > 7).length;
      if (mode === 'power') worst = Math.max(worst, worstWindow(w.log));
    }
    diffReads = Math.max(diffReads, Math.abs(out.power - out.sparsam));
  });
  // Gemessen: Lesungen gleich, höchstes Fenster 2,5 s CPU
  assert.ok(diffReads <= 1, `Lesungen Power/Sparsam bis ${diffReads} verschieden`);
  assert.ok(worst <= 3000 + 40 * 7, `höchstes 10-s-Fenster ${worst}`);
});

// ---------- Befunde aus dem Bugtest 0.3.11 (Sicherheit/Logik und UI) ----------
test('BT1 Eingabe eine Ziffer neben der sicheren Lesung (vor dem ersten Stein, in der Vorschau) bleibt, keine zweite Übernahme', () => {
  // Vor dem ersten Stein 8096 getippt, OCR liest 8095 sicher: bis 0.3.11-Bugtest ersetzte das nächste Paar die Eingabe
  // (Regel 2 gegen den eigenen, als "sicher" gemerkten Wert) grün und mit zweiter Kennung
  const v = new LiveScanVoter();
  v.setMode('power');
  let scan = type(v, empty(), 'mass', '8096');
  let s;
  const kinds = [];
  for (let at = 0; at <= 12_000; at += 1000) {
    ({ s, scan } = step(v, scan, read({}), at, at === 0));
    kinds.push(s.kind);
  }
  assert.equal(kinds.filter((k) => k === 'new').length, 1, kinds.join(','));
  assert.equal(scan.mass, '8096');
  assert.equal(scan.marks.mass, 'check', 'Paar liest 8095: gelb');
  // Während der Vorschau von B getippt (6375, OCR 6376)
  const w = powerWithA();
  let ws;
  ({ scan: ws } = step(w.v, w.scan, read(B), 10_000, true));
  ws = type(w.v, ws, 'mass', '6375');
  const wk = [];
  for (let at = 11_000; at <= 22_000; at += 1000) {
    ({ s, scan: ws } = step(w.v, ws, read(B), at));
    wk.push(s.kind);
  }
  assert.equal(wk.filter((k) => k === 'new').length, 1, wk.join(','));
  assert.equal(ws.mass, '6375');
  assert.equal(ws.marks.mass, 'check');
});

test('BT2 kurzer Blick auf Stein B (1–2 Lesungen, andere Zeilenzahl), dann zurück zu A: Stand von A mit Kennung, keine B-Werte', () => {
  for (const n of [1, 2]) {
    const { v, scan: a } = powerWithA();
    let scan = { ...a, ocrSample: 'sA' };
    let s;
    for (let i = 0; i < n; i++) ({ scan } = step(v, scan, read(B), 4000 + i * 1000, i === 0));
    assert.equal(scan.parts.length, 2, 'Vorschau zeigt B');
    scan.ocrSample = 'sB';
    ({ s, scan } = step(v, scan, read({}), 4000 + n * 1000, true));
    assert.equal(s.kind, 'update');
    assert.equal(scan.ocrSample, 'sA');
    assert.equal(scan.parts.length, 3);
    for (let at = 5000 + n * 1000; at < 40_000; at += 1000) ({ scan } = step(v, scan, read({}), at));
    assert.deepEqual(scan, { ...a, ocrSample: 'sA' }, `${n}: nach der Rückkehr wieder ganz A (grün)`);
  }
  // Rückkehr ohne Meldung (Detektor übersieht sie): eine Lesung mit sicherem Anker genügt
  const { v, scan: a } = powerWithA();
  let { scan } = step(v, a, read(B), 4000, true);
  ({ scan } = step(v, scan, read({}), 5000, false));
  assert.equal(scan.parts.length, 3);
  assert.equal(scan.mass, '8095');
});

test('BT3 Fehlalarm auf demselben Stein mit schwacher Lesung: keine Vorschau neu, keine Übernahme, Kennung bleibt; Regel 5 im unklar-Pfad löst die Bremse nicht', () => {
  const { v, scan: a } = powerWithA();
  let scan = { ...a, ocrSample: 'sA' };
  let s;
  const kinds = [];
  for (let at = 4000; at < 64_000; at += 1000) {
    const reported = at % 4000 === 0;
    ({ s, scan } = step(v, scan, read({}, reported ? NUMBERS_A : []), at, reported));
    kinds.push(s.kind + (s.fresh ? '*' : ''));
  }
  assert.ok(!kinds.includes('new') && !kinds.includes('preview*'), kinds.join(','));
  assert.equal(scan.ocrSample, 'sA');
  // Takt: Übernahme mit newRock false (Regel 5 im unklar-Pfad) setzt die Bremse nicht zurück
  for (const newRock of [false, true]) {
    const t = primed();
    burst(t, 2000, { fresh: true, more: false, outcome: 'ruhig' });
    burst(t, 4000, { fresh: true, more: false, outcome: 'ruhig', news: true, adopted: true, newRock });
    t.tick(6000, 7);
    assert.equal(t.decide(6000, ck(true, false)), newRock ? 'Änderung' : null, newRock ? 'Übernahme nach Regel 2: Bremse gelöst' : 'gebremst: kein Burst');
  }
});

test('BT5 slowPc: Mittel der warmen Lesungen, teuerste durch zweitteuerste ersetzt (zweigeteilte Kosten alter Takt, Testrechner bis × 1,2 nie)', () => {
  assert.equal(slowRun(WARM_REAL, 1.2).on, 0, 'Testrechner × 1,2');
  const bi = Array.from({ length: 30 }, (_, i) => (i % 5 < 3 ? 800 : 2000)); // 60 % 0,8 s, 40 % 2,0 s
  assert.ok(slowRun(bi).on >= 20, `zweigeteilt 60/40: ${slowRun(bi).on}/30 (Median: 0)`);
  assert.equal(slowRun([800, 820, 790, 4000, 810, 805, 830, 800, 900, 880]).on, 0, 'ein großer Ausreißer');
});

test('BT6 Umschalten Power -> Sparsam mitten im Burst: Burst-Lesungen zählen danach im Sparsam-Konto', () => {
  const s = primed();
  burst(s, 2000);
  follow(s);
  const used = s.window.used(4000);
  s.setMode('sparsam');
  assert.ok(s.window.used(4000) >= used + 2 * 680 - 1, `${used} -> ${s.window.used(4000)}`);
});

test('BT7 Umschalten auf Sparsam während einer Vorschau: gilt erst nach der Vorschau (keine gelbe Eingabe, keine B-Zeilen, Eingabe zu B bleibt)', () => {
  // a) zurück zu A: Eingabe wieder grün, Zeilen von A
  let { v, scan: a } = powerWithA();
  let scan = type(v, a, 'scu', '31.48');
  ({ scan } = step(v, scan, read(B), 4000, true));
  assert.equal(scan.marks.scu, 'check');
  v.setMode('sparsam');
  assert.equal(v.liveMode, 'power', 'Vorschau läuft noch');
  for (let at = 5000; at < 15_000; at += 1000) ({ scan } = step(v, scan, read({}), at, at === 5000));
  assert.equal(v.liveMode, 'sparsam');
  assert.deepEqual(scan.marks, {});
  assert.equal(scan.parts.length, 3);
  // b) Eingabe während der Vorschau für B, dann Sparsam: das Paar von B behält sie (gelb, Paar liest 6376)
  ({ v, scan: a } = powerWithA());
  ({ scan } = step(v, a, read(B), 4000, true));
  scan = type(v, scan, 'mass', '6375');
  v.setMode('sparsam');
  for (let at = 5000; at < 15_000; at += 1000) ({ scan } = step(v, scan, read(B), at));
  assert.equal(v.liveMode, 'sparsam');
  assert.equal(scan.mass, '6375');
});

test('BT10 Kostenschätzung im Anlauf: mit erst einer oder zwei warmen Messungen mindestens die kalte Lesung', () => {
  const s = new ScanScheduler();
  s.read(2500, 2500, 'nachsehen', { outcome: 'offen', panel: true, news: false, wall: 2500 });
  s.read(15_000, 900, 'entscheiden', { outcome: 'ruhig', panel: true, news: true, adopted: true, wall: 900 });
  assert.equal(s.warmCost, 2500);
  s.read(20_000, 900, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 900 });
  s.read(25_000, 950, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 950 });
  assert.equal(s.warmCost, 950);
});

test('I1 Power: Eingabe in der gelben Phase (auch deutlich anders, über eine zweite Vorschau) wird nie durch die OCR ersetzt', () => {
  for (const typed of ['12.34', '18.38']) {
    const { v, scan: a } = powerWithA();
    let { scan } = step(v, a, read(B, ['scu']), 4000, true);
    scan = type(v, scan, 'scu', typed);
    // Werte zählen noch: zweite Vorschau neu (gemeldet, nicht sicher A)
    ({ scan } = step(v, scan, read({ ...B, mass: '3188' }, ['scu', 'mass']), 5000, true));
    let s;
    const kinds = [];
    for (let at = 6000; at < 20_000; at += 1000) {
      ({ s, scan } = step(v, scan, read(B), at));
      kinds.push(s.kind);
    }
    assert.ok(kinds.includes('new'), kinds.join(','));
    assert.equal(scan.scu, typed, `${typed}: Eingabe bleibt`);
    assert.equal(scan.marks.scu, 'check', `${typed}: gelb (Paar liest 18.39)`);
    assert.equal(scan.mass, '6376');
  }
});

test('I2 Power: Eingabe zum alten Stein wandert nicht auf einen deutlich anderen Stein (Regel 2 wie Sparsam)', () => {
  const { v, scan: a } = powerWithA();
  let scan = type(v, a, 'scu', '99.99');
  ({ scan } = step(v, scan, read(B, ['mass', 'parts.0.pct', 'parts.1.pct', 'parts.0.quality']), 4000, true));
  let s;
  const kinds = [];
  for (let at = 5000; at < 30_000; at += 1000) {
    ({ s, scan } = step(v, scan, read(B, ['mass', 'parts.0.pct', 'parts.1.pct', 'parts.0.quality']), at));
    kinds.push(s.kind === 'none' ? s.why : s.kind);
  }
  assert.equal(scan.scu, '18.39', 'SCU von B');
  assert.equal(kinds.filter((k) => k === 'new').length, 1, kinds.join(','));
  assert.ok(kinds.slice(kinds.indexOf('new') + 1).every((k) => k !== 'unklar'), 'danach kein endloses "unklar"');
  // Sparsam: dasselbe Ergebnis
  const w = new LiveScanVoter();
  let ws = empty();
  for (const at of [0, 1000, 2000, 3000]) {
    const x = w.next(read({}), ws, false, at);
    if (x.kind === 'new') ws = structuredClone(x.scan);
  }
  ws = type(w, ws, 'scu', '99.99');
  for (let at = 4000; at < 30_000; at += 1000) {
    if (at === 4000) w.forgetPair();
    const x = w.next(read(B, ['mass', 'parts.0.pct', 'parts.1.pct', 'parts.0.quality']), ws, at === 4000, at);
    if (x.kind === 'new' || x.kind === 'update') ws = structuredClone(x.scan);
  }
  assert.equal(ws.scu, '18.39');
});

test('M1 Fehlalarm beendet den Burst nur, wenn der Stein schon Grün hat; M2 reset vergisst die Zeit der Änderung', () => {
  let s = primed();
  burst(s, 2000, { same: true, anyGreen: false });
  assert.equal(s.burstInfo.active, true, 'Stein noch ganz gelb: weiterlesen');
  s = primed();
  burst(s, 2000, { same: true, anyGreen: true });
  assert.equal(s.burstInfo.endReason, 'Fehlalarm');
  assert.ok(s.burstInfo.episodeAt !== null);
  s.reset();
  assert.equal(s.burstInfo.episodeAt, null);
});

test('M3/8 Oberfläche: Auswahl ohne „(Test)“ und ohne Hinweistext daneben, Zahlen im Tooltip passen zum Konto', () => {
  const ui = readFileSync(new URL('../src/modules/mining/ui/index.js', import.meta.url), 'utf8');
  assert.ok(!ui.includes('~0,7 Kern'));
  assert.ok(ui.includes('kurz bis ~0,9 Kern, über 10 s höchstens ~0,6'), 'Tooltip am Chip');
  assert.ok(!ui.includes('Power (Test)'));
  assert.ok(!ui.includes('liveModeNote'), 'kein Hinweistext neben der Auswahl (skalierte schlecht)');
  assert.ok(!ui.includes('sobald sie zweimal gleich gelesen sind'));
  assert.ok(ui.includes('scanLive.warning'), 'Warnung, wenn die Einstellung nicht gespeichert wurde');
});
