// Freie Anordnung der Controls (Testversion): GET/PUT /api/controls/grid, je Profil gespeichert, strenge Prüfung.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { completeLayout, moveItem, nextSize } from '../dist/modules/controls/ui/gridLayout.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-grid-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const opts = (dataRoot) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true } } },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
async function withApp(dataRoot, fn) {
  const app = await startApp(opts(dataRoot));
  try {
    await fn(`http://127.0.0.1:${app.port}/api/controls`, app);
  } finally {
    await app.stop();
  }
}
const put = (base, body, raw) =>
  fetch(`${base}/grid`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body) });
const getGrid = async (base) => (await fetch(`${base}/grid`)).json();
const ids = async (base) => (await (await fetch(`${base}/buttons`)).json()).buttons.map((b) => b.id);

test('Grid: ohne Datei leer, gültiges PUT wird gespeichert und überlebt den Neustart', async () => {
  const dataRoot = newRoot();
  const layout = { cols: 6, items: { 'landing-gear': { x: 3, y: 1, w: 2, h: 2 }, lights: { x: 0, y: 0, w: 1, h: 1 } } };
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await getGrid(base), { cols: 6, items: {} });
    const r = await put(base, layout);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), layout);
    assert.deepEqual(await getGrid(base), layout);
  });
  assert.ok(existsSync(join(dataRoot, 'controls', 'grid-live.json')));
  assert.equal(existsSync(join(dataRoot, 'controls', 'grid-ptu.json')), false);
  assert.equal(existsSync(join(dataRoot, 'controls', 'grid-live.json.tmp')), false);
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await getGrid(base), layout);
  });
});

test('Grid: je Profil eigene Datei (PTU), veraltete IDs in der Datei werden ignoriert', async () => {
  const dataRoot = newRoot();
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 1, activeProfile: 'ptu' }));
  mkdirSync(join(dataRoot, 'controls'), { recursive: true });
  writeFileSync(join(dataRoot, 'controls', 'grid-live.json'), JSON.stringify({ cols: 6, items: { lights: { x: 5, y: 5, w: 1, h: 1 } } }));
  writeFileSync(join(dataRoot, 'controls', 'grid-ptu.json'), JSON.stringify({ cols: 6, items: { lights: { x: 2, y: 0, w: 1, h: 1 }, 'gibts-nicht': { x: 0, y: 0, w: 1, h: 1 } } }));
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await getGrid(base), { cols: 6, items: { lights: { x: 2, y: 0, w: 1, h: 1 } } });
    assert.equal((await put(base, { cols: 6, items: { lights: { x: 5, y: 0, w: 1, h: 1 } } })).status, 200);
  });
  assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'controls', 'grid-ptu.json'), 'utf8')).items, { lights: { x: 5, y: 0, w: 1, h: 1 } });
  assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'controls', 'grid-live.json'), 'utf8')).items, { lights: { x: 5, y: 5, w: 1, h: 1 } });
});

test('Grid: kaputte Datei -> leer (automatische Anordnung)', async () => {
  const dataRoot = newRoot();
  mkdirSync(join(dataRoot, 'controls'), { recursive: true });
  writeFileSync(join(dataRoot, 'controls', 'grid-live.json'), '{kaputt');
  await withApp(dataRoot, async (base) => {
    assert.deepEqual(await getGrid(base), { cols: 6, items: {} });
  });
});

test('Grid: ungültige Daten -> 400 mit deutscher Meldung, nichts gespeichert', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    const ok = { x: 0, y: 0, w: 1, h: 1 };
    const bad = [
      ['unbekannte ID', { items: { 'gibts-nicht': ok } }, /Unbekannter Button/],
      ['Überlappung', { items: { lights: { x: 0, y: 0, w: 2, h: 2 }, 'landing-gear': { x: 1, y: 1, w: 1, h: 1 } } }, /überlappt/],
      ['rechts raus', { items: { lights: { x: 5, y: 0, w: 2, h: 1 } } }, /außerhalb/],
      ['negativ', { items: { lights: { x: -1, y: 0, w: 1, h: 1 } } }, /außerhalb/],
      ['Zeile zu groß', { items: { lights: { x: 0, y: 200, w: 1, h: 1 } } }, /Zeile/],
      ['zu breit', { items: { lights: { x: 0, y: 0, w: 4, h: 1 } } }, /Breite und Höhe/],
      ['Größe 0', { items: { lights: { x: 0, y: 0, w: 1, h: 0 } } }, /Breite und Höhe/],
      ['Kommazahl', { items: { lights: { x: 0.5, y: 0, w: 1, h: 1 } } }, /ganze Zahlen/],
      ['String', { items: { lights: { x: '0', y: 0, w: 1, h: 1 } } }, /ganze Zahlen/],
      ['Position fehlt', { items: { lights: { x: 0, y: 0, w: 1 } } }, /ganze Zahlen/],
      ['Extra-Feld im Eintrag', { items: { lights: { ...ok, z: 1 } } }, /unbekannte Felder/],
      ['Extra-Feld oben', { items: {}, foo: 1 }, /Unbekannte Felder/],
      ['falsche Spalten', { cols: 8, items: {} }, /cols/],
      ['items fehlt', { cols: 6 }, /items/],
      ['items als Array', { items: [] }, /items/],
      ['Eintrag kein Objekt', { items: { lights: [0, 0, 1, 1] } }, /Objekt/],
      // lehnt schon der JSON-Parser von Fastify ab
      ['__proto__', null, /./, '{"items":{"__proto__":{"x":0,"y":0,"w":1,"h":1}}}'],
      ['Array statt Objekt', [], /Objekt/],
    ];
    for (const [name, body, re, raw] of bad) {
      const r = await put(base, body, raw);
      assert.equal(r.status, 400, name);
      const { error } = await r.json();
      assert.match(error, re, name);
    }
    // Zu groß: mehr Einträge als Buttons
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`b${i}`, ok]));
    assert.equal((await put(base, { items: many })).status, 400);
    assert.deepEqual(await getGrid(base), { cols: 6, items: {} });
  });
  assert.equal(existsSync(join(dataRoot, 'controls', 'grid-live.json')), false);
});

