// Eigene Buttons je Profil (buttons-<profil>.json): Vorgabe aus der Config, strenge Prüfung, Drücken nur mit der
// Taste aus dem Speicher des Servers, überall löschen vs. auf einem Gerät ausblenden, Formen, Vorlagen
// (data/presets.json) und die reinen Hilfsfunktionen des Button-Dialogs.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { BUTTON_SHAPES, MAX_BUTTONS, createButtonStore, isDuplicate, parsePresets } from '../dist/modules/controls/buttons.js';
import { KEY_NAMES, parseCombo } from '../dist/modules/controls/input/keys.js';
import { isBlockedAction } from '../dist/modules/controls/input/blocklist.js';
import { BUTTON_STATE_FIELDS } from '../dist/modules/controls/telemetry/model.js';
import { SHAPES, comboOf, idOfKey, keyFromCode, normalizeKeySpec, parseAction, parseHold } from '../dist/modules/controls/ui/buttonDefs.js';
import { BUTTON_ICONS, hasIcon } from '../web/icons.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-buttons-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const opts = (dataRoot, controls = {}) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true, ...controls } } },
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
const send = (base, method, path, body, raw) =>
  fetch(`${base}${path}`, { method, headers: body === undefined && raw === undefined ? {} : { 'content-type': 'application/json' }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
const list = async (base) => (await (await fetch(`${base}/buttons`)).json()).buttons;
const fileOf = (dataRoot, p = 'live') => join(dataRoot, 'controls', `buttons-${p}.json`);
const DEV_A = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
const DEV_B = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';
const CONFIG = [
  { id: 'landing-gear', label: 'Fahrwerk', key: 'n', action: 'v_toggle_landing_system', icon: 'gear', state: 'vehicle.gear' },
  { id: 'lights', label: 'Lichter', key: 'L', icon: 'lights' },
];

test('Buttons: ohne Datei gelten die Config-Buttons, gespeichert wird erst bei der ersten Änderung', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    const b = await list(base);
    assert.deepEqual(b.map((x) => [x.id, x.label, x.keys, x.shape]), [['landing-gear', 'Fahrwerk', 'n', 'eckig'], ['lights', 'Lichter', 'l', 'eckig']]);
    assert.equal(b[0].action, 'v_toggle_landing_system');
    assert.equal(b[0].state, 'vehicle.gear');
    assert.equal(existsSync(fileOf(dataRoot)), false, 'noch keine Datei');
    const r = await send(base, 'POST', '/buttons', { label: 'Landeerlaubnis', key: 'Alt+N', icon: 'tower', shape: 'rund' });
    assert.equal(r.status, 200);
    const made = await r.json();
    assert.match(made.id, /^b-[a-z0-9]{8}$/);
    assert.deepEqual([made.label, made.keys, made.icon, made.shape], ['Landeerlaubnis', 'lalt+n', 'tower', 'rund']);
    const disk = JSON.parse(readFileSync(fileOf(dataRoot), 'utf8'));
    assert.equal(disk.version, 1);
    assert.deepEqual(disk.buttons.map((x) => x.id), ['landing-gear', 'lights', made.id]);
    assert.equal(disk.buttons[0].shape, undefined, 'Standardform steht nicht in der Datei');
    assert.ok(disk.buttons.every((x) => !('style' in x)), 'ohne Gestaltung kein style in der Datei');
    assert.equal(made.style, undefined);
  }, { buttons: CONFIG });
  // Nach dem Neustart gilt die Datei, auch wenn die Config andere Buttons hat
  await withApp(dataRoot, async (base) => {
    assert.deepEqual((await list(base)).map((x) => x.label), ['Fahrwerk', 'Lichter', 'Landeerlaubnis']);
  }, { buttons: [{ id: 'other', label: 'Anders', key: 'x' }] });
});

