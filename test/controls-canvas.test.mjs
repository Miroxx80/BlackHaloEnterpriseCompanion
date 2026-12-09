// Freie Anordnung der Controls-Seite: GET/PUT/DELETE /api/controls/canvas je Gerät und Profil, Geräteliste,
// Überschriften und Trennlinien, strenge Prüfung, Sicherung (.bak), Schutz vor Pfad-Tricks; feste Geräte-Kennung
// der Desktop-App; dazu die reinen Rechenfunktionen der Oberfläche.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { MAX_DECOR, MAX_LAYOUT_FILES, createCanvasStore } from '../dist/modules/controls/canvas.js';
import { createSettingsStore, shellUrl } from '../dist/desktop/settings.js';
import {
  CELL, PANEL_IDS, autoLayout, buttonKey, canPlace, clampSize, cleanText, collisions, completeLayout, decorKind, defaultDeviceName, extent, findFree,
  findFreeBlock, fitWidth, isDeviceId, moveRect, newDecorId, newDeviceId, overlaps, placeNewButtons, pushDown, readingOrder, resizeBy, resizeRect, rotateLine, snap, tileFor,
  TOOLBAR, TOOLBAR_IN_W, toolbarSpot,
} from '../dist/modules/controls/ui/canvasLayout.js';
import { checkShapeGeometry, labelBox, occupiedOverlap, shapeMask } from '../dist/modules/controls/ui/shapeGeometry.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-canvas-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const opts = (dataRoot, controls = { driver: 'mock', enabled: true }) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls } },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
async function withApp(dataRoot, fn, controls) {
  const app = await startApp(opts(dataRoot, controls));
  try {
    await fn(`http://127.0.0.1:${app.port}/api/controls`, app);
  } finally {
    await app.stop();
  }
}
const DEV_A = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
const DEV_B = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';
const q = (device) => (device === undefined ? '' : `?device=${encodeURIComponent(device)}`);
const put = (base, device, body, raw) =>
  fetch(`${base}/canvas${q(device)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body) });
const getCanvas = async (base, device) => (await fetch(`${base}/canvas${q(device)}`)).json();
const del = (base, device) => fetch(`${base}/canvas${q(device)}`, { method: 'DELETE' });
const devices = async (base) => (await (await fetch(`${base}/canvas/devices`)).json()).devices;
const layoutsDir = (dataRoot) => join(dataRoot, 'controls', 'layouts');
const EMPTY = { version: 2, cell: 12, name: '', updatedAt: null, items: {}, decor: {}, hidden: [] };
const isIso = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;

test('Canvas: ohne Datei leer, gültiges PUT wird je Gerät gespeichert und überlebt den Neustart', async () => {
  const dataRoot = newRoot();
  const a = { version: 2, items: { 'landing-gear': { x: 20, y: 4, w: 16, h: 12 }, lights: { x: 0, y: 0, w: 8, h: 6 }, '@log': { x: 60, y: 0, w: 26, h: 40 } } };
  const b = { version: 2, items: { lights: { x: 100, y: 80, w: 40, h: 20 } } };
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await getCanvas(base, DEV_A), EMPTY);
    let r = await put(base, DEV_A, a);
    assert.equal(r.status, 200);
    const stored = await r.json();
    assert.ok(isIso(stored.updatedAt), 'Zeitpunkt vom Server');
    assert.deepEqual(stored, { ...a, cell: 12, name: '', decor: {}, hidden: [], updatedAt: stored.updatedAt });
    r = await put(base, DEV_B, b);
    assert.equal(r.status, 200);
    assert.deepEqual((await getCanvas(base, DEV_A)).items, a.items);
    assert.deepEqual((await getCanvas(base, DEV_B)).items, b.items);
  });
  const files = readdirSync(layoutsDir(dataRoot)).sort();
  assert.deepEqual(files, [`${DEV_A}-live.json`, `${DEV_B}-live.json`]);
  const onDisk = JSON.parse(readFileSync(join(layoutsDir(dataRoot), `${DEV_A}-live.json`), 'utf8'));
  assert.equal(onDisk.version, 2);
  assert.equal(onDisk.cell, 12);
  await withApp(dataRoot, async (base) => {
    assert.deepEqual((await getCanvas(base, DEV_A)).items, a.items);
    assert.deepEqual((await getCanvas(base, DEV_B)).items, b.items);
  });
});

test('Canvas: je Profil eigene Datei; Telemetrie-Panels nur, wenn es sie im Profil gibt', async () => {
  const dataRoot = newRoot();
  const live = { version: 2, items: { lights: { x: 2, y: 2, w: 16, h: 12 } } };
  await withApp(dataRoot, async (base) => {
    assert.equal((await put(base, DEV_A, live)).status, 200);
    // LIVE: Telemetrie aus, also gibt es "@ship" nicht
    const r = await put(base, DEV_A, { version: 2, items: { '@ship': { x: 0, y: 0, w: 40, h: 20 } } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /Unbekanntes Element "@ship"/);
  });
  // PTU (Telemetrie grpc): eigene Datei, Telemetrie und Schiff erlaubt
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 1, activeProfile: 'ptu' }));
  const ptu = { version: 2, items: { lights: { x: 0, y: 0, w: 16, h: 12 }, '@telemetry': { x: 18, y: 0, w: 60, h: 18 }, '@ship': { x: 18, y: 20, w: 60, h: 32 } } };
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await getCanvas(base, DEV_A), EMPTY, 'PTU startet leer');
    assert.equal((await put(base, DEV_A, ptu)).status, 200);
    assert.deepEqual((await getCanvas(base, DEV_A)).items, ptu.items);
  }, { driver: 'mock' });
  assert.deepEqual(JSON.parse(readFileSync(join(layoutsDir(dataRoot), `${DEV_A}-live.json`), 'utf8')).items, live.items);
  assert.deepEqual(JSON.parse(readFileSync(join(layoutsDir(dataRoot), `${DEV_A}-ptu.json`), 'utf8')).items, ptu.items);
});

test('Canvas: vorheriger Stand als .bak, kaputte Hauptdatei -> Sicherung, beide kaputt -> leer', async () => {
  const dataRoot = newRoot();
  const first = { version: 2, items: { lights: { x: 0, y: 0, w: 16, h: 12 } } };
  const second = { version: 2, items: { lights: { x: 40, y: 10, w: 16, h: 12 } } };
  const file = join(layoutsDir(dataRoot), `${DEV_A}-live.json`);
  await withApp(dataRoot, async (base) => {
    assert.equal((await put(base, DEV_A, first)).status, 200);
    assert.equal(existsSync(`${file}.bak`), false, 'erste Speicherung: noch nichts zu sichern');
    assert.equal((await put(base, DEV_A, second)).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(`${file}.bak`, 'utf8')).items, first.items);
    assert.equal(existsSync(`${file}.tmp`), false);
    // Hauptdatei kaputt: Sicherung gilt
    writeFileSync(file, '{kaputt');
    assert.deepEqual((await getCanvas(base, DEV_A)).items, first.items);
    // Speichern über eine kaputte Datei behält die gute Sicherung
    assert.equal((await put(base, DEV_A, second)).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(`${file}.bak`, 'utf8')).items, first.items);
    assert.deepEqual((await getCanvas(base, DEV_A)).items, second.items);
    // Falsche Version gilt ebenfalls als kaputt
    writeFileSync(file, JSON.stringify({ version: 3, items: {} }));
    assert.deepEqual((await getCanvas(base, DEV_A)).items, first.items);
    // Beide kaputt: automatische Anordnung (leer)
    writeFileSync(`${file}.bak`, 'nope');
    assert.deepEqual(await getCanvas(base, DEV_A), EMPTY);
  });
});

test('Canvas: beim Laden werden unbekannte IDs und ungültige Einträge ignoriert', async () => {
  const dataRoot = newRoot();
  mkdirSync(layoutsDir(dataRoot), { recursive: true });
  writeFileSync(
    join(layoutsDir(dataRoot), `${DEV_A}-live.json`),
    JSON.stringify({ version: 2, cell: 12, items: { lights: { x: 0, y: 0, w: 16, h: 12 }, 'alter-knopf': { x: 18, y: 0, w: 16, h: 12 }, quantum: { x: 4, y: 4, w: 16, h: 12 }, 'landing-gear': { x: 0, y: 20, w: 2, h: 2 } } }),
  );
  await withApp(dataRoot, async (base) => {
    assert.deepEqual((await getCanvas(base, DEV_A)).items, { lights: { x: 0, y: 0, w: 16, h: 12 } });
  });
});

test('Canvas: ungültige Geräte-IDs -> 400, das Dateisystem bleibt unberührt', async () => {
  const dataRoot = newRoot();
  const body = { version: 2, items: { lights: { x: 0, y: 0, w: 16, h: 12 } } };
  await withApp(dataRoot, async (base, app) => {
    const bad = [
      undefined, '', '../x', '..%2Fx', '../../core/settings', `${DEV_A}/../../x`, `../${DEV_A}`, DEV_A.toUpperCase(), `${DEV_A}x`,
      'a'.repeat(5000), 'con', 'nul', `${DEV_A}\u0000`, ' ' + DEV_A,
    ];
    for (const d of bad) {
      for (const r of [await put(base, d, body), await fetch(`${base}/canvas${q(d)}`)]) {
        assert.equal(r.status, 400, `device ${String(d).slice(0, 40)}`);
        assert.match((await r.json()).error, /Geräte-ID/);
      }
    }
    // doppelter Parameter (Array)
    const r = await fetch(`http://127.0.0.1:${app.port}/api/controls/canvas?device=${DEV_A}&device=${DEV_B}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(r.status, 400);
  });
  assert.equal(existsSync(layoutsDir(dataRoot)), false, 'kein Ordner angelegt');
  assert.deepEqual(readdirSync(join(dataRoot, 'controls')).filter((n) => n !== 'proto'), []);
});

