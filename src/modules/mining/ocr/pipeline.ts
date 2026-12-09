/**
 * Screenshot -> Scan-Entwurf. Ablauf: laden, Panel suchen (Detektion der Beschriftungen), Farben, Felder lesen,
 * auswerten, markieren. Grundsatz: Lieber ein Feld zu viel gelb markieren als einen falschen Wert still übernehmen.
 */
import type { ScanDraft } from '../scanState.js';
import { emptyDraft } from '../scanState.js';
import type { Ore } from '../types.js';
import { noDetector, type LineReader, type ReadKind, type ReadResult, type TextDetector } from './engine.js';
import { blockArtifacts, crop, cropPadded, findBand, inkGap, loadScreen, rescaleRegion, suppressBlue, textColor, toPng, type RawRegion, type Rgb } from './image.js';
import { PANEL_LABELS, PROSPECTOR_1080, type Box, type HudLayout, type PanelLabel } from './layout.js';
import { findRows } from './rows.js';
import { judgeDigits, validModel, type DigitJudgement, type GlyphModel } from './glyphs.js';
import {
  cleanNumber,
  impossibleLeadingZero,
  leadingZeroAsEight,
  levenshtein,
  massScuPlausible,
  matchOre,
  resolvePercents,
  scuValue,
  zeroEightVariants,
} from './parse.js';

/** Unter dieser Sicherheit der Erkennung wird ein Feld zum Prüfen markiert. */
const MIN_CONFIDENCE = 0.8;
/**
 * Bei einem Bild, das anders aussieht als die gemessenen Scans (JPEG, skaliert, umgerechnetes HUD), gilt diese
 * Schwelle: Als JPEG las PaddleOCR eine 6 mit 0,87 als 5, und ein zweiter Fehler glich die Summe der Anteile aus
 * (Review). Kostet an den 82 Scans als JPEG 12 zusätzlich gelbe Felder.
 */
const STRICT_MIN_CONFIDENCE = 0.9;
/** So weit dürfen die gefundenen Beschriftungen vom gemeinsamen Versatz abweichen (HUD wackelt 3–5 px). */
const ANCHOR_TOLERANCE = 6;
/** Mehr SCU hat kein Stein, den eine Prospector bearbeiten kann (Plausibilität, falls die Masse fehlt). */
const MAX_SCU = 500;

export interface OcrResult {
  layout: string;
  engine: string;
  panelFound: boolean;
  /**
   * Versatz des Panels gegenüber der Standard-Lage [x, y] (null: nicht gesucht oder nicht gefunden). Bei anderem
   * Maßstab: Versatz der MASS-Beschriftung.
   */
  offset: [number, number] | null;
  /** Größe des HUD gegenüber FOV 86 (1 = Standard; z. B. 0,87 bei FOV 100). */
  scale: number;
  /** Gefundene Beschriftungen (z. B. ["mass", "res", "comp"]). */
  anchors: string[];
  /**
   * Abstand der Zeilen MASS/RES/INST in px (null: nicht messbar). Die HUD-Größe hängt am FOV: bei FOV 86 ~20 px,
   * bei FOV 100 ~16 px.
   */
  rowPitch?: number | null;
  draft: ScanDraft;
  /** Felder (Pfade wie im Entwurf, z. B. "mass", "parts.2.pct"), die geprüft werden sollten. */
  marks: Record<string, 'check'>;
  notes: string[];
  /**
   * Technische Hinweise ohne Belang für das Prüfen (z. B. Panel ein paar Pixel verschoben, HUD-Maßstab eines anderen
   * FOV erkannt und umgerechnet). Für normale Nutzer nicht in der Anzeige: Die App zeigt sie nur bei eingeschaltetem
   * Dev-Modul und schreibt sie ins Log, wenn "OCR-Scans als Bild speichern" an ist (dann stehen sie auch im Beispiel).
   * Hinweise, bei denen der Nutzer etwas tun muss (Panel nicht gefunden, "Bitte ... prüfen"), stehen in notes.
   */
  diag: string[];
  /**
   * Warum Felder markiert sind (conf, amb, glyph, variant, format, box, empty, ore, color, plaus, sum, scale), für
   * Fehlersuche und Abstimmung.
   */
  reasons?: Record<string, string[]>;
  /** Rohtexte der Erkennung, für Fehlersuche und Beispielsammlung. */
  raw: Record<string, string | null>;
  ms: number;
}

interface ReadScanOptions {
  /** Findet das Panel, auch wenn es verschoben ist. Ohne: feste Lage (nur für Tests und als Notbehelf). */
  detector?: TextDetector;
  /** Mitschnitt jeder Lesung (Ausschnitt + Ergebnis), z. B. um Trainingsdaten für eine Ziffernerkennung zu sammeln. */
  trace?: (key: string, image: Rgb, kind: ReadKind, read: ReadResult | null) => void;
  /**
   * Eigene Ziffernerkennung (data/ocr/glyphs.json, siehe glyphs.ts): bestätigt zweifelhafte Ziffern (0/6/8/9,
   * geringe Sicherheit), ändert nie einen Wert. Ohne: jede zweifelhafte Ziffer bleibt markiert.
   */
  glyphs?: GlyphModel | null;
  /**
   * Lage des Panels aus der vorigen Lesung (Versatz bei Maßstab 1, wie OcrResult.offset), z. B. bei "Live lesen": Von
   * den Kästen der Detektion werden zuerst nur die nahe dieser Lage als Beschriftung gelesen (wenige statt ~34 Lesungen).
   * Das Ergebnis gilt nur, wenn die volle Suche nachweislich dieselbe Lage fände (siehe readScan); sonst wird wie ohne
   * Hinweis gesucht. Detektion, Kästen und alle Prüfungen der Werte bleiben gleich.
   */
  hint?: [number, number] | null;
  /** false: kein Beispielbild erzeugen (panelPng ist dann leer), spart ~20 ms. Standard: true. */
  sampleImage?: boolean;
}

/** Ausschnitt zum Lesen, mit seiner Lage in Standard-Koordinaten (links, Breite). */
type Crop = { image: Rgb; left: number; width: number };

const shift = ([x, y, w, h]: Box, dx: number, dy: number): Box => [x + dx, y + dy, w, h];
const cy = (b: Box) => b[1] + b[3] / 2;
const right = (b: Box) => b[0] + b[2];
const union = (boxes: Box[]): Box => {
  const x0 = Math.min(...boxes.map((b) => b[0]));
  const y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map(right));
  const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
};
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

/** Liegt Kasten a ganz in Kasten b? */
const inside = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && right(a) <= right(b) && a[1] + a[3] <= b[1] + b[3];

/** Versatz bei Maßstab 1: Median über die gefundenen Beschriftungen. */
function labelOffset(layout: HudLayout, labels: Partial<Record<PanelLabel, Box>>): [number, number] {
  const keys = Object.keys(labels) as PanelLabel[];
  return [median(keys.map((k) => labels[k]![0] - layout.anchors[k][0])), median(keys.map((k) => labels[k]![1] - layout.anchors[k][1]))];
}

/** Ist das Scan-Panel zu sehen? Genug helle Pixel (Text/Rahmen) im Panel-Bereich (nur ohne Detektion). */
function panelVisible(img: Rgb, box: Box): boolean {
  const p = crop(img, box);
  let bright = 0;
  for (let i = 0; i < p.data.length; i += 3) if (Math.max(p.data[i], p.data[i + 1], p.data[i + 2]) > 170) bright++;
  return bright / (p.width * p.height) > 0.02;
}

/** Kasten auf das Bild begrenzen. */
function clampBox(img: Rgb, [x, y, w, h]: Box): Box {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  return [x0, y0, Math.max(1, Math.min(img.width - x0, Math.round(w))), Math.max(1, Math.min(img.height - y0, Math.round(h)))];
}

/** Lage des Panels: Bildschirm = scale x Standard-Lage + [tx, ty]. */
interface PanelFit {
  scale: number;
  tx: number;
  ty: number;
  /** Gefundene Beschriftungen (je eine pro Art, die zur Lage passt). */
  labels: Partial<Record<PanelLabel, Box>>;
  /** Ist der Maßstab aus genug Beschriftungen mit genug Abstand bestimmt? */
  scaleSure: boolean;
}

/**
 * Panel finden: Kästen der Detektion lesen, Beschriftungen (MASS, RES, ...) erkennen und Maßstab und Versatz
 * bestimmen, auf die sich die meisten verschiedenen Beschriftungen einigen. Ein einzelner Treffer reicht nicht.
 * Der Maßstab kommt aus dem senkrechten Abstand der Beschriftungen (RESULTS -> MASS -> RES -> INST -> COMP.):
 * Das HUD wird mit dem Sichtfeld (FOV) kleiner oder größer. near: nur Kästen höchstens so weit (px) von der
 * Standard-Lage einer Beschriftung (verschoben um [nx, ny]) betrachten.
 */
