// electron-builder afterPack: prüft das gepackte Programm, bevor der Installer entsteht.
// Grund (Release 0.3.2, 2026-11-30): "win.files" enthielt nur Ausschlüsse (onnxruntime anderer Plattformen). Dann
// nimmt electron-builder unter Windows alles aus dem Projekt mit (src/, test/, docs/, scripts/, ...). Die Ausschlüsse
// stehen jetzt in "files"; hier wird geprüft: gleiche Version wie im Projekt, keine Quellen im Paket, Programm und
// Oberfläche vorhanden. Sonst bricht "npm run dist" ab, bevor ein Installer entsteht.
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

// Ohne Lizenz und Hinweis darf die Proto nicht ausgeliefert werden, ohne die .proto-Dateien keine Telemetrie
const PROTO_FILES = ['LICENSE', 'NOTICE', 'api.proto', 'types.proto'].map((f) => `dist/modules/controls/data/proto/sc/game/telemetry/v1/${f}`);
/** Lizenzhinweise fremder Teile (u. a. Deck, Symbole, Schrift) müssen mit ausgeliefert werden. */
const LEGAL_FILES = ['THIRD-PARTY-NOTICES.md', 'licenses/StarCitizen-Developer-Terms.txt', 'web/fonts/OFL-SairaCondensed.txt'];

exports.default = async function afterPack(context) {
  // Version aus dem Projekt selbst (nicht aus appInfo: die kommt aus dem Programmordner, also womöglich aus "app")
  const projectDir = context.packager.projectDir ?? process.cwd();
  const want = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8')).version;
  const res = context.electronPlatformName === 'darwin' ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources') : join(context.appOutDir, 'resources');
  const app = join(res, 'app');
  if (!existsSync(join(app, 'package.json'))) throw new Error(`afterPack: ${app}\\package.json fehlt (asar?)`);
  const got = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).version;
  const problems = [];
  if (got !== want) problems.push(`Version im Paket ${got}, erwartet ${want} (alter Ordner "app" oder "www" im Projekt?)`);
  for (const d of ['src', 'test', 'docs', 'scripts']) if (existsSync(join(app, d))) problems.push(`Ordner "${d}" gehört nicht ins Paket`);
  for (const f of ['dist/desktop/main.js', 'dist/main.js', 'web/index.html', 'config/default.json', ...LEGAL_FILES, ...PROTO_FILES]) if (!existsSync(join(app, f))) problems.push(`${f} fehlt`);
  if (problems.length) throw new Error(`Paket fehlerhaft, Installer wird nicht gebaut:\n- ${problems.join('\n- ')}`);
  console.log(`  • afterPack: Paket geprüft (Version ${got})`);
};
