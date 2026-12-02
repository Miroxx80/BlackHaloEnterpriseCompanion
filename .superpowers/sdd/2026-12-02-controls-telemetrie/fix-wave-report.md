# Fix-Wave Plan 2

Alle Tests: test/controls-fixwave.test.mjs (RED vor der Umsetzung: 6 von 9 rot, I2-Test und I3 liefen anfangs hängend/rot, danach 9/9 grün).
Befehl: `node --test --test-timeout=40000 test/controls-fixwave.test.mjs` -> pass 9, fail 0.

- I1: game/client.ts CHANNEL_OPTIONS (grpc.initial_reconnect_backoff_ms 1000, grpc.max_reconnect_backoff_ms 5000; Namen gegen channel-options.d.ts geprüft). Tests: Optionen am Kanal; Spiel startet nach 3,5 s Fehlversuchen -> connected < 9 s. Hinweis: der Verhaltenstest unterscheidet alt/neu nur schwach (Backoff-Kurve ähnlich bis ~9 s); die Optionsprüfung ist die harte Absicherung.
- I2: client.get() cached das laufende Promise; close() während get() schließt den neuen Kanal und wirft. Tests: gleicher Client bei 2 get(), SHUTDOWN nach close(), close während get().
- I3: Test PTU-Standard grpc + game-action (connected, Druck 200, Aktion im Fake-Spiel, Spielende/-neustart -> beide verbinden neu, app.stop räumt auf).
- M1: blocklist normalisiert [^a-z0-9]; Teile eject/selfdestruct/emergencyexit. Tests: Varianten, Start-Fehler mit Buttonname, Treiber sendet nie.
- M2: UNIMPLEMENTED_REASON nach game/messages.ts verschoben (grpc.ts re-exportiert); Treiber: Code 12 -> 409 mit user.cfg-Hinweis, andere numerische Codes -> 409 "Das Spiel hat den Befehl abgelehnt (Code N)." input/** importiert weiterhin nichts aus telemetry/**.
- M3: /buttons liefert testMode (Mock-Treiber oder Mock-Telemetrie+game-action); ui/index.js zeigt dann den Chip "Testmodus".
- M7: QUELLEN.md und index.json umformuliert (alle ungeprüft außer AEGS_Gladius).

Gesamt: npm test -> tests 273, pass 273, fail 0 (264 + 9 neue; neue Datei in package.json eingetragen).
Bedenken: I1-Verhaltenstest unterscheidet alt/neu nur schwach (Optionstest ist die harte Absicherung); testMode nur bei driver=game-action + Mock-Telemetrie (wie spezifiziert).
