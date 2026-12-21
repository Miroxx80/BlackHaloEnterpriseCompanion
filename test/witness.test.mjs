// Tests für die Vergleichsbilder: Regel (ocr/witness.ts) an kleinen Fällen und an 11 echten Steinen, dazu der Ablauf
// nach "Am PC einlesen" (weitere Aufnahmen im Hintergrund, nur Markierungen entfernen, Abbruch bei neuer OCR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { pretendGameInFront, startApp } from './helpers/startApp.mjs';
import { confirmByWitnesses, fieldValue, sameRock } from '../dist/modules/mining/ocr/witness.js';
import { allOthers, crossRock, evaluate, loadStones, pairs, rotations } from '../scripts/ocr-witness-eval.mjs';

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

test('Vergleichsbilder: sicher und gleich gelesen -> Markierung fällt weg, Werte bleiben', () => {
  const primary = read({}, ['mass', 'parts.1.quality', 'scu']);
  const res = confirmByWitnesses(primary, [read({}, ['scu']), read({}, ['scu', 'parts.1.quality'])]);
  assert.deepEqual(res.cleared.sort(), ['mass', 'parts.1.quality']);
  assert.deepEqual(res.marks, { scu: 'check' }, 'SCU in keinem Bild sicher: bleibt gelb');
  assert.equal(res.counted, 2);
  assert.deepEqual(Object.keys(primary.marks).sort(), ['mass', 'parts.1.quality', 'scu'], 'Eingabe unverändert');
  assert.equal(fieldValue(primary.draft, 'parts.1.quality'), '652');
  assert.equal(fieldValue(primary.draft, 'parts.7.pct'), undefined);
  assert.equal(fieldValue(primary.draft, 'notes'), undefined);
});

test('Vergleichsbilder: Mehrheit falsch (8895 zweimal gelb) bestätigt nichts', () => {
  // Stein 1: 8095 wurde in zwei Bildern als 8895 gelesen, beide gelb
  assert.deepEqual(confirmByWitnesses(read({}, ['mass']), [read({ mass: '8895' }, ['mass']), read({ mass: '8895' }, ['mass'])]).cleared, []);
  // Umgekehrt: primär falsch (8895 gelb), ein Bild gelb gleich falsch, ein Bild sicher richtig -> eigener Wert passt nicht
  const res = confirmByWitnesses(read({ mass: '8895' }, ['mass']), [read({ mass: '8895' }, ['mass']), read({}, [])]);
  assert.deepEqual(res.cleared, []);
  assert.deepEqual(res.marks, { mass: 'check' });
});

test('Vergleichsbilder: eigener Wert muss gleich sein, sichere Bilder müssen übereinstimmen', () => {
  assert.deepEqual(confirmByWitnesses(read({ mass: '8895' }, ['mass']), [read({}, [])]).cleared, [], 'eigener Wert anders');
  // Zwei sichere Bilder lesen verschieden: nichts bestätigen, auch wenn eins zum primären passt
  assert.deepEqual(confirmByWitnesses(read({}, ['mass']), [read({}, []), read({ mass: '8096' }, [])]).cleared, []);
});

test('Vergleichsbilder: leerer Wert bleibt gelb', () => {
  assert.deepEqual(confirmByWitnesses(read({ resistance: '' }, ['resistance']), [read({ resistance: '' }, [])]).cleared, []);
  assert.deepEqual(confirmByWitnesses(read({ resistance: '' }, ['resistance']), [read({ resistance: '0' }, [])]).cleared, []);
  // Qualität einer Inert-Zeile ist leer: nie bestätigt
  assert.deepEqual(confirmByWitnesses(read({}, ['parts.2.quality']), [read({}, [])]).cleared, []);
});

test('Vergleichsbilder: Resistenz geändert (Modul zwischen den Bildern) bleibt gelb', () => {
  // Stein 9: 22 % weiß -> 16 % grün
  assert.deepEqual(confirmByWitnesses(read({}, ['resistance', 'resColor']), [read({ resistance: '16', resColor: 'green' }, [])]).cleared, []);
  assert.deepEqual(confirmByWitnesses(read({}, ['resistance']), [read({}, []), read({ resistance: '16', resColor: 'green' }, [])]).cleared, []);
});

