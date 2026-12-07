// Schnelle Bereichsaufnahme fürs Live-Lesen mit Rückfall auf den alten Screenshot. Nur Ablauf und Regeln; die
// eigentliche Aufnahme (GDI/X11) steckt in nativeCapture.ts, die Rechnungen in regionMath.ts. Ohne Electron, testbar.
//
// Regeln:
// - Erst beim ersten Bild öffnen (lazy), nach idleMs ohne Anfrage wieder schließen: Läuft das Live-Lesen nicht, hält
//   die App keine Systemobjekte und tut nichts.
// - Geht etwas schief (keine Aufnahme möglich, Fehler, mehrmals schwarzes Bild), nimmt genau diese Anfrage den alten
//   Weg (Screenshot über die Desktop-App). Der schnelle Weg wird dann retryMs lang ausgesetzt und danach neu geöffnet
//   (z. B. nach Auflösungswechsel, Grafiktreiber-Reset). Jede Meldung steht nur einmal im Log.
// - Größe des Bildschirms wird bei jeder Aufnahme neu gefragt: Auflösungswechsel brauchen keinen Neustart.
// - Eingefrorene Bilder: Liefert die schnelle Aufnahme staleMs lang bitgleiche Bilder, wird einmal per Screenshot
//   verglichen. Sieht der Screenshot anders aus, steht die schnelle Aufnahme (z. B. GDI zeigt bei manchem Vollbild-Modus
//   das letzte Desktop-Bild statt des Spiels): aussetzen wie bei einem Fehler. Sieht er gleich aus, steht wirklich das
//   Bild still (Spiel pausiert, Menü): weiter schnell, nächster Vergleich erst nach doppelter Zeit (höchstens
//   STALE_MAX_MS), damit ein stilles Bild nicht dauernd teure Screenshots auslöst.
// - Mehrere Ausschnitte (Radar-Band und Scan-Panel bei "Live lesen") teilen sich die Aufnahme; der Vergleich auf
//   eingefrorene Bilder läuft je Ausschnitt (sonst wäre bei abwechselnden Ausschnitten nie ein Bild "gleich").
import { frameHash } from '../core/frameHash.js';
import { isBlack, mapRegion, meanDiff, toRgb, validRegion, type Region } from './regionMath.js';
import type { NativeScreen } from './nativeCapture.js';

interface RgbImage {
  width: number;
  height: number;
  channels: 3;
  data: Buffer;
}

interface RegionResult extends RgbImage {
  /** Womit aufgenommen: Name der schnellen Aufnahme ("GDI", "X11") oder "Screenshot" (alter Weg). */
  method: string;
  /** Beim alten Weg: warum (z. B. Fehlermeldung der schnellen Aufnahme). */
  note?: string;
}

interface RegionCaptureOptions {
  /** Schnelle Aufnahme öffnen (wirft, wenn es sie nicht gibt). */
  open: () => Promise<NativeScreen>;
  /** Alter Weg für eine Anfrage (Screenshot über die Desktop-App), als RGB. */
  fallback: (region: Region) => Promise<RgbImage>;
  log: (level: 'INFO' | 'WARN', message: string) => void;
  now?: () => number;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
  /** So lange ohne Anfrage, dann schließen. */
  idleMs?: number;
  /** Nach einem Fehler so lange den alten Weg nehmen. */
  retryMs?: number;
  /** So viele schwarze Bilder hintereinander, dann aussetzen (einzelne schwarze Bilder: nur diese Anfrage alt). */
  blackLimit?: number;
  /** So lange bitgleiche Bilder, dann mit einem Screenshot vergleichen. */
  staleMs?: number;
}

const IDLE_MS = 30_000;
const RETRY_MS = 60_000;
const BLACK_LIMIT = 3;
const STALE_MS = 3_000;
export const STALE_MAX_MS = 60_000;
/**
 * Mittlerer Unterschied (je Kanalwert), ab dem der Screenshot "anders" ist als das stehende Bild. Beide Wege bilden
 * gleich ab: bei 1920x1080 0, bei anderen Auflösungen gemessen ~1–1,6 (anders gerundet gemittelt). Ein Spielbild, das
 * sich seit Sekunden bewegt hat, liegt weit darüber.
 */
const STALE_DIFF = 4;

export class RegionCapture {
  private screen: NativeScreen | null = null;
  private opening: Promise<NativeScreen> | null = null;
  private retryAt = 0;
  private blacks = 0;
  private idleTimer: unknown = null;
  /** Je Ausschnitt: Fingerabdruck des letzten schnellen Bilds, seit wann er gleich ist, wann wieder verglichen wird. */
  private stale = new Map<string, { hash: number; since: number; wait: number }>();
  private readonly logged = new Set<string>();
  private readonly now: () => number;
  private readonly timers: NonNullable<RegionCaptureOptions['timers']>;
  /** Warum gerade der alte Weg genommen wird ('' = schneller Weg läuft oder wurde noch nicht versucht). */
  note = '';

  constructor(private readonly opts: RegionCaptureOptions) {
    this.now = opts.now ?? Date.now;
    this.timers = opts.timers ?? {
      set: (fn, ms) => setTimeout(fn, ms).unref(),
      clear: (h) => clearTimeout(h as NodeJS.Timeout),
    };
  }

