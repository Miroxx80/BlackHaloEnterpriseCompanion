// Tests für das Einlesen von Screenshots (OCR-Grundgerüst): Farben, Auswertung, Schnittstelle.
// Die Texterkennung selbst ist austauschbar; hier wird alles geprüft, was unabhängig davon funktioniert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { pretendGameInFront, startApp } from './helpers/startApp.mjs';
import { loadScreen, crop, textColor, blockArtifacts } from '../dist/modules/mining/ocr/image.js';
import { PROSPECTOR_1080 } from '../dist/modules/mining/ocr/layout.js';
import { cleanNumber, impossibleLeadingZero, leadingZeroAsEight, matchOre, resolvePercents, zeroEightVariants, massScuPlausible } from '../dist/modules/mining/ocr/parse.js';
import { expectedMass, readScan } from '../dist/modules/mining/ocr/pipeline.js';
import { noReader } from '../dist/modules/mining/ocr/engine.js';
import { createPaddleDetector, createPaddleReader } from '../dist/modules/mining/ocr/paddle.js';
import { loadGlyphModel, validModel, glyphFeatures, classify, trainClassifier, PIXEL_DIMS, SHAPE_DIMS } from '../dist/modules/mining/ocr/glyphs.js';
import { matchParts, compareScan, zoomScreen } from '../scripts/ocr-compare.mjs';
import { DEFAULT_LEXICON, DEFAULT_TRACKER, lexiconPasses, liveFrame, lookDiff, readSignatures, shiftedCrop, signatureLook, SignatureTracker, TAG_FIT_MIN, tagShaped } from '../dist/modules/mining/ocr/signatures.js';
import { buildLexicon, ctcLogLik, differByOne1, digitNeighbours, freeCovers, LEXICON_CHARS, plausibleDigits, readLexicon, signatureFormats } from '../dist/modules/mining/ocr/lexicon.js';
import { findPin } from '../dist/modules/mining/ocr/pin.js';
import { layoutValue, loadTagFont, locateTag, RATIO_TIE, readTag, trainTagFont } from '../dist/modules/mining/ocr/tagfont.js';
import { knownSignatures, matchSignature } from '../dist/modules/mining/signature.js';

// Mining liest nur, wenn das Spiel vorn ist; im Test immer, egal welches Fenster gerade vorn ist
await pretendGameInFront();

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
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, dev: { enabled: true, saveOcrSamples: true } } }, dataRoot });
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

const OCR_DIR = fileURLToPath(new URL('../src/modules/mining/data/ocr', import.meta.url));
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

/** Wahrheit der PC-Test-Bilder (Suchbereich je Datei); nur lesen, wird von mehreren Tests geteilt. */
const REGIONS = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'));

test('PC-Test-Bilder mit bekannten Werten: kein falscher Wert und kein falsches Erz unmarkiert', async () => {
  const truths = REGIONS;
  for (const [file, truth] of Object.entries(truths)) {
    // Suchbereich (576x608 ab 1184,392) zurück an seine Stelle im Bild
    const screen = await pcTestScreen(file);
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
    // Versatz ist ein technischer Hinweis (nur Log mit Dev-Speichern), keine Notiz in der Anzeige
    assert.ok(!result.notes.some((n) => / px (tiefer|höher)/.test(n)), `Scan ${i + 1}: ${result.notes}`);
    if (Math.abs(ey) > 3) assert.ok(result.diag.some((n) => /px tiefer/.test(n)), `Scan ${i + 1}: ${result.diag}`);
  }
  // Ohne Panel: nichts gefunden
  const empty = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } }).png().toBuffer();
  assert.equal((await readScan(empty, paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs })).result.panelFound, false);
});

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
    const regions = REGIONS;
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
    // Maßstab erkannt und umgerechnet ist nur Information: technischer Hinweis (diag), kein Hinweis für den Nutzer
    assert.ok(result.diag.some((n) => /kleiner als bei FOV 86 \(0\.8\dx\), umgerechnet/.test(n)), `${id}: ${result.diag}`);
    assert.ok(!result.notes.some((n) => /FOV|umgerechnet/.test(n)), `${id}: ${result.notes}`);
    // Eigene Ziffernerkennung hat nur FOV 86 gelernt: bei umgerechnetem Panel nie benutzt (gleiche Markierungen)
    const withGlyphs = (await readScan(await regionScreen(fixture(`hud/panel-fov100/${id}-panel.png`)), paddle.reader, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs })).result;
    assert.deepEqual(withGlyphs.marks, result.marks, `${id}: Ziffernerkennung bei anderem Maßstab benutzt`);
    assert.deepEqual(withGlyphs.draft, result.draft, id);
  }
});

test('API: FOV-Hinweis ("HUD kleiner als bei FOV 86, umgerechnet") nur mit eingeschaltetem Dev-Modul, Warnungen immer', async () => {
  const dir = new URL('./fixtures/hud/panel-fov100/', import.meta.url);
  const id = readdirSync(dir).find((f) => f.endsWith('-panel.png')).slice(0, -'-panel.png'.length);
  const screen = await regionScreen(fixture(`hud/panel-fov100/${id}-panel.png`));
  const read = async (dev) => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ocr-diag-'));
    const modules = { controls: { driver: 'mock' }, ...(dev ? { dev: { enabled: true } } : {}) };
    const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules }, dataRoot, localConfigPath: join(dataRoot, 'local.json') });
    try {
      const mods = await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
      assert.equal(mods.modules.find((m) => m.id === 'dev').state, dev ? 'running' : 'disabled');
      const res = await fetch(`http://127.0.0.1:${app.port}/api/mining/ocr`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: screen });
      assert.equal(res.status, 200);
      return res.json();
    } finally {
      await app.stop();
    }
  };
  const normal = await read(false);
  assert.ok(normal.panelFound);
  assert.ok(normal.scale < 0.9, `Maßstab ${normal.scale}`);
  assert.deepEqual(normal.diag, [], 'ohne Dev-Modul keine technischen Hinweise');
  assert.ok(!normal.notes.some((n) => /FOV|umgerechnet/.test(n)), normal.notes.join(' | '));
  const dev = await read(true);
  assert.ok(dev.diag.some((n) => /kleiner als bei FOV 86 \(0\.8\dx\), umgerechnet/.test(n)), dev.diag.join(' | '));
  assert.deepEqual(dev.notes, normal.notes, 'Hinweise für den Nutzer gleich, mit oder ohne Dev-Modul');
  // Echte Warnung (Nutzer muss etwas tun) bleibt auch ohne Dev-Modul: kein Panel im Bild
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ocr-diag-'));
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' } } }, dataRoot, localConfigPath: join(dataRoot, 'local.json') });
  try {
    const black = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#05080c' } }).png().toBuffer();
    const empty = await (await fetch(`http://127.0.0.1:${app.port}/api/mining/ocr`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: black })).json();
    assert.equal(empty.panelFound, false);
    assert.ok(empty.notes.some((n) => /Kein Scan-Panel/.test(n)), empty.notes.join(' | '));
  } finally {
    await app.stop();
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
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, dev: { enabled: true, saveOcrSamples: true } } }, dataRoot });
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

