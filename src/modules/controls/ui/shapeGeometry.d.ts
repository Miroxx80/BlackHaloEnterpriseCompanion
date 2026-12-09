// Typen zu shapeGeometry.js (dieselbe Datei läuft im Browser und auf dem Server). Beschreibung dort.

export interface ShapePoint { x: number; y: number; bulge?: number }
export interface ShapeRect { x: number; y: number; w: number; h: number }
export type PartKey = 'icon' | 'text' | 'key';
export type PartSize = 'auto' | 's' | 'm' | 'l';
export type TextAlign = 'left' | 'center' | 'right';
export interface PartBox { x: number; y: number; w: number; h: number }
export interface IconPart extends PartBox { size: PartSize }
export interface TextPart extends PartBox { size: PartSize; align: TextAlign; lines: 1 | 2 }
/** Freie Platzierung von Symbol, Text und Taste (key null = Taste ausgeblendet). */
export interface ShapeParts { icon: IconPart; text: TextPart; key: PartBox | null }
/** Warnung zur freien Platzierung (Speichern bleibt erlaubt). */
export type PartWarning =
  | { kind: 'overlap'; a: PartKey; b: PartKey }
  | { kind: 'outside'; part: PartKey }
  | { kind: 'textHeight'; size: Exclude<PartSize, 'auto'>; withSub: boolean };
/** Lage eines Kästchens in Prozent des Buttons. */
export interface PartPercent { left: string; top: string; width: string; height: string }
/** Geometrie einer Form (normalisiert). */
export interface ShapeGeometry { w: number; h: number; points: ShapePoint[]; label?: ShapeRect; parts?: ShapeParts }
/** Gespeicherte Form. */
export interface CustomShape extends ShapeGeometry { id: string; name: string }
export type Point = [number, number];
export type CellMask = Uint8Array;

export const SHAPE_ID_RE: RegExp;
export const CUSTOM_PREFIX: string;
export const MAX_SHAPES: number;
export const SHAPE_NAME_MAX: number;
export const FRAME_MIN: number;
export const FRAME_MAX: number;
export const POINTS_MIN: number;
export const POINTS_MAX: number;
export const COORD_MAX: number;
export const POINT_STEP: number;
export const BULGE_STEP: number;
export const MIN_AREA: number;
export const MIN_FILL: number;
export const AREA_EPS: number;
export const EDGE_EPS: number;
export const ARC_SEGMENTS: number;
export const PART_STEP: number;
export const PART_KEYS: PartKey[];
export const PART_NAMES: Record<PartKey, string>;
export const PART_MIN: Record<PartKey, { w: number; h: number }>;
export const PART_SIZES: PartSize[];
export const TEXT_ALIGNS: TextAlign[];
export const TEXT_LINES: Array<1 | 2>;
export const TEXT_SIZE_CELLS: Record<Exclude<PartSize, 'auto'>, number>;
export const ICON_SIZE_CELLS: Record<Exclude<PartSize, 'auto'>, number>;
export const TEXT_LINE_HEIGHT: number;
export const TEXT_SUB_CELLS: number;
export const TEXT_SUB_BESIDE: Record<1 | 2, number>;

export function customShapeId(shape: unknown): string | null;
export function customShapeRef(id: string): string;
export function geometryKey(shape: ShapeGeometry): string;
export function polygonArea(poly: Point[]): number;
export function shapePolygon(shape: ShapeGeometry): Point[];
export function scaledPolygon(shape: ShapeGeometry, W: number, H: number): Point[];
export function cellAreas(shape: ShapeGeometry, W: number, H: number): Float64Array;
export function shapeMask(shape: ShapeGeometry, W: number, H: number): CellMask;
export function labelBox(shape: ShapeGeometry, W: number, H: number): ShapeRect;
export function clipPathOf(shape: ShapeGeometry): string;
export function svgPathOf(shape: ShapeGeometry): string;
export function partPercent(shape: ShapeGeometry, box: PartBox): PartPercent;
export function partsWarnings(shape: ShapeGeometry): PartWarning[];
export function isSimplePolygon(poly: Point[]): boolean;
export function checkShapeGeometry(raw: unknown):
  | { shape: ShapeGeometry; error?: undefined; part?: undefined }
  | { error: string; part?: PartKey; shape?: undefined };
export function occupiedOverlap(a: ShapeRect, ma: CellMask | null, b: ShapeRect, mb: CellMask | null): boolean;
export function growMask(mask: CellMask | null, w: number, h: number, g: number): CellMask | null;
export const LABEL_BLOCK: number;
