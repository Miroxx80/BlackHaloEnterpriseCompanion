// Tests für BlackHaloOCR (eigenes Modell, data/ocr/blackhalo): Referenz des Modellpakets (Vorverarbeitung, Ausgabe,
// Text, Kandidaten) und Umschalten der Texterkennung in der App (Standard PaddleOCR, gespeichert, sofort wirksam).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { startApp } from './helpers/startApp.mjs';
import { BLACKHALO_MODEL, BLACKHALO_NAME, BlackHaloLoadError, blackHaloTensor, createBlackHaloReader, fitToInk, inkBounds, resizeCubic } from '../dist/modules/mining/ocr/blackhalo.js';
import { buildLexicon, ctcLogLik, LEXICON_CHARS, readLexicon, signatureFormats } from '../dist/modules/mining/ocr/lexicon.js';
import { createPaddleDetector, createPaddleReader } from '../dist/modules/mining/ocr/paddle.js';
import { DEFAULT_TRACKER, readSignatures, SignatureTracker, trackerOptionsFor } from '../dist/modules/mining/ocr/signatures.js';
import { knownSignatures, matchSignature } from '../dist/modules/mining/signature.js';

const MODEL_DIR = fileURLToPath(new URL('../dist/modules/mining/data/ocr/blackhalo', import.meta.url));
const OCR_DIR = fileURLToPath(new URL('../dist/modules/mining/data/ocr', import.meta.url));
const REF = fileURLToPath(new URL('./fixtures/blackhalo-ocr/', import.meta.url));
// Referenzbilder des Pakets (sc-ocr-v2, Werte mit Modell Version 4 neu berechnet; row_1.png getauscht, weil Version 3 die
// alte Zeile "... 508" als 588 liest); mass-1786.png ist ein Ausschnitt aus dem Paket v1 (Masse 1786) für die Tests,
// die nicht vom Paket abhängen sollen (Zuschnitt, Zweifel, Laden).
const SIG = fileURLToPath(new URL('./fixtures/hud/signature/', import.meta.url));
const dataset = JSON.parse(readFileSync(fileURLToPath(new URL('../src/modules/mining/data/dataset.json', import.meta.url)), 'utf8'));
const ref = JSON.parse(readFileSync(join(REF, 'referenz.json'), 'utf8'));
const trained = JSON.parse(readFileSync(join(REF, 'signaturwerte_aus_training.json'), 'utf8'));
const loadImage = async (file) => {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
};
const loadPng = (f) => loadImage(join(REF, f));

test('BlackHaloOCR: Modell und Zeichensatz werden mitgeliefert (dist), Zeichensatz exakt (45 Zeichen, Leerzeichen, kein Zeilenumbruch)', () => {
  assert.ok(existsSync(join(MODEL_DIR, BLACKHALO_MODEL)));
  const cs = readFileSync(join(MODEL_DIR, 'charset.txt'), 'utf8');
  assert.equal(cs, '0123456789.%() ABCDEFGHIJKLMNOPQRSTUVWXYZ:-/,');
  assert.equal(cs.length, 45);
  const meta = JSON.parse(readFileSync(join(MODEL_DIR, 'sc_ocr.json'), 'utf8'));
  assert.equal(meta.charset, cs);
  assert.equal(meta.input_height, 32);
});

