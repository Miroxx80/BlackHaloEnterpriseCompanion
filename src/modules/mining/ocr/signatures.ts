/**
 * Radar-Signaturen live vom Bildschirm lesen. Nach einem Ping steht an gescannten Kontakten ein Schild mit Pin und
 * Zahl ("16,960"), etwa ein Drittel der Bildhöhe von oben nahe der Mitte. Gesucht wird nur in einem Band um das
 * Fadenkreuz (sonst greift man Cockpit-Anzeigen ab), mit Text-Detektion; gelesen werden nur Kästen mit dem Pin
 * links davon (pin.ts, jeder Farbton, solange gesättigt), und nur bekannte Signaturen (lexicon.ts). Zweiter Leser:
 * die eigene Lesung der Schild-Schrift (tagfont.ts); gelesen ist ein Wert nur, wenn beide ihn lesen. Nur anzeigen,
 * nie steuern.
 *
 * Mehrbild-Prinzip (2026-11-29): Pro Bild wird lockerer gelesen als früher, dafür entscheidet der Tracker über
 * mehrere Bilder mit verschiedenem Hintergrund. Jede Lesung hat eine Stufe (SignatureTier):
 * - 'strong': die frühere Lesung (beide Leser, Lexikon-Schwellen, TAG_FIT_MIN, Teilpixel-Probe). Ist sie dazu sure,
 *   genügt ein Bild, wenn der Wert keinen bekannten Zwilling hat (twinsOf in tracker.ts) und am Schild nichts
 *   Verwechselbares dagegen spricht.
 * - 'firm': dasselbe ohne TAG_FIT_MIN (Teilpixel-Probe bestanden).
 * - 'weak': beide Leser lesen denselben Wert, das Lexikon ist aber nur knapp vorn (WEAK_LEXICON), oder die Lesung
 *   'firm' kippt schon einen halben Pixel daneben (Teilpixel-Probe).
 * 'firm' und 'weak' werden nie aus einem Bild bestätigt. Der Tracker (tracker.ts) bestätigt sie erst, wenn derselbe
 * Wert in mehreren verschiedenen Blicken gelesen wurde (Hintergrund ums Schild hat sich geändert, SignatureLook) und an
 * diesem Schild nichts Verwechselbares dagegen spricht (SignatureHint); bis dahin zeigt er sie als unsichere
 * Alternativen ("immer etwas zeigen", 2026-11-29).
 *
 * Klasse "Bodenvorkommen/Bergung" (2026-11-29): Alle Werte auf ",000" sind Bodenfamilien oder das Wrack 3000, kein Erz.
 * Endet der beste Wert des Lexikons auf ,000, wird zusätzlich nur die Klasse beurteilt (Abstände nur gegen Werte
 * außerhalb der Klasse, die Schild-Schrift findet nur Werte auf ,000 passend, die Erkennung liest "...000"); ist die
 * Zahl selbst uneins, liefert readSignatures eine Lesung nur der Klasse (exact: false, kilo = Stufe). Dazu meldet
 * readSignatures die Lage jedes Schilds mit Pin (options.pins) und lockere Kandidaten nur zum Anzeigen (LOOSE_HINT).
 */
import { fileURLToPath } from 'node:url';
import type { LineReader, TextDetector } from './engine.js';
import { crop, cropPadded, type Rgb } from './image.js';
import type { Box } from './layout.js';
import { buildLexicon, differByOne1, freeCovers, isKiloValue, LEXICON_CHARS, type LexiconEntry, type LexiconResult, readLexicon, signatureFormats } from './lexicon.js';
import { findPin, type PinMatch } from './pin.js';
import { loadTagFont, readTag, type TagFontModel } from './tagfont.js';

/** Suchband bei 1920x1080: +-324 px um die Bildmitte, y 230..582 (Marker liegen bei ~0,3–0,4 der Höhe). */
export const SIGNATURE_BAND: Box = [636, 230, 648, 352];

export interface SignatureReading {
  value: number;
  /** Der Wert als "16,960". */
  text: string;
  /** Lexikon-Lesung: exp(-gap), 1 = das Lexikon-Wort ist genau das, was das Modell auch ohne Lexikon sieht. */
  confidence: number;
  /** Lexikon-Lesung: Abstände zum zweitbesten bekannten Wert, zum freien Pfad, zu Zahlen mit einer Ziffer Unterschied. */
  margin?: number;
  gap?: number;
  open?: number;
  /**
   * Stufe 'strong' und Lexikon sicher und die Schild-Schrift liest denselben Wert (source 'both'): Eine Lesung genügt,
   * wenn der Wert keinen bekannten Zwilling hat (SignatureTracker.twinsOf) und kein Gegenkandidat sie aufhält
   * (SignatureTracker).
   */
  sure?: boolean;
  /**
   * Wer las: 'both' (Lexikon-Schwellen erfüllt und die Schild-Schrift liest denselben Wert), 'tag' (Lexikon allein
   * zu knapp, aber sein bester Wert ist genau der, den die Schild-Schrift liest, Rettung "nur eine 1 knapp"),
   * 'agree' (beide lesen denselben Wert, das Lexikon nur knapp vorn: WEAK_LEXICON, Stufe 'weak').
   */
  source?: 'both' | 'tag' | 'agree';
  /**
   * Stufe der Lesung (siehe Kopf der Datei); fehlt bei Lesungen von außen (Tests), dann gilt 'strong'. Fehlt auch, wenn
   * exact false ist.
   */
  tier?: SignatureTier;
  /**
   * false: Der genaue Wert ist keine Lesung (beide Leser nicht einig über die Zahl), nur die Klasse "Tausender" (kilo).
   * value ist dann nur der beste Wert des Lexikons (nie als Zahl anzeigen).
   */
  exact?: false;
  /**
   * Nur bei Werten auf ,000 (Klasse "Tausender", KILO_RULES): Stufe der Lesung der Klasse, null = die Klasse ist keine
   * Lesung. Fehlt bei Lesungen von außen (Tests): dann gilt die Stufe des genauen Werts.
   */
  kilo?: SignatureTier | null;
  /** Klasse: Stufe 'strong' und das Lexikon erfüllt seine Schwellen gegen alle Werte außerhalb der Klasse. */
  kiloSure?: boolean;
  /** Lage des Schilds und Hintergrund darum (für "neuer Blick?" im Tracker). */
  look?: SignatureLook;
  /** Mitte des Kastens im Bild (1920x1080). */
  x: number;
  y: number;
}

/**
 * Stufe einer Lesung: 'strong' (die frühere Lesung: Lexikon-Schwellen oder Rettung "nur eine 1 knapp", TAG_FIT_MIN,
 * Teilpixel-Probe), 'firm' (dasselbe ohne TAG_FIT_MIN), 'weak' (beide Leser einig, aber das Lexikon nur knapp vorn,
 * oder eine Lesung 'firm', die die Teilpixel-Probe nicht besteht).
 */
export type SignatureTier = 'strong' | 'firm' | 'weak';

/**
 * Was ein Leser allein an einem Schild gelesen hätte (keine Lesung, nur ein Kandidat): die Schild-Schrift mit einem
 * eindeutigen Wert, oder das Lexikon mit DEFAULT_LEXICON bzw. HINT_LEXICON. Auch die Teilpixel-Lagen der Probe
 * liefern solche Kandidaten. Ein verwechselbarer Kandidat hält die Bestätigung eines Werts auf (Regeln: tracker.ts);
 * er wird als unsichere Alternative angezeigt, bestätigt selbst aber nie.
 */
