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

test('afterPack: Lizenz, Hinweis und Proto-Dateien sind Pflicht', async (t) => {
  t.mock.method(console, 'log', () => {});
  const projectDir = mkdtempSync(join(tmpdir(), 'bh-pack-'));
  const app = join(projectDir, 'out', 'resources', 'app');
  const put = (root, f, text = '') => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); };
  put(projectDir, 'package.json', '{"version":"1.2.3"}');
  put(app, 'package.json', '{"version":"1.2.3"}');
  for (const f of ['dist/desktop/main.js', 'dist/main.js', 'web/index.html', 'config/default.json', ...LEGAL_FILES, ...PROTO_FILES]) put(app, f);
  const run = () => afterPack({ packager: { projectDir }, electronPlatformName: 'win32', appOutDir: join(projectDir, 'out') });
  await run();
  for (const f of [...LEGAL_FILES, ...PROTO_FILES]) {
    rmSync(join(app, f));
    await assert.rejects(run(), (e) => e.message.includes(`- ${f} fehlt`), f);
    put(app, f);
  }
  await run();
});
