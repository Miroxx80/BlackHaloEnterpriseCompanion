// Lernt die Schrift der Radar-Schilder (src/modules/mining/data/ocr/tagfont.json) aus markierten Schildern, siehe
// src/modules/mining/ocr/tagfont.ts. Quellen: test/fixtures/hud/signature/tags (Ausschnitte mit labels.json) und die
// Bänder in test/fixtures/hud/signature (Kasten aus BANDS unten).
//
// Aufruf (nach npm run build):
//   node scripts/ocr-train-tagfont.mjs [--dry] [--sessions flight1,flight2,set3,...]
// --sessions: aus welchen Sitzungen (labels.json `session`) gelernt wird. Standard flight1,flight2 = das ausgelieferte
// Modell. Die Sätze 3 bis 6 liegen seit 2026-11-28 mit in labels.json (Tests, Messungen), ein Modell aus allen sechs
// Sitzungen ist aber nicht ausgeliefert: Im Angriff "verblasster Strich" las es 25,980 ohne Mittelstrich der 9 (Zoom
// 1,25) mit der Erkennung zusammen als 25080, auch über die Teilpixel-Probe hinweg; das Modell aus Flug 1 + 2 nicht
// (docs/research/mining-companion.md, "Nachlernen mit sechs Sitzungen").
// Misst immer zuerst ehrlich: jedes Schild mit einem Modell, das ohne alle Schilder desselben Werts gelernt hat
// (leave-one-value-out; ein Wert ist für das Modell dann so neu wie eine Signatur, die es nie gesehen hat).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = await import(join(root, 'dist/modules/mining/ocr/tagfont.js'));
const { matchSignature } = await import(join(root, 'dist/modules/mining/signature.js'));
const data = JSON.parse(readFileSync(join(root, 'src/modules/mining/data/dataset.json'), 'utf8'));
const dry = process.argv.includes('--dry');
const si = process.argv.indexOf('--sessions');
const sessions = (si > 0 ? process.argv[si + 1] : 'flight1,flight2').split(',');

/**
 * Schwellen (tagfont.ts), gemessen am 2026-11-28 an 31 Schildern aus dem Aaron Halo und den 3 Bändern, jedes Schild mit
 * einem Modell ohne seinen Wert, dazu je 18 Varianten (Kasten ±1–2 px, halbes Pixel verschoben, unscharf, heller/dunkler,
 * Gamma, JPEG, skaliert 0,85/1,2), 89 Schilder mit vertauschten Ziffern (andere, meist unbekannte Werte) und ~500 andere
 * Textkästen der Bänder (Cockpit, Entfernungen, UNKNOWN):
 * - slot 0: Kein falscher Wert hatte jede Ziffer als beste Ziffer (341 richtige freie Lesungen, 0 falsche; vertauschte
 *   Ziffern: 10 bekannte Werte richtig, 79 unbekannte nichts).
 * - veto 0 (reserviert, seit signatures.ts nur noch liest, wenn beide denselben Wert lesen, ungenutzt): PaddleOCR
 *   allein sollte am gefundenen Schild nur zählen, wenn dort auch jede seiner Ziffern die beste ist. Eine
 *   lockerere Schwelle trennt nicht: falsch gelesen wurde 3,840 statt 3,540 mit -0,081, richtige 19,275 lagen bei
 *   Modellen ohne dieses Bild bei -0,061/-0,073. In den echten Bildern kam keine richtige Lesung über diesen Weg.
 * - pin 0,4: richtige Schilder ab 0,48. Allein nicht trennscharf (Cockpit-Kästen bis ~0,5), entscheidend ist slot.
 *
 * Nachgeprüft 2026-11-28 mit beiden Flügen (85 Ausschnitte, labels.json `session`), Schwellen unverändert. Schild-Schrift
 * allein, gelernt am einen Flug, gemessen am anderen: Flug 1 -> Flug 2 27 richtig / 1 falsch (von 57 Kästen; 16,960
 * als 10800, ein Felsbrocken links wird zur 1), Flug 2 -> Flug 1 20 / 0 (von 31); je Wert ohne ihn 55 / 0 (von 91).
 * Vertauschte Ziffern, Schild-Schrift allein: das Modell aus Flug 1 liest an Flug 2 einmal einen anderen bekannten Wert
 * (17,020 mit 1<->2 = 10,720 als 16720, Abstand 0,001), das aus Flug 2 an Flug 1 dreimal (19,275 mit 1<->2 = 12,975
 * als 12675, 10,620 mit 1<->3 = 12,600 als 12810; Abstand 0,010–0,029), das aus beiden Flügen zweimal (12675, 0,001).
 * slot 0 allein schützt also nicht; geschützt wird durch signatures.ts (die Lexikon-Lesung muss denselben Wert lesen).
 *
 * Nachgeprüft 2026-11-28 mit sechs Sitzungen (200 Ausschnitte, --sessions mit allen), Schwellen unverändert. Je Wert
 * ohne ihn gelernt (Schild-Schrift allein, mit Lage-Entscheid RATIO_TIE): 143 richtig / 3 falsch von 203 (3,170 mit
 * Symbol auf dem Komma -> 3370, 7,110 Tagseite -> 7170, 48,000 -> 46000); die Kette liest dort nichts. Je Sitzung ohne
 * sie gelernt (sigbench/loso6.mjs, Messstand, nicht im Repo): 0 falsch bestätigt; aber der Angriff oben (verblasste 9),
 * deshalb nicht ausgeliefert.
 */