export interface SignatureHint {
  value: number;
  /** Wer ihn las. */
  from: 'tag' | 'lexicon';
  /**
   * Locker (LOOSE_HINT, 2026-11-29 "immer etwas zeigen"): nur eine plausible Lesung zum Anzeigen (das Lexikon knapp,
   * sein Zweitbester knapp dahinter, oder die bis zu LOOSE_TAG_MAX Werte, die die Schild-Schrift Ziffer für Ziffer passend
   * findet). Hält keine Bestätigung auf und bestätigt nichts (tracker.ts).
   */
  loose?: true;
  x: number;
  y: number;
}

/**
 * Lage des Schilds und Hintergrund rings um die Platte (Helligkeit jedes 2. Pixels in einem Rand von einer Pinhöhe,
 * ohne die Platte selbst und ohne HUD-Striche, Gitter relativ zur linken oberen Ecke des Pins; siehe signatureLook).
 * bg ist nicht aufzählbar und fehlt deshalb in JSON (Traces, API).
 */
export interface SignatureLook {
  /** Pin links oben im Bild (ganze Pixel). */
  pin: [number, number];
  /** Gitter: Ursprung relativ zum Pin (gerade Zahlen), Breite und Höhe in Punkten (Abstand 2 px). */
  ox: number;
  oy: number;
  w: number;
  h: number;
  /** Helligkeit 0..254, 255 = Platte, HUD oder außerhalb des Bilds. */
  bg?: Uint8Array;
}

const MIN_VALUE = 1500;
const MAX_VALUE = 300_000;

/** Fehlersuche: jeder gefundene Textkasten, was gelesen wurde und warum er verworfen wurde (leer = übernommen). */
export interface SignatureTrace {
  box: Box;
  /** Gierig gelesener Text (nur Ziffern, Komma, Punkt). */
  text?: string;
  /** Sicherheit der Lexikon-Lesung: exp(-gap), 1 = das Lexikon-Wort ist genau das, was das Modell sieht. */
  confidence?: number;
  /** Pin des Schilds (Bildkoordinaten) und der gelesene Bereich rechts davon. */
  pin?: Box;
  region?: Box;
  /** Lexikon-Lesung: bester und zweitbester Wert, Abstände (siehe lexicon.ts). */
  best?: number;
  second?: number | null;
  margin?: number;
  gap?: number;
  open?: number;
  rival?: string;
  other?: number;
  /**
   * Schild-Schrift (tagfont.ts): gelesener Wert, null = Schild gefunden, aber kein eindeutiger Wert, 'disagree' = zwei
   * Kästen am selben Pin lesen verschiedene Werte. Fehlt, wenn sie kein Schild gefunden hat.
   */
  tag?: number | null | 'disagree';
  /** Schild-Schrift: schwächste Ziffer des Lexikon-Werts am Schild (> 0: jede Ziffer ist dort die beste), null = passt nicht auf die Zeile. */
  tagFit?: number | null;
  /** tag kommt aus dem Lage-Entscheid der Schild-Schrift (RATIO_TIE in tagfont.ts). */
  tagTie?: boolean;
  /**
   * tag-conflict: Schild-Schrift liest einen anderen Wert als das Lexikon (oder zwei Kästen verschiedene).
   * no-tag: Lexikon-Schwellen erfüllt, aber die Schild-Schrift liest keinen Wert (Schild nicht gefunden oder nicht
   * eindeutig); das Lexikon allein reicht nicht (siehe readSignatures).
   * not-sure: beide lesen denselben Wert, aber das Lexikon erfüllt nicht einmal WEAK_LEXICON (oder der Wert der
   * Schild-Schrift kommt aus dem Lage-Entscheid).
   * Ohne dropped ist der Kasten eine Lesung mit der Stufe tier (siehe why).
   */
  dropped?: 'size' | 'no-pin' | 'same-pin' | 'empty' | 'no-match' | 'not-sure' | 'tag-conflict' | 'no-tag';
  /** Stufe der Lesung (nur ohne dropped). */
  tier?: SignatureTier;
  /**
   * Warum nicht 'strong': tag-weak (Stufe 'firm': Schild-Schrift nur knapp vorn, tagFit < TAG_FIT_MIN), unstable
   * (Stufe 'weak': um einen halben Pixel verschoben liest es anders, STABILITY_SHIFTS), agree (Stufe 'weak': Lexikon
   * nur knapp vorn).
   */
  why?: 'tag-weak' | 'unstable' | 'agree';
  /** Bei unstable: die erste Verschiebung, die anders las, und was dort gelesen wurde ('other': anderer Wert, 'tier': andere Stufe). */
  unstable?: { dx: number; dy: number; best?: number; tag?: number | null | 'disagree'; tagFit?: number | null; dropped?: string };
  /**
   * Klasse "Tausender" (nur wenn der beste Wert auf ,000 endet, KILO_RULES): Abstände gegen Werte außerhalb der Klasse
   * (second: bester davon, rival: beste Ziffernfolge mit einer Ziffer Unterschied, die nicht auf 000 endet), Meinung der
   * Schild-Schrift ('kilo': nur Werte auf ,000 passen; 'other': auch ein anderer; 'none': keiner; 'absent': kein Schild).
   * Ohne dropped ist der Kasten eine Lesung der Klasse mit der Stufe tier (auch wenn der genaue Wert dropped hat).
   * dropped: tag-conflict (Schild-Schrift sieht einen Wert außerhalb der Klasse), no-tag, no-000 (die Erkennung liest
   * gierig nicht "...000"), not-sure (Lexikon nicht einmal WEAK_LEXICON).
   */
  kilo?: {
    margin: number;
    open: number;
    rival: string;
    second: number | null;
    tag: 'kilo' | 'other' | 'none' | 'absent';
    dropped?: 'tag-conflict' | 'no-tag' | 'no-000' | 'not-sure';
    tier?: SignatureTier;
    why?: 'tag-weak' | 'unstable' | 'agree';
    unstable?: { dx: number; dy: number; best?: number; dropped?: string };
  };
}

/** Schwellen der Lexikon-Lesung (Abstände in natürlichem Logarithmus, siehe lexicon.ts). */
export interface LexiconOptions {
  /** Höchstens so viel unwahrscheinlicher als der beste freie Pfad. */
  maxGap: number;
  /** Mindestens so viel wahrscheinlicher als der zweitbeste bekannte Wert. */
  minMargin: number;
  /** Mindestens so viel wahrscheinlicher als jede Zahl mit einer Ziffer Unterschied (auch unbekannte). */
  minOpen: number;
  /** Höchstens dieser mittlere Anteil anderer Zeichen (Buchstaben: "UNKNOWN", "km"). */
  maxOther: number;
}

/**
 * Gemessen (2026-11-28) an 35 Schildern (32 Bilder Aaron Halo + 3 Testbilder), 467 lesbaren Kästen ohne Schild,
 * denselben Bildern verschoben (1–2 px), unscharf, heller/dunkler, Gamma, JPEG 85/60, Maßstab 0,8/1,25, dazu 230
 * künstlichen Schildern mit vertauschten oder entfernten Ziffern (z. B. 10,620 -> 16,620, kein bekannter Wert):
 * 11.274 Fälle, keine falsche Lesung; der nächste falsche Kandidat liegt 1,4 vom Annehmen entfernt (Abstand =
 * größte Überschreitung einer Schwelle). Schwellen gewählt als "null Fehler und mindestens 1,0 Reserve, sonst
 * möglichst viele richtig"; dieselbe Wahl im Leave-one-out (je Bild, je Wert, je Störung) ohne Fehler, kleinste
 * Reserve dort 0,4. Pro Bild wird etwa die Hälfte der Schilder gelesen (der Rest ist zu unscharf, oder "17,080"
 * gegen 7,080 bleibt zu knapp) - der Tracker sammelt über mehrere Bilder.
 *
 * Nachprüfung (2026-11-28, Angriffe mit echten Ziffern): Diese Abstände messen nur, wie sicher die Erkennung sich ist,
 * nicht, ob sie recht hat. Ein heller Asteroid hinter der führenden 1 ergibt "7.080" für 17,080 (margin 4–5), eine
 * schwache erste Ziffer "4000" für 8,000 (margin 5,8), eine 5, die die Erkennung als 6 liest, "11655" für ein Schild
 * 11,555 (margin 10, open 3,7) - in jedem Bild gleich, also auch nach zwei Lesungen. Deshalb gilt das Lexikon allein
 * nicht mehr als Lesung; es braucht immer die Schild-Schrift mit demselben Wert (readSignatures).
 */
