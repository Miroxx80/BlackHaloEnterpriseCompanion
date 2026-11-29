/**
 * Live-Kontakte aus den Lesungen der Radar-Signaturen (readSignatures) über mehrere Bilder. Nur anzeigen, nie steuern.
 *
 * Prinzip "immer etwas zeigen" (2026-11-29, Entscheidung des Besitzers): Früher zeigte der Tracker nur bestätigte
 * Werte; ein verwechselbarer Wert irgendwo im Band hielt die Bestätigung auf, und dann stand oft gar nichts da. Jetzt
 * bekommt jedes Schild (mit Pin, sonst gibt es weder Lesung noch Kandidat) einen Kontakt, sobald irgendein Leser dort
 * etwas Plausibles sieht:
 * - UNSICHER (gelb, "?"): alle Werte, die an diesem Schild gelesen oder von einem Leser allein gemeldet wurden, dazu die
 *   bekannten Zwillinge des Gelesenen (Werte, die ein bekannter, in jedem Bild gleicher Glyphen-Fehler ergäbe), nach
 *   Beleg geordnet. Werte auf ",000" (ROC, Handabbau, Bergung/Pflanzen, Wrack; kein Erz endet so) sind EIN Eintrag,
 *   die Klasse "Bodenvorkommen/Bergung", ohne Zahl.
 * - BESTÄTIGT: ein Wert (oder die Klasse) mit sicherem Beleg und ohne ernsten Gegenkandidaten, dann wie früher ohne
 *   Zeichen angezeigt.
 * Ein Kontakt bleibt, bis (a) an seiner Stelle eine ganz andere Signatur steht oder er verschwunden ist und eine
 * ganz andere neu auftaucht (Schiff gedreht), (b) einer seiner Werte bestätigt ist (dann bestätigt), oder (c) holdMs
 * lang nichts mehr an ihm gelesen wurde. Regeln im Einzelnen: SignatureTracker.
 */
import { isKiloValue } from './lexicon.js';
import { lookDiff, type SignatureHint, type SignatureLook, type SignaturePin, type SignatureReading, type SignatureTier } from './signatures.js';

const TIER_RANK: Record<SignatureTier, number> = { weak: 1, firm: 2, strong: 3 };
/** Gewicht eines Blicks für die Reihenfolge der Alternativen (ein Kandidat eines Lesers allein: 1 je Bild). */
const TIER_SCORE: Record<SignatureTier, number> = { weak: 2, firm: 3, strong: 4 };

// ---------------------------------------------------------------- Verwechslungen

/** Eine Ziffer anders (gleiche Länge) oder eine 1 mehr/weniger. */
export function confusableSignatures(a: number, b: number): boolean {
  if (a === b) return false;
  const s = String(a);
  const t = String(b);
  if (s.length !== t.length) return differByOne1(s, t);
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s[i] !== t[i]) n++;
  return n === 1;
}

/** Ist eine der Ziffernfolgen die andere mit einer eingefügten 1? */
function differByOne1(s: string, t: string): boolean {
  const [a, b] = s.length < t.length ? [s, t] : [t, s];
  if (b.length !== a.length + 1) return false;
  for (let i = 0; i < b.length; i++) if (b[i] === '1' && b.slice(0, i) + b.slice(i + 1) === a) return true;
  return false;
}

/**
 * Widerspruch: verwechselbar (confusableSignatures) oder eine 1 mehr/weniger und dazu eine Ziffer anders
 * (Doppelfehler: überstrahlte führende 1 und 6 -> 8, 14,160 -> 4180).
 */
export function conflictingSignatures(a: number, b: number): boolean {
  if (a === b) return false;
  if (confusableSignatures(a, b)) return true;
  const n = String(b).length;
  return oneTwinsCached(a).some((w) => w !== b && String(w).length === n && confusableSignatures(w, b));
}

const twinMemo = new Map<number, number[]>();
function oneTwinsCached(v: number): number[] {
  let r = twinMemo.get(v);
  if (!r) {
    r = oneTwins(v);
    if (twinMemo.size > 5000) twinMemo.clear();
    twinMemo.set(v, r);
  }
  return r;
}

/** Werte mit einer 1 mehr oder weniger (ohne führende 0). */
function oneTwins(v: number): number[] {
  const s = String(v);
  const out = new Set<number>();
  for (let i = 0; i <= s.length; i++) out.add(Number(s.slice(0, i) + '1' + s.slice(i)));
  for (let i = 0; i < s.length; i++) if (s[i] === '1' && (i > 0 || s.length === 1 || s[1] !== '0')) out.add(Number(s.slice(0, i) + s.slice(i + 1)));
  out.delete(v);
  out.delete(0);
  return [...out];
}

/**
 * Ziffernpaare, die ein Glyphen-Fehler in jedem Bild gleich machen kann (ein Strich der Ziffer verblasst oder wird
 * überstrahlt): 8/6 (obere rechte Ecke, Angriff wash86), 5/6, 8/0, 9/0, 6/0 (Mittelstrich: 25,980 -> 25080), 3/8, 8/9,
 * 6/9 (Bildangriff 8,390 überblendet zu 8,360: mit BlackHaloOCR ab 60 %, mit PaddleOCR ab 80 % sonst falsch bestätigt,
 * docs/research/mining-companion.md, "BlackHaloOCR"). Damit sind alle Paare aus 0/6/8/9 dabei.
 * Dazu kommt immer die führende oder eingeschobene 1 (verblasst, abgeschnitten, Strich vor der Zahl).
 */
const STROKE_PAIRS = new Set(['86', '68', '56', '65', '80', '08', '90', '09', '60', '06', '38', '83', '89', '98', '69', '96']);
// (welche davon auch ungesehen als Zwilling gelten, siehe twinsOf)
/**
 * Strichpaare, deren Zwillinge auch ungesehen als Alternative gelten (twinsOf): zwischen zwei Erz-Werten alle
 * STROKE_PAIRS (oreStrokeTwins; 3,870 / 3,370, 8,540 / 3,540, 16,960 / 16,900: Bildangriff "nur der Fehler" bestätigte
 * sonst falsch), sonst 8/6 und 5/6, über die Klassengrenze die mit 0 (AUTO_CROSS, bzw. jede Ziffer, crossTwins).
 */
const AUTO_PAIRS = new Set(['86', '68', '56', '65']);
const AUTO_CROSS = new Set(['80', '08', '90', '09', '60', '06']);

/** Unterscheiden sich a und b in genau einer Ziffer aus pairs (gleiche Länge)? */
function digitPair(a: number, b: number, pairs: Set<string>): boolean {
  const s = String(a);
  const t = String(b);
  if (s.length !== t.length) return false;
  let pair = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === t[i]) continue;
    if (pair) return false;
    pair = s[i] + t[i];
  }
  return pairs.has(pair);
}

/**
 * Systematisches Paar: Diese Verwechslung kann in JEDEM Bild gleich auftreten (Glyphen-Fehler), Mehrheit hilft dann
 * nicht: eine 1 mehr/weniger (auch mit einer Ziffer dazu), ein Strichpaar (STROKE_PAIRS) oder über die Klassengrenze
 * (Erz gegen ,000).
 */
export function systematicPair(a: number, b: number): boolean {
  if (a === b || !conflictingSignatures(a, b)) return false;
  // Doppelfehler (eine 1 und eine Ziffer, 14,160 -> 4180) enthalten immer die 1
  return isKiloValue(a) !== isKiloValue(b) || differByOne1(String(a), String(b)) || digitPair(a, b, STROKE_PAIRS) || !confusableSignatures(a, b);
}

// ---------------------------------------------------------------- Typen

/** Eine Alternative eines Kontakts: ein Wert oder die Klasse "Bodenvorkommen/Bergung" (alle Werte auf ,000). */
export interface LiveAlternative {
  /** Wert; null = Klasse (Signatur endet auf ,000, Zahl nicht bestätigt: nie als Zahl anzeigen). */
  value: number | null;
  /** Nur bei der Klasse: die Werte auf ,000, die dort gelesen oder gemeldet wurden (Fehlersuche, nie anzeigen). */
  values?: number[];
  /**
   * Woher: 'read' (beide Leser lasen ihn), 'hint' (nur ein Leser, oder die Klasse ohne genauen Wert), 'twin' (nie
   * gesehen; bekannter Zwilling eines gelesenen Werts, den ein in jedem Bild gleicher Glyphen-Fehler ergäbe).
   */
  seen: 'read' | 'hint' | 'twin';
  /** Beleg im Fenster (Blicke 'strong' 4, 'firm' 3, 'weak' 2, Kandidat 1 je Bild; Zwilling: halber Beleg seiner Quelle). */
  score: number;
}

export interface LiveContact {
  /** Kennung des Kontakts (bleibt, solange er lebt; "s<n>"). */
  id: string;
  /** 'confirmed': sicher (ohne Zeichen anzeigen); 'uncertain': Alternativen, deutlich als unsicher markieren. */
  state: 'confirmed' | 'uncertain';
  /** confirmed: 'exact' (Wert) oder 'class' (Bodenvorkommen/Bergung; value nur, wenn auch die Zahl bestätigt ist); uncertain: 'uncertain'. */
  kind: 'exact' | 'class' | 'uncertain';
  /** confirmed: der bestätigte Wert (bei 'class' nur, wenn genau bestätigt, sonst null); uncertain: null. */
  value: number | null;
  /**
   * Was anzeigen, nach Beleg geordnet (confirmed: genau ein Eintrag). Höchstens maxAlternatives; more = wie viele
   * weitere es gibt ("…").
   */
  alternatives: LiveAlternative[];
  more: number;
  /** uncertain: warum (noch) nicht bestätigt, z. B. "twin:7080", "cross:12000", "looks" (Fehlersuche). */
  why?: string;
  firstSeen: number;
  /** Letzte Lesung oder letzter Kandidat an diesem Kontakt. */
  lastSeen: number;
  /** Bilder mit Lesung oder Kandidat. */
  hits: number;
  x: number;
  y: number;
}

