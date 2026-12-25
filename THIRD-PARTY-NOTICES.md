# Hinweise zu Drittmaterial

Black Halo ist ein unabhängiges, inoffizielles Projekt. Es wird weder von Roberts Space Industries (RSI) noch von
Cloud Imperium Games (CIG) unterstützt, geprüft oder empfohlen.

*Black Halo is an independent, unofficial project. It is neither endorsed nor supported by Roberts Space Industries or
Cloud Imperium Games.*

## Deck (Controls): Anordnung, Farben, Maße und Verhalten der Kacheln

| Angabe | Wert |
|---|---|
| Herkunft | StarDeck, Stream-Deck-Plugin von Cloud Imperium Games, https://github.com/cig-oss/sc-stardeck-plugin |
| Stand | Commit `8e7c47f9f8834e31eb4363d9aff0d7fbd1ffc78b`, abgerufen 2026-12-19 |
| Rechte | Copyright Cloud Imperium Games. This product includes software developed by Cloud Imperium Games. |
| Lizenz | Star Citizen Developer Terms and Licence, voller Text: `licenses/StarCitizen-Developer-Terms.txt` |
| Dateien hier | `src/modules/controls/ui/deck/`, `web/deck.css` (im Programm: `dist/modules/controls/ui/deck/`, `web/deck.css`) |

Geändert gegenüber der Vorlage:

- Neu geschrieben in JavaScript, CSS und SVG für den Browser statt als Stream-Deck-Plugin in Rust.
- Alle Symbole und das Zeichen der Statuskachel sind selbst gezeichnet. Icons, Logos, Emblem, Schriften und Bilder von CIG
  sind **nicht** enthalten.
- Blinken höchstens 2 Hz, hellere Schrift auf den Warnlampen, dunkle Kontur um Zahlen auf gefüllten Flächen.
- Kleine Texte vergrößert, auf kleinen Kacheln weggelassen.
- Fehlende Werte mit gestricheltem Rahmen und „NO DATA“, vier nicht umkehrbare Aktionen lösen erst nach einer Sekunde Drücken aus.

Nutzung kostenlos und nicht kommerziell, nur für Star Citizen.

## Schrift Saira Condensed SemiBold

Copyright 2016 The Saira Project Authors (omnibus.type@gmail.com), with reserved font name "Saira".
SIL Open Font License 1.1, voller Text: `web/fonts/OFL-SairaCondensed.txt` (nennt auch Schriften, die hier nicht enthalten
sind). Die Datei `web/fonts/SairaCondensed-SemiBold.ttf` ist das unveränderte Original.

## Mining Location: Fundorte, Blueprints: Baupläne

Die Werte stammen aus den Spieldaten über [scunpacked-data](https://github.com/StarCitizenWiki/scunpacked-data). Für Nyx I, die
QV Breaker Stations und die Hathor-Höhlen sind sie bei [StarHead](https://star-head.de/database/mining/locations/) abgelesen
(2026-12-23). Texte, Gestaltung und Code von StarHead sind nicht enthalten.

Baupläne und Aufträge stammen aus scunpacked-data. 87 Baupläne und 53 Aufträge aus 5.0.0 sind bei [sc-craft.tools](https://sc-craft.tools/),
[StarHead](https://star-head.de/database/crafting/) und dem [Citizen Starter Guide](https://citizen-starter-guide.com/star-citizen-blueprint-finder/) abgelesen
(2026-12-23), nur Werte und Namen. Beschreibungstexte und Bilder aus dem Spiel sind nicht enthalten.

## Weitere Bestandteile

- Telemetrie-Schema des Star Citizen SDK: `LICENSE`, `NOTICE`, `TRADEMARKS.md` und `QUELLEN.md` in
  `src/modules/controls/data/proto/sc/game/telemetry/v1/` (im Programm unter `dist/modules/controls/data/…`).
- Schriften Barlow Condensed und JetBrains Mono: `web/fonts/OFL-*.txt`.
