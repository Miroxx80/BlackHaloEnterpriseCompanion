// Takt des Live-Lesens der Radar-Signaturen (rein rechnerisch, testbar).
//
// Früher kostete die Aufnahme allein ~0,7 s (ganzer Screenshot), deshalb lief das Lesen etwa einmal pro Sekunde
// (Intervall 800 ms, danach mindestens 600 ms Pause). Mit der schnellen Bereichsaufnahme (wenige ms) bestimmt fast nur
// noch die Erkennung (~80–100 ms) die Kosten. Ziel: etwa 4 Bilder pro Sekunde, aber nie mehr als ein Viertel eines
// CPU-Kerns im Mittel, damit das Spiel nichts merkt.
//
// Regel nach jedem Bild (wall = Dauer des Bilds, cpu = CPU-Zeit des Server-Prozesses in dieser Zeit):
//   Pause = max(minPause, interval - wall, cpu / cpuShare - wall)
// Der dritte Teil heißt: Ein Bild, das c ms CPU gekostet hat, gibt erst nach c / cpuShare ms (gerechnet ab seinem
// Beginn) das nächste frei. So bleibt der Anteil jedes einzelnen Takts (und damit auch der Mittelwert) bei höchstens
// cpuShare, egal ob ein Bild teuer war (viele Kästen, langsamer PC) oder nicht. CPU-Zeit statt Laufzeit, weil
// Warten auf die Aufnahme nichts kostet und mehrere Threads (Bildverarbeitung) mehr als ihre Laufzeit kosten können.
// minPause sorgt dafür, dass der Server zwischen zwei Bildern immer Luft für Anfragen der Geräte hat.

interface LivePacingOptions {
  /** Angestrebter Abstand zweier Bilder (Beginn zu Beginn), ms. Config modules.mining.signatureIntervalMs. */
  intervalMs: number;
  /** Mindestpause zwischen Ende eines Bilds und Beginn des nächsten, ms. */
  minPauseMs: number;
  /** Höchstens dieser Anteil eines CPU-Kerns im Mittel (0..1). */
  cpuShare: number;
}

export const DEFAULT_LIVE_PACING: LivePacingOptions = { intervalMs: 250, minPauseMs: 120, cpuShare: 0.25 };
/** Kürzestes erlaubtes Intervall aus der Config (darunter bringt es nichts, die CPU-Grenze bremst ohnehin). */
export const MIN_INTERVAL_MS = 100;

/** Intervall aus der Config (signatureIntervalMs); fehlt oder ungültig: Standard. */
export function liveInterval(configured: unknown): number {
  const n = Number(configured);
  return Number.isFinite(n) && n > 0 ? Math.max(MIN_INTERVAL_MS, Math.round(n)) : DEFAULT_LIVE_PACING.intervalMs;
}

/**
 * Mindestpause, wenn das Bild über den alten Screenshot kam (schnelle Aufnahme nicht verfügbar): wie vor der schnellen
 * Aufnahme. Dessen Kosten fallen im Electron-Hauptprozess an und stecken nicht in der CPU-Zeit des Servers.
 */
export const SCREENSHOT_MIN_PAUSE_MS = 600;

/** Längste Pause nach wiederholten Fehlern. */
export const ERROR_MAX_PAUSE_MS = 5_000;

/** Mindestpause nach errors Fehlern hintereinander: SCREENSHOT_MIN_PAUSE_MS, je weiterem Fehler doppelt (höchstens ERROR_MAX_PAUSE_MS). */
const errorPause = (errors: number) => Math.min(ERROR_MAX_PAUSE_MS, SCREENSHOT_MIN_PAUSE_MS * 2 ** Math.min(errors - 1, 10));

/**
 * Pause bis zum nächsten Bild (ms) nach einem Bild mit wallMs Laufzeit und cpuMs CPU-Zeit (Server-Prozess).
 * screenshot: Bild kam über den alten, langsamen Weg. errors: so viele Bilder hintereinander fehlgeschlagen (Aufnahme
 * oder Erkennung). Dann mindestens SCREENSHOT_MIN_PAUSE_MS, bei jedem weiteren Fehler doppelt so lang (höchstens
 * ERROR_MAX_PAUSE_MS): Ein Fehler kommt meist vom Screenshot-Rückfall, dessen Kosten im Hauptprozess die CPU-Grenze
 * nicht sieht; ohne diese Bremse käme alle 120 ms ein neuer ganzer Screenshot.
 */
