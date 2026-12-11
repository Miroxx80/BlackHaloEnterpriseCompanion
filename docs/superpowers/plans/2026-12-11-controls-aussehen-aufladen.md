# Controls: Aussehen und Aufladen – Umsetzungsplan

**Goal:** Knöpfe und Ordner bekommen ein eigenes Aussehen (Rand, Stärke, Randfarbe, Leuchten, Hintergrund). Knöpfe mit Haltezeit füllen sich, solange die Taste gehalten wird.

**Spec:** `docs/superpowers/specs/2026-12-11-controls-aussehen-aufladen-design.md`

**Tech Stack:** TypeScript (Server), JavaScript-Module ohne Build (UI), CSS in `web/shell.css`, `node --test`.

## Global Constraints

- Ohne `style` sieht jedes Element genau aus wie vorher. An Haltezeiten, Warteschlange, Sperren, Treibern und Tastenausgabe ändert sich nichts.
- Erlaubt sind nur `src/modules/controls/**`, Controls-Tests (dazu `test/input.test.mjs` und `test/game-action.test.mjs`), Controls-Regeln in `web/shell.css`, das `test`-Skript in `package.json` und Doku. Keine neuen Abhängigkeiten, keine Änderung an `web/shell.js` und `web/ui.js`.
- Oberflächentexte sagen „Knopf“ und „Ordner“, nie „Button“ oder „Gruppe“.
- **PRÜFBEFEHL** nach jeder Aufgabe (Bash, im Repo). Erwartet: `fail 0`, 1 übersprungen.
  ```
  npm run build && node --test --test-timeout=60000 test/controls-*.test.mjs test/smoke.test.mjs test/input.test.mjs test/settings.test.mjs test/game-action.test.mjs test/ships.test.mjs
  ```
- Commits macht der Projektleiter nach Test und Review, nur mit den Dateien der Aufgabe. Letzte Zeile: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Nacheinander arbeiten:** `npm run build` leert `dist`, parallele Läufe im selben Ordner stören sich. 1 und 2 gehen nur in getrennten Arbeitskopien parallel. Dann trägt Aufgabe 1 beide neuen Testdateien in `package.json` ein, Aufgabe 2 lässt die Datei in Ruhe.

## Review Focus

| Fehlerfall | Geprüft in |
|---|---|
| 1. Die Anzeige ändert Dauer oder Reihenfolge der Tasten | 2 |
| 2. `style` geht beim Ändern, Verschieben, Auflösen oder Speichern verloren | 1, 5 |
| 3. Farben eines Ordners vererben sich per CSS-Variable auf seine Knöpfe | 3, 5 |
| 4. Eine Füllung bleibt stehen (Fehler, Verbindung weg, Neuzeichnen) | 2, 5 |
| 5. Ein Zustand ist auf eigener Farbe nicht zu erkennen oder der Text nicht lesbar | 3, 5 |
| 6. Knöpfe ohne `style` sehen anders aus als vorher | 5 (Pixelvergleich) |

## Datentypen

```
Style = {                          // alle Felder optional, Standardwerte fehlen
  border?: 'dashed' | 'striped'    // fehlt: solid (durchgezogen)
  width?:  'medium' | 'thick'      // fehlt: thin (dünn)
  edge?:   '#rrggbb'               // Randfarbe, klein geschrieben; fehlt: Standard
  glow?:   true                    // fehlt: aus
  face?:   '#rrggbb'               // Hintergrund; fehlt: Standard
}
Button, FolderItem: zusätzlich style?: Style
WS an alle: controls:charge { id, ms }   // ms > 0: Taste ist jetzt unten, Haltezeit ms; ms 0: abgebrochen
```

**Normalform:** Feldreihenfolge `border, width, edge, glow, face`. Standardwerte fallen weg, Farben sind klein geschrieben. Ist nichts übrig, fehlt `style` ganz. `sameLayout` (über `JSON.stringify`) und der Vergleich in `onRemoteLayout` funktionieren nur deshalb ohne Änderung: Server und Dialog erzeugen beide die Normalform mit derselben Funktion.

## Entscheidungen mit Begründung

- **Eine Quelle statt Gleichheitstest:** `layout.ts` importiert `./ui/style.js`, Typen aus `ui/style.d.ts`. `copy-assets.mjs` kopiert `ui/` nach `dist`, der Weg lief in 0.3.10 so. Bei `LIMITS` genügt ein Vergleichstest für Zahlen, hier müsste er eine ganze Prüffunktion vergleichen. `ui/style.js` darf deshalb nichts importieren, auch nicht `/ui.js`.
- **CSS statt SVG:** Ein SVG-Rand braucht die Pixelgröße jedes Knopfs. Untereinander (Handy) kennt die nur das CSS, es käme ein `ResizeObserver` je Knopf dazu.
- **Stärke je Randart**, weil Streifen bei 1 px nicht zu erkennen sind. „Durchgezogen, dünn“ ist genau der heutige Rand:

  | px nach innen | dünn | mittel | dick |
  |---|---|---|---|
  | durchgezogen | 1 | 3 | 6 |
  | gestrichelt | 2 | 4 | 6 |
  | gestreift | 4 | 6 | 8 |

  In kleinen Kacheln höchstens 6 px (unter 110 px Höhe oder 120 px Breite) bzw. 4 px (unter 90 px Höhe), sonst berührt der Rand den Text.
