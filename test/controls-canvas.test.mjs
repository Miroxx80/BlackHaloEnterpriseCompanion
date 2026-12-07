// Freie Anordnung der Controls-Seite: GET/PUT /api/controls/canvas je Gerät und Profil, strenge Prüfung,
// Sicherung (.bak), Schutz vor Pfad-Tricks; dazu die reinen Rechenfunktionen der Oberfläche.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { MAX_LAYOUT_FILES } from '../dist/modules/controls/canvas.js';
import {
  CELL, PANEL_IDS, autoLayout, buttonKey, canPlace, collisions, completeLayout, findFree, isDeviceId, moveRect, newDeviceId, overlaps, readingOrder, resizeRect, snap,
} from '../dist/modules/controls/ui/canvasLayout.js';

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
const layoutsDir = (dataRoot) => join(dataRoot, 'controls', 'layouts');
const EMPTY = { version: 1, cell: 24, items: {} };

test('Canvas: ohne Datei leer, gültiges PUT wird je Gerät gespeichert und überlebt den Neustart', async () => {
  const dataRoot = newRoot();
  const a = { version: 1, items: { 'landing-gear': { x: 10, y: 2, w: 8, h: 6 }, lights: { x: 0, y: 0, w: 4, h: 3 }, '@log': { x: 30, y: 0, w: 13, h: 20 } } };
  const b = { version: 1, items: { lights: { x: 50, y: 40, w: 20, h: 10 } } };
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await getCanvas(base, DEV_A), EMPTY);
    let r = await put(base, DEV_A, a);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ...a, cell: 24 });
    r = await put(base, DEV_B, b);
    assert.equal(r.status, 200);
    assert.deepEqual((await getCanvas(base, DEV_A)).items, a.items);
    assert.deepEqual((await getCanvas(base, DEV_B)).items, b.items);
  });
  const files = readdirSync(layoutsDir(dataRoot)).sort();
  assert.deepEqual(files, [`${DEV_A}-live.json`, `${DEV_B}-live.json`]);
  const onDisk = JSON.parse(readFileSync(join(layoutsDir(dataRoot), `${DEV_A}-live.json`), 'utf8'));
  assert.equal(onDisk.version, 1);
  await withApp(dataRoot, async (base) => {
    assert.deepEqual((await getCanvas(base, DEV_A)).items, a.items);
    assert.deepEqual((await getCanvas(base, DEV_B)).items, b.items);
  });
});

test('Canvas: je Profil eigene Datei; Telemetrie-Panels nur, wenn es sie im Profil gibt', async () => {
  const dataRoot = newRoot();
  const live = { version: 1, items: { lights: { x: 1, y: 1, w: 8, h: 6 } } };
  await withApp(dataRoot, async (base) => {
    assert.equal((await put(base, DEV_A, live)).status, 200);
    // LIVE: Telemetrie aus, also gibt es "@ship" nicht
    const r = await put(base, DEV_A, { version: 1, items: { '@ship': { x: 0, y: 0, w: 20, h: 10 } } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /Unbekanntes Element "@ship"/);
  });
  // PTU (Telemetrie grpc): eigene Datei, Telemetrie und Schiff erlaubt
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 1, activeProfile: 'ptu' }));
  const ptu = { version: 1, items: { lights: { x: 0, y: 0, w: 8, h: 6 }, '@telemetry': { x: 9, y: 0, w: 30, h: 9 }, '@ship': { x: 9, y: 10, w: 30, h: 16 } } };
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
  const first = { version: 1, items: { lights: { x: 0, y: 0, w: 8, h: 6 } } };
  const second = { version: 1, items: { lights: { x: 20, y: 5, w: 8, h: 6 } } };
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
    writeFileSync(file, JSON.stringify({ version: 2, items: {} }));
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
    JSON.stringify({ version: 1, cell: 24, items: { lights: { x: 0, y: 0, w: 8, h: 6 }, 'alter-knopf': { x: 9, y: 0, w: 8, h: 6 }, quantum: { x: 2, y: 2, w: 8, h: 6 }, 'landing-gear': { x: 0, y: 10, w: 1, h: 1 } } }),
  );
  await withApp(dataRoot, async (base) => {
    assert.deepEqual((await getCanvas(base, DEV_A)).items, { lights: { x: 0, y: 0, w: 8, h: 6 } });
  });
});

