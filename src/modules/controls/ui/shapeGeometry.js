// Eigene Button-Formen: Modell, Prüfung und Geometrie. Reine Rechenfunktionen ohne DOM.
// Dieselbe Datei rechnet in der Oberfläche (Browser) und auf dem Server (src/modules/controls/shapes.ts und canvas.ts
// über shapeGeometry.d.ts): eine Quelle der Wahrheit für Bogen, Belegung (Maske), Beschriftungsfeld und Umriss.
// Gerechnet wird nur mit + - * / und Math.sqrt (nach IEEE 754 exakt gerundet), keine Winkelfunktionen: Jede
// JavaScript-Umgebung (Server, Desktop, Handy-Browser) kommt bitgenau auf dieselben Punkte und dieselbe Maske.
//
// Modell (Koordinaten in Zellen des Entwurfsrahmens w × h, y nach unten):
//   { id: "s-xxxxxxxx", name, w, h, points: [{ x, y, bulge? }], label?: { x, y, w, h }, parts?: { icon, text, key } }
// - points: Eckpunkte auf ½-Formzellen (Vielfache von POINT_STEP; Builds bis 0.3.9 kennen nur ganze Zellen), Reihenfolge =
//   Umlauf (Richtung egal). 1 Formzelle = 24 px bei 1:1 = 2 Zellen der Fläche (12 px); ein ½-Schritt also 12 px.
// - bulge (optional) an Punkt i: Kante von Punkt i zu Punkt i+1 ist ein Kreisbogen. Wert = Pfeilhöhe in Zellen
//   (Abstand von der Kantenmitte zur Bogenmitte), Vielfaches von 0,25; positiv = nach außen gewölbt, negativ =
//   nach innen. Höchstens ein Halbkreis (|bulge| <= halbe Kantenlänge; eine ½-Kante trägt also höchstens 0,25).
// - Der Rahmen w × h bleibt ganzzahlig (FRAME_MIN..FRAME_MAX Formzellen), normalisiert wird um ganze Zellen.
// - label (optional): Beschriftungsfeld in ganzen Formzellen, muss ganz in der Form liegen. Ohne: automatisch (größtes
//   Rechteck aus vollen 24-px-Blöcken des Buttons, siehe labelBox).
// - parts (optional, ab Controls 0.8.0): freie Platzierung von Symbol, Text und Taste (Tastenkürzel-Badge), je ein
//   Kästchen { x, y, w, h } in Zellen des Rahmens, Vielfache von PART_STEP (0,25), ganz im Rahmen 0..w × 0..h:
//     icon: { x, y, w, h, size }                 size: auto | s | m | l (Symbolgröße)
//     text: { x, y, w, h, size, align, lines }   align: left | center | right, lines: 1 | 2
//     key:  { x, y, w, h } oder null             null = Taste ausgeblendet (das Symbol ist nicht ausblendbar)
//   Eingabe: size, align und lines optional (Vorgaben auto, left, 2), gespeichert und ausgegeben immer, in dieser
//   Schlüsselreihenfolge. Mindestgrößen PART_MIN. Ein Kästchen darf aus dem Umriss ragen und andere überdecken (nur
//   Warnungen im Editor, partsWarnings); sichtbar bleibt nur, was im Umriss liegt (clip-path am Knopf).
//   label und parts schließen sich aus: ohne beides automatisch, mit label „Eigenes“, mit parts „Frei“.
//   Die Belegung hängt nie von label oder parts ab (geometryKey).
// - Der Rahmen ist immer eng (normalizeShape): Die Form berührt jede Randspalte und -zeile.
//
// Belegung (Maske) eines Buttons mit W × H Zellen: Die Form wird auf das Rechteck gestreckt; eine Zelle ist belegt,
// wenn das Innere der Form in ihr Inneres reicht: eine Kante des Umrisses läuft durch die um EDGE_EPS verkleinerte
// Zelle, oder die Zelle liegt (fast) ganz in der Form (Fläche > AREA_EPS). Bögen und Schrägen belegen damit ihre
// ganzen Zellen; eine Kante genau auf einer Rasterlinie (bis EDGE_EPS daneben) belegt die Nachbarzelle nicht.
// Fläche, Rand, Fokusring und Klickfläche liegen im Umriss (shapePolygon), also immer in belegten Zellen (bis auf
// EDGE_EPS Zellen an den Rasterlinien, weit unter einem Pixel).