test('BlackHaloOCR: Referenzbilder des Pakets - Tensor (bikubisch wie OpenCV), Ausgabe, Text 20/20, Kandidaten', async () => {
  const ort = await import('onnxruntime-node');
  const session = await ort.InferenceSession.create(join(MODEL_DIR, BLACKHALO_MODEL));
  // Messung wie in der App: mit Zuschnitt auf die Schrift (Referenzbilder haben schon ~2 px Rand)
  const reader = createBlackHaloReader(MODEL_DIR);
  const lexicon = buildLexicon(trained.map((s) => Number(s.replace(',', ''))));
  assert.equal(ref.length, 20);
  for (const r of ref) {
    const img = await loadPng(r.datei);
    const t = blackHaloTensor(img);
    assert.deepEqual([1, 3, 32, t.width], r.tensor_form, r.datei);
    assert.equal(t.steps, r.ausgang_form[0], r.datei);
    const probe = [...t.data.slice(16 * t.width, 16 * t.width + 5)];
    probe.forEach((v, i) => assert.ok(Math.abs(v - r.tensor_probe[i]) < 0.01, `${r.datei} Tensor[${i}] ${v} statt ${r.tensor_probe[i]}`));
    const out = (await session.run({ image: new ort.Tensor('float32', t.data, [1, 3, 32, t.width]) })).logits;
    [0, 1, 2].forEach((i) => assert.ok(Math.abs(out.data[i] - r.ausgang_probe[i]) < 0.01, `${r.datei} Ausgabe[${i}] ${out.data[i]} statt ${r.ausgang_probe[i]}`));
    const kind = r.art === 'signature' ? 'signature' : 'row';
    const read = await reader.read(img, kind);
    assert.equal(read.text, r.text, r.datei);
    if (r.kandidaten) {
      const lp = await reader.logProbs(img, LEXICON_CHARS);
      const best = readLexicon(lp, lexicon);
      assert.equal(signatureFormats(best.value)[0], r.kandidaten[0][0], r.datei);
      assert.ok(best.margin > 5, `${r.datei}: klarer Abstand zum Zweitbesten (${best.margin})`);
    }
  }
});

test('BlackHaloOCR: Bikubisch und Zuschnitt - gleiche Größe ist eine Kopie, der Zuschnitt verkleinert nur', async () => {
  const img = await loadPng('mass-1786.png');
  assert.deepEqual(Buffer.from(resizeCubic(img, img.width, img.height)), img.data);
  // Weiter Rand (wie Detektionskasten + 3 px): Zuschnitt auf Schrift + 2 px, liest gleich
  const W = img.width + 20;
  const H = img.height + 14;
  const wide = { width: W, height: H, data: Buffer.alloc(W * H * 3, 12) };
  for (let y = 0; y < img.height; y++) img.data.copy(wide.data, ((y + 7) * W + 10) * 3, y * img.width * 3, (y + 1) * img.width * 3);
  const f = fitToInk(wide);
  assert.ok(f.image.width < W && f.image.height < H && f.image.height >= 12 && f.image.height <= img.height + 2, `${f.image.width}x${f.image.height}`);
  assert.equal(fitToInk(f.image).image.width, f.image.width, 'zweiter Zuschnitt ändert nichts');
  const reader = createBlackHaloReader(MODEL_DIR);
  const r = await reader.read(wide, 'integer');
  assert.equal(r.text, '1786');
  // Lage der Zeichen im übergebenen Ausschnitt (0..1), von links nach rechts, innerhalb der Schrift
  const at = r.chars.map((c) => c.at * W);
  assert.ok(at.every((x, i) => i === 0 || x > at[i - 1]) && at[0] > 10 && at[at.length - 1] < 10 + img.width, at.join(','));
  // 0/5/6/8/9 sind immer zweifelhaft (das Modell verwechselt sie auch mit Sicherheit 1,0)
  assert.equal(r.ambiguous, true);
  assert.deepEqual(r.chars.map((c) => Boolean(c.amb)), [false, false, true, true]);
  // Ausschnitte, die nichts Lesbares sind (Bruchteil-Größe aus Messungen, leer), lesen nichts statt abzustürzen
  assert.equal(inkBounds({ width: 10.5, height: 20, data: Buffer.alloc(630) }), null);
  assert.equal(await reader.read({ width: 10, height: 20.5, data: Buffer.alloc(630) }, 'integer'), null);
  assert.equal(await reader.logProbs({ width: 0, height: 0, data: Buffer.alloc(0) }, LEXICON_CHARS), null);
});

