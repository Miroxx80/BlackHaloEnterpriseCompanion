// Anzeige: neue Zustandsfelder am Knopf, Spielzustand in der Statuszeile, grau bei "stale".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buttonState, gameLabel, instrumentRows, statusLine } from '../dist/modules/controls/ui/telemetryView.js';
import { BUTTON_STATE_FIELDS } from '../dist/modules/controls/telemetry/model.js';

const snap = (state, status = 'connected') => ({ source: 'grpc', status, state, hz: 20, seq: 1, ageMs: 5, reason: status === 'stale' ? 'eingefroren' : undefined });
const decoupled = { state: 'vehicle.ifcs.decoupled' };

test('Knopf IFCS entkoppelt: AN / AUS / –, ohne Wert unbekannt', () => {
  assert.deepEqual(buttonState(decoupled, snap({ 'vehicle.ifcs.decoupled': 'on' })), { text: 'AN', tone: 'on' });
  assert.deepEqual(buttonState(decoupled, snap({ 'vehicle.ifcs.decoupled': 'off' })), { text: 'AUS', tone: 'off' });
  assert.deepEqual(buttonState(decoupled, snap({ 'vehicle.ifcs.decoupled': 'unavailable' })), { text: '–', tone: 'off' });
  assert.deepEqual(buttonState(decoupled, snap({})), { text: 'unbekannt', tone: 'unknown' });
  assert.deepEqual(buttonState(decoupled, snap({ 'vehicle.ifcs.decoupled': 'quatsch' })), { text: 'unbekannt', tone: 'unknown' });
});

test('Knopf: Strom, Quantum, Rolle, Betriebsmodus, Gimbal', () => {
  const s = snap({
    'vehicle.power.engines': true, 'vehicle.power.weapons': false, 'vehicle.quantum': 'aligning', 'actor.crewRole': 'gunner',
    'actor.operatorMode': 'mining', 'weapons.gimbalsLocked': true,
  });
  assert.deepEqual(buttonState({ state: 'vehicle.power.engines' }, s), { text: 'AN', tone: 'on' });
  assert.deepEqual(buttonState({ state: 'vehicle.power.weapons' }, s), { text: 'AUS', tone: 'off' });
  assert.deepEqual(buttonState({ state: 'vehicle.quantum' }, s), { text: 'AUSRICHTEN', tone: 'moving' });
  assert.deepEqual(buttonState({ state: 'actor.crewRole' }, s), { text: 'SCHÜTZE', tone: 'on' });
  assert.deepEqual(buttonState({ state: 'actor.operatorMode' }, s), { text: 'MINING', tone: 'on' });
  assert.deepEqual(buttonState({ state: 'actor.operatorMode' }, snap({ 'actor.operatorMode': 'flight' })), { text: 'FLUG', tone: 'off' });
  assert.deepEqual(buttonState({ state: 'weapons.gimbalsLocked' }, s), { text: 'FEST', tone: 'off' });
});

test('Knopf bei stale: letzter Wert grau, idle weiter unbekannt', () => {
  const state = { 'vehicle.ifcs.decoupled': 'on', 'vehicle.gear': 'deployed' };
  assert.deepEqual(buttonState(decoupled, snap(state, 'stale')), { text: 'AN', tone: 'stale' });
  assert.deepEqual(buttonState({ state: 'vehicle.gear' }, snap(state, 'stale')), { text: 'AUSGEFAHREN', tone: 'stale' });
  assert.deepEqual(buttonState({ state: 'vehicle.doors' }, snap(state, 'stale')), { text: 'unbekannt', tone: 'unknown' });
  assert.deepEqual(buttonState(decoupled, snap(state, 'idle')), { text: 'unbekannt', tone: 'unknown' });
});

test('Instrumente bei stale: Werte bleiben, ausgegraut', () => {
  const rows = instrumentRows(snap({ 'vehicle.speed': 120, 'vehicle.gear': 'deployed' }, 'stale'));
  const speed = rows.find((r) => r.id === 'speed');
  assert.equal(speed.stale, true);
  assert.match(speed.value, /120/);
  assert.ok(rows.every((r) => r.stale));
});

