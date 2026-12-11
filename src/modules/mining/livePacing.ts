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
// Eine Lesung des Scan-Panels kostet viel mehr als ein Radar-Bild: gemessen (Mining 0.3.1, Xeon 2,3 GHz) ~0,7 s CPU
// mit Panel (Detektion im Suchbereich, jede Zeile lesen, Gegenlesungen; bis 0.3.0 ~1,0 s), ~0,3 s ohne Panel.
// Übernommen wird erst ein stabiles Paar (zwei Lesungen hintereinander, liveScan.ts), bei unklarem Stein erst nach drei.
//
// Bis Mining 0.3.0 kam nach jeder Lesung eine feste Pause (scanPause unten): max(minPause, Ziel - wall, cpu / 0,3 -
// wall). Mit ~1 s CPU war das eine Lesung alle ~3,3 s in jeder Lage, also 4–10 s (selten mehr) vom Erscheinen der Werte
// bis zur Übernahme. Seit 0.3.1 (ScanScheduler):
// - Alle tickMs eine Prüfung (Bereichsaufnahme + Änderungsdetektor, panelChange.ts, wenige ms). Sieht der Panel-Bereich
//   anders aus als bei der letzten Lesung, wird gelesen, sobald das Bild eine Prüfung lang stillsteht ("Änderung").
// - Ist die Abstimmung offen (noch kein stabiles Paar oder Stein unklar), kommt die nächste Lesung, sobald ein Paar
//   zählen kann ("entscheiden"): Seit der Endprüfung von 0.3.9 (Regel 6 in liveScan.ts) zählt ein Paar erst, wenn die Werte seit
//   PAIR_HOLD_MS (3 s, von Lesebeginn zu Lesebeginn) gleich gelesen werden; die Abstimmung meldet den Zeitpunkt
//   (ScanReadResult.pairAt), vorher wird nicht gelesen. Früher nur, wenn das Bild seit der letzten Lesung anders ist und
//   wieder stillsteht (die Lesung beginnt die Kette neu). In der ersten Fassung von Mining 0.3.1 kam die zweite Lesung gleich (~1 s später): Ein
//   Zwischenstand, der beim Einblenden 1–3 s steht, wurde so grün.
// - CPU-Konto (CpuWindow) statt einer Pause nach jeder Lesung: In jedem Zeitfenster von windowMs (10 s) höchstens
//   cpuShare (wie bisher 0,3 Kern) für Lesungen und Prüfungen zusammen. Ein Burst von 3–4 Lesungen geht also, solange
//   vorher wenig gelesen wurde.
// - Passt ein Paar nicht bequem ins Konto (zwei typische warme Lesungen über 85 % des Platzes neben den Prüfungen:
//   langsamer PC mit Lesungen ab ~1,15 s im Mittel (typicalWarm), oder kleiner scanLiveCpuShare), kämen die beiden Lesungen eines
//   Paars oft ~10 s auseinander,
//   langsamer als beim alten Takt. Dann gilt der alte Takt (slowPc): Lesungen mit Anlass, sobald seit dem Ende der
//   letzten (cpu + zwei Prüfungen) / cpuShare - wall vergangen ist (wie scanPause; "entscheiden" wartet stattdessen auf
//   pairAt); dazwischen wird nicht geprüft. Seit der Endprüfung gilt dabei auch das Konto: Jedes 10-s-Fenster hält cap
//   (vorher nur im Mittel, über 10 s bis zu cap plus eine Lesung).
//   Seit 0.3.11 (Mining 0.4.0) entscheidet der Median der letzten warmen Lesungen (typicalWarm, Faktor slowPcRoom 0,85),
//   nicht mehr die teuerste mit 0,8: Gemessen (BlackHaloOCR warm Median 826 ms, p90 1073 ms, max 1299 ms) lag die
//   teuerste von 10 fast immer über der Schwelle (1120/1088/1061 ms bei Prüfungen à 5/7/8,7 ms), und normale Lesungen
//   liefen in 51–77 % der Zeit im alten Takt (echte App-Läufe: 16/32, 20/31, 17/27 Lesungen). Mit dem Median: 0/32,
//   0/31, 0/27; Schwelle 1190/1156/1127 ms. Langsamer PC (×1,46, Median 1206 ms) weiter 60–67 % alter Takt, ×2,5 immer.
//   Nach dem Bugtest 0.3.11 statt des Medians das Mittel (die teuerste durch die zweitteuerste ersetzt): Bei
//   zweigeteilten Kosten (60 % 0,8 s, 40 % 2,0 s) lag der Median unter der Schwelle (alter Takt nur 40 % der Zeit,
//   Übernahme im Mittel 15,5 statt 11,4 s); jetzt 82 %, 13,4 s. Die echte Folge des Testrechners bleibt bis × 1,2 ganz
//   im neuen Takt (Zahlen bei typicalWarm).
//   Die Kosten für das Konto (cost, warmCost) bleiben die teuerste Lesung: Das Konto hält weiter jedes Fenster.
// - Kosten einer Lesung: die teuerste der letzten costMemory Lesungen mit Panel, getrennt kalt (das Bild davor ohne
//   Panel) und warm, höchstens costTtlMs alt (die neueste zählt immer). Ohne warme Messung zählt eine warme Lesung
//   warmRatio der kalten (vorher so viel wie die kalte: Eine kalte Lesung von 1,1 s schaltete slowPc ein). Keine
//   Schätzung zählt mehr als der Platz neben den Prüfungen: Eine Lesung passt immer in ein leeres Konto (vorher las
//   nach einer kalten Lesung über cap, z. B. beim Laden der Erkennung, nichts mehr, bis Live lesen neu startete).
// - Steht das Bild nicht still (Werte zählen hoch, HUD wackelt), wartet eine Lesung höchstens settleMaxMs darauf; nach
//   einer Lesung in ein bewegtes Bild, die weder Neues noch dasselbe las (Werte zählen noch), doppelt so lange, damit
//   langes Hochzählen das Konto nicht leert. Wackelt nur das Bild, bleibt es bei settleMaxMs. (Länger als doppelt
//   kostet bei dauernd wackelndem Bild zu viel Zeit; gemessen reicht doppelt für 3–5 s Hochzählen.)
// - Ohne Anlass wird selten gelesen ("verbessern": gelbe Felder nochmal lesen; "nachsehen": falls der Detektor etwas
//   übersieht), und nur so, dass im Konto danach Platz für drei Lesungen bleibt (improveReserve, blindReserve): Ein
//   Wechsel direkt danach, auch zu einem unklaren Stein, muss nicht auf das Konto warten. Kostet eine Lesung so viel,
//   dass das nie passt (auf dem Testrechner ~0,7–0,95 s), wird ohne Anlass nach blindMaxMs (5 s) nachgesehen, wenn
//   danach noch Platz für blindMaxReserve Lesungen bleibt (die erste eines Wechsels; die zweite kommt ohnehin erst nach
//   PAIR_HOLD_MS). In der ersten Fassung von Mining 0.3.1 waren es 30 s: Ein Wechsel, den der Detektor übersah, stand so lange alt in den Feldern.
// - Nach einer Änderung kommen bis zu changeReads Lesungen hintereinander, auch wenn die Abstimmung schon "gleicher
//   Stein" sagt (ein fast gleicher Stein braucht wiederholte Paare).
// - Fehlalarm des Detektors: Eine Lesung wegen "Änderung", die dasselbe liest wie die Lesung davor (LiveScanVoter.
//   repeats), bringt keine Folge-Lesungen. Kam nach einer Änderung bis zur Entscheidung nichts in die Felder, zählt sie
//   als Fehlalarm. Nach falseAlarms davon hintereinander kommt "Änderung" nur noch, wenn danach alarmReserve Lesungen
//   ins Konto passen (das Paar eines echten Wechsels; langsamer PC: doppelte Pause), mit alarmReserve Folge-Lesungen,
//   bis wieder eine Lesung etwas Neues bringt. So liest ein Detektor, der dauernd anschlägt (Hintergrund hinter dem
//   Panel), nicht dauernd am Limit (Testrechner: ~0,19 statt ~0,27 Kern).
// Die Abstimmung (was in die Felder kommt) ist davon unberührt: schneller wird es nur durch mehr und billigere Lesungen.
// Strenger wird sie: Ein Paar über eine erkannte Änderung hinweg gibt es nicht, und eine Lesung in ein Bild, das sich
// seit der letzten Lesung geändert hat oder gerade bewegt, bildet nur ein Paar, wenn sie alle sicheren Werte genauso
// liest (index.ts scanRead, liveScan.ts).
//
// Leistung "Power" (seit 0.3.11, Mining 0.4.0; Standard "Sparsam" = alles oben unverändert): Nach einer erkannten
// Änderung wird sofort gelesen (ohne auf Stillstand zu warten), danach etwa jede Sekunde ("folgen", Abstand
// max(burstMinMs, burstWallFactor x letzte Lesedauer)), bis alles grün ist, das Panel weg ist, eine Lesung länger als
// burstSlowMs dauert oder die Grenze erreicht ist (burstReads Lesungen, oder burstIdle Lesungen ohne neues Grün, von denen
// gezählt werden, bei denen Grün überhaupt möglich war). Danach gelten wieder die Regeln oben. Ein Burst wird nie
// verlängert; ein neuer braucht eine neue Änderung, mindestens burstMinMs nach dem Ende des alten. Die Fehlalarm-Bremse
// gilt wie oben (ab falseAlarms Fehlalarmen kein Burst; liest die erste Lesung dasselbe wie die davor, endet er sofort).
// Zusätzlich (nach der Simulation mit verrauschten Lesungen): Zeigt die erste Lesung sicher denselben Stein (keine
// Vorschau neu, ScanReadResult.fresh false), endet der Burst ("gleicher Stein"); und nach falseAlarms Bursts ohne
// Übernahme eines Steins kommt kein Burst mehr bis zur nächsten Übernahme. Sonst lief jede Meldung ohne neuen Stein bis
// zur Grenze (P macht Felder gelb, die nächsten Lesungen wieder grün: "Neues", die Bremse griff nie): 5 % Fehlalarme an
// echten Steinen 0,32–0,37 Kern im Mittel, jetzt 0,23–0,28 (Sparsam 0,21–0,27).
// Zwei Konten: window (cpuShare, Prüfungen und sparsame Lesungen, wie bisher) und total (alles, Grenze
// min(1, powerShareFactor x cpuShare), Standard 0,6 Kern je 10 s). Burst-Lesungen zählen nur in total; sonst wäre das
// 0,3-Konto nach einem Burst ~10 s voll und das "entscheiden" beim Paar käme später als in Sparsam. Jede Lesung in Power
// muss in total passen. Langsamer PC (Median der letzten burstSlowReads Lesedauern über burstSlowMs): kein Burst.
// Ohne Prüfungen (Screenshot) gibt es keinen Burst.
//
// Ohne schnelle Bereichsaufnahme (Screenshot über die Desktop-App, Kosten im Hauptprozess, für die CPU-Messung hier
// unsichtbar) gibt es keine Prüfungen: Dann wie bisher nach jeder Lesung scanPause, gelesen wird aber nur, wenn das
// Konto es zulässt (decideSlow); aufgenommen wird erst dann (waitSlow, index.ts: vorher wurde aufgenommen und das
// Bild verworfen). Nach Fehlern gilt scanPause.

