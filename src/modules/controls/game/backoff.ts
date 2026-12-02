// Gemeinsamer Backoff für Telemetrie-Quelle und Aktionsliste (liegt in game/, damit input/ nicht aus telemetry/ importiert).
/** Wartezeit vor dem n-ten Wiederverbindungsversuch (0-basiert): 1, 2, 4, 8, 16, dann 30 s. */
export function backoffMs(attempt: number): number {
  const a = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return a >= 5 ? 30000 : 1000 * 2 ** a;
}