export interface TrackerOptions {
  /** Beleg (Blicke, Kandidaten) so lange zur Bestätigung und Reihenfolge heranziehen. */
  windowMs: number;
  /**
   * Notablauf (Regel 2c): Ein Kontakt verschwindet so lange nach seiner letzten Lesung bzw. seinem letzten Kandidaten,
   * auch wenn ihn keine andere Signatur ersetzt (wie früher: bestätigte Kontakte 45 s).
   */
  holdMs: number;
  /**
   * Feste Cockpit-Anzeige (gleicher Wert an gleicher Stelle, ignorieren): mindestens stuckMs lang und mindestens
   * stuckFrames Bilder gesehen, in mindestens stuckCoverage der Bilder dieser Zeit. Kurze Lücken (einzelne verpasste
   * Lesungen) beenden die Folge nicht, erst stuckGapMs ohne den Wert (und mehr als ein Bild).
   */
  stuckFrames: number;
  stuckMs: number;
  stuckGapMs: number;
  stuckCoverage: number;
  /** Erster bis letzter gezählter Blick mindestens so weit auseinander. */
  minSpreadMs: number;
  /** So viele verschiedene Blicke auf denselben Wert braucht eine Bestätigung über mehrere Bilder (siehe DEFAULT_TRACKER). */
  minLooks: number;
  /** Ein neuer Blick liegt mindestens so lange nach jedem schon gezählten. */
  lookMinMs: number;
  /** und sein Hintergrund (lookDiff) unterscheidet sich von jedem schon gezählten mindestens so stark. */
  lookMinBg: number;
  /**
   * Zuordnung zum Kontakt: Lesungen und Kandidaten eines Bilds gehören zum nächsten Kontakt mit verwandtem Wert (gleich,
   * verwechselbar oder beide auf ,000), dessen letzte Beobachtung höchstens trackPx + trackPxPerS * (Sekunden seither)
   * entfernt ist (Mitte des Kastens). Anflug und Drehen verschieben das Schild.
   */
  trackPx: number;
  trackPxPerS: number;
  /** Höchstens so viele Alternativen zeigen (Rest: "…"). */
  maxAlternatives: number;
  /**
   * Regel 2a, gleiche Stelle: Ein ganz anderer Wert (mit keinem Kandidaten verwandt) höchstens trackPx neben einem
   * Kontakt ersetzt ihn, wenn er in replaceFrames Bildern dort stand, in denen der Kontakt selbst nicht beobachtet wurde
   * (eine Lesung beider Leser: sofort).
   */
  replaceFrames: number;
  /**
   * Regel 2a, verschwunden: Ein Kontakt gilt als weg, wenn goneFrames Bilder hintereinander an seiner Stelle weder etwas
   * gelesen noch ein Pin gefunden wurde und seit seiner letzten Beobachtung goneMs vergangen sind. Ein weggegangener
   * Kontakt verschwindet, sobald ein neuer, nicht verwandter Kontakt angezeigt wird, der erst danach aufgetaucht ist.
   */
  goneFrames: number;
  goneMs: number;
  /**
   * Regel 3, Übergewicht (nur Erz gegen Erz und kein systematisches Paar): Ein Gegenkandidat hält die Bestätigung nicht
   * mehr auf, wenn er nie 'firm' oder besser gelesen wurde, der Wert mindestens domLooks verschiedene Blicke hat und der
   * Gegenkandidat nur in einem Bild vorkam oder seit ihm minLooks neue Blicke auf den Wert kamen.
   */
  domLooks: number;
  /**
   * Zwillinge über die Klassengrenze (twinsOf): 'stroke' nur 8/0, 9/0, 6/0 (ein Strich), 'confusable' jede Ziffer.
   */
  crossTwins: 'stroke' | 'confusable';
  /**
   * Nur für Messungen: false = ein Erz-Kandidat eines Lesers allein hält die Klasse nur auf, wenn er mit einem Wert auf
   * ,000 verwechselbar ist (Standard: jeder Erz-Kandidat am Kontakt hält sie auf; an den sechs Sitzungen kostete das
   * nichts).
   */
  classFarOre?: boolean;
  /** Zwillinge zwischen zwei Erz-Werten: alle Strichpaare (STROKE_PAIRS) statt nur 8/6 und 5/6 (twinsOf). */
  oreStrokeTwins: boolean;
  /**
   * Zwillinge zwischen zwei Werten auf ,000 (die Zahl einer Klasse): alle Strichpaare (STROKE_PAIRS) statt nur 8/6 und
   * 5/6. Für BlackHaloOCR (verwechselt 0/6/8/9 auch sicher, Bildangriff 6,000 -> 9,000: Zahl sonst falsch bestätigt, die
   * Klasse stimmte); mit PaddleOCR aus (dort im selben Angriff kein Fehler). Siehe kiloStrokeTwinsFor.
   */
  kiloStrokeTwins: boolean;
  /**
   * Reihenfolge der Alternativen: Werte, die ein Leser im Fenster wirklich gelesen oder gemeldet hat, vor ungesehenen
   * Zwillingen und lockeren Kandidaten (sonst drängen die Zwillinge eines oft gelesenen Fehlers die gemeldete Wahrheit
   * hinter das "…").
   */
  observedFirst: boolean | 'loose';
  /** Auch zu lockeren Erz-Kandidaten die ungesehenen Zwillinge (nur Anzeige). */
  looseTwins: boolean;
  /**
   * Bestätigt, und an diesem Kontakt kommt der bestätigte Wert (die Klasse: kein Wert auf ,000) offMs lang und in
   * mindestens offFrames Bildern mit Beobachtungen nicht mehr vor, nur andere (verwandte) Werte: wieder unsicher. Sonst
   * hielte ein Kandidat eines Lesers allein den Kontakt beliebig lange bestätigt am Leben, auch an einem anderen Schild.
   */
  offFrames: number;
  offMs: number;
  /**
   * Lockere Erz-Kandidaten halten die Klasse auf: 'any' jeder (wie gemeldete, classFarOre), true nur, wenn mit einem Wert
   * auf ,000 am Kontakt verwechselbar, false keiner.
   */
  classLooseOre: boolean | 'any';
  /** Pins (Schilder im Bild) bei Zuordnung und Ersetzen beachten: Ein Kontakt, dessen Schild noch an seiner Stelle steht, wandert nicht zu einem anderen. */
  pinAware: boolean;
  /** Gleicher Wert: Reichweite der Zuordnung sameReach * trackPx + trackPxPerS * Sekunden (verwandter Wert: 1 * trackPx). */
  sameReach: number;
  /**
   * Ein Kontakt gilt bei der Zuordnung als weg (verwandte Werte nur noch an seiner Stelle, trackPx), wenn goneFrames
   * Bilder ohne Beobachtung und ohne Pin an ihm vergangen sind oder seit absentMs nichts mehr an ihm war.
   */
  absentMs: number;
  /** Für welche Kontakte "weg" die Zuordnung einschränkt: alle, nur bestätigte, nur genau bestätigte (nicht die Klasse), keine. */
  absentScope: 'all' | 'confirmed' | 'exact' | 'none';
  /** Bestätigte Klasse wieder unsicher bei einem Erz-Wert am Kontakt danach: 'read' gelesen, 'hint' auch gemeldet, 'any' auch locker. */
  classDemote: 'read' | 'hint' | 'any';
}