- **Schrift auf eigenem Hintergrund:** reines Weiß oder Schwarz, je nachdem, was mehr Kontrast hat. Damit sind immer mindestens 4,5:1 sicher. Mit den Farben aus 0.3.10 (`#ece9e2`/`#0e1012`) wären es auf mittleren Tönen nur knapp 4:1. Auch Symbol, Taste, Hinweis und Telemetrie-Zustand nehmen diese Farbe.
- **Abbruch über `charge` mit `ms: 0`, nicht über `error`:** `error` geht nur an das auslösende Gerät, die anderen füllten weiter. Außerdem kann `error` zu einem späteren Tipp gehören („Zu viele Eingaben auf einmal“), während der erste Druck noch läuft.
- **Kein Merken laufender Füllungen auf dem Server:** Ein später verbundenes Gerät sieht nur das Ende.

## Wann der Druck beginnt

Tipp → Warteschlange (`enqueue`, nacheinander) → Treiber:

| Treiber | Ablauf | Meldung „begonnen“ |
|---|---|---|
| `windows` | Spiel nach vorn holen, `focusSettleMs` warten, Modifier drücken (je `comboGapMs`), letzte Taste drücken, Haltezeit, loslassen | nach dem Drücken der letzten Taste, direkt vor der Haltezeit |
| `mock` | gleicher `runCombo` ohne Wirkung | ebenso |
| `game-action` | Befehl mit `hold_ms` an das Spiel, Antwort abwarten | direkt vor dem Absenden. Genauer geht es nicht, das Spiel meldet den Beginn nicht |

**Heute beim zweiten Tipp während des Haltens** (bleibt so): Jeder Tipp ist ein eigener Auftrag. Er wartet, bis der laufende fertig ist, dann hält das Tool die Taste noch einmal. Höchstens 5 Aufträge gleichzeitig, der sechste wird mit „Zu viele Eingaben auf einmal“ abgelehnt. Sichtbar ist das künftig daran, dass sich der Knopf nacheinander noch einmal füllt.

## Dateiübersicht

Pfade unter `src/modules/controls/`, sofern nicht anders angegeben.

| Datei | Zustand | Aufgabe |
|---|---|---|
| `ui/style.js`, `ui/style.d.ts` | neu | 1: Prüfung, Palette, Schriftfarbe, Klassen und Variablen |
| `layout.ts` | ändern | 1 |
| `ui/items.js` | ändern | 1 |
| `test/controls-style.test.mjs` | neu | 1 |
| `input/driver.ts`, `sequence.ts`, `windowsDriver.ts`, `mockDriver.ts`, `gameActionDriver.ts`, `index.ts` | ändern | 2 |
| `ui/charge.js`, `test/controls-charge.test.mjs` | neu | 2 |
| `ui/tiles.js`, `ui/index.js`, `web/shell.css` | ändern | 3 |
| `ui/formParts.js`, `ui/styleForm.js` | neu | 4 |
| `ui/dialogs.js`, `ui/editor.js`, `web/shell.css` | ändern | 4 |
| Doku | ändern | 5 |

---

## Aufgabe 1: Aussehen im Modell

**Dateien:** neu `ui/style.js`, `ui/style.d.ts`, `test/controls-style.test.mjs`; ändern `layout.ts`, `ui/items.js`, `test/controls-layout.test.mjs`, `test/controls-items.test.mjs`, `test/controls-unsaved.test.mjs`, `package.json` (`test`-Skript)

**Produces** (`ui/style.js`, ohne DOM und ohne Importe):
```
BORDERS = ['solid', 'dashed', 'striped']; WIDTHS = ['thin', 'medium', 'thick']
THICKNESS = { solid: {thin:1,medium:3,thick:6}, dashed: {thin:2,medium:4,thick:6}, striped: {thin:4,medium:6,thick:8} }
PALETTE: { name, hex }[]                     // 12 Farben aus 0.3.10, ohne das Feld use
parseStyle(raw): Style | undefined           // Normalform; undefined, wenn alles Standard ist; wirft Error
inkOn(hex): '#ffffff' | '#000000'            // höherer WCAG-Kontrast
lookOf(style?): { classes: string[], vars: Record<string, string> }
```
`ui/items.js`:
```
updateFolder(layout, { id, label, code, style })      // style ersetzt, undefined entfernt
addFolder(layout, { id, label, code, style }, ctx)
styleFolderButtons(layout, folderId, style): Layout   // alle Knöpfe des Ordners; undefined entfernt; unbekannter Ordner: unverändert
```

