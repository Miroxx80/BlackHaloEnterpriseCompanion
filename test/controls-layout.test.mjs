import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { startFakeGame, copyProto } from './helpers/fakeGame.mjs';
import { parseLayout, layoutFromButtons, layoutToJson, allButtons, LayoutError } from '../dist/modules/controls/layout.js';
import { createLayoutStore, loadTemplate, LayoutConflictError } from '../dist/modules/controls/layoutStore.js';

const live = JSON.parse(readFileSync('src/modules/controls/data/layouts/live.json', 'utf8'));
const ptu = JSON.parse(readFileSync('src/modules/controls/data/layouts/ptu.json', 'utf8'));
const L = (buttons, extra = {}) => ({ version: 1, groups: [{ id: 'g', label: 'G', code: 'GG', buttons, ...extra }] });

test('Vorlage LIVE: Gruppen, Reihenfolge, Tasten, Halten', () => {
  const l = parseLayout(live);
  assert.deepEqual(l.groups.map((g) => [g.id, g.code, g.label]), [
    ['start', 'ST', 'Start und Landung'], ['flight', 'FL', 'Flug'], ['ship', 'SC', 'Schiff'], ['power', 'EN', 'Energie'], ['defense', 'AB', 'Abwehr']]);
  const rows = l.groups.map((g) => g.buttons.map((b) => [b.id, b.combo?.spec, b.hold]));
  assert.deepEqual(rows, [
    [['flight-ready', 'ralt+r', 1000], ['landing-gear', 'n', undefined], ['vtol', 'k', undefined], ['landing-request', 'lalt+n', undefined], ['auto-land', 'n', 1000]],
    [['scm-nav', 'b', 600], ['decoupled', 'c', undefined], ['cruise', 'lalt+c', undefined]],
    [['lights', 'l', undefined], ['doors', 'ralt+o', undefined], ['doors-lock', 'ralt+k', undefined], ['mining-salvage', 'm', undefined], ['exit-seat', 'y', 1000]],
    [['ship-power', 'u', undefined], ['engines', 'i', undefined]],
    [['decoy', 'h', undefined]]]);
  assert.equal(l.groups[0].buttons[0].guarded, true);
  assert.equal(allButtons(l).filter((b) => b.guarded).length, 1);
  assert.equal(allButtons(l).find((b) => b.id === 'doors').note, 'Im Spiel belegen');
});

test('Vorlage PTU: die vier bisherigen Standard-Buttons als eine Gruppe', () => {
  const l = parseLayout(ptu);
  assert.equal(l.groups.length, 1);
  assert.deepEqual(l.groups[0].buttons.map((b) => [b.id, b.combo.spec, b.action, b.state]), [
    ['landing-gear', 'n', 'v_toggle_landing_system', 'vehicle.gear'], ['lights', 'l', 'v_lights', 'vehicle.lights'],
    ['quantum', 'b', 'v_toggle_qdrive_engagement', 'vehicle.masterMode'], ['scan', 'tab', 'v_set_scan_mode', undefined]]);
});

test('Prüffunktion: Knopf ohne Taste erlaubt, leere Gruppen und leeres Layout erlaubt', () => {
  assert.equal(parseLayout(L([{ id: 'a', label: 'A' }])).groups[0].buttons[0].combo, undefined);
  assert.deepEqual(parseLayout({ version: 1, groups: [] }).groups, []);
});

