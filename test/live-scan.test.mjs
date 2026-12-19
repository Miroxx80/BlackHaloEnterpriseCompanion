// Tests für "Live lesen" des Scan-Panels: Abstimmung über aufeinanderfolgende Lesungen (liveScan.ts), Eingaben des
// Nutzers bleiben, Takt und CPU-Konto (livePacing.ts), Änderungsdetektor (panelChange.ts), Zeitlinie bis zur
// Übernahme, echte Steine (stones.json) und der Ablauf in der App mit gefälschtem Bildschirm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pretendGameInFront, startApp } from './helpers/startApp.mjs';
import { clearlyDiffer, LiveScanVoter, PAIR_HOLD_MS, rockChanged, sameRockStrict, stablePair, sureAgree, UNCLEAR_REPLACE } from '../dist/modules/mining/liveScan.js';
import { CpuWindow, DEFAULT_SCAN_PACING, DEFAULT_SCAN_SCHEDULE, ScanScheduler, scanPause, SharedCpu } from '../dist/modules/mining/livePacing.js';
import { ChangeDetector } from '../dist/modules/mining/panelChange.js';
import { PROSPECTOR_1080 } from '../dist/modules/mining/ocr/layout.js';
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

const part = (pct, ore, quality) => ({ pct, ore, quality });
const draft = (o = {}) => ({
  mass: '8095', resistance: '22', resColor: 'white', instability: '17.84', instColor: 'white', scu: '31.48', gadget: '',
  parts: [part('9.97', 'Ore_Tin', '537'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')],
  ...o,
});
const read = (o, marks = [], panelFound = true) => ({ panelFound, draft: draft(o), marks: Object.fromEntries(marks.map((k) => [k, 'check'])) });
const noPanel = () => ({ panelFound: false, draft: draft({ mass: '', scu: '', parts: [part('', '', '')] }), marks: {} });
const empty = () => ({ mass: '', resistance: '', resColor: 'white', instability: '', instColor: 'white', scu: '', gadget: '', parts: [part('', '', '')], marks: {} });

/** Lesungen der Reihe nach geben; Ergebnis wie auf dem Server übernehmen. */
function feed(voter, scan, reads) {
  const steps = [];
  for (const r of reads) {
    const step = voter.next(structuredClone(r), scan);
    if (step.kind === 'new' || step.kind === 'update') scan = structuredClone(step.scan);
    steps.push(step);
  }
  return { scan, steps };
}

test('Live lesen: erst zwei gleiche Lesungen hintereinander, gelb bleibt gelb, kein Panel ändert nichts', () => {
  const v = new LiveScanVoter();
  let scan = empty();
  // Eine Lesung allein: nichts
  let r = feed(v, scan, [read({}, ['mass', 'parts.1.quality'])]);
  assert.equal(r.steps[0].kind, 'none');
  assert.equal(r.steps[0].why, 'wartet');
  // Zweite gleiche Lesung: übernommen, Markierungen wie beim Knopf (Masse in keinem Bild sicher: gelb)
  r = feed(v, r.scan, [read({}, ['mass', 'parts.1.quality'])]);
  assert.equal(r.steps[0].kind, 'new');
  assert.deepEqual(Object.keys(r.scan.marks).sort(), ['mass', 'parts.1.quality']);
  assert.equal(r.scan.mass, '8095');
  scan = r.scan;
  // Kein Panel (Stein verlassen): Felder bleiben stehen
  r = feed(v, scan, [noPanel(), noPanel()]);
  assert.deepEqual(r.steps.map((s) => s.why), ['kein Panel', 'kein Panel']);
  assert.deepEqual(r.scan, scan);
  // Kein Panel dazwischen unterbricht das Paar: eine neue Lesung danach allein ändert nichts
  assert.equal(v.next(read({ mass: '6376', scu: '18.39' }), scan).why, 'wartet');
});

test('Live lesen: Paar nur, wenn sicher gelesene Werte gleich sind (auch Resistenz/Instabilität)', () => {
  assert.equal(stablePair(read({}), read({})), true);
  assert.equal(stablePair(read({}), read({ mass: '8096' })), false, 'Masse sicher verschieden');
  assert.equal(stablePair(read({}, ['mass']), read({ mass: '8895' }, ['mass'])), true, 'gelbe Werte dürfen schwanken');
  assert.equal(stablePair(read({}), read({ resistance: '16', resColor: 'green' })), false, 'Modul dazwischen');
  assert.equal(stablePair(read({}), read({}, [], false)), false);
  // Vergleichsbild im Paar: gelb in der neueren Lesung, in der älteren sicher gleich -> grün
  const v = new LiveScanVoter();
  const { scan } = feed(v, empty(), [read({}, []), read({}, ['mass', 'scu'])]);
  assert.deepEqual(scan.marks, {});
  // In der älteren anders (8895 sicher? dann kein Paar); gelb gleich falsch in beiden: bleibt gelb
  const w = new LiveScanVoter();
  const two = feed(w, empty(), [read({ mass: '8895' }, ['mass']), read({ mass: '8895' }, ['mass'])]);
  assert.deepEqual(two.scan.marks, { mass: 'check' });
});

test('Live lesen: nach einer Änderung (moved) Paar nur mit gleich gelesenen sicheren Werten; Fehlalarm erkennen', () => {
  // Zwei Zwischenstände hochzählender Werte (Einblenden): gelb, wo sie sich widersprechen, sonst sicher gelesen
  const a = read({ mass: '4210', parts: [part('5.00', 'Ore_Tin', '322'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] }, ['mass']);
  const b = read({ mass: '7860', parts: [part('9.10', 'Ore_Tin', '475'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] }, ['mass', 'parts.0.pct']);
  assert.equal(sureAgree(a, b), false, 'Qualität 475 sicher, vorher 322');
  assert.equal(sureAgree(a, read({ mass: '4210' }, ['mass'])), false);
  assert.equal(sureAgree(read({ mass: '8095' }, ['mass']), read({ mass: '8895' }, ['mass'])), true, 'gelbe Werte dürfen schwanken');
  assert.equal(sureAgree(read({}), read({ parts: [part('100', 'inert', '')] })), false, 'andere Zeilen');
  // Bild unverändert: altes Verhalten (stabiles Paar, hier wäre 475 grün geworden); bewegt (moved): kein Paar
  const sure = read({ parts: [part('9.10', 'Ore_Tin', '475'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] }, ['mass']);
  const half = read({ parts: [part('5.00', 'Ore_Tin', '322'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] }, ['mass', 'parts.0.pct', 'parts.0.quality']);
  let v = new LiveScanVoter();
  v.next(structuredClone(half), empty());
  assert.equal(v.next(structuredClone(sure), empty()).kind, 'new', 'ohne moved: Paar (gelb in der älteren)');
  v = new LiveScanVoter();
  v.next(structuredClone(half), empty());
  assert.equal(v.next(structuredClone(sure), empty(), true).why, 'wartet', 'moved: 475 in der älteren nicht gleich gelesen');
  assert.equal(v.next(structuredClone(sure), empty(), true).kind, 'new', 'danach zweimal gleich: Paar');
  // repeats: dieselben sicheren Werte und keine Zahl deutlich anders = Fehlalarm; sonst etwas Neues
  v = new LiveScanVoter();
  assert.equal(v.repeats(read({})), false, 'ohne vorige Lesung');
  v.next(read({}, ['mass']), empty());
  assert.equal(v.repeats(read({}, ['mass'])), true);
  assert.equal(v.repeats(read({ mass: '8895' }, ['mass'])), true, 'eine gelbe Ziffer anders: verlesen');
  assert.equal(v.repeats(read({ mass: '4289' }, ['mass'])), false, 'gelbe Masse deutlich anders: ähnlicher Stein');
  assert.equal(v.repeats(read({ resistance: '16' })), false, 'sicher anders');
  assert.equal(v.repeats(noPanel()), false);
  assert.equal(v.repeats(read({}, ['mass', 'scu', 'parts.0.pct', 'parts.0.quality', 'parts.1.pct', 'parts.1.quality', 'parts.2.pct'])), false, 'keine Zahl sicher');
  v.next(noPanel(), empty());
  assert.equal(v.repeats(noPanel()), true);
});

test('Live lesen: gleicher Stein verbessert nur (gelb -> grün mit sicherem Wert), nie Rückschritt', () => {
  const v = new LiveScanVoter();
  let { scan } = feed(v, empty(), [read({ mass: '895', scu: '' }, ['mass', 'scu']), read({ mass: '895', scu: '' }, ['mass', 'scu'])]);
  assert.equal(scan.mass, '895');
  // Später zweimal sicher 8095: anderer Wert nur, weil beide Bilder ihn sicher lesen; SCU leer -> gelber Vorschlag
  let r = feed(v, scan, [read({ scu: '31.40' }, ['scu']), read({ scu: '31.40' }, ['scu'])]);
  assert.equal(r.steps[1].kind, 'update');
  assert.equal(r.scan.mass, '8095');
  assert.equal(r.scan.marks.mass, undefined);
  assert.equal(r.scan.scu, '31.40');
  assert.equal(r.scan.marks.scu, 'check', 'nur gelb gelesen: bleibt gelb');
  scan = r.scan;
  // Danach wieder schlechter gelesen: nichts wird schlechter (grün bleibt grün, gelber Wert springt nicht)
  r = feed(v, scan, [read({ scu: '31.48' }, ['mass', 'scu', 'parts.0.pct']), read({ scu: '31.48' }, ['mass', 'scu', 'parts.0.pct'])]);
  assert.deepEqual(r.scan, scan);
  // Nur einmal sicher anders gelesen (anderes Bild gelb): bleibt
  r = feed(v, scan, [read({ scu: '31.47' }, ['scu']), read({ scu: '31.48' }, [])]);
  assert.equal(r.scan.scu, '31.40');
  // Zweimal sicher gelesen: grün
  r = feed(v, r.scan, [read({ scu: '31.48' }, []), read({ scu: '31.48' }, [])]);
  assert.equal(r.scan.scu, '31.48');
  assert.equal(r.scan.marks.scu, undefined);
});

test('Live lesen: Resistenz mit Modul nur zusammen mit der Farbe und nur zweimal sicher', () => {
  const v = new LiveScanVoter();
  let { scan } = feed(v, empty(), [read({}), read({})]);
  // Modul an: 16 % grün, aber Farbe im zweiten Bild unsicher -> nichts (sonst "16 % weiß")
  let r = feed(v, scan, [read({ resistance: '16', resColor: 'green' }), read({ resistance: '16', resColor: 'white' }, ['resColor'])]);
  assert.equal(r.scan.resistance, '22');
  assert.equal(r.scan.resColor, 'white');
  r = feed(v, r.scan, [read({ resistance: '16', resColor: 'green' }), read({ resistance: '16', resColor: 'green' })]);
  assert.equal(r.scan.resistance, '16');
  assert.equal(r.scan.resColor, 'green');
  scan = r.scan;
  assert.deepEqual(scan.marks, {});
});

test('Live lesen: grüne Resistenz, die das Panel sicher anders zeigt, wird gelb (auch wenn der neue Wert nur gelb gelesen ist)', () => {
  // Befund 0.3.9: "22 % weiß" grün, das Panel zeigt "16 %" (nur gelb gelesen) grün (Farbe zweimal sicher): blieb ewig grün
  let v = new LiveScanVoter();
  let { scan } = feed(v, empty(), [read({}), read({})]);
  assert.deepEqual(scan.marks, {});
  const mod = read({ resistance: '16', resColor: 'green' }, ['resistance']);
  let r = feed(v, scan, [mod, mod, mod]);
  assert.equal(r.steps[1].kind, 'update');
  assert.deepEqual(r.steps[1].changed.sort(), ['resColor', 'resistance']);
  assert.equal(r.scan.resistance, '22', 'Wert bleibt (nicht sicher gelesen)');
  assert.equal(r.scan.resColor, 'white');
  assert.equal(r.scan.marks.resistance, 'check');
  assert.equal(r.scan.marks.resColor, 'check');
  assert.equal(r.steps[2].kind, 'none', 'schon gelb: nichts mehr');
  // Später zweimal sicher gelesen: Wert und Farbe übernommen, grün
  r = feed(v, r.scan, [read({ resistance: '16', resColor: 'green' }), read({ resistance: '16', resColor: 'green' })]);
  assert.equal(r.scan.resistance, '16');
  assert.equal(r.scan.resColor, 'green');
  assert.deepEqual(r.scan.marks, {});
  // Wert sicher anders, Farbe unsicher: ebenfalls gelb; Instabilität genauso
  v = new LiveScanVoter();
  ({ scan } = feed(v, empty(), [read({}), read({})]));
  r = feed(v, scan, [read({ instability: '12.10' }, ['instColor']), read({ instability: '12.10' }, ['instColor'])]);
  assert.equal(r.scan.instability, '17.84');
  assert.equal(r.scan.marks.instability, 'check');
  assert.equal(r.scan.marks.instColor, 'check');
  assert.equal(r.scan.marks.resistance, undefined, 'Resistenz unverändert grün');
  // Nur in einem Bild anders oder gelb gelesen: bleibt grün (verlesen)
  v = new LiveScanVoter();
  ({ scan } = feed(v, empty(), [read({}), read({})]));
  r = feed(v, scan, [read({ resistance: '16', resColor: 'green' }, ['resistance', 'resColor']), read({ resistance: '16' }, ['resistance'])]);
  assert.deepEqual(r.scan.marks, {});
  // Vom Nutzer getippt: bleibt unberührt
  v = new LiveScanVoter();
  ({ scan } = feed(v, empty(), [read({}), read({})]));
  v.userOps([{ op: 'set', field: 'resistance', value: '22' }], scan.ocrSample);
  r = feed(v, scan, [mod, mod]);
  assert.deepEqual(r.scan.marks, {});
});

test('Live lesen mit Zeiten (Regel 6): ein Paar zählt erst, wenn die Werte seit PAIR_HOLD_MS gleich gelesen werden', () => {
  // Zwei Lesungen kurz hintereinander in dasselbe stehende Bild (Zwischenstand beim Einblenden): noch kein Paar
  const z = read({ mass: '2104', parts: [part('9.97', 'Ore_Tin', '134'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] });
  let v = new LiveScanVoter();
  assert.equal(v.next(structuredClone(z), empty(), false, 10_000).why, 'wartet');
  assert.equal(v.pairFrom, 10_000 + PAIR_HOLD_MS);
  assert.equal(v.next(structuredClone(z), empty(), false, 10_800).why, 'wartet', 'Zwischenstand nach 0,8 s nicht grün');
  // Endwert kommt: neue Kette, wieder PAIR_HOLD_MS
  assert.equal(v.next(read({}), empty(), false, 12_000).why, 'wartet');
  assert.equal(v.pairFrom, 12_000 + PAIR_HOLD_MS);
  assert.equal(v.next(read({}), empty(), false, 12_900).why, 'wartet');
  const step = v.next(read({}), empty(), false, 12_000 + PAIR_HOLD_MS);
  assert.equal(step.kind, 'new');
  assert.equal(step.scan.parts[0].quality, '537');
  // Kette läuft weiter: die nächste gleiche Lesung zählt gleich (Folge-Paare, unklar-Pfad)
  assert.notEqual(v.next(read({}), step.scan, false, 15_800).why, 'wartet');
  // Kein Panel oder Paar vergessen (Änderung): neue Kette
  v.next(noPanel(), step.scan, false, 16_000);
  assert.equal(v.pairFrom, null);
  v.next(read({}), step.scan, false, 17_000);
  v.forgetPair();
  assert.equal(v.pairFrom, null);
  // Je Feld: Die Kette läuft über eine gelb gelesene Masse weiter (kein Widerspruch sicherer Werte), grün wird die Masse
  // aber erst, wenn sie seit PAIR_HOLD_MS so gelesen wird
  v = new LiveScanVoter();
  v.next(read({ mass: '6009' }, ['mass']), empty(), false, 20_000);
  v.next(read({ mass: '9014' }), empty(), false, 21_500);
  let r = v.next(read({ mass: '9014' }), empty(), false, 23_100);
  assert.equal(r.kind, 'new');
  assert.equal(r.scan.mass, '9014');
  assert.equal(r.scan.marks.mass, 'check', 'erst 1,6 s so gelesen: gelb');
  assert.equal(r.scan.marks.scu, undefined, 'seit 3,1 s gleich: grün');
  r = v.next(read({ mass: '9014' }), r.scan, false, 24_600);
  assert.equal(r.kind, 'update');
  assert.equal(r.scan.marks.mass, undefined, 'seit 3,1 s gleich: grün');
  // Ohne Zeit (nur Tests der übrigen Regeln): wie bisher gleich beim zweiten Bild
  v = new LiveScanVoter();
  v.next(structuredClone(z), empty());
  assert.equal(v.next(structuredClone(z), empty()).kind, 'new');
});

test('Live lesen: getippte, gewählte und bestätigte Felder bleiben für diesen Stein unberührt', () => {
  const v = new LiveScanVoter();
  let { scan } = feed(v, empty(), [read({ mass: '895' }, ['mass', 'parts.1.quality']), read({ mass: '895' }, ['mass', 'parts.1.quality'])]);
  // Nutzer tippt die Masse (Befehl über POST /scan)
  scan = { ...scan, mass: '8059', marks: { 'parts.1.quality': 'check' } };
  v.userOps([{ op: 'set', field: 'mass', value: '8059' }], 'x');
  // Qualität auf einem anderen Weg geändert (ohne userOps): wird am Unterschied erkannt
  scan.parts[1].quality = '650';
  delete scan.marks['parts.1.quality'];
  const r = feed(v, scan, [read({}), read({})]);
  assert.equal(r.scan.mass, '8059', 'getippt');
  assert.equal(r.scan.parts[1].quality, '650', 'geändert');
  // "Alles geprüft": danach ändert sich für diesen Stein nichts mehr, auch kein gelbes Feld
  const w = new LiveScanVoter();
  const a = feed(w, empty(), [read({}, ['scu']), read({}, ['scu'])]);
  assert.equal(a.scan.marks.scu, 'check');
  w.userOps([{ op: 'unmark', sample: 's1' }], 's1');
  const confirmed = { ...a.scan, marks: {} };
  const b = feed(w, confirmed, [read({ scu: '31.40' }), read({ scu: '31.40' })]);
  assert.equal(b.scan.scu, '31.48');
  assert.ok(b.steps.every((s) => s.kind === 'none'));
  // Bestätigung für einen anderen Scan zählt nicht
  const x = new LiveScanVoter();
  x.userOps([{ op: 'unmark', sample: 'alt' }], 'neu');
  assert.equal(x.touched.all, false);
  // Zeilen geändert: Zusammensetzung gehört dem Nutzer
  x.userOps([{ op: 'addPart' }]);
  assert.equal(x.touched.rows, true);
  // Leeren: von vorn
  x.userOps([{ op: 'reset' }, { op: 'set', field: 'scu', value: '3' }]);
  assert.equal(x.touched.rows, false);
  assert.deepEqual([...x.touched.fields], ['scu']);
});

test('Live lesen: neuer Stein ersetzt (auch Eingaben zum alten), verlesene Ziffern zählen nicht als Wechsel', () => {
  assert.equal(clearlyDiffer('8095', '8895'), false, 'eine Ziffer');
  assert.equal(clearlyDiffer('44264', '20947'), true);
  assert.equal(clearlyDiffer('2119', '21188'), false, 'Ziffer verloren');
  assert.equal(clearlyDiffer('21', '21188'), false);
  assert.equal(clearlyDiffer('31193', '7479'), true);
  assert.equal(clearlyDiffer('8', '68.67'), false);
  assert.equal(clearlyDiffer('', '1234'), false);
  const rock = read({}, ['mass']);
  // Sicher gelesen und verschieden: sicher ein anderer Stein
  assert.equal(rockChanged(read({}), read({ scu: '18.39' }), read({ scu: '18.39' })), true);
  // Gelb, aber zwei Zahlen in beiden Bildern gleich und deutlich anders
  assert.equal(rockChanged(rock, read({ mass: '6376', scu: '18.39' }, ['mass', 'scu']), read({ mass: '6376', scu: '18.39' }, ['mass', 'scu'])), true);
  // Nur eine deutlich andere Zahl: unklar, kein Wechsel
  assert.equal(rockChanged(rock, read({ mass: '6376' }, ['mass']), read({ mass: '6376' }, ['mass'])), false);
  // Stein 1: 8095 zweimal als 8895 gelesen (gelb): kein Wechsel
  assert.equal(rockChanged(rock, read({ mass: '8895' }, ['mass']), read({ mass: '8895' }, ['mass'])), false);

  const v = new LiveScanVoter();
  let { scan } = feed(v, empty(), [read({}, ['mass']), read({}, ['mass'])]);
  v.userOps([{ op: 'set', field: 'mass', value: '8095' }]);
  scan = { ...scan, mass: '8095', marks: {} };
  const next = { mass: '6376', scu: '18.39', parts: [part('5.99', 'Ore_Iron', '521'), part('94.01', 'inert', '')] };
  const r = feed(v, scan, [read(next, ['mass']), read(next, ['mass'])]);
  assert.equal(r.steps[1].kind, 'new');
  assert.equal(r.scan.mass, '6376');
  assert.equal(r.scan.marks.mass, 'check', 'neuer Stein: wie beim Knopf');
  assert.equal(r.scan.parts.length, 2);
  assert.equal(v.touched.fields.size, 0, 'Eingaben gehörten zum alten Stein');
});

test('Live lesen: unklarer Stein ersetzt nur ohne Eingaben, und nur nach wiederholten Paaren', () => {
  // Gemeinsam nur "Inert" (kein Zahlenanker), Erze ungelesen, eine Zahl deutlich anders (Masse): nicht sicher derselbe,
  // nicht sicher ein anderer Stein (dafür bräuchte es zwei)
  const unclear = { mass: '7479', parts: [part('9.97', '', ''), part('40.66', '', ''), part('49.37', 'inert', '')] };
  const marks = ['mass', 'scu', 'parts.0.pct', 'parts.1.pct', 'parts.2.pct', 'parts.0.ore', 'parts.1.ore', 'parts.0.quality', 'parts.1.quality'];
  const make = () => {
    const v = new LiveScanVoter();
    return { v, ...feed(v, empty(), [read({}), read({})]) };
  };
  assert.equal(sameRockStrict(read({}), read(unclear, marks), read(unclear, marks)), false);
  assert.equal(rockChanged(read({}), read(unclear, marks), read(unclear, marks)), false);
  // Ohne Eingaben: nach UNCLEAR_REPLACE stabilen Paaren ersetzt
  const a = make();
  const seq = Array.from({ length: UNCLEAR_REPLACE + 1 }, () => read(unclear, marks));
  const ra = feed(a.v, a.scan, seq);
  assert.equal(ra.steps.at(-1).kind, 'new');
  assert.equal(ra.scan.mass, '7479');
  // Mit Eingabe: bleibt (lieber zu lange alt als eine Eingabe verlieren)
  const b = make();
  b.v.userOps([{ op: 'set', field: 'gadget', value: '' }]);
  const rb = feed(b.v, b.scan, [...seq, ...seq]);
  assert.ok(rb.steps.every((s) => s.kind === 'none'));
  assert.equal(rb.scan.mass, '8095');
  // Kein Hinweis auf einen anderen Stein, nur kein sicherer Zahlenanker (schwächere Lesung desselben Steins): bleibt
  const c = make();
  const weak = read({ parts: [part('9.97', '', ''), part('40.66', '', ''), part('49.37', 'inert', '')] }, marks);
  const rc = feed(c.v, c.scan, [weak, weak, weak, weak]);
  assert.ok(rc.steps.every((s) => s.kind === 'none'));
  assert.equal(rc.scan.parts[0].ore, 'Ore_Tin');
});

test('Live lesen: erster Stein nach dem Leeren behält, was der Nutzer schon eingetragen hat', () => {
  const v = new LiveScanVoter();
  v.userOps([{ op: 'reset' }, { op: 'set', field: 'mass', value: '8090' }]);
  const typed = { ...empty(), mass: '8090' };
  const r = feed(v, typed, [read({}, ['scu']), read({}, ['scu'])]);
  assert.equal(r.steps[1].kind, 'new');
  assert.equal(r.scan.mass, '8090', 'getippt bleibt');
  // Das Paar liest sicher 8095 (eine Ziffer anders, kein klarer Steinwechsel): Eingabe bleibt, aber gelb zum Prüfen
  assert.equal(r.scan.marks.mass, 'check', 'nicht bestätigt: gelb');
  assert.equal(r.scan.scu, '31.48');
  // ... und bleibt auch bei späteren Lesungen desselben Steins
  const later = feed(v, r.scan, [read({}), read({})]);
  assert.equal(later.scan.mass, '8090');
  assert.equal(later.scan.marks.scu, undefined, 'SCU jetzt sicher');
  // Getippt und vom Paar genauso gelesen: grün
  const w = new LiveScanVoter();
  w.userOps([{ op: 'reset' }, { op: 'set', field: 'mass', value: '8095' }]);
  const same = feed(w, { ...empty(), mass: '8095' }, [read({}, ['mass']), read({}, ['mass'])]);
  assert.equal(same.scan.mass, '8095');
  assert.equal(same.scan.marks.mass, undefined, 'vom Paar bestätigt');
});

test('Live lesen: Eingaben vor dem ersten Stein, die zu einem anderen Stein gehören, werden ersetzt (nie grün falsch)', () => {
  const rockA = draft();
  const rockB = { mass: '21188', resistance: '35', instability: '4.12', scu: '62.10', parts: [part('22.50', 'Ore_Tin', '410'), part('30.11', 'Ore_Copper', '780'), part('47.39', 'inert', '')] };
  const typedOps = [
    ...['mass', 'resistance', 'instability', 'scu'].map((f) => ({ op: 'set', field: f, value: rockA[f] })),
    ...[0, 1].flatMap((i) => [{ op: 'part', index: i, field: 'pct', value: rockA.parts[i].pct }, { op: 'part', index: i, field: 'quality', value: rockA.parts[i].quality }]),
  ];
  const keys = ['mass', 'resistance', 'instability', 'scu', 'parts.0.pct', 'parts.0.quality', 'parts.1.pct', 'parts.1.quality', 'parts.2.pct'];
  for (const confirm of [false, true]) {
    const v = new LiveScanVoter();
    v.userOps([...typedOps, ...(confirm ? [{ op: 'unmark' }] : [])]);
    const r = feed(v, { ...structuredClone(rockA), marks: {} }, [read(rockB), read(rockB)]);
    assert.equal(r.steps[1].kind, 'new', confirm ? 'auch nach "Alles geprüft"' : 'getippt');
    const wrongGreen = keys.filter((k) => !r.scan.marks[k] && fieldValue(r.scan, k) !== fieldValue(draft(rockB), k));
    assert.deepEqual(wrongGreen, [], 'kein falscher Wert grün');
    assert.equal(r.scan.mass, '21188');
    assert.equal(v.touched.fields.size, 0, 'Eingaben gehörten zum alten Stein');
  }
  // Paar liest nichts sicher, was den Eingaben widerspricht: Eingaben bleiben, aber nicht bestätigte gelb
  const w = new LiveScanVoter();
  w.userOps([{ op: 'set', field: 'mass', value: '8095' }, { op: 'set', field: 'scu', value: '30.00' }]);
  const r = feed(w, { ...empty(), mass: '8095', scu: '30.00' }, [read({}, ['scu']), read({}, ['scu'])]);
  assert.equal(r.scan.mass, '8095');
  assert.equal(r.scan.marks.mass, undefined, 'bestätigt');
  assert.equal(r.scan.scu, '30.00');
  assert.equal(r.scan.marks.scu, 'check', 'Paar liest anders (unsicher): gelb');
  // "Alles geprüft" und das Paar liest einen Wert sicher leicht anders: bleibt, wird aber gelb
  const x = new LiveScanVoter();
  x.userOps([{ op: 'unmark' }]);
  const c = feed(x, { ...draft({ scu: '31.40' }), marks: {} }, [read({}), read({})]);
  assert.equal(c.steps[1].kind, 'update');
  assert.equal(c.scan.scu, '31.40');
  assert.equal(c.scan.marks.scu, 'check');
  assert.equal(c.scan.marks.mass, undefined);
});

/**
 * Live-Folgen an echten Steinen: Stein A (4 Bilder), kein Panel, Stein B (4 Bilder), über alle Drehungen der
 * Reihenfolgen. withEdit: Der Nutzer korrigiert nach der ersten Übernahme ein gelbes Feld von Stein A von Hand.
 */
function simulateStones(withEdit) {
  const stones = loadStones();
  const names = Object.keys(stones);
  const rot = (a, s) => a.map((_, i) => a[(i + s) % a.length]);
  const out = { wrong: new Set(), switched: 0, changes: 0, sameRockNew: 0, editLost: 0 };
  for (const a of names) {
    for (const b of names) {
      for (let s = 0; s < 4; s++) {
        for (let t = 0; t < 4; t++) {
          const v = new LiveScanVoter();
          let scan = empty();
          let rock = null;
          let edited = null;
          const seq = [...rot(stones[a].shots, s).map((x) => [shotRead(x), a]), ...(a === b ? [] : [[noPanel(), null], ...rot(stones[b].shots, t).map((x) => [shotRead(x), b])])];
          for (const [r, name] of seq) {
            const step = v.next(structuredClone(r), scan);
            if (step.kind === 'new') {
              if (rock === a && name === a) out.sameRockNew++;
              rock = name;
              edited = null;
              scan = structuredClone(step.scan);
              const k = Object.keys(scan.marks).find((m) => fieldValue(scan, m) !== undefined && stones[name].truth[m] !== undefined);
              if (withEdit && name === a && k) {
                const val = stones[a].truth[k];
                const [, i, f] = k.split('.');
                const op = k.startsWith('parts.') ? { op: 'part', index: Number(i), field: f, value: val } : { op: 'set', field: k, value: val };
                v.userOps([op], 'x');
                if (op.op === 'part') scan.parts[op.index][op.field] = val;
                else scan[k] = val;
                delete scan.marks[k];
                edited = [k, val];
              }
            } else if (step.kind === 'update') scan = structuredClone(step.scan);
            if (edited && rock === a && fieldValue(scan, edited[0]) !== edited[1]) out.editLost++;
            if (!rock) continue;
            for (const k of Object.keys(stones[rock].truth)) {
              const val = fieldValue(scan, k);
              if (scan.marks?.[k] || val === undefined || val === '') continue;
              if (!matchesTruth(stones[rock].truth, k, val)) out.wrong.add(`${a}->${b} ${s}/${t}: ${rock} ${k}=${val}`);
            }
          }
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

test('Live lesen an 11 echten Steinen (je 4 Bilder, alle Reihenfolgen, Stein A dann B): kein falscher Wert grün', () => {
  // Die Einzelbilder selbst haben 8 sicher gelesene Werte, die nicht zur Wahrheit passen (Modul zwischen den Bildern:
  // Resistenz/Farbe; ein Erz). Sie landen in keinem stabilen Paar und damit nie grün in den Feldern.
  const free = simulateStones(false);
  assert.deepEqual([...free.wrong], []);
  assert.equal(free.sameRockNew, 0, 'derselbe Stein nie neu übernommen');
  // Wechsel innerhalb von 4 Bildern von B erkannt, sonst bleibt der alte Stein (gelb zu prüfen). Gemessen 1532/1760.
  assert.ok(free.switched / free.changes > 0.85, `Steinwechsel ${free.switched}/${free.changes}`);
  // Mit einer Eingabe zum Stein A: nie überschrieben; gewechselt wird nur bei sicherem Hinweis. Gemessen 1212/1760.
  const edit = simulateStones(true);
  assert.deepEqual([...edit.wrong], []);
  assert.equal(edit.editLost, 0, 'Eingabe zum aktuellen Stein nie überschrieben');
  assert.equal(edit.sameRockNew, 0);
  assert.ok(edit.switched / edit.changes > 0.65, `Steinwechsel ${edit.switched}/${edit.changes}`);
});

test('Takt von Live lesen: Ziel je Lage, CPU-Grenze, Screenshot und Fehler bremsen', () => {
  const o = DEFAULT_SCAN_PACING;
  assert.equal(scanPause('liest', 100, 50), o.readingMs - 100);
  assert.equal(scanPause('übernommen', 100, 50), o.stableMs - 100);
  assert.equal(scanPause('kein Panel', 100, 50), o.idleMs - 100);
  // 0,8 s CPU je Lesung bei 0,3 Kern: 2,67 s Abstand
  assert.equal(scanPause('liest', 800, 800), Math.round(800 / o.cpuShare - 800));
  assert.equal(scanPause('liest', 2000, 10), o.minPauseMs);
  assert.ok(scanPause('liest', 200, 10, o, true) >= 1500, 'Screenshot');
  assert.ok(scanPause('liest', 200, 10, o, false, 3) >= 2400, 'Fehler');
  assert.ok(scanPause('liest', 200, 10, o, false, 20) <= 5000);
});

test('CPU-Konto: gleitendes Fenster, verbucht beim Ende, zulassen nur mit Platz', () => {
  const w = new CpuWindow(10_000, 0.3);
  assert.equal(w.cap, 3000);
  assert.ok(w.fits(0, 3000));
  assert.ok(!w.fits(0, 3001));
  w.add(1000, 1000);
  w.add(2000, 1500);
  assert.equal(w.used(2000), 2500);
  assert.ok(w.fits(2000, 500));
  assert.ok(!w.fits(2000, 400, 200), 'Reserve zählt mit');
  // Arbeit, die vor now - 10 s endete, zählt nicht mehr (genau 10 s: auch nicht)
  assert.equal(w.used(11_000), 1500);
  assert.equal(w.used(12_000), 0);
  w.add(12_500, -5);
  assert.equal(w.used(12_500), 0, 'negative CPU (Messfehler) zählt als 0');
});

test('Takt mit Änderungsdetektor: wann gelesen wird (entscheiden, Änderung, verbessern, nachsehen)', () => {
  const o = DEFAULT_SCAN_SCHEDULE;
  const none = { changed: false, steady: null };
  // Frisch (Start, nach Pause): gleich lesen
  let s = new ScanScheduler();
  assert.equal(s.decide(0, { changed: null, steady: null }), 'nachsehen');
  s.read(700, 400, 'nachsehen', { outcome: 'offen', panel: true, news: true });
  assert.ok(s.wantsSteady);
  // Abstimmung offen: nach der Mindestpause gleich, aber nicht in ein Bild, das sich gerade bewegt
  assert.equal(s.nextDelay(700), o.minPauseMs);
  assert.equal(s.decide(700 + o.minPauseMs - 1, { changed: false, steady: true }), null);
  assert.equal(s.decide(700 + o.minPauseMs, { changed: true, steady: false }), null);
  assert.equal(s.decide(700 + o.minPauseMs + 250, { changed: true, steady: true }), 'entscheiden');
  // ... oder spätestens nach settleMaxMs (HUD wackelt dauernd)
  assert.equal(s.decide(700 + o.settleMaxMs, { changed: true, steady: false }), 'entscheiden');
  s.read(2400, 400, 'entscheiden', { outcome: 'ruhig', panel: true, news: true });
  assert.ok(!s.wantsSteady);
  // Ruhig und gleich: keine Lesung bis blindMs ("nachsehen")
  for (let t = 2650; t < 2400 + o.blindMs; t += 250) assert.equal(s.decide(t, none), null, `t=${t}`);
  assert.equal(s.decide(2400 + o.blindMs, none), 'nachsehen');
  // Änderung: erst, wenn das Bild eine Prüfung lang stillsteht (zählende Werte)
  s = new ScanScheduler();
  s.read(700, 650, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  assert.equal(s.decide(1000, { changed: true, steady: false }), null);
  assert.equal(s.decide(1250, { changed: true, steady: false }), null);
  assert.equal(s.decide(1500, { changed: true, steady: true }), 'Änderung');
  // Änderung wieder weg (Einblendung vorbei): nicht lesen
  s = new ScanScheduler();
  s.read(700, 650, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  assert.equal(s.decide(1000, { changed: true, steady: false }), null);
  assert.equal(s.decide(1250, { changed: false, steady: null }), null);
  // Gelbe Felder: nach improveMs nochmal, nach improveIdle Lesungen ohne Neues nicht mehr
  s = new ScanScheduler();
  s.read(700, 400, 'nachsehen', { outcome: 'verbessern', panel: true, news: true });
  assert.equal(s.decide(700 + o.improveMs - 250, none), null);
  let t = 700 + o.improveMs;
  for (let i = 0; i < o.improveIdle; i++) {
    assert.equal(s.decide(t, none), 'verbessern', `Runde ${i}`);
    s.read(t + 700, 400, 'verbessern', { outcome: 'verbessern', panel: true, news: false });
    t += 700 + o.improveMs;
  }
  assert.equal(s.decide(t, none), null, 'Verbessern bringt nichts mehr');
  // reset (pausiert, Live neu an): wieder frisch, das Konto bleibt
  s.reset();
  assert.equal(s.decide(t, { changed: null, steady: null }), 'nachsehen');
  assert.ok(s.window.used(t) > 0);
});

test('Takt mit Änderungsdetektor: Konto hält jedes 10-s-Fenster, Reserven und Fehlalarme', () => {
  const o = DEFAULT_SCAN_SCHEDULE;
  // Volles Konto: auch "entscheiden" wartet (ein Paar passt hinein, also nie im alten Takt)
  let s = new ScanScheduler();
  s.read(500, 950, 'nachsehen', { outcome: 'offen', panel: true, news: false, wall: 950 });
  s.read(1500, 950, 'entscheiden', { outcome: 'offen', panel: true, news: false, wall: 950 });
  s.read(2500, 950, 'entscheiden', { outcome: 'offen', panel: true, news: false, wall: 950 });
  assert.equal(s.decide(3000, { changed: false, steady: true }), null);
  assert.equal(s.decide(10_499, { changed: false, steady: true }), null);
  assert.equal(s.decide(10_500, { changed: false, steady: true }), 'entscheiden');
  // "verbessern" und "nachsehen" lassen Platz für improveReserve/blindReserve Lesungen, "Änderung" nicht
  s = new ScanScheduler();
  s.read(500, 700, 'nachsehen', { outcome: 'verbessern', panel: true, news: true });
  s.read(1300, 700, 'verbessern', { outcome: 'verbessern', panel: true, news: true });
  assert.equal(s.decide(1300 + o.improveMs, { changed: false, steady: null }), null, 'kein Platz für drei Lesungen danach');
  assert.equal(s.decide(1300 + o.improveMs, { changed: true, steady: true }), 'Änderung');
  // Nach einer Änderung changeReads Lesungen hintereinander (fast gleicher Stein: unklar-Pfad), auch wenn die
  // Abstimmung "gleich" sagt; Schluss bei Übernahme oder ohne Panel
  s = new ScanScheduler();
  s.read(500, 500, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  s.read(1500, 500, 'Änderung', { outcome: 'ruhig', panel: true, news: false });
  for (let i = 1; i < o.changeReads; i++) {
    assert.ok(s.wantsSteady, `Folge ${i}`);
    assert.equal(s.decide(1500 + 1000 * i - 500 + o.minPauseMs, { changed: false, steady: true }), 'entscheiden', `Folge ${i}`);
    s.read(1500 + 1000 * i, 500, 'entscheiden', { outcome: 'ruhig', panel: true, news: false });
  }
  assert.ok(!s.wantsSteady, 'danach Schluss');
  s = new ScanScheduler();
  s.read(500, 500, 'Änderung', { outcome: 'ruhig', panel: true, news: true, adopted: true });
  assert.ok(!s.wantsSteady, 'übernommen: keine Folge-Lesungen');
  s = new ScanScheduler();
  s.read(500, 500, 'Änderung', { outcome: 'ruhig', panel: false, news: false });
  assert.ok(!s.wantsSteady, 'kein Panel: keine Folge-Lesungen');
  // Ohne Anlass vor blindMaxMs erst, wenn danach noch blindReserve Lesungen passen (Wechsel zu einem unklaren Stein);
  // Prüfungen zählen dabei nur einmal (was von ihnen schon im Fenster liegt, gehört zu ihrem Teil)
  s = new ScanScheduler({ blindMaxMs: Infinity });
  for (let x = 0; x <= 1500; x += 250) s.tick(x, 7);
  s.read(700, 650, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  s.read(1500, 650, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  let t = 1500;
  let first = null;
  while (first === null && t < 30_000) {
    t += s.nextDelay(t);
    s.tick(t, 7);
    if (s.decide(t, { changed: false, steady: null })) first = t;
  }
  assert.equal(first, 11_650, 'erste Prüfung, nachdem beide Lesungen aus dem Fenster sind');
  // Ohne Anlass spätestens nach blindMaxMs, wenn danach noch Platz für eine Lesung bleibt (die erste eines Wechsels)
  s = new ScanScheduler();
  for (let x = 0; x <= 1500; x += 250) s.tick(x, 7);
  s.read(700, 680, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  s.read(1500, 680, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  t = 1500;
  first = null;
  while (first === null && t < 30_000) {
    t += s.nextDelay(t);
    s.tick(t, 7);
    if (s.decide(t, { changed: false, steady: null })) first = t;
  }
  assert.ok(first >= 1500 + o.blindMaxMs && first <= 1500 + o.blindMaxMs + 250, `nachsehen nach ${first - 1500} ms (Lesung 0,68 s)`);
  // Teure Lesung (1,4 s kalt: die Reserve passt nie; 4 s: teurer als das ganze Fenster): sobald das Konto Platz hat
  // (4 s: alter Takt, cpu / 0,3), nie erst nach 30 s wie in der ersten Fassung von Mining 0.3.1
  for (const [cpu, at] of [[1400, 700 + 10_000], [4000, Math.ceil(700 + 4000 / 0.3)]]) {
    s = new ScanScheduler();
    s.read(700, cpu, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
    assert.equal(s.decide(at - 1, { changed: false, steady: null }), null, `${cpu}`);
    assert.equal(s.decide(at, { changed: false, steady: null }), 'nachsehen', `${cpu}`);
  }
  // Fehlalarme: Liest die Lesung wegen "Änderung" dasselbe wie die davor (same), keine Folge-Lesungen; nach falseAlarms
  // davon lässt "Änderung" Platz für alarmReserve Lesungen (das Paar eines echten Wechsels)
  s = new ScanScheduler();
  s.read(700, 700, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  t = 1000;
  for (let i = 0; i < o.falseAlarms; i++) {
    assert.equal(s.decide(t, { changed: true, steady: true }), 'Änderung', `Fehlalarm ${i}`);
    s.read(t + 700, 700, 'Änderung', { outcome: 'ruhig', panel: true, news: false, same: true });
    assert.ok(!s.wantsSteady, 'Fehlalarm: keine Folge-Lesungen');
    t += 1000;
  }
  assert.equal(s.decide(t, { changed: true, steady: true }), null, 'Fehlalarme: Platz für einen Wechsel bleibt');
  t += 1000;
  assert.equal(s.decide(10_700 + 1, { changed: true, steady: true }), 'Änderung', 'mit Platz für das Paar wieder');
  s.read(11_400, 700, 'Änderung', { outcome: 'offen', panel: true, news: false });
  assert.ok(s.wantsSteady, 'gebremst: noch die zweite Lesung des Paars');
  s.read(12_200, 700, 'entscheiden', { outcome: 'ruhig', panel: true, news: true, adopted: true });
  assert.ok(!s.wantsSteady);
  // Ein Wechsel mit Neuem hebt die Bremse auf: wieder ohne Reserve und mit changeReads Lesungen
  s.read(13_000, 700, 'Änderung', { outcome: 'offen', panel: true, news: false });
  for (let i = 1; i < o.changeReads; i++) {
    assert.ok(s.wantsSteady, `Folge ${i}`);
    s.read(13_000 + 800 * i, 700, 'entscheiden', { outcome: 'ruhig', panel: true, news: false });
  }
  assert.ok(!s.wantsSteady);
  // Fehlalarm auch über mehrere Lesungen: Änderung, deren Lesungen bis zur Entscheidung nichts in die Felder bringen
  s = new ScanScheduler();
  s.read(700, 500, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  t = 1000;
  for (let i = 0; i < o.falseAlarms; i++) {
    s.read((t += 600), 500, 'Änderung', { outcome: 'offen', panel: true, news: false });
    while (s.wantsSteady) s.read((t += 600), 500, 'entscheiden', { outcome: 'ruhig', panel: true, news: false });
  }
  s.read((t += 600), 500, 'Änderung', { outcome: 'offen', panel: true, news: false });
  s.read((t += 600), 500, 'entscheiden', { outcome: 'ruhig', panel: true, news: false });
  assert.ok(!s.wantsSteady, `nach ${o.falseAlarms} Fehlalarmen nur noch ${o.alarmReserve} Folge-Lesung`);
  // Die Schätzung ist die teuerste der letzten Lesungen mit Panel (lieber zu hoch), getrennt nach warm (Lesung davor
  // fand ein Panel: index.ts liest mit der gemerkten Lage) und kalt (volle Suche, teurer)
  s = new ScanScheduler();
  assert.equal(s.cost, o.firstCostMs);
  for (const c of [1000, 600, 900, 500]) s.read(0, c, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  assert.equal(s.cost, 900, 'warm');
  s.read(0, 250, 'nachsehen', { outcome: 'ruhig', panel: false, news: false });
  assert.equal(s.cost, 1000, 'kalt');
  s.read(0, 1100, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  assert.equal(s.cost, 900, 'warm');
  for (let i = 0; i < o.costMemory; i++) s.read(0, 640, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  assert.equal(s.cost, 640);
  s.read(0, 250, 'nachsehen', { outcome: 'ruhig', panel: false, news: false });
  assert.equal(s.cost, 1100, 'kalt');
  // Zufällige Lagen über 10 min (Kosten nie über der Schätzung): kein 10-s-Fenster über cap
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  s = new ScanScheduler();
  const log = [];
  t = 0;
  for (const c of [800, 800, 800]) s.read(0, c, 'nachsehen', { outcome: 'ruhig', panel: true, news: true });
  while (t < 600_000) {
    s.tick(t, 6);
    log.push([t, 6]);
    const why = s.decide(t, { changed: rnd() < 0.4, steady: rnd() < 0.6 });
    if (why) {
      const cpu = Math.min(s.cost, 400 + rnd() * 400);
      const end = t + cpu * 0.95;
      const r = rnd();
      s.read(end, cpu, why, { outcome: r < 0.3 ? 'offen' : r < 0.6 ? 'verbessern' : 'ruhig', panel: rnd() < 0.9, news: rnd() < 0.5, same: rnd() < 0.2, wall: end - t });
      log.push([end, cpu]);
      t = end;
    }
    t += s.nextDelay(t);
  }
  let worst = 0;
  for (const [e] of log) worst = Math.max(worst, log.filter(([x]) => x > e - o.windowMs && x <= e).reduce((a, [, c]) => a + c, 0));
  assert.ok(worst <= s.window.cap, `höchstes 10-s-Fenster ${worst} ms`);
  assert.ok(worst > 0.8 * s.window.cap, 'Bursts nutzen das Konto');
});

test('Takt auf einem langsamen PC oder mit kleinem Anteil: alter Takt, aber jedes 10-s-Fenster hält den Anteil', () => {
  // Ein Paar passt nicht bequem ins Konto: alter Takt (Pause wie scanPause), Prüfungen dazwischen nur kurz davor. Seit
  // der Endprüfung von 0.3.9 gilt dabei auch das Konto: kein 10-s-Fenster über dem Anteil (vorher bis zu cap plus eine Lesung, z. B. 0,36
  // statt 0,3 Kern bei 1,2 s je Lesung). Eine Lesung, die allein mehr kostet als das Konto, kommt nur in ein leeres.
  for (const [share, cpu] of [[0.3, 1200], [0.3, 1400], [0.3, 1900], [0.15, 690], [0.1, 1200], [0.2, 3000], [0.3, 5000]]) {
    const s = new ScanScheduler({ cpuShare: share });
    for (let i = 0; i < 3; i++) s.read(0, cpu, 'nachsehen', { outcome: 'ruhig', panel: true, news: false });
    s.reset();
    const log = [];
    let t = 0;
    let last = null;
    let reads = 0;
    while (t < 300_000) {
      s.tick(t, 7);
      log.push([t, 7]);
      // Dauernder Bedarf: Detektor meldet Änderung, Abstimmung bleibt offen
      const why = s.decide(t, { changed: true, steady: true });
      if (why) {
        const end = t + cpu;
        // nie früher als der alte Takt (Ausnahme "entscheiden": dort hält pairAt die Lesungen auseinander)
        if (last && why !== 'entscheiden') assert.ok(t >= last.end + scanPause('liest', cpu, cpu, { ...DEFAULT_SCAN_PACING, cpuShare: share }) - 50, `${share}/${cpu}: ${t - last.end} ms Pause`);
        s.read(end, cpu, why, { outcome: 'offen', panel: true, news: false, wall: cpu, pairAt: end + 2000 });
        log.push([end, cpu]);
        last = { end };
        reads++;
        t = end;
      }
      t += s.nextDelay(t);
    }
    const mean = log.reduce((a, [, c]) => a + c, 0) / 300_000;
    const cap = share * 10_000;
    // Teurer als das Konto: eine Lesung je leerem Fenster (Lesung plus zwei Prüfungen in 10 s + Lesung)
    assert.ok(mean <= Math.max(share, (cpu + 14) / (10_000 + cpu)) * 1.01, `${share}/${cpu}: Mittel ${mean.toFixed(3)}`);
    assert.ok(worstWindow(log) <= Math.max(cap, cpu + 7) + 3 * 7, `${share}/${cpu}: höchstes 10-s-Fenster ${worstWindow(log)} (cap ${cap})`);
    // So viele Lesungen, wie das Konto zulässt: je Fenster k (mindestens eine, teure nur im alten Takt)
    const k = Math.max(1, Math.floor((cap - 14) / cpu));
    const want = (300_000 / Math.max(10_000 + cpu, cpu / share)) * k;
    assert.ok(reads >= 0.85 * want, `${share}/${cpu}: ${reads} Lesungen (Konto: ~${want.toFixed(0)})`);
  }
  // Auf dem Testrechner (Lesung ~0,7 s) nie: dort hält das Konto jedes Fenster (siehe oben)
  const s = new ScanScheduler();
  for (let i = 0; i < 3; i++) s.read(0, 700, 'nachsehen', { outcome: 'ruhig', panel: true, news: false });
  s.read(500, 700, 'nachsehen', { outcome: 'offen', panel: true, news: false, wall: 700 });
  s.read(1400, 700, 'entscheiden', { outcome: 'offen', panel: true, news: false, wall: 700 });
  s.read(2300, 700, 'entscheiden', { outcome: 'offen', panel: true, news: false, wall: 700 });
  s.read(3200, 700, 'entscheiden', { outcome: 'offen', panel: true, news: false, wall: 700 });
  assert.equal(s.decide(9000, { changed: false, steady: true }), null, 'Konto voll, kein alter Takt');
});

test('Takt ohne Prüfungen (Screenshot): gelesen wird nur mit Platz im Konto', () => {
  const s = new ScanScheduler();
  assert.equal(s.decideSlow(0), 'nachsehen');
  for (const end of [800, 1600, 2400, 3200]) s.read(end, 700, 'nachsehen', { outcome: 'offen', panel: true, news: false, wall: 700 });
  assert.equal(s.decideSlow(3500), null, 'Konto voll (auch ein einzelner Screenshot-Rückfall wartet)');
  assert.equal(s.decideSlow(10_900), 'nachsehen');
});

test('Takt ohne Prüfungen (Screenshot): waitSlow sagt, wann decideSlow ja sagt (erst dann aufnehmen)', () => {
  const s = new ScanScheduler();
  for (const end of [800, 1600, 2400, 3200]) s.read(end, 700, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 700 });
  const w = s.waitSlow(3500);
  assert.ok(w > 0, 'Konto voll: warten statt aufnehmen');
  assert.equal(s.decideSlow(3500 + w - 1), null);
  assert.equal(s.decideSlow(3500 + w), 'nachsehen');
  // Offenes Paar: nicht vor pairAt (die Lesung zählte noch nicht als Paar)
  const o = new ScanScheduler();
  o.read(700, 700, 'nachsehen', { outcome: 'offen', panel: true, news: false, wall: 700, pairAt: 3000 });
  assert.equal(o.waitSlow(1000), 2000);
  assert.equal(o.decideSlow(2999), null);
  assert.equal(o.decideSlow(3000), 'nachsehen');
  // Langsamer PC: ebenso (alter Takt und Konto)
  const p = new ScanScheduler();
  for (let i = 0; i < 3; i++) p.read(0, 1500, 'nachsehen', { outcome: 'ruhig', panel: true, news: false });
  p.read(20_000, 1500, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 1500 });
  const pw = p.waitSlow(20_200);
  assert.ok(pw >= 3000, `alter Takt: ${pw}`);
  assert.equal(p.decideSlow(20_200 + pw - 1), null);
  assert.equal(p.decideSlow(20_200 + pw), 'nachsehen');
});

test('Takt: Schätzung der Kosten gedeckelt und mit Verfall (eine teure kalte Lesung hält das Lesen nicht an)', () => {
  // Eine kalte Lesung (Laden der Erkennung) kostete 3,5 s CPU, mehr als das Konto (3 s): In der ersten Fassung von Mining 0.3.1 passte danach
  // nach jedem Bild ohne Panel keine Lesung mehr ins Konto, bis zum Neustart wurde nichts mehr gelesen.
  const s = new ScanScheduler();
  s.read(3500, 3500, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 3500 });
  s.read(10_000, 300, 'nachsehen', { outcome: 'ruhig', panel: false, news: false, wall: 300 });
  let t = 10_000;
  let why = null;
  while (t < 40_000 && !why) {
    t += s.nextDelay(t);
    s.tick(t, 7);
    why = s.decide(t, { changed: true, steady: true });
  }
  assert.equal(why, 'Änderung');
  assert.ok(t <= 20_500, `gelesen bei ${t}`);
  // Nach costTtlMs zählt die teure Lesung nicht mehr (die neueste bleibt immer)
  s.read(t + 700, 700, why, { outcome: 'ruhig', panel: true, news: false, wall: 700 });
  s.read(130_000, 300, 'nachsehen', { outcome: 'ruhig', panel: false, news: false, wall: 300 });
  s.read(131_000, 700, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 700 });
  assert.equal(s.coldCost, 700);
  s.read(132_000, 650, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 650 });
  // Seit dem Bugtest 0.3.11: mit erst einer oder zwei warmen Messungen mindestens die gemessene kalte Lesung
  assert.equal(s.warmCost, 700);
  s.read(133_000, 640, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 640 });
  s.read(134_000, 600, 'nachsehen', { outcome: 'ruhig', panel: true, news: false, wall: 600 });
  assert.equal(s.warmCost, 650);
});

test('Takt: ohne warme Messung zählt eine warme Lesung warmRatio der kalten (kein alter Takt an der Kante)', () => {
  // Erste (kalte) Lesung 1150 ms: In der ersten Fassung von Mining 0.3.1 galt sie auch als warm, das schaltete den alten Takt ein, und die
  // zweite Lesung des Paars kam erst nach 1150 / 0,3 = 3,8 s.
  const s = new ScanScheduler();
  s.tick(0, 7);
  assert.equal(s.decide(0, { changed: null, steady: null }), 'nachsehen');
  s.read(1150, 1150, 'nachsehen', { outcome: 'offen', panel: true, news: false, wall: 1150, pairAt: PAIR_HOLD_MS });
  assert.equal(s.warmCost, Math.round(0.7 * 1150 * 1e6) / 1e6);
  assert.equal(s.slowPc, false);
  s.tick(PAIR_HOLD_MS, 7);
  assert.equal(s.decide(PAIR_HOLD_MS, { changed: false, steady: true }), 'entscheiden', 'zweite Lesung sobald das Paar zählen kann');
  // Mit gemessenen warmen Lesungen über der Kante gilt der alte Takt weiterhin
  s.read(PAIR_HOLD_MS + 1200, 1200, 'entscheiden', { outcome: 'ruhig', panel: true, news: true, adopted: true, wall: 1200 });
  assert.equal(s.slowPc, true);
});

test('Takt auf einem langsamen PC: Konto-Listen wachsen nicht (1 h flackerndes Bild)', () => {
  const s = new ScanScheduler();
  for (let i = 0; i < 3; i++) s.read(0, 1400, 'nachsehen', { outcome: 'ruhig', panel: true, news: false });
  let t = 0;
  let most = 0;
  let k = 0;
  while (t < 3_600_000) {
    s.tick(t, 7);
    const why = s.decide(t, { changed: k++ % 2 === 0, steady: false });
    if (why) {
      s.read(t + 1400, 1400, why, { outcome: 'ruhig', panel: true, news: false, wall: 1400 });
      t += 1400;
    }
    t += s.nextDelay(t);
    most = Math.max(most, s.window.size);
  }
  assert.ok(most <= 10_000 / 250 + 10, `höchstens ${most} Einträge im Konto`);
});

test('CPU von Radar und Scan-Lesung: Radar-Bilder ganz in einer Lesung zählen nicht für die Lesung', () => {
  const c = new SharedCpu();
  let m = c.radarBegin();
  assert.equal(c.radarEnd(m, 90), 90, 'sauberes Radar-Bild');
  const r0 = c.radarInScan;
  // Radar-Bild vor der Lesung begonnen, in ihr beendet: Radar nimmt den sauberen Wert, die Lesung zieht nichts ab
  const early = c.radarBegin();
  c.scanBegin();
  assert.equal(c.radarEnd(early, 400), 90);
  // Zwei Bilder ganz in der Lesung: je der saubere Wert ab
  for (let i = 0; i < 2; i++) {
    m = c.radarBegin();
    assert.equal(c.radarEnd(m, 500), 90);
  }
  // Bild am Ende der Lesung: zählt mit (lieber zu hoch)
  const late = c.radarBegin();
  c.scanEnd();
  assert.equal(c.radarEnd(late, 300), 90);
  assert.equal(c.scanCpu(1000, r0), 820);
  assert.equal(c.scanCpu(100, r0), 0, 'nie unter 0');
  // Neue Lesung zwischen Beginn und Ende eines Radar-Bilds: nicht "ganz in einer Lesung"
  const r1 = c.radarInScan;
  m = c.radarBegin();
  c.scanBegin();
  c.scanEnd();
  c.scanBegin();
  c.radarEnd(m, 400);
  c.scanEnd();
  assert.equal(c.scanCpu(700, r1), 700);
});

// ---------- Änderungsdetektor an echten Bildern ----------
const REGION = [1152, 392, 640, 640];
/** 640x640-Bereichsaufnahme (RGB) mit dem Suchbereich-Bild file, um (dx, dy) verschoben; noise: ± Rauschen je Byte. */
async function regionFrame(file, dx = 0, dy = 0, noise = 0) {
  const layers = file ? [{ input: readFileSync(new URL(`./fixtures/hud/panel-2026-11-26/${file}`, import.meta.url)), left: 1184 + dx, top: 392 + dy }] : [];
  const screen = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#101418' } }).composite(layers).png().toBuffer();
  const data = await sharp(screen)
    .extract({ left: REGION[0], top: REGION[1], width: REGION[2], height: REGION[3] })
    .removeAlpha()
    .raw()
    .toBuffer();
  if (noise) {
    let seed = 11;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      data[i] = Math.max(0, Math.min(255, data[i] + Math.round(((seed / 4294967296) * 2 - 1) * noise)));
    }
  }
  return { width: REGION[2], height: REGION[3], data };
}

test('Änderungsdetektor: gleiches Panel verschoben/verrauscht gleich, anderer Stein und erscheinendes Panel anders', async () => {
  const files = Object.keys(TRUTH).filter((f) => f.endsWith('.png'));
  const frames = Object.fromEntries(await Promise.all(files.map(async (f) => [f, await regionFrame(f)])));
  for (const offset of [null, [0, 0]]) {
    for (const f of files) {
      const det = new ChangeDetector([REGION[0], REGION[1]], PROSPECTOR_1080.panel, PROSPECTOR_1080.search);
      assert.deepEqual(det.check(frames[f]), { changed: null, steady: null, diffRef: null, diffPrev: null }, 'ohne Referenz');
      det.setReference(frames[f], offset);
      let c = det.check(frames[f]);
      assert.equal(c.changed, false, `${f} gleich`);
      assert.equal(c.steady, null, 'Stillstand nur bei Bedarf verglichen');
      assert.equal(det.check(frames[f], true).steady, true);
      for (const [dx, dy, noise] of [[3, -2, 0], [-6, 5, 0], [0, 0, 8], [2, 1, 6]]) {
        c = det.check(await regionFrame(f, dx, dy, noise));
        assert.equal(c.changed, false, `${f} ${dx}/${dy} Rauschen ${noise}: ${c.diffRef}`);
      }
      for (const g of files.filter((x) => x !== f)) {
        c = det.check(frames[g], true);
        assert.equal(c.changed, true, `${f} -> ${g} (${offset}): ${c.diffRef}`);
        assert.equal(c.steady, false, 'eben erst gewechselt');
      }
    }
  }
  // Kein Panel -> Panel erscheint (Suchbereich); Panel -> weg (Panel-Lage)
  const none = await regionFrame(null);
  const det = new ChangeDetector([REGION[0], REGION[1]], PROSPECTOR_1080.panel, PROSPECTOR_1080.search);
  det.setReference(none, null);
  assert.equal(det.check(none).changed, false, 'leer bleibt leer');
  assert.equal(det.check(frames[files[0]]).changed, true);
  det.setReference(frames[files[0]], [0, 0]);
  assert.equal(det.check(none).changed, true);
  det.reset();
  assert.equal(det.check(none).changed, null);
});

test('Änderungsdetektor: eine geänderte Ziffer und eine umgefärbte Resistenz-Zeile sind eine Änderung', async () => {
  // Befund 0.3.9: Der Detektor verglich nur die Helligkeit über ganze 32er-Fenster; Resistenz weiß -> grün (Modul am
  // Stein) lag bei 0,002 (Schwelle 0,025), in der ersten Fassung von Mining 0.3.1 also erst beim nächsten "nachsehen" gelesen.
  const frame = await regionFrame('region-confirmed-6079kg.png');
  const det = new ChangeDetector([REGION[0], REGION[1]], PROSPECTOR_1080.panel, PROSPECTOR_1080.search);
  det.setReference(frame, [0, 0]);
  // Masse "6079": letzte Ziffer (Spalten 319..329) durch die erste (288..298) ersetzen
  const digit = { ...frame, data: Buffer.from(frame.data) };
  for (let y = 172; y < 186; y++) {
    for (let x = 0; x < 11; x++) for (let k = 0; k < 3; k++) digit.data[(y * 640 + 319 + x) * 3 + k] = frame.data[(y * 640 + 288 + x) * 3 + k];
  }
  let c = det.check(digit);
  assert.equal(c.changed, true, `Ziffer: ${c.diffRef}`);
  // Resistenz "0%" weiß -> grün (Rot und Blau der Schrift auf 30 %)
  const green = { ...frame, data: Buffer.from(frame.data) };
  for (let y = 191; y < 205; y++) {
    for (let x = 295; x < 345; x++) {
      const d = (y * 640 + x) * 3;
      if (Math.max(frame.data[d], frame.data[d + 1], frame.data[d + 2]) > 110) {
        green.data[d] = Math.floor(green.data[d] * 0.3);
        green.data[d + 2] = Math.floor(green.data[d + 2] * 0.3);
      }
    }
  }
  c = det.check(green);
  assert.equal(c.changed, true, `Resistenz grün: ${c.diffRef}`);
  assert.equal(det.check(frame).changed, false, 'unverändert');
});

// ---------- Zeitlinie: Erscheinen bis Übernahme ----------
const STONES = loadStones();
/** Kosten wie gemessen (Mining 0.3.1, BlackHaloOCR, Median): Lesung mit Panel, Prüfung (Aufnahme + Detektor). */
const COST = { wall: 660, cpu: 680, tick: 7 };
const COST_OLD = { wall: 950, cpu: 1000 };

/** Lesung eines Bilds von stone während des Einblendens: Zahlen zählen hoch (Anteil p), Markierungen wie im Bild. */
function countingRead(shot, p) {
  const r = shotRead(shot);
  const up = (v) => (v && /^\d+(\.\d+)?$/.test(v) ? (Number(v) * p).toFixed((v.split('.')[1] ?? '').length) : v);
  r.draft.mass = up(r.draft.mass);
  r.draft.scu = up(r.draft.scu);
  r.draft.instability = up(r.draft.instability);
  for (const part of r.draft.parts) Object.assign(part, { pct: up(part.pct), quality: up(part.quality) });
  return r;
}

/**
 * Live lesen als Zeitlinie (ms) mit echtem Voter und echtem Takt, Ablauf wie scanTick/scanRead in index.ts: Stein a
 * bis switchAt, dann Stein b. Jede Lesung liefert das nächste der 4 echten Bilder des Steins (Start bei s bzw. t). Der
 * Detektor sieht genau den Steinwechsel (detect: false: übersieht ihn immer). countMs: so lange zählen die Werte von b
 * nach dem Wechsel hoch (jede Prüfung ein anderes Bild, Zwischenstände so sicher gelesen wie im Bild: schlimmster
 * Fall). stepMs: Werte zählen stattdessen in stepN Stufen hoch, jede steht stepMs (Zwischenstand steht still); seeFinal:
 * false: den letzten Übergang zum Endwert sieht der Detektor nicht (nur eine Ziffer anders). strict: false lässt die
 * strengere Paar-Regel nach einer Änderung weg, hold: false die Regel 6 (Werte 3 s gleich; beides nur zum Vergleich).
 * old: Takt bis Mining 0.3.0 (scanPause nach jeder Lesung, alte Kosten). cost/share: Kosten je Lesung und CPU-Anteil.
 * Ergebnis: Zeit vom Wechsel bis zur Übernahme von b (null: nicht in 40 s), falsch grüne Werte, CPU-Protokoll.
 */
function timeline(a, b, s, t, { detect = true, old = false, switchAt = 12_000, until = switchAt + 40_000, countMs = 0, stepMs = 0, stepN = 3, seeFinal = true, strict = true, hold = true, cost = old ? COST_OLD : COST, share = 0.3 } = {}) {
  const sched = new ScanScheduler({ cpuShare: share });
  const voter = new LiveScanVoter();
  let scan = empty();
  let rock = null;
  let ref = null;
  let prevKey = null;
  let latency = null;
  const wrong = [];
  const log = [];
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
    let why = 'nachsehen';
    if (!old) {
      sched.tick(now, COST.tick);
      log.push([now, COST.tick]);
      why = sched.decide(now, check);
      if (!why) {
        now += sched.nextDelay(now);
        continue;
      }
    }
    const stone = now < switchAt ? a : b;
    const shots = STONES[stone].shots;
    const shot = shots[count[stone]++ % shots.length];
    const r = counting ? countingRead(shot, (now - switchAt) / countMs) : stepping ? countingRead(shot, (stage + 1) / (stepN + 1)) : shotRead(shot);
    const end = now + cost.wall;
    ref = key;
    const changed = !old && check.changed === true && why === 'Änderung';
    const same = voter.repeats(r);
    const falseAlarm = changed && same;
    if (changed) voter.forgetPair();
    // Mit Beginn der Lesung (Regel 6, wie index.ts); der alte Takt (bis Mining 0.3.0) kannte das nicht
    const step = voter.next(structuredClone(r), scan, !old && strict && (check.changed !== false || check.steady === false), old || !hold ? undefined : now);
    if (step.kind === 'new' || step.kind === 'update') scan = structuredClone(step.scan);
    if (step.kind === 'new') {
      rock = stone;
      if (stone === b && now >= switchAt) latency = end - switchAt;
    }
    if (rock) {
      for (const k of Object.keys(STONES[rock].truth)) {
        const v = fieldValue(scan, k);
        if (!scan.marks?.[k] && v !== undefined && v !== '' && !matchesTruth(STONES[rock].truth, k, v)) wrong.push(`${a}->${b} ${s}/${t}: ${rock} ${k}=${v}`);
      }
    }
    const open = !falseAlarm && step.kind === 'none' && (step.why === 'wartet' || step.why === 'unklar');
    log.push([end, cost.cpu]);
    if (old) {
      now = end + scanPause(open ? 'liest' : 'übernommen', cost.wall, cost.cpu, { ...DEFAULT_SCAN_PACING, cpuShare: share });
    } else {
      const outcome = open ? 'offen' : Object.keys(scan.marks ?? {}).length ? 'verbessern' : 'ruhig';
      sched.read(end, cost.cpu, why, { outcome, panel: true, news: step.kind !== 'none', adopted: step.kind === 'new', same, wall: cost.wall, pairAt: voter.pairFrom ?? undefined });
      now = end + sched.nextDelay(end);
    }
  }
  return { latency, wrong, log };
}

/** Höchste CPU (ms) in einem 10-s-Fenster des Protokolls [[Ende, CPU], ...]. */
const worstWindow = (log) => Math.max(0, ...log.map(([e]) => log.filter(([x]) => x > e - 10_000 && x <= e).reduce((sum, [, c]) => sum + c, 0)));

const quantile = (v, q) => [...v].sort((x, y) => x - y)[Math.min(v.length - 1, Math.floor(q * v.length))];

test('Live lesen Zeitlinie an 11 echten Steinen (alle Wechsel, alle Startbilder): schneller übernommen, nie grün falsch, Konto hält', () => {
  const names = Object.keys(STONES);
  const res = { neu: [], alt: [], blind: [] };
  const never = { neu: 0, alt: 0, blind: 0 };
  let worst = 0;
  for (const a of names) {
    for (const b of names) {
      if (a === b) continue;
      for (let s = 0; s < 4; s++) {
        for (let t = 0; t < 4; t++) {
          for (const [k, opts] of [['neu', {}], ['alt', { old: true }], ['blind', { detect: false }]]) {
            const r = timeline(a, b, s, t, opts);
            assert.deepEqual(r.wrong, [], `${k}: grün falsch`);
            if (r.latency === null) never[k]++;
            else res[k].push(r.latency);
            if (k === 'alt') continue;
            worst = Math.max(worst, worstWindow(r.log));
          }
        }
      }
    }
  }
  const stats = Object.fromEntries(
    Object.entries(res).map(([k, v]) => [k, { median: quantile(v, 0.5), p90: quantile(v, 0.9), within3s: v.filter((x) => x <= 3000).length / v.length, never: never[k], n: v.length }]),
  );
  const info = JSON.stringify(stats);
  // Gemessen (nach der Endprüfung von 0.3.9, Kosten wie oben): neu Median 4,7 s, p90 10,1 s; alt (0.3.0) Median 5,6 s, p90 12,3 s;
  // Detektor blind Median 7,2 s (nachsehen ohne Anlass alle ~5 s). In der ersten Fassung von Mining 0.3.1 war neu der Median 2,15 s: Das
  // Paar kam aus zwei Lesungen ~1 s auseinander, so konnte ein Zwischenstand, der 1–3 s still steht, grün werden. Seit
  // Regel 6 (liveScan.ts) zählt ein Paar erst nach PAIR_HOLD_MS gleicher Lesung. Der Rest (p90) sind Steine, deren 4
  // Bilder sich paarweise widersprechen (Modul zwischen den Aufnahmen verstellt): Dort entscheidet erst ein späteres
  // Paar, mit jedem Takt.
  assert.ok(stats.neu.median <= 5000, info);
  assert.ok(stats.neu.median < stats.alt.median, info);
  assert.ok(stats.neu.p90 < stats.alt.p90, info);
  assert.ok(stats.neu.never <= stats.alt.never, info);
  // Übersieht der Detektor den Wechsel, holt "nachsehen" ihn nach (langsamer, nie falsch, nie ganz verpasst)
  assert.ok(stats.blind.median <= 8000, info);
  assert.equal(stats.blind.never, stats.alt.never, info);
  assert.ok(worst <= 3000, `höchstes 10-s-Fenster ${worst} ms CPU`);
});

test('Live lesen Zeitlinie: Werte zählen beim Einblenden 1,5–5 s hoch, nie ein Zwischenstand grün', () => {
  const names = Object.keys(STONES);
  for (const countMs of [1500, 3000, 5000]) {
    const lat = [];
    let worst = 0;
    let loose = 0;
    for (const a of names) {
      for (const b of names) {
        if (a === b) continue;
        for (const t of [0, 1, 2, 3]) {
          const r = timeline(a, b, 0, t, { countMs });
          assert.deepEqual(r.wrong, [], `${countMs} ms: grün falsch`);
          if (r.latency !== null) lat.push(r.latency);
          worst = Math.max(worst, worstWindow(r.log));
          // Gegenprobe ohne die strengere Paar-Regel nach einer Änderung und ohne Regel 6: dann werden Zwischenstände grün
          loose += timeline(a, b, 0, t, { countMs, strict: false, hold: false }).wrong.length;
        }
      }
    }
    // Gemessen (nach der Endprüfung von 0.3.9, Kosten wie oben): Median ab dem Wechsel 1,5 s Zählen 6,3 s, 3 s 8,3 s, 5 s 11,3 s; alter
    // Takt 8,9 / 8,9 / 12,3 s mit 3 / 3 / 54 falsch grünen Werten. Ohne die Regel bei 5 s falsch grüne Werte.
    assert.ok(quantile(lat, 0.5) <= countMs + 6500, `${countMs} ms: Median ${quantile(lat, 0.5)}`);
    assert.ok(worst <= 3000, `${countMs} ms: höchstes 10-s-Fenster ${worst}`);
    if (countMs === 5000) assert.ok(loose > 0, 'Gegenprobe: ohne die Regel falsch grün');
  }
});

test('Live lesen Zeitlinie: Zwischenstand steht 1,1–2,9 s still (Werte zählen in Stufen), nie grün', () => {
  // Befund 0.3.9: Zählen die Werte beim Einblenden in Stufen hoch und steht eine Stufe 1,1–3 s, bildeten zwei Lesungen
  // derselben Stufe ein stabiles Paar: Der Zwischenstand wurde grün (seeFinal: false: den letzten Schritt sieht der
  // Detektor nicht, wie bei einer einzelnen geänderten Ziffer). Regel 6 (PAIR_HOLD_MS) hält das bis 3 s.
  const names = Object.keys(STONES);
  let loose = 0;
  for (const stepMs of [1100, 1400, 1800, 2400, 2900]) {
    for (const seeFinal of [true, false]) {
      const lat = [];
      for (const a of names) {
        for (const b of names) {
          if (a === b) continue;
          for (const t of [0, 2]) {
            const r = timeline(a, b, 0, t, { stepMs, seeFinal });
            assert.deepEqual(r.wrong, [], `Stufe ${stepMs} ms, Endwert gesehen ${seeFinal}: grün falsch`);
            if (r.latency !== null) lat.push(r.latency);
            if (stepMs >= 1800 && t === 0) loose += timeline(a, b, 0, t, { stepMs, seeFinal, hold: false }).wrong.length;
          }
        }
      }
      assert.ok(lat.length >= 0.9 * names.length * (names.length - 1) * 2, `Stufe ${stepMs}/${seeFinal}: ${lat.length} übernommen`);
    }
  }
  assert.ok(loose > 0, 'Gegenprobe: ohne Regel 6 wird ein Zwischenstand grün');
});

test('Live lesen Zeitlinie: langsamer PC und kleiner Anteil halten das Konto, kaum langsamer als der alte Takt', () => {
  const names = Object.keys(STONES);
  for (const [label, neu, alt] of [
    ['Lesung 1,36 s', { cost: { wall: 1360, cpu: 1360 } }, { old: true, cost: { wall: 1900, cpu: 2000 } }],
    ['Anteil 0,15', { share: 0.15 }, { old: true, share: 0.15 }],
  ]) {
    const res = { neu: [], alt: [] };
    let worst = 0;
    const cap = (neu.share ?? 0.3) * 10_000;
    for (const a of names) {
      for (const b of names) {
        if (a === b) continue;
        for (const t of [0, 1, 2, 3]) {
          const n = timeline(a, b, 0, t, neu);
          const o = timeline(a, b, 0, t, alt);
          assert.deepEqual(n.wrong, [], `${label}: grün falsch`);
          if (n.latency !== null) res.neu.push(n.latency);
          if (o.latency !== null) res.alt.push(o.latency);
          worst = Math.max(worst, worstWindow(n.log));
        }
      }
    }
    // Gemessen (nach der Endprüfung von 0.3.9): Lesung 1,36 s Median 12,1 s, p90 16,7 s (alt 9,9 / 23,2 s mit 2 s je Lesung), Anteil 0,15
    // 10,0 / 14,7 s (alt 9,0 / 22,3 s). In der ersten Fassung von Mining 0.3.1 war der Median kürzer (7,7 / 7,2 s), aber ein Paar aus zwei
    // Lesungen ~1,4 s auseinander (Zwischenstand grün möglich) und 10-s-Fenster bis cap plus eine Lesung. Jetzt hält
    // jedes Fenster den Anteil (plus die Prüfungen), dafür etwas später im Median.
    const info = `${label}: neu ${quantile(res.neu, 0.5)}/${quantile(res.neu, 0.9)}, alt ${quantile(res.alt, 0.5)}/${quantile(res.alt, 0.9)}`;
    assert.ok(quantile(res.neu, 0.5) <= 1.3 * quantile(res.alt, 0.5), info);
    assert.ok(quantile(res.neu, 0.9) <= quantile(res.alt, 0.9), info);
    assert.ok(res.neu.length >= res.alt.length, info);
    assert.ok(worst <= cap + 3 * COST.tick, `${label}: höchstes 10-s-Fenster ${worst} ms (cap ${cap})`);
  }
});

test('Live lesen: Detektor gibt dauernd Fehlalarm (gleiches Panel, echter Voter) – Bremse spart Lesungen, Wechsel trotzdem übernommen', () => {
  const run = (opts) => {
    const sched = new ScanScheduler(opts);
    const voter = new LiveScanVoter();
    let scan = empty();
    let late = 0;
    let adoptedB = null;
    let t = 0;
    while (t < 90_000 && adoptedB === null) {
      sched.tick(t, 7);
      const b = t >= 60_000;
      const why = sched.decide(t, { changed: t > 0, steady: true });
      if (why) {
        const r = b ? read({ mass: '6376', scu: '18.39', parts: [part('9.97', 'Ore_Tin', '537'), part('40.66', 'Ore_Iron', '210'), part('49.37', 'inert', '')] }) : read({});
        const changed = why === 'Änderung';
        const same = changed && voter.repeats(r);
        if (changed) voter.forgetPair();
        const step = voter.next(r, scan, true);
        if (step.kind === 'new' || step.kind === 'update') scan = structuredClone(step.scan);
        if (b && step.kind === 'new') adoptedB = t + 680 - 60_000;
        const open = !same && step.kind === 'none' && step.why === 'wartet';
        sched.read(t + 680, 680, why, { outcome: open ? 'offen' : 'ruhig', panel: true, news: step.kind !== 'none', adopted: step.kind === 'new', same, wall: 680 });
        if (t >= 20_000 && !b) late++;
        t += 680;
      }
      t += sched.nextDelay(t);
    }
    return { late, adoptedB };
  };
  // Ohne Bremse dauernd am Limit (~4 Lesungen je 10 s, gemessen 16 in 40 s); gebremst hält das
  // Konto eine Lesung für einen echten Wechsel frei (gemessen 12 in 40 s, CPU-Mittel ~0,19).
  const braked = run({});
  const free = run({ falseAlarms: Infinity });
  assert.ok(braked.late <= 12 && braked.late < free.late, `${braked.late} Lesungen in 40 s Fehlalarm (ohne Bremse ${free.late})`);
  assert.ok(braked.adoptedB !== null && braked.adoptedB <= 11_000, `Wechsel nach ${braked.adoptedB} ms übernommen`);
});

// ---------- Ablauf in der App (gefälschter Bildschirm) ----------
const fixture = (p) => readFileSync(new URL(`./fixtures/hud/panel-2026-11-26/${p}`, import.meta.url));
const TRUTH = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
const ROCK_A = 'region-dark-ice-3312kg.png';
const ROCK_B = 'region-confirmed-6079kg.png';
const screenOf = async (file) =>
  sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#202428' } })
    .composite(file ? [{ input: fixture(file), left: 1184, top: 392 }] : [])
    .png()
    .toBuffer();
const truthOf = (file, k) => {
  const t = TRUTH[file];
  const flat = { mass: t.mass, resistance: t.resistance.value, instability: t.instability.value, scu: t.scu };
  t.parts.forEach((p, i) => Object.assign(flat, { [`parts.${i}.pct`]: p.pct, [`parts.${i}.ore`]: p.ore, [`parts.${i}.quality`]: p.quality }));
  return flat[k];
};

function fakeScreen(png) {
  /** onRegion: einmal nach der nächsten Bereichsaufnahme aufgerufen (die Lesung läuft dann gerade). */
  const st = { png, raw: null, calls: 0, onRegion: null };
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
        out[0] = (st.calls * 7) & 255; // nie zweimal dieselben Pixel (wie im Spiel)
        const cb = st.onRegion;
        st.onRegion = null;
        cb?.();
        return { width: region.width, height: region.height, channels: 3, data: out, method: 'Test' };
      },
    },
  };
}

test('API Live lesen: übernimmt nach zwei Lesungen, behält Eingaben, wechselt den Stein, ohne Panel bleibt alles', async () => {
  const screen = fakeScreen(await screenOf(ROCK_A));
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-live-scan-'));
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, mining: { scanLiveCpuShare: 1 } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
    services: { 'desktop.screen': screen.service },
  });
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  const post = async (p, body) => {
    const res = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const inbox = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  await within(new Promise((r) => (ws.onopen = r)), 10000, 'WebSocket offen');
  const waitFor = async (pred, ms = 40000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      const m = inbox.find(pred);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('Nachricht kam nicht');
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    // Eingaben prüfen
    assert.equal((await post('/scan/live', {})).status, 400);
    assert.equal((await post('/scan/live', { on: 'ja' })).status, 400);
    // Keine Mining-Seite offen: liest nicht
    const on = await post('/scan/live', { on: true });
    assert.equal(on.status, 200);
    assert.equal(on.body.on, true);
    await waitFor((m) => m.type === 'mining:scan-live' && m.payload.status === 'pausiert: keine Mining-Seite offen');
    assert.equal(screen.st.calls, 0, 'ohne offene Seite keine Aufnahme');
    // Seite meldet sich: liest, übernimmt nach zwei Lesungen
    ws.send(JSON.stringify({ type: 'mining:scan-watch', payload: { on: true } }));
    const first = await waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live');
    assert.ok(screen.st.calls >= 2, 'mindestens zwei Lesungen vor der Übernahme');
    const live = first.payload.scan;
    assert.ok(live.ocrSample);
    // Gleiche Werte wie "Screenshot einlesen" desselben Bilds; gelb höchstens dort, wo der Knopf auch gelb liefert
    const manual = await (await fetch(`${base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: await screenOf(ROCK_A) })).json();
    assert.deepEqual({ ...live, marks: {}, ocrSample: '' }, { ...manual.draft, marks: {}, ocrSample: '' });
    assert.ok(Object.keys(live.marks).every((k) => manual.marks[k]), `${Object.keys(live.marks)} ⊆ ${Object.keys(manual.marks)}`);
    for (const [k, want] of Object.entries({ mass: truthOf(ROCK_A, 'mass'), scu: truthOf(ROCK_A, 'scu') })) {
      if (!live.marks[k]) assert.equal(Number(live[k]), Number(want), k);
    }
    const state = await waitFor((m) => m.type === 'mining:scan-live' && m.payload.status === 'übernommen');
    assert.equal(state.payload.sample, live.ocrSample);
    assert.ok(state.payload.appliedAt);
    assert.deepEqual(state.payload.diag, [], 'technische Hinweise nur mit Dev-Modul');
    // Nutzer tippt die Masse: bleibt bei weiteren Lesungen desselben Steins
    const edit = await post('/scan', { origin: 'test', base: live.ocrSample, ops: [{ op: 'set', field: 'mass', value: '3300' }] });
    assert.equal(edit.status, 200);
    const calls = screen.st.calls;
    while (screen.st.calls < calls + 3) await sleep(100);
    let { scan } = await (await fetch(`${base}/scan`)).json();
    assert.equal(scan.mass, '3300');
    assert.equal(scan.ocrSample, live.ocrSample, 'derselbe Stein: keine neue Kennung (Eingaben anderer Geräte bleiben gültig)');
    // Anderer Stein: ersetzt (auch die Eingabe zum alten)
    await screen.set(await screenOf(ROCK_B));
    const second = await waitFor((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-live' && m.payload.scan.ocrSample !== live.ocrSample);
    assert.notEqual(second.payload.scan.mass, '3300');
    for (const k of ['mass', 'scu']) if (!second.payload.scan.marks[k]) assert.equal(Number(second.payload.scan[k]), Number(truthOf(ROCK_B, k)), k);
    // Kein Panel: Werte bleiben, Zustand "kein Panel"
    await screen.set(await screenOf(null));
    await waitFor((m) => m.type === 'mining:scan-live' && m.payload.status === 'kein Panel');
    ({ scan } = await (await fetch(`${base}/scan`)).json());
    assert.deepEqual(scan, second.payload.scan);
    // Aus: keine Aufnahme mehr
    const off = await post('/scan/live', { on: false });
    assert.equal(off.body.status, 'aus');
    const after = screen.st.calls;
    await sleep(1500);
    assert.equal(screen.st.calls, after);
  } finally {
    ws.close();
    await app.stop();
  }
});

test('API Live lesen: aus und gleich wieder an, während eine Lesung läuft, liest weiter', async () => {
  const screen = fakeScreen(await screenOf(ROCK_A));
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-live-scan-'));
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, mining: { scanLiveCpuShare: 1 } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
    services: { 'desktop.screen': screen.service },
  });
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  const live = async (on) =>
    (await fetch(`${base}/scan/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) })).json();
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  await within(new Promise((r) => (ws.onopen = r)), 10000, 'WebSocket offen');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    ws.send(JSON.stringify({ type: 'mining:scan-watch', payload: { on: true } }));
    await live(true);
    // Direkt nach einer Aufnahme (die Lesung läuft) aus und wieder an, z. B. Doppeltipp oder zwei Geräte
    await within(new Promise((r) => (screen.st.onRegion = r)), 20000, 'Aufnahme beim Live-Lesen');
    await live(false);
    assert.equal((await live(true)).on, true);
    const calls = screen.st.calls;
    for (const end = Date.now() + 10000; Date.now() < end && screen.st.calls < calls + 2; ) await sleep(100);
    assert.ok(screen.st.calls >= calls + 2, `liest weiter (${screen.st.calls - calls} Aufnahmen)`);
    const st = await (await fetch(`${base}/scan/live`)).json();
    assert.notEqual(st.status, 'startet');
  } finally {
    ws.close();
    await app.stop();
  }
});

test('API Live lesen ohne Desktop-App: 501, Zustand ohne Aufnahme', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-live-scan-'));
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' } } }, dataRoot, localConfigPath: join(dataRoot, 'local.json') });
  try {
    const base = `http://127.0.0.1:${app.port}/api/mining`;
    const res = await fetch(`${base}/scan/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) });
    assert.equal(res.status, 501);
    const st = await (await fetch(`${base}/scan/live`)).json();
    assert.equal(st.capture, false);
    assert.equal(st.on, false);
    // Ausschalten geht immer
    assert.equal((await fetch(`${base}/scan/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) })).status, 200);
    assert.deepEqual(readdirSync(join(dataRoot, 'mining')).filter((f) => f.startsWith('ocr-samples')), [], 'kein Beispielbild ohne Dev-Schalter');
  } finally {
    await app.stop();
  }
});