/** Lage des Live-Lesens (Anzeige und Takt ohne Detektor). */
export type ScanPhase = 'liest' | 'übernommen' | 'kein Panel' | 'pausiert';

/** Leistung für "Live lesen": sparsam (Standard, wie bis 0.3.10) oder power (Test, siehe oben). */
export type LiveMode = 'sparsam' | 'power';

/** Gültige Leistung? (alles andere gilt als sparsam) */
export const isLiveMode = (v: unknown): v is LiveMode => v === 'sparsam' || v === 'power';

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

/** So viele warme Messungen braucht die Schätzung warmCost, bevor sie unter die gemessene kalte Lesung gehen darf. */
const WARM_SURE = 3;

/** Rundung (ms): Summen gleitender Mittel landen sonst knapp über cap, und eine Lesung wartet ein ganzes Fenster. */
const CPU_EPS = 1e-6;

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
    // Hier auch aufräumen: Nicht jeder Takt fragt used() (alter Takt auf einem langsamen PC), die Liste soll trotzdem
    // nicht wachsen
    this.prune(end);
  }

  /** Arbeit vergessen, die vor now - windowMs endete. Die Uhr läuft nur vorwärts: Was jetzt nicht mehr zählt, zählt nie wieder. */
  private prune(now: number) {
    const from = now - this.windowMs;
    if (this.items.some((it) => it.end <= from)) this.items = this.items.filter((it) => it.end > from);
  }

  /** Einträge im Konto (für Tests: bleibt begrenzt). */
  get size(): number {
    return this.items.length;
  }

  /** Alle Einträge (Ende, CPU), älteste zuerst. */
  entries(): { end: number; cpu: number }[] {
    return this.items.map((it) => ({ ...it }));
  }

  clear() {
    this.items = [];
  }

  /** CPU (ms) der Arbeit, die nach now - windowMs endete. */
  used(now: number): number {
    this.prune(now);
    let sum = 0;
    for (const it of this.items) sum += it.cpu;
    return sum;
  }

  /** Passt Arbeit mit cost ms CPU, die jetzt beginnt, wenn danach noch reserve ms frei bleiben sollen? */
  fits(now: number, cost: number, reserve = 0): boolean {
    return this.used(now) + cost + reserve <= this.cap + CPU_EPS;
  }

  /** In wie vielen ms passt Arbeit mit cost (und reserve) frühestens (0: jetzt; Infinity: nie, teurer als das Konto)? */
  waitFor(now: number, cost: number, reserve = 0): number {
    let used = this.used(now);
    const need = this.cap + CPU_EPS - cost - reserve;
    if (need < 0) return Infinity;
    if (used <= need) return 0;
    for (const it of [...this.items].sort((a, b) => a.end - b.end)) {
      used -= it.cpu;
      if (used <= need) return Math.max(0, it.end + this.windowMs - now);
    }
    return 0;
  }
}

