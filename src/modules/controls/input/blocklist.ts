/**
 * Feste Sperrliste: Aktionen, die nie ausgelöst werden dürfen (Schleudersitz, Notausstieg, Selbstzerstörung,
 * Abwurf der flüchtigen Fracht – unumkehrbar).
 * Bewusst im Code und nicht in der Config: weder per Config noch per WS/REST aufhebbar.
 */
export const BLOCKED_ACTIONS: readonly string[] = Object.freeze([
  'v_eject', 'v_emergency_exit', 'v_self_destruct', 'v_jettison_volatile_cargo',
]);

const BLOCKED_PARTS = ['eject', 'selfdestruct', 'emergencyexit', 'jettisonvolatilecargo'] as const;

/** Vergleicht ohne Groß-/Kleinschreibung und ohne Trennzeichen (v_self-destruct, v_SelfDestruct, v_selfdestruct). */
export function isBlockedAction(name: string): boolean {
  const lower = String(name).toLowerCase();
  if (BLOCKED_ACTIONS.includes(lower)) return true;
  const n = lower.replace(/[^a-z0-9]/g, '');
  return BLOCKED_PARTS.some((p) => n.includes(p));
}
