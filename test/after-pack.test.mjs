// Prüfung des gepackten Programms (scripts/after-pack.cjs) an einem nachgebauten Paket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const afterPack = createRequire(import.meta.url)('../scripts/after-pack.cjs').default;
const PROTO = 'dist/modules/controls/data/proto/sc/game/telemetry/v1';
const PROTO_FILES = ['LICENSE', 'NOTICE', 'api.proto', 'types.proto'].map((f) => `${PROTO}/${f}`);
const LEGAL_FILES = ['THIRD-PARTY-NOTICES.md', 'licenses/StarCitizen-Developer-Terms.txt', 'web/fonts/OFL-SairaCondensed.txt'];
const ORT = 'node_modules/onnxruntime-node/bin/napi-v6/win32/x64';
const ORT_FILES = ['onnxruntime.dll', 'onnxruntime_binding.node'].map((f) => `${ORT}/${f}`);
const LOCALES = ['locales/de.pak', 'locales/en-US.pak'];

/** Vollständiges Windows-Paket in einem Temp-Ordner; run() prüft es. */
function fakePackage() {
  const projectDir = mkdtempSync(join(tmpdir(), 'bh-pack-'));
  const app = join(projectDir, 'out', 'resources', 'app');
  const put = (root, f, text = '') => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); };
  put(projectDir, 'package.json', '{"version":"1.2.3"}');
  put(app, 'package.json', '{"version":"1.2.3"}');
  for (const f of ['dist/desktop/main.js', 'dist/main.js', 'web/index.html', 'config/default.json', ...LEGAL_FILES, ...PROTO_FILES, ...ORT_FILES]) put(app, f);
  const out = join(projectDir, 'out');
  for (const f of LOCALES) put(out, f);
  const run = () => afterPack({ packager: { projectDir }, electronPlatformName: 'win32', appOutDir: out });
  return { app, out, put, run };
}

test('afterPack: Lizenz, Hinweis und Proto-Dateien sind Pflicht', async (t) => {
  t.mock.method(console, 'log', () => {});
  const { app, put, run } = fakePackage();
  await run();
  for (const f of [...LEGAL_FILES, ...PROTO_FILES]) {
    rmSync(join(app, f));
    await assert.rejects(run(), (e) => e.message.includes(`- ${f} fehlt`), f);
    put(app, f);
  }
  await run();
});

test('afterPack: OCR-Runtime ohne GPU-Bibliotheken, nur Deutsch und Englisch', async (t) => {
  t.mock.method(console, 'log', () => {});
  const { app, out, put, run } = fakePackage();
  await run();
  for (const [root, f] of [...ORT_FILES.map((f) => [app, f]), ...LOCALES.map((f) => [out, f])]) {
    rmSync(join(root, f));
    await assert.rejects(run(), (e) => e.message.includes(`- ${f} fehlt`), f);
    put(root, f);
  }
  for (const f of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll'].map((n) => `${ORT}/${n}`)) {
    put(app, f);
    await assert.rejects(run(), (e) => e.message.includes(`- ${f} gehört nicht ins Paket`), f);
    rmSync(join(app, f));
  }
  put(out, 'locales/fr.pak');
  await assert.rejects(run(), /1 überflüssige Sprachdateien/);
  rmSync(join(out, 'locales/fr.pak'));
  await run();
});
