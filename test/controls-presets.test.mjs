// Mehrere benannte Controls-Layouts: Speicher (presets-<profil>/<id>.json), REST und WebSocket, mitgelieferte Vorlagen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { startFakeGame, copyProto } from './helpers/fakeGame.mjs';
import { createPresetStore, loadTemplates } from '../dist/modules/controls/presetStore.js';
import { allButtons, layoutToJson, parseLayout, readLayout } from '../dist/modules/controls/layout.js';
import { isBlockedAction } from '../dist/modules/controls/input/blocklist.js';
import { hasIcon } from '../web/icons.js';

const STANDARD = { id: 'standard', name: 'Standard' };
const TEMPLATES = ['kampf', 'mining', 'salvage'];
/** Dazu das Deck (Version 3, Inhalt in controls-deck-template.test.mjs). */
const ALL_TEMPLATES = ['deck', ...TEMPLATES];
/** Immer dieselbe Knopf-ID, damit nur das Layout über die Taste entscheidet. */
const L = (key, more = {}) => ({ version: 2, items: [{ type: 'button', id: 'a', label: 'A', ...more, key }] });
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const newRoot = () => mkdtempSync(join(tmpdir(), 'bh-presets-'));
const ownDir = (root, profile = 'live') => join(root, 'controls', `presets-${profile}`);
const standardFile = (root) => join(root, 'controls', 'layout-live.json');
/** Alle Dateien unter dir mit Inhalt. */
const snapshot = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true }).filter((f) => /\.json/.test(f)).sort().map((f) => [f, readFileSync(join(dir, f), 'utf8')]));

/** App mit Attrappe statt echter Tasten. pressed(): gesendete Tasten der Reihe nach. */
async function withApp(fn, { root = newRoot(), profile, controls } = {}) {
  if (profile) {
    mkdirSync(join(root, 'core'), { recursive: true });
    writeFileSync(join(root, 'core', 'settings.json'), JSON.stringify({ version: 1, activeProfile: profile }));
  }
  const logged = [];
  const orig = { log: console.log, warn: console.warn };
  console.log = console.warn = (...a) => logged.push(a.join(' '));
  let app;
  try {
    app = await startApp({
      overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'off' }, ...controls } } },
      dataRoot: root,
      localConfigPath: join(root, 'local.json'),
    });
    const { port } = app;
    const api = async (method, path, body) => {
      const r = await fetch(`http://127.0.0.1:${port}/api/controls${path}`, {
        method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      return { status: r.status, body: await r.json() };
    };
    const create = async (name, layout) => {
      const r = await api('POST', '/layouts', { name, layout });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body;
    };
    const pressed = () => logged.flatMap((l) => /\[mock\] Taste gedrückt: (\S+)/.exec(l)?.[1] ?? []);
    await fn({ port, root, api, create, pressed, logged, list: async () => (await api('GET', '/layout')).body.presets });
  } finally {
    await app?.stop();
    Object.assign(console, orig);
  }
}

async function connect(port) {
  const msgs = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  /** Wartet auf die nächste Nachricht dieser Art und verwirft alles davor. */
  const next = async (type) => {
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) {
      const at = msgs.findIndex((m) => m.type === `controls:${type}`);
      if (at >= 0) return msgs.splice(0, at + 1).at(-1).payload;
    }
    throw new Error(`controls:${type} fehlt: ${JSON.stringify(msgs)}`);
  };
  return { next, press: (payload) => ws.send(JSON.stringify({ type: 'controls:press', payload })), close: () => ws.close() };
}

// ---- Anlegen, Umbenennen, Löschen ----
test('Ohne eigene Layouts gibt es nur Standard, und es entsteht kein Ordner', () => withApp(async ({ api, root }) => {
  const { status, body } = await api('GET', '/layout');
  assert.deepEqual([status, body.preset, body.presets], [200, 'standard', [STANDARD]]);
  assert.equal(existsSync(ownDir(root)), false);
}));

test('Anlegen: eigener Inhalt oder Vorlage des Profils, Name ohne Rand, Liste an alle Geräte und nach Namen sortiert', () => withApp(async ({ port, root, api, create }) => {
  const ws = await connect(port);
  const standard = (await api('GET', '/layout')).body;
  const mining = await create('  Mining ', L('y'));
  assert.match(mining.preset, /^[0-9a-f]{8}$/);
  assert.deepEqual(mining.layout, L('y'));
  assert.deepEqual(Object.keys(mining), Object.keys(standard), 'gleiche Antwort wie GET /layout');
  assert.deepEqual(await ws.next('layouts'), { presets: [STANDARD, { id: mining.preset, name: 'Mining' }] });
  assert.deepEqual(json(join(ownDir(root), `${mining.preset}.json`)), { name: 'Mining', ...L('y') });

  const apples = await create('Äpfel');
  assert.deepEqual(apples.layout, standard.layout);
  assert.deepEqual(apples.presets.map((p) => p.name), ['Standard', 'Äpfel', 'Mining']);
  assert.deepEqual((await ws.next('layouts')).presets, apples.presets);
  assert.deepEqual((await api('GET', `/layout?preset=${mining.preset}`)).body.layout, L('y'));
  ws.close();
}));