test('Buttons: strenge Prüfung mit deutschen Meldungen, nichts gespeichert', async () => {
  const dataRoot = newRoot();
  const ok = { label: 'Test', key: 'f1' };
  const bad = [
    [{ ...ok, label: '' }, /Beschriftung darf nicht leer sein/],
    [{ ...ok, label: '   ' }, /Beschriftung darf nicht leer sein/],
    [{ ...ok, label: 'x'.repeat(41) }, /Beschriftung höchstens 40 Zeichen/],
    [{ ...ok, label: 'A​B' }, /unsichtbaren Zeichen/],
    [{ ...ok, label: 'A‮B' }, /unsichtbaren Zeichen/],
    [{ ...ok, label: 'A\nB' }, /Zeilenumbrüche/],
    [{ ...ok, label: 42 }, /Beschriftung muss Text sein/],
    [{ ...ok, key: 'gibtsnicht' }, /Taste: Unbekannte Taste "gibtsnicht"/],
    [{ ...ok, key: 'n+n' }, /Taste doppelt/],
    [{ ...ok, key: 'lalt+lctrl+lshift+ralt+n' }, /Höchstens 4 Tasten/],
    [{ ...ok, key: 'lalt+' }, /Ungültige Tastenangabe/],
    [{ ...ok, key: 5 }, /Taste muss ein Tastenname sein/],
    [{ ...ok, action: 'V Lights' }, /Spiel-Aktion muss ein Aktionsname sein/],
    [{ ...ok, action: 'v_self_destruct' }, /gesperrt/],
    [{ ...ok, action: 'v_eject' }, /gesperrt/],
    [{ ...ok, icon: 'gibtsnicht' }, /Symbol "gibtsnicht" gibt es nicht/],
    [{ ...ok, icon: '<svg>' }, /Symbol/],
    [{ ...ok, state: 'vehicle.speed' }, /Zustand "vehicle.speed" ist kein erlaubtes Feld/],
    [{ ...ok, shape: 'oval' }, /Form muss eine von eckig, schraeg, rund, abgerundet oder eine eigene Form \(custom:<id>\) sein/],
    [{ ...ok, shape: 'schräg' }, /Form/],
    [{ ...ok, hold: 5 }, /Halten muss eine ganze Zahl zwischen 10 und 10000/],
    [{ ...ok, hold: 12.5 }, /Halten/],
    [{ ...ok, id: 'mine' }, /Unbekannte Felder: id/],
    [{ ...ok, combo: { keys: [] } }, /Unbekannte Felder: combo/],
    [{ key: 'f1' }, /Beschriftung/],
    [{ label: 'X' }, /Taste/],
    [[ok], /Button muss ein Objekt sein/],
  ];
  await withApp(dataRoot, async (base) => {
    for (const [body, re] of bad) {
      const r = await send(base, 'POST', '/buttons', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match((await r.json()).error, re, JSON.stringify(body));
    }
    let r = await send(base, 'POST', '/buttons', undefined, '{kaputt');
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, 'Button ist kein gültiges JSON');
    r = await send(base, 'POST', '/buttons', undefined, JSON.stringify({ label: 'x'.repeat(9000), key: 'n' }));
    assert.equal(r.status, 413);
    assert.match((await r.json()).error, /Button ist zu groß \(höchstens 8 KB\)/);
    assert.equal(existsSync(fileOf(dataRoot)), false, 'nichts gespeichert');
    // Gültige Grenzfälle: 40 Zeichen (auch Emoji), alle Formen, alle Zustände, Halten
    const label40 = '😀'.repeat(40);
    for (const [i, shape] of BUTTON_SHAPES.entries()) {
      r = await send(base, 'POST', '/buttons', { label: i ? `Form ${shape}` : label40, key: 'lalt+f1', shape, state: BUTTON_STATE_FIELDS[i], hold: 10000, action: 'v_lights', icon: 'gear' });
      assert.equal(r.status, 200, shape);
      assert.equal((await r.json()).shape, shape);
    }
  });
});