const THRESHOLDS = { pin: 0.4, slot: 0.0, veto: 0.0 };

/** Bänder der Fixtures mit Kasten der Zahl (relativ zum Band). */
const BANDS = [
  { file: 'band-3400-orange.png', value: 3400, box: [319, 116, 34, 19] },
  { file: 'band-4180-prospector-pc-test.png', value: 4180, box: [315, 116, 42, 18] },
  { file: 'band-7200-green.png', value: 7200, box: [309, 186, 34, 10] },
];

const load = async (file) => {
  const { data: px, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: px };
};
const dir = join(root, 'test/fixtures/hud/signature');
const labels = JSON.parse(readFileSync(join(dir, 'tags', 'labels.json'), 'utf8'));
const samples = [];
for (const l of labels.filter((x) => sessions.includes(x.session)))
  samples.push({ name: l.file, img: await load(join(dir, 'tags', l.file)), box: l.box, value: l.value });
for (const b of BANDS) samples.push({ name: b.file, img: await load(join(dir, b.file)), box: b.box, value: b.value });

const lexicon = [];
for (let v = 1000; v <= 300_000; v += 5) if (matchSignature(v, data).exact) lexicon.push(v);

// Leave-one-value-out
const tally = { right: 0, wrong: 0, none: 0, notFound: 0 };
const lines = [];
for (const s of samples) {
  const model = T.trainTagFont(samples.filter((x) => x.value !== s.value), THRESHOLDS);
  const r = T.readTag(s.img, s.box, model, lexicon);
  const outcome = !r ? 'notFound' : r.value === null ? 'none' : r.value === s.value ? 'right' : 'wrong';
  tally[outcome]++;
  lines.push(`${s.name.padEnd(40)} ${String(s.value).padStart(6)} ${outcome.padEnd(8)} ${r ? `frei ${r.best?.free ?? '-'} Abstand ${r.best?.slotMargin.toFixed(3) ?? '-'} Pin ${r.pin.toFixed(2)}` : ''}`);
}
console.log(lines.join('\n'));
console.log(`Ohne den Wert gelernt: richtig ${tally.right}, falsch ${tally.wrong}, nichts ${tally.none}, kein Schild ${tally.notFound} (von ${samples.length})`);

const model = T.trainTagFont(samples, THRESHOLDS);
model.trainedOn = `${model.trainedOn}; je Wert ohne ihn gelernt: richtig ${tally.right}, falsch ${tally.wrong}, nichts ${tally.none + tally.notFound} von ${samples.length}`;
const round = (v) => v.map((x) => Math.round(x * 1e5) / 1e5);
const out = { ...model, templates: Object.fromEntries(Object.entries(model.templates).map(([c, v]) => [c, round(v)])), pinTemplate: round(model.pinTemplate) };
if (dry) console.log('--dry: nicht geschrieben');
else {
  writeFileSync(join(root, 'src/modules/mining/data/ocr/tagfont.json'), JSON.stringify(out) + '\n');
  console.log(`geschrieben: src/modules/mining/data/ocr/tagfont.json (${model.trainedOn})`);
}