async function locatePanel(
  img: Rgb,
  layout: HudLayout,
  reader: LineReader,
  boxes: Box[],
  near?: number,
  [nx, ny]: [number, number] = [0, 0],
): Promise<PanelFit | null> {
  const candidates: { key: PanelLabel; box: Box }[] = [];
  const anchors = Object.values(layout.anchors).map(([ax, ay]) => [ax + nx, ay + ny]);
  for (const box of boxes) {
    if (box[2] > 100 * SCALE_RANGE[1] || box[3] > 32 * SCALE_RANGE[1] || box[2] < 12 * SCALE_RANGE[0]) continue; // Beschriftungen sind kurz
    // Nur Kästen nahe der Standard-Lage einer Beschriftung lesen (nach dem Umrechnen; spart Zeit)
    if (near != null && !anchors.some(([ax, ay]) => Math.abs(box[0] - ax) <= near && Math.abs(box[1] - ay) <= near)) continue;
    const r = await reader.read(cropPadded(img, box), 'label');
    const word = (r?.text ?? '').replace(/[^A-Z]/g, '');
    if (word.length < 2) continue;
    let best: PanelLabel | null = null;
    let bestD = Infinity;
    for (const [key, label] of Object.entries(PANEL_LABELS) as [PanelLabel, string][]) {
      const d = levenshtein(word, label);
      if (d < bestD) [best, bestD] = [key, d];
    }
    if (!best || bestD > (PANEL_LABELS[best].length > 4 ? 2 : 1)) continue;
    candidates.push({ key: best, box });
  }
  const anchor = (k: PanelLabel) => layout.anchors[k];
  const inliers = (s: number, tx: number, ty: number) => {
    const tol = ANCHOR_TOLERANCE * Math.max(1, s);
    return candidates.filter((c) => Math.abs(c.box[0] - (s * anchor(c.key)[0] + tx)) <= tol && Math.abs(c.box[1] - (s * anchor(c.key)[1] + ty)) <= tol);
  };
  const keyCount = (g: typeof candidates) => new Set(g.map((c) => c.key)).size;
  // Annahmen: Maßstab 1 (je Beschriftung ein Versatz) und jedes Paar verschiedener Beschriftungen
  const hypotheses: [number, number, number][] = [];
  for (const c of candidates) hypotheses.push([1, c.box[0] - anchor(c.key)[0], c.box[1] - anchor(c.key)[1]]);
  for (const a of candidates) {
    for (const b of candidates) {
      const span = anchor(b.key)[1] - anchor(a.key)[1];
      if (span < MIN_SCALE_SPAN) continue;
      const s = (b.box[1] - a.box[1]) / span;
      if (s < SCALE_RANGE[0] || s > SCALE_RANGE[1]) continue;
      hypotheses.push([s, (a.box[0] + b.box[0] - s * (anchor(a.key)[0] + anchor(b.key)[0])) / 2, a.box[1] - s * anchor(a.key)[1]]);
    }
  }
  let group: typeof candidates = [];
  let groupErr = Infinity;
  for (const [s, tx, ty] of hypotheses) {
    const g = inliers(s, tx, ty);
    const err = g.reduce((e, c) => e + Math.abs(c.box[1] - (s * anchor(c.key)[1] + ty)), 0) / Math.max(1, g.length);
    const n = keyCount(g);
    if (n > keyCount(group) || (n === keyCount(group) && n > 0 && err < groupErr)) [group, groupErr] = [g, err];
  }
  if (keyCount(group) < 2) return null;
  // Je Beschriftung ein Kasten, dann Maßstab und Versatz ausgleichen (kleinste Quadrate über die Höhen)
  const fitOf = (g: typeof candidates) => {
    const ys = g.map((c) => anchor(c.key)[1]);
    const my = ys.reduce((a, b) => a + b, 0) / g.length;
    const mb = g.reduce((a, c) => a + c.box[1], 0) / g.length;
    const varY = ys.reduce((a, y) => a + (y - my) ** 2, 0);
    const span = Math.max(...ys) - Math.min(...ys);
    const s = span >= MIN_SCALE_SPAN && varY > 0 ? g.reduce((a, c) => a + (anchor(c.key)[1] - my) * (c.box[1] - mb), 0) / varY : 1;
    return { s, ty: mb - s * my, tx: median(g.map((c) => c.box[0] - s * anchor(c.key)[0])), span };
  };
  let { s, tx, ty, span } = fitOf(group);
  const labels: Partial<Record<PanelLabel, Box>> = {};
  for (const c of group) {
    const cur = labels[c.key];
    const off = (b: Box) => Math.abs(b[1] - (s * anchor(c.key)[1] + ty));
    if (!cur || off(c.box) < off(cur)) labels[c.key] = c.box;
  }
  const chosen = (Object.entries(labels) as [PanelLabel, Box][]).map(([key, box]) => ({ key, box }));
  ({ s, tx, ty, span } = fitOf(chosen));
  const scaleSure = chosen.length >= 3 && span >= SURE_SCALE_SPAN && s >= SCALE_RANGE[0] && s <= SCALE_RANGE[1];
  return { scale: Math.min(SCALE_RANGE[1], Math.max(SCALE_RANGE[0], s)), tx, ty, labels, scaleSure };
}

/** Spanne des HUD-Maßstabs (FOV ~70 bis ~120 bei 1920x1080: ~1,3 bis ~0,6). */
const SCALE_RANGE: [number, number] = [0.55, 1.35];
/** Aus Beschriftungen mit weniger senkrechtem Abstand (Standard-Lage) wird kein Maßstab geschätzt. */
const MIN_SCALE_SPAN = 18;
/** Erst ab diesem Abstand (und 3 Beschriftungen) gilt der Maßstab als sicher (RES -> INST allein: 20 px). */
const SURE_SCALE_SPAN = 40;
/**
 * Bis zu dieser Abweichung gilt der Maßstab als 1 (nicht umrechnen). Gemessen bei FOV 86: 0,975–1,026 (Streuung der
 * Detektion); FOV 100: 0,856–0,879.
 */
const SCALE_SNAP = 0.04;
/**
 * Gilt eine 0/6/8/9 nur ab dieser Sicherheit als eindeutig (sonst 0,995, siehe paddle.ts), wenn die Ziffern anders
 * aussehen als in den gemessenen Scans: HUD umgerechnet (anderes FOV), Panel etwas kleiner ohne Umrechnung (Maßstab
 * unter SMALL_GLYPH_SCALE), Screenshot in anderer Auflösung (skaliert) oder verlustbehaftet (JPEG). Gemessen an 82
 * Scans, künstlich auf 0,78 und 0,7 verkleinert: falsch gelesene 0/8 bis 0,9991 (bei 1,0: keine über 0,995); bei
 * 1280x720, als JPEG oder leicht verkleinert (Review): 0,9956–0,9983. Die Schwelle trennt dort kaum noch, markiert also
 * fast jede 0/6/8/9: lieber gelb als still falsch.
 */
const SMALL_LOOKALIKE_MIN_P = 0.9995;
/**
 * Unter diesem gemessenen Maßstab (vor dem Einrasten auf 1) gelten die Ziffern als kleiner als gelernt. FOV 86 streut
 * 0,975–1,026; ein Panel bei 0,98 (künstlich) las eine 0 mit 0,995 als 8 (Review).
 */
const SMALL_GLYPH_SCALE = 0.99;
/** Ab diesem Wert von blockArtifacts gilt ein Bild als JPEG-komprimiert (echte Aufnahmen bis 0,07, JPEG ab 0,27). */
const LOSSY_BLOCKS = 0.15;
/**
 * Höchstens so breit (Standard-px) ist der Kasten eines Werts je gelesenem Zeichen (Ziffer 1, "." 0,5, "%" 1,5).
 * Breiter: Ein Zeichen fehlt vermutlich ("5%" statt "50%", "339" statt "3339"). Gemessen an richtig gelesenen Werten
 * (99 Scans, auch unscharf und als JPEG): bis 10,4, einzelne Ausreißer schon aus anderem Grund gelb; verlorene
 * Ziffern 10–17 (ein Teil bleibt darunter: nur eine zusätzliche Prüfung, kein Beweis).
 */
const WIDTH_PER_CHAR = 11;
const charWidth = (c: string) => (c === '.' ? 0.5 : c === '%' ? 1.5 : 1);
/** Nach dem Umrechnen darf das Panel höchstens so weit (px) von der Standard-Lage abweichen. */
const RESCALE_TOLERANCE = 10;

/**
 * Beschriftungen nur nahe der Lage aus der vorigen Lesung lesen (ReadScanOptions.hint): so weit (px) um jede verschobene
 * Standard-Lage. Gemessen an 44 echten Aufnahmen (Maßstab 1): Lesung ~0,7 statt ~1,0 s CPU (ein paar statt ~34
 * Beschriftungs-Lesungen); der Hinweis darf dabei bis HINT_NEAR - ANCHOR_TOLERANCE (14 px) neben der echten Lage liegen.
 */
const HINT_NEAR = 20;
/** So viele Beschriftungen muss die Suche nahe dem Hinweis mindestens finden (von 5; gemessen: 4 von 44 Aufnahmen nur 4). */
const HINT_MIN_LABELS = 4;

/**
 * Bild lesen. input: Screenshot (PNG, JPG, WebP) oder verlustfreier Ausschnitt in 1920x1080 mit seiner Lage (RawRegion,
 * gleiche Pixel wie ein daraus gebautes PNG, gleiches Ergebnis).
 */