test('Canvas: ungültige Daten -> 400 mit deutscher Meldung, nichts gespeichert', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    const btn = { x: 0, y: 0, w: 16, h: 12 };
    const v = (items, extra = {}) => ({ version: 2, items, ...extra });
    const bad = [
      ['unbekannte ID', v({ 'gibts-nicht': btn }), /Unbekanntes Element/],
      ['Überlappung', v({ lights: { x: 0, y: 0, w: 16, h: 12 }, 'landing-gear': { x: 14, y: 10, w: 16, h: 12 } }), /überlappt/],
      ['Überlappung mit Panel', v({ lights: btn, '@log': { x: 8, y: 0, w: 26, h: 20 } }), /überlappt/],
      ['alte Panel-ID ohne @', v({ log: { x: 40, y: 0, w: 26, h: 20 } }), /Unbekanntes Element "log"/],
      ['links raus', v({ lights: { x: -2, y: 0, w: 16, h: 12 } }), /links oder oberhalb/],
      ['oben raus', v({ lights: { x: 0, y: -6, w: 16, h: 12 } }), /links oder oberhalb/],
      ['rechts zu weit', v({ lights: { x: 786, y: 0, w: 16, h: 12 } }), /ragt über/],
      ['unten zu weit', v({ lights: { x: 0, y: 790, w: 16, h: 12 } }), /ragt über/],
      ['Button zu klein', v({ lights: { x: 0, y: 0, w: 7, h: 6 } }), /Button muss mindestens 8×6 Zellen \(96×72 px\)/],
      ['Button zu niedrig', v({ lights: { x: 0, y: 0, w: 8, h: 5 } }), /mindestens 8×6/],
      ['Panel zu klein', v({ '@log': { x: 0, y: 0, w: 15, h: 12 } }), /Panel muss mindestens 16×12 Zellen \(192×144 px\)/],
      ['zu groß', v({ '@log': { x: 0, y: 0, w: 161, h: 12 } }), /höchstens 160×120 Zellen \(1920×1440 px\)/],
      ['zu hoch', v({ lights: { x: 0, y: 0, w: 16, h: 121 } }), /höchstens 160×120/],
      ['Größe 0', v({ lights: { x: 0, y: 0, w: 0, h: 0 } }), /mindestens/],
      ['Kommazahl', v({ lights: { x: 0.5, y: 0, w: 16, h: 12 } }), /ganze Zahlen sein \(Raster 12 px\)/],
      ['String', v({ lights: { x: '0', y: 0, w: 8, h: 6 } }), /ganze Zahlen/],
      ['null', v({ lights: { x: null, y: 0, w: 8, h: 6 } }), /ganze Zahlen/],
      ['Position fehlt', v({ lights: { x: 0, y: 0, w: 8 } }), /ganze Zahlen/],
      ['Extra-Feld im Eintrag', v({ lights: { ...btn, z: 1 } }), /unbekannte Felder/],
      ['Extra-Feld oben', v({}, { foo: 1 }), /Unbekannte Felder/],
      ['version fehlt', { items: {} }, /version/],
      ['version falsch', { version: 3, items: {} }, /version muss 2 sein/],
      ['version als String', { version: '1', items: {} }, /version/],
      ['cell falsch', v({}, { cell: 32 }), /cell muss 12 sein/],
      ['items fehlt', { version: 2 }, /items/],
      ['items als Array', { version: 2, items: [] }, /items/],
      ['Eintrag kein Objekt', v({ lights: [0, 0, 8, 6] }), /Objekt/],
      ['Array statt Objekt', [], /Objekt/],
      ['updatedAt kommt nur vom Server', v({}, { updatedAt: new Date().toISOString() }), /Unbekannte Felder: updatedAt/],
      // lehnt schon der JSON-Parser von Fastify ab, Meldung trotzdem deutsch
      ['__proto__', null, /kein gültiges JSON/, '{"version":1,"items":{"__proto__":{"x":0,"y":0,"w":8,"h":6}}}'],
      ['kaputtes JSON', null, /kein gültiges JSON/, '{"version":1,'],
    ];
    for (const [name, body, re, raw] of bad) {
      const r = await put(base, DEV_A, body, raw);
      assert.equal(r.status, 400, name);
      assert.match((await r.json()).error, re, name);
    }
    // Zu viele Einträge
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`b${i}`, btn]));
    assert.equal((await put(base, DEV_A, { version: 2, items: many })).status, 400);
    // Zu großer Body
    const huge = await put(base, DEV_A, null, JSON.stringify({ version: 2, items: {}, pad: 'x'.repeat(70 * 1024) }));
    assert.equal(huge.status, 413);
    assert.match((await huge.json()).error, /zu groß/);
    assert.deepEqual(await getCanvas(base, DEV_A), EMPTY);
  });
  assert.equal(existsSync(join(layoutsDir(dataRoot), `${DEV_A}-live.json`)), false);
});

test('Canvas: Button-IDs wie log, ship oder @log sind erlaubt und kollidieren nicht mit den festen Elementen', async () => {
  const dataRoot = newRoot();
  const buttons = [
    { id: 'log', label: 'Log', key: 'l' },
    { id: 'ship', label: 'Schiff', key: 's' },
    { id: '@log', label: 'At-Log', key: 'a' },
  ];
  await withApp(dataRoot, async (base, app) => {
    const mods = await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
    assert.equal(mods.modules.find((m) => m.id === 'controls').state, 'running');
    const items = {
      log: { x: 0, y: 0, w: 16, h: 12 },
      ship: { x: 18, y: 0, w: 16, h: 12 },
      '@@log': { x: 36, y: 0, w: 16, h: 12 },
      '@log': { x: 54, y: 0, w: 26, h: 32 },
    };
    const r = await put(base, DEV_A, { version: 2, items });
    assert.equal(r.status, 200);
    assert.deepEqual((await getCanvas(base, DEV_A)).items, items);
    // "@ship" ist das Schiff-Panel (gibt es in LIVE nicht), nicht der Button "ship"
    assert.equal((await put(base, DEV_A, { version: 2, items: { '@ship': { x: 100, y: 0, w: 16, h: 12 } } })).status, 400);
  }, { driver: 'mock', enabled: true, buttons });
});

test('Canvas: höchstens MAX_LAYOUT_FILES Dateien, vorhandene Geräte dürfen weiter speichern', async () => {
  const dataRoot = newRoot();
  const dir = layoutsDir(dataRoot);
  mkdirSync(dir, { recursive: true });
  const lay = { version: 2, items: { lights: { x: 0, y: 0, w: 16, h: 12 } } };
  writeFileSync(join(dir, `${DEV_A}-live.json`), JSON.stringify(lay));
  for (let i = 1; i < MAX_LAYOUT_FILES; i++) writeFileSync(join(dir, `00000000-0000-4000-8000-${String(i).padStart(12, '0')}-live.json`), '{}');
  await withApp(dataRoot, async (base) => {
    const r = await put(base, DEV_B, lay);
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /Zu viele gespeicherte Anordnungen/);
    assert.equal(existsSync(join(dir, `${DEV_B}-live.json`)), false);
    assert.equal((await put(base, DEV_A, lay)).status, 200, 'vorhandenes Gerät');
  });
});

// ---- Reine Rechenfunktionen der Oberfläche ----
const els = (n, extra = ['log']) => [...Array.from({ length: n }, (_, i) => ({ id: `b${i}`, kind: 'button' })), ...extra.map((k) => ({ id: PANEL_IDS[k], kind: k }))];
const noOverlap = (layout) => {
  const list = [...layout.values()];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (overlaps(list[i], list[j])) return false;
  return true;
};

test('UI: Einrasten, Überlappung, Verschieben und Größe', () => {
  assert.equal(CELL, 12);
  assert.equal(snap(0), 0);
  assert.equal(snap(5), 0);
  assert.equal(snap(6), 1);
  assert.equal(snap(-5), 0);
  assert.equal(snap(-7), -1);
  assert.equal(snap(120), 10);
  assert.ok(Object.is(snap(-1), 0), 'kein -0');
  assert.ok(overlaps({ x: 0, y: 0, w: 8, h: 6 }, { x: 6, y: 4, w: 8, h: 6 }));
  assert.ok(!overlaps({ x: 0, y: 0, w: 8, h: 6 }, { x: 8, y: 0, w: 8, h: 6 }), 'Kanten berühren sich nur');
  assert.ok(!overlaps({ x: 0, y: 0, w: 8, h: 6 }, { x: 0, y: 6, w: 8, h: 6 }));
  const layout = new Map([['a', { x: 0, y: 0, w: 16, h: 12 }], ['b', { x: 20, y: 0, w: 16, h: 12 }]]);
  assert.deepEqual(collisions(layout, { x: 10, y: 10, w: 16, h: 12 }), ['a', 'b']);
  assert.deepEqual(collisions(layout, { x: 10, y: 10, w: 16, h: 12 }, 'a'), ['b']);
  // Verschieben: eingerastet, frei / überlappend / links raus
  const moved = moveRect(layout.get('a'), 4 * 24 + 5, 7 * 24 - 5);
  assert.deepEqual(moved, { x: 8, y: 14, w: 16, h: 12 });
  assert.ok(canPlace(layout, 'a', moved));
  assert.ok(!canPlace(layout, 'a', moveRect(layout.get('a'), 6 * 24, 0)), 'überlappt b');
  assert.ok(!canPlace(layout, 'a', moveRect(layout.get('a'), -24, 0)), 'links raus');
  assert.ok(!canPlace(layout, 'a', moveRect(layout.get('a'), 0, -24)), 'oben raus');
  assert.ok(!canPlace(layout, 'a', { x: 790, y: 0, w: 16, h: 12 }), 'rechts über 800');
  assert.ok(canPlace(layout, 'a', layout.get('a')), 'an der eigenen Stelle');
  // Größe: rechts, unten, Ecke; Grenzen je Art
  assert.deepEqual(resizeRect(layout.get('a'), 'button', 'e', 48, 500), { x: 0, y: 0, w: 20, h: 12 });
  assert.deepEqual(resizeRect(layout.get('a'), 'button', 's', 500, 48), { x: 0, y: 0, w: 16, h: 16 });
  assert.deepEqual(resizeRect(layout.get('a'), 'button', 'se', -24 * 10, -24 * 10), { x: 0, y: 0, w: 8, h: 6 }, 'Button min 8×6 (96 × 72 px)');
  assert.deepEqual(resizeRect({ x: 0, y: 0, w: 26, h: 32 }, 'log', 'se', -24 * 20, -24 * 20), { x: 0, y: 0, w: 16, h: 12 }, 'Panel min 16×12');
  assert.deepEqual(resizeRect({ x: 0, y: 0, w: 26, h: 32 }, 'ship', 'se', 24 * 200, 24 * 200), { x: 0, y: 0, w: 160, h: 120 }, 'max 160×120');
});