test('Canvas: ungültige Geräte-IDs -> 400, das Dateisystem bleibt unberührt', async () => {
  const dataRoot = newRoot();
  const body = { version: 1, items: { lights: { x: 0, y: 0, w: 8, h: 6 } } };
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
    const btn = { x: 0, y: 0, w: 8, h: 6 };
    const v = (items, extra = {}) => ({ version: 1, items, ...extra });
    const bad = [
      ['unbekannte ID', v({ 'gibts-nicht': btn }), /Unbekanntes Element/],
      ['Überlappung', v({ lights: { x: 0, y: 0, w: 8, h: 6 }, 'landing-gear': { x: 7, y: 5, w: 8, h: 6 } }), /überlappt/],
      ['Überlappung mit Panel', v({ lights: btn, '@log': { x: 4, y: 0, w: 13, h: 10 } }), /überlappt/],
      ['alte Panel-ID ohne @', v({ log: { x: 20, y: 0, w: 13, h: 10 } }), /Unbekanntes Element "log"/],
      ['links raus', v({ lights: { x: -1, y: 0, w: 8, h: 6 } }), /links oder oberhalb/],
      ['oben raus', v({ lights: { x: 0, y: -3, w: 8, h: 6 } }), /links oder oberhalb/],
      ['rechts zu weit', v({ lights: { x: 393, y: 0, w: 8, h: 6 } }), /ragt über/],
      ['unten zu weit', v({ lights: { x: 0, y: 395, w: 8, h: 6 } }), /ragt über/],
      ['Button zu klein', v({ lights: { x: 0, y: 0, w: 3, h: 3 } }), /mindestens 4×3/],
      ['Button zu niedrig', v({ lights: { x: 0, y: 0, w: 4, h: 2 } }), /mindestens 4×3/],
      ['Panel zu klein', v({ '@log': { x: 0, y: 0, w: 7, h: 6 } }), /mindestens 8×6/],
      ['zu groß', v({ '@log': { x: 0, y: 0, w: 81, h: 6 } }), /höchstens 80×60/],
      ['zu hoch', v({ lights: { x: 0, y: 0, w: 8, h: 61 } }), /höchstens 80×60/],
      ['Größe 0', v({ lights: { x: 0, y: 0, w: 0, h: 0 } }), /mindestens/],
      ['Kommazahl', v({ lights: { x: 0.5, y: 0, w: 8, h: 6 } }), /ganze Zahlen/],
      ['String', v({ lights: { x: '0', y: 0, w: 8, h: 6 } }), /ganze Zahlen/],
      ['null', v({ lights: { x: null, y: 0, w: 8, h: 6 } }), /ganze Zahlen/],
      ['Position fehlt', v({ lights: { x: 0, y: 0, w: 8 } }), /ganze Zahlen/],
      ['Extra-Feld im Eintrag', v({ lights: { ...btn, z: 1 } }), /unbekannte Felder/],
      ['Extra-Feld oben', v({}, { foo: 1 }), /Unbekannte Felder/],
      ['version fehlt', { items: {} }, /version/],
      ['version falsch', { version: 2, items: {} }, /version/],
      ['version als String', { version: '1', items: {} }, /version/],
      ['cell falsch', v({}, { cell: 32 }), /cell/],
      ['items fehlt', { version: 1 }, /items/],
      ['items als Array', { version: 1, items: [] }, /items/],
      ['Eintrag kein Objekt', v({ lights: [0, 0, 8, 6] }), /Objekt/],
      ['Array statt Objekt', [], /Objekt/],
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
    assert.equal((await put(base, DEV_A, { version: 1, items: many })).status, 400);
    // Zu großer Body
    const huge = await put(base, DEV_A, null, JSON.stringify({ version: 1, items: {}, pad: 'x'.repeat(70 * 1024) }));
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
      log: { x: 0, y: 0, w: 8, h: 6 },
      ship: { x: 9, y: 0, w: 8, h: 6 },
      '@@log': { x: 18, y: 0, w: 8, h: 6 },
      '@log': { x: 27, y: 0, w: 13, h: 16 },
    };
    const r = await put(base, DEV_A, { version: 1, items });
    assert.equal(r.status, 200);
    assert.deepEqual((await getCanvas(base, DEV_A)).items, items);
    // "@ship" ist das Schiff-Panel (gibt es in LIVE nicht), nicht der Button "ship"
    assert.equal((await put(base, DEV_A, { version: 1, items: { '@ship': { x: 50, y: 0, w: 8, h: 6 } } })).status, 400);
  }, { driver: 'mock', enabled: true, buttons });
});