test('Prüffunktion: Fehler mit Ort', () => {
  for (const [raw, re] of [
    [{ version: 2, groups: [] }, /version muss 1 sein/],
    [L([{ id: 'x', label: 'X', key: 'alt+gibtsnicht' }]), /Button #1 \("x"\) in Gruppe "g".*Unbekannte Taste "gibtsnicht"/],
    [L([{ id: 'x', label: 'X', key: 'n', hold: 5 }]), /hold muss eine Zahl zwischen 10 und 10000 sein/],
    [L([{ id: 'x', label: 'X', key: 'n', hold: 10001 }]), /hold/],
    [L([{ id: 'x', label: 'X', icon: 'kein icon' }]), /icon muss ein Icon-Name sein/],
    [L([{ id: 'x', label: 'X', state: 'vehicle.gears' }]), /state "vehicle\.gears"/],
    [L([{ id: 'x', label: 'X', action: 'v_self_destruct' }]), /gesperrt/],
    [L([{ id: 'x', label: 'X' }, { id: 'x', label: 'Y' }]), /Button-ID "x" kommt doppelt vor/],
    [{ version: 1, groups: [{ id: 'a', label: 'A', code: 'AA', buttons: [{ id: 'x', label: 'X' }] }, { id: 'b', label: 'B', code: 'BB', buttons: [{ id: 'x', label: 'X' }] }] }, /Button-ID "x" kommt doppelt vor/],
    [{ version: 1, groups: [{ id: 'a', label: 'A', code: 'AA', buttons: [] }, { id: 'a', label: 'B', code: 'BB', buttons: [] }] }, /Gruppen-ID "a" kommt doppelt vor/],
    [L([], { code: 'G' }), /code/],
    [L([], { code: 'GGGG' }), /code/],
    [L([{ id: 'x', label: 'X'.repeat(41) }]), /label/],
    [L([{ id: 'x', label: 'X', note: 'n'.repeat(61) }]), /note/],
    [L([{ id: 'x y', label: 'X' }]), /id/],
    [L(Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, label: 'B' }))), /höchstens 24/],
    [{ version: 1, groups: Array.from({ length: 13 }, (_, i) => ({ id: `g${i}`, label: 'G', code: 'GG', buttons: [] })) }, /Höchstens 12 Gruppen/],
    [L([{ id: 'x', label: 'X', guarded: 'ja' }]), /guarded/],
  ]) assert.throws(() => parseLayout(raw), (e) => e instanceof LayoutError && re.test(e.message), String(re));
});

test('layoutToJson: Rundweg, Tastennamen normalisiert', () => {
  const l = parseLayout(L([{ id: 'a', label: 'A', key: 'Alt+N', hold: 150, guarded: true }, { id: 'b', label: 'B' }]));
  assert.deepEqual(layoutToJson(l), L([{ id: 'a', label: 'A', key: 'lalt+n', hold: 150, guarded: true }, { id: 'b', label: 'B' }]));
  assert.deepEqual(layoutToJson(parseLayout(layoutToJson(parseLayout(live)))), layoutToJson(parseLayout(live)));
});

test('layoutFromButtons: alte buttons-Liste als eine Gruppe', () => {
  const l = parseLayout(layoutFromButtons([{ id: 'kurz', label: 'Kurz', key: 'alt+n' }]));
  assert.deepEqual(l.groups.map((g) => [g.id, g.label, g.code, g.buttons.length]), [['main', 'Knöpfe', 'KN', 1]]);
});

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const log = quiet;
let file;
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'bh-layout-')), 'layout-live.json'); });

test('Store: ohne Datei Vorlage; save schreibt atomar, neue Revision; reset löscht Datei', () => {
  const s = createLayoutStore({ file, template: parseLayout(live), log });
  assert.equal(s.get().groups.length, 5);
  const r0 = s.rev();
  const saved = s.save(L([{ id: 'a', label: 'A', key: 'x' }]), r0);
  assert.equal(saved.groups[0].buttons[0].combo.spec, 'x');
  assert.notEqual(s.rev(), r0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), L([{ id: 'a', label: 'A', key: 'x' }]));
  assert.equal(existsSync(`${file}.tmp`), false);
  // Neu erzeugt (wie nach Neustart): Datei gilt
  assert.equal(createLayoutStore({ file, template: parseLayout(live), log }).get().groups[0].id, 'g');
  const r1 = s.rev();
  assert.equal(s.reset().groups.length, 5);
  assert.equal(existsSync(file), false);
  assert.notEqual(s.rev(), r1);
});