test('UI: automatische Anordnung füllt die Breite, Rückmeldung rechts oder darunter', () => {
  // 1920er Fenster: Fläche ca. 1640 px = 136 Zellen
  let l = autoLayout(els(6), 136);
  assert.ok(noOverlap(l));
  assert.deepEqual(l.get('b0'), { x: 0, y: 0, w: 16, h: 12 });
  assert.deepEqual(l.get('b1'), { x: 18, y: 0, w: 16, h: 12 }, '2 Zellen (24 px) Abstand');
  assert.deepEqual(l.get('b5'), { x: 90, y: 0, w: 16, h: 12 }, 'alle sechs in einer Reihe');
  assert.deepEqual(l.get('@log'), { x: 110, y: 0, w: 26, h: 32 }, 'Rückmeldung rechts, bündig');
  for (const p of l.values()) assert.ok(p.x + p.w <= 136);
  // schmal (Tablet hochkant): zwei Buttons je Reihe, Rückmeldung darunter
  l = autoLayout(els(5), 50);
  assert.ok(noOverlap(l));
  assert.deepEqual([l.get('b0').y, l.get('b1').y, l.get('b2').y], [0, 0, 14]);
  assert.equal(l.get('@log').x, 0);
  assert.equal(l.get('@log').y, 42);
  for (const p of l.values()) assert.ok(p.x + p.w <= 50);
  // mit Telemetrie (1920er Fenster): Buttons oben (ohne Scrollen sichtbar), darunter Instrumente und Schiff
  // nebeneinander, Rückmeldung rechts über die ganze Höhe
  l = autoLayout(els(4, ['log', 'telemetry', 'ship']), 136);
  assert.ok(noOverlap(l));
  assert.deepEqual(l.get('b0'), { x: 0, y: 0, w: 16, h: 12 });
  assert.deepEqual(l.get('@telemetry'), { x: 0, y: 14, w: 54, h: 40 });
  assert.deepEqual(l.get('@ship'), { x: 56, y: 14, w: 52, h: 40 });
  assert.deepEqual(l.get('@log'), { x: 110, y: 0, w: 26, h: 54 });
  // 1600er Fenster (110 Zellen): Buttons oben, Instrumente und Schiff noch nebeneinander
  l = autoLayout(els(4, ['log', 'telemetry', 'ship']), 110);
  assert.ok(noOverlap(l));
  assert.equal(l.get('b0').y, 0);
  assert.deepEqual(l.get('@telemetry'), { x: 0, y: 14, w: 40, h: 40 });
  assert.deepEqual(l.get('@ship'), { x: 42, y: 14, w: 40, h: 40 });
  for (const p of l.values()) assert.ok(p.x + p.w <= 110);
  // schmal: Buttons oben, Instrumente und Schiff untereinander
  l = autoLayout(els(4, ['log', 'telemetry', 'ship']), 80);
  assert.ok(noOverlap(l));
  assert.equal(l.get('b0').y, 0);
  assert.equal(l.get('@telemetry').x, 0);
  assert.equal(l.get('@ship').x, 0);
  assert.ok(l.get('@ship').y > l.get('@telemetry').y);
  for (const p of l.values()) assert.ok(p.x + p.w <= 80);
  // sehr viele Buttons: alles liegt in der Fläche, ohne Überlappung
  l = autoLayout(els(300), 136);
  assert.equal(l.size, 301);
  assert.ok(noOverlap(l));
  assert.ok([...l.values()].every((p) => p.x >= 0 && p.y >= 0 && p.x + p.w <= 800 && p.y + p.h <= 800));
});

test('UI: gespeicherte Anordnung + fehlende Elemente auf freie Plätze', () => {
  const elements = els(3);
  // nichts gespeichert -> automatische Anordnung
  assert.deepEqual(completeLayout(elements, {}, 136).layout, autoLayout(elements, 136));
  // b1 gespeichert, b0 fehlt (neu nach Update), veraltete/ungültige Einträge ignoriert
  const saved = {
    b1: { x: 0, y: 0, w: 16, h: 12 },
    '@log': { x: 60, y: 0, w: 26, h: 40 },
    log: { x: 100, y: 0, w: 26, h: 40 }, // ID ohne @ (kein Button dieses Namens): unbekannt
    alt: { x: 18, y: 0, w: 16, h: 12 },
    b2: { x: 0, y: 0, w: 16, h: 12 }, // überlappt b1
  };
  const l = completeLayout(elements, saved, 136).layout;
  assert.ok(noOverlap(l));
  assert.deepEqual(l.get('b1'), saved.b1);
  assert.deepEqual(l.get('@log'), saved['@log']);
  assert.equal(l.has('alt'), false);
  assert.equal(l.has('log'), false);
  assert.deepEqual(l.get('b0'), { x: 16, y: 0, w: 16, h: 12 }, 'erster freier Platz oben links');
  assert.deepEqual(l.get('b2'), { x: 34, y: 0, w: 16, h: 12 }, 'mehrere fehlende Buttons als Block (mit Abstand wie autoLayout)');
  // Einträge mit falscher Größe gelten als fehlend
  const l2 = completeLayout(elements, { b0: { x: 0, y: 0, w: 4, h: 4 }, b1: { x: 0, y: 0, w: 16, h: 12 } }, 136).layout;
  assert.deepEqual(l2.get('b0'), { x: 16, y: 0, w: 16, h: 12 });
  // findFree: Lücke zwischen zwei Elementen nutzen, sonst darunter
  const m = new Map([['a', { x: 0, y: 0, w: 16, h: 12 }], ['b', { x: 32, y: 0, w: 16, h: 12 }]]);
  assert.deepEqual(findFree(m, 16, 12, 48), { x: 16, y: 0, w: 16, h: 12 });
  assert.deepEqual(findFree(m, 18, 12, 48), { x: 0, y: 12, w: 18, h: 12 });
  assert.deepEqual(findFree(new Map(), 60, 12, 20), { x: 0, y: 0, w: 60, h: 12 }, 'breiter als die Fläche: ganz links');
  // Erst gerade Lagen (24-px-Raster, auch eine Reihe tiefer), dann jede Zelle: Eine feine Lücke (12 px) wird genutzt,
  // wenn im ganzen Suchbereich keine gerade Lage frei ist
  const odd = new Map([['a', { x: 0, y: 0, w: 17, h: 12 }], ['b', { x: 33, y: 0, w: 16, h: 12 }]]);
  assert.deepEqual(findFree(odd, 16, 12, 49), { x: 0, y: 12, w: 16, h: 12 }, 'gerade Lage darunter vor feiner Lücke');
  assert.deepEqual(findFree(odd, 16, 12, 49, 0, 0, null, null, { maxY: 12 }), { x: 17, y: 0, w: 16, h: 12 }, 'feine Lücke');
  assert.deepEqual(findFree(new Map([['a', { x: 0, y: 0, w: 17, h: 12 }]]), 16, 12, 49), { x: 18, y: 0, w: 16, h: 12 }, 'gerade Lage zuerst');
  // Mehrere neue Buttons als geschlossener Block, nicht einzeln in Lücken (keine Treppe)
  const gaps = new Map([['a', { x: 0, y: 0, w: 16, h: 12 }], ['b', { x: 40, y: 0, w: 16, h: 18 }], ['@log', { x: 80, y: 0, w: 26, h: 32 }]]);
  const block = findFreeBlock(gaps, 7, { w: 16, h: 12 }, 106, 0, 2);
  assert.equal(new Set(block.map((r) => r.y)).size, 2, 'zwei geschlossene Reihen');
  assert.ok(block.every((r) => collisions(gaps, { x: r.x - 2, y: r.y - 2, w: r.w + 4, h: r.h + 4 }).length === 0), 'Abstand zu allem');
  const placedAll = new Map([...gaps, ...block.map((r, i) => [`n${i}`, r])]);
  assert.ok(noOverlap(placedAll));
  assert.deepEqual(block.slice(0, 2).map((r) => r.x), [0, 18], 'Reihe von links, Abstand 2');
  // Alle Buttons neu (Vorlage ersetzt): wie autoLayout, wenn dort frei ist
  const fresh = els(4);
  const panelsOnly = new Map([['@log', autoLayout(fresh, 74).get('@log')]]);
  const btns = fresh.filter((e) => e.kind === 'button');
  const auto = autoLayout(fresh, 74);
  assert.deepEqual(placeNewButtons(panelsOnly, fresh, btns, 74, 0, 2), btns.map((e) => auto.get(e.id)));
  // Einer allein: nicht als Block (einzeln wie bisher)
  assert.equal(placeNewButtons(panelsOnly, fresh, btns.slice(0, 1), 74, 0, 2), null);
  // Lesereihenfolge
  assert.deepEqual(readingOrder(new Map([['c', { x: 0, y: 10, w: 2, h: 2 }], ['a', { x: 6, y: 0, w: 2, h: 2 }], ['b', { x: 0, y: 0, w: 2, h: 2 }]])), ['b', 'a', 'c']);
});

