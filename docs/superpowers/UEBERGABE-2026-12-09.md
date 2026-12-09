# Übergabe: Stand der Cloud-Sitzung „Neuer Branch“ (2026-12-02 bis 2026-12-09)

Für die nächste Sitzung (z. B. am PC). Alles Wichtige aus dem Gespräch mit dem Besitzer, das nicht schon im Code steht.

## Wo was liegt

- Branch **`feature/neu`** (auf GitHub): enthält die gesamte Arbeit, zuletzt auf Stand `main` v0.3.5 gebracht. Build und `npm test` (299) grün.
- Design-Dokumente: `docs/superpowers/specs/`
  - `2026-12-02-einstellungen-telemetrie-design.md` (Profile LIVE/PTU, Telemetrie, game-action, Schiffsansicht)
  - `2026-12-07-controls-live-layout-design.md` (Controls unter LIVE, Vorlage, Bearbeitungsmodus)
- Arbeitspläne: `docs/superpowers/plans/` (drei Pläne, alle umgesetzt)
- Entwürfe (HTML im Design der Seite): `docs/superpowers/mockups/2026-12-07-controls-live*.html`
- Doku: `docs/ANLEITUNG.md`, `docs/ENTWICKLUNG.md`, `docs/PROJEKT-BRIEFING.md`

## Was erledigt ist

1. **Zentrale Einstellungen** mit Profilen LIVE (PU) und PTU, manueller Wechsel, Server startet kurz neu. Beide Profile aufklappbar; PU zeigt nur Sprachpaket und Controls. In `main` seit 0.3.3.
2. **Controls unter PTU 5.0 mit Telemetrie** (gRPC `127.0.0.1:2942`, nur Loopback): Statuszeile, Instrumente, Zustand am Knopf, Schiffsansicht mit eigenen SVG-Umrissen, Treiber `game-action` (TriggerGameAction) mit fester Sperrliste. In `main` seit 0.3.3.
3. **Controls unter LIVE** (nur auf `feature/neu`): Standard-Vorlage in Gruppen, Bearbeitungsmodus direkt auf der Controls-Seite, Layout je Profil, Aufräumdurchgang. PR [#15](https://github.com/Miroxx80/BlackHaloEnterpriseCompanion/pull/15) wurde am 2026-12-07 **ohne Merge geschlossen** – Grund noch nicht geklärt. Nicht eigenmächtig neu öffnen; den Besitzer fragen.

## Entscheidungen des Besitzers (bindend)

- LIVE wird nicht angefasst, außer ausdrücklich gewünscht. Controls unter LIVE bleibt standardmäßig aus, bis man es in den Einstellungen einschaltet.
- „Nur anzeigen, nie steuern“: Telemetrie löst nie etwas aus. Ein Klick = genau ein Tastendruck bzw. Befehl. Kein automatisches Ausweichen von game-action auf Tasten.
- Kein eigenes Modul „Telemetrie“ – alles in Controls.
- Tastenbelegung **nicht** in den Einstellungen, sondern im Bearbeitungsmodus der Controls-Seite; „Auf Standard zurücksetzen“ muss es geben.
- Knopf „Mining / Salvage“ (Taste `m`) statt zwei Knöpfen; „Türen & Rampe“ mit Vorschlag `ralt+o` (im Spiel selbst belegen).
- Schiffsbilder: endgültig aus dem offiziellen RSI Fan Kit. Bis die Fan-Kit-Vereinbarung und die Ordnerliste vom Besitzer vorliegen, nur eigene Umrisse (Repo ist öffentlich).
- Merge nach `main` für die Telemetrie-Arbeit erst nach PTU-Test (wurde dann doch gemergt; Test steht weiter aus).
- **Vor jedem Merge aufräumen** – der Besitzer hat sich über aufgeblähten Code beschwert. Schlank bleiben, keine Parallelstrukturen.
- Releases: Update-Tool zieht aus GitHub Releases. Installer nur unter Windows bauen (`npm run dist`), Release mit Tag `vX.Y.Z` und drei Dateien (`.exe`, `.blockmap`, `latest.yml`), kein Entwurf/keine Vorabversion.

## Offene Punkte

- Grund für das Schließen von PR #15 klären; je nach Antwort neu öffnen, ändern oder liegen lassen.
- Im Spiel prüfen: Standardtasten der LIVE-Vorlage (aus Community-Quellen, teils unsicher), Ziehen im Bearbeitungsmodus auf echtem Handy/Tablet, Neustart beim Profilwechsel in der Desktop-App.
- PTU-Telemetrie am echten Spiel testen (in neuesten PTU-Builds laut Community abgeschaltet): Feldnamen/Einheiten, Aktion für Quantum (`v_toggle_qdrive_engagement`), Schiffs-Klassennamen (nur `AEGS_Gladius` belegt). `.proto` legt der Nutzer selbst ab, wird nicht mitgeliefert.
- Fan Kit: Vereinbarung + Ordnerliste vom Besitzer; vor echten Bildern die Erkennung „Umriss oder Bild“ robuster machen (Flag statt `/outlines/`-Pfad).
- Kleinere aufgeschobene Punkte: Fokus/ARIA-Feinheiten im Bearbeitungsmodus, ungültige eingetippte Taste erst beim Speichern gemeldet, gemeinsamer Helfer für atomisches Schreiben (5 Stellen inline).

## Arbeitsweise, die der Besitzer mag

- Deutsch, kurz, verständlich. Bilder von der Oberfläche schicken, wenn sich etwas Sichtbares ändert.
- Team-Ablauf: Planer → Programmierer → Tester je Schritt, am Ende Gesamtprüfung; Design und Plan vor dem Bauen abstimmen.
- Neue `main`-Stände vor dem Mergen übernehmen und nochmal prüfen (Build, Tests, Sichtprüfung).
- Nur auf den vereinbarten Branch pushen; PR nur auf Wunsch; mergen tut der Besitzer.
- Entwicklungsumgebung: `npm ci --ignore-scripts` (onnxruntime-Installskript scheitert sonst in Linux-Containern), dann `npm run build`, `npm test`. Tests nutzen `test/helpers/tmpApp.mjs`, nie die eigenen Daten des Entwicklers.
