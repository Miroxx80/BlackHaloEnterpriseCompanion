# Texterkennungs-Modell (PaddleOCR)

| Datei | Herkunft | SHA-256 |
|---|---|---|
| `ppocr-v4-rec.onnx` | npm `paddle-ocr-onnx-models@0.2.0`, Datei `models/ch_PP-OCRv4_rec_infer.onnx` (ONNX-Umwandlung des PaddleOCR-Modells PP-OCRv4 rec, Apache-2.0) | `48fc40f24f6d2a207a2b1091d3437eb3cc3eb6b676dc3ef9c37384005483683b` |
| `ppocr-v4-det.onnx` | npm `paddle-ocr-onnx-models@0.2.0`, Datei `models/ch_PP-OCRv4_det_infer.onnx` (ONNX-Umwandlung des PaddleOCR-Modells PP-OCRv4 det, Apache-2.0; Weiterverteilung von huggingface.co/SWHL/RapidOCR) | `d2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9` |
| `ppocr_keys_v1.txt` | PaddleOCR, Zweig `release/2.7`, `ppocr/utils/ppocr_keys_v1.txt` (Apache-2.0) | `28b2362ad4ab2dc38769aa72feb535e3a9ddb3fd2a7585a05920e6393b1dc7f7` |
| `LICENSE-Apache-2.0.txt` | Lizenztext aus dem npm-Paket | |

Zwei Modelle: Die Detektion findet Textzeilen im Suchbereich (damit das Scan-Panel auch gefunden wird, wenn es
verschoben ist; im PC-Test vom 2026-11-26 bis ~100 px), die Zeilenerkennung liest sie. Auswahl und Messung:
Spike vom 2026-11-26 (86 % auf verlustbehafteten Screenshots, Erznamen 10/10).

`glyphs.json`: eigene Ziffernerkennung (kein PaddleOCR), selbst gelernt aus bestätigten Scans der Org-Leitung
(FOV 86, 1920x1080) mit `scripts/ocr-train-glyphs.mjs`. Bestätigt nur zweifelhafte Ziffern, siehe `ocr/glyphs.ts`.

`tagfont.json`: Schrift der Radar-Schilder (Pin + Zahl, kein PaddleOCR), selbst gelernt mit
`scripts/ocr-train-tagfont.mjs` aus den markierten Schildern in `test/fixtures/hud/signature/tags` (zwei Flüge des
Besitzers im Aaron Halo, 2026-11-28, 1920x1080, orange HUD: 31 + 54 Ausschnitte) und den 3 Testbändern; benutzt
werden 78 der 88 Beispiele (Zeile mit Pin gefunden; nicht z. B. rotes HUD, grünes Testband). Zweite Meinung beim
Live-Lesen der Signaturen (ein Wert gilt nur, wenn Lexikon-Lesung und Schild-Schrift ihn beide lesen; liest nie
allein), siehe `ocr/tagfont.ts`. Seit 2026-11-28 abends liegen auch die Sätze 3 bis 6 in `labels.json` (Weltraum,
Planet Nacht- und Tagseite; 115 Ausschnitte, `session` set3–set6). Ein daraus gelerntes Modell (alle sechs Sitzungen)
ist gemessen, aber nicht ausgeliefert: Es las im Angriff "verblasster Strich" eine Summe mit beschädigter 9 zusammen
mit der Erkennung als bekannten Wert. Das Skript lernt deshalb standardmäßig nur aus `flight1,flight2` (`--sessions`)
und ergibt so genau dieses Modell (geprüft: Vorlagen und Pin gleich). Siehe docs/research/mining-companion.md,
"Nachlernen mit sechs Sitzungen".

## BlackHaloOCR (eigenes Modell, Ordner `blackhalo/`)

