// Tests für das Einlesen von Screenshots (OCR-Grundgerüst): Farben, Auswertung, Schnittstelle.
// Die Texterkennung selbst ist austauschbar; hier wird alles geprüft, was unabhängig davon funktioniert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { startApp } from '../dist/core/app.js';
import { loadScreen, crop, textColor, blockArtifacts } from '../dist/modules/mining/ocr/image.js';
import { PROSPECTOR_1080 } from '../dist/modules/mining/ocr/layout.js';
import { cleanNumber, impossibleLeadingZero, leadingZeroAsEight, matchOre, resolvePercents, zeroEightVariants, massScuPlausible } from '../dist/modules/mining/ocr/parse.js';
import { expectedMass, readScan } from '../dist/modules/mining/ocr/pipeline.js';
import { noReader } from '../dist/modules/mining/ocr/engine.js';
import { createPaddleDetector, createPaddleReader } from '../dist/modules/mining/ocr/paddle.js';
import { loadGlyphModel, validModel, glyphFeatures, classify, trainClassifier, PIXEL_DIMS, SHAPE_DIMS } from '../dist/modules/mining/ocr/glyphs.js';
import { matchParts, compareScan } from '../scripts/ocr-compare.mjs';
import { confusableSignatures, conflictingSignatures, DEFAULT_LEXICON, DEFAULT_TRACKER, lexiconPasses, liveFrame, lookDiff, readSignatures, shiftedCrop, signatureLook, SignatureTracker, TAG_FIT_MIN } from '../dist/modules/mining/ocr/signatures.js';
import { buildLexicon, ctcLogLik, differByOne1, digitNeighbours, freeCovers, LEXICON_CHARS, plausibleDigits, readLexicon, signatureFormats } from '../dist/modules/mining/ocr/lexicon.js';
import { findPin } from '../dist/modules/mining/ocr/pin.js';
import { layoutValue, loadTagFont, locateTag, RATIO_TIE, readTag, trainTagFont } from '../dist/modules/mining/ocr/tagfont.js';
import { knownSignatures, matchSignature } from '../dist/modules/mining/signature.js';

const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url));
const data = JSON.parse(readFileSync(new URL('../src/modules/mining/data/dataset.json', import.meta.url), 'utf8'));
const HUD = ['hud/prospector-helix1-20pct.webp', 'hud/prospector-helix1-50pct.webp', 'hud/prospector-helix1-100pct.webp'];

test('Farbe von Resistenz/Instabilität: weiß in den HUD-Bildern, grün/rot im Titan-Scan', async () => {
  for (const f of HUD) {
    const img = await loadScreen(fixture(f), PROSPECTOR_1080);
    assert.equal(textColor(crop(img, PROSPECTOR_1080.resistance)).color, 'white', f);
    assert.equal(textColor(crop(img, PROSPECTOR_1080.instability)).color, 'white', f);
  }
  // Titan-Scan (Ausschnitt, heller Planetenhintergrund): Resistenz grün, Instabilität rot, Masse weiß
  const { data: px, info } = await sharp(fixture('scan-panel/titanium-458kg.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { width: info.width, height: info.height, data: px };
  assert.equal(textColor(crop(img, [125, 85, 23, 10])).color, 'white');
  assert.equal(textColor(crop(img, [125, 105, 25, 12])).color, 'green');
  assert.equal(textColor(crop(img, [124, 128, 24, 12])).color, 'red');
});

test('Zahlen und Erznamen aus gelesenen Texten', () => {
  assert.equal(cleanNumber('58.23'), '58.23');
  assert.equal(cleanNumber('0%'), '0');
  assert.equal(cleanNumber('O%'), '0'); // O statt 0
  assert.equal(cleanNumber('2,927', { int: true }), '2927');
  assert.equal(cleanNumber('901.80m'), '901.80m');
  assert.equal(cleanNumber('12a'), null);
  const ore = (t) => matchOre(t, data.ores);
  assert.deepEqual(ore('HEPH (RAW)'), { id: 'Raw_Hephaestanite', exact: true }); // eindeutige Abkürzung der Prospector
  assert.deepEqual(ore('TITANIUM (ORE)'), { id: 'Ore_Titanium', exact: true });
  assert.deepEqual(ore('QUARTZ (RAW)'), { id: 'Raw_Quartz', exact: true });
  assert.equal(ore('SILICON (RAW)').id, 'Raw_Silicon');
  assert.equal(ore('INERT MATERIALS').id, 'inert');
  assert.equal(ore('TITANIVM (ORE)').id, 'Ore_Titanium'); // ein Lesefehler
  assert.equal(ore('XYZ'), null);
});

test('Durchgestrichene Null: 0/8-Verwechslung über die Summe der Anteile auflösen', () => {
  assert.deepEqual(zeroEightVariants('80'), ['80', '00', '88', '08']);
  // Echte Werte 8.31 % + 91.69 %; gelesen "0.31" -> Summe 92 % -> Tausch auf 8.31 und markieren
  const r = resolvePercents(['0.31', '91.69']);
  assert.deepEqual(r.values, ['8.31', '91.69']);
  assert.deepEqual(r.changed, [0]);
  assert.equal(r.ok, true);
  // Stimmt schon: nichts ändern
  assert.deepEqual(resolvePercents(['4.14', '3.58', '42.18', '3.88', '46.27']).changed, []);
  // Masse/SCU: 2927 kg bei 9,84 SCU passt; bei 0,5 SCU wäre die Dichte 41 (dichter als jedes Erz)
  assert.equal(massScuPlausible('2927', '9.84'), true);
  assert.equal(massScuPlausible('2927', '0.5'), false);
});

test('Ablauf: Panel erkennen, Farben übernehmen; ohne Panel nichts übernehmen', async () => {
  const { result, panelPng } = await readScan(fixture(HUD[0]), noReader, data.ores);
  assert.equal(result.panelFound, true);
  assert.deepEqual([result.draft.resColor, result.draft.instColor], ['white', 'white']);
  assert.ok(panelPng.length > 1000);
  const black = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#05080c' } }).png().toBuffer();
  const empty = await readScan(black, noReader, data.ores);
  assert.equal(empty.result.panelFound, false);
  await assert.rejects(readScan(await sharp({ create: { width: 800, height: 800, channels: 3, background: '#000' } }).png().toBuffer(), noReader, data.ores), /16:9/);
});

test('API: Screenshot einlesen, in den gemeinsamen Scan übernehmen, Beispiel speichern, Markierungen', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ocr-api-'));
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, dev: { saveOcrSamples: true } } }, dataRoot });
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  try {
    // Vorher: Resistenz rot gesetzt
    await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', ops: [{ op: 'set', field: 'resColor', value: 'red' }] }) });
    const res = await fetch(`${base}/ocr?apply=1`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: fixture(HUD[1]) });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.applied, true);
    const shared = await (await fetch(`${base}/scan`)).json();
    assert.equal(shared.scan.resColor, 'white'); // vom Screenshot übernommen
    assert.ok(readdirSync(join(dataRoot, 'mining', 'ocr-samples')).some((f) => f.endsWith('-panel.png')));

    assert.equal((await fetch(`${base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: Buffer.from('kein bild') })).status, 500);
    assert.equal((await fetch(`${base}/ocr`, { method: 'POST' })).status, 400);

    // Markierungen: per replace gesetzt, durch Bearbeiten des Felds entfernt, bei Zeile-Löschen verschoben
    const replace = { ...shared.scan, parts: [{ pct: '1', ore: '', quality: '' }, { pct: '2', ore: '', quality: '' }], marks: { mass: 'check', 'parts.1.pct': 'check' } };
    let s = await (await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', ops: [{ op: 'replace', scan: replace }] }) })).json();
    assert.deepEqual(s.scan.marks, { mass: 'check', 'parts.1.pct': 'check' });
    s = await (await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', ops: [{ op: 'set', field: 'mass', value: '1' }, { op: 'removePart', index: 0 }] }) })).json();
    assert.deepEqual(s.scan.marks, { 'parts.0.pct': 'check' });
    const bad = await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', ops: [{ op: 'replace', scan: { ...replace, marks: { gibtsnicht: 'check' } } }] }) });
    assert.equal(bad.status, 400);
    // __proto__ entfernt Fastify schon beim Einlesen (Schutz gegen Prototype-Pollution)
    const proto = await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"origin":"t","ops":[{"op":"replace","scan":' + JSON.stringify({ ...replace, marks: {} }).replace('"marks":{}', '"marks":{"__proto__":{"polluted":true}}') + '}]}' });
    assert.ok([200, 400].includes(proto.status));
    assert.equal({}.polluted, undefined);
  } finally {
    await app.stop();
  }
});

const OCR_DIR = new URL('../src/modules/mining/data/ocr', import.meta.url).pathname;
// Mit der eigenen Ziffernerkennung wie in der App. Sie hat die Testbilder nie gelernt (ocr-train-glyphs.mjs nimmt
// Scans aus, deren Bild in test/fixtures liegt): Die Tests prüfen sie also an fremden Bildern.
const paddle = { reader: createPaddleReader(OCR_DIR), detector: createPaddleDetector(OCR_DIR), glyphs: loadGlyphModel(OCR_DIR) };

test('Führende 0: an echten Lesungen gemessen fast immer eine 8, echte Nullen ("0", "0.45") nie verändert', () => {
  const lz = JSON.parse(readFileSync(new URL('./fixtures/hud/lead-zero.json', import.meta.url), 'utf8'));
  let right = 0;
  for (const c of lz.cases) {
    assert.ok(impossibleLeadingZero(c.raw), c.scan);
    const alt = leadingZeroAsEight(c.raw);
    assert.equal(alt, `8${c.raw.slice(1)}`, c.scan);
    if (c.truth == null) continue;
    if (c.lost) assert.notEqual(alt, c.truth, `${c.scan}: Ziffern verloren, bleibt falsch (aber gelb)`);
    else assert.equal(alt, c.truth, `${c.scan} ${c.field}`);
    if (alt === c.truth) right++;
    // Die eigene Ziffernerkennung (beste Ziffer außer 0) wäre nie besser als die 8 gewesen
    if (!c.lost) assert.ok(c.glyph.every((g) => g === '8') || alt === c.truth, c.scan);
  }
  assert.equal(right, 8);
  assert.ok(lz.cases.some((c) => c.glyph.includes('9') && c.truth === '853'), 'Ziffernerkennung hätte dort 9 gewählt (falsch)');
  for (const v of [...lz.legit, '0.31', '0.5', '100', '1000', '8.31']) {
    assert.equal(impossibleLeadingZero(v), false, v);
    assert.equal(leadingZeroAsEight(v), null, v);
  }
  // Die Summe der Anteile wählt nie eine Variante mit führender Null ("83.53" -> "03.53")
  const r = resolvePercents(['83.53', '96.47']);
  assert.deepEqual(r.values, ['83.53', '96.47']);
  assert.equal(r.ok, false);
  assert.deepEqual(resolvePercents(['0.31', '91.69']).values, ['8.31', '91.69'], '"0.31" ist erlaubt, die Tauschung bleibt');
});

/** Ganzen Screenshot um dx/dy verschieben (so wie das Panel im Spiel wandert). */
async function shiftScreen(buf, dx, dy) {
  const src = await sharp(buf).removeAlpha().extract({ left: Math.max(0, -dx), top: Math.max(0, -dy), width: 1920 - Math.abs(dx), height: 1080 - Math.abs(dy) }).png().toBuffer();
  return sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#202020' } }).composite([{ input: src, left: Math.max(0, dx), top: Math.max(0, dy) }]).png().toBuffer();
}

/** Sicherheitsregel: Jeder Wert, der vom echten Wert abweicht, ist zum Prüfen markiert. */
function silentErrors(result, truth) {
  const d = result.draft;
  const expected = {
    mass: truth.mass, resistance: truth.resistance.value, instability: truth.instability.value, scu: truth.scu,
    ...Object.fromEntries(truth.parts.flatMap((p, i) => [[`parts.${i}.pct`, p.pct], [`parts.${i}.quality`, p.quality]])),
  };
  const read = {
    mass: d.mass, resistance: d.resistance, instability: d.instability, scu: d.scu,
    ...Object.fromEntries(d.parts.flatMap((p, i) => [[`parts.${i}.pct`, p.pct], [`parts.${i}.quality`, p.quality]])),
  };
  // Fehlende Zeile: gilt als gewarnt, wenn die Anteile markiert sind (dann steht auch "Fehlt eine Zeile?" da)
  const pctMarked = Object.keys(result.marks).some((k) => /^parts\.\d+\.pct$/.test(k));
  const missing = (k) => /^parts\.(\d+)\./.test(k) && !d.parts[+k.split('.')[1]] && pctMarked;
  const wrong = Object.keys(expected).filter((k) => Number(read[k] ?? NaN) !== Number(expected[k]) && !result.marks[k] && !missing(k));
  return wrong.map((k) => `${k}=${read[k]} (echt ${expected[k]})`);
}

for (const [name, dx, dy] of [['Standard-Lage', 0, 0], ['Panel verschoben wie im PC-Test', 12, 95]]) {
  test(`PaddleOCR am echten Screenshot (${name}): Panel gefunden, Werte gelesen, kein falscher Wert unmarkiert`, async () => {
    const truth = JSON.parse(readFileSync(new URL('./fixtures/hud/prospector-helix1-20pct.json', import.meta.url), 'utf8')).scan;
    const screen = await shiftScreen(await sharp(fixture(HUD[0])).resize(1920, 1080, { fit: 'fill' }).png().toBuffer(), dx, dy);
    const { result, panelPng } = await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.ok(result.panelFound);
    assert.ok(Math.abs(result.offset[0] - dx) <= 4 && Math.abs(result.offset[1] - dy) <= 4, `Versatz ${result.offset}`);
    const d = result.draft;
    assert.equal(d.mass, String(truth.mass));
    assert.deepEqual(d.parts.map((p) => p.ore), ['Raw_Silicon', 'Raw_Hephaestanite', 'Raw_Hephaestanite', 'Raw_Quartz', 'inert']);
    assert.deepEqual(silentErrors(result, truth), []);
    assert.ok(!result.marks['parts.0.ore'] && !result.marks['parts.4.ore'], `eindeutige Erznamen nicht markiert: ${result.raw['parts.0.ore']} / ${result.raw['parts.4.ore']}`);
    assert.equal(result.scale, 1);
    // Beispielbild enthält den ganzen (erweiterten) Suchbereich
    const meta = await sharp(panelPng).metadata();
    assert.equal(`${meta.width}x${meta.height}`, `${PROSPECTOR_1080.wide[2]}x${PROSPECTOR_1080.wide[3]}`);
  });
}

test('PC-Test-Bilder mit bekannten Werten: kein falscher Wert und kein falsches Erz unmarkiert', async () => {
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  for (const [file, truth] of Object.entries(truths)) {
    // Suchbereich (576x608 ab 1184,392) zurück an seine Stelle im Bild
    const screen = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } })
      .composite([{ input: await sharp(fixture(`hud/panel-2026-11-26/${file}`)).png().toBuffer(), left: 1184, top: 392 }]).png().toBuffer();
    const { result } = await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.ok(result.panelFound, file);
    assert.deepEqual(silentErrors(result, truth), [], file);
    // Farbe wie im Spiel (meist weiß; der Farbsaum darf nicht als grün/rot gelten)
    assert.deepEqual([result.draft.resColor, result.draft.instColor], [truth.resistance.color ?? 'white', truth.instability.color ?? 'white'], file);
    const rowsWarned = Object.keys(result.marks).some((k) => /^parts\.\d+\.pct$/.test(k));
    const wrongOre = truth.parts.map((p, i) => i).filter((i) => (result.draft.parts[i] ? result.draft.parts[i].ore !== truth.parts[i].ore && !result.marks[`parts.${i}.ore`] : !rowsWarned));
    assert.deepEqual(wrongOre, [], `${file}: falsches Erz unmarkiert`);
  }
});

test('Panel finden in den Scans vom PC-Test (heller Planet, Panel bis 96 px verschoben)', async () => {
  // Gespeicherte Panel-Ausschnitte (200x265 ab 1355,475) zurück an ihre Stelle im Bild
  const expected = [[1, -2], [-3, 15], [16, 94], [7, 96], [12, 92]];
  for (const [i, [ex, ey]] of expected.entries()) {
    const screen = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } })
      .composite([{ input: fixture(`hud/panel-2026-11-26/scan-${i + 1}.png`), left: 1355, top: 475 }]).png().toBuffer();
    const { result } = await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.ok(result.panelFound, `Scan ${i + 1}`);
    assert.ok(Math.abs(result.offset[0] - ex) <= 4 && Math.abs(result.offset[1] - ey) <= 4, `Scan ${i + 1}: Versatz ${result.offset}`);
    assert.ok(result.anchors.length >= 3, `Scan ${i + 1}: ${result.anchors}`);
  }
  // Ohne Panel: nichts gefunden
  const empty = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } }).png().toBuffer();
  assert.equal((await readScan(empty, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs })).result.panelFound, false);
});

/** Screenshot um die Bildmitte skalieren, wie sich das HUD mit dem FOV ändert (k < 1: höheres FOV), wieder 1920x1080. */
async function zoomScreen(buf, k) {
  const [w, h] = [Math.round(1920 * k), Math.round(1080 * k)];
  const big = await sharp(buf).removeAlpha().resize(w, h, { kernel: 'lanczos3' }).png().toBuffer();
  if (k >= 1) return sharp(big).extract({ left: Math.round((w - 1920) / 2), top: Math.round((h - 1080) / 2), width: 1920, height: 1080 }).png().toBuffer();
  return sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } })
    .composite([{ input: big, left: Math.round((1920 - w) / 2), top: Math.round((1080 - h) / 2) }]).png().toBuffer();
}

/** Gespeicherten Suchbereich (576x608 ab 1184,392) zurück an seine Stelle in einem 1920x1080-Bild. */
const regionScreen = async (input) =>
  sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } })
    .composite([{ input: await sharp(input).png().toBuffer(), left: 1184, top: 392 }]).png().toBuffer();

/** Erze und Zeilen: alle Zeilen da (keine verloren), jedes Erz richtig oder markiert. */
function checkRows(result, truth, what) {
  assert.equal(result.draft.parts.length, truth.parts.length, `${what}: Zeilen ${result.draft.parts.map((p) => p.pct)}`);
  const wrongOre = truth.parts.map((p, i) => i).filter((i) => result.draft.parts[i].ore !== truth.parts[i].ore && !result.marks[`parts.${i}.ore`]);
  assert.deepEqual(wrongOre, [], `${what}: falsches Erz unmarkiert`);
}

for (const k of [0.78, 1.15]) {
  test(`Anderes FOV (HUD-Maßstab ${k}): Maßstab erkannt, gleiche Werte gelesen oder markiert, keine Zeile verloren`, async () => {
    const helix = JSON.parse(readFileSync(new URL('./fixtures/hud/prospector-helix1-20pct.json', import.meta.url), 'utf8')).scan;
    const ids = ['Raw_Silicon', 'Raw_Hephaestanite', 'Raw_Hephaestanite', 'Raw_Quartz', 'inert']; // Namen wie im HUD -> Kennungen
    helix.parts = helix.parts.map((p, i) => ({ ...p, ore: ids[i] }));
    const regions = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
    const cases = [
      ['Vollbild Helix', await sharp(fixture(HUD[0])).resize(1920, 1080, { fit: 'fill' }).png().toBuffer(), helix],
      ['region-rock-3698kg', await regionScreen(fixture('hud/panel-2026-11-26/region-rock-3698kg.webp')), regions['region-rock-3698kg.webp']],
    ];
    for (const [what, screen, truth] of cases) {
      // Mit Ziffernerkennung wie in der App, Zeilenabstand-Sperre absichtlich weit: Sie darf trotzdem nicht greifen
      const wide = { ...paddle.glyphs, rowPitch: [5, 40] };
      const { result } = await readScan(await zoomScreen(screen, k), paddle.reader, data.ores, { detector: paddle.detector, glyphs: wide });
      assert.ok(result.panelFound, what);
      assert.ok(Math.abs(result.scale - k) <= 0.03, `${what}: Maßstab ${result.scale}`);
      assert.deepEqual(silentErrors(result, truth), [], what);
      assert.deepEqual([result.draft.resColor, result.draft.instColor], [truth.resistance.color ?? 'white', truth.instability.color ?? 'white'], what);
      checkRows(result, truth, what);
    }
  });
}

test('FOV 100 (echte Scans eines Freundes): Panel ~0,86x erkannt, erste Zeile unter dem Balken gelesen, nichts still falsch', async () => {
  const dir = new URL('./fixtures/hud/panel-fov100/', import.meta.url);
  const ids = readdirSync(dir).filter((f) => f.endsWith('-truth.json')).map((f) => f.slice(0, -'-truth.json'.length));
  assert.equal(ids.length, 2);
  for (const id of ids) {
    // Format wie bei "Alles geprüft" (Texte) -> wie regions.json (Zahlen, Werte mit Farbe)
    const scan = JSON.parse(readFileSync(new URL(`${id}-truth.json`, dir), 'utf8')).scan;
    const truth = {
      mass: Number(scan.mass), scu: Number(scan.scu),
      resistance: { value: Number(scan.resistance), color: scan.resColor }, instability: { value: Number(scan.instability), color: scan.instColor },
      parts: scan.parts.map((p) => ({ pct: Number(p.pct), ore: p.ore, quality: Number(p.quality || 0) })),
    };
    const { result } = await readScan(await regionScreen(fixture(`hud/panel-fov100/${id}-panel.png`)), paddle.reader, data.ores, { detector: paddle.detector });
    assert.ok(result.panelFound, id);
    assert.ok(result.scale > 0.83 && result.scale < 0.9, `${id}: Maßstab ${result.scale}`);
    assert.ok(result.offset[0] < -40, `${id}: Panel weiter links (${result.offset})`);
    assert.deepEqual(silentErrors(result, truth), [], id);
    assert.deepEqual([result.draft.resColor, result.draft.instColor], ['white', 'white'], id);
    checkRows(result, truth, id);
    // Diese beiden Scans liest die OCR vollständig richtig (markiert ist trotzdem einiges)
    assert.deepEqual(result.draft.parts.map((p) => Number(p.pct)), truth.parts.map((p) => p.pct), id);
    assert.equal(Number(result.draft.mass), truth.mass, id);
    // Zeilenabstand im Screenshot (nicht im umgerechneten Bild): kleiner als bei FOV 86
    assert.ok(result.rowPitch > 15 && result.rowPitch < 18, `${id}: Zeilenabstand ${result.rowPitch}`);
    // Eigene Ziffernerkennung hat nur FOV 86 gelernt: bei umgerechnetem Panel nie benutzt (gleiche Markierungen)
    const withGlyphs = (await readScan(await regionScreen(fixture(`hud/panel-fov100/${id}-panel.png`)), paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs })).result;
    assert.deepEqual(withGlyphs.marks, result.marks, `${id}: Ziffernerkennung bei anderem Maßstab benutzt`);
    assert.deepEqual(withGlyphs.draft, result.draft, id);
  }
});

test('Maßstab nicht sicher bestimmbar (nur zwei Beschriftungen): alle Werte markiert', async () => {
  // RES:, INST: und COMP. übermalen: Es bleiben RESULTS und MASS, daraus lässt sich der Maßstab nicht prüfen
  const base = await sharp(fixture(HUD[0])).resize(1920, 1080, { fit: 'fill' }).png().toBuffer();
  const patch = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#000000' } }).png().toBuffer();
  const screen = await sharp(base)
    .composite([
      { input: await patch(46, 22), left: 1360, top: 545 },
      { input: await patch(46, 22), left: 1360, top: 565 },
      { input: await patch(62, 24), left: 1360, top: 616 },
    ])
    .png()
    .toBuffer();
  const { result } = await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector });
  assert.ok(result.panelFound);
  assert.deepEqual(result.anchors.sort(), ['mass', 'results']);
  for (const k of ['mass', 'resistance', 'instability', 'scu', 'resColor', 'instColor', 'parts.0.pct', 'parts.0.ore', 'parts.0.quality']) {
    assert.equal(result.marks[k], 'check', k);
  }
  assert.ok(result.notes.some((n) => /nicht sicher erkannt/.test(n)), result.notes.join(' | '));
});

test('API: "Am PC einlesen" nimmt über die Desktop-App auf, ohne Desktop-App 501', async () => {
  const opts = (dataRoot) => ({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' } } }, dataRoot });
  // Ohne Desktop-App: Knopf ausgeblendet, Route lehnt ab
  const plain = await startApp(opts(mkdtempSync(join(tmpdir(), 'bh-cap-'))));
  try {
    const base = `http://127.0.0.1:${plain.port}/api/mining`;
    assert.equal((await (await fetch(`${base}/ocr`)).json()).capture, false);
    assert.equal((await fetch(`${base}/ocr/capture`, { method: 'POST' })).status, 501);
  } finally {
    await plain.stop();
  }
  // Mit Desktop-App: Aufnahme wird gelesen und übernommen; Fehler der Aufnahme -> 502
  let fail = false;
  const capture = async () => {
    if (fail) throw new Error('kaputt');
    return sharp(fixture(HUD[1])).png().toBuffer();
  };
  const app = await startApp({ ...opts(mkdtempSync(join(tmpdir(), 'bh-cap-'))), services: { 'desktop.screen': { capture } } });
  try {
    const base = `http://127.0.0.1:${app.port}/api/mining`;
    assert.equal((await (await fetch(`${base}/ocr`)).json()).capture, true);
    const res = await fetch(`${base}/ocr/capture`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.applied, true);
    assert.equal((await (await fetch(`${base}/scan`)).json()).scan.mass, out.draft.mass);
    fail = true;
    const bad = await fetch(`${base}/ocr/capture`, { method: 'POST' });
    assert.equal(bad.status, 502);
    assert.match((await bad.json()).error, /kaputt/);
  } finally {
    await app.stop();
  }
});