test('Buttons: ändern (PATCH, null löscht), löschen, 404, Höchstzahl', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    let r = await send(base, 'PATCH', '/buttons/lights', { label: 'Licht', shape: 'schraeg', action: 'v_lights', hold: 300 });
    assert.equal(r.status, 200);
    let b = await r.json();
    assert.deepEqual([b.label, b.keys, b.shape, b.action, b.hold], ['Licht', 'l', 'schraeg', 'v_lights', 300]);
    r = await send(base, 'PATCH', '/buttons/lights', { hold: null, action: null, shape: null, icon: null });
    b = await r.json();
    assert.deepEqual([b.hold, b.action, b.shape, b.icon], [undefined, undefined, 'eckig', undefined]);
    r = await send(base, 'PATCH', '/buttons/lights', { label: null });
    assert.equal(r.status, 400);
    r = await send(base, 'PATCH', '/buttons/lights', { key: 'nope' });
    assert.equal(r.status, 400);
    assert.equal((await send(base, 'PATCH', '/buttons/gibtsnicht', { label: 'X' })).status, 404);
    assert.equal((await send(base, 'DELETE', '/buttons/gibtsnicht')).status, 404);
    assert.equal((await send(base, 'DELETE', '/buttons/lights')).status, 200);
    assert.deepEqual((await list(base)).map((x) => x.id), ['landing-gear']);
    for (let i = 1; i < MAX_BUTTONS; i++) assert.equal((await send(base, 'POST', '/buttons', { label: `B${i}`, key: 'f2' })).status, 200);
    r = await send(base, 'POST', '/buttons', { label: 'Zu viel', key: 'f2' });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /Höchstens 64 Buttons/);
  }, { buttons: CONFIG });
});

test('Buttons: Drücken nimmt Taste und Aktion aus dem Speicher des Servers, nie vom Client', async () => {
  const dataRoot = newRoot();
  const logged = [];
  const orig = console.log;
  console.log = (...a) => {
    logged.push(a.join(' '));
  };
  try {
    await withApp(dataRoot, async (base) => {
      await send(base, 'PATCH', '/buttons/lights', { key: 'ralt+l' });
      logged.length = 0;
      const r = await send(base, 'POST', '/press/lights', { key: 'f12', keys: 'f12', action: 'v_self_destruct' });
      assert.equal(r.status, 200);
      const presses = logged.filter((m) => m.includes('[mock] Taste gedrückt'));
      assert.equal(presses.length, 1, logged.join('\n'));
      assert.match(presses[0], /Taste gedrückt: ralt\+l$/);
      // Gelöschter Button kann nicht mehr gedrückt werden
      await send(base, 'DELETE', '/buttons/lights');
      assert.equal((await send(base, 'POST', '/press/lights')).status, 404);
    }, { buttons: CONFIG });
  } finally {
    console.log = orig;
  }
});

test('Buttons: Änderungen werden an alle Geräte gemeldet (WebSocket "controls:buttons")', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base, app) => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    const got = [];
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'controls:buttons') got.push(m.payload);
    });
    await new Promise((res, rej) => {
      ws.addEventListener('open', res);
      ws.addEventListener('error', rej);
    });
    await send(base, 'POST', '/buttons', { label: 'Neu', key: 'f3' });
    await send(base, 'DELETE', '/buttons/lights');
    for (let i = 0; i < 50 && got.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    ws.close();
    assert.deepEqual(got, [{ profile: 'live', removed: [] }, { profile: 'live', removed: ['lights'] }]);
  }, { buttons: CONFIG });
});

test('Buttons: überall löschen vs. auf einem Gerät ausblenden (hidden in der Anordnung)', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    const put = (dev, body) => send(base, 'PUT', `/canvas?device=${dev}`, body);
    // Gerät A blendet "lights" aus, Gerät B hat es an einer Position
    let r = await put(DEV_A, { version: 2, items: { 'landing-gear': { x: 0, y: 0, w: 16, h: 12 } }, hidden: ['lights'] });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).hidden, ['lights']);
    assert.equal((await put(DEV_B, { version: 2, items: { lights: { x: 0, y: 0, w: 16, h: 12 } } })).status, 200);
    // Prüfung von hidden
    const bad = [
      [{ hidden: 'lights' }, /hidden muss eine Liste sein/],
      [{ hidden: ['gibtsnicht'] }, /Unbekanntes Element "gibtsnicht" in hidden/],
      [{ hidden: ['@ship'] }, /Unbekanntes Element "@ship"/],
      [{ hidden: ['lights', 'lights'] }, /doppelt ausgeblendet/],
      [{ hidden: [1] }, /nur IDs von Buttons und Panels/],
      [{ hidden: ['lights'], items: { lights: { x: 0, y: 0, w: 16, h: 12 } } }, /ausgeblendet und hat deshalb keine Position/],
      [{ hidden: ['lights', 'landing-gear', 'x'] }, /Mehr ausgeblendete Elemente als Elemente|Unbekanntes Element/],
    ];
    for (const [extra, re] of bad) {
      r = await put(DEV_A, { version: 2, items: {}, ...extra });
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.match((await r.json()).error, re);
    }
    assert.deepEqual((await (await fetch(`${base}/canvas?device=${DEV_A}`)).json()).hidden, ['lights'], 'unverändert');
    // Ausgeblendet heißt nicht gelöscht: der Button bleibt im Profil
    assert.ok((await list(base)).some((b) => b.id === 'lights'));
    // Überall löschen: fällt aus beiden Anordnungen heraus (beim Laden still)
    assert.equal((await send(base, 'DELETE', '/buttons/lights')).status, 200);
    const a = await (await fetch(`${base}/canvas?device=${DEV_A}`)).json();
    const b = await (await fetch(`${base}/canvas?device=${DEV_B}`)).json();
    assert.deepEqual(a.hidden, []);
    assert.deepEqual(b.items, {});
    // Danach ist "lights" auch für hidden unbekannt
    assert.equal((await put(DEV_A, { version: 2, items: {}, hidden: ['lights'] })).status, 400);
  }, { buttons: CONFIG });
  // Datei mit unbekannten und ungültigen Einträgen in hidden: beim Laden still weggelassen
  const file = join(dataRoot, 'controls', 'layouts', `${DEV_A}-live.json`);
  writeFileSync(file, JSON.stringify({ version: 1, items: {}, hidden: ['landing-gear', 'weg', '@ship', 7, 'landing-gear'] }));
  await withApp(dataRoot, async (base) => {
    assert.deepEqual((await (await fetch(`${base}/canvas?device=${DEV_A}`)).json()).hidden, ['landing-gear']);
  }, { buttons: CONFIG });
});

