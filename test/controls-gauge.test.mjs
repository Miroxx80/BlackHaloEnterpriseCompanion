// Anzeige (gauge): Prüfung im Layout, Grenzen, gemeinsame IDs, kein Weg zum Drücken, Anordnung und Darstellung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { parseLayout, readLayout, layoutToJson, allButtons, LayoutError, LIMITS } from '../dist/modules/controls/layout.js';
import { GAUGE_FIELDS, BUTTON_STATE_FIELDS } from '../dist/modules/controls/telemetry/model.js';
import * as geometry from '../dist/modules/controls/ui/geometry.js';
import { find, setBox, addGauge, updateGauge, removeItem, limitError, uniqueId, addButton } from '../dist/modules/controls/ui/items.js';
import { autoLayout, arrange } from '../dist/modules/controls/ui/arrange.js';
import { gaugeView, isPercentField, GAUGE_FIELD_LABELS, GAUGE_LEVELS } from '../dist/modules/controls/ui/telemetryView.js';

const at = (x, y, w, h) => ({ x, y, w, h });
const gauge = (id, more = {}) => ({ type: 'gauge', id, label: 'Anzeige', field: 'vehicle.speed', ...more });
const loose = (id, more = {}) => ({ type: 'button', id, label: 'B', ...more });
const folder = (id, buttons, more = {}) => ({ type: 'folder', id, label: 'G', code: 'GG', buttons, ...more });
const V2 = (...items) => ({ version: 2, items });
const fails = (raw, re) => assert.throws(() => parseLayout(raw), (e) => e instanceof LayoutError && re.test(e.message), `${re} ${JSON.stringify(raw)}`);

// ---- Layout-Prüfung ----
test('gauge: gültig mit und ohne Platz, beide Stile, Rundweg unverändert', () => {
  for (const raw of [
    V2(gauge('g1')),
    V2(gauge('g1', { style: 'bar', field: 'vehicle.shields' }), gauge('g2', { style: 'number' })),
    V2(gauge('g1', at(0, 0, 160, 100)), loose('b', at(200, 0, 160, 130))),
    V2(gauge('g1', at(0, 0, 80, 60)), gauge('g2', at(100, 0, 800, 400))),
  ]) assert.deepEqual(layoutToJson(parseLayout(raw)), raw);
  for (const field of GAUGE_FIELDS) assert.doesNotThrow(() => parseLayout(V2(gauge('g', { field }))), field);
  const l = parseLayout(V2(gauge('g')));
  assert.equal('style' in layoutToJson(l).items[0], false, 'ohne Stil wird keiner gespeichert');
});

