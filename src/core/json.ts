/** Ein einfaches Objekt aus JSON (kein Array, nicht null). */
export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
