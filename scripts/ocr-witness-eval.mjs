// Vergleichsbilder messen: Wie viele gelbe Felder werden mit weiteren Bildern desselben Steins grün, und wird dabei
// je ein falscher Wert bestätigt? Daten: test/fixtures/hud/witness/stones.json (11 echte Steine, je 4 Bilder,
// mit readScan gelesen, Wahrheit von Hand bestätigt). Regel: src/modules/mining/ocr/witness.ts.
//
//   npm run build && node scripts/ocr-witness-eval.mjs [stones.json]
//
// Ausgabe: 1 primäres Bild + 2 Vergleichsbilder (wie in der App), über alle 4 Drehungen der Reihenfolge; dazu
// jedes Bild als primäres mit den 3 übrigen, alle Paare (1 + 1) und Vergleichsbilder von einem anderen Stein.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { confirmByWitnesses, fieldValue } from '../dist/modules/mining/ocr/witness.js';

export const FIXTURE = fileURLToPath(new URL('../test/fixtures/hud/witness/stones.json', import.meta.url));

export const loadStones = (file = FIXTURE) => JSON.parse(readFileSync(file, 'utf8')).stones;

/** Flache Felder ("mass", "parts.2.pct", ...) -> Lesung wie aus readScan ({ panelFound, draft, marks }). */
export function shotRead(shot) {
  const v = shot.vals;
  const rows = Object.keys(v).filter((k) => /^parts\.\d+\.ore$/.test(k)).length;
  const parts = Array.from({ length: rows }, (_, i) => ({ pct: v[`parts.${i}.pct`] ?? '', ore: v[`parts.${i}.ore`] ?? '', quality: v[`parts.${i}.quality`] ?? '' }));
  return {
    panelFound: shot.found,
    draft: { mass: v.mass ?? '', resistance: v.resistance ?? '', resColor: v.resColor ?? 'white', instability: v.instability ?? '', instColor: v.instColor ?? 'white', scu: v.scu ?? '', gadget: v.gadget ?? '', parts },
    marks: Object.fromEntries(shot.marks.map((k) => [k, 'check'])),
  };
}

/** Stimmt ein bestätigter Wert mit der Wahrheit? Qualität einer Inert-Zeile: leer und "0" sind gleich. */
export function matchesTruth(truth, key, value) {
  const want = truth[key];
  if (want === undefined) return false;
  const inertQuality = /^parts\.\d+\.quality$/.test(key) && truth[key.replace(/quality$/, 'ore')] === 'inert';
  const norm = (s) => (inertQuality && String(s) === '0' ? '' : String(s));
  return norm(value) === norm(want);
}

/**
 * Regel auf alle Steine anwenden. orders: Reihenfolgen der Bild-Indizes, jeweils [primär, ...Vergleichsbilder].
 * Ergebnis: gelb vorher/nachher, falsch bestätigte Felder (mit Angaben) und gezählte Vergleichsbilder.
 */
export function evaluate(stones, orders) {
  const out = { runs: 0, before: 0, after: 0, cleared: 0, wrong: [], counted: 0, witnesses: 0, perStone: {} };
  for (const [stone, { truth, shots }] of Object.entries(stones)) {
    const reads = shots.map(shotRead);
    const mine = (out.perStone[stone] = { before: 0, after: 0 });
    for (const [p, ...w] of orders(shots.length)) {
      const primary = reads[p];
      const res = confirmByWitnesses(primary, w.map((i) => reads[i]));
      const before = Object.keys(primary.marks).length;
      out.runs++;
      out.before += before;
      out.after += before - res.cleared.length;
      out.cleared += res.cleared.length;
      out.counted += res.counted;
      out.witnesses += w.length;
      mine.before += before;
      mine.after += before - res.cleared.length;
      for (const k of res.cleared) {
        const v = fieldValue(primary.draft, k);
        if (!matchesTruth(truth, k, v)) out.wrong.push(`${stone} primär ${shots[p].file} ${k}: ${v} (wahr ${truth[k]})`);
      }
    }
  }
  return out;
}

/** 1 + 2 wie in der App: Drehungen [0,1,2], [1,2,3], [2,3,0], [3,0,1] (jedes Bild einmal primär). */
export const rotations = (n) => Array.from({ length: n }, (_, s) => [0, 1, 2].map((d) => (s + d) % n));
/** Jedes Bild primär, alle übrigen als Vergleichsbilder. */
export const allOthers = (n) => Array.from({ length: n }, (_, p) => [p, ...Array.from({ length: n }, (_, i) => i).filter((i) => i !== p)]);
/** Alle geordneten Paare (primär, ein Vergleichsbild). */
export const pairs = (n) => Array.from({ length: n }, (_, p) => Array.from({ length: n }, (_, w) => [p, w])).flat().filter(([p, w]) => p !== w);

/**
 * Anderer Stein als Vergleichsbild (Nutzer zielt während der Vergleichsbilder schon auf den nächsten): jedes Bild von
 * Stein A primär, je 2 aufeinanderfolgende Bilder von Stein B als Vergleichsbilder, für alle Paare A != B.
 */
export function crossRock(stones) {
  const list = Object.entries(stones);
  const out = { runs: 0, before: 0, after: 0, cleared: 0, wrong: [], counted: 0, witnesses: 0 };
  for (const [a, A] of list) {
    for (const [b, B] of list) {
      if (a === b) continue;
      const n = A.shots.length;
      const m = B.shots.length;
      const orders = () => Array.from({ length: n }, (_, p) => Array.from({ length: m }, (_, i) => [p, n + i, n + ((i + 1) % m)])).flat();
      const r = evaluate({ [`${a} <- ${b}`]: { truth: A.truth, shots: [...A.shots, ...B.shots] } }, orders);
      for (const k of ['runs', 'before', 'after', 'cleared', 'counted', 'witnesses']) out[k] += r[k];
      out.wrong.push(...r.wrong);
    }
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const stones = loadStones(process.argv[2]);
  const show = (title, r) => {
    console.log(`${title}: ${r.runs} Lesungen, gelb ${r.before} -> ${r.after} (${Math.round((100 * r.cleared) / r.before)} % weniger), ${r.cleared} bestätigt, falsch bestätigt: ${r.wrong.length}, Vergleichsbilder gezählt ${r.counted} von ${r.witnesses}`);
    for (const l of r.wrong) console.log('   FALSCH', l);
  };
  const app = evaluate(stones, rotations);
  for (const [stone, s] of Object.entries(app.perStone)) console.log(`  ${stone.padEnd(22)} gelb ${String(s.before).padStart(3)} -> ${s.after}`);
  show('1 + 2 Vergleichsbilder (wie in der App, 4 Drehungen)', app);
  show('1 + 3 Vergleichsbilder (alle übrigen)', evaluate(stones, allOthers));
  show('1 + 1 (alle Paare)', evaluate(stones, pairs));
  show('1 + 2 von einem anderen Stein', crossRock(stones));
}
