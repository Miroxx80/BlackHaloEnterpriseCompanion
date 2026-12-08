// Änderungsdetektor für "Live lesen" des Scan-Panels (reine Rechnung, ohne Bildschirm; getestet in
// test/live-scan.test.mjs).
//
// Eine Lesung des Panels kostet ~0,65 s CPU, eine Prüfung hier wenige ms (plus Bereichsaufnahme). Deshalb wird nicht
// blind in festem Takt gelesen, sondern alle ~250 ms nur geprüft: Sieht der Panel-Bereich anders aus als bei der letzten
// Lesung (neuer Stein, Werte eingeblendet, Modul ändert Resistenz), wird gelesen, sobald das Bild eine Prüfung lang
// stillsteht (zählende oder einblendende Werte sollen nicht in eine Lesung fallen).
//
// Verglichen wird die Helligkeit über dem Hintergrund (größter Kanal minus FLOOR; HUD-Schrift ist hell, der Weltraum
// meist dunkel), 3x3 gemittelt: im Panel-Bereich aus der letzten Lesung, ohne bekanntes Panel im ganzen Suchbereich
// (dort jedes zweite Pixel). Das HUD wandert mit Kopf und Schiff; deshalb wird vorher ausgerichtet (Zeilen- und
// Spaltensummen, ±16 px, dann ±1 px genau). Unterschiede bis TOLERANCE je Pixel zählen nicht (Kanten bei Verschiebung um
// Bruchteile eines Pixels). Gemessen wird je Streifen von einer Textzeile Höhe; es zählt der Streifen mit dem größten
// Unterschied, damit eine geänderte Zahl nicht in den gleich gebliebenen Beschriftungen untergeht.
//
// Der Detektor entscheidet nur, WANN gelesen wird, nie WAS übernommen wird (das bleibt ganz bei liveScan.ts). Ein
// Fehlalarm kostet eine Lesung (begrenzt durch das CPU-Konto, livePacing.ts), ein übersehener Wechsel nur Zeit (die
// seltene Lesung ohne Anlass holt ihn nach).
//
// Gemessen an den 11 echten Steinen (44 Aufnahmen, nicht im Repo; Kalibrierung im Bericht zu Mining 0.3.1): dasselbe
// Bild um ganze Pixel oder um 0,3–0,5 px verschoben höchstens 0,007; ein anderer Stein (Panel bis ±4 px verschoben)
// mindestens 0,03, in 99 % ab 0,05. Gleicher Stein, Bilder ~8 s auseinander: Median 0,13 (Module verstellt, anderer
// Hintergrund), dann wird gelesen, was dort auch richtig ist.

/** RGB-Bild (3 Byte je Pixel), z. B. die Bereichsaufnahme. */
export interface Frame {
  width: number;
  height: number;
  data: Buffer;
}

/** Bereich [links, oben, Breite, Höhe] in Pixeln des Bilds. */
export type Roi = [number, number, number, number];

/** Darunter zählt ein Pixel als Hintergrund (größter Kanal); HUD-Schrift liegt bei ~200–255. */
const FLOOR = 110;
/** Unterschied je Pixel (nach dem Mitteln), der noch nicht zählt. */
const TOLERANCE = 40;
/** So weit (px) wird ausgerichtet. Wandert das HUD weiter, gilt das Bild als anders (dann wird gelesen). */
const MAX_SHIFT = 16;
/** Rand um das Panel (px) für die Ausrichtung; verglichen wird nur das Panel selbst. */
const MARGIN = 16;
/** Höhe der Streifen (px). */
const BAND = 12;
/** Streifen mit weniger Helligkeit (Summe beider Bilder je Zeile des Streifens) zählen nicht (fast leer: Rauschen). */
const BAND_MIN_INK = 400;
/** Ab diesem Unterschied gilt ein Bild als anders (siehe Kopf). */
export const CHANGE_THRESHOLD = 0.025;

