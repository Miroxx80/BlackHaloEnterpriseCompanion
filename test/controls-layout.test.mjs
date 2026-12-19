// Controls-Layout: Vorlagen, strenge Prüfung, Speicher (layout-<profil>.json mit Sicherung) und REST/WS.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { startFakeGame, copyProto } from './helpers/fakeGame.mjs';
import { isBlockedAction } from '../dist/modules/controls/input/blocklist.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { parseLayout, readLayout, layoutToJson, allButtons, LayoutError, LIMITS } from '../dist/modules/controls/layout.js';
import { createLayoutStore, loadTemplate, LayoutConflictError } from '../dist/modules/controls/layoutStore.js';
import * as geometry from '../dist/modules/controls/ui/geometry.js';
import { find, updateButton } from '../dist/modules/controls/ui/items.js';
import { hasIcon } from '../web/icons.js';

const live = JSON.parse(readFileSync('src/modules/controls/data/layouts/live.json', 'utf8'));
const ptu = JSON.parse(readFileSync('src/modules/controls/data/layouts/ptu.json', 'utf8'));
const folder = (id, buttons, extra = {}) => ({ type: 'folder', id, label: 'G', code: 'GG', buttons, ...extra });
const L = (buttons, extra) => ({ version: 2, items: [folder('g', buttons, extra)] });
const V1 = (buttons, extra = {}) => ({ version: 1, groups: [{ id: 'g', label: 'G', code: 'GG', buttons, ...extra }] });
const folders = (l) => l.items.filter((i) => i.type === 'folder');
/** Ordner in der Form der Version 1, zum Vergleich mit den Vorlagen. */
const asGroups = (l) => folders(l).map(({ type, ...g }) => g);
const refs = (l) => l.items.map((i) => `${i.type}:${i.id}`);

test('Vorlage LIVE: Gruppen, Reihenfolge, Tasten, Halten', () => {
  const l = readLayout(live);
  assert.deepEqual(folders(l).map((g) => [g.id, g.code, g.label]), [
    ['start', 'ST', 'Start und Landung'], ['flight', 'FL', 'Flug'], ['ship', 'SC', 'Schiff'], ['power', 'EN', 'Energie'], ['defense', 'AB', 'Abwehr']]);
  const rows = folders(l).map((g) => g.buttons.map((b) => [b.id, b.combo?.spec, b.hold]));
  assert.deepEqual(rows, [
    [['flight-ready', 'ralt+r', undefined], ['landing-gear', 'n', undefined], ['vtol', 'k', undefined], ['landing-request', 'lalt+n', undefined], ['auto-land', 'n', 500]],
    [['scm-nav', 'b', 500], ['decoupled', 'c', undefined], ['cruise', 'lalt+c', undefined]],
    [['lights', 'l', undefined], ['doors', 'ralt+o', undefined], ['portlocks', 'ralt+k', undefined], ['scan-mode', 'v', undefined], ['scan-ping', 'tab', undefined], ['mining-salvage', 'm', undefined], ['exit-seat', 'y', 1000]],
    [['ship-power', 'u', undefined], ['engines', 'i', undefined]],
    [['decoy', 'h', undefined]]]);
  assert.equal(folders(l)[0].buttons[0].guarded, true);
  assert.equal(allButtons(l).filter((b) => b.guarded).length, 1);
  const label = (id) => allButtons(l).find((b) => b.id === id).label;
  assert.equal(allButtons(l).find((b) => b.id === 'doors').note, 'Im Spiel belegen');
  assert.equal(label('portlocks'), 'Halterungen');
  assert.deepEqual([label('scan-mode'), label('scan-ping')], ['Scan-Modus', 'Scan-Ping']);
});

test('Vorlage PTU: Aufbau wie LIVE (Panels, vier Ordner), Tasten und Spiel-Aktionen', () => {
  assert.equal(ptu.version, 2);
  const l = readLayout(ptu);
  assert.deepEqual(refs(l), ['panel:instruments', 'panel:ship', 'folder:start', 'folder:flight', 'folder:ship', 'folder:power', 'panel:log']);
  assert.deepEqual(folders(l).map((g) => [g.id, g.label]), [['start', 'Start und Landung'], ['flight', 'Flug'], ['ship', 'Schiff'], ['power', 'Energie']]);
  const rows = folders(l).map((g) => g.buttons.map((b) => [b.id, b.combo?.spec, b.hold, b.action, b.state]));
  assert.deepEqual(rows, [
    [['flight-ready', 'ralt+r', undefined, 'v_flightready', undefined],
      ['landing-gear', 'n', undefined, 'v_toggle_landing_system', 'vehicle.gear'],
      ['vtol', 'k', undefined, 'v_vtol_toggle', 'vehicle.vtol'],
      ['landing-request', 'lalt+n', undefined, 'v_atc_request', undefined]],
    [['scm-nav', 'b', 500, 'v_master_mode_cycle', 'vehicle.masterMode'],
      ['decoupled', 'c', undefined, 'v_ifcs_vector_decoupling_toggle', 'vehicle.ifcs.decoupled']],
    [['lights', 'l', undefined, 'v_lights', 'vehicle.lights'],
      ['doors', 'ralt+o', undefined, 'v_toggle_all_doors', 'vehicle.doors'],
      ['portlocks', 'ralt+k', undefined, 'v_toggle_all_portlocks', undefined],
      ['scan-mode', 'v', undefined, 'v_set_scan_mode', 'actor.operatorMode'],
      ['scan-ping', 'tab', 1000, 'v_invoke_ping', undefined],
      ['mining-mode', 'm', undefined, 'v_set_mining_mode', 'actor.operatorMode'],
      ['salvage-mode', 'm', undefined, 'v_set_salvage_mode', 'actor.operatorMode']],
    [['ship-power', 'u', undefined, 'v_power_toggle', 'vehicle.power'],
      ['engines', 'i', undefined, 'v_power_toggle_thrusters', 'vehicle.power.engines']]]);
  assert.equal(allButtons(l).find((b) => b.id === 'flight-ready').guarded, true);
  assert.equal(allButtons(l).filter((b) => b.guarded).length, 1);
  // Jeder PTU-Knopf hat eine Spiel-Aktion (Standardtreiber dort: game-action)
  assert.equal(allButtons(l).every((b) => typeof b.action === 'string'), true);
});

test('Vorlagen: Symbole vorhanden, Tasten schon normalisiert, nichts Gesperrtes, unverändert speicherbar', () => {
  // LIVE liegt noch als Version 1 vor (groups), PTU als Version 2 (items)
  assert.deepEqual(asGroups(layoutToJson(readLayout(live))), live.groups);
  assert.deepEqual(layoutToJson(readLayout(ptu)), ptu);
  for (const buttons of [live.groups.flatMap((g) => g.buttons), ptu.items.flatMap((i) => i.buttons ?? [])]) {
    assert.ok(buttons.length > 0);
    for (const b of buttons) {
      assert.ok(hasIcon(b.icon), `${b.id}: Symbol ${b.icon}`);
      assert.equal(parseCombo(b.key).spec, b.key, b.id);
      assert.equal(b.action !== undefined && isBlockedAction(b.action), false, b.id);
    }
  }
});

