// Startet die App für Tests mit port: 0. Windows kann dabei einen Port vergeben, den fetch und WebSocket grundsätzlich
// sperren ("bad port"). Dann wird die App beendet und neu gestartet.
// Außerdem erreicht kein Test ein laufendes Star Citizen (protectGame): weder über dessen Schnittstelle noch per Taste.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp as start } from '../../dist/core/app.js';
import { DEFAULT_GRPC_PORT } from '../../dist/core/types.js';
import { createKeysMock } from './keysMock.mjs';

/** "bad ports" der Fetch-Spezifikation: https://fetch.spec.whatwg.org/#port-blocking */
export const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113,
  115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556,
  563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667,
  6668, 6669, 6679, 6697, 10080,
]);

const ATTEMPTS = 10;

/** Standard für Tests: kein laufendes Spiel und keine Laufwerke, damit nie ein echtes Spielprofil gelesen wird. */
const NO_GAME = { runningExe: async () => null, fixedDrives: async () => [] };

/** Darauf hört nichts: gilt, wenn ein Test keinen Port für die Spielschnittstelle nennt. */
export const DEAD_PORT = 1;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null; // fehlt oder absichtlich kaputt
  }
}

/** Port der Spielschnittstelle wie in der App: overrides vor local.json vor settings.json (aktives Profil). */
function gamePort({ overrides, dataRoot, localConfigPath }) {
  const portOf = (modules) => modules?.controls?.telemetry?.grpc?.port;
  const settings = dataRoot ? readJson(join(dataRoot, 'core', 'settings.json')) : null;
  const saved = portOf(settings?.profiles?.[settings.activeProfile]?.modules);
  return portOf(overrides?.modules) ?? portOf(localConfigPath ? readJson(localConfigPath)?.modules : null) ?? (Number.isInteger(saved) ? saved : DEAD_PORT);
}

/**
 * Optionen für startApp, mit denen kein Test ein echtes Spiel erreicht, egal welche Standardwerte ein Profil hat: Der
 * Port steht immer fest in den overrides (DEAD_PORT, wenn der Test keinen nennt), Tasten gehen an einen Mock. Direkt nur
 * für Tests, die den Helfer umgehen (createRunner).
 */
export function protectGame(options = {}) {
  const port = gamePort(options);
  if (Number(port) === DEFAULT_GRPC_PORT) throw new Error(`Port ${DEFAULT_GRPC_PORT} ist das echte Spiel: in Tests nicht erlaubt`);
  const services = { 'controls.gameLocator': NO_GAME, 'controls.keysDriver': createKeysMock().factory, ...options.services };
  // Außerhalb von Windows gibt es den echten Treiber nicht; dort darf ein Test ihn (undefined) anfordern
  if (process.platform === 'win32' && !services['controls.keysDriver']) throw new Error('Der echte Tasten-Treiber ist in Tests nicht erlaubt');
  const { overrides } = options;
  const controls = overrides?.modules?.controls;
  const telemetry = { ...controls?.telemetry, grpc: { ...controls?.telemetry?.grpc, port } };
  return { ...options, services, overrides: { ...overrides, modules: { ...overrides?.modules, controls: { ...controls, telemetry } } } };
}

/**
 * Wie startApp aus dist, aber ohne Zugang zu einem echten Spiel (protectGame). onRetry: vor jedem Neustart, z. B. um Mitgeschnittenes zu leeren.
 * startOnce nur zum Prüfen dieses Helfers (test/smoke.test.mjs).
 */
export async function startApp(options, { onRetry, startOnce = start } = {}) {
  const safe = protectGame(options);
  for (let i = 0; i < ATTEMPTS; i++) {
    const app = await startOnce(safe);
    if (!BLOCKED_PORTS.has(app.port)) return app;
    await app.stop();
    onRetry?.();
  }
  throw new Error(`${ATTEMPTS}-mal hintereinander ein für fetch gesperrter Port`);
}

const FAKE_FOREGROUND = -1n; // echte Fenster-Handles sind nie negativ

/**
 * Mining pausiert Live-Lesen und Vergleichsbilder, wenn unter Windows nicht das Spiel vorn ist (gameInFront). Damit
 * Tests nicht davon abhängen, welches Fenster beim Testlauf vorn ist, meldet die gemeinsame Fenster-API (loadWin32,
 * einmal pro Prozess) in diesem Testprozess ab jetzt immer das Spiel als Vordergrund. Gilt nur für den aufrufenden
 * Testprozess; andere Fenster fragt processName weiter echt ab. load nur zum Prüfen dieses Helfers (test/smoke.test.mjs).
 */
export async function pretendGameInFront(gameProcess = 'StarCitizen.exe', { load } = {}) {
  if (process.platform !== 'win32') return; // dort ist das Spiel für Mining ohnehin immer vorn
  let win;
  try {
    load ??= (await import('../../dist/modules/controls/input/win32.js')).loadWin32;
    win = await load();
  } catch {
    return; // ohne Fenster-API (koffi fehlt) gilt das Spiel in Mining ebenfalls als vorn
  }
  const realName = win.processName;
  win.foreground = () => FAKE_FOREGROUND;
  win.processName = (hwnd) => (hwnd === FAKE_FOREGROUND ? gameProcess : realName(hwnd));
  // Liefert loadWin32 nicht mehr dieselbe API, hingen die Tests wieder unbemerkt vom Fenster im Vordergrund ab
  const again = await load().catch(() => null);
  if (again?.foreground() !== FAKE_FOREGROUND || again.processName(FAKE_FOREGROUND) !== gameProcess) {
    throw new Error('pretendGameInFront wirkt nicht: loadWin32 liefert nicht die gepatchte Fenster-API');
  }
}
