// Meldungen, die Telemetrie und Befehlsweg gemeinsam nutzen (liegt in game/, damit input/ nicht aus telemetry/ importiert).
export const UNIMPLEMENTED_REASON = 'Telemetrie im Spiel nicht aktiv: user.cfg prüfen (server.game.telemetry.enabled = 1)';
/** gRPC UNAUTHENTICATED: Passphrase fehlt, ist falsch oder wurde im Spiel neu erzeugt. Enthält nie den Wert selbst. */
export const UNAUTHENTICATED_REASON = 'Passphrase fehlt oder ist falsch (im Spiel: Optionen > Comms)';
/** gRPC RESOURCE_EXHAUSTED: nach mehreren Fehlversuchen sperrt das Spiel bis zu 1 s, auch mit richtiger Passphrase. */
export const RESOURCE_EXHAUSTED_REASON = 'Zu viele Fehlversuche mit der Passphrase: Das Spiel sperrt kurz, mindestens 1 s warten.';
/** Zusatz zu "nicht erreichbar": gRPC UNAVAILABLE kommt auch, solange das Spiel noch keine Passphrase hat. */
export const NO_PASSPHRASE_HINT = 'Oder das Spiel hat noch keine Passphrase (im Spiel: Optionen > Comms).';
/** Mindestpause nach RESOURCE_EXHAUSTED. */
export const RESOURCE_EXHAUSTED_WAIT_MS = 1000;