/** Warum gelesen wird (siehe oben; folgen: Folge-Lesung im Burst von Power). */
export type ScanWhy = 'entscheiden' | 'Änderung' | 'verbessern' | 'nachsehen' | 'folgen';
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

/** Was eine Lesung ergeben hat (für ScanScheduler.read). */
export interface ScanReadResult {
  outcome: ScanOutcome;
  /** Panel gefunden (nur dann zählen die Kosten für die Schätzung). */
  panel: boolean;
  /** Die Lesung brachte etwas in die Felder (neuer Stein oder Felder verbessert). */
  news: boolean;
  /** Neuer Stein übernommen. */
  adopted?: boolean;
  /**
   * Die Lesung las dasselbe wie die davor (LiveScanVoter.repeats): bei "Änderung" ein Fehlalarm; in ein Bild, das
   * nicht stillstand, nur Wackeln (kein Hochzählen, die Wartezeit auf Stillstand wächst nicht).
   */
  same?: boolean;
  /** Laufzeit der Lesung, ms (für den alten Takt; fehlt: 0, also eher später). */
  wall?: number;
  /**
   * Ein stabiles Paar kann erst mit einer Lesung entstehen, die ab dieser Zeit beginnt (LiveScanVoter.pairFrom: die
   * Werte müssen so lange gleich gelesen werden). Bis dahin kein "entscheiden" (die Lesung brächte nichts).
   */
  pairAt?: number;
  /** Power: Ergebnis war nur eine Vorschau (LiveScanVoter.power). Fehlt: wie bisher. */
  shown?: boolean;
  /** Power: Ein Feld ohne Eingabe ist noch gelb (fehlt: weiterlesen). */
  more?: boolean;
  /** Power: so viele Felder wurden grün. */
  greened?: number;
  /** Power: Grün war mit dieser Lesung möglich (Abstimmung kam bis zum Paar). */
  greenable?: boolean;
  /** Power: Die Lesung zeigte einen (vermutlich) neuen Stein (Vorschau neu); false: sicher derselbe Stein. */
  fresh?: boolean;
  /**
   * Power: Übernahme (adopted) nach Regel 2 oder als erster Stein; false: nach Regel 5 im unklar-Pfad einer Vorschau
   * (löst die Bremse burstMisses nicht). Fehlt: wie adopted.
   */
  newRock?: boolean;
  /** Power: Der Stein hat schon ein grünes Feld (fehlt: ja). Ohne Grün beendet ein Fehlalarm den Burst nicht. */
  anyGreen?: boolean;
}

/** Warum ein Burst (Power) endete (für das Zeitleisten-Log). */
export type BurstEnd = 'Grenze 5 Lesungen' | '2 ohne Grün' | 'alles grün' | 'gleicher Stein' | 'Panel weg' | 'kein Panel' | 'Lesung > 1,5 s' | 'Fehlalarm' | 'Konto';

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
  /**
   * Spätestens so lange nach der letzten Lesung "nachsehen", wenn danach noch Platz für blindMaxReserve Lesungen bleibt
   * (höchstens so viele, wie neben einer in ein leeres Konto passen), ms.
   */
  blindMaxMs: number;
  /** So viele Lesungen bleiben im Konto frei bei "verbessern" (Platz für das Paar eines Wechsels). */
  improveReserve: number;
  /** ... bei "nachsehen". */
  blindReserve: number;
  /** ... bei "nachsehen" nach blindMaxMs (die erste Lesung eines Wechsels; die zweite kommt erst nach PAIR_HOLD_MS). */
  blindMaxReserve: number;
  /** Nach so vielen Fehlalarmen hintereinander (Änderung, nach der nichts in die Felder kam) bremst "Änderung". */
  falseAlarms: number;
  /** Gebremst: "Änderung" nur, wenn danach noch so viele Lesungen passen, und nur so viele Folge-Lesungen. */
  alarmReserve: number;
  /** Nach so vielen Lesungen "verbessern" hintereinander ohne Neues: nicht mehr verbessern, nur noch nachsehen. */
  improveIdle: number;
  /** Nach einer Änderung so viele Lesungen hintereinander (ohne Übernahme), wie der unklar-Pfad braucht. */
  changeReads: number;
  /** Geschätzte Kosten einer Lesung mit Panel, bevor eine gemessen ist, ms CPU. */
  firstCostMs: number;
  /** Schätzung: die teuerste der letzten so vielen Lesungen mit Panel (lieber zu hoch: das Konto soll halten). */
  costMemory: number;
  /** ... aus höchstens so alten Lesungen (ms; die neueste zählt immer): Ein einzelner Ausreißer bremst nicht ewig. */
  costTtlMs: number;
  /** Warme Lesung, bevor eine gemessen ist: dieser Anteil der kalten (gemessen warm/kalt ~0,7). */
  warmRatio: number;
  /**
   * slowPc: alter Takt, wenn zwei typische warme Lesungen (typicalWarm) mehr als dieser Anteil des Platzes neben den
   * Prüfungen brauchen. 0,85 ist die höchste Schwelle, bei der eine Lesung von 1200 ms (Prüfung 7 ms) noch als langsam
   * gilt (0,9 ergäbe 1224 ms).
   */
  slowPcRoom: number;
  /** Leistung (Standard sparsam). */
  mode: LiveMode;
  /** Power: höchstens so viele Lesungen je Burst (mit der ersten). */
  burstReads: number;
  /** Power: Burst endet nach so vielen Lesungen ohne neues Grün (nur Lesungen, bei denen Grün möglich war). */
  burstIdle: number;
  /** Power: Abstand der Burst-Lesungen (Beginn zu Beginn) mindestens, ms; ebenso zwischen Ende eines Bursts und dem nächsten. */
  burstMinMs: number;
  /** Power: ... und mindestens so viel mal die letzte Lesedauer. */
  burstWallFactor: number;
  /** Power: Eine Lesung über so viele ms beendet den Burst; liegt der Median darüber, gibt es keinen (langsamer PC). */
  burstSlowMs: number;
  /** Power: Median über so viele Lesedauern mit Panel. */
  burstSlowReads: number;
  /** Power: Gesamtkonto total = min(1, powerShareFactor x cpuShare) Kern. */
  powerShareFactor: number;
}

export const DEFAULT_SCAN_SCHEDULE: ScanScheduleOptions = {
  windowMs: 10_000,
  cpuShare: 0.3,
  tickMs: 250,
  minPauseMs: 150,
  settleMaxMs: 1000,
  improveMs: 2000,
  blindMs: 4000,
  blindMaxMs: 5000,
  improveReserve: 3,
  blindReserve: 3,
  blindMaxReserve: 1,
  falseAlarms: 2,
  alarmReserve: 1,
  improveIdle: 2,
  changeReads: 3,
  firstCostMs: 1000,
  costMemory: 10,
  costTtlMs: 120_000,
  warmRatio: 0.7,
  slowPcRoom: 0.85,
  mode: 'sparsam',
  burstReads: 5,
  burstIdle: 2,
  burstMinMs: 1000,
  burstWallFactor: 1.5,
  burstSlowMs: 1500,
  burstSlowReads: 5,
  powerShareFactor: 2,
};

