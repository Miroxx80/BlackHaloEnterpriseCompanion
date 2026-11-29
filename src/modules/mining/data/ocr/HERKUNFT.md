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

## BlackHaloOCR (`blackhalo/`)

Eigenes Zeilen-OCR von Miroxx80 (Black Halo Enterprises), Version 1 vom 2026-11-29, selbst gelernt auf eigenen
Screenshots der Star-Citizen-HUD-Schrift (Mining-HUD und Radar-Signaturen; 1920x1080, Prospector, FOV 86 und 100).
Kein PaddleOCR und keine fremden Gewichte. Wählbar im Menü Dev ("Texterkennung: BlackHaloOCR"); Standard bleibt
PaddleOCR; Text-Detektion und Panel-Beschriftungen bleiben PaddleOCR, das auch jede 0/6/8/9 gegenliest.

| Datei | Inhalt |
|---|---|
| `blackhalo-ocr-v1.onnx` | Modell (im Paket `sc_ocr.onnx`), Eingabe `image` [1,3,32,B] RGB, Ausgabe `logits` [1,B/4,46] |
| `charset.txt` | 45 Zeichen in einer Zeile (mit Leerzeichen, ohne Zeilenumbruch) |
| `sc_ocr.json` | dieselben Angaben maschinenlesbar |
| `ores.txt` | Erznamen, wie sie im HUD stehen |
| `LICENSE.txt` | **Rechte beim Urheber, keine kommerzielle Nutzung, Nutzung nur mit diesem Tool** |

Lizenz: Alle Rechte liegen bei Miroxx80; das Modell darf nicht kommerziell genutzt werden. Volltext in
`blackhalo/LICENSE.txt`. Die Apache-2.0-Lizenz in diesem Ordner gilt nur für die PaddleOCR-Dateien.