export async function readScan(
  input: Buffer | RawRegion,
  reader: LineReader,
  ores: Ore[],
  { detector = noDetector, trace, glyphs, hint, sampleImage = true }: ReadScanOptions = {},
): Promise<{ result: OcrResult; panelPng: Buffer; nativePng?: Buffer }> {
  // Es gibt nur ein Layout (Prospector-Panel bei 1920x1080)
  const layout = PROSPECTOR_1080;
  const t0 = Date.now();
  const screen = await loadScreen(input, layout);
  /**
   * Sieht das Bild aus wie die Scans, an denen gemessen und gelernt wurde (verlustfreies PNG in 1920x1080)? Ein
   * JPEG (auch als PNG weitergegeben) oder ein skaliertes Bild verändert die Ziffern: Dann bestätigt die eigene
   * Ziffernerkennung nichts, und 0/6/8/9 brauchen die strengere Schwelle.
   */
  const lossy = screen.format !== 'png' || blockArtifacts(screen, layout.search) > LOSSY_BLOCKS;
  const nativeInput = !lossy && !screen.resized;
  /** Bild, in dem gelesen wird: der Screenshot, bei anderem HUD-Maßstab mit umgerechnetem Panel-Bereich. */
  let img: Rgb = screen;
  const notes: string[] = [];
  const diag: string[] = [];
  const marks: Record<string, 'check'> = {};
  const raw: Record<string, string | null> = {};
  const draft = emptyDraft();
  const withDetection = detector !== noDetector;
  // Beispielbild: der ganze Suchbereich, damit auch verschobene Panels vollständig drin sind
  const sampleBox = withDetection ? layout.wide : layout.panel;
  const panelPng = sampleImage ? await toPng(crop(screen, sampleBox)) : Buffer.alloc(0);
  // Screenshot in höherer Auflösung: derselbe Bereich zusätzlich unverkleinert (Lerndaten in voller Schärfe)
  const nativePng = screen.native && sampleImage
    ? await toPng(crop(screen.native, clampBox(screen.native, sampleBox.map((v) => v * screen.nativeScale) as Box)))
    : undefined;
  /**
   * conf: geringe Sicherheit, amb: 0/6/8/9 zweifelhaft, glyph: eigene Ziffernerkennung widerspricht einer Ziffer,
   * variant: zweite Lesung anders, format: Form passt nicht,
   * box: Kasten unsicher, empty: nichts gelesen, ore: Erzname nicht eindeutig, color: Farbe unsicher,
   * plaus: Wert unmöglich (Bereich, Masse/SCU/Dichte), sum: Anteile ergeben nicht 100 % oder wurden getauscht,
   * scale: Größe des Panels (FOV) nicht sicher erkannt.
   */
  type Reason = 'conf' | 'amb' | 'glyph' | 'variant' | 'format' | 'box' | 'empty' | 'ore' | 'color' | 'plaus' | 'sum' | 'scale';
  const why: Record<string, Set<Reason>> = {};
  const flag = (key: string, reason: Reason) => {
    marks[key] = 'check';
    (why[key] ??= new Set()).add(reason);
  };
  let scale = 1;
  const finish = (panelFound: boolean, offset: [number, number] | null, anchors: string[]) => ({
    result: {
      layout: layout.id, engine: reader.name, panelFound, offset, scale, anchors, rowPitch, draft, marks, notes, diag, raw, ms: Date.now() - t0,
      reasons: Object.fromEntries(Object.entries(why).filter(([k]) => marks[k]).map(([k, r]) => [k, [...r]])),
    },
    panelPng,
    ...(nativePng ? { nativePng } : {}),
  });

  // ---------- Panel finden ----------
  let dx = 0;
  let dy = 0;
  let labels: Partial<Record<PanelLabel, Box>> = {};
  let boxes: Box[] = [];
  /** Maßstab nicht sicher bestimmt: alles prüfen lassen (am Ende markiert). */
  let scaleDoubt = false;
  /** Standard-Lage -> Screenshot: Bildschirm = s x Standard + [tx, ty] (gilt für das Lesen der Pixel). */
  let view = { s: 1, tx: 0, ty: 0 };
  /** Versatz für die Anzeige: Lage der MASS-Beschriftung gegenüber der Standard-Lage im Screenshot. */
  let shown: [number, number] = [0, 0];
  let rowPitch: number | null = null;
  /** Gemessener Maßstab vor dem Einrasten auf 1 (Größe der Ziffern im Screenshot gegenüber den Lerndaten). */
  let measuredScale = 1;
  if (withDetection) {
    const detect = async (from: Rgb, region: Box) => (await detector.detect(from, region)).filter((b) => b[2] >= 5 && b[3] >= 5);
    // Zuerst im gewohnten Bereich (bei FOV 86 steht das Panel immer darin), sonst im erweiterten (anderes FOV)
    let region = layout.search;
    boxes = await detect(img, region);
    let found: PanelFit | null = null;
    if (hint) {
      // Lage aus der vorigen Lesung: zuerst nur die Kästen dort als Beschriftung lesen. Das Ergebnis gilt nur, wenn die
      // volle Suche nachweislich dieselbe Gruppe fände: Maßstab sicher und ~1, mindestens HINT_MIN_LABELS
      // Beschriftungen, und jede Beschriftung (auch eine nicht gefundene) läge laut dieser Lage samt Toleranz innerhalb
      // von HINT_NEAR um den Hinweis. Dann wurde jeder Kasten, der zu dieser Lage passen könnte, schon gelesen (gleiche
      // Kästen, gleiche Lesungen); mehr Beschriftungen fände die volle Suche nur an ganz anderer Stelle (ein zweites
      // Panel). Sonst (Panel weiter gewandert, anderes FOV, zu wenig gelesen) wie ohne Hinweis über alle Kästen.
      const near = await locatePanel(img, layout, reader, boxes, HINT_NEAR, hint);
      const inside =
        near &&
        (Object.keys(layout.anchors) as PanelLabel[]).every((k) => {
          const [ax, ay] = layout.anchors[k];
          const off = Math.max(Math.abs(near.scale * ax + near.tx - (ax + hint[0])), Math.abs(near.scale * ay + near.ty - (ay + hint[1])));
          return off + ANCHOR_TOLERANCE * near.scale <= HINT_NEAR;
        });
      if (near && inside && near.scaleSure && Math.abs(near.scale - 1) <= SCALE_SNAP && Object.keys(near.labels).length >= HINT_MIN_LABELS) found = near;
    }
    found ??= await locatePanel(img, layout, reader, boxes);
    if (!found) {
      region = layout.wide;
      boxes = await detect(img, region);
      found = await locatePanel(img, layout, reader, boxes);
    }
    if (!found) {
      notes.push('Kein Scan-Panel gefunden (Mining-Modus, Prospector, 1920x1080, englisches HUD?).');
      return finish(false, null, []);
    }
    if (!found.scaleSure) scaleDoubt = true;
    measuredScale = found.scale;
    const [mx, my] = layout.anchors.mass;
    shown = [Math.round((found.scale - 1) * mx + found.tx), Math.round((found.scale - 1) * my + found.ty)];
    // Kleine Abweichungen vom Maßstab 1 sind Streuung der Detektion: dann nur ein Versatz
    const s = Math.abs(found.scale - 1) > SCALE_SNAP ? found.scale : 1;
    const [tx, ty] = s === 1 ? labelOffset(layout, found.labels) : [found.tx, found.ty];
    const [rx, ry, rw, rh] = layout.rescaled;
    if (s !== 1 || !inside([s * rx + tx, s * ry + ty, s * rw, s * rh], region)) {
      // HUD in anderem Maßstab (FOV) oder Panel ragt aus dem durchsuchten Bereich: Panel-Bereich auf Standard-Größe und
      // Standard-Lage umrechnen und dort neu suchen. Danach gelten alle Maße und Prüfungen wie gewohnt. Gelesen werden
      // die Pixel trotzdem aus dem Screenshot (siehe pixels).
      scale = s;
      view = { s, tx, ty };
      img = await rescaleRegion(screen, layout.rescaled, s, tx, ty);
      boxes = await detect(img, layout.rescaled);
      found = await locatePanel(img, layout, reader, boxes, RESCALE_TOLERANCE + ANCHOR_TOLERANCE);
      if (!found) {
        notes.push(`Scan-Panel ${s === 1 ? 'am Rand' : `in ungewohnter Größe (${s.toFixed(2)}x, FOV?)`} nicht sicher erkannt. Bitte Werte eintragen.`);
        return finish(false, null, []);
      }
      // Gegenprobe: Jetzt muss das Panel in Standard-Größe an der Standard-Lage stehen
      const [cx, cy] = [(found.scale - 1) * mx + found.tx, (found.scale - 1) * my + found.ty];
      if (!found.scaleSure || Math.abs(found.scale - 1) > SCALE_SNAP || Math.hypot(cx, cy) > RESCALE_TOLERANCE) scaleDoubt = true;
      // Nur Information (Maßstab erkannt und umgerechnet, nichts zu tun): kein Hinweis für normale Nutzer
      if (s !== 1) diag.push(`HUD ${s < 1 ? 'kleiner' : 'größer'} als bei FOV 86 (${s.toFixed(2)}x), umgerechnet.`);
    }
    labels = found.labels;
    [dx, dy] = labelOffset(layout, labels);
    // Zeilenabstand im Screenshot (die Beschriftungen liegen nach dem Umrechnen in Standard-Größe vor)
    const pitch = measureRowPitch(labels);
    rowPitch = pitch == null ? null : pitch * view.s;
    if (img === screen) shown = [dx, dy];
    const [sx, sy] = shown;
    if (Math.abs(sx) > 3 || Math.abs(sy) > 3) diag.push(`Panel ${sy > 0 ? sy + ' px tiefer' : -sy + ' px höher'} gefunden${sx ? ` (${sx > 0 ? '+' : ''}${sx} px seitlich)` : ''}.`);
  } else if (!panelVisible(img, layout.panel)) {
    notes.push('Kein Scan-Panel an der erwarteten Stelle gefunden (Mining-Modus, Prospector, 1920x1080?).');
    return finish(false, null, []);
  }
  const at = (b: Box) => shift(b, dx, dy);
  // Eigene Ziffernerkennung nur bei der HUD-Größe, an der sie gelernt hat (sonst sieht die Schrift anders aus). Die
  // Pixel kommen immer aus dem Screenshot: Bei umgerechnetem Panel (anderes FOV) sind die Ziffern dort kleiner oder
  // größer als beim Lernen, dann nie (auch wenn der Zeilenabstand gerade noch passt). Ebenso bei einem Screenshot in
  // höherer Auflösung (screen.native): Die Ausschnitte sind dann größer als die Lerndaten der Ziffernerkennung.
  const glyphsFit = validModel(glyphs) && view.s === 1 && !screen.native && rowPitch != null && rowPitch >= glyphs.rowPitch[0] && rowPitch <= glyphs.rowPitch[1];
  // Widersprechen (zusätzlich markieren) darf sie dann immer; Zweifel aufheben nur bei einem Bild wie beim Lernen:
  // Bei JPEG lagen beide Modelle sicher daneben (eine 8 als 6, Review), PaddleOCR hatte dort richtig gezweifelt.
  const glyphsConfirm = glyphsFit && nativeInput;
  /** Ziffern sehen anders aus als in den gemessenen Scans: strengere Schwelle für 0/6/8/9 (SMALL_LOOKALIKE_MIN_P). */
  const strictLookalike = view.s !== 1 || measuredScale < SMALL_GLYPH_SCALE || !nativeInput;
  if (lossy || screen.resized) {
    notes.push(`Bild ${lossy ? 'verlustbehaftet (JPEG?)' : `in anderer Auflösung`}: mehr Felder zum Prüfen markiert. Am besten "Am PC einlesen" oder ein PNG in 1920x1080.`);
  }

  /**
   * Pixel eines Kastens (Standard-Lage, ggf. mit Rand). Immer aus dem Screenshot selbst: Bei anderem Maßstab wird
   * der Kasten zurückgerechnet, statt das umgerechnete Bild zu lesen (einmal weniger abgetastet, Farben unverfälscht).
   * left/width: Lage des Ausschnitts in Standard-Koordinaten.
   */
  const pixels = ([x, y, w, h]: Box, pad = 0): Crop => {
    const { s, tx, ty } = view;
    // Screenshot in höherer Auflösung (z. B. 2560x1440): aus dem unverkleinerten Bild lesen (k-fach größer)
    const src: Rgb = screen.native ?? screen;
    const k = screen.native ? screen.nativeScale : 1;
    const p = Math.round(pad * s * k);
    const [cx, cy0, cw, ch] = clampBox(src, [k * (s * x + tx), k * (s * y + ty), k * s * w, k * s * h]);
    const x0 = Math.max(0, cx - p);
    const y0 = Math.max(0, cy0 - p);
    const image = crop(src, [x0, y0, Math.min(src.width, cx + cw + p) - x0, Math.min(src.height, cy0 + ch + p) - y0]);
    return { image, left: (x0 / k - tx) / s, width: image.width / (s * k) };
  };

  /** Kasten der Beschriftung (gefunden oder aus der Standard-Lage geschätzt). */
  const labelBox = (key: PanelLabel): Box => labels[key] ?? [layout.anchors[key][0] + dx, layout.anchors[key][1] + dy, 42, 20];

  /** Rechter Rand des Panels (mit etwas Spiel): Text rechts davon gehört nicht zum Scan (z. B. Markierungen im Raum). */
  const panelRight = layout.panel[0] + layout.panel[2] + dx + 5;
  /** Felder, deren Kasten unsicher zusammengesetzt ist (mehrere Kästen oder fremder Text direkt daneben). */
  const boxDoubt = new Set<string>();

  /**
   * Text rechts neben einer Beschriftung in derselben Zeile (aus der Detektion); sonst das verschobene Fenster.
   * Nur innerhalb des Panels, und nur der Kasten nächst der Beschriftung plus direkt anschließende (Lücke <= 12 px).
   */
  const valueBox = (key: PanelLabel, field: string, window: Box): Box => {
    if (!withDetection) return findBand(img, at(window)) ?? at(window);
    const label = labelBox(key);
    const row = boxes
      .filter((b) => Math.abs(cy(b) - cy(label)) <= 7 && b[0] > right(label) + 6 && b[0] < panelRight && b[3] <= 30 && b[2] >= 8)
      .sort((a, b) => a[0] - b[0]);
    const inside = row.filter((b) => right(b) <= panelRight);
    if (inside.length < row.length) boxDoubt.add(field); // Text ragt über den Panelrand
    if (!inside.length) return at(window);
    // Ketten direkt anschließender Kästen (Lücke <= 12 px). Genommen wird die Kette, die an der festen Stelle des Werts
    // steht (siehe unten), nicht einfach die erste neben der Beschriftung: Vor Asteroidentrümmern findet die Detektion
    // kleine Kästen zwischen Beschriftung und Wert, und gelesen wurde dann der Splitter ("0" statt "15.35 SCU"). Das
    // Feld bleibt in dem Fall gelb (box), der Wert stimmt aber.
    const chains: Box[][] = [];
    for (const b of inside) {
      const last = chains[chains.length - 1];
      if (last && b[0] - right(last[last.length - 1]) <= 12) last.push(b);
      else chains.push([b]);
    }
    const misplaced = (c: Box[]) => (field === 'scu' ? Math.abs(right(union(c)) - label[0] - 177) : Math.abs(union(c)[0] - label[0] - 90));
    const chain = chains.reduce((a, b) => (misplaced(b) < misplaced(a) ? b : a));
    if (chain.length < inside.length) boxDoubt.add(field);
    if (chain.length > 1 && field !== 'scu') boxDoubt.add(field); // "3.32" + "SCU" ist normal
    const box = union(chain);
    // Wert steht an fester Stelle: MASS/RES/INST linksbündig ~90 px rechts der Beschriftung, SCU rechtsbündig ~177 px.
    // Weicht der Kasten ab, steckt vermutlich fremder Text mit drin (z. B. eine Ziffer zwischen Beschriftung und Wert).
    if (field === 'scu' ? Math.abs(right(box) - label[0] - 177) > 8 : Math.abs(box[0] - label[0] - 90) > 9) boxDoubt.add(field);
    return box;
  };

  /** Ausschnitt für die Erkennung: mit Rand, schmale Ziffern (z. B. "0") etwas breiter. */
  const cropFor = (box: Box, kind: ReadKind): Crop => {
    let [x, y, w, h] = box;
    if (kind !== 'text' && w < h * 1.3) {
      const grow = Math.ceil((h * 1.3 - w) / 2);
      x -= grow;
      w += 2 * grow;
    }
    return pixels([x, y, w, h], 3);
  };

  /** Lesung ohne Blaufilter, wo die gefilterte anders ausfiel und gilt (siehe read). */
  const otherRead: Record<string, string> = {};
  /** Zeichen des Werts je Feld (ohne "%" und "SCU"), für Prüfungen nach dem Lesen. */
  const valueOf: Record<string, Char[]> = {};
  /**
   * Von der Ziffernerkennung aufgehobene Zweifel, die nur gelten, wenn die Dichte-Prüfung Masse und SCU bestätigt:
   * Ob die Zahl der Ziffern stimmt, zeigt nur sie (PaddleOCR liest "88" manchmal als eine 8).
   */
  const densityGated: Record<string, Reason[]> = {};

  /**
   * Eine Zeile lesen, zweimal (normal und nur übersteuerte Pixel). Weichen die Lesungen voneinander ab, die
   * Sicherheit ist gering oder eine Ziffer zweifelhaft (ReadResult.ambiguous, strengere Schwelle für 0/6/8/9): zum
   * Prüfen markieren. Namen prüft die Erzliste.
   */
  const read = async (key: string, box: Box | null, kind: ReadKind, blue = false): Promise<ReadResult | null> => {
    if (!box) {
      raw[key] = null;
      return null;
    }
    const { image } = cropFor(box, kind);
    let a = await reader.read(image, kind);
    // blue (nur gelbe Schrift: Anteil, Qualität): derselbe Ausschnitt noch einmal mit Blaufilter (image.ts,
    // suppressBlue). Liest die Erkennung dort etwas anderes, lag meist ein Splitter auf oder an der Schrift, und die
    // gefilterte Lesung stimmt (gemessen 7 von 8). Sie gilt dann, das Feld bleibt gelb (variant), und die Lesung ohne
    // Filter bleibt als zweite Möglichkeit erhalten (otherRead: bei Anteilen entscheidet die Summe).
    let blueChanged = false;
    if (blue) {
      const f = await reader.read(suppressBlue(image), kind);
      if (f?.text && f.text.replace(/\s/g, '') !== (a?.text ?? '').replace(/\s/g, '')) {
        if (a?.text) {
          otherRead[key] = a.text;
          raw[`${key}~blau`] = a.text;
        }
        a = f;
        blueChanged = true;
      }
    }
    trace?.(key, image, kind, a);
    raw[key] = a?.text ?? null;
    if (!a || !a.text || kind === 'text') return a;
    const reasons = new Set<Reason>();
    if (blueChanged) reasons.add('variant');
    // Sicherheit nur über die Zeichen des Werts ("%" beim Anteil und "SCU" gehören nicht dazu)
    const value = a.chars?.length ? valueChars(key, kind, a.chars) : null;
    if (value) valueOf[key] = value;
    const minConfidence = nativeInput && view.s === 1 ? MIN_CONFIDENCE : STRICT_MIN_CONFIDENCE;
    if (value ? value.some((c) => c.p < minConfidence) : a.confidence < minConfidence) reasons.add('conf');
    if (a.ambiguous) reasons.add('amb');
    // Ziffern anders als in den gemessenen Scans (anderes FOV, kleiner, skaliert, JPEG): Die Sicherheit trennt
    // 0/6/8/9 schlechter (siehe SMALL_LOOKALIKE_MIN_P). Strengere Schwelle für diese Ziffern.
    const doubtfulLookalike = (c: Char) => !!c.amb || (strictLookalike && '0689'.includes(c.c) && c.p < SMALL_LOOKALIKE_MIN_P);
    if (a.chars?.some(doubtfulLookalike)) reasons.add('amb');
    // Kasten deutlich breiter als der gelesene Text: Ein Zeichen fehlt vermutlich (z. B. "5%" statt "50%", oder zwei
    // gleiche Ziffern als eine gelesen). Bei SCU steht "SCU" mit im Kasten.
    if (kind !== 'scu' && box[2] / [...a.text].reduce((u, c) => u + charWidth(c), 0) > WIDTH_PER_CHAR) reasons.add('format');
    // Zweite Lesung nur vor hellem Boden (dort ist die Schrift übersteuert, der Boden nicht). Vor dunklem
    // Hintergrund liefert sie Bruchstücke und würde nur unnötig markieren.
    if (withDetection && medianLum(image) >= BRIGHT_BACKGROUND) {
      const b = await reader.read(image, kind, { variant: 'bright' });
      // Leer = keine Meinung
      if (b?.text && b.text.replace(/\s/g, '') !== a.text.replace(/\s/g, '')) {
        reasons.add('variant');
        raw[`${key}~`] = b.text;
      }
    }
    if (glyphsFit && value) {
      const judged = judgeDigits(glyphs!, image, value);
      // Widerspruch: Hält eines der Modelle eine Ziffer für unwahrscheinlich, markieren, auch wenn die Erkennung sicher
      // ist (Review: eine durchgestrichene 0 mit 0,995 als 8 gelesen, beide Modelle sahen eine 0)
      const t = glyphs!.thresholds.agree;
      if (value.some((c, i) => /\d/.test(c.c) && judged[i]?.prob.some((p, k) => p < t[k]))) reasons.add('glyph');
      // Zweifel an Ziffern: Bestätigt die eigene Ziffernerkennung sie sicher, entfällt er (der Wert bleibt, wie gelesen)
      else if (glyphsConfirm && (reasons.has('amb') || reasons.has('conf'))) {
        const ok = confirmDigits(glyphs!, judged, value, a.chars!, digitCountCheck(key, value), doubtfulLookalike);
        const removed: Reason[] = [];
        if (ok.amb && reasons.delete('amb')) removed.push('amb');
        if (ok.conf && reasons.delete('conf')) removed.push('conf');
        if (ok.density && removed.length) densityGated[key] = removed;
      }
    }
    for (const r of reasons) flag(key, r);
    return a;
  };

  // ---------- Hauptwerte ----------
  const massBox = valueBox('mass', 'mass', layout.mass);
  const resBox = valueBox('res', 'resistance', layout.resistance);
  const instBox = valueBox('inst', 'instability', layout.instability);
  const scuBox = valueBox('comp', 'scu', layout.scu);

  // Farben von Resistenz und Instabilität (unabhängig von der Texterkennung)
  for (const [key, box] of [['resColor', resBox], ['instColor', instBox]] as const) {
    const c = textColor(pixels(box).image);
    if (c) {
      draft[key] = c.color;
      if (c.share < 0.7) flag(key, 'color');
    } else {
      flag(key, 'color');
    }
  }

  const mass = cleanNumber((await read('mass', massBox, 'integer'))?.text, { int: true });
  const res = cleanNumber((await read('resistance', resBox, 'number'))?.text);
  const inst = cleanNumber((await read('instability', instBox, 'number'))?.text);
  // "9.84 SCU" bzw. "901.80m SCU": mit Buchstaben lesen, dann nur die Zahl nehmen
  const scuText = (await read('scu', scuBox, 'scu'))?.text ?? null;
  const scu = cleanNumber(scuText?.match(/\d+(\.\d+)?m?(?=\s*S|$)/)?.[0] ?? scuText?.match(/\d+(\.\d+)?/)?.[0] ?? null);
  draft.mass = mass ?? '';
  draft.resistance = res ?? '';
  draft.instability = inst ?? '';
  draft.scu = scu ?? '';
  for (const [k, v] of [['mass', mass], ['resistance', res], ['instability', inst], ['scu', scu]] as const) {
    if (v == null) flag(k, 'empty'); // nichts oder keine Zahl gelesen
  }
  for (const k of boxDoubt) flag(k, 'box');
  /** Felder, deren führende 0 durch 8 ersetzt wurde (für den Hinweis). */
  const leadFixed: string[] = [];
  /** Masse oder SCU ersetzt: Dann bestätigt die Dichte-Prüfung das jeweils andere Feld nicht (siehe unten). */
  let massScuGuessed = false;
  /** Ein Anteil ersetzt: Wie bei einer Tauschung über die Summe werden alle Anteile geprüft. */
  let pctGuessed = false;
  /**
   * Doppelt gelesene Null ("00" statt 0 %, "00.45" statt 0.45): Bei Resistenz (häufigster Wert 0) und Instabilität
   * (oft 0.xx) ist das mindestens so wahrscheinlich wie eine 8; eine 8 davor ergäbe einen glaubwürdigen falschen Wert
   * (80 %, 80.45). Dort nicht ersetzen, die Lesung bleibt mit "format" gelb und fällt als Doppel-Null auf.
   */
  const doubledZero = (v: string) => v.startsWith('00');
  // Das HUD zeigt die Instabilität immer mit zwei Nachkommastellen; fehlt eine Ziffer, ist etwas verloren gegangen
  if (inst != null && !/^\d+\.\d{2}$/.test(inst)) flag('instability', 'format');
  // Die Resistenz steht immer mit "%" da; fehlt es, ist etwas verloren gegangen (z. B. "0%" als "3" gelesen)
  if (res != null && !raw.resistance?.includes('%')) flag('resistance', 'format');
  // Ebenso SCU mit zwei Nachkommastellen, Resistenz ganzzahlig, nirgends eine führende Null ("05.56" statt "85.56":
  // eine 8 als 0 gelesen). So fällt ein Lesefehler auch dann auf, wenn eine andere Ziffer bestätigt wurde.
  if (scu != null && !/^\d+\.\d{2}m?$/.test(scu)) flag('scu', 'format');
  if (res != null && !/^\d+$/.test(res)) flag('resistance', 'format');
  for (const [k, v] of [['mass', mass], ['resistance', res], ['instability', inst], ['scu', scu]] as const) {
    if (v != null && impossibleLeadingZero(v)) flag(k, 'format');
  }
  // Führende Null: fast immer eine 8 (durchgestrichene Null, siehe leadingZeroAsEight). Ersetzen, wenn der Wert dann
  // Form und Plausibilität erfüllt; das Feld bleibt gelb (format oben), die Regel hebt nie eine Markierung auf.
  const massAlt = mass != null ? leadingZeroAsEight(mass) : null;
  const scuAlt = scu != null ? leadingZeroAsEight(scu) : null;
  const scuOk = scuAlt != null && scuValue(scuAlt) <= MAX_SCU && massScuPlausible(massAlt ?? mass, scuAlt) !== false;
  if (scuOk) {
    draft.scu = scuAlt;
    leadFixed.push('SCU');
    massScuGuessed = true;
  }
  if (massAlt != null && massScuPlausible(massAlt, scuOk ? scuAlt : scu) !== false) {
    draft.mass = massAlt;
    leadFixed.push('Masse');
    massScuGuessed = true;
  }
  const resAlt = res != null ? leadingZeroAsEight(res) : null;
  if (resAlt != null && !doubledZero(res!) && /^\d+$/.test(resAlt) && Number(resAlt) <= 100) {
    draft.resistance = resAlt;
    leadFixed.push('Resistenz');
  }
  const instAlt = inst != null ? leadingZeroAsEight(inst) : null;
  if (instAlt != null && !doubledZero(inst!) && /^\d+\.\d{2}$/.test(instAlt)) {
    draft.instability = instAlt;
    leadFixed.push('Instabilität');
  }
  if (draft.resistance && Number(draft.resistance) > 100) {
    // 0/8-Verwechslung? Variante unter 100 % nehmen (nie mit führender Null), aber markieren
    const alt = zeroEightVariants(draft.resistance).find((v) => Number(v) <= 100 && !impossibleLeadingZero(v));
    if (alt) draft.resistance = alt;
    flag('resistance', 'plaus');
  }
  if (draft.scu && scuValue(draft.scu) > MAX_SCU) {
    draft.scu = '';
    flag('scu', 'plaus');
  }
  if (massScuPlausible(draft.mass || null, draft.scu || null) === false) {
    const alt = zeroEightVariants(draft.mass).find((m) => !impossibleLeadingZero(m) && massScuPlausible(m, draft.scu));
    if (alt) draft.mass = alt;
    flag('mass', 'plaus');
    flag('scu', 'plaus');
    notes.push('Masse und SCU passen nicht zusammen. Bitte beide Werte prüfen.');
  }

  // ---------- Zusammensetzung (nur mit Detektion) ----------
  /** pctRead: Anteil wie gelesen (vor dem Ersetzen der führenden 0), für den Rückfall über die Summe. */
  /** pctOther: Anteil laut der Lesung ohne Blaufilter, wenn sie anders ausfiel und ein möglicher Anteil ist. */
  const rows: { pct: string | null; pctRead: string | null; pctOther: string | null; ore: string | null; quality: string | null }[] = [];
  let rowMissing = false;
  if (withDetection) {
    const comp = labelBox('comp');
    const top = comp[1] + comp[3] + 10; // unter dem Balken der Zusammensetzung
    const candidates = boxes
      .filter((b) => cy(b) > top && b[0] >= comp[0] - 15 && b[0] < panelRight && b[3] >= 8 && b[3] <= 34 && b[2] >= 6)
      .sort((a, b) => cy(a) - cy(b));
    // In Zeilen gruppieren (Abstand ~15 px). Eine Lücke von bis zu ~2 Zeilen heißt: eine Zeile wurde nicht
    // erkannt (weiterlesen, aber markieren). Größere Lücke: Ende (darunter liegen andere HUD-Teile).
    const lines: Box[][] = [];
    for (const b of candidates) {
      const last = lines[lines.length - 1];
      const gap = last ? cy(b) - cy(union(last)) : cy(b) - top;
      if (last && Math.abs(gap) <= 6) last.push(b);
      else if (gap < 40) {
        if (last && gap > 22) rowMissing = true;
        lines.push([b]);
      } else break;
    }
    if (lines.length > layout.rows.max) rowMissing = true;
    // Zeilen über ihre feste Lage unter "COMP." (rows.ts): Die Kästen der Detektion oben gelten nur noch, wenn das
    // Raster keine Zeile findet. Vor Asteroidentrümmern lieferte die Detektion Zeilen zu viel und verschobene Kästen.
    const raster = findRows(img, comp, layout.rows.max, panelRight);
    if (raster) {
      lines.length = 0;
      rowMissing = false;
      for (const r of raster) lines.push(r.quality ? [r.left, r.quality] : [r.left]);
    }
    for (const line of lines.slice(0, layout.rows.max)) {
      const i = rows.length;
      line.sort((a, b) => a[0] - b[0]);
      // Fremder Text, der über den Panelrand ragt: Zeile ist unsicher
      const outside = line.some((b) => right(b) > panelRight);
      const inLine = line.filter((b) => right(b) <= panelRight);
      // Qualität: rechtsbündige Spalte (rechter Rand ~ COMP + 130..185); der Rest ist Anteil + Name
      const qCol = inLine.filter((b) => b[0] > comp[0] + 120 && right(b) >= comp[0] + 130 && right(b) <= comp[0] + 185);
      const q = inLine.length > 1 && qCol.length ? qCol[qCol.length - 1] : null;
      const rest = q ? inLine.filter((b) => b !== q) : inLine;
      if (!rest.length) {
        rowMissing = true; // Zeile nur aus fremdem Text am Rand: dort könnte eine echte Zeile stehen
        continue;
      }
      // Mehrere Kästen in der Qualitätsspalte, oder Anteil/Name reicht bis an den Qualitätskasten: welcher Kasten die
      // Qualität ist, ist nicht sicher. Lange Namen ("INERT MATERIALS", "TITANIUM (ORE)") enden bis ~142 px rechts von
      // COMP, die dreistellige Qualität beginnt ab ~147 px. Verschluckt der Name eine Ziffer der Qualität, fehlt sie
      // dort: das fängt die Formprüfung (dreistellig) ab.
      const nameEnd = q ? Math.min(q[0] - 3, comp[0] + 145) : comp[0] + 130;
      const left = union(rest);
      // Ohne eigenen Kasten für die Qualität (lange Namen wie "QUANTAINIUM (RAW) 669": die Detektion fasst Name und
      // Qualität zusammen) steht sie am Ende der ganz gelesenen Zeile: dort abteilen statt sie zu verlieren.
      const split = await splitPercent(reader, left, cropFor, !q);
      const derivedQ = !q && split?.quality ? split.quality : null;
      const pctText = await read(`parts.${i}.pct`, split?.pct ?? left, 'number', true);
      const oreText = split?.name ? await read(`parts.${i}.ore`, split.name, 'text') : null;
      const ore = matchOre(oreText?.text, ores);
      // Inert hat keine Qualität, das HUD zeigt dort immer 0: nicht lesen, 0 eintragen (eine gelesene "0" war als
      // verwechselbare Ziffer oft unnötig gelb, ein Splitter daneben ergab falsche Werte).
      const inert = ore?.id === 'inert';
      const qualityText = !inert && (q || derivedQ) ? await read(`parts.${i}.quality`, (q ?? derivedQ)!, 'integer', true) : null;
      // Abgeteilte Qualität: sicher nur, wenn die Lesung des abgeteilten Kastens dieselben Ziffern ergibt wie die der
      // ganzen Zeile (zwei Lesungen aus verschiedenen Ausschnitten).
      const qualityDoubt = derivedQ
        ? (qualityText?.text ?? '').replace(/\D/g, '') !== split!.qualityText
        : qCol.length > 1 || rest.some((b) => right(b) > nameEnd);
      if (!ore || !ore.exact) flag(`parts.${i}.ore`, 'ore');
      let quality = inert ? '0' : cleanNumber(qualityText?.text, { int: true });
      if (quality == null) flag(`parts.${i}.quality`, 'empty');
      // Qualität: dreistellig bis 1000 (Stufenwerte des Erzes, keine unter 100), Inert zeigt 0
      const qualityOk = (q: string) => (ore?.id === 'inert' ? q === '0' : /^([1-9]\d{2}|1000)$/.test(q));
      if (quality != null && !qualityOk(quality)) {
        flag(`parts.${i}.quality`, 'format');
        // "055" statt 855: führende 0 durch 8 ersetzen, wenn das eine gültige Qualität ergibt (bleibt gelb)
        const alt = leadingZeroAsEight(quality);
        if (alt != null && qualityOk(alt)) {
          quality = alt;
          leadFixed.push(`Qualität Zeile ${i + 1}`);
        }
      }
      if (outside) {
        flag(`parts.${i}.ore`, 'box');
        flag(`parts.${i}.quality`, 'box');
      }
      if (qualityDoubt && !inert) flag(`parts.${i}.quality`, 'box');
      // Nichts Lesbares (z. B. Teil des Balkens vor hellem Boden): keine Zeile daraus machen
      if (!pctText?.text && !oreText?.text && !qualityText?.text) {
        for (const k of Object.keys(marks)) if (k.startsWith(`parts.${i}.`)) delete marks[k];
        for (const k of Object.keys(raw)) if (k.startsWith(`parts.${i}.`)) delete raw[k];
        // Unter der ersten Zeile könnte das eine echte, nur unlesbare Zeile sein
        if (rows.length) rowMissing = true;
        continue;
      }
      let pct = cleanNumber(pctText?.text);
      // Punkt nicht gelesen ("2750" statt "27.50"): Anteile haben immer zwei Nachkommastellen
      if (pct && !pct.includes('.') && pct.length >= 3) {
        if (Number(pct) > 100) pct = `${pct.slice(0, -2)}.${pct.slice(-2)}`; // "100" kann auch 100 % sein
        flag(`parts.${i}.pct`, 'format');
      }
      // Sonst muss das Format stimmen (z. B. "70.7" statt "70.71": Ziffer verloren)
      if (pct && (!/^\d+\.\d{2}$/.test(pct) || impossibleLeadingZero(pct))) flag(`parts.${i}.pct`, 'format');
      // "03.53" statt 83.53: führende 0 durch 8 ersetzen, wenn das ein möglicher Anteil ist (bleibt gelb). Die Summe
      // prüft danach die ersetzte Zahl mit (eine Variante mit führender Null wählt sie nie).
      const pctRead = pct;
      const pctAlt = pct ? leadingZeroAsEight(pct) : null;
      if (pctAlt != null && /^\d+\.\d{2}$/.test(pctAlt) && Number(pctAlt) <= 100) {
        pct = pctAlt;
        pctGuessed = true;
      }
      // Ein Anteil liegt immer zwischen 0 und 100. Darüber steckt meist ein fremdes Zeichen vor der Zahl (ein Splitter
      // als Ziffer gelesen: "418.00" statt 18.00, ebenso "013.97" statt 13.97): vordere Ziffern weglassen, bis ein
      // möglicher Anteil bleibt. Das Feld bleibt gelb (plaus); geht nichts auf, bleibt der gelesene Wert stehen.
      if (pct && /^d+.d{2}$/.test(pct) && (Number(pct) > 100 || impossibleLeadingZero(pct))) {
        flag(`parts.${i}.pct`, 'plaus');
        let cut = pct;
        while (cut.length > 4 && (Number(cut) > 100 || impossibleLeadingZero(cut))) cut = cut.slice(1);
        if (Number(cut) <= 100 && !impossibleLeadingZero(cut)) pct = cut;
      }
      // Anteil oder Erz der Zeile nicht lesbar: Dann ist auch nicht sicher, dass der Qualitätskasten zu dieser Zeile
      // gehört (vor hellem Boden nahm eine Zeile die Qualität der Nachbarzeile, Review)
      // Das gilt auch für Inert (dort steht zwar immer 0, aber ob die Zeile wirklich die Inert-Zeile ist, hängt an ihr)
      if (!pct || why[`parts.${i}.pct`]?.has('format') || !ore) flag(`parts.${i}.quality`, 'box');
      const other = cleanNumber(otherRead[`parts.${i}.pct`]);
      const pctOther = other && other !== pct && /^\d+\.\d{2}$/.test(other) && Number(other) <= 100 && !impossibleLeadingZero(other) ? other : null;
      rows.push({ pct, pctRead, pctOther, ore: ore?.id ?? null, quality });
      // "INERT MATERIALS" ist immer die letzte Zeile: Was das Raster darunter noch als Zeile sieht, sind Splitter
      if (raster && inert && ore!.exact) break;
    }
  }
  // Fehlt eine Zeile, können die Kästen verrutscht sein: auch jede Qualität prüfen lassen
  if (rowMissing) rows.forEach((_, i) => flag(`parts.${i}.quality`, 'box'));
  if (rows.length) {
    const total = (r: { values: (string | null)[] }) => r.values.reduce((t, v) => t + (v ? Number(v) : 0), 0);
    const sumFits = (r: { values: (string | null)[] }) => r.values.every((v) => v) && total(r) >= SUM_WINDOW[0] && total(r) <= SUM_WINDOW[1];
    let resolved = resolvePercents(rows.map((r) => r.pct));
    if (pctGuessed && !sumFits(resolved)) {
      // Mit der ersetzten 0 geht die Summe nicht auf: Liegt sie wie gelesen (samt Tauschung) näher an 100 oder geht dort
      // auf, die Lesung nehmen (wie vor der Regel; z. B. doppelt gelesene Null "09.13" statt 9.13). Sonst fiele mit der
      // Summe auch die Dichte-Prüfung von Masse und SCU weg, und eine geratene Ziffer hätte dort eine Markierung
      // aufgehoben (Review). Die Lesung bleibt mit "format" markiert.
      const asRead = resolvePercents(rows.map((r) => r.pctRead));
      if (sumFits(asRead) || Math.abs(total(asRead) - 100) < Math.abs(total(resolved) - 100)) {
        resolved = asRead;
        pctGuessed = false;
      }
    }
    // Die Summe als Schiedsrichter (nur wenn keine Zeile fehlt). Die angezeigten Anteile ergeben 99,96 bis 100,00
    // (gemessen an 173 bestätigten Scans); für eine Korrektur gilt diese enge Spanne, nicht das weitere SUM_WINDOW.
    // Nur bei einem Bild wie die gemessenen (HUD in Normalgröße, verlustfrei, 1920x1080): Bei umgerechnetem HUD (anderes
    // FOV) sind oft mehrere Anteile zugleich falsch, und eine einzelne passende Ziffer täuscht (FOV 100: 50.45 -> 80.45
    // neben 3.17 statt 33.17).
    if (!sumFits(resolved) && !rowMissing && view.s === 1 && nativeInput) {
      const values = [...resolved.values];
      const tight = (vals: (string | null)[]) => {
        if (!vals.every((v) => v)) return false;
        const t = vals.reduce((x, v) => x + Number(v), 0);
        return t >= 99.955 && t <= 100.005;
      };
      const withValue = (i: number, v: string) => values.map((x, k) => (k === i ? v : x));
      let fixed = -1;
      let how = '';
      // 1. Eine Zeile hat zwei Lesungen (mit und ohne Blaufilter): Geht die Summe mit der anderen auf, gilt die.
      const second = rows.map((_, i) => i).filter((i) => rows[i].pctOther != null && tight(withValue(i, rows[i].pctOther!)));
      if (second.length === 1) {
        fixed = second[0];
        values[fixed] = rows[fixed].pctOther;
        how = 'Lesung ohne Blaufilter';
      } else {
        // Eine einzelne verwechselte Ziffer (0, 3, 5, 6, 8, 9 untereinander), mit der die Summe aufgeht
        const LOOK = '035689';
        const swaps: { i: number; v: string }[] = [];
        values.forEach((v, i) => {
          if (!v) return;
          [...v].forEach((c, k) => {
            if (!LOOK.includes(c)) return;
            for (const d of LOOK) {
              const alt = v.slice(0, k) + d + v.slice(k + 1);
              if (d !== c && !impossibleLeadingZero(alt) && Number(alt) <= 100 && tight(withValue(i, alt))) swaps.push({ i, v: alt });
            }
          });
        });
        // Unsicher: leer oder aus einem anderen Grund gelb als dem pauschalen Zweifel an 0/3/5/6/8/9 (amb), der fast
        // jeden Anteil trifft
        const unsure = rows.map((_, i) => i).filter((i) => !values[i] || (marks[`parts.${i}.pct`] && [...(why[`parts.${i}.pct`] ?? [])].some((r) => r !== 'amb')));
        // doubted: An der Lesung dieses Anteils zweifelt auch eine Prüfung am Bild (geringe Sicherheit, Ziffernerkennung,
        // zweite Lesung). Ohne das hat eine passende Ziffer einmal einen richtig gelesenen Anteil verändert, weil in einer
        // anderen Zeile eine Ziffer fehlte (50.45 -> 80.45 neben 3.17 statt 33.17).
        const doubted = (i: number) => [...(why[`parts.${i}.pct`] ?? [])].some((r) => r === 'conf' || r === 'glyph' || r === 'variant');
        if (swaps.length === 1 && doubted(swaps[0].i) && (unsure.length !== 1 || unsure[0] === swaps[0].i)) {
          // 2. Genau eine verwechselte Ziffer erklärt die Summe (und kein anderer einzelner Anteil ist der unsichere).
          // Wie viele Anteile sonst gelb sind, spielt keine Rolle: An den Aaron-Halo-Scans war fast jeder aus
          // irgendeinem Grund gelb, die eine passende Ziffer war trotzdem eindeutig (2.85 -> 2.65, 45.02 -> 49.02).
          fixed = swaps[0].i;
          values[fixed] = swaps[0].v;
          how = 'verwechselte Ziffer';
        } else if (unsure.length === 1 && !swaps.some((x) => x.i !== unsure[0])) {
          // 3. Genau ein Anteil ist unsicher, und keine verwechselte Ziffer in einer anderen Zeile erklärt die Summe:
          // Die anderen legen ihn auf fünf Hundertstel fest. Es gilt der mögliche Wert, der der gelesenen Ziffernfolge
          // am nächsten kommt (höchstens zwei Zeichen anders, eindeutig); nichts Lesbares: der Wert zur häufigsten
          // Summe 99,98. Passt die Lesung zu keinem möglichen Wert, bleibt sie stehen.
          const i = unsure[0];
          const others = values.reduce((t, v, k) => t + (k !== i && v ? Number(v) : 0), 0);
          const cands = [99.96, 99.97, 99.98, 99.99, 100].map((t) => t - others).filter((v) => v >= 0 && v <= 100).map((v) => v.toFixed(2));
          const readText = values[i] ?? '';
          const scored = cands.map((c) => ({ c, d: levenshtein(readText, c) })).sort((x, y) => x.d - y.d);
          if (!readText && cands.includes((99.98 - others).toFixed(2))) {
            values[i] = (99.98 - others).toFixed(2);
            fixed = i;
            how = 'aus den übrigen Anteilen';
          } else if (readText && scored.length && scored[0].d <= 2 && (scored.length === 1 || scored[1].d > scored[0].d)) {
            values[i] = scored[0].c;
            fixed = i;
            how = 'aus den übrigen Anteilen';
          }
        }
      }
      if (fixed >= 0 && tight(values)) {
        resolved = { ...resolved, values, changed: [], ok: true };
        flag(`parts.${fixed}.pct`, 'sum');
        notes.push(`Anteil in Zeile ${fixed + 1} über die Summe der Anteile bestimmt (${values[fixed]} %, ${how}). Bitte prüfen.`);
      }
    }
    const markAllPct = () => rows.forEach((_, i) => flag(`parts.${i}.pct`, 'sum'));
    const finalSum = resolved.values.reduce((s, v) => s + (v ? Number(v) : 0), 0);
    const complete = resolved.values.every((v) => v);
    const sumNote = () =>
      notes.push(
        rowMissing || finalSum < SUM_WINDOW[0]
          ? `Die Anteile ergeben ${finalSum.toFixed(2)} %. Fehlt eine Zeile? Bitte die Zusammensetzung prüfen.`
          : `Die Anteile ergeben ${finalSum.toFixed(2)} % statt 100 %. Bitte die Zusammensetzung prüfen.`,
      );
    const sumOff = !complete || finalSum < SUM_WINDOW[0] || finalSum > SUM_WINDOW[1] || rowMissing;
    // Die 0 der Inert-Zeile ist eingetragen, nicht gelesen: Geht die Summe nicht auf, können die Zeilen verrutscht sein
    // (gekipptes Panel: eine Erzzeile stand an der Stelle der Inert-Zeile), dann auch sie prüfen lassen.
    if (sumOff) rows.forEach((r, i) => r.ore === 'inert' && flag(`parts.${i}.quality`, 'sum'));
    if (resolved.changed.length || pctGuessed) {
      // Eine Tauschung hat die Summe repariert, aber welche Zeile wirklich falsch war, ist nicht sicher. Ebenso nach
      // einer ersetzten führenden 0 (wie vorher, als die Summe sie getauscht hat)
      markAllPct();
      notes.push('Anteile wurden automatisch korrigiert (0/8-Verwechslung). Bitte alle Anteile prüfen.');
      if (sumOff) sumNote();
    } else if (sumOff) {
      markAllPct();
      sumNote();
    }
    // Stimmt die Summe, bleiben alle Markierungen aus dem Lesen stehen. Die Summe hebt keine auf: Zwei Lesefehler
    // können sich ausgleichen, und die zweite Nachkommastelle kann sie ohnehin nicht klären (Code-Prüfung).
    draft.parts = rows.map((r, i) => ({ pct: resolved.values[i] ?? '', ore: r.ore ?? '', quality: r.quality ?? '' }));
  } else if (withDetection) {
    flag('parts.0.pct', 'empty');
    notes.push('Zusammensetzung nicht gefunden. Bitte eintragen.');
  }
  if (leadFixed.length) {
    // Masse oder SCU ersetzt: Beide bleiben gelb (siehe unten), also auch beide nennen
    const only = leadFixed.every((f) => f === 'Masse' || f === 'SCU');
    const ask = !massScuGuessed ? 'Bitte prüfen.' : only ? 'Bitte Masse und SCU prüfen.' : 'Bitte prüfen (Masse und SCU beide).';
    notes.push(`Führende 0 durch 8 ersetzt (0/8-Verwechslung): ${leadFixed.join(', ')}. ${ask}`);
  }
  // Dichte-Prüfung: Masse = 142,857 x SCU x Summe(Anteil x Dichte), Inert 1. An echten Scans gemessen: 0–2 %
  // daneben. Nur zusätzliche Markierungen, nie weniger.
  const expected = expectedMass(draft, ores);
  const densityOk = expected != null && Math.abs(Number(draft.mass) / expected - 1) <= MASS_TOLERANCE;
  if (expected && !densityOk) {
    flag('mass', 'plaus');
    flag('scu', 'plaus');
    notes.push(`Masse passt nicht zu SCU und Zusammensetzung (erwartet etwa ${Math.round(expected)} kg). Bitte Masse, SCU und Anteile prüfen.`);
  }
  if (massScuGuessed) {
    // Masse oder SCU ist geraten (führende 0 ersetzt): Passt die Dichte jetzt, bestätigt sie die geratene Ziffer, aber
    // nicht unabhängig das andere Feld. Beide bleiben gelb wie vor dem Ersetzen (mit der 0 lag die Masse weit neben
    // der Rechnung), und aufgehobene Zweifel an der Zahl der Ziffern gelten nicht.
    flag('mass', 'plaus');
    flag('scu', 'plaus');
  }
  if (!densityOk || massScuGuessed) {
    // Ohne bestätigte Dichte gilt kein aufgehobener Zweifel an Masse und SCU (Zahl der Ziffern ungeprüft)
    for (const [k, rs] of Object.entries(densityGated)) for (const r of rs) flag(k, r);
  }
  if (expected == null) {
    // Ohne Dichte-Prüfung (Anteile ergeben nicht 100 %, Zeile fehlt, SCU fehlt) bewacht nichts Masse und SCU: dort
    // die strengere Schwelle für 0/6/8/9 (Review: SCU 12.84 statt 12.04 mit 0,995, Anteile zugleich falsch gelesen)
    for (const k of ['mass', 'scu']) {
      if (valueOf[k]?.some((c) => '0689'.includes(c.c) && c.p < SMALL_LOOKALIKE_MIN_P)) flag(k, 'amb');
    }
  }
  if (reader.name === 'keine') notes.push('Texterkennung noch nicht aktiv: nur die Farben wurden gelesen, Zahlen bitte eintragen.');

  if (scaleDoubt) {
    // Größe des Panels nicht sicher bestimmt (zu wenige Beschriftungen oder Gegenprobe nach dem Umrechnen daneben):
    // Zeilen und Werte könnten verrutscht sein. Alles prüfen lassen.
    for (const k of ['mass', 'resistance', 'instability', 'scu', 'resColor', 'instColor']) flag(k, 'scale');
    for (let i = 0; i < Math.max(1, draft.parts.length); i++) for (const f of ['pct', 'ore', 'quality']) flag(`parts.${i}.${f}`, 'scale');
    notes.push('Größe des Scan-Panels nicht sicher erkannt (FOV?). Bitte alle Werte prüfen.');
  }

  return finish(true, withDetection ? shown : null, Object.keys(labels));
}