export const DEFAULT_LEXICON: LexiconOptions = { maxGap: 2, minMargin: 4, minOpen: 2, maxOther: 0.1 };
/**
 * Stufe mit zweiter Meinung (source 'tag', immer 2 Bilder) für genau die bekannte Schwäche der Erkennung, die schmale
 * führende 1: Die Lexikon-Lesung erfüllt alle Schwellen von DEFAULT_LEXICON außer dem Abstand zum Zweitbesten, und der
 * Zweitbeste unterscheidet sich nur um eine 1 (17,200 gegen 7,200, margin 2,2). Dann entscheidet die Schild-Schrift,
 * die die Breite der Zeile sieht, wenn sie genau den besten Wert liest, die Erkennung ihn trotzdem vorzieht (margin
 * >= 1) und jede Ziffer außer 1en selbst gesehen hat (lexicon.ts: freeCovers). Die Schild-Schrift ergänzt also keine
 * Ziffer und entscheidet keine andere Verwechslung.
 *
 * Warum so eng (Nachprüfung 2026-11-28, künstliche Schilder mit Ziffern aus anderen echten Schildern, Schild-Schrift
 * auch ohne die beteiligten Bilder gelernt): Die frühere lockere Stufe (margin 0, open 0, gap 8: "Lexikon knapp,
 * Schild-Schrift liest denselben Wert") las gemeinsam falsch, wo beide auf denselben unscharfen Pixeln dieselbe
 * Verwechslung machen (3/8, 5/6, 9/8/0; die 8 und 9 der Schild-Schrift stammen aus 1–2 Schildern): 9,000 -> 8000
 * (Erkennung "0000"), 4,390 -> 4300, 6,360 -> 8360, 11,505 -> 11565, 9,390 -> 8390, 16,360 -> 15360, mit JPEG 85
 * auch 3,135 -> 3185 und 12,535 -> 12585 (margin 2,3 bzw. 3,1). Zwei schwache Leser sind keine starke Lesung.
 * Preis: Im Belastungstest fallen etwa 85 % der Lesungen der alten Stufe weg (meist unscharfe 11,565, deren 6 die
 * Erkennung nicht sieht); an den echten Bildern eine (17,200 in 08-56-53 bleibt).
 */
const TAG_LEXICON: LexiconOptions = { maxGap: 2, minMargin: 1, minOpen: 2, maxOther: 0.1 };
/**
 * Mindestabstand der Schild-Schrift für den Wert des Lexikons (tagFit: schwächste Ziffer gegen die beste andere Ziffer
 * an ihrer Stelle). Nur ein schwacher Zusatzfilter: Die Sicherheit tragen die Lexikon-Schwellen, die Einigkeit beider
 * Leser und die Teilpixel-Probe (STABILITY_SHIFTS). Gewählt 2026-11-28 knapp über den gemeinsamen Fehllesungen, die
 * die damaligen Angriffe fanden (4,370 / 4,320 -> 4300, 3,535 -> 3585, 4,160 -> 4180, 16,760 -> 16780: tagFit
 * 0,000–0,015), also an genau diesen Fällen, nicht an einer unabhängigen Prüfung. Die Nachprüfung fand mit einem
 * breiteren Angriff (78.705 Fälle) 708 gemeinsam falsche Paare mit tagFit >= 0,02 (bis 0,166), die nur die
 * Lexikon-Schwellen aufhielten; als Grenze zwischen richtig und falsch taugt der Wert also nicht. Er bleibt, weil die
 * Teilpixel-Probe allein 3,535 -> 3585 (tagFit 0,000 / 0,013) nicht aufhält. Preis an echten
 * Bildern: über Kreuz bzw. je Wert ohne ihn gelernt fällt etwa jede fünfte richtige Lesung darunter (Flug 1: 5 von 14),
 * mit dem ausgelieferten Modell (optimistisch) etwa jede achte; kleinste richtige 0,007.
 */
export const TAG_FIT_MIN = 0.02;
/**
 * Teilpixel-Probe: Bevor eine Lesung herausgeht, wird dasselbe Schild zweimal neu abgetastet (um einen halben Pixel nach
 * oben und nach unten verschoben, bilinear) und mit beiden Lesern noch einmal gelesen. Jede Lage muss denselben Wert
 * auf derselben Stufe ergeben (alle Bedingungen von readSignatures), sonst nichts (unstable). Ein Schild im Spiel
 * bewegt sich und landet in jedem Bild auf einer anderen Teilpixel-Lage; eine Lesung, die schon an einem halben Pixel
 * kippt, liegt auf der Kante zwischen zwei Ziffern und ist keine Lesung. Das ist eine Bedingung an die Lesung, keine
 * neue Schwelle: Sie verlangt, dass die vorhandenen Schwellen auch in der Umgebung des Bilds gelten.
 *
 * Anlass (Nachprüfung 2026-11-28): Summe 25,980 mit echter 5 statt der 9, dabei die linke Kante der 8 überschrieben
 * (sieht wie eine 3 aus; = 25,580, unbekannt), um 0,25 / 0,5 px verschoben: beide Leser lasen 25530 (sicher, sofort
 * angezeigt), mit jedem Modell, TAG_FIT_MIN hielt es nicht auf. Danach ein neuer Angriff "verblasster Strich" (Teil
 * einer Ziffer auf Plattenfarbe): 25,980 ohne Mittelstrich der 9, Zoom 1,25 -> 25080, beide sicher (tagFit 0,045).
 * Beide hält die Probe auf, TAG_FIT_MIN nicht. Umgekehrt hält die Probe allein die früheren Fälle 3,535 -> 3585
 * (neu gesetzt, tagFit 0,000 / 0,013) nicht auf, TAG_FIT_MIN schon; deshalb gilt beides (docs/research/mining-companion.md,
 * "Teilpixel-Probe").
 * Nur senkrecht: Waagrecht verwischt der halbe Pixel die 1 px breiten Lücken zwischen den Ziffern und das Komma, die
 * Schild-Schrift findet dann die Zeile nicht mehr (über Kreuz, Flug 1 -> Flug 2: von 16 richtigen Kästen blieben 4,
 * mit der senkrechten Probe 9).
 * Kostet je Lesung 2 Erkennungen mehr (nur für Schilder, die sonst gelesen wären).
 */
const STABILITY_SHIFTS: readonly (readonly [number, number])[] = [
  [0, -0.5],
  [0, 0.5],
];
/** Erfüllt eine Lexikon-Lesung die Schwellen? */
export const lexiconPasses = (r: { gap: number; margin: number; open: number; other: number }, o: LexiconOptions) =>
  r.gap <= o.maxGap && r.margin >= o.minMargin && r.open >= o.minOpen && r.other <= o.maxOther;
