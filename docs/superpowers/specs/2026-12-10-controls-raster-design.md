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
- Die Seite ist insgesamt ein Grid-Layout; auch das Log verhält sich wie jedes andere Element.
- Die Größe der Knöpfe ist anpassbar.
- In diesem Branch geht es ausschließlich um das Controls-Modul.

Alles Weitere unten ist Vorschlag des Teamleiters.

## Nicht-Ziele

- Keine Änderung an Mining, Einstellungen oder der übrigen Oberfläche. Ausnahme: CSS für Controls in `web/shell.css`.
- Nichts aus der alten freien Anordnung zurückholen: keine Button-Formen, keine Gestaltung, keine Überschriften und Linien, kein Layout je Gerät.
- Kein Ordner im Ordner.

## Anti-Ziele

- Ein Knopf löst beim Bearbeiten oder Verschieben etwas im Spiel aus.
- Elemente liegen übereinander, ein Klick trifft den falschen Knopf.
- Bearbeiten am Handy zerstört die Anordnung vom PC.
- Ein gespeichertes Layout geht durch das Update verloren.

## Entwurf

### Grundregel
Alles auf der Controls-Seite unter dem Seitenkopf liegt auf einer Fläche mit 5-px-Raster und verhält sich gleich: verschieben, Größe ändern, löschen. Jedes Element hat `x`, `y`, `w`, `h` in px, Vielfache von 5.

### Fläche
- Nur auf der Controls-Seite entfällt die Breitenbegrenzung (Ansatz: `body[data-view="controls"]`, setzt `web/shell.js` schon). Das Verbindungsbanner wird dort ebenso breit.
- Im Bearbeitungsmodus zeigt der Hintergrund ein dezentes Raster (Linien alle 50 px; 5-px-Linien wären nur eine graue Fläche). Eingerastet wird auf 5 px. Die Fläche wächst nach unten mit.

### Elemente
| Element | Standardgröße | Grenzen |
|---|---|---|
| Knopf | 160 × 130, hervorgehoben 330 × 270 | 80 × 60 bis 800 × 600 |
| Ordner | passend zum Inhalt | mindestens so groß wie der Inhalt, höchstens 4000 × 4000 |
| Panel „Rückmeldung“ (Log) | 300 × 400 | 200 × 120 bis 2000 × 2000, Inhalt scrollt |
| Panels „Instrumente“ und „Schiffsansicht“ (nur mit Telemetrie, PTU) | volle Breite | wie Log |

- **Knöpfe** liegen lose auf der Fläche oder in einem Ordner. Bei kleinen Größen entfallen zuerst Zusatztext, dann Symbol; Name und Taste bleiben, lange Texte werden gekürzt.
- **Ordner** sind ein Rahmen mit Titel und Kürzel, nur zum Sortieren und Ordnen. Innen gilt dasselbe Raster, Positionen zählen ab der linken oberen Ecke des Inhalts. Verschiebt man den Ordner, kommt der Inhalt mit. Braucht der Inhalt mehr Platz, wächst der Ordner; er schrumpft nie von selbst.
- **Panels** lassen sich löschen und über „+ Panel“ wieder holen. Jedes gibt es höchstens einmal. Ist Telemetrie aus, bleibt der Platz gespeichert, das Panel wird aber nicht gezeigt. Die Telemetrie-Statuszeile bleibt fest unter dem Seitenkopf, damit man immer sieht, ob Daten kommen.
- Ordner lassen sich über die Titelleiste ein- und ausklappen. Das gilt nur für das jeweilige Gerät (`localStorage`) und verschiebt auf der Fläche nichts anderes; in der Handy-Ansicht rückt der Rest auf. Standard: offen. Beim Bearbeiten sind alle Ordner offen.

### Bearbeiten
- Ziehen mit Maus (Kachel bzw. Titelleiste) oder Finger/Stift (Griff). Größe über einen Griff rechts unten. Eine Vorschau zeigt den eingerasteten Platz.
- Knopf auf einen Ordner ziehen: hinein, an die gezeigte Stelle. Aus dem Ordner auf die Fläche ziehen: loser Knopf. Ordner und Panels können nicht in einen Ordner.
- Es überlappt nie etwas, weder auf der Fläche noch im Ordner: Was unter dem abgelegten oder vergrößerten Element liegt, rückt gerade so weit nach unten, bis es frei liegt (10 px Abstand), auch in Kette. Elemente rücken nie von selbst nach oben. Nur echte Überlappung löst das aus; selbst gewählte kleinere Abstände (auch 0) bleiben.
- Tastatur: Pfeiltasten verschieben das fokussierte Element um 5 px, mit Umschalt um 50 px; Strg+Pfeil ändert die Größe. Während einer Tastenfolge wird immer vom Stand bei deren Beginn gerechnet, damit ein Element auf dem Weg nichts dauerhaft wegschiebt. Endgültig wird es beim Verlassen des Elements oder bei der nächsten anderen Aktion, Escape bricht ab.
- Leiste: „+ Knopf“ (lose), „+ Ordner“, „+ Panel“, jeweils am ersten freien Platz. „+ Knopf“ je Ordner sitzt in dessen Titelleiste. Im Dialog wählt man den Ordner oder „Kein Ordner“ und kann Breite und Höhe auch als Zahl eingeben.
- Ordner löschen: Rückfrage mit „Knöpfe behalten“ (werden lose) oder „Mit Knöpfen löschen“.
- In der Oberfläche heißt es überall „Ordner“ statt „Gruppe“.

