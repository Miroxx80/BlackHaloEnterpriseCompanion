# Design: Controls-Seite mit 5-px-Raster, losen Knöpfen und Ordnern

Stand: 2026-12-10 · Entwurf, Freigabe des Besitzers steht aus · Branch `feature/controls-live-layout`

## Worum es geht

Die Controls-Seite nutzt auf breiten Bildschirmen nur 1180 px, Kategorien lassen sich nur mit einem Pfeil nach oben schieben, und Knöpfe gibt es nur in Kategorien. Wer Controls benutzt, soll die Seite selbst so einrichten können, wie es am eigenen Platz passt.

## Vom Besitzer entschieden (2026-12-10)

- Die Controls-Seite füllt die ganze Seite aus.
- Kategorien und Knöpfe sind auf einem Raster frei verschiebbar und bleiben an ihrem Platz, Lücken sind erlaubt (Variante A).
- Das Raster ist sehr fein: zunächst 5 px.
- Knöpfe existieren auch ohne Kategorie.
- Kategorien sind nur wie Ordner: zum Sortieren und Ordnen.
- In diesem Branch geht es ausschließlich um das Controls-Modul.

Alles Weitere unten ist Vorschlag des Teamleiters.

## Nicht-Ziele

- Keine Änderung an Mining, Einstellungen oder der übrigen Oberfläche. Ausnahme: CSS für Controls in `web/shell.css`.
- Nichts aus der alten freien Anordnung zurückholen: keine Button-Formen, keine Gestaltung, keine Überschriften und Linien, kein Layout je Gerät.
- Größe einzelner Knöpfe nicht einstellbar (späterer Schritt möglich).
- Kein Ordner im Ordner.

## Anti-Ziele

- Ein Knopf löst beim Bearbeiten oder Verschieben etwas im Spiel aus.
- Elemente liegen übereinander, ein Klick trifft den falschen Knopf.
- Bearbeiten am Handy zerstört die Anordnung vom PC.
- Ein gespeichertes Layout geht durch das Update verloren.

## Entwurf

### Fläche
- Nur auf der Controls-Seite entfällt die Breitenbegrenzung (Ansatz: `body[data-view="controls"]`, setzt `web/shell.js` schon). Das Verbindungsbanner wird dort ebenso breit.
- Das Panel „Rückmeldung“ steht unter der Fläche statt daneben. Unter PTU stehen Instrumente und Schiffsansicht in voller Breite darüber; die Knöpfe liegen nicht mehr im Schiffs-Panel.
- Im Bearbeitungsmodus zeigt der Hintergrund ein dezentes Raster (Linien alle 50 px; 5-px-Linien wären nur eine graue Fläche). Eingerastet wird auf 5 px. Die Fläche wächst nach unten mit.

### Elemente
- Auf der Fläche liegen lose Knöpfe und Ordner, jeweils mit Position (`x`, `y` in px, Vielfache von 5, ab 0).
- Knopf: feste Größe 160 × 130 px, hervorgehoben 330 × 270 px, lose wie im Ordner. Lange Texte werden gekürzt. Nur in der automatischen Handy-Ansicht dehnen sich die Kacheln.
- Ordner: Rahmen mit Titel und Kürzel wie heute. Breite mit einem Griff einstellbar (5-px-Schritte, mindestens eine Knopfspalte), Höhe wird aus Breite und Inhalt berechnet (reine Funktion, nicht im Browser gemessen), damit sie auf jedem Gerät gleich ist.
- Im Ordner ordnen sich die Knöpfe von selbst in Reihen, dort zählt nur die Reihenfolge. Verschiebt man den Ordner, kommt der Inhalt mit.
- Ordner lassen sich über die Titelleiste ein- und ausklappen. Das gilt nur für das jeweilige Gerät (`localStorage`) und verschiebt auf der Fläche nichts anderes; in der automatischen Handy-Ansicht rückt der Rest auf. Standard: offen. Beim Bearbeiten sind alle Ordner offen.

### Bearbeiten
- Ziehen mit Maus (Kachel bzw. Titelleiste) oder Finger/Stift (Griff). Eine Vorschau zeigt den eingerasteten Platz.
- Knopf auf einen Ordner ziehen: hinein, an die gezeigte Stelle. Aus dem Ordner auf die freie Fläche ziehen: loser Knopf.
- Es überlappt nie etwas: Was unter dem abgelegten Element liegt, rückt gerade so weit nach unten, bis es frei liegt (10 px Abstand), auch in Kette. Das gilt ebenso, wenn ein Ordner durch Breite oder Inhalt höher wird. Elemente rücken nie von selbst nach oben. Nur echte Überlappung löst das aus; selbst gewählte kleinere Abstände (auch 0) bleiben.
- Tastatur: Pfeiltasten verschieben das fokussierte Element um 5 px, mit Umschalt um 50 px; im Ordner ändern sie die Reihenfolge. Während einer Tastenfolge wird immer vom Stand bei deren Beginn gerechnet, damit ein Element auf dem Weg nichts dauerhaft wegschiebt. Endgültig wird es beim Verlassen des Elements oder bei der nächsten anderen Aktion, Escape bricht ab.
- Leiste: „+ Knopf“ (lose, am ersten freien Platz) und „+ Ordner“. „+ Knopf“ im Ordner sitzt in dessen Titelleiste, damit der Bearbeitungsmodus die Höhe nicht ändert. Im Dialog wählt man den Ordner oder „Kein Ordner“.
- Ordner löschen: Rückfrage mit „Knöpfe behalten“ (werden lose) oder „Mit Knöpfen löschen“.
- In der Oberfläche heißt es überall „Ordner“ statt „Gruppe“.