test('Buttons: Datei nachsichtig lesen (ungültige Einträge weg), kaputte Datei -> Sicherung, sonst Config', () => {
  const dataDir = newRoot();
  const warnings = [];
  const make = () => createButtonStore({ dataDir, profile: () => 'live', seed: CONFIG, hasIcon, warn: (m) => warnings.push(m) });
  writeFileSync(join(dataDir, 'buttons-live.json'), JSON.stringify({
    version: 1,
    buttons: [
      { id: 'a', label: 'A', key: 'n' },
      { id: 'a', label: 'Doppelt', key: 'm' },
      { id: 'b', label: '', key: 'n' },
      { id: 'c', label: 'C', key: 'gibtsnicht' },
      { id: 'd', label: 'D', key: 'f1', icon: 'gibtsnicht', shape: 'rund' },
      { id: 'has space', label: 'E', key: 'f1' },
      { id: 'f', label: 'F', key: 'f1', action: 'v_self_destruct' },
    ],
  }));
  let store = make();
  assert.deepEqual(store.list().map((b) => [b.id, b.icon, b.shape]), [['a', undefined, 'eckig'], ['d', undefined, 'rund']]);
  assert.ok(warnings.length >= 5);
  // Änderung -> alte lesbare Datei wird Sicherung; kaputte Hauptdatei -> Sicherung gilt
  store.create({ label: 'Neu', key: 'f4' });
  assert.ok(existsSync(join(dataDir, 'buttons-live.json.bak')));
  writeFileSync(join(dataDir, 'buttons-live.json'), 'kaputt');
  store = make();
  assert.deepEqual(store.list().map((b) => b.id), ['a', 'd']);
  // Beide kaputt -> Config
  writeFileSync(join(dataDir, 'buttons-live.json.bak'), '{"version":2}');
  store = make();
  assert.deepEqual(store.list().map((b) => b.id), ['landing-gear', 'lights']);
  // PTU hat eine eigene Liste
  const ptu = createButtonStore({ dataDir, profile: () => 'ptu', seed: [], hasIcon, warn: () => {} });
  assert.deepEqual(ptu.list(), []);
  ptu.create({ label: 'PTU', key: 'f5' });
  assert.ok(existsSync(join(dataDir, 'buttons-ptu.json')));
  assert.deepEqual(make().list().map((b) => b.id), ['landing-gear', 'lights']);
});

test('Buttons: IDs vom Server kollidieren nie mit Panels oder Gestaltungselementen', () => {
  const dataDir = newRoot();
  let n = 0;
  // Zufall liefert erst eine vorhandene ID, dann eine neue
  const store = createButtonStore({
    dataDir, profile: () => 'live', seed: [{ id: 'b-aaaaaaaa', label: 'X', key: 'n' }], hasIcon, warn: () => {},
    random: () => new Uint8Array(8).fill(n++ === 0 ? 0 : 1),
  });
  const b = store.create({ label: 'Y', key: 'm' });
  assert.equal(b.id, 'b-bbbbbbbb');
  assert.ok(!b.id.startsWith('@') && !b.id.startsWith('#'));
});