  /** Ist die schnelle Aufnahme gerade offen? */
  get open(): boolean {
    return this.screen !== null;
  }

  async capture(region: Region): Promise<RegionResult> {
    if (!validRegion(region)) throw new Error('Ungültiger Bildausschnitt');
    this.armIdle();
    const fast = await this.tryNative(region);
    if (fast) return this.checkStale(region, fast);
    return this.viaFallback(region);
  }

  private async viaFallback(region: Region): Promise<RegionResult> {
    const img = await this.opts.fallback(region);
    return { ...img, method: 'Screenshot', ...(this.note ? { note: this.note } : {}) };
  }

  /** Bitgleiche Bilder über staleMs: einmal mit dem Screenshot vergleichen (siehe Kopf der Datei). */
  private async checkStale(region: Region, fast: RegionResult): Promise<RegionResult> {
    const now = this.now();
    const h = frameHash(fast.data);
    const base = this.opts.staleMs ?? STALE_MS;
    const key = `${region.x},${region.y},${region.width},${region.height}`;
    const st = this.stale.get(key);
    if (!st || h !== st.hash) {
      // Höchstens eine Handvoll Ausschnitte (Radar, Scan-Panel); bei mehr den ältesten Eintrag vergessen
      if (!st && this.stale.size >= 8) this.stale.delete(this.stale.keys().next().value!);
      this.stale.set(key, { hash: h, since: now, wait: base });
      return fast;
    }
    if (now - st.since < st.wait) return fast;
    let shot: RgbImage;
    try {
      shot = await this.opts.fallback(region);
    } catch (err) {
      // Vergleich nicht möglich: schnelles Bild nehmen, später nochmal
      this.logOnce('WARN', `Schnelle Aufnahme: Vergleich mit Screenshot fehlgeschlagen (${(err as Error).message})`);
      st.since = now;
      return fast;
    }
    if (meanDiff(fast.data, shot.data) > STALE_DIFF) {
      this.pause('Bild eingefroren');
      return { ...shot, method: 'Screenshot', note: this.note };
    }
    // Bild steht wirklich still: weiter schnell, seltener vergleichen
    st.since = now;
    st.wait = Math.min(STALE_MAX_MS, st.wait * 2);
    return fast;
  }

  /** Schnelle Aufnahme schließen (Live-Lesen aus, App beendet). Die nächste Anfrage öffnet sie wieder. */
  close() {
    if (this.idleTimer) this.timers.clear(this.idleTimer);
    this.idleTimer = null;
    this.closeScreen();
  }

  private closeScreen() {
    const s = this.screen;
    this.screen = null;
    this.stale.clear();
    try {
      s?.close();
    } catch {
      // schon weg
    }
  }

  private armIdle() {
    if (this.idleTimer) this.timers.clear(this.idleTimer);
    this.idleTimer = this.timers.set(() => {
      this.idleTimer = null;
      this.closeScreen();
    }, this.opts.idleMs ?? IDLE_MS);
  }

  private logOnce(level: 'INFO' | 'WARN', message: string) {
    if (this.logged.has(message)) return;
    this.logged.add(message);
    this.opts.log(level, message);
  }

  private pause(reason: string) {
    this.closeScreen();
    const ms = this.opts.retryMs ?? RETRY_MS;
    this.retryAt = this.now() + ms;
    this.blacks = 0;
    this.note = reason;
    this.logOnce('WARN', `Schnelle Aufnahme ausgesetzt (${reason}), ${Math.round(ms / 1000)} s lang Screenshot`);
  }

  private async tryNative(region: Region): Promise<RegionResult | null> {
    if (this.now() < this.retryAt) return null;
    try {
      if (!this.screen) {
        this.opening ??= this.opts.open();
        try {
          this.screen = await this.opening;
        } finally {
          this.opening = null;
        }
        this.logOnce('INFO', `Schnelle Aufnahme aktiv (${this.screen.name})`);
      }
      const screen = this.screen;
      const { width, height } = screen.size();
      if (!(width > 0 && height > 0)) throw new Error('Bildschirmgröße unbekannt');
      const rect = mapRegion(region, width, height);
      if (!rect) {
        // Liegt bei diesem Seitenverhältnis außerhalb des Bilds: der alte Weg entscheidet (meist Fehler), nicht aussetzen
        this.note = 'Bereich außerhalb des Bildschirms';
        return null;
      }
      const { data, stride } = screen.grab(rect.grab.x, rect.grab.y, rect.grab.width, rect.grab.height);
      const rgb = toRgb({ data, stride, width: rect.grab.width, height: rect.grab.height }, rect, rect.outWidth, rect.outHeight);
      if (isBlack(rgb)) {
        if (++this.blacks >= (this.opts.blackLimit ?? BLACK_LIMIT)) this.pause('Bild mehrmals schwarz');
        else {
          this.note = 'Bild schwarz';
          this.logOnce('WARN', 'Schnelle Aufnahme: Bild schwarz, diesmal Screenshot');
        }
        return null;
      }
      this.blacks = 0;
      this.note = '';
      return { width: rect.outWidth, height: rect.outHeight, channels: 3, data: rgb, method: screen.name };
    } catch (err) {
      this.pause((err as Error).message);
      return null;
    }
  }
}
