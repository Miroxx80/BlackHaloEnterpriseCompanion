// Tests für "Live lesen" ab 0.3.11 (Mining 0.4.0): Sparmodus-Fix (slowPc über den Median), Leistung "Power" (gelbe
// Vorschau, Burst im 1-s-Takt, Korrekturen K/Y/P, Konto total), Einstellung und Zeitleisten-Log. Die Tests für den
// Modus "Sparsam" (Verhalten bis 0.3.10) stehen unverändert in test/live-scan.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScanScheduler } from '../dist/modules/mining/livePacing.js';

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
