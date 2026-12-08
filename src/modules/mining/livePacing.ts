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
// Eine Lesung des Scan-Panels kostet viel mehr als ein Radar-Bild: gemessen (Mining 0.3.1, Xeon 2,3 GHz) ~0,65 s CPU
// mit Panel (Detektion im Suchbereich, jede Zeile lesen, Gegenlesungen; bis 0.3.0 ~1,0 s), ~0,3 s ohne Panel.
// Übernommen wird erst ein stabiles Paar (zwei Lesungen hintereinander, liveScan.ts), bei unklarem Stein erst nach drei.
//
// Bis Mining 0.3.0 kam nach jeder Lesung eine feste Pause (scanPause unten): max(minPause, Ziel - wall, cpu / 0,3 -
// wall). Mit ~1 s CPU war das eine Lesung alle ~3,3 s in jeder Lage, also 4–10 s (selten mehr) vom Erscheinen der Werte
// bis zur Übernahme. Seit 0.3.1 (ScanScheduler):
// - Alle tickMs eine Prüfung (Bereichsaufnahme + Änderungsdetektor, panelChange.ts, wenige ms). Sieht der Panel-Bereich
//   anders aus als bei der letzten Lesung, wird gelesen, sobald das Bild eine Prüfung lang stillsteht ("Änderung").
// - Ist die Abstimmung offen (noch kein stabiles Paar oder Stein unklar), kommt die nächste Lesung gleich
//   ("entscheiden"), nicht erst nach ~3 s. Die Bilder eines Paars liegen trotzdem mindestens eine Lesung plus
//   minPauseMs auseinander (~0,8 s; Ziel des alten Takts war 1 s, erreicht wurden ~3,3 s) und sind nie bitgleich.
// - Statt einer Pause nach jeder Lesung ein CPU-Konto (CpuWindow): In jedem Zeitfenster von windowMs (10 s) höchstens
//   cpuShare (wie bisher 0,3 Kern) für Lesungen und Prüfungen zusammen. Ein Burst von 3–4 Lesungen geht also, solange
//   vorher wenig gelesen wurde; der Mittelwert hält die Grenze in jedem 10-s-Fenster (bisher lag das höchste
//   10-s-Fenster bei ~0,39, weil die Grenze nur je Lesung galt).
// - Ohne Anlass wird selten gelesen ("verbessern": gelbe Felder nochmal lesen; "nachsehen": falls der Detektor etwas
//   übersieht), und nur so, dass im Konto danach Platz für drei Lesungen bleibt (improveReserve, blindReserve): Ein
//   Wechsel direkt danach, auch zu einem unklaren Stein, muss nicht auf das Konto warten. Kostet eine Lesung so viel,
//   dass das nie passt (auf dem Testrechner ~0,7–0,95 s), wird ohne Anlass nur nach blindMaxMs (30 s) nachgesehen;
//   auf schnelleren Rechnern öfter. Gemessen (Simulator, 10 Steine): ohne Lesungen ohne Anlass sinkt der Median beim
//   Steinwechsel von ~6 auf ~2,5 s, weil sonst die dritte Lesung oft ~10 s auf das Konto wartet.
// - Nach einer Änderung kommen bis zu changeReads Lesungen hintereinander, auch wenn die Abstimmung schon "gleicher
//   Stein" sagt (ein fast gleicher Stein braucht wiederholte Paare), außer der Detektor gibt dauernd Fehlalarm.
// - Fehlalarme des Detektors (Lesung ohne Neues) kosten Lesungen; nach falseAlarms davon hintereinander lässt auch
//   "Änderung" diesen Platz frei, bis wieder eine Lesung etwas Neues bringt.
// Die Abstimmung (was in die Felder kommt) ist davon unberührt: schneller wird es nur durch mehr und billigere Lesungen.
//
// Ohne schnelle Bereichsaufnahme (Screenshot über die Desktop-App, Kosten im Hauptprozess, für die CPU-Messung hier
// unsichtbar) gibt es keine Prüfungen: Dann wie bisher nach jeder Lesung scanPause. Ebenso nach Fehlern.

/** Lage des Live-Lesens (Anzeige und Takt ohne Detektor). */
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
 * Pause bis zur nächsten Lesung (ms) ohne Änderungsdetektor (alter Takt, siehe oben). screenshot: Bild kam über den
 * alten Screenshot (dessen Kosten im Electron-Hauptprozess stecken nicht in cpuMs): mindestens 1,5 s. errors: Fehler
 * hintereinander (wie livePause).
 */