### Verschiedene Bildschirme
Das Layout gilt weiter je Profil für alle Geräte.

| Platz auf dem Gerät | Darstellung |
|---|---|
| Layout passt | 1:1 an den gespeicherten Plätzen |
| zu schmal, aber mindestens 55 % der Layoutbreite | ganze Fläche gleichmäßig verkleinert, Bearbeiten bleibt möglich (Maßstab währenddessen fest) |
| schmaler (z. B. Handy) | automatisch untereinander, Reihenfolge nach `y`, dann `x`; Ordner und Panels in voller Breite, Knöpfe zu zweit je Reihe, Knöpfe ab 250 px Breite über die ganze Reihe |

- Layoutbreite ist der rechte Rand des äußersten Elements (kein eigenes Feld). Nutzbar sind bei 1920 px Fensterbreite rund 1600 px, bei 1280 rund 970 px (60 %): Ein am großen Monitor voll genutztes Layout erscheint am Laptop also verkleinert, nicht als Handy-Ansicht.
- Ein Layout ohne Positionen (Vorlage, altes Layout) ordnet jedes Gerät ab 900 px Flächenbreite automatisch an: gleich breite Spalten, die zusammen die volle Breite füllen, jede mindestens drei Knöpfe breit (rund 540 px); jeder Ordner kommt in die gerade kürzeste Spalte, das Log ans Ende, Telemetrie-Panels nach oben. Die Positionen werden beim ersten „Bearbeiten“ aus dieser Ansicht übernommen und mit „Fertig“ gespeichert. Unter 900 px gilt die Handy-Ansicht, ohne Positionen zu übernehmen.
- In der Handy-Ansicht kann man beim Bearbeiten Elemente ändern, anlegen und löschen und Knöpfe über den Dialog in einen Ordner oder heraus verschieben. Plätze und Größen ändert man nur am breiten Bildschirm; ein Hinweis sagt das. Neue Elemente kommen unter alles andere.

### Daten und Server
- Layout-Version 2: eine Liste `items` mit `type` `button`, `folder` oder `panel`. Knopffelder wie bisher; Ordner `id`, `label`, `code`, `buttons`; Panel `id` (`log`, `instruments`, `ship`). Dazu `x`, `y`, `w`, `h`. Entweder haben alle Elemente (auch die im Ordner) Platz und Größe oder keines.
- Version 1 wird beim Lesen umgewandelt (Gruppen werden Ordner ohne Position, die Panels kommen dazu), Lesen schreibt nichts. Vor dem ersten Überschreiben bleibt die alte Datei als `.v1` liegen. Ein PUT mit Version 1 (alter Tab) bekommt eine verständliche Meldung, nichts wird geschrieben.
- Der Server prüft Raster, Größen, Grenzen (Fläche 0 bis 10000 px) und Mengen (höchstens 12 Ordner, 24 Knöpfe je Ordner, 48 lose). Die Oberfläche kennt dieselben Grenzen und verhindert eine Aktion, die sie überschreitet, vorher mit einer Meldung (auch bei „Knöpfe behalten“ und beim Wegrücken). Überlappung löst die Oberfläche auf; der Server lehnt sie nicht ab.
- Unverändert: Drücken über die Knopf-ID, Sperrliste, Revision und Konflikt-Hinweis, `.bak`, Sperre nach dem Bearbeiten.

## Ansätze

1. **Ein Raster für alles, feste Plätze (gewählt: Variante A).** Genau platzierbar, eine Regel für Knöpfe, Ordner und Panels. Kostet eine eigene Darstellung für schmale Geräte.
2. **Automatisch aufrückende Reihenfolge (Variante B).** Einfacher und immer ordentlich, aber nichts lässt sich gezielt platzieren. Vom Besitzer nicht gewählt.
3. **Alte freie Anordnung aus 0.3.10 zurückholen.** Hätte ein Raster, bringt aber Formen, Masken und Layouts je Gerät mit, also genau das, was dieser Branch entfernt hat.

## Abnahme

- Reine Funktionen getestet: Einrasten, Größe ändern, Wegrücken in Kette, Wachsen des Ordners, erster freier Platz, automatische Anordnung, Reihenfolge fürs Handy, hinein- und herausziehen, Umwandlung Version 1.
- API: Version 2 speichern und laden, ungültige Positionen 400, Version 1 abgelehnt ohne Schreiben, `.v1` angelegt.
- Im Browser geprüft bei 1920, 1280 (dort verkleinert, bearbeitbar) und 390 px Breite, LIVE und PTU: Seite ausgefüllt, ziehen, Größe ändern, Ordner, loser Knopf, Log verschieben, nichts überlappt, kein Tastendruck beim Bearbeiten.
- `npm run build` grün, keine neuen Testfehler (bekannt: 5 Mining-Tests, die Star Citizen im Vordergrund brauchen).

## Dem Umsetzer überlassen

Aufteilung der Dateien, Klassennamen, genaue Optik von Raster, Vorschau und Griffen im bestehenden Stil. Doku (`ANLEITUNG`, `ENTWICKLUNG`, `README`, `PROJEKT-BRIEFING`) zieht mit.