/** Zeilenabstand MASS/RES/INST aus den gefundenen Beschriftungen (null, wenn nicht messbar). */
function measureRowPitch(labels: Partial<Record<PanelLabel, Box>>): number | null {
  const { mass, res, inst } = labels;
  if (mass && inst) return (inst[1] - mass[1]) / 2;
  if (mass && res) return res[1] - mass[1];
  if (res && inst) return inst[1] - res[1];
  return null;
}

type Char = NonNullable<ReadResult['chars']>[number];

/** Zeichen, die den Wert bilden: beim Anteil ohne "%", bei SCU nur die Zahl vor "SCU". */
function valueChars(key: string, kind: ReadKind, chars: Char[]): Char[] {
  if (kind === 'scu') {
    const end = chars.findIndex((c) => /[SCU ]/.test(c.c));
    return end >= 0 ? chars.slice(0, end) : chars;
  }
  // Der Anteil hat immer zwei Nachkommastellen (Formatprüfung), ein unsicheres "%" verdeckt dort keine Ziffer
  if (/^parts\.\d+\.pct$/.test(key) && chars[chars.length - 1]?.c === '%') return chars.slice(0, -1);
  return chars;
}

/**
 * Ist die Zahl der Ziffern an Stelle i des Werts unabhängig geprüft? PaddleOCR liest zwei gleiche Ziffern
 * nebeneinander manchmal als eine ("88" -> "8") und zweifelt dann oft an ihr; die Ziffernerkennung sieht dort eine
 * richtige 8 und würde den einzigen Hinweis aufheben. 'yes': Formprüfung (Qualität dreistellig, zwei
 * Nachkommastellen) bzw. Summe der Anteile; 'density': nur über die Dichte-Prüfung (Masse, SCU vor dem Punkt); 'no':
 * gar nicht (Resistenz, Instabilität vor dem Punkt), dort hebt die Ziffernerkennung nichts auf.
 */
