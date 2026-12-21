// Beenden darf nicht an offenen Verbindungen hängen: Die Desktop-App beendet den Server sonst nach 5 s hart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';

const UPGRADE = 'GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n';
const CASES = [
  ['Verbindung auf Vorrat ohne Anfrage', '', 1000],
  ['angefangene Anfrage', 'GET /api/modules HTTP/1.1\r\nHost: x\r\n', 1000],
  ['WebSocket, der das Schließen nie bestätigt', UPGRADE, 3000],
];

for (const [name, data, limit] of CASES) {
  test(`stop() hängt nicht: ${name}`, async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'bh-stop-'));
    const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 } }, dataRoot, localConfigPath: join(dataRoot, 'local.json') });
    const socket = connect(app.port, '127.0.0.1');
    socket.on('error', () => {});
    await new Promise((r) => socket.once('connect', r));
    if (data) socket.write(data);
    if (data === UPGRADE) await new Promise((r) => socket.once('data', r));
    else await new Promise((r) => setTimeout(r, 200));
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r('hängt'), limit); });
    const stopping = app.stop().then(() => 'beendet');
    try {
      assert.equal(await Promise.race([stopping, late]), 'beendet');
    } finally {
      clearTimeout(timer);
      socket.destroy();
      await stopping;
    }
  });
}