/**
 * Stufe 'weak' (Mehrbild-Prinzip, 2026-11-29): Die Schild-Schrift liest eindeutig genau den besten Wert des Lexikons
 * (nicht aus ihrem Lage-Entscheid), und das Lexikon zieht ihn überhaupt vor (margin > 0), weicht höchstens 4 vom
 * freien Pfad ab (gap) und sieht kaum Buchstaben (other <= 0,2). open egal. Gemessen an den sechs Sitzungen (alle
 * schon Lernmaterial, also optimistisch): mit allen Stufen 133 von 208 Kästen richtig gelesen (nur 'strong': 47), keiner
 * falsch, keine Fehllesung an 6.656 Kästen ohne Schild; der beste Wert des Lexikons allein dagegen las ein unbekanntes Schild in jedem Bild gleich
 * falsch (25,980 -> 25080 in 6 von 6 Bildern, margin 2,5–12). Deshalb zählt das Lexikon allein nie als Lesung, auch
 * nicht als Stimme im Tracker; es liefert nur Widerspruchs-Kandidaten (SignatureHint). An Angriffen liest diese Stufe
 * pro Bild 4- bis 20-mal öfter falsch als 'strong' (verblasste 1, Strich vor der Zahl): Eine 'weak'-Lesung allein
 * bestätigt der Tracker nie (er zeigt sie nur als unsichere Alternative).
 */
const WEAK_LEXICON: LexiconOptions = { maxGap: 4, minMargin: 1e-6, minOpen: -Infinity, maxOther: 0.2 };
/**
 * Widerspruchs-Kandidat aus dem Lexikon allein (SignatureHint), lockerer als DEFAULT_LEXICON: Was die Erkennung mit
 * diesem Abstand liest, ist plausibel genug, um eine knappe Bestätigung eines Nachbarwerts zu verhindern.
 */
const HINT_LEXICON: LexiconOptions = { maxGap: 3, minMargin: 2, minOpen: 1, maxOther: 0.15 };
/**
 * Sieht die Stelle nach Schild aus? Die freie Lesung hat eine Ziffer, einen Tausender-Trenner und genau 3 Ziffern
 * danach ("7,080"), und ab der ersten Ziffer sieht die Erkennung kein anderes Zeichen (foreign, nur BlackHaloOCR); oder
 * die Schild-Schrift fand dort eine Schild-Zeile (located). Nur dann meldet das Lexikon allein Kandidaten
 * (HINT_LEXICON, LOOSE_HINT). Grund (Prüfung 2026-11-30): Beim Minen steht mitten im Bild die Entfernung zum Stein
 * ("320m", "7.1m", "2.4km"). Halten Laserstreifen oder Funken links davon als Pin her, las das Lexikon daraus einen
 * Wert ("320m" -> 3,200, die Buchstaben zählen in r.other kaum) und das Overlay zeigte ihn einige Sekunden als
 * unsicheren Kontakt. BlackHaloOCR v2 macht aus der Einheit gern Ziffern samt Trenner ("7.1m" -> "7.110"); das
 * fängt foreign zum Teil ab. Gemessen an 200 echten Schildern (sigframes1-6, PaddleOCR, v1, v2): angezeigt, Wahrheit
 * unter den Alternativen und richtig bestätigt unverändert, nie falsch bestätigt; an 108 Folgen mit Pin neben der
 * Entfernung PaddleOCR 2 -> 0, v1 8 -> 0, v2 2 (nur unsicher). docs/research/mining-companion.md, "Entfernung zum Stein".
 */
export function tagShaped(free: string, located: boolean, foreign = 0): boolean {
  return located || (foreign === 0 && /\d[,.]\d{3}(?!\d)/.test(free));
}
/**
 * Lockere Kandidaten (SignatureHint.loose), nur zum Anzeigen: Was die Erkennung höchstens 4 vom freien Pfad entfernt und
 * mit kaum Buchstaben liest (wie WEAK_LEXICON ohne Abstand zum Zweitbesten), dazu der Zweitbeste, wenn er weniger als
 * LOOSE_SECOND dahinter liegt, und die passenden Werte der Schild-Schrift, wenn es höchstens LOOSE_TAG_MAX sind. Nur an
 * Schildern mit Pin (wie alles hier).
 * Gesetzt, nicht einzeln gemessen (Nachprüfung 2026-11-29): LOOSE_SECOND 1 = der Zweitbeste ist mindestens etwa e^-1,
 * gut ein Drittel so wahrscheinlich wie der Beste (margin ist ein Abstand natürlicher Log-Wahrscheinlichkeiten);
 * LOOSE_TAG_MAX 3 = maxAlternatives des Trackers (passen mehr Werte der Schild-Schrift, unterscheidet sie an diesem
 * Schild nichts und füllte nur die Liste). Gemessen nur das Ganze: an 6.781 Kästen ohne Schild kein lockerer Kandidat,
 * an 198 von 223 Schildern irgendein Kandidat, 193 davon mit der Wahrheit (die 5 übrigen: unbekannte Werte).
 */
const LOOSE_HINT: LexiconOptions = { maxGap: 4, minMargin: 0, minOpen: -Infinity, maxOther: 0.2 };
const LOOSE_SECOND = 1;
const LOOSE_TAG_MAX = 3;

export interface ReadSignatureOptions extends Partial<LexiconOptions> {
  /** Bekannte Signaturen (sonst einmalig aus isKnown bestimmt, dauert ~3 s). */
  known?: number[];
  /** Modell der Schild-Schrift; Standard ist das mitgelieferte (data/ocr/tagfont.json), null schaltet sie ab. */
  tagFont?: TagFontModel | null;
  /** Nur für Messungen: statt TAG_FIT_MIN / STABILITY_SHIFTS ([] = ohne Teilpixel-Probe). */
  tagFitMin?: number;
  shifts?: readonly (readonly [number, number])[];
  /** Nur für Messungen: statt RATIO_TIE der Schild-Schrift (0 = ohne Lage-Entscheid, tagfont.ts). */
  ratioTie?: number;
  /**
   * Ausgabe: Widerspruchs-Kandidaten dieses Bilds (SignatureHint) werden hier angehängt; für SignatureTracker.add.
   * Ohne hints sieht der Tracker nur die Lesungen selbst als Widerspruch.
   */
  hints?: SignatureHint[];
  /** Nur für Messungen: nur Lesungen dieser Stufen liefern (z. B. ['strong'] = Stand vor dem Mehrbild-Prinzip). */
  tiers?: readonly SignatureTier[];
  /** Nur für Messungen: Stufe 'weak' auch mit einem Wert aus dem Lage-Entscheid der Schild-Schrift. */
  weakTie?: boolean;
  /** Nur für Messungen: false = die Teilpixel-Lagen der Probe liefern keine Widerspruchs-Kandidaten. */
  probeHints?: boolean;
  /** Nur für Messungen: false = keine Lesung der Klasse "Tausender" (Stand vor KILO_RULES). */
  kilo?: boolean;
  /** Nur für Messungen: false = keine lockeren Kandidaten (SignatureHint.loose). */
  looseHints?: boolean;
  /**
   * Ausgabe: Lage jedes Schilds mit Pin in diesem Bild (Mitte des gelesenen Bereichs, wie x/y der Lesungen), auch wenn
   * nichts gelesen wurde. Für SignatureTracker.add: "das Schild ist noch da" (Regel 2a in tracker.ts).
   */
  pins?: SignaturePin[];
}

/** Schild mit Pin in einem Bild (Mitte des gelesenen Bereichs), unabhängig davon, ob etwas gelesen wurde. */
export interface SignaturePin {
  x: number;
  y: number;
}