/** ID einer Form: "s-" und 8 Zeichen a-z/0-9 (vom Server vergeben). */
export const SHAPE_ID_RE = /^s-[a-z0-9]{8}$/;
/** Ein Button mit eigener Form hat shape = "custom:<id>". */
export const CUSTOM_PREFIX = 'custom:';
/** Höchstzahl Formen (für beide Profile zusammen). */
export const MAX_SHAPES = 50;
/** Höchstlänge des Namens (sichtbare Zeichen, Regeln wie bei Beschriftungen). */
export const SHAPE_NAME_MAX = 40;
/** Raster der Eckpunkte (Formzellen): ½ Zelle, bei 1:1 also 12 px wie die Fläche. Zweierbruch: exakt in IEEE 754. */
export const POINT_STEP = 0.5;
/** Entwurfsrahmen in Zellen (Breite und Höhe je, ganzzahlig). */
export const FRAME_MIN = 2;
export const FRAME_MAX = 32;
/** Eckpunkte je Form. */
export const POINTS_MIN = 3;
export const POINTS_MAX = 32;
/** Koordinaten vor dem Normalisieren (Schutz vor Unsinn). */
export const COORD_MAX = 64;
/** Raster der Wölbung (Zellen). */
export const BULGE_STEP = 0.25;
/** Mindestfläche: MIN_AREA Zellen und MIN_FILL des Rahmens. */
export const MIN_AREA = 2;
export const MIN_FILL = 0.2;
/** Fläche (in Zellen²), ab der eine Zelle ohne Kante darin als belegt gilt (sie liegt dann ganz in der Form). */
export const AREA_EPS = 1e-6;
/** So nah (in Zellen) an einer Rasterlinie gilt eine Kante als auf der Linie (Rundungsrest, z. B. Bogen berührt die Linie). */
export const EDGE_EPS = 1e-9;
/** Segmente eines Halbkreises; flachere Bögen anteilig weniger (mindestens 2). */
export const ARC_SEGMENTS = 32;
const EPS = 1e-9;

/** ID der eigenen Form aus dem shape-Feld eines Buttons ("custom:<id>") oder null (Standardform). */
export function customShapeId(shape) {
  if (typeof shape !== 'string' || !shape.startsWith(CUSTOM_PREFIX)) return null;
  const id = shape.slice(CUSTOM_PREFIX.length);
  return SHAPE_ID_RE.test(id) ? id : null;
}
/** shape-Feld eines Buttons für eine eigene Form. */
export const customShapeRef = (id) => `${CUSTOM_PREFIX}${id}`;
/** Schlüssel der Belegung (Rahmen und Punkte; ohne Name, Beschriftungsfeld und freie Platzierung): gleich = gleiche Maske. */
export const geometryKey = (shape) => JSON.stringify([shape.w, shape.h, shape.points]);

// ---- Freie Platzierung (parts) ----

/** Raster der Kästchen (Zellen). */
export const PART_STEP = 0.25;
/** Kästchen in fester Reihenfolge (auch DOM-Reihenfolge im Editor). */
export const PART_KEYS = ['icon', 'text', 'key'];
export const PART_NAMES = { icon: 'Symbol', text: 'Text', key: 'Taste' };
/** Mindestgröße je Kästchen (Zellen). */
export const PART_MIN = { icon: { w: 0.5, h: 0.5 }, text: { w: 1, h: 0.5 }, key: { w: 1, h: 0.5 } };
export const PART_SIZES = ['auto', 's', 'm', 'l'];
export const TEXT_ALIGNS = ['left', 'center', 'right'];
export const TEXT_LINES = [1, 2];
/** Schriftgröße S/M/L in Zellen (Textzeile) bzw. Kantenlänge (Symbol); Zellgröße siehe Darstellung --kp-cell. */
export const TEXT_SIZE_CELLS = { s: 0.5, m: 0.7, l: 1 };
export const ICON_SIZE_CELLS = { s: 0.75, m: 1, l: 1.5 };
/** Zeilenhöhe der Beschriftung (Vielfaches der Schriftgröße, wie .kp-label in shell.css). */
export const TEXT_LINE_HEIGHT = 1.15;
/**
 * Zustandszeile unter der Beschriftung („Halten · 1,5 s“, Telemetrie) in Formzellen, bei 24 px je Formzelle (= 2
 * Zellen der Fläche, Maßstab 1:1):
 * .kp-sub in shell.css, 12 px Schrift × 1,2 Zeilenhöhe. Sie nimmt der Beschriftung so viel Höhe weg.
 */
export const TEXT_SUB_CELLS = 0.6;
/**
 * Bis zu dieser Höhe (Formzellen bei 24 px je Formzelle = 2 Flächenzellen) steht die Zustandszeile neben statt unter der Beschriftung (Container-Queries
 * kp-text in shell.css: 26 px, zweizeilig 36 px) und nimmt keine Höhe weg. Schlüssel: Zeilen.
 */
export const TEXT_SUB_BESIDE = { 1: 26 / 24, 2: 36 / 24 };
/** Felder je Kästchen in Ausgabe-Reihenfolge. */
const PART_FIELDS = { icon: ['x', 'y', 'w', 'h', 'size'], text: ['x', 'y', 'w', 'h', 'size', 'align', 'lines'], key: ['x', 'y', 'w', 'h'] };

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
/** Endliche Zahl auf dem Raster step (step ein Zweierbruch wie 0,5: exakt geprüft). */
const isStep = (v, step) => typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v / step);
const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Doppelte vorzeichenbehaftete Fläche eines Polygons [[x, y], ...] (Schuhbandformel; > 0: im Uhrzeigersinn bei y nach unten). */
function area2(poly) {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % n];
    s += ax * by - bx * ay;
  }
  return s;
}
/** Fläche eines Polygons (Betrag). */
export const polygonArea = (poly) => Math.abs(area2(poly)) / 2;

