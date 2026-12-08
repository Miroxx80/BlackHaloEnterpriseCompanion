// Typen zu shapeGeometry.js (dieselbe Datei läuft im Browser und auf dem Server). Beschreibung dort.

export interface ShapePoint { x: number; y: number; bulge?: number }
export interface ShapeRect { x: number; y: number; w: number; h: number }
/** Geometrie einer Form (normalisiert). */
export interface ShapeGeometry { w: number; h: number; points: ShapePoint[]; label?: ShapeRect }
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
export const BULGE_STEP: number;
export const MIN_AREA: number;
export const MIN_FILL: number;
export const AREA_EPS: number;
export const EDGE_EPS: number;
export const ARC_SEGMENTS: number;

export function customShapeId(shape: unknown): string | null;
export function customShapeRef(id: string): string;
export function polygonArea(poly: Point[]): number;
export function shapePolygon(shape: ShapeGeometry): Point[];
export function scaledPolygon(shape: ShapeGeometry, W: number, H: number): Point[];
export function cellAreas(shape: ShapeGeometry, W: number, H: number): Float64Array;
export function shapeMask(shape: ShapeGeometry, W: number, H: number): CellMask;
export function labelBox(shape: ShapeGeometry, W: number, H: number): ShapeRect;
export function clipPathOf(shape: ShapeGeometry): string;
export function svgPathOf(shape: ShapeGeometry): string;
export function pointInPolygon(poly: Point[], px: number, py: number): boolean;
export function isSimplePolygon(poly: Point[]): boolean;
export function checkShapeGeometry(raw: unknown): { shape: ShapeGeometry; error?: undefined } | { error: string; shape?: undefined };
export function occupiedOverlap(a: ShapeRect, ma: CellMask | null, b: ShapeRect, mb: CellMask | null): boolean;
export function growMask(mask: CellMask | null, w: number, h: number, g: number): CellMask | null;
