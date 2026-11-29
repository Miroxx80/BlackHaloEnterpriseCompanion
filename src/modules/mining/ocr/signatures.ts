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
 * - 'strong': die frühere Lesung (beide Leser, Lexikon-Schwellen, TAG_FIT_MIN, Teilpixel-Probe). Ist sie dazu sure
 *   und hat der Wert keinen bekannten Zwilling mit einer 1 mehr/weniger, genügt ein Bild (wie bisher).
 * - 'firm': dasselbe ohne TAG_FIT_MIN (Teilpixel-Probe bestanden).
 * - 'weak': beide Leser lesen denselben Wert, das Lexikon ist aber nur knapp vorn (WEAK_LEXICON), oder die Lesung
 *   'firm' kippt schon einen halben Pixel daneben (Teilpixel-Probe).
 * 'firm' und 'weak' werden nie aus einem Bild angezeigt. Der Tracker bestätigt sie erst, wenn derselbe Wert in
 * mehreren verschiedenen Blicken gelesen wurde (Hintergrund ums Schild hat sich geändert, SignatureLook) und kein
 * Blick in derselben Zeit einen verwechselbaren Wert gelesen hat (SignatureHint). Das hilft gegen Fehler, die der
 * Hintergrund macht (er wechselt beim Anfliegen schnell); gegen Fehler, die die Glyphe selbst in jedem Bild gleich
 * macht (überstrahlte führende 1, Strich vor der Zahl), hilft es nur teilweise, siehe SignatureTracker.
 */
import { fileURLToPath } from 'node:url';
import type { LineReader, TextDetector } from './engine.js';
import { cropPadded, type Rgb } from './image.js';
import type { Box } from './layout.js';
import { buildLexicon, differByOne1, freeCovers, LEXICON_CHARS, type LexiconEntry, type LexiconResult, readLexicon, signatureFormats } from './lexicon.js';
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
  /** Mit Tausendertrenner gelesen (sicherer: unterscheidet von anderen HUD-Zahlen). */
  separator: boolean;
  /** Eine 0/6/8/9 war zweifelhaft. */
  ambiguous: boolean;
  /** Lexikon-Lesung: Abstände zum zweitbesten bekannten Wert, zum freien Pfad, zu Zahlen mit einer Ziffer Unterschied. */
  margin?: number;
  gap?: number;
  open?: number;
  /**
   * Stufe 'strong' und Lexikon sicher und die Schild-Schrift liest denselben Wert (source 'both'): Eine Lesung genügt,
   * wenn der Wert keinen bekannten Zwilling mit einer 1 mehr/weniger hat (SignatureTracker).
   */
  sure?: boolean;
  /**
   * Wer las: 'both' (Lexikon-Schwellen erfüllt und die Schild-Schrift liest denselben Wert), 'tag' (Lexikon allein
   * zu knapp, aber sein bester Wert ist genau der, den die Schild-Schrift liest, Rettung "nur eine 1 knapp"),
   * 'agree' (beide lesen denselben Wert, das Lexikon nur knapp vorn: WEAK_LEXICON, Stufe 'weak'). 'lexicon'
   * (Lexikon allein) liefert readSignatures nicht mehr.
   */
  source?: 'lexicon' | 'both' | 'tag' | 'agree';
  /** Stufe der Lesung (siehe Kopf der Datei); fehlt nur bei Lesungen von außen (Tests), dann gilt 'strong'. */
  tier?: SignatureTier;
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
const TIER_RANK: Record<SignatureTier, number> = { weak: 1, firm: 2, strong: 3 };

/**
 * Was ein Leser allein an einem Schild gelesen hätte (keine Lesung, nur ein Kandidat): die Schild-Schrift mit einem
 * eindeutigen Wert, oder das Lexikon mit DEFAULT_LEXICON bzw. HINT_LEXICON. Auch die Teilpixel-Lagen der Probe
 * liefern solche Kandidaten. Der Tracker bestätigt keinen Wert, solange in derselben Zeit ein verwechselbarer Wert
 * (eine Ziffer anders, eine 1 mehr oder weniger) als Kandidat oder Lesung vorkam. Nie selbst angezeigt.
 */