/**
 * Innere Punkte eines Bogens von A nach B (ohne A und B). orient: Umlaufsinn der Form (+1/-1), damit "außen" feststeht.
 * Parameter u = tan(Winkel/2) statt Winkelfunktionen: nur Grundrechenarten und Wurzel.
 */
function arcPoints(ax, ay, bx, by, bulge, orient) {
  const dx = bx - ax;
  const dy = by - ay;
  const c = Math.sqrt(dx * dx + dy * dy);
  const tx = dx / c;
  const ty = dy / c;
  const nx = orient * ty; // nach außen
  const ny = -orient * tx;
  const b = Math.abs(bulge);
  const s = bulge > 0 ? 1 : -1;
  const k = (2 * b) / c; // tan(halber Öffnungswinkel / 2), 0 < k <= 1
  const r = (c * c / 4 + b * b) / (2 * b);
  const off = bulge - s * r;
  const cx = (ax + bx) / 2 + off * nx;
  const cy = (ay + by) / 2 + off * ny;
  const n = Math.max(2, Math.ceil(ARC_SEGMENTS * k));
  const out = [];
  for (let j = 1; j < n; j++) {
    const u = -k + (2 * k * j) / n;
    const d = 1 + u * u;
    const sin = (2 * u) / d;
    const cos = ((1 - u * u) / d) * s;
    out.push([cx + r * (sin * tx + cos * nx), cy + r * (sin * ty + cos * ny)]);
  }
  return out;
}

/** Umriss aus Punkten (Bögen abgetastet); points wie im Modell. Ohne Prüfung. */
function outline(points) {
  const chord = points.map((p) => [p.x, p.y]);
  const orient = area2(chord) >= 0 ? 1 : -1;
  const poly = [];
  points.forEach((p, i) => {
    poly.push([p.x, p.y]);
    if (p.bulge) {
      const q = points[(i + 1) % points.length];
      poly.push(...arcPoints(p.x, p.y, q.x, q.y, p.bulge, orient));
    }
  });
  return poly;
}

const polyCache = new WeakMap();
/** Umriss der Form im Entwurfsrahmen (Bögen abgetastet) als [[x, y], ...]. Zwischengespeichert je Formobjekt. */
export function shapePolygon(shape) {
  let poly = polyCache.get(shape);
  if (!poly) polyCache.set(shape, (poly = outline(shape.points)));
  return poly;
}

/** Umriss auf ein Rechteck von W × H Zellen gestreckt (Koordinaten in Zellen des Buttons). */
export function scaledPolygon(shape, W, H) {
  return shapePolygon(shape).map(([x, y]) => [(x * W) / shape.w, (y * H) / shape.h]);
}

/** Sutherland-Hodgman an einer achsenparallelen Geraden: behält Punkte mit coord >= v (keep > 0) bzw. <= v. */
function clipAxis(poly, axis, v, keep) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const ia = (a[axis] - v) * keep >= 0;
    const ib = (b[axis] - v) * keep >= 0;
    if (ia) out.push(a);
    if (ia !== ib) {
      const t = (v - a[axis]) / (b[axis] - a[axis]);
      const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      p[axis] = v;
      out.push(p);
    }
  }
  return out;
}
/** Teil des Polygons im Rechteck [x0, x1] × [y0, y1]. */
function clipRect(poly, x0, y0, x1, y1) {
  let p = clipAxis(poly, 1, y0, 1);
  if (p.length) p = clipAxis(p, 1, y1, -1);
  if (p.length) p = clipAxis(p, 0, x0, 1);
  if (p.length) p = clipAxis(p, 0, x1, -1);
  return p;
}

const areaCache = new WeakMap();
/** Fläche der Form in jeder Zelle eines W × H-Buttons (Float64Array, Zeile für Zeile). Zwischengespeichert. */
export function cellAreas(shape, W, H) {
  let byShape = areaCache.get(shape);
  if (!byShape) areaCache.set(shape, (byShape = new Map()));
  const key = `${W}x${H}`;
  let areas = byShape.get(key);
  if (areas) return areas;
  areas = new Float64Array(W * H);
  const poly = scaledPolygon(shape, W, H);
  for (let y = 0; y < H; y++) {
    let strip = clipAxis(poly, 1, y, 1);
    if (strip.length) strip = clipAxis(strip, 1, y + 1, -1);
    if (strip.length < 3) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const [x] of strip) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    for (let x = Math.max(0, Math.floor(minX)); x < Math.min(W, Math.ceil(maxX)); x++) {
      let piece = clipAxis(strip, 0, x, 1);
      if (piece.length) piece = clipAxis(piece, 0, x + 1, -1);
      if (piece.length >= 3) areas[y * W + x] = polygonArea(piece);
    }
  }
  byShape.set(key, areas);
  return areas;
}