// Zeiten statt Bildzahlen, damit das Verhalten nicht vom Takt abhängt (3–4 Bilder/s live).
// - Feste Anzeigen: wie bisher (stuckMs 2 Minuten bei 80 % der Bilder; ein still angeschauter Kontakt beim Abbau bleibt).
// - Blicke (Mehrbild-Prinzip, 2026-11-29, unverändert): ein Bild ist ein neuer Blick, wenn es mindestens lookMinMs nach
//   jedem schon gezählten Blick des Werts an diesem Kontakt kommt und sein Hintergrund ums Schild (lookDiff, ohne
//   HUD-Striche) sich von jedem um mindestens lookMinBg unterscheidet. lookMinBg 5: Rauschen/Teilpixel/Helligkeit
//   ergeben höchstens 2,7, echte Hintergrundwechsel 6,9–15,8 (scratchpad mf/fix2). minLooks 3: Folgen-Angriff mit
//   schwankender Stärke.
// - holdMs 45 s (Notablauf, Regel 2c): wie die frühere Haltezeit bestätigter Kontakte. Kürzer würde einen Kontakt, den
//   man beim Abbau still anschaut und der gerade nicht lesbar ist, wegnehmen (20 s: real 60 statt 64, x4 226 statt
//   264 bestätigt); ersetzt wird er ohnehin meist früher (Regel 2a). Länger: eine alte, nicht mehr sichtbare Zahl
//   stünde zu lange da.
// - replaceFrames 1: Ein Bild mit einer ganz anderen Signatur an derselben Stelle ersetzt (nur lockere Kandidaten allein
//   nie). Gemessen gegen 2: mehr angezeigt (real 180 statt 173 von 208 Paaren, dicht 731 statt 717 von 832), etwa
//   gleich viel bestätigt (dicht 279 statt 277), nichts falsch; unverwandte Fehllesungen an einem Schild sind selten
//   (fast alles, was ein Leser dort liest, ist mit dem Wert verwandt und landet als Alternative im selben Kontakt), und
//   ein so ersetzter Kontakt lebt wieder auf, wenn sein Wert zurückkommt.
// - goneFrames 2 / goneMs 1 s: ein einzelnes Bild ohne Lesung und ohne Pin (unscharf, Detektor verfehlt) beendet keinen
//   Kontakt; bei 3–4 Bildern/s gut 0,5 s. goneFrames 1 kostete an den Sitzungen etwas (real 62 statt 64 bestätigt).
// - maxAlternatives 3: passt auf eine Handy-Zeile (siehe UI); gemessen enthält die Liste die Wahrheit mit 3 genauso oft
//   wie mit 5 (x4: mit 2 fehlt sie in 3 Fällen mehr, mit 1 in 8; docs/research/mining-companion.md, "Immer etwas zeigen").
// - domLooks 4: einer mehr als minLooks (Übergewicht braucht mehr Beleg als eine Bestätigung ohne Gegenkandidaten). An
//   den sechs Sitzungen ändert die Regel nichts (Gegenkandidaten aus derselben Klasse, die nicht systematisch sind, kamen
//   kaum vor); sie ist für den Fall da, dass eine einzelne alte Fehllesung eine sonst klare Lesung aufhält.
// - crossTwins 'confusable': jeder Wert über die Klassengrenze mit einer Ziffer oder einer 1 Unterschied gilt als Zwilling
//   (4,300 / 4,000, 2,400 / 2,000). Nur die Strichpaare ('stroke') bestätigten etwas mehr (real 68 statt 64, dicht 290
//   statt 279), ließen aber im Angriff "nur der falsche Wert, sicher gelesen" 2,400 / 2,000, 4,300 / 4,000 und
//   21,200 / 21,000 in beide Richtungen falsch bestätigen.
// (Die Zahlen bis hier: Stand vor der Nachprüfung, Zuordnung "irgendwo im Bild". Ab hier Nachprüfung 2026-11-29, strenge
// Zuordnung (Kontakt höchstens 150/60 px neben dem Schild), Erz und Klasse getrennt gezählt, dicht = 832 Paare.)
// - oreStrokeTwins: Bildangriff "nur der Fehler" (3,870 überblendet zu 3,370, 8,540 zu 3,540, 3,885 zu 3,385)
//   bestätigte sonst falsch. Kostet 12 Werte die genaue Bestätigung (3,370/3,870, 3,540/8,540, 15,360/15,300,
//   16,960/16,900 ...), an den Sitzungen dicht 215 -> 200 richtig bestätigte Erz-Paare (15,360 und 16,960).
// - observedFirst 'loose': Liste ohne Wahrheit dicht 17 -> 13, x4 19 -> 16 Paare; Bildangriff Klassen 15 -> 14.
// - absentScope 'exact': Nur ein genau bestätigter Kontakt, der weg ist, nimmt verwandte Werte bloß noch an seiner
//   Stelle (gegen das Wandern der Bestätigung). Für alle Kontakte ('all') kostete es in ROC-Feldern die Klasse (dicht
//   61 -> 57, x4 76 -> 72: viele Schilder auf ,000, der Kontakt riss nach zwei Bildern ohne Pin ab und zählte neu);
//   für die Klasse schützt classDemote (unten), ein wandernder unsicherer Kontakt ist markiert.
// - looseTwins, offFrames/offMs, pinAware, classLooseOre 'any', absentMs: an den Sitzungen ohne Wirkung auf Anzeige
//   und Bestätigung; sie schließen die Fälle der Nachprüfung (bestätigter Kontakt wandert zu einem anderen Schild,
//   Wiederbelebung bringt die Bestätigung an ein anderes Schild, zwei Schilder übereinander verdrängen sich, erstes
//   Bild nur locker ohne Zwillinge, 7,080 nur locker neben 72,000).
// - sameReach 2: Ein Schild sprang beim Drehen 95 px in einem Bild, der Kontakt teilte sich (der bestätigte blieb, ein
//   unsicherer mit demselben Wert kam daneben): dicht 187 -> 200 richtig bestätigte Erz-Paare.
// - classDemote 'any': Eine bestätigte Klasse wird unsicher, sobald am Kontakt ein Erz-Wert auftaucht (wie classCheck
//   sie gar nicht erst bestätigt hätte). Kostet dicht 77 -> 61 Klassen-Paare ('read' wie vorher: 77; 'hint' kostet
//   dasselbe wie 'any'), real und x4 nichts; mit 'read' zog eine bestätigte Klasse im Tracker-Angriff A9 zu einem
//   Erz-Schild 60 px daneben (ein Leser 66,000, locker 6,600) und blieb dort bestätigt. Dafür steht nie ein Erz-Schild
//   bestätigt als Bodenvorkommen/Bergung da, nachdem dort ein Erz gelesen wurde (das schwerere Versehen: ein Erz-Felsen
//   würde übergangen).
// - Verworfen (gemessen): Ein Kontakt, der an derselben Stelle einen bestätigten ersetzt, wird 20 s lang nicht bestätigt
//   (gegen zwei falsche Glyphen, die beide Leser sicher lesen: 16,960 -> 8,360). Kostete dicht 200 -> 188 Erz- und
//   57 -> 49 Klassen-Paare und half im Fall selbst nicht (16,960 hat jetzt den Strich-Zwilling 16,900, ist also nie
//   bestätigt). Dieser Fall bleibt offen (wie vor dem Umbau).
/**
 * Einstellungen des Trackers, die von der Zeilenerkennung abhängen (sonst DEFAULT_TRACKER). confidentLookalikes
 * (BlackHaloOCR): kiloStrokeTwins. Gemessen im Bildangriff Werte auf ,000 mit einer 0/6/8/9 anders (6,000 -> 9,000,
 * 30,000 -> 39,000 ...): BlackHaloOCR bestätigte die Zahl bei 80 % Überblendung falsch (die Klasse stimmte), PaddleOCR
 * nie; docs/research/mining-companion.md, "BlackHaloOCR".
 */
export function trackerOptionsFor(reader: { confidentLookalikes?: boolean }): Partial<TrackerOptions> {
  return reader.confidentLookalikes ? { kiloStrokeTwins: true } : {};
}

export const DEFAULT_TRACKER: TrackerOptions = {
  windowMs: 20_000,
  holdMs: 45_000,
  stuckFrames: 120,
  stuckMs: 120_000,
  stuckGapMs: 3_000,
  stuckCoverage: 0.8,
  minSpreadMs: 800,
  minLooks: 3,
  lookMinMs: 600,
  lookMinBg: 5,
  trackPx: 40,
  trackPxPerS: 150,
  maxAlternatives: 3,
  replaceFrames: 1,
  goneFrames: 2,
  goneMs: 1_000,
  domLooks: 4,
  crossTwins: 'confusable',
  oreStrokeTwins: true,
  kiloStrokeTwins: false,
  observedFirst: 'loose',
  looseTwins: true,
  offFrames: 2,
  offMs: 1_000,
  classLooseOre: 'any',
  pinAware: true,
  sameReach: 2,
  absentMs: 2_000,
  absentScope: 'exact',
  classDemote: 'any',
};

/**
 * Entscheidung des Trackers zu einem Kontakt in einem Bild (Fehlersuche, SignatureTracker.votes(), Dev-Bilder).
 * value: bester Wert des Kontakts (null = Klasse vorn), tier: beste Stufe der Lesungen dieses Bilds am Kontakt ('hint':
 * nur Kandidaten). look/bgDiff/moved/looks: zum besten Wert (neuer Blick?, lookDiff zum ähnlichsten gezählten, Weg des
 * Pins, gezählte Blicke). result: 'confirmed' (jetzt bestätigt), 'shown' (war schon bestätigt), 'uncertain'
 * (angezeigt, unsicher), 'hold' (noch nicht angezeigt: wartet darauf, einen Kontakt an derselben Stelle zu ersetzen),
 * 'ignored' (feste Anzeige). why: bei confirmed 'sure' oder 'looks' (bei der Klasse 'class:sure' / 'class:looks'), sonst
 * warum nicht (SignatureTracker, Regel 3): 'twin:W', 'pair:W', 'cross:W', 'kilo:W', 'rival:W', 'few-looks', 'spread',
 * 'no-firm', 'no-read', 'repeat', 'pending:sN', 'stuck'. cands: die ersten Kandidaten (v Wert, s Beleg, l Blicke,
 * st davon 'strong', h Bilder als Kandidat, tw Zwilling von).
 */
export interface SignatureVote {
  slot: string;
  value: number | null;
  tier: SignatureTier | 'hint' | 'class';
  look?: 'first' | 'new' | 'same' | 'repeat';
  bgDiff?: number | null;
  moved?: number;
  looks?: number;
  result: 'confirmed' | 'shown' | 'uncertain' | 'hold' | 'ignored';
  why?: string;
  /** Werte, die in diesem Bild an diesem Kontakt gelesen (r) oder gemeldet (h) wurden. */
  seen?: string[];
  cands?: { v: number; s: number; l: number; st: number; h: number; tw?: number }[];
  /** Regel 2a: Kontakte, die dieses Bild beendet hat (Kennung und Grund 'replaced'/'gone'). */
  ended?: string[];
}

interface Look {
  t: number;
  tier: SignatureTier;
  look?: SignatureLook;
  /** Lesung 'strong' und sure (Sofort-Weg). */
  sure?: boolean;
}

interface Cand {
  value: number;
  /** Gezählte Blicke mit Lesung beider Leser (im Fenster). */
  looks: Look[];
  /** Bilder, in denen ein Leser allein ihn meldete oder nur die Klasse gelesen wurde (im Fenster). */
  hints: number[];
  /** Bilder mit nur einem lockeren Kandidaten (SignatureHint.loose: nur zum Anzeigen, hält nichts auf). */
  loose: number[];
  /** Letzte Beobachtung (Lesung oder Kandidat), -Infinity = nie (Zwilling). */
  lastT: number;
  /** Nie beobachtet: Zwilling dieses Werts (twinsOf). */
  twinOf?: number;
  /** Bester Wert einer Lesung nur der Klasse (beide Leser sehen ",000", die Zahl ist uneins). */
  kread?: boolean;
}

interface Slot {
  id: string;
  x: number;
  y: number;
  firstSeen: number;
  lastSeen: number;
  hits: number;
  /** Letztes Bild (Nummer ohne Wiederholungen) mit Beobachtung bzw. mit Beobachtung oder Pin. */
  lastFrame: number;
  presentFrame: number;
  /** Zeit der letzten Beobachtung oder des letzten Pins an diesem Kontakt. */
  presentT: number;
  /** Bestätigt: letzte Beobachtung des bestätigten Werts (Klasse: eines Werts auf ,000) und Bilder seither ohne ihn. */
  confSeenT: number;
  offCount: number;
  cands: Map<number, Cand>;
  /** Blicke auf die Klasse (Lesungen auf ,000, auch ohne genauen Wert). */
  classLooks: Look[];
  /** Schon angezeigt (bleibt es bis zum Ende). */
  shown: boolean;
  /** Regel 2a: wartet darauf, diesen Kontakt (Kennung) an derselben Stelle zu ersetzen, und wie oft schon. */
  pendingFor?: string;
  pendingCount: number;
  /** Werte eines Kontakts, mit dem sich dieser an derselben Stelle abwechselt (Wert -> letzte Beobachtung). */
  contested?: Map<number, number>;
  pendingFirm?: boolean;
  confirmed?: { kind: 'exact' | 'class'; value: number | null; why: string; at: number };
  why?: string;
}

/** Beobachtungen eines Bilds an einem Schild (Lesungen und Kandidaten an derselben Stelle). */
interface Group {
  x: number;
  y: number;
  reads: SignatureReading[];
  hints: SignatureHint[];
}

/** Pin und Kontakt/Gruppe an derselben Stelle (px; readSignatures gibt beiden die Mitte des Bereichs). */
const PIN_SAME = 8;

const related = (a: number, b: number) => a === b || conflictingSignatures(a, b) || (isKiloValue(a) && isKiloValue(b));