/**
 * Entscheidet je Prüfung, ob jetzt gelesen wird (rein rechnerisch; Zeiten in ms, beliebige monotone Uhr). Ablauf beim
 * Aufrufer: Prüfung verbuchen (tick), decide fragen, bei einer Antwort lesen und die Lesung verbuchen (read), dann nach
 * nextDelay wieder prüfen. Ohne Prüfungen (Screenshot): decideSlow.
 */
export class ScanScheduler {
  readonly window: CpuWindow;
  /** Power: Konto aller Arbeit (Prüfungen, sparsame und Burst-Lesungen); in Sparsam nur mitgeführt, nie gefragt. */
  readonly total: CpuWindow;
  /** Nur die Prüfungen (Teil von window). */
  private readonly ticks: CpuWindow;
  private readonly o: ScanScheduleOptions;
  /**
   * CPU der letzten costMemory Lesungen mit Panel, getrennt danach, ob die Lesung davor ein Panel fand (warm: index.ts
   * liest dann mit der gemerkten Panel-Lage, ~0,7 s) oder nicht (kalt: volle Suche, ~1,0 s). Schätzung: die teuerste.
   */
  private costs: { end: number; cpu: number }[] = [];
  private coldCosts: { end: number; cpu: number }[] = [];
  /** Die letzte Lesung fand ein Panel (die nächste ist warm). */
  private lastPanel = false;
  /** Kosten einer Prüfung (gleitend gemittelt). */
  private tickCost = 0;
  private lastEnd = -Infinity;
  /** Ab hier darf eine Lesung im alten Takt kommen (langsamer PC; Ende der letzten + Pause wie scanPause). */
  private pacedAt = -Infinity;
  /** Vor dieser Zeit kein "entscheiden" (ScanReadResult.pairAt). */
  private pairAt = -Infinity;
  private outcome: ScanOutcome = 'ruhig';
  /** Noch keine Lesung seit Start oder reset: gleich lesen. */
  private fresh = true;
  /** Seit wann der Detektor eine Änderung meldet (null: keine). */
  private changedSince: number | null = null;
  /** Fehlalarme hintereinander (Änderung, nach der nichts in die Felder kam). */
  private alarms = 0;
  /** Lesungen seit der letzten "Änderung", bis die Abstimmung entschieden ist: kam etwas in die Felder? null: keine. */
  private episode: boolean | null = null;
  /** Lesungen "verbessern" ohne Neues hintereinander. */
  private idle = 0;
  /** So viele Lesungen nach einer Änderung kommen noch als "entscheiden" (changeReads). */
  private followUps = 0;
  /** Die zuletzt erlaubte Lesung beginnt in ein Bild, das nicht stillsteht (decide). */
  private moving = false;
  /** Die letzte Lesung ging in ein bewegtes Bild und las weder Neues noch dasselbe (Werte zählen noch hoch). */
  private unsteady = false;
  private mode: LiveMode;
  /** Power: laufender Burst (null: keiner). */
  private burst: { reads: number; idle: number; lastStart: number; lastWall: number; panelSeen: boolean } | null = null;
  /** Power: decide hat eben einen Burst begonnen ("Änderung"); read legt ihn an. */
  private burstNext = false;
  /** Power: Ende des letzten Bursts. */
  private burstEnd = -Infinity;
  /** Power: Grund, warum der Burst mit der letzten Lesung endete (null: lief weiter oder keiner). */
  private ended: BurstEnd | null = null;
  /** Power: Laufzeiten der letzten Lesungen mit Panel (langsamer PC). */
  private walls: number[] = [];
  /** Erste Prüfung, die die Änderung der laufenden Episode sah (für das Zeitleisten-Log). */
  private changeAt: number | null = null;
  /**
   * Power: Bursts hintereinander, nach denen kein neuer Stein übernommen wurde (Kamera, Rauschen, derselbe Stein wieder
   * eingeblendet). Ab falseAlarms kein Burst mehr bis zur nächsten Übernahme (die Meldungen liest dann der Sparsam-Takt).
   */
  private burstMisses = 0;
  /** Power: Seit dem letzten Burst kam noch keine Übernahme. */
  private burstPending = false;
  /** Power: Burst-Lesungen (nur in total gebucht), damit sie beim Umschalten auf Sparsam ins Konto window kommen. */
  private readonly burstCpu: CpuWindow;

  constructor(opts: Partial<ScanScheduleOptions> = {}) {
    this.o = { ...DEFAULT_SCAN_SCHEDULE, ...opts };
    this.mode = isLiveMode(this.o.mode) ? this.o.mode : 'sparsam';
    this.window = new CpuWindow(this.o.windowMs, this.o.cpuShare);
    this.ticks = new CpuWindow(this.o.windowMs, this.o.cpuShare);
    this.total = new CpuWindow(this.o.windowMs, Math.min(1, this.o.powerShareFactor * this.o.cpuShare));
    this.burstCpu = new CpuWindow(this.o.windowMs, 1);
  }

  /**
   * Leistung umschalten (zur Laufzeit). Ein laufender Burst endet; die Konten bleiben (CPU ist verbraucht). Nach Sparsam
   * kommen die Burst-Lesungen der letzten windowMs ins Konto window (bis zum Bugtest 0.3.11 sah es sie nicht, und das
   * schlechteste 10-s-Fenster beim Umschalten mitten im Burst lag bei 0,74 Kern).
   */
  setMode(mode: LiveMode) {
    const next = isLiveMode(mode) ? mode : 'sparsam';
    if (next === 'sparsam' && this.mode === 'power') {
      for (const it of this.burstCpu.entries()) this.window.add(it.end, it.cpu);
      this.burstCpu.clear();
    }
    this.mode = next;
    this.burst = null;
    this.burstNext = false;
  }

  get liveMode(): LiveMode {
    return this.mode;
  }

  /** Power: langsamer PC (Median der letzten Lesedauern mit Panel über burstSlowMs): kein Burst. */
  private get powerSlow(): boolean {
    if (!this.walls.length) return false;
    const v = [...this.walls].sort((a, b) => a - b);
    const m = v.length >> 1;
    return (v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) > this.o.burstSlowMs;
  }

  /**
   * Power: Lesedauer für das Ende "Lesung > 1,5 s": Mittel (= Median) der letzten zwei Lesungen mit Panel. Eine einzelne
   * langsame Lesung (Ausreißer 1,2–1,5 s gemessen, einmal 1519 ms) beendete den Burst sonst (Bugtest 0.3.11).
   */
  private get recentWall(): number {
    const w = this.walls.slice(-2);
    return w.length ? w.reduce((a, b) => a + b, 0) / w.length : 0;
  }