test('BlackHaloOCR: auch 3 und 5 sind zweifelhaft (652 still als 552 gelesen), außer PaddleOCR liest denselben Text ohne Zweifel', async () => {
  // Qualität "652"-artige Zeile gibt es unter den Referenzbildern nicht; geprüft wird die Regel an einem Spion-confirm
  const img = await loadPng('mass-1786.png');
  const plain = createBlackHaloReader(MODEL_DIR);
  const r = await plain.read(img, 'integer');
  const agree = { name: 'zweite', async read() { return { text: r.text, confidence: 1, chars: r.chars.map((c) => ({ ...c, amb: undefined, p: 1 })) }; } };
  const doubt = { name: 'zweite', async read() { return { text: r.text, confidence: 1, chars: r.chars.map((c, i) => ({ ...c, amb: i === 3 ? true : undefined, p: 1 })) }; } };
  const other = { name: 'zweite', async read() { return { text: '1736', confidence: 1, chars: r.chars.map((c) => ({ ...c, amb: undefined, p: 1 })) }; } };
  assert.equal((await createBlackHaloReader(MODEL_DIR, { confirm: agree }).read(img, 'integer')).ambiguous, false, 'gleicher Text ohne Zweifel: eindeutig');
  const d = await createBlackHaloReader(MODEL_DIR, { confirm: doubt }).read(img, 'integer');
  assert.deepEqual(d.chars.map((c) => Boolean(c.amb)), [false, false, false, true], 'Zweifel der zweiten Erkennung bleibt');
  assert.equal((await createBlackHaloReader(MODEL_DIR, { confirm: other }).read(img, 'integer')).ambiguous, true, 'anderer Text: bleibt zweifelhaft');
  // Ein Bild mit einer 5: jede 5 ist ohne confirm markiert
  let fives = 0;
  for (const f of ref.filter((x) => x.art !== 'signature' && /5/.test(x.text))) {
    const x = await plain.read(await loadPng(f.datei), 'row');
    if (x.text !== f.text) continue;
    fives++;
    assert.ok(x.chars.filter((c) => c.c === '5').every((c) => c.amb), `${f.datei}: ${f.text}`);
  }
  assert.ok(fives >= 4, `${fives} Referenzbilder mit 5 geprüft`);
});

test('BlackHaloOCR: Signaturen in Kommaschreibweise (so gelernt) - "11,565" schlägt "11.565" und "11565"', async () => {
  const reader = createBlackHaloReader(MODEL_DIR);
  for (const r of ref.filter((x) => x.art === 'signature' && x.text.includes(','))) {
    const lp = await reader.logProbs(await loadPng(r.datei), LEXICON_CHARS);
    const [comma, dot, none] = signatureFormats(Number(r.text.replace(',', ''))).map((f) => ctcLogLik(lp, [...f].map((c) => LEXICON_CHARS.indexOf(c) + 1)));
    assert.ok(comma > dot && comma > none, `${r.datei}: Komma ${comma}, Punkt ${dot}, ohne ${none}`);
  }
});