test('Vergleichsbilder: verrutschte Zeilen, anderer Stein, kein Panel -> Bild zählt nicht', () => {
  const primary = read({}, ['parts.0.ore', 'parts.1.ore', 'parts.1.pct', 'mass']);
  // Verwackelt: erste Zeile verloren, alles rutscht hoch (Kupfer jetzt in Zeile 0)
  const shifted = read({ parts: [part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] }, []);
  // Gleich viele Zeilen, aber anderes Erz in Zeile 0: anderer Stein
  const other = read({ parts: [part('9.97', 'Ore_Iron', '537'), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] }, []);
  const noPanel = read({}, [], false);
  const res = confirmByWitnesses(primary, [shifted, other, noPanel]);
  assert.deepEqual(res.cleared, []);
  assert.equal(res.counted, 0);
  assert.equal(sameRock(primary, shifted), false);
  assert.equal(sameRock(primary, other), false);
  // Erz in einer Zeile nicht gelesen (leer): zählt trotzdem als derselbe Stein
  // (nicht gelesene Felder sind gelb, wie readScan sie liefert)
  assert.equal(sameRock(primary, read({ parts: [part('9.97', '', ''), part('40.66', 'Ore_Copper', '652'), part('49.37', 'inert', '')] }, ['parts.0.ore', 'parts.0.quality'])), true);
  // Primär ohne Panel: nichts
  assert.deepEqual(confirmByWitnesses(read({}, ['mass'], false), [read({}, [])]).cleared, []);
});

test('Vergleichsbilder: anderer Stein mit ungelesenen Erzen zählt nicht', () => {
  // Nutzer zielt schon auf den nächsten Stein: gleiche Zeilenzahl, Erze dort nicht gelesen (gelb)
  const unread = ['parts.0.ore', 'parts.1.ore', 'parts.2.ore'];
  const primary = read({}, ['resColor', 'parts.0.pct']);
  const next = read({ mass: '6376', scu: '18.39', parts: [part('5.99', '', '537'), part('40.66', '', '652'), part('49.37', '', '')] }, unread);
  assert.equal(sameRock(primary, next), false, 'Masse/SCU/Anteil sicher gelesen und verschieden');
  assert.deepEqual(confirmByWitnesses(primary, [next, next]).cleared, []);
  // Alle unveränderlichen Felder in einem der Bilder gelb: nichts zum Vergleichen, zählt nicht
  const stable = ['mass', 'scu', ...[0, 1, 2].flatMap((i) => [`parts.${i}.pct`, `parts.${i}.ore`, `parts.${i}.quality`])];
  const blind = read({ mass: '6376', scu: '18.39' }, stable);
  assert.equal(sameRock(primary, blind), false);
  assert.deepEqual(confirmByWitnesses(primary, [blind]).cleared, []);
  // Ein verschiedener sicherer Wert reicht, auch wenn alles andere passt
  assert.equal(sameRock(read({}, []), read({ mass: '8096' }, [])), false);
  assert.equal(sameRock(read({}, ['mass']), read({ mass: '8096' }, [])), true, 'Masse im primären gelb: zählt nicht als Widerspruch');
});

test('Vergleichsbilder: Farbe nur zusammen mit dem Wert bestätigt', () => {
  // Primär: 16 % grün am Schirm, Farbe unklar -> Vorgabe "weiß", gelb. Danach Modul aus: 22 % weiß, sicher gelesen
  const primary = read({ resistance: '16', resColor: 'white' }, ['resColor']);
  const off = read({ resistance: '22', resColor: 'white' }, []);
  assert.deepEqual(confirmByWitnesses(primary, [off, off]).cleared, []);
  // Ebenso der Wert: 16 sicher gleich, aber Farbe im Vergleichsbild grün -> Resistenz bleibt gelb
  const green = read({ resistance: '16', resColor: 'green' }, []);
  assert.deepEqual(confirmByWitnesses(read({ resistance: '16', resColor: 'white' }, ['resistance']), [green]).cleared, []);
  // Instabilität genauso
  assert.deepEqual(confirmByWitnesses(read({ instColor: 'white' }, ['instColor']), [read({ instability: '12.40' }, [])]).cleared, []);
  // Wert und Farbe gleich: Farbe wird grün
  assert.deepEqual(confirmByWitnesses(read({ resistance: '16', resColor: 'green' }, ['resColor']), [green]).cleared, ['resColor']);
});