test('API: "Alles geprüft" nach einer OCR speichert den korrigierten Scan als Wahrheit (Trainingsdaten)', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-truth-'));
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, dev: { saveOcrSamples: true } } }, dataRoot });
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  const post = (ops) => fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', ops }) });
  try {
    const out = await (await fetch(`${base}/ocr?apply=1`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: fixture(HUD[0]) })).json();
    assert.equal(out.applied, true);
    let shared = await (await fetch(`${base}/scan`)).json();
    const id = shared.scan.ocrSample;
    assert.match(id, /^[\w-]+$/, 'Scan kennt sein Beispiel, solange er nicht bestätigt ist');
    // Korrigieren lässt die Kennung stehen
    shared = await (await post([{ op: 'set', field: 'instability', value: '58.23' }])).json();
    assert.equal(shared.scan.ocrSample, id);
    // Bestätigen: Beispiel wandert nach confirmed/, Wahrheit = korrigierter Scan
    shared = await (await post([{ op: 'set', field: 'mass', value: '2927' }, { op: 'unmark', sample: id }, { op: 'reset' }])).json();
    assert.equal(shared.scan.mass, '', 'reset im selben Paket wirkt danach');
    assert.equal(shared.scan.ocrSample, undefined);
    const dir = join(dataRoot, 'mining', 'ocr-samples', 'confirmed');
    assert.deepEqual(readdirSync(dir).sort(), [`${id}-panel.png`, `${id}-result.json`, `${id}-truth.json`]);
    const truth = JSON.parse(readFileSync(join(dir, `${id}-truth.json`), 'utf8'));
    assert.equal(truth.scan.instability, '58.23');
    assert.equal(truth.scan.mass, '2927');
    assert.equal(truth.scan.marks, undefined);
    // Wahrheit = Stand im Moment der Bestätigung, nicht nach dem reset im selben Paket
    assert.equal(truth.scan.parts.length > 1, true);
    assert.ok(!readdirSync(join(dataRoot, 'mining', 'ocr-samples')).some((f) => f.startsWith(id)), 'nicht mehr bei den unbestätigten');
    // Nochmal bestätigen oder ohne OCR: nichts passiert
    assert.equal((await post([{ op: 'unmark', sample: id }])).status, 200);
    assert.equal(readdirSync(dir).length, 3);
    // Veraltete Bestätigung (Gerät hat noch das alte Beispiel): neue OCR bleibt unbestätigt und markiert
    await fetch(`${base}/ocr?apply=1`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: fixture(HUD[2]) });
    const fresh = (await (await fetch(`${base}/scan`)).json()).scan;
    shared = await (await post([{ op: 'unmark', sample: id }])).json();
    assert.equal(shared.scan.ocrSample, fresh.ocrSample);
    assert.deepEqual(shared.scan.marks, fresh.marks);
    assert.equal(readdirSync(dir).length, 3);
    // Neue Werte von Hand (replace/reset) beenden den Bezug zum Beispiel; ungültige Kennungen werden abgelehnt
    await fetch(`${base}/ocr?apply=1`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: fixture(HUD[1]) });
    shared = await (await post([{ op: 'reset' }])).json();
    assert.equal(shared.scan.ocrSample, undefined);
    assert.equal((await post([{ op: 'replace', scan: { ...shared.scan, ocrSample: '../../x' } }])).status, 400);
    // Gerät ohne offene OCR ('') bestätigt nicht versehentlich eine frische OCR; Eingaben zum alten Stand: 409
    await fetch(`${base}/ocr?apply=1`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: fixture(HUD[1]) });
    const ocr2 = (await (await fetch(`${base}/scan`)).json()).scan;
    shared = await (await post([{ op: 'unmark', sample: '' }])).json();
    assert.equal(shared.scan.ocrSample, ocr2.ocrSample);
    assert.deepEqual(shared.scan.marks, ocr2.marks);
    const stale = await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', base: id, ops: [{ op: 'set', field: 'mass', value: '1' }] }) });
    assert.equal(stale.status, 409);
    assert.equal((await (await fetch(`${base}/scan`)).json()).scan.mass, ocr2.mass);
    const ok = await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', base: ocr2.ocrSample, ops: [{ op: 'set', field: 'mass', value: '1' }] }) });
    assert.equal(ok.status, 200);
  } finally {
    await app.stop();
  }
});

test('Fremder Text direkt neben dem Panel wird nicht in Werte oder Qualität gelesen (Review-Fund)', async () => {
  // Echtes Bild; die Ziffern der Masse ("2296") werden rechts neben das Panel kopiert, in die INST-Zeile und Zeile 2
  const truth = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'))['region-dark-ice-2296kg.png'];
  const base = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } })
    .composite([{ input: fixture('hud/panel-2026-11-26/region-dark-ice-2296kg.png'), left: 1184, top: 392 }]).png().toBuffer();
  const digits = await sharp(base).extract({ left: 1455, top: 523, width: 38, height: 21 }).png().toBuffer();
  for (const [x, y] of [[1560, 562], [1556, 668], [1555, 653]]) {
    const screen = await sharp(base).composite([{ input: digits, left: x, top: y }]).png().toBuffer();
    const { result } = await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.deepEqual(silentErrors(result, truth), [], `Einfügung bei ${x},${y}`);
  }
});

test('Erznamen: ganzer kurzer Name mit sauberer Form ist sicher, ähnliche Namen nicht', () => {
  assert.deepEqual(matchOre('TIN (ORE)', data.ores), { id: 'Ore_Tin', exact: true }); // "TIT..." betrifft nur Abkürzungen
  assert.deepEqual(matchOre('TIN(ORE)', data.ores), { id: 'Ore_Tin', exact: true });
  assert.equal(matchOre('TINCORE)', data.ores).exact, false, 'Form verstümmelt');
  assert.equal(matchOre('TIN', data.ores).exact, false, 'ohne Form');
  assert.equal(matchOre('TARANITE (RAW)', data.ores).exact, false, 'LARANITE ist einen Buchstaben entfernt');
});

test('Erznamen: eindeutige Abkürzung nur sicher, wenn kein anderes Erz einen Buchstaben entfernt ist', () => {
  assert.deepEqual(matchOre('HEPH (RAW)', data.ores), { id: 'Raw_Hephaestanite', exact: true });
  assert.deepEqual(matchOre('QUARTZ (RAW)', data.ores), { id: 'Raw_Quartz', exact: true });
  assert.equal(matchOre('QUAR (RAW)', data.ores)?.exact, false, 'QUAN (Quantainium) ist einen Buchstaben entfernt');
  const lara = matchOre('LARA (RAW)', data.ores);
  if (lara) assert.equal(lara.exact, false, 'TARA (Taranite) ist einen Buchstaben entfernt');
});

test('Farbe: leicht grün/rot getöntes Weiß ist unsicher (Review-Fund)', () => {
  const solid = (r, g, b) => {
    const data = Buffer.alloc(30 * 20 * 3);
    for (let i = 0; i < 30 * 20; i++) {
      const on = i % 30 > 5 && i % 30 < 25 && Math.floor(i / 30) > 5 && Math.floor(i / 30) < 15;
      data.set(on ? [r, g, b] : [20, 20, 20], i * 3);
    }
    return { width: 30, height: 20, data };
  };
  for (const c of [[200, 222, 200], [222, 200, 200]]) {
    const res = textColor(solid(...c));
    assert.ok(res.color !== 'white' || res.share < 0.7, `${c}: ${JSON.stringify(res)}`);
  }
  assert.ok(textColor(solid(230, 232, 228)).share >= 0.7, 'echtes Weiß bleibt sicher');
});

