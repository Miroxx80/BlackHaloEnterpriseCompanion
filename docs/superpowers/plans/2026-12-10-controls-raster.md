# Controls-Raster: Umsetzungsplan

**Goal:** Die Controls-Seite wird eine Fläche mit 5-px-Raster, auf der Knöpfe, Ordner und Panels frei platziert und in der Größe geändert werden. Gespeicherte Layouts bleiben erhalten.

**Architecture:** Geometrie und Layout-Änderungen sind reine ES-Module ohne DOM (`geometry.js`, `arrange.js`, `items.js`). `canvas.js` zeichnet deren Ergebnis, `editor.js` hält den Entwurf, `index.js` verbindet Server, Senden und Bearbeiten. Der Server kennt nur Version 2 und wandelt Version 1 beim Lesen um.

**Tech Stack:** TypeScript (Server), JavaScript-Module ohne Build (UI), CSS in `web/shell.css`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-10-controls-raster-design.md`

## Global Constraints

- Raster 5 px. Abstand nach Wegrücken 10 px. Fläche 0 bis 10000 px, auch `x+w` und `y+h`.
- Größen (min bis max):
  - Knopf 80×60 bis 800×600, Standard 160×130, hervorgehoben 330×270
  - Ordner mindestens so groß wie der Inhalt, höchstens 4000×4000
  - Panel 200×120 bis 4000×2000, Log-Standard 300×400
- Mengen: 12 Ordner, 24 Knöpfe je Ordner, 48 lose Knöpfe, jedes Panel höchstens einmal.
- Maßstab bis 55 % der Layoutbreite. Automatische Anordnung ab 900 px Flächenbreite. Handy: Knöpfe ab 250 px Breite über die ganze Reihe.
- Pfeiltasten 5 px, mit Umschalt 50 px, Strg+Pfeil ändert die Größe. Rasterlinien alle 50 px.
- Festlegungen dieses Plans:
  - Ordnerkopf 50 px. Der Inhalt beginnt bei (15, 65), rechts und unten 15 px Rand.
  - Ordner mindestens 200×140, neuer Ordner 360×210, Spalte mindestens 530.
  - Instrumente 310 hoch, Schiffsansicht 450 hoch, Breite höchstens 4000.
- Oberflächentexte sagen „Ordner“, nie „Gruppe“.
- Erlaubt sind nur `src/modules/controls/**`, Controls-Tests (in fremden Tests nur Stellen, die das Layout lesen), Controls-Regeln in `web/shell.css`, das `test`-Skript in `package.json` und Doku. Keine neuen Abhängigkeiten.
- **PRÜFBEFEHL** nach jeder Aufgabe (Bash). Erwartet: `fail 0`, 1 übersprungen.
  ```
  npm run build && node --test --test-timeout=60000 test/controls-*.test.mjs test/smoke.test.mjs test/input.test.mjs test/settings.test.mjs test/game-action.test.mjs test/ships.test.mjs
  ```
- Commits nur mit den Dateien der eigenen Aufgabe (`git add <Dateien>`), letzte Zeile `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

| Fehlerfall | Test in |
|---|---|
| 1. Beim Bearbeiten, Ziehen oder kurz danach geht ein Tastendruck ans Spiel | Aufgabe 5 (Sperre), 9 (Browser) |
| 2. Das alte Layout geht verloren, auch wenn nur noch die `.bak` Version 1 enthält | Aufgabe 2 |
| 3. Bearbeiten am Handy verschiebt oder löscht Plätze vom PC | Aufgabe 4, 9 |
| 4. Überlappung nach Kette, Wachsen des Ordners oder Einschalten der Telemetrie | Aufgabe 1, 3, 4 |
| 5. Die Pfeiltasten hinterlassen eine Spur weggeschobener Elemente, oder das Neuzeichnen beendet die Tastenfolge | Aufgabe 4 (rein), 7 und 9 (Browser) |

## Dateiübersicht

Pfade unter `src/modules/controls/`, sofern nicht anders angegeben.

| Datei | Zustand | Aufgabe der Datei |
|---|---|---|
| `layout.ts` | ändern | Modell und Prüfung Version 2, Umwandlung Version 1 |
| `layoutStore.ts`, `index.ts` | ändern | `.v1`-Sicherung, Verdrahtung, Logzeile |
| `ui/geometry.js` | neu | Konstanten und Rechnen mit Rechtecken |
| `ui/arrange.js` | neu | Was wird wo gezeigt: fest, automatisch, untereinander |
| `ui/items.js` | neu, ersetzt `layoutOps.js` | Layout-Änderungen und Grenzen |
| `ui/pressLock.js` | neu, aus `index.js` | Zeigersperre |
| `ui/feedback.js` | neu, aus `index.js` | Log-Panel und Meldungen |
| `ui/telemetryPanels.js` | neu, aus `index.js` | Statuszeile, Instrumente, Schiff |
| `ui/tiles.js` | neu, aus `index.js` | DOM für Knopf, Ordner, Panel |
| `ui/canvas.js` | neu | Fläche, Maßstab, Einklappen |
| `ui/editor.js` | neu | Entwurf, Leiste, Dialogabläufe, Tastatur |
| `ui/drag.js` | neu schreiben | Zeiger für Verschieben und Größe |
| `ui/dialogs.js`, `ui/shipView.js` | ändern | Ordnerwahl, Maße, Löschfrage; Knopfplatz entfällt |
| `ui/index.js` | verkleinern | Laden, Senden, Speichern, Konflikt |
| `ui/v1Bridge.js` | nur Aufgabe 2 bis 7 | Alte Oberfläche auf neuem Server |
| `test/controls-geometry.test.mjs`, `controls-arrange`, `controls-items`, `controls-lock` | neu | Reine Tests |

Die Vorlagen `data/layouts/*.json` bleiben in Version 1. Sie laufen durch dieselbe Umwandlung wie alte Dateien.

## Datentypen (für alle Aufgaben)

```
Box     = { x, y, w, h }                         // Zahlen, Vielfache von 5
Button  = { id, label, key?, hold?, icon?, guarded?, note?, action?, state? } & Partial<Box>
ButtonItem = { type: 'button' } & Button
FolderItem = { type: 'folder', id, label, code, buttons: Button[] } & Partial<Box>  // Knöpfe darin ohne type
PanelItem  = { type: 'panel', id: 'log' | 'instruments' | 'ship' } & Partial<Box>
Layout  = { version: 2, items: (ButtonItem | FolderItem | PanelItem)[] }
Ref     = { type: 'button' | 'folder' | 'panel', id }
Ctx     = { width: number, telemetry: boolean, stacked: boolean }
```

- Ordner-Box: Außenmaß auf der Fläche. Knopf-Box im Ordner: ab der linken oberen Ecke des Inhalts.
- Knopf- und Ordner-IDs sind getrennte Namensräume, weil Version 1 gleiche IDs erlaubt. Verweise daher immer als `Ref` oder Schlüssel `"folder:start"`.
- `Ctx.width` ist die Breite der Fläche beim Bearbeiten, in der Handy-Ansicht 10000.

## Reihenfolge und Parallelität

```
1 ──┬─ 3 ─┐
    └─ 4 ─┤
2 ── 5 ───┴─ 6 ── 7 ── 8 ── 9 ── 10
```

Parallel möglich: 1 mit 2, danach 3, 4 und 5 miteinander. Ab 6 strikt nacheinander. `package.json` ändern nur 1 und 5.

---

## Aufgabe 1: Geometrie

**Dateien:** neu `ui/geometry.js`, `test/controls-geometry.test.mjs`; ändern `package.json`
**Consumes:** –
**Produces:**
```
GRID = 5; GAP = 10; COLUMN_MIN = 530; AUTO_MIN = 900; SCALE_MIN = 0.55; WIDE_FROM = 250
LIMITS = { button: {minW:80,minH:60,maxW:800,maxH:600}, folder: {minW:200,minH:140,maxW:4000,maxH:4000},
           panel: {minW:200,minH:120,maxW:4000,maxH:2000}, folders:12, perFolder:24, loose:48, area:10000 }
FOLDER = { left:15, top:65, right:15, bottom:15, head:50 }
SIZES  = { button:{w:160,h:130}, guarded:{w:330,h:270}, folder:{w:360,h:210}, log:{w:300,h:400}, instruments:{h:310}, ship:{h:450} }
snap(v): number            // nächstes Vielfaches von 5
snapDown(v): number
overlaps(a: Box, b: Box): boolean                        // Berühren zählt nicht
clampBox(kind: 'button'|'folder'|'panel', box: Box, opts?: { minW?, minH?, right?: number }): Box
settle<T extends Box & { key: string }>(rects: T[], first?: string[]): T[]     // neue Objekte, Reihenfolge wie Eingabe
freeSpot(rects: Box[], size: {w,h}, width: number): { x, y }
bounds(rects: Box[]): { w, h }                           // äußerster rechter und unterer Rand, leer = 0/0
folderMin(buttons: Box[]): { w, h }
buttonSize(b: Button): { w, h }                          // eigene Größe oder Standard je guarded
keyOf(item): string                                      // "button:x"
isPlaced(layout): boolean                                // mindestens ein Element, alle mit x
visibleItems(layout, telemetry: boolean): Item[]         // ohne instruments/ship, wenn telemetry false
```

Nicht durch Signatur und Test festgelegt:
- **`settle`**: erst die Elemente aus `first` in dieser Reihenfolge, dann der Rest nach `y`, dann `x`. Jedes Element wird einmal gesetzt. Solange es ein schon gesetztes überlappt, gilt `y` = größter unterer Rand der überlappten Elemente + 10. Dann gilt es als gesetzt. So endet es immer, und ohne Überlappung bewegt sich nichts.
- **`freeSpot`**: Kandidaten sind `x` aus 0 und allen `x+w+10`, `y` aus 0, allen `y` und allen `y+h+10`. Nach `y`, dann `x` sortiert gewinnt der erste, der in `width` passt und zu allen 10 px Abstand hält. Passt keiner: `x = 0` unter allem. Ergebnis auf das Raster aufrunden.
- **`clampBox`**: erst einrasten, dann Größe begrenzen, dann `x` auf 0 bis `right − w` (nie unter 0), `y` mindestens 0.

- [ ] Im `test`-Skript `test/controls-geometry.test.mjs`, `test/controls-arrange.test.mjs` und `test/controls-items.test.mjs` ergänzen. Die beiden letzten nur mit Kopfkommentar anlegen, sie füllen 3 und 4.
- [ ] Fehlschlagende Tests schreiben (Import aus `../dist/modules/controls/ui/geometry.js`):
  - „Einrasten“: `snap(12)=10`, `snap(13)=15`, `snap(-2)` ergibt 0 (kein −0), `snapDown(1593)=1590`
  - „Grenzen“: `clampBox('button',{x:-7,y:3,w:10,h:9999})` → `{x:0,y:5,w:80,h:600}`; mit `x:950,w:160,right:1000` → `x:840`
  - „Wegrücken in Kette“: a(0,50,100,100), b(0,120,100,100), c(0,230,100,100), `first=['a']` → b.y 160, c.y 270, a unverändert
  - „Berühren und 5 px Abstand bleiben“: b bei y 100 unter a(0,0,100,100) bleibt; b bei y 105 ebenso
  - „Nichts rückt nach oben, Nachbar daneben bleibt“: d(200,0,100,100) unverändert
  - „Überlappend gespeichert“: 20 Rechtecke alle auf (0,0) → paarweise `overlaps` false
  - „Freier Platz“: leer → 0/0; hervorgehobener Knopf (0,0,330,270), Größe 160×130, Breite 765 → 340/0; mit (340,0) und (510,0) belegt → 340/140; Breite 100 und Größe 160 → x 0, unter allem
  - „Ordnergröße“: leer → 200×140; ein Knopf (0,0,160,130) → 200×210; (340,140,160,130) → 530×350
  - „isPlaced/visibleItems“: leeres Layout false; ohne Telemetrie fehlen `instruments` und `ship`
- [ ] `npm run build && node --test test/controls-geometry.test.mjs` → schlägt fehl (Modul fehlt)
- [ ] Umsetzen, PRÜFBEFEHL → grün
- [ ] Commit: `Controls: Geometrie für das 5-px-Raster`

## Aufgabe 2: Server auf Version 2, alte Oberfläche läuft weiter

**Dateien:** ändern `layout.ts`, `layoutStore.ts`, `index.ts`, `ui/index.js` (nur Brücke), `test/controls-layout.test.mjs`, Layout-Zugriffe in `test/smoke.test.mjs`, `test/input.test.mjs`, `test/game-action.test.mjs`, `test/controls-telemetry.test.mjs`; neu `ui/v1Bridge.js`
**Consumes:** Datentypen oben
**Produces:**
```ts
export const LIMITS                                       // gleiche Werte wie in Aufgabe 1
export function parseLayout(raw: unknown): Layout          // streng, nur Version 2
export function readLayout(raw: unknown): Layout           // Version 1 umwandeln, dann parseLayout
export function layoutToJson(layout: Layout): unknown
export function allButtons(layout: Layout): LayoutButton[] // Reihenfolge wie in items, Ordner aufgelöst
```
`GET /layout`, `PUT`, `DELETE` und WS `controls:layout` liefern Version 2, sonst bleibt die API gleich. `v1Bridge.js`: `toGroups(v2): {version:1, groups}` und `toItems(groupsLayout, originalV2): Layout`.

Regeln:
- Umwandlung in dieser Reihenfolge: `instruments`, `ship`, Gruppen als Ordner, `log`. Ohne Positionen.
- `loadTemplate` und `read` im Speicher nutzen `readLayout`, `save` nutzt `parseLayout`.
- Version 1 in `save` wird vor dem Revisionsvergleich abgelehnt: „Diese Seite ist veraltet. Bitte neu laden und noch einmal speichern.“ Alles andere außer 2: „Layout: version muss 2 sein“.
- Positionsfehler nennen das Element wie bisher (`Button #1 ("x") in Ordner "g"`, `Ordner #1 ("g")`), gezählt wird je Typ. Texte:
  - `… muss ein Vielfaches von 5 sein`
  - `x, y, w und h gehören zusammen`
  - `Entweder haben alle Elemente Platz und Größe oder keines`
  - `ragt über die Fläche hinaus (höchstens 10000)`
  - `ist kleiner als sein Inhalt`
- `.v1`: Vor `save` und `reset` wird von Datei, dann `.bak` die erste lesbare mit `version: 1` bytegleich nach `${file}.v1` kopiert. Ein vorhandenes `.v1` wird nie überschrieben.
- `toItems` behält Panels und lose Knöpfe des Originals und lässt alle Positionen weg. Vergleich, Konflikt und Speichern in `ui/index.js` arbeiten mit dem Version-2-Original.

- [ ] Tests umstellen und ergänzen. Helfer `L(buttons)` liefert Version 2 mit einem Ordner, `V1(buttons)` die alte Form, `folders(l)` die Ordner.
  - „Umwandlung Version 1“: `readLayout(live).items.map(i => i.type+':'+i.id)` = `['panel:instruments','panel:ship','folder:start','folder:flight','folder:ship','folder:power','folder:defense','panel:log']`; kein Element hat `x`; Tasten, Halten und Reihenfolge wie in den bisherigen Vorlagentests
  - „gleiche ID für Gruppe und Knopf“ in Version 1 bleibt lesbar; doppelte Ordner-ID und doppelte Knopf-ID (lose und im Ordner) werden abgelehnt
  - „Positionen“: gültiges Layout mit losem Knopf, Ordner und Log übersteht `layoutToJson(parseLayout(x))` unverändert
  - Abgelehnt mit passendem Text: `x: 3`, `x: -5`, nur `x` ohne `w`, ein Element ohne Platz, `x: 9900, w: 160`, Knopf 75×60, Panel 4005 breit, Ordner 200×140 mit Knopf (0,0,160,130), Panel-ID `foo`, zweimal `log`, 49 lose Knöpfe, 13 Ordner, 25 Knöpfe im Ordner
  - Angenommen: zwei überlappende lose Knöpfe
  - „Lesen schreibt nichts“: Version-1-Datei, Speicher öffnen, `get()` → Datei bytegleich, kein `.v1`
  - „.v1“: erstes Speichern legt die alte Datei bytegleich ab, zweites Speichern ändert `.v1` nicht, `reset` als erste Aktion legt sie ebenfalls an
  - „kaputte Datei, `.bak` in Version 1“: nach zweimal Speichern liegt der alte Stand in `.v1`
  - „PUT Version 1“: Status 400, Meldung `/veraltet/`, auch bei falscher `rev`; keine Datei geschrieben
- [ ] Build und `node --test test/controls-layout.test.mjs` → schlägt fehl
- [ ] Umsetzen. Logzeile: „N Knöpfe, M Ordner (Layout …)“
- [ ] PRÜFBEFEHL → grün. Im Browser: Seite lädt, Knopf ändern, „Fertig“ speichert
- [ ] Commit: `Controls: Layout-Version 2 mit Umwandlung und .v1-Sicherung`

## Aufgabe 3: Anordnung

**Dateien:** neu `ui/arrange.js`; füllen `test/controls-arrange.test.mjs`
**Consumes:** `geometry.js` aus Aufgabe 1
**Produces:**
```
settleLayout(layout, telemetry, first?: string[]): Layout
autoLayout(layout, width, telemetry): Layout          // alle Elemente haben danach eine Box, auch ausgeblendete
arrange(layout, avail, telemetry, frozen?: View): View & { height, items }
  View = { mode: 'fixed' | 'stack', scale: number, width: number }
  items bei fixed: sichtbare Elemente mit Box; bei stack: { item, wide: boolean, buttons?: { button, wide }[] }[]
draftFor(layout, view: View, telemetry): Layout       // fixed: isPlaced ? settleLayout : autoLayout; stack: Kopie
```

Regeln:
- **`settleLayout`** (nur bei Positionen): erst die Knöpfe je Ordner, dann Ordner auf mindestens `folderMin` vergrößern, dann die sichtbaren Elemente der Fläche. Reihenfolge dort: `first`, dann alle außer `instruments` und `ship`, diese zuletzt. Ausgeblendete bleiben unverändert.
- **`autoLayout`**, Breite `W = snapDown(width)`:
  - Mit Telemetrie zuerst `instruments`, dann `ship`, je `min(W, 4000)` breit, 10 px Abstand.
  - Spaltenzahl `n = max(1, floor((W+10)/540))`, Spaltenbreite `snapDown((W − (n−1)·10)/n)`.
  - Ordner in Listenreihenfolge in die kürzeste Spalte, bei Gleichstand die linke. Knöpfe darin der Reihe nach per `freeSpot` in Spaltenbreite − 30. Ordnerhöhe = `folderMin(...).h`.
  - Danach lose Knöpfe per `freeSpot` über die volle Breite unter allen Spalten, danach `log` in Spaltenbreite (höchstens 4000) × 400 in die kürzeste Spalte. Gibt es lose Knöpfe, beginnen alle Spalten unter ihnen.
  - Ohne Telemetrie kommen vorhandene `instruments` und `ship` unter alles.
- **`arrange`**:
  - Mit Positionen: `L` = rechter Rand der sichtbaren Elemente. `L ≤ avail` → Maßstab 1. `avail/L ≥ 0.55` → dieser Maßstab. Sonst `stack`.
  - Ohne Positionen oder leer: ab 900 px `fixed` mit `autoLayout`, sonst `stack`.
  - `width = max(snapDown(avail/scale), L)`. Das `max` fängt Rundungsfehler ab.
  - Mit `frozen` gelten dessen `mode`, `scale` und `width`.
- **`stack`**: mit Positionen nach `y`, dann `x`, ohne Positionen in Listenreihenfolge. Dasselbe gilt im Ordner. Ordner und Panels sind `wide`, Knöpfe ab 250 px `buttonSize(...).w`.

- [ ] Fehlschlagende Tests. Für LIVE die Vorlage in Version 2 im Test nachbauen (Ordner mit 5, 3, 7, 2, 1 Knöpfen, der erste hervorgehoben):
  - „LIVE 1600 ohne Telemetrie“, Ordner als `[x,y,w,h]`: start `[0,0,795,350]`, flight `[805,0,795,210]`, ship `[805,220,795,350]`, power `[0,360,795,210]`, defense `[0,580,795,210]`, log `[805,580,795,400]`, instruments `[0,990,1600,310]`, Schiffs-Panel `[0,1310,1600,450]`
  - Knöpfe in start: 0/0, 340/0, 510/0, 340/140, 510/140
  - „PTU 1600 mit Telemetrie“ (ein Ordner mit 4 Knöpfen): instruments `[0,0,1600,310]`, ship `[0,320,1600,450]`, Ordner `[0,780,795,210]`, log `[805,780,795,400]`
  - Spaltenzahl: 900 → 1, 1069 → 1, 1070 → 2 (Breite 530); bei 2400 sind Panels 2400 breit
  - „Maßstab“ bei Layoutbreite 1600: avail 1600 → 1; 970 → 0.60625 und `width` 1600; 880 → 0.55 fest; 879 → `stack`
  - „Ohne Positionen“: 900 → `fixed`, 899 → `stack`
  - „Handy-Reihenfolge“: a(200,0), b(0,0), c(0,50) → b, a, c; Breite 245 nicht `wide`, 250 `wide`; hervorgehobener Knopf ohne Maße `wide`
  - „Telemetrie eingeschaltet“: Knopf auf dem Platz von `instruments` → Knopf bleibt, Panel rückt darunter; bei ausgeschalteter Telemetrie bleibt die gespeicherte Panel-Box gleich
  - „Eingabe bleibt unverändert“ (tiefer Vergleich vorher und nachher)
- [ ] Test → schlägt fehl; umsetzen; PRÜFBEFEHL → grün
- [ ] Commit: `Controls: automatische Anordnung, Maßstab und Handy-Reihenfolge`

## Aufgabe 4: Layout-Änderungen

**Dateien:** neu `ui/items.js`; füllen `test/controls-items.test.mjs`
**Consumes:** `geometry.js`. `arrange.js` nicht importieren, die Aufgaben laufen parallel.
**Produces:** alle Funktionen liefern ein neues Layout, die Eingabe bleibt unverändert.
```
find(layout, ref: Ref): { item, folder: FolderItem | null } | null
setBox(layout, ref, box: Box, ctx): Layout                 // Fläche oder Ordnerinneres, je nachdem wo das Element liegt
addButton(layout, button, folderId: string | null, ctx): Layout
updateButton(layout, button, folderId: string | null, size: {w,h} | null, ctx): Layout
moveButton(layout, id, folderId: string | null, box: Box, ctx): Layout
addFolder(layout, { id, label, code }, ctx): Layout
updateFolder(layout, { id, label, code }): Layout
addPanel(layout, id, ctx): Layout
removeItem(layout, ref): Layout                            // Ordner mit Knöpfen
dissolveFolder(layout, id): Layout                         // Knöpfe werden lose
limitError(layout, ctx): string | null
uniqueId(layout, label, fallback): string
folderCode(label): string                                  // wie groupCode, Rückfall 'OR'
```

Regeln:
- Nach jeder Änderung mit Positionen: Geschwister mit dem geänderten Element zuerst `settle`n. Im Ordner danach den Ordner auf `folderMin` vergrößern (nie verkleinern) und die Fläche mit dem Ordner zuerst `settle`n. Ausgeblendete Panels zählen nicht mit.
- `setBox` begrenzt über `clampBox`: auf der Fläche `right = ctx.width`, im Ordner `right = max(folder.w, ctx.width − folder.x) − 30`. Ordner-Mindestmaß ist `folderMin(buttons)`.
- Neue Elemente erhalten Positionen, wenn `!ctx.stacked || isPlaced(layout)`, sonst nur einen Listeneintrag am Ende.
  - Breit: `freeSpot` in `ctx.width`.
  - `stacked`: `x = 0` unter allem, auch unter ausgeblendeten Panels.
  - Im Ordner immer `freeSpot` in Ordnerbreite − 30.
- `updateButton` im selben Ordner behält den Platz. Bei anderem Ordner: entfernen und wie neu einsetzen, Größe behalten.
- `dissolveFolder`: lose Position = Ordner + (15, 65) + Innenposition. So bewegt sich nichts. Ohne Positionen kommen die Knöpfe an die Stelle des Ordners in der Liste.
- `type` wird beim Herausziehen ergänzt und beim Hineinziehen entfernt.
- `limitError` Texte:
  - „Höchstens 12 Ordner möglich.“
  - „Höchstens 24 Knöpfe je Ordner möglich.“
  - „Höchstens 48 Knöpfe ohne Ordner möglich.“
  - „Ein Ordner darf höchstens 4000 px breit und hoch sein.“
  - „Unten ist kein Platz mehr (höchstens 10000 px).“
  - „Rechts ist dafür kein Platz.“ (sichtbares Element über `ctx.width` hinaus)

- [ ] Fehlschlagende Tests, `ctx = {width:1600, telemetry:false, stacked:false}`:
  - „Ordner wächst und schiebt“: Ordner f(0,0,360,210) mit b(0,0,160,130), Ordner g(0,220,360,210). `setBox(b, h 200)` → f.h 280, g.y 290; danach b wieder auf 130 → f.h bleibt 280
  - „hineinziehen“: loser Knopf nach f an (170,0) → im Ordner ohne `type`, f unverändert groß; auf (0,0) → alter Knopf rückt auf y 140, f.h 350
  - „herausziehen“: `type: 'button'`, Box wie angegeben, Ordnergröße gleich
  - „Pfeiltasten ohne Spur“: a(0,0,100,100) und n(200,0,100,100). `setBox(base, a, x 150)` schiebt n, `setBox(base, a, x 400)` vom selben `base` lässt n bei (200,0)
  - „rechter Rand“: x 1590 bei w 160 → x 1440
  - „Ordner kleiner ziehen“: endet bei `folderMin`
  - „auflösen“: Ordner (100,100) mit Knopf (170,0) → loser Knopf (285,165), übrige Boxen gleich
  - „48 lose“: drei Ordner mit je 24 Knöpfen nacheinander auflösen → `limitError` nach dem dritten ist der 48er-Text
  - „Wegrücken über 10000“: `limitError` liefert den Unten-Text
  - „Handy mit Positionen“ (`stacked: true, width: 10000`): neuer loser Knopf bei x 0 unter allem, alle übrigen Boxen unverändert; `updateButton` nur mit neuem Namen ändert keine Box
  - „Handy ohne Positionen“: kein Element bekommt `x`
  - „gleiche IDs“: Ordner `main` und Knopf `main`, `removeItem({type:'button',id:'main'})` lässt den Ordner stehen
  - `uniqueId` wie bisher, auch gegen lose Knöpfe; `folderCode('Übersicht')='UE'`, `folderCode('—')='OR'`
- [ ] Test → schlägt fehl; umsetzen; PRÜFBEFEHL → grün
- [ ] Commit: `Controls: Layout-Änderungen auf dem Raster`

## Aufgabe 5: index.js aufteilen, Verhalten bleibt gleich

**Dateien:** neu `ui/pressLock.js`, `ui/feedback.js`, `ui/telemetryPanels.js`, `ui/tiles.js`, `test/controls-lock.test.mjs`; ändern `ui/index.js`, `package.json`
**Consumes:** Stand nach Aufgabe 2
**Produces:**
```
createPressLock({ isEditing: () => boolean, target?: EventTarget, now?: () => number })
  → { locked(): boolean, release(): void, destroy(): void }        // release() beim Ende des Bearbeitens
createFeedback() → { alertEl, logEl, add(label, keySpec, ok), showAlert(text, opts), showError(err, title), hideAlert(), destroy() }
createTelemetryPanels(source: string) → { statusEl, instrumentsEl, shipEl, keysSlot, update(snapshot) }   // keysSlot entfällt in 6
keyButton(b, { action: boolean, editing: boolean, showState: boolean, onclick }) → { key: HTMLButtonElement, stateEl: HTMLElement | null }
keyMeta(b): string
```

- [ ] Fehlschlagender Test „Sperre nach dem Bearbeiten“ mit eigenem `EventTarget` und Uhr:
  - Beim Bearbeiten Zeiger 1 aufsetzen, Bearbeiten endet, `release()` bei t=1000 → bei 1700 noch gesperrt, weil der Zeiger unten ist
  - Loslassen bei 2000 → 2599 gesperrt, 2600 frei
  - Ohne Zeiger: `release()` bei 1000 → 1599 gesperrt, 1600 frei
  - Verlorener Zeiger: nach mehr als 15000 ms frei
  - Zeiger, der außerhalb des Bearbeitens aufsetzt, sperrt nicht
- [ ] Code verschieben, nichts umbauen. `press()` bleibt der einzige Sendeweg in `index.js`.
- [ ] PRÜFBEFEHL → grün. Browser: LIVE drücken, bearbeiten, Log füllt sich
- [ ] Commit: `Controls: Seite in Bausteine aufgeteilt`

## Aufgabe 6: Neue Fläche in der Normalansicht

**Dateien:** neu `ui/canvas.js`; ändern `ui/index.js`, `ui/tiles.js`, `ui/telemetryPanels.js`, `ui/shipView.js`, `web/shell.css`
**Consumes:** `arrange`, `draftFor`, `FOLDER`, `keyOf`; Bausteine aus Aufgabe 5
**Produces:**
```
createCanvas({ profile: string, telemetry: () => boolean, panels: { log, instruments, ship },
               buttonNode: (b, folderId: string | null) => Node, folderTools: (f) => Node[], panelTools: (p) => Node[] })
  → { el, render(layout, editing: boolean), view(): View, freeze(): View, unfreeze(),
      toCanvas(clientX, clientY): { x, y }, showGhost(box: Box | null, folderId?: string | null), destroy() }
```
Jedes Element auf der Fläche ist ein `.tile` mit `data-ref="button:x"`.

- [ ] Umsetzen:
  - Bei `fixed` Elemente absolut platzieren, `transform: scale()` mit Ursprung 0/0, äußere Höhe = Höhe × Maßstab. Bei `stack` ein CSS-Grid mit zwei Spalten, `wide` über beide.
  - `ResizeObserver` zeichnet nur neu, wenn sich die Breite ändert. `html:has(body[data-view="controls"]) { scrollbar-gutter: stable; }`, sonst schaltet die Bildlaufleiste am Schwellwert hin und her.
  - Ordner: Rahmen per Innenschatten statt Rand, damit (15, 65) exakt stimmt. Kopf 50 px hoch und in der Normalansicht ein Knopf mit `aria-expanded`.
  - Eingeklappt: nur der Kopf, Knöpfe nicht im DOM. Bei `fixed` bleibt der Platz leer, bei `stack` rückt der Rest auf. `localStorage` `bh-controls-closed-<profil>` als JSON-Liste, Lese- und Schreibfehler abfangen. `editing` zeigt alles offen.
  - Panels: `.panel-body` scrollt. Die Log-, Instrumenten- und Schiffsknoten werden weiterverwendet. `shipView.js` verliert `keysSlot` und das eigene Ausblenden.
  - Knopfgröße per Container-Abfrage: unter 110 px Höhe oder 120 px Breite entfallen Hinweis und Zustand, unter 90 px Höhe oder 110 px Breite das Symbol. Name und Taste bleiben, gekürzt mit „…“.
  - CSS: volle Breite für `.view` und `.banner` nur unter `body[data-view="controls"]`.
  - Die Statuszeile bleibt unter dem Seitenkopf. Der Bearbeitungsmodus nutzt vorerst die alte Gruppenansicht, die Fläche ist dabei ausgeblendet.
- [ ] PRÜFBEFEHL → grün
- [ ] Browser bei 1920, 1280 und 390 px (Aufbau siehe Aufgabe 9): Seite gefüllt, kein waagerechtes Scrollen, Knopf drückt, Ordner einklappen überlebt Neuladen, Mining-Seite weiter 1180 px breit
- [ ] Commit: `Controls: Seite als Rasterfläche in voller Breite`

## Aufgabe 7: Bearbeiten ohne Ziehen

**Dateien:** neu `ui/editor.js`; ändern `ui/index.js`, `ui/dialogs.js`, `ui/tiles.js`, `web/shell.css`, `test/controls-layout-ui.test.mjs`; löschen `ui/layoutOps.js`, `ui/v1Bridge.js`, altes `ui/drag.js`
**Consumes:** `items.js`, `draftFor`, `createCanvas`
**Produces:**
```
createEditor({ canvas, feedback, telemetry: () => boolean, withAction: () => boolean, templateKeys: () => Record<string, string | null>,
               onChange(), onSave(), onCancel(), onReset(), onResolve(reload: boolean) })
  → { bar, active(): boolean, draft(): Layout, ctx(): Ctx, start(layout), load(layout), stop(), setConflict(on: boolean),
      apply(next: Layout): boolean, openButton(id: string | null, folderId: string | null), openFolder(id: string | null), remove(ref: Ref) }

buttonDialog({ button, folders: {id,label}[], folderId: string | null, size: {w,h} | null, templateKey, withAction, isNew })
  → null | { remove: true } | { button, folderId: string | null, size: {w,h} | null }
folderDialog({ folder: {label, code?}, isNew }) → null | { remove: true } | { label, code }
deleteFolderDialog({ label, count }) → null | 'keep' | 'all'
panelDialog(options: { id, label }[]) → string | null
```
`apply` ist der einzige Weg, den Entwurf zu ändern: Meldet `limitError` etwas, zeigt er die Meldung, lässt den Entwurf stehen und liefert `false`.

- [ ] Tests in `controls-layout-ui.test.mjs`: alte `layoutOps`-Tests entfernen (ersetzt durch Aufgabe 4), Tastenaufnahme und Symbolauswahl behalten. Neu „Grenzen gleich“: `LIMITS` aus `dist/modules/controls/layout.js` und `ui/geometry.js` per `deepEqual`.
- [ ] Umsetzen:
  - `start`: Ansicht einfrieren, `draftFor(layout, view, telemetry)`. `load` nach einem Konflikt geht denselben Weg. `ctx()` = `{ width: view.width, telemetry, stacked: false }`, bei `stack` `{ width: 10000, telemetry, stacked: true }`.
  - Leiste: „+ Knopf“, „+ Ordner“, „+ Panel“ (nur fehlende; Telemetrie-Panels nur mit Telemetrie; gesperrt, wenn keins fehlt), dazu die bisherigen Knöpfe. In der Handy-Ansicht der Hinweis „Plätze und Größen änderst du am breiten Bildschirm.“
  - Titelleiste des Ordners: „+ Knopf“, Ändern, Löschen. Panels: Löschen ohne Rückfrage. Leerer Ordner ohne Rückfrage, sonst `deleteFolderDialog`.
  - Dialog: „Ordner“ mit „Kein Ordner“, Breite und Höhe als Zahl (Schritt 5, Grenzen 80 bis 800 und 60 bis 600). In der Handy-Ansicht keine Maße (`size: null`). „Nach vorn“ und „Nach hinten“ entfallen.
  - Tastatur, nur bei `fixed`: Fokus auf Knopf oder Kopf von Ordner und Panel (`tabindex=0`).
    - Sitzung `{ base, ref, box }`. Jeder Schritt: `box` ändern, `next = setBox(base, ref, box, ctx)`, `apply(next)`, danach `box` aus dem Ergebnis lesen, damit Schritte am Rand sich nicht ansammeln.
    - Escape stellt `base` wieder her. Fokuswechsel oder jede andere Aktion beendet die Sitzung, der Entwurf bleibt.
    - Das Neuzeichnen entfernt das fokussierte Element. `focusout` währenddessen darf die Sitzung nicht beenden. Danach den Fokus über `data-ref` zurücksetzen.
  - Rasterlinien alle 50 px, unten im Bearbeitungsmodus 400 px freie Fläche.
  - Nach dem Löschen geht der Fokus an das nächste Element, sonst an „+ Knopf“ der Leiste.
  - Sperre, Konflikt, `reloadPending`, Speichern und Zurücksetzen bleiben wie bisher in `index.js`.
- [ ] PRÜFBEFEHL → grün
- [ ] Browser:
  - 20-mal Pfeil rechts an einem Nachbarn vorbei → der Nachbar liegt wieder am alten Platz; Escape stellt alles zurück
  - Knopf in einen Ordner und heraus per Dialog; Ordner auflösen, ohne dass sich Knöpfe bewegen
  - Speichern und Neuladen zeigt dieselben Plätze
- [ ] Commit: `Controls: Bearbeiten auf dem Raster mit Dialogen und Tastatur`

## Aufgabe 8: Ziehen und Größe ändern

**Dateien:** neu `ui/drag.js`; ändern `ui/items.js`, `ui/editor.js`, `ui/tiles.js`, `web/shell.css`, `test/controls-items.test.mjs`
**Consumes:** `canvas.toCanvas`, `canvas.showGhost`, `editor.apply`, `setBox`, `moveButton`
**Produces:**
```
dropPlan(layout, ref, kind: 'move' | 'size', grab: {x,y}, point: {x,y}, ctx) → { folderId: string | null, box: Box, ghost: Box }
   // in items.js. grab: move = Abstand Zeiger zur linken oberen Ecke, size = Abstand zur rechten unteren Ecke
   // box: im Ziel gültige Koordinaten, ghost: immer auf der Fläche
attachDrag(el, { canStart: () => boolean, toCanvas, onPreview(ref, kind, grab, point), onDrop(ref, kind, grab, point), onCancel() }) → () => void
```

- [ ] Fehlschlagende Tests für `dropPlan`:
  - Loser Knopf, Zeiger (63,88), `grab` (10,10) außerhalb aller Ordner → `folderId null`, Box x 55, y 80
  - Zeiger in Ordner f(100,100,530,350) bei (300,200), `grab` (10,10) → `folderId 'f'`, Box x 175, y 25, Ghost x 290, y 190
  - Zeiger über der Titelleiste des Ordners → im Ordner mit y 0
  - Ordner oder Panel über einem Ordner → `folderId null`
  - `size`: Knopf (0,0,160,130), Zeiger (203,151), `grab` (0,0) → 205×150; bei (5,5) → 80×60
  - Knopf im Ordner mit Zeiger im selben Ordner bleibt darin, außerhalb wird er lose
- [ ] Umsetzen:
  - Start ab 6 px Weg. Maus: ganze Kachel bzw. Titelleiste. Finger und Stift: nur am Griff. Größengriff rechts unten, 24 px, bei Touch 32 px. Nur bei `fixed`.
  - Koordinaten bei jeder Bewegung über `toCanvas` neu berechnen, damit Maßstab und Scrollen stimmen. Näher als 60 px am Fensterrand scrollt die Seite langsam mit.
  - Während des Ziehens nur Vorschau und hervorgehobener Zielordner, der Entwurf ändert sich erst beim Ablegen.
  - Escape und `pointercancel` brechen ab. Der Klick nach dem Ziehen wird verschluckt wie bisher.
  - Kacheln unter 130 px Breite: Werkzeuge ausblenden (Ändern und Löschen gehen über den Dialog), der Griff nimmt die oberen 20 px ein.
- [ ] PRÜFBEFEHL → grün. Browser: ziehen bei 1280 (verkleinert) landet genau auf der Vorschau
- [ ] Commit: `Controls: Elemente ziehen und in der Größe ändern`

## Aufgabe 9: Browserprüfung

**Dateien:** keine im Repo. Das Skript liegt in einem Temp-Ordner außerhalb.

**Ohne neue Projektabhängigkeit:** Auf diesem PC liegt `playwright-core` 1.61.1 unter `%LOCALAPPDATA%\npm-cache\_npx\e41f203b7505f1fb\node_modules\playwright-core`, dazu ist Edge installiert. Das Skript importiert diesen Pfad und startet mit `chromium.launch({ channel: 'msedge' })`. Fehlt der Ordner: `npm i playwright-core` im Temp-Ordner, nie im Repo.

**Aufbau:** `startApp` aus `dist/core/app.js` mit `port: 0`, temporärem `dataRoot`, Treiber `mock`. So gehen nie echte Tasten hinaus.
- LIVE: Telemetrie `off`.
- PTU: `core/settings.json` mit `{"version":2,"activeProfile":"ptu"}`, `copyProto(dataRoot)`, `startFakeGame({ frame: (i) => mockFrame(i * 0.02) })` aus `test/helpers`, Telemetrie `grpc` mit dessen Port.

- [ ] Skript schreiben, je Profil bei 1920×1080, 1280×800 und 390×844 (Touch). Prüfungen:
  - Kein waagerechtes Scrollen. Bei 1920 reicht die automatische Anordnung bis auf 10 px an den rechten Rand.
  - Nach jeder Aktion überlappen sich keine `.tile`-Rechtecke derselben Ebene.
  - 1920: Knopf aus dem Ordner ziehen, zurück hinein, Größe ändern, Log verschieben, Ordner verschieben, speichern, neu laden → gleiche Plätze
  - 1280 mit dem Layout von 1920: verkleinert, Ziehen landet auf der Vorschau
  - 390: untereinander, Knopf anlegen und umbenennen, speichern → per API sind alle alten Boxen unverändert
  - Tastatur: an einem Nachbarn vorbei ohne Spur, Fokus bleibt erhalten, Escape
  - Während aller Bearbeitungsschritte und 600 ms nach „Fertig“ kommt keine WS-Nachricht `controls:pressed`. Danach löst ein Klick genau eine aus.
  - Alte Version-1-Datei: Seite zeigt sie, nach dem Speichern liegt `.v1` daneben
  - PTU: Statuszeile fest, Instrumente und Schiff verschiebbar, löschbar und über „+ Panel“ zurückholbar
- [ ] Bildschirmfotos aller sechs Kombinationen an den Projektleiter. Fehler gehen als eigener Auftrag an einen `entwickler`.

## Aufgabe 10: Doku und Aufräumen

**Dateien:** `README.md`, `docs/ANLEITUNG.md`, `docs/ENTWICKLUNG.md`, `docs/PROJEKT-BRIEFING.md`, `web/shell.css`, `src/modules/controls/**` (nur toter Code)

- [ ] ANLEITUNG: Ordner statt Gruppen, Fläche, Ziehen, Größe, Tastatur, Panels, Einklappen, verkleinerte und Handy-Ansicht, Grenzen, `.v1`
- [ ] ENTWICKLUNG: Layout-Version 2 mit Beispiel, Umwandlung, Prüfregeln, neue Dateiliste in `ui/`, Testdateien, Link auf den Entwurf
- [ ] README und PROJEKT-BRIEFING: Kurzbeschreibung und Entscheidung vom 2026-12-10
- [ ] Toten Code entfernen: `.ctl-groups`, `.ctl-rest`, `.keys`, `.controls-grid`, `.ship-keys`, `.k-add`, `.g-add`, `.drop-before`, `.drop-after` samt ihrer Media-Regeln, ungenutzte Exporte und Importe. Vor jeder Löschung per Suche prüfen, dass kein anderes Modul die Klasse nutzt.
- [ ] `grep -rni "gruppe" src/modules/controls/ui` → nur noch interne Treffer ohne sichtbaren Text
- [ ] PRÜFBEFEHL → grün. Dann alle Tests: `npm run build`, danach die Dateiliste aus dem `test`-Skript mit `--test-timeout=60000` → nur die 5 bekannten Mining-Fehler
- [ ] Commit: `Controls: Doku zum Raster, alte Regeln entfernt`

## Abgleich mit dem Entwurf

| Abschnitt im Entwurf | Aufgabe |
|---|---|
| Fläche, volle Breite, Banner | 6 |
| Rasterlinien, Wachsen nach unten | 7 |
| Elemente, Größen, Kürzen kleiner Knöpfe | 1, 2, 6 |
| Panels löschen und zurückholen, Telemetrie aus | 3, 4, 7 |
| Ordner einklappen | 6 |
| Ziehen, Größengriff, Vorschau | 8 |
| Wegrücken, Wachsen des Ordners | 1, 3, 4 |
| Tastatur | 4, 7 |
| Leiste, Dialoge, Ordner löschen, Wortwahl | 7 |
| Maßstab, Handy, automatische Anordnung, Übernahme der Plätze | 3, 6, 7 |
| Version 2, Umwandlung, `.v1`, Ablehnung Version 1 | 2 |
| Grenzen in Server und Oberfläche | 2, 4, 7 |
| Senden, Sperre, Konflikt unverändert | 2, 5, 7, 9 |
| Abnahme im Browser | 9 |
| Doku | 10 |

## Ablauf

Alle Aufgaben laufen nacheinander, auch die unabhängigen: `npm run build` leert `dist`, parallele Läufe im selben Ordner stören sich. Commits macht der Projektleiter nach Test und Review.