function digitCountCheck(key: string, value: Char[]): (i: number) => 'yes' | 'density' | 'no' {
  const dot = value.findIndex((c) => c.c === '.');
  const decimal = (i: number) => dot >= 0 && i > dot;
  if (/^parts\.\d+\.(pct|quality)$/.test(key)) return () => 'yes';
  if (key === 'mass') return () => 'density';
  if (key === 'scu') return (i) => (decimal(i) ? 'yes' : 'density');
  if (key === 'instability') return (i) => (decimal(i) ? 'yes' : 'no');
  return () => 'no';
}

/**
 * Zweite Meinung der eigenen Ziffernerkennung zu den Ziffern eines Werts (alle ihre Modelle müssen zustimmen).
 * Bestätigt nur, wenn sie bei jeder Ziffer mit der Erkennung einig ist (sonst könnte ein Lesefehler an anderer Stelle
 * des Felds unbemerkt bleiben). amb: jede zweifelhafte 0/6/8/9 sicher dieselbe; conf: jedes unsichere Zeichen eine
 * sicher bestätigte Ziffer. Nur an Stellen, deren Ziffernzahl geprüft ist (count); density: gilt nur, wenn die
 * Dichte-Prüfung später passt. amb: welche 0/6/8/9 zweifelhaft sind (PaddleOCR oder strengere Schwelle).
 */