test('Umbenennen: Revision und Inhalt bleiben, Speichern mit alter Revision geht weiter', () => withApp(async ({ port, root, api, create }) => {
  const { preset: id, rev } = await create('Mining', L('y'));
  const ws = await connect(port);
  const renamed = await api('PATCH', `/layouts/${id}`, { name: ' Bergbau ' });
  assert.deepEqual(renamed, { status: 200, body: { presets: [STANDARD, { id, name: 'Bergbau' }] } });
  assert.deepEqual(await ws.next('layouts'), renamed.body);
  ws.close();
  assert.equal((await api('PATCH', `/layouts/${id}`, { name: 'BERGBAU' })).status, 200, 'nur andere Schreibweise desselben Layouts');
  const now = (await api('GET', `/layout?preset=${id}`)).body;
  assert.deepEqual([now.rev, now.layout], [rev, L('y')]);
  assert.equal((await api('PUT', `/layout?preset=${id}`, { layout: L('z'), rev })).status, 200);
  assert.deepEqual(json(join(ownDir(root), `${id}.json`)), { name: 'BERGBAU', ...L('z') }, 'Speichern behält den Namen');
}));

test('Löschen: Dateien samt Sicherung weg, andere Layouts bleiben, auch nach einem Neustart', async () => {
  const root = newRoot();
  let kept;
  await withApp(async ({ port, api, create }) => {
    const gone = await create('Weg', L('y'));
    kept = await create('Bleibt', L('z'));
    assert.equal((await api('PUT', `/layout?preset=${gone.preset}`, { layout: L('w'), rev: gone.rev })).status, 200);
    assert.ok(existsSync(join(ownDir(root), `${gone.preset}.json.bak`)));
    const ws = await connect(port);
    const presets = [STANDARD, { id: kept.preset, name: 'Bleibt' }];
    assert.deepEqual(await api('DELETE', `/layouts/${gone.preset}`), { status: 200, body: { presets } });
    assert.deepEqual(await ws.next('layouts'), { presets });
    ws.close();
    assert.deepEqual(readdirSync(ownDir(root)), [`${kept.preset}.json`]);
    assert.equal((await api('DELETE', `/layouts/${gone.preset}`)).status, 404);
    assert.equal((await api('GET', `/layout?preset=${gone.preset}`)).body.preset, 'standard');
    assert.equal((await api('PUT', `/layout?preset=${gone.preset}`, { layout: L('w'), rev: gone.rev })).status, 404);
    await create('weg', L('y')); // der Name ist wieder frei
  }, { root });
  await withApp(async ({ api, list }) => {
    assert.deepEqual((await list()).map((p) => p.name), ['Standard', 'Bleibt', 'weg']);
    const { preset, layout } = (await api('GET', `/layout?preset=${kept.preset}`)).body;
    assert.deepEqual([preset, layout], [kept.preset, L('z')]);
  }, { root });
});

test('Speichern je Layout: eigene Revision, 409 nennt den Stand dieses Layouts, die anderen bleiben', () => withApp(async ({ port, api, create }) => {
  const standard = (await api('GET', '/layout')).body;
  const one = await create('Eins', L('y'));
  const two = await create('Zwei', L('z'));
  const ws = await connect(port);
  const saved = await api('PUT', `/layout?preset=${one.preset}`, { layout: L('w'), rev: one.rev });
  assert.deepEqual([saved.status, saved.body.preset, saved.body.layout], [200, one.preset, L('w')]);
  assert.deepEqual(await ws.next('layout'), saved.body);
  ws.close();
  const conflict = await api('PUT', `/layout?preset=${one.preset}`, { layout: L('v'), rev: one.rev });
  assert.deepEqual([conflict.status, conflict.body.preset, conflict.body.rev, conflict.body.layout], [409, one.preset, saved.body.rev, L('w')]);
  assert.equal((await api('PUT', `/layout?preset=${one.preset}`, { layout: L('v'), rev: two.rev })).status, 409, 'Revision eines anderen Layouts');
  for (const { preset, rev, layout } of [standard, two]) {
    const now = (await api('GET', `/layout?preset=${preset}`)).body;
    assert.deepEqual([now.rev, now.layout], [rev, layout]);
  }
}));