test('Canvas: höchstens MAX_LAYOUT_FILES Dateien, vorhandene Geräte dürfen weiter speichern', async () => {
  const dataRoot = newRoot();
  const dir = layoutsDir(dataRoot);
  mkdirSync(dir, { recursive: true });
  const lay = { version: 1, items: { lights: { x: 0, y: 0, w: 8, h: 6 } } };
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
  assert.equal(CELL, 24);
  assert.equal(snap(0), 0);
  assert.equal(snap(11), 0);
  assert.equal(snap(12), 1);
  assert.equal(snap(-11), 0);
  assert.equal(snap(-13), -1);
  assert.equal(snap(240), 10);
  assert.ok(Object.is(snap(-1), 0), 'kein -0');
  assert.ok(overlaps({ x: 0, y: 0, w: 4, h: 3 }, { x: 3, y: 2, w: 4, h: 3 }));
  assert.ok(!overlaps({ x: 0, y: 0, w: 4, h: 3 }, { x: 4, y: 0, w: 4, h: 3 }), 'Kanten berühren sich nur');
  assert.ok(!overlaps({ x: 0, y: 0, w: 4, h: 3 }, { x: 0, y: 3, w: 4, h: 3 }));
  const layout = new Map([['a', { x: 0, y: 0, w: 8, h: 6 }], ['b', { x: 10, y: 0, w: 8, h: 6 }]]);
  assert.deepEqual(collisions(layout, { x: 5, y: 5, w: 8, h: 6 }), ['a', 'b']);
  assert.deepEqual(collisions(layout, { x: 5, y: 5, w: 8, h: 6 }, 'a'), ['b']);
  // Verschieben: eingerastet, frei / überlappend / links raus
  const moved = moveRect(layout.get('a'), 4 * 24 + 5, 7 * 24 - 5);
  assert.deepEqual(moved, { x: 4, y: 7, w: 8, h: 6 });
  assert.ok(canPlace(layout, 'a', moved));
  assert.ok(!canPlace(layout, 'a', moveRect(layout.get('a'), 6 * 24, 0)), 'überlappt b');
  assert.ok(!canPlace(layout, 'a', moveRect(layout.get('a'), -24, 0)), 'links raus');
  assert.ok(!canPlace(layout, 'a', moveRect(layout.get('a'), 0, -24)), 'oben raus');
  assert.ok(!canPlace(layout, 'a', { x: 395, y: 0, w: 8, h: 6 }), 'rechts über 400');
  assert.ok(canPlace(layout, 'a', layout.get('a')), 'an der eigenen Stelle');
  // Größe: rechts, unten, Ecke; Grenzen je Art
  assert.deepEqual(resizeRect(layout.get('a'), 'button', 'e', 48, 500), { x: 0, y: 0, w: 10, h: 6 });
  assert.deepEqual(resizeRect(layout.get('a'), 'button', 's', 500, 48), { x: 0, y: 0, w: 8, h: 8 });
  assert.deepEqual(resizeRect(layout.get('a'), 'button', 'se', -24 * 10, -24 * 10), { x: 0, y: 0, w: 4, h: 3 }, 'Button min 4×3');
  assert.deepEqual(resizeRect({ x: 0, y: 0, w: 13, h: 16 }, 'log', 'se', -24 * 20, -24 * 20), { x: 0, y: 0, w: 8, h: 6 }, 'Panel min 8×6');
  assert.deepEqual(resizeRect({ x: 0, y: 0, w: 13, h: 16 }, 'ship', 'se', 24 * 200, 24 * 200), { x: 0, y: 0, w: 80, h: 60 }, 'max 80×60');
});