/** Fingerabdruck: gemittelte Helligkeit über FLOOR (x9, ohne Teilen) auf einem Raster von step px. */
export interface PanelPrint {
  w: number;
  h: number;
  /** Rand (Rasterpunkte), der nur zum Ausrichten dient. */
  margin: number;
  step: number;
  v: Uint16Array;
  rows: Float64Array;
  cols: Float64Array;
}

/** Fingerabdruck des Bereichs roi (jedes step-te Pixel). margin: Rand in px, der nicht verglichen wird. */
export function panelPrint(f: Frame, [rx, ry, rw, rh]: Roi, step = 1, margin = 0): PanelPrint {
  const w = Math.max(1, Math.floor(rw / step));
  const h = Math.max(1, Math.floor(rh / step));
  const raw = new Uint8Array(w * h);
  const d = f.data;
  for (let y = 0; y < h; y++) {
    const Y = Math.round(ry) + y * step;
    if (Y < 0 || Y >= f.height) continue;
    for (let x = 0; x < w; x++) {
      const X = Math.round(rx) + x * step;
      if (X < 0 || X >= f.width) continue;
      const o = (Y * f.width + X) * 3;
      let m = d[o];
      if (d[o + 1] > m) m = d[o + 1];
      if (d[o + 2] > m) m = d[o + 2];
      if (m > FLOOR) raw[y * w + x] = m - FLOOR;
    }
  }
  // 3x3-Summe (getrennt: erst waagrecht, dann senkrecht)
  const hs = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) hs[r + x] = raw[r + x] + (x > 0 ? raw[r + x - 1] : 0) + (x + 1 < w ? raw[r + x + 1] : 0);
  }
  const v = new Uint16Array(w * h);
  const rows = new Float64Array(h);
  const cols = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const s = hs[i] + (y > 0 ? hs[i - w] : 0) + (y + 1 < h ? hs[i + w] : 0);
      v[i] = s;
      rows[y] += s;
      cols[x] += s;
    }
  }
  return { w, h, margin: Math.round(margin / step), step, v, rows, cols };
}

/** Verschiebung von b gegenüber a (Rasterpunkte), bei der die Summen am besten übereinander liegen. */
function bestShift(a: Float64Array, b: Float64Array, r: number): number {
  let best = 0;
  let bestV = -1;
  for (let s = -r; s <= r; s++) {
    let v = 0;
    for (let i = Math.max(0, -s); i < a.length && i + s < b.length; i++) v += Math.min(a[i], b[i + s]);
    if (v > bestV) [bestV, best] = [v, s];
  }
  return best;
}

/** Größter Unterschied über die Streifen (innerer Bereich von a), b um (sx, sy) verschoben. */
function bandDiff(a: PanelPrint, b: PanelPrint, sx: number, sy: number): number {
  const tol = TOLERANCE * 9;
  const band = Math.max(2, Math.round(BAND / a.step));
  const minInk = BAND_MIN_INK * 9;
  const x0 = Math.max(a.margin, -sx);
  const x1 = Math.min(a.w - a.margin, b.w - sx);
  const yEnd = Math.min(a.h - a.margin, b.h - sy);
  let worst = 0;
  for (let top = Math.max(a.margin, -sy); top < yEnd; top += band) {
    const bottom = Math.min(top + band, yEnd);
    let diff = 0;
    let sum = 0;
    for (let y = top; y < bottom; y++) {
      const ra = y * a.w;
      const rb = (y + sy) * b.w + sx;
      for (let x = x0; x < x1; x++) {
        const p = a.v[ra + x];
        const q = b.v[rb + x];
        sum += p + q;
        const e = p > q ? p - q : q - p;
        if (e > tol) diff += e - tol;
      }
    }
    if (sum >= minInk * (bottom - top) && diff / sum > worst) worst = diff / sum;
  }
  return worst;
}

/**
 * Unterschied zweier Fingerabdrücke desselben Bereichs (0 = gleich, 1 = nichts gemeinsam), nach Ausrichtung (siehe
 * Kopf der Datei). Beide fast leer (kein Panel, dunkler Hintergrund): 0.
 */