test('UI: Geräte-ID ist eine UUID, auch ohne crypto.randomUUID (http im Heimnetz)', () => {
  const id = newDeviceId();
  assert.ok(isDeviceId(id), id);
  const fallback = newDeviceId({ getRandomValues: (a) => globalThis.crypto.getRandomValues(a) });
  assert.ok(isDeviceId(fallback), fallback);
  assert.equal(fallback[14], '4', 'Version 4');
  assert.notEqual(newDeviceId(), newDeviceId());
  // Button-Schlüssel: nie gleich einem festen Element oder einem Gestaltungselement
  assert.equal(buttonKey('log'), 'log');
  assert.equal(buttonKey('@log'), '@@log');
  assert.equal(buttonKey('#h-abcdefgh'), '@#h-abcdefgh');
  for (const b of ['log', '@log', '@@log', 'ship', '@ship', '#h-abcdefgh', '#l-00000000']) {
    assert.ok(!Object.values(PANEL_IDS).includes(buttonKey(b)), b);
    assert.equal(decorKind(buttonKey(b)), null, b);
  }
  for (const bad of ['', '../x', id.toUpperCase(), `${id}x`, null, 5]) assert.equal(isDeviceId(bad), false);
});

// ---- Überschriften, Trennlinien, Gerätename ----
const H1 = '#h-start123';
const H2 = '#h-zz9zz9zz';
const L1 = '#l-line0001';
const L2 = '#l-line0002';

test('Canvas: Überschriften, Trennlinien und Name werden gespeichert und geprüft', async () => {
  const dataRoot = newRoot();
  const body = {
    version: 2,
    name: '  Tablet links  ',
    items: { lights: { x: 0, y: 4, w: 16, h: 12 } },
    decor: {
      [H1]: { x: 0, y: 0, w: 24, h: 4, text: '  Start & Landung  ' },
      [L1]: { x: 0, y: 18, w: 40, h: 2 },
      [L2]: { x: 42, y: 0, w: 2, h: 20 },
    },
  };
  await withApp(dataRoot, async (base) => {
    const r = await put(base, DEV_A, body);
    assert.equal(r.status, 200);
    const stored = await r.json();
    assert.equal(stored.name, 'Tablet links', 'Name getrimmt');
    assert.deepEqual(stored.decor, { ...body.decor, [H1]: { x: 0, y: 0, w: 24, h: 4, text: 'Start & Landung' } });
    const back = await getCanvas(base, DEV_A);
    assert.deepEqual(back.decor, stored.decor);
    assert.equal(back.name, 'Tablet links');
    assert.equal(back.updatedAt, stored.updatedAt);
    // Nur Gestaltungselemente, keine Buttons: erlaubt (die Oberfläche ordnet die Buttons dann automatisch an)
    assert.equal((await put(base, DEV_B, { version: 2, items: {}, decor: { [L1]: { x: 0, y: 0, w: 4, h: 2 } } })).status, 200);
    // Text ist reiner Text: HTML bleibt Text (die Oberfläche setzt ihn nie als HTML)
    const html = await put(base, DEV_B, { version: 2, items: {}, decor: { [H1]: { x: 0, y: 0, w: 8, h: 2, text: '<img src=x onerror=alert(1)>' } } });
    assert.equal(html.status, 200);
    assert.equal((await html.json()).decor[H1].text, '<img src=x onerror=alert(1)>');
  });
  const onDisk = JSON.parse(readFileSync(join(layoutsDir(dataRoot), `${DEV_A}-live.json`), 'utf8'));
  assert.equal(onDisk.name, 'Tablet links');
  assert.ok(isIso(onDisk.updatedAt));
  assert.equal(onDisk.decor[H1].text, 'Start & Landung');
});

test('Canvas: ungültige Überschriften, Trennlinien und Namen -> 400 mit deutscher Meldung', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    const btn = { lights: { x: 0, y: 0, w: 16, h: 12 } };
    const v = (decor, extra = {}) => ({ version: 2, items: btn, decor, ...extra });
    const h = (text, rect = { x: 0, y: 20, w: 20, h: 4 }) => ({ [H1]: { ...rect, text } });
    const bad = [
      ['Text zu lang', v(h('x'.repeat(61))), /höchstens 60 Zeichen/],
      ['Text leer', v(h('   ')), /darf nicht leer sein/],
      ['Text fehlt', v({ [H1]: { x: 0, y: 20, w: 20, h: 4 } }), /Text muss Text sein/],
      ['Text Zahl', v(h(5)), /Text muss Text sein/],
      ['Zeilenumbruch', v(h('Start\nLandung')), /Steuerzeichen/],
      ['Steuerzeichen', v(h('Start\u0007')), /Steuerzeichen/],
      ['Schreibrichtung', v(h('‮Landung')), /Steuerzeichen/],
      ['nur Nullbreite', v(h('\u200b\u200b')), /unsichtbaren Zeichen/],
      ['Richtungsmarken', v(h('A\u200fB\u061c')), /unsichtbaren Zeichen/],
      ['links-nach-rechts-Marke', v(h('A\u200eB')), /unsichtbaren Zeichen/],
      ['BOM', v(h('\ufeffStart')), /unsichtbaren Zeichen/],
      ['Wortverbinder', v(h('Start\u2060')), /unsichtbaren Zeichen/],
      ['einzelnes Surrogat', v(h('\ud800x')), /unsichtbaren Zeichen/],
      ['nur Akzente', v(h('\u0301\u0301')), /sichtbares Zeichen/],
      ['Akzent-Stapel', v(h('a' + '\u0301'.repeat(59))), /zu viele Akzente/],
      ['Name nur Nullbreite', v({}, { name: '\u200b' }), /Gerätename darf keine Steuerzeichen, unsichtbaren/],
      ['Überschrift zu hoch', v(h('A', { x: 0, y: 20, w: 20, h: 9 })), /Überschrift darf höchstens 160×8 Zellen \(1920×96 px\)/],
      ['Überschrift zu schmal', v(h('A', { x: 0, y: 20, w: 5, h: 2 })), /mindestens 6×2 Zellen \(72×24 px\)/],
      ['Linie 4 dick', v({ [L1]: { x: 0, y: 20, w: 20, h: 4 } }), /2 Zellen \(24 px\) dick/],
      ['Linie 1 dick', v({ [L1]: { x: 0, y: 20, w: 20, h: 1 } }), /2 Zellen \(24 px\) dick/],
      ['Linie zu kurz', v({ [L1]: { x: 0, y: 20, w: 3, h: 2 } }), /mindestens 4 Zellen \(48 px\) lang/],
      ['Linie mit Text', v({ [L1]: { x: 0, y: 20, w: 20, h: 2, text: 'x' } }), /unbekannte Felder text/],
      ['Extra-Feld', v({ [H1]: { x: 0, y: 20, w: 20, h: 4, text: 'A', color: 'red' } }), /unbekannte Felder color/],
      ['überlappt Button', v(h('A', { x: 8, y: 8, w: 20, h: 4 })), /Überschrift "#h-start123": überlappt/],
      ['überlappt Überschrift', v({ ...h('A'), [L1]: { x: 4, y: 22, w: 20, h: 2 } }), /Trennlinie "#l-line0001": überlappt/],
      ['falsches Präfix', v({ '#x-abcdefgh': { x: 0, y: 20, w: 8, h: 2 } }), /Ungültige ID/],
      ['Großbuchstaben', v({ '#h-ABCDEFGH': { x: 0, y: 20, w: 8, h: 2, text: 'A' } }), /Ungültige ID/],
      ['zu kurz', v({ '#h-abc': { x: 0, y: 20, w: 8, h: 2, text: 'A' } }), /Ungültige ID/],
      ['Button-ID in decor', v({ lights: { x: 0, y: 20, w: 8, h: 2 } }), /Ungültige ID/],
      ['Überschrift in items', { version: 2, items: { [H1]: { x: 0, y: 20, w: 8, h: 2 } } }, /Unbekanntes Element "#h-start123"/],
      ['decor als Array', v([]), /decor muss ein Objekt sein/],
      ['rechts raus', v({ [L1]: { x: 780, y: 20, w: 40, h: 2 } }), /ragt über/],
      ['Name zu lang', v({}, { name: 'n'.repeat(41) }), /Gerätename höchstens 40 Zeichen/],
      ['Name mit Umbruch', v({}, { name: 'PC\nlinks' }), /Gerätename darf keine Steuerzeichen/],
      ['Name Zahl', v({}, { name: 7 }), /Gerätename muss Text sein/],
    ];
    for (const [name, body, re] of bad) {
      const r = await put(base, DEV_A, body);
      assert.equal(r.status, 400, name);
      assert.match((await r.json()).error, re, name);
    }
    // Höchstzahl
    const many = Object.fromEntries(Array.from({ length: MAX_DECOR + 1 }, (_, i) => [`#l-${String(i).padStart(8, '0')}`, { x: 0, y: 20 + 2 * i, w: 4, h: 2 }]));
    const r = await put(base, DEV_A, v(many));
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, new RegExp(`Höchstens ${MAX_DECOR} Überschriften`));
    delete many[`#l-${String(MAX_DECOR).padStart(8, '0')}`];
    assert.equal((await put(base, DEV_A, v(many))).status, 200, `genau ${MAX_DECOR} erlaubt`);
    // Leerer Name ist erlaubt (unbenannt)
    assert.equal((await put(base, DEV_A, v({}, { name: '' }))).status, 200);
  });
});

test('Canvas: beim Laden fallen ungültige Gestaltungselemente still weg', async () => {
  const dataRoot = newRoot();
  mkdirSync(layoutsDir(dataRoot), { recursive: true });
  const decor = {
    [H1]: { x: 0, y: 14, w: 20, h: 4, text: 'Gut' },
    [H2]: { x: 0, y: 24, w: 20, h: 4, text: 'x'.repeat(80) }, // zu lang
    [L1]: { x: 0, y: 0, w: 20, h: 2 }, // überlappt den Button
    [L2]: { x: 0, y: 30, w: 6, h: 6 }, // zu dick
    '#q-12345678': { x: 0, y: 40, w: 8, h: 2 },
  };
  writeFileSync(
    join(layoutsDir(dataRoot), `${DEV_A}-live.json`),
    JSON.stringify({ version: 2, cell: 12, name: 'PC\u0000', updatedAt: 'gestern', items: { lights: { x: 0, y: 0, w: 16, h: 12 } }, decor }),
  );
  await withApp(dataRoot, async (base) => {
    const got = await getCanvas(base, DEV_A);
    assert.deepEqual(got.decor, { [H1]: decor[H1] });
    assert.equal(got.name, '', 'kaputter Name -> unbenannt');
    assert.equal(got.updatedAt, null, 'kaputter Zeitpunkt -> unbekannt');
  });
});

