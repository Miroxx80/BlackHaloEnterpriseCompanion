// Kanalordner des Spiels (z. B. ...\StarCitizen\LIVE) von selbst finden und daraus die Passphrasen für die Anmeldung
// liefern. Der Ordner steht im Log, eine Passphrase nie.
import { stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isGameDir, isValidPassphrase } from '../../../core/settings.js';
import type { Logger } from '../../../core/types.js';
import { loadWin32 } from '../input/win32.js';
import { readProfilePassphrase } from './passphrase.js';

/** Was die Suche vom Rechner wissen muss. Tests ersetzen es über den Service GAME_LOCATOR_SERVICE. */
export interface GameLocator {
  /** Voller Pfad der StarCitizen.exe des laufenden Spiels oder null. */
  runningExe(): Promise<string | null>;
  /** Wurzeln der fest eingebauten Laufwerke, z. B. "C:\". */
  fixedDrives(): Promise<string[]>;
}
export const GAME_LOCATOR_SERVICE = 'controls.gameLocator';

/** Echte Abfrage unter Windows. Anderswo läuft das Spiel nicht: nichts gefunden. */
export function systemLocator(exeName: string): GameLocator {
  const windows = process.platform === 'win32';
  return {
    async runningExe() {
      if (!windows) return null;
      const win = await loadWin32();
      for (const hwnd of win.topLevelWindows()) {
        const path = win.processPath(hwnd);
        if (basename(path).toLowerCase() === exeName.toLowerCase()) return path;
      }
      return null;
    },
    async fixedDrives() {
      return windows ? (await loadWin32()).fixedDrives() : [];
    },
  };
}

const CHANNELS = ['LIVE', 'PTU', 'EPTU', 'HOTFIX'];
const INSTALL_PARENTS = [['Program Files', 'Roberts Space Industries'], ['Roberts Space Industries']];
/** So lange gilt die Suche auf den Laufwerken (nur ohne laufendes Spiel), damit sie ruhende Platten nicht ständig weckt. */
const INSTALLS_CACHE_MS = 600_000;

/** <Kanal>\Bin64\StarCitizen.exe -> <Kanal>; nur Ordner, die auch als Eingabe erlaubt wären. */
export function channelDir(exe: string | null): string | null {
  if (!exe) return null;
  const dir = dirname(dirname(exe));
  return isGameDir(dir) ? dir : null;
}

async function installDirs(drives: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const drive of drives) {
    for (const parent of INSTALL_PARENTS) {
      for (const channel of CHANNELS) {
        const dir = join(drive, ...parent, 'StarCitizen', channel);
        if (isGameDir(dir) && (await stat(dir).then((s) => s.isDirectory(), () => false))) out.push(dir);
      }
    }
  }
  return out;
}

/** So lange gelten gelesene Passphrasen, bevor Spielordner und attributes.xml erneut abgefragt werden. */
const PASSPHRASE_CACHE_MS = 5000;

/**
 * Getter für den gRPC-Client: alle Passphrasen, die in Frage kommen, die bevorzugte zuerst. Eigene Eingabe, dann (bei
 * passphraseAuto) das Profil im eingestellten Spielordner, dann das des laufenden Spiels. Läuft keins und ist noch kein
 * Profil gefunden, die Standardinstallationen. Kurz gemerkt, damit nicht jeder Aufruf die Platte liest; ein Spielstart,
 * ein anderer Kanal oder eine neue Passphrase gilt so nach wenigen Sekunden. fresh: sofort neu lesen. Wirft nie.
 */
export function createPassphraseSource(
  opts: { passphrase?: string; passphraseAuto: boolean; gameDir?: string },
  locator: GameLocator,
  log: Logger,
): (fresh?: boolean) => Promise<string[]> {
  let value: string[] = [];
  let readAt = -Infinity;
  let inflight: Promise<string[]> | null = null;
  let installs: { at: number; dirs: string[] } | null = null;
  let logged = '';

  async function knownInstalls(): Promise<string[]> {
    if (!installs || Date.now() - installs.at >= INSTALLS_CACHE_MS) {
      installs = { at: Date.now(), dirs: await installDirs(await locator.fixedDrives().catch(() => [])) };
    }
    return installs.dirs;
  }

  async function read(): Promise<string[]> {
    const found = new Set<string>();
    if (opts.passphrase !== undefined && isValidPassphrase(opts.passphrase)) found.add(opts.passphrase);
    if (!opts.passphraseAuto) return [...found];
    const used = new Set<string>();
    const tryDir = async (dir: string): Promise<boolean> => {
      const p = await readProfilePassphrase(dir);
      if (p === undefined) return false;
      found.add(p);
      used.add(dir);
      return true;
    };
    if (opts.gameDir) await tryDir(opts.gameDir);
    const running = channelDir(await locator.runningExe().catch(() => null));
    if (running) await tryDir(running);
    else if (used.size === 0) {
      for (const dir of await knownInstalls()) if (await tryDir(dir)) break;
    }
    const line = used.size > 0
      ? `Spielprofil mit Passphrase gefunden: ${[...used].join(', ')}`
      : `Kein Spielprofil mit Passphrase gefunden${running ? ` (Spiel läuft aus ${running})` : ''}`;
    if (line !== logged) log.info(line);
    logged = line;
    return [...found];
  }

  return (fresh = false) => {
    if (inflight) return inflight;
    if (!fresh && Date.now() - readAt < PASSPHRASE_CACHE_MS) return Promise.resolve(value);
    inflight = read()
      .then((list) => {
        value = list;
        readAt = Date.now();
        return list;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}