test('BlackHaloOCR: Radar-Signaturen über readSignatures (Ausschnitt rechts vom Pin) - nur wahre Werte, sofort sicher wie gemessen', async () => {
  const paddle = createPaddleReader(OCR_DIR);
  const detector = createPaddleDetector(OCR_DIR);
  const bh = createBlackHaloReader(MODEL_DIR, { fallback: paddle, confirm: paddle });
  const isKnown = (v) => matchSignature(v, dataset).exact;
  const known = knownSignatures(dataset);
  // Spion: merkt sich den ersten Ausschnitt je Aufruf von readSignatures (die eigentliche Lesung, vor den Teilpixel-Proben)
  const crops = [];
  const spy = { name: bh.name, signatureCrop: bh.signatureCrop, read: (...a) => bh.read(...a), logProbs: (img, chars) => (crops.push(img), bh.logProbs(img, chars)) };
  /** Lage des Ausschnitts im Band (er ist ein unveränderter Teil davon). */
  const locate = (band, c) => {
    for (let oy = 0; oy + c.height <= band.height; oy++) {
      for (let ox = 0; ox + c.width <= band.width; ox++) {
        let same = true;
        for (let y = 0; y < c.height && same; y++) same = band.data.compare(c.data, y * c.width * 3, (y + 1) * c.width * 3, ((oy + y) * band.width + ox) * 3, ((oy + y) * band.width + ox + c.width) * 3) === 0;
        if (same) return [ox, oy];
      }
    }
    return null;
  };
  const want = { 11520: 'strong!', 17080: 'strong!', 19275: 'strong!', 3400: 'strong!', 11565: 'firm', 4180: '', 7200: '' };
  for (const [truth, shown] of Object.entries(want)) {
    const file = { 11520: 'band-11520-aaron-halo.webp', 17080: 'band-17080-aaron-halo.webp', 19275: 'band-19275-aaron-halo.webp', 3400: 'band-3400-orange.png', 11565: 'band-11565-aaron-halo-blur.webp', 4180: 'band-4180-prospector-pc-test.png', 7200: 'band-7200-green.png' }[truth];
    const band = await loadImage(join(SIG, file));
    const trace = [];
    crops.length = 0;
    const reads = await readSignatures(band, spy, detector, isKnown, undefined, undefined, trace, { known });
    assert.ok(reads.every((r) => r.value === Number(truth)), `${file}: ${JSON.stringify(reads.map((r) => r.value))}`);
    assert.equal(reads.map((r) => `${r.tier}${r.sure ? '!' : ''}`).join(','), shown, file);
    // Der Ausschnitt beginnt rechts vom Pin (mit Pin hat das Modell nie gelernt)
    const pin = trace.find((t) => t.pin)?.pin;
    assert.ok(pin && crops.length, `${file}: Pin gefunden und gelesen`);
    const at = locate(band, crops[0]);
    assert.ok(at && at[0] >= pin[0] + pin[2], `${file}: Ausschnitt ab x=${at?.[0]}, Pin endet bei ${pin[0] + pin[2]}`);
  }
});

test('BlackHaloOCR: fehlender Zeichensatz, beschädigtes Modell, falsche Klassenzahl -> BlackHaloLoadError; ersetzt lädt es ohne Neustart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-model-'));
  const reader = createBlackHaloReader(dir);
  await assert.rejects(reader.load(), (e) => e instanceof BlackHaloLoadError && /nicht installiert/.test(e.message));
  writeFileSync(join(dir, BLACKHALO_MODEL), Buffer.alloc(100_000, 7));
  await assert.rejects(reader.load(), (e) => e instanceof BlackHaloLoadError && /charset\.txt fehlt/.test(e.message));
  copyFileSync(join(MODEL_DIR, 'charset.txt'), join(dir, 'charset.txt'));
  await assert.rejects(reader.load(), (e) => e instanceof BlackHaloLoadError && /beschädigt/.test(e.message) && !e.message.includes(dir));
  await assert.rejects(reader.read(await loadPng('mass-1786.png'), 'integer'), BlackHaloLoadError);
  copyFileSync(join(MODEL_DIR, BLACKHALO_MODEL), join(dir, BLACKHALO_MODEL));
  writeFileSync(join(dir, 'charset.txt'), readFileSync(join(MODEL_DIR, 'charset.txt'), 'utf8') + '#');
  await assert.rejects(reader.load(), (e) => e instanceof BlackHaloLoadError && /passen nicht zusammen/.test(e.message));
  copyFileSync(join(MODEL_DIR, 'charset.txt'), join(dir, 'charset.txt'));
  await reader.load();
  assert.equal((await reader.read(await loadPng('mass-1786.png'), 'integer')).text, '1786');
});

test('BlackHaloOCR: Beschriftungen ("MASS:") liest der Ersatzleser (PaddleOCR), Signatur-Ausschnitt rechts vom Pin', async () => {
  const calls = [];
  const fallback = { name: 'ersatz', async read(img, kind) { calls.push(kind); return { text: 'MASS:', confidence: 1 }; } };
  const reader = createBlackHaloReader(MODEL_DIR, { fallback });
  const img = await loadPng('mass-1786.png');
  assert.equal((await reader.read(img, 'label')).text, 'MASS:');
  assert.equal((await reader.read(img, 'integer')).text, '1786');
  assert.deepEqual(calls, ['label']);
  assert.equal(reader.name, BLACKHALO_NAME);
  assert.equal(reader.signatureCrop, 'right-of-pin');
  assert.equal(reader.confidentLookalikes, true);
  assert.equal(createPaddleReader('/gibt/es/nicht').signatureCrop, undefined, 'PaddleOCR liest wie bisher mit Rand');
});