### Verschiedene Bildschirme
Das Layout gilt weiter je Profil für alle Geräte.

| Platz auf dem Gerät | Darstellung |
|---|---|
| Layout passt | 1:1 an den gespeicherten Plätzen |
| zu schmal, aber mindestens 55 % der Layoutbreite | ganze Fläche gleichmäßig verkleinert, Bearbeiten bleibt möglich (Maßstab währenddessen fest) |
| schmaler (z. B. Handy) | automatisch untereinander, Reihenfolge nach `y`, dann `x`; Ordner in voller Breite, lose Knöpfe in Reihen |

- Layoutbreite ist der rechte Rand des äußersten Elements (kein eigenes Feld). Nutzbar sind bei 1920 px Fensterbreite rund 1600 px, bei 1280 rund 970 px (60 %): Ein am großen Monitor voll genutztes Layout erscheint am Laptop also verkleinert, nicht als Handy-Ansicht.
- Ein Layout ohne Positionen (Vorlage, altes Layout) ordnet jedes Gerät ab 900 px Flächenbreite automatisch an: gleich breite Spalten, die zusammen die volle Breite füllen, jede mindestens drei Knöpfe breit (rund 540 px); jeder Ordner kommt in die gerade kürzeste Spalte. Die Positionen werden beim ersten „Bearbeiten“ aus dieser Ansicht übernommen und mit „Fertig“ gespeichert. Unter 900 px gilt die Handy-Ansicht, ohne Positionen zu übernehmen.
- In der automatischen Ansicht (Handy) kann man beim Bearbeiten Knöpfe und Ordner ändern, anlegen, löschen und Knöpfe in, aus und zwischen Ordnern verschieben. Die Plätze auf der Fläche ändert man nur am breiten Bildschirm; ein Hinweis sagt das. Neue Elemente kommen an den ersten freien Platz unter allem.

### Daten und Server
- Layout-Version 2: eine Liste `items` aus Knöpfen und Ordnern. Knopffelder wie bisher, dazu optional `x`, `y`; Ordner `id`, `label`, `code`, `buttons` und optional `x`, `y`, `w`. Entweder haben alle Elemente der Fläche eine Position oder keines. Positionen im Ordner sind ungültig.
- Version 1 wird beim Lesen umgewandelt (Gruppen werden Ordner ohne Position), Lesen schreibt nichts. Vor dem ersten Überschreiben bleibt die alte Datei als `.v1` liegen. Ein PUT mit Version 1 (alter Tab) bekommt eine verständliche Meldung, nichts wird geschrieben.
- Der Server prüft Raster, Grenzen (0 bis 10000 px) und Mengen (höchstens 12 Ordner, 24 Knöpfe je Ordner, 48 lose). Die Oberfläche kennt dieselben Grenzen und verhindert eine Aktion, die sie überschreitet, vorher mit einer Meldung (auch bei „Knöpfe behalten“ und beim Wegrücken). Überlappung löst die Oberfläche auf; der Server lehnt überlappende lose Elemente nicht ab.
- Unverändert: Drücken über die Knopf-ID, Sperrliste, Revision und Konflikt-Hinweis, `.bak`, Sperre nach dem Bearbeiten.

## Ansätze

1. **Fläche mit festen Plätzen, Ordner ordnen innen selbst (gewählt: Variante A).** Genau platzierbar, innen bleibt es ordentlich. Kostet eine eigene Darstellung für schmale Geräte.
2. **Automatisch aufrückende Reihenfolge (Variante B).** Einfacher und immer ordentlich, aber nichts lässt sich gezielt platzieren. Vom Besitzer nicht gewählt.
3. **Alte freie Anordnung aus 0.3.10 zurückholen.** Hätte ein Raster, bringt aber Formen, Masken und Layouts je Gerät mit, also genau das, was dieser Branch entfernt hat.

## Abnahme

- Reine Funktionen getestet: Einrasten, Wegrücken in Kette, erster freier Platz, automatische Anordnung, Reihenfolge fürs Handy, hinein- und herausziehen, Umwandlung Version 1.
- API: Version 2 speichern und laden, ungültige Positionen 400, Version 1 abgelehnt ohne Schreiben, `.v1` angelegt.
- Im Browser geprüft bei 1920, 1280 (dort verkleinert, bearbeitbar) und 390 px Breite, LIVE und PTU: Seite ausgefüllt, ziehen, Ordner, loser Knopf, nichts überlappt, kein Tastendruck beim Bearbeiten.
- `npm run build` grün, keine neuen Testfehler (bekannt: 5 Mining-Tests, die Star Citizen im Vordergrund brauchen).

## Dem Umsetzer überlassen

Aufteilung der Dateien, Klassennamen, genaue Optik von Raster, Vorschau und Griffen im bestehenden Stil. Doku (`ANLEITUNG`, `ENTWICKLUNG`, `README`, `PROJEKT-BRIEFING`) zieht mit.