Regeln:
- **`parseStyle`:** `undefined` ergibt `undefined`. `null`, Listen und alles andere außer Objekten sind Fehler. Standardwerte (`solid`, `thin`, `glow: false`) und Großbuchstaben in Farben sind erlaubt und werden normalisiert. Meldungen:
  - `style muss ein Objekt sein`
  - `style: unbekanntes Feld „foo“` (Name auf 16 Zeichen gekürzt)
  - `style.border muss solid, dashed oder striped sein`
  - `style.width muss thin, medium oder thick sein`
  - `style.glow muss true oder false sein`
  - `style.edge muss eine Farbe wie #4fb3ff sein` (ebenso `style.face`)
- **`lookOf`:** Ohne `style` leer. Sonst Klasse `look`, dazu `look-dashed` oder `look-striped`, `look-glow` (bei `glow`), `look-face` (bei `face`). Variablen: `--look-t` immer (z. B. `'4px'`), `--look-edge` nur bei `edge`, `--look-face` und `--look-ink` nur bei `face`.
- **`layout.ts`:** `parseButton` und `parseFolder` übernehmen `style` über `parseStyle`. Der vorhandene `entry`-Rahmen stellt die Stelle voran (`Button #1 ("x") in Ordner "g"…`). `layoutToJson` lässt ein leeres `style` auch beim Ordner weg. Panels bekommen keins, ein dort mitgeschicktes fällt wie jedes fremde Feld weg.
- **Version 1:** `withoutBox` entfernt auch `style`. Dort war das Feld bisher bedeutungslos, 0.3.10 kannte eins in anderer Form. Sonst könnte eine alte Datei oder eine `buttons`-Liste in `local.json` das Modul am Start hindern.
- `sameLayout`, `arrange.js`, `moveButton` und `dissolveFolder` brauchen keine Änderung, nur Tests.

- [ ] `test/controls-style.test.mjs` ins `test`-Skript eintragen
- [ ] Fehlschlagende Tests schreiben
  - `controls-style`:
    - `parseStyle({face:'#1B2A41',glow:true,edge:'#4FB3FF',width:'medium',border:'striped'})` ergibt als JSON `{"border":"striped","width":"medium","edge":"#4fb3ff","glow":true,"face":"#1b2a41"}`
    - `{}`, `undefined` und `{border:'solid',width:'thin',glow:false}` ergeben `undefined`
    - Abgelehnt mit passender Meldung: `null`, `[]`, `'x'`, `{foo:1}`, `{border:'dotted'}`, `{border:'constructor'}`, `{width:2}`, `{glow:'ja'}`, `{edge:'#fff'}`, `{edge:'red'}`, `{face:' #ffffff'}`, `{face:'#12345g'}`, `{face:null}`, `JSON.parse('{"__proto__":1}')`
    - `inkOn('#1b2a41')` ist weiß, `inkOn('#f5d547')` schwarz. Für alle Grautöne `#000000` bis `#ffffff` und alle Palettenfarben beträgt der Kontrast mindestens 4,5 (Kontrast im Test selbst rechnen)
    - `lookOf(undefined)` leer. `lookOf({border:'striped',width:'medium',face:'#f5d547'})` ergibt Klassen `look, look-striped, look-face` und Variablen `--look-t: 6px`, `--look-face: #f5d547`, `--look-ink: #000000`, kein `--look-edge`
    - Palette: 12 eindeutige Namen und Farben, jede übersteht `parseStyle`
  - `controls-layout`:
    - Knopf lose, Knopf im Ordner und Ordner mit `style` überstehen `layoutToJson(parseLayout(x))` unverändert
    - Ohne `style` hat kein Element der Ausgabe den Schlüssel `style`
    - `{id:'x',label:'X',style:{edge:'rot'}}` im Ordner `g` ergibt einen `LayoutError`, der Knopf `x`, Ordner `g` und `style.edge` nennt; falsches `style` am Ordner nennt den Ordner
    - Panel mit `style`: gültig, Feld fehlt in der Ausgabe
    - Version 1 mit `style: {face:'rot'}` an Gruppe und Knopf: lesbar, kein `style`
    - REST: `PUT` mit `style` ergibt 200, `GET` liefert es, nach einem Neustart auch; `PUT` mit `style: {foo: 1}` ergibt 400 und schreibt keine Datei
  - `controls-items`:
    - `style` bleibt bei `setBox`, bei `moveButton` hinein, heraus und von Ordner zu Ordner, bei `updateButton` mit Ordnerwechsel und bei `dissolveFolder` (Stil der Knöpfe)
    - `updateFolder` setzt und entfernt, `addFolder` übernimmt
    - `styleFolderButtons` ändert nur diesen Ordner, nicht den Ordner selbst, entfernt mit `undefined`, lässt die Eingabe unverändert
  - `controls-unsaved`: `style` setzen ergibt `sameLayout` false, wieder entfernen true; nur `edge` geändert ergibt false; ebenso am Ordner
- [ ] Umsetzen, PRÜFBEFEHL → grün