test('Canvas: Geräteliste des laufenden Profils (nur Name, Zeit, Anzahl), Löschen', async () => {
  const dataRoot = newRoot();
  const dir = layoutsDir(dataRoot);
  const DEV_C = '11111111-2222-4333-8444-555555555555';
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await devices(base), [], 'ohne Ordner leer');
    assert.equal((await put(base, DEV_A, { version: 2, name: 'PC (Desktop-App)', items: { lights: { x: 0, y: 0, w: 16, h: 12 } }, decor: { [H1]: { x: 0, y: 14, w: 10, h: 2, text: 'A' } } })).status, 200);
    await new Promise((r) => setTimeout(r, 15)); // anderer Zeitpunkt
    assert.equal((await put(base, DEV_B, { version: 2, name: 'Android-Handy', items: {} })).status, 200);
    // Fremde Dateien im Ordner stören nicht
    writeFileSync(join(dir, 'notizen.json'), '{}');
    writeFileSync(join(dir, `${DEV_C}-ptu.json`), JSON.stringify({ version: 2, items: {} }));
    writeFileSync(join(dir, `${DEV_C}-live.json.tmp`), JSON.stringify({ version: 2, items: {} }));
    writeFileSync(join(dir, `x${DEV_C}-live.json`), JSON.stringify({ version: 2, items: {} }));
    let list = await devices(base);
    assert.deepEqual(list.map((d) => Object.keys(d).sort()), [['device', 'items', 'name', 'updatedAt'], ['device', 'items', 'name', 'updatedAt']]);
    assert.deepEqual(list.map((d) => [d.device, d.name, d.items]), [[DEV_B, 'Android-Handy', 0], [DEV_A, 'PC (Desktop-App)', 2]], 'neueste zuerst, nur LIVE');
    assert.ok(list.every((d) => isIso(d.updatedAt)));
    // Kaputte Datei: Sicherung gilt auch in der Liste
    const fileA = join(dir, `${DEV_A}-live.json`);
    assert.equal((await put(base, DEV_A, { version: 2, name: 'PC neu', items: {} })).status, 200);
    writeFileSync(fileA, '{kaputt');
    list = await devices(base);
    assert.equal(list.find((d) => d.device === DEV_A).name, 'PC (Desktop-App)');

    // Löschen: Datei und Sicherung weg, nur im laufenden Profil
    let r = await del(base, DEV_A);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal(existsSync(fileA), false);
    assert.equal(existsSync(`${fileA}.bak`), false);
    assert.deepEqual((await devices(base)).map((d) => d.device), [DEV_B]);
    assert.deepEqual(await getCanvas(base, DEV_A), EMPTY);
    r = await del(base, DEV_A);
    assert.equal(r.status, 404);
    assert.match((await r.json()).error, /keine Anordnung gespeichert/);
    assert.equal((await del(base, DEV_C)).status, 404, 'PTU-Datei gehört nicht zum laufenden Profil');
    assert.ok(existsSync(join(dir, `${DEV_C}-ptu.json`)));
    for (const bad of [undefined, '', '../notizen', `${DEV_B}/../x`, DEV_B.toUpperCase()]) {
      r = await del(base, bad);
      assert.equal(r.status, 400, String(bad));
      assert.match((await r.json()).error, /Geräte-ID/);
    }
    assert.ok(existsSync(join(dir, 'notizen.json')));
    assert.ok(existsSync(join(dir, `${DEV_B}-live.json`)));
  });
});

test('Canvas: Geräteliste liest still (keine Warnungen je Aufruf) und zeigt auch Geräte, von denen nur die Sicherung da ist', () => {
  const dataDir = newRoot();
  const dir = join(dataDir, 'layouts');
  mkdirSync(dir, { recursive: true });
  const warnings = [];
  const store = createCanvasStore({ dataDir, profile: () => 'live', known: new Map([['lights', 'button']]), warn: (m) => warnings.push(m) });
  const DEV_C = '22222222-3333-4444-8555-666666666666';
  const DEV_D = '33333333-4444-4555-8666-777777777777';
  const good = { version: 2, name: 'Sicherung', items: { lights: { x: 0, y: 0, w: 16, h: 12 } } };
  writeFileSync(join(dir, `${DEV_C}-live.json`), JSON.stringify({ ...good, extra: 1 })); // unbrauchbar, ohne Sicherung
  writeFileSync(join(dir, `${DEV_D}-live.json.bak`), JSON.stringify(good)); // nur Sicherung
  for (let i = 0; i < 3; i++) {
    const list = store.devices();
    assert.deepEqual(list.map((d) => [d.device, d.name, d.items]).sort(), [[DEV_C, '', 0], [DEV_D, 'Sicherung', 1]]);
  }
  assert.deepEqual(warnings, [], 'Liste schreibt keine Warnungen');
  // Beim Laden des Geräts selbst wird weiter gewarnt
  store.get(DEV_C);
  assert.ok(warnings.length > 0);
  // Gerät nur mit Sicherung lässt sich löschen und verschwindet aus der Liste
  assert.equal(store.remove(DEV_D), true);
  assert.equal(existsSync(join(dir, `${DEV_D}-live.json.bak`)), false);
  assert.deepEqual(store.devices().map((d) => d.device), [DEV_C]);
});

test('Canvas: Übernehmen = Anordnung eines anderen Geräts lesen; Ergebnis passt zu den eigenen Elementen', async () => {
  const dataRoot = newRoot();
  const other = {
    version: 2,
    items: { lights: { x: 60, y: 0, w: 16, h: 12 }, '@log': { x: 80, y: 0, w: 26, h: 40 } },
    decor: { [H1]: { x: 0, y: 0, w: 40, h: 4, text: 'Lichter' }, [L1]: { x: 60, y: 14, w: 16, h: 2 } },
  };
  await withApp(dataRoot, async (base) => {
    assert.equal((await put(base, DEV_A, other)).status, 200);
    const got = await getCanvas(base, DEV_A);
    // Dieses Gerät kennt einen Button mehr und "lights" nicht mehr: unbekannte fallen weg, fehlende rücken nach
    const elements = [{ id: 'quantum', kind: 'button' }, { id: 'gear', kind: 'button' }, { id: '@log', kind: 'log' }];
    const { layout, texts } = completeLayout(elements, got.items, 40, got.decor);
    assert.ok(noOverlap(layout));
    assert.equal(layout.has('lights'), false);
    assert.deepEqual(layout.get('@log'), other.items['@log']);
    assert.deepEqual(layout.get(H1), { x: 0, y: 0, w: 40, h: 4 });
    assert.deepEqual(layout.get(L1), { x: 60, y: 14, w: 16, h: 2 });
    assert.equal(texts.get(H1), 'Lichter');
    assert.ok(layout.has('quantum') && layout.has('gear'));
    // Das Ergebnis lässt sich für das eigene Gerät speichern (wie "Fertig")
    const items = {};
    const decor = {};
    for (const [id, p] of layout) {
      if (decorKind(id) === 'heading') decor[id] = { ...p, text: texts.get(id) };
      else if (decorKind(id)) decor[id] = p;
      else if (id !== 'quantum' && id !== 'gear') items[id] = p; // diese Buttons gibt es auf dem Server nicht
    }
    assert.equal((await put(base, DEV_B, { version: 2, items, decor })).status, 200);
  });
});

// ---- Desktop-App: feste Geräte-Kennung ----
test('Desktop: feste Geräte-Kennung in desktop.json, übersteht Neustart, kaputte wird ersetzt; Adresse mit device', () => {
  const dir = newRoot();
  const file = join(dir, 'desktop.json');
  const first = createSettingsStore(file);
  const id = first.get().deviceId;
  assert.ok(isDeviceId(id), id);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).deviceId, id, 'sofort gespeichert');
  first.update({ alwaysOnTop: true });
  const again = createSettingsStore(file);
  assert.equal(again.get().deviceId, id, 'gleiche Kennung nach Neustart');
  assert.equal(again.get().alwaysOnTop, true);
  // Kennung in einer alten oder kaputten Datei: neu erzeugt, Rest bleibt
  writeFileSync(file, JSON.stringify({ overlay: true, deviceId: '../../etc' }));
  const fixed = createSettingsStore(file);
  assert.ok(isDeviceId(fixed.get().deviceId));
  assert.notEqual(fixed.get().deviceId, '../../etc');
  assert.equal(fixed.get().overlay, true);
  // Adresse des Fensters
  assert.equal(shellUrl(3000, 'abc', id), `http://127.0.0.1:3000/?token=abc&device=${id}`);
  assert.equal(shellUrl(3001, '', id), `http://127.0.0.1:3001/?device=${id}`);
  assert.equal(shellUrl(3002, 'a b&c', 'kaputt'), 'http://127.0.0.1:3002/?token=a+b%26c', 'ungültige Kennung fällt weg');
  assert.equal(shellUrl(3003, '', ''), 'http://127.0.0.1:3003/');
});