export interface SignatureHint {
  value: number;
  /** Wer ihn las. */
  from: 'tag' | 'lexicon';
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

export const MIN_VALUE = 1500;
export const MAX_VALUE = 300_000;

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
export const TAG_LEXICON: LexiconOptions = { maxGap: 2, minMargin: 1, minOpen: 2, maxOther: 0.1 };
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
export const STABILITY_SHIFTS: readonly (readonly [number, number])[] = [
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
 * zeigt der Tracker nie an.
 */
export const WEAK_LEXICON: LexiconOptions = { maxGap: 4, minMargin: 1e-6, minOpen: -Infinity, maxOther: 0.2 };
/**
 * Widerspruchs-Kandidat aus dem Lexikon allein (SignatureHint), lockerer als DEFAULT_LEXICON: Was die Erkennung mit
 * diesem Abstand liest, ist plausibel genug, um eine knappe Bestätigung eines Nachbarwerts zu verhindern.
 */
export const HINT_LEXICON: LexiconOptions = { maxGap: 3, minMargin: 2, minOpen: 1, maxOther: 0.15 };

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
): { value: number | null | 'disagree'; fit: number | null; tie: boolean } | undefined {
  let located = false;
  let fit: number | null = null;
  let tie = false;
  const seen = new Set<number>();
  for (const b of boxes) {
    const t = readTag(img, b, model, values, { ratioTie });
    if (!t) continue;
    located = true;
    if (t.value !== null) seen.add(t.value);
    if (t.tie) tie = true;
    const c = t.check(lexValue);
    if (c && (fit === null || c.slotMargin > fit)) fit = c.slotMargin;
  }
  if (!located) return undefined;
  return { value: seen.size === 0 ? null : seen.size === 1 ? [...seen][0] : 'disagree', fit, tie };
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
 * hätte, landet als Widerspruchs-Kandidat in options.hints (SignatureHint). Ob eine Lesung angezeigt wird, entscheidet
 * der SignatureTracker: 'firm' und 'weak' nie aus einem Bild. Werte, die keine bekannte Signatur sind (z. B. zwei
 * Kontakte auf einer Zahl), werden nicht gelesen.
 * Rechenzeit: wie vor dem Mehrbild-Prinzip, nur läuft die Probe (2 Erkennungen) jetzt auch dort, wo die
 * Schild-Schrift knapp ist (tag-weak; früher dort Abbruch), dazu der Hintergrund je Lesung (signatureLook, ~0,6 ms).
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
  type Judged = { value: number; passes: boolean; r: LexiconResult; fit: number | null; tier: 'firm' | 'weak' };
  /**
   * Ein Schild (Bereich region, Kästen boxes) mit beiden Lesern beurteilen; ohne dropped: Lesung der Stufe 'firm' oder
   * 'weak'. hint: Widerspruchs-Kandidaten melden (Lage im Bild).
   */
  const judge = async (src: Rgb, region: Box, boxes: Box[], t: SignatureTrace, hint?: (value: number, from: SignatureHint['from']) => void): Promise<Judged | null> => {
    const lp = await reader.logProbs!(cropPadded(src, region, 3), LEXICON_CHARS);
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
      if (passes || lexiconPasses(r, HINT_LEXICON)) hint(r.value, 'lexicon');
      if (tag && typeof tag.value === 'number' && tag.value >= MIN_VALUE) hint(tag.value, 'tag');
    }
    if (tag && tag.value !== null && tag.value !== r.value) {
      t.dropped = 'tag-conflict';
      return null;
    }
    if (tag?.value !== r.value) {
      t.dropped = passes ? 'no-tag' : 'not-sure';
      return null;
    }
    // Rettung "nur gegen eine 1 mehr/weniger knapp": Dort entscheidet die Schild-Schrift, ob die 1 da ist. Ein Wert
    // aus ihrem Lage-Entscheid (RATIO_TIE) entscheidet das nach der Breite, also gerade nicht (ein Strich vor der Zahl
    // macht aus 42,000 genauso gut 142,000); dann nur mit den eigenen Schwellen des Lexikons.
    const oneShort = r.second !== null && differByOne1(r.value, r.second) && !tag.tie;
    if (passes || (oneShort && lexiconPasses(r, TAG_LEXICON) && freeCovers(r.free, r.value))) return { value: r.value, passes, r, fit: tag.fit, tier: 'firm' };
    // Beide lesen denselben Wert, das Lexikon nur knapp vorn: Stimme für den Tracker, nie allein angezeigt. Ein Wert
    // aus dem Lage-Entscheid zählt hier nicht (er entscheidet nach der Breite der Zeile, nicht nach den Ziffern).
    if ((!tag.tie || options.weakTie) && lexiconPasses(r, WEAK_LEXICON)) return { value: r.value, passes: false, r, fit: tag.fit, tier: 'weak' };
    t.dropped = 'not-sure';
    return null;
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
    const hint = options.hints ? (value: number, from: SignatureHint['from']) => options.hints!.push({ value, from, x: cx, y: cy }) : undefined;
    const j = await judge(img, region, g.boxes, first, hint);
    if (!j) continue;
    let tier: SignatureTier = j.tier;
    let why: SignatureTrace['why'] = j.tier === 'weak' ? 'agree' : undefined;
    // Teilpixel-Probe (STABILITY_SHIFTS) für jede Lesung 'firm': dasselbe Schild um einen halben Pixel verschoben muss
    // denselben Wert auf derselben Stufe ergeben, sonst 'weak' (unstable). Stufe 'strong' wie früher: dazu die
    // Schild-Schrift nicht nur knapp vorn (TAG_FIT_MIN), in der Hauptlage und in jeder verschobenen. Ausschnitt mit Rand,
    // damit Pin und Platte für die Schild-Schrift drin sind. Was eine Lage anders liest, ist ein Widerspruchs-Kandidat.
    if (tier === 'firm') {
      let weakFit = (j.fit ?? -1) < fitMin;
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
          const tv: SignatureTrace = { box: first.box };
          const v = await judge(shiftedCrop(img, patch, dx, dy), local(region), g.boxes.map(local), tv, options.probeHints === false ? undefined : hint);
          if (!v || v.tier !== 'firm' || v.value !== j.value || v.passes !== j.passes) {
            why = 'unstable';
            tier = 'weak';
            first.unstable = { dx, dy, best: tv.best, tag: tv.tag, tagFit: tv.tagFit, dropped: tv.dropped ?? (v ? (v.value !== j.value ? 'other' : 'tier') : undefined) };
            if (v && v.value !== j.value && options.probeHints !== false) hint?.(v.value, 'lexicon');
            break;
          }
          if ((v.fit ?? -1) < fitMin) weakFit = true;
        }
      }
      if (!why) {
        if (weakFit) why = 'tag-weak';
        else tier = 'strong';
      }
    }
    first.tier = tier;
    if (why) first.why = why;
    if (options.tiers && !options.tiers.includes(tier)) continue;
    const { r, passes } = j;
    out.push({
      value: r.value,
      text: signatureFormats(r.value)[0],
      confidence: Math.exp(-Math.max(0, r.gap)),
      separator: true,
      ambiguous: false,
      margin: r.margin,
      gap: r.gap,
      open: r.open,
      sure: tier === 'strong' && passes,
      source: j.tier === 'weak' ? 'agree' : passes ? 'both' : 'tag',
      tier,
      look: signatureLook(img, pin.box, region, offset),
      x: cx,
      y: cy,
    });
  }
  return out;
}