**Abnahme:** Kein Weg durch Server oder `items.js` verliert `style`. Vorhandene Dateien werden byteweise gleich wieder ausgegeben.
**Commit:** `Controls: Aussehen je Knopf und Ordner im Layout`

## Aufgabe 2: Beginn des Haltens melden

**Dateien:** ändern `input/driver.ts`, `input/sequence.ts`, `input/windowsDriver.ts`, `input/mockDriver.ts`, `input/gameActionDriver.ts`, `index.ts`, `test/input.test.mjs`, `test/game-action.test.mjs`, `package.json`; neu `ui/charge.js`, `test/controls-charge.test.mjs`

**Produces:**
```ts
// driver.ts
press(combo: KeyCombo, holdMs?: number, action?: string, onDown?: () => void): Promise<void>;
// sequence.ts: nach der Schleife, direkt vor io.sleep(holdMs ?? timing.tapMs)
runCombo(combo, holdMs, io, timing, onDown?: () => void): Promise<void>
```
```
// ui/charge.js, ohne DOM
createCharge({ show(id), hide(id), now = () => performance.now() }) → {
  start(id, ms)        // neu beginnen, eine laufende Füllung gleicher id und ihr wartendes finish verfallen
  finish(id, done)     // Druck ist fertig: hide und done, aber frühestens, wenn die Füllung voll ist; ohne Füllung sofort done
  stop(id)             // sofort weg, ohne done
  clear()              // alle weg
  progress(id)         // { ms, elapsed } oder null, elapsed höchstens ms
}
```

Regeln:
- **Server:** `index.ts` sendet `ctx.ws.broadcast('charge', { id, ms: button.hold })` aus `onDown`, nur bei Knöpfen mit `hold`. Scheitert der Druck danach, folgt `{ id, ms: 0 }`. Beides geschieht innerhalb der Aufgabe in `chain`, damit die Reihenfolge stimmt: Abbruch vor dem nächsten Beginn. Kam es nie zu `onDown`, wird auch kein Abbruch gesendet.
- **Sicher:** Der Rückruf läuft, während die Taste unten ist. Er fängt eigene Fehler ab und schreibt sie ins Log, sonst endete das Halten zu früh. Er wird nicht abgewartet.
- `gameActionDriver`: `onDown` nach den Prüfungen (Aktion fehlt, gesperrt), direkt vor `transport.trigger`.
- **`finish` vor dem Ende:** Antwortet das Spiel bei `game-action` sofort, läuft die Füllung trotzdem bis zum Ende, dann kommt `done`. Bei Tasten kommt `pressed` ohnehin erst nach der Haltezeit.
- **Notbremse:** Kommt 3000 ms nach dem Vollwerden nichts, verschwindet die Füllung (`OVERDUE_MS`).

- [ ] Im `test`-Skript `test/controls-charge.test.mjs` eintragen, außer Aufgabe 1 hat es schon getan
- [ ] Fehlschlagende Tests schreiben
  - `input`, Kombination `lctrl+lshift+f1`, 300 ms, Pause 10: Protokoll wie bisher, dazwischen `begonnen` genau zwischen `down f1` und `sleep 300`. Ohne `onDown` ist das Protokoll unverändert. Wirft `down` bei der zweiten Taste, kommt kein `begonnen`
  - `input`, App mit `mock`, Knopf `kurz` ohne und `lang` mit `hold: 150`, WS mitlesen:
    - `kurz` sendet kein `charge`
    - `lang` sendet `charge {id:'lang', ms:150}`, danach `pressed`, Abstand mindestens 140 ms
    - `lang` zweimal gleichzeitig ergibt `charge, pressed, charge, pressed`
    - 8 gleichzeitig: 5-mal `charge` mit `ms: 150`, keins mit `ms: 0`, 3-mal Status 429 wie bisher
  - `game-action`:
    - `ping` mit `hold: 500` und Antwort OK: `charge {ms:500}`, dann `pressed`
    - Antwort `FAILED`: `charge {ms:500}`, dann `charge {ms:0}`, kein `pressed`, Status 409
    - Knopf ohne Aktion: kein `charge`
  - `controls-charge` (eigene Uhr für `now`, `t.mock.timers` für `setTimeout`):
    - Start 500: `show` einmal, `progress` nach 200 ms `{ms:500, elapsed:200}`
    - `finish` nach 520 ms: sofort `hide`, dann `done`
    - `finish` nach 10 ms: `done` nicht vor 500 ms, dann genau einmal
    - `finish` ohne Füllung: sofort `done`, kein `hide`
    - `stop` nach 200 ms: `hide`, `progress` null, ein wartendes `done` kommt nie
    - Zweites `start` während eines wartenden `finish`: altes `done` verfällt, `elapsed` beginnt bei 0
    - Nie ein `finish`: nach 3500 ms `hide`, kein `done`
    - `clear` mit zwei Füllungen: beide weg, danach läuft kein Timer mehr
- [ ] Umsetzen, PRÜFBEFEHL → grün

**Abnahme:** Reihenfolge und Dauer der Tasten sind laut Test unverändert.
**Commit:** `Controls: Beginn einer gehaltenen Taste an alle Geräte melden`