// ---- Fehler ----
test('Fehler: 400 ungültig, 404 unbekannt, 409 Name vergeben; nichts wird geschrieben', () => withApp(async ({ root, api, create }) => {
  const { preset: id } = await create('Bergbau', L('y'));
  await create('Äpfel', L('y'));
  const before = snapshot(join(root, 'controls'));
  const layout = L('x');
  for (const [status, re, method, path, body] of [
    [400, /Standard.*weder umbenennen noch löschen/, 'PATCH', '/layouts/standard', { name: 'X' }],
    [400, /Standard.*weder umbenennen noch löschen/, 'DELETE', '/layouts/standard'],
    [404, /Unbekanntes Layout/, 'PATCH', '/layouts/deadbeef', { name: 'X' }],
    [404, /Unbekanntes Layout/, 'DELETE', '/layouts/deadbeef'],
    [404, /Unbekanntes Layout/, 'DELETE', '/layouts/__proto__'],
    [404, /Unbekanntes Layout/, 'PUT', '/layout?preset=deadbeef', { layout, rev: 'x' }],
    [404, /Unbekanntes Layout/, 'PUT', '/layout?preset=', { layout, rev: 'x' }],
    [409, /gibt es schon/, 'POST', '/layouts', { name: 'bergbau', layout }],
    [409, /gibt es schon/, 'POST', '/layouts', { name: ' STANDARD ', layout }],
    [409, /gibt es schon/, 'POST', '/layouts', { name: 'ÄPFEL', layout }], // Ä aus zwei Zeichen
    [409, /gibt es schon/, 'PATCH', `/layouts/${id}`, { name: 'äpfel' }],
    [400, /Name/, 'PATCH', `/layouts/${id}`, {}],
    ...[undefined, null, 7, '', '   ', 'x'.repeat(41), 'a\nb', '​'].map((name) => [400, /Name/, 'POST', '/layouts', { name, layout }]),
    [400, /version|Objekt/, 'POST', '/layouts', { name: 'neu', layout: null }],
    [400, /gesperrt/, 'POST', '/layouts', { name: 'neu', layout: L('alt+f4') }],
    [400, /gesperrt/, 'POST', '/layouts', { name: 'neu', layout: L('x', { action: 'v_eject' }) }],
  ]) {
    const r = await api(method, path, body);
    const where = `${method} ${path} ${JSON.stringify(body)}`;
    assert.equal(r.status, status, where);
    assert.match(r.body.error, re, where);
  }
  assert.deepEqual(snapshot(join(root, 'controls')), before);
}));

test('Zurücksetzen gilt nur für Standard: anderes Layout 400, unbekanntes 404, nichts ändert sich', () => withApp(async ({ root, api, create }) => {
  const own = await create('Bergbau', L('y'));
  const standard = (await api('GET', '/layout')).body;
  const saved = await api('PUT', '/layout', { layout: L('x'), rev: standard.rev });
  assert.equal(saved.status, 200);
  const before = snapshot(join(root, 'controls'));
  for (const [status, re, query] of [
    [400, /Nur „Standard“/, `?preset=${own.preset}`],
    [404, /Unbekanntes Layout/, '?preset=deadbeef'],
    [404, /Unbekanntes Layout/, '?preset='],
    [404, /Unbekanntes Layout/, '?preset=standard&preset=standard'],
  ]) {
    const r = await api('DELETE', `/layout${query}`);
    assert.equal(r.status, status, query);
    assert.match(r.body.error, re, query);
  }
  assert.deepEqual(snapshot(join(root, 'controls')), before);
  assert.equal((await api('GET', '/layout')).body.rev, saved.body.rev);

  for (const query of ['', '?preset=standard']) {
    const { rev } = (await api('GET', '/layout')).body;
    assert.equal((await api('PUT', '/layout', { layout: L('x'), rev })).status, 200);
    const r = await api('DELETE', `/layout${query}`);
    assert.deepEqual([r.status, r.body.preset, r.body.layout], [200, 'standard', standard.layout], query);
    assert.equal(existsSync(standardFile(root)), false, query);
  }
  assert.deepEqual((await api('GET', `/layout?preset=${own.preset}`)).body.layout, L('y'));
}));

test('Name: 1 und 40 Zeichen sind erlaubt', () => withApp(async ({ create }) => {
  for (const name of ['x', 'y'.repeat(40)]) assert.ok((await create(name, L('y'))).presets.some((p) => p.name === name));
}));

test('Kaputter Körper: deutsche Meldung, nichts angelegt', () => withApp(async ({ port, root }) => {
  const send = (body, type = 'application/json') => fetch(`http://127.0.0.1:${port}/api/controls/layouts`, { method: 'POST', headers: { 'content-type': type }, body });
  for (const [status, re, ...args] of [
    [400, /kein gültiges JSON/, '{kaputt'],
    [413, /zu groß/, JSON.stringify({ name: 'x'.repeat(130 * 1024) })],
    [415, /als JSON/, 'name=x', 'application/x-www-form-urlencoded'],
  ]) {
    const r = await send(...args);
    assert.equal(r.status, status);
    assert.match((await r.json()).error, re);
  }
  assert.equal(existsSync(ownDir(root)), false);
}));

