// Typen zu canvasLayout.js, nur der Teil, den der Server (canvas.ts) mitbenutzt. Beschreibung dort.

/** Höchstzahl geprüfter Lagen je Vorgang der Platzsuche. */
export const SEARCH_BUDGET: number;
/** Version der gespeicherten Anordnung (Zellen zu 12 px). */
export const LAYOUT_VERSION: number;
/** Kantenlänge einer Zelle in Pixeln. */
export const CELL: number;
/** Prüfbudget eines Vorgangs. */
export interface SearchBudget { left: number }
export function newBudget(left?: number): SearchBudget;
