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
// Bruchteile eines Pixels). Gemessen wird in Fenstern: je ein Streifen von einer Textzeile Höhe über die ganze Breite und
// je ein Kasten von CELL px Breite (etwa ein Wert), beide um eine halbe Größe gleitend; es zählt das Fenster mit dem
// größten Unterschied. So geht eine geänderte Ziffer nicht in den gleich gebliebenen Beschriftungen der Zeile unter.
// Dazu werden Rot- und Grünkanal genauso verglichen (bei derselben Ausrichtung): Die Farbe von Resistenz und
// Instabilität (weiß, grün, rot) ändert den größten Kanal kaum. Kästen und Farbe nur im Panel-Bereich; im Suchbereich
// (jedes zweite Pixel) wären sie zu unruhig, dort geht es nur um ein erscheinendes Panel.
//
// Der Detektor entscheidet nur, WANN gelesen wird, nie WAS übernommen wird (das bleibt ganz bei liveScan.ts). Ein
// Fehlalarm kostet eine Lesung (begrenzt durch das CPU-Konto, livePacing.ts), ein übersehener Wechsel Zeit (die Lesung
// ohne Anlass alle ~5 s holt ihn nach).
//
// Gemessen an den 11 echten Steinen (44 Aufnahmen, nicht im Repo): dasselbe Bild um ganze Pixel oder um 0,3–0,5 px
// verschoben oder verrauscht höchstens 0,009; ein anderer Stein mindestens 0,115. Eine Ziffer eines Werts ersetzt:
// Median ~0,06 (vorher mit Streifen über die ganze Breite ~0,01, meist übersehen). Resistenz nur umgefärbt: weiß ->
// grün Median ~0,49, weiß -> rot ab 0,32, grün -> rot ab 0,23 (vorher ~0,00). Echter Modulwechsel (Stein 9, "22 %"
// weiß -> "16 %" grün, nur dieser Wert eingesetzt) 0,29–0,34 (vorher 0,010–0,016). Gleicher Stein, Bilder ~8 s
// auseinander: in ruhigen Szenen 0,009–0,025, sonst meist deutlich darüber (Module verstellt, Trümmer hinter dem
// Panel); dann wird gelesen, was dort auch richtig ist.

/** RGB-Bild (3 Byte je Pixel), z. B. die Bereichsaufnahme. */
export interface Frame {
  width: number;
  height: number;
  data: Buffer;
}

/** Bereich [links, oben, Breite, Höhe] in Pixeln des Bilds. */
export type Roi = [number, number, number, number];

/** Darunter zählt ein Pixel als Hintergrund (je Kanal); HUD-Schrift liegt bei ~200–255. */
const FLOOR = 110;
/** Unterschied je Pixel (nach dem Mitteln), der noch nicht zählt. */
const TOLERANCE = 40;
/** So weit (px) wird ausgerichtet. Wandert das HUD weiter, gilt das Bild als anders (dann wird gelesen). */
const MAX_SHIFT = 16;
/** Rand um das Panel (px) für die Ausrichtung; verglichen wird nur das Panel selbst. */
const MARGIN = 16;
/** Höhe der Fenster (px, eine Textzeile). */
const BAND = 12;
/** Breite der Kästen (px, etwa ein Wert). */
const CELL = 32;
/** Fenster mit weniger Helligkeit (Summe beider Bilder je Pixelzeile des Fensters) zählen nicht (fast leer: Rauschen). */
const MIN_INK = 400;
/** Ab diesem Unterschied gilt ein Bild als anders (siehe Kopf). */
const CHANGE_THRESHOLD = 0.025;

/** Fingerabdruck: gemittelte Helligkeit über FLOOR (x9, ohne Teilen) auf einem Raster von step px. */
interface PanelPrint {
  w: number;
  h: number;
  /** Rand (Rasterpunkte), der nur zum Ausrichten dient. */
  margin: number;
  step: number;
  /** größter Kanal, Rot, Grün */
  v: Uint16Array;
  r: Uint16Array;
  g: Uint16Array;
  rows: Float64Array;
  cols: Float64Array;
}

/** 3x3-Summe (getrennt: erst waagrecht, dann senkrecht). */
function box3(raw: Uint8Array, w: number, h: number): Uint16Array {
  const hs = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) hs[r + x] = raw[r + x] + (x > 0 ? raw[r + x - 1] : 0) + (x + 1 < w ? raw[r + x + 1] : 0);
  }
  const v = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      v[i] = hs[i] + (y > 0 ? hs[i - w] : 0) + (y + 1 < h ? hs[i + w] : 0);
    }
  }
  return v;
}

