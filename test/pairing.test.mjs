// Verbinden ohne QR-Code: Zahlencode gegen den Zugangsschlüssel tauschen
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { CODE_MS, CODE_RENEW_MS, createPairingCodes, LOCK_MS, MAX_TRIES } from '../dist/modules/pairing/code.js';

const wrongFor = (code) => (code === '000000' ? '000001' : '000000');

test('Code: sechs Ziffern, Leerzeichen egal, mehrere Geräte, läuft ab', () => {
  let t = 1_000_000;
  const codes = createPairingCodes({ now: () => t });
  assert.equal(codes.redeem('').ok, false, 'ohne angezeigten Code geht nichts');
  const { code, renewInMs } = codes.issue('geheim');
  assert.match(code, /^\d{6}$/);
  assert.equal(codes.issue('geheim').code, code, 'bleibt gleich, solange er lange genug gilt');
  assert.deepEqual(codes.redeem(code), { ok: true, token: 'geheim' });
  assert.deepEqual(codes.redeem(` ${code.slice(0, 3)} ${code.slice(3)} `), { ok: true, token: 'geheim' });
  for (const bad of [undefined, null, 123456, {}, [code]]) assert.equal(createPairingCodes().redeem(bad).ok, false);
  t += renewInMs;
  const next = codes.issue('geheim');
  assert.ok(next.renewInMs > CODE_MS - CODE_RENEW_MS - 1000, 'nach renewInMs gibt es einen neuen Code');
  t += CODE_MS;
  assert.equal(codes.redeem(next.code).ok, false, 'abgelaufen');
});

test('Code: nach fünf falschen Eingaben verfallen und eine Minute gesperrt', () => {
  let t = 1_000_000;
  let dropped = 0;
  const codes = createPairingCodes({ now: () => t, onDrop: () => dropped++ });
  const { code } = codes.issue('geheim');
  for (let i = 1; i < MAX_TRIES; i++) assert.equal(codes.redeem(wrongFor(code)).reason, 'wrong');
  assert.equal(codes.redeem(wrongFor(code)).reason, 'locked');
  assert.equal(dropped, 1);
  const fresh = codes.issue('geheim').code;
  assert.equal(codes.redeem(fresh).reason, 'locked', 'auch der richtige Code wartet die Sperre ab');
  t += LOCK_MS;
  assert.equal(codes.redeem(fresh).ok, true);
});

test('Server: Code gibt den Zugangsschlüssel, alles andere bleibt geschützt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-pair-'));
  const app = await startApp({ overrides: { role: 'companion', server: { host: '127.0.0.1', port: 0 }, security: { token: 'geheim' } }, dataRoot: dir, localConfigPath: join(dir, 'local.json') });
  const base = `http://127.0.0.1:${app.port}`;
  const send = (code, path = '/api/pairing/code') => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  try {
    assert.equal((await fetch(`${base}/api/pairing`)).status, 401, 'der Code selbst steht nur mit Schlüssel da');
    assert.equal((await fetch(`${base}/api/pairing/code`)).status, 401);
    assert.equal((await send('x', '/api/pairing/code/x')).status, 401);
    assert.equal((await send('x', '/api/controls/press/landing-gear')).status, 401);
    const { login } = await (await fetch(`${base}/api/pairing`, { headers: { 'x-bh-token': 'geheim' } })).json();
    const no = await send(wrongFor(login.code));
    assert.equal(no.status, 403);
    assert.ok(!(await no.text()).includes('geheim'));
    const yes = await send(login.code);
    assert.deepEqual([yes.status, await yes.json()], [200, { token: 'geheim' }]);
    for (let i = 0; i < MAX_TRIES; i++) await send(wrongFor(login.code));
    assert.equal((await send(login.code)).status, 429);
  } finally {
    await app.stop();
  }
});

test('Server ohne Zugangsschlüssel: kein Code nötig', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-pair-'));
  const app = await startApp({ overrides: { role: 'companion', server: { host: '127.0.0.1', port: 0 }, security: { token: '' } }, dataRoot: dir, localConfigPath: join(dir, 'local.json') });
  try {
    const body = await (await fetch(`http://127.0.0.1:${app.port}/api/pairing`)).json();
    assert.equal(body.protected, false);
    assert.equal(body.login, undefined);
  } finally {
    await app.stop();
  }
});
