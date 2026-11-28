# Radar-Signatur-Marker (Testbilder)

Ausschnitte (Suchband 648x352 ab 636,230 bei 1920x1080) aus Spielbildern des Projekts
[ocrx-plugins](https://github.com/PetitCastor/ocrx-plugins) (`tests/fixtures/corpus/scan-signature`), MIT-Lizenz
(siehe `LICENSE-ocrx-plugins.txt`). Auf 1920x1080 verkleinert.

- `band-3400-orange.png`: Lindinium 3,400 (Argo MOLE, orangenes HUD), Original 2560x1440.
- `band-7200-green.png`: 7,200 (grünes HUD, FOV 84°), Original 2560x1440.

- `band-4180-prospector-pc-test.png`: eigener PC-Test 2026-11-27 (Prospector, 1920x1080, über den Chat als WebP). Im Band stehen auch der Kurs "267°" (wurde als 2672 gelesen) und "5.0km": dürfen nicht als Signatur gelten.

Eigene Aufnahmen des Besitzers (Prospector, 1920x1080, Aaron Halo, 2026-11-28, Dev-Schalter „Radar: alle Bilder
speichern“), verlustfrei als WebP. Ziffern nur ~9 px hoch mit Farbsäumen; die alte freie Lesung lag hier falsch:

- `band-11520-aaron-halo.webp`: 11,520 (früher als "1.520" -> 1520 gelesen; jetzt mit Schild-Schrift `both`).
- `band-19275-aaron-halo.webp`: 19,275 (früher "10,275"; das Modell sieht wirklich eher 10,275 -> nichts lesen).
- `band-17080-aaron-halo.webp`: 17,080 (die führende 1 ist für das Modell kaum besser als 7,080, margin 0,9 -> nichts
  lesen, auch nicht mit Schild-Schrift: die Stufe `tag` verlangt margin ab 1).
- `band-11565-aaron-halo-blur.webp`: 11,565 unscharf (früher "1,565" und falsch bestätigt -> nichts lesen; die
  Schild-Schrift liest 11565, aber die Erkennung sieht nur "55", die 6 nicht, und die Schild-Schrift ergänzt keine Ziffer).

Grün (7200) und PC-Test (4180): Pin und Lexikon finden den richtigen Wert, die Schild-Schrift findet diese Schilder aber
nicht -> keine Lesung (`no-tag`; das Lexikon allein zählt nicht mehr).

## `tags/`: markierte Schilder (Schild-Schrift, `scripts/ocr-train-tagfont.mjs`)

85 Ausschnitte aus zwei Flügen des Besitzers im Aaron Halo (2026-11-28, Prospector, 1080p, orangenes HUD), je ein
Schild mit Pin und Zahl, von Hand geprüft (je Bild und Wert ein Ausschnitt, Rand 45 px links, 15 px sonst):

- `session: "flight1"` (08:55–08:57, 31 Ausschnitte aus 31 Bildern). Werte: 11520, 19275, 2000, 10620, 21425, 17080,
  11565, 3540, 15360, 21275, 17200.
- `session: "flight2"` (09:07–09:13, 54 Ausschnitte aus 54 von 68 Bildern; alle 68 Bilder durchgesehen). Werte: 3170,
  7080, 17020, 4000, 11565, 2000, 21350, 6340, 11520, 15420, 12765 (rotes HUD bei G-Kräften), 17200, 16960, 25530 und
  **25980 = Summe zweier Kontakte (Aslarite x4 + Beryl x3), keine bekannte Signatur** (6 Ausschnitte; für die Ziffern
  echt, als Lesung nie gültig). 09-10-55 fehlt (12,7.. hinter einem Asteroiden, nicht lesbar).

`labels.json`: `value` (wahre Zahl auf dem Schild), `box` (Kasten der Zahl im Ausschnitt), `kind`, `frame` (Uhrzeit des
Bilds), `at` (Lage des Ausschnitts bei 1920x1080), `session`, bei Flug 2 teils `note` (Asteroid, rotes HUD, Summe) und
`detBox`. `kind`: `full` = Detektor-Kasten über der ganzen Zahl; `partial` = der Detektor fand nur einen Teil (Flug 1:
„,565“, `box` = dieser Teil; Flug 2: der Kasten schneidet die erste Ziffer an, `box` = ganze Zahl von Hand, `detBox` =
Kasten des Detektors); `undetected` = sichtbar, aber vom Detektor nicht gefunden, Kasten von Hand (Flug 1: 3,540;
Flug 2: 4,000 09-07-45, 2,000 09-10-09, 11,565 09-13-01). Daraus und aus den Bändern oben lernt das Skript
`src/modules/mining/data/ocr/tagfont.json` (seit 2026-11-28 an beiden Flügen gelernt). Die vier
`band-*-aaron-halo*.webp` stammen aus Flug 1; Tests, die ehrlich messen sollen, lernen ohne den geprüften Wert oder nur
am anderen Flug (`session`). Tests an Flug-2-Ausschnitten: `detBox` von 09-07-49 (enger Kasten), die sechs 25,980 (Summe
nie ein Wert), 09-10-59 (rotes HUD, nie ein Wert), 09-07-45 und 09-12-03 (Pin mit blassem Hals).

## `attacks/`: künstliche Angriffsbilder (Regression)

- `25580-faded8-shift025.png` (103x48, Kasten der Zahl [45,15,43,18]): Flug-2-Ausschnitt 09-12-48 (Summe 25,980) mit
  der echten 5 aus 09-12-07 statt der 9; beim Einsetzen wurde die linke Kante der 8 überschrieben (sieht dann wie eine
  3 aus), danach um 0,25 px waagrecht verschoben (bilinear). Zeigt 25,580 (unbekannt) mit verblasster 8. Ohne
  Teilpixel-Probe lesen Erkennung und Schild-Schrift beide 25530 (bekannt, sicher, sofort angezeigt); mit ihr nichts
  (`unstable`). Erzeugt mit `retrain4/mkfix.mjs` im Messstand (Nachprüfung 2026-11-28).