export interface LiveContact {
  value: number;
  firstSeen: number;
  lastSeen: number;
  /** Wie oft gelesen (im Bestätigungsfenster und danach). */
  hits: number;
  x: number;
  y: number;
}

export interface TrackerOptions {
  /** Lesungen so lange zur Bestätigung heranziehen. */
  windowMs: number;
  /** Bestätigte Kontakte so lange zeigen, nachdem sie zuletzt gelesen wurden. */
  holdMs: number;
  /** Freie Lesung (ohne Stufe und margin, nur noch Tests): eine genügt ab dieser Sicherheit (mit Komma, bekannt, ohne 0/6/8/9-Zweifel). */
  singleConfidence: number;
  /**
   * Feste Cockpit-Anzeige (gleicher Wert an gleicher Stelle, ignorieren): mindestens stuckMs lang und mindestens
   * stuckFrames Bilder gesehen, in mindestens stuckCoverage der Bilder dieser Zeit. Kurze Lücken (einzelne verpasste
   * Lesungen) beenden die Folge nicht, erst stuckGapMs ohne den Wert (und mehr als ein Bild).
   */
  stuckFrames: number;
  stuckMs: number;
  stuckGapMs: number;
  stuckCoverage: number;
  /**
   * Erster bis letzter Blick im Fenster mindestens so weit auseinander (Blicke und freie Lesungen). Bei den
   * Standardwerten für Blicke ohne eigene Wirkung: minLooks 3 Blicke, je lookMinMs nach jedem anderen, liegen schon
   * mindestens 1,2 s auseinander. Wirkt bei freien Lesungen und wenn lookMinMs kleiner gesetzt wird.
   */
  minSpreadMs: number;
  /** So viele verschiedene Blicke auf denselben Wert braucht eine Bestätigung über mehrere Bilder (siehe DEFAULT_TRACKER). */
  minLooks: number;
  /** Ein neuer Blick liegt mindestens so lange nach jedem schon gezählten. */
  lookMinMs: number;
  /** und sein Hintergrund (lookDiff) unterscheidet sich von jedem schon gezählten mindestens so stark. */
  lookMinBg: number;
  /**
   * Wert mit bekanntem 1-Zwilling: so viele der gezählten Blicke müssen 'strong' sein. 2 statt 1 (Folgen-Angriff,
   * gleichbleibender Strich vor der Zahl: 4 statt 8 falsch bestätigt; Preis: ohne Fehler 75 statt 83 von 189 richtig
   * bestätigt, an den Zeitachsen der sechs Sitzungen 0).
   */
  twinStrongLooks: number;
  /**
   * Blicke zählen je Spur (Wert und Lage), nicht je Wert im ganzen Band: Eine Lesung gehört zur nächsten Spur desselben
   * Werts, deren letzte Lesung höchstens trackPx + trackPxPerS * (Sekunden seither) entfernt ist (Mitte des Kastens).
   */
  trackPx: number;
  trackPxPerS: number;
}