test('Fremder Text direkt neben dem Panel wird nicht in Werte oder Qualität gelesen', async () => {
  // Echtes Bild; die Ziffern der Masse ("2296") werden rechts neben das Panel kopiert, in die INST-Zeile und Zeile 2
  const truth = REGIONS['region-dark-ice-2296kg.png'];
  const base = await pcTestScreen('region-dark-ice-2296kg.png');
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

test('Farbe: leicht grün/rot getöntes Weiß ist unsicher', () => {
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

/** Lesungen der Stufe 'strong' (die frühere Lesung; nur sie kann aus einem Bild bestätigt werden). */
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
      // Jede Stufe liest nur den wahren Wert; bestätigt aus einem Bild wird höchstens 'strong' (wie früher)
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
/**
 * Wert der Schild-Schrift ohne Lage-Entscheid (RATIO_TIE): Kommt value aus dem Lage-Entscheid (tie), passten mehrere
 * Werte, ohne ihn also keiner; sonst derselbe Wert (readTag in tagfont.ts).
 */
const withoutTie = (r) => (r?.tie ? null : (r?.value ?? null));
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
        for (const x of reads) {
          // Lesung nur der Klasse (beide sehen ",000", die Zahl ist uneins): richtig, wenn das Schild auf ,000 endet
          // (auch "06,000" mit vorn getauschter 0, das hier als unbekannter Wert NaN zählt)
          if (x.exact === false) assert.ok(!(sw.value > 0) || sw.value % 1000 === 0, `${what}: Klasse für ${sw.value}`);
          else if (x.value !== sw.value) lower.push(`${what}: ${x.value}/${x.tier}`);
        }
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
  const r = readTag(s.img, s.box, bundledFont, known);
  assert.equal(r?.value, 72000);
  assert.equal(r.tie, true);
  // ohne Lage-Entscheid zwei passende Werte (agreeing), also keiner
  assert.ok(r.agreeing.includes(72000) && r.agreeing.includes(122000), JSON.stringify(r.agreeing));
  const other = r.check(122000);
  assert.ok(other && other.slotMargin > 0, JSON.stringify(other));
  assert.ok(other.ratio - r.best.ratio >= RATIO_TIE, `${other.ratio} / ${r.best.ratio}`);
  // RATIO_TIE = halber kleinster Abstand, den eine Ziffer mehr vor dem Komma ergibt (zwei Ziffern gegen zwei plus 1)
  assert.ok(Math.abs(RATIO_TIE - Math.log((2 + bundledFont.adv1) / 2) / 2) < 0.01, String(RATIO_TIE));
  // An allen markierten Schildern macht der Lage-Entscheid nie aus einer richtigen Lesung oder aus nichts einen anderen
  // Wert als den markierten
  for (const t of await loadTags()) {
    const rt = readTag(t.img, t.box, bundledFont, known);
    const a = withoutTie(rt);
    const b = rt?.value ?? null;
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
  const trace = [];
  const reads = await readSignatures(img, paddle.reader, { name: 'fest', detect: async () => [box] }, isKnown, undefined, undefined, trace, { known });
  // Höchstens 'weak' (die Probe kippt): nie aus einem Bild bestätigt, und ohne einen Blick 'firm' auch nie über
  // mehrere (7200 hat dazu den Zwilling 17200: es bräuchte einen Blick 'strong')
  assert.deepEqual(reads.filter((r) => r.tier !== 'weak').map((r) => `${r.value}/${r.tier}`), [], JSON.stringify(trace[0]));
});

test('Radar-Schild: heller Strich vor der Zahl wird keine führende 1 (42,000 nie 142,000, 2,000 nie 12,000)', async () => {
  // Nachprüfung 2026-11-29 (Messstand adv-r6/tiescan "barL", nicht im Repo): ein Strich in Ziffernhöhe 1–3 px links vor
  // der ersten Ziffer. 42,000 (Satz 4, 13-04-16, Strich 3 px weiß): Die Erkennung liest "142,000", gegen 42000
  // unsicher. Die Schild-Schrift sieht 142000 (ratio 0,04) und 92000 (Strich + 4 als breite 9, ratio 0,28); 42000 passt
  // nicht mehr auf die Zeile. Der Lage-Entscheid wählte 142000, die Rettung "nur eine 1 knapp" ließ es durch, ab dem
  // zweiten Bild bestätigt. 2,000 (Flug 2, 09-10-05, Strich 2 px grau, Deckung 0,6): ebenso 12000 (gegen 32000). Jetzt:
  // kein Lage-Entscheid für einen Wert, der ein anderer bekannter Wert mit einer 1 mehr ist, und keine Rettung über
  // einen Wert aus dem Lage-Entscheid.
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
    const trace = [];
    const reads = await readSignatures(img, paddle.reader, { name: 'fest', detect: async () => [box] }, isKnown, undefined, undefined, trace, { known });
    // keine Zahl; die Klasse (",000" sehen beide) ist richtig, 142,000 und 42,000 sind beide Bodenvorkommen
    assert.deepEqual(reads.filter((r) => r.exact !== false), [], `${file}: ${JSON.stringify(trace[0])}`);
    assert.ok(reads.every((r) => r.value % 1000 === 0), file);
  }
});

test('Radar: Entfernung zum Stein ("320m") neben einem Pin ist kein Kandidat (tagShaped)', async () => {
  for (const [free, located, want] of [['7,080', false, true], ['17.080', false, true], ['42,000', false, true], ['320', false, false], ['3201', false, false], ['7.1', false, false], ['2.4', false, false], ['1,32', false, false], [',017', false, false], ['320', true, true]]) {
    assert.equal(tagShaped(free, located), want, `${free} ${located}`);
  }
  // BlackHaloOCR sieht hinter der Zahl ein anderes Zeichen (Einheit "m" -> foreign > 0): kein Schild
  assert.equal(tagShaped('7,110', false, 1), false);
  assert.equal(tagShaped('7,110', true, 1), true);
  const isKnown = (v) => matchSignature(v, data).exact;
  const known = knownSignatures(data);
  const { data: px, info } = await sharp(fixture('hud/signature/attacks/mining-distance-320m.webp')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { width: info.width, height: info.height, data: px };
  const trace = [], hints = [], pins = [];
  const reads = await readSignatures(img, paddle.reader, { name: 'fest', detect: async () => [[80, 32, 32, 15]] }, isKnown, undefined, undefined, trace, { known, tagFont: bundledFont, hints, pins });
  // Pin gefunden, "320" gelesen: früher locker 3,200 (unsicherer Kontakt im Overlay), jetzt nichts
  assert.equal(pins.length, 1);
  assert.deepEqual(reads, []);
  assert.deepEqual(hints, [], JSON.stringify(trace[0]));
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
      const rt = readTag(img, t.box, bundledFont, known);
      const a = withoutTie(rt);
      const b = rt?.value ?? null;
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
    // Die Lücke, die sie schließt: in der Hauptlage lesen beide 25530 (die Probe macht daraus 'weak')
    assert.equal(trace[0].best, 25530, JSON.stringify(trace[0]));
    assert.equal(trace[0].tag, 25530, JSON.stringify(trace[0]));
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
  // (in der Hauptlage 'tag'; mit der Teilpixel-Probe ist die Erkennung einen halben Pixel daneben zu knapp -> unstable)
  const t172 = [];
  const p172 = await readSignatures(s172.img, paddle.reader, { name: 'fest', detect: async () => [s172.box] }, isKnown, undefined, undefined, t172, { known, tagFont: model172 });
  assert.deepEqual(p172.map((r) => `${r.value}/${r.source}${r.sure ? '!' : ''}`), ['17200/tag']);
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
  // nie aus einem Bild bestätigt. So knapp lagen alle gemeinsamen Fehllesungen der Angriffe (z. B. 4,370 -> 4300).
  assert.deepEqual(await run(says('11,565'), model), { reads: ['11565/both/firm'], dropped: 'tag-weak' });
  // TAG_FIT_MIN gilt schon in der Hauptlage (nicht erst in den Teilpixel-Lagen): dort ist die Schild-Schrift zu knapp
  const t30 = [];
  await readSignatures(s.img, says('11,565'), box, isKnown, undefined, undefined, t30, { known, tagFont: model });
  assert.ok(t30[0].tagFit < TAG_FIT_MIN, JSON.stringify(t30[0]));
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
  // 3,400 (orange): 'strong' und sure, die Schild-Schrift erfüllt TAG_FIT_MIN in der Hauptlage. Ist sie dort zu knapp,
  // bleibt es 'firm' (tag-weak), nie 'strong' und nie sure: siehe 08-57-30 im Test "Schild-Schrift als zweite Meinung".
  const img = await signatureBand('band-3400-orange.png');
  const trace = [];
  const base = await readSignatures(img, paddle.reader, paddle.detector, isKnown, undefined, undefined, trace, { known });
  assert.deepEqual(base.map((r) => `${r.value}/${r.tier}/${r.sure}`), ['3400/strong/true']);
  assert.ok(trace.some((b) => b.tier === 'strong' && b.tagFit >= TAG_FIT_MIN), JSON.stringify(trace.filter((b) => b.tier)));
  // Lage-Entscheid (72,000 oder 122,000 nach der Breite, Satz 4, 13-05-07): auch wenn beide Leser 72000 lesen, keine
  // Lesung, auch nicht 'weak' (der Lage-Entscheid hat schon "verblasste 1 -> 7200" und "Strich -> 142000" gewählt).
  const s = (await loadTags()).find((x) => x.file.includes('13-05-07-72000'));
  const det = { name: 'fest', detect: async () => [s.box] };
  // keine Zahl, nur die Klasse (beide sehen ",000"; ob 72,000 oder 122,000, ist für die Klasse egal)
  const t72 = [];
  const plain = await readSignatures(s.img, paddle.reader, det, isKnown, undefined, undefined, t72, { known });
  assert.deepEqual(plain.map((r) => `${r.exact === false ? 'K' : r.value}/${r.kilo ?? r.tier}`), ['K/weak']);
  // beide lesen 72000, der Wert der Schild-Schrift kommt aber aus dem Lage-Entscheid: zählt nicht als Stufe 'weak'
  assert.equal(t72[0].best, 72000, JSON.stringify(t72[0]));
  assert.equal(t72[0].tag, 72000, JSON.stringify(t72[0]));
  assert.equal(t72[0].tagTie, true, JSON.stringify(t72[0]));
  assert.equal(t72[0].dropped, 'not-sure', JSON.stringify(t72[0]));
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
  // Hier geht es um die Gruppen am Pin, nicht um die Stufe (die 17,200 ist mit der Teilpixel-Probe knapp: unstable,
  // 'weak'; ein Modell aus allen sechs Sitzungen las die eingesetzte 17,200 nur knapp, tagFit 0,0002)
  const reads = await readSignatures(img, paddle.reader, paddle.detector, isKnown, undefined, undefined, trace, { known });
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
  const p = fakeLogProbs('11,565');
  assert.ok(ctcLogLik(p, [...'11,565'].map((c) => LEXICON_CHARS.indexOf(c) + 1)) > ctcLogLik(p, [...'1,565'].map((c) => LEXICON_CHARS.indexOf(c) + 1)));
  const lexicon = buildLexicon(knownSignatures(data));
  const ok = readLexicon(fakeLogProbs('11,565'), lexicon);
  assert.equal(ok.value, 11565);
  assert.ok(lexiconPasses(ok, DEFAULT_LEXICON), JSON.stringify(ok));
  // Das Bild zeigt "16,620" (kein bekannter Wert, z. B. zwei Kontakte): Bestes Lexikon-Wort wäre 10,620 -> abgelehnt
  const other = readLexicon(fakeLogProbs('16,620'), lexicon);
  assert.equal(other.rival, '16620');
  assert.ok(!lexiconPasses(other, DEFAULT_LEXICON), JSON.stringify(other));
  // Gelesen "1,520" (eine 1 fehlt, 1520 kann nicht auf einem Schild stehen): 11,520 nur, wenn das Modell die 1 sieht
  assert.ok(!lexiconPasses(readLexicon(fakeLogProbs('1,520'), lexicon), DEFAULT_LEXICON));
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
const tr = (value, tier, bgId, extra = {}) => ({ value, text: String(value), confidence: 1, margin: 3, gap: 0, open: 3, sure: tier === 'strong' && extra.sure !== false, source: 'both', tier, look: bgId === null ? undefined : fakeLook(bgId), x: 900, y: 400, ...extra });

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

// Kurzformen für die Tracker-Tests: angezeigte Kontakte als "u:3540/3570" (unsicher, Alternativen; K = Klasse) oder
// "c:3400" (bestätigt genau) / "c:K" / "c:K12000" (Klasse, ggf. mit bestätigter Zahl).
const show = (t, now) =>
  t.contacts(now).map((c) => (c.state === 'confirmed' ? (c.kind === 'class' ? `c:K${c.value ?? ''}` : `c:${c.value}`) : `u:${c.alternatives.map((a) => a.value ?? 'K').join('/')}${c.more ? '+' : ''}`));
const hint = (value, extra = {}) => ({ value, from: 'tag', x: 900, y: 400, ...extra });

test('Radar-Signatur: Tracker - immer etwas zeigen: unsicher mit Alternativen, sofort nur sure ohne Zwilling', () => {
  const known = new Set([3400, 3540, 3570, 7200, 17200, 11565, 10620, 12900, 12000, 14000, 4000]);
  const isKnown = (v) => known.has(v);
  // Sofort-Weg wie bisher: 'strong' und sure, ohne Zwilling, ohne Gegenkandidat -> bestätigt, ohne Zeichen
  const t = new SignatureTracker(isKnown);
  t.add([tr(3400, 'strong', 1)], 0);
  assert.deepEqual(show(t, 0), ['c:3400']);
  assert.equal(t.votes()[0].why, 'sure');
  assert.equal(t.contacts(0)[0].state, 'confirmed');
  // Lockere Kandidaten (SignatureHint.loose: nur zum Anzeigen) stehen in der Liste, halten aber nichts auf
  const lo = new SignatureTracker(isKnown);
  lo.add([tr(3540, 'strong', 1)], 0, false, [hint(3570, { loose: true })]);
  assert.deepEqual(show(lo, 0), ['c:3540']);
  const lo2 = new SignatureTracker(isKnown);
  lo2.add([], 0, false, [hint(3570, { loose: true })]);
  assert.deepEqual(show(lo2, 0), ['u:3570'], 'auch ein lockerer Kandidat allein zeigt etwas');
  // Eine einzelne 'weak'-Lesung: früher nichts, jetzt sofort ein unsicherer Kontakt mit dem Wert
  const w = new SignatureTracker(isKnown);
  w.add([tr(11565, 'weak', 1)], 0);
  assert.deepEqual(show(w, 0), ['u:11565']);
  assert.equal(w.contacts(0)[0].why, 'few-looks');
  // Nur ein Kandidat eines Lesers allein (keine Lesung): auch schon angezeigt
  const h = new SignatureTracker(isKnown);
  h.add([], 0, false, [hint(10620)]);
  assert.deepEqual(show(h, 0), ['u:10620']);
  assert.equal(h.contacts(0)[0].alternatives[0].seen, 'hint');
  // Kandidatenmenge: Lesung + verwechselbarer Kandidat, nach Beleg geordnet (Lesung 'firm' 3 + Kandidat 1 vor Kandidat 1)
  const c = new SignatureTracker(isKnown);
  c.add([tr(3540, 'firm', 1)], 0, false, [hint(3540), hint(3570, { from: 'lexicon' })]);
  assert.deepEqual(show(c, 0), ['u:3540/3570']);
  assert.deepEqual(c.contacts(0)[0].alternatives.map((a) => a.seen), ['read', 'hint']);
  // Zwilling: 7200 hat den bekannten 17200 (eine 1 mehr). Auch sure nie bestätigt; 17200 steht als Alternative da,
  // obwohl ihn kein Leser gesehen hat (verblasste 1 in jedem Bild)
  assert.deepEqual(new SignatureTracker(isKnown).twinsOf(7200), [17200]);
  const z = new SignatureTracker(isKnown);
  for (let i = 0; i < 8; i++) z.add([tr(7200, 'strong', i + 1)], i * 700);
  assert.deepEqual(show(z, 5000), ['u:7200/17200']);
  assert.equal(z.contacts(5000)[0].alternatives[1].seen, 'twin');
  assert.equal(z.contacts(5000)[0].why, 'twin:17200');
  // Über die Klassengrenze (Strich: 9 -> 0): 12,900 wird nie bestätigt, die Klasse ist die Alternative
  const x = new SignatureTracker(isKnown);
  for (let i = 0; i < 5; i++) x.add([tr(12900, 'strong', i + 1)], i * 700);
  assert.deepEqual(show(x, 3000), ['u:12900/K']);
  assert.equal(x.contacts(3000)[0].why, 'twin:12000');
  // Mehrere Blicke ohne Gegenkandidat: bestätigt (Mehrbild-Prinzip wie bisher, je Kontakt gezählt)
  const m = new SignatureTracker(isKnown);
  m.add([tr(11565, 'firm', 1)], 0);
  m.add([tr(11565, 'weak', 2)], 700);
  assert.deepEqual(show(m, 700), ['u:11565']);
  m.add([tr(11565, 'weak', 3)], 1400);
  assert.deepEqual(show(m, 1400), ['c:11565']);
  assert.equal(m.votes()[0].why, 'looks');
  // Nur 'weak': nie bestätigt, aber immer angezeigt
  const wk = new SignatureTracker(isKnown);
  for (let i = 0; i < 6; i++) wk.add([tr(11565, 'weak', i + 1)], i * 700);
  assert.deepEqual(show(wk, 4000), ['u:11565']);
  assert.equal(wk.contacts(4000)[0].why, 'no-firm');
});

test('Radar-Signatur: Tracker - Klasse Bodenvorkommen/Bergung: Werte auf ,000 als ein Eintrag, Zahl nur genau bestätigt', () => {
  const known = new Set([4000, 14000, 12000, 2000, 2400, 12900, 48000, 46000, 3540]);
  const isKnown = (v) => known.has(v);
  // 4000 gelesen, 14000 und 48000 von einem Leser allein: EIN Eintrag (Klasse), die Werte nur zur Fehlersuche
  const k = new SignatureTracker(isKnown);
  k.add([tr(4000, 'weak', 1)], 0, false, [hint(14000), hint(48000, { from: 'lexicon' })]);
  const c0 = k.contacts(0)[0];
  assert.deepEqual(c0.alternatives.map((a) => `${a.value ?? 'K'}:${a.seen}`), ['K:read']);
  assert.deepEqual(c0.alternatives[0].values, [4000, 14000, 48000]);
  // ,000 gegen ,000 hält die Klasse nicht auf: drei Blicke auf Werte auf ,000 (verschiedene) -> Klasse bestätigt, ohne Zahl
  k.add([tr(14000, 'firm', 2)], 700);
  k.add([tr(4000, 'weak', 3)], 1400);
  assert.deepEqual(show(k, 1400), ['c:K']);
  assert.equal(k.votes()[0].why, 'class:looks');
  assert.equal(k.contacts(1400)[0].value, null, 'die Zahl ist nicht bestätigt (4000 gegen 14000)');
  // Ein Wert auf ,000 mit Erz-Zwilling (12,000 / 12,900), auch nur von einem Leser gemeldet: Die Klasse bleibt offen,
  // der Zwilling steht als Alternative da (das Bild könnte 12,900 mit verblasster 9 sein)
  const kz = new SignatureTracker(isKnown);
  for (let i = 0; i < 4; i++) kz.add([tr(14000, 'firm', i + 1)], i * 700, false, i ? [] : [hint(12000)]);
  assert.deepEqual(show(kz, 2100), ['u:K/12900']);
  assert.equal(kz.contacts(2100)[0].why, 'class:twin:12900');
  // Zahl einer Klasse: nur wenn sie selbst bestätigt ist (48000 ohne Gegenkandidaten, sure) ...
  const e = new SignatureTracker((v) => [48000].includes(v));
  e.add([tr(48000, 'strong', 1)], 0);
  assert.deepEqual(show(e, 0), ['c:K48000']);
  // ... und sie fällt weg (die Klasse bleibt), sobald dort ein anderer Wert auf ,000 auftaucht
  e.add([], 700, false, [hint(42000)]);
  assert.deepEqual(show(e, 700), ['c:K']);
  // 8/6 (systematisch, verwischte Ecke): 46000 und 48000 beide gesehen -> Klasse ja, Zahl nie
  const p = new SignatureTracker(isKnown);
  for (let i = 0; i < 4; i++) p.add([tr(i % 2 ? 48000 : 46000, 'firm', i + 1)], i * 700);
  assert.deepEqual(show(p, 2100), ['c:K']);
  // Erz und ,000 gemischt: beide Einträge (z. B. "12,900 oder Bodenvorkommen/Bergung"), nie bestätigt
  const mix = new SignatureTracker(isKnown);
  for (let i = 0; i < 6; i++) mix.add([tr(i % 3 ? 12000 : 12900, 'strong', i + 1)], i * 700);
  assert.deepEqual(show(mix, 3500), ['u:K/12900']);
  assert.match(mix.contacts(3500)[0].why, /^class:(cross|twin):12900$/);
  // Ein ferner Wert auf ,000 am selben Schild (nicht verwechselbar) nimmt einem Erz nichts weg
  const far = new SignatureTracker(isKnown);
  far.add([tr(3540, 'strong', 1)], 0, false, [hint(46000, { from: 'lexicon' })]);
  assert.deepEqual(show(far, 0), ['c:3540']);
});

test('Radar-Signatur: Tracker - Ende eines Kontakts: ganz andere Signatur, weg und neu, mehrere Schilder, Notablauf', () => {
  const isKnown = (v) => [10620, 3540, 21425, 11565, 15360, 19275].includes(v);
  const at = (x, y) => ({ x, y });
  // (a) gleiche Stelle, ganz andere Signatur (mit keinem Kandidaten verwandt) ohne 10620: ersetzt (replaceFrames 1);
  // nur lockere Kandidaten (SignatureHint.loose) ersetzen nie allein
  assert.equal(DEFAULT_TRACKER.replaceFrames, 1);
  const a = new SignatureTracker(isKnown);
  a.add([tr(10620, 'weak', 1)], 0);
  a.add([], 300, false, [hint(21425, { loose: true })]);
  assert.deepEqual(show(a, 300), ['u:10620'], 'locker allein ersetzt nicht');
  a.add([], 600, false, [hint(21425)]);
  assert.deepEqual(show(a, 600), ['u:21425']);
  assert.ok(a.votes()[0].ended?.some((e) => e.endsWith(':replaced')));
  // Eine Lesung beider Leser ersetzt sofort
  const b = new SignatureTracker(isKnown);
  b.add([tr(10620, 'weak', 1)], 0);
  b.add([tr(21425, 'weak', 2)], 300);
  assert.deepEqual(show(b, 300), ['u:21425']);
  // Eine einzelne Fehllesung (beide Leser, ganz anderer Wert) ersetzt einen bestätigten Kontakt; kommt der Wert an
  // derselben Stelle wieder, lebt der alte Kontakt samt Bestätigung wieder auf (statt von vorn zu zählen)
  const rv = new SignatureTracker(isKnown);
  rv.add([tr(11565, 'strong', 1)], 0);
  assert.deepEqual(show(rv, 0), ['c:11565']);
  rv.add([tr(10620, 'weak', 2)], 300);
  assert.deepEqual(show(rv, 300), ['u:10620']);
  rv.add([tr(11565, 'weak', 3)], 600);
  assert.deepEqual(show(rv, 600), ['c:11565']);
  // Hin und her an derselben Stelle (beide Leser lesen abwechselnd 7,080 und 72,000): Die Wiederbelebung sammelt keine
  // Blicke für die Klasse, solange das Erz dort im Fenster gelesen wird (contested)
  const hh = new SignatureTracker((v) => [7080, 17080, 72000].includes(v));
  for (let k = 0; k < 12; k++) hh.add([tr(k % 2 ? 72000 : 7080, 'firm', k + 1)], k * 700);
  assert.ok(hh.contacts(7700).every((c) => c.state === 'uncertain'), JSON.stringify(show(hh, 7700)));
  // Ein lockerer Kandidat auf ,000 verbindet nicht mit einem Kontakt der Klasse (vage "8,000" an einem fremden Schild)
  const lk = new SignatureTracker((v) => [8000, 48000, 21425].includes(v));
  lk.add([tr(48000, 'strong', 1, { x: 900, y: 400 })], 0);
  assert.deepEqual(show(lk, 0), ['c:K48000']);
  lk.add([], 300, false, [hint(8000, { x: 960, y: 410, loose: true })]);
  assert.equal(lk.contacts(300).length, 2, 'eigener unsicherer Kontakt, nicht der bestätigte');
  // Verwandter Wert an derselben Stelle (eine Ziffer anders) ist kein Ersatz, sondern eine Alternative
  const r = new SignatureTracker((v) => [3540, 3570].includes(v));
  r.add([tr(3540, 'weak', 1)], 0);
  r.add([tr(3570, 'weak', 2)], 300);
  assert.equal(r.contacts(300).length, 1);
  // Mehrere Schilder: A links, B rechts. B verschwindet (kein Pin, keine Lesung), A bleibt (Pin), ein neues C erscheint
  // oben: B endet, A nicht
  const m = new SignatureTracker(isKnown);
  m.add([tr(11565, 'weak', 1, { x: 700, y: 400 }), tr(15360, 'weak', 2, { x: 1100, y: 400 })], 0);
  m.add([], 400, false, [], [at(700, 400)]);
  m.add([], 800, false, [], [at(700, 400)]);
  assert.equal(m.contacts(800).length, 2, 'ohne neue Signatur bleibt alles stehen');
  m.add([tr(19275, 'weak', 3, { x: 900, y: 300 })], 1500, false, [], [at(700, 400), at(900, 300)]);
  const left = m.contacts(1500).map((c) => c.alternatives[0].value).sort((p, q) => p - q);
  assert.deepEqual(left, [11565, 19275], 'B (15360) beendet, A (Pin noch da) bleibt');
  // Dasselbe Schild nach dem Drehen woanders wieder (verwandter Wert in Reichweite): derselbe Kontakt, kein neuer
  const turn = new SignatureTracker(isKnown);
  turn.add([tr(3540, 'weak', 1, { x: 700, y: 400 })], 0);
  turn.add([tr(3540, 'weak', 2, { x: 950, y: 380 })], 2000);
  assert.equal(turn.contacts(2000).length, 1);
  // (c) Notablauf: holdMs nach der letzten Beobachtung
  assert.equal(DEFAULT_TRACKER.holdMs, 45_000);
  const ex = new SignatureTracker(isKnown);
  ex.add([tr(10620, 'weak', 1)], 0);
  assert.equal(ex.contacts(45_000).length, 1);
  assert.equal(ex.contacts(45_001).length, 0);
  // Kandidaten verschwinden nicht, solange der Kontakt lebt (auch wenn ihr Beleg aus dem Fenster fällt)
  const keep = new SignatureTracker((v) => [3540, 3570].includes(v));
  keep.add([tr(3540, 'weak', 1)], 0, false, [hint(3570)]);
  for (let i = 1; i < 40; i++) keep.add([tr(3540, 'weak', i + 1)], i * 1000);
  assert.deepEqual(show(keep, 39_000), ['u:3540/3570']);
});

test('Radar-Signatur: Tracker - Bestätigung trotz alter schwacher Gegenstimme, systematische Fehler bleiben unsicher', () => {
  const known = new Set([3540, 3570, 8540, 17080, 7080, 14160, 4180]);
  const isKnown = (v) => known.has(v);
  // (ohne 8540: sonst ist 8,540 ein ungesehener Strich-Zwilling von 3,540, und 3,540 wird nie genau bestätigt)
  const noStroke = (v) => known.has(v) && v !== 8540;
  // Einmal ein Kandidat 3570 (ein Leser allein), danach viele verschiedene Blicke auf 3540: Übergewicht -> bestätigt
  const d = new SignatureTracker(noStroke);
  d.add([tr(3540, 'weak', 1)], 0, false, [hint(3570)]);
  for (let i = 1; i <= 2; i++) d.add([tr(3540, 'firm', i + 1)], i * 700);
  assert.deepEqual(show(d, 1400), ['u:3540/3570'], 'drei Blicke reichen gegen einen Gegenkandidaten nicht');
  assert.equal(d.contacts(1400)[0].why, 'rival:3570');
  d.add([tr(3540, 'firm', 4)], 2100);
  assert.deepEqual(show(d, 2100), ['c:3540'], 'vier Blicke, 3570 nur einmal und nur von einem Leser');
  assert.equal(DEFAULT_TRACKER.domLooks, 4);
  // Liest dagegen einmal auch der zweite Leser 3570 ('firm'), hält das bis zum Ende des Fensters auf
  const f = new SignatureTracker(noStroke);
  f.add([tr(3570, 'firm', 1)], 0);
  for (let i = 1; i < 8; i++) f.add([tr(3540, 'firm', i + 1)], i * 700);
  assert.deepEqual(show(f, 4900), ['u:3540/3570']);
  // Systematisches Paar (3/8: ein Strich) gesehen: keine Mehrheit, bleibt unsicher. Zwischen zwei Erz-Werten ist jedes
  // Strichpaar auch ungesehen ein Zwilling (oreStrokeTwins): 3,540 wird nie genau bestätigt, 8,540 steht immer dabei
  const s = new SignatureTracker(isKnown);
  s.add([], 0, false, [hint(8540)]);
  for (let i = 1; i < 10; i++) s.add([tr(3540, 'firm', i + 1)], i * 700);
  assert.deepEqual(show(s, 6300), ['u:3540/8540']);
  assert.equal(s.contacts(6300)[0].why, 'twin:8540');
  assert.deepEqual(new SignatureTracker(isKnown).twinsOf(3540), [8540]);
  assert.deepEqual(new SignatureTracker(isKnown, { oreStrokeTwins: false }).twinsOf(3540), []);
  // Gleichbleibender Glyphen-Fehler (17,080 hinter einem hellen Asteroiden: die 1 fehlt in jedem Blick, 'strong'):
  // früher nach drei Blicken falsch bestätigt, jetzt bleibt es unsicher mit beiden Werten
  const g = new SignatureTracker(isKnown);
  for (let i = 0; i < 20; i++) g.add([tr(7080, 'strong', i + 1)], i * 700);
  assert.deepEqual(show(g, 14_000), ['u:7080/17080']);
  // Doppelfehler (1 und 6 -> 8) gesehen: hält auf
  const dd = new SignatureTracker(isKnown);
  dd.add([tr(14160, 'weak', 1)], 0);
  for (let k = 0; k < 5; k++) dd.add([tr(4180, 'firm', 10 + k)], 300 + 650 * k);
  assert.equal(dd.contacts(3000)[0].state, 'uncertain');
  // Bestätigt, dann lesen beide Leser einen widersprechenden Wert: wieder unsicher (nichts Falsches ohne Zeichen)
  const back = new SignatureTracker(noStroke);
  back.add([tr(3540, 'strong', 1)], 0);
  assert.deepEqual(show(back, 0), ['c:3540']);
  back.add([tr(3570, 'weak', 2)], 700);
  assert.deepEqual(show(back, 700), ['u:3540/3570']);
});

test('Radar-Signatur: Tracker - ein bestätigter Kontakt wandert nie zu einem anderen Schild (Nachprüfung 2026-11-29)', () => {
  const isKnown = (v) => [3170, 3370, 7740, 6340, 6370].includes(v);
  const P = (x, y) => ({ x, y });
  const at = (x, y) => ({ x, y });
  const conf = (t, now) => t.contacts(now).filter((c) => c.state === 'confirmed');
  // A1: 3,170 bestätigt, Schiff dreht (3 s nichts), dann ein anderes Schild 3,370 400 px weiter, nur von einem Leser
  // gemeldet. Früher wanderte der Kontakt samt Bestätigung dorthin und blieb, solange 3,370 gemeldet wurde.
  for (const loose of [false, true]) {
    const a = new SignatureTracker(isKnown);
    for (let k = 0; k < 4; k++) a.add([tr(3170, 'strong', k + 1, at(300, 100))], k * 285, false, [], [P(300, 100)]);
    assert.deepEqual(show(a, 855), ['c:3170']);
    let t = 1140;
    for (let k = 0; k < 10; k++, t += 285) a.add([], t, false, [], []);
    for (let k = 0; k < 40; k++, t += 285) a.add([], t, false, [hint(3370, { x: 700, y: 250, ...(loose ? { loose: true } : {}) })], [P(700, 250)]);
    const cs = a.contacts(t);
    assert.ok(!cs.some((c) => c.state === 'confirmed' && Math.hypot(c.x - 700, c.y - 250) < 100), JSON.stringify(show(a, t)));
    const atB = cs.find((c) => Math.hypot(c.x - 700, c.y - 250) < 10);
    assert.equal(atB.state, 'uncertain');
    assert.ok(atB.alternatives.some((x) => x.value === 3370));
    // der alte steht höchstens holdMs nach seiner letzten Beobachtung (veraltet, an seiner alten Stelle)
    assert.equal(a.contacts(855 + 45_001).filter((c) => c.alternatives.some((x) => x.value === 3170)).length, 0);
  }
  // A2: zwei Schilder 60 px nebeneinander (beide Pins), A 3,170 gelesen, B 3,370 nur gemeldet: zwei Kontakte, der
  // bestätigte bleibt an A
  const two = new SignatureTracker(isKnown);
  for (let k = 0; k < 30; k++) {
    const a = k % 5 < 2;
    two.add(a ? [tr(3170, k < 3 ? 'strong' : 'firm', k + 1, at(300, 100))] : [], k * 285, false, a ? [] : [hint(3370, { x: 360, y: 100 })], [P(300, 100), P(360, 100)]);
    for (const c of conf(two, k * 285)) assert.ok(c.value === 3170 && Math.abs(c.x - 300) < 5, `Schritt ${k}: ${JSON.stringify(c)}`);
  }
  assert.equal(two.contacts(29 * 285).length, 2);
  // B7: Wiederbelebung bringt die Bestätigung nur mit dem bestätigten Wert zurück: 3,170 bestätigt, an derselben Stelle
  // ein ganz anderes Schild 7,740 (ersetzt), dann 3,370 nur gemeldet (verwandt mit 3,170: belebt wieder, aber unsicher)
  const rv = new SignatureTracker(isKnown);
  for (let k = 0; k < 4; k++) rv.add([tr(3170, 'strong', k + 1, at(300, 100))], k * 285, false, [], [P(300, 100)]);
  for (let k = 4; k < 12; k++) rv.add([tr(7740, 'firm', k + 1, at(300, 100))], k * 285, false, [], [P(300, 100)]);
  rv.add([], 12 * 285, false, [hint(3370, { x: 300, y: 100 })], [P(300, 100)]);
  assert.ok(!conf(rv, 12 * 285).some((c) => c.value === 3170), JSON.stringify(show(rv, 12 * 285)));
  assert.ok(rv.contacts(12 * 285).some((c) => c.why === 'revived'), JSON.stringify(rv.contacts(12 * 285).map((c) => c.why)));
  // ... kommt dagegen 3,170 selbst wieder, lebt die Bestätigung mit auf
  const rv2 = new SignatureTracker(isKnown);
  for (let k = 0; k < 4; k++) rv2.add([tr(3170, 'strong', k + 1, at(300, 100))], k * 285, false, [], [P(300, 100)]);
  rv2.add([tr(7740, 'firm', 9, at(300, 100))], 1140, false, [], [P(300, 100)]);
  rv2.add([tr(3170, 'weak', 10, at(300, 100))], 1425, false, [], [P(300, 100)]);
  assert.deepEqual(show(rv2, 1425), ['c:3170']);
  // off: bestätigt, dann an derselben Stelle nur noch 3,370 (ein Leser allein): nach offFrames Bildern und offMs wieder
  // unsicher, beide Werte stehen da
  assert.equal(DEFAULT_TRACKER.offFrames, 2);
  assert.equal(DEFAULT_TRACKER.offMs, 1000);
  const off = new SignatureTracker(isKnown);
  off.add([tr(6340, 'strong', 1)], 0);
  assert.deepEqual(show(off, 0), ['c:6340']);
  off.add([], 300, false, [hint(6370)]);
  off.add([], 600, false, [hint(6370)]);
  assert.deepEqual(show(off, 600), ['c:6340'], 'noch keine 1 s');
  off.add([], 1100, false, [hint(6370)]);
  assert.deepEqual(show(off, 1100), ['u:6340/6370']);
  assert.equal(off.contacts(1100)[0].why, 'off:6340');
  // ... und der alte Beleg bestätigt nicht sofort wieder (bestätigt wird nur, was in diesem Bild beobachtet wurde)
  off.add([], 1400, false, [hint(6370)]);
  assert.equal(off.contacts(1400)[0].state, 'uncertain');
  // B6: zwei Schilder übereinander (28 px, nicht verwandt), beide Pins immer da, abwechselnd gelesen: beide bleiben
  const st = new SignatureTracker(isKnown);
  for (let k = 0; k < 20; k++) st.add([k % 2 ? tr(7740, 'strong', k + 1, at(300, 128)) : tr(3170, 'strong', k + 1, at(300, 100))], k * 285, false, [], [P(300, 100), P(300, 128)]);
  assert.deepEqual(show(st, 19 * 285).sort(), ['c:3170', 'c:7740']);
  // A6: Die Uhr springt 10 min zurück, das Schild ist weg: Der Kontakt läuft trotzdem nach holdMs (Zeit des Trackers) ab
  const clock = new SignatureTracker(isKnown);
  clock.add([tr(3170, 'strong', 1, at(300, 100))], 1_000_000, false, [], [P(300, 100)]);
  let n = 0;
  for (let k = 0; k < 20; k++) {
    clock.add([], 400_000 + k * 3000, false, [], []);
    if (clock.contacts(400_000 + k * 3000).length) n++;
  }
  assert.ok(n <= 16, `noch ${n} Bilder (3 s) angezeigt`);
  assert.equal(clock.contacts(400_000 + 19 * 3000).length, 0);
});

test('Radar-Signatur: Tracker - Liste: Gesehenes vor ungesehenen Zwillingen, Strich-Zwillinge, Deckel 3, Klasse sicher', () => {
  // A3b: 3,000 'strong' in jedem Bild, die wahre 3,600 jedes zweite Bild von einem Leser gemeldet. Die ungesehenen
  // Zwillinge von 3,000 (3,200, 3,400, 3,600 ...) haben den halben Beleg der vielen Blicke auf 3,000; trotzdem steht
  // 3,600 vorn, sobald sie gemeldet wurde (observedFirst)
  const isKnown = (v) => [3000, 3200, 3400, 3600, 3800, 13000, 7080, 17080, 72000, 17200, 117000, 2000, 2400, 48000, 3540, 7200].includes(v);
  const a = new SignatureTracker(isKnown);
  for (let k = 0; k < 40; k++) {
    a.add([tr(3000, 'strong', k + 1)], k * 285, false, k % 2 ? [hint(3600)] : []);
    if (k >= 1) assert.ok(a.contacts(k * 285)[0].alternatives.some((x) => x.value === 3600), `Schritt ${k}: ${show(a, k * 285)}`);
  }
  assert.deepEqual(show(a, 39 * 285), ['u:K/3600/3200+']);
  // Deckel maxAlternatives 3: mehr Kandidaten -> genau 3 und "…" (more)
  assert.equal(DEFAULT_TRACKER.maxAlternatives, 3);
  const c = a.contacts(39 * 285)[0];
  assert.equal(c.alternatives.length, 3);
  assert.ok(c.more > 0);
  // Auch ein lockerer Kandidat allein bringt seine ungesehenen Zwillinge mit (die Liste soll die Wahrheit enthalten:
  // fade1 auf 17,200, im ersten Bild nur locker 7,200)
  const lo = new SignatureTracker(isKnown);
  lo.add([], 0, false, [hint(7200, { loose: true })]);
  assert.ok(lo.contacts(0)[0].alternatives.some((x) => x.value === 17200), JSON.stringify(show(lo, 0)));
  // Strichfehler zwischen zwei Erzen (3/8): 3,870 immer als 3,370 gelesen -> nie bestätigt, 3,870 steht dabei
  const sk = new SignatureTracker((v) => [3370, 3870].includes(v));
  for (let k = 0; k < 20; k++) sk.add([tr(3370, 'strong', k + 1)], k * 285);
  assert.deepEqual(show(sk, 19 * 285), ['u:3370/3870']);
  assert.equal(sk.contacts(19 * 285)[0].why, 'twin:3870');
  // Klasse gegen Erz am selben Kontakt (nicht verwechselbar, kein Zwilling): drei Blicke 'firm' auf 48,000 und ein Blick
  // auf 3,540 -> unsicher, nie Bodenvorkommen/Bergung (Sicherheit der Klasse)
  const k1 = new SignatureTracker(isKnown);
  for (let k = 0; k < 4; k++) k1.add([tr(48000, 'firm', k + 1), ...(k === 1 ? [tr(3540, 'firm', 20)] : [])], k * 700);
  assert.equal(k1.contacts(2100)[0].state, 'uncertain');
  assert.equal(k1.contacts(2100)[0].why, 'class:cross:3540');
  // ... dasselbe mit 3,540 nur locker gemeldet (classLooseOre 'any')
  const k2 = new SignatureTracker(isKnown);
  for (let k = 0; k < 4; k++) k2.add([tr(48000, 'firm', k + 1)], k * 700, false, k === 1 ? [hint(3540, { loose: true })] : []);
  assert.equal(k2.contacts(2100)[0].state, 'uncertain');
  assert.equal(k2.contacts(2100)[0].why, 'class:cross:3540');
  // 7,080 nur locker neben sicher gelesenen 72,000 (kein Zwilling verbindet die beiden): die Klasse bleibt offen
  const k3 = new SignatureTracker(isKnown);
  for (let k = 0; k < 6; k++) k3.add([tr(72000, 'strong', k + 1)], k * 700, false, k === 0 ? [hint(7080, { loose: true })] : []);
  assert.equal(k3.contacts(3500)[0].state, 'uncertain', JSON.stringify(show(k3, 3500)));
  // Bestätigte Klasse, danach ein Erz-Wert am Kontakt (auch nur locker gemeldet): wieder unsicher (classDemote 'any')
  const k4 = new SignatureTracker(isKnown);
  k4.add([tr(48000, 'strong', 1)], 0);
  assert.deepEqual(show(k4, 0), ['c:K48000']);
  k4.add([tr(48000, 'firm', 2)], 700, false, [hint(3540, { loose: true })]);
  assert.equal(k4.contacts(700)[0].state, 'uncertain');
  assert.match(k4.contacts(700)[0].why, /^(demoted|class:cross):3540$/);
  // Erz gegen einen verwechselbaren Wert auf ,000, der kein Zwilling ist (17,200 / 117,000: eine 1 und 2 -> 0): hält
  // die genaue Bestätigung auf ('cross')
  const x = new SignatureTracker((v) => [17200, 117000].includes(v));
  assert.deepEqual(x.twinsOf(17200), []);
  x.add([tr(17200, 'strong', 1)], 0, false, [hint(117000)]);
  assert.equal(x.contacts(0)[0].state, 'uncertain');
  assert.equal(x.contacts(0)[0].why, 'cross:117000');
  // Abgelehnte Variante crossTwins 'stroke': 2,400 nur als 2,000 sicher gelesen darf nicht bestätigt werden; mit
  // 'confusable' ist 2,400 Erz-Zwilling von 2,000 und hält die Klasse auf
  const z = new SignatureTracker((v) => [2000, 2400].includes(v));
  for (let k = 0; k < 8; k++) z.add([tr(2000, 'strong', k + 1)], k * 700);
  assert.deepEqual(show(z, 4900), ['u:K/2400']);
  assert.equal(z.contacts(4900)[0].why, 'class:twin:2400');
});

test('Radar-Signatur: Tracker - gleicher Hintergrund oder zu kurz danach ist kein neuer Blick', () => {
  const isKnown = (v) => [10620, 2000].includes(v);
  // 3,5 Bilder/s, Schild und Hintergrund unverändert (Fehllesung wiederholt sich in jedem Bild): nie bestätigt
  const same = new SignatureTracker(isKnown);
  for (let i = 0; i < 40; i++) same.add([tr(10620, 'firm', 7)], i * 285);
  assert.equal(same.contacts(11_400)[0].state, 'uncertain');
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
  assert.deepEqual(show(fast, 1200), ['c:10620']);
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
  // Zurück zu einem schon gezählten Hintergrund: kein neuer Blick
  const back = new SignatureTracker(isKnown);
  back.add([tr(10620, 'firm', 1)], 0);
  back.add([tr(10620, 'firm', 2)], 700);
  back.add([tr(10620, 'firm', 1)], 1400);
  assert.equal(back.votes()[0].look, 'same');
  assert.equal(back.contacts(1400)[0].state, 'uncertain');
  // Bitgleiche Bilder (repeat) zählen nie, halten aber einen Kontakt
  const rep = new SignatureTracker(isKnown, { holdMs: 5000 });
  rep.add([tr(2000, 'strong', 1)], 0);
  for (let now = 250; now <= 10_000; now += 250) rep.add([tr(2000, 'strong', 1)], now, true);
  assert.deepEqual(show(rep, 10_000), ['c:K2000']);
  const rep2 = new SignatureTracker(isKnown);
  rep2.add([tr(10620, 'firm', 1)], 0);
  for (let i = 1; i < 10; i++) rep2.add([tr(10620, 'firm', i + 1)], i * 700, true);
  assert.equal(rep2.contacts(7000)[0].state, 'uncertain');
  assert.equal(rep2.votes()[0].why, 'repeat');
  // Ohne Hintergrund (Lesung von außen): nur die Zeit zählt
  const nolook = new SignatureTracker(isKnown);
  for (let i = 0; i < 3; i++) nolook.add([tr(10620, 'firm', null)], i * 700);
  assert.deepEqual(show(nolook, 1400), ['c:10620']);
  // Blicke zählen je Kontakt: je eine Lesung an drei weit entfernten Schildern sind drei unsichere Kontakte
  const p = new SignatureTracker(isKnown);
  p.add([tr(10620, 'firm', 1, { x: 100, y: 50 })], 0);
  p.add([tr(10620, 'weak', 2, { x: 500, y: 250 })], 700);
  p.add([tr(10620, 'weak', 3, { x: 1000, y: 450 })], 1400);
  assert.equal(p.contacts(1400).filter((c) => c.state === 'confirmed').length, 0);
});

test('Radar-Signatur: liveFrame gibt dem Tracker Kandidaten und Pins, Wiederholungen bleiben Wiederholungen (auch beim Neulesen)', async () => {
  const isKnown = (v) => [46000, 48000, 10620].includes(v);
  const t = new SignatureTracker(isKnown);
  let calls = 0;
  const read = (k) => async (hints, pins) => {
    calls++;
    if (k === 0) hints.push({ value: 48000, from: 'tag', x: 900, y: 400 });
    pins.push({ x: 900, y: 400 });
    return [tr(46000, 'firm', k + 1)];
  };
  let st = await liveFrame(t, null, 1, 0, read(0));
  assert.equal(st.repeat, false);
  assert.deepEqual(st.hints.map((h) => h.value), [48000]);
  assert.equal(st.pins.length, 1);
  for (let k = 1; k < 5; k++) st = await liveFrame(t, st, 1 + k, k * 700, read(k));
  // 46000 / 48000 (8/6): Klasse bestätigt, die Zahl nicht
  assert.deepEqual(show(t, 2800), ['c:K']);
  const n = calls;
  const again = await liveFrame(t, st, st.hash, 3000, read(9));
  assert.ok(again.repeat && again.reused && calls === n && again.reads === st.reads && again.pins === st.pins);
  assert.equal(t.votes()[0].why, 'repeat');
  const reread = await liveFrame(t, st, st.hash, 3300, read(9), true);
  assert.ok(reread.repeat && !reread.reused && calls === n + 1);
  assert.equal(t.votes()[0].why, 'repeat');
});

test('Radar-Signatur: Tracker - Halten und feste Anzeigen (auch bei 4 Bildern/s)', () => {
  const isKnown = (v) => [7200, 17200, 2000, 3400, 8390].includes(v);
  const rd = (value, x = 900, y = 400) => tr(value, 'strong', 1, { x, y });
  // Gleicher Wert an gleicher Stelle über viele Bilder: Cockpit-Anzeige, wird ignoriert (mitsamt Kontakt)
  const fast = new SignatureTracker(isKnown, { stuckFrames: 5, stuckMs: 3000 });
  for (let i = 0; i < 6; i++) fast.add([rd(8390, 1200, 300)], i * 250);
  assert.deepEqual(show(fast, 1250), ['c:8390']);
  for (let i = 6; i < 14; i++) fast.add([rd(8390, 1200, 300)], i * 250);
  assert.equal(fast.contacts(3250).length, 0, 'nach 3 s ohne Unterbrechung: feste Anzeige');
  assert.equal(DEFAULT_TRACKER.stuckMs, 120_000);
  // Feste Anzeige bei 4 Bildern/s, in 1 von 100 Bildern nicht gelesen: nach gut 2 Minuten ignoriert
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const fixed = new SignatureTracker(isKnown);
  let goneAt = null;
  for (let now = 0; now <= 300_000 && goneAt === null; now += 250) {
    fixed.add(rnd() < 0.01 ? [] : [rd(3400, 100, 100)], now);
    if (now > 1000 && !fixed.contacts(now).length) goneAt = now;
  }
  assert.ok(goneAt !== null && goneAt >= 120_000 && goneAt <= 130_000, `feste Anzeige ignoriert nach ${goneAt} ms`);
  // Ein echter Kontakt, den man lange still anschaut (Hintergrund wechselt), bleibt
  const watched = new SignatureTracker(isKnown);
  for (let now = 0, i = 0; now <= 60_000; now += 250, i++) watched.add([tr(3400, 'strong', i % 50, { sure: true })], now);
  assert.deepEqual(show(watched, 60_000), ['c:3400']);
  const gap = new SignatureTracker(isKnown, { stuckFrames: 5, stuckMs: 3000 });
  for (let now = 0; now <= 2000; now += 250) gap.add([rd(3400, 100, 100)], now);
  for (let now = 2250; now <= 7000; now += 250) gap.add([], now);
  for (let now = 7250; now <= 9000; now += 250) gap.add([rd(3400, 100, 100)], now);
  assert.deepEqual(show(gap, 9000), ['c:3400'], 'nach der Lücke erst 1,75 s am Stück');
});

test('API: Live-Lesen über die Desktop-App (Attrappe), an/aus, Kontakte an alle Geräte', async () => {
  const band = await sharp(fixture('hud/signature/band-3400-orange.png')).png().toBuffer();
  const regions = [];
  const capture = async (region) => {
    regions.push(region);
    return band;
  };
  // Dev-Schalter "Radar: alle Bilder speichern" an: Bild + Kästen werden zur Fehlersuche abgelegt
  const opts = { overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, mining: { signatureIntervalMs: 300 }, dev: { enabled: true, saveSignatureFrames: true } } }, dataRoot: mkdtempSync(join(tmpdir(), 'bh-live-')) };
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
    // 3,400 ist sicher gelesen, hat aber über die Klassengrenze den Zwilling 3,000 (eine Ziffer): bleibt unsicher, beide
    // Möglichkeiten als Deutung ("Lindinium oder Bodenvorkommen/Bergung"), die Klasse ohne Zahl
    const c0 = state.contacts[0];
    assert.equal(state.contacts.length, 1);
    assert.equal(c0.state, 'uncertain');
    assert.equal(c0.value, null);
    assert.deepEqual(c0.alternatives.map((a) => a.value), [3400, null]);
    assert.deepEqual(c0.alternatives.map((a) => a.kind), ['value', 'class']);
    assert.equal(c0.alternatives[0].label, 'Lindinium');
    assert.equal(c0.alternatives[0].candidates[0].label, 'Lindinium');
    assert.equal(c0.alternatives[1].label, 'Bodenvorkommen/Bergung');
    assert.equal(c0.alternatives[1].seen, 'twin');
    assert.equal(c0.kind, 'uncertain');
    assert.equal(c0.why, 'twin:3000');
    // Overlay: je Kontakt nur eine Zeile (wahrscheinlichste Deutung, unsicher schräg), keine Alternativen, keine Zahl
    const ov = await (await fetch(`${base}/overlay`)).json();
    assert.equal(ov.visible, true);
    assert.equal(ov.contacts.length, 1);
    assert.deepEqual(Object.keys(ov.contacts[0]).sort(), ['id', 'lastSeen', 'sure', 'text', 'x', 'y']);
    assert.deepEqual({ ...ov.contacts[0], lastSeen: 0 }, { id: c0.id, text: 'Lindinium', sure: false, x: c0.x, y: c0.y, lastSeen: 0 });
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
    // Trace: je Kontakt Zustand, Alternativen (K = Klasse) und warum nicht bestätigt; Pins; votes mit Kandidaten
    assert.deepEqual(tr.contacts.map((c) => `${c.state}:${c.alt.join('/')}:${c.why}`), ['uncertain:3400/k:twin:3000']);
    assert.equal(tr.pins.length, 1);
    assert.ok(tr.votes[0].cands.some((c) => c.v === 3000 && c.tw === 3400), JSON.stringify(tr.votes));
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
    overrides: { ...opts.overrides, modules: { ...opts.overrides.modules, dev: { enabled: true, saveSignatureFramesDense: true } } },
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
    assert.deepEqual(state.contacts.map((c) => c.alternatives[0].value), [3400]);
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
    assert.deepEqual(first.votes.map((v) => `${v.value}:${v.result}:${v.why}`), ['3400:uncertain:twin:3000']);
    if (dtr.length > 1) {
      // Die Attrappe liefert immer dieselben Pixel: bitgleich, nicht neu gelesen, kein neuer Blick
      const second = JSON.parse(readFileSync(join(denseDir, dtr[1]), 'utf8'));
      assert.equal(second.repeat, true);
      assert.equal(second.boxes, null);
      assert.deepEqual(second.votes.map((v) => `${v.value}:${v.result}:${v.why}`), ['3400:uncertain:repeat']);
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
  const truths = REGIONS;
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
  // gute 2; sie darf den Zweifel nur aufheben, wo die Zahl der Ziffern anders geprüft ist.
  const merge = forgingReader((chars) => {
    const i = chars.findIndex((c, k) => k > 0 && /\d/.test(c.c) && c.c === chars[k - 1].c);
    if (i < 0) return null;
    return chars.filter((_, k) => k !== i).map((c, k) => (k === i - 1 ? { ...c, p: 0.5, ...('0689'.includes(c.c) ? { amb: true } : {}) } : c));
  });
  const truths = REGIONS;
  for (const file of ['region-confirmed-10323kg.png', 'region-dark-ice-2296kg.png', 'region-confirmed-inst-85.png', 'region-dark-ice-3312kg.png']) {
    const { result } = await readScan(await pcTestScreen(file), merge, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.deepEqual(silentErrors(result, truths[file]), [], file);
  }
  assert.ok(merge.counts.changed >= 6, `zu wenig verschmolzene Zahlen: ${merge.counts.changed}`);
});

test('Ziffernerkennung widerspricht einer sicher, aber falsch gelesenen 0/8 (glyph)', async () => {
  // PaddleOCR liest manchmal eine durchgestrichene 0 mit über 0,995 als 8: nachgestellt, indem die
  // erste 0 bzw. 8 einer Zahl sicher zur anderen wird
  const swap = forgingReader((chars) => {
    const i = chars.findIndex((c) => c.c === '0' || c.c === '8');
    if (i < 0) return null;
    return chars.map((c, k) => (k === i ? { ...c, c: c.c === '0' ? '8' : '0', p: 0.999, amb: undefined } : c));
  });
  const truths = REGIONS;
  let vetoed = 0;
  for (const file of ['region-confirmed-10323kg.png', 'region-confirmed-6079kg.png', 'region-dark-ice-3312kg.png', 'region-confirmed-6859kg.png']) {
    const { result } = await readScan(await pcTestScreen(file), swap, data.ores, { detector: paddle.detector, glyphs: paddle.glyphs });
    assert.deepEqual(silentErrors(result, truths[file]), [], file);
    vetoed += Object.values(result.reasons).filter((r) => r.includes('glyph')).length;
  }
  assert.ok(swap.counts.changed >= 8 && vetoed >= 3, `vertauscht ${swap.counts.changed}, widersprochen ${vetoed}`);
});

test('JPEG oder andere Auflösung: erkannt, Ziffernerkennung bestätigt nichts, nichts still falsch', async () => {
  const truths = REGIONS;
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
  const truths = REGIONS;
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
  // SCU bleibt gelb: der Hinweis nennt sie mit
  assert.ok(wrong.notes.some((n) => /Führende 0 durch 8 ersetzt.*Masse.*Masse und SCU/.test(n)), wrong.notes.join(' | '));
});

test('Führende 0 bei Anteilen: geht die Summe nur wie gelesen auf, bleibt die Lesung und mit ihr die Dichte-Prüfung', async () => {
  // Fall: "00.55"/"04.14" -> 80.55/84.14 ergab 179.98 %, damit fiel die Dichte-Prüfung weg und die Masse wurde grün.
  // Hier jeden einstelligen Anteil mit führender 0 lesen ("4.54" -> "04.54"): ersetzt ginge die Summe weit daneben.
  const file = 'region-confirmed-10323kg.png'; // 4.54/3.95/9.87/62.88/18.74, Instabilität 22.65, SCU 18.62
  const truths = REGIONS;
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
  const truths = REGIONS;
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

test('API: Korrektur nach "Alles geprüft" landet in der Wahrheit; eine neue Lesung beendet das; abgelehnte Eingabe ändert nichts', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-follow-'));
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, dev: { enabled: true, saveOcrSamples: true } } }, dataRoot });
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  const ocr = async () => (await fetch(`${base}/ocr?apply=1`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: fixture(HUD[0]) })).json();
  const post = (body) => fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const truth = (sample) => JSON.parse(readFileSync(join(dataRoot, 'mining', 'ocr-samples', 'confirmed', `${sample}-truth.json`), 'utf8'));
  try {
    const s1 = (await ocr()).sample;
    assert.equal((await post({ origin: 'handy', base: s1, ops: [{ op: 'unmark', sample: s1 }] })).status, 200);
    const before = truth(s1);
    assert.equal(before.updatedAt, undefined);
    // Handy-Ablauf: erst bestätigt, dann noch ein Erz korrigiert
    assert.equal((await post({ origin: 'handy', base: '', ops: [{ op: 'part', index: 0, field: 'ore', value: 'Raw_Quartz' }] })).status, 200);
    const after = truth(s1);
    assert.equal(after.scan.parts[0].ore, 'Raw_Quartz', 'spätere Korrektur steht in der Wahrheit');
    assert.equal(after.confirmedAt, before.confirmedAt);
    assert.ok(after.updatedAt);
    // Neue Lesung: Der bestätigte Scan ist abgeschlossen; Eingaben mit veraltetem Stand lehnt der Server ab
    const s2 = (await ocr()).sample;
    assert.equal((await post({ origin: 'handy', base: '', ops: [{ op: 'part', index: 0, field: 'ore', value: 'Ore_Iron' }] })).status, 409);
    assert.equal((await post({ origin: 'handy', base: s2, ops: [{ op: 'part', index: 0, field: 'ore', value: 'Ore_Iron' }] })).status, 200);
    assert.equal(truth(s1).scan.parts[0].ore, 'Raw_Quartz', 'Wahrheit des alten Scans bleibt');
    // Scan leeren nach dem Bestätigen: Eingaben zum nächsten Stein ändern die Wahrheit nicht mehr
    assert.equal((await post({ origin: 'handy', base: s2, ops: [{ op: 'unmark', sample: s2 }] })).status, 200);
    assert.equal((await post({ origin: 'handy', base: '', ops: [{ op: 'reset' }, { op: 'set', field: 'mass', value: '12345' }] })).status, 200);
    assert.notEqual(truth(s2).scan.mass, '12345');
  } finally {
    await app.stop();
  }
});

test('Live lesen (Mining 0.3.1): RGB-Ausschnitt mit Lage und Lage-Hinweis lesen genau wie das PNG von bisher', async () => {
  // Bis 0.3.0 baute "Live lesen" aus dem 640x640-Ausschnitt ein schwarzes 1920x1080-PNG; jetzt bekommt readScan den
  // Ausschnitt direkt (gleiche Pixel) und die Panel-Lage der letzten Lesung. Ergebnis muss gleich sein (bis auf ms),
  // auch wenn der Hinweis ein paar Pixel daneben liegt oder ganz falsch ist (dann volle Suche).
  const [wx, wy, ww, wh] = PROSPECTOR_1080.wide;
  const files = Object.keys(REGIONS).filter((f) => f.endsWith('.png'));
  assert.ok(files.length >= 8);
  const strip = (r) => ({ ...r, ms: 0 });
  for (const file of files) {
    const screen = await pcTestScreen(file);
    const px = await sharp(screen).extract({ left: wx, top: wy, width: ww, height: wh }).removeAlpha().raw().toBuffer();
    const region = { width: ww, height: wh, data: px, left: wx, top: wy };
    const oldPng = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite([{ input: px, raw: { width: ww, height: wh, channels: 3 }, left: wx, top: wy }])
      .png({ compressionLevel: 1 })
      .toBuffer();
    const opts = { detector: paddle.detector, glyphs: paddle.glyphs };
    const before = (await readScan(oldPng, paddle.reader, data.ores, opts)).result;
    assert.ok(before.panelFound, file);
    const [dx, dy] = before.offset;
    for (const hint of [null, [dx, dy], [dx + 6, dy - 5], [dx - 60, dy + 80]]) {
      const now = await readScan(region, paddle.reader, data.ores, { ...opts, hint, sampleImage: false });
      assert.deepEqual(strip(now.result), strip(before), `${file} Hinweis ${hint}`);
      assert.equal(now.panelPng.length, 0, 'kein Beispielbild ohne Bedarf');
    }
  }
  await assert.rejects(readScan({ width: 640, height: 640, data: Buffer.alloc(10), left: 0, top: 0 }, noReader, data.ores), /passt nicht/);
});