/** Schneidet die Strecke AB das Rechteck [x0, x1] × [y0, y1] (Liang-Barsky)? */
function segmentHitsRect(ax, ay, bx, by, x0, y0, x1, y1) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

const maskCache = new WeakMap();
/**
 * Belegte Zellen eines Buttons mit dieser Form und W × H Zellen: Uint8Array (Zeile für Zeile, 1 = belegt).
 * Regel siehe oben (Kante in der um EDGE_EPS verkleinerten Zelle oder Fläche > AREA_EPS). Zwischengespeichert, nicht
 * verändern.
 */
export function shapeMask(shape, W, H) {
  let byShape = maskCache.get(shape);
  if (!byShape) maskCache.set(shape, (byShape = new Map()));
  const key = `${W}x${H}`;
  let mask = byShape.get(key);
  if (mask) return mask;
  const areas = cellAreas(shape, W, H);
  mask = new Uint8Array(W * H);
  for (let i = 0; i < areas.length; i++) mask[i] = areas[i] > AREA_EPS ? 1 : 0;
  // Kanten: jede Zelle, durch deren Inneres eine Kante läuft (auch ein dünner Zipfel oder eine Spitze)
  const poly = scaledPolygon(shape, W, H);
  for (let i = 0, n = poly.length; i < n; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % n];
    const cx0 = Math.max(0, Math.floor(Math.min(ax, bx)));
    const cx1 = Math.min(W - 1, Math.floor(Math.max(ax, bx)));
    const cy0 = Math.max(0, Math.floor(Math.min(ay, by)));
    const cy1 = Math.min(H - 1, Math.floor(Math.max(ay, by)));
    for (let y = cy0; y <= cy1; y++) {
      for (let x = cx0; x <= cx1; x++) {
        if (!mask[y * W + x] && segmentHitsRect(ax, ay, bx, by, x + EDGE_EPS, y + EDGE_EPS, x + 1 - EDGE_EPS, y + 1 - EDGE_EPS)) mask[y * W + x] = 1;
      }
    }
  }
  byShape.set(key, mask);
  return mask;
}

/** Kantenlänge eines Blocks für das automatische Beschriftungsfeld in Zellen der Fläche (24 px, siehe labelBox). */
export const LABEL_BLOCK = 2;
const boxCache = new WeakMap();

/**
 * Beschriftungsfeld in Zellen des W × H-Buttons ({ x, y, w, h }, auch Bruchteile): das der Form (gestreckt), sonst
 * automatisch nach dem Blockraster des Buttons (auch bei freier Platzierung, parts: dann nur für Griffe, Größenanzeige
 * und Werkzeugleiste im Anordnen-Modus).
 *
 * Blockraster (Zellen zu 12 px): Bei gerader Breite und Höhe werden Spalten und Zeilen von links oben in Blöcke zu
 * LABEL_BLOCK Zellen (24 px) geteilt. Ein Block ist voll, wenn alle seine Zellen ganz in der Form liegen. Das Feld ist
 * das größte Rechteck aus vollen Blöcken (Fläche in Zellen; gleich groß: das mit der längeren kurzen Seite, dann oben,
 * dann links); ohne vollen Block das ganze Rechteck. Ungerade Breite bzw. Höhe: das Feld der nächstkleineren geraden
 * Größe (W − 1 bzw. H − 1), mit dem Button gestreckt (Bruchteile von Zellen). Die Form ist bei W genau die gestreckte
 * Form bei W − 1, das Feld bleibt also ganz in ihr.
 * Eigenschaften: Bei gerader Breite und Höhe ist das Feld genau das Doppelte der Regel auf vollen 24-px-Zellen
 * (Layout-Version 1), umgerechnete Buttons springen also nicht; die Kanten liegen dann auf dem 24-px-Raster. Beim
 * Ändern der Größe in 12-px-Schritten wechselt das Feld nur an geraden Grenzen (beim Verkleinern auf die ungerade, beim
 * Vergrößern auf die gerade Größe), dazwischen wird es nur mitgestreckt: Es pendelt nie hin und her. Jede Seite ist
 * mindestens 1 Block (24 px) groß, außer das ganze Rechteck gilt.
 * Zwischengespeichert; das Ergebnis ist eine Kopie.
 */
export function labelBox(shape, W, H) {
  if (shape.label) {
    const l = shape.label;
    return { x: (l.x * W) / shape.w, y: (l.y * H) / shape.h, w: (l.w * W) / shape.w, h: (l.h * H) / shape.h };
  }
  let byShape = boxCache.get(shape);
  if (!byShape) boxCache.set(shape, (byShape = new Map()));
  const key = `${W}x${H}`;
  let box = byShape.get(key);
  if (!box) byShape.set(key, (box = autoLabelBox(shape, W, H)));
  return { ...box };
}