// Zeiten statt Bildzahlen, damit das Verhalten nicht vom Takt abhängt (früher ~1,4 s je Bild, jetzt 3–4 Bilder/s).
// - Feste Anzeigen: "120 Bilder" hieß früher ~2,5 Minuten; bei 4 Bildern/s wären es 30 s, und ein echter Kontakt, den
//   man beim Abbau lange still anschaut, würde verworfen. Deshalb zusätzlich stuckMs = 2 Minuten. Und weil bei 4
//   Bildern/s in 2 Minuten ~480 Lesungen nötig sind, darf nicht jede einzelne verpasste Lesung die Folge beenden: Lücken
//   bis stuckGapMs zählen mit, solange der Wert in mindestens 80 % der Bilder gelesen wurde. Gezählt werden hier
//   weiter Bilder, nicht Blicke: Eine feste Anzeige hat keinen wechselnden Hintergrund, über Blicke würde sie also nie
//   bestätigt; anzeigen könnte sie nur der Sofort-Weg (sure), und für den gilt diese Regel unverändert.
// - Bestätigung über mehrere Bilder (Mehrbild-Prinzip, 2026-11-29): gezählt werden Blicke, nicht Bilder, und zwar je
//   Spur (Wert und Lage, trackPx/trackPxPerS), nicht je Wert im ganzen Band: drei einzelne Fehllesungen an drei
//   Schildern sind kein Kontakt. Ein Bild ist ein neuer Blick, wenn es mindestens lookMinMs nach jedem schon gezählten
//   Blick der Spur kommt und sein Hintergrund ums Schild (am Pin ausgerichtet, ohne HUD-Striche, lookDiff) sich von
//   jedem schon gezählten um mindestens lookMinBg unterscheidet. Bei 3–4 Bildern/s sind aufeinanderfolgende Bilder fast
//   gleich: Ein Lesefehler, den ein heller Fleck hinter einer Ziffer macht, wiederholt sich dort in jedem Bild und darf
//   nicht als mehrere Stimmen zählen. Beim Anfliegen ändert sich der Hintergrund schnell; dann kommen die Blicke schnell
//   zusammen.
//   lookMinBg 5 (gemessen 2026-11-29 mit genau diesem lookDiff; scratchpad mf/fix2): dasselbe gespeicherte Bild um
//   ±0,5 px verschoben, Helligkeit ±4 %, Rauschen: höchstens 2,0 (96 Paare); nur Helligkeit x0,85–1,15: höchstens 2,7;
//   1 px verschoben: höchstens 1,7. Aufeinanderfolgende gespeicherte Bilder desselben Kontakts (~4,5 s, 34 Paare):
//   zwei Gruppen, 25 Paare 1,5–4,3 (dunkler Himmel, nichts geändert) und 9 Paare 6,9–15,8 (der Hintergrund hat sich
//   geändert); 4, 5 und 6 ergeben an den Zeitachsen dasselbe. 5 liegt knapp 2x über dem Rauschen. Nicht an dichten
//   Bildern kalibriert (es gab keine): der Dev-Schalter "Radar: jedes Bild speichern" schreibt lookDiff jeder Lesung
//   in den Trace (votes, bgDiff), der nächste Flug soll die Schwelle prüfen. Der frühere Rand ohne HUD-Maske maß das
//   Kursband mit (Angriff "hud": Strichband unter der Platte scrollt, sonst alles gleich -> 2 / 5 / 2 falsch bestätigt;
//   mit Maske 0 / 0 / 0).
// - minLooks 3 statt 2 (Folgen-Angriff 2026-11-29: künstliche Kontakte aus 20 Bildern im Live-Takt, Hintergrund und
//   Teilpixel-Lage je Bild neu, Glyphen-Fehler verblasste 1 / Strich vor der Zahl / abgeschnittener Anfang / 8 -> 6):
//   Schwankt die Stärke des Fehlers von Bild zu Bild, bestätigten 2 Blicke mehr falsche Kontakte (Strich: 4 statt 2 vor
//   dem Fix der Widerspruchs-Regel). Bleibt der Fehler gleich, helfen weder 2 noch 3 Blicke. Zahlen:
//   docs/research/mining-companion.md, "Mehrbild-Prinzip".
// - Bitgleiche Bilder (add mit repeat) sind kein neuer Beleg: Sie halten angezeigte Kontakte und feste Anzeigen fest.
export const DEFAULT_TRACKER: TrackerOptions = {
  windowMs: 20_000,
  holdMs: 45_000,
  singleConfidence: 0.97,
  stuckFrames: 120,
  stuckMs: 120_000,
  stuckGapMs: 3_000,
  stuckCoverage: 0.8,
  minSpreadMs: 800,
  minLooks: 3,
  lookMinMs: 600,
  lookMinBg: 5,
  twinStrongLooks: 2,
  trackPx: 40,
  trackPxPerS: 150,
};

/**
 * Entscheidung des Trackers zu einer Lesung (für die Fehlersuche, SignatureTracker.votes()): shown = schon angezeigt,
 * confirmed = jetzt bestätigt (why 'sure' oder 'looks'), hold = noch nicht (why: Grund), ignored = feste Anzeige.
 * look: 'first' (erster Blick auf den Wert an dieser Stelle: neue Spur), 'new' (neuer Blick), 'same' (gleicher Blick wie ein
 * schon gezählter: zu kurz danach oder Hintergrund kaum anders), 'repeat' (bitgleiches Bild). bgDiff: kleinster lookDiff zu
 * den gezählten Blicken (null = nicht vergleichbar), moved: Weg des Pins zum ähnlichsten in px.
 */