test('Höchstens 12 eigene Layouts, nach dem Löschen ist wieder Platz', () => withApp(async ({ root, api, create, list }) => {
  let last;
  for (let i = 1; i <= 12; i++) last = await create(`L${i}`, L('y'));
  const r = await api('POST', '/layouts', { name: 'zu viel', layout: L('y') });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Höchstens 12/);
  assert.deepEqual([(await list()).length, readdirSync(ownDir(root)).length], [13, 12]);
  await api('DELETE', `/layouts/${last.preset}`);
  await create('passt', L('y'));
}));

// ---- Dateien ----
test('Standard-Datei bleibt bytegleich, egal was mit eigenen Layouts passiert', async () => {
  const root = newRoot();
  // So schreibt das Programm nie: Jedes Neuschreiben fiele auf
  const text = '{"version":2,"items":[ {"type":"button","id":"a","label":"A","key":"x"}]}\r\n';
  mkdirSync(join(root, 'controls'));
  writeFileSync(standardFile(root), text);
  await withApp(async ({ api, create }) => {
    assert.deepEqual((await api('GET', '/layout')).body.layout, L('x'));
    const { preset: id, rev } = await create('Mining', L('y'));
    await api('PUT', `/layout?preset=${id}`, { layout: L('z'), rev });
    await api('PATCH', `/layouts/${id}`, { name: 'Neu' });
    await api('PATCH', '/layouts/standard', { name: 'Neu 2' });
    await api('DELETE', '/layouts/standard');
    await api('DELETE', `/layouts/${id}`);
  }, { root });
  await withApp(async () => {}, { root });
  assert.equal(readFileSync(standardFile(root), 'utf8'), text);
  assert.deepEqual(readdirSync(join(root, 'controls')).sort(), ['layout-live.json', 'presets-live']);
});

test('Standard speichern und zurücksetzen lässt eigene Layouts in Ruhe und schreibt keinen Namen in seine Datei', () => withApp(async ({ root, api, create }) => {
  await create('Mining', L('y'));
  const before = snapshot(ownDir(root));
  const { rev } = (await api('GET', '/layout')).body;
  const saved = await api('PUT', '/layout', { layout: L('x'), rev });
  assert.deepEqual([saved.status, saved.body.preset], [200, 'standard']);
  assert.deepEqual(json(standardFile(root)), L('x'));
  const reset = await api('DELETE', '/layout');
  assert.deepEqual([reset.status, reset.body.preset], [200, 'standard']);
  assert.equal(existsSync(standardFile(root)), false);
  assert.deepEqual(snapshot(ownDir(root)), before);
}));

test('Kaputte Dateien: alles andere läuft, sie fehlen in der Auswahl und bleiben liegen', async () => {
  const root = newRoot();
  let good;
  await withApp(async ({ create }) => { good = await create('Gut', L('y')); }, { root });
  const bad = {
    'aaaaaaaa.json': '{kaputt',
    'bbbbbbbb.json': JSON.stringify(L('x')), // ohne Namen
    'cccccccc.json': JSON.stringify({ name: 'Gesperrt', ...L('alt+f4') }),
    'dddddddd.json': '{kaputt',
    'dddddddd.json.bak': JSON.stringify({ name: 'Gesichert', ...L('k') }),
    'fremd.json': JSON.stringify({ name: 'Fremd', ...L('x') }),
  };
  for (const [f, text] of Object.entries(bad)) writeFileSync(join(ownDir(root), f), text);
  await withApp(async ({ api, create, list, logged }) => {
    assert.deepEqual((await list()).map((p) => p.name), ['Standard', 'Gesichert', 'Gut']);
    assert.deepEqual((await api('GET', '/layout?preset=dddddddd')).body.layout, L('k'), 'aus der Sicherung');
    assert.deepEqual((await api('GET', `/layout?preset=${good.preset}`)).body.layout, L('y'));
    for (const id of ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']) {
      assert.ok(logged.some((l) => l.includes('WARN') && l.includes(id)), `keine Warnung zu ${id}`);
      assert.equal((await api('DELETE', `/layouts/${id}`)).status, 404);
      assert.equal((await api('POST', `/press/a?preset=${id}`)).status, 404);
    }
    await create('Noch eins', L('y'));
    for (const [f, text] of Object.entries(bad)) assert.equal(readFileSync(join(ownDir(root), f), 'utf8'), text, f);
    // Ändern auf Basis der Sicherung: Die kaputte Datei liegt danach daneben
    assert.equal((await api('PATCH', '/layouts/dddddddd', { name: 'Gerettet' })).status, 200);
    assert.equal(readFileSync(join(ownDir(root), 'dddddddd.json.kaputt'), 'utf8'), '{kaputt');
    assert.deepEqual(json(join(ownDir(root), 'dddddddd.json')), { name: 'Gerettet', ...L('k') });
  }, { root });
});