/** Grenzen der Blöcke einer Seite mit n Zellen: [0, 2, 4, ..., n] (letzter Block 1 Zelle bei ungeradem n). */
function blockEdges(n) {
  const out = [];
  for (let v = 0; v < n; v += LABEL_BLOCK) out.push(v);
  out.push(n);
  return out;
}

/** Automatisches Beschriftungsfeld (Blockraster, siehe labelBox): ungerade Seiten über die nächstkleinere gerade. */
function autoLabelBox(shape, W, H) {
  const We = W > LABEL_BLOCK && W % LABEL_BLOCK ? W - (W % LABEL_BLOCK) : W;
  const He = H > LABEL_BLOCK && H % LABEL_BLOCK ? H - (H % LABEL_BLOCK) : H;
  if (We === W && He === H) return blockLabelBox(shape, W, H);
  const b = labelBox(shape, We, He);
  return { x: (b.x * W) / We, y: (b.y * H) / He, w: (b.w * W) / We, h: (b.h * H) / He };
}

/** Größtes Rechteck aus vollen Blöcken (siehe labelBox). */
function blockLabelBox(shape, W, H) {
  const areas = cellAreas(shape, W, H);
  const xs = blockEdges(W);
  const ys = blockEdges(H);
  const bw = xs.length - 1;
  const bh = ys.length - 1;
  const fullBlock = (bx, by) => {
    for (let y = ys[by]; y < ys[by + 1]; y++) for (let x = xs[bx]; x < xs[bx + 1]; x++) if (areas[y * W + x] < 1 - AREA_EPS) return false;
    return true;
  };
  const full = [];
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) full[by * bw + bx] = fullBlock(bx, by);
  let best = null;
  const better = (r) => {
    if (!best) return true;
    const a = r.w * r.h;
    const b = best.w * best.h;
    if (a !== b) return a > b;
    const ma = Math.min(r.w, r.h);
    const mb = Math.min(best.w, best.h);
    if (ma !== mb) return ma > mb;
    return r.y < best.y || (r.y === best.y && r.x < best.x);
  };
  // Größtes Rechteck: für jede obere Blockzeile b0 und untere b1 die längsten Folgen voller Blockspalten
  for (let b0 = 0; b0 < bh; b0++) {
    const col = new Array(bw).fill(true);
    for (let b1 = b0; b1 < bh; b1++) {
      let run = 0;
      for (let bx = 0; bx <= bw; bx++) {
        if (bx < bw) col[bx] = col[bx] && full[b1 * bw + bx];
        if (bx < bw && col[bx]) {
          run++;
          continue;
        }
        if (run) {
          const r = { x: xs[bx - run], y: ys[b0], w: xs[bx] - xs[bx - run], h: ys[b1 + 1] - ys[b0] };
          if (better(r)) best = r;
        }
        run = 0;
      }
    }
  }
  return best ?? { x: 0, y: 0, w: W, h: H };
}

const fmt = (v) => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
};
/** CSS clip-path in Prozent des Buttons (passt für jede Größe): "polygon(x% y%, ...)". */
export function clipPathOf(shape) {
  return `polygon(${shapePolygon(shape).map(([x, y]) => `${fmt((x / shape.w) * 100)}% ${fmt((y / shape.h) * 100)}%`).join(', ')})`;
}
/** SVG-Pfad des Umrisses im Entwurfsrahmen (viewBox "0 0 w h", preserveAspectRatio="none"). */
export function svgPathOf(shape) {
  return `M${shapePolygon(shape).map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' L')} Z`;
}
/**
 * Lage eines Kästchens in Prozent des Buttons (Strings mit höchstens 4 Nachkommastellen, wie clipPathOf):
 * { left, top, width, height }. Hängt nur an der Form, nicht an der Größe des Buttons.
 */
export function partPercent(shape, box) {
  return {
    left: `${fmt((box.x / shape.w) * 100)}%`,
    top: `${fmt((box.y / shape.h) * 100)}%`,
    width: `${fmt((box.w / shape.w) * 100)}%`,
    height: `${fmt((box.h / shape.h) * 100)}%`,
  };
}

/** Schnittfläche zweier Rechtecke > 0 (bloßes Berühren an einer Kante zählt nicht). */
const boxesOverlap = (a, b) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0;
/**
 * Warnungen zur freien Platzierung (Speichern bleibt erlaubt), feste Reihenfolge: Überdeckungen (icon/text, icon/key,
 * text/key), dann „ragt aus dem Umriss“ je Kästchen (gegen den abgetasteten Umriss wie Beschriftungsfeld und Maske),
 * dann Texthöhe (feste Textgröße höher als das Kästchen). Maßstabsunabhängig: Strecken auf W × H erhält beides.
 */
