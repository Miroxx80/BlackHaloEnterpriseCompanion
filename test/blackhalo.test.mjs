// BlackHaloOCR (eigenes Modell): Vertrag mit der Referenz des Modellpakets (21 Ausschnitte mit erwartetem Ergebnis).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import { BLACKHALO_NAME, blackHaloTensor, createBlackHaloReader } from '../dist/modules/mining/ocr/blackhalo.js';
import { createPaddleReader } from '../dist/modules/mining/ocr/paddle.js';
import { buildLexicon, LEXICON_CHARS, readLexicon } from '../dist/modules/mining/ocr/lexicon.js';

const dir = new URL('./fixtures/blackhalo-ocr/', import.meta.url);
const modelDir = new URL('../dist/modules/mining/data/ocr/blackhalo/', import.meta.url).pathname;
const ref = JSON.parse(readFileSync(new URL('referenz.json', dir), 'utf8'));
const known = JSON.parse(readFileSync(new URL('signaturwerte_aus_training.json', dir), 'utf8')).map((s) => Number(s.replace(',', '')));
const load = async (name) => {
  const { data, info } = await sharp(readFileSync(new URL(name, dir))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
};
const KIND = { signature: 'signature', ore: 'text', row: 'row', scu: 'scu', pct: 'number', instability: 'number', resistance: 'number', mass: 'integer', quality: 'integer' };

test('BlackHaloOCR: Vorverarbeitung wie die Referenz (Form, Pixel Kanal Rot Zeile 16)', async () => {
  for (const r of ref) {
    const t = blackHaloTensor(await load(r.datei));
    assert.deepEqual([1, 3, 32, t.width], r.tensor_form, r.datei);
    const probe = Array.from(t.data.subarray(16 * t.width, 16 * t.width + 5));
    probe.forEach((v, i) => assert.ok(Math.abs(v - r.tensor_probe[i]) < 0.01, `${r.datei}: ${probe} vs ${r.tensor_probe}`));
  }
});

test('BlackHaloOCR: liest alle 21 Referenzausschnitte wie die Referenz, Signaturen mit Komma gegen bekannte Werte', async () => {
  assert.equal(ref.length, 21);
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.png')).length, 21);
  const exact = createBlackHaloReader(modelDir, { fit: false });
  const app = createBlackHaloReader(modelDir);
  assert.equal(app.name, BLACKHALO_NAME);
  assert.equal(app.signatureCrop, 'right-of-pin');
  assert.equal(app.singleFrameSure, false);
  const lexicon = buildLexicon(known);
  for (const r of ref) {
    const img = await load(r.datei);
    const kind = KIND[r.art];
    assert.ok(kind, r.art);
    // ohne Zuschnitt genau wie die Referenz; in der App (Zuschnitt auf die Schrift) derselbe Text
    const want = kind === 'number' || kind === 'scu' ? r.text.replace('M', 'm') : r.text;
    assert.equal((await exact.read(img, kind)).text, want, `${r.datei} (Referenz)`);
    assert.equal((await app.read(img, kind)).text, want, `${r.datei} (App)`);
    if (r.kandidaten) {
      const lp = await exact.logProbs(img, LEXICON_CHARS);
      assert.equal(readLexicon(lp, lexicon).value, Number(r.kandidaten[0][0].replace(',', '')), r.datei);
    }
  }
});

test('BlackHaloOCR: 0/6/8/9 in Zahlen gelten als zu prüfen, Paddle bleibt Einzelbild-sicher', async () => {
  const app = createBlackHaloReader(modelDir);
  const r = await app.read(await load('mass_1.png'), 'integer');
  assert.equal(r.text, '1786');
  assert.equal(r.ambiguous, true);
  assert.equal(createPaddleReader(modelDir).singleFrameSure, undefined);
});