test('Ist der Ordner nicht lesbar, gibt es nur Standard', () => {
  const dataDir = newRoot();
  writeFileSync(join(dataDir, 'presets-live'), 'kein Ordner');
  const warns = [];
  const store = createPresetStore({ dataDir, profile: 'live', template: parseLayout(L('x')), log: { warn: (m) => warns.push(m) } });
  assert.deepEqual(store.list(), [STANDARD]);
  assert.match(warns.join('\n'), /presets-live/);
});

test('Live und PTU: eigene Ordner, gleiche Namen erlaubt, keins sieht das andere', async () => {
  const root = newRoot();
  let live;
  await withApp(async ({ create }) => { live = await create('Mining', L('y')); }, { root });
  const before = snapshot(ownDir(root));
  await withApp(async ({ api, create, list, pressed }) => {
    assert.equal((await api('GET', '/layout')).body.profile, 'ptu');
    assert.deepEqual(await list(), [STANDARD]);
    assert.equal((await api('POST', `/press/a?preset=${live.preset}`)).status, 404);
    assert.equal((await api('DELETE', `/layouts/${live.preset}`)).status, 404);
    assert.deepEqual(pressed(), []);
    const own = await create('Mining', L('z'));
    assert.deepEqual(readdirSync(ownDir(root, 'ptu')), [`${own.preset}.json`]);
  }, { root, profile: 'ptu' });
  assert.deepEqual(snapshot(ownDir(root)), before);
  await withApp(async ({ api, list }) => {
    assert.deepEqual(await list(), [STANDARD, { id: live.preset, name: 'Mining' }]);
    assert.deepEqual((await api('GET', `/layout?preset=${live.preset}`)).body.layout, L('y'));
  }, { root, profile: 'live' });
});

// ---- Drücken ----
test('Gleiche Knopf-ID, zwei Tasten: HTTP und WebSocket drücken die des genannten Layouts, ohne Angabe Standard', () => withApp(async ({ port, api, create, pressed }) => {
  const { rev } = (await api('GET', '/layout')).body;
  await api('PUT', '/layout', { layout: L('x'), rev });
  const { preset: id } = await create('Mining', L('y', { hold: 50 }));
  assert.equal((await api('POST', '/press/a')).status, 200);
  assert.equal((await api('POST', '/press/a?preset=standard')).status, 200);
  assert.equal((await api('POST', `/press/a?preset=${id}`)).status, 200);
  assert.deepEqual(pressed(), ['x', 'x', 'y']);

  const ws = await connect(port);
  ws.press({ id: 'a' });
  assert.deepEqual(await ws.next('pressed'), { preset: 'standard', id: 'a', label: 'A' });
  ws.press({ id: 'a', preset: id });
  assert.deepEqual(await ws.next('charge'), { preset: id, id: 'a', ms: 50 });
  assert.deepEqual(await ws.next('pressed'), { preset: id, id: 'a', label: 'A' });
  ws.close();
  assert.deepEqual(pressed(), ['x', 'x', 'y', 'x', 'y']);
}));

test('Unbekanntes Layout oder unbekannter Knopf: Fehler, es wird nichts gedrückt, auch nicht ersatzweise aus Standard', () => withApp(async ({ port, api, create, pressed }) => {
  const { rev } = (await api('GET', '/layout')).body;
  await api('PUT', '/layout', { layout: L('x'), rev });
  const { preset: id } = await create('Mining', { version: 2, items: [{ type: 'button', id: 'b', label: 'B', key: 'y' }] });
  const message = (preset) => (preset === id ? 'Unbekannter Button' : 'Unbekanntes Layout');
  for (const q of ['deadbeef', '', 'null', 'undefined', '0', 'STANDARD', '%20standard', '__proto__', 'constructor', 'standard&preset=standard', id]) {
    assert.deepEqual(await api('POST', `/press/a?preset=${q}`), { status: 404, body: { error: message(q) } }, q);
  }
  const ws = await connect(port);
  for (const preset of ['deadbeef', '', null, 0, 7, true, {}, ['standard'], '__proto__', id]) {
    ws.press({ id: 'a', preset });
    assert.deepEqual(await ws.next('error'), { preset, message: message(preset) });
  }
  ws.close();
  assert.deepEqual(pressed(), []);
}));