test('UI: automatische Anordnung füllt die Breite, Rückmeldung rechts oder darunter', () => {
  // 1920er Fenster: Fläche ca. 1640 px = 68 Zellen
  let l = autoLayout(els(6), 68);
  assert.ok(noOverlap(l));
  assert.deepEqual(l.get('b0'), { x: 0, y: 0, w: 8, h: 6 });
  assert.deepEqual(l.get('b1'), { x: 9, y: 0, w: 8, h: 6 }, '1 Zelle Abstand');
  assert.deepEqual(l.get('b5'), { x: 45, y: 0, w: 8, h: 6 }, 'alle sechs in einer Reihe');
  assert.deepEqual(l.get('@log'), { x: 55, y: 0, w: 13, h: 16 }, 'Rückmeldung rechts, bündig');
  for (const p of l.values()) assert.ok(p.x + p.w <= 68);
  // schmal (Tablet hochkant): zwei Buttons je Reihe, Rückmeldung darunter
  l = autoLayout(els(5), 25);
  assert.ok(noOverlap(l));
  assert.deepEqual([l.get('b0').y, l.get('b1').y, l.get('b2').y], [0, 0, 7]);
  assert.equal(l.get('@log').x, 0);
  assert.equal(l.get('@log').y, 21);
  for (const p of l.values()) assert.ok(p.x + p.w <= 25);
  // mit Telemetrie (1920er Fenster): Buttons oben (ohne Scrollen sichtbar), darunter Instrumente und Schiff
  // nebeneinander, Rückmeldung rechts über die ganze Höhe
  l = autoLayout(els(4, ['log', 'telemetry', 'ship']), 68);
  assert.ok(noOverlap(l));
  assert.deepEqual(l.get('b0'), { x: 0, y: 0, w: 8, h: 6 });
  assert.deepEqual(l.get('@telemetry'), { x: 0, y: 7, w: 27, h: 20 });
  assert.deepEqual(l.get('@ship'), { x: 28, y: 7, w: 26, h: 20 });
  assert.deepEqual(l.get('@log'), { x: 55, y: 0, w: 13, h: 27 });
  // 1600er Fenster (55 Zellen): Buttons oben, Instrumente und Schiff noch nebeneinander
  l = autoLayout(els(4, ['log', 'telemetry', 'ship']), 55);
  assert.ok(noOverlap(l));
  assert.equal(l.get('b0').y, 0);
  assert.deepEqual(l.get('@telemetry'), { x: 0, y: 7, w: 20, h: 20 });
  assert.deepEqual(l.get('@ship'), { x: 21, y: 7, w: 20, h: 20 });
  for (const p of l.values()) assert.ok(p.x + p.w <= 55);
  // schmal: Buttons oben, Instrumente und Schiff untereinander
  l = autoLayout(els(4, ['log', 'telemetry', 'ship']), 40);
  assert.ok(noOverlap(l));
  assert.equal(l.get('b0').y, 0);
  assert.equal(l.get('@telemetry').x, 0);
  assert.equal(l.get('@ship').x, 0);
  assert.ok(l.get('@ship').y > l.get('@telemetry').y);
  for (const p of l.values()) assert.ok(p.x + p.w <= 40);
  // sehr viele Buttons: alles liegt in der Fläche, ohne Überlappung
  l = autoLayout(els(300), 68);
  assert.equal(l.size, 301);
  assert.ok(noOverlap(l));
  assert.ok([...l.values()].every((p) => p.x >= 0 && p.y >= 0 && p.x + p.w <= 400 && p.y + p.h <= 400));
});