export function scanPause(phase: ScanPhase, wallMs: number, cpuMs: number, opts: ScanPacingOptions = DEFAULT_SCAN_PACING, screenshot = false, errors = 0): number {
  const target = phase === 'liest' ? opts.readingMs : phase === 'übernommen' ? opts.stableMs : opts.idleMs;
  const wall = Math.max(0, wallMs);
  let minPause = screenshot ? Math.max(opts.minPauseMs, 1500) : opts.minPauseMs;
  if (errors > 0) minPause = Math.max(minPause, errorPause(errors));
  return Math.round(Math.max(minPause, target - wall, Math.max(0, cpuMs) / opts.cpuShare - wall));
}

/**
 * CPU-Konto über ein gleitendes Zeitfenster: Arbeit (Lesung, Prüfung) wird mit ihrem Ende und ihrer CPU-Zeit verbucht.
 * Neue Arbeit, die zur Zeit t beginnt, passt, wenn die CPU aller Arbeit, die nach t - windowMs endete, plus ihre
 * geschätzten Kosten höchstens cap = windowMs x share ist.
 * Warum das jedes Fenster begrenzt: Ein Fenster [e - windowMs, e] enthält nur Arbeit, die nach e - windowMs endete. Die
 * letzte darin begonnene Arbeit (Beginn t <= e) wurde zugelassen, als all diese Arbeit (Ende > t - windowMs) schon
 * zählte. Also höchstens cap (bis auf den Fehler der Schätzung ihrer Kosten). Arbeit läuft hier nie gleichzeitig.
 */
export class CpuWindow {
  private items: { end: number; cpu: number }[] = [];
  constructor(
    readonly windowMs: number,
    readonly share: number,
  ) {}

  /** Höchstens so viel CPU (ms) je Fenster. */
  get cap(): number {
    return this.windowMs * this.share;
  }

  add(end: number, cpu: number) {
    this.items.push({ end, cpu: Math.max(0, cpu) });
  }

  /** CPU (ms) der Arbeit, die nach now - windowMs endete. */
  used(now: number): number {
    const from = now - this.windowMs;
    // Die Uhr läuft nur vorwärts: Was jetzt nicht mehr zählt, zählt nie wieder
    if (this.items.some((it) => it.end <= from)) this.items = this.items.filter((it) => it.end > from);
    let sum = 0;
    for (const it of this.items) sum += it.cpu;
    return sum;
  }

  /** Passt Arbeit mit cost ms CPU, die jetzt beginnt, wenn danach noch reserve ms frei bleiben sollen? */
  fits(now: number, cost: number, reserve = 0): boolean {
    return this.used(now) + cost + reserve <= this.cap;
  }

  clear() {
    this.items = [];
  }
}

/** Warum gelesen wird (siehe oben). */
export type ScanWhy = 'entscheiden' | 'Änderung' | 'verbessern' | 'nachsehen';
/**
 * Lage nach einer Lesung: offen = Abstimmung wartet auf die nächste Lesung (kein stabiles Paar, Stein unklar);
 * verbessern = Panel da, Felder haben noch gelbe Werte; ruhig = sonst (alles grün, gleich, kein Panel).
 */
export type ScanOutcome = 'offen' | 'verbessern' | 'ruhig';

/** Ergebnis des Änderungsdetektors (panelChange.ts); null: nicht vergleichbar. */
export interface ScanCheck {
  changed: boolean | null;
  steady: boolean | null;
}

interface ScanScheduleOptions {
  /** Länge des CPU-Fensters, ms. */
  windowMs: number;
  /** Höchstens dieser Anteil eines CPU-Kerns in jedem Fenster (0..1), zusätzlich zum Radar. */
  cpuShare: number;
  /** Abstand der Prüfungen (Änderungsdetektor), ms. */
  tickMs: number;
  /** Mindestpause zwischen Ende einer Lesung und der nächsten Prüfung/Lesung, ms (Luft für Radar und Geräte). */
  minPauseMs: number;
  /** Länger wartet eine Lesung nicht auf ein stillstehendes Bild (HUD wackelt dauernd), ms. */
  settleMaxMs: number;
  /** "verbessern" frühestens so lange nach der letzten Lesung, ms. */
  improveMs: number;
  /** "nachsehen" frühestens so lange nach der letzten Lesung, ms. */
  blindMs: number;
  /** Spätestens so lange nach der letzten Lesung "nachsehen", auch wenn danach kein Platz für die Reserve bleibt, ms. */
  blindMaxMs: number;
  /** So viele Lesungen bleiben im Konto frei bei "verbessern" (Platz für das Paar eines Wechsels). */
  improveReserve: number;
  /** ... bei "nachsehen". */
  blindReserve: number;
  /** Nach so vielen Lesungen hintereinander wegen "Änderung" ohne Neues gilt auch dort improveReserve. */
  falseAlarms: number;
  /** Nach so vielen Lesungen "verbessern" hintereinander ohne Neues: nicht mehr verbessern, nur noch nachsehen. */
  improveIdle: number;
  /** Nach einer Änderung so viele Lesungen hintereinander (ohne Übernahme), wie der unklar-Pfad braucht. */
  changeReads: number;
  /** Geschätzte Kosten einer Lesung mit Panel, bevor eine gemessen ist, ms CPU. */
  firstCostMs: number;
  /** Schätzung: die teuerste der letzten so vielen Lesungen mit Panel (lieber zu hoch: das Konto soll halten). */
  costMemory: number;
}