test('Pfadtricks als ID: 400 oder 404, keine Datei ändert sich, nichts wird gedrückt', () => withApp(async ({ port, root, api, create, pressed }) => {
  const { rev } = (await api('GET', '/layout')).body;
  await api('PUT', '/layout', { layout: L('x'), rev });
  const { preset: id } = await create('Mining', L('y'));
  writeFileSync(join(root, 'controls', 'aaaaaaaa.json'), JSON.stringify({ name: 'Draußen', ...L('z') }));
  const before = snapshot(join(root, 'controls'));
  // Ohne fetch: Das löst ../ schon selbst auf
  const raw = (method, path, body) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path: `/api/controls${path}`, headers: body ? { 'content-type': 'application/json', 'content-length': body.length } : {} }, (res) => {
      res.resume().on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject).end(body);
  });
  for (const trick of [
    '../layout-live', '../aaaaaaaa', '..%2Flayout-live', '..%2Faaaaaaaa', '%2e%2e%2faaaaaaaa', '%2e%2e/aaaaaaaa', '..%5Caaaaaaaa', '..', '%2e%2e',
    '%252e%252e%252faaaaaaaa', `${id}.json`, `..%2Fpresets-live%2F${id}`, `.%2F${id}`, `${id}%00`, encodeURIComponent(join(root, 'controls', 'aaaaaaaa')),
  ]) {
    for (const [method, path, body] of [
      ['PATCH', `/layouts/${trick}`, '{"name":"Trick"}'], ['DELETE', `/layouts/${trick}`],
      ['PUT', `/layout?preset=${trick}`, JSON.stringify({ layout: L('w'), rev })], ['POST', `/press/a?preset=${trick}`],
    ]) {
      const status = await raw(method, path, body);
      assert.ok([400, 404].includes(status), `${method} ${path}: ${status}`);
    }
    assert.equal((await api('GET', `/layout?preset=${trick}`)).body.preset, 'standard', trick);
  }
  assert.deepEqual(snapshot(join(root, 'controls')), before);
  assert.deepEqual(pressed(), []);
}));