/**
 * Sammelt Lesungen und Kandidaten über mehrere Bilder zu Kontakten (je Schild einer). Regeln:
 *
 * 1. Anzeigen: Jede Beobachtung an einem Schild mit Pin (Lesung jeder Stufe oder Kandidat eines Lesers allein,
 *    SignatureHint) gehört zu einem Kontakt (Zuordnung: match - gleicher Wert weiter, verwandter nur nah und nie zu einem
 *    weggegangenen Kontakt, nie zu einem, an dessen Stelle noch ein anderer Pin steht) oder legt einen neuen an, der
 *    sofort angezeigt wird, unsicher. Alternativen: alle beobachteten Werte des Kontakts, dazu die bekannten Zwillinge
 *    jedes gelesenen, gemeldeten oder locker gemeldeten Werts (twinsOf: eine 1 mehr/weniger, zwischen Erzen jedes
 *    Strichpaar, über die Klassengrenze jede Ziffer), geordnet: zuerst, was ein Leser im Fenster gelesen oder gemeldet
 *    hat, dann locker Gemeldetes, dann ungesehene Zwillinge, je nach Beleg; alle Werte auf ,000 als ein Eintrag
 *    (Klasse). Kandidaten verschwinden nicht, solange der Kontakt lebt (nur ihr Beleg läuft nach windowMs ab).
 * 2. Ende: (a) Ganz andere Signatur: an derselben Stelle (trackPx) ein Wert, der mit keinem Kandidaten verwandt ist, in
 *    replaceFrames Bildern ohne Beobachtung des Kontakts (oder einmal als Lesung beider Leser) - der neue Kontakt
 *    ersetzt den alten. Oder der Kontakt ist weg (goneFrames Bilder weder Lesung noch Pin an seiner Stelle, goneMs) und
 *    ein neuer, nicht verwandter Kontakt wird angezeigt, der erst danach aufgetaucht ist (Schiff gedreht). Mehrere
 *    Schilder im Bild: Jeder Kontakt wird nur über seine eigene Stelle beendet; einer, dessen Schild noch einen Pin
 *    zeigt, bleibt; zwei Schilder übereinander (Pins beide da) ersetzen sich nicht. (b) Bestätigt: dann bleibt er
 *    bestätigt bis (a) oder (c), außer er wird wieder unsicher: beide Leser lesen hier einen widersprechenden Wert,
 *    ein Leser meldet einen systematischen Zwilling, bei der Klasse taucht ein Erz-Wert auf (recheck), oder der
 *    bestätigte Wert (die Klasse: ein Wert auf ,000) kommt offFrames Bilder und offMs lang nicht mehr vor, nur andere
 *    (offCheck; sonst hielte ein verwandter Kandidat eines Lesers allein den Kontakt bestätigt am Leben). Bestätigt wird
 *    nur ein Wert, der im selben Bild beobachtet wurde. (c) Notablauf holdMs nach der letzten Beobachtung (Zeit des
 *    Trackers, läuft nie rückwärts: mono).
 *    Ein nach (a) beendeter Kontakt bleibt holdMs lang im Hintergrund: Kommt an seiner Stelle ein Wert, der mit einem
 *    seiner Werte gleich oder verwechselbar ist, lebt er mit Beleg wieder auf, bestätigt nur, wenn der bestätigte Wert
 *    selbst wiederkommt (eine einzelne Fehllesung
 *    beider Leser hatte ihn ersetzt; an den Sitzungen, gemessen am Zwischenstand: dicht 294 statt 225 richtig
 *    bestätigte Paare, x4 280 statt 220).
 *    Ein lockerer Kandidat auf ,000 allein verbindet dabei nie (Satz 6: vage "8,000" an einem Schild 89,080 holte sonst
 *    einen bestätigten Kontakt Bodenvorkommen/Bergung her). Wechseln sich zwei Kontakte so an derselben Stelle ab (A, B,
 *    wieder A), halten die Werte des anderen aus der anderen Klasse die Bestätigung windowMs lang auf (contested).
 * 3. Bestätigen (Wert v des Kontakts):
 *    - Beleg wie im Mehrbild-Prinzip: eine Lesung 'strong' und sure, oder minLooks verschiedene Blicke (minSpreadMs, einer
 *      'firm' oder besser) - jetzt je Kontakt gezählt.
 *    - Kein bekannter Zwilling (twinsOf): Ein in jedem Bild gleicher Glyphen-Fehler (verblasste/abgeschnittene 1, Strich
 *      vor der Zahl, 8/6, 5/6, ein Strich, der aus 9/8/6 eine 0 macht und damit Erz zu ,000) ergäbe genau dieses Bild,
 *      ohne dass der wahre Wert je auftaucht. Solche Werte (17,080 / 7,080, 12,900 / 12,000 ...) bleiben immer
 *      unsicher, mit dem Zwilling als Alternative.
 *    - Kein Gegenkandidat im Fenster: Ein anderer beobachteter Wert hält auf, wenn er über die Klassengrenze geht
 *      ('cross'), ein systematisches Paar bildet ('pair'), beide auf ,000 enden ('kilo': die Zahl bleibt offen, die
 *      Klasse nicht) - oder, Erz gegen Erz, wenn v ihn nicht klar übertrifft (Übergewicht, domLooks).
 *    Klasse (Werte auf ,000): Beleg über alle Werte auf ,000 des Kontakts zusammen (4,000 und 14,000 sind dieselbe
 *    Aussage), aufgehalten nur von Erz-Werten (gelesen, gemeldet, locker gemeldet oder als Erz-Zwilling eines Werts auf
 *    ,000) - ,000 gegen ,000 hält die Klasse nie auf.
 *    Die Zahl einer Klasse wird nur gezeigt, wenn sie selbst nach den Regeln oben bestätigt ist.
 */
export class SignatureTracker {
  private slots: Slot[] = [];
  /**
   * Beendete Kontakte (Regel 2a), noch holdMs nach ihrer letzten Beobachtung: Kommt an ihrer Stelle ein verwandter Wert
   * wieder (eine einzelne Fehllesung hatte ihn ersetzt, oder das Schild war kurz verdeckt), lebt der Kontakt mit seinem
   * Beleg und seiner Bestätigung wieder auf, statt von vorn zu zählen.
   */
  private retired: Slot[] = [];
  private seq = 0;
  /** Bildnummer ohne Wiederholungen. */
  private frame = 0;
  private stuck = new Map<string, { since: number; lastSeen: number; lastFrame: number; firstFrame: number; hits: number }>();
  private ignored = new Set<string>();
  private lastVotes: SignatureVote[] = [];
  /** Zeit des laufenden add (für confirmed.at). */
  private now = 0;
  private twinCache = new Map<number, number[]>();
  /** mono(): Versatz nach einem Rücksprung der Uhr und letzte Zeit. */
  private skew = 0;
  private lastT = -Infinity;
  private knownMemo = new Map<number, boolean>();
  private opts: TrackerOptions;

  /** opts: fehlende Werte aus DEFAULT_TRACKER. */
  constructor(
    private readonly isKnown: (value: number) => boolean,
    opts: Partial<TrackerOptions> = {},
  ) {
    this.opts = { ...DEFAULT_TRACKER, ...opts };
  }

  /**
   * Bekannte Zwillinge von v: Werte, die ein in jedem Bild gleicher Glyphen-Fehler aus v machen würde (oder umgekehrt):
   * eine 1 mehr/weniger; 8/6 oder 5/6 an einer Stelle; über die Klassengrenze (Erz gegen ,000) jede Ziffer
   * (crossTwins 'confusable': 4,300 / 4,000, 12,900 / 12,000; mit 'stroke' nur 8/0, 9/0, 6/0); dazu Doppelfehler aus der
   * 1 und 8/6, 5/6 (14,160 -> 4,180) bzw. aus der 1 und einem Strich zu 0 über die Klassengrenze (17,080 / 117,000).
   * Andere Doppelfehler (17,200 / 117,000: 1 und 2 -> 0) nicht; die halten nur auf, wenn sie gelesen oder gemeldet
   * werden. Gemessen an den 322 Werten: 30 von 122 Werten außerhalb ,000 haben einen Zwilling (10 einen Erz- oder
   * Wrack-Zwilling, 21 einen auf ,000), 22 von 200 Werten auf ,000 einen Erz-Zwilling (2,000 / 2,400, 3,000 / 3,600 ...);
   * 47 Werte auf ,000 haben gar keinen (nur deren Zahl kann bestätigt werden).
   */
  twinsOf(v: number): number[] {
    let r = this.twinCache.get(v);
    if (!r) {
      const out = new Set<number>();
      for (const w of oneTwinsCached(v)) if (this.known(w)) out.add(w);
      const s = String(v);
      const stroke = isKiloValue(v) ? this.opts.kiloStrokeTwins : this.opts.oreStrokeTwins;
      for (let i = 0; i < s.length; i++) {
        for (const d of '0123456789') {
          if (d === s[i] || (i === 0 && d === '0')) continue;
          const w = Number(s.slice(0, i) + d + s.slice(i + 1));
          if (!this.known(w)) continue;
          const pair = s[i] + d;
          const cross = isKiloValue(w) !== isKiloValue(v);
          if (cross ? this.opts.crossTwins === 'confusable' || AUTO_CROSS.has(pair) : (stroke ? STROKE_PAIRS : AUTO_PAIRS).has(pair)) out.add(w);
        }
      }
      // Doppelfehler aus der 1 und einem Strich (14,160 ohne 1 und 6 -> 8: 4,180), in beide Richtungen
      for (const t of oneTwinsCached(v)) {
        const ts = String(t);
        for (let i = 0; i < ts.length; i++) {
          for (const d of '0123456789') {
            if (d === ts[i] || (i === 0 && d === '0')) continue;
            const w = Number(ts.slice(0, i) + d + ts.slice(i + 1));
            if (w === v || !this.known(w)) continue;
            if (AUTO_PAIRS.has(ts[i] + d) || (AUTO_CROSS.has(ts[i] + d) && isKiloValue(w) !== isKiloValue(v))) out.add(w);
          }
        }
      }
      r = [...out].sort((a, b) => a - b);
      this.twinCache.set(v, r);
    }
    return r;
  }

  /** Hat v einen bekannten Zwilling mit einer 1 mehr oder weniger? */
  hasOneTwin(v: number): boolean {
    return oneTwinsCached(v).some((w) => this.known(w));
  }

  /** isKnown mit Merker (twinsOf fragt je Wert einige hundert Nachbarn; matchSignature ist nicht billig). */
  private known(v: number): boolean {
    let k = this.knownMemo.get(v);
    if (k === undefined) {
      k = this.isKnown(v);
      if (this.knownMemo.size > 50_000) this.knownMemo.clear();
      this.knownMemo.set(v, k);
    }
    return k;
  }

  /** Entscheidungen des letzten add je Kontakt (Fehlersuche, Dev-Bilder). */
  votes(): SignatureVote[] {
    return this.lastVotes;
  }

