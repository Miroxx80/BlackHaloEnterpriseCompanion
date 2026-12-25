// Was eine Deck-Kachel zeigt und wann sie sich drücken lässt (DOM-frei).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocked, buttonOf, buttonsOfDeck, createMemory, DEAD_MS, drawTile, isHeld, isPressable, veilOf } from '../dist/modules/controls/ui/deck/view.js';
import { COLORS as C } from '../dist/modules/controls/ui/deck/tokens.js';
import { boost } from '../dist/modules/controls/ui/deck/instruments.js';
import { deckTemplate } from './helpers/deckApp.mjs';

const { layout: deck } = deckTemplate();
const live = (state = {}) => ({ source: 'grpc', status: 'connected', state });
const env = (more = {}) => ({
  deck, view: 'pilot', snapshot: live(), online: true, veil: null, compact: false, memory: createMemory(deck), date: 0, usesActions: true, statusView: 'mark', ...more,
});
const idOf = (type) => Object.keys(deck.tiles).find((id) => deck.tiles[id].type === type);

test('Schleier: offline, veraltet, Passphrase, tot höchstens 30 s, Telemetrie aus ohne Schleier', () => {
  assert.equal(veilOf(live(), { online: false }), 'offline');
  assert.equal(veilOf(null), null);
  assert.equal(veilOf({ status: 'off', source: 'off' }), null);
  assert.equal(veilOf({ status: 'stale' }), 'stale');
  assert.equal(veilOf({ status: 'error', reason: 'anderes' }), 'offline');
  assert.equal(veilOf({ status: 'error', reason: 'Passphrase fehlt: ...' }), 'passphrase');
  assert.equal(veilOf(live()), null);
  assert.equal(veilOf(live(), { deadMs: 0 }), 'dead');
  assert.equal(veilOf(live(), { deadMs: DEAD_MS }), null);
});