test('Vergleichsbilder: unbekannte Felder bleiben markiert', () => {
  const primary = { ...read({}), marks: { foo: 'check', 'parts.x.pct': 'check', mass: 'check' } };
  const res = confirmByWitnesses(primary, [read({}, [])]);
  assert.deepEqual(res.cleared, ['mass']);
  assert.deepEqual(res.marks, { foo: 'check', 'parts.x.pct': 'check' });
});

test('Vergleichsbilder und ersetzte führende 0 ("055" -> 855): nur eine unabhängige sichere Lesung macht sie grün', () => {
  // Echter Stein: primär und Vergleichsbild 1 lasen "055" (zu 855 ersetzt, gelb wegen format), Vergleichsbild 2 las
  // 855 selbst, aber unsicher. Ein ersetzter Wert ist immer markiert und zählt deshalb nie als Bestätigung.
  const lz = JSON.parse(readFileSync(new URL('./fixtures/hud/witness/lead-zero-855.json', import.meta.url), 'utf8'));
  const K = 'parts.0.quality';
  const [w1, w2] = lz.witnesses;
  assert.equal(fieldValue(lz.primary.draft, K), lz.truth[K]);
  assert.ok(lz.primary.marks[K] && lz.primary.reasons[K].includes('format'), 'ersetzter Wert bleibt gelb');
  assert.equal(lz.primary.rawQuality[K], '055');
  assert.ok(w1.marks[K] && w1.reasons[K].includes('format') && w1.rawQuality[K] === '055');
  const real = confirmByWitnesses(lz.primary, lz.witnesses);
  assert.equal(real.counted, 2, 'derselbe Stein');
  assert.ok(real.marks[K], 'kein Bild hat 855 sicher gelesen: bleibt gelb');
  // Ein Vergleichsbild, das selbst "055" las und ersetzte, bestätigt nie, auch wenn sonst alles gleich ist
  assert.ok(confirmByWitnesses(lz.primary, [w1]).marks[K]);
  // Liest ein Vergleichsbild 855 ohne jeden Zweifel, ist das eine echte Bestätigung (wie ein grünes Feld aus einem Bild)
  const sure = { ...w2, marks: Object.fromEntries(Object.entries(w2.marks).filter(([k]) => k !== K)) };
  const ok = confirmByWitnesses(lz.primary, [w1, sure]);
  assert.ok(!ok.marks[K] && ok.cleared.includes(K));
  assert.equal(fieldValue(lz.primary.draft, K), '855', 'Werte bleiben');
  // Sicher gelesen, aber anders (z. B. 955): bleibt gelb
  const other = { ...sure, draft: { ...sure.draft, parts: sure.draft.parts.map((p, i) => (i === 0 ? { ...p, quality: '955' } : p)) } };
  assert.ok(confirmByWitnesses(lz.primary, [other]).marks[K]);
});