  /**
   * Lesungen und Kandidaten eines Bilds hinzufügen. Gibt true zurück, wenn sich die Anzeige geändert haben kann.
   * repeat: Das Bild ist bitgleich zum vorigen (list/hints = dessen). Hält Kontakte fest (zuletzt gesehen), zählt aber
   * nicht als weiteres Bild. hints: Kandidaten eines Lesers allein (readSignatures, options.hints). pins: Schilder mit Pin
   * in diesem Bild (options.pins; ohne sie gilt ein Kontakt ohne Beobachtung als nicht da).
   */
  add(list: SignatureReading[], now: number, repeat = false, hints: readonly SignatureHint[] = [], pins: readonly SignaturePin[] = []): boolean {
    now = this.mono(now);
    let changed = this.expire(now);
    this.now = now;
    const o = this.opts;
    const votes: SignatureVote[] = [];
    this.lastVotes = votes;
    const frame = repeat ? this.frame : ++this.frame;
    // Feste Anzeigen (gleicher Wert an fast gleicher Stelle sehr lange): ignorieren, mit ihren Kandidaten
    const key = (v: number, x: number, y: number) => `${v}@${Math.round(x / 6)}:${Math.round(y / 6)}`;
    const reads: SignatureReading[] = [];
    for (const r of list) {
      const k = key(r.value, r.x, r.y);
      if (this.ignored.has(k)) {
        votes.push({ slot: '', value: r.value, tier: r.tier ?? 'strong', result: 'ignored', why: 'stuck' });
        continue;
      }
      if (!repeat && this.stuckStep(k, now, frame)) {
        this.ignored.add(k);
        this.stuck.delete(k);
        const before = this.slots.length;
        this.slots = this.slots.filter((s) => !(s.cands.has(r.value) && Math.hypot(s.x - r.x, s.y - r.y) <= o.trackPx));
        if (this.slots.length !== before) changed = true;
        votes.push({ slot: '', value: r.value, tier: r.tier ?? 'strong', result: 'ignored', why: 'stuck' });
        continue;
      }
      reads.push(r);
    }
    const hs = hints.filter((h) => !this.ignored.has(key(h.value, h.x, h.y)));
    const groups = groupObservations(reads, hs);
    if (repeat) {
      // Wiederholung: nur festhalten
      for (const g of groups) {
        const s = this.match(g, now, new Set(), pins);
        if (!s) continue;
        s.lastSeen = now;
        votes.push({ slot: s.id, value: this.leader(s), tier: bestTier(g), look: 'repeat', result: s.confirmed ? 'shown' : s.shown ? 'uncertain' : 'hold', why: 'repeat' });
      }
      return changed || groups.length > 0;
    }
    const used = new Set<Slot>();
    const touched: { s: Slot; g: Group; lk?: LookResult & { value: number } }[] = [];
    // Gruppen mit Lesung zuerst (sie sind die stärkere Aussage über die Stelle)
    groups.sort((a, b) => b.reads.length - a.reads.length);
    for (const g of groups) {
      let s = this.match(g, now, used, pins);
      const back = s ? undefined : this.match(g, now, used, pins, this.retired);
      if (back) {
        this.retired = this.retired.filter((x) => x !== back);
        this.slots.push(back);
        back.pendingFor = undefined;
        back.pendingCount = 0;
        back.pendingFirm = false;
        s = back;
        // Die Bestätigung lebt nur mit, wenn der bestätigte Wert selbst wiederkommt (sonst brächte ein verwandter Wert
        // eines anderen Schilds sie zurück)
        if (back.confirmed && !this.holds(back.confirmed, g)) {
          back.confirmed = undefined;
          back.why = 'revived';
        } else if (back.confirmed) {
          back.confSeenT = now;
          back.offCount = 0;
        }
        const rival = this.slots.find((u) => u !== back && !used.has(u) && !u.pendingFor && Math.hypot(u.x - g.x, u.y - g.y) <= o.trackPx && !this.ownPin(u, g, pins));
        if (rival) {
          back.pendingFor = rival.id;
          // Hin und her an derselben Stelle (A, dann B, dann wieder A): Beide Werte werden an diesem Schild gelesen. Die
          // Werte des anderen halten die Bestätigung windowMs lang auf (contested), sonst sammelte jeder Kontakt über
          // seine Wiederbelebungen Blicke, während der andere dazwischen gelesen wird.
          back.contested = new Map(back.contested);
          for (const c of rival.cands.values()) if (c.twinOf === undefined && (c.looks.length || c.hints.length)) back.contested.set(c.value, c.lastT);
        }
      }
      if (!s) {
        s = this.newSlot(g, now);
        // Regel 2a: an derselben Stelle steht ein Kontakt mit lauter nicht verwandten Werten
        const rival = this.slots.find((u) => u !== s && !used.has(u) && !u.pendingFor && Math.hypot(u.x - g.x, u.y - g.y) <= o.trackPx && !this.ownPin(u, g, pins));
        if (rival) s.pendingFor = rival.id;
      }
      used.add(s);
      const lk = this.observe(s, g, now, frame);
      touched.push({ s, g, lk });
    }
    // Pins: Schild noch da (auch ohne Lesung)
    for (const s of this.slots) {
      if (used.has(s)) continue;
      if (pins.some((p) => Math.hypot(p.x - s.x, p.y - s.y) <= o.trackPx)) {
        s.presentFrame = frame;
        s.presentT = now;
      }
    }
    const ended: string[] = [];
    // Regel 2a, gleiche Stelle
    for (const { s, g } of touched) {
      if (!s.pendingFor) continue;
      const u = this.slots.find((x) => x.id === s.pendingFor);
      if (!u || u.lastFrame === frame || this.ownPin(u, g, pins)) {
        // ersetzter Kontakt ist schon weg, oder beide Schilder sind gleichzeitig zu sehen (beide gelesen, oder ein Pin
        // steht noch an der Stelle des alten): beide bleiben
        s.pendingFor = undefined;
        continue;
      }
      // eine Lesung beider Leser ersetzt sofort, sonst replaceFrames Bilder, davon mindestens eins mit mehr als lockeren
      // Kandidaten (die allein ersetzen nichts)
      s.pendingCount = g.reads.some((r) => r.exact !== false) ? o.replaceFrames : s.pendingCount + 1;
      if (g.reads.length || g.hints.some((h) => !h.loose)) s.pendingFirm = true;
      if (s.pendingCount >= o.replaceFrames && s.pendingFirm) {
        ended.push(`${u.id}:replaced`);
        this.retire(u);
        s.pendingFor = undefined;
        changed = true;
      }
    }
    // Anzeigen und Bestätigen
    for (const t of touched) {
      const { s } = t;
      if (!this.slots.includes(s)) continue;
      if (!s.pendingFor && !s.shown) {
        s.shown = true;
        changed = true;
      }
      if (s.confirmed && this.offCheck(s, t.g, now)) changed = true;
      if (s.confirmed && this.recheck(s)) changed = true;
      if (!s.confirmed || (s.confirmed.kind === 'class' && s.confirmed.value === null)) if (this.decide(s)) changed = true;
    }
    // Regel 2a, verschwunden: weg (kein Pin, keine Beobachtung) und ein neuer, nicht verwandter Kontakt erscheint
    const fresh = touched.filter((t) => t.s.shown && this.slots.includes(t.s)).map((t) => t.s);
    for (const s of [...this.slots]) {
      if (used.has(s) || !s.shown) continue;
      if (frame - s.presentFrame < o.goneFrames || now - s.lastSeen < o.goneMs) continue;
      const n = fresh.find((f) => f.firstSeen > s.lastSeen && !this.relatedSlots(f, s));
      if (n) {
        ended.push(`${s.id}:gone`);
        this.retire(s);
        changed = true;
      }
    }
    for (const { s, g, lk } of touched) {
      if (!this.slots.includes(s)) continue;
      const lead = this.leader(s);
      const leadCand = lead === null ? undefined : s.cands.get(lead);
      votes.push({
        slot: s.id,
        value: lead,
        tier: bestTier(g),
        ...(lk && lk.value === lead ? { look: lk.state, bgDiff: lk.bgDiff, moved: lk.moved } : {}),
        looks: leadCand?.looks.length ?? 0,
        result: s.confirmed ? (s.confirmed.why.startsWith('now:') ? 'confirmed' : 'shown') : s.shown ? 'uncertain' : 'hold',
        why: s.confirmed ? s.confirmed.why.replace(/^now:/, '') : s.pendingFor ? `pending:${s.pendingFor}` : s.why,
        seen: [...g.reads.map((r) => `r${r.value}${r.exact === false ? 'k' : (r.tier ?? 's')[0]}`), ...[...new Set(g.hints.map((h) => h.value))].map((v) => `h${v}`)],
        cands: this.ranked(s)
          .slice(0, 6)
          .map((c) => ({ v: c.value, s: round1(this.score(s, c)), l: c.looks.length, st: c.looks.filter((l) => l.tier === 'strong').length, h: c.hints.length, ...(c.twinOf !== undefined ? { tw: c.twinOf } : {}) })),
        ...(ended.length ? { ended } : {}),
      });
      if (s.confirmed?.why.startsWith('now:')) s.confirmed.why = s.confirmed.why.slice(4);
    }
    if (ended.length && !touched.length) votes.push({ slot: '', value: null, tier: 'hint', result: 'hold', ended });
    for (const [k, run] of this.stuck) if (this.gapEnds(run, now, frame)) this.stuck.delete(k);
    return changed || touched.length > 0;
  }