test('Jede Kachel der Vorlage: Name mit Beschriftung, Bild, ohne Telemetrie ebenso', () => {
  for (const snapshot of [live(), null, { status: 'stale', state: {} }]) {
    for (const compact of [false, true]) {
      const e = env({ snapshot, compact, veil: veilOf(snapshot) });
      for (const [id, tile] of Object.entries(deck.tiles)) {
        const { html, name } = drawTile(id, tile, e);
        assert.match(html, /<svg/, id);
        assert.ok(name.startsWith(tile.label), `${id}: ${name}`);
        assert.doesNotMatch(html + name, /undefined|NaN|\[object/, id);
      }
    }
  }
});

test('Eigene Beschriftung wird maskiert', () => {
  const { html } = drawTile('ping', { ...deck.tiles.ping, label: '<b>X</b>' }, env());
  assert.doesNotMatch(html, /<b>/);
});

test('Gesperrte Kachel ist nie ein Knopf', () => {
  const tile = { type: 'locked', label: 'EJECT' };
  assert.match(blocked('x', tile, env()).text, /Gesperrt/);
  assert.equal(drawTile('x', tile, env()).disabled, true);
  assert.deepEqual(buttonsOfDeck({ ...deck, tiles: { x: tile } }), []);
});

test('Nicht umkehrbare Kachel: auslösbar, der Name sagt, wie', () => {
  const tile = deck.tiles['locked-eject'];
  assert.equal(blocked('locked-eject', tile, env()), null);
  const { disabled, name } = drawTile('locked-eject', tile, env());
  assert.equal(disabled, false);
  assert.match(name, /eine Sekunde gedrückt halten/);
  assert.equal(isHeld(tile), false, 'gesendet wird ein kurzer Druck');
});

test('MASTR: je Richtung eine eigene ID und Aktion, ohne bekannten Modus gesperrt', () => {
  const id = idOf('master');
  const tile = deck.tiles[id];
  const [a, b] = [buttonOf(id, tile, 'scm'), buttonOf(id, tile, 'nav')];
  assert.notEqual(a.id, b.id);
  assert.deepEqual([a.action, b.action].sort(), ['v_master_mode_set_nav', 'v_master_mode_set_scm']);
  assert.ok(blocked(id, tile, env()).text);
  assert.equal(blocked(id, tile, env({ snapshot: live({ 'vehicle.masterMode': 'scm' }) })), null);
  assert.match(blocked(id, tile, env({ snapshot: null })).text, /Telemetrie/, 'Telemetrie aus');
  const withKey = { ...tile, key: 'b' };
  assert.ok(blocked(id, withKey, env({ snapshot: null })), 'die Aktion geht vor der Taste');
  for (const snapshot of [null, live()]) assert.equal(blocked(id, withKey, env({ snapshot, usesActions: false })), null, 'Treiber „Tasten“: Umschalttaste');
});

test('Schalter: im Übergang und beim Warten verschluckt, unbekannt und fehlend mit Grund', () => {
  const gear = deck.tiles.gear;
  const at = (value, more) => blocked('gear', gear, env({ snapshot: live({ [gear.field]: value }), ...more }));
  assert.equal(at('deployed'), null);
  assert.deepEqual(at('deploying'), { text: '' });
  assert.deepEqual(at('deployed', { waiting: () => true }), { text: '' });
  assert.ok(at(undefined).text);
  assert.equal(blocked('gear', gear, env({ snapshot: null })), null, 'ohne Telemetrie entscheidet der Server');
});

test('Treiber „Tasten“: Kachel ohne Taste sagt es, mit Taste bleibt sie bedienbar', () => {
  const none = { ...deck.tiles.ping, key: undefined };
  const keys = env({ usesActions: false, snapshot: null });
  assert.match(blocked('ping', none, keys).text, /braucht diese Kachel eine Taste/);
  const drawn = drawTile('ping', none, keys);
  assert.match(drawn.html, /NO KEY/);
  assert.match(drawn.name, /keine Taste/);
  assert.equal(drawn.disabled, true);
  assert.equal(blocked('ping', { ...none, key: 'p' }, keys), null);
  assert.equal(blocked('ping', none, env()), null, 'Treiber „Spielaktion“ braucht keine');
});

test('Im Spiel nicht verfügbare Aktion: NO CMD', () => {
  const drawn = drawTile('ping', deck.tiles.ping, env({ available: () => false }));
  assert.match(drawn.html, /NO CMD/);
  assert.match(drawn.name, /im Spiel nicht verfügbar/);
});

test('Anzeige ist kein Knopf, Halten wird angesagt', () => {
  assert.equal(isPressable({ type: 'gauge', field: 'vehicle.speed' }), false);
  assert.equal(isPressable({ type: 'lamp' }), false);
  const id = Object.keys(deck.tiles).find((k) => isHeld(deck.tiles[k]));
  assert.match(drawTile(id, deck.tiles[id], env()).name, /gedrückt halten/);
});

test('SPEED nennt überall m/s, auch in kleinen Kacheln und als Linie', () => {
  const [id, tile] = Object.entries(deck.tiles).find(([, t]) => t.field === 'vehicle.speed');
  for (const view of [undefined, 'line']) {
    for (const compact of [false, true]) {
      assert.match(drawTile(id, { ...tile, view }, env({ compact, snapshot: live({ 'vehicle.speed': 120 }) })).html, /M\/S/, `${view} ${compact}`);
    }
  }
});

test('Boost bereit: Segmente blau, nicht schwarz', () => {
  assert.ok(boost({ phase: 'idle', ratio: 1 }).split(C.accent).length > 5);
});

test('„Zurück“ nennt am Handy den Reiter COMMS', () => {
  const tile = deck.tiles['folder-back'];
  assert.match(drawTile('folder-back', tile, env({ backLabel: 'COMMS' })).name, /^COMMS, Zurück/);
  assert.match(drawTile('folder-back', tile, env()).name, /^SOCIAL, Zurück/);
});