// ---- Reine Rechenfunktionen: Handy, Gestaltungselemente, An Breite anpassen ----
test('UI: Handy-Anordnung mit zwei Buttons je Reihe, Panels über die volle Breite', () => {
  assert.deepEqual(tileFor(136), { w: 16, h: 12 });
  assert.deepEqual(tileFor(34), { w: 16, h: 12 });
  assert.deepEqual(tileFor(28), { w: 12, h: 10 }, '390er Handy: 28 Zellen');
  assert.deepEqual(tileFor(26), { w: 12, h: 10 }, '360er Handy: 26 Zellen');
  for (const c of [26, 28, 30, 32]) {
    const l = autoLayout(els(5, ['log', 'telemetry', 'ship']), c);
    assert.ok(noOverlap(l), `${c}`);
    assert.deepEqual([l.get('b0').y, l.get('b1').y, l.get('b2').y], [0, 0, 12], `${c}: zwei je Reihe`);
    assert.ok(l.get('b1').x + l.get('b1').w <= c);
    for (const p of l.values()) assert.ok(p.x + p.w <= c, `${c}: nichts ragt rechts heraus`);
    assert.equal(l.get('@telemetry').w, c);
    assert.equal(l.get('@ship').w, c);
    assert.ok(l.get('@log').w >= 16);
  }
  // sehr schmal: ein Button je Reihe, Mindestgröße
  const tiny = autoLayout(els(3), 16);
  assert.ok(noOverlap(tiny));
  assert.deepEqual(tiny.get('b0'), { x: 0, y: 0, w: 8, h: 10 });
});

test('UI: Gestaltungselemente (IDs, Texte, Linie drehen und verlängern)', () => {
  const fakeCrypto = { getRandomValues: (a) => a.fill(250) };
  assert.equal(newDecorId('heading', fakeCrypto), '#h-' + 'abcdefghijklmnopqrstuvwxyz0123456789'[250 % 36].repeat(8));
  for (let i = 0; i < 50; i++) {
    assert.equal(decorKind(newDecorId('heading')), 'heading');
    assert.equal(decorKind(newDecorId('line')), 'line');
  }
  for (const bad of ['#h-abc', '#H-abcdefgh', '#x-abcdefgh', 'h-abcdefgh', '#h-abcdefghi', '@log']) assert.equal(decorKind(bad), null, bad);
  assert.equal(cleanText('  Start & Landung ', 60), 'Start & Landung');
  assert.equal(cleanText('Zeile\neins', 60), 'Zeile eins', 'Umbrüche aus dem Einfügen werden Leerzeichen');
  assert.deepEqual(cleanText('', 60), { error: 'Bitte einen Text eingeben.' });
  assert.deepEqual(cleanText('x'.repeat(61), 60), { error: 'Höchstens 60 Zeichen.' });
  const invisible = { error: 'Steuerzeichen und unsichtbare Zeichen sind nicht erlaubt.' };
  assert.deepEqual(cleanText('a‮b', 60), invisible);
  for (const t of ['\u200b\u200b', 'A\u200fB', 'A\u200eB', 'A\u061cB', '\ufeffA', 'A\u2060', '\ud800x', 'A\u00adB']) assert.deepEqual(cleanText(t, 60), invisible, JSON.stringify(t));
  // Wie Leerraum aussehende Zeichen und Tag-Zeichen; ZWJ nur innerhalb eines Emojis
  for (const t of ['\u3164', '\u2800', '\u115f\u1160', '\uffa0', 'A\u{E0041}', 'A\u200dB']) assert.deepEqual(cleanText(t, 60), invisible, JSON.stringify(t));
  assert.equal(cleanText('\u{1F468}\u200d\u{1F469}\u200d\u{1F467} Crew', 60), '\u{1F468}\u200d\u{1F469}\u200d\u{1F467} Crew');
  assert.deepEqual(cleanText('\u0301', 60), { error: 'Bitte mindestens ein sichtbares Zeichen eingeben.' });
  assert.deepEqual(cleanText('a' + '\u0301'.repeat(4), 60), { error: 'Zu viele Akzente auf einem Zeichen.' });
  assert.equal(cleanText('Ặ Tiếng Việt · ★ 1', 60), 'Ặ Tiếng Việt · ★ 1', 'normale Akzente und Zeichen bleiben');
  assert.equal(cleanText('😀'.repeat(60), 60), '😀'.repeat(60), 'Zeichen, nicht UTF-16-Einheiten');
  // Linie: Richtung bleibt beim Verlängern, Drehen tauscht
  const hl = { x: 4, y: 6, w: 20, h: 2 };
  assert.deepEqual(resizeRect(hl, 'line', 'e', 24 * 4, 24 * 9), { x: 4, y: 6, w: 28, h: 2 });
  assert.deepEqual(resizeRect(hl, 'line', 'e', -24 * 20, 0), { x: 4, y: 6, w: 4, h: 2 }, 'mindestens 2 lang');
  assert.deepEqual(resizeBy(hl, 'line', 0, 3), hl, 'Umschalt+Pfeil nach unten macht eine waagerechte Linie nicht dicker');
  const vl = rotateLine(hl);
  assert.deepEqual(vl, { x: 4, y: 6, w: 2, h: 20 });
  assert.deepEqual(resizeRect(vl, 'line', 's', 0, -24 * 20), { x: 4, y: 6, w: 2, h: 4 }, 'senkrecht bleibt senkrecht');
  assert.deepEqual(rotateLine({ x: 0, y: 0, w: 160, h: 2 }), { x: 0, y: 0, w: 2, h: 120 }, 'Grenzen beim Drehen');
  assert.deepEqual(clampSize('line', 1, 1), { w: 4, h: 2 });
  assert.deepEqual(clampSize('heading', 1, 9), { w: 6, h: 8 });
  // completeLayout: Gestaltungselemente, die etwas überdecken, fallen weg; Buttons bekommen dann freie Plätze
  const elements = els(2);
  const { layout, texts } = completeLayout(elements, { b0: { x: 0, y: 4, w: 16, h: 12 } }, 40, {
    [H1]: { x: 0, y: 0, w: 24, h: 4, text: 'Oben' },
    [H2]: { x: 4, y: 6, w: 8, h: 2, text: 'Überdeckt b0' },
    [L1]: { x: 0, y: 16, w: 0, h: 2 },
  });
  assert.ok(noOverlap(layout));
  assert.deepEqual([...texts], [[H1, 'Oben']]);
  assert.equal(layout.has(H2), false);
  assert.equal(layout.has(L1), false);
  assert.ok(layout.has('b1') && layout.has('@log'));
  // nur Gestaltungselemente gespeichert (z. B. nach „Alles löschen“): Sie bleiben alle, die automatische Anordnung rückt
  // als Block so weit nach unten, bis sie mit Abstand frei liegt (die Überschrift fällt nicht auf b0 weg)
  const deco = { [H1]: { x: 0, y: 0, w: 8, h: 2, text: 'A' }, [L1]: { x: 0, y: 60, w: 8, h: 2 } };
  const auto = completeLayout(elements, {}, 40, deco).layout;
  assert.ok(noOverlap(auto));
  assert.ok(auto.has(H1) && auto.has(L1));
  const plain = autoLayout(elements, 40);
  const dy = auto.get('b0').y - plain.get('b0').y;
  assert.ok(dy >= 2, `Block versetzt (${dy})`);
  for (const [id, p] of plain) assert.deepEqual(auto.get(id), { ...p, y: p.y + dy }, id);
});

/** Paare, die sich ohne Abstand berühren (Kante an Kante); only: nur diese IDs zählen. */
const touching = (layout, only = () => true) => {
  const list = [...layout].filter(([id]) => only(id));
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i][1];
      const b = list[j][1];
      if (overlaps({ x: a.x - 1, y: a.y - 1, w: a.w + 2, h: a.h + 2 }, b)) n++;
    }
  }
  return n;
};

test('UI: An Breite anpassen und Überlappungen nach unten auflösen', () => {
  const kinds = { '@log': 'log', [L1]: 'line', [L2]: 'line', [H1]: 'heading' };
  const kindOf = (id) => kinds[id] ?? 'button';
  // 1920er Anordnung (136 Zellen) auf ein 1600er Fenster (110 Zellen)
  const wide = autoLayout(els(6), 136);
  wide.set(H1, { x: 0, y: 60, w: 60, h: 4 });
  wide.set(L1, { x: 0, y: 66, w: 136, h: 2 });
  wide.set(L2, { x: 80, y: 40, w: 2, h: 18 });
  const fit = fitWidth(wide, kindOf, 110);
  assert.ok(noOverlap(fit));
  assert.equal(extent(fit).w, 110, 'bündig am rechten Rand');
  assert.deepEqual(fit.get('@log'), { x: 90, y: 0, w: 20, h: 32 }, 'mitgestaucht');
  assert.equal(touching(fit, (id) => kindOf(id) === 'button'), 0, 'Buttons behalten Abstand');
  assert.deepEqual(fit.get(L1), { x: 0, y: 66, w: 110, h: 2 }, 'Linie über die volle Breite');
  assert.equal(fit.get(L2).w, 2, 'senkrechte Linie bleibt 2 breit');
  assert.equal(fit.get(L2).h, 18);
  for (const [id, p] of fit) assert.equal(p.h, wide.get(id).h, `${id}: Höhe bleibt`);
  // Strecken (Handy-Anordnung auf ein breites Fenster)
  const phone = autoLayout(els(4), 28);
  const grown = fitWidth(phone, kindOf, 84);
  assert.ok(noOverlap(grown));
  assert.equal(extent(grown).w, 84);
  assert.deepEqual(grown.get('b1'), { x: 40, y: 0, w: 38, h: 10 });
  assert.equal(touching(grown), 0);
  // Stark stauchen (PC aufs Handy): neu anordnen statt Treppe, zwei Buttons je Reihe mit Abstand, nichts ragt heraus
  const squeezed = fitWidth(autoLayout(els(6), 136), kindOf, 28);
  assert.ok(noOverlap(squeezed));
  for (const p of squeezed.values()) assert.ok(p.x + p.w <= 28 && p.w >= 8);
  assert.equal(touching(squeezed), 0);
  // Mäßig stauchen: Lücken bleiben, auch wenn Mindestgrößen etwas nach unten schieben
  const mid = fitWidth(autoLayout(els(8, ['log', 'telemetry', 'ship']), 134), (id) => ({ '@log': 'log', '@telemetry': 'telemetry', '@ship': 'ship' })[id] ?? 'button', 60);
  assert.ok(noOverlap(mid));
  assert.equal(touching(mid), 0);
  assert.ok(extent(mid).w <= 60);
  // pushDown: jedes Element bleibt, wenn dort frei ist, sonst direkt unter das störende
  const crowded = new Map([['a', { x: 0, y: 0, w: 16, h: 12 }], ['b', { x: 8, y: 4, w: 16, h: 12 }], ['c', { x: 8, y: 6, w: 8, h: 6 }], ['d', { x: 40, y: 0, w: 8, h: 6 }]]);
  const pushed = pushDown(crowded);
  assert.ok(noOverlap(pushed));
  assert.deepEqual(pushed.get('a'), { x: 0, y: 0, w: 16, h: 12 });
  assert.deepEqual(pushed.get('b'), { x: 8, y: 12, w: 16, h: 12 });
  assert.deepEqual(pushed.get('c'), { x: 8, y: 24, w: 8, h: 6 });
  assert.deepEqual(pushed.get('d'), { x: 40, y: 0, w: 8, h: 6 });
  // ganz unten kein Platz mehr: erster freier Platz
  const bottom = pushDown(new Map([['a', { x: 0, y: 680, w: 16, h: 120 }], ['b', { x: 0, y: 682, w: 16, h: 120 }]]), 80);
  assert.ok(noOverlap(bottom));
  assert.ok([...bottom.values()].every((p) => p.y + p.h <= 800));
  // leere Anordnung
  assert.deepEqual(fitWidth(new Map(), kindOf, 80), new Map());
});

