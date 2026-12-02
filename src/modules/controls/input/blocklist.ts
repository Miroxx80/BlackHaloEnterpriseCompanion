/**
 * Feste Sperrliste: Aktionen, die nie ausgelöst werden dürfen (Schleudersitz, Notausstieg, Selbstzerstörung).
 * Bewusst im Code und nicht in der Config: weder per Config noch per WS/REST aufhebbar.
 */
export const BLOCKED_ACTIONS: readonly string[] = Object.freeze(['v_eject', 'v_emergency_exit', 'v_self_destruct']);

const BLOCKED_PARTS = ['eject', 'self_destruct', 'emergency_exit'] as const;

export function isBlockedAction(name: string): boolean {
  const n = String(name).toLowerCase();
  return BLOCKED_ACTIONS.includes(n) || BLOCKED_PARTS.some((p) => n.includes(p));
}