function confirmDigits(
  model: GlyphModel,
  judged: (DigitJudgement | null)[],
  value: Char[],
  all: Char[],
  count: (i: number) => 'yes' | 'density' | 'no',
  amb: (c: Char) => boolean,
): { amb: boolean; conf: boolean; density: boolean } {
  const t = model.thresholds;
  const atLeast = (v: number[] | null | undefined, min: number[]) => !!v && v.every((x, k) => x >= min[k]);
  const agree = value.every((c, i) => !/\d/.test(c.c) || atLeast(judged[i]?.prob, t.agree));
  if (!agree) return { amb: false, conf: false, density: false };
  const sureLookalike = (i: number) => atLeast(judged[i]?.share, t.lookalike);
  const ambInValue = all.filter(amb).every((c) => value.includes(c));
  const doubtful = (c: Char) => amb(c) || c.p < MIN_CONFIDENCE;
  const counted = value.every((c, i) => !doubtful(c) || count(i) !== 'no');
  return {
    amb: counted && ambInValue && value.every((c, i) => !amb(c) || sureLookalike(i)),
    conf: counted && value.every(
      (c, i) => c.p >= MIN_CONFIDENCE || (/\d/.test(c.c) && atLeast(judged[i]?.prob, t.digit) && (judged[i]!.share == null || sureLookalike(i))),
    ),
    density: value.some((c, i) => doubtful(c) && count(i) === 'density'),
  };
}