  /**
   * Nächster Kontakt in Reichweite mit einem verwandten Wert (noch nicht in diesem Bild belegt). Reichweite: derselbe
   * Wert sameReach * trackPx + trackPxPerS * Sekunden seit der letzten Beobachtung (ein Schild springt beim Drehen bis
   * etwa 95 px je Bild); ein nur verwandter Wert (verwechselbar) trackPx + trackPxPerS * Sekunden, aber nur trackPx, wenn
   * der Kontakt weg ist (absent: sonst holte ein verwechselbarer Wert eines anderen Schilds, Sekunden später irgendwo im
   * Band, den alten Kontakt samt Bestätigung zu sich). Ein Kontakt, an dessen Stelle noch ein anderer Pin steht als der
   * der Gruppe (ownPin, näher an ihm als die Gruppe), ist ein anderes Schild und nimmt die Gruppe nicht.
   */
  private match(g: Group, now: number, used: Set<Slot>, pins: readonly SignaturePin[], among: Slot[] = this.slots): Slot | undefined {
    const o = this.opts;
    const firmObs = firmValues(g);
    // ein lockerer Kandidat auf ,000 verbindet nie (sonst holt jede vage "8,000" an einem fremden Schild einen
    // bestätigten Kontakt Bodenvorkommen/Bergung her: Satz 6, 89,080)
    const values = groupValues(g).filter((v) => !isKiloValue(v) || firmObs.includes(v));
    let best: Slot | undefined;
    let bestDist = Infinity;
    for (const s of among) {
      if (used.has(s)) continue;
      const dist = Math.hypot(g.x - s.x, g.y - s.y);
      if (dist >= bestDist) continue;
      const grow = (o.trackPxPerS * Math.max(0, now - s.lastSeen)) / 1000;
      // verwandt mit einem beobachteten Wert (nicht mit einem Zwilling: der ist nie gesehen)
      const obs = [...s.cands.values()].filter((c) => c.twinOf === undefined).map((c) => c.value);
      const same = values.some((v) => obs.includes(v));
      const near = values.some((v) => obs.some((c) => conflictingSignatures(v, c)));
      const away = (o.absentScope === 'all' || (o.absentScope === 'exact' && s.confirmed?.kind === 'exact') || (o.absentScope === 'confirmed' && !!s.confirmed)) && this.absent(s, now);
      let ok = (same && dist <= o.sameReach * o.trackPx + grow) || (near && dist <= o.trackPx + (away ? 0 : grow));
      // die schwache Verwandtschaft (beide auf ,000; ROC-Felder: viele Schilder auf ,000 nebeneinander) nur mit mehr als
      // lockeren Kandidaten, höchstens 2 trackPx weit, nicht für einen weggegangenen Kontakt; einen beendeten Kontakt
      // (Wiederbelebung) holt nur eine starke zurück (gleich oder verwechselbar)
      if (!ok && among === this.slots && !away && dist <= 2 * o.trackPx && firmObs.some((v) => isKiloValue(v) && obs.some((c) => isKiloValue(c)))) ok = true;
      if (!ok) continue;
      if (o.pinAware && pins.some((p) => Math.hypot(p.x - s.x, p.y - s.y) + PIN_SAME < dist && Math.hypot(p.x - g.x, p.y - g.y) > PIN_SAME)) continue;
      best = s;
      bestDist = dist;
    }
    return best;
  }

  /** Weg (für die Zuordnung): goneFrames Bilder ohne Beobachtung und Pin an ihm, oder absentMs lang nichts. */
  private absent(s: Slot, now: number): boolean {
    return this.frame - 1 - s.presentFrame >= this.opts.goneFrames || now - s.presentT >= this.opts.absentMs;
  }

  /** Steht in diesem Bild noch ein Pin an der Stelle von u, der nicht der der Gruppe g ist (u ist dann noch da)? */
  private ownPin(u: Slot, g: Group, pins: readonly SignaturePin[]): boolean {
    return this.opts.pinAware && pins.some((p) => Math.hypot(p.x - u.x, p.y - u.y) <= PIN_SAME && Math.hypot(p.x - g.x, p.y - g.y) > PIN_SAME);
  }

  /** Enthält die Gruppe den bestätigten Wert (Klasse: einen Wert auf ,000, gelesen oder nicht locker gemeldet)? */
  private holds(cf: NonNullable<Slot['confirmed']>, g: Group): boolean {
    return cf.kind === 'exact' ? groupValues(g).includes(cf.value!) : firmValues(g).some(isKiloValue);
  }

  /**
   * Bestätigt, aber an diesem Kontakt nur noch andere Werte (offFrames Bilder mit Beobachtungen und offMs lang ohne den
   * bestätigten): wieder unsicher. true: geändert.
   */
  private offCheck(s: Slot, g: Group, now: number): boolean {
    const cf = s.confirmed!;
    if (this.holds(cf, g)) {
      s.confSeenT = now;
      s.offCount = 0;
      return false;
    }
    s.offCount++;
    if (s.offCount < this.opts.offFrames || now - s.confSeenT < this.opts.offMs) return false;
    s.confirmed = undefined;
    s.why = `off:${cf.kind === 'exact' ? cf.value : 'klasse'}`;
    return true;
  }

  private newSlot(g: Group, now: number): Slot {
    const s: Slot = { id: `s${++this.seq}`, x: g.x, y: g.y, firstSeen: now, lastSeen: now, hits: 0, lastFrame: 0, presentFrame: 0, presentT: now, confSeenT: now, offCount: 0, cands: new Map(), classLooks: [], shown: false, pendingCount: 0 };
    this.slots.push(s);
    return s;
  }

  private cand(s: Slot, v: number): Cand {
    let c = s.cands.get(v);
    if (!c) s.cands.set(v, (c = { value: v, looks: [], hints: [], loose: [], lastT: -Infinity }));
    return c;
  }

  /** Beobachtungen eines Bilds am Kontakt verbuchen. Gibt den Blick des ersten gelesenen Werts zurück (Fehlersuche). */
  private observe(s: Slot, g: Group, now: number, frame: number): (LookResult & { value: number }) | undefined {
    s.x = g.x;
    s.y = g.y;
    s.lastSeen = now;
    s.lastFrame = frame;
    s.presentFrame = frame;
    s.presentT = now;
    s.hits++;
    let first: (LookResult & { value: number }) | undefined;
    for (const r of g.reads) {
      const tier: SignatureTier = r.tier ?? 'strong';
      const c = this.cand(s, r.value);
      c.lastT = now;
      c.twinOf = undefined;
      if (r.exact === false) {
        c.kread = true;
        if (c.hints[c.hints.length - 1] !== now) c.hints.push(now);
      } else {
        const lk = countLook(c.looks, { t: now, tier, look: r.look, sure: tier === 'strong' && r.sure === true }, this.opts);
        first ??= { value: r.value, ...lk };
      }
      // Klasse: Stufe der Lesung der Klasse (readSignatures), sonst (Lesung von außen) die des Werts
      if (isKiloValue(r.value)) {
        const kTier = r.kilo !== undefined ? r.kilo : r.exact === false ? null : tier;
        if (kTier) countLook(s.classLooks, { t: now, tier: kTier, look: r.look, sure: kTier === 'strong' && (r.kiloSure ?? r.sure) === true }, this.opts);
      }
      this.addTwins(s, r.value);
    }
    for (const h of g.hints) {
      const c = this.cand(s, h.value);
      c.lastT = now;
      c.twinOf = undefined;
      const list = h.loose ? c.loose : c.hints;
      if (list[list.length - 1] !== now) list.push(now);
      // auch zum Kandidaten eines Lesers allein und zu lockeren die ungesehenen Zwillinge (die Liste soll die Wahrheit
      // enthalten; sie halten nichts auf, nur die Erz-Zwillinge von Werten auf ,000 die Klasse, siehe classCheck)
      if (!h.loose || isKiloValue(h.value) || this.opts.looseTwins) this.addTwins(s, h.value);
    }
    return first;
  }

  /** Ungesehene Zwillinge von v als Alternativen (twinsOf). */
  private addTwins(s: Slot, v: number) {
    for (const w of this.twinsOf(v)) if (!s.cands.has(w)) s.cands.set(w, { value: w, looks: [], hints: [], loose: [], lastT: -Infinity, twinOf: v });
  }

  /** Beleg eines Kandidaten im Fenster (Zwilling: halber Beleg seiner Quelle). */
  private score(s: Slot, c: Cand): number {
    if (c.twinOf !== undefined) {
      const src = s.cands.get(c.twinOf);
      return src && src.twinOf === undefined ? 0.5 * this.score(s, src) : 0;
    }
    let x = c.hints.length + 0.5 * c.loose.length;
    for (const l of c.looks) x += TIER_SCORE[l.tier];
    return x;
  }

  /** Kandidaten nach Beleg (beobachtete vor Zwillingen bei Gleichstand, dann nach Wert). */
  private ranked(s: Slot): Cand[] {
    return [...s.cands.values()].sort((a, b) => this.score(s, b) - this.score(s, a) || Number(a.twinOf !== undefined) - Number(b.twinOf !== undefined) || a.value - b.value);
  }

  /** Bester Wert (null: die Klasse liegt vorn). */
  private leader(s: Slot): number | null {
    const alt = this.alternatives(s)[0];
    return alt ? alt.value : null;
  }

  /** Alternativen (Klasse zusammengefasst), nach Beleg. */
  private alternatives(s: Slot): LiveAlternative[] {
    const out: LiveAlternative[] = [];
    let cls: LiveAlternative | null = null;
    let twinMax = 0;
    const rank: Record<LiveAlternative['seen'], number> = { read: 3, hint: 2, twin: 1 };
    // im Fenster gelesen oder (nicht locker) gemeldet
    // ('loose': danach die locker gemeldeten, dann erst die ungesehenen Zwillinge)
    const obsRank = new Map<number, number>();
    let clsObs = 2;
    for (const c of s.cands.values()) {
      if (c.twinOf !== undefined) continue;
      const r = c.looks.length || c.hints.length ? 0 : c.loose.length && this.opts.observedFirst === 'loose' ? 1 : 2;
      obsRank.set(c.value, r);
      if (isKiloValue(c.value)) clsObs = Math.min(clsObs, r);
    }
    for (const c of this.ranked(s)) {
      const seen: LiveAlternative['seen'] = c.twinOf !== undefined ? 'twin' : c.looks.length ? 'read' : 'hint';
      // ein Kandidat ohne Beleg im Fenster und ohne Lesung (nur früher einmal locker gemeldet) bleibt in der Liste, hinten
      const score = this.score(s, c);
      if (isKiloValue(c.value)) {
        if (!cls) {
          cls = { value: null, values: [], seen, score: 0 };
          out.push(cls);
        }
        // Beleg der Klasse: Summe der beobachteten Werte, von den Zwillingen nur der stärkste (sonst stünde eine Klasse
        // aus lauter ungesehenen Zwillingen vor einem tatsächlich gemeldeten Erz)
        if (seen !== 'twin') {
          cls.values!.push(c.value);
          cls.score += score;
        } else twinMax = Math.max(twinMax, score);
        if (rank[seen] > rank[cls.seen]) cls.seen = seen;
      } else out.push({ value: c.value, seen, score });
    }
    if (cls) {
      cls.score += twinMax;
      cls.values!.sort((a, b) => a - b);
    }
    for (const a of out) a.score = round1(a.score);
    // observedFirst: gelesene/gemeldete (Beleg im Fenster) vor ungesehenen Zwillingen und lockeren Kandidaten
    if (this.opts.observedFirst) {
      const obsKey = (a: LiveAlternative) => (a.value === null ? clsObs : (obsRank.get(a.value) ?? 2));
      return out.sort((a, b) => obsKey(a) - obsKey(b) || b.score - a.score || rank[b.seen] - rank[a.seen]);
    }
    return out.sort((a, b) => b.score - a.score || rank[b.seen] - rank[a.seen]);
  }

