// Meldungen, die Telemetrie und Befehlsweg gemeinsam nutzen (liegt in game/, damit input/ nicht aus telemetry/ importiert).
const MENU = 'im Spiel unter Optionen > „Comms, FOIP, VR & Head Tracking“ ganz unten';
const TURN_ON = `${MENU} „Game Telemetry“ auf „Yes“ stellen (wirkt sofort). Oder server.game.telemetry.enabled = 1 in die user.cfg eintragen und das Spiel neu starten.`;
export const UNIMPLEMENTED_REASON = `Telemetrie im Spiel nicht aktiv: ${TURN_ON}`;
/** Der Stream ist offen und das Spiel antwortet, aber es kommen keine Bilder: Die Telemetrie ist im Spiel ausgeschaltet. */
export const TELEMETRY_OFF_REASON = `Mit dem Spiel verbunden, aber es sendet keine Telemetrie: ${TURN_ON}`;
/** Das Spiel bietet keine einzige Aktion an: Befehle sind im Spiel ausgeschaltet. */
export const ACTIONS_OFF_REASON = `Das Spiel nimmt keine Befehle an: ${MENU} „Game Telemetry Actions“ auf „Yes“ stellen („Game Telemetry“ muss auch auf „Yes“ stehen). Oder server.game.telemetry.trigger.actions.enabled = 1 in die user.cfg eintragen und das Spiel neu starten.`;
/** gRPC UNAUTHENTICATED: Passphrase fehlt, ist falsch oder wurde im Spiel neu erzeugt. Enthält nie den Wert selbst. */
export const UNAUTHENTICATED_REASON = 'Passphrase fehlt oder ist falsch (im Spiel: Optionen > Comms)';
/** gRPC RESOURCE_EXHAUSTED: nach mehreren Fehlversuchen sperrt das Spiel bis zu 1 s, auch mit richtiger Passphrase. */
export const RESOURCE_EXHAUSTED_REASON = 'Zu viele Fehlversuche mit der Passphrase: Das Spiel sperrt kurz, mindestens 1 s warten.';
/** Zusatz zu "nicht erreichbar". gRPC UNAVAILABLE kommt auch, solange das Spiel noch keine Passphrase hat. */
export const UNREACHABLE_HINT = `Läuft Star Citizen (ab 5.0) und steht ${MENU} „Game Telemetry“ auf „Yes“? Oder das Spiel hat noch keine Passphrase (im Spiel: Optionen > Comms).`;
/** Mindestpause nach RESOURCE_EXHAUSTED. */
export const RESOURCE_EXHAUSTED_WAIT_MS = 1000;