export interface SignatureVote {
  value: number;
  tier: SignatureTier | 'free';
  look?: 'first' | 'new' | 'same' | 'repeat';
  bgDiff?: number | null;
  moved?: number;
  /** Gezählte Blicke auf den Wert an dieser Stelle (Spur) im Fenster (mit diesem). */
  looks?: number;
  result: 'shown' | 'confirmed' | 'hold' | 'ignored';
  /**
   * confirmed: 'sure' (ein Bild 'strong' und sure, Wert ohne 1-Zwilling) oder 'looks' (genug Blicke). hold:
   * 'conflict:W' (verwechselbarer Wert W im Fenster gelesen, als Kandidat gemeldet oder schon angezeigt), 'looks' (zu
   * wenige Blicke auf dieser Spur), 'spread' (Blicke zu dicht), 'no-firm' (kein Blick der Stufe 'firm' oder besser),
   * 'one1' (Wert hat einen bekannten Zwilling mit einer 1 mehr/weniger und zu wenige Blicke sind 'strong'), 'repeat',
   * 'free' (freie Lesung, alte Regel). looks: gezählte Blicke der Spur.
   */
  why?: string;
}

/** Eine Ziffer anders (gleiche Länge) oder eine 1 mehr/weniger. */
export function confusableSignatures(a: number, b: number): boolean {
  if (a === b) return false;
  const s = String(a);
  const t = String(b);
  if (s.length !== t.length) return differByOne1(a, b);
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s[i] !== t[i]) n++;
  return n === 1;
}

/**
 * Widerspruch für den Tracker: verwechselbar (confusableSignatures) oder eine 1 mehr/weniger und dazu eine Ziffer
 * anders (Doppelfehler: überstrahlte führende 1 und 6 -> 8, 14,160 -> 4180).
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

interface Look {
  t: number;
  tier: SignatureTier;
  look?: SignatureLook;
}

/** Blicke auf einen Wert an einer Stelle (Spur); x, y, t: letzte Lesung. */
interface Track {
  looks: Look[];
  x: number;
  y: number;
  t: number;
}

/**
 * Sammelt Lesungen über mehrere Bilder und liefert bestätigte Kontakte. Regeln (Mehrbild-Prinzip, 2026-11-29):
 *
 * 1. Sofort (ein Bild): Lesung 'strong' und sure (beide Leser sicher, Teilpixel-Probe bestanden), der Wert hat keinen
 *    bekannten Zwilling mit einer 1 mehr oder weniger, und kein Widerspruch (Regel 3). Das ist der frühere Sofort-Weg,
 *    nur ohne die Werte, bei denen der bekannte systematische Fehler (überstrahlte oder abgeschnittene führende 1:
 *    17,080 -> 7080; Strich vor der Zahl: 42,000 -> 142000) einen anderen bekannten Wert ergibt; das sind 112 der 322
 *    bekannten Werte, darunter 2,000, 7,080, 17,080, 17,200, 42,000, 48,000, 60,000, 72,000.
 * 2. Über mehrere Blicke: mindestens minLooks verschiedene Blicke auf denselben Wert an derselben Stelle (Spur; siehe
 *    DEFAULT_TRACKER: Zeit und Hintergrund) in windowMs, mindestens einer 'firm' oder besser, und bei einem Wert mit
 *    1-Zwilling mindestens twinStrongLooks 'strong' (der zweite Leser hat dann die Breite der Zeile auch unter der
 *    Teilpixel-Probe gesehen). 'weak'-Blicke zählen mit, entscheiden aber nie allein.
 * 3. Widerspruch blockiert, ohne Mehrheitsentscheid (conflictingSignatures: eine Ziffer anders, eine 1 mehr oder
 *    weniger, oder beides wie 14,160 -> 4180): Hat in windowMs irgendein Bild einen solchen Wert gelesen, als Lesung
 *    jeder Stufe oder als Kandidat eines Lesers allein (SignatureHint), oder wird ein solcher Wert schon angezeigt (auch
 *    wenn er seit mehr als windowMs nicht mehr gelesen wurde), wird der Wert nicht bestätigt. Gesucht wird im ganzen
 *    Band (zwei echte Kontakte mit verwechselbaren Werten gleichzeitig: dann eben nur der erste). Grund: Schwankt die
 *    Störung von Blick zu Blick, liest irgendein Blick den wahren Wert oder den Zwilling; das hält die Regel auf.
 *
 * Was das nicht aufhält: ein Fehler der Glyphe, der in jedem Blick gleich ist und bei dem weder der wahre Wert noch
 * ein Zwilling je auftaucht (eine 1, die ein Asteroid hinter dem Schild beim ganzen Anflug überstrahlt; ein Strich,
 * der vor der Zahl stehen bleibt). Dagegen hilft keine Abstimmung (Folgen-Angriff, gleichbleibende Störung, 20 Bilder
 * je Kontakt: 12 / 4 / 5 falsch bestätigte Kontakte bei verblasster 1 / Strich / abgeschnittenem Anfang, früher
 * 12 / 8 / 8); bei voller Deckung zeigt das Bild auch für das Auge den falschen Wert. Helfen kann nur ein
 * geometrischer Leser (Abstand Pin -> erste Ziffer), offen. Bitgleiche Bilder und Bilder, in denen sich ums Schild nur
 * HUD-Striche bewegen, bestätigen dagegen nichts, was nicht ein Bild schon sofort bestätigt (Folgen-Angriff "gleich"
 * und "hud": 0). Bestätigte Kontakte bleiben holdMs nach der letzten Lesung stehen; ein später gelesener Widerspruch
 * nimmt sie nicht zurück (gemessen: half in keinem Angriff, kostete Anzeigen). Freie Lesungen (ohne Stufe und margin,
 * nur noch Tests) folgen der alten Regel (1 sehr sichere, sonst 2/3).
 */