  private relatedSlots(a: Slot, b: Slot): boolean {
    for (const x of a.cands.values()) for (const y of b.cands.values()) if (x.twinOf === undefined && y.twinOf === undefined && related(x.value, y.value)) return true;
    return false;
  }

  /** Bestätigen versuchen (Regel 3). true: bestätigt. */
  private decide(s: Slot): boolean {
    // im Fenster beobachtet (lockere Kandidaten zählen hier nicht: sie halten nichts auf)
    const live = [...s.cands.values()].filter((c) => c.twinOf === undefined && (c.looks.length || c.hints.length));
    // Klasse schon bestätigt: nur noch ihre Zahl. Bestätigt wird nur ein Wert, der in diesem Bild an diesem Kontakt
    // beobachtet wurde (nach "off" oder einer Wiederbelebung ohne den Wert bestätigte sonst der alte Beleg sofort wieder)
    const withReads = live.filter((c) => c.looks.length && (!s.confirmed || isKiloValue(c.value))).sort((a, b) => this.score(s, b) - this.score(s, a));
    let why: string | undefined;
    for (const c of withReads) {
      const r = c.lastT === this.now ? this.exactCheck(s, c, live) : 'not-now';
      if (r === 'sure' || r === 'looks') {
        s.confirmed = { kind: isKiloValue(c.value) ? 'class' : 'exact', value: c.value, why: `now:${r}`, at: this.now };
        s.why = undefined;
        s.confSeenT = this.now;
        s.offCount = 0;
        return true;
      }
      why ??= r;
    }
    if (!withReads.length) why = 'no-read';
    // nach "off" oder einer Wiederbelebung ohne den bestätigten Wert sagt der alte Grund mehr als "nicht in diesem Bild"
    if (why === 'not-now' && s.why && /^(revived|off:)/.test(s.why)) why = s.why;
    // Klasse
    if (!s.confirmed && live.some((c) => isKiloValue(c.value))) {
      const r = live.some((c) => isKiloValue(c.value) && c.lastT === this.now) ? this.classCheck(s, live) : 'not-now';
      if (r === 'sure' || r === 'looks') {
        s.confirmed = { kind: 'class', value: null, why: `now:class:${r}`, at: this.now };
        s.why = undefined;
        s.confSeenT = this.now;
        s.offCount = 0;
        return true;
      }
      // Ist die Klasse vorn, sagt ihr Grund mehr
      if (this.leader(s) === null) why = `class:${r}`;
    }
    s.why = why;
    return false;
  }

  /**
   * Bestätigt, und dann lesen beide Leser hier etwas, das dagegen spricht (Regel 2b, Ausnahme): wieder unsicher. Gegen
   * einen Erz-Wert v: ein gelesener Wert, der mit v verwechselbar ist oder über die Klassengrenze geht, oder ein
   * systematischer Zwilling (systematicPair) schon als Kandidat eines Lesers; gegen die Klasse: ein gelesener Erz-Wert;
   * gegen die Zahl einer Klasse: ein anderer Wert auf ,000, auch als Kandidat (dann bleibt nur die Klasse). Sonstige
   * Kandidaten eines Lesers allein nehmen nichts zurück. true: geändert.
   */
  private recheck(s: Slot): boolean {
    const cf = s.confirmed!;
    const after = [...s.cands.values()].filter((c) => c.looks.some((l) => l.t > cf.at));
    if (cf.kind === 'exact') {
      const v = cf.value!;
      // ein systematisches Paar (Zwilling) genügt schon als Kandidat eines Lesers (14,160 nach 4,180)
      const hinted = [...s.cands.values()].filter((c) => c.twinOf === undefined && c.hints.some((t) => t > cf.at) && systematicPair(c.value, v));
      const w = [...after, ...hinted].find((c) => c.value !== v && (conflictingSignatures(c.value, v) || isKiloValue(c.value) !== isKiloValue(v)));
      if (!w) return false;
      s.confirmed = undefined;
      s.why = `demoted:${w.value}`;
      return true;
    }
    // gegen die Klasse: ein Erz-Wert danach (classDemote: gelesen; 'hint' auch gemeldet; 'any' auch locker gemeldet)
    const dm = this.opts.classDemote;
    const ore =
      after.find((c) => !isKiloValue(c.value)) ??
      (dm === 'read' ? undefined : [...s.cands.values()].find((c) => c.twinOf === undefined && !isKiloValue(c.value) && (c.hints.some((t) => t > cf.at) || (dm === 'any' && c.loose.some((t) => t > cf.at)))));
    if (ore) {
      s.confirmed = undefined;
      s.why = `demoted:${ore.value}`;
      return true;
    }
    // die Zahl: schon ein anderer Wert auf ,000 als Kandidat danach genügt (die Klasse bleibt)
    if (cf.value !== null && [...s.cands.values()].some((c) => c.value !== cf.value && isKiloValue(c.value) && (c.lastT > cf.at || c.looks.some((l) => l.t > cf.at)))) {
      cf.value = null;
      return true;
    }
    return false;
  }

  /** Genauer Wert c: 'sure' / 'looks' (bestätigt) oder der Grund dagegen. */
  private exactCheck(s: Slot, c: Cand, live: Cand[]): string {
    const o = this.opts;
    const twin = this.twinsOf(c.value)[0];
    if (twin !== undefined) return `twin:${twin}`;
    const cont = this.contestedBy(s, isKiloValue(c.value));
    if (cont !== undefined) return `contested:${cont}`;
    // ein Wert auf ,000: alles, was die Klasse aufhält, hält auch ihn auf (ein Erz am Kontakt, auch nicht verwechselbar)
    if (isKiloValue(c.value)) {
      const b = this.classBlock(s, live);
      if (b !== undefined) return `class:${b}`;
    }
    for (const w of live) {
      if (w === c) continue;
      // die Zahl einer Klasse: jeder andere Wert auf ,000 am Kontakt hält sie auf (Leser uneins über die Zahl)
      if (isKiloValue(c.value) && isKiloValue(w.value)) return `kilo:${w.value}`;
      // sonst nur verwechselbare Werte (wie bisher); ein ferner Wert auf ,000 nimmt einem Erz nichts weg
      if (!conflictingSignatures(c.value, w.value)) continue;
      if (isKiloValue(w.value) !== isKiloValue(c.value)) return `cross:${w.value}`;
      if (systematicPair(c.value, w.value)) return `pair:${w.value}`;
      if (!this.dominated(c, w)) return `rival:${w.value}`;
    }
    return evidence(c.looks, o);
  }

  /** Klasse: 'sure' / 'looks' oder der Grund dagegen. */
  /**
   * Wert eines Kontakts, mit dem sich dieser an derselben Stelle abwechselt, aus der anderen Klasse als kilo (Erz gegen
   * ,000), noch im Fenster (sonst undefined). Nur über die Klassengrenze: auch innerhalb der Klasse kostete es an den
   * Sitzungen ein Zehntel der Bestätigungen (x4 244 statt 264).
   */
  private contestedBy(s: Slot, kilo: boolean): number | undefined {
    if (!s.contested) return undefined;
    for (const [v, t] of s.contested) {
      if (this.now - t > this.opts.windowMs) s.contested.delete(v);
      else if (isKiloValue(v) !== kilo) return v;
    }
    return undefined;
  }

  private classCheck(s: Slot, live: Cand[]): string {
    return this.classBlock(s, live) ?? evidence(s.classLooks, this.opts);
  }

  /**
   * Was die Klasse aufhält (undefined: nichts). Gilt auch für die genaue Bestätigung eines Werts auf ,000 (exactCheck):
   * die bestätigte Zahl zeigt ja auch die Klasse.
   */
  private classBlock(s: Slot, live: Cand[]): string | undefined {
    const cont = this.contestedBy(s, true);
    if (cont !== undefined) return `contested:${cont}`;
    // Erz-Werte am Kontakt halten die Klasse auf (gelesen oder Kandidat eines Lesers, auch wenn nicht verwechselbar:
    // Sicherheit der Klasse; Gegenrichtung, ein ferner Wert auf ,000 gegen ein Erz, nicht: siehe exactCheck)
    const kilos = [...s.cands.values()].filter((c) => isKiloValue(c.value) && c.twinOf === undefined);
    const ore = live.find((c) => !isKiloValue(c.value) && (this.opts.classFarOre !== false || c.looks.length > 0 || kilos.some((k) => conflictingSignatures(k.value, c.value))));
    if (ore) return `cross:${ore.value}`;
    // lockere Erz-Kandidaten, die mit einem Wert auf ,000 am Kontakt verwechselbar sind (7,080 nur vage gemeldet neben
    // sicher gelesenen 72,000)
    if (this.opts.classLooseOre) {
      const anyLoose = this.opts.classLooseOre === 'any';
      const lo = [...s.cands.values()].find((c) => c.twinOf === undefined && !isKiloValue(c.value) && c.loose.length > 0 && (anyLoose || kilos.some((k) => conflictingSignatures(k.value, c.value))));
      if (lo) return `cross:${lo.value}`;
    }
    // Erz-Zwillinge jedes Werts auf ,000 am Kontakt, auch nur gemeldeter oder locker gemeldeter: Für die Klasse ist die
    // Zahl gerade offen, jeder dieser Werte kann der wahre sein (Bild zeigt 12,000 statt 12,900, die Erkennung liest
    // die Klasse als 124,000, die 12,000 nur locker)
    for (const c of s.cands.values()) {
      if (c.twinOf !== undefined || !isKiloValue(c.value) || !(c.looks.length || c.hints.length || c.loose.length)) continue;
      const tw = this.twinsOf(c.value).find((w) => !isKiloValue(w));
      if (tw !== undefined) return `twin:${tw}`;
    }
    return undefined;
  }

  /**
   * Übergewicht (Regel 3, nur Erz gegen Erz, kein systematisches Paar): w hält c nicht auf, wenn w nie 'firm' oder besser
   * gelesen wurde, c mindestens domLooks Blicke hat (einer 'firm' oder besser) und w nur in einem Bild vorkam oder seit
   * w minLooks neue Blicke auf c kamen.
   */
  private dominated(c: Cand, w: Cand): boolean {
    const o = this.opts;
    if (w.looks.some((l) => TIER_RANK[l.tier] >= TIER_RANK.firm)) return false;
    if (c.looks.length < o.domLooks || !c.looks.some((l) => TIER_RANK[l.tier] >= TIER_RANK.firm)) return false;
    const frames = new Set([...w.looks.map((l) => l.t), ...w.hints]).size;
    return frames <= 1 || c.looks.filter((l) => l.t > w.lastT).length >= o.minLooks;
  }

