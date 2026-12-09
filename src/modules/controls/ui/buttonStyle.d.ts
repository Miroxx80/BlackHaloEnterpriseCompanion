// Typen zu buttonStyle.js (dieselbe Datei läuft im Browser und auf dem Server). Beschreibung dort.

export type StyleColor = 'face' | 'edge' | 'icon' | 'text';
export type BorderWidth = 'none' | 'thin' | 'medium' | 'thick';
export type BorderLine = 'solid' | 'dashed' | 'dotted';
export interface BorderStyle { width: BorderWidth; line?: BorderLine; glow?: boolean }
/** Gestaltung eines Buttons in Normalform (Farben #rrggbb klein). */
export interface ButtonStyle {
  face?: string;
  edge?: string;
  icon?: string;
  text?: string;
  border?: BorderStyle;
}
export interface PaletteColor { name: string; hex: string; use: 'face' | 'accent' }

export const STYLE_COLORS: StyleColor[];
export const COLOR_NAMES: Record<StyleColor, string>;
export const BORDER_WIDTHS: Record<BorderWidth, number>;
export const BORDER_LINES: BorderLine[];
export const DEFAULT_BORDER: { width: 'thin'; line: 'solid'; glow: false };
export const PALETTE: PaletteColor[];
export const BASE: { bg: string; face: string; edge: string; text: string; amber: string };
export const MIN_TEXT_CONTRAST: number;
export const MIN_ICON_CONTRAST: number;
export const MIN_EDGE_CONTRAST: number;
export const MIN_FACE_CONTRAST: number;
export const MIN_PRESSED_DISTANCE: number;
export const CHAMFER_PX: number;
export const SLANT_PX: number;
export const ROUND_PX: number;

export function isHexColor(v: unknown): v is string;
export function customColorText(typed: string, picked: string | null | undefined): string;
export function colorError(k: StyleColor): string;
export function checkStyle(raw: unknown): { style: ButtonStyle | null; error?: undefined } | { error: string; style?: undefined };
export function sanitizeStyle(raw: unknown): { style: ButtonStyle | null; dropped: string[] };
export function styleKey(style: ButtonStyle | null | undefined): string;
export function contrast(a: string, b: string): number;
export function oklabDistance(a: string, b: string): number;
export function autoInk(face: string): string;
export function effectiveColors(style: ButtonStyle | null | undefined): { face: string; edge: string; text: string; icon: string; ink: string | null; iconAuto: string | null };
export function styleWarnings(style: ButtonStyle | null | undefined): string[];
export function dashFor(width: BorderWidth, line: BorderLine): string;
export function styleVars(style: ButtonStyle | null | undefined): Record<string, string>;
export function isDotted(style: ButtonStyle | null | undefined): boolean;
export function outlinePath(kind: string, W: number, H: number, shape?: import('./shapeGeometry.js').ShapeGeometry | null): string;