test('Vergleichsbilder an 11 echten Steinen (je 4 Bilder): kein falscher Wert grün, 474 -> 381 gelb mit 1 + 2', () => {
  const stones = loadStones();
  assert.equal(Object.keys(stones).length, 11);
  const app = evaluate(stones, rotations);
  assert.deepEqual(app.wrong, []);
  assert.equal(app.runs, 44);
  assert.equal(app.before, 474);
  // 381 statt 380 ohne Farb-Paarung: Stein 2 verliert eine Farbe, weil ein Vergleichsbild die Resistenz nicht las
  assert.equal(app.after, 381);
  for (const orders of [allOthers, pairs]) {
    const r = evaluate(stones, orders);
    assert.deepEqual(r.wrong, [], orders.name);
    assert.ok(r.cleared > 0, orders.name);
  }
  // Vergleichsbilder von einem anderen Stein (Nutzer zielt schon auf den nächsten): nie ein falscher Wert grün
  const cross = crossRock(stones);
  assert.equal(cross.runs, 11 * 10 * 16);
  assert.deepEqual(cross.wrong, [], 'anderer Stein als Vergleichsbild');
});

// ---------- Ablauf in der App ----------
const fixture = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url));
const FILE = 'region-dark-ice-3312kg.png';
const truth = JSON.parse(readFileSync(new URL('./fixtures/hud/panel-2026-11-26/regions.json', import.meta.url), 'utf8'))[FILE];
const truthValue = (k) => {
  const flat = { mass: truth.mass, resistance: truth.resistance.value, instability: truth.instability.value, scu: truth.scu };
  truth.parts.forEach((p, i) => Object.assign(flat, { [`parts.${i}.pct`]: p.pct, [`parts.${i}.ore`]: p.ore, [`parts.${i}.quality`]: p.quality }));
  return flat[k];
};
const same = (k, v) => (/ore$|Color$/.test(k) ? v === truthValue(k) : Number(v) === Number(truthValue(k)));

async function screens() {
  const clean = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#787878' } })
    .composite([{ input: fixture(`hud/panel-2026-11-26/${FILE}`), left: 1184, top: 392 }]).png().toBuffer();
  // Dasselbe Bild nach JPEG: mehr gelb (als "verwackeltes" erstes Bild)
  const lossy = await sharp(await sharp(clean).jpeg({ quality: 85 }).toBuffer()).png().toBuffer();
  return { clean, lossy };
}

async function startWithScreen(capture) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-witness-'));
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' }, dev: { enabled: true, saveOcrSamples: true } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
    services: { 'desktop.screen': { capture } },
  });
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const inbox = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  await within(new Promise((r) => (ws.onopen = r)), 10000, 'WebSocket offen');
  const waitFor = async (pred, ms = 30000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      const m = inbox.find(pred);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('Nachricht kam nicht');
  };
  const base = `http://127.0.0.1:${app.port}/api/mining`;
  const stop = async () => {
    ws.close();
    await app.stop();
  };
  return { app, base, inbox, waitFor, stop, samples: join(dataRoot, 'mining', 'ocr-samples') };
}