## Aufgabe 3: Aussehen und Aufladen zeichnen

**Dateien:** ändern `ui/tiles.js`, `ui/index.js`, `web/shell.css` (nur Controls-Abschnitte)
**Consumes:** `lookOf` (1), `createCharge`, WS `charge` (2)
**Produces** (`ui/tiles.js`):
```
applyLook(node, style): node     // Klassen und Variablen aus lookOf
withGuard(b, node): node         // bisher in keyEl (index.js): .key-guard nur bei guarded, dazu Klasse look bei b.style
```
`keyButton` ruft `applyLook` am `.key` auf, `folderNode` am `section.folder`. **Achtung:** `el()` setzt Variablen nicht (`Object.assign(e.style)` übergeht `--…`), deshalb `style.setProperty`.

### Aussehen (CSS)

- **Grundregel am Knopf:** `.key` liest die Variablen mit dem heutigen Wert als Ersatz:
  ```css
  --edge: var(--look-edge, var(--line-strong)); --face: var(--look-face, var(--s1));
  --fg: var(--look-ink, var(--text)); --cap: var(--look-ink, var(--text-dim));
  --t: min(var(--look-t, 1px), var(--t-max, 8px));
  ```
  `.key::before` nimmt `inset: var(--t)` und in der Schräge `calc(100% - 18px + .4 * var(--t))`. Das ergibt bei 1 px die heutigen 17,6 px und beim Fokus (3 px) die heutigen 16,8 px. `--t-max` setzen die Container-Abfragen für kleine Kacheln (6 px, 4 px).
- **Vererbung stoppen:** Variablen am Ordner gelten sonst auch für seine Knöpfe. Deshalb `.folder-body { --look-edge: initial; --look-face: initial; --look-ink: initial; --look-t: initial; }`.
- **Gestreift:** Hintergrund von `.key` ist `repeating-linear-gradient(-45deg, var(--edge) 0 6px, var(--bg) 6px 12px)`.
- **Gestrichelt:** fünf Verläufe über `var(--face)`, je Seite einer und einer an der Schräge:
  ```css
  --d: calc(4px + 2 * var(--t)); --p: calc(6px + 4 * var(--t));
  background:
    repeating-linear-gradient(90deg, var(--edge) 0 var(--d), transparent 0 var(--p)) 0 0 / 100% var(--t) no-repeat,
    /* unten: 0 100% / calc(100% - 18px) var(--t) */
    /* links, rechts: 180deg, var(--t) breit, rechts nur bis calc(100% - 18px) */
    /* Schräge: 45deg, 100% 100% / calc(18px + var(--t)) im Quadrat */
    var(--face);
  ```
- **Leuchten:** an `.key::before` `box-shadow: inset 0 0 16px color-mix(in srgb, var(--edge) 45%, transparent)`. Der Schatten kennt die Schräge nicht, dort kommt ein Verlauf `linear-gradient(315deg, …)` in der Ecke dazu. Beides liegt innerhalb des `clip-path`.
- **Text auf eigenem Hintergrund** (`.key.look-face`): `.ic-l`, `.keycap`, `.key-meta`, `.key-state` in `var(--fg)`, auch mit `hold`, `missing`, `na` und `tone-*`.
- **Hervorgehoben:** Hat der Knopf ein eigenes Aussehen, verliert `.key-guard` Streifen, Innenabstand und Zuschnitt, der Knopf füllt den ganzen Platz. Schriftgröße bleibt. Die Farbregel für `.key-guard .key` gilt nur noch ohne eigenes Aussehen. Dafür `:where(:not(.look))` verwenden: Ein normales `:not(.look)` erhöht die Spezifität und würde Hover und „gedrückt“ überstimmen.
- **Ordner:** `.folder.look` nimmt den Hintergrund. Den Rand zeichnet `::after` über die ganze Fläche (`pointer-events: none`), auf einen Ring zugeschnitten: `padding: var(--look-t)`, `mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)`. Muster wie am Knopf, ohne Schräge; Randfarbe ohne Angabe `var(--line)`. Leuchten als innerer `box-shadow` am Ordner selbst, also unter den Knöpfen. Der orange Eckwinkel (`::before`) entfällt bei eigenem Aussehen. Innen sind 15 px Platz (Handy 12 px), der dickste Rand hat 8 px.
- **Ordnerkopf auf eigenem Hintergrund:** Titel, Kürzel, Anzahl und Pfeil in `var(--look-ink)`, Trennlinie 30 % davon, Hover 8 % davon, Fokusumriss des Titels ebenfalls in dieser Farbe. Die Werkzeuge haben einen eigenen dunklen Grund und bleiben. Der Größengriff auf dem Ordner nimmt die Schriftfarbe.

### Zustände

Reihenfolge der Regeln wie in der Tabelle, unten gewinnt. Spezifität jeweils wie `.key.x`, Bedingungen von außen über `:where(…)`.

