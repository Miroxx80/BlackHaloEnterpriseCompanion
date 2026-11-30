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

200 Ausschnitte aus sechs Aufnahmen des Besitzers (2026-11-28, Prospector, 1080p, orangenes HUD), je ein Schild mit
Pin und Zahl, von Hand geprüft (je Bild und Wert ein Ausschnitt, Rand 45 px links, 15 px sonst). Flug 1 und 2 im Aaron
Halo, Sätze 3–6 (anfangs als Prüfsätze zurückgehalten, seit 2026-11-28 abends mit Zustimmung des Besitzers Lernmaterial;
der nächste Flug wird der neue Prüfsatz):

- `session: "flight1"` (08:55–08:57, 31 Ausschnitte aus 31 Bildern). Werte: 11520, 19275, 2000, 10620, 21425, 17080,
  11565, 3540, 15360, 21275, 17200.
- `session: "flight2"` (09:07–09:13, 54 Ausschnitte aus 54 von 68 Bildern; alle 68 Bilder durchgesehen). Werte: 3170,
  7080, 17020, 4000, 11565, 2000, 21350, 6340, 11520, 15420, 12765 (rotes HUD bei G-Kräften), 17200, 16960, 25530 und
  **25980 = Summe zweier Kontakte (Aslarite x4 + Beryl x3), keine bekannte Signatur** (6 Ausschnitte; für die Ziffern
  echt, als Lesung nie gültig). 09-10-55 fehlt (12,7.. hinter einem Asteroiden, nicht lesbar).
- `session: "set3"` (12:56–12:59, Asteroiden im All, 35 Ausschnitte aus 45 Bildern). Werte: 3170, 4240, 7080, 10620,
  11520, 11565, 14160, 15420, 16960, 17020, 17140, 17200, 20000, 21350, 25530. Overlay-Linien/Icons über Ziffern,
  vergrößerte Schilder (12-57-45, 12-58-37).
- `session: "set4"` (13:04–13:08, Planet Nachtseite, 16 Ausschnitte aus 62 Bildern). Werte: 7110, 12720, 17200,
  25440, 42000, 45000, 48000, 51000, 60000, 72000. Starke Farbsäume; 13-05-53 fast weiß überstrahlt (`partial`).
- `session: "set5"` (13:46–13:49, Planet **Tagseite**, weiße Ziffern auf heller Platte, 27 Ausschnitte aus 44 Bildern).
  Werte: 7110, 16960, 17200, 21200, 24670, 25440, 42000, 48000, 51000, 64000. **24670 = Summe (Ice x5 + Quantainium),
  keine bekannte Signatur** (6 Ausschnitte). 13-48-49 fehlt (von UNKNOWN-Schildern verdeckt, nicht lesbar).
- `session: "set6"` (20:35–20:40 Planet Nachtseite, 20:58–20:59 Weltraum mit hellem Dunst; 37 Ausschnitte aus 95
  Bildern). Werte: 2000, 4300, 10620, 17080, 21350, 21500, 39000, 42000, 48000, 57000, 60000, 72000, 76000, 108000,
  **89080 = Summe 17,080 + 72,000** (3) und **12254, keine bekannte Signatur** (2).
- `uncertain/` (eigene `labels.json`, lernt **nicht** mit, auch nicht in den Tests): 6 Schilder, deren Wert nur mit
  Vorbehalt feststeht (Satz 5: 13-48-39 76,000/78,000, 13-49-07 80,000/60,000, 13-49-35 36,000/38,000; Satz 6:
  20-38-05 8,360/8,380, 20-59-13 und 20-59-22 10,620/10,820). `value` = Lesung des Labelers, `note` = Alternative.