export class SignatureTracker {
  /** Freie Lesungen (alte Regel). */
  private readings: { value: number; t: number; x: number; y: number }[] = [];
  /** Spuren je Wert mit den gezählten Blicken im Fenster. */
  private tracks = new Map<number, Track[]>();
  /** Alle Lesungen und Kandidaten im Fenster (für den Widerspruch). */
  private seen: { value: number; t: number }[] = [];
  private confirmed = new Map<number, LiveContact>();
  /** Feste Anzeigen: Schlüssel -> Beginn der Folge, zuletzt gesehen (Zeit, Bildnummer), Bilder mit Lesung. */
  private stuck = new Map<string, { since: number; lastSeen: number; lastFrame: number; firstFrame: number; hits: number }>();
  private ignored = new Set<string>();
  /** Bildnummer (jeder Aufruf von add ist ein Bild). */
  private frame = 0;
  private lastVotes: SignatureVote[] = [];
  private twinCache = new Map<number, boolean>();

  private readonly opts: TrackerOptions;

  /** opts: fehlende Werte aus DEFAULT_TRACKER. */
  constructor(
    private readonly isKnown: (value: number) => boolean,
    opts: Partial<TrackerOptions> = {},
  ) {
    this.opts = { ...DEFAULT_TRACKER, ...opts };
  }

  /** Hat v einen bekannten Zwilling mit einer 1 mehr oder weniger? */
  hasOneTwin(v: number): boolean {
    let r = this.twinCache.get(v);
    if (r === undefined) {
      r = oneTwins(v).some((w) => this.isKnown(w));
      this.twinCache.set(v, r);
    }
    return r;
  }

  /** Entscheidungen zu den Lesungen des letzten add (Fehlersuche, Dev-Bilder). */
  votes(): SignatureVote[] {
    return this.lastVotes;
  }