| Zustand | Verhalten bei eigenem Aussehen | Ohne eigenes Aussehen |
|---|---|---|
| Hover | eigene Farben bleiben | wie bisher |
| nicht verfügbar, keine Verbindung (nur außerhalb Bearbeiten) | Standardfarben, dazu die heutige Transparenz | wie bisher |
| Tastaturfokus (außerhalb Bearbeiten) | durchgezogener Ring 3 px in `--focus`, bei eigenem Hintergrund innen 2 px dunkler Ring | wie bisher |
| gedrückt (`:active`, `.flash`) | Fläche orange, Rand durchgezogen 3 px hell. So ist der Druck auch auf orangem Hintergrund zu sehen | wie bisher |
| Aufladen (`.charging`) | Fläche `--s1`, Schrift `--text`, darüber die Füllung | Füllung |
| Fehler (`.failed`) | wie heute, Schrift `--text`, Taste `--text-dim` | wie bisher |
| Bearbeiten | eigenes Aussehen bleibt ganz sichtbar. Die orangen Streifen bekommen nur Knöpfe ohne eigenes Aussehen (`.editing .key:where(:not(.look))`). Den Fokus zeigt der vorhandene Umriss der Kachel | wie bisher |
| Ablageziel (`.is-target`) | orange Umrandung, `::after` des Ordners ausgeblendet | wie bisher |

### Aufladen

- `.key.charging::after` liegt zwischen Fläche und Text (`z-index: -1`, gleicher Platz und Zuschnitt wie `::before`). Füllung `color-mix(in srgb, var(--amber) 40%, var(--bg-deep))` mit 3 px oranger Oberkante. Heller Text hat darauf etwa 7:1, das orange Symbol 3,9:1. Taste und Zustand während des Füllens in `--text`.
- Animation über `background-size` von `100% 0%` auf `100% 100%`, `linear`, Dauer `var(--charge-ms)`, Verzögerung `var(--charge-at)` (negativ: schon vergangene Zeit). Nicht über `transform`, das verzerrte die Schräge.
- `prefers-reduced-motion`: Die vorhandene Regel schaltet Animationen ab. Dann steht während des Haltens eine gleichmäßig schwache Tönung (Füllung mit halber Deckkraft), nie eine halbe Füllung.
- Regeln nur bei `body:not(.offline)`: Bricht die Verbindung ab, ist die Füllung sofort weg, ohne Änderung an `web/shell.js`.
- `ui/index.js`:
  - `charge` mit `ms > 0`: `start`, außer beim Bearbeiten; `ms: 0` oder fehlend: `stop`
  - `pressed`: Log sofort wie bisher, `finish(id, () => blink(id, 'flash', FLASH_MS))`
  - `error`: unverändert, beendet keine Füllung
  - `keyEl`: außerhalb Bearbeiten `progress(id)` anwenden. So läuft die Füllung nach einem Neuzeichnen (Layoutwechsel, Ordner aufklappen) an der richtigen Stelle weiter
  - `startEdit`, `api.onConnect` und Verlassen der Seite: `clear()`. Nach dem Bearbeiten wird eine alte Füllung nicht fortgesetzt

- [ ] Umsetzen, PRÜFBEFEHL → grün
- [ ] Im Browser mit einem per API gespeicherten Layout ansehen: 3 Randarten × 3 Stärken, mit und ohne Leuchten, heller und dunkler Hintergrund, hervorgehobener Knopf, Standardknopf in farbigem Ordner, Knopf mit 2 s Haltezeit

**Abnahme:** Elemente ohne `style` unverändert. Ein Standardknopf in einem farbigen Ordner hat Standardfarben. Nichts ragt über die Kachel.
**Commit:** `Controls: Aussehen und Aufladen auf der Seite`

## Aufgabe 3b: Farbe beim Aufladen (Nachtrag, Wunsch des Besitzers)

**Dateien:** `ui/style.js`, `ui/style.d.ts`, `layout.ts`, `ui/tiles.js`, `web/shell.css`, `test/controls-style.test.mjs`, `test/controls-layout.test.mjs`

- Neues Feld `charge?: '#rrggbb'` in `Style`, letztes Feld der Normalform (`border, width, edge, glow, face, charge`). Geprüft wie `edge` und `face`.
- Nur am Knopf erlaubt. Am Ordner ist es ein unbekanntes Feld. Es darf auch ohne Haltezeit gesetzt sein und bleibt dann ohne Wirkung, damit es beim Ändern der Haltezeit nicht verloren geht.
- `lookOf`: setzt `--look-charge`. Ist nur `charge` gesetzt, gibt es keine Klasse `look`: Rand, Fläche und Warnstreifen bleiben wie ohne Aussehen.
- Füllung und Oberkante nehmen die Farbe, ohne Angabe Orange wie freigegeben. Text und Symbol behalten mit jeder Farbe mindestens 4,5:1 bzw. 3:1.
- Die Rückmeldung danach („gedrückt“) bleibt orange.
- Dialog (Aufgabe 4): Farbzeile „Farbe beim Aufladen“, nur sichtbar, wenn eine Haltezeit eingetragen ist. Die Vorschau zeigt die Füllung etwa halb voll.