const signatureBand = async (file) => {
  const { data: px, info } = await sharp(fixture(`hud/signature/${file}`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: px };
};

test('Radar-Signatur live: Marker im Band gefunden (orange, grün, blau), kein Fehlgriff auf UNKNOWN/Entfernung/Kurs', async () => {
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  // Grün und PC-Test: Pin und Lexikon finden den richtigen Wert, die Schild-Schrift findet das Schild aber nicht
  // (gelernt fast nur an orangen 1080p-Schildern) -> keine Lesung (das Lexikon allein reicht nicht mehr, no-tag)
  for (const [file, want, reads0] of [['band-3400-orange.png', 3400, [3400]], ['band-7200-green.png', 7200, []], ['band-4180-prospector-pc-test.png', 4180, []]]) {
    const img = await signatureBand(file);
    const trace = [];
    const reads = await readSignatures(img, paddle.reader, paddle.detector, isKnown, undefined, undefined, trace, { known });
    assert.deepEqual(reads.map((r) => r.value), reads0, file);
    const lex = trace.find((b) => b.best !== undefined);
    assert.equal(lex.best, want, file);
    if (!reads0.length) assert.equal(lex.dropped, 'no-tag', file);
    // Nur der Kasten am Schild hat einen Pin; Kurs "267°", "5.0km", "UNKNOWN" usw. werden gar nicht erst gelesen
    const withPin = trace.filter((b) => b.pin);
    assert.equal(withPin.length, 1, `${file}: ${JSON.stringify(withPin)}`);
    assert.ok(trace.filter((b) => b.dropped === 'no-pin').length >= 3, file);
  }
});

/** Lesungen der Stufe 'strong' (die frühere Lesung; nur sie kann aus einem Bild angezeigt werden). */
const strong = (reads) => reads.filter((r) => r.tier === 'strong');

test('Radar-Signatur: Bilder aus dem Aaron Halo (9 px Ziffern, Farbsäume) - lieber nichts als ein falscher Wert', async () => {
  // Früher (freie Lesung): "1.520" -> 1520, "10,275" -> 10275, "1,565" -> 1565 (falsch bestätigt). Jetzt: Lexikon
  // bekannter Signaturen mit Abständen, und nur, wenn die Schild-Schrift denselben Wert liest (ohne sie: nichts).
  // 17,080: Die Erkennung zieht 17080 nur knapp 7080 vor (margin 0,9 < 1), die Schild-Schrift entscheidet so etwas
  // nicht allein. Das unscharfe 11,565: Erkennung "55" (die 6 nicht gesehen) -> nichts, auch mit Schild-Schrift.
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  for (const [file, truth, lexOnly, both] of [
    ['band-11520-aaron-halo.webp', 11520, [], ['11520/both']],
    ['band-19275-aaron-halo.webp', 19275, [], []],
    ['band-17080-aaron-halo.webp', 17080, [], []],
    ['band-11565-aaron-halo-blur.webp', 11565, [], []],
  ]) {
    for (const [tagFont, want] of [[null, lexOnly], [undefined, both]]) {
      const trace = [];
      const reads = await readSignatures(await signatureBand(file), paddle.reader, paddle.detector, isKnown, undefined, undefined, trace, { known, tagFont });
      // Jede Stufe liest nur den wahren Wert; angezeigt aus einem Bild wird höchstens 'strong' (wie früher)
      assert.ok(reads.every((r) => r.value === truth), `${file}: ${JSON.stringify(reads)}`);
      assert.deepEqual(strong(reads).map((r) => `${r.value}/${r.source}`), want, `${file} ${tagFont === null ? 'ohne' : 'mit'} Schild-Schrift`);
      if (tagFont === null) assert.deepEqual(reads, [], 'ohne Schild-Schrift keine Stufe');
      // Gelesen wird nur das Schild (eine Erkennung statt ~15 pro Bild)
      assert.equal(trace.filter((b) => b.best !== undefined).length, 1, file);
    }
  }
});

// ---------- Schild-Schrift (tagfont.ts): markierte Schilder aus dem Aaron Halo (test/fixtures/hud/signature/tags)

const tagLabels = JSON.parse(fixture('hud/signature/tags/labels.json'));
let tagSamples;
const loadTags = async () =>
  (tagSamples ??= await Promise.all(tagLabels.map(async (l) => ({ ...l, img: await signatureBand(`tags/${l.file}`) }))));
const bundledFont = loadTagFont(OCR_DIR);
const tally = (list, read) => {
  const c = { right: 0, wrong: [], none: 0 };
  for (const s of list) {
    const v = read(s);
    if (v == null) c.none++;
    else if (v === s.value) c.right++;
    else c.wrong.push(`${s.file}: ${v}`);
  }
  return c;
};
/** Zwei Stellen gleicher Breite vertauschen (Spalten im Bild). Gibt Bild und neuen Wert zurück. */
const swapSlots = (s, a, b) => {
  const g = locateTag(s.img, s.box).find((x) => layoutValue(x, s.value, bundledFont.adv1).ratio <= 0.35);
  if (!g) return null;
  const { slots } = layoutValue(g, s.value, bundledFont.adv1);
  const A = slots[a];
  const B = slots[b];
  if (!A || !B || A.c === B.c || A.c === '1' || B.c === '1' || Math.abs(A.w - B.w) > 0.6) return null;
  const img = { ...s.img, data: Buffer.from(s.img.data) };
  const w = Math.round((A.w + B.w) / 2);
  const [ax, bx] = [Math.round(A.cx - w / 2), Math.round(B.cx - w / 2)];
  for (let y = 0; y < img.height; y++)
    for (let k = 0; k < w * 3; k++) {
      const pa = (y * img.width + ax) * 3 + k;
      const pb = (y * img.width + bx) * 3 + k;
      img.data[pa] = s.img.data[pb];
      img.data[pb] = s.img.data[pa];
    }
  const chars = slots.map((q) => q.c);
  [chars[a], chars[b]] = [chars[b], chars[a]];
  // führende 0 ("02,000") zeigt das Spiel nie: kein Wert (NaN), die Kette darf dort nichts lesen
  return { img, value: chars[0] === '0' ? NaN : Number(chars.join('')) };
};
/** Fläche links der Zahl (Pin) mit der Farbe der Platte übermalen. */
const erasePin = (s) => {
  const g = locateTag(s.img, s.box)[0];
  const img = { ...s.img, data: Buffer.from(s.img.data) };
  const ref = ((g.bottom + 2) * img.width + g.left - 2) * 3;
  for (let y = Math.max(0, g.top - g.h); y < Math.min(img.height, g.bottom + g.h); y++)
    for (let x = Math.max(0, g.left - Math.round(2.6 * g.h)); x < g.left - 1; x++) for (let c = 0; c < 3; c++) img.data[(y * img.width + x) * 3 + c] = s.img.data[ref + c];
  return img;
};
/** Künstliche Ausgabe der Erkennung (CTC): je Zeichen ein Schritt mit p, dazwischen blank. */
const fakeLogProbs = (text, p = 0.9) => {
  const K = LEXICON_CHARS.length + 1;
  const cols = [];
  for (const c of text) cols.push(0, LEXICON_CHARS.indexOf(c) + 1);
  cols.push(0);
  const lp = new Float64Array(cols.length * K);
  cols.forEach((c, t) => {
    for (let j = 0; j < K; j++) lp[t * K + j] = Math.log(j === c ? p : (1 - p) / (K - 1));
  });
  return { chars: LEXICON_CHARS, steps: cols.length, lp, other: 0.01 };
};

/**
 * Schilder der Sätze 3 bis 6, an denen die Schild-Schrift allein einen anderen bekannten Wert liest (mitgeliefertes
 * Modell aus Flug 1 + 2 und je Wert ohne ihn gelernt, 2026-11-28; Labels geprüft): 3,170 mit einem Symbol auf dem Komma
 * -> 3370, 7,110 auf der Tagseite -> 7170 (Pin dort nicht gefunden), 48,000 -> 46000 (8/6 bei 9 px). Sie liest nie
 * allein; die Kette (Lexikon + Schild-Schrift, beide gleich) liest dort nichts. Das prüfen die Tests unten an genau
 * diesen Ausschnitten.
 */
const TAG_ALONE_WRONG = [
  '2026-11-28-12-59-23-3170.png',
  '2026-11-28-13-46-54-7110.png',
  '2026-11-28-13-48-25-48000.png',
  '2026-11-28-20-38-47-48000.png',
];
const chainReadsNothingWrong = async (files) => {
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  for (const f of files) {
    const s = (await loadTags()).find((x) => x.file === f.split(':')[0]);
    const reads = await readSignatures(s.img, paddle.reader, { name: 'fest', detect: async () => [s.box] }, isKnown, undefined, undefined, [], { known });
    assert.ok(reads.every((r) => r.value === s.value), `${f}: Kette liest ${JSON.stringify(reads.map((r) => r.value))}`);
  }
};

test('Radar-Schild: mitgeliefertes Modell liest die markierten Schilder, falsch nur an den bekannten Ausnahmen', async () => {
  assert.ok(bundledFont, 'data/ocr/tagfont.json fehlt oder passt nicht');
  const known = knownSignatures(data);
  const c = tally(await loadTags(), (s) => readTag(s.img, s.box, bundledFont, known)?.value);
  assert.deepEqual(c.wrong.map((w) => w.split(':')[0]).filter((f) => !TAG_ALONE_WRONG.includes(f)), [], c.wrong.join('; '));
  await chainReadsNothingWrong(c.wrong);
  // gelernt an Flug 1 + 2 (85 der 200 Ausschnitte): 146 von 200 richtig (2026-11-28; nicht: rotes HUD, Summen,
  // unscharfe, Tagseite ohne Pin), ehrliche Zahlen im nächsten Test
  assert.ok(c.right >= 143, JSON.stringify(c));
});

test('Radar-Schild: je Wert ohne ihn gelernt (leave-one-value-out) falsch nur an den bekannten Ausnahmen', async () => {
  const all = await loadTags();
  const known = knownSignatures(data);
  let right = 0;
  const wrong = [];
  for (const v of new Set(all.map((s) => s.value))) {
    const model = trainTagFont(all.filter((s) => s.value !== v), bundledFont.thresholds);
    const c = tally(all.filter((s) => s.value === v), (s) => readTag(s.img, s.box, model, known)?.value);
    wrong.push(...c.wrong);
    right += c.right;
  }
  assert.deepEqual(wrong.map((w) => w.split(':')[0]).filter((f) => !TAG_ALONE_WRONG.includes(f)), [], wrong.join('; '));
  await chainReadsNothingWrong(wrong);
  // 2026-11-28: 142 von 200 (sechs Sitzungen; beide Flüge waren 53 von 85, Flug 1 allein 24 von 31)
  assert.ok(right >= 138, String(right));
});

test('Radar-Schild: vertauschte Ziffern ergeben nie den alten Wert, unbekannte Werte nie eine Lesung', async () => {
  // Schild-Schrift allein: nie der alte Wert. Sonst liest sie (2026-11-28, Ausschnitte aller sechs Sitzungen) in 11 von
  // ~740 Fällen einen anderen bekannten Wert: 19,275 mit 1<->2 = 12,975 -> 12675 (eine 9 knapp als 6), 48,000 mit 0<->1
  // = 84,000 -> 64000 / 14000 (8/6 bei 9 px, 4x), und Vertauschungen, die eine 0 nach vorn bringen ("02,000",
  // "06,000", "01,500"; zeigt das Spiel nie, zählt hier als unbekannter Wert) -> 192000, 16000, 19500. Sie liest nie
  // allein, deshalb gilt "nie eine falsche Lesung" für die ganze Kette (Erkennung + Schild-Schrift), und die Ausnahmen
  // der Schild-Schrift allein sind hier gezählt.
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  let n = 0;
  const tagOnly = [];
  const lower = [];
  for (const s of (await loadTags()).filter((x) => x.kind === 'full')) {
    for (let a = 0; a < 6; a++)
      for (let b = a + 1; b < 6; b++) {
        const sw = swapSlots(s, a, b);
        if (!sw) continue;
        n++;
        const what = `${s.file} ${a}<->${b} = ${sw.value}`;
        const r = readTag(sw.img, s.box, bundledFont, known);
        assert.notEqual(r?.value, s.value, what);
        if (r?.value != null && r.value !== sw.value) tagOnly.push(`${what}: ${r.value}`);
        const reads = await readSignatures(sw.img, paddle.reader, { name: 'fest', detect: async () => [s.box] }, isKnown, undefined, undefined, [], { known });
        assert.ok(strong(reads).every((x) => x.value === sw.value), `${what}: Kette liest ${JSON.stringify(reads.map((x) => `${x.value}/${x.tier}`))}`);
        for (const x of reads) if (x.value !== sw.value) lower.push(`${what}: ${x.value}/${x.tier}`);
      }
  }
  // Stufen unter 'strong' lesen hier vereinzelt einen Nachbarn (eine 9 knapp als 6), nur 'weak': Der Tracker zeigt ihn
  // nie aus 'weak'-Blicken allein (mindestens ein Blick 'firm', siehe Tracker-Tests), egal wie oft er wiederkommt.
  assert.ok(lower.every((x) => x.endsWith('/weak')) && lower.length <= 3, lower.join('; '));
  assert.ok(n >= 40, String(n));
  assert.ok(tagOnly.length <= 12, tagOnly.join('; '));
  // Pin übermalt: kein Schild
  const s = (await loadTags()).find((x) => x.file.includes('08-57-30'));
  assert.equal(readTag(erasePin(s), s.box, bundledFont, known), null);
});

test('Radar-Schild: Detektor-Kasten eng auf den Ziffern (erste Ziffer angeschnitten) wird trotzdem gelesen', async () => {
  // Flug 2, 09-07-49: Kasten [50,18,28,10] schneidet die 4 links an, in ihm fehlt die Platte. Ohne zweite Suche mit
  // Platte ringsum lag die Schwelle Hell/Dunkel zu hoch, die Zeile war 7 statt 9 px hoch und der Pin passte nicht.
  const known = knownSignatures(data);
  const s = (await loadTags()).find((x) => x.file.includes('09-07-49'));
  assert.ok(s.detBox, 'labels.json: detBox');
  assert.equal(readTag(s.img, s.detBox, bundledFont, known)?.value, 4000);
  assert.ok(locateTag(s.img, s.detBox, 0.3).length > 0);
});

test('Radar-Schild: Lage-Entscheid (72,000 oder 122,000) nach der Breite, nur bei gleicher Endung und anderer Stellenzahl', async () => {
  // Satz 4, 13-05-07: Die Zeile passt für "72" und für "122" (die 1 ist schmal), beide Werte passen Ziffer für Ziffer.
  // Ohne Lage-Entscheid: zwei Werte, also keiner. Mit: 72000, weil dort die Ziffern vor und nach dem Komma gleich breit
  // sind (ratio 0,09 gegen 0,33). Beide enden auf ",000" und haben verschieden viele Ziffern davor; 172000 (72000 mit
  // einer 1 mehr) ist bekannt, passt aber nicht, und der Gewinner ist selbst keine 1 länger als ein bekannter Wert.
  const known = knownSignatures(data);
  const s = (await loadTags()).find((x) => x.file.includes('13-05-07-72000'));
  assert.equal(readTag(s.img, s.box, bundledFont, known, { ratioTie: 0 })?.value, null);
  const r = readTag(s.img, s.box, bundledFont, known);
  assert.equal(r?.value, 72000);
  assert.equal(r.tie, true);
  const other = r.check(122000);
  assert.ok(other && other.slotMargin > 0, JSON.stringify(other));
  assert.ok(other.ratio - r.best.ratio >= RATIO_TIE, `${other.ratio} / ${r.best.ratio}`);
  // RATIO_TIE = halber kleinster Abstand, den eine Ziffer mehr vor dem Komma ergibt (zwei Ziffern gegen zwei plus 1)
  assert.ok(Math.abs(RATIO_TIE - Math.log((2 + bundledFont.adv1) / 2) / 2) < 0.01, String(RATIO_TIE));
  // An allen markierten Schildern macht der Lage-Entscheid nie aus einer richtigen Lesung oder aus nichts einen anderen
  // Wert als den markierten
  for (const t of await loadTags()) {
    const a = readTag(t.img, t.box, bundledFont, known, { ratioTie: 0 })?.value ?? null;
    const b = readTag(t.img, t.box, bundledFont, known)?.value ?? null;
    if (a !== b) assert.ok(a === null && b === t.value, `${t.file}: ohne ${a}, mit ${b}`);
  }
});

test('Radar-Schild: Lage-Entscheid nie bei blasser führender 1 (17,200 ohne obere Hälfte der 1 bleibt ungelesen)', async () => {
  // Angriff "verblasste 1" (2026-11-28): 17,200 (Satz 4, 13-05-11), obere Hälfte der 1 auf Plattenfarbe, 0,5 px
  // waagrecht verschoben. Beide Leser sehen 7200. Ohne Lage-Entscheid hält die Teilpixel-Probe das auf (einen halben
  // Pixel höher passen 7200 und 21200, also kein Wert). Ein Lage-Entscheid, der dort 7200 wählt (ratio 0,154 gegen
  // 0,284), ließ die Lesung durch; deshalb entscheidet die Breite nur, wenn der Gewinner selbst gut passt (ratio unter
  // RATIO_TIE) und nicht nur eine führende 1 dazwischen liegt.
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  const { data: px, info } = await sharp(fixture('hud/signature/attacks/17200-faded1top-sx50.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { width: info.width, height: info.height, data: px };
  const box = [45, 15, 42, 18];
  const up = shiftedCrop(img, [0, 0, img.width, img.height], 0, -0.5);
  const t = readTag(up, box, bundledFont, known);
  assert.equal(t?.value, null);
  const w = t.check(7200);
  const o = t.check(21200);
  assert.ok(w && o && w.slotMargin > 0 && o.slotMargin > 0 && o.ratio - w.ratio >= RATIO_TIE && w.ratio >= RATIO_TIE, JSON.stringify([w, o]));
  for (const ratioTie of [undefined, 0]) {
    const trace = [];
    const reads = await readSignatures(img, paddle.reader, { name: 'fest', detect: async () => [box] }, isKnown, undefined, undefined, trace, { known, ratioTie });
    // Höchstens 'weak' (die Probe kippt): nie aus einem Bild angezeigt, und ohne einen Blick 'firm' auch nie über
    // mehrere (7200 hat dazu den Zwilling 17200: es bräuchte einen Blick 'strong')
    assert.deepEqual(reads.filter((r) => r.tier !== 'weak').map((r) => `${r.value}/${r.tier}`), [], JSON.stringify(trace[0]));
  }
});

test('Radar-Schild: heller Strich vor der Zahl wird keine führende 1 (42,000 nie 142,000, 2,000 nie 12,000)', async () => {
  // Nachprüfung 2026-11-29 (adv-r6/tiescan "barL"): ein Strich in Ziffernhöhe 1–3 px links vor der ersten Ziffer.
  // 42,000 (Satz 4, 13-04-16, Strich 3 px weiß): Die Erkennung liest "142,000", gegen 42000 unsicher. Die Schild-Schrift
  // sieht 142000 (ratio 0,04) und 92000 (Strich + 4 als breite 9, ratio 0,28); 42000 passt nicht mehr auf die Zeile.
  // Der Lage-Entscheid wählte 142000, die Rettung "nur eine 1 knapp" ließ es durch, ab dem zweiten Bild bestätigt.
  // 2,000 (Flug 2, 09-10-05, Strich 2 px grau, Deckung 0,6): ebenso 12000 (gegen 32000). Jetzt: kein Lage-Entscheid für einen Wert,
  // der ein anderer bekannter Wert mit einer 1 mehr ist, und keine Rettung über einen Wert aus dem Lage-Entscheid.
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  for (const [file, box, phantom, rival] of [
    ['42000-bar-left.png', [45, 15, 42, 18], 142000, 92000],
    ['2000-bar-left-grey.png', [45, 15, 30, 11], 12000, 32000],
  ]) {
    const { data: px, info } = await sharp(fixture(`hud/signature/attacks/${file}`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const img = { width: info.width, height: info.height, data: px };
    const t = readTag(img, box, bundledFont, known);
    assert.equal(t?.value, null, file);
    assert.equal(t.tie, false, file);
    const w = t.check(phantom);
    assert.ok(w && w.slotMargin > 0 && w.ratio < RATIO_TIE, `${file}: ${JSON.stringify(w)}`);
    if (rival) assert.ok(t.check(rival)?.slotMargin > 0, file);
    for (const ratioTie of [undefined, 0]) {
      const trace = [];
      const reads = await readSignatures(img, paddle.reader, { name: 'fest', detect: async () => [box] }, isKnown, undefined, undefined, trace, { known, ratioTie });
      assert.deepEqual(reads, [], `${file}: ${JSON.stringify(trace[0])}`);
    }
  }
});

test('Radar-Schild: Lage-Entscheid entscheidet nie, ob eine 1 da ist (Strich vor der Zahl, abgeschnittener Anfang)', async () => {
  // Alle markierten Schilder mit bekanntem Wert: ein Strich in Ziffernhöhe (2 oder 3 px, 1 oder 2 px vor der ersten
  // Ziffer, in der Farbe der Schrift) bzw. die ersten 3 Spalten der Zeile auf Plattenfarbe. Wo der Lage-Entscheid den
  // Wert der Schild-Schrift allein ändert, ist er nie der markierte Wert mit einer 1 mehr oder weniger (genau das kann
  // ein Strich oder eine verschluckte 1 vortäuschen). Andere falsche Werte des Lage-Entscheids zählen mit (Nachprüfung
  // 2026-11-29, alle Lagen: 30 von 48.102 Bildern, keines kam durch die Kette); hier höchstens 12.
  const known = knownSignatures(data);
  const tags = (await loadTags()).filter((t) => t.known !== false);
  const plate = (img, g, y) => {
    const thr = (g.lo + g.hi) / 2;
    const px = [];
    for (let x = g.left - 2; x <= g.right + 2; x++) {
      const o = (y * img.width + x) * 3;
      if (Math.min(img.data[o], img.data[o + 1], img.data[o + 2]) < thr) px.push([img.data[o], img.data[o + 1], img.data[o + 2]]);
    }
    return px.length ? [0, 1, 2].map((k) => px.map((p) => p[k]).sort((a, b) => a - b)[px.length >> 1]) : [g.lo, g.lo, g.lo];
  };
  let changed = 0;
  const other = [];
  for (const t of tags) {
    const g = locateTag(t.img, t.box).sort((a, b) => layoutValue(a, t.value, bundledFont.adv1).ratio - layoutValue(b, t.value, bundledFont.adv1).ratio)[0];
    if (!g) continue;
    // Farbe der Schrift: Median der hellsten 10 % der Zeile
    const px = [];
    for (let y = g.top; y <= g.bottom; y++) for (let x = g.left; x <= g.right; x++) { const o = (y * t.img.width + x) * 3; px.push([t.img.data[o], t.img.data[o + 1], t.img.data[o + 2]]); }
    px.sort((a, b) => Math.min(...b) - Math.min(...a));
    const top = px.slice(0, Math.max(1, Math.floor(px.length / 10)));
    const ink = [0, 1, 2].map((k) => top.map((p) => p[k]).sort((a, b) => a - b)[top.length >> 1]);
    const variants = [];
    for (const w of [2, 3]) for (const d of [1, 2]) variants.push([`bar w${w} d${d}`, (x, y) => (x <= g.left - d - 1 && x > g.left - d - 1 - w && y >= g.top && y <= g.bottom ? ink : null)]);
    variants.push(['clip 3', (x, y) => (x >= g.left && x < g.left + 3 && y >= g.top - 1 && y <= g.bottom + 2 ? plate(t.img, g, y) : null)]);
    for (const [name, paint] of variants) {
      const img = { width: t.img.width, height: t.img.height, data: Buffer.from(t.img.data) };
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          const c = paint(x, y);
          if (c) img.data.set(c, (y * img.width + x) * 3);
        }
      const a = readTag(img, t.box, bundledFont, known, { ratioTie: 0 })?.value ?? null;
      const b = readTag(img, t.box, bundledFont, known)?.value ?? null;
      if (a === b) continue;
      changed++;
      assert.ok(!differByOne1(b, t.value), `${t.file} ${name}: Lage-Entscheid ${b}`);
      if (b !== t.value) other.push(`${t.file} ${name}: ${b}`);
    }
  }
  assert.ok(other.length <= 12, `${other.length} von ${changed}: ${other.join('; ')}`);
});

test('Radar-Signatur: Summe zweier Kontakte (25,980, Flug 2) wird nie ein Wert, auch nicht die nahe bekannte 25,080', async () => {
  // 25,980 = Aslarite x4 + Beryl x3, keine bekannte Signatur. Die Erkennung liest in 09-12-34 "25,080" mit allen
  // Lexikon-Schwellen erfüllt (25080 ist bekannt); frühere Stände haben das bestätigt. Hier hält die Schild-Schrift
  // dagegen, mit dem mitgelieferten Modell und mit einem, das die Summe nie gesehen hat (nur Flug 1).
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  const all = await loadTags();
  const sums = all.filter((x) => x.value === 25980);
  assert.equal(sums.length, 6);
  const flight1 = trainTagFont(all.filter((x) => x.session === 'flight1'), bundledFont.thresholds);
  let lexiconSure = 0;
  for (const s of sums)
    for (const tagFont of [undefined, flight1, null]) {
      const trace = [];
      const reads = await readSignatures(s.img, paddle.reader, { name: 'fest', detect: async () => [s.box] }, isKnown, undefined, undefined, trace, { known, tagFont });
      assert.deepEqual(reads, [], `${s.file}: ${JSON.stringify(trace[0])}`);
      assert.notEqual(trace[0].tag, 25080, s.file);
      if (tagFont === undefined && trace[0].best === 25080 && lexiconPasses(trace[0], DEFAULT_LEXICON)) lexiconSure++;
    }
  assert.ok(lexiconSure >= 1, 'die Erkennung allein hält 25080 mindestens einmal für sicher (deshalb nie Lexikon allein)');
});

test('Radar-Signatur: Teilpixel-Probe - verblasste 8 in unbekannter Zahl (25,580) wird nie 25530, Summe verschoben nie ein Wert', async () => {
  // Angriff der Nachprüfung (2026-11-28): Summe 25,980 (09-12-48) mit echter 5 statt der 9, dabei die linke Kante der 8
  // überschrieben (sieht wie eine 3 aus), um 0,25 px verschoben. Beide Leser lesen 25530 (bekannt), ohne Probe sofort
  // angezeigt, mit jedem Modell. Um einen halben Pixel senkrecht verschoben ist die Erkennung zu knapp -> nichts.
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  const all = await loadTags();
  const flight1 = trainTagFont(all.filter((x) => x.session === 'flight1'), bundledFont.thresholds);
  const { data: px, info } = await sharp(fixture('hud/signature/attacks/25580-faded8-shift025.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { width: info.width, height: info.height, data: px };
  const box = { name: 'fest', detect: async () => [[45, 15, 43, 18]] };
  for (const tagFont of [undefined, flight1]) {
    const trace = [];
    const reads = await readSignatures(img, paddle.reader, box, isKnown, undefined, undefined, trace, { known, tagFont });
    // Die Probe kippt: nur Stufe 'weak' (zählt im Tracker nie ohne einen Blick 'firm')
    assert.deepEqual(reads.filter((r) => r.tier !== 'weak').map((r) => `${r.value}/${r.tier}`), [], JSON.stringify(trace[0]));
    assert.equal(trace[0].why, 'unstable', JSON.stringify(trace[0]));
    // Ohne Probe: die Lücke, die sie schließt (beide lesen 25530)
    const loose = await readSignatures(img, paddle.reader, box, isKnown, undefined, undefined, [], { known, tagFont, shifts: [] });
    assert.deepEqual(loose.map((r) => r.value), [25530]);
  }
  // Die sechs echten 25,980, um Teilpixel verschoben: nie ein Wert
  for (const s of all.filter((x) => x.value === 25980))
    for (const [dx, dy] of [[0.25, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]) {
      const im = shiftedCrop(s.img, [0, 0, s.img.width, s.img.height], dx, dy);
      const reads = await readSignatures(im, paddle.reader, { name: 'fest', detect: async () => [s.box] }, isKnown, undefined, undefined, [], { known });
      assert.deepEqual(reads.map((r) => `${r.value}/${r.tier}`), [], `${s.file} ${dx}/${dy}`);
    }
});

test('Radar-Signatur: shiftedCrop verschiebt um Teilpixel (bilinear), ganze Pixel exakt', () => {
  const img = { width: 4, height: 3, data: Buffer.from(Array.from({ length: 36 }, (_, i) => (i % 3 === 0 ? 10 * Math.floor(i / 3) : 0))) };
  assert.deepEqual([...shiftedCrop(img, [0, 0, 4, 3], 0, 0).data], [...img.data]);
  const one = shiftedCrop(img, [1, 0, 3, 3], 1, 0);
  assert.equal(one.data[0], img.data[0]); // Pixel 0 des Ergebnisses zeigt Bildstelle 0 (x 1 - 1)
  const half = shiftedCrop(img, [1, 0, 1, 1], 0.5, 0);
  assert.equal(half.data[0], 5); // zwischen Pixel 0 (0) und 1 (10)
});

test('Radar-Signatur: rotes HUD (G-Kräfte) ergibt nichts, nie einen falschen Wert', async () => {
  // Flug 2, 09-10-59: alles rot und dunkel (Weiß ~95/21/20), Pin und Ziffern kaum gesättigt -> kein Pin, keine Lesung.
  // Dasselbe künstlich an allen Schildern (Kanäle x0,38/0,085/0,08): Pin und Schild-Schrift finden nichts. Mit ideal
  // zurückgerechneten Kanälen wären es 83 Pins und 60 richtige Lesungen ohne Fehler; dafür fehlen echte rote Bilder,
  // um zu messen, wann ein Bild rot genug ist. Bis dahin hält der Tracker bestätigte Kontakte über kurze rote Phasen.
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  const all = await loadTags();
  const red = all.find((x) => x.file.includes('09-10-59'));
  const run = async (img, box) =>
    readSignatures(img, paddle.reader, { name: 'fest', detect: async () => [box] }, isKnown, undefined, undefined, [], { known });
  assert.deepEqual(await run(red.img, red.box), []);
  const gain = [0.38, 0.085, 0.08];
  for (const s of all.filter((x) => x.kind === 'full').slice(0, 20)) {
    const img = { ...s.img, data: Buffer.from(s.img.data.map((v, i) => Math.round(v * gain[i % 3]))) };
    assert.equal(findPin(img, s.box), null, s.file);
    assert.equal(readTag(img, s.box, bundledFont, known), null, s.file);
    assert.deepEqual(await run(img, s.box), [], s.file);
  }
});

test('Radar-Signatur: Schild-Schrift als zweite Meinung (bestätigt, entscheidet knappe Fälle, Widerspruch = nichts)', async () => {
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  const all = await loadTags();
  const s = all.find((x) => x.file.includes('08-57-30'));
  // Modell ohne 11565 (ehrlich: der Wert ist ihm so neu wie eine nie gesehene Signatur)
  const model = trainTagFont(all.filter((x) => x.value !== 11565), bundledFont.thresholds);
  assert.equal(readTag(s.img, s.box, model, known)?.value, 11565);
  const box = { name: 'fest', detect: async () => [s.box] };
  const run = async (reader, tagFont, img = s.img) => {
    const trace = [];
    const reads = await readSignatures(img, reader, box, isKnown, undefined, undefined, trace, { known, tagFont });
    return { reads: reads.map((r) => `${r.value}/${r.source}${r.sure ? '!' : ''}/${r.tier}`), dropped: trace[0].dropped ?? trace[0].why };
  };
  // Echte Erkennung: "55", Lexikon allein zu knapp; die Schild-Schrift liest 11565, aber die Erkennung hat die 6 nicht
  // gesehen -> nichts (die Schild-Schrift ergänzt keine Ziffer, die die Erkennung nicht sah)
  assert.deepEqual(await run(paddle.reader, null), { reads: [], dropped: 'not-sure' });
  assert.deepEqual(await run(paddle.reader, model), { reads: [], dropped: 'not-sure' });
  // Knapper Fall, den die Schild-Schrift entscheidet (nur die schmale 1): 17,200 gegen 7,200 (margin 2,2), Modell ohne
  // 17200 -> 'tag'
  const s172 = all.find((x) => x.value === 17200);
  const model172 = trainTagFont(all.filter((x) => x.value !== 17200), bundledFont.thresholds);
  // (ohne Teilpixel-Probe; mit ihr ist die Erkennung einen halben Pixel daneben zu knapp -> unstable, nichts)
  const r172 = await readSignatures(s172.img, paddle.reader, { name: 'fest', detect: async () => [s172.box] }, isKnown, undefined, undefined, [], { known, tagFont: model172, shifts: [] });
  assert.deepEqual(r172.map((r) => `${r.value}/${r.source}${r.sure ? '!' : ''}`), ['17200/tag']);
  const t172 = [];
  const p172 = await readSignatures(s172.img, paddle.reader, { name: 'fest', detect: async () => [s172.box] }, isKnown, undefined, undefined, t172, { known, tagFont: model172 });
  assert.deepEqual(p172.map((r) => `${r.value}/${r.tier}`), ['17200/weak'], 'mit Probe: kippt -> nur eine Stimme (weak)');
  assert.equal(t172[0].why, 'unstable', JSON.stringify(t172[0]));
  // Ohne Pin keine Lesung, auch nicht über die Schild-Schrift
  assert.deepEqual((await run(paddle.reader, model, erasePin(s))).reads, []);
  // Künstliche Erkennung: klar 11,565 -> Lexikon und Schild-Schrift gleich, eine Lesung genügt
  const says = (text) => ({ name: 'Attrappe', read: async () => null, logProbs: async () => fakeLogProbs(text) });
  const s21 = all.find((x) => x.file.includes('08-57-21'));
  const run21 = async (reader) => {
    const trace = [];
    const reads = await readSignatures(s21.img, reader, { name: 'fest', detect: async () => [s21.box] }, isKnown, undefined, undefined, trace, { known, tagFont: model });
    return { reads: reads.map((r) => `${r.value}/${r.source}${r.sure ? '!' : ''}`), trace: trace[0] };
  };
  const r21 = await run21(says('11,565'));
  assert.deepEqual(r21.reads, ['11565/both!']);
  assert.ok(r21.trace.tagFit >= TAG_FIT_MIN, JSON.stringify(r21.trace));
  // Dasselbe an 08-57-30: die Schild-Schrift liest 11565 nur knapp (Abstand ~0,015 < TAG_FIT_MIN) -> nur Stufe 'firm',
  // nie aus einem Bild angezeigt. So knapp lagen alle gemeinsamen Fehllesungen der Angriffe (z. B. 4,370 -> 4300).
  assert.deepEqual(await run(says('11,565'), model), { reads: ['11565/both/firm'], dropped: 'tag-weak' });
  // Klar 11,520 (Lexikon sicher), Schild-Schrift liest 11565: Widerspruch -> nichts
  assert.deepEqual(await run(says('11,520'), model), { reads: [], dropped: 'tag-conflict' });
  // ... aber beide Werte sind Widerspruchs-Kandidaten für den Tracker (11520 und 11565 sind keine Nachbarn; hier nur,
  // dass jeder Leser allein seinen Wert meldet)
  const hints = [];
  await readSignatures(s.img, says('11,520'), box, isKnown, undefined, undefined, [], { known, tagFont: model, hints });
  assert.deepEqual([...new Set(hints.map((h) => `${h.value}/${h.from}`))].sort(), ['11520/lexicon', '11565/tag']);
  // Ohne Schild-Schrift genügt auch eine sehr sichere Lexikon-Lesung nicht (Fehler der Erkennung wiederholen sich)
  assert.deepEqual(await run(says('11,520'), null), { reads: [], dropped: 'no-tag' });
  // Erkennung sieht die führende Ziffer gar nicht ("0,000"): alle X,000 fast gleich, die Schild-Schrift entscheidet
  // das nicht allein (TAG_LEXICON.minMargin, freeCovers)
  const t2000 = all.find((x) => x.value === 2000);
  const run2000 = async (reader, tagFont) => {
    const trace = [];
    const reads = await readSignatures(t2000.img, reader, { name: 'fest', detect: async () => [t2000.box] }, isKnown, undefined, undefined, trace, { known, tagFont });
    return { reads: reads.map((r) => `${r.value}/${r.source}`), trace: trace[0] };
  };
  const blind = await run2000(says('0,000'), bundledFont);
  assert.equal(blind.trace.tag, 2000, 'Schild-Schrift liest 2000');
  assert.ok(blind.trace.margin < 1, JSON.stringify(blind.trace));
  assert.deepEqual(blind.reads, []);
  assert.deepEqual((await run2000(says('2,000'), bundledFont)).reads, ['2000/both']);
  // Die Schild-Schrift macht aus einer unbekannten Zahl nie eine bekannte: "16,620" bleibt ungelesen
  assert.deepEqual((await run(says('16,620'), model)).reads, []);
});

test("Radar-Signatur: Stufe 'strong' braucht TAG_FIT_MIN schon in der Hauptlage, 'weak' nie aus dem Lage-Entscheid", async () => {
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  // 3,400 (orange): sonst 'strong'. Ohne Teilpixel-Lagen (shifts []) prüft nur die Hauptlage die Schild-Schrift; mit
  // unerreichbarer Schwelle bleibt es 'firm' (tag-weak), nie 'strong' und nie sure
  const img = await signatureBand('band-3400-orange.png');
  const base = await readSignatures(img, paddle.reader, paddle.detector, isKnown, undefined, undefined, undefined, { known });
  assert.deepEqual(base.map((r) => `${r.value}/${r.tier}/${r.sure}`), ['3400/strong/true']);
  const trace = [];
  const main = await readSignatures(img, paddle.reader, paddle.detector, isKnown, undefined, undefined, trace, { known, tagFitMin: 1e9, shifts: [] });
  assert.deepEqual(main.map((r) => `${r.value}/${r.tier}/${r.sure}`), ['3400/firm/false']);
  assert.ok(trace.some((b) => b.tier === 'firm' && b.why === 'tag-weak'));
  // Lage-Entscheid (72,000 oder 122,000 nach der Breite, Satz 4, 13-05-07): auch wenn beide Leser 72000 lesen, keine
  // Lesung, auch nicht 'weak' (der Lage-Entscheid hat schon "verblasste 1 -> 7200" und "Strich -> 142000" gewählt).
  // Nur zur Messung (weakTie) wird daraus 'weak'.
  const s = (await loadTags()).find((x) => x.file.includes('13-05-07-72000'));
  const det = { name: 'fest', detect: async () => [s.box] };
  assert.deepEqual(await readSignatures(s.img, paddle.reader, det, isKnown, undefined, undefined, undefined, { known }), []);
  const tie = await readSignatures(s.img, paddle.reader, det, isKnown, undefined, undefined, undefined, { known, weakTie: true });
  assert.deepEqual(tie.map((r) => `${r.value}/${r.tier}`), ['72000/weak']);
});

test('Radar-Signatur: Pin farbunabhängig, nicht an Cockpit-Texten', async () => {
  // Pins (Lage aus den Testbildern): orange, grün, blau, orange (Aaron Halo, abgetrennte "11" daneben)
  for (const [file, box, pin] of [
    ['band-3400-orange.png', [319, 116, 34, 19], [305, 116]],
    ['band-7200-green.png', [309, 186, 34, 10], [307, 186]],
    ['band-4180-prospector-pc-test.png', [315, 116, 42, 18], [301, 117]],
    ['band-11520-aaron-halo.webp', [393, 128, 55, 22], [394, 130]],
  ]) {
    const p = findPin(await signatureBand(file), box);
    assert.ok(p, file);
    assert.ok(Math.abs(p.box[0] - pin[0]) <= 2 && Math.abs(p.box[1] - pin[1]) <= 2, `${file}: ${JSON.stringify(p)}`);
    assert.ok(p.digitRight >= box[0] + box[2] - 8, `${file}: Ziffernspur bis zum Ende der Zahl`);
  }
  // Blasser Hals (Flug 2, gelbgrüner Pin): Kopf und Fuß zerfallen in zwei Stücke, werden als ein Pin geprüft
  for (const f of ['09-07-45-4000', '09-12-03-16960']) {
    const s = (await loadTags()).find((x) => x.file.includes(f));
    assert.ok(findPin(s.img, s.box), f);
  }
  // Ohne Pin: graue Fläche, und ein Kasten weit weg vom Schild (Kurs "267°" im Testbild)
  assert.equal(findPin({ width: 80, height: 40, data: Buffer.alloc(80 * 40 * 3, 90) }, [30, 10, 40, 18]), null);
  assert.equal(findPin(await signatureBand('band-4180-prospector-pc-test.png'), [283, 29, 47, 25]), null);
});

test('Radar-Signatur: zwei Schilder dicht beieinander bleiben getrennt (Pin gehört zur Zeile des Kastens)', async () => {
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  // Schild 17,200 (Ausschnitt) 40 px links und 28 px unter das Schild 11,520 setzen. Früher bekam der 11520-Kasten den
  // Pin des 17200 (breitere Ziffernspur), beide landeten in einer Gruppe und gingen verloren (tag-conflict, same-pin).
  const img = await signatureBand('band-11520-aaron-halo.webp');
  const tag = await signatureBand('tags/2026-11-28-08-56-53-17200.png');
  const [ox, oy] = [393 - 40 - 45, 128 + 28 - 15];
  for (let y = 4; y < Math.min(tag.height, 46); y++)
    for (let x = 18; x < Math.min(tag.width, 100); x++)
      for (let c = 0; c < 3; c++) img.data[((oy + y) * img.width + ox + x) * 3 + c] = tag.data[(y * tag.width + x) * 3 + c];
  const p = findPin(img, [393, 128, 55, 22]);
  assert.ok(p && Math.abs(p.box[1] - 130) <= 2, `eigener Pin des 11520-Kastens: ${JSON.stringify(p)}`);
  const trace = [];
  // Hier geht es um die Gruppen am Pin, nicht um die Teilpixel-Probe (die 17,200 wäre mit ihr knapp: unstable) und
  // nicht um TAG_FIT_MIN (ein Modell aus allen sechs Sitzungen las die eingesetzte 17,200 nur knapp, tagFit 0,0002)
  const reads = await readSignatures(img, paddle.reader, paddle.detector, isKnown, undefined, undefined, trace, { known, shifts: [], tagFitMin: 0 });
  assert.ok(reads.every((r) => r.value === 11520 || r.value === 17200), JSON.stringify(reads));
  assert.ok(reads.some((r) => r.value === 17200), JSON.stringify(reads));
  assert.ok(!trace.some((b) => b.dropped === 'same-pin' || b.dropped === 'tag-conflict'), JSON.stringify(trace.filter((b) => b.pin)));
  assert.equal(trace.filter((b) => b.best !== undefined).length, 2, 'zwei Gruppen, zwei Erkennungen');
});

test('Radar-Signatur: herangezoomt (F) bis 2,5x wird weiter gelesen', async () => {
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  for (const s of [1.5, 2, 2.5]) {
    // ganze Szene vergrößern, dann wieder das feste Band 648x352 um die Mitte (wie live)
    const file = fixture('hud/signature/band-11520-aaron-halo.webp');
    const m = await sharp(file).metadata();
    const [W, H] = [Math.round(m.width * s), Math.round(m.height * s)];
    const { data: px, info } = await sharp(file).removeAlpha().resize(W, H, { kernel: 'lanczos3' }).extract({ left: Math.round((W - 648) / 2), top: Math.round((H - 352) / 2), width: 648, height: 352 }).raw().toBuffer({ resolveWithObject: true });
    const trace = [];
    const reads = await readSignatures({ width: info.width, height: info.height, data: px }, paddle.reader, paddle.detector, isKnown, undefined, undefined, trace, { known });
    assert.deepEqual(reads.map((r) => r.value), [11520], `${s}x: ${JSON.stringify(trace.filter((b) => b.pin || b.dropped === 'size'))}`);
  }
});

test('Radar-Signatur: Lexikon-Lesung (CTC) mit Abständen, unbekannte Zahlen werden nicht zur bekannten', () => {
  assert.deepEqual(signatureFormats(11565), ['11,565', '11.565', '11565']);
  assert.ok(digitNeighbours('10620').includes('16620') && digitNeighbours('10620').includes('1620') && digitNeighbours('10620').includes('110620'));
  assert.ok(plausibleDigits('16620', 1700) && !plausibleDigits('16621', 1700) && !plausibleDigits('1520', 1700) && !plausibleDigits('01520', 1700));
  // Hat die Erkennung jede Ziffer außer schmalen 1en gesehen, ohne fremde Ziffer? (letzte 6 zählt als 5, 8/9 als 0)
  for (const [free, v, want] of [
    ['1.520', 11520, true], ['11.566', 11565, true], ['17,200', 17200, true], ['', 11111, true],
    ['55', 11565, false], ['1360', 15360, false], ['0,390', 8390, false], ['11,506', 11565, false], ['0000', 8000, false], ['300', 4300, false],
  ])
    assert.equal(freeCovers(free, v), want, `${free} / ${v}`);
  // Stufe 'tag' nur gegen einen Wert mit einer 1 mehr/weniger
  assert.ok(differByOne1(17200, 7200) && differByOne1(1520, 11520) && differByOne1(12000, 2000) && !differByOne1(8000, 9000) && !differByOne1(3185, 3385) && !differByOne1(11520, 11565));
  // Künstliche Modellausgabe: je Zeichen ein Schritt mit p=0.9 (Rest verteilt), dazwischen Leerzeichen (blank)
  const K = LEXICON_CHARS.length + 1;
  const fake = (text, sure = 0.9) => {
    const cols = [];
    for (const c of text) cols.push(0, LEXICON_CHARS.indexOf(c) + 1);
    cols.push(0);
    const lp = new Float64Array(cols.length * K);
    cols.forEach((c, t) => {
      for (let j = 0; j < K; j++) lp[t * K + j] = Math.log(j === c ? sure : (1 - sure) / (K - 1));
    });
    return { chars: LEXICON_CHARS, steps: cols.length, lp, other: 0.01 };
  };
  const p = fake('11,565');
  assert.ok(ctcLogLik(p, [...'11,565'].map((c) => LEXICON_CHARS.indexOf(c) + 1)) > ctcLogLik(p, [...'1,565'].map((c) => LEXICON_CHARS.indexOf(c) + 1)));
  const lexicon = buildLexicon(knownSignatures(data));
  const ok = readLexicon(fake('11,565'), lexicon);
  assert.equal(ok.value, 11565);
  assert.ok(lexiconPasses(ok, DEFAULT_LEXICON), JSON.stringify(ok));
  // Das Bild zeigt "16,620" (kein bekannter Wert, z. B. zwei Kontakte): Bestes Lexikon-Wort wäre 10,620 -> abgelehnt
  const other = readLexicon(fake('16,620'), lexicon);
  assert.equal(other.rival, '16620');
  assert.ok(!lexiconPasses(other, DEFAULT_LEXICON), JSON.stringify(other));
  // Gelesen "1,520" (eine 1 fehlt, 1520 kann nicht auf einem Schild stehen): 11,520 nur, wenn das Modell die 1 sieht
  assert.ok(!lexiconPasses(readLexicon(fake('1,520'), lexicon), DEFAULT_LEXICON));
  // Text statt Zahl ("UNKNOWN"): hoher Anteil anderer Zeichen
  assert.ok(!lexiconPasses({ ...ok, other: 0.5 }, DEFAULT_LEXICON));
  // Lexikon = genaue Treffer von matchSignature (Stichprobe, alle Werte dauert ~3 s)
  const known = new Set(knownSignatures(data));
  for (let v = 1000; v <= 30000; v += 5) assert.equal(known.has(v), matchSignature(v, data).exact, String(v));
});

// Hilfen für die Tracker-Tests: Lesung mit Stufe und "Blick" (Hintergrund ums Schild). bgId: gleicher Wert = gleicher
// Hintergrund (lookDiff 0), anderer Wert = anderes Muster (lookDiff weit über lookMinBg).
const fakeLook = (bgId, pin = [880, 390]) => {
  const look = { pin, ox: -20, oy: -16, w: 40, h: 24 };
  const bg = new Uint8Array(look.w * look.h);
  for (let i = 0; i < bg.length; i++) bg[i] = (i * 37 + bgId * 101 + ((i * bgId) % 17) * 7) % 200;
  Object.defineProperty(look, 'bg', { value: bg, enumerable: false });
  return look;
};
const tr = (value, tier, bgId, extra = {}) => ({ value, text: String(value), confidence: 1, separator: true, ambiguous: false, margin: 3, gap: 0, open: 3, sure: tier === 'strong' && extra.sure !== false, source: 'both', tier, look: bgId === null ? undefined : fakeLook(bgId), x: 900, y: 400, ...extra });

test('Radar-Signatur: lookDiff misst den Hintergrund ums Schild (am Pin ausgerichtet, ohne Helligkeitsversatz, ohne HUD-Striche)', () => {
  const W = 200, H = 80;
  const mk = (f) => {
    const data = Buffer.alloc(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let k = 0; k < 3; k++) data[(y * W + x) * 3 + k] = Math.max(0, Math.min(255, Math.round(f(x, y))));
    return { width: W, height: H, data };
  };
  // flächiger Hintergrund (Asteroid, Nebel): weich, keine dünnen Striche
  const tex = (x, y) => 70 + 45 * Math.sin(x / 9) + 35 * Math.cos(y / 7);
  const a = mk(tex);
  const pin = [60, 30, 14, 18], region = [75, 33, 50, 12];
  const la = signatureLook(a, pin, region, [100, 200]);
  assert.deepEqual(la.pin, [160, 230]);
  assert.equal(JSON.parse(JSON.stringify(la)).bg, undefined, 'Hintergrund nicht im JSON');
  assert.equal(lookDiff(la, signatureLook(a, pin, region)), 0, 'gleiches Bild');
  // Ganze Szene heller: kein neuer Blick
  assert.ok(lookDiff(la, signatureLook(mk((x, y) => tex(x, y) + 30), pin, region)) < 1);
  // Schild 3 px weiter, Hintergrund wandert mit (Kontakt bewegt sich mit dem Asteroiden dahinter): kaum Änderung
  const moved = mk((x, y) => tex(x - 3, y));
  assert.ok(lookDiff(la, signatureLook(moved, [63, 30, 14, 18], [78, 33, 50, 12])) < 1);
  // Anderer Hintergrund: deutlich über lookMinBg
  const other = lookDiff(la, signatureLook(mk((x, y) => 70 + 45 * Math.sin(x / 11 + 2) + 35 * Math.sin(y / 8 + 1)), pin, region));
  assert.ok(other > 2 * DEFAULT_TRACKER.lookMinBg, String(other));
  // Ein heller Fleck (Asteroid) zieht durch den Rand: neuer Blick
  const blob = lookDiff(la, signatureLook(mk((x, y) => tex(x, y) + 160 * Math.exp(-((x - 140) ** 2 + (y - 40) ** 2) / 300)), pin, region));
  assert.ok(blob >= DEFAULT_TRACKER.lookMinBg, String(blob));
  // Platte selbst (Ziffern) zählt nicht
  const digits = mk((x, y) => (x >= 57 && x < 128 && y >= 27 && y < 51 ? 250 : tex(x, y)));
  assert.equal(lookDiff(la, signatureLook(digits, pin, region)), 0);
  // HUD im Rand (Kursband: dünne helle Striche und Ziffern eine Pinhöhe unter dem Schild), das beim leichten Gieren
  // weiterscrollt, während der Hintergrund gleich bleibt: kein neuer Blick (Nachprüfung 2026-11-29, Angriff "hud")
  const tape = (k) => mk((x, y) => (y >= 55 && y < 61 && (x + 3 * k) % 9 === 0 ? 230 : tex(x, y)));
  const l0 = signatureLook(tape(0), pin, region);
  for (const k of [1, 2]) assert.ok(lookDiff(l0, signatureLook(tape(k), pin, region)) < 1, `Kursband ${k}`);
});

test('Radar-Signatur: Tracker - sofort nur sure ohne 1-Zwilling, sonst mehrere verschiedene Blicke', () => {
  const known = new Set([3400, 7200, 17200, 2000, 48000, 46000, 11565, 10620]);
  const isKnown = (v) => known.has(v);
  // 3400 hat keinen bekannten Zwilling mit einer 1 mehr/weniger: sure genügt (wie bisher)
  const t = new SignatureTracker(isKnown);
  t.add([tr(3400, 'strong', 1)], 0);
  assert.deepEqual(t.contacts(0).map((c) => c.value), [3400]);
  assert.equal(t.votes()[0].why, 'sure');
  // 7200 hat den Zwilling 17200: auch sure nicht aus einem Bild
  const z = new SignatureTracker(isKnown);
  assert.ok(z.hasOneTwin(7200) && z.hasOneTwin(17200) && !z.hasOneTwin(3400));
  z.add([tr(7200, 'strong', 1)], 0);
  assert.equal(z.contacts(0).length, 0);
  assert.equal(z.votes()[0].why, 'looks');
  z.add([tr(7200, 'strong', 2)], 700);
  assert.equal(z.contacts(700).length, 0, 'zwei Blicke reichen nicht');
  z.add([tr(7200, 'firm', 3)], 1400);
  assert.deepEqual(z.contacts(1400).map((c) => c.value), [7200], 'drei Blicke, zwei strong');
  assert.equal(z.votes()[0].why, 'looks');

  // Nur 'weak' (beide Leser einig, Lexikon knapp): nie, auch nicht nach vielen Blicken
  const w = new SignatureTracker(isKnown);
  for (let i = 0; i < 6; i++) w.add([tr(11565, 'weak', i + 1)], i * 700);
  assert.equal(w.contacts(4000).length, 0);
  assert.equal(w.votes()[0].why, 'no-firm');
  w.add([tr(11565, 'firm', 50)], 4200);
  assert.deepEqual(w.contacts(4200).map((c) => c.value), [11565], "ein Blick 'firm' dazu genügt");

  // Wert mit 1-Zwilling: Blicke 'firm' reichen nicht, zwei müssen 'strong' sein (twinStrongLooks 2)
  assert.equal(DEFAULT_TRACKER.twinStrongLooks, 2);
  const o = new SignatureTracker(isKnown);
  for (let i = 0; i < 4; i++) o.add([tr(17200, 'firm', i + 1)], i * 700);
  assert.equal(o.contacts(3000).length, 0);
  assert.equal(o.votes()[0].why, 'one1');
  o.add([tr(17200, 'strong', 9, { sure: false })], 3000);
  assert.equal(o.contacts(3000).length, 0, 'ein Blick strong reicht nicht');
  assert.equal(o.votes()[0].why, 'one1');
  o.add([tr(17200, 'strong', 10, { sure: false })], 3700);
  assert.deepEqual(o.contacts(3700).map((c) => c.value), [17200]);
});

test('Radar-Signatur: Tracker - gleicher Hintergrund oder zu kurz danach ist kein neuer Blick', () => {
  const isKnown = (v) => [10620, 2000].includes(v);
  // 3,5 Bilder/s, Schild und Hintergrund unverändert (Fehllesung wiederholt sich in jedem Bild): nie bestätigt
  const same = new SignatureTracker(isKnown);
  for (let i = 0; i < 40; i++) same.add([tr(10620, 'firm', 7)], i * 285);
  assert.equal(same.contacts(11_400).length, 0);
  assert.equal(same.votes()[0].look, 'same');
  assert.equal(same.votes()[0].bgDiff, 0);
  // Anderer Hintergrund in jedem Bild, aber nur 285 ms auseinander: erst ab lookMinMs ein neuer Blick
  const fast = new SignatureTracker(isKnown);
  fast.add([tr(10620, 'firm', 1)], 0);
  fast.add([tr(10620, 'firm', 2)], 285);
  assert.equal(fast.votes()[0].look, 'same');
  fast.add([tr(10620, 'firm', 3)], 600);
  assert.equal(fast.votes()[0].look, 'new');
  fast.add([tr(10620, 'firm', 4)], 900);
  fast.add([tr(10620, 'firm', 5)], 1200);
  assert.deepEqual(fast.contacts(1200).map((c) => c.value), [10620]);
  // Hintergrund nur wenig anders (Rauschen, Teilpixel, Helligkeit: lookDiff 3, unter lookMinBg 5): kein neuer Blick
  assert.equal(DEFAULT_TRACKER.lookMinBg, 5);
  const base = fakeLook(7);
  const noisy = { ...base };
  const nb = Uint8Array.from(base.bg, (v, i) => Math.min(254, v + (i % 2) * 6));
  Object.defineProperty(noisy, 'bg', { value: nb, enumerable: false });
  const small = new SignatureTracker(isKnown);
  small.add([tr(10620, 'firm', 7)], 0);
  small.add([tr(10620, 'firm', 7, { look: noisy })], 700);
  assert.equal(small.votes()[0].look, 'same');
  assert.ok(Math.abs(small.votes()[0].bgDiff - 3) < 0.5, String(small.votes()[0].bgDiff));
  // Zurück zu einem schon gezählten Hintergrund: kein neuer Blick (jeder gezählte zählt, nicht nur der letzte)
  const back = new SignatureTracker(isKnown);
  back.add([tr(10620, 'firm', 1)], 0);
  back.add([tr(10620, 'firm', 2)], 700);
  back.add([tr(10620, 'firm', 1)], 1400);
  assert.equal(back.votes()[0].look, 'same');
  assert.equal(back.contacts(1400).length, 0);
  // Bitgleiche Bilder (repeat) zählen nie, halten aber einen angezeigten Kontakt
  const rep = new SignatureTracker(isKnown, { holdMs: 5000 });
  rep.add([tr(2000, 'strong', 1)], 0);
  for (let now = 250; now <= 10_000; now += 250) rep.add([tr(2000, 'strong', 1)], now, true);
  assert.deepEqual(rep.contacts(10_000).map((c) => c.value), [2000]);
  const rep2 = new SignatureTracker(isKnown);
  rep2.add([tr(10620, 'firm', 1)], 0);
  for (let i = 1; i < 10; i++) rep2.add([tr(10620, 'firm', i + 1)], i * 700, true);
  assert.equal(rep2.contacts(7000).length, 0);
  assert.equal(rep2.votes()[0].why, 'repeat');
  // Ohne Hintergrund (Lesung von außen): nur die Zeit zählt
  const nolook = new SignatureTracker(isKnown);
  for (let i = 0; i < 3; i++) nolook.add([tr(10620, 'firm', null)], i * 700);
  assert.deepEqual(nolook.contacts(1400).map((c) => c.value), [10620]);
});

test('Radar-Signatur: Tracker - verwechselbarer Wert im Fenster blockiert hart (auch als Kandidat, auch sure)', () => {
  const isKnown = (v) => [48000, 46000, 3400, 3470, 17080, 7080, 25080].includes(v);
  const hint = (value) => ({ value, from: 'tag', x: 900, y: 400 });
  // 48,000 mit verwischter 8: drei Blicke lesen 46000, einer zeigt als Kandidat die 48000 -> 46000 nie
  const t = new SignatureTracker(isKnown);
  t.add([tr(46000, 'firm', 1)], 0, false, [hint(48000)]);
  t.add([tr(46000, 'strong', 2, { sure: false })], 700);
  t.add([tr(46000, 'firm', 3)], 1400);
  t.add([tr(46000, 'firm', 4)], 2100);
  assert.equal(t.contacts(2100).length, 0);
  assert.equal(t.votes()[0].why, 'conflict:48000');
  // Nach windowMs ohne den Widerspruch zählen die Blicke wieder (alte Blicke sind dann auch weg)
  for (let i = 0; i < 3; i++) t.add([tr(46000, 'firm', 10 + i)], 23_000 + i * 700);
  assert.deepEqual(t.contacts(24_400).map((c) => c.value), [46000]);
  // Sofort-Weg ebenso: sure ohne Zwilling, aber ein Nachbar (eine Ziffer anders) als Lesung im Fenster
  const s = new SignatureTracker(isKnown);
  s.add([tr(3470, 'weak', 1)], 0);
  s.add([tr(3400, 'strong', 2)], 300);
  assert.equal(s.contacts(300).length, 0);
  assert.equal(s.votes()[0].why, 'conflict:3470');
  // Wechselnde Störung (die Annahme des Mehrbild-Prinzips): Liest ein Blick die führende 1 (17080), wird 7080 nie
  // bestätigt, und 17080 auch nicht, solange 7080 im Fenster ist. Lieber nichts.
  const v = new SignatureTracker(isKnown);
  v.add([tr(7080, 'strong', 1, { sure: false })], 0);
  v.add([tr(7080, 'firm', 2)], 700);
  v.add([tr(17080, 'weak', 3)], 1400);
  v.add([tr(7080, 'firm', 4)], 2100);
  v.add([tr(7080, 'strong', 5, { sure: false })], 2800);
  v.add([tr(17080, 'strong', 6)], 3500);
  assert.equal(v.contacts(3500).length, 0);
});

test('Radar-Signatur: Tracker - Doppelfehler, angezeigter Zwilling, Blicke je Spur, zwei Blicke nie (Nachprüfung 2026-11-29)', () => {
  const isKnown = (v) => [14160, 4180, 17080, 7080, 10620].includes(v);
  const hint = (value, x = 900, y = 400) => ({ value, from: 'lexicon', x, y });
  // 1. Doppelfehler (überstrahlte 1 und 6 -> 8): 14,160 wird 4180. Keine Ziffer/1 allein, sondern beides; trotzdem ein
  //    Widerspruch (conflictingSignatures), 4180 nie bestätigt, solange 14160 im Fenster gelesen oder gemeldet wurde.
  assert.ok(!confusableSignatures(14160, 4180) && conflictingSignatures(14160, 4180) && conflictingSignatures(4180, 14160));
  assert.ok(!conflictingSignatures(14160, 4189) && !conflictingSignatures(4180, 4180));
  const d = new SignatureTracker(isKnown);
  d.add([tr(14160, 'weak', 1)], 0, false, [hint(14160)]);
  for (let k = 0; k < 4; k++) d.add([tr(4180, k === 1 ? 'firm' : 'weak', 10 + k)], 300 + 650 * k, false, [hint(4180)]);
  assert.equal(d.contacts(2250).length, 0);
  assert.equal(d.votes()[0].why, 'conflict:14160');
  // 2. 17,080 angezeigt, dann bleibt die 1 länger als windowMs überstrahlt: 7080 nie daneben (Widerspruch zum
  //    angezeigten Kontakt, auch ohne Lesung im Fenster)
  const z = new SignatureTracker(isKnown);
  let t = 0;
  for (let k = 0; k < 4; k++, t += 650) z.add([tr(17080, 'strong', 20 + k)], t);
  assert.deepEqual(z.contacts(t).map((c) => c.value), [17080]);
  for (let k = 0; k < 40; k++, t += 650) z.add([tr(7080, k % 3 === 0 ? 'strong' : 'weak', 30 + k)], t, false, [hint(7080)]);
  assert.ok(!z.contacts(t).some((c) => c.value === 7080));
  assert.equal(z.votes()[0].why, 'conflict:17080');
  // 3. Blicke zählen je Spur (Wert und Lage): je eine Fehllesung an drei verschiedenen Schildern ist kein Kontakt
  const p = new SignatureTracker(isKnown);
  p.add([tr(4180, 'firm', 1, { x: 100, y: 50 })], 0);
  p.add([tr(4180, 'weak', 2, { x: 500, y: 250 })], 700);
  p.add([tr(4180, 'weak', 3, { x: 1000, y: 450 })], 1400);
  assert.equal(p.contacts(1400).length, 0);
  assert.equal(p.votes()[0].look, 'first', 'eigene Spur');
  // dieselbe Stelle (Anflug: Radius wächst mit der Zeit) zählt weiter zusammen
  const q = new SignatureTracker(isKnown);
  q.add([tr(4180, 'firm', 1, { x: 100, y: 50 })], 0);
  q.add([tr(4180, 'weak', 2, { x: 140, y: 60 })], 700);
  q.add([tr(4180, 'weak', 3, { x: 200, y: 80 })], 1400);
  assert.deepEqual(q.contacts(1400).map((c) => c.value), [4180]);
  // 4. Zwei verschiedene Blicke, weit genug auseinander, Wert ohne Zwilling: nie (minLooks 3)
  const two = new SignatureTracker(isKnown);
  two.add([tr(10620, 'strong', 1, { sure: false })], 0);
  two.add([tr(10620, 'strong', 2, { sure: false })], 5000);
  assert.equal(two.contacts(5000).length, 0);
  assert.equal(two.votes()[0].why, 'looks');
  assert.equal(DEFAULT_TRACKER.minLooks, 3);
});

test('Radar-Signatur: liveFrame gibt dem Tracker die Kandidaten, Wiederholungen bleiben Wiederholungen (auch beim Neulesen)', async () => {
  const isKnown = (v) => [46000, 48000].includes(v);
  const t = new SignatureTracker(isKnown);
  let calls = 0;
  // Jedes Bild liest 46000 ('firm', neuer Hintergrund); ein Leser allein sieht im ersten Bild 48000 (Kandidat)
  const read = (k) => async (hints) => {
    calls++;
    if (k === 0) hints.push({ value: 48000, from: 'tag', x: 900, y: 400 });
    return [tr(46000, 'firm', k + 1)];
  };
  let st = await liveFrame(t, null, 1, 0, read(0));
  assert.equal(st.repeat, false);
  assert.deepEqual(st.hints.map((h) => h.value), [48000]);
  for (let k = 1; k < 5; k++) st = await liveFrame(t, st, 1 + k, k * 700, read(k));
  assert.equal(t.contacts(2800).length, 0, 'Kandidat 48000 aus dem ersten Bild blockiert');
  assert.equal(t.votes()[0].why, 'conflict:48000');
  // Bitgleiches Bild: nicht neu gelesen, für den Tracker eine Wiederholung; mit reread (Fehlersuche-Bild) neu gelesen,
  // für den Tracker trotzdem eine Wiederholung
  const n = calls;
  const again = await liveFrame(t, st, st.hash, 3000, read(9));
  assert.ok(again.repeat && again.reused && calls === n && again.reads === st.reads);
  assert.equal(t.votes()[0].why, 'repeat');
  const reread = await liveFrame(t, st, st.hash, 3300, read(9), true);
  assert.ok(reread.repeat && !reread.reused && calls === n + 1);
  assert.equal(t.votes()[0].why, 'repeat');
});

test('Radar-Signatur: Tracker - gleichbleibender Glyphen-Fehler (Grenze des Mehrbild-Prinzips)', () => {
  // 17,080 hinter einem hellen Asteroiden: die führende 1 fehlt in JEDEM Blick, der Hintergrund wechselt. Weder 17080
  // noch ein anderer Nachbar taucht je auf. Ohne zwei Blicke der Stufe 'strong' bestätigt der Tracker 7080 nie (Wert
  // mit 1-Zwilling); liest die Kette aber auch 'strong' falsch, bestätigt er nach drei Blicken. Das ist die bekannte
  // Grenze (docs/research/mining-companion.md, "Mehrbild-Prinzip"); früher genügte dafür ein Bild.
  const isKnown = (v) => [17080, 7080].includes(v);
  const firmOnly = new SignatureTracker(isKnown);
  for (let i = 0; i < 12; i++) firmOnly.add([tr(7080, i === 4 ? 'strong' : i % 3 ? 'firm' : 'weak', i + 1, { sure: false })], i * 700);
  assert.equal(firmOnly.contacts(8000).length, 0);
  const strong = new SignatureTracker(isKnown);
  strong.add([tr(7080, 'strong', 1)], 0);
  assert.equal(strong.contacts(0).length, 0, 'früher sofort angezeigt, jetzt nicht mehr');
  strong.add([tr(7080, 'strong', 2)], 700);
  strong.add([tr(7080, 'strong', 3)], 1400);
  assert.deepEqual(strong.contacts(1400).map((c) => c.value), [7080]);
});

test('Radar-Signatur: Tracker - freie Lesungen, Halten, feste Anzeigen ignorieren', () => {
  const isKnown = (v) => matchSignature(v, data).exact;
  const r = (value, extra = {}) => ({ value, text: String(value), confidence: 0.9, separator: true, ambiguous: false, x: 900, y: 400, ...extra });
  // Freie Lesungen (ohne Stufe und margin): alte Regel
  const t = new SignatureTracker(isKnown, { windowMs: 20000, holdMs: 45000, singleConfidence: 0.97, stuckFrames: 5, stuckMs: 3000, minSpreadMs: 0 });
  t.add([r(16960)], 0);
  assert.equal(t.contacts(0).length, 0, 'eine unsichere Lesung reicht nicht');
  t.add([r(16960)], 800);
  assert.deepEqual(t.contacts(800).map((c) => c.value), [16960]);
  t.add([r(6370, { confidence: 0.99, x: 700 })], 1000);
  assert.ok(t.contacts(1000).some((c) => c.value === 6370));
  t.add([r(12000, { confidence: 0.99, ambiguous: true, x: 600 })], 1200);
  assert.ok(!t.contacts(1200).some((c) => c.value === 12000));
  t.add([r(12345, { x: 500 })], 1300);
  t.add([r(12345, { x: 500 })], 1400);
  assert.ok(!t.contacts(1400).some((c) => c.value === 12345));
  t.add([r(12345, { x: 500 })], 1500);
  assert.ok(t.contacts(1500).some((c) => c.value === 12345));
  // Halten und verfallen
  assert.ok(t.contacts(40000).some((c) => c.value === 16960));
  assert.ok(!t.contacts(50000).some((c) => c.value === 16960));
  // Gleicher Wert an gleicher Stelle über viele Bilder: Cockpit-Anzeige, wird ignoriert
  const s = new SignatureTracker(isKnown, { stuckFrames: 5, stuckMs: 3000 });
  for (let i = 0; i < 6; i++) s.add([r(8390, { x: 1200, y: 300 })], i * 800);
  assert.equal(s.contacts(5000).length, 0);
  const fast = new SignatureTracker(isKnown, { stuckFrames: 5, stuckMs: 3000 });
  for (let i = 0; i < 6; i++) fast.add([r(8390, { x: 1200, y: 300 })], i * 250);
  assert.deepEqual(fast.contacts(1250).map((c) => c.value), [8390]);
  for (let i = 6; i < 14; i++) fast.add([r(8390, { x: 1200, y: 300 })], i * 250);
  assert.equal(fast.contacts(3250).length, 0, 'nach 3 s ohne Unterbrechung: feste Anzeige');
  assert.equal(DEFAULT_TRACKER.stuckMs, 120_000);
});

test('Radar-Signatur: Tracker bei 4 Bildern/s (feste Anzeige mit Lücken, langer Blick auf echten Kontakt)', () => {
  const isKnown = (v) => [7200, 17200, 2000, 3400].includes(v);
  const rd = (value, x = 900, y = 400) => tr(value, 'strong', 1, { x, y });
  // Feste Anzeige (sure, ohne 1-Zwilling) bei 4 Bildern/s, in 1 von 100 Bildern nicht gelesen: nach gut 2 Minuten ignoriert
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const fixed = new SignatureTracker(isKnown);
  let goneAt = null;
  for (let now = 0; now <= 300_000 && goneAt === null; now += 250) {
    fixed.add(rnd() < 0.01 ? [] : [rd(2000, 100, 100)], now);
    if (now > 1000 && !fixed.contacts(now).length) goneAt = now;
  }
  assert.ok(goneAt !== null && goneAt >= 120_000 && goneAt <= 130_000, `feste Anzeige ignoriert nach ${goneAt} ms`);
  const watched = new SignatureTracker(isKnown);
  for (let now = 0; now <= 60_000; now += 250) watched.add([rd(3400)], now);
  assert.deepEqual(watched.contacts(60_000).map((c) => c.value), [3400]);
  const gap = new SignatureTracker(isKnown, { stuckFrames: 5, stuckMs: 3000 });
  for (let now = 0; now <= 2000; now += 250) gap.add([rd(2000, 100, 100)], now);
  for (let now = 2250; now <= 7000; now += 250) gap.add([], now);
  for (let now = 7250; now <= 9000; now += 250) gap.add([rd(2000, 100, 100)], now);
  assert.deepEqual(gap.contacts(9000).map((c) => c.value), [2000], 'nach der Lücke erst 1,75 s am Stück');
  const veryslow = new SignatureTracker(isKnown, { stuckFrames: 5, stuckMs: 20_000 });
  for (let now = 0; now <= 25_000; now += 5000) veryslow.add([rd(2000, 100, 100)], now);
  assert.equal(veryslow.contacts(25_000).length, 0);
});

test('API: Live-Lesen über die Desktop-App (Attrappe), an/aus, Kontakte an alle Geräte', async () => {
  const band = await sharp(fixture('hud/signature/band-3400-orange.png')).png().toBuffer();
  const regions = [];
  const capture = async (region) => {
    regions.push(region);
    return band;
  };
  // Dev-Schalter "Radar: alle Bilder speichern" an: Bild + Kästen werden zur Fehlersuche abgelegt
  const opts = { overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, mining: { signatureIntervalMs: 300 }, dev: { saveSignatureFrames: true } } }, dataRoot: mkdtempSync(join(tmpdir(), 'bh-live-')) };
  const app = await startApp({ ...opts, services: { 'desktop.screen': { capture } } });
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  const post = (on) => fetch(`${base}/signature/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) });
  try {
    assert.equal((await (await fetch(`${base}/signature/live`)).json()).capture, true);
    assert.equal((await post('ja')).status, 400);
    assert.equal((await post(true)).status, 200);
    let state;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      state = await (await fetch(`${base}/signature/live`)).json();
      if (state.contacts.length) break;
    }
    assert.equal(state.on, true);
    assert.deepEqual(state.contacts.map((c) => c.value), [3400]);
    assert.equal(state.contacts[0].candidates[0].label, 'Lindinium');
    assert.deepEqual(regions[0], { x: 636, y: 230, width: 648, height: 352 });
    const framesDir = join(opts.dataRoot, 'mining', 'signature-frames');
    // Das Bild wird nach dem Lesen gespeichert (PNG kodieren): der Kontakt kann schon da sein, bevor die Datei liegt
    for (let i = 0; i < 40 && !(existsSync(framesDir) && readdirSync(framesDir).some((f) => f.endsWith('-trace.json'))); i++) await new Promise((r) => setTimeout(r, 50));
    const traces = readdirSync(framesDir).filter((f) => f.endsWith('-trace.json'));
    assert.ok(traces.length >= 1 && traces.length <= 2, `höchstens alle 3 s ein Bild (${traces.length})`);
    assert.ok(readdirSync(framesDir).some((f) => f.endsWith('-band.png')));
    const tr = JSON.parse(readFileSync(join(framesDir, traces[0]), 'utf8'));
    assert.ok(tr.boxes.length >= 1);
    assert.ok(tr.boxes.some((b) => !b.dropped && /^3[,.]?400$/.test(b.text)), JSON.stringify(tr.boxes));
    assert.ok(tr.boxes.some((b) => b.dropped === 'no-pin'), 'verworfene Kästen stehen mit Grund drin');
    assert.ok(tr.boxes.some((b) => !b.dropped && b.best === 3400 && b.margin > 0 && b.pin), 'Lexikon-Lesung mit Pin und Abständen');
    assert.ok(tr.boxes.every((b) => b.box[0] >= 636 && b.box[1] >= 230), 'Kästen in Bildschirm-Koordinaten');
    assert.ok(!existsSync(join(opts.dataRoot, 'mining', 'signature-samples')), 'Treffer-Bilder nur mit eigenem Schalter');
    assert.ok(!existsSync(join(opts.dataRoot, 'mining', 'signature-frames-dense')), 'dichtes Speichern nur mit eigenem Schalter (Standard aus)');
    // Die Attrappe liefert immer dieselben Pixel: auch mit dem Fehlersuche-Schalter sieht der Tracker ab dem zweiten
    // Bild eine Wiederholung (wie live; der Trace hält das fest, die Kästen werden fürs Fehlersuche-Bild neu gelesen)
    const sorted = [...traces].sort().map((f) => JSON.parse(readFileSync(join(framesDir, f), 'utf8')));
    assert.equal(sorted[0].repeat, false);
    if (sorted.length > 1) assert.ok(sorted[1].repeat === true && sorted[1].boxes.length >= 1);
    assert.equal((await (await post(false)).json()).on, false);
    const n = regions.length;
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(regions.length, n, 'aus = keine Aufnahmen mehr');
  } finally {
    await app.stop();
  }
  // Schnelle Bereichsaufnahme (captureRegion, RGB ohne PNG): wird bevorzugt, Methode steht im Status
  const raw = await sharp(fixture('hud/signature/band-3400-orange.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let pngCalls = 0;
  let rawCalls = 0;
  // Dazu der Dev-Schalter "Radar: jedes Bild speichern (dicht)": jedes Bild landet in signature-frames-dense. Liegen
  // dort schon mehr als 1.200 Bilder (frühere Aufnahmen), rotiert schon das erste Bild nach dem Start auf die Grenze.
  const fastRoot = mkdtempSync(join(tmpdir(), 'bh-live-'));
  const denseDir = join(fastRoot, 'mining', 'signature-frames-dense');
  mkdirSync(denseDir, { recursive: true });
  for (let i = 0; i < 1210; i++) writeFileSync(join(denseDir, `1999-01-01T00-00-${String(i).padStart(4, '0')}Z-band.png`), '');
  const fast = await startApp({
    overrides: { ...opts.overrides, modules: { ...opts.overrides.modules, dev: { saveSignatureFramesDense: true } } },
    dataRoot: fastRoot,
    services: {
      'desktop.screen': {
        capture: async () => {
          pngCalls++;
          return band;
        },
        captureRegion: async (region) => {
          rawCalls++;
          assert.deepEqual(region, { x: 636, y: 230, width: 648, height: 352 });
          return { width: raw.info.width, height: raw.info.height, channels: 3, data: raw.data, method: 'GDI' };
        },
      },
    },
  });
  try {
    const fbase = `http://127.0.0.1:${fast.port}/api/mining`;
    await fetch(`${fbase}/signature/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":true}' });
    let state;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      state = await (await fetch(`${fbase}/signature/live`)).json();
      if (state.contacts.length) break;
    }
    assert.deepEqual(state.contacts.map((c) => c.value), [3400]);
    assert.equal(state.method, 'GDI');
    assert.ok(rawCalls >= 1);
    assert.equal(pngCalls, 0, 'kein Screenshot, wenn die schnelle Aufnahme da ist');
    await fetch(`${fbase}/signature/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":false}' });
    await new Promise((r) => setTimeout(r, 400));
    const dtr = readdirSync(denseDir).filter((f) => f.endsWith('-trace.json')).sort();
    const bands = readdirSync(denseDir).filter((f) => f.endsWith('-band.png'));
    assert.equal(bands.filter((f) => !f.startsWith('1999')).length, dtr.length);
    assert.ok(bands.filter((f) => f.startsWith('1999')).length <= 1199, `auf die Grenze rotiert (${bands.length})`);
    assert.ok(!bands.includes('1999-01-01T00-00-0000Z-band.png'), 'die ältesten zuerst');
    assert.ok(dtr.length >= rawCalls - 1 && dtr.length >= 1, `jedes Bild gespeichert (${dtr.length} von ${rawCalls})`);
    assert.ok(!existsSync(join(fastRoot, 'mining', 'signature-frames')), 'die alten Fehlersuche-Bilder nur mit ihrem Schalter');
    const first = JSON.parse(readFileSync(join(denseDir, dtr[0]), 'utf8'));
    assert.equal(first.repeat, false);
    assert.ok(first.t > 0 && first.boxes.some((b) => b.tier === 'strong' && b.best === 3400), JSON.stringify(first.boxes));
    assert.ok(first.reads.some((r) => r.value === 3400 && r.tier === 'strong' && r.look && r.look.bg === undefined), 'Lesung mit Lage, ohne Hintergrund-Pixel');
    assert.deepEqual(first.votes.map((v) => `${v.value}:${v.result}:${v.why}`), ['3400:confirmed:sure']);
    if (dtr.length > 1) {
      // Die Attrappe liefert immer dieselben Pixel: bitgleich, nicht neu gelesen, kein neuer Blick
      const second = JSON.parse(readFileSync(join(denseDir, dtr[1]), 'utf8'));
      assert.equal(second.repeat, true);
      assert.equal(second.boxes, null);
      assert.deepEqual(second.votes.map((v) => `${v.value}:${v.result}`), ['3400:shown']);
    }
  } finally {
    await fast.stop();
  }
  // Ohne Desktop-App: abgelehnt
  const plain = await startApp({ ...opts, dataRoot: mkdtempSync(join(tmpdir(), 'bh-live-')) });
  try {
    const res = await fetch(`http://127.0.0.1:${plain.port}/api/mining/signature/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":true}' });
    assert.equal(res.status, 501);
  } finally {
    await plain.stop();
  }
});

/** Suchbereich eines Testbilds aus panel-2026-11-26 zurück an seine Stelle in einem 1920x1080-Bild. */
const pcTestScreen = (file) => regionScreen(fixture(`hud/panel-2026-11-26/${file}`));

test('Eigene Ziffernerkennung: Modell gültig, ändert nie einen Wert, neue Markierungen nur als Widerspruch, kein Fehler still', async () => {
  assert.ok(paddle.glyphs, 'data/ocr/glyphs.json fehlt oder passt nicht (scripts/ocr-train-glyphs.mjs)');
  assert.ok(paddle.glyphs.models.some((m) => m.dims === PIXEL_DIMS) && paddle.glyphs.models.some((m) => m.dims === SHAPE_DIMS));
  assert.equal(validModel({ ...paddle.glyphs, version: 1 }), false, 'alte Version wird nicht benutzt');
  assert.equal(validModel({ ...paddle.glyphs, thresholds: { ...paddle.glyphs.thresholds, lookalike: [0.1, 0.1] } }), false, 'zu lockere Schwelle');
  assert.equal(loadGlyphModel(tmpdir()), null, 'ohne Datei: keine Ziffernerkennung');
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  let removed = 0;
  for (const [file, truth] of Object.entries(truths)) {
    const screen = await pcTestScreen(file);
    const plain = (await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector })).result;
    const withGlyphs = (await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs })).result;
    assert.deepEqual(withGlyphs.draft, plain.draft, `${file}: Werte dürfen sich nie ändern`);
    // Zusätzlich markieren darf sie nur, wenn ein Modell einer Ziffer widerspricht (glyph)
    for (const k of Object.keys(withGlyphs.marks)) assert.ok(plain.marks[k] || withGlyphs.reasons[k]?.includes('glyph'), `${file}: neue Markierung ${k}`);
    removed += Object.keys(plain.marks).filter((k) => !withGlyphs.marks[k]).length;
    assert.deepEqual(silentErrors(withGlyphs, truth), [], file);
    // Andere HUD-Größe (FOV): Zeilenabstand außerhalb des gelernten Bereichs -> nichts bestätigen
    const otherFov = { ...paddle.glyphs, rowPitch: [10, 12] };
    const gated = (await readScan(screen, paddle.reader, data.ores, { detector: paddle.detector, glyphs: otherFov })).result;
    assert.deepEqual(gated.marks, plain.marks, `${file}: bei anderem FOV keine Bestätigung`);
  }
  assert.ok(removed > 0, 'an den (nie gelernten) Testbildern wird mindestens ein Zweifel bestätigt');
});

test('Eigene Ziffernerkennung: Merkmale und Lernen (kleines Beispiel)', () => {
  // Zwei künstliche Ziffern: senkrechter Strich ("1") und Ring ("0"), je leicht verschoben
  const glyph = (kind, shift) => {
    const w = 30;
    const h = 20;
    const px = Buffer.alloc(w * h * 3, 20);
    const cx = 15 + shift;
    for (let y = 5; y < 15; y++) {
      for (let x = 0; x < w; x++) {
        const ring = Math.abs(x - (cx - 3)) <= 1 || Math.abs(x - (cx + 3)) <= 1 || ((y <= 6 || y >= 13) && Math.abs(x - cx) <= 3);
        if (kind === '1' ? Math.abs(x - cx) <= 1 : ring) px.fill(240, (y * w + x) * 3, (y * w + x) * 3 + 3);
      }
    }
    return glyphFeatures({ width: w, height: h, data: px }, [(cx - 2) / w])[0];
  };
  const X = [];
  const y = [];
  for (const shift of [-1, 0, 1]) {
    for (const d of ['0', '1']) {
      X.push(glyph(d, shift));
      y.push(d);
    }
  }
  assert.ok(X.every((f) => f && f.length === SHAPE_DIMS));
  const m = trainClassifier('shape', SHAPE_DIMS, X, y, { epochs: 200 });
  const p = classify(m, glyph('0', 0.5));
  assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(p[0] > p[1], 'Ring als 0 erkannt');
});

/**
 * Liest wie PaddleOCR, verändert aber jede Zahl mit `change` (Zeichenliste -> neue Zeichenliste oder null), z. B. um
 * Lesefehler nachzustellen. Zweite Lesung (helle Pixel) unverändert.
 */
function forgingReader(change) {
  const counts = { changed: 0 };
  return {
    counts,
    name: paddle.reader.name,
    async read(image, kind, opts) {
      const r = await paddle.reader.read(image, kind, opts);
      if (!r?.chars?.length || opts?.variant || !['integer', 'number', 'scu'].includes(kind)) return r;
      const chars = change(r.chars);
      if (!chars) return r;
      counts.changed++;
      return { ...r, text: chars.map((c) => c.c).join(''), chars, ambiguous: chars.some((c) => c.amb), confidence: Math.min(...chars.map((c) => c.p)) };
    },
  };
}

test('Ziffernerkennung hebt keinen Zweifel auf, wenn zwei gleiche Ziffern zu einer verschmolzen sind ("22.65" -> "2.65")', async () => {
  // Gieriges CTC: "22" wird als eine 2 gelesen, die übrige Ziffer ist unsicher. Die Ziffernerkennung sieht dort eine
  // gute 2; sie darf den Zweifel nur aufheben, wo die Zahl der Ziffern anders geprüft ist (Review-Fund).
  const merge = forgingReader((chars) => {
    const i = chars.findIndex((c, k) => k > 0 && /\d/.test(c.c) && c.c === chars[k - 1].c);
    if (i < 0) return null;
    return chars.filter((_, k) => k !== i).map((c, k) => (k === i - 1 ? { ...c, p: 0.5, ...('0689'.includes(c.c) ? { amb: true } : {}) } : c));
  });
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  for (const file of ['region-confirmed-10323kg.png', 'region-dark-ice-2296kg.png', 'region-confirmed-inst-85.png', 'region-dark-ice-3312kg.png']) {
    const { result } = await readScan(await pcTestScreen(file), merge, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.deepEqual(silentErrors(result, truths[file]), [], file);
  }
  assert.ok(merge.counts.changed >= 6, `zu wenig verschmolzene Zahlen: ${merge.counts.changed}`);
});

test('Ziffernerkennung widerspricht einer sicher, aber falsch gelesenen 0/8 (glyph)', async () => {
  // PaddleOCR liest manchmal eine durchgestrichene 0 mit über 0,995 als 8 (Review-Fund): nachgestellt, indem die
  // erste 0 bzw. 8 einer Zahl sicher zur anderen wird
  const swap = forgingReader((chars) => {
    const i = chars.findIndex((c) => c.c === '0' || c.c === '8');
    if (i < 0) return null;
    return chars.map((c, k) => (k === i ? { ...c, c: c.c === '0' ? '8' : '0', p: 0.999, amb: undefined } : c));
  });
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  let vetoed = 0;
  for (const file of ['region-confirmed-10323kg.png', 'region-confirmed-6079kg.png', 'region-dark-ice-3312kg.png', 'region-confirmed-6859kg.png']) {
    const { result } = await readScan(await pcTestScreen(file), swap, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.deepEqual(silentErrors(result, truths[file]), [], file);
    vetoed += Object.values(result.reasons).filter((r) => r.includes('glyph')).length;
  }
  assert.ok(swap.counts.changed >= 8 && vetoed >= 3, `vertauscht ${swap.counts.changed}, widersprochen ${vetoed}`);
});

test('JPEG oder andere Auflösung: erkannt, Ziffernerkennung bestätigt nichts, nichts still falsch', async () => {
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  for (const file of ['region-confirmed-6079kg.png', 'region-confirmed-10323kg.png']) {
    const png = await pcTestScreen(file);
    const area = PROSPECTOR_1080.search;
    assert.ok(blockArtifacts(await loadScreen(png, PROSPECTOR_1080), area) < 0.15, `${file}: PNG gilt als verlustfrei`);
    for (const [what, input] of [
      ['JPEG', await sharp(png).jpeg({ quality: 80 }).toBuffer()],
      ['JPEG als PNG', await sharp(await sharp(png).jpeg({ quality: 80 }).toBuffer()).png().toBuffer()],
      ['1280x720', await sharp(png).resize(1280, 720, { kernel: 'lanczos3' }).png().toBuffer()],
    ]) {
      if (what.startsWith('JPEG')) assert.ok(blockArtifacts(await loadScreen(input, PROSPECTOR_1080), area) > 0.15, `${file} ${what}: JPEG erkannt`);
      const plain = (await readScan(input, paddle.reader, data.ores, { detector: paddle.detector })).result;
      const withGlyphs = (await readScan(input, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs })).result;
      assert.ok(withGlyphs.notes.some((n) => /verlustbehaftet|anderer Auflösung/.test(n)), `${file} ${what}: ${withGlyphs.notes.join(' | ')}`);
      for (const k of Object.keys(plain.marks)) assert.ok(withGlyphs.marks[k], `${file} ${what}: ${k} bestätigt`);
      assert.deepEqual(silentErrors(withGlyphs, truths[file]), [], `${file} ${what}`);
    }
  }
});

test('Anteil einer Zeile unlesbar: Qualität dieser Zeile wird mitmarkiert (könnte zur Nachbarzeile gehören)', async () => {
  // Punkt im Anteil verloren ("978%" statt "9.78%"): Formfehler
  const noDot = forgingReader((chars) => (chars.at(-1)?.c === '%' && chars.some((c) => c.c === '.') ? chars.filter((c) => c.c !== '.') : null));
  const { result } = await readScan(await pcTestScreen('region-confirmed-6079kg.png'), noDot, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
  const rows = result.draft.parts.map((_, i) => i).filter((i) => result.reasons[`parts.${i}.pct`]?.includes('format'));
  assert.ok(rows.length >= 2, JSON.stringify(result.reasons));
  for (const i of rows) assert.ok(result.reasons[`parts.${i}.quality`]?.includes('box'), `Zeile ${i}: ${result.reasons[`parts.${i}.quality`]}`);
});

test('Formprüfung: führende Null ("05.56" statt 85.56) wird durch 8 ersetzt und bleibt markiert', async () => {
  const { result } = await readScan(await pcTestScreen('region-confirmed-inst-85.png'), paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
  if (result.draft.instability !== '85.56') assert.ok(result.marks.instability, `Instabilität ${result.draft.instability} unmarkiert`);
  assert.ok(!/^0\d/.test(result.draft.instability), result.draft.instability);
  if (/^0\d/.test(result.raw.instability)) {
    // Echte Lesung dieses Bilds: "05.56"
    assert.equal(result.draft.instability, '85.56');
    assert.ok(result.marks.instability && result.reasons.instability.includes('format'));
    assert.ok(result.notes.some((n) => /Führende 0 durch 8 ersetzt.*Instabilität/.test(n)), result.notes.join(' | '));
  }
});

test('Führende 0 statt 8 ("055" statt 855): ersetzt, bleibt gelb; falsch geraten bleibt ebenfalls gelb', async () => {
  // Jede 8 am Anfang einer Zahl sicher als 0 lesen (schlimmster Fall: PaddleOCR ohne Zweifel, wie "055" mit 0,99)
  const eightToZero = forgingReader((chars) => (chars[0]?.c === '8' ? chars.map((c, k) => (k ? c : { ...c, c: '0', p: 0.999, amb: undefined })) : null));
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  const file = 'region-confirmed-inst-85.png'; // Instabilität 85.56, Anteil 88.04, Qualität 854
  const { result } = await readScan(await pcTestScreen(file), eightToZero, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
  assert.ok(eightToZero.counts.changed >= 2, `verfälscht: ${eightToZero.counts.changed}`); // Instabilität liest PaddleOCR hier schon selbst als "05.56"
  assert.deepEqual(silentErrors(result, truths[file]), [], file);
  const row = (q) => result.draft.parts.findIndex((p) => p.quality === q);
  const i854 = row('854');
  assert.ok(i854 >= 0, JSON.stringify(result.draft.parts));
  assert.equal(result.raw[`parts.${i854}.quality`], '054');
  assert.ok(result.reasons[`parts.${i854}.quality`].includes('format'), 'Qualität bleibt gelb');
  assert.equal(result.draft.instability, '85.56');
  assert.ok(result.reasons.instability.includes('format'));
  const pct = result.draft.parts.findIndex((p) => p.pct === '88.04');
  assert.ok(pct >= 0, JSON.stringify(result.draft.parts));
  // Ein ersetzter Anteil: wie bei einer Tauschung über die Summe alle Anteile prüfen lassen
  result.draft.parts.forEach((_, i) => assert.ok(result.reasons[`parts.${i}.pct`]?.includes('sum'), `Anteil ${i}`));
  assert.ok(result.notes.some((n) => n.startsWith('Führende 0 durch 8 ersetzt (0/8-Verwechslung): ') && n.includes(`Qualität Zeile ${i854 + 1}`) && n.includes('Instabilität')), result.notes.join(' | '));
  assert.ok(result.notes.includes('Anteile wurden automatisch korrigiert (0/8-Verwechslung). Bitte alle Anteile prüfen.'));

  // Falsch geraten: Masse 6859 (PaddleOCR liest dort auch 6059) als "0..." gelesen -> "8...", falsch: muss gelb bleiben
  const sixToZero = forgingReader((chars) => (/^6\d{3}$/.test(chars.map((c) => c.c).join('')) ? chars.map((c, k) => (k ? c : { ...c, c: '0', p: 0.999 })) : null));
  const wrong = (await readScan(await pcTestScreen('region-confirmed-6859kg.png'), sixToZero, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs })).result;
  assert.equal(sixToZero.counts.changed, 1);
  assert.match(wrong.raw.mass, /^0/);
  assert.match(wrong.draft.mass, /^8\d{3}$/);
  assert.ok(wrong.reasons.mass.includes('format') && wrong.marks.scu, JSON.stringify(wrong.reasons));
  assert.deepEqual(silentErrors(wrong, truths['region-confirmed-6859kg.png']), []);
  // SCU bleibt gelb: der Hinweis nennt sie mit (Review)
  assert.ok(wrong.notes.some((n) => /Führende 0 durch 8 ersetzt.*Masse.*Masse und SCU/.test(n)), wrong.notes.join(' | '));
});

test('Führende 0 bei Anteilen: geht die Summe nur wie gelesen auf, bleibt die Lesung und mit ihr die Dichte-Prüfung', async () => {
  // Review: "00.55"/"04.14" -> 80.55/84.14 ergab 179.98 %, damit fiel die Dichte-Prüfung weg und die Masse wurde grün.
  // Hier jeden einstelligen Anteil mit führender 0 lesen ("4.54" -> "04.54"): ersetzt ginge die Summe weit daneben.
  const file = 'region-confirmed-10323kg.png'; // 4.54/3.95/9.87/62.88/18.74, Instabilität 22.65, SCU 18.62
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  const pre0 = forgingReader((chars) => (/^\d\.\d{2}%$/.test(chars.map((c) => c.c).join('')) ? [{ ...chars[0], c: '0', p: 0.999, amb: undefined }, ...chars] : null));
  const opts = { detector: paddle.detector, glyphs: paddle.glyphs };
  const plain = (await readScan(await pcTestScreen(file), paddle.reader, data.ores, opts)).result;
  const { result } = await readScan(await pcTestScreen(file), pre0, data.ores, opts);
  assert.ok(pre0.counts.changed >= 2, `verfälscht: ${pre0.counts.changed}`);
  const forged = result.draft.parts.filter((p) => /^0\d/.test(p.pct));
  assert.ok(forged.length >= 2, JSON.stringify(result.draft.parts));
  assert.ok(!result.draft.parts.some((p) => /^8\d\./.test(p.pct)), 'keine 8 vor einem einstelligen Anteil');
  result.draft.parts.forEach((p, i) => /^0\d/.test(p.pct) && assert.ok(result.reasons[`parts.${i}.pct`].includes('format'), `Anteil ${i}`));
  assert.notEqual(expectedMass(result.draft, data.ores), null, 'Dichte-Prüfung bleibt');
  for (const k of ['mass', 'scu']) for (const r of plain.reasons[k] ?? []) assert.ok(result.reasons[k]?.includes(r), `${k}: ${r} fehlt (${result.reasons[k]})`);
  assert.deepEqual(silentErrors(result, truths[file]), [], file);
});

test('Doppelte Null bei Resistenz und Instabilität ("00", "00.00") wird nicht zu 80 / 80.00', async () => {
  const file = 'region-dark-ice-3312kg.png'; // Resistenz 0, Instabilität 0
  const truths = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));
  const dbl = forgingReader((chars) => (/^0(\.00)?%?$/.test(chars.map((c) => c.c).join('')) ? [{ ...chars[0], c: '0', p: 0.999, amb: undefined }, ...chars] : null));
  const { result } = await readScan(await pcTestScreen(file), dbl, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
  assert.ok(dbl.counts.changed >= 1, `verfälscht: ${dbl.counts.changed}`);
  for (const k of ['resistance', 'instability']) {
    if (!/^00/.test(result.raw[k] ?? '')) continue;
    assert.ok(!result.draft[k].startsWith('8'), `${k}: ${result.raw[k]} -> ${result.draft[k]}`);
    assert.ok(result.reasons[k]?.includes('format'), `${k} bleibt gelb`);
  }
  assert.ok(['resistance', 'instability'].some((k) => /^00/.test(result.raw[k] ?? '')), JSON.stringify(result.raw));
  assert.ok(!result.notes.some((n) => /Führende 0.*(Resistenz|Instabilität)/.test(n)), result.notes.join(' | '));
  assert.deepEqual(silentErrors(result, truths[file]), [], file);
});

test('Auswertung (ocr-eval): Zeilen ohne Rücksicht auf die Reihenfolge zuordnen, leere Wahrheit zählt nicht', () => {
  const part = (pct, ore, quality) => ({ pct, ore, quality });
  // Die OCR fand die erste Zeile nicht; die Wahrheit hat sie am Ende nachgetragen
  const truth = { mass: '100', resistance: '0', instability: '1.00', scu: '', resColor: 'white', instColor: 'white', parts: [part('50.00', 'Ore_Tin', '537'), part('40.00', 'inert', '0'), part('10.00', 'Ore_Copper', '359')] };
  const read = [part('50.00', 'Ore_Tin', '537'), part('40.00', 'inert', '0')];
  assert.deepEqual(matchParts([read[1], read[0]], truth.parts), [1, 0]);
  const result = { draft: { mass: '100', resistance: '0', instability: '1.00', scu: '7.00', resColor: 'white', instColor: 'white', parts: read }, marks: { 'parts.0.pct': 'check' } };
  const fields = compareScan(result, truth);
  assert.ok(!fields.some((f) => f.key === 'scu'), 'SCU nicht eingetragen: nicht geprüft');
  assert.deepEqual(fields.filter((f) => !f.ok).map((f) => f.key), ['parts.2.pct', 'parts.2.ore', 'parts.2.quality']);
  assert.ok(fields.filter((f) => !f.ok).every((f) => f.marked), 'fehlende Zeile gilt als gewarnt, wenn ein Anteil markiert ist');
});
