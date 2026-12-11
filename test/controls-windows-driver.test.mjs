// Windows-Treiber mit einer Attrappe statt win32.js: Es werden nie echte Tasten gesendet.
// Dreifach gesichert: Vor jedem press muss die Attrappe geladen sein, koffi (Zugang zu SendInput) ist in diesem Prozess gesperrt,
// und das Zielprogramm gibt es nicht (der echte Treiber würde dann "läuft nicht" melden, statt zu senden).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { parseCombo } from '../dist/modules/controls/input/keys.js';

const { registerHooks } = nodeModule; // fehlt in älteren Node-Versionen
const skip = registerHooks ? false : 'node:module ohne registerHooks';
const TARGET = 'bh-test-gibt-es-nicht.exe';

const fake = { loaded: 0, running: true, log: [] };
globalThis.__bhFakeWin32 = fake;
const FAKE_WIN32 = `data:text/javascript,${encodeURIComponent(`
  const fake = globalThis.__bhFakeWin32;
  export const loadWin32 = async () => {
    fake.loaded++;
    return {
      foreground: () => 1n,
      processName: () => (fake.running ? '${TARGET}' : 'anderes.exe'),
      topLevelWindows: () => [],
      sendKey: (key, up) => fake.log.push((up ? 'up ' : 'down ') + key.name),
    };
  };
`)}`;

registerHooks?.({
  resolve(specifier, context, next) {
    if (specifier === 'koffi') throw new Error('koffi ist in diesem Test gesperrt');
    if (specifier.endsWith('/win32.js')) return { url: FAKE_WIN32, shortCircuit: true };
    return next(specifier, context);
  },
});

/** Treiber mit Attrappe. Wirft, wenn die Attrappe nicht greift, also bevor ein Test press aufrufen kann. */
async function fakeDriver({ running = true } = {}) {
  Object.assign(fake, { loaded: 0, running, log: [] });
  const { createWindowsDriver } = await import('../dist/modules/controls/input/windowsDriver.js');
  const driver = await createWindowsDriver(
    { info() {} },
    { target: { process: TARGET }, timing: { tapMs: 5, comboGapMs: 0 }, foreground: { timeoutMs: 0, settleMs: 0 } },
  );
  assert.equal(fake.loaded, 1, 'Attrappe für win32.js greift nicht: Abbruch, damit keine echten Tasten gesendet werden');
  return driver;
}

test('Windows-Treiber: onDown kommt, wenn alle Tasten unten sind, vor dem Loslassen', { skip }, async () => {
  const driver = await fakeDriver();
  await driver.press(parseCombo('alt+n'), 20, undefined, () => fake.log.push('onDown'));
  assert.deepEqual(fake.log, ['down lalt', 'down n', 'onDown', 'up n', 'up lalt']);
});

test('Windows-Treiber: ohne onDown wird genauso gedrückt', { skip }, async () => {
  const driver = await fakeDriver();
  await driver.press(parseCombo('alt+n'), undefined);
  assert.deepEqual(fake.log, ['down lalt', 'down n', 'up n', 'up lalt']);
});

test('Windows-Treiber: Spiel läuft nicht -> weder Tasten noch onDown', { skip }, async () => {
  const driver = await fakeDriver({ running: false });
  await assert.rejects(driver.press(parseCombo('n'), 20, undefined, () => fake.log.push('onDown')), { code: 'not-running' });
  assert.deepEqual(fake.log, []);
});