  /** Power: Passt Arbeit mit cost ins Gesamtkonto (dazu zwei Prüfungen)? */
  private totalFits(now: number, cost: number): boolean {
    return this.total.fits(now, Math.min(cost, this.total.cap), 2 * this.tickCost);
  }

  /** Power: frühester Beginn der nächsten Burst-Lesung. */
  private burstDue(): number {
    const b = this.burst!;
    return Math.max(b.lastStart + Math.max(this.o.burstMinMs, this.o.burstWallFactor * b.lastWall), this.lastEnd + this.o.minPauseMs);
  }

  private endBurst(reason: BurstEnd, at: number) {
    this.burst = null;
    this.burstEnd = at;
    this.ended = reason;
  }

  /**
   * Für das Zeitleisten-Log (nach read): läuft ein Burst, wie viele Lesungen, wann die nächste fällig ist, warum er mit
   * der letzten Lesung endete, seit wann die Änderung der Episode gesehen wurde und ob die Abstimmung noch offen ist.
   */
  get burstInfo(): { active: boolean; reads: number; due: number | null; endReason: BurstEnd | null; episodeAt: number | null; open: boolean } {
    return {
      active: this.burst !== null,
      reads: this.burst?.reads ?? 0,
      due: this.burst ? this.burstDue() : null,
      endReason: this.ended,
      episodeAt: this.changeAt,
      open: this.outcome === 'offen',
    };
  }

  /** Lage vergessen (Live aus/an, pausiert): Die nächste Prüfung liest gleich. Das Konto bleibt (CPU ist verbraucht). */
  reset() {
    this.fresh = true;
    this.outcome = 'ruhig';
    this.changedSince = null;
    this.alarms = 0;
    this.episode = null;
    this.idle = 0;
    this.followUps = 0;
    this.unsteady = false;
    this.pairAt = -Infinity;
    this.burst = null;
    this.burstNext = false;
    this.ended = null;
    this.burstMisses = 0;
    this.burstPending = false;
    // Sonst zeigte die erste Zeile der Zeitleiste nach Live aus/an die Zeit seit einer alten Änderung (Bugtest 0.3.11)
    this.changeAt = null;
  }

  /** Geschätzte CPU einer kalten Lesung (siehe costs; ohne Messung firstCostMs, aber nicht unter einer warmen). */
  private get coldCost(): number {
    if (this.coldCosts.length) return Math.max(...this.coldCosts.map((c) => c.cpu));
    return Math.max(this.o.firstCostMs, ...this.costs.map((c) => c.cpu));
  }

  /**
   * Geschätzte CPU einer warmen Lesung (siehe costs). Ohne Messung warmRatio x kalt: Die erste Lesung ist kalt und
   * enthält oft noch das Laden der Erkennung; als warme Schätzung genommen, schaltete sie den langsamen Takt (slowPc)
   * schon bei ~1,1 s ein, und das erste Paar kam ~3 s später als nötig. Mit erst einer oder zwei warmen Messungen
   * mindestens die gemessene kalte: Eine einzelne billige warme Lesung ist noch keine Schätzung (Bugtest 0.3.11, Kosten
   * 55 % 0,9 s / 45 % 2,5 s: nach kalt 2,5 s und warm 0,9 s wurde mit 0,9 s geschätzt, gelesen 2,5 s, das 10-s-Fenster
   * lag bei 0,36 statt 0,3 Kern; später nie mehr).
   */
  private get warmCost(): number {
    if (!this.costs.length) return this.o.warmRatio * this.coldCost;
    const warm = Math.max(...this.costs.map((c) => c.cpu));
    return this.costs.length < WARM_SURE ? Math.max(warm, ...this.coldCosts.map((c) => c.cpu)) : warm;
  }

  /** Geschätzte CPU der nächsten Lesung: warm oder kalt. */
  get cost(): number {
    return this.lastPanel ? this.warmCost : this.coldCost;
  }

  /** CPU der Prüfungen in einem ganzen Fenster (sie laufen auch, während auf Platz für eine Lesung gewartet wird). */
  private get tickShare(): number {
    return (this.tickCost * this.o.windowMs) / this.o.tickMs;
  }

  /** Prüfung verbuchen (Aufnahme + Detektor), endete bei end mit cpu ms CPU. */
  tick(end: number, cpu: number) {
    this.window.add(end, cpu);
    this.ticks.add(end, cpu);
    this.total.add(end, cpu);
    this.tickCost = this.tickCost ? 0.8 * this.tickCost + 0.2 * Math.max(0, cpu) : Math.max(0, cpu);
  }

  /**
   * Was jetzt geprüft wird: Kosten dieser Lesung und Reserve (ms). Prüfungen bekommen ihren Teil eines ganzen Fensters
   * (was davon schon im Fenster liegt, zählt dort). upTo: höchstens so viele Reserve-Lesungen, wie neben dieser in ein
   * leeres Fenster passen (sonst würde dort nie gelesen). Diese Lesung zählt warm oder kalt (cost), jede Reserve-Lesung
   * wie die teuerste beider Arten (ob die nächste kalt ist, ist offen). Keine Schätzung zählt mehr als der Platz neben
   * den Prüfungen: Eine Lesung passt immer in ein leeres Konto (sonst läse nach einer einzigen teuren Lesung nie
   * wieder etwas; dann wird eben erst gelesen, wenn das Konto leer ist).
   */
  private need(now: number, reserveReads: number, upTo: boolean): { c: number; reserve: number } {
    return this.needWith(now, this.tickShare, reserveReads, upTo);
  }

  /** Wie need, Prüfungen mit ticks ms im Fenster (was davon schon im Fenster liegt, zählt dort). */
  private needWith(now: number, ticks: number, reserveReads: number, upTo: boolean): { c: number; reserve: number } {
    const used = this.ticks.used(now);
    const room = Math.max(0, this.window.cap - Math.max(ticks, used));
    const c = Math.min(this.cost, room);
    const rc = Math.min(Math.max(c, this.warmCost, this.coldCost), room);
    const n = upTo ? Math.min(reserveReads, rc > 0 ? Math.floor((room - c) / rc) : reserveReads) : reserveReads;
    return { c, reserve: Math.max(0, ticks - used) + Math.max(0, n) * rc };
  }

  /** Passt eine Lesung jetzt ins Konto, wenn danach noch reserveReads weitere passen sollen? (siehe need) */
  private fits(now: number, reserveReads: number, upTo = false): boolean {
    const { c, reserve } = this.need(now, reserveReads, upTo);
    return this.window.fits(now, c, reserve);
  }

  /**
   * Alter Takt (slowPc): Auch hier hält jedes 10-s-Fenster das Konto (Lesung plus die zwei Prüfungen vor der nächsten,
   * dazu höchstens reserveReads Lesungen, so viele neben dieser in ein leeres Konto passen). In der ersten Fassung von Mining 0.3.1 hielt der
   * alte Takt das nur im Mittel (über 10 s bis zu cap plus eine Lesung).
   */
  private pacedNeed(now: number, reserveReads = 0): { c: number; reserve: number } {
    return this.needWith(now, 2 * this.tickCost, reserveReads, true);
  }