/** Ausschnitt box, um (dx, dy) px verschoben neu abgetastet (bilinear; Pixel x des Ergebnisses zeigt Bildstelle x - dx). */
export function shiftedCrop(img: Rgb, [bx, by, bw, bh]: Box, dx: number, dy: number): Rgb {
  const data = Buffer.alloc(bw * bh * 3);
  const px = (x: number, y: number, c: number) => {
    const xi = x < 0 ? 0 : x >= img.width ? img.width - 1 : x;
    const yi = y < 0 ? 0 : y >= img.height ? img.height - 1 : y;
    return img.data[(yi * img.width + xi) * 3 + c];
  };
  for (let y = 0; y < bh; y++) {
    const sy = by + y - dy;
    const y0 = Math.floor(sy);
    const wy = sy - y0;
    for (let x = 0; x < bw; x++) {
      const sx = bx + x - dx;
      const x0 = Math.floor(sx);
      const wx = sx - x0;
      for (let c = 0; c < 3; c++) {
        const v = (1 - wy) * ((1 - wx) * px(x0, y0, c) + wx * px(x0 + 1, y0, c)) + wy * ((1 - wx) * px(x0, y0 + 1, c) + wx * px(x0 + 1, y0 + 1, c));
        data[(y * bw + x) * 3 + c] = Math.round(v);
      }
    }
  }
  return { width: bw, height: bh, data };
}

let bundled: TagFontModel | null | undefined;
/** Mitgeliefertes Modell der Schild-Schrift (dist/modules/mining/data/ocr/tagfont.json), fehlt es: null. */
export function bundledTagFont(): TagFontModel | null {
  if (bundled === undefined) bundled = loadTagFont(fileURLToPath(new URL('../data/ocr/', import.meta.url)));
  return bundled;
}

/**
 * Schild-Schrift an allen Kästen eines Pins. undefined = nirgends ein Schild gefunden. Sonst value: gelesener Wert,
 * null = gefunden, aber kein eindeutiger Wert, 'disagree' = zwei Kästen lesen verschiedene Werte; fit: wie gut der
 * Wert des Lexikons (lexValue) Ziffer für Ziffer passt (bester Kasten; null = passt an keinem auf die Zeile). fit
 * steht nur im Trace (Fehlersuche: sieht die Schild-Schrift dieselben Ziffern?), entscheidet nichts.
 */
function tagOpinion(
  img: Rgb,
  boxes: Box[],
  model: TagFontModel,
  values: readonly number[],
  lexValue: number,
  ratioTie?: number,
): { value: number | null | 'disagree'; fit: number | null; tie: boolean; kilo: 'kilo' | 'other' | null; kiloFit: number | null; agreeing: number[] } | undefined {
  let located = false;
  let fit: number | null = null;
  let tie = false;
  const seen = new Set<number>();
  // Klasse "Tausender": passende Werte aller Kästen; 'kilo' nur, wenn alle auf ,000 enden und ein Kasten die Schwelle erfüllt
  const agreeing = new Set<number>();
  let kiloSure = false;
  let kiloFit: number | null = null;
  for (const b of boxes) {
    const t = readTag(img, b, model, values, { ratioTie });
    if (!t) continue;
    located = true;
    if (t.value !== null) seen.add(t.value);
    if (t.tie) tie = true;
    for (const v of t.agreeing) agreeing.add(v);
    if (t.kilo) {
      kiloSure = true;
      if (kiloFit === null || (t.kiloFit ?? -Infinity) > kiloFit) kiloFit = t.kiloFit;
    }
    const c = t.check(lexValue);
    if (c && (fit === null || c.slotMargin > fit)) fit = c.slotMargin;
  }
  if (!located) return undefined;
  const outside = [...agreeing].some((v) => !isKiloValue(v)) || [...seen].some((v) => !isKiloValue(v));
  const kilo = outside ? 'other' : kiloSure ? 'kilo' : null;
  return { value: seen.size === 0 ? null : seen.size === 1 ? [...seen][0] : 'disagree', fit, tie, kilo, kiloFit: kilo === 'kilo' ? kiloFit : null, agreeing: [...agreeing].sort((a, b) => a - b) };
}

interface Lexicon {
  entries: LexiconEntry[];
  values: number[];
}
const lexiconCache = new WeakMap<object, Lexicon>();
/** Bekannte Werte ab 1000 (auch unter MIN_VALUE als Mitbewerber, damit der Abstand zum Zweitbesten ehrlich ist). */
function lexiconFor(isKnown: (v: number) => boolean, known?: number[]): Lexicon {
  const key = known ?? isKnown;
  let lex = lexiconCache.get(key);
  if (!lex) {
    let values: number[] = [];
    if (known) values = known.filter((v) => v >= 1000 && v <= MAX_VALUE);
    else for (let v = 1000; v <= MAX_VALUE; v += 5) if (isKnown(v)) values.push(v);
    lex = { entries: buildLexicon(values), values };
    lexiconCache.set(key, lex);
  }
  return lex;
}

/**
 * Hintergrund rings um ein Schild (SignatureLook): ein Rand von einer Pinhöhe um die Platte (Platte = vom Pin, 3 px
 * davor, bis 3 px hinter die Ziffern, oben und unten 3 px), Helligkeit jedes 2. Pixels, ohne die Platte selbst und ohne
 * HUD. HUD = dünne helle Striche und Schrift (Kursband mit Zahlen und Strichen etwa eine Pinhöhe unter dem Schild,
 * Nachbarschilder, Entfernungstext, Rahmen): heller als die Umgebung nach einem Öffnen mit 5x5 (Zylinderhut, LOOK_HUD),
 * um 1 px verbreitert. Sie bewegen sich auch ohne Anflug (Kursband beim leichten Gieren) und sollen keinen neuen Blick
 * vortäuschen. Flächige Helligkeit (Asteroid, Nebel) bleibt drin, Sterne fallen mit raus. Kostet ~0,6 ms je Lesung.
 */
const LOOK_HUD = 18;
export function signatureLook(img: Rgb, pinBox: Box, region: Box, offset: [number, number] = [0, 0]): SignatureLook {
  const [px, py, , ph] = pinBox;
  const left = px - 3;
  const right = region[0] + region[2] + 3;
  const top = Math.min(py, region[1]) - 3;
  const bottom = Math.max(py + ph, region[1] + region[3]) + 3;
  const ring = Math.max(6, ph);
  const even = (v: number) => 2 * Math.floor(v / 2);
  const ox = even(left - ring - px);
  const oy = even(top - ring - py);
  const w = Math.ceil((right + ring - px - ox) / 2);
  const h = Math.ceil((bottom + ring - py - oy) / 2);
  // volle Auflösung für den Zylinderhut, 2 px Rand mehr (Öffnen mit 5x5)
  const fx0 = Math.max(0, px + ox - 3);
  const fy0 = Math.max(0, py + oy - 3);
  const fx1 = Math.min(img.width, px + ox + 2 * w + 3);
  const fy1 = Math.min(img.height, py + oy + 2 * h + 3);
  const fw = Math.max(0, fx1 - fx0);
  const fh = Math.max(0, fy1 - fy0);
  const lum = new Uint8Array(fw * fh);
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const o = ((fy0 + y) * img.width + fx0 + x) * 3;
      lum[y * fw + x] = Math.round(0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2]);
    }
  }
  const pass = (src: Uint8Array, horiz: boolean, max: boolean) => {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        let v = max ? 0 : 255;
        for (let k = -2; k <= 2; k++) {
          const xx = horiz ? x + k : x;
          const yy = horiz ? y : y + k;
          if (xx < 0 || xx >= fw || yy < 0 || yy >= fh) continue;
          const u = src[yy * fw + xx];
          v = max ? Math.max(v, u) : Math.min(v, u);
        }
        out[y * fw + x] = v;
      }
    }
    return out;
  };
  const opened = pass(pass(pass(pass(lum, true, false), false, false), true, true), false, true);
  const hud = new Uint8Array(fw * fh);
  for (let k = 0; k < lum.length; k++) if (lum[k] - opened[k] > LOOK_HUD) hud[k] = 1;
  const isHud = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x - fx0 + dx;
        const yy = y - fy0 + dy;
        if (xx >= 0 && xx < fw && yy >= 0 && yy < fh && hud[yy * fw + xx]) return true;
      }
    }
    return false;
  };
  const bg = new Uint8Array(w * h).fill(255);
  for (let j = 0; j < h; j++) {
    const y = py + oy + 2 * j;
    if (y < 0 || y >= img.height) continue;
    for (let i = 0; i < w; i++) {
      const x = px + ox + 2 * i;
      if (x < 0 || x >= img.width || (x >= left && x < right && y >= top && y < bottom) || isHud(x, y)) continue;
      bg[j * w + i] = Math.min(254, lum[(y - fy0) * fw + x - fx0]);
    }
  }
  const look: SignatureLook = { pin: [offset[0] + px, offset[1] + py], ox, oy, w, h };
  Object.defineProperty(look, 'bg', { value: bg, enumerable: false });
  return look;
}