test('UI: An Breite anpassen nach Übernahme einer PC-Anordnung aufs Handy (neu anordnen)', () => {
  const kinds = { '@log': 'log', '@telemetry': 'telemetry', '@ship': 'ship', [H1]: 'heading', [L1]: 'line', [L2]: 'line' };
  const kindOf = (id) => kinds[id] ?? 'button';
  const pc = autoLayout(els(8, ['log', 'telemetry', 'ship']), 134);
  // Überschrift über den Buttons, Linie unter der ersten Reihe, senkrechte Linie zwischen Instrumenten und Schiff
  for (const [id, p] of pc) pc.set(id, { ...p, y: p.y + 6 });
  pc.set(H1, { x: 0, y: 0, w: 40, h: 4 });
  pc.set(L1, { x: 0, y: 18, w: 106, h: 2 });
  pc.set(L2, { x: 52, y: 34, w: 2, h: 20 });
  assert.ok(noOverlap(pc));
  for (const cols of [26, 28, 32, 60]) {
    const fit = fitWidth(pc, kindOf, cols);
    assert.equal(fit.size, pc.size, `${cols}: nichts verloren`);
    assert.ok(noOverlap(fit), `${cols}: keine Überlappung`);
    assert.ok(extent(fit).w <= cols, `${cols}: passt in die Breite`);
    assert.equal(touching(fit), 0, `${cols}: alles mit Abstand`);
  }
  const fit = fitWidth(pc, kindOf, 28);
  // Überschrift zuerst über die ganze Breite, dann zwei Buttons je Reihe in der alten Reihenfolge, Panels danach
  assert.deepEqual(fit.get(H1), { x: 0, y: 0, w: 28, h: 4 });
  assert.deepEqual(fit.get('b0'), { x: 0, y: 6, w: 12, h: 10 });
  assert.deepEqual(fit.get('b1'), { x: 14, y: 6, w: 12, h: 10 });
  assert.deepEqual(fit.get('b2'), { x: 0, y: 18, w: 12, h: 10 });
  assert.equal(fit.get(L1).w, 28, 'waagerechte Linie über die ganze Breite');
  assert.deepEqual([fit.get(L2).w, fit.get(L2).h], [2, 20], 'senkrechte Linie behält ihre Länge');
  const lastButton = Math.max(...[...fit].filter(([id]) => kindOf(id) === 'button').map(([, p]) => p.y));
  for (const id of ['@log', '@telemetry', '@ship']) assert.ok(fit.get(id).y > lastButton, `${id} unter den Buttons`);
  assert.deepEqual(fit.get('@log'), { x: 0, y: fit.get('@log').y, w: 26, h: 32 }, 'Panels in Standardgröße statt PC-Höhe');
  // Reihenfolge der Buttons bleibt
  const order = readingOrder(new Map([...fit].filter(([id]) => kindOf(id) === 'button')));
  assert.deepEqual(order, ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7']);
});

test('UI: Gerätename aus dem User-Agent', () => {
  const ua = {
    electron: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) black-halo-tool/0.3.6 Chrome/140.0 Electron/38.0.0 Safari/537.36',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
    androidTab: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  };
  assert.equal(defaultDeviceName(ua.electron), 'PC (Desktop-App)');
  assert.equal(defaultDeviceName(ua.android), 'Android-Handy');
  assert.equal(defaultDeviceName(ua.androidTab), 'Android-Tablet');
  assert.equal(defaultDeviceName(ua.iphone), 'iPhone');
  assert.equal(defaultDeviceName(ua.ipad, 5), 'iPad', 'iPadOS meldet sich als Mac, hat aber Touch');
  assert.equal(defaultDeviceName(ua.ipad, 0), 'Mac (Browser)');
  assert.equal(defaultDeviceName(ua.win), 'PC (Browser)');
  assert.equal(defaultDeviceName(''), 'Gerät');
  for (const n of Object.values(ua).map((u) => defaultDeviceName(u))) assert.equal(typeof cleanText(n, 40), 'string', n);
});

// ---- „Alles löschen“: Panels in hidden, leere Arbeitsfläche ----

test('Canvas: „Alles löschen“ – leere Anordnung mit allen Buttons und Panels in hidden wird gespeichert und unverändert geladen', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    const buttons = (await (await fetch(`${base}/buttons`)).json()).buttons.map((b) => buttonKey(b.id));
    assert.ok(buttons.length > 2);
    const body = { version: 2, name: 'Handy', items: {}, decor: {}, hidden: [...buttons, '@log'] };
    let r = await put(base, DEV_A, body);
    assert.equal(r.status, 200);
    const stored = await r.json();
    assert.deepEqual({ ...stored, updatedAt: null }, { ...body, cell: 12, updatedAt: null });
    // Laden (nachsichtig) macht daraus nicht wieder die Standardanordnung
    assert.deepEqual(await getCanvas(base, DEV_A), stored);
    // Nur das Panel ausgeblendet, Buttons an ihrem Platz
    r = await put(base, DEV_A, { version: 2, items: { lights: { x: 0, y: 0, w: 16, h: 12 } }, hidden: ['@log'] });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).hidden, ['@log']);
    // Panels in hidden: nur bekannte (LIVE ohne Telemetrie kennt kein "@ship"), nicht zugleich mit Position, nicht doppelt
    const bad = [
      [{ hidden: ['@ship'] }, /Unbekanntes Element "@ship" in hidden/],
      [{ hidden: ['@telemetry'] }, /Unbekanntes Element "@telemetry" in hidden/],
      [{ hidden: ['@log'], items: { '@log': { x: 0, y: 0, w: 26, h: 32 } } }, /Element "@log": ist auf diesem Gerät ausgeblendet/],
      [{ hidden: ['@log', '@log'] }, /"@log" ist doppelt ausgeblendet/],
    ];
    for (const [extra, re] of bad) {
      r = await put(base, DEV_A, { version: 2, items: {}, ...extra });
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.match((await r.json()).error, re);
    }
    assert.deepEqual((await getCanvas(base, DEV_A)).hidden, ['@log'], 'unverändert');
  });
  // Datei mit Panels in hidden, die es nicht (mehr) gibt: beim Laden still weg, bekannte bleiben
  const file = join(layoutsDir(dataRoot), `${DEV_A}-live.json`);
  writeFileSync(file, JSON.stringify({ version: 2, items: {}, hidden: ['@ship', '@log', '@telemetry', 'lights'] }));
  await withApp(dataRoot, async (base) => {
    assert.deepEqual((await getCanvas(base, DEV_A)).hidden, ['@log', 'lights']);
  });
});

test('UI: leere Arbeitsfläche bleibt leer, ein später neuer Button erscheint allein', () => {
  // Alles ausgeblendet: keine Elemente, nichts gespeichert -> leer (keine Standardanordnung)
  assert.equal(completeLayout([], {}, 40).layout.size, 0);
  assert.equal(autoLayout([], 40).size, 0);
  // Danach auf einem anderen Gerät angelegt: nur dieser Button, oben links
  const l = completeLayout([{ id: 'neu', kind: 'button' }], {}, 40).layout;
  assert.deepEqual([...l], [['neu', { x: 0, y: 0, w: 16, h: 12 }]]);
  // Überschrift auf sonst leerer Fläche bleibt erhalten
  const h = completeLayout([], {}, 40, { '#h-abcdefgh': { x: 4, y: 6, w: 24, h: 4, text: 'Leer' } });
  assert.deepEqual([...h.layout.keys()], ['#h-abcdefgh']);
});

// ---- Schwebende Werkzeugleiste (toolbarSpot) ----

/** Belegte Zellen der Leiste (Rechteck auf ganze Zellen nach außen gerundet). */
const toolCells = (t) => {
  const x = Math.floor(t.x + 1e-9);
  const y = Math.floor(t.y + 1e-9);
  return { x, y, w: Math.ceil(t.x + t.w - 1e-9) - x, h: Math.ceil(t.y + t.h - 1e-9) - y };
};
/** Andere Elemente, deren belegte Zellen die Leiste schneidet. */
const toolHits = (layout, id, t, occ) => collisions(layout, toolCells(t), id, { occ, self: null });
const HOUSE = checkShapeGeometry({ name: 'Haus', points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }] }).shape;