test('Vorlagen: Datei gültig (Tasten im Treiber, Symbole, keine doppelten Aktionen, nichts Gesperrtes)', () => {
  const raw = JSON.parse(readFileSync(new URL('../src/modules/controls/data/presets.json', import.meta.url), 'utf8'));
  const presets = parsePresets(raw, hasIcon);
  assert.deepEqual(presets.map((p) => p.id), ['flug', 'kampf', 'mining', 'salvage']);
  assert.deepEqual(presets.map((p) => p.name), ['Flug & Landung', 'Kampf', 'Mining', 'Salvage & Fracht']);
  for (const p of presets) {
    assert.ok(p.source.length && p.source.every((s) => /defaultProfile\.xml/.test(s)), `${p.id}: Quelle`);
    const actions = new Set();
    for (const b of p.buttons) {
      const combo = parseCombo(b.key);
      assert.equal(combo.spec, b.key, `${p.id}/${b.label}: Taste schon normalisiert`);
      assert.ok(combo.keys.every((k) => KEY_NAMES.includes(k.name)));
      assert.ok(hasIcon(b.icon) && BUTTON_ICONS.includes(b.icon), `${p.id}/${b.label}: Symbol ${b.icon}`);
      assert.ok(b.action && !isBlockedAction(b.action), `${p.id}/${b.label}: Aktion`);
      assert.ok(!actions.has(b.action), `${p.id}: Aktion ${b.action} doppelt`);
      actions.add(b.action);
      if (b.state) assert.ok(BUTTON_STATE_FIELDS.includes(b.state));
    }
  }
  // delayed_press-Aktionen im Spiel brauchen Halten über 0,25 s
  const held = presets.flatMap((p) => p.buttons).filter((b) => ['v_autoland', 'v_master_mode_cycle_long'].includes(b.action));
  assert.ok(held.length >= 2 && held.every((b) => b.hold >= 300));
  // Fehlerhafte Vorlagen werden abgelehnt
  const bad = (mut) => {
    const copy = structuredClone(raw);
    mut(copy);
    return () => parsePresets(copy, hasIcon);
  };
  assert.throws(bad((c) => { c.presets[0].buttons[0].key = 'gibtsnicht'; }), /Unbekannte Taste/);
  assert.throws(bad((c) => { c.presets[0].buttons[0].icon = 'gibtsnicht'; }), /Symbol/);
  assert.throws(bad((c) => { c.presets[1].id = c.presets[0].id; }), /doppelt/);
  assert.throws(bad((c) => { c.presets[0].source = ['unbekannt']; }), /Quelle/);
  assert.throws(bad((c) => { c.presets[0].buttons[0].action = 'v_eject'; }), /gesperrt/);
});

test('Vorlagen: Hinzufügen überspringt Vorhandenes (gleiche Aktion bzw. Taste), Ersetzen tauscht alles', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    const { presets } = await (await fetch(`${base}/presets`)).json();
    const flug = presets.find((p) => p.id === 'flug');
    let r = await send(base, 'POST', '/presets/flug', { mode: 'add' });
    assert.equal(r.status, 200);
    let res = await r.json();
    // Fahrwerk (gleiche Aktion) und Lichter (Taste l, ohne Aktion im Bestand) sind schon da
    assert.deepEqual(res.skipped, ['Fahrwerk', 'Lichter']);
    assert.equal(res.added.length, flug.buttons.length - 2);
    assert.deepEqual(res.removed, []);
    assert.equal(res.buttons.length, 2 + flug.buttons.length - 2);
    // Nochmal: alles schon da
    res = await (await send(base, 'POST', '/presets/flug', { mode: 'add' })).json();
    assert.equal(res.added.length, 0);
    assert.equal(res.skipped.length, flug.buttons.length);
    // Ersetzen
    res = await (await send(base, 'POST', '/presets/kampf', { mode: 'replace' })).json();
    assert.ok(res.removed.includes('landing-gear') && res.removed.includes('lights'));
    const after = await list(base);
    assert.deepEqual(after.map((b) => b.label), presets.find((p) => p.id === 'kampf').buttons.map((b) => b.label));
    assert.ok(after.every((b) => /^b-[a-z0-9]{8}$/.test(b.id)));
    assert.equal(new Set(after.map((b) => b.id)).size, after.length);
    // Fehler
    assert.equal((await send(base, 'POST', '/presets/gibtsnicht', { mode: 'add' })).status, 404);
    for (const body of [{}, { mode: 'alles' }, { mode: 'add', extra: 1 }, []]) {
      r = await send(base, 'POST', '/presets/flug', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match((await r.json()).error, /mode muss "replace"/);
    }
  }, { buttons: CONFIG });
});