test('API: Texterkennung umschalten - Standard BlackHaloOCR, PaddleOCR wählbar, gespeichert, sofort wirksam', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-engine-'));
  const opts = { overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' } } }, dataRoot };
  let app = await startApp(opts);
  let base = `http://127.0.0.1:${app.port}/api/mining`;
  const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const shot = readFileSync(fileURLToPath(new URL('./fixtures/hud/prospector-helix1-50pct.webp', import.meta.url)));
  try {
    let info = await (await fetch(`${base}/ocr`)).json();
    assert.equal(info.engineId, 'blackhalo', 'Standard: BlackHaloOCR (seit 0.3.2)');
    assert.equal(info.engine, BLACKHALO_NAME);
    assert.deepEqual(info.engines.map((e) => [e.id, e.label, e.available]), [['blackhalo', 'BlackHaloOCR (Standard)', true], ['paddle', 'PaddleOCR', true]]);
    const res = await (await fetch(`${base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: shot })).json();
    assert.equal(res.engine, BLACKHALO_NAME, 'Lesung mit dem Standard');
    assert.equal(res.panelFound, true, 'Panel über die Beschriftungen gefunden (PaddleOCR liest sie)');
    assert.equal((await post('/ocr/engine', { engine: 'tesseract' })).status, 400);
    info = await (await post('/ocr/engine', { engine: 'paddle' })).json();
    assert.equal(info.engine, 'PaddleOCR v4');
    const other = await (await fetch(`${base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: shot })).json();
    assert.equal(other.engine, 'PaddleOCR v4', 'Lesung mit der gewählten Erkennung');
    assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'mining', 'ocr-engine.json'), 'utf8')), { engine: 'paddle' });
    await app.stop();
    // Nach Neustart gilt die Wahl weiter (nicht der Standard)
    app = await startApp(opts);
    base = `http://127.0.0.1:${app.port}/api/mining`;
    assert.equal((await (await fetch(`${base}/ocr`)).json()).engineId, 'paddle');
    info = await (await post('/ocr/engine', { engine: 'blackhalo' })).json();
    assert.equal(info.engine, BLACKHALO_NAME);
    const back = await (await fetch(`${base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: shot })).json();
    assert.equal(back.engine, BLACKHALO_NAME);
  } finally {
    await app.stop();
  }
});

test('API: BlackHaloOCR fehlt oder ist beschädigt - PaddleOCR liest (200), Grund sichtbar, Wählen 409, ersetzt wieder wählbar', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-broken-'));
  mkdirSync(join(dataRoot, 'mining'), { recursive: true });
  writeFileSync(join(dataRoot, 'mining', 'ocr-engine.json'), JSON.stringify({ engine: 'blackhalo' }));
  const model = mkdtempSync(join(tmpdir(), 'bh-broken-model-'));
  const shot = readFileSync(fileURLToPath(new URL('./fixtures/hud/prospector-helix1-50pct.webp', import.meta.url)));
  const start = (dir) => startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, mining: { blackHaloDir: dir } } }, dataRoot });
  // (a) Modell fehlt, gespeichert ist BlackHaloOCR: PaddleOCR, nicht wählbar
  let app = await start(model);
  let base = `http://127.0.0.1:${app.port}/api/mining`;
  const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    let info = await (await fetch(`${base}/ocr`)).json();
    assert.equal(info.engineId, 'paddle');
    assert.deepEqual(info.engines[0], { id: 'blackhalo', label: 'BlackHaloOCR (Standard)', available: false });
    let res = await post('/ocr/engine', { engine: 'blackhalo' });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /nicht installiert/);
    await app.stop();
    // (b) beschädigt: Start fällt auf PaddleOCR zurück, jede Lesung antwortet 200 mit PaddleOCR, Grund für alle Geräte
    writeFileSync(join(model, BLACKHALO_MODEL), Buffer.alloc(100_000, 7));
    copyFileSync(join(MODEL_DIR, 'charset.txt'), join(model, 'charset.txt'));
    app = await start(model);
    base = `http://127.0.0.1:${app.port}/api/mining`;
    const scan = await fetch(`${base}/ocr`, { method: 'POST', headers: { 'content-type': 'image/webp' }, body: shot });
    assert.equal(scan.status, 200);
    assert.equal((await scan.json()).engine, 'PaddleOCR v4');
    info = await (await fetch(`${base}/ocr`)).json();
    assert.equal(info.engineId, 'paddle');
    assert.equal(info.engine, 'PaddleOCR v4');
    assert.equal(info.engines[0].available, false);
    assert.match(info.engines[0].error, /beschädigt/);
    assert.ok(!info.engines[0].error.includes(model), 'kein Pfad in der Meldung');
    res = await post('/ocr/engine', { engine: 'blackhalo' });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /PaddleOCR liest weiter/);
    // PaddleOCR ausdrücklich wählen: gilt dann auch nach Neustart (gespeichert), obwohl es schon las
    assert.equal((await post('/ocr/engine', { engine: 'paddle' })).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'mining', 'ocr-engine.json'), 'utf8')), { engine: 'paddle' });
    // (c) Datei ersetzt: ohne Neustart wieder wählbar
    copyFileSync(join(MODEL_DIR, BLACKHALO_MODEL), join(model, BLACKHALO_MODEL));
    res = await post('/ocr/engine', { engine: 'blackhalo' });
    assert.equal(res.status, 200);
    info = await res.json();
    assert.equal(info.engine, BLACKHALO_NAME);
    assert.equal(info.engines[0].available, true);
    assert.equal(info.engines[0].error, undefined);
  } finally {
    await app.stop();
  }
});