export function printDiff(a: PanelPrint, b: PanelPrint): number {
  const r = Math.max(1, Math.round(MAX_SHIFT / a.step));
  const sy0 = bestShift(a.rows, b.rows, r);
  const sx0 = bestShift(a.cols, b.cols, r);
  let best = Infinity;
  for (let sy = sy0 - 1; sy <= sy0 + 1; sy++) {
    for (let sx = sx0 - 1; sx <= sx0 + 1; sx++) best = Math.min(best, bandDiff(a, b, sx, sy));
  }
  return best;
}

/** Prüfbereich mit Raster und Rand. */
interface CheckArea {
  roi: Roi;
  step: number;
  margin: number;
}

/**
 * Prüfbereich im aufgenommenen Ausschnitt: Panel aus der letzten Lesung (Versatz bei Maßstab 1) mit Rand, sonst
 * (kein Panel, anderer Maßstab) der Suchbereich mit jedem zweiten Pixel. origin: linke obere Ecke des Ausschnitts auf
 * dem Bildschirm (Layout-Koordinaten); panel/search: Kästen des Layouts.
 */
export function checkArea(origin: [number, number], panel: Roi, search: Roi, offset: [number, number] | null): CheckArea {
  const [ox, oy] = origin;
  if (offset) {
    return { roi: [panel[0] + offset[0] - MARGIN - ox, panel[1] + offset[1] - MARGIN - oy, panel[2] + 2 * MARGIN, panel[3] + 2 * MARGIN], step: 1, margin: MARGIN };
  }
  return { roi: [search[0] - ox, search[1] - oy, search[2], search[3]], step: 2, margin: 0 };
}

/** Ergebnis einer Prüfung. null: nicht vergleichbar (noch keine Lesung bzw. keine vorige Prüfung). */
export interface ChangeCheck {
  /** Anders als das Bild der letzten Lesung? */
  changed: boolean | null;
  /** Gleich wie bei der vorigen Prüfung (Bild steht still)? */
  steady: boolean | null;
  diffRef: number | null;
  diffPrev: number | null;
}

/**
 * Änderungsdetektor: Bild der letzten Lesung (Referenz) und der vorigen Prüfung merken, jedes neue Bild gegen beide
 * vergleichen. Der Bereich gehört zur Referenz (Panel-Lage der letzten Lesung).
 */
export class ChangeDetector {
  private area: CheckArea | null = null;
  private ref: PanelPrint | null = null;
  private prev: PanelPrint | null = null;

  constructor(
    private readonly origin: [number, number],
    private readonly panel: Roi,
    private readonly search: Roi,
    private readonly threshold = CHANGE_THRESHOLD,
  ) {}

  private print(frame: Frame): PanelPrint {
    const a = this.area!;
    return panelPrint(frame, a.roi, a.step, a.margin);
  }

  /** Bild einer Lesung ist die neue Referenz. offset: Panel-Versatz (nur bei gefundenem Panel und Maßstab 1). */
  setReference(frame: Frame, offset: [number, number] | null) {
    this.area = checkArea(this.origin, this.panel, this.search, offset);
    this.ref = this.print(frame);
    this.prev = this.ref;
  }

  /** Alles vergessen (Live aus, pausiert): Die nächste Prüfung ist nicht vergleichbar. */
  reset() {
    this.area = null;
    this.ref = null;
    this.prev = null;
  }

  /**
   * Neues Bild prüfen (wird danach die "vorige Prüfung"). Ob es stillsteht, wird nur bei einer Änderung oder mit
   * steadyToo verglichen (spart den zweiten Vergleich, solange alles gleich bleibt); sonst steady null.
   */
  check(frame: Frame, steadyToo = false): ChangeCheck {
    if (!this.area || !this.ref) return { changed: null, steady: null, diffRef: null, diffPrev: null };
    const cur = this.print(frame);
    const diffRef = printDiff(this.ref, cur);
    const changed = diffRef > this.threshold;
    const diffPrev = this.prev && (changed || steadyToo) ? (this.prev === this.ref ? diffRef : printDiff(this.prev, cur)) : null;
    this.prev = cur;
    return { changed, steady: diffPrev === null ? null : diffPrev <= this.threshold, diffRef, diffPrev };
  }
}