test('Vorlagen: Duplikat-Regel', () => {
  assert.equal(isDuplicate({ key: 'n', action: 'v_a' }, { key: 'm', action: 'v_a' }), true);
  assert.equal(isDuplicate({ key: 'n', action: 'v_a' }, { key: 'n', action: 'v_b' }), false, 'gleiche Taste, andere Aktion (z. B. Fahrwerk/Autolandung)');
  assert.equal(isDuplicate({ key: 'n' }, { key: 'n', action: 'v_b' }), true);
  assert.equal(isDuplicate({ key: 'n' }, { key: 'm' }), false);
});

test('Buttons: Kombinationen, die Windows selbst verarbeitet, sind gesperrt (Server, Datei, Oberfläche)', async () => {
  const blocked = ['lalt+tab', 'alt+f4', 'ralt+escape', 'lalt+space', 'lctrl+escape', 'ctrl+shift+esc', 'lshift+lalt+tab', 'rctrl+lalt+delete'];
  for (const k of blocked) assert.throws(() => parseCombo(k), /gesperrt: Windows/, k);
  for (const k of ['lalt+n', 'tab', 'escape', 'lctrl+tab', 'f4', 'lshift+escape', 'space', 'lalt+f5']) assert.doesNotThrow(() => parseCombo(k), k);
  const keys = { keys: KEY_NAMES, aliases: { alt: 'lalt', ctrl: 'lctrl', esc: 'escape', shift: 'lshift' } };
  for (const k of ['alt+tab', 'Alt+F4', 'ctrl+shift+esc', 'ctrl+esc']) assert.match(normalizeKeySpec(k, keys).error, /gesperrt/, k);
  assert.equal(normalizeKeySpec('alt+n', keys), 'lalt+n');
  // Datei: Eintrag fällt mit Warnung weg
  const dataDir = newRoot();
  const warnings = [];
  writeFileSync(join(dataDir, 'buttons-live.json'), JSON.stringify({ version: 1, buttons: [{ id: 'a', label: 'A', key: 'n' }, { id: 'x', label: 'Weg', key: 'lalt+f4' }] }));
  const store = createButtonStore({ dataDir, profile: () => 'live', seed: [], hasIcon, warn: (m) => warnings.push(m) });
  assert.deepEqual(store.list().map((b) => b.id), ['a']);
  assert.ok(warnings.some((w) => /gesperrt/.test(w)));
  // API: 400, nichts gespeichert
  const root = newRoot();
  await withApp(root, async (base) => {
    for (const key of ['lalt+tab', 'lalt+f4', 'lctrl+lshift+escape', 'lctrl+escape']) {
      const res = await send(base, 'POST', '/buttons', { label: 'X', key });
      assert.equal(res.status, 400, key);
      assert.match((await res.json()).error, /gesperrt/);
    }
    const id = (await list(base))[0].id;
    assert.equal((await send(base, 'PATCH', `/buttons/${id}`, { key: 'lalt+tab' })).status, 400);
    assert.equal(existsSync(fileOf(root)), false);
  });
});

test('Buttons: Sicherung bleibt erhalten, wenn die Hauptdatei gültiges JSON, aber nicht nutzbar ist', () => {
  for (const bad of [{ version: 1, buttons: 'x' }, { version: 2, buttons: [] }]) {
    const dataDir = newRoot();
    const good = { version: 1, buttons: [{ id: 'gut', label: 'Gut', key: 'f5' }] };
    writeFileSync(join(dataDir, 'buttons-live.json'), JSON.stringify(bad));
    writeFileSync(join(dataDir, 'buttons-live.json.bak'), JSON.stringify(good));
    const store = createButtonStore({ dataDir, profile: () => 'live', seed: [], hasIcon, warn: () => {} });
    assert.deepEqual(store.list().map((b) => b.id), ['gut'], 'Sicherung gilt');
    store.create({ label: 'Neu', key: 'f6' });
    assert.deepEqual(JSON.parse(readFileSync(join(dataDir, 'buttons-live.json.bak'), 'utf8')), good, 'gute Sicherung nicht überschrieben');
  }
});