test('Prüffunktion: Knopf ohne Taste erlaubt, leere Ordner und leeres Layout erlaubt', () => {
  assert.equal(parseLayout(L([{ id: 'a', label: 'A' }])).items[0].buttons[0].combo, undefined);
  assert.deepEqual(parseLayout(L([])).items[0].buttons, []);
  assert.deepEqual(parseLayout({ version: 2, items: [] }).items, []);
});

test('Prüffunktion: Fehler mit Ort', () => {
  for (const [raw, re] of [
    [{ version: 3, items: [] }, /^Layout: version muss 2 sein$/],
    [{ items: [] }, /^Layout: version muss 2 sein$/],
    [null, /^Layout: version muss 2 sein$/],
    [{ version: 2, groups: [] }, /^Layout: items muss eine Liste sein$/],
    [{ version: 2, items: [null] }, /Element #1: type muss/],
    [{ version: 2, items: [{ type: 'group', id: 'g' }] }, /Element #1 \("g"\): type muss/],
    [L([{ id: 'x', label: 'X', key: 'alt+gibtsnicht' }]), /Button #1 \("x"\) in Ordner "g".*Unbekannte Taste "gibtsnicht"/],
    [L([{ id: 'x', label: 'X', key: 'n', hold: 5 }]), /hold muss eine Zahl zwischen 10 und 10000 sein/],
    [L([{ id: 'x', label: 'X', key: 'n', hold: 10001 }]), /hold/],
    [L([{ id: 'x', label: 'X', icon: 'kein icon' }]), /icon muss ein Icon-Name sein/],
    [L([{ id: 'x', label: 'X', state: 'vehicle.gears' }]), /state "vehicle\.gears"/],
    [L([{ id: 'x', label: 'X', action: 'v_self_destruct' }]), /gesperrt/],
    [L([{ id: 'x', label: 'X', key: 'alt+f4' }]), /: "lalt\+f4" ist gesperrt/],
    [L([{ id: 'x', label: 'X', key: 'ralt+f4' }]), /: "ralt\+f4" ist gesperrt/],
    [L([{ id: 'x', label: 'X' }, { id: 'x', label: 'Y' }]), /Button-ID "x" kommt doppelt vor/],
    [{ version: 2, items: [folder('a', [{ id: 'x', label: 'X' }]), folder('b', [{ id: 'x', label: 'X' }])] }, /Button-ID "x" kommt doppelt vor/],
    [{ version: 2, items: [{ type: 'button', id: 'x', label: 'X' }, folder('b', [{ id: 'x', label: 'X' }])] }, /Button-ID "x" kommt doppelt vor/],
    [{ version: 2, items: [folder('a', []), folder('a', [])] }, /Ordner-ID "a" kommt doppelt vor/],
    // gezählt wird je Typ
    [{ version: 2, items: [{ type: 'panel', id: 'log' }, folder('a', []), { type: 'button', id: 'x' }] }, /Button #1 \("x"\): label/],
    [{ version: 2, items: [{ type: 'panel', id: 'log' }, folder('a', []), folder('b', [], { code: '' })] }, /Ordner #2 \("b"\).*code/],
    [L([], { code: 'G' }), /code/],
    [L([], { code: 'GGGG' }), /code/],
    [L([{ id: 'x', label: 'X'.repeat(41) }]), /label/],
    [L([{ id: 'x', label: 'X', note: 'n'.repeat(61) }]), /note/],
    [L([{ id: 'x y', label: 'X' }]), /id/],
    [L(Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, label: 'B' }))), /Ordner #1 \("g"\).*höchstens 24/],
    [{ version: 2, items: Array.from({ length: 13 }, (_, i) => folder(`g${i}`, [])) }, /Höchstens 12 Ordner/],
    [{ version: 2, items: Array.from({ length: 49 }, (_, i) => ({ type: 'button', id: `b${i}`, label: 'B' })) }, /Höchstens 48 lose Buttons/],
    [{ version: 2, items: [{ type: 'panel', id: 'foo' }] }, /Panel #1 \("foo"\): id muss log, instruments, ship oder warnings sein/],
    [{ version: 2, items: [{ type: 'panel', id: 'log' }, { type: 'panel', id: 'log' }] }, /Panel-ID "log" kommt doppelt vor/],
    [L([{ id: 'x', label: 'X', guarded: 'ja' }]), /guarded/],
  ]) assert.throws(() => parseLayout(raw), (e) => e instanceof LayoutError && re.test(e.message), String(re));
});

test('Windows-Kombinationen sind gesperrt, ähnliche Tasten bleiben erlaubt', () => {
  const key = (k) => parseLayout(L([{ id: 'x', label: 'X', key: k }]));
  for (const k of ['lalt+tab', 'alt+f4', 'Alt+F4', 'ralt+escape', 'lalt+space', 'lctrl+escape', 'ctrl+shift+esc', 'lshift+lalt+tab', 'rctrl+lalt+delete', 'strg+altgr+entf']) {
    assert.throws(() => parseCombo(k), /gesperrt: Windows/, k);
    assert.throws(() => key(k), (e) => e instanceof LayoutError && /Button #1 \("x"\).*gesperrt: Windows/.test(e.message), k);
  }
  for (const k of ['lalt+n', 'tab', 'escape', 'lctrl+tab', 'f4', 'lshift+escape', 'space', 'lalt+f5']) assert.doesNotThrow(() => key(k), k);
});

test('Beschriftung: leer, nur Leerzeichen oder unsichtbare Zeichen abgelehnt, auch bei Ordner und Hinweis; Emoji erlaubt', () => {
  const bad = ['', ' ', '   ', '\u00a0', '\t', 'A\nB', 'A\u200bB', 'A\u202eB', '\u200d', '\ufe0f', '\u3164', '\u2800', '\u115f', '\uffa0x', 'A\u{E0041}\u{E0042}', 42, null];
  for (const label of bad) {
    const what = JSON.stringify(label);
    assert.throws(() => parseLayout(L([{ id: 'x', label }])), (e) => e instanceof LayoutError && /Button #1 \("x"\).*label (muss|braucht)/s.test(e.message), what);
    assert.throws(() => parseLayout(L([], { label })), (e) => e instanceof LayoutError && /Ordner #1 \("g"\).*label (muss|braucht)/s.test(e.message), what);
    assert.throws(() => parseLayout(L([{ id: 'x', label: 'X', note: label }])), (e) => e instanceof LayoutError && /note (muss|braucht)/.test(e.message), what);
  }
  for (const label of ['Türen & Rampe', '+', '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}', '\u{1F469}\u{1F3FD}\u200d\u{1F680} Start', '\u2764\ufe0f\u200d\u{1F525}', 'X'.repeat(40)]) {
    assert.equal(parseLayout(L([{ id: 'x', label }])).items[0].buttons[0].label, label);
  }
});

test('layoutToJson: Rundweg, Tastennamen normalisiert', () => {
  const l = parseLayout(L([{ id: 'a', label: 'A', key: 'Alt+N', hold: 150, guarded: true }, { id: 'b', label: 'B' }]));
  assert.deepEqual(layoutToJson(l), L([{ id: 'a', label: 'A', key: 'lalt+n', hold: 150, guarded: true }, { id: 'b', label: 'B' }]));
  assert.deepEqual(layoutToJson(parseLayout(layoutToJson(readLayout(live)))), layoutToJson(readLayout(live)));
});

test('Umwandlung Version 1: Panels und Ordner in fester Reihenfolge, ohne Plätze, Eingabe unverändert', () => {
  const before = structuredClone(live);
  const l = readLayout(live);
  assert.equal(l.version, 2);
  assert.deepEqual(refs(l), ['panel:instruments', 'panel:ship', 'folder:start', 'folder:flight', 'folder:ship', 'folder:power', 'folder:defense', 'panel:log']);
  assert.equal([...l.items, ...allButtons(l)].some((i) => i.x !== undefined), false);
  assert.deepEqual(live, before);
  // Gruppe und Knopf durften schon immer dieselbe ID haben
  assert.deepEqual(refs(readLayout(V1([{ id: 'g', label: 'X' }]))), ['panel:instruments', 'panel:ship', 'folder:g', 'panel:log']);
  // Version 1 kennt keine Plätze: Fremde Felder wurden schon immer übergangen und machen die Datei nicht unlesbar
  const odd = readLayout(V1([{ id: 'a', label: 'A', x: 3, type: 'panel' }], { w: 'breit', type: 'button' }));
  assert.deepEqual(layoutToJson(odd), layoutToJson(readLayout(V1([{ id: 'a', label: 'A' }]))));
  // Version 2 geht unverändert durch
  assert.deepEqual(layoutToJson(readLayout(L([{ id: 'a', label: 'A' }]))), L([{ id: 'a', label: 'A' }]));
});

test('Umwandlung Version 1: gleich streng geprüft', () => {
  for (const [raw, re] of [
    [{ version: 1 }, /groups muss eine Liste sein/],
    [{ version: 1, groups: [null] }, /Ordner #1: id/],
    [{ version: 1, groups: [{ id: 'g', label: 'G', code: 'GG' }] }, /buttons muss eine Liste sein/],
    [V1([null]), /Button #1 in Ordner "g": id/],
    [V1([{ id: 'x', label: 'X', action: 'v_eject' }]), /gesperrt/],
    [V1([{ id: 'x', label: 'X' }, { id: 'x', label: 'X' }]), /Button-ID "x" kommt doppelt vor/],
    [{ version: 1, groups: [...V1([]).groups, ...V1([]).groups] }, /Ordner-ID "g" kommt doppelt vor/],
    [null, /version muss 2 sein/],
  ]) assert.throws(() => readLayout(raw), (e) => e instanceof LayoutError && re.test(e.message), String(re));
});

// ---- Plätze und Größen ----
const at = (x, y, w, h) => ({ x, y, w, h });
const loose = (id, box = {}) => ({ type: 'button', id, label: 'B', ...box });
const logAt = (box = {}) => ({ type: 'panel', id: 'log', ...box });
const V2 = (...items) => ({ version: 2, items });

test('Positionen: loser Knopf, Ordner und Log überstehen den Rundweg unverändert; Überlappung ist erlaubt', () => {
  for (const l of [
    V2(loose('a', at(0, 0, 80, 60)), folder('g', [{ id: 'b', label: 'B', key: 'n', ...at(5, 10, 160, 130) }], at(100, 0, 200, 220)), logAt(at(9700, 9600, 300, 400))),
    V2(loose('a', at(0, 0, 160, 130)), loose('b', at(50, 50, 160, 130))),
    V2(loose('a', at(0, 0, 800, 600)), folder('g', [], at(0, 0, 4000, 4000)), logAt(at(0, 0, 4000, 2000))),
  ]) assert.deepEqual(layoutToJson(parseLayout(l)), l);
  assert.deepEqual(allButtons(parseLayout(V2(loose('a'), folder('g', [{ id: 'b', label: 'B' }, { id: 'c', label: 'C' }]), logAt(), loose('d')))).map((b) => b.id), ['a', 'b', 'c', 'd']);
});

test('Positionen: Fehler mit Ort', () => {
  const ok = at(0, 0, 160, 130);
  const inner = (box) => ({ id: 'x', label: 'X', ...box });
  for (const [raw, re] of [
    [V2(loose('x', { ...ok, x: 3 })), /^Button #1 \("x"\), „B“: x muss ein Vielfaches von 5 sein$/],
    [V2(loose('x', { ...ok, h: 132.5 })), /h muss ein Vielfaches von 5 sein/],
    [V2(loose('x', { ...ok, x: -5 })), /Button #1 \("x"\).*x muss eine Zahl zwischen 0 und 10000 sein/],
    [V2(loose('x', { ...ok, y: '0' })), /y muss eine Zahl/],
    [V2(loose('x', { ...ok, y: null })), /y muss eine Zahl/],
    [V2(loose('x', { x: 0 })), /Button #1 \("x"\).*x, y, w und h gehören zusammen/],
    [V2(loose('x', { w: 160, h: 130 })), /x, y, w und h gehören zusammen/],
    [V2(loose('x', { ...ok, x: 9900 })), /Button #1 \("x"\).*ragt über die Fläche hinaus \(höchstens 10000\)/],
    [V2(loose('x', { ...ok, y: 9900 })), /ragt über die Fläche hinaus/],
    [V2(loose('x', at(0, 0, 75, 60))), /w muss eine Zahl zwischen 80 und 800 sein/],
    [V2(loose('x', at(0, 0, 80, 605))), /h muss eine Zahl zwischen 60 und 600 sein/],
    [V2(logAt(at(0, 0, 4005, 400))), /Panel #1 \("log"\).*w muss eine Zahl zwischen 200 und 4000 sein/],
    [V2(folder('g', [], at(0, 0, 200, 135))), /Ordner #1 \("g"\).*h muss eine Zahl zwischen 140 und 4000 sein/],
    [V2(folder('g', [inner(ok)], at(0, 0, 200, 140))), /Ordner #1 \("g"\).*ist kleiner als sein Inhalt/],
    [V2(folder('g', [inner({ ...ok, x: 15 })], at(0, 0, 200, 210))), /ist kleiner als sein Inhalt/],
    [V2(folder('g', [inner({ ...ok, x: 3 })], at(0, 0, 400, 400))), /Button #1 \("x"\) in Ordner "g".*x muss ein Vielfaches von 5 sein/],
    // ein Element ohne Platz: auf der Fläche, im Ordner oder der Ordner selbst
    ...[V2(loose('x', ok), logAt()), V2(folder('g', [inner({})], at(0, 0, 400, 400))), V2(folder('g', [inner(ok)])), V2(folder('g', [inner(ok), { id: 'y', label: 'Y' }], at(0, 0, 400, 400)))]
      .map((l) => [l, /Entweder haben alle Elemente Platz und Größe oder keines/]),
  ]) assert.throws(() => parseLayout(raw), (e) => e instanceof LayoutError && re.test(e.message), `${re} ${JSON.stringify(raw)}`);
});

test('Grenzen: Server und Oberfläche rechnen gleich', () => {
  assert.deepEqual(LIMITS, geometry.LIMITS);
  for (const button of [at(0, 0, 160, 130), at(340, 140, 160, 130), at(0, 0, 80, 60)]) {
    const { w, h } = geometry.folderMin([button]);
    const sized = (fw, fh) => V2(folder('g', [{ id: 'x', label: 'X', ...button }], at(0, 0, fw, fh)));
    assert.doesNotThrow(() => parseLayout(sized(w, h)));
    assert.throws(() => parseLayout(sized(w - 5, h)), LayoutError);
    assert.throws(() => parseLayout(sized(w, h - 5)), LayoutError);
  }
});

// ---- Aussehen ----
const STYLE = { border: 'striped', width: 'medium', edge: '#4fb3ff', glow: true, face: '#1b2a41' };

test('Aussehen: loser Knopf, Knopf im Ordner und Ordner überstehen den Rundweg; ohne Angabe fehlt das Feld', () => {
  const l = V2(loose('a', { style: STYLE }), folder('g', [{ id: 'b', label: 'B', style: { glow: true, charge: '#2fc4b2' } }, { id: 'c', label: 'C', hold: 500, style: { charge: '#ffffff' } }], { style: { face: '#1b2a41' } }));
  assert.deepEqual(layoutToJson(parseLayout(l)), l);
  assert.equal(JSON.stringify(parseLayout(V2(loose('a', { style: { face: '#1B2A41', border: 'dashed' } }))).items[0].style), '{"border":"dashed","face":"#1b2a41"}');
  for (const extra of [{}, { style: {} }, { style: { border: 'solid', width: 'thin', glow: false } }]) {
    const out = layoutToJson(parseLayout(V2(loose('a', extra), folder('g', [{ id: 'b', label: 'B', ...extra }], extra), logAt())));
    for (const item of [...out.items, ...out.items[1].buttons]) assert.equal('style' in item, false, `${item.id} ${JSON.stringify(extra)}`);
  }
});

test('Aussehen: Fehler mit Ort, am Panel übergangen', () => {
  for (const [raw, re] of [
    [L([{ id: 'x', label: 'X', style: { edge: 'rot' } }]), /^Button #1 \("x"\) in Ordner "g", „X“: style\.edge muss eine Farbe wie #4fb3ff sein$/],
    [L([], { style: { charge: '#4fb3ff' } }), /^Ordner #1 \("g"\), „G“: style: unbekanntes Feld „charge“ \(gibt es nur am Knopf\)$/],
    [V2(loose('x', { style: { charge: 'rot' } })), /^Button #1 \("x"\), „B“: style\.charge muss eine Farbe wie #4fb3ff sein$/],
    [V2(loose('x', { style: { foo: 1 } })), /^Button #1 \("x"\), „B“: style: unbekanntes Feld „foo“$/],
    [L([], { style: { width: 2 } }), /^Ordner #1 \("g"\), „G“: style\.width muss thin, medium oder thick sein$/],
    [L([], { style: null }), /^Ordner #1 \("g"\), „G“: style muss ein Objekt sein$/],
  ]) assert.throws(() => parseLayout(raw), (e) => e instanceof LayoutError && re.test(e.message), String(re));
  assert.deepEqual(layoutToJson(parseLayout(V2(logAt({ style: { foo: 1 } })))), V2(logAt()));
});

test('Aussehen: Version 1 kennt keines, fremde Felder machen die Datei nicht unlesbar', () => {
  const style = { face: 'rot' };
  const odd = readLayout(V1([{ id: 'a', label: 'A', style }], { style }));
  assert.deepEqual(layoutToJson(odd), layoutToJson(readLayout(V1([{ id: 'a', label: 'A' }]))));
});

test('Vorhandene Dateien der Version 2 werden byteweise gleich wieder ausgegeben', () => {
  // Feldreihenfolge wie von 0.3.11 geschrieben
  const button = { id: 'b', label: 'B', hold: 500, icon: 'gear', guarded: true, note: 'N', action: 'v_lights', state: 'vehicle.lights', ...at(0, 0, 160, 130), key: 'lalt+n' };
  const placed = V2({ type: 'button', ...button, id: 'a' }, { type: 'folder', id: 'g', label: 'G', code: 'GG', buttons: [button], ...at(200, 0, 360, 210) }, logAt(at(600, 0, 300, 400)));
  for (const layout of [placed, layoutToJson(readLayout(live)), layoutToJson(readLayout(ptu))]) {
    const text = JSON.stringify(layout, null, 2);
    assert.equal(JSON.stringify(layoutToJson(readLayout(JSON.parse(text))), null, 2), text);
  }
});

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
let file;
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'bh-layout-')), 'layout-live.json'); });

test('Store: ohne Datei Vorlage; save schreibt atomar, neue Revision; reset löscht Datei', () => {
  const s = createLayoutStore({ file, template: readLayout(live), log: quiet });
  assert.equal(folders(s.get()).length, 5);
  const r0 = s.rev();
  const saved = s.save(L([{ id: 'a', label: 'A', key: 'x' }]), r0);
  assert.equal(saved.items[0].buttons[0].combo.spec, 'x');
  assert.notEqual(s.rev(), r0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), L([{ id: 'a', label: 'A', key: 'x' }]));
  assert.equal(existsSync(`${file}.tmp`), false);
  // Neu erzeugt (wie nach Neustart): Datei gilt
  assert.equal(createLayoutStore({ file, template: readLayout(live), log: quiet }).get().items[0].id, 'g');
  const r1 = s.rev();
  assert.equal(folders(s.reset()).length, 5);
  assert.equal(existsSync(file), false);
  assert.notEqual(s.rev(), r1);
});

test('Store: ungültiges Speichern und veraltete Revision ändern nichts', () => {
  const s = createLayoutStore({ file, template: readLayout(live), log: quiet });
  const r = s.rev();
  assert.throws(() => s.save(L([{ id: 'x', label: 'X', action: 'v_eject' }]), r), LayoutError);
  assert.throws(() => s.save(L([]), 'alt'), LayoutConflictError);
  assert.throws(() => s.save(L([]), undefined), LayoutConflictError);
  assert.equal(existsSync(file), false);
  assert.equal(s.rev(), r);
});

test('Store: kaputte Datei -> Vorlage und Warnung', () => {
  for (const content of ['{kaputt', JSON.stringify({ version: 2, groups: [] }), JSON.stringify({ version: 3, items: [] }), JSON.stringify(L([{ id: 'x', label: 'X', key: 'gibtsnicht' }]))]) {
    writeFileSync(file, content);
    const warns = [];
    const s = createLayoutStore({ file, template: readLayout(live), log: { ...quiet, warn: (m) => warns.push(m) } });
    assert.equal(folders(s.get()).length, 5);
    assert.match(warns.join('\n'), /layout-live\.json.*Vorlage/);
  }
});

const A = L([{ id: 'a', label: 'A', key: 'x' }]);
const B = L([{ id: 'b', label: 'B', key: 'n' }]);
const open = (warns = []) => createLayoutStore({ file, template: readLayout(live), log: { ...quiet, warn: (m) => warns.push(m) } });
const firstId = (s) => allButtons(s.get())[0].id;

test('Store: voriger Stand als .bak vor dem Speichern und vor dem Zurücksetzen, sonst keine Reste', () => {
  const bak = `${file}.bak`;
  const s = open();
  s.save(A, s.rev());
  assert.equal(existsSync(bak), false, 'beim ersten Speichern gibt es nichts zu sichern');
  const first = readFileSync(file);
  s.save(B, s.rev());
  assert.deepEqual(readFileSync(bak), first);
  const second = readFileSync(file);
  // Abgelehntes Speichern rührt weder Datei noch Sicherung an
  assert.throws(() => s.save(L([{ id: 'x', label: ' ' }]), s.rev()), LayoutError);
  assert.throws(() => s.save(A, 'alt'), LayoutConflictError);
  assert.deepEqual([readFileSync(file), readFileSync(bak)], [second, first]);
  s.reset();
  assert.equal(existsSync(file), false);
  assert.deepEqual(readFileSync(bak), second);
  assert.deepEqual(readdirSync(dirname(file)), ['layout-live.json.bak']);
  // Neustart nach dem Zurücksetzen: Vorlage, nicht die Sicherung. Nochmals zurücksetzen behält die Sicherung.
  const again = open();
  assert.equal(firstId(again), 'flight-ready');
  again.reset();
  assert.deepEqual(readFileSync(bak), second);
});

test('Store: kaputte Datei -> Sicherung mit Warnung; die gute Sicherung überlebt Speichern und Zurücksetzen', () => {
  const bak = `${file}.bak`;
  const unusable = ['{kaputt', '', '[]', JSON.stringify({ version: 2, groups: [] }), JSON.stringify(L([{ id: 'x', label: 'X', key: 'lalt+f4' }]))];
  for (const content of unusable) {
    for (const act of [(s) => s.save(A, s.rev()), (s) => s.reset()]) {
      writeFileSync(file, content);
      writeFileSync(bak, JSON.stringify(B));
      const warns = [];
      const s = open(warns);
      assert.equal(firstId(s), 'b', content);
      assert.match(warns.join('\n'), /layout-live\.json ist ungültig[^]*Es gilt die Sicherung .*layout-live\.json\.bak/);
      act(s);
      assert.deepEqual(JSON.parse(readFileSync(bak, 'utf8')), B, 'gute Sicherung nicht überschrieben');
    }
  }
  // Beide kaputt: Vorlage
  writeFileSync(file, '{kaputt');
  writeFileSync(bak, '{"version":2}');
  assert.equal(firstId(open()), 'flight-ready');
});

// Von Hand geschrieben: Nur eine bytegleiche Kopie ist ein Beweis
const oldText = `${JSON.stringify(V1([{ id: 'alt', label: 'Alt', key: 'Alt+N' }]))}\r\n\n`;
const oldFile = Buffer.from(oldText);

test('Store: Version-1-Datei lesen schreibt nichts', () => {
  writeFileSync(file, oldText);
  const warns = [];
  const s = open(warns);
  assert.deepEqual(refs(s.get()), ['panel:instruments', 'panel:ship', 'folder:g', 'panel:log']);
  assert.equal(allButtons(s.get())[0].combo.spec, 'lalt+n');
  assert.deepEqual(warns, []);
  assert.deepEqual(readFileSync(file), oldFile);
  assert.deepEqual(readdirSync(dirname(file)), ['layout-live.json']);
});

test('Store: .v1 bytegleich vor dem ersten Speichern oder Zurücksetzen, danach nie überschrieben', () => {
  for (const act of [(s) => s.save(A, s.rev()), (s) => s.reset()]) {
    file = join(mkdtempSync(join(tmpdir(), 'bh-layout-')), 'layout-live.json');
    writeFileSync(file, oldText);
    const s = open();
    act(s);
    assert.deepEqual(readFileSync(`${file}.v1`), oldFile);
    s.save(B, s.rev());
    s.save(A, s.rev());
    s.reset();
    // Auch eine später auftauchende andere Version-1-Datei ersetzt sie nicht
    writeFileSync(file, JSON.stringify(V1([])));
    const again = open();
    again.save(B, again.rev());
    assert.deepEqual(readFileSync(`${file}.v1`), oldFile);
    assert.deepEqual(readdirSync(dirname(file)).sort(), ['layout-live.json', 'layout-live.json.bak', 'layout-live.json.v1']);
  }
});

test('Store: nur die .bak enthält noch eine brauchbare Version 1 -> sie landet in .v1', () => {
  // kaputt, in Version 1 ungültig, schon Version 2 oder (nach dem Zurücksetzen) gar keine Datei
  for (const content of ['{kaputt', JSON.stringify(V1([{ id: 'x', label: 'X', key: 'lalt+f4' }])), JSON.stringify(B), null]) {
    for (const first of [(s) => s.save(A, s.rev()), (s) => s.reset()]) {
      file = join(mkdtempSync(join(tmpdir(), 'bh-layout-')), 'layout-live.json');
      if (content !== null) writeFileSync(file, content);
      writeFileSync(`${file}.bak`, oldText);
      const s = open();
      first(s);
      s.save(A, s.rev());
      s.save(B, s.rev());
      assert.deepEqual(readFileSync(`${file}.v1`), oldFile, String(content));
      assert.deepEqual(JSON.parse(readFileSync(`${file}.bak`, 'utf8')), A);
    }
  }
});

test('Store: lässt sich .v1 nicht anlegen, wird nichts überschrieben oder gelöscht', () => {
  writeFileSync(file, oldText);
  mkdirSync(`${file}.v1.tmp`); // Kopieren schlägt fehl
  const s = open();
  const r = s.rev();
  assert.throws(() => s.save(A, r));
  assert.throws(() => s.reset());
  assert.deepEqual(readFileSync(file), oldFile);
  assert.equal(s.rev(), r);
  assert.equal(firstId(s), 'alt');
});

test('Store: unlesbare Hauptdatei liegt vor Speichern und Zurücksetzen bytegleich in .kaputt, die gute .bak bleibt', () => {
  const invalid = `${JSON.stringify(V1([{ id: 'x', label: 'X', key: 'gibtsnicht' }]))}\r\n`;
  for (const content of [invalid, `\ufeff${oldText}`, oldText.slice(0, 40)]) {
    for (const act of [(s) => s.save(A, s.rev()), (s) => s.reset()]) {
      file = join(mkdtempSync(join(tmpdir(), 'bh-layout-')), 'layout-live.json');
      const bakText = `${JSON.stringify(B)}\n`;
      writeFileSync(file, content);
      writeFileSync(`${file}.bak`, bakText);
      const s = open();
      assert.equal(existsSync(`${file}.kaputt`), false, 'Lesen schreibt nichts');
      act(s);
      assert.deepEqual(readFileSync(`${file}.kaputt`), Buffer.from(content));
      assert.equal(readFileSync(`${file}.bak`, 'utf8'), bakText);
      assert.equal(existsSync(`${file}.kaputt.tmp`), false);
    }
  }
});

test('Store: scheitert die Kopie nach .kaputt, bleibt die Hauptdatei unverändert', () => {
  writeFileSync(file, '{kaputt');
  mkdirSync(`${file}.kaputt.tmp`); // Kopieren schlägt fehl
  const s = open();
  const r = s.rev();
  assert.throws(() => s.save(A, r));
  assert.throws(() => s.reset());
  assert.equal(readFileSync(file, 'utf8'), '{kaputt');
  assert.equal(s.rev(), r);
});

test('Store: ohne Hauptdatei oder mit brauchbarer entsteht keine .kaputt', () => {
  const s = open();
  s.reset();
  s.save(A, s.rev());
  s.save(B, s.rev());
  s.reset();
  s.reset();
  assert.deepEqual(readdirSync(dirname(file)), ['layout-live.json.bak']);
});

test('Store: Speichern mit Version 1 (alter Tab) abgelehnt, auch bei falscher Revision', () => {
  writeFileSync(file, oldText);
  const s = open();
  for (const rev of [s.rev(), 'alt', undefined]) {
    assert.throws(() => s.save(V1([]), rev), (e) => e instanceof LayoutError && e.message === 'Diese Seite ist veraltet. Bitte neu laden und noch einmal speichern.');
  }
  assert.deepEqual(readdirSync(dirname(file)), ['layout-live.json']);
  assert.deepEqual(readFileSync(file), oldFile);
});

test('loadTemplate: Profil-Vorlage, alte buttons ersetzen sie', () => {
  const dir = 'dist/modules/controls';
  assert.equal(folders(loadTemplate(dir, 'live', undefined)).length, 5);
  assert.deepEqual(folders(loadTemplate(dir, 'ptu', undefined)).map((g) => [g.id, g.buttons.length]), [['start', 4], ['flight', 2], ['ship', 7], ['power', 2]]);
  assert.deepEqual(folders(loadTemplate(dir, 'live', [{ id: 'k', label: 'K', key: 'n' }])).map((g) => [g.id, g.label, g.code, g.buttons.length]), [['main', 'Knöpfe', 'KN', 1]]);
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
async function withApp(controls, fn, { settings, proto, dataRoot = mkdtempSync(join(tmpdir(), 'bh-lay-')) } = {}) {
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
  assert.equal(g.profile, 'live');
  assert.equal(g.target, 'StarCitizen.exe');
  assert.equal(folders(g.layout).length, 5);
  assert.equal(g.templateKeys['flight-ready'], 'ralt+r');
  assert.equal(g.available['lights'], null);
  const ws = listen(app); await ws.ready;
  const next = { version: 2, items: [folder('neu', [{ id: 'neu-1', label: 'Neu', key: 'x' }, { id: 'ohne', label: 'Ohne Taste' }]), { type: 'button', id: 'lose', label: 'Lose', key: 'y' }] };
  const r = await put(app, { layout: next, rev: g.rev });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.notEqual(body.rev, g.rev);
  assert.ok(existsSync(join(dataRoot, 'controls', 'layout-live.json')));
  assert.equal((await post(app, '/press/neu-1')).status, 200);
  assert.equal((await post(app, '/press/lose')).status, 200, 'auch ohne Ordner');
  const none = await post(app, '/press/ohne');
  assert.equal(none.status, 409);
  assert.match((await none.json()).error, /keine Taste/);
  assert.equal((await post(app, '/press/lights')).status, 404);
  await sleep(100);
  assert.deepEqual(ws.msgs.filter((m) => m.type === 'controls:layout').map((m) => m.payload.rev), [body.rev]);
  assert.equal(ws.msgs.filter((m) => m.type === 'controls:pressed').map((m) => m.payload.id).join(), 'neu-1,lose');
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
  assert.deepEqual(sb.layout, L([]), 'Antwort enthält den neueren Stand für „Neu laden“');
  assert.equal((await put(app, { layout: L([]) })).status, 409, 'ohne rev');
  assert.equal((await getLayout(app)).rev, ok.rev);
  assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'controls', 'layout-live.json'), 'utf8')), L([]));
}));

/** Datenordner mit einer gespeicherten Version-1-Datei, wie nach dem Update. */
function oldDataRoot() {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-lay-'));
  mkdirSync(join(dataRoot, 'controls'));
  writeFileSync(join(dataRoot, 'controls', 'layout-live.json'), oldText);
  return dataRoot;
}

test('REST layout: PUT Version 1 -> 400 mit Hinweis, auch bei falscher Revision, nichts geschrieben', async () => {
  const refuse = async (app) => {
    const { rev } = await getLayout(app);
    for (const r of [rev, 'falsch', undefined]) {
      const res = await put(app, { layout: V1([]), rev: r });
      assert.equal(res.status, 400);
      assert.match((await res.json()).error, /veraltet/);
    }
    assert.equal((await getLayout(app)).rev, rev);
  };
  await withApp({}, async (app, dataRoot) => {
    await refuse(app);
    assert.equal(existsSync(join(dataRoot, 'controls', 'layout-live.json')), false);
  });
  const dataRoot = oldDataRoot();
  await withApp({}, refuse, { dataRoot });
  assert.deepEqual(readFileSync(join(dataRoot, 'controls', 'layout-live.json')), oldFile);
  assert.deepEqual(readdirSync(join(dataRoot, 'controls')).filter((f) => f.startsWith('layout')), ['layout-live.json']);
});

test('REST layout: ungültige Positionen -> 400, gültige werden gespeichert und geladen', () => withApp({}, async (app, dataRoot) => {
  const { rev } = await getLayout(app);
  const bad = await put(app, { layout: V2(loose('x', at(3, 0, 160, 130))), rev });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Vielfaches von 5/);
  assert.equal(existsSync(join(dataRoot, 'controls', 'layout-live.json')), false);
  const good = V2(loose('x', at(5, 0, 160, 130)), folder('g', [], at(200, 0, 360, 210)), logAt(at(600, 0, 300, 400)));
  assert.equal((await put(app, { layout: good, rev })).status, 200);
  assert.deepEqual((await getLayout(app)).layout, good);
}));

test('REST layout: Aussehen wird gespeichert und überlebt den Neustart, ungültiges -> 400 ohne Datei', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-lay-'));
  const path = join(dataRoot, 'controls', 'layout-live.json');
  const good = V2(loose('a', { style: STYLE }), folder('g', [{ id: 'b', label: 'B', style: { glow: true, charge: '#2fc4b2' } }, { id: 'c', label: 'C', hold: 500, style: { charge: '#ffffff' } }], { style: { face: '#1b2a41' } }));
  await withApp({}, async (app) => {
    const { rev } = await getLayout(app);
    const bad = await put(app, { layout: V2(loose('a', { style: { foo: 1 } })), rev });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /Button #1 \("a"\).*unbekanntes Feld „foo“/);
    assert.equal(existsSync(path), false);
    assert.equal((await put(app, { layout: good, rev })).status, 200);
    assert.deepEqual((await getLayout(app)).layout, good);
  }, { dataRoot });
  await withApp({}, async (app) => assert.deepEqual((await getLayout(app)).layout, good), { dataRoot });
});

test('Layout der Version 1: laden, Knopf ändern, speichern; alte Datei liegt in .v1', async () => {
  const dataRoot = oldDataRoot();
  const path = join(dataRoot, 'controls', 'layout-live.json');
  await withApp({}, async (app) => {
    const g = await getLayout(app);
    assert.deepEqual(asGroups(g.layout), V1([{ id: 'alt', label: 'Alt', key: 'lalt+n' }]).groups);
    assert.deepEqual(readFileSync(path), oldFile);
    const { item } = find(g.layout, { type: 'button', id: 'alt' });
    const layout = updateButton(g.layout, { ...item, label: 'Neu' }, 'g', null, { width: 10000, telemetry: false, stacked: true });
    const r = await put(app, { layout, rev: g.rev });
    assert.equal(r.status, 200);
    const saved = (await r.json()).layout;
    assert.deepEqual(refs(saved), ['panel:instruments', 'panel:ship', 'folder:g', 'panel:log']);
    assert.deepEqual(asGroups(saved), V1([{ id: 'alt', label: 'Neu', key: 'lalt+n' }]).groups);
    assert.equal((await post(app, '/press/alt')).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), saved);
    assert.deepEqual([readFileSync(`${path}.v1`), readFileSync(`${path}.bak`)], [oldFile, oldFile]);
  }, { dataRoot });
});

test('REST layout: DELETE -> Vorlage, Datei weg, WS', () => withApp({}, async (app, dataRoot) => {
  const file = join(dataRoot, 'controls', 'layout-live.json');
  const g = await getLayout(app);
  assert.equal((await put(app, { layout: L([]), rev: g.rev })).status, 200);
  const ws = listen(app); await ws.ready;
  const r = await fetch(url(app, '/layout'), { method: 'DELETE' });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(folders(body.layout).length, 5);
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
      assert.equal(g.profile, 'ptu');
      assert.deepEqual(g.layout, ptu);
      const r = await put(app, { layout: L([{ id: 'licht', label: 'Licht', action: 'v_lights' }]), rev: g.rev });
      assert.equal(r.status, 200);
      assert.equal((await post(app, '/press/licht')).status, 200);
      assert.equal(game.triggers[0].action_name, 'v_lights');
      assert.ok(existsSync(join(dataRoot, 'controls', 'layout-ptu.json')));
      assert.equal(existsSync(join(dataRoot, 'controls', 'layout-live.json')), false);
    }, { settings: { version: 1, activeProfile: 'ptu' }, proto: true });
  } finally { await game.close(); }
});

test('alte buttons aus Config: ein Ordner; Datei gilt; DELETE führt zum buttons-Ordner zurück', () =>
  withApp({ buttons: [{ id: 'k', label: 'K', key: 'n' }] }, async (app) => {
    const g = await getLayout(app);
    assert.deepEqual(folders(g.layout).map((x) => x.id), ['main']);
    assert.equal((await put(app, { layout: L([{ id: 'a', label: 'A', key: 'x' }]), rev: g.rev })).status, 200);
    assert.deepEqual(folders((await getLayout(app)).layout).map((x) => x.id), ['g']);
    const d = await (await fetch(url(app, '/layout'), { method: 'DELETE' })).json();
    assert.deepEqual(folders(d.layout).map((x) => x.id), ['main']);
    assert.equal(folders(d.layout)[0].buttons[0].id, 'k');
  }));

test('REST layout: kaputter, zu großer oder falscher Körper -> deutsche Meldung, nichts gespeichert', () => withApp({}, async (app, dataRoot) => {
  const { rev } = await getLayout(app);
  const send = (body, type = 'application/json') => fetch(url(app, '/layout'), { method: 'PUT', headers: { 'content-type': type }, body });
  for (const [body, type, code, error] of [
    ['{kaputt', undefined, 400, 'Layout ist kein gültiges JSON'],
    ['', undefined, 400, 'Layout ist kein gültiges JSON'],
    [JSON.stringify({ layout: L([]), rev, x: 'x'.repeat(128 * 1024) }), undefined, 413, 'Layout ist zu groß (höchstens 128 KB)'],
    ['<layout/>', 'application/xml', 415, 'Layout muss als JSON gesendet werden'],
    ['null', undefined, 400, 'Layout: version muss 2 sein'],
  ]) {
    const r = await send(body, type);
    assert.equal(r.status, code, body.slice(0, 20));
    assert.deepEqual(await r.json(), { error });
  }
  assert.equal((await getLayout(app)).rev, rev);
  assert.equal(existsSync(join(dataRoot, 'controls', 'layout-live.json')), false);
  // knapp unter der Grenze geht es
  assert.equal((await send(JSON.stringify({ layout: L([]), rev, x: 'x'.repeat(127 * 1024) }))).status, 200);
}));

test('Drücken: Taste und Aktion kommen nur vom Server, nie vom Client (REST und WebSocket)', async () => {
  const logged = [];
  const orig = console.log;
  console.log = (...a) => logged.push(a.join(' '));
  const presses = () => logged.filter((m) => m.includes('[mock] Taste gedrückt'));
  try {
    await withApp({}, async (app, dataRoot) => {
      const g = await getLayout(app);
      // Mitgeschickte fertige Kombinationen und unbekannte Felder werden weder übernommen noch gespeichert
      const evil = { key: 'ralt+l', combo: { spec: 'f12', keys: [{ name: 'f12', scan: 0x58, extended: false }] }, keys: 'f12' };
      assert.equal((await put(app, { layout: L([{ id: 'licht', label: 'Licht', ...evil }]), rev: g.rev })).status, 200);
      assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'controls', 'layout-live.json'), 'utf8')), L([{ id: 'licht', label: 'Licht', key: 'ralt+l' }]));
      const r = await fetch(url(app, '/press/licht'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'f12', keys: 'f12', action: 'v_self_destruct' }) });
      assert.equal(r.status, 200);
      assert.equal(presses().length, 1, logged.join('\n'));
      assert.match(presses()[0], /Taste gedrückt: ralt\+l$/);

      const msgs = [];
      const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
      ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      const wsPress = async (payload, type) => {
        msgs.length = 0;
        ws.send(JSON.stringify({ type: 'controls:press', payload }));
        for (let i = 0; i < 100 && !msgs.some((m) => m.type === type); i++) await sleep(20);
        assert.ok(msgs.some((m) => m.type === type), `${type} fehlt`);
      };
      await wsPress({ id: 'licht', key: 'f12', combo: evil.combo, action: 'v_eject' }, 'controls:pressed');
      assert.equal(presses().length, 2);
      assert.match(presses()[1], /Taste gedrückt: ralt\+l$/);
      for (const payload of [{ key: 'f12' }, { id: 'lights' }, { id: ['licht'] }, 'licht']) await wsPress(payload, 'controls:error');
      ws.close();
      assert.equal(presses().length, 2, 'unbekannte Knöpfe senden nichts');
    });
  } finally { console.log = orig; }
});

test('REST: Sicherung beim Speichern und Zurücksetzen; nach einem Neustart mit kaputter Datei gilt sie', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-lay-'));
  const path = join(dataRoot, 'controls', 'layout-live.json');
  const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
  await withApp({}, async (app) => {
    const one = await (await put(app, { layout: A, rev: (await getLayout(app)).rev })).json();
    const two = await (await put(app, { layout: B, rev: one.rev })).json();
    assert.deepEqual([json(path), json(`${path}.bak`)], [B, A]);
    assert.equal((await fetch(url(app, '/layout'), { method: 'DELETE' })).status, 200);
    assert.equal(existsSync(path), false);
    assert.deepEqual(json(`${path}.bak`), B);
    assert.notEqual((await getLayout(app)).rev, two.rev);
  }, { dataRoot });
  writeFileSync(path, '{"version":1,"groups":[');
  await withApp({}, async (app) => {
    assert.equal((await status(app)).state, 'running');
    assert.deepEqual((await getLayout(app)).layout, B);
  }, { dataRoot });
});

test('Alte Dateien (buttons-<profil>.json, shapes.json, layouts/) bleiben bytegleich und werden nicht übernommen', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-lay-'));
  const dir = join(dataRoot, 'controls');
  const dev = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
  mkdirSync(join(dir, 'layouts'), { recursive: true });
  const old = {
    'buttons-live.json': '{"version":1, "buttons":[{"id":"alt","label":"Alt","key":"f9"}]}\r\n',
    'buttons-live.json.bak': '{ kaputt',
    'buttons-ptu.json': '\ufeff{"version":1,"buttons":[]}',
    'shapes.json': '{"version":1,"shapes":[ ]}\n\n',
    [join('layouts', `${dev}-live.json`)]: '{"version":1,"items":{"alt":{"x":0,"y":0,"w":8,"h":6}}}',
    [join('layouts', `${dev}-ptu.json`)]: '',
  };
  for (const [f, c] of Object.entries(old)) writeFileSync(join(dir, f), c);
  const snap = () => Object.keys(old).map((f) => [f, readFileSync(join(dir, f)), statSync(join(dir, f)).mtimeMs]);
  const before = snap();
  for (const profile of ['live', 'ptu']) {
    await withApp({}, async (app) => {
      const g = await getLayout(app);
      assert.equal(g.profile, profile);
      if (profile === 'live') assert.deepEqual(asGroups(g.layout), live.groups);
      else assert.deepEqual(g.layout, ptu);
      const one = await (await put(app, { layout: A, rev: g.rev })).json();
      assert.equal((await put(app, { layout: B, rev: one.rev })).status, 200);
      assert.equal((await fetch(url(app, '/layout'), { method: 'DELETE' })).status, 200);
      assert.equal((await put(app, { layout: A, rev: (await getLayout(app)).rev })).status, 200);
    }, { dataRoot, settings: { version: 2, activeProfile: profile } });
  }
  assert.deepEqual(snap(), before);
  assert.deepEqual(readdirSync(join(dir, 'layouts')).length, 2);
  assert.deepEqual(readdirSync(dir).sort(), ['buttons-live.json', 'buttons-live.json.bak', 'buttons-ptu.json', 'layout-live.json', 'layout-live.json.bak', 'layout-ptu.json', 'layout-ptu.json.bak', 'layouts', 'shapes.json']);
});