Eigenes Zeilen-OCR für die Star-Citizen-HUD-Schrift, kein PaddleOCR und kein fremdes Modell. Gelernt von Miroxx80
(Black Halo Enterprises): Version 1 am 2026-11-29 (Paket `sc-ocr-v1`), am 2026-11-30 Version 2 (Paket `sc-ocr-v2`,
mit 56 weiteren Mining-Screenshots nachgelernt, 123), am 2026-12-01 Version 3: 167 Mining-Screenshots (44 neue aus dem
Aaron Halo) und beim Lernen erschwerte Bilder (echte Asteroidentrümmer aufgelegt, Farbton bis Violett gedreht, HUD
verkleinert wie bei FOV 100 oder 2K, JPEG). Gleicher Vertrag und Zeichensatz. Gemessen in der Kreuzvalidierung
(Bilder, die das jeweilige Modell nicht kennt): Aaron Halo 700 von 704 Feldern (ohne Erschwerung 694), ältere Scans
1961 von 1976 (1964), Signaturen 135 von 160 (142; dort schlechter, weil die kleinen Ziffern unter der Erschwerung
leiden). Seit 2026-12-01 Version 4 (in der App ab 0.3.3): 225 Mining-Screenshots (58 neue: FOV 100 vor hellem Grund, Aaron Halo, Planet) und
222 Radar-Schilder (62 neue). Erschwerung milder (HUD nur noch auf 70 bis 95 % verkleinert), Radar-Schilder ohne
Trümmer, Verkleinern und JPEG, 6000 statt 4000 Lernschritte. Kreuzvalidierung: Signaturen 211 von 222 (95,0 %),
Aaron Halo 700 von 704, ältere Scans 1963 von 1976, FOV 100 291 von 297, Planet 227 von 229.

**Lizenz: Alle Rechte am Modell liegen bei Miroxx80 (Black Halo Enterprises). Keine kommerzielle Nutzung; Nutzung nur
als Teil dieses Tools.** Volltext in `blackhalo/LICENSE.txt`. Die Apache-2.0-Lizenz in diesem Ordner gilt nur für die
PaddleOCR-Dateien, nicht für `blackhalo/`.

In der App seit 0.3.2 die Standard-Texterkennung ("BlackHaloOCR (Standard)"); PaddleOCR ist wählbar und liest,
wenn das Modell fehlt oder nicht lädt. Code:
`ocr/blackhalo.ts`.

| Datei | Inhalt | SHA-256 |
|---|---|---|
| `blackhalo/blackhalo-ocr-v4.onnx` | Modell Version 4 (6,3 MB), aus dem Training `sc_ocr.onnx` (Version 1: `fea53395…`, Version 2: `f3e3413e…`, Version 3: `21e530c6…`, in der Git-Geschichte) | `1ece01b5bb070e0811b5891cae785c5194d88fcc1a229d158dcd337995198bde` |
| `blackhalo/charset.txt` | 45 Zeichen in einer Zeile, ohne Zeilenumbruch, enthält ein Leerzeichen: `0123456789.%() ABCDEFGHIJKLMNOPQRSTUVWXYZ:-/,` | `a99c4ace40a61c3fbe33819a226cd4d80f1e39352f7a9ceb8cdc1b0c91653874` |
| `blackhalo/sc_ocr.json` | dieselben Angaben maschinenlesbar (Material aus dem Paket; die App liest es nicht, nur der Test) | `b4c5d4c5681b12c38516b35bf99a6feaccc947e1d7e253308753654edc9732b4` |
| `blackhalo/ores.txt` | Erznamen, wie sie im HUD stehen (z. B. `HEPH (RAW)`, `INERT MATERIALS`); Material aus dem Paket, die App liest es nicht (Erznamen kommen aus `dataset.json`) | `53fd86d1f9f76eb8be1b345525c81db375d0e093c1c8f636a67c070df4bbb1cf` |
| `blackhalo/LICENSE.txt` | Lizenz des Modells: Rechte bei Miroxx80, nicht kommerziell, nur mit diesem Tool | – |

Vertrag:
- Eingabe `image`, `[1, 3, 32, B]`, float32, **RGB**, Wert / 127,5 - 1. Eine Textzeile mit etwa 2 px Rand, auf Höhe 32
  skaliert (Seitenverhältnis bleibt, Breite `round(w * 32 / h)` begrenzt auf 8..512), bikubisch wie OpenCV
  `INTER_CUBIC`, Breite mit der letzten Spalte auf ein Vielfaches von 4 aufgefüllt.