test('game-action: Verfügbarkeit und Aktion gelten je Layout, Änderungen gehen für jedes Layout an alle Geräte', async () => {
  const root = newRoot();
  copyProto(root);
  const actions = [{ action_name: 'v_lights', category: 'x', holdable: false }];
  let status = 'OK';
  const game = await startFakeGame({ actions, trigger: () => ({ status: `TRIGGER_GAME_ACTION_STATUS_${status}` }) });
  const controls = { driver: 'game-action', telemetry: { source: 'off', grpc: { port: game.port } } };
  try {
    await withApp(async ({ port, api, create }) => {
      const { rev } = (await api('GET', '/layout')).body;
      await api('PUT', '/layout', { layout: L('x', { action: 'v_lights' }), rev });
      const { preset: id } = await create('Fahrwerk', L('y', { action: 'v_toggle_landing_system' }));
      const available = async (preset) => (await api('GET', `/layout?preset=${preset}`)).body.available;
      for (const end = Date.now() + 10000; (await available(id)).a === null && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual([await available('standard'), await available(id)], [{ a: true }, { a: false }]);

      // Das Spiel kennt die Aktion nicht mehr: Der Treiber holt die Liste neu
      actions.splice(0, 1, { action_name: 'v_toggle_landing_system', category: 'x', holdable: false });
      status = 'UNKNOWN_ACTION';
      const ws = await connect(port);
      assert.notEqual((await api('POST', '/press/a')).status, 200);
      const sent = [await ws.next('availability'), await ws.next('availability')];
      ws.close();
      assert.deepEqual(sent, [{ preset: 'standard', available: { a: false } }, { preset: id, available: { a: true } }]);

      status = 'OK';
      assert.equal((await api('POST', `/press/a?preset=${id}`)).status, 200);
      assert.deepEqual(game.triggers.map((t) => t.action_name), ['v_lights', 'v_toggle_landing_system']);
    }, { root, controls });
  } finally {
    await game.close();
  }
});

test('Gespeicherte Layouts beider Profile gelten weiter und bleiben beim Start bytegleich, auch mit alten IDs aus den früheren Vorlagen', async () => {
  const root = newRoot();
  const dir = join(root, 'controls');
  const old = (key) => `{"version":2, "items":[{"type":"button","id":"power-weapons","label":"Energie Waffen +","key":"${key}"}]}\r\n`;
  const files = {
    'layout-live.json': readFileSync('test/fixtures/controls/layout-v1.json', 'utf8'), 'layout-live.json.bak': old('f9'), 'layout-ptu.json': old('f6'),
    'presets-live/aaaaaaaa.json': old('f5').replace('{', '{"name":"Alt", '), 'presets-ptu/bbbbbbbb.json': old('f7').replace('{', '{"name":"Alt", '),
  };
  for (const d of ['presets-live', 'presets-ptu']) mkdirSync(join(dir, d), { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  const before = snapshot(dir);
  for (const [profile, id, key, folders] of [['live', 'aaaaaaaa', 'f5', 5], ['ptu', 'bbbbbbbb', 'f7', 0]]) {
    await withApp(async ({ api, pressed }) => {
      const { body } = await api('GET', '/layout');
      assert.deepEqual([body.profile, body.layout.items.filter((i) => i.type === 'folder').length], [profile, folders]);
      assert.equal((await api('POST', `/press/power-weapons?preset=${id}`)).status, 200);
      assert.deepEqual(pressed(), [key]);
    }, { root, profile });
    assert.deepEqual(snapshot(dir), before, profile);
  }
});

// ---- Mitgelieferte Vorlagen ----
const TEMPLATE_DIR = 'src/modules/controls/data/templates';
const STANDARD_FILE = 'src/modules/controls/data/layouts/standard.json';
const templateFile = (id) => json(`${TEMPLATE_DIR}/${id}.json`);
/** Knöpfe ohne offizielle Spiel-Aktion: Sie senden auch beim Treiber game-action ihre Taste. */
const KEY_BUTTONS = {
  standard: ['auto-land', 'exit-seat', 'decoy'],
  kampf: ['next-hostile', 'next-attacker', 'target-in-view', 'pin-target', 'lock-pin', 'unlock-target', 'decoy', 'noise', 'missile-mode',
    'energy-weapons', 'energy-engines', 'energy-shields', 'energy-reset'],
  mining: ['laser-level'],
  salvage: ['beam-left', 'beam-right', 'fracture', 'disintegrate'],
};
/** Alle mitgelieferten Layouts ohne Namen: Standard und die Vorlagen. */
const shipped = () => Object.entries({ standard: json(STANDARD_FILE), ...Object.fromEntries(TEMPLATES.map((t) => [t, templateFile(t)])) })
  .map(([id, { name, ...layout }]) => [id, layout]);

test('Vorlagen über die API: LIVE und PTU liefern dieselben (Standard und vier weitere), jede lässt sich anlegen', async () => {
  for (const profile of ['live', 'ptu']) {
    await withApp(async ({ api, create }) => {
      const shown = (await api('GET', '/layout')).body;
      assert.deepEqual([shown.profile, shown.layout], [profile, json(STANDARD_FILE)]);
      const { status, body } = await api('GET', '/layouts/templates');
      assert.equal(status, 200);
      assert.deepEqual(body.templates, ALL_TEMPLATES.map((id) => {
        const { name, ...layout } = templateFile(id);
        return { id, name, layout };
      }), profile);
      for (const { name, layout } of body.templates) assert.deepEqual((await create(name, layout)).layout, layout, `${profile}/${name}`);
    }, { profile });
  }
});

test('Vorlagen liegen nicht je Profil, auch nicht im Build', () => {
  for (const base of ['src', 'dist']) {
    assert.deepEqual(readdirSync(`${base}/modules/controls/data/layouts`), ['standard.json'], base);
    assert.deepEqual(readdirSync(`${base}/modules/controls/data/templates`).sort(), ALL_TEMPLATES.map((t) => `${t}.json`), base);
  }
});

// ---- Offizielle Spiel-Aktionen ----
/** Namen aus actions.toml von cig-oss/sc-stardeck-plugin. */
const OFFICIAL_FILE = json('test/fixtures/controls/official-actions.json');
const OFFICIAL = new Set(OFFICIAL_FILE.actions);
/** Gesperrt über die Sperrliste hinaus: Fracht abwerfen ist unwiderruflich. */
const isForbidden = (action) => isBlockedAction(action) || action === 'v_jettison_volatile_cargo';

test('Fixture offizielle Aktionen: plausibel und enthält die Gesperrten (sonst prüft der Test unten nichts)', () => {
  assert.ok(OFFICIAL.size > 100);
  for (const a of ['v_lights', 'v_eject', 'v_self_destruct', 'v_jettison_volatile_cargo']) assert.ok(OFFICIAL.has(a), a);
  assert.equal(isForbidden('v_jettison_volatile_cargo'), true);
  for (const a of OFFICIAL_FILE.holdable) assert.ok(OFFICIAL.has(a), a);
  assert.ok(OFFICIAL_FILE.holdable.includes('v_invoke_ping'));
  assert.equal(OFFICIAL_FILE.holdable.includes('v_master_mode_cycle'), false);
});

test('Mitgelieferte Layouts: gültig, Aktion offiziell und nicht gesperrt, jeder Knopf mit Taste und Symbol, IDs und Namen eindeutig', () => {
  for (const [id, layout] of shipped()) {
    assert.equal(layout.version, 2, id);
    assert.deepEqual(layoutToJson(parseLayout(layout)), layout, `${id}: wird unverändert übernommen`);
    const buttons = allButtons(readLayout(layout));
    assert.ok(buttons.length > 0);
    for (const b of buttons) {
      assert.ok(b.combo?.keys.length, `${id}/${b.id}: keine Taste`);
      assert.ok(b.icon && hasIcon(b.icon), `${id}/${b.id}: Symbol ${b.icon}`);
      if (b.action === undefined) continue;
      assert.ok(OFFICIAL.has(b.action), `${id}/${b.id}: Aktion ${b.action} ist nicht offiziell`);
      assert.equal(isForbidden(b.action), false, `${id}/${b.id}: Aktion ${b.action} gesperrt`);
    }
    assert.deepEqual(buttons.filter((b) => !b.action).map((b) => b.id), KEY_BUTTONS[id], `${id}: Knöpfe, die ihre Taste senden`);
    for (const item of layout.items.flatMap((i) => [i, ...(i.buttons ?? [])])) {
      for (const k of ['x', 'y', 'w', 'h']) assert.equal(k in item, false, `${id}/${item.id}: ${k}`);
    }
    for (const what of ['id', 'label']) assert.equal(new Set(buttons.map((b) => b[what])).size, buttons.length, `${id}: ${what} doppelt`);
    // Im Standard teilen sich Fahrwerk/Auto-Landung (tippen/halten) und Mining-/Salvage-Modus eine Taste
    if (id !== 'standard') assert.equal(new Set(buttons.map((b) => b.combo.spec)).size, buttons.length, `${id}: Taste doppelt`);
  }
  const names = ['standard', ...ALL_TEMPLATES.map((t) => templateFile(t).name.toLowerCase())];
  assert.equal(new Set(names).size, names.length);
});

test('Mitgelieferte Layouts: gleiche ID heißt überall dieselbe Taste und dieselbe Beschriftung', () => {
  const seen = new Map();
  for (const [id, layout] of shipped()) {
    for (const b of allButtons(readLayout(layout))) {
      const what = `${b.label} ${b.combo.spec}`;
      assert.equal(seen.get(b.id) ?? what, what, `${id}/${b.id}`);
      seen.set(b.id, what);
    }
  }
});

test('loadTemplates: nach Dateiname sortiert, ungültige werden mit Warnung übersprungen', () => {
  const root = newRoot();
  const dir = join(root, 'data', 'templates');
  mkdirSync(dir, { recursive: true });
  const files = { '2-b.json': JSON.stringify({ name: 'B', ...L('b') }), '1-a.json': JSON.stringify({ name: 'A', ...L('a') }), '0.json': '{', '3.json': JSON.stringify(L('c')), 'x.txt': '' };
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  const warns = [];
  assert.deepEqual(loadTemplates(root, { warn: (m) => warns.push(m) }), [{ id: '1-a', name: 'A', layout: L('a') }, { id: '2-b', name: 'B', layout: L('b') }]);
  assert.deepEqual(warns.map((w) => /(\d)\.json ist ungültig/.exec(w)?.[1]), ['0', '3']);
  assert.deepEqual(loadTemplates(newRoot(), {}), []);
});

test('Zustandsfelder an den Knöpfen (Standard und Vorlagen) aus der Telemetrie', () => {
  const states = (layout) => Object.fromEntries(allButtons(readLayout(layout)).filter((b) => b.state).map((b) => [b.id, b.state]));
  const std = states(json(STANDARD_FILE));
  assert.equal(std.decoupled, 'vehicle.ifcs.decoupled');
  assert.equal(std.engines, 'vehicle.power.engines');
  assert.equal(std.cruise, 'vehicle.ifcs.cruise');
  for (const id of ['scan-mode', 'mining-mode', 'salvage-mode']) assert.equal(std[id], 'actor.operatorMode', id);
  const tpl = (id) => { const { name, ...layout } = templateFile(id); return states(layout); };
  const kampf = tpl('kampf');
  assert.equal(kampf['power-weapons'], 'vehicle.power.weapons');
  assert.equal(kampf['power-shields'], 'vehicle.power.shields');
  assert.equal(kampf['power-engines'], 'vehicle.power.engines');
  assert.equal(kampf.gimbal, 'weapons.gimbalsLocked');
  for (const id of TEMPLATES) assert.equal(tpl(id).decoupled, 'vehicle.ifcs.decoupled', id);
  assert.equal(tpl('mining')['mining-mode'], 'actor.operatorMode');
  assert.equal(tpl('salvage')['salvage-mode'], 'actor.operatorMode');
  assert.equal(tpl('salvage').gimbal, undefined, 'Salvage-Gimbal ist kein Waffen-Gimbal');
});