export function partsWarnings(shape) {
  const p = shape.parts;
  if (!p) return [];
  const out = [];
  for (const [a, b] of [['icon', 'text'], ['icon', 'key'], ['text', 'key']]) {
    if (p[a] && p[b] && boxesOverlap(p[a], p[b])) out.push({ kind: 'overlap', a, b });
  }
  const poly = shapePolygon(shape);
  for (const k of PART_KEYS) {
    const r = p[k];
    if (r && polygonArea(clipRect(poly, r.x, r.y, r.x + r.w, r.y + r.h)) < r.w * r.h - AREA_EPS) out.push({ kind: 'outside', part: k });
  }
  // Texthöhe bei fester Größe: alle Zeilen müssen in das Kästchen passen, auch mit Halten-/Zustandszeile darunter
  // (withSub: passt nur ohne sie). Sonst stellt die Fläche die Schrift kleiner dar (shell.css, nie angeschnitten).
  const t = p.text;
  if (t && t.size !== 'auto' && TEXT_SIZE_CELLS[t.size]) {
    const need = t.lines * TEXT_LINE_HEIGHT * TEXT_SIZE_CELLS[t.size];
    const below = t.h > (TEXT_SUB_BESIDE[t.lines] ?? TEXT_SUB_BESIDE[1]) + EPS;
    if (t.h < need - EPS) out.push({ kind: 'textHeight', size: t.size, withSub: false });
    else if (below && t.h - TEXT_SUB_CELLS < need - EPS) out.push({ kind: 'textHeight', size: t.size, withSub: true });
  }
  return out;
}

// ---- Prüfung ----

const onSegment = (ax, ay, bx, by, px, py) =>
  Math.min(ax, bx) - EPS <= px && px <= Math.max(ax, bx) + EPS && Math.min(ay, by) - EPS <= py && py <= Math.max(ay, by) + EPS;
/** Berühren oder schneiden sich die Strecken AB und CD (auch nur in einem Punkt)? */
function segmentsTouch(a, b, c, d) {
  const d1 = cross(c[0], c[1], d[0], d[1], a[0], a[1]);
  const d2 = cross(c[0], c[1], d[0], d[1], b[0], b[1]);
  const d3 = cross(a[0], a[1], b[0], b[1], c[0], c[1]);
  const d4 = cross(a[0], a[1], b[0], b[1], d[0], d[1]);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  return (
    (Math.abs(d1) <= EPS && onSegment(c[0], c[1], d[0], d[1], a[0], a[1])) ||
    (Math.abs(d2) <= EPS && onSegment(c[0], c[1], d[0], d[1], b[0], b[1])) ||
    (Math.abs(d3) <= EPS && onSegment(a[0], a[1], b[0], b[1], c[0], c[1])) ||
    (Math.abs(d4) <= EPS && onSegment(a[0], a[1], b[0], b[1], d[0], d[1]))
  );
}
/** Einfaches Polygon: keine Kante berührt eine nicht benachbarte, benachbarte laufen nicht zurück (Spitze). */
export function isSimplePolygon(poly) {
  const n = poly.length;
  if (n < 3) return false;
  const box = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) <= EPS) return false; // doppelter Punkt
    box.push([Math.min(a[0], b[0]) - EPS, Math.min(a[1], b[1]) - EPS, Math.max(a[0], b[0]) + EPS, Math.max(a[1], b[1]) + EPS]);
  }
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const c = poly[(i + 2) % n];
    // Benachbarte Kante läuft auf sich selbst zurück
    if (Math.abs(cross(a[0], a[1], b[0], b[1], c[0], c[1])) <= EPS && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // benachbart über den Anfang
      const bi = box[i];
      const bj = box[j];
      if (bi[0] > bj[2] || bj[0] > bi[2] || bi[1] > bj[3] || bj[1] > bi[3]) continue;
      if (segmentsTouch(a, b, poly[j], poly[(j + 1) % n])) return false;
    }
  }
  return true;
}

/** Koordinate eines Kästchens: endliche Zahl auf dem Raster PART_STEP. */
const isPartStep = (v) => isStep(v, PART_STEP);
const decimal = (v) => String(v).replace('.', ',');
/** Ohne -0 (gleiche Ausgabe und gleicher deepEqual-Vergleich auf Server und Oberfläche). */
const noNegZero = (v) => (v === 0 ? 0 : v);

/**
 * Prüft und normalisiert die freie Platzierung (Kästchen um sx, sy verschoben, im Rahmen w × h).
 * Gibt { parts } oder { error, part? } zurück.
 */