/** Fingerabdruck des Bereichs roi (jedes step-te Pixel). margin: Rand in px, der nicht verglichen wird. */
function panelPrint(f: Frame, [rx, ry, rw, rh]: Roi, step = 1, margin = 0): PanelPrint {
  const w = Math.max(1, Math.floor(rw / step));
  const h = Math.max(1, Math.floor(rh / step));
  const rawV = new Uint8Array(w * h);
  const rawR = new Uint8Array(w * h);
  const rawG = new Uint8Array(w * h);
  const d = f.data;
  for (let y = 0; y < h; y++) {
    const Y = Math.round(ry) + y * step;
    if (Y < 0 || Y >= f.height) continue;
    for (let x = 0; x < w; x++) {
      const X = Math.round(rx) + x * step;
      if (X < 0 || X >= f.width) continue;
      const o = (Y * f.width + X) * 3;
      const R = d[o];
      const G = d[o + 1];
      const m = Math.max(R, G, d[o + 2]);
      if (m <= FLOOR) continue;
      const i = y * w + x;
      rawV[i] = m - FLOOR;
      if (R > FLOOR) rawR[i] = R - FLOOR;
      if (G > FLOOR) rawG[i] = G - FLOOR;
    }
  }
  const v = box3(rawV, w, h);
  const rows = new Float64Array(h);
  const cols = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      rows[y] += v[y * w + x];
      cols[x] += v[y * w + x];
    }
  }
  return { w, h, margin: Math.round(margin / step), step, v, r: box3(rawR, w, h), g: box3(rawG, w, h), rows, cols };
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

/**
 * Größter Unterschied über die Fenster (innerer Bereich von a; Kanal pa von a gegen pb von b), b um (sx, sy)
 * verschoben. Gerechnet auf einem Raster halber Fenster (CELL/2 x BAND/2); ein Fenster sind zwei halbe Zeilen über die
 * ganze Breite oder 2x2 halbe Kästen.
 */
function windowDiff(a: PanelPrint, pa: Uint16Array, b: PanelPrint, pb: Uint16Array, sx: number, sy: number): number {
  const tol = TOLERANCE * 9;
  const minInk = MIN_INK * 9;
  const hy = Math.max(1, Math.round(BAND / 2 / a.step));
  const hx = Math.max(2, Math.round(CELL / 2 / a.step));
  const x0 = Math.max(a.margin, -sx);
  const x1 = Math.min(a.w - a.margin, b.w - sx);
  const y0 = Math.max(a.margin, -sy);
  const y1 = Math.min(a.h - a.margin, b.h - sy);
  if (x1 <= x0 || y1 <= y0) return 0;
  const gw = Math.ceil((x1 - x0) / hx);
  const gh = Math.ceil((y1 - y0) / hy);
  const gd = new Float64Array(gw * gh);
  const gs = new Float64Array(gw * gh);
  for (let y = y0; y < y1; y++) {
    const ra = y * a.w;
    const rb = (y + sy) * b.w + sx;
    const gr = Math.floor((y - y0) / hy) * gw;
    for (let x = x0; x < x1; x++) {
      const p = pa[ra + x];
      const q = pb[rb + x];
      const gi = gr + Math.floor((x - x0) / hx);
      gs[gi] += p + q;
      const e = p > q ? p - q : q - p;
      if (e > tol) gd[gi] += e - tol;
    }
  }
  let worst = 0;
  const check = (d: number, s: number, rows: number) => {
    if (s >= minInk * rows && d / s > worst) worst = d / s;
  };
  // Zeilen des Rasters je Fenster: zwei halbe (oder die einzige)
  for (let gy = 0; gy < Math.max(1, gh - 1); gy++) {
    const ys = gh > 1 ? [gy, gy + 1] : [gy];
    const rows = ys.reduce((n, yy) => n + Math.min(hy, y1 - y0 - yy * hy), 0);
    let d = 0;
    let s = 0;
    for (const yy of ys) {
      for (let gx = 0; gx < gw; gx++) {
        d += gd[yy * gw + gx];
        s += gs[yy * gw + gx];
      }
    }
    check(d, s, rows);
    // Kästen nur im Panel-Bereich (jedes Pixel): Im Suchbereich (jedes zweite) sind sie bei ungerader Verschiebung zu
    // unruhig, dort geht es nur um ein erscheinendes oder verschwindendes Panel
    for (let gx = 0; a.step === 1 && gx + 1 < gw; gx++) {
      let dc = 0;
      let sc = 0;
      for (const yy of ys) {
        dc += gd[yy * gw + gx] + gd[yy * gw + gx + 1];
        sc += gs[yy * gw + gx] + gs[yy * gw + gx + 1];
      }
      check(dc, sc, rows);
    }
  }
  return worst;
}

/**
 * Unterschied zweier Fingerabdrücke desselben Bereichs (0 = gleich, 1 = nichts gemeinsam), nach Ausrichtung (siehe
 * Kopf der Datei): größter Kanal bei der besten Verschiebung, im Panel-Bereich dazu Rot und Grün bei derselben. Beide
 * fast leer (kein Panel, dunkler Hintergrund): 0.
 */
function printDiff(a: PanelPrint, b: PanelPrint): number {
  const r = Math.max(1, Math.round(MAX_SHIFT / a.step));
  const sy0 = bestShift(a.rows, b.rows, r);
  const sx0 = bestShift(a.cols, b.cols, r);
  let best = Infinity;
  let at: [number, number] = [sx0, sy0];
  for (let sy = sy0 - 1; sy <= sy0 + 1; sy++) {
    for (let sx = sx0 - 1; sx <= sx0 + 1; sx++) {
      const d = windowDiff(a, a.v, b, b.v, sx, sy);
      if (d < best) [best, at] = [d, [sx, sy]];
    }
  }
  if (a.step !== 1) return best;
  return Math.max(best, windowDiff(a, a.r, b, b.r, ...at), windowDiff(a, a.g, b, b.g, ...at));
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
function checkArea(origin: [number, number], panel: Roi, search: Roi, offset: [number, number] | null): CheckArea {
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