  private pacedFits(now: number, reserveReads = 0): boolean {
    const { c, reserve } = this.pacedNeed(now, reserveReads);
    return this.window.fits(now, c, reserve);
  }

  /**
   * Typische warme Lesung (für slowPc): Mittel der letzten costMemory warmen Lesungen, die teuerste dabei durch die
   * zweitteuerste ersetzt (ab drei Lesungen); ohne Messung warmRatio x kalt. Nicht die teuerste (warmCost, bis 0.3.10):
   * Ein einzelner Ausreißer unter zehn Lesungen schaltete sonst den alten Takt ein. Nicht der Median (erste Fassung
   * 0.3.11): Bei zweigeteilten Kosten (60 % 0,8 s, 40 % 2,0 s) lag er unter der Schwelle, und Übernahmen dauerten im
   * geschlossenen Kreis im Mittel 15,5 statt 11,4 s (Bugtest 0.3.11; jetzt 13,4 s). Nicht das 75. Perzentil (Vorschlag
   * dort): gleich gut bei 60/40, aber die echte Folge des Testrechners lief schon bei Kosten × 1,1 in 8/33 Lesungen im
   * alten Takt. Gemessen (gleitend über 10, Schwelle 1156 ms), Testrechner × 1 / 1,1 / 1,15 / 1,2 / 1,3 / 1,46:
   * 0, 0, 0, 0, 8, 22 von 33 (Median: 0, 0, 0, 2, 3, ~18); zweigeteilt 60/40 79 % der Zeit (Median 39 %), 55/45
   * (0,9/2,5 s) 97 % (48 %), 70/30 (0,8/1,8 s) 48 % (11 %); ein Ausreißer von 4 s unter neun Lesungen à 0,8–0,9 s nie.
   */
  private get typicalWarm(): number {
    if (!this.costs.length) return this.o.warmRatio * this.coldCost;
    const v = this.costs.map((c) => c.cpu).sort((a, b) => a - b);
    if (v.length > 2) v[v.length - 1] = v[v.length - 2];
    return v.reduce((a, b) => a + b, 0) / v.length;
  }

  /**
   * Passt ein Paar nicht bequem ins Konto (zwei typische warme Lesungen über slowPcRoom = 85 % des Kontos neben den
   * Prüfungen; bei 0,3 Kern ab ~1,15 s im Mittel, siehe typicalWarm)? Dann alter Takt: Sonst wartete die zweite Lesung oft ein ganzes
   * Fenster, bis das vorige Paar draußen ist, der alte Takt braucht nur cpu / cpuShare.
   */
  private get slowPc(): boolean {
    return 2 * this.typicalWarm > this.o.slowPcRoom * (this.window.cap - this.tickShare);
  }

  /**
   * Darf jetzt eine Lesung mit Anlass kommen? Konto, auf einem langsamen PC (slowPc) der alte Takt (pacedAt) und das
   * Konto (Reserve dort immer wie upTo).
   */
  private allowed(now: number, reserveReads = 0, upTo = false): boolean {
    return this.slowPc ? now >= this.pacedAt && this.pacedFits(now, reserveReads) : this.fits(now, reserveReads, upTo);
  }

  /** Soll jetzt (Zeit now, Ergebnis der Prüfung check) gelesen werden? Warum, sonst null. */
  decide(now: number, check: ScanCheck): ScanWhy | null {
    const o = this.o;
    if (check.changed) this.changedSince ??= now;
    else if (check.changed === false) this.changedSince = null;
    this.burstNext = false;
    const power = this.mode === 'power';
    if (power && this.burst) {
      // Burst: Folge-Lesung zum Termin, nur mit Platz im Gesamtkonto (sonst endet er, weiter mit den Regeln unten)
      if (now < this.burstDue()) {
        this.moving = false;
        return null;
      }
      if (this.totalFits(now, this.cost)) {
        this.moving = check.steady === false;
        return 'folgen';
      }
      this.endBurst('Konto', now);
    }
    if (now < this.lastEnd + o.minPauseMs) return null;
    // Power: Änderung sofort lesen (ohne Stillstand abzuwarten), wenn nicht gebremst, kein langsamer PC und Platz
    const misses = this.burstMisses + (this.burstPending ? 1 : 0);
    if (power && this.changedSince !== null && this.alarms < o.falseAlarms && misses < o.falseAlarms && !this.powerSlow && now >= this.burstEnd + o.burstMinMs && this.totalFits(now, this.cost)) {
      this.burstNext = true;
      this.changeAt = this.changedSince;
      this.moving = check.steady === false;
      return 'Änderung';
    }
    // Steht das Bild nicht still, wird spätestens nach settleMaxMs trotzdem gelesen (HUD wackelt dauernd); nach einer
    // solchen Lesung, die weder Neues noch dasselbe las, doppelt so lange (Werte zählen lange hoch: solche Lesungen
    // bilden kein Paar, liveScan.ts moved)
    const settled = (since: number) => check.steady !== false || now - since >= o.settleMaxMs * (this.unsteady ? 2 : 1);
    let why: ScanWhy | null = null;
    if (this.fresh) why = this.allowed(now) ? 'nachsehen' : null;
    // Offen: gleich weiterlesen, aber nicht bevor ein Paar überhaupt zählen kann (pairAt). Früher nur, wenn das Bild seit
    // der letzten Lesung anders ist und wieder stillsteht (z. B. Hochzählen vorbei): Die Lesung beginnt die Kette neu,
    // sonst täte das erst die Lesung bei pairAt, und das Paar käme PAIR_HOLD_MS später.
    // Langsamer PC: hier nur das Konto, nicht der alte Takt (pairAt hält die Lesungen eines Paars ohnehin auseinander).
    else if (this.outcome === 'offen') {
      const early = this.changedSince !== null && check.steady === true;
      const ok = this.slowPc ? this.pacedFits(now) : this.allowed(now);
      why = (now >= this.pairAt || early) && settled(this.lastEnd) && ok ? 'entscheiden' : null;
    }
    else if (this.changedSince !== null) {
      // Nach Fehlalarmen bremsen: Platz für das Paar lassen (langsamer PC: doppelte Pause)
      const braked = this.alarms >= o.falseAlarms;
      const ok = !braked ? this.allowed(now, 0, true) : this.slowPc ? now >= 2 * this.pacedAt - this.lastEnd && this.pacedFits(now) : this.fits(now, o.alarmReserve, true);
      why = settled(this.changedSince) && ok ? 'Änderung' : null;
    } else if (this.outcome === 'verbessern' && now >= this.lastEnd + o.improveMs && this.fits(now, o.improveReserve)) why = 'verbessern';
    else if (now >= this.lastEnd + o.blindMs && this.fits(now, o.blindReserve)) why = 'nachsehen';
    // Passt die Reserve nie (teure Lesungen), trotzdem spätestens nach blindMaxMs nachsehen, mit Platz für die erste
    // Lesung eines Wechsels: falls der Detektor einen Wechsel übersieht, steht ein veralteter Wert nicht lange grün
    else if (now >= this.lastEnd + o.blindMaxMs && this.allowed(now, o.blindMaxReserve, true)) why = 'nachsehen';
    // Power: auch jede sparsame Lesung muss ins Gesamtkonto passen
    if (power && why && !this.totalFits(now, this.cost)) why = null;
    if (why === 'Änderung') this.changeAt = this.changedSince;
    this.moving = why !== null && check.steady === false;
    return why;
  }