- Ausgabe `logits`, `[1, B/4, 46]`, schon Log-Wahrscheinlichkeiten. Spalte 0 = CTC-Leerzeichen, Spalte i = Zeichen
  i-1 aus `charset.txt`. Nur die ersten `floor(Breite / 4)` Zeitschritte (mindestens 1) auswerten.
- Signaturen: nur die Zahl, der Ausschnitt beginnt rechts vom Pin (mit Pin wurde nie gelernt); bekannte Werte mit
  Komma bewerten (`17,080`).
- Gelernt hat es Werte, Erznamen, ganze Zeilen der Zusammensetzung und Signaturen, **keine Beschriftungen** ("MASS:");
  die liest in der App weiter PaddleOCR.

Bekannte Schwächen (laut Paket und eigener Messung, docs/research/mining-companion.md "BlackHaloOCR"):
- 0, 6, 8 und 9 werden verwechselt, oft mit 100 % Sicherheit. Deshalb gilt in der App jede gelesene 0/6/8/9 (dazu 3
  und 5, nach einer still falsch gelesenen Qualität 652 -> 552 im Angriff "kleiner und stärker komprimiert") als
  zweifelhaft, bis PaddleOCR im selben Feld genau denselben Text ohne eigenen Zweifel liest oder die eigene
  Ziffernerkennung (nur 0/6/8/9) und die übrigen Prüfungen sie bestätigen. Bei Radar-Signaturen gelten alle
  Strichpaare (auch 6/9, auch zwischen zwei Werten auf ,000) als Zwillinge, die nie allein bestätigt werden.
- Vor hellem Hintergrund (Planetendunst) unsicherer; 8 der 27 Erznamen (Laranite, Lindinium, Ouratite, Riccite,
  Savrilium, Stileron, Torite, Tungsten) kamen im Lernen nie vor.
- Nur mit 1920x1080, Prospector, FOV 86 und 100 gelernt und geprüft.
- Milli-SCU ("892.99m SCU"): Das kleine m ist nicht im Zeichensatz, gelesen wird eine falsche Zahl ohne m (Paket).
- Buchstaben außerhalb des Zeichensatzes werden oft zu Ziffern: Version 2 liest die Entfernung "7.1m" als "7.110"
  oder "1.2km" als "2.710" (öfter als Version 1). Radar-Signaturen fangen das ab (`tagShaped` mit
  `CharLogProbs.foreign`, docs/research/mining-companion.md "Entfernung zum Stein").
- Die Lernbilder stammen sehr wahrscheinlich zum Teil aus denselben Aufnahmen, an denen die App gemessen wird (z. B. die
  Signaturen 25,980 und 24,670): Messungen daran sind für dieses Modell geschönt. Dazu sind die Regeln, die an den
  HUD-Scans zu 0 still falschen Feldern führen (Zuschnitt, `AT_SHIFT`, zweifelhafte Ziffern, Zweitmeinung PaddleOCR),
  an genau diesen Scans gewählt: Die 0 ist angepasst, nicht unabhängig gemessen.
- Lässt sich das Modell nicht laden (Datei fehlt, beschädigt, `charset.txt` fehlt oder passt nicht zur Ausgabe), liest
  die App mit PaddleOCR und zeigt den Grund bei "Texterkennung".

Neue Version: Dateien im Ordner ersetzen (Modellname `blackhalo-ocr-v4.onnx` steht in `ocr/blackhalo.ts`,
`BLACKHALO_MODEL`; zum Ausprobieren ohne Ersetzen `modules.mining.blackHaloDir` auf einen anderen Ordner setzen), Referenzbilder in `test/fixtures/blackhalo-ocr/` mit dem neuen Paket tauschen, `npm test` und die
Messungen wiederholen (docs/ENTWICKLUNG.md).