test('Store: ungültiges Speichern und veraltete Revision ändern nichts', () => {
  const s = createLayoutStore({ file, template: parseLayout(live), log });
  const r = s.rev();
  assert.throws(() => s.save(L([{ id: 'x', label: 'X', action: 'v_eject' }]), r), LayoutError);
  assert.throws(() => s.save(L([]), 'alt'), LayoutConflictError);
  assert.throws(() => s.save(L([]), undefined), LayoutConflictError);
  assert.equal(existsSync(file), false);
  assert.equal(s.rev(), r);
});

test('Store: kaputte Datei -> Vorlage und Warnung', () => {
  for (const content of ['{kaputt', JSON.stringify({ version: 2, groups: [] }), JSON.stringify(L([{ id: 'x', label: 'X', key: 'gibtsnicht' }]))]) {
    writeFileSync(file, content);
    const warns = [];
    const s = createLayoutStore({ file, template: parseLayout(live), log: { ...quiet, warn: (m) => warns.push(m) } });
    assert.equal(s.get().groups.length, 5);
    assert.match(warns.join('\n'), /layout-live\.json.*Vorlage/);
  }
});

test('loadTemplate: Profil-Vorlage, alte buttons ersetzen sie', () => {
  const dir = 'dist/modules/controls';
  assert.equal(loadTemplate(dir, 'live', undefined).groups.length, 5);
  assert.equal(loadTemplate(dir, 'ptu', undefined).groups[0].buttons.length, 4);
  assert.deepEqual(loadTemplate(dir, 'live', [{ id: 'k', label: 'K', key: 'n' }]).groups.map((g) => g.id), ['main']);
  assert.throws(() => loadTemplate(dir, 'live', [{ id: 'x', label: 'X', key: 'alt+gibtsnicht' }]), /Button #1 \("x"\)/);
});

// ---- REST/WS ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const url = (app, p) => `http://127.0.0.1:${app.port}/api/controls${p}`;
const getLayout = async (app) => (await fetch(url(app, '/layout'))).json();
const put = (app, body) => fetch(url(app, '/layout'), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const post = (app, p) => fetch(url(app, p), { method: 'POST' });
const status = async (app) => (await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json()).modules.find((m) => m.id === 'controls');
function listen(app) {
  const msgs = [];
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  return { msgs, ready: new Promise((r) => { ws.onopen = r; }), close: () => ws.close() };
}
async function withApp(controls, fn, { settings, proto } = {}) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-lay-'));
  if (proto) copyProto(dataRoot);
  if (settings) {
    mkdirSync(join(dataRoot, 'core'), { recursive: true });
    writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify(settings));
  }
  let restarted = false;
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'off' }, ...controls } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
    requestRestart: () => { restarted = true; },
  });
  try { await fn(app, dataRoot, () => restarted); } finally { await app.stop(); }
}

test('REST layout: GET Vorlage LIVE, PUT speichert ohne Neustart, WS an alle, Druck über neue ID', () => withApp({}, async (app, dataRoot, restarted) => {
  const g = await getLayout(app);
  assert.equal(g.layout.groups.length, 5);
  assert.equal(g.templateKeys['flight-ready'], 'ralt+r');
  assert.equal(g.available['lights'], null);
  const ws = listen(app); await ws.ready;
  const next = { version: 1, groups: [{ id: 'neu', label: 'Neu', code: 'NE', buttons: [{ id: 'neu-1', label: 'Neu', key: 'x' }, { id: 'ohne', label: 'Ohne Taste' }] }] };
  const r = await put(app, { layout: next, rev: g.rev });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.notEqual(body.rev, g.rev);
  assert.ok(existsSync(join(dataRoot, 'controls', 'layout-live.json')));
  assert.equal((await post(app, '/press/neu-1')).status, 200);
  const none = await post(app, '/press/ohne');
  assert.equal(none.status, 409);
  assert.match((await none.json()).error, /keine Taste/);
  assert.equal((await post(app, '/press/lights')).status, 404);
  await sleep(100);
  assert.deepEqual(ws.msgs.filter((m) => m.type === 'controls:layout').map((m) => m.payload.rev), [body.rev]);
  assert.equal(ws.msgs.filter((m) => m.type === 'controls:pressed').map((m) => m.payload.id).join(), 'neu-1');
  assert.equal(restarted(), false);
  assert.equal((await status(app)).state, 'running');
  ws.close();
}));