  /** Feste Anzeige: Folge fortschreiben; true = ab jetzt ignorieren. */
  private stuckStep(k: string, now: number, frame: number): boolean {
    const o = this.opts;
    let run = this.stuck.get(k);
    if (!run || run.lastFrame !== frame) {
      if (!run || this.gapEnds(run, now, frame)) {
        run = { since: now, lastSeen: now, lastFrame: frame, firstFrame: frame, hits: 0 };
        this.stuck.set(k, run);
      }
      run.hits++;
      run.lastSeen = now;
      run.lastFrame = frame;
    }
    return run.hits >= o.stuckFrames && now - run.since >= o.stuckMs && run.hits / (frame - run.firstFrame + 1) >= o.stuckCoverage;
  }

  /** Lücke zu groß: mehr als ein Bild ohne den Wert und länger als stuckGapMs. */
  private gapEnds(run: { lastSeen: number; lastFrame: number }, now: number, frame: number): boolean {
    return frame - run.lastFrame > 1 && now - run.lastSeen > this.opts.stuckGapMs;
  }

  private expire(now: number): boolean {
    const w = this.opts.windowMs;
    let changed = false;
    const keep: Slot[] = [];
    for (const s of this.slots) {
      // nie angezeigte (warten auf Ersetzen) laufen schon nach windowMs ab
      if (now - s.lastSeen > (s.shown ? this.opts.holdMs : w)) {
        if (s.shown) changed = true;
        continue;
      }
      for (const c of s.cands.values()) {
        c.looks = c.looks.filter((l) => now - l.t <= w);
        c.hints = c.hints.filter((t) => now - t <= w);
        c.loose = c.loose.filter((t) => now - t <= w);
      }
      s.classLooks = s.classLooks.filter((l) => now - l.t <= w);
      keep.push(s);
    }
    this.slots = keep;
    this.retired = this.retired.filter((s) => now - s.lastSeen <= this.opts.holdMs);
    return changed;
  }

  /** Angezeigte Kontakte, zuletzt gesehene zuerst. */
  contacts(now: number): LiveContact[] {
    now = this.mono(now);
    this.expire(now);
    const out: LiveContact[] = [];
    for (const s of this.slots) {
      if (!s.shown || s.pendingFor) continue;
      const base = { id: s.id, firstSeen: s.firstSeen, lastSeen: s.lastSeen, hits: s.hits, x: s.x, y: s.y };
      if (s.confirmed) {
        const cv = s.confirmed.value;
        const alt: LiveAlternative =
          s.confirmed.kind === 'exact' ? { value: cv, seen: 'read', score: 0 } : { value: null, values: cv === null ? this.alternatives(s).find((a) => a.value === null)?.values ?? [] : [cv], seen: 'read', score: 0 };
        out.push({ ...base, state: 'confirmed', kind: s.confirmed.kind, value: cv, alternatives: [alt], more: 0 });
        continue;
      }
      const alts = this.alternatives(s);
      const n = this.opts.maxAlternatives;
      out.push({ ...base, state: 'uncertain', kind: 'uncertain', value: null, alternatives: alts.slice(0, n), more: Math.max(0, alts.length - n), ...(s.why ? { why: s.why } : {}) });
    }
    return out.sort((a, b) => b.lastSeen - a.lastSeen);
  }

  /**
   * Zeit des Trackers, nie rückwärts: Springt die übergebene Uhr um mehr als 1 s zurück (Uhr gestellt, NTP), läuft die
   * Zeit des Trackers von der letzten aus weiter (sonst bliebe ein Kontakt so lange stehen, wie der Sprung war, und
   * holdMs begrenzte nichts). Kleine Rückschritte (Aufrufe in anderer Reihenfolge) zählen als dieselbe Zeit. Live gibt
   * index.ts ohnehin eine monotone Uhr.
   */
  private mono(now: number): number {
    let t = now + this.skew;
    if (t < this.lastT - 1000) {
      this.skew += this.lastT - t;
      t = this.lastT;
    } else if (t < this.lastT) t = this.lastT;
    this.lastT = t;
    return t;
  }

  /** Kontakt beenden (Regel 2a): aus der Anzeige, aber holdMs lang wiederbelebbar. */
  private retire(s: Slot) {
    this.slots = this.slots.filter((x) => x !== s);
    if (s.shown) this.retired.push(s);
  }

  clear() {
    this.slots = [];
    this.lastVotes = [];
    this.retired = [];
    this.stuck.clear();
  }

  /** Einstellungen ändern (fehlende bleiben) und neu beginnen wie clear(); z. B. beim Wechsel der Texterkennung. */
  configure(opts: Partial<TrackerOptions>) {
    this.opts = { ...this.opts, ...opts };
    this.twinCache.clear();
    this.clear();
  }
}

interface LookResult {
  state: 'first' | 'new' | 'same';
  bgDiff?: number | null;
  moved?: number;
}

/**
 * Blick zählen (Liste der gezählten Blicke eines Werts an einem Kontakt): neu, wenn er mindestens lookMinMs nach jedem
 * gezählten Blick kommt und sein Hintergrund sich von jedem um mindestens lookMinBg unterscheidet (ohne Hintergrund,
 * z. B. in Tests: nur die Zeit; nicht vergleichbar: gleicher Blick). Sonst gilt er als derselbe Blick wie der
 * ähnlichste und hebt höchstens dessen Stufe (und sure).
 */
function countLook(list: Look[], entry: Look, o: TrackerOptions): LookResult {
  if (!list.length) {
    list.push(entry);
    return { state: 'first' };
  }
  let same: Look | null = null;
  let minDiff: number | null | undefined;
  let closest: Look | null = null;
  for (const l of list) {
    const d = entry.look && l.look ? lookDiff(l.look, entry.look) : undefined;
    if (d !== undefined && d !== null && (minDiff === undefined || minDiff === null || d < minDiff)) {
      minDiff = d;
      closest = l;
    } else if (d === null && minDiff === undefined) minDiff = null;
    const differs = d === undefined ? true : d !== null && d >= o.lookMinBg;
    if (entry.t - l.t < o.lookMinMs || !differs) same ??= l;
  }
  const ref = closest ?? list[list.length - 1];
  const moved = entry.look && ref.look ? Math.hypot(entry.look.pin[0] - ref.look.pin[0], entry.look.pin[1] - ref.look.pin[1]) : undefined;
  if (same) {
    if (TIER_RANK[entry.tier] > TIER_RANK[same.tier]) same.tier = entry.tier;
    if (entry.sure) same.sure = true;
    return { state: 'same', bgDiff: minDiff, moved };
  }
  list.push(entry);
  return { state: 'new', bgDiff: minDiff, moved };
}

/** Beleg ohne Gegenkandidaten: 'sure' (eine Lesung 'strong' und sure), 'looks' (minLooks Blicke ...) oder der Grund. */
function evidence(looks: Look[], o: TrackerOptions): string {
  if (looks.some((l) => l.sure)) return 'sure';
  if (looks.length < o.minLooks) return 'few-looks';
  const times = looks.map((l) => l.t);
  if (Math.max(...times) - Math.min(...times) < o.minSpreadMs) return 'spread';
  if (!looks.some((l) => TIER_RANK[l.tier] >= TIER_RANK.firm)) return 'no-firm';
  return 'looks';
}

const round1 = (x: number) => Math.round(x * 10) / 10;

function bestTier(g: Group): SignatureVote['tier'] {
  let best: SignatureVote['tier'] = 'hint';
  for (const r of g.reads) {
    if (r.exact === false) {
      if (best === 'hint') best = 'class';
      continue;
    }
    const t = r.tier ?? 'strong';
    if (best === 'hint' || best === 'class' || TIER_RANK[t] > TIER_RANK[best]) best = t;
  }
  return best;
}

const groupValues = (g: Group) => [...new Set([...g.reads.map((r) => r.value), ...g.hints.map((h) => h.value)])];
/** Werte der Gruppe ohne die lockeren Kandidaten. */
const firmValues = (g: Group) => [...new Set([...g.reads.map((r) => r.value), ...g.hints.filter((h) => !h.loose).map((h) => h.value)])];

/** Lesungen und Kandidaten nach Stelle bündeln (readSignatures gibt beiden die Mitte des Bereichs: gleiche Stelle). */
function groupObservations(reads: SignatureReading[], hints: readonly SignatureHint[]): Group[] {
  const groups: Group[] = [];
  const at = (x: number, y: number) => {
    let g = groups.find((q) => Math.abs(q.x - x) <= 6 && Math.abs(q.y - y) <= 6);
    if (!g) groups.push((g = { x, y, reads: [], hints: [] }));
    return g;
  };
  for (const r of reads) at(r.x, r.y).reads.push(r);
  for (const h of hints) at(h.x, h.y).hints.push(h);
  return groups;
}

/** Stand des Live-Lesens nach einem Bild (für liveFrame). */
export interface LiveFrameState {
  /** Fingerabdruck des Bilds (core/frameHash). */
  hash: number;
  reads: SignatureReading[];
  hints: SignatureHint[];
  pins: SignaturePin[];
}

/**
 * Ein Bild des Live-Lesens: lesen und dem Tracker geben, mit den Kandidaten und Pins. Bitgleich zum vorigen Bild
 * (gleicher Fingerabdruck; Spiel steht still, Menü): dessen Lesungen, Kandidaten und Pins, ohne neu zu lesen, und für
 * den Tracker eine Wiederholung (kein neuer Beleg). reread: ein bitgleiches Bild trotzdem neu lesen (Fehlersuche-Bild,
 * damit die Kästen im Trace stehen); der Tracker sieht es weiter als Wiederholung, so verhält sich das Live-Lesen mit und
 * ohne Dev-Schalter gleich. read bekommt die Felder, an die readSignatures Kandidaten und Pins hängt (options.hints,
 * options.pins).
 */
export async function liveFrame(
  tracker: SignatureTracker,
  last: LiveFrameState | null,
  hash: number,
  now: number,
  read: (hints: SignatureHint[], pins: SignaturePin[]) => Promise<SignatureReading[]>,
  reread = false,
): Promise<LiveFrameState & { repeat: boolean; reused: boolean }> {
  const repeat = last !== null && last.hash === hash;
  const reused = repeat && !reread;
  const hints: SignatureHint[] = reused ? last!.hints : [];
  const pins: SignaturePin[] = reused ? last!.pins : [];
  const reads = reused ? last!.reads : await read(hints, pins);
  tracker.add(reads, now, repeat, hints, pins);
  return { hash, reads, hints, pins, repeat, reused };
}