/** Ab diesem Median der Helligkeit gilt ein Ausschnitt als heller Hintergrund. */
const BRIGHT_BACKGROUND = 120;
function medianLum(img: Rgb): number {
  const v: number[] = [];
  for (let i = 0; i < img.data.length; i += 3) v.push(0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]);
  return v.sort((a, b) => a - b)[v.length >> 1] ?? 0;
}

/** Abweichung der Masse von der Dichte-Rechnung, ab der markiert wird (gemessen 0–2,1 %). */
const MASS_TOLERANCE = 0.035;
const KG_PER_SCU = 100 / 0.7;

/** Erwartete Masse aus SCU und Zusammensetzung; null, wenn etwas fehlt oder unbekannt ist. */
export function expectedMass(d: ScanDraft, ores: Ore[]): number | null {
  const scu = d.scu ? scuValue(d.scu) : NaN;
  if (!d.mass || !Number.isFinite(scu) || scu <= 0 || !d.parts.length) return null;
  let density = 0;
  let total = 0;
  for (const p of d.parts) {
    const pct = Number(p.pct);
    const rho = p.ore === 'inert' ? 1 : ores.find((o) => o.id === p.ore)?.density;
    if (!p.pct || !Number.isFinite(pct) || !rho) return null;
    density += (pct / 100) * rho;
    total += pct;
  }
  if (total < SUM_WINDOW[0] || total > SUM_WINDOW[1]) return null;
  return KG_PER_SCU * scu * density;
}