test('Buttons: Beschriftung ohne unsichtbare oder leer wirkende Zeichen, Emoji mit Verbinder erlaubt', () => {
  const store = createButtonStore({ dataDir: newRoot(), profile: () => 'live', seed: [], hasIcon, warn: () => {} });
  for (const label of ['\u3164', '\u2800', 'A\u{E0041}\u{E0042}', '\u115f', '\uffa0x', 'A\u200dB', '\u200d\u{1F468}']) {
    assert.throws(() => store.create({ label, key: 'n' }), /unsichtbaren Zeichen/, JSON.stringify(label));
  }
  for (const label of ['\u{1F468}\u200d\u{1F469}\u200d\u{1F467}', '\u{1F469}\u{1F3FD}\u200d\u{1F680} Start', '\u2764\ufe0f\u200d\u{1F525}']) {
    assert.equal(store.create({ label, key: 'n' }).label, label);
  }
});

test('UI: Tastenerfassung und Prüfung im Button-Dialog', () => {
  assert.equal(keyFromCode('KeyZ'), 'z'); // deutsche Tastatur: Taste mit "Y"
  assert.equal(keyFromCode('Digit0'), '0');
  assert.equal(keyFromCode('Numpad7'), 'np_7');
  assert.equal(keyFromCode('F24'), 'f24');
  assert.equal(keyFromCode('AltRight'), 'ralt');
  assert.equal(keyFromCode('IntlBackslash'), 'oem_102');
  assert.equal(keyFromCode('MetaLeft'), null);
  assert.equal(keyFromCode('F25'), null);
  // Jeder erkannte Name ist ein Name des Treibers
  const codes = ['Escape', 'Tab', 'Enter', 'Space', 'Backquote', 'Quote', 'NumpadEnter', 'NumpadDecimal', 'PageUp', 'Delete', 'ArrowLeft', 'KeyA', 'F1'];
  for (const c of codes) assert.ok(KEY_NAMES.includes(keyFromCode(c)), c);
  assert.equal(comboOf(['n', 'lalt']), 'lalt+n');
  assert.equal(comboOf(['ralt', 'lshift', 'k']), 'lshift+ralt+k');
  const keys = { keys: KEY_NAMES, aliases: { alt: 'lalt', strg: 'lctrl', entf: 'delete' } };
  assert.equal(normalizeKeySpec('Alt+N', keys), 'lalt+n');
  assert.equal(normalizeKeySpec(' strg + entf ', keys), 'lctrl+delete');
  assert.match(normalizeKeySpec('alt+gibtsnicht', keys).error, /Unbekannte Taste/);
  assert.match(normalizeKeySpec('n+n', keys).error, /doppelt/);
  assert.match(normalizeKeySpec('', keys).error, /Bitte/);
  assert.equal(parseHold(''), null);
  assert.equal(parseHold('500'), 500);
  assert.ok(parseHold('5').error);
  assert.equal(parseAction(' v_lights '), 'v_lights');
  assert.ok(parseAction('V Lights').error);
  assert.deepEqual(SHAPES.map((s) => s.id), [...BUTTON_SHAPES]);
  const bs = [{ id: 'lights' }, { id: '@log' }, { id: '#x' }];
  assert.equal(idOfKey('lights', bs), 'lights');
  assert.equal(idOfKey('@@log', bs), '@log');
  assert.equal(idOfKey('@#x', bs), '#x');
  assert.equal(idOfKey('@log', bs), null, 'Panel ist kein Button');
});

test('Icons: Auswahl für Buttons gibt es alle im Sprite', () => {
  assert.ok(BUTTON_ICONS.length >= 30);
  for (const n of BUTTON_ICONS) assert.ok(hasIcon(n), n);
  assert.equal(new Set(BUTTON_ICONS).size, BUTTON_ICONS.length);
});