**Commit:** `Controls: Farbe beim Aufladen je Knopf`

## Aufgabe 4: Abschnitt „Aussehen“ in den Dialogen

**Dateien:** neu `ui/formParts.js` (`field`, `check`, `pressGroup` unverändert aus `dialogs.js`, sonst importierten sich die Dateien im Kreis), `ui/styleForm.js`; ändern `ui/dialogs.js`, `ui/editor.js`, `web/shell.css` (Dialogregeln)
**Consumes:** 1, 3
**Produces:**
```
styleForm({ style, preview(style) → Node }) → { el, value(): Style | undefined, refresh() }
buttonDialog → { button: { …, style }, folderId, size, styleAll: boolean }
folderDialog → { label, code, style }
```

- **Aufklappbar:** `<details>` mit `<summary>` „Aussehen“, daneben „Standard“ oder „angepasst“. Offen, wenn schon ein Aussehen gesetzt ist. Letzter Abschnitt im Dialog, vor der Fehlermeldung. So bleibt der Dialog kurz und die 26 Farbfelder stehen nicht im Weg der Tab-Taste.
- **Reihenfolge innen:**
  1. Vorschau
  2. Rand (Durchgezogen, Gestrichelt, Gestreift)
  3. Stärke (Dünn, Mittel, Dick)
  4. Randfarbe
  5. Leuchten (Aus, An)
  6. Hintergrund
  7. „Für alle Knöpfe im Ordner übernehmen“ (nur Knopf-Dialog)
  8. „Aussehen zurücksetzen“
- **Auswahl:** `pressGroup` mit `.seg` (dreispaltig) und `.icon-pick` wie beim Symbol. Farbzeile: „Standard“, 12 Palettenfarben (40 × 40 px, Name als `aria-label` und `title`), „Eigene Farbe“ als `<input type="color">`. Das liefert immer `#rrggbb`, ein Textfeld mit eigener Fehlermeldung entfällt. Gewählt ist es ab dem ersten `input` oder `change`. Gruppen heißen für Vorleser „Randfarbe“ und „Hintergrund“.
- **Vorschau:** echte Bausteine aus `tiles.js` in fester Größe, Knopf 160 × 130 (`withGuard`, `keyButton`), Ordner 240 × 90 (`folderNode` ohne Knöpfe, `--folder-head: 50px` selbst setzen). Der Rahmen ist `inert` und `aria-hidden`. Kein `onclick`, nichts davon kommt in `els`. Name, Taste, Haltezeit und Symbol folgen den Feldern (`refresh`).
- **Zurücksetzen:** alle fünf Werte auf Standard, Fokus bleibt auf dem Knopf. Wirksam erst mit „Übernehmen“.
- **„Für alle Knöpfe im Ordner übernehmen“:** Kontrollkästchen, anfangs aus, nur sichtbar, wenn im Feld „Ordner“ ein Ordner gewählt ist. Es gilt der gewählte Ordner, auch wenn der Knopf gerade erst hineinkommt. Ohne eigenes Aussehen setzt es alle Knöpfe dort zurück.
- **`editor.js`:** Im Knopfablauf nach `addButton`/`updateButton` bei `styleAll` noch `styleFolderButtons(next, r.folderId, r.button.style)`, in derselben Funktion `changed`, damit die Grenzprüfung dasselbe Ergebnis sieht. `openFolder` reicht `style` beim Anlegen und Ändern durch.
- `apply` in `buttonDialog` baut das Ergebnis Feld für Feld: `style` dort ergänzen, sonst löscht jedes „Übernehmen“ das Aussehen.

- [ ] Umsetzen, PRÜFBEFEHL → grün
- [ ] Im Browser bei 1280 und 390 px: einstellen, übernehmen, „Fertig“, neu laden

**Abnahme:**
- Bei 390 px kein waagerechtes Scrollen im Dialog, alle Beschriftungen lesbar.
- Alles mit Tab, Leertaste und Enter bedienbar.
- Knopf mit Aussehen öffnen und ohne Änderung übernehmen: Der Entwurf gilt nicht als geändert.

**Commit:** `Controls: Aussehen im Dialog von Knopf und Ordner einstellen`

## Aufgabe 5: Browserprüfung und Doku

**Dateien:** `docs/ANLEITUNG.md`, `docs/ENTWICKLUNG.md`, `docs/PROJEKT-BRIEFING.md`. Das Prüfskript liegt außerhalb des Repos in `C:\Users\nikez\AppData\Local\Temp\claude\s\700157223256\scratchpad\a12`.

**Vorlagen:** `…\scratchpad\a11\lib.mjs` (App starten, Seiten öffnen, `inspect`, `edit`, `done`, `set`, Edge über `playwright-core`) nach `a12` kopieren und dort `S` anpassen. `…\a9\pixel.mjs` zeigt den Pixelvergleich. `lib.mjs` nimmt über `BH_REPO` auch einen anderen Stand: Für „vorher“ den Commit `ec6548f` außerhalb des Repos entpacken und bauen. Treiber immer `mock`, nie echte Tasten.