Summen und unbekannte Werte (25980, 24670, 89080, 12254) tragen `known: false`. Sie bleiben im Lernmaterial: die
Schild-Schrift lernt nur Vorlagen je Ziffer (der Wert legt fest, welche Ziffer an welcher Stelle steht), das Lexikon
bekannter Werte kommt aus `dataset.json`, nicht aus den Ausschnitten. Die Ziffern sind echt (ohne sie fehlten 12 der 33
Achten und 9 der 23 Neunen). Als Lesung sind sie nie gültig. Bei Sätzen 3–6 zusätzlich `n` (Nummer in
`tags/tags.json` des Satzes im Messstand) und `note` für schwere Fälle (schwierige Ziffern, Verdeckung, Zoom, und wo
die Schild-Schrift allein einen anderen bekannten Wert liest: 12-59-23 3370, 13-46-54 7170, 13-48-25/20-38-47/20-38-51
46000).

`labels.json`: `value` (wahre Zahl auf dem Schild), `box` (Kasten der Zahl im Ausschnitt), `kind`, `frame` (Uhrzeit des
Bilds), `at` (Lage des Ausschnitts bei 1920x1080), `session`, bei Flug 2 teils `note` (Asteroid, rotes HUD, Summe) und
`detBox`. `kind`: `full` = Detektor-Kasten über der ganzen Zahl; `partial` = der Detektor fand nur einen Teil (Flug 1:
„,565“, `box` = dieser Teil; Flug 2: der Kasten schneidet die erste Ziffer an, `box` = ganze Zahl von Hand, `detBox` =
Kasten des Detektors); `undetected` = sichtbar, aber vom Detektor nicht gefunden, Kasten von Hand (Flug 1: 3,540;
Flug 2: 4,000 09-07-45, 2,000 09-10-09, 11,565 09-13-01; Satz 5: 24,670 13-47-11; Satz 6: 108,000 20-36-13). Sätze 3–6:
`box` = Detektor-Kasten aus dem Trace der Aufnahme (teils mit Pin), `partial` = der alte Kasten deckte nur „170“
(12-59-23), „00“ (13-05-53) bzw. „.110“ (13-46-50) ab, `box` von Hand, `detBox` aus dem Trace. Daraus und aus den Bändern oben lernt das Skript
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
- `17200-faded1top-sx50.png` (Kasten [45,15,42,18]): Satz-4-Ausschnitt 13-05-11 (17,200), obere Hälfte der führenden
  1 auf Plattenfarbe, 0,5 px waagrecht verschoben (Angriff "verblasste 1", `retrain6/attacks/fade1.mjs` im Messstand). Beide Leser
  sehen 7200; der Lage-Entscheid (`RATIO_TIE`) darf dort nicht 7200 gegen 21200 wählen.
- `42000-bar-left.png` (Kasten [45,15,42,18]): Satz-4-Ausschnitt 13-04-16 (42,000) mit einem weißen Strich, 3 px breit,
  in Ziffernhöhe, 1 px vor der 4 (Nachprüfung 2026-11-29, `adv-r6/tiescan.mjs` "barL" im Messstand). Die Erkennung liest "142,000",
  unsicher gegen 42000; die Schild-Schrift sieht 142000 und 92000. Der frühere Lage-Entscheid wählte 142000, und die
  Rettung "nur eine 1 knapp" bestätigte es ab dem zweiten Bild. Muss ungelesen bleiben.
- `2000-bar-left-grey.png` (Kasten [45,15,30,11]): Flug-2-Ausschnitt 09-10-05 (2,000) mit einem Strich 2 px breit,
  2 px vor der 2, Deckung 0,6 (grau). Früher 12000 (`tag`), muss ungelesen bleiben.
- `mining-distance-320m.webp` (160x70, Kasten der Zahl [80,32,32,15]): Entfernung zum Stein beim Minen
  (Nachprüfung 2026-11-30). Grund ist `prospector-helix1-20pct.webp` (Band, "5.7m" entfernt), darauf "320m" aus Ziffern
  der markierten Schilder (`tags/`, Maßstab 0,75) und links davon ein echter Pin aus `tags/`. Die Erkennung liest "320",
  das Lexikon passt 3,200 locker; früher zeigte das Overlay daraus einen unsicheren Kontakt. Ohne Tausender-Trenner und
  ohne Schild-Zeile der Schild-Schrift kein Kandidat (`tagShaped`). Erzeugt mit `minecheck/gen.py` (Satz `pin`, Folge
  p0036, Bild 3) im Messstand, verlustfrei als WebP.