  /**
   * Ohne Prüfungen (Bild kam über den Screenshot): lesen, wenn das Konto es zulässt (langsamer PC: alter Takt) und ein
   * offenes Paar schon zählen kann (pairAt).
   */
  decideSlow(now: number): ScanWhy | null {
    this.moving = false;
    this.burstNext = false;
    const ok = now >= this.lastEnd + this.o.minPauseMs && (this.outcome !== 'offen' || now >= this.pairAt) && this.allowed(now);
    return ok && (this.mode !== 'power' || this.totalFits(now, this.cost)) ? 'nachsehen' : null;
  }

  /**
   * In wie vielen ms sagt decideSlow frühestens ja (ohne Prüfungen)? index.ts wartet so lange, statt einen Screenshot
   * aufzunehmen, der dann nicht gelesen werden darf (dessen Kosten im Hauptprozess sieht das Konto nicht).
   */
  waitSlow(now: number): number {
    let at = Math.max(this.lastEnd + this.o.minPauseMs, this.outcome === 'offen' ? this.pairAt : -Infinity);
    if (this.slowPc) {
      const { c, reserve } = this.pacedNeed(now);
      at = Math.max(at, this.outcome === 'offen' ? -Infinity : this.pacedAt, now + this.window.waitFor(now, c, reserve));
    } else {
      const { c, reserve } = this.need(now, 0, false);
      at = Math.max(at, now + this.window.waitFor(now, c, reserve));
    }
    if (this.mode === 'power') at = Math.max(at, now + this.total.waitFor(now, Math.min(this.cost, this.total.cap), 2 * this.tickCost));
    return Math.max(0, Math.ceil(at - now));
  }

  /** Änderung abgeschlossen: Kam nichts in die Felder, war es ein Fehlalarm. */
  private endEpisode() {
    if (this.episode === null) return;
    this.alarms = this.episode ? 0 : this.alarms + 1;
    this.episode = null;
  }

  /** Verworfene Lesung (index.ts: inzwischen umgeschaltet o. ä.): CPU ist trotzdem verbraucht. */
  discarded(end: number, cpu: number) {
    this.window.add(end, cpu);
    this.total.add(end, cpu);
    this.burstNext = false;
  }

  /** Lesung verbuchen: begann wegen why, endete bei end mit cpu ms CPU, Ergebnis r. */
  read(end: number, cpu: number, why: ScanWhy, r: ScanReadResult) {
    const wall = Math.max(0, r.wall ?? 0);
    this.ended = null;
    // Power: Burst beginnt mit dieser Lesung (decide sagte "Änderung" sofort) oder läuft ("folgen")
    if (why === 'Änderung' && this.burstNext && this.mode === 'power') {
      this.burst = { reads: 0, idle: 0, lastStart: end - wall, lastWall: wall, panelSeen: false };
      if (this.burstPending) this.burstMisses++;
      this.burstPending = true;
    }
    if (r.adopted && r.newRock !== false) {
      this.burstMisses = 0;
      this.burstPending = false;
    }
    this.burstNext = false;
    const b = why === 'Änderung' || why === 'folgen' ? this.burst : null;
    // Burst-Lesungen nur im Gesamtkonto, alle anderen in beiden
    if (!b) this.window.add(end, cpu);
    else this.burstCpu.add(end, cpu);
    this.total.add(end, cpu);
    if (r.panel) {
      this.walls.push(wall);
      if (this.walls.length > this.o.burstSlowReads) this.walls.shift();
    }
    // Erste Burst-Lesung ohne Panel (Panel blendet gerade ein): Episode bleibt offen, bis die zweite zeigt, ob eins kommt
    const holdEpisode = b !== null && why === 'Änderung' && !r.panel;
    if (r.panel) {
      const list = this.lastPanel ? this.costs : this.coldCosts;
      list.push({ end, cpu: Math.max(0, cpu) });
      if (list.length > this.o.costMemory) list.shift();
    }
    // Alte Messungen vergessen (die neueste bleibt): Ein Ausreißer (Laden der Erkennung, Last im Prozess) bremst nicht ewig
    for (const list of [this.costs, this.coldCosts]) {
      while (list.length > 1 && list[0].end < end - this.o.costTtlMs) list.shift();
    }
    this.pairAt = r.pairAt ?? -Infinity;
    this.lastPanel = r.panel;
    this.lastEnd = end;
    // Alter Takt (langsamer PC): Pause wie scanPause. Bis dahin wird nicht geprüft (nextDelay) bis auf die zwei Prüfungen
    // davor (Stillstand), die hier mitzählen.
    this.pacedAt = end + Math.max(this.o.minPauseMs, (Math.max(0, cpu) + 2 * this.tickCost) / this.o.cpuShare - Math.max(0, r.wall ?? 0));
    this.fresh = false;
    this.changedSince = null;
    // Las sie in ein bewegtes Bild weder Neues noch dasselbe (Werte zählen noch hoch), wartet die nächste länger
    this.unsteady = this.moving && !r.news && !r.same;
    this.moving = false;
    // Fehlalarme: Eine Änderung zählt erst, wenn ihre Lesungen fertig sind (Abstimmung entschieden). Liest schon die
    // erste dasselbe wie die Lesung davor oder ist kein Panel da, ist sie gleich fertig (keine Folge-Lesungen).
    if (why === 'Änderung') {
      this.endEpisode();
      this.episode = r.news;
      if (r.same || (!r.panel && !holdEpisode)) this.endEpisode();
    } else if (this.episode !== null) this.episode ||= r.news;
    else if (r.news) this.alarms = 0;
    if (r.news) this.idle = 0;
    else if (why === 'verbessern') this.idle++;
    // Nach einer Änderung weiterlesen, auch wenn die Abstimmung "gleicher Stein" sagt: Ein fast gleicher Stein braucht
    // wiederholte Paare (unklar-Pfad in liveScan.ts), die der alte Takt mit der Zeit von selbst lieferte.
    if (why === 'Änderung') this.followUps = this.episode === null ? 0 : this.alarms >= this.o.falseAlarms ? this.o.alarmReserve : this.o.changeReads - 1;
    else if (this.followUps > 0) this.followUps--;
    if (r.adopted || !r.panel) this.followUps = 0;
    // Gelbe Felder, die mehrmals hintereinander nichts Neues brachten: Das Bild liest sie immer gleich (unsicher)
    this.outcome = this.followUps > 0 ? 'offen' : r.outcome === 'verbessern' && this.idle >= this.o.improveIdle ? 'ruhig' : r.outcome;
    if (this.outcome !== 'offen' && !holdEpisode) this.endEpisode();
    if (b) this.burstStep(b, end, wall, why, r);
  }