test('API: Am PC einlesen mit gelben Feldern -> 2 Vergleichsbilder im Hintergrund, bestätigte Felder werden grün', async () => {
  const { clean, lossy } = await screens();
  let calls = 0;
  const capture = async () => (++calls === 1 ? lossy : clean);
  const t = await startWithScreen(capture);
  try {
    const res = await fetch(`${t.base}/ocr/capture`, { method: 'POST' });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.applied, true);
    assert.equal(out.witnesses, 2, 'Vergleichsbilder geplant');
    assert.ok(calls <= 2, 'Antwort wartet nicht auf die Vergleichsbilder');
    const primaryMarks = Object.keys(out.marks);
    assert.ok(primaryMarks.length > 0);
    const msg = await t.waitFor((m) => m.type === 'mining:ocr-witness');
    assert.equal(msg.payload.sample, out.sample);
    assert.equal(msg.payload.shots, 2);
    assert.equal(msg.payload.counted, 2);
    assert.ok(msg.payload.cleared > 0, JSON.stringify(msg.payload));
    assert.equal(calls, 3);
    const scanMsg = t.inbox.find((m) => m.type === 'mining:scan' && m.payload.origin === 'ocr-witness');
    assert.ok(scanMsg, 'an alle Geräte verteilt');
    const { scan } = await (await fetch(`${t.base}/scan`)).json();
    assert.equal(scan.ocrSample, out.sample);
    const left = Object.keys(scan.marks);
    const gone = primaryMarks.filter((k) => !left.includes(k));
    assert.equal(gone.length, msg.payload.cleared);
    assert.ok(left.every((k) => primaryMarks.includes(k)), 'keine neuen Markierungen');
    // Werte unverändert, und was grün wurde, stimmt mit der Wahrheit
    assert.deepEqual({ ...scan, marks: {} }, { ...out.draft, marks: {}, ocrSample: out.sample });
    for (const k of gone) assert.ok(same(k, fieldValue(scan, k)), `${k}: ${fieldValue(scan, k)} (wahr ${truthValue(k)})`);
    // Dev: Vergleichsbilder als eigene Beispiele im eigenen Ordner (eigene Rotation); "Alles geprüft" bestätigt nur das primäre
    const wdir = join(t.samples, 'witness');
    assert.deepEqual(readdirSync(t.samples).filter((f) => f.endsWith('-result.json')), [`${out.sample}-result.json`]);
    const results = readdirSync(wdir).filter((f) => f.endsWith('-result.json'));
    assert.equal(results.length, 2);
    const witnessOf = results.map((f) => JSON.parse(readFileSync(join(wdir, f), 'utf8')).witnessOf);
    assert.deepEqual(witnessOf, [out.sample, out.sample]);
    const ok = await fetch(`${t.base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', ops: [{ op: 'unmark', sample: out.sample }] }) });
    assert.equal(ok.status, 200);
    assert.deepEqual(readdirSync(join(t.samples, 'confirmed')).sort(), [`${out.sample}-panel.png`, `${out.sample}-result.json`, `${out.sample}-truth.json`]);
    assert.equal(readdirSync(t.samples).filter((f) => f.endsWith('-panel.png')).length, 0);
    assert.equal(readdirSync(wdir).filter((f) => f.endsWith('-panel.png')).length, 2, 'Vergleichsbilder bleiben in witness/');
    // Hochgeladener Screenshot: keine Vergleichsbilder
    const up = await (await fetch(`${t.base}/ocr?apply=1`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: lossy })).json();
    assert.equal(up.applied, true);
    assert.equal(up.witnesses, undefined);
  } finally {
    await t.stop();
  }
});

test('API: Vergleichsbilder ändern nichts, was inzwischen geändert wurde; neue Aufnahme bricht sie ab', async () => {
  const { clean, lossy } = await screens();
  let image = lossy;
  const t = await startWithScreen(async () => image);
  try {
    // Erste Aufnahme, sofort eine zweite: kein 409, die Vergleichsbilder der ersten verfallen
    const a = await (await fetch(`${t.base}/ocr/capture`, { method: 'POST' })).json();
    const resB = await fetch(`${t.base}/ocr/capture`, { method: 'POST' });
    assert.equal(resB.status, 200);
    const b = await resB.json();
    assert.notEqual(a.sample, b.sample);
    // Während die Vergleichsbilder laufen: ein Feld von Hand ändern, eine Zeile anfügen (Zeilen gelten dann als geändert)
    const marked = Object.keys(b.marks);
    const top = marked.find((k) => ['mass', 'resistance', 'instability', 'scu'].includes(k));
    image = clean;
    const ops = [{ op: 'addPart' }];
    if (top) ops.push({ op: 'set', field: top, value: '1' });
    const edit = await fetch(`${t.base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 't', base: b.sample, ops }) });
    assert.equal(edit.status, 200);
    const msg = await t.waitFor((m) => m.type === 'mining:ocr-witness');
    assert.equal(msg.payload.sample, b.sample, 'nur die zweite Aufnahme meldet Vergleichsbilder');
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(t.inbox.filter((m) => m.type === 'mining:ocr-witness').length, 1);
    const { scan } = await (await fetch(`${t.base}/scan`)).json();
    if (top) assert.equal(scan[top], '1', 'Eingabe bleibt');
    for (const k of marked) if (k.startsWith('parts.')) assert.equal(scan.marks[k], 'check', `${k}: Zeilen geändert, bleibt gelb`);
  } finally {
    await t.stop();
  }
});
