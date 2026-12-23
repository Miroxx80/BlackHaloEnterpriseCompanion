# Black Halo Tool

Begleit-App für Star Citizen unter Windows. Läuft im Tray neben dem Spiel, stellt die Oberfläche fürs Handy oder Tablet im eigenen WLAN bereit und hat ein Fenster, z. B. für den zweiten Bildschirm.

## Funktionen

- **Einstellungen:** Profil LIVE oder PTU, beide für Star Citizen 5.0 (LIVE zum normalen Spielen, PTU für Testversionen, mit eigenen Layouts und Einstellungen). Je Profil Sprachpaket, Controls-Treiber und Telemetrie; allgemein (für beide Profile) ein Schalter An/Aus je Modul und der Schalter **Experimentelle Funktionen** (Standard aus, wirkt sofort auf allen Geräten): schaltet neue Funktionen zum Testen frei, zurzeit keine.
- **Controls** (Standard aus, einschalten unter „Einstellungen“ → „Allgemein“): Knöpfe auf Handy oder Tablet lösen Tasten bzw. Befehle in Star Citizen aus (Fahrwerk, Energie, ...). Es gibt eine fertige Vorlage mit Ordnern („Start und Landung“, „Flug“, „Schiff“, „Energie“, „Abwehr“) und die Vorlagen Kampf, Mining und Salvage, für LIVE und PTU dieselben. Die Seite nutzt die ganze Fensterbreite. Über „Bearbeiten“ legst du Knöpfe, Ordner, Panels (z. B. das Log „Rückmeldung“) und Anzeigen frei auf ein feines Raster, änderst ihre Größe, legst neue an oder löschst sie; Knöpfe gehen auch ohne Ordner. Du kannst je Profil mehrere Layouts anlegen, z. B. eins fürs Handy und eins fürs Tablet; jedes Gerät merkt sich, welches es zeigt. Tasten gehen nur an `StarCitizen.exe`.
  - **Spiel-Aktion oder Taste:** Knöpfe mit Spiel-Aktion gehen über die Schnittstelle des Spiels, Knöpfe ohne senden ihre Taste. Klappt der Weg über die Schnittstelle nicht, kommt eine Meldung und nie ersatzweise eine Taste. Mit dem Treiber „Tasten“ sendet jeder Knopf seine Taste. Die Tasten der Vorlagen stammen aus Star Citizen 4.10 und sind unter 5.0 noch nicht geprüft.
  - **Mit Telemetrie (ab Star Citizen 5.0, Profil LIVE und PTU):** Statuszeile mit Spielzustand (Im Spiel, Menü, Lädt), Instrumente, Schiffsansicht, Zustand am Knopf (z. B. IFCS-Schalter, Strom je Gruppe, Quantum, Betriebsmodus), Anzeigen (Tempo, Höhe, Treibstoff, Hülle, Schilde als Zahl oder Balken) und das Panel Warnlampen. Friert die Telemetrie ein, zeigt alles grau den letzten Wert. Auf Wunsch wechselt jedes Gerät sein Layout nach der Situation (Pilot, Crew, Gunner, zu Fuß, EVA, Mining, Salvage, Scan; Standard aus). Spielordner und Passphrase findet das Tool selbst; du kannst beides auch eintragen. Fehlt im Spiel ein Schalter, sagt die Statuszeile, welcher. Werte, Anzeigen und der Layout-Wechsel lösen nie etwas im Spiel aus. Was dafür im Spiel nötig ist: [Anleitung, Telemetrie](docs/ANLEITUNG.md#telemetrie-sc-50).
  - **Deck:** ein zusätzliches Layout aus Kacheln auf festen Seiten (u. a. Pilot, Schiff, Waffen, Mining, Salvage, Scan, dazu Emote-Ordner): Schalter mit Zustand, Anzeigen, Warnlampen und Befehle. Es passt sich PC, Tablet und Handy selbst an und wechselt auf Wunsch die Seite nach der Situation im Spiel. Deine bisherigen Layouts bleiben, wie sie sind. Im Spiel noch nicht geprüft. Bedienung: [Anleitung, Deck](docs/ANLEITUNG.md#deck).
- **Mining Companion:** Rechner für die Prospector. Zeigt, ob ein Stein brechbar ist, mit welcher Laserleistung und auf welche Entfernung (z. B. „45 % bei 39 m“), und welche Gadgets passen.
  - **Scan einlesen:** liest das Scan-Panel per Texterkennung vom Bildschirm (Knopf „Am PC einlesen“ am Handy). Unsichere Werte werden gelb markiert. Standard ist BlackHaloOCR, unser eigenes Modell für die HUD-Schrift; PaddleOCR ist wählbar. Mit **Live lesen** liest die Desktop-App das Panel von selbst mit (übernimmt nur zwei gleiche Lesungen hintereinander, grün erst nach 3 s gleicher Lesung, eigene Eingaben bleiben; höchstens ~0,3 CPU-Kern in jedem 10-s-Fenster). Einstellung „Live lesen: Sparsam / Power“ im Kopf der Mining-Seite (ab App 0.3.11, Mining-Modul 0.4.0; Standard Sparsam): Power zeigt nach einem Steinwechsel nach ~1 s die neuen Werte gelb und liest dann kurz ~1-mal pro Sekunde (höchstens ~0,6 Kern je 10 s); grün wird ein Wert wie bisher.
  - **Radar-Signatur:** deutet die Zahl vom Radar (z. B. 16.960 = Kupfer ×4), auch live vom Bildschirm.
  - **Overlay:** zeigt die Deutung der Signaturen direkt neben den Markern über dem Spiel.
- **Sprunghilfen (Aaron Halo):** Start und Ziel in Stanton wählen, das Tool sagt, bei welcher Restentfernung im HUD du den Quantum-Sprung abbrichst, um mitten im Asteroidengürtel zu landen (z. B. MIC-L1 -> Hurston: „Bei 13,2 Gm abbrechen“, Band 5). Mit Vorschlägen für Ziele, deren Route durch ein bestimmtes Band führt.
- **Sync:** PC, Handy und zweiter Bildschirm zeigen denselben Stand.
- **Dev:** Schalter für die Entwicklung, z. B. ob Scans als Bild gespeichert werden. Standardmäßig aus; einschalten unter „Einstellungen“ → „Allgemein“ (Schalter „Dev“).

Voraussetzungen: Windows und Star Citizen im Modus „Randloses Fenster“. Texterkennung und Overlay brauchen 1920×1080 und das englische HUD; unter Star Citizen 5.0 sind beide noch nicht geprüft. Die Spieldaten für Mining und Sprunghilfen sind noch auf dem Stand 4.10.3.

## Telemetrie: Was das Tool tut, Grenzen, Daten

Bitte vor der Installation lesen, wenn du Controls mit Telemetrie (Star Citizen 5.0) nutzen willst.

- **Was es tut:** Ist Controls eingeschaltet, verbindet sich das Tool in beiden Profilen (LIVE und PTU) über die offizielle, lokale Telemetrie-Schnittstelle von Star Citizen (gRPC auf 127.0.0.1) mit dem Spiel. Es zeigt Werte wie Fahrwerk, Geschwindigkeit, Treibstoff oder Warnlampen auf deinen Geräten an, für das Deck auch Gesundheit (z. B. Herzfrequenz, Sauerstoff, Hunger), Umgebung (z. B. Temperatur, Strahlung, Atemluft), Kontostand, CrimeStat und den verfolgten Auftrag. Befehle ans Spiel schickt es nur, wenn du einen Knopf drückst: ein Druck, ein dokumentierter Befehl. Gelesene Werte lösen nie etwas aus. Gefährliche Aktionen (Schleudersitz, Notausstieg, Selbstzerstörung, Fracht abwerfen) sind fest gesperrt.
- **Grenzen:** Ab Star Citizen 5.0, in jedem Kanal (LIVE, PTU, …) und in beiden Profilen des Tools. Verbindung zum Spiel nur auf demselben PC, nur mit gültiger Passphrase und nur, wenn die Telemetrie im Spiel an ist: **Optionen > Comms, FOIP, VR & Head Tracking**, ganz unten **Game Telemetry** auf **Yes**, für Befehle auch **Game Telemetry Actions** (oder beides in der `user.cfg`). Cloud Imperium kann die Schnittstelle mit jedem Patch ändern oder abschalten; dann zeigt das Tool keine Werte, bis es angepasst ist. Was die Schnittstelle nicht anbietet (z. B. Zielen, Täuschkörper, Energiedreieck), geht nur per Taste.
- **Wann die Werte übertragen werden:** Solange ein Gerät verbunden ist, gehen die gelesenen Werte an alle verbundenen Geräte, auch Gesundheit und Umgebung. Ausnahme sind **Kontostand, CrimeStat und Auftrag**: Sie werden nur übertragen, solange mindestens ein Gerät eine Deck-Seite mit einer dieser Kacheln zeigt, dann aber alle drei und an **alle** verbundenen Geräte. Im Log stehen sie nie, deinen Spielernamen liest das Tool nicht aus.
- **Daten:** Die Telemetrie bleibt auf deinem PC und deinen eigenen Geräten im lokalen Netz (Handy, Tablet, zweiter Bildschirm). Sie wird nicht dauerhaft gespeichert, nicht weitergegeben und nicht an fremde Server geschickt; es gibt kein Tracking und keine Auswertung über Spieler hinweg. Die Telemetrie-Passphrase liest das Tool aus deinem Spielprofil (nur im Arbeitsspeicher; den Spielordner findet es über den Programmpfad des laufenden Spiels) oder du trägst sie selbst ein. Eine eigene Passphrase steht im Klartext lokal in `%APPDATA%\BlackHalo\data\core\settings.json`; sie steht nie im Log und geht nie an Handy oder Tablet. Löschen: in den Einstellungen auf „Löschen“ oder das Tool deinstallieren und den Ordner `%APPDATA%\BlackHalo` entfernen.
- **Support und Datenschutz:** Fragen, Fehler und Anliegen zum Datenschutz bitte über die [GitHub-Issues](https://github.com/Miroxx80/BlackHaloEnterpriseCompanion/issues) des Projekts. Bitte dort keine Passphrase, Logs mit persönlichen Daten oder andere vertrauliche Angaben posten.

## Installieren

1. Unter [Releases](https://github.com/Miroxx80/BlackHaloEnterpriseCompanion/releases/latest) `BlackHalo-Setup-x.y.z.exe` herunterladen und ausführen. Admin-Rechte sind nicht nötig.
2. Windows zeigt beim ersten Mal „Der Computer wurde durch Windows geschützt“, weil der Installer nicht kostenpflichtig signiert ist: **Weitere Informationen**, dann **Trotzdem ausführen**.
3. Beim ersten Start fragt die Windows-Firewall nach Netzwerkzugriff: für **private Netzwerke** erlauben (nötig für Handy und Tablet).
4. Handy verbinden: im Fenster unten links auf das Handy-Symbol über „Verbunden“ klicken und den QR-Code scannen. Das Handy muss im selben WLAN sein.

## Updates

Das Tool sieht beim Start nach, ob es eine neue Version gibt, und meldet sie unten in der Seitenleiste. Installiert wird mit einem Klick unter „Einstellungen“ im Abschnitt „Status“ (geht auch vom Handy) oder im Tray-Menü. Danach startet das Tool neu. Einstellungen und Loadouts unter `%APPDATA%\BlackHalo` bleiben erhalten.

**Vor dem Update von 0.3.13 oder älter auf 0.4.0:** Tool beenden und den Ordner `%APPDATA%\BlackHalo\data` sichern. 0.3.13 kann Layouts mit den neuen Elementen nicht lesen, ohne Sicherung gibt es also keinen einfachen Weg zurück. Was sich bei Controls ändert: [Anleitung, Nach dem Update auf 0.4.0](docs/ANLEITUNG.md#nach-dem-update-auf-040).

Die Versionen 0.1.0 und 0.2.0 haben noch keinen Update-Knopf. Von dort einmal den neuen Installer von Hand über die alte Version installieren.

## Sicherheit und Spielregeln

- Das Tool liest **keinen Spielspeicher**, schleust nichts ins Spiel ein und ändert keine Spieldateien. Es sieht nur den Bildschirm, wie ein Screenshot, und mit Controls die offizielle Telemetrie-Schnittstelle des Spiels.
- **Nur anzeigen, nie steuern:** Ein Knopfdruck ist genau eine Tastenaktion bzw. ein Befehl. Es gibt keine Automatik und keine Verbindung zwischen Texterkennung oder Telemetrie und Tastendrücken.
- Tasten gehen nur an Star Citizen. Ist das Spiel nicht im Vordergrund und lässt es sich nicht nach vorn holen, wird nichts gesendet.
- Alles läuft lokal auf deinem PC. Es werden keine Daten an fremde Server geschickt, außer der Update-Abfrage bei GitHub.

## Mehr

- [Anleitung](docs/ANLEITUNG.md): Controls (Vorlagen, Knöpfe, Ordner und Panels bearbeiten, Deck, Layouts je Gerät, Tasten), Mining im Detail, Sprunghilfen, Einstellungen, Telemetrie, Menü „Dev“
- [Entwicklung](docs/ENTWICKLUNG.md): selbst bauen, Releases, Architektur, eigene Module

## Hinweise

Black Halo ist ein inoffizielles Fanprojekt und steht in keiner Verbindung zur Cloud-Imperium-Unternehmensgruppe. This project is unofficial and independent. It is neither endorsed nor supported by Roberts Space Industries or Cloud Imperium Games. (Dieses Projekt ist inoffiziell und unabhängig. Es wird weder von Roberts Space Industries noch von Cloud Imperium Games empfohlen oder unterstützt.) Star Citizen®, Roberts Space Industries® und Cloud Imperium® sind Marken der Cloud Imperium Rights LLC. Spieldaten und Screenshots aus dem Spiel gehören ihren jeweiligen Eigentümern. Das Tool ist kostenlos und nicht kommerziell.

**Lizenz:** Alle Rechte vorbehalten. Der Code ist nur zum Ansehen veröffentlicht. Das Tool darf jeder kostenlos privat nutzen, Kopieren, Ändern und Weitergeben des Codes sind nicht erlaubt. Details in [LICENSE](LICENSE). Pull Requests von außen werden nicht angenommen.

**Telemetrie-Schema von Cloud Imperium Games:** Die mitgelieferten Dateien in `src/modules/controls/data/proto/` (`api.proto`, `types.proto` aus dem offiziellen [Star Citizen SDK](https://github.com/cig-oss/starcitizen-sdk) 0.2.0, Spielversion 5.0.0, unverändert) fallen nicht unter „Alle Rechte vorbehalten“. Für sie gilt die Star Citizen Developer Terms and Licence von Cloud Imperium Games; Lizenz, Hinweise und Quelle liegen daneben (`LICENSE`, `NOTICE`, `TRADEMARKS.md`, `QUELLEN.md`).

**Deck:** Anordnung, Farben, Maße und Verhalten der Kacheln folgen StarDeck, dem veröffentlichten Stream-Deck-Plugin von Cloud Imperium Games, neu geschrieben für den Browser. Die Symbole sind selbst gezeichnet; Icons, Logos, Schriften und Bilder von Cloud Imperium sind nicht enthalten. Auch dafür gilt die Star Citizen Developer Terms and Licence. Quelle, Änderungen und Lizenz: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

**Datenquellen und Dank:**
- Spieldaten (Star Citizen 4.10.3) über [scunpacked-data](https://github.com/StarCitizenWiki/scunpacked-data) (StarCitizenWiki, ScDataDumper von octfx). Spieldaten © Cloud Imperium Games.
- Das Bruchmodell folgt den veröffentlichten Messungen von [Bedrock](https://github.com/SC-Ravaxx/Bedrock) (SC-Ravaxx). Code aus Bedrock wird nicht verwendet.
- Aaron Halo: Lage und Dicke der Bänder aus der Vermessung von CaptSheppard / Cornerstone ([cstone.space](https://cstone.space), Alpha 3.16.1). Danke für die Arbeit.
- Texterkennung: [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) PP-OCRv4 (Apache-2.0).
- Texterkennung BlackHaloOCR: eigenes, für dieses Tool auf die Schrift des Star-Citizen-HUD gelerntes Modell. Die Rechte am Modell liegen bei Miroxx80 (Black Halo Enterprises), keine kommerzielle Nutzung (`src/modules/mining/data/ocr/blackhalo/LICENSE.txt`).
- Schriften: Barlow Condensed, JetBrains Mono und Saira Condensed (SIL Open Font License).
