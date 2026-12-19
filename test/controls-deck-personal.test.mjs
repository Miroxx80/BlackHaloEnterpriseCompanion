// Persönliche Werte (Kontostand, CrimeStat, Auftrag) verlassen den Server nur, solange ein Gerät eine Deck-Seite mit diesen Kacheln zeigt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERSONAL_FIELDS } from '../dist/modules/controls/telemetry/model.js';
import { deckTemplate, sleep, until, withDeckApp } from './helpers/deckApp.mjs';

const { name, layout } = deckTemplate();
const frame = (i) => ({
  header: { sequence: i + 1 },
  game: { state: 'GAME_STATE_IN_GAME' },
  vehicle: { state: { class_name: 'AEGS_Gladius', flight: { instruments: { speed: i } } } },
  // Wie im Spiel: Die Details kommen nur im ersten Bild
  actor: { state: { uec_balance: 4711, crime_stat: 2, tracked_contract: { revision: 1, ...(i === 0 ? { details: { title: 'Kurier', objectives_completed: 1, objectives_total: 3 } } : {}) } } },
});

const withTelemetry = (fn) => withDeckApp(async (t) => {
  const { preset, rev } = await t.create(name, layout);
  const telemetry = async () => (await t.api('GET', '/telemetry')).body;
  await until(async () => (await telemetry()).state['vehicle.speed'] !== undefined, 'Telemetrie');
  const personal = (s) => PERSONAL_FIELDS.filter((f) => Object.hasOwn(s, f));
  const open = () => until(async () => {
    const s = await telemetry();
    return s.personalAvailable === true && s;
  }, 'freigegeben');
  const shut = () => until(async () => {
    const s = await telemetry();
    return s.personalAvailable === false && personal(s.state).length === 0;
  }, 'gesperrt');
  await fn({ ...t, preset, rev, telemetry, personal, open, shut });
}, { telemetry: 'grpc', game: { frame } });

test('Erst gesperrt, nach der Anmeldung mit allen Werten, nach der Abmeldung sofort wieder gesperrt', () => withTelemetry(async ({ connect, preset, open, shut, personal, telemetry }) => {
  const other = await connect();
  const ws = await connect();
  await until(() => other.of('telemetry').length > 3);
  assert.equal(other.of('telemetry').find((m) => m.kind === 'full').personalAvailable, false);
  for (const m of other.of('telemetry')) assert.deepEqual(personal(m.state ?? m.changed), []);

  ws.send('deck-view', { preset, page: 'self', grid: 'xl' });
  const { state } = await open();
  assert.deepEqual([state['actor.balance'], state['actor.crimeStat'], state['actor.contract']], [4711, 2, { title: 'Kurier', completed: 1, total: 3 }], 'Auftragsdetails gemerkt');
  const full = await until(() => ws.of('telemetry').find((m) => m.kind === 'full' && m.personalAvailable), 'voller Stand');
  assert.equal(full.state['actor.balance'], 4711);

  ws.msgs.length = 0;
  ws.send('deck-view', null);
  await shut();
  const locked = await until(() => ws.of('telemetry').findIndex((m) => m.personalAvailable === false) + 1, 'gemeldet');
  await sleep(150);
  for (const m of ws.of('telemetry').slice(locked - 1)) assert.deepEqual(personal(m.state ?? m.changed), []);
  assert.equal((await telemetry()).personalAvailable, false);
}));

test('Verbindungsende und Wechsel auf eine andere Seite zählen als Abmeldung; ein zweites Gerät hält die Freigabe', () => withTelemetry(async ({ connect, preset, open, shut, telemetry }) => {
  const a = await connect();
  const b = await connect();
  for (const c of [a, b]) c.send('deck-view', { preset, page: 'self', grid: 'compact' });
  await open();
  a.close();
  await sleep(200);
  assert.equal((await telemetry()).personalAvailable, true, 'b zeigt sie noch');
  b.send('deck-view', { preset, page: 'pilot', grid: 'xl' });
  await shut();
  b.send('deck-view', { preset, page: 'scan', grid: 'xl' });
  await open();
  b.close();
  await shut();
}));

test('Der Server prüft selbst, ob die Seite solche Kacheln hat', () => withTelemetry(async ({ connect, api, create, preset, open, shut, telemetry }) => {
  const free = await create('Frei', { version: 2, items: [] });
  const ws = await connect();
  const refused = [
    true, 'self', [], {}, { preset, page: 'self' }, { preset, page: 'self', grid: 'riesig' }, { preset: 5, page: 'self', grid: 'xl' }, { preset: 'weg', page: 'self', grid: 'xl' },
    { preset: 'standard', page: 'self', grid: 'xl' }, { preset: free.preset, page: 'self', grid: 'xl' }, { preset, page: 'weg', grid: 'xl' }, { preset, page: 'ship', grid: 'xl' },
    { preset, page: 'scan', grid: 'compact' }, // nur im großen Raster liegt dort der Auftrag
  ];
  for (const view of refused) {
    ws.send('deck-view', view);
    await sleep(80);
    assert.equal((await telemetry()).personalAvailable, false, JSON.stringify(view));
  }
  // Ungültiges nach einer gültigen Anmeldung meldet ab
  ws.send('deck-view', { preset, page: 'self', grid: 'xl' });
  await open();
  ws.send('deck-view', { preset, page: 7, grid: 'xl' });
  await shut();

  // Kacheln aus dem gezeigten Deck entfernt, dann Deck gelöscht: Freigabe endet ohne Abmeldung
  const spare = await create('Ersatz', layout);
  ws.send('deck-view', { preset: spare.preset, page: 'self', grid: 'xl' });
  await open();
  const without = { ...layout, pages: layout.pages.map((p) => (p.id === 'self' ? { ...p, xl: p.xl.filter(([id]) => !['crimestat', 'mission', 'uec'].includes(id)) } : p)) };
  assert.equal((await api('PUT', `/layout?preset=${spare.preset}`, { layout: without, rev: spare.rev })).status, 200);
  await shut();
  ws.send('deck-view', { preset, page: 'self', grid: 'xl' });
  await open();
  assert.equal((await api('DELETE', `/layouts/${preset}`)).status, 200);
  await shut();
}));

test('Verbindung zum Spiel weg: nichts Persönliches mehr, und der leere Stand heißt nicht „kein Auftrag“', () => withTelemetry(async ({ connect, game, preset, open, telemetry, personal }) => {
  const ws = await connect();
  ws.send('deck-view', { preset, page: 'self', grid: 'xl' });
  await open();
  game.setPassphrase('neu');
  const lost = await until(async () => {
    const s = await telemetry();
    return ['searching', 'error'].includes(s.status) && s;
  }, 'Verbindung weg');
  assert.deepEqual([Object.hasOwn(lost, 'personalAvailable'), personal(lost.state)], [false, []]);
}));

test('Anmelden löst nie eine Aktion aus', () => withTelemetry(async ({ connect, game, keys, preset, open }) => {
  const ws = await connect();
  for (const { id: page } of layout.pages) ws.send('deck-view', { preset, page, grid: 'xl' });
  ws.send('deck-view', { preset, page: 'self', grid: 'xl' });
  await open();
  assert.deepEqual([game.triggers, keys.log, ws.of('pressed')], [[], [], []]);
}));