test('Grid: PUT geht als WS "controls:grid" an alle Geräte', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base, app) => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    const got = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('keine grid-Nachricht')), 3000);
      ws.addEventListener('message', (e) => {
        const m = JSON.parse(e.data);
        if (m.type === 'controls:grid') {
          clearTimeout(t);
          resolve(m.payload);
        }
      });
    });
    const layout = { cols: 6, items: { quantum: { x: 1, y: 0, w: 2, h: 1 } } };
    assert.equal((await put(base, layout)).status, 200);
    assert.deepEqual(await got, layout);
    ws.close();
  });
});

test('Grid-Oberfläche: automatische Anordnung, Verschieben/Tauschen, Größe', async () => {
  const dataRoot = newRoot();
  let buttonIds;
  await withApp(dataRoot, async (base) => {
    buttonIds = await ids(base);
  });
  assert.ok(buttonIds.length >= 3);
  const [a, b, c] = buttonIds;
  // b gespeichert auf (0,0), Rest in Lesereihenfolge in freie Zellen; veraltete/kaputte Einträge ignoriert
  let l = completeLayout([a, b, c], { [b]: { x: 0, y: 0, w: 1, h: 1 }, alt: { x: 1, y: 0, w: 1, h: 1 }, [c]: { x: 9, y: 0, w: 1, h: 1 } }, 8);
  assert.deepEqual(Object.fromEntries(l), { [a]: { x: 1, y: 0, w: 1, h: 1 }, [b]: { x: 0, y: 0, w: 1, h: 1 }, [c]: { x: 2, y: 0, w: 1, h: 1 } });
  // auf freies Feld
  l = moveItem(l, a, 5, 3, 8).layout;
  assert.deepEqual(l.get(a), { x: 5, y: 3, w: 1, h: 1 });
  // auf belegtes Feld: tauschen
  l = moveItem(l, a, 0, 0, 8).layout;
  assert.deepEqual([l.get(a), l.get(b)], [{ x: 0, y: 0, w: 1, h: 1 }, { x: 5, y: 3, w: 1, h: 1 }]);
  // Größe 1x1 -> 2x1 (Platz frei) -> 2x2 -> 1x1
  l = nextSize(l, b, 8).layout;
  assert.deepEqual(l.get(b), { x: 5, y: 3, w: 2, h: 1 });
  l = nextSize(l, b, 8).layout;
  assert.deepEqual(l.get(b), { x: 5, y: 3, w: 2, h: 2 });
  l = nextSize(l, b, 8).layout;
  assert.deepEqual(l.get(b), { x: 5, y: 3, w: 1, h: 1 });
  // Größe am rechten Rand: 2x1 und 2x2 passen nicht -> Hinweis
  l = moveItem(l, c, 7, 0, 8).layout;
  assert.match(nextSize(l, c, 8).error, /Kein Platz/);
  // 2x2 ganz rechts: ragt über den Rand -> abgelehnt
  l = nextSize(nextSize(l, b, 8).layout, b, 8).layout; // b 2x2 auf (5,3)
  assert.match(moveItem(l, b, 7, 0, 8).error, /Rand/);
  // a (1x1) auf einen Teil von b (2x2): b passt auf a's alten Platz (0,0) -> Tausch
  l = moveItem(l, a, 6, 4, 8).layout;
  assert.deepEqual([l.get(a), l.get(b)], [{ x: 6, y: 4, w: 1, h: 1 }, { x: 0, y: 0, w: 2, h: 2 }]);
  // c (1x1, rechter Rand) auf b (2x2): b würde rechts überstehen -> abgelehnt, Layout bleibt
  const r = moveItem(l, c, 0, 0, 8);
  assert.match(r.error, /Größen passen/);
  assert.equal(r.layout, undefined);
});