/**
 * Spanne, in der die angezeigten Anteile zusammen liegen. Gemessen an 99 bestätigten Scans: 99,96–100,00 (eine
 * Wahrheit mit 100,07, am Bild nicht sicher zu klären). Enger als früher (99,9–100,1): Ein Lesefehler in der zweiten
 * Nachkommastelle lag sonst genau auf dem Rand (99,90, Review).
 */
const SUM_WINDOW: [number, number] = [99.94, 100.08];

/**
 * "42.10% HEPH (RAW)" in Anteil und Name teilen: Zeile einmal ganz lesen, Lage des "%" (bzw. des ersten
 * Buchstabens) bestimmen. Die Detektion fasst die beiden Spalten oft zu einem Kasten zusammen. Geteilt wird an der
 * Lücke der Schrift nächst der geschätzten Stelle (inkGap): Die Lage der Zeichen aus der Erkennung ist zu ungenau,
 * wenn "%" direkt an den Namen stößt.
 * withQuality: Der Kasten enthält auch die Qualität (die Detektion gab ihr keinen eigenen, z. B. hinter langen Namen).
 * Endet die gelesene Zeile nach dem Namen mit 1 bis 4 Ziffern, werden sie als Qualität abgeteilt (quality,
 * qualityText: die Ziffern laut dieser Lesung); der Name endet dann davor.
 */
async function splitPercent(
  reader: LineReader,
  box: Box,
  cropFor: (b: Box, k: ReadKind) => Crop,
  withQuality = false,
): Promise<{ pct: Box; name: Box | null; quality: Box | null; qualityText: string | null } | null> {
  const { image, left, width } = cropFor(box, 'row');
  const r = await reader.read(image, 'row');
  if (!r?.chars?.length) return null;
  const chars = r.chars;
  // Lage im Ausschnitt (0..1) -> Spalte im Ausschnitt -> Standard-Lage; Lücke höchstens 4 Standard-px daneben
  const radius = (4 * image.width) / width;
  const mid = (a: number, b: number) => left + ((chars[a].at + chars[b].at) / 2) * width;
  const between = (a: number, b: number) => left + (inkGap(image, ((chars[a].at + chars[b].at) / 2) * image.width, radius) / image.width) * width;
  const pctIdx = chars.findIndex((c) => c.c === '%');
  const letterIdx = chars.findIndex((c) => /[A-Z(]/.test(c.c));
  // splitX: Mitte zwischen den beiden Zeichen (dort beginnt der Name, wie bisher: PaddleOCR liest den Namen je nach
  // linkem Rand anders, gemessen "SIUICON" statt "SILICON" bei 2 px Unterschied). gapX: die Lücke daneben, dort endet
  // der Anteil.
  let splitX: number | null = null;
  let gapX: number | null = null;
  if (pctIdx >= 0 && pctIdx < chars.length - 1) [splitX, gapX] = [mid(pctIdx, pctIdx + 1), between(pctIdx, pctIdx + 1)];
  else if (letterIdx > 0) [splitX, gapX] = [mid(letterIdx - 1, letterIdx), between(letterIdx - 1, letterIdx)];
  if (splitX == null) return /^[\d.%]+$/.test(r.text) ? { pct: box, name: null, quality: null, qualityText: null } : null;
  const sx = Math.round(splitX);
  if (sx <= box[0] + 4 || sx >= right(box) - 4) return null;
  // Qualität am Ende: Ziffern nach dem letzten Zeichen des Namens (Buchstabe oder Klammer), Leerzeichen dazwischen egal
  let qx: number | null = null;
  let qualityText: string | null = null;
  if (withQuality && letterIdx >= 0) {
    let first = chars.length;
    while (first > 0 && /\d/.test(chars[first - 1].c)) first--;
    let last = first;
    while (last > 0 && chars[last - 1].c === ' ') last--;
    const digits = chars.length - first;
    if (digits >= 1 && digits <= 4 && last - 1 > letterIdx && /[A-Z)]/.test(chars[last - 1].c)) {
      const x = Math.round(between(last - 1, first));
      if (x > sx + 8 && x < right(box) - 3) {
        qx = x;
        qualityText = chars.slice(first).map((c) => c.c).join('');
      }
    }
  }
  return {
    pct: [box[0], box[1], Math.max(5, Math.round(gapX ?? sx) - box[0]), box[3]],
    name: [sx, box[1], (qx ?? right(box)) - sx, box[3]],
    quality: qx == null ? null : [qx, box[1], right(box) - qx, box[3]],
    qualityText,
  };
}