function checkParts(raw, sx, sy, w, h) {
  const shapeErr = { error: 'Freie Platzierung muss { icon, text, key } sein' };
  if (!isObj(raw)) return shapeErr;
  const keys = Object.keys(raw);
  if (keys.length !== PART_KEYS.length || !PART_KEYS.every((k) => keys.includes(k) && raw[k] !== undefined)) return shapeErr;
  const parts = {};
  for (const k of PART_KEYS) {
    const N = PART_NAMES[k];
    const v = raw[k];
    const fail = (error) => ({ error, part: k });
    if (v === null) {
      if (k === 'key') {
        parts.key = null;
        continue;
      }
      return fail(`${N} fehlt`);
    }
    if (!isObj(v)) return fail(`${N} muss ein Objekt sein`);
    const extra = Object.keys(v).filter((f) => !PART_FIELDS[k].includes(f));
    if (extra.length) return fail(`${N}: unbekannte Felder ${extra.slice(0, 3).map((f) => f.slice(0, 16)).join(', ')}`);
    if (![v.x, v.y, v.w, v.h].every(isPartStep)) return fail(`${N}: x, y, w und h müssen Vielfache von ${decimal(PART_STEP)} Zellen sein`);
    if (Math.abs(v.x) > COORD_MAX || Math.abs(v.y) > COORD_MAX || v.w > FRAME_MAX || v.h > FRAME_MAX) return fail(`${N} liegt zu weit außen`);
    const min = PART_MIN[k];
    if (v.w < min.w || v.h < min.h) return fail(`${N} ist zu klein (mindestens ${decimal(min.w)} × ${decimal(min.h)} Zellen)`);
    const box = { x: noNegZero(v.x - sx), y: noNegZero(v.y - sy), w: v.w, h: v.h };
    if (box.x < 0 || box.y < 0 || box.x + box.w > w || box.y + box.h > h) return fail(`${N} liegt außerhalb des Rahmens der Form (${w} × ${h} Zellen)`);
    if (k === 'key') {
      parts.key = box;
      continue;
    }
    const given = (f) => v[f] !== undefined && v[f] !== null;
    const size = given('size') ? v.size : 'auto';
    if (!PART_SIZES.includes(size)) return fail(`${N}: Größe muss auto, s, m oder l sein`);
    if (k === 'icon') {
      parts.icon = { ...box, size };
      continue;
    }
    const align = given('align') ? v.align : 'left';
    if (!TEXT_ALIGNS.includes(align)) return fail('Text: Ausrichtung muss left, center oder right sein');
    const lines = given('lines') ? v.lines : 2;
    if (!TEXT_LINES.includes(lines)) return fail('Text: Zeilen muss 1 oder 2 sein');
    parts.text = { ...box, size, align, lines };
  }
  // Feste Schlüsselreihenfolge der Ausgabe
  return { parts: { icon: parts.icon, text: parts.text, key: parts.key } };
}

/** Wölbung: Zahl auf dem Raster BULGE_STEP, nicht 0. */
const isBulge = (v) => typeof v === 'number' && Number.isFinite(v) && v !== 0 && Number.isInteger(v / BULGE_STEP);

/**
 * Prüft und normalisiert die Geometrie einer Form ({ points, label?, parts? }; Name und ID prüft der Aufrufer).
 * Normalisieren: um ganze Zellen verschieben, bis die Form die linke und obere Randspalte bzw. -zeile berührt;
 * w und h = kleinster Rahmen (aufgerundet); Beschriftungsfeld und Kästchen wandern mit. Gibt
 * { shape: { w, h, points, label?, parts? } } oder { error } (deutsch; bei einem Fehler in parts zusätzlich
 * part: 'icon' | 'text' | 'key') zurück. Fehler in den Punkten kommen zuerst.
 */