test('gauge: ungültig mit Ort (Feld, Stil, Name, ID, Größe, fremde Elementart)', () => {
  fails(V2(gauge('g', { field: 'vehicle.gear' })), /^Anzeige #1 \("g"\), „Anzeige“: field "vehicle\.gear" ist kein erlaubtes Feld/);
  fails(V2(gauge('g', { field: 'frame.sequence' })), /kein erlaubtes Feld/);
  fails(V2(gauge('g', { field: 'vehicle.boost' })), /kein erlaubtes Feld/);
  fails(V2(gauge('g', { field: undefined })), /field "undefined" ist kein erlaubtes Feld/);
  fails(V2(gauge('g', { field: 'quatsch' })), /kein erlaubtes Feld/);
  fails(V2(gauge('g', { style: 'pie' })), /style muss "number" oder "bar" sein/);
  fails(V2(gauge('g', { style: { face: '#000000' } })), /style muss "number" oder "bar" sein/);
  fails(V2(gauge('g', { label: '' })), /label muss ein Text/);
  fails(V2(gauge('g', { label: 'x'.repeat(41) })), /label muss ein Text/);
  fails(V2(gauge('a b')), /id muss aus/);
  fails(V2(gauge('g', at(0, 0, 75, 60))), /Anzeige #1 \("g"\).*w muss eine Zahl zwischen 80 und 800 sein/);
  fails(V2(gauge('g', at(0, 0, 80, 405))), /h muss eine Zahl zwischen 60 und 400 sein/);
  fails(V2(gauge('g', at(0, 0, 80, 62))), /h muss ein Vielfaches von 5 sein/);
  fails(V2(gauge('g', { x: 0 })), /x, y, w und h gehören zusammen/);
  fails(V2(gauge('g', at(9950, 0, 80, 60))), /ragt über die Fläche hinaus/);
  fails(V2(gauge('g', at(0, 0, 160, 100)), loose('b')), /Entweder haben alle Elemente Platz und Größe oder keines/);
  fails(V2(gauge('g'), loose('b', at(0, 0, 160, 130))), /Entweder haben alle Elemente Platz und Größe oder keines/);
  fails(V2({ type: 'meter', id: 'x' }), /type muss "button", "folder", "panel" oder "gauge" sein/);
});

test('gauge: Anzahl begrenzt', () => {
  const many = (n) => V2(...Array.from({ length: n }, (_, i) => gauge(`g${i}`)));
  assert.doesNotThrow(() => parseLayout(many(LIMITS.gauges)));
  fails(many(LIMITS.gauges + 1), new RegExp(`^Höchstens ${LIMITS.gauges} Anzeigen erlaubt$`));
});

test('gauge: IDs eindeutig, auch gemeinsam mit losen Knöpfen, Knöpfen im Ordner und Ordnern (in jeder Reihenfolge)', () => {
  fails(V2(gauge('g'), gauge('g')), /^Anzeige-ID "g" kommt doppelt vor$/);
  for (const raw of [
    V2(loose('x'), gauge('x')), V2(gauge('x'), loose('x')),
    V2(folder('f', [{ id: 'x', label: 'X' }]), gauge('x')), V2(gauge('x'), folder('f', [{ id: 'x', label: 'X' }])),
    V2(folder('x', []), gauge('x')), V2(gauge('x'), folder('x', [])),
  ]) fails(raw, /^Anzeige-ID "x" ist schon an einen Knopf oder Ordner vergeben$/);
  // Panels haben eigene Namen, eine Anzeige "log" stört sie nicht
  assert.doesNotThrow(() => parseLayout(V2({ type: 'panel', id: 'log' }, gauge('log'))));
});

test('gauge: kein Knopf, nicht in allButtons', () => {
  const l = parseLayout(V2(gauge('g'), loose('b'), folder('f', [{ id: 'c', label: 'C' }])));
  assert.deepEqual(allButtons(l).map((b) => b.id), ['b', 'c']);
});

test('Alte Layouts ohne Anzeige bleiben bytegleich, Vorlagen enthalten keine', () => {
  for (const p of ['src/modules/controls/data/layouts/standard.json', 'test/fixtures/controls/layout-v1.json']) {
    const raw = JSON.parse(readFileSync(p, 'utf8'));
    const out = layoutToJson(readLayout(raw));
    assert.equal(JSON.stringify(out).includes('gauge'), false, p);
    if (raw.version === 2) assert.deepEqual(out, raw, p);
  }
});

test('Grenzen der Anzeige gleich in layout.ts und geometry.js', () => {
  assert.deepEqual(LIMITS.gauge, geometry.LIMITS.gauge);
  assert.equal(LIMITS.gauges, geometry.LIMITS.gauges);
  assert.deepEqual(LIMITS, geometry.LIMITS);
});

test('Felder: nur Zahlen, keine Knopf-Zustände, Auswahl im Dialog = GAUGE_FIELDS', () => {
  assert.deepEqual(Object.keys(GAUGE_FIELD_LABELS).sort(), [...GAUGE_FIELDS].sort());
  for (const f of GAUGE_FIELDS) assert.equal(BUTTON_STATE_FIELDS.includes(f), false, f);
  assert.deepEqual(GAUGE_FIELDS.filter(isPercentField).sort(), ['vehicle.health', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.shields']);
});

// ---- Kein Weg zum Drücken ----
const url = (app, p) => `http://127.0.0.1:${app.port}/api/controls${p}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('REST/WS: Layout mit Anzeige wird gespeichert (LIVE), Drücken der Anzeige-ID löst nichts aus', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-gauge-'));
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'off' } } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
    requestRestart: () => {},
  });
  const logged = [];
  const orig = console.log;
  console.log = (...a) => logged.push(a.join(' '));
  try {
    const g = await (await fetch(url(app, '/layout'))).json();
    const layout = V2(gauge('tempo', { style: 'bar', field: 'vehicle.shields' }), loose('licht', { key: 'l' }));
    const r = await fetch(url(app, '/layout'), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ layout, rev: g.rev }) });
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'controls', 'layout-live.json'), 'utf8')), layout);
    assert.deepEqual((await (await fetch(url(app, '/layout'))).json()).layout, layout);
    assert.equal((await fetch(url(app, '/press/tempo'), { method: 'POST' })).status, 404);

    const msgs = [];
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.send(JSON.stringify({ type: 'controls:press', payload: { id: 'tempo' } }));
    for (let i = 0; i < 100 && !msgs.some((m) => m.type === 'controls:error'); i++) await sleep(20);
    assert.ok(msgs.some((m) => m.type === 'controls:error'));
    assert.equal(msgs.some((m) => m.type === 'controls:pressed'), false);
    ws.close();
    assert.equal(logged.filter((m) => m.includes('Taste gedrückt')).length, 0);
  } finally {
    console.log = orig;
    await app.stop();
  }
});

// ---- Fläche: anlegen, ändern, Grenzen, Anordnung ----
const ctx = { width: 1600, telemetry: true, stacked: false };

test('items: Anzeige anlegen, ändern, verschieben, löschen; ID gemeinsam mit Knöpfen', () => {
  let l = { version: 2, items: [] };
  l = addGauge(l, { id: 'tempo', label: 'Tempo', field: 'vehicle.speed', style: 'number' }, null, ctx);
  assert.deepEqual(l.items, [{ type: 'gauge', id: 'tempo', label: 'Tempo', field: 'vehicle.speed', ...at(0, 0, 160, 100) }]);
  l = addGauge(l, { id: 'schild', label: 'Schild', field: 'vehicle.shields', style: 'bar' }, { w: 300, h: 80 }, ctx);
  const s = find(l, { type: 'gauge', id: 'schild' }).item;
  assert.equal(s.style, 'bar');
  assert.deepEqual([s.w, s.h], [300, 80]);
  assert.doesNotThrow(() => parseLayout(l));
  l = updateGauge(l, { id: 'tempo', label: 'Fahrt', field: 'vehicle.altitude' }, null, ctx);
  assert.deepEqual(find(l, { type: 'gauge', id: 'tempo' }).item, { type: 'gauge', id: 'tempo', label: 'Fahrt', field: 'vehicle.altitude', ...at(0, 0, 160, 100) });
  l = updateGauge(l, { id: 'tempo', label: 'Fahrt', field: 'vehicle.altitude' }, { w: 2000, h: 10 }, ctx);
  const t = find(l, { type: 'gauge', id: 'tempo' }).item;
  assert.deepEqual([t.w, t.h], [LIMITS.gauge.maxW, LIMITS.gauge.minH], 'Größe in den Grenzen');
  l = setBox(l, { type: 'gauge', id: 'tempo' }, at(503, 702, 160, 100), ctx);
  assert.deepEqual([find(l, { type: 'gauge', id: 'tempo' }).item.x, find(l, { type: 'gauge', id: 'tempo' }).item.y], [505, 700]);
  assert.doesNotThrow(() => parseLayout(l));
  assert.equal(uniqueId(l, 'Tempo', 'x'), 'tempo-2', 'Knöpfe bekommen keine ID einer Anzeige');
  l = removeItem(l, { type: 'gauge', id: 'tempo' });
  assert.deepEqual(l.items.map((i) => i.id), ['schild']);
});

test('items: Anzahl der Anzeigen begrenzt (limitError wie der Server)', () => {
  let l = { version: 2, items: [] };
  for (let i = 0; i < LIMITS.gauges; i++) l = addGauge(l, { id: `g${i}`, label: 'G', field: 'vehicle.speed' }, null, ctx);
  assert.equal(limitError(l, ctx), null);
  assert.doesNotThrow(() => parseLayout(l));
  const over = addGauge(l, { id: 'zu-viel', label: 'G', field: 'vehicle.speed' }, null, ctx);
  assert.equal(limitError(over, ctx), `Höchstens ${LIMITS.gauges} Anzeigen möglich.`);
});

test('arrange: Anzeigen ohne Platz werden angeordnet, auch ohne Telemetrie sichtbar', () => {
  const l = V2(gauge('g1'), loose('b'), gauge('g2', { style: 'bar', field: 'vehicle.health' }));
  for (const telemetry of [true, false]) {
    const out = autoLayout(l, 1200, telemetry);
    assert.ok(out.items.every((i) => Number.isFinite(i.x) && Number.isFinite(i.w)), JSON.stringify(out.items));
    assert.doesNotThrow(() => parseLayout(out));
    const g1 = out.items.find((i) => i.id === 'g1');
    assert.deepEqual([g1.w, g1.h], [160, 100]);
    assert.ok(arrange(out, 1200, telemetry).items.some((i) => i.type === 'gauge'));
  }
  const stacked = arrange(l, 400, false);
  assert.equal(stacked.mode, 'stack');
  assert.equal(stacked.items.filter((e) => e.item.type === 'gauge').length, 2);
});

test('items: Knopf neben Anzeigen bekommt eigene ID und freien Platz', () => {
  let l = addGauge({ version: 2, items: [] }, { id: 'knopf', label: 'K', field: 'vehicle.speed' }, null, ctx);
  l = addButton(l, { id: uniqueId(l, 'Knopf', 'knopf'), label: 'Knopf' }, null, ctx);
  assert.doesNotThrow(() => parseLayout(l));
  assert.equal(l.items[1].id, 'knopf-2');
});

// ---- Darstellung ----
const snap = (state, status = 'connected') => ({ source: 'grpc', status, state, hz: 20, seq: 1, ageMs: 5 });

test('gaugeView: Zahl mit Einheit, ohne Balken', () => {
  assert.deepEqual(gaugeView(gauge('g'), snap({ 'vehicle.speed': 123.4 })), { text: '123 m/s', tone: 'plain', ratio: null });
  assert.deepEqual(gaugeView(gauge('g', { field: 'vehicle.altitude' }), snap({ 'vehicle.altitude': 12345 })), { text: '12.345 m', tone: 'plain', ratio: null });
  assert.deepEqual(gaugeView(gauge('g', { field: 'vehicle.verticalSpeed' }), snap({ 'vehicle.verticalSpeed': 2.5 })), { text: '+2,5 m/s', tone: 'plain', ratio: null });
  assert.deepEqual(gaugeView(gauge('g', { field: 'vehicle.shields' }), snap({ 'vehicle.shields': 0.8 })), { text: '80 %', tone: 'plain', ratio: null });
  // Balken nur bei Anteilen
  assert.deepEqual(gaugeView(gauge('g', { style: 'bar' }), snap({ 'vehicle.speed': 50 })), { text: '50 m/s', tone: 'plain', ratio: null });
});

test('gaugeView: Balken und Schwellen (niedrig gelb, kritisch rot)', () => {
  const g = (field) => gauge('g', { field, style: 'bar' });
  assert.deepEqual(gaugeView(g('vehicle.health'), snap({ 'vehicle.health': 0.5 })), { text: '50 %', tone: 'plain', ratio: 0.5 });
  assert.deepEqual(gaugeView(g('vehicle.health'), snap({ 'vehicle.health': GAUGE_LEVELS.low })), { text: '25 %', tone: 'plain', ratio: 0.25 });
  assert.deepEqual(gaugeView(g('vehicle.hydrogenFuel'), snap({ 'vehicle.hydrogenFuel': 0.2 })), { text: '20 %', tone: 'warn', ratio: 0.2 });
  assert.deepEqual(gaugeView(g('vehicle.quantumFuel'), snap({ 'vehicle.quantumFuel': GAUGE_LEVELS.critical })), { text: '10 %', tone: 'warn', ratio: 0.1 });
  assert.deepEqual(gaugeView(g('vehicle.shields'), snap({ 'vehicle.shields': 0.05 })), { text: '5 %', tone: 'bad', ratio: 0.05 });
  assert.deepEqual(gaugeView(g('vehicle.shields'), snap({ 'vehicle.shields': 0 })), { text: '0 %', tone: 'bad', ratio: 0 });
  assert.deepEqual(gaugeView(gauge('g', { field: 'vehicle.shields' }), snap({ 'vehicle.shields': 0.05 })), { text: '5 %', tone: 'bad', ratio: null });
  // Zahlenfelder kennen keine Schwelle
  assert.equal(gaugeView(gauge('g'), snap({ 'vehicle.speed': 0 })).tone, 'plain');
});

test('gaugeView: Schwelle gilt für den gezeigten, gerundeten Wert', () => {
  const g = gauge('g', { field: 'vehicle.shields' });
  // "10 %" ist nie rot, "9 %" immer
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.096 })), { text: '10 %', tone: 'warn', ratio: null });
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.095 })), { text: '10 %', tone: 'warn', ratio: null });
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.094 })), { text: '9 %', tone: 'bad', ratio: null });
  // "25 %" ist nie gelb, "24 %" immer
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.246 })), { text: '25 %', tone: 'plain', ratio: null });
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.244 })), { text: '24 %', tone: 'warn', ratio: null });
  // Ganz knapp über 0 zeigt "0 %" und ist rot
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.004 })), { text: '0 %', tone: 'bad', ratio: null });
  // Für alle Werte in 0,1-%-Schritten passt die Farbe zum gezeigten Text
  for (let i = 0; i <= 1000; i++) {
    const { text, tone } = gaugeView(g, snap({ 'vehicle.shields': i / 1000 }));
    const shown = Number(text.replace(/\D/g, ''));
    assert.equal(tone, shown < 10 ? 'bad' : shown < 25 ? 'warn' : 'plain', `${i / 1000} -> ${text}`);
  }
});

test('gaugeView: ohne Telemetrie oder Wert „–“, eingefroren grau mit letztem Wert', () => {
  const NONE = { text: '–', tone: 'unknown', ratio: null };
  const g = gauge('g', { field: 'vehicle.shields', style: 'bar' });
  assert.deepEqual(gaugeView(g, null), NONE);
  assert.deepEqual(gaugeView(g, undefined), NONE);
  assert.deepEqual(gaugeView(g, { source: 'off', status: 'off', state: {} }), NONE);
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.5 }, 'idle')), NONE);
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.5 }, 'searching')), NONE);
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.5 }, 'error')), NONE);
  assert.deepEqual(gaugeView(g, snap({})), NONE);
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 1.5 })), NONE, 'Anteil außerhalb 0..1');
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 'voll' })), NONE);
  assert.deepEqual(gaugeView(gauge('g', { field: 'vehicle.gear' }), snap({ 'vehicle.gear': 'deployed' })), NONE, 'kein Anzeigefeld');
  assert.deepEqual(gaugeView(g, snap({ 'vehicle.shields': 0.05 }, 'stale')), { text: '5 %', tone: 'stale', ratio: 0.05 });
  assert.deepEqual(gaugeView(gauge('g'), snap({ 'vehicle.speed': 80 }, 'stale')), { text: '80 m/s', tone: 'stale', ratio: null });
  assert.deepEqual(gaugeView(g, snap({}, 'stale')), NONE);
});

test('Gespeicherte Datei mit Anzeige wird byteweise gleich wieder ausgegeben', () => {
  for (const layout of [
    V2(gauge('a', { style: 'bar', field: 'vehicle.health', ...at(0, 0, 160, 100) }), loose('b', at(200, 0, 160, 130))),
    V2(gauge('a'), gauge('b', { style: 'number' })),
  ]) {
    const text = JSON.stringify(layout, null, 2);
    assert.equal(JSON.stringify(layoutToJson(readLayout(JSON.parse(text))), null, 2), text);
  }
});