test('UI: Werkzeugleiste – innen, außen auf freien Zellen, sonst kompakt innen', () => {
  const spot = (layout, id, opts = {}, occ = null) => toolbarSpot(layout, id, occ, { cols: 80, ...opts });
  assert.deepEqual(TOOLBAR, { w: 8, h: 4 });
  assert.equal(TOOLBAR_IN_W, 12);
  // Großer Button: innen oben rechts (verdeckt nie etwas, liegt auf dem eigenen Element)
  const big = new Map([['a', { x: 4, y: 6, w: 16, h: 12 }]]);
  assert.deepEqual(spot(big, 'a'), { mode: 'in', dir: 'h', x: 12, y: 6, w: 8, h: 4 });
  // Schmaler Button: außen unten (rechtsbündig), sonst oben, rechts, links
  const small = { x: 8, y: 8, w: TOOLBAR_IN_W - 2, h: 6 };
  assert.deepEqual(spot(new Map([['a', small]]), 'a'), { mode: 'below', dir: 'h', x: 10, y: 14, w: 8, h: 4 });
  const blockBelow = new Map([['a', small], ['u', { x: 0, y: 14, w: 24, h: 6 }]]);
  assert.equal(spot(blockBelow, 'a').mode, 'above');
  const blockAbove = new Map([...blockBelow, ['o', { x: 0, y: 0, w: 24, h: 8 }]]);
  assert.deepEqual(spot(blockAbove, 'a'), { mode: 'right', dir: 'h', x: 18, y: 8, w: 8, h: 4 });
  const blockRight = new Map([...blockAbove, ['r', { x: 18, y: 8, w: 8, h: 6 }]]);
  assert.deepEqual(spot(blockRight, 'a'), { mode: 'left', dir: 'h', x: 0, y: 8, w: 8, h: 4 });
  // Links kein Platz (Rand der Fläche): kompakt innen oben rechts, 4 × 2 Zellen
  const atEdge = new Map([...blockRight].map(([id, r]) => [id, id === 'a' ? { ...r, x: 0 } : id === 'r' ? { ...r, x: 10 } : r]));
  assert.deepEqual(spot(atEdge, 'a'), { mode: 'compact', dir: 'h', x: 6, y: 8, w: 4, h: 2 });
  // Rechts nur bis zur sichtbaren bzw. genutzten Breite (kein seitliches Überbreit am Handy)
  const right = new Map([['a', { x: 20, y: 0, w: 8, h: 6 }], ['u', { x: 0, y: 6, w: 28, h: 6 }]]);
  assert.equal(spot(right, 'a', { cols: 28 }).mode, 'left');
  assert.equal(spot(right, 'a', { cols: 36 }).mode, 'right');
  // Trennlinien: waagerecht außen; senkrecht ringsum belegt -> 2 × 4 unter dem Griff, Länge 4 -> über dem Griff
  const hline = new Map([['#l-aaaaaaaa', { x: 0, y: 0, w: 4, h: 2 }], ['x', { x: 0, y: 2, w: 12, h: 6 }], ['y', { x: 4, y: 0, w: 8, h: 2 }]]);
  assert.deepEqual(spot(hline, '#l-aaaaaaaa'), { mode: 'compact', dir: 'h', x: 0, y: 0, w: 4, h: 2 });
  const vline = (h) => new Map([['#l-bbbbbbbb', { x: 0, y: 0, w: 2, h }], ['x', { x: 2, y: 0, w: 12, h: 16 }], ['y', { x: 0, y: h, w: 12, h: 6 }]]);
  assert.deepEqual(spot(vline(10), '#l-bbbbbbbb'), { mode: 'compact', dir: 'v', x: 0, y: 2, w: 2, h: 4 });
  assert.deepEqual(spot(vline(4), '#l-bbbbbbbb'), { mode: 'compact', dir: 'v', x: 0, y: 0, w: 2, h: 4 });
  // Überschrift 24 × 4: innen
  assert.equal(spot(new Map([['#h-cccccccc', { x: 0, y: 0, w: 24, h: 4 }]]), '#h-cccccccc').mode, 'in');
  // Unbekannte ID
  assert.equal(spot(big, 'gibtsnicht'), null);
});

test('UI: Werkzeugleiste – Fall „Lichter“ in der Aussparung einer eigenen Form über „Scan-Modus“', () => {
  // Haus 28 × 20: Aussparung unten links 8 × 8 Zellen; „Lichter“ (8 × 6) liegt darin, „Scan-Modus“ direkt darunter.
  // Früher stand die Leiste unter „Lichter“ auf „Scan-Modus“ (Klick dort hätte das falsche Element getroffen).
  const occ = (id, w, h) => (id === 'house' ? shapeMask(HOUSE, w, h) : null);
  const layout = new Map([['house', { x: 0, y: 0, w: 28, h: 20 }], ['lights', { x: 0, y: 14, w: 8, h: 6 }], ['scan', { x: 0, y: 20, w: 16, h: 12 }]]);
  assert.equal(collisions(layout, layout.get('lights'), 'lights', { occ }).length, 0, 'Lichter passt in die Aussparung');
  const t = toolbarSpot(layout, 'lights', occ, { cols: 32 });
  assert.deepEqual(t, { mode: 'compact', dir: 'h', x: 4, y: 14, w: 4, h: 2 }, 'kompakt innen, nicht auf Scan-Modus');
  assert.deepEqual(toolHits(layout, 'lights', t, occ), []);
  // Breiter Bildschirm ändert nichts: rechts ist das Haus, links der Rand
  assert.equal(toolbarSpot(layout, 'lights', occ, { cols: 160 }).mode, 'compact');
  // Die Form selbst: innen im Beschriftungsfeld (nie in der Aussparung)
  const lb = labelBox(HOUSE, 28, 20);
  const th = toolbarSpot(layout, 'house', occ, { cols: 32, inner: lb });
  assert.equal(th.mode, 'in');
  assert.ok(th.x >= lb.x && th.y >= lb.y && th.x + th.w <= lb.x + lb.w && th.y + th.h <= lb.y + lb.h, 'im Beschriftungsfeld');
  assert.deepEqual(toolHits(layout, 'house', th, occ), []);
  // „Scan-Modus“ 16 × 12: innen
  assert.equal(toolbarSpot(layout, 'scan', occ, { cols: 32 }).mode, 'in');
});

test('UI: Werkzeugleiste – Zufallstest: verdeckt nie eine belegte Zelle eines anderen Elements, bleibt in der Fläche', () => {
  let seed = 7;
  const rnd = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const shapes = { house: HOUSE };
  const modes = new Set();
  for (let round = 0; round < 400; round++) {
    const cols = 2 * (8 + rnd(40));
    const layout = new Map();
    const kinds = new Map();
    const shapeOf = new Map();
    const occ = (id, w, h) => (shapeOf.has(id) ? shapeMask(shapeOf.get(id), w, h) : null);
    const n = 1 + rnd(14);
    for (let i = 0; i < n; i++) {
      const kind = ['button', 'button', 'custom', 'heading', 'line', 'line'][rnd(6)];
      const id = kind === 'heading' ? `#h-${String(i).padStart(8, '0')}` : kind === 'line' ? `#l-${String(i).padStart(8, '0')}` : `k${i}`;
      let size;
      // Größen wie in 0.3.9, auf das 12-px-Raster verdoppelt, dazu ungerade Größen (nur mit 12 px möglich)
      const odd = rnd(3) === 0 ? 1 : 0;
      if (kind === 'line') size = rnd(2) ? { w: 4 + 2 * rnd(10) + odd, h: 2 } : { w: 2, h: 4 + 2 * rnd(8) + odd };
      else if (kind === 'heading') size = { w: 6 + 2 * rnd(12) + odd, h: 2 + 2 * rnd(3) };
      else if (kind === 'custom') size = { w: 12 + 2 * rnd(12) + odd, h: 8 + 2 * rnd(8) + odd };
      else size = { w: 8 + 2 * rnd(8) + odd, h: 6 + 2 * rnd(5) + odd };
      if (kind === 'custom') shapeOf.set(id, shapes.house);
      const spot = findFree(layout, size.w, size.h, Math.max(cols, size.w), 2 * rnd(6) + odd, 0, occ, id);
      if (!spot) continue;
      layout.set(id, spot);
      kinds.set(id, kind);
    }
    for (const [id, p] of layout) {
      const inner = shapeOf.has(id) ? labelBox(shapeOf.get(id), p.w, p.h) : null;
      const t = toolbarSpot(layout, id, occ, { cols, inner });
      modes.add(t.mode);
      assert.deepEqual(toolHits(layout, id, t, occ), [], `Runde ${round}: Leiste von ${id} (${t.mode}) verdeckt etwas`);
      assert.ok(t.x >= 0 && t.y >= 0, `Runde ${round}: ${id} links/oben in der Fläche`);
      if (!['in', 'compact'].includes(t.mode)) {
        assert.ok(t.x + t.w <= Math.max(cols, extent(layout).w), `Runde ${round}: ${id} nicht breiter als die Fläche`);
      } else {
        // innen: im eigenen Rechteck (eigene Form: auf eigenen Zellen, siehe toolHits mit der Maske der anderen)
        assert.ok(t.x >= p.x && t.y >= p.y && t.x + t.w <= p.x + p.w + 1e-9 && t.y + t.h <= p.y + p.h + 1e-9, `Runde ${round}: ${id} innen`);
        if (shapeOf.has(id)) {
          const c = toolCells(t);
          const own = occupiedOverlap(p, null, c, null) && !occupiedOverlap({ x: c.x - p.x, y: c.y - p.y, w: c.w, h: c.h }, null, { x: 0, y: 0, w: p.w, h: p.h }, (() => {
            const m = shapeMask(shapeOf.get(id), p.w, p.h);
            return m.map((v) => 1 - v); // freie Zellen der Form
          })());
          assert.ok(own, `Runde ${round}: Leiste von ${id} liegt in der Aussparung`);
        }
      }
    }
  }
  for (const m of ['in', 'below', 'above', 'right', 'left', 'compact']) assert.ok(modes.has(m), `Modus ${m} kam im Zufallstest vor`);
});