test('API: Texterkennung abgeschaltet (modules.mining.ocr = false) - Wählen sagt das, nicht "Modell fehlt"', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-off-'));
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, mining: { ocr: false } } }, dataRoot });
  try {
    const base = `http://127.0.0.1:${app.port}/api/mining`;
    const info = await (await fetch(`${base}/ocr`)).json();
    assert.ok(info.engines.every((e) => !e.available));
    const res = await fetch(`${base}/ocr/engine`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: 'blackhalo' }) });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /abgeschaltet/);
  } finally {
    await app.stop();
  }
});

test('Tracker je Erkennung: 6/9 ist immer ein Zwilling; mit BlackHaloOCR auch zwischen Werten auf ,000 (alle Strichpaare)', () => {
  const isKnown = (v) => matchSignature(v, dataset).exact;
  assert.ok(isKnown(8390) && isKnown(8360) && isKnown(6000) && isKnown(9000));
  // 8,390 überblendet zu 8,360 bestätigte mit BlackHaloOCR sonst falsch (6/9 fehlte unter den Strichpaaren)
  const paddleTracker = new SignatureTracker(isKnown, trackerOptionsFor(createPaddleReader('/gibt/es/nicht')));
  assert.ok(paddleTracker.twinsOf(8360).includes(8390));
  assert.ok(paddleTracker.twinsOf(8390).includes(8360));
  // Zahl einer Klasse: PaddleOCR wie bisher nur 8/6 und 5/6, BlackHaloOCR alle Strichpaare (6,000 -> 9,000 sonst falsch)
  assert.deepEqual(trackerOptionsFor(createPaddleReader('/gibt/es/nicht')), {});
  assert.ok(!paddleTracker.twinsOf(6000).includes(9000));
  const bhOpts = trackerOptionsFor(createBlackHaloReader(MODEL_DIR));
  assert.deepEqual(bhOpts, { kiloStrokeTwins: true });
  const bhTracker = new SignatureTracker(isKnown, bhOpts);
  assert.ok(bhTracker.twinsOf(6000).includes(9000) && bhTracker.twinsOf(10000).includes(18000));
  // configure: Wechsel zurück (wie beim Umschalten der Texterkennung in der App)
  bhTracker.configure({ ...DEFAULT_TRACKER });
  assert.ok(!bhTracker.twinsOf(6000).includes(9000));
});
