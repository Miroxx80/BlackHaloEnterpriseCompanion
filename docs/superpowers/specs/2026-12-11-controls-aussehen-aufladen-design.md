# Controls: Aussehen und Aufladen

Stand 2026-12-11. Baut auf dem [Controls-Raster](2026-12-10-controls-raster-design.md) auf, gleicher Branch. Der Besitzer hat Weg 1 (Aussehen je Element) und Bedienung A (Antippen genügt) gewählt und die Umsetzung freigegeben. Mit „Vorgabe Projektleiter“ markierte Punkte hat er nicht ausdrücklich entschieden.

## Wunsch des Besitzers

> Farblich anpassbar (gestrichelt, gestreift, durchgezogen, Hintergrundfarben der Kategorien) (Button Outlines, Glow-Effekt nach innen). Buttons, die länger gedrückt werden sollen, sollen sich beim Drücken „aufladen“.

## Teil 1: Aussehen

Im Dialog von Knopf und Ordner steht ein Abschnitt „Aussehen“:

| Feld | Werte |
|---|---|
| Rand | durchgezogen, gestrichelt, gestreift (schräge Warnstreifen wie beim hervorgehobenen Knopf) |
| Stärke | dünn, mittel, dick |
| Randfarbe | Standard, Palette, eigene Farbe |
| Leuchten | aus, an (nach innen, in der Randfarbe) |
| Hintergrund | Standard, Palette, eigene Farbe |
| Farbe beim Aufladen | Standard (Orange), Palette, eigene Farbe; nur bei Knöpfen mit Haltezeit |

- **Vorschau** im Dialog, bevor man übernimmt. „Aussehen zurücksetzen“ stellt alles auf Standard.
- **„Für alle Knöpfe im Ordner übernehmen“** im Knopf-Dialog, nur bei Knöpfen in einem Ordner. Gilt einmalig beim Übernehmen, spätere Knöpfe sind nicht betroffen.
- **Ohne Einstellung** sieht alles aus wie bisher. Vorhandene Layouts bleiben gültig.
- Gilt für alle Geräte, getrennt für LIVE und PTU, und gehört zum Layout: „Fertig“ speichert, „Abbrechen“ verwirft, die Nachfrage bei ungespeicherten Änderungen gilt auch hier.

Vorgaben Projektleiter:

- Schrift und Symbole wählen auf eigenem Hintergrund selbst hell oder dunkel, damit alles lesbar bleibt. Keine eigene Schrift- oder Symbolfarbe.
- Zustände haben Vorrang vor eigenen Farben: gedrückt, Aufladen, Fehler, nicht verfügbar, keine Verbindung, Tastaturfokus, Bearbeiten.
- „Hervorgehoben“ bleibt. Ohne eigenes Aussehen unverändert mit orangen Warnstreifen; ein eigenes Aussehen ersetzt Rand und Farbe.
- Rand und Leuchten ragen nie über das Element hinaus, Größe und Platz ändern sich nicht.
- Log, Instrumente und Schiff bekommen kein eigenes Aussehen.
- Der Server prüft die Werte streng: nur bekannte Felder, Farben nur als `#rrggbb`.
- Aus 0.3.10 (`git show origin/main:src/modules/controls/ui/buttonStyle.js`, `buttonStyleView.js`) übernehmen, was passt: Palette, Farbprüfung, Kontrast. Nicht zurück kommen Formen-Editor, freie Anordnung je Gerät und der Schalter „Experimentelle Funktionen“ dafür.

## Teil 2: Aufladen

- Gilt für Knöpfe mit Haltezeit. Antippen genügt wie bisher, das Tool hält die Taste.
- Der Knopf füllt sich von unten nach oben. Es beginnt, wenn die Taste wirklich gedrückt wird, und ist nach genau der eingestellten Haltezeit voll. Danach kommt die gewohnte Rückmeldung.
- Die Farbe der Füllung ist je Knopf einstellbar (Wunsch des Besitzers nach den ersten Bildern, 2026-12-11; den übrigen Stil hat er freigegeben). Ohne Einstellung ist sie Orange.
- Wartet der Druck noch, weil vorher eine andere Taste läuft, füllt sich der Knopf erst, wenn er dran ist.
- Scheitert der Druck oder bricht die Verbindung ab, verschwindet die Füllung, und ein Fehler wird wie bisher gemeldet. Es bleibt nie eine halbe Füllung stehen.

Vorgaben Projektleiter:

- Alle verbundenen Geräte zeigen das Aufladen.
- Text und Symbol bleiben während des Füllens lesbar, bei jeder Farbe.
- Nur eine Aufladefarbe zu setzen ändert sonst nichts am Knopf, auch die Warnstreifen hervorgehobener Knöpfe bleiben. „Für alle Knöpfe im Ordner übernehmen“ überträgt sie mit.
- An Haltezeiten, Warteschlange, Sperren und Tastenausgabe ändert sich nichts. Das Aufladen ist reine Anzeige.
- Knöpfe ohne Haltezeit verhalten sich wie bisher.

## Nicht Teil davon

- Eigene Stile mit Namen (Weg 2) und Vererbung vom Ordner auf die Knöpfe (Weg 3)
- Gedrückt halten mit dem Finger (Bedienung B)
- Andere Module

## Verglichene Wege

1. **Je Element einstellen (gewählt):** volle Freiheit, baut auf Vorhandenem auf. Alles umfärben geht nur Ordner für Ordner.
2. **Stile mit Namen:** bequem bei vielen Knöpfen, braucht eine eigene Verwaltung.
3. **Nur am Ordner:** am schnellsten eingestellt, einzelne Knöpfe lassen sich nicht hervorheben.