test('Spiel-Aktion: gültig gespeichert, gesperrt oder ungültig abgelehnt, bleibt beim Speichern erhalten (LIVE und PTU)', async () => {
  for (const profile of ['live', 'ptu']) {
    const dataRoot = mkdtempSync(join(tmpdir(), 'bh-lay-'));
    const settings = { version: 2, activeProfile: profile };
    const x = (o) => L([{ id: 'x', label: 'X', key: 'n', ...o }]);
    await withApp({}, async (app) => {
      const g = await getLayout(app);
      const ok = await put(app, { layout: x({ action: 'v_lights', state: 'vehicle.lights' }), rev: g.rev });
      assert.equal(ok.status, 200);
      const { rev: rev0 } = await ok.json();
      // Offizielle Aktionsnamen dürfen Großbuchstaben enthalten (actions.toml, SC 5.0.0)
      const helmet = await put(app, { layout: x({ action: 'toggleEquipHelmet', state: 'vehicle.lights' }), rev: rev0 });
      assert.equal(helmet.status, 200);
      const back = await put(app, { layout: x({ action: 'v_lights', state: 'vehicle.lights' }), rev: (await helmet.json()).rev });
      assert.equal(back.status, 200);
      const { rev } = await back.json();
      for (const [action, re] of [
        ['v_eject', /Button #1 \("x"\).*Spiel-Aktion "v_eject" ist gesperrt/],
        ['v_self_destruct', /Spiel-Aktion "v_self_destruct" ist gesperrt/],
        ['v_selfdestruct', /ist gesperrt/],
        ['v_emergency_exit_2', /ist gesperrt/],
        ['V Lights', /Spiel-Aktion muss ein Aktionsname sein/],
        ['V_EJECT', /Spiel-Aktion "V_EJECT" ist gesperrt/],
        ['v_SelfDestruct', /Spiel-Aktion "v_SelfDestruct" ist gesperrt/],
        ['v_jettison_volatile_cargo', /Spiel-Aktion "v_jettison_volatile_cargo" ist gesperrt/],
        ['_v_lights', /Spiel-Aktion muss ein Aktionsname sein/],
        ['1v_lights', /Spiel-Aktion muss ein Aktionsname sein/],
        ['v-lights', /Spiel-Aktion muss ein Aktionsname sein/],
        ['', /Spiel-Aktion muss ein Aktionsname sein/],
        [7, /Spiel-Aktion muss ein Aktionsname sein/],
      ]) {
        const r = await put(app, { layout: x({ action }), rev });
        assert.equal(r.status, 400, String(action));
        assert.match((await r.json()).error, re);
      }
      // Wie die Oberfläche: geladenes Layout mit anderer Änderung zurückschreiben
      const cur = await getLayout(app);
      assert.equal(cur.rev, rev);
      cur.layout.items[0].buttons[0].label = 'Neu';
      assert.equal((await put(app, { layout: cur.layout, rev: cur.rev })).status, 200);
    }, { dataRoot, settings });
    await withApp({}, async (app) => {
      assert.deepEqual((await getLayout(app)).layout, x({ label: 'Neu', action: 'v_lights', state: 'vehicle.lights' }), 'auch nach dem Neustart');
    }, { dataRoot });
  }
});

test('Alte Routen gibt es nicht mehr: /buttons, /keys, /presets, /shapes, /canvas -> 404', () => withApp({}, async (app) => {
  for (const p of ['/buttons', '/keys', '/presets', '/shapes', '/canvas', '/canvas?device=0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c', '/canvas/devices', '/buttons/lights', '/presets/flug', '/shapes/x']) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const body = method === 'GET' || method === 'DELETE' ? {} : { headers: { 'content-type': 'application/json' }, body: '{}' };
      assert.equal((await fetch(url(app, p), { method, ...body })).status, 404, `${method} ${p}`);
    }
  }
}));

test('Sperrliste: unumkehrbare Aktionen in allen Schreibweisen gesperrt, offizielle Namen erlaubt', () => {
  for (const n of ['v_eject', 'v_self_destruct', 'v_emergency_exit', 'v_jettison_volatile_cargo',
    'V_EJECT', 'v_SelfDestruct', 'V_JETTISON_VOLATILE_CARGO', 'v_JettisonVolatileCargo']) assert.equal(isBlockedAction(n), true, n);
  for (const n of ['v_lights', 'toggleEquipHelmet', 'v_mining_use_consumable1', 'v_atc_request']) assert.equal(isBlockedAction(n), false, n);
});