  /**
   * Lesungen eines Bilds hinzufügen. Gibt true zurück, wenn sich die Liste der Kontakte geändert hat.
   * repeat: Das Bild ist bitgleich zum vorigen (list = dessen Lesungen). Hält angezeigte Kontakte und feste Anzeigen
   * fest, zählt aber nicht als weiteres Bild für die Bestätigung. hints: Widerspruchs-Kandidaten dieses Bilds
   * (readSignatures, options.hints).
   */
  add(list: SignatureReading[], now: number, repeat = false, hints: readonly SignatureHint[] = []): boolean {
    let changed = this.expire(now);
    const frame = ++this.frame;
    const o = this.opts;
    const votes: SignatureVote[] = [];
    this.lastVotes = votes;
    if (!repeat) {
      for (const h of hints) this.seen.push({ value: h.value, t: now });
      for (const r of list) this.seen.push({ value: r.value, t: now });
    }
    for (const r of list) {
      const tier: SignatureTier | 'free' = r.tier ?? (r.margin !== undefined ? 'strong' : 'free');
      // Feste Anzeigen erkennen: gleicher Wert an (fast) gleicher Stelle über sehr lange Zeit
      const key = `${r.value}@${Math.round(r.x / 6)}:${Math.round(r.y / 6)}`;
      if (this.ignored.has(key)) {
        votes.push({ value: r.value, tier, result: 'ignored', why: 'stuck' });
        continue;
      }
      let run = this.stuck.get(key);
      if (run && run.lastFrame === frame) {
        // zweite Lesung desselben Schlüssels im selben Bild: kein weiteres Bild
      } else {
        if (!run || this.gapEnds(run, now, frame)) {
          run = { since: now, lastSeen: now, lastFrame: frame, firstFrame: frame, hits: 0 };
          this.stuck.set(key, run);
        }
        run.hits++;
        run.lastSeen = now;
        run.lastFrame = frame;
      }
      if (run.hits >= o.stuckFrames && now - run.since >= o.stuckMs && run.hits / (frame - run.firstFrame + 1) >= o.stuckCoverage) {
        this.ignored.add(key);
        this.stuck.delete(key);
        if (this.confirmed.delete(r.value)) changed = true;
        votes.push({ value: r.value, tier, result: 'ignored', why: 'stuck' });
        continue;
      }
      const existing = this.confirmed.get(r.value);
      if (existing) {
        existing.lastSeen = now;
        existing.hits++;
        existing.x = r.x;
        existing.y = r.y;
        changed = true;
        if (!repeat && tier !== 'free') this.countLook(r, tier, now);
        votes.push({ value: r.value, tier, result: 'shown' });
        continue;
      }
      if (repeat) {
        votes.push({ value: r.value, tier, look: 'repeat', result: 'hold', why: 'repeat' });
        continue;
      }
      if (tier === 'free') {
        if (this.addFree(r, now)) changed = true;
        votes.push({ value: r.value, tier, result: this.confirmed.has(r.value) ? 'confirmed' : 'hold', why: 'free' });
        continue;
      }
      const lk = this.countLook(r, tier, now);
      const looks = lk.track.looks;
      const vote: SignatureVote = { value: r.value, tier, look: lk.state, bgDiff: lk.bgDiff, moved: lk.moved, looks: looks.length, result: 'hold' };
      votes.push(vote);
      // Widerspruch: im Fenster gelesen oder gemeldet, oder schon angezeigt (auch wenn seine letzte Lesung länger als
      // windowMs her ist: 17,080 angezeigt, dann bleibt die 1 überstrahlt -> 7080 nicht daneben bestätigen)
      const conflict =
        this.seen.find((s) => conflictingSignatures(s.value, r.value)) ?? [...this.confirmed.values()].find((c) => conflictingSignatures(c.value, r.value));
      const twin = this.hasOneTwin(r.value);
      const times = looks.map((l) => l.t);
      const best = Math.max(...looks.map((l) => TIER_RANK[l.tier]));
      if (conflict) vote.why = `conflict:${conflict.value}`;
      else if (tier === 'strong' && r.sure && !twin) vote.why = 'sure';
      else if (looks.length < o.minLooks) vote.why = 'looks';
      else if (Math.max(...times) - Math.min(...times) < o.minSpreadMs) vote.why = 'spread';
      else if (best < TIER_RANK.firm) vote.why = 'no-firm';
      else if (twin && looks.filter((l) => l.tier === 'strong').length < o.twinStrongLooks) vote.why = 'one1';
      else vote.why = 'looks-ok';
      if (vote.why === 'sure' || vote.why === 'looks-ok') {
        if (vote.why === 'looks-ok') vote.why = 'looks';
        vote.result = 'confirmed';
        this.confirmed.set(r.value, { value: r.value, firstSeen: now, lastSeen: now, hits: looks.length, x: r.x, y: r.y });
        changed = true;
      }
    }
    // Folgen fester Anzeigen beenden, die länger als die erlaubte Lücke nicht gesehen wurden
    for (const [key, run] of this.stuck) if (this.gapEnds(run, now, frame)) this.stuck.delete(key);
    return changed;
  }

  /**
   * Blick zählen: neu, wenn er mindestens lookMinMs nach jedem gezählten Blick auf denselben Wert kommt und sein
   * Hintergrund sich von jedem um mindestens lookMinBg unterscheidet (ohne Hintergrund, z. B. in Tests: nur die Zeit;
   * nicht vergleichbar: gleicher Blick). Sonst gilt er als derselbe Blick wie der ähnlichste und hebt höchstens dessen
   * Stufe (eine 'strong'-Lesung im selben Blick macht ihn 'strong').
   */
  private countLook(r: SignatureReading, tier: SignatureTier, now: number): { state: 'first' | 'new' | 'same'; track: Track; bgDiff?: number | null; moved?: number } {
    let tracks = this.tracks.get(r.value);
    if (!tracks) this.tracks.set(r.value, (tracks = []));
    // Spur: die nächste, deren letzte Lesung nah genug ist (Radius wächst mit der Zeit seither, Anflug/Drehen)
    let track: Track | undefined;
    let bestDist = Infinity;
    for (const tr of tracks) {
      const dist = Math.hypot(r.x - tr.x, r.y - tr.y);
      const reach = this.opts.trackPx + (this.opts.trackPxPerS * Math.max(0, now - tr.t)) / 1000;
      if (dist <= reach && dist < bestDist) {
        bestDist = dist;
        track = tr;
      }
    }
    const entry: Look = { t: now, tier, look: r.look };
    if (!track) {
      track = { looks: [entry], x: r.x, y: r.y, t: now };
      tracks.push(track);
      return { state: 'first', track };
    }
    track.x = r.x;
    track.y = r.y;
    track.t = Math.max(track.t, now);
    const list = track.looks;
    let same: Look | null = null;
    let minDiff: number | null | undefined;
    let closest: Look | null = null;
    for (const l of list) {
      const d = r.look && l.look ? lookDiff(l.look, r.look) : undefined;
      if (d !== undefined && d !== null && (minDiff === undefined || minDiff === null || d < minDiff)) {
        minDiff = d;
        closest = l;
      } else if (d === null && minDiff === undefined) minDiff = null;
      const differs = d === undefined ? true : d !== null && d >= this.opts.lookMinBg;
      if (now - l.t < this.opts.lookMinMs || !differs) same ??= l;
    }
    const ref = closest ?? list[list.length - 1];
    const moved = r.look && ref.look ? Math.hypot(r.look.pin[0] - ref.look.pin[0], r.look.pin[1] - ref.look.pin[1]) : undefined;
    if (same) {
      if (TIER_RANK[tier] > TIER_RANK[same.tier]) same.tier = tier;
      return { state: 'same', track, bgDiff: minDiff, moved };
    }
    list.push(entry);
    return { state: 'new', track, bgDiff: minDiff, moved };
  }