/**
 * Wie stark hat sich der Hintergrund rings um ein Schild zwischen zwei Blicken geändert? Am Pin ausgerichtet (der
 * Hintergrund relativ zum Schild), über die Punkte des Rands, die in keinem der beiden Blicke HUD sind: mittlere
 * absolute Abweichung der Helligkeit nach Abzug der mittleren Verschiebung (Median der Differenzen; so zählt eine
 * gleichmäßig hellere Szene nicht). null = zu wenige gemeinsame Punkte (unter 40) oder ohne Hintergrund. Gemessen:
 * siehe DEFAULT_TRACKER (lookMinBg).
 */
export function lookDiff(a: SignatureLook, b: SignatureLook): number | null {
  const A = a.bg;
  const B = b.bg;
  if (!A || !B) return null;
  const hist = new Uint32Array(511);
  let n = 0;
  for (let j = 0; j < a.h; j++) {
    const jb = (a.oy - b.oy) / 2 + j;
    if (jb < 0 || jb >= b.h) continue;
    for (let i = 0; i < a.w; i++) {
      const va = A[j * a.w + i];
      if (va === 255) continue;
      const ib = (a.ox - b.ox) / 2 + i;
      if (ib < 0 || ib >= b.w) continue;
      const vb = B[jb * b.w + ib];
      if (vb !== 255) {
        hist[va - vb + 255]++;
        n++;
      }
    }
  }
  if (n < 40) return null;
  let med = 0;
  for (let k = 0, c = 0; k < 511; k++) {
    c += hist[k];
    if (c > n >> 1) {
      med = k - 255;
      break;
    }
  }
  let s = 0;
  for (let k = 0; k < 511; k++) if (hist[k]) s += hist[k] * Math.abs(k - 255 - med);
  return s / n;
}

/**
 * Signaturen im Band lesen. img ist das ganze Bild (1920x1080) oder nur das Band, dann mit offset = Lage des Bands.
 * isKnown: ist der Wert eine bekannte Signatur? Gelesen werden nur bekannte Signaturen (Lexikon).
 *
 * Ablauf: Text-Detektion -> nur Kästen mit Pin links davon (Cockpit-Texte haben keinen; spart die meisten
 * Erkennungen) -> je Pin einmal der Bereich vom Pin bis zum Ende der Zahl (so gehört eine vom Detektor
 * abgetrennte "11" dazu) -> Lexikon-Lesung mit Abständen -> Schild-Schrift als zweite Meinung:
 * - liest sie einen anderen Wert als das Lexikon: nichts (tag-conflict);
 * - liest sie keinen Wert (Schild nicht gefunden oder nicht eindeutig): nichts (no-tag), auch wenn das Lexikon sehr
 *   sicher ist. Grund: Fehler, die die Erkennung in jedem Bild gleich macht (eine vom Asteroiden überstrahlte führende
 *   1: 17,080 -> 7,080; eine schwache erste Ziffer: 8,000 -> 4,000; 5 als 6: 11,555 -> 11,655; ein unbekanntes Schild
 *   25,980 -> 25080 in jedem Bild), ergeben einen anderen bekannten Wert mit gutem Abstand, und mehrere Bilder helfen
 *   nicht. Nur ein zweiter, anderer Leser fängt sie ab;
 * - liest sie denselben Wert und erfüllt das Lexikon seine Schwellen, oder ist es nur gegen einen Wert mit einer 1
 *   mehr/weniger knapp (TAG_LEXICON, nicht mit einem Wert aus dem Lage-Entscheid), und besteht das die
 *   Teilpixel-Probe (STABILITY_SHIFTS): Stufe 'firm' (sonst 'weak'); dazu tagFit >= TAG_FIT_MIN: Stufe 'strong' (das
 *   ist die frühere Lesung; sure, wenn das Lexikon seine Schwellen erfüllt);
 * - liest sie denselben Wert und ist das Lexikon nur knapp vorn (WEAK_LEXICON): Stufe 'weak';
 * - sonst nichts (not-sure).
 * Die Schild-Schrift allein ergibt nie eine Lesung, das Lexikon allein auch nicht. Was einer von beiden allein gelesen
 * hätte, landet als Kandidat in options.hints (SignatureHint; locker: nur zum Anzeigen). Ob und wie eine Lesung
 * angezeigt wird (bestätigt oder als unsichere Alternative), entscheidet der SignatureTracker (tracker.ts). Endet der
 * beste Wert auf ,000, zusätzlich die Klasse (siehe Kopf der Datei; Lesung nur der Klasse: exact false). Werte, die
 * keine bekannte Signatur sind (z. B. zwei Kontakte auf einer Zahl), werden nicht gelesen.
 * Rechenzeit: wie vor dem Mehrbild-Prinzip, nur läuft die Probe (2 Erkennungen) jetzt auch dort, wo die
 * Schild-Schrift knapp ist (tag-weak; früher dort Abbruch), und für eine Lesung der Klasse 'firm', dazu der Hintergrund
 * je Lesung (signatureLook, ~0,6 ms).
 */