  /** Power: Burst nach einer seiner Lesungen weiterführen oder beenden (Reihenfolge = Vorrang des Grunds). */
  private burstStep(b: NonNullable<ScanScheduler['burst']>, end: number, wall: number, why: ScanWhy, r: ScanReadResult) {
    b.reads++;
    b.lastStart = end - wall;
    b.lastWall = wall;
    let reason: BurstEnd | null = null;
    // Fehlalarm (liest dasselbe wie die Lesung davor) nur, wenn der Stein schon Grün hat: Steht er noch ganz gelb (z. B.
    // nach einem Burst, der früh endete), brächte das Weiterlesen das erste Grün (Bugtest 0.3.11: Stein10 8 s ganz gelb)
    if (b.reads === 1 && why === 'Änderung' && r.same && r.anyGreen !== false) reason = 'Fehlalarm';
    else if (!r.panel) {
      if (b.panelSeen) reason = 'Panel weg';
      else if (b.reads >= 2) reason = 'kein Panel';
    } else if (this.recentWall > this.o.burstSlowMs) reason = 'Lesung > 1,5 s';
    else if (r.more === false) reason = 'alles grün';
    // Erste Lesung zeigt denselben Stein (kein neuer Stein, nur P): Burst lohnt nicht. Sonst lief jede Meldung ohne
    // neuen Stein (Kamera, Rauschen, Detektor-Fehlalarm mit leicht anders gelesenem Bild) bis zur Grenze: P machte
    // Felder gelb, die nächsten Lesungen wieder grün (Neues, keine Bremse). Gemessen bei 5 % Fehlalarmen an echten
    // Steinen im Mittel: vorher 0,32–0,37 Kern, mit diesem Ende und der Bremse (burstMisses) 0,23–0,28 (Sparsam 0,21–0,27).
    else if (b.reads === 1 && why === 'Änderung' && r.fresh === false && !r.adopted) reason = 'gleicher Stein';
    else {
      if ((r.greened ?? 0) > 0) b.idle = 0;
      else if (r.greenable) b.idle++;
      if (b.idle >= this.o.burstIdle) reason = '2 ohne Grün';
    }
    if (r.panel) b.panelSeen = true;
    if (!reason && b.reads >= this.o.burstReads) reason = 'Grenze 5 Lesungen';
    if (reason) this.endBurst(reason, end);
  }

  /** Braucht die nächste Prüfung den Vergleich mit der vorigen (Bild steht still?), auch ohne Änderung? */
  get wantsSteady(): boolean {
    return this.outcome === 'offen';
  }

  /**
   * Wann (ms ab now) wieder prüfen: kurz nach einer Lesung minPauseMs, sonst tickMs. Auf einem langsamen PC (alter
   * Takt) erst eine Prüfung vor pacedAt (offen: pairAt) bzw. bevor die Lesung ins Konto passt: Vorher darf ohnehin
   * nicht gelesen werden, und Prüfungen kosten dort einen spürbaren Teil des Anteils.
   */
  nextDelay(now: number): number {
    if (this.mode === 'power' && this.burst) {
      // Burst: genau zum Termin prüfen; ist er erreicht (index.ts las nicht, z. B. bitgleiches Bild), normaler Takt, nie 0
      const due = this.burstDue();
      return due > now ? Math.min(this.o.tickMs, due - now) : this.o.tickMs;
    }
    const wait = this.lastEnd + this.o.minPauseMs - now;
    const next = wait > 0 ? Math.min(this.o.tickMs, wait) : this.o.tickMs;
    if (!this.slowPc) return next;
    const { c, reserve } = this.pacedNeed(now);
    const at = Math.max(this.outcome === 'offen' ? this.pairAt : this.pacedAt, now + this.window.waitFor(now, c, reserve));
    return Math.max(next, at - this.o.tickMs - now);
  }
}

/**
 * Radar-Bilder und Lesungen von "Live lesen" (Scan-Panel) laufen nebeneinander. process.cpuUsage zählt aber den ganzen
 * Prozess, also jeder die CPU des anderen mit.
 * - Ein Radar-Bild, während dessen eine Scan-Lesung lief, würde deren CPU-Zeit mitzählen und das Radar grundlos
 *   bremsen. Solche Bilder nehmen für den Takt die CPU-Zeit des letzten Bilds ohne Scan-Lesung (clean). Gemessen
 *   (Testrechner, 4 Kerne, je 20 s, Mittel aus 2 Läufen): nebeneinander Radar 2,45 -> 2,6 Bilder/s (unverändert im
 *   Rauschen); mit einer gemeinsamen Spur (nie gleichzeitig) fiel es 2,7 -> 2,25, weil es jede Scan-Lesung (~0,8 s)
 *   abwarten musste.
 * - Umgekehrt zieht eine Scan-Lesung die Radar-Bilder ab, die ganz in ihr liefen (je clean): Ihre Grenze (0,3 Kern) gilt
 *   zusätzlich zum Radar. Bilder am Rand der Lesung zählen weiter mit (lieber zu hoch). Bis Mining 0.3.0 zählte die
 *   Lesung alle mit (~1,0–1,1 statt ~0,7 s bei laufendem Radar); mit dem CPU-Konto ließ das nach einem Paar oft ~10 s
 *   keine dritte Lesung zu.
 * Scan-Lesungen laufen nie gleichzeitig (index.ts).
 */
export class SharedCpu {
  /** Begonnene Scan-Lesungen. */
  private reads = 0;
  /** Gerade laufende Scan-Lesungen (0 oder 1). */
  private active = 0;
  /** CPU des letzten Radar-Bilds ohne Scan-Lesung. */
  private clean = 0;
  /** Summe (je clean) aller Radar-Bilder, die ganz in einer Scan-Lesung liefen. */
  radarInScan = 0;

  scanBegin() {
    this.reads++;
    this.active++;
  }

  scanEnd() {
    this.active = Math.max(0, this.active - 1);
  }

  /** Beginn eines Radar-Bilds: Marke für radarEnd. */
  radarBegin(): { reads: number; active: number } {
    return { reads: this.reads, active: this.active };
  }

  /** Ende eines Radar-Bilds (Marke vom Beginn, gemessene CPU): CPU für den Takt des Radars. */
  radarEnd(mark: { reads: number; active: number }, cpu: number): number {
    if (mark.active === 0 && this.active === 0 && this.reads === mark.reads) {
      this.clean = cpu;
      return cpu;
    }
    // Ganz in einer Scan-Lesung: dieselbe lief schon beim Beginn und läuft noch
    if (mark.active > 0 && this.active > 0 && this.reads === mark.reads) this.radarInScan += this.clean;
    return this.clean || cpu;
  }

  /** CPU einer Scan-Lesung (gemessen, radarInScan bei ihrem Beginn) ohne die Radar-Bilder, die ganz in ihr liefen. */
  scanCpu(measured: number, radarAtStart: number): number {
    return Math.max(0, measured - (this.radarInScan - radarAtStart));
  }
}