export function livePause(wallMs: number, cpuMs: number, opts: LivePacingOptions = DEFAULT_LIVE_PACING, screenshot = false, errors = 0): number {
  const wall = Math.max(0, wallMs);
  const cpu = Math.max(0, cpuMs);
  let minPause = screenshot ? Math.max(opts.minPauseMs, SCREENSHOT_MIN_PAUSE_MS) : opts.minPauseMs;
  if (errors > 0) minPause = Math.max(minPause, errorPause(errors));
  return Math.round(Math.max(minPause, opts.intervalMs - wall, cpu / opts.cpuShare - wall));
}

/** Bilder pro Sekunde über die letzten Bilder (gleitend), für die Anzeige. */
export class FrameRate {
  private times: number[] = [];
  constructor(private readonly windowMs = 5000) {}

  add(t: number) {
    this.times.push(t);
    while (this.times.length > 2 && t - this.times[0] > this.windowMs) this.times.shift();
  }

  /** Bilder pro Sekunde (0, solange es weniger als zwei Bilder gibt oder das letzte zu lange her ist). */
  fps(now: number): number {
    const n = this.times.length;
    if (n < 2 || now - this.times[n - 1] > this.windowMs) return 0;
    return (n - 1) / ((this.times[n - 1] - this.times[0]) / 1000);
  }

  clear() {
    this.times = [];
  }
}

// ---------- Takt von "Live lesen" des Scan-Panels ----------
// Eine Lesung des Scan-Panels kostet viel mehr als ein Radar-Bild: gemessen 0,75–1,0 s CPU mit Panel (Detektion im
// Suchbereich, jede Zeile lesen, Gegenlesungen), ~0,3 s ohne Panel (zwei Detektionen ohne Treffer). Deshalb kein
// fester Takt von 1–2 Lesungen/s (das wäre fast ein ganzer CPU-Kern), sondern:
//   Pause = max(minPause, Ziel - wall, cpu / cpuShare - wall)
// wie beim Radar, mit eigenem Ziel je Lage: Panel da, Werte noch nicht stabil ("liest"): so schnell es die CPU-Grenze
// erlaubt (zweite gleiche Lesung kommt dann rasch); Werte übernommen: alle 2 s (Steinwechsel erkennen); kein Panel:
// alle 2,5 s; pausiert (Spiel nicht vorne, keine Mining-Seite offen): nur nachsehen, nichts lesen.

/** Lage des Live-Lesens für den Takt. */
export type ScanPhase = 'liest' | 'übernommen' | 'kein Panel' | 'pausiert';

interface ScanPacingOptions {
  /** Ziel-Abstand zweier Lesungen je Lage (Beginn zu Beginn), ms. */
  readingMs: number;
  stableMs: number;
  idleMs: number;
  /** Mindestpause nach einer Lesung, ms (Luft für Radar und Anfragen der Geräte). */
  minPauseMs: number;
  /** Höchstens dieser Anteil eines CPU-Kerns im Mittel (0..1), zusätzlich zum Radar. */
  cpuShare: number;
}

export const DEFAULT_SCAN_PACING: ScanPacingOptions = { readingMs: 1000, stableMs: 2000, idleMs: 2500, minPauseMs: 300, cpuShare: 0.3 };

/**
 * Pause bis zur nächsten Lesung (ms). screenshot: Bild kam über den alten Screenshot (dessen Kosten im
 * Electron-Hauptprozess stecken nicht in cpuMs): mindestens 1,5 s. errors: Fehler hintereinander (wie livePause).
 */
export function scanPause(phase: ScanPhase, wallMs: number, cpuMs: number, opts: ScanPacingOptions = DEFAULT_SCAN_PACING, screenshot = false, errors = 0): number {
  const target = phase === 'liest' ? opts.readingMs : phase === 'übernommen' ? opts.stableMs : opts.idleMs;
  const wall = Math.max(0, wallMs);
  let minPause = screenshot ? Math.max(opts.minPauseMs, 1500) : opts.minPauseMs;
  if (errors > 0) minPause = Math.max(minPause, errorPause(errors));
  return Math.round(Math.max(minPause, target - wall, Math.max(0, cpuMs) / opts.cpuShare - wall));
}
