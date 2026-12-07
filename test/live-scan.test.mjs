// Tests für "Live lesen" des Scan-Panels: Abstimmung über aufeinanderfolgende Lesungen (liveScan.ts), Eingaben des
// Nutzers bleiben, Takt (livePacing.ts), echte Steine (stones.json) und der Ablauf in der App mit gefälschtem Bildschirm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { startApp } from '../dist/core/app.js';
import { clearlyDiffer, LiveScanVoter, rockChanged, sameRockStrict, stablePair, UNCLEAR_REPLACE } from '../dist/modules/mining/liveScan.js';
import { DEFAULT_SCAN_PACING, scanPause } from '../dist/modules/mining/livePacing.js';
import { fieldValue } from '../dist/modules/mining/ocr/witness.js';
import { loadStones, matchesTruth, shotRead } from '../scripts/ocr-witness-eval.mjs';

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
  await new Promise((r) => (ws.onopen = r));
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
  await new Promise((r) => (ws.onopen = r));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    ws.send(JSON.stringify({ type: 'mining:scan-watch', payload: { on: true } }));
    await live(true);
    // Direkt nach einer Aufnahme (die Lesung läuft) aus und wieder an, z. B. Doppeltipp oder zwei Geräte
    await new Promise((r) => (screen.st.onRegion = r));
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
