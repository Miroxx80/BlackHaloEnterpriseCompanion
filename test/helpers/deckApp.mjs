// App mit einem Deck für Tests: Testspiel statt Star Citizen, Tasten-Mock statt Windows (über startApp/protectGame).
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './startApp.mjs';
import { createKeysMock } from './keysMock.mjs';
import { startFakeGame } from './fakeGame.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, what = '', ms = 8000) {
  for (const end = Date.now() + ms; ; await sleep(15)) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`until: Zeit abgelaufen (${what})`);
  }
}

/** Die mitgelieferte Vorlage ohne Namen. */
export function deckTemplate() {
  const { name, ...layout } = JSON.parse(readFileSync(new URL('../../src/modules/controls/data/templates/deck.json', import.meta.url), 'utf8'));
  return { name, layout };
}

/** Kleines Deck: tiles je Test, alle auf einer Seite "a" (eine Zeile je acht). */
export const deckOf = (tiles, more = {}) => ({
  version: 3, kind: 'deck', tiles,
  pages: [{ id: 'a', label: 'A', xl: Object.keys(tiles).map((id, i) => [id, i % 8, Math.floor(i / 8)]) }],
  ...more,
});

/** fn bekommt { app, game, keys, root, api(method, path, body), create(name, layout), connect() }. telemetry: 'grpc' liest vom Testspiel. */
export async function withDeckApp(fn, { driver = 'game-action', telemetry = 'off', game: gameOpts, root = mkdtempSync(join(tmpdir(), 'bh-deck-')) } = {}) {
  const game = await startFakeGame(gameOpts);
  const keys = createKeysMock();
  const sockets = [];
  let app;
  try {
    app = await startApp({
      overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, driver, telemetry: { source: telemetry, grpc: { port: game.port, passphraseAuto: false } } } } },
      services: { 'controls.keysDriver': keys.factory },
      dataRoot: root,
      localConfigPath: join(root, 'local.json'),
    });
    const api = async (method, path, body) => {
      const r = await fetch(`http://127.0.0.1:${app.port}/api/controls${path}`, {
        method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      return { status: r.status, body: await r.json() };
    };
    const create = async (name, layout) => {
      const r = await api('POST', '/layouts', { name, layout });
      if (r.status !== 200) throw new Error(JSON.stringify(r.body));
      return r.body;
    };
    const connect = async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
      const msgs = [];
      ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
      await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
      sockets.push(ws);
      return {
        msgs,
        of: (type) => msgs.filter((m) => m.type === `controls:${type}`).map((m) => m.payload),
        send: (type, payload) => ws.send(JSON.stringify({ type: `controls:${type}`, payload })),
        close: () => ws.close(),
      };
    };
    await fn({ app, game, keys, root, api, create, connect });
  } finally {
    for (const ws of sockets) ws.close();
    await app?.stop();
    await game.close();
  }
}