export const DEFAULT_SCAN_SCHEDULE: ScanScheduleOptions = {
  windowMs: 10_000,
  cpuShare: 0.3,
  tickMs: 250,
  minPauseMs: 150,
  settleMaxMs: 1000,
  improveMs: 2000,
  blindMs: 4000,
  blindMaxMs: 30_000,
  improveReserve: 3,
  blindReserve: 3,
  falseAlarms: 2,
  improveIdle: 2,
  changeReads: 3,
  firstCostMs: 1000,
  costMemory: 10,
};

/**
 * Entscheidet je Prüfung, ob jetzt gelesen wird (rein rechnerisch; Zeiten in ms, beliebige monotone Uhr). Ablauf beim
 * Aufrufer: Prüfung verbuchen (tick), decide fragen, bei einer Antwort lesen und die Lesung verbuchen (read), dann nach
 * nextDelay wieder prüfen.
 */
export class ScanScheduler {
  readonly window: CpuWindow;
  /** Nur die Prüfungen (Teil von window). */
  private readonly ticks: CpuWindow;
  private readonly o: ScanScheduleOptions;
  /** CPU der letzten costMemory Lesungen mit Panel (Schätzung: die teuerste davon). */
  private costs: number[] = [];
  /** Kosten einer Prüfung (gleitend gemittelt). */
  private tickCost = 0;
  private lastEnd = -Infinity;
  private outcome: ScanOutcome = 'ruhig';
  /** Noch keine Lesung seit Start oder reset: gleich lesen. */
  private fresh = true;
  /** Seit wann der Detektor eine Änderung meldet (null: keine). */
  private changedSince: number | null = null;
  /** Lesungen wegen "Änderung" ohne Neues hintereinander. */
  private alarms = 0;
  /** Lesungen "verbessern" ohne Neues hintereinander. */
  private idle = 0;
  /** So viele Lesungen nach einer Änderung kommen noch als "entscheiden" (changeReads). */
  private followUps = 0;

  constructor(opts: Partial<ScanScheduleOptions> = {}) {
    this.o = { ...DEFAULT_SCAN_SCHEDULE, ...opts };
    this.window = new CpuWindow(this.o.windowMs, this.o.cpuShare);
    this.ticks = new CpuWindow(this.o.windowMs, this.o.cpuShare);
  }

  /** Lage vergessen (Live aus/an, pausiert): Die nächste Prüfung liest gleich. Das Konto bleibt (CPU ist verbraucht). */
  reset() {
    this.fresh = true;
    this.outcome = 'ruhig';
    this.changedSince = null;
    this.alarms = 0;
    this.idle = 0;
    this.followUps = 0;
  }

  /** Geschätzte CPU einer Lesung: die teuerste der letzten costMemory mit Panel (vorher firstCostMs). */
  get cost(): number {
    return this.costs.length ? Math.max(...this.costs) : this.o.firstCostMs;
  }

  /** CPU der Prüfungen in einem ganzen Fenster (sie laufen auch, während auf Platz für eine Lesung gewartet wird). */
  private get tickShare(): number {
    return (this.tickCost * this.o.windowMs) / this.o.tickMs;
  }

  /** Prüfung verbuchen (Aufnahme + Detektor), endete bei end mit cpu ms CPU. */
  tick(end: number, cpu: number) {
    this.window.add(end, cpu);
    this.ticks.add(end, cpu);
    this.tickCost = this.tickCost ? 0.8 * this.tickCost + 0.2 * Math.max(0, cpu) : Math.max(0, cpu);
  }