  /** Freie Lesung (ohne Stufe und margin): einmal sehr sicher mit Komma und bekannt, bekannt mit Komma 2, sonst 3 Bilder. */
  private addFree(r: SignatureReading, now: number): boolean {
    const o = this.opts;
    this.readings.push({ value: r.value, t: now, x: r.x, y: r.y });
    // Gezählt werden Bilder, nicht Lesungen: zwei Lesungen aus demselben Bild sind dieselben Pixel.
    const times = this.readings.filter((x) => x.value === r.value).map((x) => x.t);
    const count = new Set(times).size;
    const spread = Math.max(...times) - Math.min(...times);
    const known = this.isKnown(r.value);
    const solo = r.separator && !r.ambiguous && r.confidence >= o.singleConfidence && known;
    const needed = known && r.separator ? 2 : 3;
    if ((count >= needed && spread >= o.minSpreadMs) || solo) {
      this.confirmed.set(r.value, { value: r.value, firstSeen: now, lastSeen: now, hits: count, x: r.x, y: r.y });
      return true;
    }
    return false;
  }

  /** Lücke zu groß: mehr als ein Bild ohne den Wert und länger als stuckGapMs. */
  private gapEnds(run: { lastSeen: number; lastFrame: number }, now: number, frame: number): boolean {
    return frame - run.lastFrame > 1 && now - run.lastSeen > this.opts.stuckGapMs;
  }

  private expire(now: number): boolean {
    const w = this.opts.windowMs;
    this.readings = this.readings.filter((r) => now - r.t <= w);
    this.seen = this.seen.filter((r) => now - r.t <= w);
    for (const [v, tracks] of this.tracks) {
      const keep: Track[] = [];
      for (const tr of tracks) {
        tr.looks = tr.looks.filter((l) => now - l.t <= w);
        if (tr.looks.length) keep.push(tr);
      }
      if (keep.length) this.tracks.set(v, keep);
      else this.tracks.delete(v);
    }
    let changed = false;
    for (const [v, c] of this.confirmed) {
      if (now - c.lastSeen > this.opts.holdMs) {
        this.confirmed.delete(v);
        changed = true;
      }
    }
    return changed;
  }

  /** Bestätigte Kontakte, zuletzt gesehene zuerst. */
  contacts(now: number): LiveContact[] {
    this.expire(now);
    return [...this.confirmed.values()].sort((a, b) => b.lastSeen - a.lastSeen);
  }

  clear() {
    this.readings = [];
    this.tracks.clear();
    this.seen = [];
    this.confirmed.clear();
    this.stuck.clear();
  }
}

/** Stand des Live-Lesens nach einem Bild (für liveFrame). */
export interface LiveFrameState {
  /** Fingerabdruck des Bilds (core/frameHash). */
  hash: number;
  reads: SignatureReading[];
  hints: SignatureHint[];
}

/**
 * Ein Bild des Live-Lesens: lesen und dem Tracker geben, mit den Widerspruchs-Kandidaten. Bitgleich zum vorigen Bild
 * (gleicher Fingerabdruck; Spiel steht still, Menü): dessen Lesungen und Kandidaten, ohne neu zu lesen, und für den
 * Tracker eine Wiederholung (kein neuer Beleg). reread: ein bitgleiches Bild trotzdem neu lesen (Fehlersuche-Bild, damit
 * die Kästen im Trace stehen); der Tracker sieht es weiter als Wiederholung, so verhält sich das Live-Lesen mit und
 * ohne Dev-Schalter gleich. read bekommt das Feld, an das readSignatures die Kandidaten hängt (options.hints).
 */
export async function liveFrame(
  tracker: SignatureTracker,
  last: LiveFrameState | null,
  hash: number,
  now: number,
  read: (hints: SignatureHint[]) => Promise<SignatureReading[]>,
  reread = false,
): Promise<LiveFrameState & { repeat: boolean; reused: boolean }> {
  const repeat = last !== null && last.hash === hash;
  const reused = repeat && !reread;
  const hints: SignatureHint[] = reused ? last!.hints : [];
  const reads = reused ? last!.reads : await read(hints);
  tracker.add(reads, now, repeat, hints);
  return { hash, reads, hints, repeat, reused };
}
