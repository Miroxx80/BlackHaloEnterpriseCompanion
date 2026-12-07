import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLayout, layoutFromButtons, layoutToJson, allButtons, LayoutError } from '../dist/modules/controls/layout.js';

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
