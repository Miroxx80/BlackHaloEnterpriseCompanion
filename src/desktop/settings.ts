import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

/** Einstellungen der Desktop-App selbst (nicht des Servers). Liegt in desktop.json im Nutzerordner. */
interface DesktopSettings {
  window?: WindowBounds;
  alwaysOnTop: boolean;
  /** Tastenkürzel für "Scan einlesen" (Electron-Schreibweise, z. B. "Alt+Shift+S"); leer = aus. */
  ocrHotkey: string;
  /** Overlay-Fenster über dem Spiel (Deutung der Radar-Signaturen). Ein/aus auch vom Handy aus. */
  overlay: boolean;
  /**
   * Feste Geräte-Kennung des Desktop-Fensters für die Controls-Anordnung. Einmal erzeugt und hier behalten:
   * Der Browser-Speicher des Fensters hängt am Server-Port und wäre nach einem Portwechsel leer.
   */
  deviceId: string;
}

const DEFAULTS: Omit<DesktopSettings, 'deviceId'> = { alwaysOnTop: false, ocrHotkey: 'Alt+Shift+S', overlay: false };

/** UUID wie crypto.randomUUID(), kleingeschrieben (wie isDeviceId in src/modules/controls/canvas.ts). */
const DEVICE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Adresse der Oberfläche im Desktop-Fenster: Zugangsschlüssel und feste Geräte-Kennung als Parameter. Die Shell
 * übernimmt beide in den Browser-Speicher und entfernt sie aus der Adresszeile (web/shell.js).
 */
export function shellUrl(port: number, token: string, deviceId: string): string {
  const q = new URLSearchParams();
  if (token) q.set('token', token);
  if (DEVICE_RE.test(deviceId)) q.set('device', deviceId);
  const s = q.toString();
  return `http://127.0.0.1:${port}/${s ? `?${s}` : ''}`;
}

function isBounds(v: unknown): v is WindowBounds {
  const b = v as WindowBounds;
  return (
    !!b &&
    [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    typeof b.maximized === 'boolean'
  );
}

export function createSettingsStore(file: string) {
  let data: DesktopSettings = { ...DEFAULTS, deviceId: '' };
  if (existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      data = {
        alwaysOnTop: raw.alwaysOnTop === true,
        ocrHotkey: typeof raw.ocrHotkey === 'string' ? raw.ocrHotkey : DEFAULTS.ocrHotkey,
        overlay: raw.overlay === true,
        window: isBounds(raw.window) ? raw.window : undefined,
        deviceId: typeof raw.deviceId === 'string' && DEVICE_RE.test(raw.deviceId) ? raw.deviceId : '',
      };
    } catch {
      // Kaputte Datei: mit Standardwerten weitermachen, sie wird beim nächsten Speichern ersetzt
    }
  }

  function save() {
    try {
      mkdirSync(dirname(file), { recursive: true });
      // Erst in eine Temp-Datei schreiben, dann umbenennen: kein halb geschriebenes JSON bei Absturz
      writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
      renameSync(file + '.tmp', file);
    } catch {
      // Einstellungen sind Komfort; Fehler beim Speichern dürfen nichts stoppen
    }
  }
  // Fehlt die Kennung (erster Start, alte oder kaputte Datei): einmal erzeugen und gleich speichern
  if (!data.deviceId) {
    data.deviceId = randomUUID();
    save();
  }

  return {
    get: () => data,
    update(patch: Partial<Omit<DesktopSettings, 'deviceId'>>) {
      data = { ...data, ...patch };
      save();
    },
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;
