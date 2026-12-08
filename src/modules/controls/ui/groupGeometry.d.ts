// Typen zu groupGeometry.js (dieselbe Datei läuft im Browser und auf dem Server). Beschreibung dort.
import type { CellMask, ShapeRect } from './shapeGeometry.js';

export type GroupStyle = 'solid' | 'dashed' | 'hazard';
/** Element für die Belegungsregeln. */
export interface GroupCheckItem { rect: ShapeRect; mask: CellMask | null; group: boolean }
type LayoutLike = ReadonlyMap<string, ShapeRect> | Readonly<Record<string, ShapeRect>>;

export const GROUP_TITLE_H: number;
export const GROUP_LIMITS: { minW: number; minH: number; maxW: number; maxH: number };
export const MAX_GROUPS: number;
export const GROUP_TEXT_MAX: number;
export const GROUP_STYLES: readonly GroupStyle[];
export const GROUP_ID_RE: RegExp;

export function isGroupId(id: unknown): boolean;
export function isGroupStyle(v: unknown): v is GroupStyle;
export function rectsIntersect(a: ShapeRect, b: ShapeRect): boolean;
export function rectInside(inner: ShapeRect, outer: ShapeRect): boolean;
export function titleRect(g: ShapeRect): ShapeRect;
export function bodyRect(g: ShapeRect): ShapeRect;
export function pairConflict(a: GroupCheckItem, b: GroupCheckItem): boolean;
export function solidConflict(a: GroupCheckItem, b: GroupCheckItem): boolean;
export function membersOf(layout: LayoutLike, gid: string): string[];
export function groupOf(layout: LayoutLike, id: string): string | null;
export function membership(layout: LayoutLike): { members: Map<string, string[]>; owner: Map<string, string> };