  /** Soll jetzt (Zeit now, Ergebnis der Prüfung check) gelesen werden? Warum, sonst null. */
  decide(now: number, check: ScanCheck): ScanWhy | null {
    const o = this.o;
    if (check.changed) this.changedSince ??= now;
    else if (check.changed === false) this.changedSince = null;
    if (now < this.lastEnd + o.minPauseMs) return null;
    // Platz im Konto (Beweis bei CpuWindow): Prüfungen bekommen ihren Teil eines ganzen Fensters (was davon schon im
    // Fenster liegt, zählt dort). Reserve: so viele weitere Lesungen sollen danach noch passen. upTo: höchstens so
    // viele, wie in ein leeres Fenster passen (sonst würde dort nie gelesen). Kostet eine Lesung mehr als ein ganzes
    // Fenster (sehr langsamer Rechner), wird gelesen, sobald keine Lesung mehr im Fenster liegt.
    const ticks = this.tickShare;
    const c = Math.min(this.cost, Math.max(0, this.window.cap - ticks));
    const most = c > 0 ? Math.floor((this.window.cap - ticks) / c) : 1;
    const fits = (reserveReads: number, upTo = false) =>
      this.window.fits(now, c, Math.max(0, ticks - this.ticks.used(now)) + Math.max(0, upTo ? Math.min(reserveReads, most - 1) : reserveReads) * c);
    const settled = (since: number) => check.steady !== false || now - since >= o.settleMaxMs;
    if (this.fresh) return fits(0) ? 'nachsehen' : null;
    if (this.outcome === 'offen') return settled(this.lastEnd) && fits(0) ? 'entscheiden' : null;
    if (this.changedSince !== null) {
      if (!settled(this.changedSince)) return null;
      return fits(this.alarms >= o.falseAlarms ? o.improveReserve : 0, true) ? 'Änderung' : null;
    }
    if (this.outcome === 'verbessern' && now >= this.lastEnd + o.improveMs && fits(o.improveReserve)) return 'verbessern';
    if (now >= this.lastEnd + o.blindMs && fits(o.blindReserve)) return 'nachsehen';
    // Passt die Reserve nie (teure Lesungen), trotzdem ab und zu nachsehen: falls der Detektor einen Wechsel übersieht
    if (now >= this.lastEnd + o.blindMaxMs && fits(o.blindReserve, true)) return 'nachsehen';
    return null;
  }

  /**
   * Lesung verbuchen: begann wegen why, endete bei end mit cpu ms CPU. panel: Panel gefunden (Kosten zählen für die
   * Schätzung). news: Die Lesung brachte etwas (neuer Stein, Felder verbessert, Abstimmung offen). adopted: neuer
   * Stein übernommen.
   */
  read(end: number, cpu: number, why: ScanWhy, outcome: ScanOutcome, panel: boolean, news: boolean, adopted = false) {
    this.window.add(end, cpu);
    if (panel) {
      this.costs.push(Math.max(0, cpu));
      if (this.costs.length > this.o.costMemory) this.costs.shift();
    }
    this.lastEnd = end;
    this.fresh = false;
    this.changedSince = null;
    if (news) this.alarms = 0;
    else if (why === 'Änderung') this.alarms++;
    if (news) this.idle = 0;
    else if (why === 'verbessern') this.idle++;
    // Nach einer Änderung weiterlesen, auch wenn die Abstimmung "gleicher Stein" sagt: Ein fast gleicher Stein braucht
    // wiederholte Paare (unklar-Pfad in liveScan.ts), die der alte Takt mit der Zeit von selbst lieferte. Nicht, solange
    // der Detektor dauernd Fehlalarm gibt (sonst ginge das Konto dafür drauf).
    if (why === 'Änderung') this.followUps = this.alarms < this.o.falseAlarms ? this.o.changeReads - 1 : 0;
    else if (this.followUps > 0) this.followUps--;
    if (adopted || !panel) this.followUps = 0;
    // Gelbe Felder, die mehrmals hintereinander nichts Neues brachten: Das Bild liest sie immer gleich (unsicher)
    this.outcome = this.followUps > 0 ? 'offen' : outcome === 'verbessern' && this.idle >= this.o.improveIdle ? 'ruhig' : outcome;
  }

  /** Braucht die nächste Prüfung den Vergleich mit der vorigen (Bild steht still?), auch ohne Änderung? */
  get wantsSteady(): boolean {
    return this.outcome === 'offen';
  }

  /** Wann (ms ab now) wieder prüfen: kurz nach einer Lesung minPauseMs, sonst tickMs. */
  nextDelay(now: number): number {
    const wait = this.lastEnd + this.o.minPauseMs - now;
    return wait > 0 ? Math.min(this.o.tickMs, wait) : this.o.tickMs;
  }
}