export function checkShapeGeometry(raw) {
  if (!isObj(raw)) return { error: 'Form muss ein Objekt sein' };
  const pts = raw.points;
  if (!Array.isArray(pts)) return { error: 'points muss eine Liste von Punkten sein' };
  if (pts.length < POINTS_MIN || pts.length > POINTS_MAX) return { error: `${POINTS_MIN} bis ${POINTS_MAX} Eckpunkte` };
  const points = [];
  for (const [i, p] of pts.entries()) {
    const where = `Punkt ${i + 1}`;
    if (!isObj(p)) return { error: `${where} muss ein Objekt sein` };
    const extra = Object.keys(p).filter((k) => !['x', 'y', 'bulge'].includes(k));
    if (extra.length) return { error: `${where}: unbekannte Felder ${extra.slice(0, 3).map((k) => k.slice(0, 16)).join(', ')}` };
    if (!isStep(p.x, POINT_STEP) || !isStep(p.y, POINT_STEP)) return { error: `${where}: x und y müssen Vielfache von ${decimal(POINT_STEP)} sein (Raster ½ Zelle)` };
    if (Math.abs(p.x) > COORD_MAX || Math.abs(p.y) > COORD_MAX) return { error: `${where} liegt zu weit außen` };
    const q = { x: p.x, y: p.y };
    if (p.bulge !== undefined && p.bulge !== null && p.bulge !== 0) {
      if (!isBulge(p.bulge)) return { error: `${where}: Wölbung muss ein Vielfaches von ${String(BULGE_STEP).replace('.', ',')} sein` };
      q.bulge = p.bulge;
    }
    points.push(q);
  }
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a.x === b.x && a.y === b.y) return { error: `Punkt ${i + 1} und ${((i + 1) % points.length) + 1} liegen aufeinander` };
    if (a.bulge) {
      const c = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
      if (Math.abs(a.bulge) > c / 2 + EPS) return { error: `Bogen nach Punkt ${i + 1}: höchstens ein Halbkreis (Wölbung bis ${fmt(c / 2).replace('.', ',')})` };
    }
  }
  const chord = points.map((p) => [p.x, p.y]);
  if (Math.abs(area2(chord)) <= EPS || !isSimplePolygon(chord)) return { error: 'Kanten kreuzen oder berühren sich' };
  const poly = outline(points);
  if (!isSimplePolygon(poly)) return { error: 'Ein Bogen kreuzt oder berührt eine andere Kante' };

  // Normalisieren: linke/obere Randzelle berühren, Rahmen eng
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const sx = Math.floor(minX + EPS);
  const sy = Math.floor(minY + EPS);
  const w = Math.ceil(maxX - sx - EPS);
  const h = Math.ceil(maxY - sy - EPS);
  if (w < FRAME_MIN || h < FRAME_MIN) return { error: `Form muss mindestens ${FRAME_MIN}×${FRAME_MIN} Zellen groß sein` };
  if (w > FRAME_MAX || h > FRAME_MAX) return { error: `Form darf höchstens ${FRAME_MAX}×${FRAME_MAX} Zellen groß sein` };
  const shape = { w, h, points: points.map((p) => ({ ...p, x: p.x - sx, y: p.y - sy })) };
  const area = polygonArea(poly);
  if (area < MIN_AREA || area < MIN_FILL * w * h) return { error: `Form ist zu schmal (Fläche mindestens ${MIN_AREA} Zellen und ${MIN_FILL * 100} % des Rahmens)` };

  const hasParts = raw.parts !== undefined && raw.parts !== null;
  if (hasParts && raw.label !== undefined && raw.label !== null) return { error: 'Eigenes Beschriftungsfeld und freie Platzierung gehen nicht zusammen' };
  if (raw.label !== undefined && raw.label !== null) {
    const l = raw.label;
    if (!isObj(l) || Object.keys(l).some((k) => !['x', 'y', 'w', 'h'].includes(k))) return { error: 'Beschriftungsfeld muss { x, y, w, h } sein' };
    if (![l.x, l.y, l.w, l.h].every(isInt) || l.w < 1 || l.h < 1) return { error: 'Beschriftungsfeld: ganze Zahlen, mindestens 1×1 Zelle' };
    const label = { x: l.x - sx, y: l.y - sy, w: l.w, h: l.h };
    if (label.x < 0 || label.y < 0 || label.x + label.w > w || label.y + label.h > h) return { error: 'Beschriftungsfeld liegt außerhalb der Form' };
    const inside = polygonArea(clipRect(poly, l.x, l.y, l.x + l.w, l.y + l.h));
    if (inside < l.w * l.h - AREA_EPS) return { error: 'Beschriftungsfeld liegt nicht ganz in der Form' };
    shape.label = label;
  }
  if (hasParts) {
    const r = checkParts(raw.parts, sx, sy, w, h);
    if (r.error !== undefined) return r;
    shape.parts = r.parts;
  }
  return { shape };
}

// ---- Belegung auf der Fläche (Anordnung) ----

/**
 * Belegen zwei Elemente eine gemeinsame Zelle? a, b: Rechtecke { x, y, w, h } in Zellen; ma, mb: ihre Masken
 * (Uint8Array w*h, 1 = belegt) oder null (ganzes Rechteck). Ohne Masken genau der Rechteck-Test.
 */
export function occupiedOverlap(a, ma, b, mb) {
  const x0 = Math.max(a.x, b.x);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y0 = Math.max(a.y, b.y);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  if (x0 >= x1 || y0 >= y1) return false;
  if (!ma && !mb) return true;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if ((!ma || ma[(y - a.y) * a.w + (x - a.x)]) && (!mb || mb[(y - b.y) * b.w + (x - b.x)])) return true;
    }
  }
  return false;
}

const grownCache = new WeakMap();
/**
 * Maske um g Zellen nach allen Seiten (auch schräg) erweitert: (w + 2g) × (h + 2g), passend zum um g vergrößerten
 * Rechteck. null bleibt null (ganzes Rechteck). Für Abstandsprüfungen. Zwischengespeichert.
 */
export function growMask(mask, w, h, g) {
  if (!mask || g <= 0) return mask;
  let byMask = grownCache.get(mask);
  if (!byMask) grownCache.set(mask, (byMask = new Map()));
  const key = `${w}x${h}+${g}`;
  let out = byMask.get(key);
  if (out) return out;
  const W = w + 2 * g;
  out = new Uint8Array(W * (h + 2 * g));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (let yy = y; yy <= y + 2 * g; yy++) out.fill(1, yy * W + x, yy * W + x + 2 * g + 1);
    }
  }
  byMask.set(key, out);
  return out;
}