- [ ] **Unverändert ohne Aussehen:** LIVE und PTU bei 1920, 1280 und 390 px, normal und beim Bearbeiten, alter gegen neuen Stand: keine abweichenden Pixel. Zum Eichen zuerst neu gegen neu.
- [ ] **Aussehen**, Layout mit allen 18 Kombinationen (Randart × Stärke × Leuchten), hellem, dunklem und mittlerem Hintergrund:
  - `inspect` ohne Befund, auch bei Knöpfen 80×60, 120×90, 160×130, 330×270, bei etwa 0,6 Maßstab und am Handy
  - Schräge gleichmäßig, per Bildschirmfoto
  - Standardknopf in farbigem Ordner: berechnete Farben wie außerhalb
  - Textkontrast am Ruhezustand mindestens 4,5:1, aus den berechneten Farben gerechnet
  - Je Zustand ein Bild: gedrückt, Fokus, Fehler, nicht verfügbar, offline, Bearbeiten, Ablageziel; auch auf hellem Ordner und auf orangem Hintergrund
- [ ] **Dialog** bei 1280 und 390 px:
  - einstellen, Vorschau, zurücksetzen, eigene Farbe, für alle im Ordner
  - nur mit Tastatur; `Esc` in der Farbauswahl schließt nicht den Dialog
  - „Abbrechen“ in der Leiste verwirft, „Fertig“ speichert, Seitenwechsel fragt nach
  - Knopf in einen anderen Ordner und heraus ziehen, Ordner auflösen: Aussehen bleibt
  - Ein zweites Gerät zeigt das Aussehen nach „Fertig“
- [ ] **Aufladen**, Knopf mit 2 s:
  - Füllstand nach 1 s zwischen 40 und 60 %, voll erst nach 2 s, danach die gewohnte Rückmeldung
  - Zweites Gerät füllt ebenso. Anderer Knopf davor in der Warteschlange: Füllung erst, wenn er dran ist
  - Zwei Tipps: füllt sich zweimal nacheinander, `pressed` zweimal
  - Mitten drin: anderes Gerät speichert das Layout → läuft an gleicher Stelle weiter. Ordner zu- und aufklappen ebenso. „Bearbeiten“ → weg. App beenden → weg, nach der Rückkehr keine Füllung
  - PTU mit Testspiel: sofortige Antwort → Füllung läuft zu Ende; `FAILED` → weg auf allen Geräten, Meldung nur auf dem auslösenden
  - `reducedMotion: 'reduce'`: gleichmäßige Tönung, keine Bewegung
- [ ] **Leistung:** 12 Ordner mit je 24 und 48 lose Knöpfe, alle gestreift mit Leuchten. Zeichnen höchstens 1,5-mal so lang wie ohne Aussehen. Wird das verfehlt, Werte an den Projektleiter.
- [ ] Bilder an den Projektleiter. Fehler gehen als eigener Auftrag an einen `entwickler`.
- [ ] **ANLEITUNG:** Abschnitt „Aussehen“ unter „Knopf ändern“ und „Ordner ändern“ (Werte, für alle im Ordner, zurücksetzen, hervorgehobene Knöpfe). Bei „Auslösen“: Der Knopf füllt sich, antippen genügt, ein weiterer Tipp hält danach noch einmal.
- [ ] **ENTWICKLUNG:** `style` im Layout mit Beispiel und Normalform, gemeinsame Datei `ui/style.js`, neue Dateien in der Tabelle, WS `charge` in der Übersicht der Module und unter „API“, `onDown` im Treiber, Zustandsregeln, neue Testdateien, Link auf den Entwurf.
- [ ] **BRIEFING:** Entscheidung vom 2026-12-11 (je Element, Antippen genügt) und Stand. Den Satz „die alte freie Anordnung mit Formen, Gestaltung … kommt nicht zurück“ beim Wort „Gestaltung“ berichtigen.
- [ ] PRÜFBEFEHL, danach alle Tests aus dem `test`-Skript mit `--test-timeout=60000` → nur die 7 bekannten Mining-Fehler (Star Citizen nicht im Vordergrund), jede Datei einzeln

**Commit:** `Controls: Doku zu Aussehen und Aufladen`

## Abgleich mit dem Entwurf

| Abschnitt | Aufgabe |
|---|---|
| Felder und Werte, strenge Prüfung, getrennt für LIVE und PTU | 1 |
| Vorschau, Zurücksetzen, für alle im Ordner | 4 |
| Speichern, Verwerfen, Nachfrage | 1, 4 |
| Lesbarkeit, Vorrang der Zustände, Hervorgehoben, nichts ragt hinaus | 3 |
| Beginn, Dauer, Warteschlange, Fehler, alle Geräte | 2, 3 |
| Palette, Farbprüfung, Kontrast aus 0.3.10 | 1 |