test('UI: gespeicherte Anordnung + fehlende Elemente auf freie Plätze', () => {
  const elements = els(3);
  // nichts gespeichert -> automatische Anordnung
  assert.deepEqual(completeLayout(elements, {}, 68), autoLayout(elements, 68));
  // b1 gespeichert, b0 fehlt (neu nach Update), veraltete/ungültige Einträge ignoriert
  const saved = {
    b1: { x: 0, y: 0, w: 8, h: 6 },
    '@log': { x: 30, y: 0, w: 13, h: 20 },
    log: { x: 50, y: 0, w: 13, h: 20 }, // alte ID ohne @ (Testversion): unbekannt
    alt: { x: 9, y: 0, w: 8, h: 6 },
    b2: { x: 0, y: 0, w: 8, h: 6 }, // überlappt b1
  };
  const l = completeLayout(elements, saved, 68);
  assert.ok(noOverlap(l));
  assert.deepEqual(l.get('b1'), saved.b1);
  assert.deepEqual(l.get('@log'), saved['@log']);
  assert.equal(l.has('alt'), false);
  assert.equal(l.has('log'), false);
  assert.deepEqual(l.get('b0'), { x: 8, y: 0, w: 8, h: 6 }, 'erster freier Platz oben links');
  assert.deepEqual(l.get('b2'), { x: 16, y: 0, w: 8, h: 6 });
  // Einträge mit falscher Größe gelten als fehlend
  const l2 = completeLayout(elements, { b0: { x: 0, y: 0, w: 2, h: 2 }, b1: { x: 0, y: 0, w: 8, h: 6 } }, 68);
  assert.deepEqual(l2.get('b0'), { x: 8, y: 0, w: 8, h: 6 });
  // findFree: Lücke zwischen zwei Elementen nutzen, sonst darunter
  const m = new Map([['a', { x: 0, y: 0, w: 8, h: 6 }], ['b', { x: 16, y: 0, w: 8, h: 6 }]]);
  assert.deepEqual(findFree(m, 8, 6, 24), { x: 8, y: 0, w: 8, h: 6 });
  assert.deepEqual(findFree(m, 9, 6, 24), { x: 0, y: 6, w: 9, h: 6 });
  assert.deepEqual(findFree(new Map(), 30, 6, 10), { x: 0, y: 0, w: 30, h: 6 }, 'breiter als die Fläche: ganz links');
  // Lesereihenfolge
  assert.deepEqual(readingOrder(new Map([['c', { x: 0, y: 5, w: 1, h: 1 }], ['a', { x: 3, y: 0, w: 1, h: 1 }], ['b', { x: 0, y: 0, w: 1, h: 1 }]])), ['b', 'a', 'c']);
});

test('UI: Geräte-ID ist eine UUID, auch ohne crypto.randomUUID (http im Heimnetz)', () => {
  const id = newDeviceId();
  assert.ok(isDeviceId(id), id);
  const fallback = newDeviceId({ getRandomValues: (a) => globalThis.crypto.getRandomValues(a) });
  assert.ok(isDeviceId(fallback), fallback);
  assert.equal(fallback[14], '4', 'Version 4');
  assert.notEqual(newDeviceId(), newDeviceId());
  // Button-Schlüssel: nie gleich einem festen Element
  assert.equal(buttonKey('log'), 'log');
  assert.equal(buttonKey('@log'), '@@log');
  for (const b of ['log', '@log', '@@log', 'ship', '@ship']) assert.ok(!Object.values(PANEL_IDS).includes(buttonKey(b)), b);
  for (const bad of ['', '../x', id.toUpperCase(), `${id}x`, null, 5]) assert.equal(isDeviceId(bad), false);
});