test('Statuszeile: Im Spiel / Menü / Lädt, stale als Warnung', () => {
  assert.equal(gameLabel({ 'game.state': 'inGame', 'game.menuOpen': false }), 'Im Spiel');
  assert.equal(gameLabel({ 'game.state': 'inGame', 'game.menuOpen': true }), 'Menü');
  assert.equal(gameLabel({ 'game.state': 'frontEnd' }), 'Menü');
  assert.equal(gameLabel({ 'game.state': 'loading' }), 'Lädt');
  assert.equal(gameLabel({}), null);
  assert.equal(gameLabel(undefined), null);
  assert.deepEqual(statusLine(snap({ 'game.state': 'inGame' })), { text: 'Telemetrie verbunden · 20 Hz · Im Spiel', tone: 'ok' });
  assert.deepEqual(statusLine(snap({ 'game.state': 'loading' })), { text: 'Telemetrie verbunden · 20 Hz · Lädt', tone: 'ok' });
  assert.deepEqual(statusLine(snap({})), { text: 'Telemetrie verbunden · 20 Hz', tone: 'ok' });
  assert.deepEqual(statusLine(snap({ 'game.state': 'inGame' }, 'stale')), { text: 'Telemetrie eingefroren: eingefroren · Im Spiel', tone: 'warn' });
});

test('Knopf-Zustandsfelder: neue Felder erlaubt, interne nicht', () => {
  for (const f of ['vehicle.ifcs.decoupled', 'vehicle.power.engines', 'vehicle.power.weapons', 'vehicle.power.shields', 'actor.operatorMode', 'weapons.gimbalsLocked']) {
    assert.ok(BUTTON_STATE_FIELDS.includes(f), f);
  }
  for (const f of ['frame.sequence', 'game.state', 'game.menuOpen']) assert.equal(BUTTON_STATE_FIELDS.includes(f), false, f);
});

test('Betriebsmodus am Knopf: an nur im Modus seiner Aktion, sonst aus; Text ist der aktuelle Modus', () => {
  const mode = (action) => ({ state: 'actor.operatorMode', action });
  const mining = mode('v_set_mining_mode');
  const salvage = mode('v_set_salvage_mode');
  const scan = mode('v_set_scan_mode');
  const s = (m, status) => snap({ 'actor.operatorMode': m }, status);
  assert.deepEqual(buttonState(mining, s('mining')), { text: 'MINING', tone: 'on' });
  assert.deepEqual(buttonState(mining, s('scanning')), { text: 'SCAN', tone: 'off' });
  assert.deepEqual(buttonState(salvage, s('salvage')), { text: 'SALVAGE', tone: 'on' });
  assert.deepEqual(buttonState(salvage, s('mining')), { text: 'MINING', tone: 'off' });
  assert.deepEqual(buttonState(scan, s('scanning')), { text: 'SCAN', tone: 'on' });
  assert.deepEqual(buttonState(scan, s('flight')), { text: 'FLUG', tone: 'off' });
  // ohne passende Aktion wie bisher: der Modus selbst bestimmt die Farbe
  assert.deepEqual(buttonState(mode(undefined), s('mining')), { text: 'MINING', tone: 'on' });
  assert.deepEqual(buttonState(mode('v_lights'), s('mining')), { text: 'MINING', tone: 'on' });
  // eingefroren grau, ohne Wert unbekannt
  assert.deepEqual(buttonState(mining, s('mining', 'stale')), { text: 'MINING', tone: 'stale' });
  assert.deepEqual(buttonState(mining, snap({})), { text: 'unbekannt', tone: 'unknown' });
  assert.deepEqual(buttonState(mining, s('quatsch')), { text: 'unbekannt', tone: 'unknown' });
  // Aktion zählt nur bei state actor.operatorMode
  assert.deepEqual(buttonState({ state: 'vehicle.lights', action: 'v_set_mining_mode' }, snap({ 'vehicle.lights': true })), { text: 'AN', tone: 'on' });
});