export async function readSignatures(
  img: Rgb,
  reader: LineReader,
  detector: TextDetector,
  isKnown: (value: number) => boolean,
  band: Box = [0, 0, img.width, img.height],
  offset: [number, number] = [0, 0],
  trace?: SignatureTrace[],
  options: ReadSignatureOptions = {},
): Promise<SignatureReading[]> {
  const opts = { ...DEFAULT_LEXICON, ...options };
  const tagFont = options.tagFont === undefined ? bundledTagFont() : options.tagFont;
  const boxes = await detector.detect(img, band);
  const out: SignatureReading[] = [];
  const shift = (b: Box): Box => [offset[0] + b[0], offset[1] + b[1], b[2], b[3]];
  // Kästen je Pin sammeln (Pin-Lage als Schlüssel)
  const groups: { pin: PinMatch; boxes: Box[]; traces: SignatureTrace[] }[] = [];
  for (const b of boxes) {
    const t0: SignatureTrace = { box: shift(b) };
    trace?.push(t0);
    // Zahlen-Schild: niedrig und kurz (bei 1080p ~10 px Ziffern, Kasten 10–22 px hoch, 4–6 Ziffern plus Komma).
    // Obergrenze großzügig, damit Heranzoomen (F) bis etwa 2,5x hilft; ob es ein Schild ist, entscheidet der Pin.
    if (b[3] < 7 || b[3] > 64 || b[2] < 14 || b[2] > 300) {
      t0.dropped = 'size';
      continue;
    }
    const pin = findPin(img, b);
    if (!pin) {
      t0.dropped = 'no-pin';
      continue;
    }
    t0.pin = shift(pin.box);
    const g = groups.find((x) => Math.abs(x.pin.box[0] - pin.box[0]) <= 2 && Math.abs(x.pin.box[1] - pin.box[1]) <= 2);
    if (g) {
      g.boxes.push(b);
      g.traces.push(t0);
      if (pin.digitRight > g.pin.digitRight) g.pin = pin;
    } else groups.push({ pin, boxes: [b], traces: [t0] });
  }
  if (!groups.length || !reader.logProbs) {
    for (const g of groups) for (const t of g.traces) t.dropped = 'empty';
    return out;
  }
  const lexicon = lexiconFor(isKnown, options.known);
  const fitMin = options.tagFitMin ?? TAG_FIT_MIN;
  const shifts = options.shifts ?? STABILITY_SHIFTS;
  /** Urteil einer Seite: genauer Wert (exact) oder Klasse "Tausender" (kilo). */
  type Side = { tier: 'firm' | 'weak'; passes: boolean; fit: number | null };
  type Judged = { value: number; r: LexiconResult; exact: Side | null; kilo: Side | null };
  const useKilo = options.kilo !== false;
  const loose = options.looseHints !== false;
  /**
   * Ausschnitt für die Erkennung: PaddleOCR liest den Bereich mit 3 px Rand rundum (so gemessen und gelernt, der Rand
   * links enthält ein Stück Pin). BlackHaloOCR (signatureCrop 'right-of-pin') hat nie einen Pin gesehen: Dort beginnt
   * der Ausschnitt rechts vom Pin, 2 px vor der ersten Ziffer (lead), oben, unten und rechts 3 px Rand; den Rand auf die
   * Schrift bringt die Erkennung selbst (blackhalo.ts, fitToInk).
   */
  const lineCrop = (src: Rgb, region: Box, lead: number): Rgb => {
    if (reader.signatureCrop !== 'right-of-pin') return cropPadded(src, region, 3);
    // ganze Pixel (die Kästen der App sind ganzzahlig; so auch bei Kästen aus Messungen)
    const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(region[0] + Math.min(lead, Math.max(0, region[2] - 8)))));
    const y0 = Math.max(0, Math.floor(region[1] - 3));
    const x1 = Math.min(src.width, Math.ceil(region[0] + region[2] + 3));
    const y1 = Math.min(src.height, Math.ceil(region[1] + region[3] + 3));
    return crop(src, [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)]);
  };
  /**
   * Ein Schild (Bereich region, Kästen boxes) mit beiden Lesern beurteilen, für den genauen Wert und (nur wenn der beste
   * Wert auf ,000 endet) für die Klasse "Tausender" (KILO_RULES). exact null: t.dropped sagt warum; kilo null:
   * t.kilo.dropped. null = keine der beiden Seiten. hint: Widerspruchs-Kandidaten melden (Lage im Bild).
   */
  const judge = async (src: Rgb, region: Box, boxes: Box[], t: SignatureTrace, lead: number, hint?: (value: number, from: SignatureHint['from'], loose?: boolean) => void): Promise<Judged | null> => {
    const lp = await reader.logProbs!(lineCrop(src, region, lead), LEXICON_CHARS);
    const r = lp ? readLexicon(lp, lexicon.entries) : null;
    if (!r) {
      t.dropped = 'empty';
      return null;
    }
    Object.assign(t, { text: r.free, confidence: Math.exp(-Math.max(0, r.gap)), best: r.value, second: r.second, margin: r.margin, gap: r.gap, open: r.open, rival: r.rival, other: r.other });
    if (r.value < MIN_VALUE) {
      t.dropped = 'no-match';
      return null;
    }
    // Zweite Meinung: eigene Lesung der Schild-Schrift an den Kästen dieses Pins
    const tag = tagFont ? tagOpinion(src, boxes, tagFont, lexicon.values, r.value, options.ratioTie) : undefined;
    if (tag) Object.assign(t, { tag: tag.value, tagFit: tag.fit }, tag.tie ? { tagTie: true } : {});
    const passes = lexiconPasses(r, opts);
    // Was jeder Leser allein gelesen hätte: nur Widerspruchs-Kandidaten für den Tracker
    if (hint) {
      // Kandidaten des Lexikons allein nur an etwas, das nach Schild aussieht (tagShaped), nicht an Entfernungen
      const lex = tagShaped(r.free, tag !== undefined, r.foreign);
      if (lex && (passes || lexiconPasses(r, HINT_LEXICON))) hint(r.value, 'lexicon');
      else if (lex && loose && lexiconPasses(r, LOOSE_HINT)) hint(r.value, 'lexicon', true);
      // knapp dahinter der zweitbeste Wert (nur zum Anzeigen)
      if (lex && loose && r.second !== null && r.second >= MIN_VALUE && r.margin < LOOSE_SECOND && lexiconPasses(r, LOOSE_HINT)) hint(r.second, 'lexicon', true);
      if (tag && typeof tag.value === 'number' && tag.value >= MIN_VALUE) hint(tag.value, 'tag');
      else if (loose && tag && tag.agreeing.length > 0 && tag.agreeing.length <= LOOSE_TAG_MAX) for (const v of tag.agreeing) if (v >= MIN_VALUE) hint(v, 'tag', true);
    }
    let exact: Side | null = null;
    if (tag && tag.value !== null && tag.value !== r.value) t.dropped = 'tag-conflict';
    else if (!tag || tag.value !== r.value) t.dropped = passes ? 'no-tag' : 'not-sure';
    else {
      // Rettung "nur gegen eine 1 mehr/weniger knapp": Dort entscheidet die Schild-Schrift, ob die 1 da ist. Ein Wert
      // aus ihrem Lage-Entscheid (RATIO_TIE) entscheidet das nach der Breite, also gerade nicht (ein Strich vor der Zahl
      // macht aus 42,000 genauso gut 142,000); dann nur mit den eigenen Schwellen des Lexikons.
      const oneShort = r.second !== null && differByOne1(r.value, r.second) && !tag.tie;
      if (passes || (oneShort && lexiconPasses(r, TAG_LEXICON) && freeCovers(r.free, r.value))) exact = { tier: 'firm', passes, fit: tag.fit };
      // Beide lesen denselben Wert, das Lexikon nur knapp vorn: Stimme für den Tracker, allein nie bestätigt (nur
      // unsicher angezeigt). Ein Wert aus dem Lage-Entscheid zählt hier nicht (er entscheidet nach der Breite der
      // Zeile, nicht nach den Ziffern).
      else if ((!tag.tie || options.weakTie) && lexiconPasses(r, WEAK_LEXICON)) exact = { tier: 'weak', passes: false, fit: tag.fit };
      else t.dropped = 'not-sure';
    }
    // Klasse "Tausender" (KILO_RULES): dieselben Schwellen, aber nur gegen Werte außerhalb der Klasse; beide Leser
    // müssen ",000" sehen (die Schild-Schrift: nur Werte auf ,000 passen; die Erkennung: gierig "...000").
    let kilo: Side | null = null;
    if (useKilo && r.kilo) {
      const k = r.kilo;
      const kr = { gap: r.gap, margin: k.margin, open: k.open, other: r.other };
      const kPasses = lexiconPasses(kr, opts);
      const digits = r.free.replace(/[,.]/g, '');
      const kt: NonNullable<SignatureTrace['kilo']> = { margin: k.margin, open: k.open, rival: k.rival, second: k.second, tag: tag ? (tag.kilo ?? 'none') : 'absent' };
      t.kilo = kt;
      if (tag?.kilo === 'other') kt.dropped = 'tag-conflict';
      else if (tag?.kilo !== 'kilo') kt.dropped = 'no-tag';
      else if (!(digits.length >= 4 && digits.endsWith('000'))) kt.dropped = 'no-000';
      else if (kPasses) kilo = { tier: 'firm', passes: true, fit: tag.kiloFit };
      else if (lexiconPasses(kr, WEAK_LEXICON)) kilo = { tier: 'weak', passes: false, fit: tag.kiloFit };
      else kt.dropped = 'not-sure';
    }
    if (!exact && !kilo) return null;
    return { value: r.value, r, exact, kilo };
  };
  for (const g of groups) {
    const { pin } = g;
    const left = pin.right;
    // Rechts: Ende der Ziffernspur, oder ein Kasten, der dort weitergeht (unscharfe Ziffern), höchstens 5 Pinhöhen
    let right = pin.digitRight + 1;
    for (const b of g.boxes) if (b[0] <= pin.digitRight + 0.5 * pin.box[3]) right = Math.max(right, b[0] + b[2]);
    right = Math.min(right, left + 5 * pin.box[3]);
    // Höhe wie der breiteste Kasten (so hat die Erkennung die Zeilen gelernt), sonst aus der Ziffernspur
    const main = g.boxes.reduce((a, b) => (b[2] > a[2] ? b : a));
    const region: Box = [left, main[1], right - left, main[3]];
    const [first, ...rest] = g.traces;
    for (const t of rest) t.dropped = 'same-pin';
    first.region = shift(region);
    if (region[2] < 8) {
      first.dropped = 'empty';
      continue;
    }
    const cx = offset[0] + region[0] + region[2] / 2;
    const cy = offset[1] + region[1] + region[3] / 2;
    options.pins?.push({ x: cx, y: cy });
    const hint = options.hints
      ? (value: number, from: SignatureHint['from'], isLoose?: boolean) => options.hints!.push({ value, from, x: cx, y: cy, ...(isLoose ? { loose: true as const } : {}) })
      : undefined;
    // Abstand vom Pin bis 2 px vor die erste Ziffer (nur für signatureCrop 'right-of-pin')
    const lead = Math.max(0, pin.digitLeft - 2 - pin.right);
    const j = await judge(img, region, g.boxes, first, lead, hint);
    if (!j) continue;
    let tier: SignatureTier | null = j.exact?.tier ?? null;
    let why: SignatureTrace['why'] = j.exact?.tier === 'weak' ? 'agree' : undefined;
    let kTier: SignatureTier | null = j.kilo?.tier ?? null;
    let kWhy: SignatureTrace['why'] = j.kilo?.tier === 'weak' ? 'agree' : undefined;
    // Teilpixel-Probe (STABILITY_SHIFTS) für jede Lesung 'firm': dasselbe Schild um einen halben Pixel verschoben muss
    // denselben Wert auf derselben Stufe ergeben, sonst 'weak' (unstable). Stufe 'strong' wie früher: dazu die
    // Schild-Schrift nicht nur knapp vorn (TAG_FIT_MIN), in der Hauptlage und in jeder verschobenen. Ausschnitt mit Rand,
    // damit Pin und Platte für die Schild-Schrift drin sind. Was eine Lage anders liest, ist ein Widerspruchs-Kandidat.
    // Für die Klasse genauso, nur muss jede Lage die Klasse (irgendeinen Wert auf ,000) auf derselben Stufe ergeben.
    let probeExact = tier === 'firm';
    let probeKilo = kTier === 'firm';
    if (probeExact || probeKilo) {
      let weakFit = probeExact && (j.exact!.fit ?? -1) < fitMin;
      let kWeakFit = probeKilo && (j.kilo!.fit ?? -1) < fitMin;
      if (shifts.length) {
        const hMax = Math.max(pin.box[3], ...g.boxes.map((b) => b[3]));
        const all = [region, ...g.boxes, pin.box];
        const x0 = Math.max(0, Math.floor(Math.min(...all.map((b) => b[0])) - 6 * hMax));
        const y0 = Math.max(0, Math.floor(Math.min(...all.map((b) => b[1])) - 2 * hMax));
        const x1 = Math.min(img.width, Math.ceil(Math.max(...all.map((b) => b[0] + b[2])) + 3 * hMax));
        const y1 = Math.min(img.height, Math.ceil(Math.max(...all.map((b) => b[1] + b[3])) + 2 * hMax));
        const patch: Box = [x0, y0, x1 - x0, y1 - y0];
        const local = (b: Box): Box => [b[0] - x0, b[1] - y0, b[2], b[3]];
        for (const [dx, dy] of shifts) {
          if (!probeExact && !probeKilo) break;
          const tv: SignatureTrace = { box: first.box };
          const v = await judge(shiftedCrop(img, patch, dx, dy), local(region), g.boxes.map(local), tv, lead, options.probeHints === false ? undefined : hint);
          if (probeExact) {
            const ve = v?.exact;
            if (!v || !ve || ve.tier !== 'firm' || v.value !== j.value || ve.passes !== j.exact!.passes) {
              why = 'unstable';
              tier = 'weak';
              probeExact = false;
              first.unstable = { dx, dy, best: tv.best, tag: tv.tag, tagFit: tv.tagFit, dropped: tv.dropped ?? (v && ve ? (v.value !== j.value ? 'other' : 'tier') : v ? 'kilo-only' : undefined) };
              if (v && v.value !== j.value && options.probeHints !== false) hint?.(v.value, 'lexicon');
            } else if ((ve.fit ?? -1) < fitMin) weakFit = true;
          }
          if (probeKilo) {
            const vk = v?.kilo;
            if (!v || !vk || vk.tier !== 'firm' || vk.passes !== j.kilo!.passes) {
              kWhy = 'unstable';
              kTier = 'weak';
              probeKilo = false;
              first.kilo!.unstable = { dx, dy, best: tv.best, dropped: tv.kilo?.dropped ?? (vk ? 'tier' : v ? undefined : tv.dropped) };
              if (v && !isKiloValue(v.value) && options.probeHints !== false) hint?.(v.value, 'lexicon');
            } else if ((vk.fit ?? -1) < fitMin) kWeakFit = true;
          }
        }
      }
      if (probeExact) {
        if (weakFit) why = 'tag-weak';
        else tier = 'strong';
      }
      if (probeKilo) {
        if (kWeakFit) kWhy = 'tag-weak';
        else kTier = 'strong';
      }
    }
    if (tier) {
      first.tier = tier;
      if (why) first.why = why;
    }
    if (kTier) {
      first.kilo!.tier = kTier;
      if (kWhy) first.kilo!.why = kWhy;
    }
    if (options.tiers && tier && !options.tiers.includes(tier)) tier = null;
    if (options.tiers && kTier && !options.tiers.includes(kTier)) kTier = null;
    if (!tier && !kTier) continue;
    const { r } = j;
    out.push({
      value: r.value,
      text: signatureFormats(r.value)[0],
      confidence: Math.exp(-Math.max(0, r.gap)),
      margin: r.margin,
      gap: r.gap,
      open: r.open,
      ...(tier
        ? { sure: tier === 'strong' && j.exact!.passes, source: j.exact!.tier === 'weak' ? ('agree' as const) : j.exact!.passes ? ('both' as const) : ('tag' as const), tier }
        : { sure: false, exact: false as const }),
      ...(r.kilo && useKilo ? { kilo: kTier, kiloSure: kTier === 'strong' && j.kilo!.passes } : {}),
      look: signatureLook(img, pin.box, region, offset),
      x: cx,
      y: cy,
    });
  }
  return out;
}


// Live-Kontakte (Tracker) und liveFrame: tracker.ts
export * from './tracker.js';