test('REST layout: 400 ohne Speichern (Sperrliste, Taste, kein Objekt), 409 bei veralteter Revision', () => withApp({}, async (app, dataRoot) => {
  const g = await getLayout(app);
  for (const layout of [L([{ id: 'x', label: 'X', action: 'v_eject' }]), L([{ id: 'x', label: 'X', key: 'gibtsnicht' }])]) {
    const r = await put(app, { layout, rev: g.rev });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /Button #1/);
  }
  assert.equal((await fetch(url(app, '/layout'), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '[]' })).status, 400);
  const ok = await (await put(app, { layout: L([]), rev: g.rev })).json();
  const stale = await put(app, { layout: L([{ id: 'y', label: 'Y' }]), rev: g.rev });
  assert.equal(stale.status, 409);
  const sb = await stale.json();
  assert.match(sb.error, /anderen Gerät/);
  assert.equal(sb.rev, ok.rev);
  assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'controls', 'layout-live.json'), 'utf8')), L([]));
}));

test('REST layout: DELETE -> Vorlage, Datei weg, WS', () => withApp({}, async (app, dataRoot) => {
  const file = join(dataRoot, 'controls', 'layout-live.json');
  const g = await getLayout(app);
  assert.equal((await put(app, { layout: L([]), rev: g.rev })).status, 200);
  const ws = listen(app); await ws.ready;
  const r = await fetch(url(app, '/layout'), { method: 'DELETE' });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.layout.groups.length, 5);
  assert.equal(existsSync(file), false);
  await sleep(100);
  assert.deepEqual(ws.msgs.filter((m) => m.type === 'controls:layout').map((m) => m.payload.rev), [body.rev]);
  assert.equal((await getLayout(app)).rev, body.rev);
  ws.close();
}));

test('PTU: eigene Datei layout-ptu.json, Vorlage PTU; game-action: Knopf ohne Taste mit action löst aus', async () => {
  const game = await startFakeGame({ actions: [{ action_name: 'v_lights', category: 'x', holdable: false }] });
  try {
    await withApp({ driver: 'game-action', telemetry: { source: 'off', grpc: { port: game.port } } }, async (app, dataRoot) => {
      const g = await getLayout(app);
      assert.equal(g.layout.groups[0].buttons.length, 4);
      const r = await put(app, { layout: L([{ id: 'licht', label: 'Licht', action: 'v_lights' }]), rev: g.rev });
      assert.equal(r.status, 200);
      assert.equal((await post(app, '/press/licht')).status, 200);
      assert.equal(game.triggers[0].action_name, 'v_lights');
      assert.ok(existsSync(join(dataRoot, 'controls', 'layout-ptu.json')));
      assert.equal(existsSync(join(dataRoot, 'controls', 'layout-live.json')), false);
    }, { settings: { version: 1, activeProfile: 'ptu' }, proto: true });
  } finally { await game.close(); }
});

test('alte buttons aus Config: eine Gruppe; Datei gilt; DELETE führt zur buttons-Gruppe zurück', () =>
  withApp({ buttons: [{ id: 'k', label: 'K', key: 'n' }] }, async (app) => {
    const g = await getLayout(app);
    assert.deepEqual(g.layout.groups.map((x) => x.id), ['main']);
    assert.equal((await put(app, { layout: L([{ id: 'a', label: 'A', key: 'x' }]), rev: g.rev })).status, 200);
    assert.deepEqual((await getLayout(app)).layout.groups.map((x) => x.id), ['g']);
    const d = await (await fetch(url(app, '/layout'), { method: 'DELETE' })).json();
    assert.deepEqual(d.layout.groups.map((x) => x.id), ['main']);
    assert.equal(d.layout.groups[0].buttons[0].id, 'k');
  }));
