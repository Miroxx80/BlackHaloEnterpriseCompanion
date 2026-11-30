<!-- Recherche-Ergebnis vom 2026-11-25 (Patch 4.10.3 LIVE). Englisch belassen, da Quellen und Codezitate englisch sind. -->

# Design Brief: Mining Companion module

**Scope:** Star Citizen **Alpha 4.10.3 LIVE** (build 4.10.3-LIVE.13165946, live since 2026-11-12). 5.0 is on PTU and changes the mining constants and the scan panel.
- Patch confidence: high. Three sources agree: the scunpacked-data commit name, the Bedrock 3.0.5 README ("for Star Citizen 4.10.3") and the SCMDB changelog.
- Release date: medium (seen only in search snippets).

**Research limits.** All four research passes could reach only GitHub. These sites were seen only as search summaries and were never fetched: the-forsaken.org, starcitizen.tools, RSI/Spectrum, uexcorp.space, regolith.rocks, erkul.games, api.star-citizen.wiki. Everything marked "verified" was read in open-source code or datamined game files.

**Reference tool.** Bedrock is open source: https://github.com/SC-Ravaxx/Bedrock, GPL-3.0, C++, commit e5c96ac, 2026-11-22. It contains the logic behind the screenshot the user shared ("CAPABLE SOLO", "30–38 %", "BoreMax 64.2 → 19.2"). That logic can be reproduced from its source code.

---

## 1. Data acquisition

### 1.1 Recommendation
- **Primary source: screen capture plus OCR** of the in-game **SCAN RESULTS** panel.
- **Manual entry** is the first fallback and should be built first.
- **Game.log is a side channel only.** It gives ship, location, game version and gadget placement, never rock figures.

| Option | Verdict | Evidence | Confidence |
|---|---|---|---|
| Game.log | **No scan data** (mass, resistance, instability, composition, quality). Useful for context only. | No open-source parser has a scan pattern: Bedrock `src/GameState.cpp`, SC Log Tracker (about 60 regexes), Nexus, SC Bridge Companion. Bedrock parses the log in depth, yet built five HUD glyph readers instead. | High that no tool uses it. Medium-high that the data is absent: nobody inspected a raw 4.10 log. |
| OCR of the scan panel | **Primary.** Every serious tool does this (Bedrock, Regolith OCR, longinart Mining Assistant, Nexus). | Source code of those tools | High |
| Manual entry | **Phase 1 and permanent fallback.** Works on phone and tablet. Manual values count as "Confirmed". | longinart `ObservedValue<T>` | High |
| Memory reading / Overwolf | Excluded (anti-cheat constraint). Overwolf has no Star Citizen game events. | Overwolf release notes | Low-medium |

### 1.2 Game.log side channel
Verified line formats, quoted in Bedrock `GameState.cpp` and SC Log Tracker. Confidence: high for 4.10, medium for 5.0.
- **Location.** `<ISO timestamp>` plus `Player has selected point … as their destination`, `Quantum Drive has arrived at final destination` and `Projected Start Location is …`. Use it to narrow the expected ores and to choose the ruleset (5.0 Nyx I uses v5 constants).
- **Current ship.** `releasing control token for 'MISC_Prospector_824000000606'` gives ship class and entity id. Use it to auto-select the loadout.
- **Gadget placement.** `… placed 'Mining_Gadget_SHIN_Sabir_<id>' … on entity 'MineableRock_AsteroidLegendary_Savrilium_<id>'` gives the gadget type and the rock's main ore. This is needed to divide the gadget back out (see 1.6).
- **Game version.** The header lines `Branch: sc-alpha-<ver>` and `FileVersion` pick the panel parser (4.10 vs 5.0) and the ruleset.
- **Other events.** `A Refinery Work Order has been Completed at <station>`.
- **How to read it.**
  - The file is `<install>\StarCitizen\LIVE\Game.log`; older logs are in `logbackups\`.
  - Open it read-only and shared.
  - Tail it: on attach, read at most the last 64 MB, then poll about every 2 s (Bedrock).
  - Logs can grow to about 1 GB per hour (MassivelyOP user report, low-medium).

### 1.3 Capture (Electron, Windows)
- **Game window mode.** The game must run **Borderless**. Exclusive fullscreen cannot be captured (Bedrock, longinart, Smart Citizen, citizen-assistant). High confidence.
- **Capture method.** Keep one live stream from Electron `desktopCapturer` with `setDisplayMediaRequestHandler` / `getDisplayMedia`, and grab frames from it.
  - Do not call `getSources` with large thumbnails in a loop.
  - Alternative: a native addon (`node-screenshots`, or a small DXGI helper in Rust/C++). The DXGI helper is needed if HDR tone-mapping becomes necessary.
  - Confidence: high for the API, inferred for performance.
- **Rate.** 2–3 Hz, only while `StarCitizen.exe` has focus, at below-normal priority (Bedrock: at most about 3/s around the crosshair).
- **HDR.** DXGI returns FP16 frames that must be tone-mapped. The game's own Print Screen can come out black with HDR on (Bedrock). High confidence.
- **Own overlay.** Exclude it with `BrowserWindow.setContentProtection(true)` (WDA_EXCLUDEFROMCAPTURE), or mask it out of the frame. Medium confidence.
- **Minimum resolution is 1080p.** Below that, the panel's horizontal rules are thinner than a pixel. At 1440p, digits are about 11 px tall (`SHAPE_DIGIT_H = 11`). High confidence.

### 1.4 Locating the panel
- **The panel is not at a fixed position.** It is anchored to the rock in 3D and slides with the view. It must be searched for, not cropped. High confidence (Bedrock).
- **Search heuristic (MVP).** Start from longinart's fixed region `x=0.64, y=0.41, w=0.18, h=0.20`, plus the composition block below it (total height about 0.40). Then try one step up, down, left and right. This was measured on 52 cockpit screenshots at 2560×1440. High confidence for the cockpit, but it is only a heuristic.
- **Structural search (later).**
  - Look for two long horizontal rules of equal width and equal left edge: one under "SCAN RESULTS", one over the composition bar.
  - Search by structure, never by colour, because the HUD colour follows the ship.
  - Normalise frames to 1080 lines.
  - After a hit, re-check only the last position ("glance", a few ms). Run a full search (about 0.1 s) every 1.5 s when nothing is found. (Bedrock)
- **Layout differs by ship, seat and patch** (Bedrock layout tables):
  - Prospector and MOLE pilot seat share one font.
  - The MOLE turret has about 1.54× larger, rounder digits and sheared rows (about 1.8 px per row).
  - The Golem has amber labels, is drawn in the world and scales 1.15–1.8×.
  - The Gatac Hyūn already uses the 5.0 lettering in 4.10.
  - The cockpit label layout changed in 4.10.3.
  - The parser must be selected per ship and seat; the Game.log control-token line helps here.

### 1.5 OCR engine and preprocessing
| Engine | Role | Notes |
|---|---|---|
| **PaddleOCR PP-OCRv4 recognition via `onnxruntime-node`** | **Primary** | Proven on this HUD by Bedrock and Regolith. Apache-2.0, about 10.8 MB.<br>Run **recognition only** on line crops you locate yourself: 50–100 ms per line on CPU with the game running (Bedrock measurement).<br>`@regolithco/ocr` (ISC) wraps det+rec in Node, but needs Node ≥22 <24 and has no 4.10 short labels and no quality column.<br>High confidence. |
| Windows.Media.Ocr (via a persistent .NET helper over stdin/stdout) | Alternative | Fast, no model to ship, no confidence values.<br>**Requires the en-US OCR language pack** (`Add-WindowsCapability -Online -Name "Language.OCR~~~en-US~0.0.1.0"`). This matters on German Windows. High confidence. |
| Template glyph matching (digits) | Phase 3 accuracy upgrade | Best per-digit accuracy (Bedrock, longinart, Smart Citizen). Needs labelled crops. |
| tesseract.js | Do not use live | Weakest on glowing 11 px digits. Bedrock keeps Tesseract out of its releases. |

**Known failure modes** (verified on real OCR output in Regolith test fixtures and Bedrock comments):
- The HUD font has a **slashed zero**, which reads as 8 "about as often as not": 12,560 becomes 12,568, 40 % becomes 48.
- Other confusions: 6↔8, 3↔2, M→N/H (`NASS`, `HASS`), O→0 (`COMP0SITI0N`). Colons and spaces get dropped (`RESISTANC36%`).

**Preprocessing that worked:**
- Normalise each channel.
- Upscale with cubic or Lanczos to about 120 px line height (×3 to ×4 at 1440p). Too much upscaling hurts: going to 240 px lost 10 points of accuracy.
- Try several contrast channels: `min(B,G,R)` (removes colour fringes), grayscale, and a learned colour axis.
- Use an unsharp mask against glow bleed.
- Add CLAHE only under night vision or the mining-lamp tint.
- **Avoid aggressive thresholding.** sc-ore-scanner: "aggressive thresholding destroyed digit strokes"; CLAHE also made its results worse.

### 1.6 Parsing and validation
**Panel order is fixed** (4.10, the game's English):

```
SCAN RESULTS / <ORE> (RAW|ORE) / MASS: <int> / RESISTANCE: <int>% / INSTABILITY: <d.dd>
[difficulty line on MOLE turret and 5.0] / COMPOSITION <d.dd> SCU / rows "<dd.dd>%  <ORE NAME>  <qqq>" ... / INERT MATERIALS 0
```

**Label variants to accept:**
- `MASS|NASS|HASS|HAS`, `RES|RESISTANCE`, `INST|INSTABILITY`, `COMP.|COMPOSITION`.
- Ice appears as `RAW ICE` or `ICE (RAW)`.
- The Golem abbreviates names, e.g. `HEPH (RAW)`.
- In 5.0, sizes below 1 SCU use an SI prefix: `754.38m SCU` = 0.75438.
- The same ore can appear on **two rows with different qualities**.
- Match ore names fuzzily: edit distance at most a third of the letters (Bedrock `snapOreName`). Spelling aliases include Quantainium/QUANTANIUM and Aluminium/Aluminum.

**Plausibility checks** (all verified in Bedrock `server/refinery/app.py judge_rock`, `RockScans.h`; high confidence):
1. Mass is an integer, resistance is 0–100 %, instability has 2 decimals, and SCU ≤ 59.3 (the largest ship rock is 59.22 SCU).
2. Shares sum to 98–100.5 %.
3. Each quality is one of its ore's **8 band values** (table in §3.4). Anything else is a misread.
4. Mass against volume:
   - `(mass+1)/(scu−0.01) ≥ 142.857 × 0.99`, otherwise the rock is "lighter than its volume".
   - `(mass−1)/(scu+0.01) ≤ 142.857 × ρmax(rockType) × 1.01`, otherwise it is "heavier than its parts".
5. **Discard the "not scanned yet" frame.** For 1–2 s (up to about 30 s) the panel shows the volume as the mass, with RES 0 and INST 0. Detect it with `ore≠Ice && res==0 && inst==0 && |mass − 142.857·SCU| ≤ max(1.5, 0.6 %·mass)`.
6. **Confirm over several frames.**
   - Numbers need 2 identical reads; composition needs 5 identical frames (longinart). Bedrock instead sums per-digit likelihoods over several looks and takes a median of about 5.
   - Show unconfirmed values as "uncertain". Only confirmed values feed the calculator.
   - Every field stays editable by the user.

**Values on the panel may already include modifiers.** This is critical; without it, modifiers are counted twice.
- **4.10, resistance colour.** White is the rock's own value. **Green or red already includes the seat's laser-head modifier.** Recover the rock's value with `own = printed / headFactor`, capped at 100. Bedrock uses the mean head factor on a MOLE. Medium-high confidence.
- **5.0.** The modifier is printed in front of the value (`RESISTANCE: +25%  88%`), and the value already includes it: `own = value / (1 + mod)`.
- **Gadget attached.** RES and INST are shown with the gadget applied (56 % reads 28 % under a Sabir). Divide by `(1 + g/100)`. Game.log tells you a gadget was placed. Medium confidence.

### 1.7 Phased plan (my recommendation, combining verified pieces)
1. **Phase 1.** Manual entry form on web, phone and tablet, plus the calculator. Fields: mass, RES, INST, SCU, rows of % / ore / quality, and a "resistance already modified?" toggle.
2. **Phase 2.** Screenshot import (hotkey, paste or upload; Bedrock uses Ctrl+Alt+S). Run OCR on the still image and confirm in a form. Save each crop with its OCR text as a labelled test set from the org's own ships and screens (Bedrock keeps `panel_*.png/.txt`).
3. **Phase 3.** Live auto-scan in the Electron app: capture, panel search, OCR, confirmation. Results are pushed to the backend so the phone or tablet shows them.

### 1.8 Anti-cheat
- **Verified:** every tool reviewed uses only OS screen capture (DXGI, WGC or GDI), read-only Game.log and its own windows. No memory access, injection, DX hooks or input. None reports bans.
- **Not found:** any official CIG or Spectrum statement on OCR overlays. Treat this as unconfirmed. Medium confidence.
- **Keep optional:** writing `global.ini`, and global hotkeys.
- **Never:** input automation.

---

## 2. Calculation model

### 2.1 Physics: a charge balance, not an HP pool (high confidence)
The rock's charge bar fills with the effective laser power and drains in proportion to mass. The constants come from `miningglobalparamsship.xml`, verbatim from the datamine [S4: x3nnnonn/StarCitizenDiff]: `decayPerMass 0.2`, `powerCapacityPerMass 10`, `cSCUPerVolume 0.7`, `optimalWindowSize 0.1`, `optimalWindowMaxSize 0.5`, `defaultVolume 5122.499`, among others.
- **Gain per second** = `(1−R_eff)·Σ(E_i·throttle_i·falloff_i) / (mass·10)`.
- **Decay per second** = 0.02 of the bar.
- The bar holds steady when through-power = `0.2 × mass`.
- Every tool reviewed uses this; the "0.2", "÷5" and "×5" constants are all `decayPerMass`.
- Bedrock validated it on 9 rocks at 0 % resistance, within 2.2 percentage points (0.19 and 0.21 fit worse).

**Ruleset constants:**

| Ruleset | decayPerMass | cSCUPerVolume | kg/SCU at ρ=1 | Confidence |
|---|---|---|---|---|
| 4.10 ship rocks | 0.2 | 0.7 | 142.857 | High (game file) |
| 5.0 PTU, Nyx I `_v5` rocks | 1.45 | 7.61 | 13.141 | Medium (Bedrock: 25 rocks within 2 %; v5 XML not fetched) |
| FPS / ground vehicle | `powerCapacityPerMass` 5 / 4; FPS `resistanceCurveFactor 0.33` | | | Out of scope for v1 (S0 heads are on another scale) |

### 2.2 Formulas
```
needs          = decayPerMass × mass                                      // e.g. 0.2 × 4627 = 925.4
P_i            = DamageEnergy_i                                            // laser "PowerTransfer"
                 × Π passiveModule.damageMultiplier (fireActionIndex 0)    // multiplicative
                 × Π activeModule.damageMultiplier (if fired)
                 × (1 + crafted_i/100)                                     // crafted Impact Force, ×0.64..×1.44, applied last
                 × falloff_i(d)                                            // 1 up to fullDamageRange, linear to 0 at zeroDamageRange
M_i            = (1 + laser.res/100) × Π(1 + module.res/100)               // = HUD "RESISTANCE"/100; lower is better
R_own          = rock's own resistance (after removing head/gadget pre-modification, §1.6)
R_eff_i        = clamp(R_own × (1 + gadget.res/100) × M_i, 0, 1)
through_i      = P_i × (1 − R_eff_i ^ k)          // k = 1 (linear, most tools) or 1.21 (Bedrock fit), CONFIGURABLE
share_i        = needs / through_i                // fraction of full throttle that holds the bar steady
holdPct_i      = 100 × share_i ;  risePct = holdPct × 1.08 (Bedrock "toRise")
capable solo   = share_i ≤ 1 (Bedrock edge 1.05)  AND  share_i ≥ throttleMin_i  (else "overpowered": back off / falloff)
comfortable    = share ≤ 0.90 ; else "charge will rise slowly"
maxMass_i      = through_i / decayPerMass         // largest rock of this resistance the head can break
display band   = instability > 1 ? [hold−4, hold+4] : [hold]
```

**Where the formulas come from:**
- Bedrock `include/MiningAdvice.h` (`BREAK_DECAY_PER_MASS 0.2`, `BREAK_EDGE 1.05`, `BREAK_COMFORTABLE 0.90`, `RESISTANCE_CURVE 1.21`, `throttleFor()`).
- mort13 `js/calculations.js` (`c_mass = 0.2`, linear).
- sc-holotable `crates/sc-mining` (`max_mass = (1−R)·E/decayPerMass`).

**Stacking (high confidence for 4.10):**
- Power, resistance and window are **multiplicative**.
- HUD proof: Helix I + Focus III + Rieger-C3 shows FRACTURE PWR **119** (= 0.95 × 1.25) and WINDOW SIZE **83** (= 0.60 × 1.40 × 0.99). Additive stacking would give 120 and 99.
- **Contradiction:** Regolith (comment of Feb 2025, 4.0.1: "modules stack again", additive), starvein, SC-Bridge and SCMDB's default model all add. Treat these as outdated for 4.10.

**Instability:**
- Bedrock adds the laser and module percentages and applies the gadget multiplicatively.
- sc-holotable multiplies everything.
- The difference is small (medium confidence).
- **Instability does not change the power requirement.** It makes the bar surge or wander, so show the result as a band.

**Active modules** (medium confidence):
- Only one interrupting active module runs at a time (`canInterrupt=1, isInterruptible=1`).
- **Surge** (`0/0`) runs alongside others, even a second Surge. A community check fits: 2× Surge on a Helix I breaks about 44,000 kg = 3900 × 1.5² / 0.2. One MOLE check contradicts this.
- Show "with Surge" and "without Surge" separately, as Bedrock does.

**Gadgets:**
- They attach to the **rock**, one per rock; more "can result in a catastrophic explosion".
- They scale the rock's own figures: `R × (1 + g/100)`, `INST × (1 + g/100)`.
- Example: BoreMax −70 % gives 64.16 → 19.25, which matches the screenshot's "64.2 → 19.2". High confidence.

### 2.3 Multiple lasers (MOLE, several ships) – unresolved, make it configurable
- **Agreed:** through-power from all heads on a rock **adds up**.
- **Disputed:** how resistance works with several heads.
  - **Per head (Bedrock):** each head applies only its own `M_i`, then `Σ through_i`. This is the more conservative mode.
  - **Product (mort13, sc-holotable, "client code"):** the rock's resistance is multiplied by *every* hitting head's factor (3× Helix II gives ×0.343), and the power is summed.
  - No published measurement separates the two. Confidence that either is right: low-medium.
- **mort13 bug (inferred):** it folds the gadget into each laser's modifier and multiplies across lasers, so the gadget counts N times. Do not copy this.
- **Crew logic (Bedrock `rockVerdict`, `src/MinerGUI.cpp` L7720ff):**
  1. **Per head:** compute `share_i`. Heads with `throttleMin ≤ share ≤ 1.05` can hold the rock alone.
  2. **Solo result:** rank those heads by `window × (0.5 + 0.5·max(0, 1 − |share−0.6|/0.6))`, which prefers a wide window and a throttle near 60 %. Output **"CAPABLE SOLO – <LEFT/MIDDLE/RIGHT> <laser>"**.
  3. **All too strong:** if every capable head would need less than its throttle minimum, output **"MIN LASER POWER AT OPTIMAL RANGE – HIGH"** plus a back-off distance. The target throttle is `throttleMin + 0.25`, clamped to 35–60 %; the distance comes from inverting the linear falloff.
  4. **Crew needed:** otherwise add heads strongest first until `Σthrough ≥ needs/0.9`. Output **"N LASERS REQUIRED" / "ALL 3 LASERS REQUIRED"**.
  5. **Impossible:** otherwise **"LASER(S) CANNOT BREAK DEPOSIT"**, with required power `0.2·mass` and available power `Σ`.
  6. **Informational line:** "All 3 lasers together at approximately X % each" = `needs / Σthrough`, shown with ±4.
- **Instability with several lasers** (sc-holotable, "owner = ship" is inferred): two lasers from one ship halve the wave; two ships on one rock double it. Low-medium confidence. Not needed for v1.

### 2.4 Gadget advice (Bedrock `advise()`; thresholds are author "first estimates")
- **Gadget required.** If the share without a gadget is above 1.05, look for a resistance gadget that brings it to ≤ 1.05: "Required – … with it approximately X %". If none does: "NO GADGET CAN HELP".
- **Gadget recommended.** If the share is between 0.90 and 1.05 and a gadget brings it to ≤ 0.90: "Recommended – Laser power A → B %".
- **Gadget optional.** Otherwise:
  - INST ≥ 5: **BoreMax**.
  - Window < 70: Waveshift.
  - Otherwise OptiMax.
  - The line reads "Optional: <name>, Instability a → b".
- **Side effects.** Show each gadget's side effects, e.g. BoreMax adds +10 % resistance (56 → 61.6 %).

### 2.5 Worked check against the user's screenshot (verified arithmetic)
**Inputs:** Bexalite, 4,627 kg, RES 56 % (white), INST 64.16. MOLE with Helix II / Hofstede-S2 / Helix II, stock.
- **Needs** = 925.4.
- **Hofstede-S2:** P = 4060, M = 0.70, `(0.392)^1.21 = 0.3221`, so through = 2752 and share = **33.6 % → "30–38 %"**. This matches exactly.
  - The linear model gives 37.5 % instead.
- **Helix II alone** would need 27.7 %, which is below its 30 % minimum, so it does not count as "holding alone". The Hofstede is picked as MIDDLE solo because it has the widest window (+60).
- **BoreMax:** 64.16 × 0.30 = 19.25 → "19.2".
- **Not fully reproduced:** "All 3 lasers together approximately 4–12 %".
  - Bedrock's per-head model with stock heads gives 9.8 %, which would display as 6–14 %.
  - mort13's product model happens to give 8.2 %.
  - Inference: the screenshot's Helix IIs carried modules or crafting. Either way the value is below the Helix II minimum, so the line is informational only.

### 2.6 Presentation (mirror Bedrock)
- **Header:** `<mass> kg <ORE (RAW)>`, `RES <n> %`, `INST <n.nn>`, `<scu> SCU`.
- **Per-ore table:** % / SCU / quality, with the inert line greyed.
- **Verdict:** CAPABLE SOLO / N LASERS REQUIRED / CANNOT BREAK / MIN POWER HIGH.
- **Recommended head** and position.
- **Hold-power band** ("30–38 % laser power will hold charge steady") and the all-lasers line.
- **Gadget advice** with its before → after effect.
- **Ship / loadout summary.**
- **Uncertainty labels:** show which resistance model and multi-laser mode were used, and offer a toggle to compare linear with 1.21.

### 2.7 Out of scope or low confidence for v1
- **Optimal window and fracture pools.** Window size `(1 − 0.75·T) × 0.1`; about 20 s inside the window to fracture; a danger pool fills above the window and leads to a catastrophic fracture. Source: sc-holotable only, medium confidence. Can be shown as a qualitative hint later.
- **Range falloff shape.** Linear between full and zero range; this is not in the game files. Bedrock has two matching turret measurements. Medium confidence.
- **Quantainium decay or explosion timer in 4.x.** Unknown (low confidence). Do not hard-code one.

---

## 3. Equipment and ore data

### 3.1 Sources
| Source | Use | Notes |
|---|---|---|
| **scunpacked-data** (github.com/StarCitizenWiki/scunpacked-data, generated with octfx/ScDataDumper) | **Primary for stats** | Each commit is named after the LIVE build (latest `3cc8072` = "4.10.3-LIVE.13165946", 2026-11-21). Raw files come from `raw.githubusercontent.com/StarCitizenWiki/scunpacked-data/master/items/<file>.json`. No key needed. No PTU branch. **No LICENSE file**, so it relies on the usual fan-tool tolerance (medium). High confidence on content. |
| **Bedrock `include/MiningHardware.h`, `MiningAdvice.h`, `MiningLocations.h`, `server/refinery/app.py`** | **Cross-check / unit-test oracle**; ore densities, quality bands, rock parts, element physics | Generated from Data.p4k. All values agree with scunpacked. GPL-3.0 code: take the numbers (game data), not the code. |
| **UEX API 2.0** (`api.uexcorp.space/2.0` or `api.uexcorp.uk/2.0`) | **Prices and shop locations only** | Endpoints `commodities_prices_all`, `terminals`, `items_prices?id_category=` (28 = gadgets, 29 = heads, 30 = modules, medium). Bearer app token, about 60 requests per minute. "Powered by UEX" badge expected. **Stats are stale**: Helix II "1020–4080" is the pre-4.9 text (medium; seen in mort13's snapshot only). |
| Star Citizen Wiki API | Optional alternative | Built on scunpacked; 60 requests per minute; no commercial use (medium; host was unreachable). |
| RegolithCo-Common (MIT) | Type model reference only | Data is stale (Lancet MH1 2520 vs 3120). The project ended operations (goodbye post dated 2026-03-10). |
| Local Data.p4k parsing | Possible phase 3 | Instant patch-day and PTU data; file read only, compatible with anti-cheat. Needs a p4k and DataCore parser. |

**scunpacked pitfalls** (verified):
- Read the **`Raw`** blocks, not `stdItem`.
- `stdItem.MiningLaser.Modifiers.AllChargeRates` merely repeats the inert filter value.
- `stdItem.MiningModule.Modifiers.DamageMultiplier` mixes the fracture beam (`fireActionIndex 0`) with the extraction beam (`1`). As a result FLTR-XL, Vaux-C3 and Forel look wrong, and the fracture factors of Deluge, Clearcut and Overrun are missing.
- `Description` and `DescriptionData` still show **pre-4.9 power values**. 4.9.0 raised ship laser power by about 20 %, e.g. Helix II 4080 → 4930 and Hofstede-S2 3360 → 4060 (verified by diffing commits).

### 3.2 Update strategy per patch
1. **Fetch.** A server-side build script pulls about 50 JSON files (lasers, modules, gadgets, mining ships, `resources/resources.json`) **pinned to a commit SHA**, records the build string, and writes `mining-equipment.<build>.json`.
2. **Test.** Unit tests compare against Bedrock's table values: Helix II 4930 / min 0.30 / −30 % resistance, Hofstede-S2 4060 / 0.10 / +60 % window, Surge ×1.5 power / −15.5 % resistance, and so on.
3. **Watch for new builds.** Poll `GET https://api.github.com/repos/StarCitizenWiki/scunpacked-data/commits/master` daily. If the commit message names a new build, rebuild, test and publish to clients. Keep the previous dataset selectable.
4. **Ruleset per patch.** Version `decayPerMass`, `cSCUPerVolume` and the resistance exponent separately (5.0 `_v5` rocks per location). Densities and quality bands come from Bedrock's generated tables until a 4.10 resources parser exists.
5. **Admin overrides.** Allow manual overrides for hotfixes, e.g. OptiMax resistance: the record says −25, while the description text, UEX and Regolith say −30. Use −25.

### 3.3 Data model
```ts
Ruleset   { id, gameBuild, decayPerMass, cSCUPerVolume, kgPerScuAtDensity1, maxRockScu,
            resistanceExponent /*1 | 1.21*/, multiLaserMode /*'perHead'|'product'*/, edge 1.05, comfortable 0.90, swayThreshold 1, sway 4 }
Ship      { id /*ClassName e.g. ARGO_MOLE*/, name, heads:[{port, position:'LEFT'|'MIDDLE'|'RIGHT'|'FRONT', size, stockLaser, editable, manned}], oreScu }
Laser     { id, name, size, power /*DamageEnergy ElectricArc*/, throttleMin, extraction, rangeFull, rangeZero,
            mods:{window, rate, resistance, instability}, inertFilter, slots, requiredTags[] }
Module    { id, name, active, power /*fireActionIndex 0*/, extractionFactor /*index 1*/,
            mods:{window, rate, resistance, instability, inertFilter, shatter, catastrophic, additive?},
            uses, durationS, canInterrupt, isInterruptible, craftOnly }
Gadget    { id, name, mods:{instability, window, rate, resistance, cluster} }   // attaches to rock, max 1
Ore       { id /*e.g. bexalite_raw*/, displayNames[], aliases[], form:'RAW'|'ORE', rarity, signature,
            density /*measured*/, elementInstability, elementResistance, explosion, cluster,
            qualityBands:number[8], sideOres[], maxRockDensity }
UserLoadout { shipId, heads:[{laserId, moduleIds[], craftedPowerPct}], activeModulesFired[], gadgetId?, rangeM? }
Scan      { source:'ocr'|'manual'|'screenshot', ts, ore, mass, resPrinted, resColor:'white'|'green'|'red'|null,
            resModifierPrinted?, inst, scu, parts:[{ore|null, pct, quality, scu}], gadgetAttached?, fieldStatus{...:'missing'|'uncertain'|'confirmed'} }
```

**Ships in 4.10.3** (scunpacked `ships/*.json`, high confidence):

| Ship | Heads | Head size | Stock head | Module slots | Ore capacity | Notes |
|---|---|---|---|---|---|---|
| Prospector | 1 | S1 | Arbor MH1 | 1 | 32 SCU | |
| MOLE | 3 turrets | S2 | Arbor MH2 ×3 | 2 each | 96 SCU | The pilot seat has no laser |
| Golem | 1 | S1 | Pitman | 2 | 32 SCU | The Pitman is Golem-only |
| Gatac Hyūn | 1 arm | S1 | Arbor MH1 | 1 | 32 SCU | |
| ROC / ROC-DS / ATLS GEO | | S0 | | | | Another scale; out of scope |

**Laser heads in 4.10.3** (unchanged since 4.9.0 except for new items; full table in the equipment report):

| Head | Power | Min throttle | Resistance % | Window % |
|---|---|---|---|---|
| Helix II | 4930 | 0.30 | −30 | −40 |
| Hofstede-S2 | 4060 | 0.10 | −30 | +60 |
| Klein-S2 | 4350 | 0.20 | −45 | |
| Arbor MH2 | 2900 | 0.05 | +25 | |

**New in 4.10.0** (craft-only): Clearcut, Deluge and Overrun modules, plus an unfitted Hyūn head.

### 3.4 Ore, SCU and quality
**SCU:**
- 4.10: `SCU = volume × 0.7 / 100` (142.857 m³ per SCU) and `mass = volume × Σ(share·ρ)`, with inert at ρ = 1.0. Shares are **volume shares**.
- **Read SCU from the panel.** Per-ore SCU = `pct/100 × SCU`.
- Fallback only: `SCU = mass / (142.857 × Σ share·ρ)`.
- Check against the example: per-ore SCU gives Bexalite 0.41 and Borase 0.24, which match the screenshot. Mass predicted from SCU is 4,654 vs 4,627 shown (0.6 % off). Instability of the TIN test rock reproduces exactly (3.52).
- High confidence.
- **Contradiction:** the mechanics report calls Regolith's `FUDGE_FACTOR 33.333` "consistent" with 142.857. The ores report applied it to the example and gets 23.8 SCU vs 5.54, about 4.29× off. Use Bedrock's constant; do not reuse Regolith's.

**Densities** (Bedrock `MiningLocations.h` `ORE_DENSITIES`, 26 ores):
- Values include Quantainium 20.46, Bexalite 6.97, Gold 19.46, Borase 4.2, Savrilium 17.59, Ice 1.0.
- Several are **measured** on 501 rocks and differ 4–8 % from scmdb's export: Gold, Tin, Quartz, Silicon, Aslarite. Medium-high confidence.
- **Diamond is not a 4.10 ship ore.**

**Quality** (introduced 4.7.0; predefined spawn values since 4.8):
- Generation: roll a normal distribution (min 501, max 1000, stddev by rarity 143–203), multiply by the part's `qualityScale` (1 / 0.789 / 0.49), then quantize into 8 bands with edges `0,400,600,700,800,900,950,999`. The value shown is the ore's own `mappedValue`.
- Example bands: Bexalite `302 597 632 756 875 941 959 1000`; Gold `264 553 644 …`; Borase `359 584 676 …`.
- Source: `ORE_BANDS` in `MiningHardware.h`. High confidence.
- **Rock make-up:**
  - a small main part at scale 1 (the valuable line, mostly band 1–3);
  - a large bulk part of the same ore at 0.49 (about 90–97 % in the lowest band);
  - 0–2 side ores at 0.789 (side-ore table per rock type in the ores report);
  - the rest inert.
- **What quality affects:**
  - **Crafting:** 500 is shop-equivalent, 1000 is the full bonus (high confidence).
  - **Refining:** quality carries through (high confidence).
  - **Terminal sell price:** **no evidence** that quality changes it (medium). It matters on UEX player marketplace listings.
  - Bedrock's grade letters are not shown in-game: S ≥ 950, A ≥ 900, B ≥ 800, C ≥ 700, D ≥ 600, E ≥ 400, F below.
- **Value per rock:** SCU excluding inert × live UEX sell price. The only 4.10 price list found (timesaver.gg) is low confidence and includes Diamond. Do not hard-code prices.

---

## 4. Risks, contradictions and open questions

### 4.1 Decisions for the org leader
1. **Default resistance model.**
   - Option A: Bedrock's `1 − R_eff^1.21`. It matches the reference screenshot, but is fitted on only 7 rocks; refits range 1.16–1.27.
   - Option B: the linear `1 − R_eff` used by most tools. sc-holotable calls it client-derived; Bedrock says it over-asks by up to about 10 points.
   - Recommendation: default to Bedrock, offer a toggle, and calibrate with org measurements.
2. **Default multi-laser mode:** per-head sum (Bedrock, conservative) or product (mort13, sc-holotable).
3. **Licensing.**
   - Bedrock is GPL-3.0. Reimplementing its formulas and taking game-data numbers is fine. Copying code makes the distributed Electron app GPL; handing builds to org members likely counts as distribution (inference, not legal advice).
   - scunpacked-data has no licence.
   - UEX requires a token and the badge.
   - Decide whether to reimplement everything or to accept the GPL.
4. **Scope of v1.** Ships and seats (Prospector, MOLE turret, Golem, Hyūn), whether 5.0 is supported now or later, and whether live OCR is in v1 or only manual entry plus screenshot import.
5. **OCR engine packaging.** Ship the about 11 MB PaddleOCR ONNX model (no OS dependency), or use Windows OCR (members on German Windows must install the en-US OCR pack).
6. **Player setup requirements.** Borderless mode, at least 1080p, HDR on or off. Also whether members use a community `global.ini` translation: German labels would break keyword parsing (inference, medium), and the short `RES:/INST:` labels may come from such packs.
7. **Anti-cheat risk acceptance.** There is no official CIG statement on OCR tools; the community practice is screen capture plus log reading only.
8. **Phone and tablet role.** Manual input only, or live mirroring of desktop OCR results through the backend.

### 4.2 Tests to run in-game (cheap, high value)
1. `grep -iE "mass|resist|instab|scan|mineable" Game.log` after several scans, to confirm that **no scan lines** exist in 4.10.3.
2. **Resistance colour by seat.** Prospector cockpit, MOLE pilot seat vs turret, Golem, Hyūn: when is the value white vs green/red, and does the printed value equal own × head factor?
3. **Gadget effect on the panel.** Before and after placing a Sabir or BoreMax: is RES/INST shown modified?
4. **Hold-throttle measurements.** Rocks at 0 %, about 30 % and about 55 % resistance, using the "bar stands still" throttle with a known loadout. Use these to settle the resistance exponent (1.0 vs 1.21); record each rock 3–4 times, since instability causes noise.
5. **Multi-laser resistance.** Two MOLE heads on one rock, compared against per-head vs product predictions.
6. **Surge.** A second Surge stacking on a MOLE seat.
7. **Range falloff.** Linear between optimal and maximum range?
8. **Label and layout variants on 4.10.3,** especially after the 4.10.3 cockpit label change; distance needed for quality to show; whether the "not scanned yet" frame appears.
9. **OCR accuracy on org hardware** at 1080p, 1440p and 4K, ultrawide, HDR, different FOV.

### 4.3 Contradictions between the reports and sources
- **Stacking.** Multiplicative (Bedrock, 4.10 HUD proof) vs additive (Regolith 4.0.1 comment, starvein, SC-Bridge, SCMDB default). Multiplicative wins for 4.10.
- **Instability stacking.** Additive laser and modules (Bedrock) vs multiplicative (sc-holotable). Minor.
- **Multi-laser resistance.** Per head vs product. Unresolved.
- **Resistance curve.** Exponent 1.21 vs linear. Unresolved. Note that `resistanceCurveFactor 0.6` in the game file belongs to the composition blend, not this curve.
- **Regolith SCU factor.** "Consistent" (mechanics report) vs "4.29× off" (ores report, by computation). Use 142.857.
- **OptiMax resistance.** −25 (game record) vs −30 (description, UEX, Regolith).
- **Ore densities.** Bedrock-measured vs scmdb export, 4–8 % apart for 5 ores.
- **Short labels (`RES:`/`INST:`).** One report calls them a ship or seat panel variant; the other attributes them to a community language pack. Accept both forms in the parser.
- **Mass unit.** HUD and Bedrock say kg, sc-holotable says tonnes. This does not affect the results, because the constants are calibrated to the HUD number.

### 4.4 Technical risks
- **Patch changes.** The 5.0 panel and constants differ (decayPerMass ×7.25; a different panel). Every constant needs versioning.
- **OCR misreads** (0↔8) silently corrupt the verdict. Mitigations: multi-frame confirmation, plausibility checks, uncertain-state UI, manual override.
- **Double-counting** of head or gadget modifiers already in the printed values. This needs colour detection and Game.log gadget tracking.
- **Data source availability.** scunpacked depends on one community maintainer. Fallbacks: Bedrock tables, or your own p4k parser.
- **Single-author measurements.** The 1.21 exponent, crafted range, Surge stacking, linear falloff and 5.0 constants all rest on Bedrock alone. The pool and window timings rest on sc-holotable alone.
- **Unverified items** (search snippets only): RSI patch notes, wiki pages, UEX live data and terms. Allow those hosts in the research environment to verify them.


---

# In-game observations (org test, 2026-11-26, patch 4.10.3)

Source: screenshot of a real scan (`test/fixtures/scan-panel/titanium-458kg.png`) and the org leader's report.

- **MASS is always white** and never changes.
- **RESISTANCE is white for the rock's own value and turns green or red when the laser setup changes it** (green = better, red = worse, e.g. with a Helix). This confirms claim 4 for the Prospector.
- **INSTABILITY behaves the same way** (white = own value, green/red = changed by the laser). The research had assumed only resistance is coloured, so this is new. The calculator must also divide the laser factor back out of a coloured instability value.
- **The difficulty bar ("EASY") appears in 4.10.3** in this ship. The research expected it only on the MOLE turret and in 5.0. The OCR parser must accept it as an optional line.
- **SCU below 1 uses an SI prefix in 4.10.3** (`901.80m SCU` = 0.9018 SCU). The research expected this only in 5.0.
- **Composition matches the expected rock make-up:**
  - main part of titanium (10.11 %, quality 516)
  - a large bulk part of the same ore at low quality (53.53 %, quality 295)
  - two side ores (agricium 588, aslarite 575)
  - inert materials (29.47 %, quality 0)
  - The shares add up to 99.97 %.
- **Mass and volume:** 458 kg / 0.9018 SCU = 508 kg per SCU, which means an average density of 3.56 × 142.857. That is plausible for titanium plus inert material.
- **Panel language is English.**

## Follow-up answers (org leader, 2026-11-26)

- **When the colour appears:** right after the scan all numbers are white for a moment. Then RESISTANCE and INSTABILITY turn green or red as soon as the scan is complete. The normal reading in a Prospector is therefore the coloured value, which includes the laser. This matches the calculator's model.
- **Gadgets:** as soon as a gadget is attached, the displayed values include it (coloured). This also matches the calculator's model.
- **Titanium fixture (458 kg):** taken with a **Helix I** and an **active Stampede** module.
  - Resistance 14 % green fits: Helix I is −30 %, so the rock's own value is 20 %.
  - Instability 0.85 **red** does **not** fit the game data. Stampede is −10 % instability and Helix I is 0 %, so green would be expected. Open hypotheses:
    1. Red on instability means something else, e.g. a danger threshold.
    2. The colour came from something other than Stampede.
    3. The Stampede data is wrong.
  - New insight: a **running active module is included in the displayed values**. The calculator currently assumes only laser and passive modules (plus gadget). It needs an input for "active module running during the scan"; later the OCR can read the module panel.
  - Planned in-game test: same rock, Helix I, scan without Stampede active, then with Stampede active, and record colour and value of both stats.

## Full-screen HUD reference (org leader, 2026-11-26)

File: `test/fixtures/hud/prospector-helix1-20pct.webp` with its values in the `.json` next to it. Prospector, Helix I with 2× Rieger-C3, laser power 20 %, not firing, rock at 89 m, no gadget.

- **Colour rule refined:** with the laser not on the rock and no gadget attached, RES and INST stay **white**, because they show the rock's own values. They turn coloured once the laser is on the rock or a gadget is attached.
- **Multiplicative stacking confirmed in game:** the laser panel shows FRACTURE PWR **156** (1.25 × 1.25 × 100 = 156.25) and WINDOW SIZE **59** (60 × 0.99 × 0.99 = 58.8). Additive stacking would give 150 and 58.
- **Short labels in the Prospector:** `RESULTS`, `MASS:`, `RES:`, `INST:`, `COMP.`, with abbreviated ore names (`HEPH (RAW)`). The titanium screenshot used the long labels (`SCAN RESULTS`, `RESISTANCE:`, `INSTABILITY:`, `COMPOSITION`). The OCR must accept both forms.
- **Other HUD elements to keep clear of in the overlay:**
  - mining module list at left centre (name, PASSIVE/ACTIVE and effects)
  - laser panel at bottom left
  - cargo at bottom right
  - key hints at the very bottom right (FIRE, LASER POWER, LASER TYPE, OPERATOR MD.)

## Laser power arc measured (1920×1080, Prospector)

From `test/fixtures/hud/prospector-helix1-100pct.webp`; the values are in `test/fixtures/hud/power-arc-1920x1080.json`.

- **What the right-hand arc group contains:**
  - the thin yellow line is the rock's **charge**, with the OPTIMAL (green) and OVERCHARGE (red) blocks at the top;
  - the grey track outside it is the **laser power**, filled green from the bottom ("CHARGE LEVEL") to the top (below "LASER IN").
- **Geometry:** the power track is a clean circular arc. Centre (1061.6, 607.2), radius 209.5 px, mean deviation 1.2 px. 0 % sits at 49.1° and 100 % at 11.2°, so the arc spans about 38° (about 140 px of arc length, about 1.4 px per percent).
- **Check:** in the 20 % screenshot the fill ends at about 16.3 % of the arc. In the 50 % screenshot (a different rock, `prospector-helix1-50pct.webp`) it ends at about 47.9 %. The 2–4 % (3–5 px) offset comes from the dashed fill pattern. The **linear mapping is confirmed**. The HUD was in exactly the same place on the second rock.
- **Field observation:** the first rock **exploded at 50 % power** (overcharge). The org leader reports that **even 20 % was too strong**. This matches the calculator's prediction of "laser too strong": only about 10 % is needed with 2× Rieger-C3, and the Helix I minimum is 20 %.
- **Distance (corrected):** the number under the ore name (89.0 m / 51.1 m / 54.7 m) is **not** the laser distance, probably the distance to the rock's centre. The laser distance is the marker on the **left LASER RANGE arc**:
  - 76 m in the 20 % shot (not firing)
  - 38 m in the 100 % shot
  - 42 m in the 50 % shot
  The org leader confirms they were never further than 45 m while firing. The OCR must read the distance from that arc.
- **Range falloff matters:** at 38 m and 42 m the Helix I is in its falloff zone (full power up to 15 m, zero at 45 m). If the falloff is linear, only about 23 % and 10 % of the power arrive. The calculator currently assumes full power (distance within the optimal range). Reading the distance (OCR) and including the falloff is a candidate for stage 3, and the falloff shape is still unverified.
- **Proof of concept:** ticks and a band drawn at these coordinates sit cleanly next to the power track. The marker "here is roughly the neutral point" is therefore feasible.

---

# Appendix: Adversarial verification of load-bearing claims

## Claim 1: UNCERTAIN

**Claim:** Game.log in 4.10.x contains no rock scan figures (mass, resistance, instability, composition, quality). It contains only context: location, ship control token, gadget placement with rock entity class, game version. Rock data must come from OCR of the SCAN RESULTS panel or manual entry.

**Why it matters:** This decides the whole acquisition architecture. If a scan log line existed, the OCR pipeline (capture, panel search, ONNX model, validation) would be unnecessary. If the log lines we rely on for context changed, auto-selecting the ship and gadget would break.

**Result after check:** The first half is well supported: no tool or corpus study I could find shows mass, resistance, instability, composition or quality in Game.log, in any 4.10.x build or in PTU 5.0. Rock figures must come from OCR of the SCAN RESULTS panel or from manual entry.

The context half needs correcting:

1. **Gadget placement.** The `<[ActorState] Place> ... placed 'Mining_Gadget_<X>_<id>' on entity 'MineableRock_<Type>_<Mineral>_<id>'` line exists in 4.10.0 to 4.10.200. The 293-log sc-telemetry catalog (updated 2026-11-21) reports it absent in 4.10.201 and PTU 5.0, though that sample is small. Treat it as optional; the gadget may need manual or OCR selection.
2. **Ship.** The control-token line only marks leaving the seat (`ClearDriver ... releasing control token for '<ship_class>_<id>'`); there is no enter line. The current ship has to be worked out from the quantum-target ItemNavigation lines and from `You have joined channel '<Ship> : <owner>'`.
3. **Rock class.** There is an extra context line, `Entity : 'MineableRock_<Type>_<Mineral>_<id> - Class(...)'`. It gives the rock class and mineral of rocks streamed in nearby, with no figures.
4. **Version.** Read it from `@env_session 'pub-sc-alpha-4100-<build>'` or from the header `Build(<n>)` / `Branch:` lines, not from FileVersion.

<details><summary>Evidence</summary>

## Verdict: the main point holds, but the context half of the claim is partly wrong

I read every source below myself on 2026-11-25. I did not grep a raw 4.10 Game.log myself. The only Game.log I found in a repo, NexusApp/Data/demo/Game.log, is a synthetic 39-line demo with no mining lines.

### 1. "Game.log has no rock scan figures": strongly supported, nothing contradicts it (confidence medium-high)

- **sc-telemetry Game.log event catalog** (https://raw.githubusercontent.com/voidput/sc-telemetry/HEAD/docs/telemetry/gamelog-catalog.md, updated 2026-11-21). This is an independent primary source I had not been given.
  - It scanned about 293 real Game.log files (6.06M lines). The builds run from 12545750 (4.10.0-hotfix) through 13220821 ("4.10.201 LIVE (current)") plus PTU 5.0.201 and 5.0.202.
  - Its section "Gaps: what the log cannot tell you" lists under Targets: "Locked or selected target, contacts, radar, ping and scan results". Under Economy it lists "mining yield; refinery jobs".
  - The only mining-rock line it catalogues is `Entity : 'MineableRock_<Type>_<Mineral>_<id> - Class(...)'`. It calls this "Mineable rock streamed in (VFX debug). Not a yield." (6,414 lines in 72 files, LIVE).
  - Inference: that line gives the rock class and mineral name only. It has no mass, resistance, instability, percentages or quality.
- **Bedrock** (https://github.com/SC-Ravaxx/Bedrock; I made a shallow clone of commit e5c96ac, dated 2026-11-22; it targets "Star Citizen 4.10.3").
  - The README says "Bedrock reads the mining scanner off your screen…". It also says Game.log is used "for places, trades, contracts and blueprints".
  - src/PanelKeep.cpp is OCR'd off the SCAN RESULTS panel, citing "17 November 2026, LIVE 4.10.3".
  - src/LoadoutReader.cpp reads the ship loadout off the HUD.
  - GameState.cpp parses no scan figures. Its comments mention replaying 600 logs.
- **NexusApp** (https://github.com/T3SoD/NexusApp, cloned, last commit 2026-11-01). Rock signatures are read via screen "auto-scan" ("reads rock signatures straight off your screen through the magenta box"). Its Game.log tail feeds blueprints, hauling, shards, location and trading only.
- **sc-log-tracker** (https://raw.githubusercontent.com/DefaultHahn/sc-log-tracker/main/sc_log_tracker.py). Its only mining event is "Mining gadget placed", taken from PLACE_RE `StatePlace::DoPlace] '…' placed '…'`.
- **rockhound** (https://raw.githubusercontent.com/Averus89/rockhound/HEAD/DEVLOG.md). Location detection is still manual: "Automatic detection needs a signal from the game (Game.log or the HUD), still to be found". It reads signatures by template matching and OCR on the screen.
- Web searches found no source quoting a Game.log line with resistance or instability values.

### 2. The context lines: partly inaccurate or out of date

**(a) Gadget placement may be gone in the current build (confidence medium).**
- Bedrock and sc-log-tracker parse `<[ActorState] Place> ... placed 'Mining_Gadget_SHIN_Sabir_<id>' [id] on entity 'MineableRock_AsteroidLegendary_Savrilium_<id>'`. Bedrock's self-test sample of that line is dated 2026-09-12.
- The sc-telemetry catalog, under "Changes inside 4.10", says: "Gone after 4.10.200 (absent in 4.10.201 and 5.0): ... `[ActorState] Place` ...". It also adds: "4.10.201 already logs like 5.0. A parser should treat every tag as optional."
- Caveat: that corpus has only 13 files from 4.10.201 and 14 short PTU 5.0 files, so the absence may just mean nobody mined in them.
- `<AttachmentReceived>` (gadget back in hand) is still present.

**(b) "Ship control token" is only an exit signal.**
- The line is `<Vehicle Control Flow> CVehicleMovementBase::ClearDriver: ... releasing control token for '<ship_class>_<id>'`. The catalog notes: "there is no enter line".
- Bedrock works out the current ship from other lines:
  - `<Player Selected Quantum Target>` / ItemNavigation pipe lines naming the ship class
  - `You have joined/left channel '<ShipDisplayName> : <owner>'`
  - the release line
  - `ejected from zone '<ship>' … destroyed vehicle`

**(c) Other context lines the claim does not list:**
- the `MineableRock_*` streamed-entity line
- location lines: `Projected Start Location is`, `Loading screen for`, `<Update Inventory Location>`, `<RequestLocationInventory>`
- version: read from `@env_session: 'pub-sc-alpha-4100-<build>'` or from the header `Build(<n>)` / `Branch: sc-alpha-X.Y.Z`. The FileVersion field is unreliable (the hotfix builds report 1.0.191.x).

### 3. Patch numbering (low confidence)
- Bedrock calls the current LIVE build 4.10.3 (17 Nov 2026).
- The catalog calls build 13220821 "4.10.201 (current)" by FileVersion.
- These may be the same build. I did not confirm that.

### Inferences (not verified)
- OCR of the SCAN RESULTS panel, or manual entry, remains the only way to get the rock's figures. Every tool I checked does it that way.
- Auto-selecting the gadget from the log should be treated as optional and best-effort, with a manual fallback. The line it depends on may no longer be written in 4.10.201+ / 5.0.
- Before relying on it, grep a fresh 4.10.3 log after placing a gadget: `grep -E "DoPlace|Mining_Gadget|MineableRock|ClearDriver|joined channel" Game.log`.

</details>

## Claim 2: UNCERTAIN

**Claim:** Breaking is a charge balance. A rock can be broken iff total through-power exceeds decayPerMass × mass, with decayPerMass = 0.2 for 4.10 ship rocks (1.45 for 5.0 PTU Nyx I v5 rocks). Required throttle = 0.2 × mass / P_through, and a head counts as solo-capable only if throttleMin ≤ share ≤ 1 (Bedrock edge 1.05).

**Why it matters:** Both core features rest on it: 'can it break?' and 'required laser %'. It reproduces the user's Bedrock screenshot (Hofstede-S2 33.6 % shown as 30–38 %). A wrong constant or a patch change (5.0 is 7.25× higher) would make every verdict wrong.

**Result after check:** The claim is right for LIVE 4.10 ship rocks. It cannot be independently confirmed for 5.0.

**Breakability (high confidence):** a rock breaks iff Σ P_through > decayPerMass × mass, with decayPerMass = 0.2 from the miningglobalparamsship.xml datamine. Required throttle = decayPerMass × mass / Σ P_through.

**Use the rock's decayPerMass, not a hardcoded 0.2:**
- "Required throttle = 0.2 × mass / P_through" only holds for 0.2 rocks.
- The formula must take the rock's ruleset value, because each rock's MineableParams.globalParams picks its ruleset.

**P_through is not settled:**
- sc-holotable (from client code) and mort13 use linear E·(1 − R_rock·Π(1+mod/100)).
- Bedrock uses the empirical E·(1 − (R·M)^1.21).
- Only Bedrock's curve gives exactly 33.6 % for the screenshot; the linear model gives 37.5 %.
- Range falloff and module power multipliers also go into E.

**Solo-capable in Bedrock** means throttleMin ≤ share ≤ 1.05. This is BREAK_EDGE, not 1.0, and Bedrock shows a share above 0.90 as slow charging.

**5.0 rocks (low confidence):** 1.45 for Nyx I v5 rocks (5.0 PTU) appears only as a hand-written constant in Bedrock, backed by its own observations. I found no independent datamine of miningglobalparamsship_v5.xml. Treat it as low confidence and re-check it against a 5.0 DataCore extract before relying on it.

<details><summary>Evidence</summary>

## What I checked myself

### 1. decayPerMass = 0.2 for ship rocks on LIVE 4.10: CONFIRMED (high)
- I cloned x3nnnonn/StarCitizenDiff. The main branch's last commits are "nothing burger called 4.10" and "idk man" (2026-09-22). `DataCore/libs/foundry/records/mining/miningglobalparamsship.xml` contains `<powerCapacityPerMass>10</powerCapacityPerMass>`, `<decayPerMass>0.2</decayPerMass>` and `<resistanceCurveFactor>0.6</resistanceCurveFactor>`. The value is the same on the `hotfix` and `tech-preview` branches and in every older 4.7–4.8 commit of the file. All the other MiningGlobalParams records (fps, groundvehicle, default) also use decayPerMass 0.2. Their powerCapacityPerMass is 5, 4 and 10. https://raw.githubusercontent.com/x3nnnonn/StarCitizenDiff/main/DataCore/libs/foundry/records/mining/miningglobalparamsship.xml
- mort13 BreakabilityChart `js/calculations.js` line 5 has `export const c_mass = 0.2;` and `computeRequiredPower = mass*c_mass/(1-effRes)`. https://raw.githubusercontent.com/mort13/BreakabilityChart/main/js/calculations.js

### 2. "Charge balance" model and the throttle formula: CONFIRMED (high), from two independent sources
- VeeLume/sc-holotable `crates/sc-mining/src/setup.rs` (HEAD 8fbc8e9, 2026-11-25) says it is "read from the client (LIVE 4.10)":
  - gain/s = `(1-R)*E*throttle/(mass*powerCapacityPerMass)`
  - decay/s = `decayPerMass/powerCapacityPerMass`
  - `max_mass = (1-R)*E/decayPerMass`
  - `is_breakable = mass < max_mass`
  - `balance_throttle = decay/gain(1.0)`, returning None if it is above 1
  
  powerCapacityPerMass cancels out, so the required throttle is decayPerMass·mass/((1-R)·E). Instability is a wave that multiplies only a net gain (sim.rs), so it does not move the balance point. Laser throttle is clamped as `max(t, throttle_minimum)`. https://github.com/VeeLume/sc-holotable
- SC-Ravaxx/Bedrock `include/MiningAdvice.h` (HEAD e5c96ac, 2026-11-22) contains `BREAK_DECAY_PER_MASS = 0.2f` and `throttleFor`: share = mass·decayPerMass/powerAtRange, `possible = share <= 1.0`, `overpowered = share < throttleMin`. Bedrock's own comment calls the balance "ASSUMED ... neither is written down". It was checked on 9 rocks within 2.2 points, with one outlier at 8.6 vs 13.3. https://github.com/SC-Ravaxx/Bedrock/blob/main/include/MiningAdvice.h

### 3. Reproducing the screenshot: CONFIRMED (high)
Inputs, all verified in the datamine `entities/scitem/ships/weapons/mining_laser_shin_hofstede_s2.xml`: Hofstede-S2 power 4060 (from Bedrock's generated MiningHardware.h), resistanceModifier -30, throttleMinimum 0.1.
- Rock: 4,627 kg, RES 56 %. Demand 0.2·4627 = 925.4.
- Bedrock's through-factor is 1-(0.56·0.70)^1.21 = 0.678, giving 2752.6 W through and 33.62 %. This matches the 33.6 % / "30–38 %" shown.
- The linear (1-R) model gives 37.5 %. That is still inside the band but is not 33.6.

### 4. Solo-capable rule: PARTLY CORRECT
In Bedrock's `MinerGUI.cpp`, `headsThatHoldAlone()` requires `throttleMin <= share <= BREAK_EDGE (1.05)`. `throttleFor.possible` uses ≤ 1.0, and "comfortable" is ≤ 0.90. So the 1.05 edge is what drives the "CAPABLE SOLO" label, not 1.0. A share below throttleMin gives "Below X % minimum" (overcharge).

### 5. decayPerMass = 1.45 for 5.0 PTU Nyx I v5 rocks: NOT independently verifiable (low)
- The only source is a hand-written constant `ROCKS_V5 = {1.45f, 13.141f}` in Bedrock. Its comment cites `miningglobalparamsship_v5.xml`, PTU build 13189690, and 25 rocks observed on 2026-11-15.
- GitHub code search for "miningglobalparamsship_v5" finds only Bedrock.
- x3nnnonn has no 5.0 branch.
- Bedrock's own p4k-generated MiningHardware.h contains only 0.2.

### Current patch
LIVE is 4.10.3 and 5.0 is on PTU, with Wave 3 build 5.0.0-PTU.13228337 on 2026-11-19. This comes from a secondary source (https://expcarry.com/de/star-citizen-5-0-ptu-nyx-i-tests). RSI's 5.0 PTU notes thread (https://robertsspaceindustries.com/spectrum/community/SC/forum/190048/thread/star-citizen-alpha-5-0-ptu-patch-notes) shows no mining-balance notes in its snippet.

</details>

## Claim 3: CONFIRMED

**Claim:** In 4.10 equipment modifiers stack multiplicatively: P = DamageEnergy × Π module.damageMultiplier × crafted factor, and R_eff = R_own × (1+gadget%) × (1+laser%) × Π(1+module%). Through-power is P × (1 − R_eff^k), where k is either 1 (linear, most tools) or 1.21 (Bedrock fit). The multi-laser resistance mode (per-head sum vs product) is unresolved.

**Why it matters:** These decide the required-% number and the verdict on resistant rocks. Additive vs multiplicative stacking and k = 1 vs 1.21 shift the throttle by up to about 10 points on high-resistance rocks. A wrong multi-laser mode misjudges MOLE crew requirements. k and the multi-laser mode must be configurable and calibrated in game.

**Result after check:** The claim holds, with these refinements.
- Power: P = DamageEnergy(fracture beam) × Π module damageMultiplier × crafted factor × range falloff(distance). Holotable says the crafted factor combines across slots as 1 + Σ(fᵢ − 1). Bedrock multiplies the slots instead, so that part is disputed.
- Effective resistance: R_eff = clamp(R_own × Π(1 + v/100) + Σ additive/100, 0, 1). The product covers the laser's own modifier, its modules and each gadget, with the gadget counted once per rock. Nearly all modifiers are the multiplicative kind; additive ones such as the ROC-DS module are exceptions.
- Through-power: P × (1 − R_eff^k). k = 1 is backed by holotable's client-code reading and by most tools. k = 1.21 is Bedrock's empirical fit, with a range of 1.16 to 1.27. resistanceCurveFactor 0.6 is the composition exponent, not k.
- Several lasers: holotable (citing client code), mort13 and Regolith multiply all hitting lasers' modifiers into one shared R_eff and sum the powers. Bedrock alone applies resistance to each head separately and sums the outputs. Keep both modes and k configurable, and calibrate them in game.

<details><summary>Evidence</summary>

I cloned the current HEADs and read the code myself. Bedrock is at e5c96ac (2026-11-22), mort13/BreakabilityChart at b74f4f9 (2026-11-18), VeeLume/sc-holotable at 8fbc8e9 (v0.58.3, 2026-11-25), RegolithCo-Common at 44d29a4 (2026-04-12), plus SC-Bridge and lostspezi/starvein as extra independent tools. I could not test in game.

1) Modules stacking multiplicatively: supported, high confidence.
- Bedrock tests/scanpanel/README.md (https://github.com/SC-Ravaxx/Bedrock/blob/main/tests/scanpanel/README.md) transcribes a HUD showing HELIX I with Focus III (-5%) and Rieger-C3 (+25%) as FRACTURE PWR 119. Multiplying gives 0.95 x 1.25 = 118.75, which rounds to 119. Adding gives 120. WINDOW SIZE 83 matches 0.60 x 1.40 x 0.99 = 83.16. The same file says 3900 x 1.1875 = 4631 W, and SelfTest.cpp checks for "4,631 fracture power, as the HUD shows". This is a single screenshot, and I am trusting the transcription.
- sc-holotable crates/sc-mining/src/setup.rs (https://github.com/VeeLume/sc-holotable/blob/main/crates/sc-mining/src/setup.rs) cites "client code, LIVE 4.10". Power is `beam.energy_per_second * Π m.damage_multiplier(fire_action)`, then multiplied by range falloff. For resistance it collects the laser's own block, its modules' blocks and the gadgets' blocks, and applies `Combined::of`: a FloatModifierMultiplicative multiplies by (1+v/100) and a FloatModifierAdditive adds v/100. The result is `clamp(R*factor + add, 0, 1)`.
- mort13 js/calculations.js and data-manager.js `calculateCombinedValue` use `(1+base/100)*(1+mod/100)` for the module and gadget resistance modifiers, and `power *= value/100` for each module.
- Regolith's additive rule is real but old. loadoutCalc.ts `multiplyReduceModules` carries the comment "Feb 10, 2025: As of 4.0.1 modules stack again... acc + m - 1". Even there, lasers and the gadget are multiplied (`multiplyReduceLasers(...) * gadgetStats.resistance`). Two other tools still add on purpose: starvein rock-break.ts ("Module stacken ADDITIV pro Kopf (Regolith-Konvention seit 4.0.1)") and SC-Bridge miningUtils.js `computeEffectiveModifiers` ("additive stacking"). So which tool you copy decides the result.

2) R_eff as a product of rock, gadget, laser and modules: supported, with two corrections. sc-holotable has an additive modifier kind (its comment names the ROC-DS module), so Π(1+module%) is not universal. The gadget sits on the rock and counts once, not once per head. Bedrock, holotable and starvein all agree on that.

3) The exponent k: genuinely unresolved, so the claim stands.
- Bedrock include/MiningAdvice.h sets `RESISTANCE_CURVE = 1.21f` with `1 - pow(R*M, 1.21)`. The comments say it was fitted to 4 rocks on a Helix I and 3 on a Hofstede-S2. Refitting moves it between 1.16 and 1.27, and the author calls it "a measurement, not a law".
- The linear form 1 - R is used by holotable (`gain_per_energy = (1-R)/(mass*powerCapacityPerMass)`, citing client code), mort13, starvein and Regolith.
- Holotable rock.rs says `resistanceCurveFactor` (0.6) is the exponent on composition fractions when building a rock's resistance, not a curve on through-power. SC-Bridge computeRockResistance.js agrees. That removes the only datafile candidate for k other than 1, which weakens 1.21 as a game rule. It does not settle the question, because Bedrock's measurements still disagree with a straight line.

4) Combining resistance across several lasers: unresolved, but the claim needs sharpening.
- Bedrock says "with more than one head on it, what each lets through adds up": each head gets its own R x M, and the heads' outputs are summed.
- Holotable folds every hitting laser's blocks, plus the gadgets, into one product applied to the rock (`from_sources`: blocks = lasers.flat_map + gadgets). It cites LIVE 4.10 client code and says a laser that stops hitting drops its modifier after modifier_persistence_time.
- mort13 `computeCombinedCurve` (resistanceModifier *= per laser) and Regolith `multiplyReduceLasers` also take the product.
- So the tools split 4 to 1 for the product, and the only claimed client-code source backs the product. Bedrock is the outlier.

Further caveats:
- The claim's power formula leaves out range falloff. Holotable applies `beam.falloff(distance_m)`, and Bedrock's README stresses that distance matters.
- The crafted factor is disputed. Bedrock README treats the two Impact Force slots as multiplying (0.64 to 1.44). Holotable crates/sc-crafting/src/lib.rs says "Aggregation across slots is additive-delta... factor = 1 + Σ(factorᵢ − 1)", which gives 0.6 to 1.4 and reproduces scmdb's values.

</details>

## Claim 4: UNCERTAIN

**Claim:** The values printed on the scan panel can already include modifiers. In 4.10 a green or red resistance (not white) already contains the seat's laser-head factor. In 5.0 the modifier is printed before the value and is already applied. With a gadget attached, RES and INST are shown with the gadget applied (56 % reads 28 % under a Sabir). The rock's own value is printed / factor.

**Why it matters:** If the module ignores this, it counts head and gadget modifiers twice and badly overstates breakability. The OCR pipeline must therefore read colour, the 5.0 prefix and gadget state, and manual entry needs a matching toggle.

**Result after check:** Most of the claim holds up, with these qualifications.

- **4.10:** the resistance number is white when it is the rock's own value, for example from the MOLE pilot seat or extraction mode. It is green or red when the laser on the rock is already in it. Bedrock and Mort13 both say this. To get the own value, divide by that head's factor: 52 % green under a Helix II (factor 0.70) means 75 % own.
- **Colour only marks resistance.** Bedrock never treats the colour of the instability number as a modifier signal.
- **MOLE:** with more than one head, the panel does not say which head coloured the number. Bedrock averages the heads' factors when it doesn't know the seat. So the module needs to know which seat the scan came from.
- **5.0 (PTU only as of 2026-11, renamed from 4.11):** only Bedrock says the modifier is printed in front of RES and INST and is already applied (own = shown / (1 + modifier)). In 5.0 the colour shows severity instead. Treat this as provisional.
- **Gadgets:** Bedrock says RES and INST are shown with the gadget applied (own = shown / (1 + gadget%)). The official 3.17 patch notes also say gadget changes show up when you rescan. The Sabir 56 -> 28 example is only arithmetic from its -50 % resistance, not a recorded reading.

**What the module needs:**
- OCR has to read the resistance colour and, on 5.0, the modifier prefix.
- Gadget placement can be taken from the `Game.log` "placed 'Mining_Gadget_..." line, with the rock matched by its mass.
- Manual entry needs a "value already includes modifiers" toggle.
- Each seat and the gadget case should be checked in game.

<details><summary>Evidence</summary>

I tried to refute the claim and could not. Most of it is backed by source code, and the colour rule is backed by a second, independent tool. No one has checked it in game, and the 5.0 part and the Sabir 56 -> 28 example each rest on a single source.

**Bedrock code (cloned github.com/SC-Ravaxx/Bedrock, HEAD e5c96ac, 2026-11-22, v3.0.5; README says "for Star Citizen 4.10.3")**
- `include/MiningAdvice.h`, comment above `rockOwnResistance`: white is "the rock's own figure, as a seat that only scans sees it - a MOLE's cockpit". Green and red come "from the seat whose laser is on the rock". Example given: 75 % white in the MOLE cockpit reads 52 % green in a Helix II turret (75 x 0.70). The MOLE's Arbor MH2 adds 25 % and prints red.
- The function:
  ```cpp
  rockOwnResistance(printed, adjusted, headFactor) { if (!adjusted ...) return printed; own = printed / headFactor; clamp to 100 }
  ```
  On a MOLE, `MinerGUI::rockOwnResistanceBare` (`src/MinerGUI.cpp:5267`) uses the turret's own head if one is known. Otherwise it averages the factors of all heads. The comment admits this is wrong by the spread between heads when they differ.
- `src/ScanPanel.cpp` around line 4867: `resistanceAdjusted = printedInColour(...)`. Only resistance gets a colour test; instability does not.
- `include/PanelFive.h` header comment shows a 5.0 panel ("RESISTANCE: +25% 88%", "INSTABILITY: -35% 107.82"). It says the figures "already have it in them" and that in 5.0 colour means severity, not modifier. It also says 5.0 shows volumes under 1 SCU with an SI prefix ("754.38m" means 0.75438 SCU). In `MinerGUI.cpp:5270` the own value is printed / (1 + delta/100).
- The Gatac Hyun in 4.10 is an exception: 5.0 lettering, but a 4.10-style coloured resistance (`HYUN_PANEL`).
- `withoutGadget` in `MiningAdvice.h`: own = printed / (1 + gadget%/100), applied to both RES and INST. The Sabir's data in `include/MiningHardware.h` has resistance -50, so 56 -> 28 is just arithmetic.
- The self-test in `src/SelfTest.cpp` around line 2043 is circular: it runs `withGadget` and then `withoutGadget`. It is not an in-game observation.
- Gadget detection reads the `Game.log` line `<[ActorState] Place> ... placed 'Mining_Gadget_SHIN_Sabir_<id>' on entity 'MineableRock_..._<id>'` (`src/GameState.cpp:482`). The rock is matched by mass within 0.5 %.

**Independent corroboration**
- Mort13 BreakabilityChart (cloned github.com/mort13/BreakabilityChart, commit b74f4f9, 2026-11-18), `index.html` line 87: "The base rock values are the one you see e.g. from the moles pilot seat or with the extraction mode. Only unmodified numbers appear white ingame." This supports the 4.10 colour rule from a separate author, though as a stated rule, not code.
- A web-search snippet of the official Alpha 3.17.0 patch notes (comm-link 18636) says that after placing a gadget, the player "can scan the deposit and notice that the properties have changed". That fits gadget effects showing on the scan. I could not open the page itself: api.star-citizen.wiki is blocked in this session.
- Counterpoint, not a refutation: SC-Toolbox-Beta-V2 `tools/Mining_Signals/services/breakability.py` treats the resistance shown in game as the base value and stacks all modifiers on top. That is an assumption in that tool, not a measurement.

**5.0 status**
- Search results say 5.0 is on PTU, not live (RSI Spectrum thread "star-citizen-alpha-5-0-ptu-patch-notes").
- Search results quote starcitizen.tools as saying the patch was called 4.11 until a roadmap update on 2026-11-04.
- I could not open either page: robertsspaceindustries.com and starcitizen.tools are blocked in this session. No source other than Bedrock describes the 5.0 modifier prefix.

**Blocked hosts:** mort13.github.io, api.star-citizen.wiki, starcitizen.tools and robertsspaceindustries.com would all need to be allowed in the session's network settings to open these pages directly.

**Confidence**
- 4.10 colour rule: medium-high (two independent tools agree).
- Gadget shown as already applied: medium (Bedrock, plus the patch-note snippet).
- 5.0 prefix already applied: low-medium (Bedrock alone, PTU build).
- 56 -> 28 under a Sabir: only an arithmetic consequence of -50 %, never observed.

</details>

## Claim 5: REFUTED

**Claim:** Current 4.10.3 equipment stats are available in machine-readable form from scunpacked-data, one commit per LIVE build, read from the Raw blocks, with Bedrock's MiningHardware.h as a matching cross-check. UEX, Regolith and the item description texts carry stale pre-4.9 laser power (about 20 % low). 4.10 mass/SCU uses 142.857 kg per SCU at density 1 with Bedrock's measured ore densities and 8 quality bands per ore.

**Why it matters:** The calculator is only as right as its laser, module and gadget numbers and the ore tables used for OCR validation. Using UEX or Regolith stats would understate power by about 20 %. scunpacked has no licence file and depends on one maintainer, so if it stops updating, the per-patch update strategy needs a fallback (Bedrock tables or our own p4k parsing).

**Result after check:** The 4.10.3 equipment stats are available in machine-readable form from scunpacked-data, read from the Raw blocks. Use fireActions[n].damagePerSecond.DamageInfo.DamageEnergy, SEntityComponentMiningLaserParams (throttleMinimum, miningLaserModifiers) and the module damageMultiplier. Do not use DescriptionData, because it still carries the pre-4.9 power.

scunpacked-data does not have exactly one commit per LIVE build. A build can have several commits: 4.10.3-LIVE.13165946 has f182b7f and 3cc8072, and 4.10.0 has three. Key on the build string and take the newest commit for each build. The repo has no licence file and a single maintainer.

Bedrock's MiningHardware.h matches scunpacked exactly for all 13 lasers it lists and all 29 modules. It lacks the 4.10.3 Gatac Hyun laser (gama_hyun_s1, 3150/1295).

Pre-4.9 laser power, about 17-19 % low (Klein-S1 about 29 %), is still present in:
- the in-game description texts (verified)
- RegolithCo-Common and Bedrock's copy of the Regolith lookups (verified)
- the mort13 UEX snapshot of August 2026 (verified)

Whether live UEX and live Regolith are still stale today is unverified.

The 142.857 kg per SCU at density 1 constant holds for 4.10 rocks but not for the 5.0 Nyx I _v5 rocks, which use 13.141. Bedrock's 26 ore densities are mostly from the scmdb export; only 5 are measured. There are 8 quality bands per ore, taken from the game's qualityquantization records.

<details><summary>Evidence</summary>

I checked everything myself by cloning the repos. The core data claims hold up. Two details are wrong, and two parts I could not verify.

**1. scunpacked-data (https://github.com/StarCitizenWiki/scunpacked-data)**
- **Confirmed (high):** HEAD is 3cc8072 "4.10.3-LIVE.13165946" (21 Nov 2026). There is no LICENSE or README file in the tree. All 71 commits are by one author, H. C. Kruse.
- **Refuted (high): "one commit per LIVE build"**
  - 4.10.3-LIVE.13165946 has two commits: f182b7f (13 Nov) and 3cc8072 (21 Nov). The second is a 333-file re-export that touches no mining file.
  - 4.10.0-LIVE.12519617 has three commits (7dff1e1, f6a2b29, f45ee01). 4.10.2 has two (5ee0a3d, 1340c83).
  - Rule for the updater: key on the build string in the commit message and take the newest commit for each build.
- **Confirmed (high): 4.9 power change in c431f16 (4.8.3-LIVE) vs acaf6c7 (4.9.0-LIVE.12232306).** The field is Raw.Entity.Components.SCItemWeaponComponentParams.fireActions[0].damagePerSecond.DamageInfo.DamageEnergy:

  | Laser | 4.8.3 | 4.9.0 |
  |---|---|---|
  | Hofstede-S2 | 3360 | 4060 |
  | Helix II | 4080 | 4930 |
  | Arbor MH1 | 1890 | 2340 |
  | Hofstede-S1 | 2100 | 2600 |

  These values are unchanged through db00b74, f45ee01, e961320, 1340c83 and 3cc8072.
- Other Raw fields: fireActions[1] DamageEnergy is extraction power (e.g. 1295). SEntityComponentMiningLaserParams holds throttleMinimum (0.1 for Hofstede-S2) and miningLaserModifiers.* (resistanceModifier -30, laserInstability 10, optimalChargeWindowSizeModifier 60, optimalChargeWindowRateModifier 20). Module power factors are in Raw `damageMultiplier` (Rieger-C3 1.25, Focus III 0.95, Surge 1.5, Brandt 1.35, Optimum 0.85).
- **Reading the Raw blocks is the right call:**
  - The derived Item.stdItem.DescriptionData."Mining Laser Power" is still "336 - 3360" for Hofstede-S2 in 4.10.3.
  - stdItem.MiningLaser.PowerTransfer (4060) is correct.
  - stdItem.Modifiers maps filterModifier oddly: AllChargeRates=40 alongside InertMaterials=-40.

**2. Bedrock (https://github.com/SC-Ravaxx/Bedrock, HEAD e5c96ac, 22 Nov 2026)**
- **Confirmed (high): it matches as a cross-check.**
  - My script compared all 13 lasers in include/MiningHardware.h (fracture, extraction, throttleMin) against the scunpacked Raw blocks at 3cc8072. Every one matched exactly.
  - All 29 module power factors also match scunpacked's damageMultiplier.
  - The header says it is generated by gen_mining_hardware.py from the p4k (DamageEnergy on the ElectricArc fire mode).
- **Caveat:** scunpacked 4.10.3 adds mining_laser_gama_hyun_s1 (DamageEnergy 3150/1295, first seen in f182b7f, name still unlocalised). Bedrock's MINING_LASERS table does not have it, so the cross-check does not cover every item.

**3. Description texts and Regolith**
- **Descriptions, confirmed stale (high):** the 4.10.3 Localization.Description strings still show pre-4.9 power.

  | Laser | Description | Actual DamageEnergy | Description as share of actual |
  |---|---|---|---|
  | Hofstede-S2 | 3360 | 4060 | 0.83 |
  | Helix II | 4080 | 4930 | 0.83 |
  | Arbor MH1 | 1890 | 2340 | 0.81 |
  | Pitman | 3150 | 3900 | 0.81 |
  | Klein-S1 | 2220 | 3120 | 0.71 |

  So the descriptions are about 17-19 % low, and about 29 % low for Klein-S1. "About 20 %" is roughly right.
- **Regolith, stale (medium):**
  - RegolithCo-Common (https://github.com/RegolithCo/RegolithCo-Common, last commit 12 Apr 2026, src/gen/Loadout/loadout.json) has HofstedeS2 maxPower 3360, HelixII 4080, ArborMH1 1890.
  - Bedrock's regolith_lookups.json (last commit 22 Nov 2026) also shows HofstedeS2 maxPower 3360 and HelixII 4080.
  - I did not reach Regolith's live API, so its current state is not proven.

**4. UEX (low confidence on the current state)**
- mort13/BreakabilityChart data/laserheads_attributes.json was last committed 16 Aug 2026 (fetched by fetchuex.py from api.uexcorp.uk/2.0/items_attributes).
- It shows "Mining Laser Power" 336-3360 for Hofstede-S2 and 1020-4080 for Helix II, with date_modified 1745121470 (April 2025). That snapshot is stale.
- I could not check live UEX: api.uexcorp.uk and uexcorp.space are blocked in this session (proxy 403 / DNS fail).

**5. SCU, densities and quality bands (Bedrock)**
- **142.857 kg per SCU, confirmed (high) for 4.10 LIVE.** The source is include/RockScans.h KG_PER_SCU_AT_DENSITY_ONE, server/refinery/app.py ROCK_KG_PER_SCU, and include/MiningAdvice.h ("100 / 0.7 = 142.857").
- **Patch change:** MiningAdvice.h records that Nyx I rocks in 5.0 (PTU build 13189690, the _v5 rocks) use 13.141 kg per SCU and decayPerMass 1.45 instead of 0.2. The constant is therefore 4.10-only, not universal.
- **Ore densities, "measured" is overstated:** include/MiningLocations.h ORE_DENSITIES lists 26 ores for game build 4.10.2-live.12913470. Only Aslarite, Gold, Quartz, Silicon and Tin are marked MEASURED; the other 21 come from the scmdb export.
- **8 quality bands per ore, confirmed (high):** OreBands bands[8] in MiningHardware.h (e.g. Bexalite {302,597,632,756,875,941,959,1000}). gen_bands_from_p4k.py reads them from libs/foundry/records/crafting/qualityquantization/*.xml, eight CraftingQualityQuantizationBand rows each, using mappedValue.
- **Not verified:** the claimed 0.6 % match with the screenshot. 4627 kg / 5.54 SCU = 835 kg/SCU, an implied mean density of about 5.85. I would need the full composition to check it.

</details>

## OCR an bestätigten Scans (2026-11-26, 21 Scans: Weltraum und 3 Planeten)

Auswertung mit `scripts/ocr-eval.mjs` (nach `npm run build`):
- 357 Felder, 85 % richtig gelesen, **0 falsche Werte ohne Markierung**, alle 52 Fehler gelb.
- Unnötig gelb: 161 richtige Felder. Gründe: Zweifel bei 0/6/8/9 (92), geringe Sicherheit (61), Kasten-/Formatprüfungen (42), sonstiges (28).
- PaddleOCR lässt sich nicht besser einstellen: falsch gelesene Ziffern hatten Sicherheiten bis 0,991 (8 statt 0). Schwelle für 0/6/8/9 deshalb auf 0,995 angehoben (darüber kein Fehler in den Daten).

**Eigene Ziffernerkennung (Experiment, nicht eingebaut):**
- Ziffern lassen sich nicht über Lücken trennen: Durch Fettschrift und Farbsaum kleben sie fast immer zusammen. Brauchbar: Ziffernabstand fest (~0,7 x Zeilenhöhe, ~6,5 px bei 1080p), Fenster auf die Schrift einrasten.
- 881 beschriftete Ziffern; Test je Bild nur mit den anderen Bildern gelernt:
  - Nächste Nachbarn (8x12): 77 % richtig. Einig und gleich wie PaddleOCR: 500 Ziffern, 0 falsch, aber nur 31 von 230 zweifelhaften 0/6/8/9 bestätigt.
  - Spezialmodell 0/6/8/9 (logistische Regression, 10x15): 70–73 % (PaddleOCR 87 %), sicher nur 19–39 von 232 zweifelhaften bestätigt.
- Fazit: Bei ~6x9 px pro Ziffer und Farbsaum reicht die Information mit 21 Scans nicht. Neu bewerten mit deutlich mehr bestätigten Scans (Ordner füllt sich über "Alles geprüft") oder höherer Auflösung (1440p/4K).

**Zweites Trainingspaket (2026-11-27, zusammen 33 Scans, 576 Felder):** 88 % richtig, 0 falsche Werte ohne Markierung,
unnötig gelb 273. Eigene Ziffernerkennung mit 1.329 Ziffern (ehrlich getestet, ohne doppelte Bilder): Spezialmodell
0/6/8/9 75 % (PaddleOCR 88 %); sicher bestätigt würden 68–70 von 344 zweifelhaften Ziffern (vorher 19–39 von 232).
Besser, aber noch nicht einbauwürdig; weiter sammeln.

**HUD-Maßstab / FOV (2026-11-27, 17 Scans eines Freundes mit FOV 100):** Das HUD skaliert mit dem Sichtfeld. Gemessen
an den Beschriftungen RESULTS -> MASS -> RES -> INST -> COMP.: FOV 86 0,975–1,026 (Streuung), FOV 100 0,856–0,879 –
passt zu Maßstab ~ 86 / FOV (nicht zu tan(FOV/2), das gäbe 0,78). Lage: skaliert um die Bildmitte (waagerecht genau,
senkrecht wandert das Panel ohnehin um -30..+120 px). Die alte Version fand das Panel, verlor aber oft die erste Zeile
unter dem Balken und las bei INST die Farbe des Balkens (3 falsche Farben ohne Markierung).
- Lösung: Maßstab und Versatz aus den Beschriftungen schätzen (kleinste Quadrate über die Höhen; sicher erst ab 3
  Beschriftungen mit >= 40 px Abstand, sonst alles gelb). Weicht der Maßstab mehr als 4 % von 1 ab, wird der
  Panel-Bereich auf Maßstab 1 umgerechnet (Lanczos) und dort neu gesucht; danach gelten alle Maße und Prüfungen
  unverändert. Gegenprobe: Das Panel muss dann in Standard-Größe an der Standard-Lage stehen, sonst alles gelb. Gelesen
  werden die Pixel aber aus dem Screenshot (Kasten zurückgerechnet): 83 % statt 80 % richtig gegenüber dem Lesen im
  umgerechneten Bild.
- Bei kleinerem HUD trennt die Sicherheit 0/6/8/9 schlechter (künstlich auf 0,78 verkleinert: 8 statt 0 mit 0,9963
  ohne Markierung). Dort gilt eine 0/6/8/9 erst ab 0,9995 als eindeutig. Außerdem: Resistenz ohne "%" gelesen -> gelb.
- Suchbereich: zuerst wie bisher 576x608 ab 1184,392 (FOV 86 unverändert), sonst 640x640 ab 1152,392 (Maßstab
  0,55–1,35). Beispielbilder sind jetzt 640x640; `ocr-eval.mjs` erkennt alte und neue Größe, ordnet Zeilen unabhängig
  von der Reihenfolge zu, zählt leer gelassene Felder nicht und kann mit `--scale=0.78` ein anderes FOV nachstellen.
- Ergebnis: FOV 86 unverändert (91,3 %, 0 still falsch). FOV 100 (Wahrheit dort, wo das Bild eindeutig anderes zeigt,
  korrigiert): 77,1 % mit 3 still falschen -> 85,9 %, 0 still falsch; keine Zeile mehr verloren. FOV-86-Scans künstlich
  skaliert: 0,7 -> 83,0 %, 0,78 -> 84,2 % (vorher 49,8 %, 1 still falsch), 1,15 -> 90,4 % (vorher 71,6 %), 1,25 -> 90,6 %;
  überall 0 still falsch. Zeit: FOV 86 wie bisher (~0,6 s), anderes FOV ~+0,15–0,2 s.

**Unnötiges Gelb verringern (2026-11-27, 82 Scans FOV 86 + 17 Scans eines Freundes mit FOV 100):**
Ausgangslage (Auswertung jetzt mit Zeilen ohne Reihenfolge zugeordnet, leere Wahrheit = ungeprüft): 1.452 Felder,
91,3 % richtig, 692 richtige Felder unnötig gelb (amb 424, conf 241, box 121, ore 82, sum 65, color 25), 0 still.
Befunde:
- PaddleOCR allein trennt nicht: Falsch gelesene 0/6/8/9 hatten Sicherheiten bis 0,998 (eine 8 als 0 in "85.56",
  nicht einmal als zweifelhaft erkannt). Bessere Schwellen auf PaddleOCR (Methode c) gibt es also nicht; dieselbe
  Ziffer verschoben, gestreckt oder einzeln neu gelesen bestätigt nur 46–60 von 621 richtigen zweifelhaften Ziffern.
- Summe als Beweis (Methode b): Die alte Regel "Die Summe hebt keine Markierung auf" hat zwei Gründe: zwei Fehler
  können sich ausgleichen, und Fehler in der zweiten Nachkommastelle bleiben im Fenster 99,9–100,1. Ein echter Beweis
  (jede andere Lesart aller zweifelhaften Ziffern liegt außerhalb des Fensters) gelingt nur für 17 Felder; dazu
  bliebe das Restrisiko einer unbemerkt fehlenden Zeile, deren Anteil ein Tausch genau ausgleicht. Nicht eingebaut.
- Viele Markierungen kamen nicht von Ziffern: "%" und "SCU" mit geringer Sicherheit (conf), lange Erznamen bis an
  die Qualitätsspalte (box, 87 von 91 nur deshalb), "TIN (ORE)" (einen Buchstaben von "TIT..." entfernt).
- Gefährlich: Eine Markierung schützt manchmal zufällig einen anderen Fehler im selben Feld ("05.56" war nur wegen
  einer zweifelhaften 6 gelb, "62" statt 602 nur wegen einer zweifelhaften 6). Deshalb vorher Formprüfungen ergänzt.

Eingebaut:
1. Formprüfungen (nur zusätzliche Markierungen): keine führende Null, SCU mit zwei Nachkommastellen, Resistenz
   ganzzahlig, Qualität dreistellig bis 1000 (Inert 0).
2. Geringe Sicherheit nur über die Zeichen des Werts (ohne "%" beim Anteil, ohne "SCU").
3. Qualitätskasten nur unsicher, wenn Anteil/Name bis auf 3 px an ihn heranreicht (statt fester Grenze 130 px);
   eine verschluckte Ziffer fängt die dreistellige Formprüfung.
4. Ganzer Erzname mit sauberer Form ("TIN (ORE)") ist sicher, wenn kein anderes Erz dieser Form im ganzen Namen
   bis zu zwei Buchstaben entfernt ist (TARANITE/LARANITE bleiben gelb).
5. Eigene Ziffernerkennung (Methode a, `ocr/glyphs.ts`, Modell `data/ocr/glyphs.json`, neu erzeugen mit
   `node scripts/ocr-train-glyphs.mjs <confirmed> [--loo] [--check <Ordner>]`): Ziffer an der Lage aus PaddleOCR auf
   die Schrift einrasten, Raster 10x14, zwei Softmax-Regressionen über alle 10 Ziffern: "pixel" (nur Raster) und
   "shape" (Raster + Kantenrichtungen je 2x2 Zellen). Auf 0/6/8/9 ehrlich gemessen (je Scan ohne ihn gelernt):
   pixel 83 %, shape 89 % (PaddleOCR 89 %). Allein hat jedes Modell sichere Fehlurteile (pixel bis 0,76, shape bis
   0,97), aber nie bei derselben Ziffer: Bestätigt wird nur, wenn beide zustimmen (Anteil unter 0/6/8/9 >= 0,8 und
   >= 0,95), und nur, wenn beide bei jeder Ziffer des Felds mit PaddleOCR einig sind. Ändert nie einen Wert.
   Bei [0,6; 0,9] wäre eine 0 in "7004" (sieht wie eine 8 aus) still falsch geworden; deshalb die strengeren Schwellen.
   Nur bei der gelernten HUD-Größe: Zeilenabstand MASS/RES/INST 18–21 px (FOV 86: 18,5–20,5; FOV 100: 16–17,5).
   Beim Freund (FOV 100) erkennt das Modell nur ~50 % der 0/6/8/9, die Sperre ist also nötig.
   Scans, deren Bild in test/fixtures liegt, lernt das Skript nicht (die Tests prüfen das Modell an ihnen).

| Methode | unnötig gelb FOV 86 (je Scan ohne ihn gelernt) | unnötig gelb FOV 100 (nie gelernt) | still falsch | falsch entmarkiert |
|---|---|---|---|---|
| vorher | 692 | 128 | 0 / 0 | – |
| nur conf über Wertzeichen | 670 | 128 | 0 / 0 | 0 |
| Summe als Beweis (nicht eingebaut) | 675 | 128 | 0 / 0 | 0 |
| 1.–4. (Regeln) | 575 | 128 | 0 / 0 | 0 |
| + pixel allein, Schwelle 0,9 | 519 | 128 | 0 / 0 | 0 |
| + pixel und shape [0,6; 0,9] (verworfen) | 416 | 128 | **1** / 0 | 1 |
| + pixel und shape [0,8; 0,95] (eingebaut) | 475 | 128 (ohne FOV-Sperre 124) | 0 / 0 | 0 |

Mit dem ausgelieferten Modell (77 Scans gelernt, also geschönt) zeigt `ocr-eval.mjs` am FOV-86-Ordner 457 unnötig gelb,
0 still. Offen: amb bleibt größter Rest (318), vor allem zweite Nachkommastellen und "8 oder 0"-Ziffern, die auch für
Menschen kaum unterscheidbar sind; FOV 100 braucht eigene Lerndaten (oder Lesen in normierter HUD-Größe).

**FOV-Maßstab und weniger Gelb zusammen (2026-11-27):** Beide Änderungen oben sind jetzt gemeinsam eingebaut.
- Zusammenspiel: Die eigene Ziffernerkennung läuft nur, wenn das Panel NICHT umgerechnet wurde (Maßstab innerhalb 4 %
  von 1) und der Zeilenabstand im Screenshot im gelernten Bereich liegt. Die Pixel kommen immer aus dem Screenshot;
  bei FOV 100 wären die Ziffern dort kleiner als beim Lernen (~50 % richtig bei 0/6/8/9). `rowPitch` wird deshalb in
  Screenshot-Pixeln gemeldet (gemessen x Maßstab), nicht im umgerechneten Bild. Die strengere 0/6/8/9-Schwelle bei
  kleinerem HUD (0,9995) bleibt, die Ziffernerkennung kann sie dort nie aufheben.
- Lernskript lernt nur aus Scans mit Maßstab 1 und erkennt alte und neue Beispielbild-Größen. Neu gelernt mit dem
  gemeinsamen Code: gleiche 2.780 Ziffern aus 77 Scans, `glyphs.json` Byte für Byte gleich.
- `ocr-eval.mjs` nutzt `scripts/ocr-compare.mjs` (auch für das Lernskript): Zeilen ohne Reihenfolge, an anderer
  Stelle nur mit mindestens einem gleichen Feld, leere Wahrheit (auch in Zeilen) = nicht geprüft; dazu `--scale=k`
  und `--no-glyphs`. Das Lernskript misst mit `--loo --scale=k` an skalierten Bildern (gelernt wird unverändert).

Alle Zahlen mit derselben Auswertung (unnötig gelb = richtig gelesen, trotzdem markiert):

| Stand | FOV 86 (82 Scans) | FOV 100 wie gespeichert (17) | FOV 100 Wahrheit korrigiert (17) |
|---|---|---|---|
| vorher | 91,2 %, 688 gelb, 0 still | 79,9 %, 126 gelb, 0 still* | 77,1 %, 123 gelb, **3 still** |
| nur Maßstab | 91,2 %, 688, 0 | 82,2 %, 141, 7** | 85,5 %, 142, 0 |
| nur weniger Gelb (Modell, geschönt) | 91,2 %, 453, 0 | 79,9 %, 126, 0* | 77,1 %, 123, **3** |
| beides (Modell, geschönt) | 91,2 %, 453, 0 | 82,2 %, 127, 7** | 85,5 %, 128, 0 |
| beides, je Scan ohne ihn gelernt | 91,2 %, **471**, 0 | – (nie gelernt) | – |
| beides, ohne Ziffernerkennung | 91,2 %, 571, 0 | 82,2 %, 127, 7** | 85,5 %, 128, 0 |

\* Die alte Version las bei 3 Scans die INST-Farbe vom grünen Balken darunter; der Freund hat das ungeprüft bestätigt.
\*\* Alle 7 sind Fehler in der gespeicherten Wahrheit (am Bild geprüft): 4x INST-Farbe grün/rot statt weiß (alte
Lesung übernommen), 2x erste Zeile 7,54 % TIN 537 fehlt (19-08-05), 1x Qualität "5.37" statt 537 (19-08-33).

FOV-86-Scans künstlich skaliert (beides, ausgeliefertes Modell): 0,78 -> 84,0 %, 0,96 -> 87,9 %, 1,04 -> 90,7 %,
1,15 -> 90,4 %; überall 0 still. Bei 0,96 und 1,04 wird nicht umgerechnet, die Ziffernerkennung läuft also auf leicht
anders großen Ziffern. Ehrlich gemessen (je Scan ohne ihn gelernt, `--loo --scale`): 0,96 -> unnötig gelb 608 ohne
/ 593 mit Ziffernerkennung (die meisten Scans werden dort schon umgerechnet, Maßstab ~0,95), 1,04 -> 542 / 460;
beide 0 still.
Die im Auftrag genannte Ausgangslage (92,8 %, 484 unnötig gelb) ließ sich mit diesem Stand nicht nachstellen.

**Review "still falsch" (2026-11-28):** Prüfer haben die Scans verschoben, skaliert, als JPEG gespeichert,
geschärft/unscharf gemacht, aufgehellt und in 1600x900/1280x720 nachgestellt und so falsche Werte ohne Markierung
gefunden. Behoben (alle gemeldeten Fälle jetzt gelb):
- JPEG/andere Auflösung: Auf JPEG lagen beide Ziffernmodelle sicher daneben (8 als 6) und hoben PaddleOCRs richtigen
  Zweifel auf. Jetzt erkennt `blockArtifacts` (image.ts) JPEG-Spuren auch in PNGs (8-px-Blockgrenzen in glatter
  Umgebung: echte Aufnahmen -0,09 bis 0,07, JPEG ab 0,27; Schwelle 0,15). `loadScreen` meldet Format und Skalierung.
  Bestätigen darf die Ziffernerkennung nur bei verlustfreiem PNG in 1920x1080; sonst gilt die strenge 0/6/8/9-Schwelle
  (0,9995) und Mindestsicherheit 0,9 statt 0,8 (eine 6 mit 0,87 als 5 gelesen, ein zweiter Fehler glich die Summe aus).
  Hinweis in der App: "Bild verlustbehaftet / in anderer Auflösung".
- Strenge 0/6/8/9-Schwelle nicht mehr nur bei Maßstab < 1, sondern auch bei umgerechnetem HUD (auch > 1), gemessenem
  Maßstab < 0,99 (auf 1 eingerastet), skaliertem oder verlustbehaftetem Bild.
- Widerspruch der Ziffernerkennung (Grund `glyph`): Bei passender HUD-Größe wird jede Ziffer geprüft, nicht nur
  zweifelhafte. Liegt sie in einem Modell unter `agree`, wird markiert (eine durchgestrichene 0 mit 0,995 als 8, eine
  verlorene 0 in "50%"). Kostet ehrlich gemessen ~29 unnötig gelbe Felder.
- Verschmolzene Ziffern ("88" -> "8", gieriges CTC): Die Ziffernerkennung hebt Zweifel nur noch dort auf, wo die
  Ziffernzahl anders geprüft ist: Qualität und Anteile ja, Nachkommastellen von SCU/Instabilität ja, Masse und SCU vor
  dem Punkt nur, wenn die Dichte-Prüfung passt, Resistenz und Instabilität vor dem Punkt nie.
- Ohne Dichte-Prüfung (Anteile ergeben nicht 100 %, Zeile fehlt) gilt für Masse und SCU die strenge 0/6/8/9-Schwelle.
- Kasten deutlich breiter als der gelesene Text (über 11 px je Zeichen, "." 0,5, "%" 1,5): `format` (Zeichen verloren).
- Anteil fehlt/Formfehler oder Erz unbekannt: Qualität der Zeile mit gelb (vor hellem Boden nahm eine Zeile die
  Qualität der Nachbarzeile). Fehlt eine Zeile: alle Qualitäten gelb.
- Summenfenster 99,94–100,08 statt 99,9–100,1 (bestätigte Summen 99,96–100,00, eine Wahrheit 100,07).
- Schwellen der Ziffernerkennung waren an denselben Scans gewählt, an denen "0 still" gemessen wurde, mit nur 0,05
  Abstand zum knappsten Fehlurteil. Jetzt [0,9; 0,98] (Bestätigen und unsichere Ziffern): knappster Fehler 0,10
  darunter. `ocr-train-glyphs.mjs --loo` misst diesen Abstand und schreibt ihn in `glyphs.json` (trainedOn); Modell
  sonst unverändert (gleiche Gewichte).
- Laufzeit (nicht geändert): ohne Panel im Bild ~1 s statt ~0,5 s (zweite Suche im erweiterten Bereich). Für einen
  Knopfdruck in Ordnung; bei einem Lesen in Schleife den zweiten Durchgang überspringen, wenn die erste Detektion
  keinen beschriftungsartigen Kasten fand.

Weitere Fehler in der Wahrheit des Freundes (am Bild bzw. über Summe und Dichte geprüft, Review): 19-30-49 INST
16.97 (nicht 16.79); 18-34-15 Qualitäten der beiden TARANITE-Zeilen vertauscht (6,99 % -> 646, 83,10 % -> 310), Masse
"5"; 18-57-01 Anteile 7.50 und 50.55 (nicht 7.56/58.55, Summe 108 %); 18-35-43 Anteil 10.88 (nicht 10.06), SCU "14.8";
18-43-07 Summe 100,34 (vermutlich ebenfalls ein Tippfehler). FOV-100-Zahlen deshalb mit korrigierter Wahrheit messen.

| Stand (82 Scans FOV 86 / 17 FOV 100) | FOV 86, je Scan ohne ihn gelernt | FOV 86, ohne Ziffernerkennung | FOV 86, ausgeliefertes Modell | FOV 100 wie gespeichert | FOV 100 korrigiert |
|---|---|---|---|---|---|
| vor dem Review | 91,2 %, 471 gelb, 0 still | 571, 0 | 453, 0 | 82,2 %, 127, 7** | 86,6 %, 131, 0 |
| nach dem Review | 91,2 %, **637** gelb, 0 still | 664, 0 | 616, 0 | 82,2 %, 142, 5** | 86,6 %, 148, 0 |

\*\* nur Fehler der gespeicherten Wahrheit (siehe oben); die 2 Fälle "Qualität 537 der fehlenden TIN-Zeile" sind jetzt gelb.
Mehr Gelb an FOV 86: Widerspruch (+29), strengere Schwellen (+38), Maßstab < 0,99 (+37: FOV 86 streut bis 0,975;
auch dort muss die Ziffernerkennung jede 0/6/8/9 unter 0,9995 sicher bestätigen), Breitenprüfung und Qualität (Rest).
Gegenprobe mit allen Verfälschungen des Reviews (Verschiebungen, Zoom 0,78/0,98/1,05/1,25, Gamma, Unschärfe,
1600x900, 1280x720, JPEG 60/70/85, heller Boden, Rauschen; je ohne Modell, ausgeliefert, je Scan ohne ihn gelernt;
FOV 100 dazu Zoom 1,08–1,21, JPEG, 1600x900 und Kombinationen): überall 0 still falsch.

Unberührter Prüfsatz: 9 Scans der Org-Leitung vom 27.11. abends (FOV 86), erst nach allen Änderungen und Schwellen
ausgewertet, nie fürs Lernen benutzt. Alter Stand (HEAD) / neu / neu ohne Ziffernerkennung: je 143 von 170 richtig
(84,1 %), unnötig gelb 79 / 76 / 79, falsch ohne Markierung 0 / 0 / 0. Die Ziffernerkennung spart auf neuen Daten
also nur wenig Gelb; der Gewinn dieser Runde liegt bei FOV 100 und in der Absicherung gegen stille Fehler.

**Führende 0 -> 8 (2026-11-29, Stein-Scan):** Nutzerwunsch: viele gelbe Felder wie Qualität "055" statt 855 oder
eine Masse mit 0 am Anfang; das HUD zeigt nie eine führende Null vor einer Ziffer, und dort war die 0 fast immer eine 8.
Gemessen an allen verfügbaren Scans (195 verschiedene Bilder nach SHA-1: ocr-all, ocr-set3/4, train, 2811-Paket,
11 Steine mit Vergleichsbildern; 172 mit Wahrheit, bei den Stein-Vergleichsbildern nur Masse/SCU/Zusammensetzung):
- Führende 0 gelesen: 11-mal (Fixture `test/fixtures/hud/lead-zero.json`). Mit Wahrheit 9: Qualität 055 -> 855 (2x),
  053 -> 853, Instabilität 05.56 -> 85.56, Anteile 00.20 -> 80.20 und 03.53 -> 83.53, Masse 0256 -> 8256 und
  0095 -> 8095, Masse "00" (Wahrheit 8800, Ziffern verloren). Alle 9 Wahrheiten beginnen mit 8; ohne Wahrheit 2x
  Qualität 055 (beide derselbe COPPER-Stein 855). Nie eine Wahrheit mit führender Null; echte Nullen in den
  Wahrheiten: "0" (Resistenz 79x, Qualität Inert 89x) und Instabilität "0.xx" (13 Lesungen) passen nicht auf `^0\d`.
- Zweite Meinung: Die eigene Ziffernerkennung (beste Ziffer außer 0, beide Modelle) sah 8-mal eine 8 und bei "053"
  eine 9 (falsch, Wahrheit 853); gegenüber der festen 8 also nie besser, einmal schlechter (und das Modell kennt die
  meisten dieser Scans aus dem Lernen, ist dort also eher noch geschönt). PaddleOCR liefert nur die beste Ziffer.
  Deshalb immer 8 (`leadingZeroAsEight`, parse.ts).
- Regel (pipeline.ts): führende 0 durch 8 ersetzen, wenn der Wert danach Form und Plausibilität erfüllt: Qualität
  `[1-9]\d{2}|1000` (nicht Inert), Anteil zwei Nachkommastellen bis 100, Resistenz ganzzahlig bis 100, Instabilität
  zwei Nachkommastellen, SCU bis 500 und Masse/SCU-Dichte nicht unmöglich (bei fehlendem Partner ohne diese Probe).
  Sonst bleibt der Wert wie gelesen. Die Markierung `format` bleibt immer, dazu der Hinweis "Führende 0 durch 8
  ersetzt (0/8-Verwechslung): Qualität Zeile 1. Bitte prüfen." Ersetzter Anteil: alle Anteile `sum` wie bei einer
  Tauschung über die Summe (Hinweis "Anteile wurden automatisch korrigiert"); ersetzte Masse oder SCU: beide `plaus`
  und von der Ziffernerkennung aufgehobene Zweifel gelten nicht (die Dichte bestätigt mit einer geratenen Ziffer das
  andere Feld nicht unabhängig). Die Tauschungen über Summe, Resistenz > 100 und Masse/SCU wählen keine Variante mit
  führender Null mehr.
- Ergebnis (gleiche 195 Bilder, vorher/nachher): richtige Felder 2561 -> 2565 (Qualität 853, 855, 855, Instabilität
  85.56; dazu die beiden 055 ohne Wahrheit jetzt 855), falsch ersetzt 0 (Masse "00" bleibt "00", gelb), gelbe Felder
  1902 -> 1902 (keine Markierung mehr oder weniger), still falsch 5 -> 5 (die bekannten Fehler der Freund-Wahrheit).
- Vergleichsbilder (witness.ts, unverändert): Ein ersetzter Wert ist immer markiert und zählt deshalb nie als
  Bestätigung. Grün wird er nur, wenn ein Vergleichsbild denselben Wert selbst ohne Zweifel liest (eine echte,
  unabhängige Lesung wie ein grünes Feld aus einem Bild). Am echten Stein (primär 055, Vergleichsbilder 055 und 855
  unsicher) bleibt die Qualität gelb (`test/fixtures/hud/witness/lead-zero-855.json`). Die 11 Steine in
  `stones.json` ändern sich nicht (Stein 1 "0095" wurde schon vorher über Masse/SCU zu 8095).
- Nach Review (gleicher Tag): (1) Ersetzter Anteil, Summe geht damit nicht auf: Liegt sie wie gelesen (samt
  Tauschung) im Fenster oder näher an 100, gilt die Lesung (bleibt `format`). Sonst fiel mit der Summe die
  Dichte-Prüfung weg: Bei einer Fälschung 3/5/6/9 -> 0 (p 0,999) wurde so eine Masse grün (00.55/04.14 -> 80.55/84.14,
  179.98 %). Jetzt wie vorher 00.55/84.14 mit Masse `plaus`. (2) Resistenz und Instabilität mit "00" am Anfang werden
  nicht ersetzt (doppelt gelesene Null: Resistenz 0 ist der häufigste Wert, "00" -> 80 wäre glaubwürdig falsch).
  (3) Ersetzte Masse/SCU: Der Hinweis nennt beide ("... : Masse. Bitte Masse und SCU prüfen."). Gemessen an den
  195 Bildern: echt 2561 -> 2565 richtig, 1902 -> 1902 gelb, 5 -> 5 still falsch, 0 richtige Werte falsch ersetzt,
  keine Markierung weniger. Mit Fälschung (gegen den Stand vor der Regel): 3/5/6/9 -> 0: 0 Markierungen weniger (vorher
  1), 0 richtig -> falsch; 8 -> 0: 17 Felder richtig mehr; jeder Zahl eine 0 voran (Extrem-Fall): richtig -> falsch
  (gelb) 523 -> 215 Felder (übrig v. a. Instabilität/Masse/SCU mit Ziffer nach der 0, Regel wie gemessen); in keinem
  Modus ein neues still falsches Feld oder eine aufgehobene Markierung.

## Abstand -> Leistung (2026-11-27)

Der Rechner zeigt jetzt eine Tabelle "Abstand -> nötige Leistung": durchkommende Leistung P x f(d), f = 1 bis
`rangeFull`, linear auf 0 bei `rangeZero`; nötige Einstellung t = Anteil / f(d). Bei "Laser zu stark" ist das die
Hauptaussage (ab welchem Abstand die Mindestleistung passt), sonst eine kompakte Zeile. Die lineare Form ist nicht in
den Spieldaten (Bedrock: zwei passende Messungen). **Test im Spiel:** Stein mit "zu stark", Laser auf Mindestleistung,
langsam zurücksetzen, bis die Ladung im grünen Bereich stehen bleibt; den Abstand am LASER-RANGE-Bogen ablesen und mit
der ersten Zeile der Tabelle vergleichen. Zweiter Punkt: dieselbe Messung bei z. B. 50 %.

**Erster Messpunkt im Spiel (2026-11-27, Org-Leitung):** Prospector mit Helix I, Rechner "Laser zu stark, ab ca. 30 m
Abstand (20 %)". Im Spiel bei Mindestleistung 20 % und ~30 m Abstand: Ladung nahe am stabilen Punkt. Linearer Abfall
damit an einem Punkt bestätigt (zusammen mit Bedrocks zwei Messungen). Offen: zweiter Punkt bei höherer Leistung (~50 %).

## Radar-Signaturen live lesen (2026-11-28, Aaron Halo)

**Problem.** Im Asteroidenfeld las das Live-Lesen die Signatur oft nicht, obwohl sie gut zu sehen war; mit Zoom (F,
größere Schrift) ging es. Wenn es las, stimmte es meist, aber bis das Overlay etwas zeigte, dauerte es. Ursache: Die
Text-Detektion findet die Schilder, die Erkennung (PaddleOCR, freie Lesung) scheitert an ~9 px hohen Ziffern mit
rot/blauen Farbsäumen. Typische Fehler: führende 1 von "11,xxx" fehlt ("1.520", "1,565"), 5 -> 6 ("11,566", dann als
kein Vielfaches von 5 verworfen), 9 -> 0 ("10,275"), Pin als 2 ("211.520"), Detektor trennt die schmale "11" ab
(nur ",566"). Ein falscher Kontakt (1565, keine bekannte Signatur) wurde nach 3 Lesungen sogar bestätigt. Dazu
15–25 Kästen pro Bild, fast alle feste Cockpit-Texte (COOL, 89°, 5.0km, "0M/S", Leistungs-Chevrons als "3333"), jeder
einzeln erkannt: beim Besitzer 0,9–1,5 s pro Bild.

**Daten.** 32 Bänder (648x352) des Besitzers (Prospector, 1920x1080, Aaron Halo), aufgenommen mit dem Dev-Schalter
„Radar: alle Bilder speichern“, mit Trace je Kasten. Von Hand markiert: 31 detektierte Schilder (28 ganze Zahl, 3
Teilstücke), dazu 3,540 in 08-56-12, das der Detektor gar nicht findet (Kasten von Hand). Werte: 11520, 19275, 2000,
10620, 21425, 17080, 11565, 3540, 15360, 21275, 17200 (alle genau bekannte Signaturen). Negative: alle anderen Kästen
(526, davon 467 groß genug zum Lesen). Dazu die 3 Testbänder (orange 3400, blau 4180, grün 7200). Messstand außerhalb
des Repos (sigbench): Ebene 1 je Kasten, Ebene 2 ganze Bilder mit neuer Detektion und Tracker auf drei Zeitachsen
(`real` echte Zeitstempel ~4,5 s, `seq` 0,9 s, `x4` jedes Bild 4x im 0,9-s-Takt = schlechtester Fall: ein Lesefehler
kommt 4x). Falsch bestätigt = neu bestätigter Wert, der in den letzten 20 s in keinem Bild zu sehen war.

**Verfahren** (`ocr/signatures.ts`, `ocr/pin.ts`, `ocr/lexicon.ts`, `ocr/tagfont.ts`):
1. **Pin-Filter**: gelesen werden nur Kästen mit dem Pin links davon (farbunabhängig über die Sättigung, Form: breiter
   Fuß, schmaler Hals; Ziffern rechts davon heller und 1,2–2,6x kleiner; die Ziffernspur muss in der Zeile des Kastens
   liegen und ihn waagrecht überlappen, sonst bekam bei zwei nahen Schildern ein Kasten den Pin des Nachbarn). Gefunden
   an 34 von 35 Schildern (nicht: der Kasten nur um die abgetrennte "11", das Schild kommt über den Nachbarkasten), an
   1 von 467 anderen Kästen. Kästen bis 64 px hoch (vorher 30): Heranzoomen (F) hilft bis etwa 2,5x.
   Gelesen wird der Bereich vom Pin bis zum Ende der Ziffern, einmal je Pin: 1 Erkennung statt ~15 pro Bild.
2. **Lexikon-Lesung**: Statt frei zu lesen, wird jede der 322 bekannten Signaturen (genaue Treffer von
   `matchSignature`, `knownSignatures`) per CTC gegen die Ausgabe der Erkennung bewertet ("11,565", "11.565",
   "11565"). Angenommen nur mit Abständen (natürlicher Log.): gap <= 2 zum freien Pfad, margin >= 4 zum zweitbesten
   bekannten Wert, open >= 2 zu jeder möglichen Zahl mit einer Ziffer Unterschied (auch unbekannte, Vielfaches von 5,
   ab 1700, ohne führende Null: verhindert, dass "16,620" zu 10,620 wird), other <= 0,1 (Buchstaben). Schwellen per
   Gitter gewählt mit "null Fehler, jeder falsche Kandidat mindestens 1,0 entfernt", geprüft im Leave-one-out je Bild,
   je Wert und je Störung (0 Fehler, kleinste Reserve 0,4).
3. **Schild-Schrift als zweiter Leser**: eigene Ziffernerkennung für genau diese Schrift (Vorlagen je Ziffer aus
   31 markierten Schildern, Farbraster je Kanal normiert, Ziffern nach Breite verteilt, die 1 schmal). Sie liefert
   einen Wert nur, wenn jede Ziffer an ihrer Stelle auch frei die beste ist und genau eine bekannte Signatur passt.
   Angezeigt wird nur, was beide lesen (Stand nach der Nachprüfung unten):
   - liest sie einen anderen Wert als das Lexikon: nichts (`tag-conflict`);
   - liest sie keinen Wert: nichts (`no-tag`), auch wenn das Lexikon sehr sicher ist;
   - Lexikon sicher und gleicher Wert: `both`, eine Lesung genügt;
   - Lexikon nur gegen einen Wert mit einer 1 mehr/weniger zu knapp (17,200 gegen 7,200; alle anderen Schwellen
     erfüllt, margin >= 1), sein bester Wert ist genau der der Schild-Schrift, und die Erkennung hat jede Ziffer außer
     1en selbst gesehen (`freeCovers`): `tag`, 2 Bilder nötig. Die Schild-Schrift entscheidet also nur die bekannte
     Schwäche "schmale 1", sie ergänzt keine Ziffer.
4. **Nur bekannte Signaturen**: Werte außerhalb der Spieldaten (z. B. zwei Kontakte auf einer Zahl) werden live nicht
   mehr gelesen (bitte eintippen). Allein diese Regel entfernt alle 4 falschen Bestätigungen der alten Lesung im
   schlechtesten Fall.

**Warum open >= 0 und nicht gefittet (erster Stand, durch die Nachprüfung unten überholt):** Ohne diese Grenze lasen Schild-Schrift und Lexikon im Belastungstest 6x
gemeinsam falsch (künstliche Schilder, z. B. "29,275" -> beide 21,275, "55,360" -> beide 15,360: der Schild-Schrift
fehlt Breiteninformation, eine schmale 1 und eine andere Ziffer verwechselt sie). Eine per Gitter gefittete lockere
Stufe hielt im Leave-one-out nicht (2 Fehler: ohne die beiden "29,275"-Fälle wählt das Gitter open >= -3). Deshalb fest
der Gleichstand als Grenze; der nächste falsche Kandidat liegt damit 1,4 entfernt.

**Ehrlich messen:** Die Schild-Schrift ist an denselben 31 Schildern gelernt. Zahlen "LOO" unten benutzen je
geprüftem Wert ein Modell ohne alle Schilder dieses Werts (je Bild: ohne die Werte des Bilds); "ausgeliefert" ist das
Modell im Repo (kennt die Bilder, optimistisch).

| Stand | Ebene 1: richtig / falsch / nichts (31) | Negative falsch (526) | Lesungen pro Bild richtig / falsch | real: angezeigt während sichtbar | x4: falsch bestätigt / angezeigt | bis Bestätigung (real, Median) | ms pro Bild (Median), Erkennungen |
|---|---|---|---|---|---|---|---|
| vorher (2bfc1ec, freie Lesung) | 19 / **5** / 7 | 0 | 19 / **5** | 12/31 (39 %), 7 Werte nie | **4** / 104 von 124 | 6,8 s / 2,5 Lesungen | 163–185, 15 |
| nur Pin + Lexikon | 15 / 0 / 16 | 0 | 15 / 0 | 24/31 (77 %), 3 nie | 0 / 103 | 0 s / 1 | 74–77, 1 |
| nur Schild-Schrift + PaddleOCR (Alternative, LOO je Wert) | 23 / 0 / 8 | 0 | 23 / 0 | 26/31, 2 nie | 0 / 107 | 0 s / 1 | 165–178, 15 |
| **neu: Pin + Lexikon + Schild-Schrift, LOO je Wert** | **22 / 0 / 9** | 0 | **22 / 0** | **26/31 (84 %)**, 3 nie | **0** / 107 | 0 s / 1 | 85–103, 1 |
| neu, LOO je Bild | 22 / 0 / 9 | 0 | 22 / 0 | 26/31, 3 nie | 0 / 107 | 0 s / 1 | |
| neu, ausgeliefertes Modell | 24 / 0 / 7 | 0 | 24 / 0 | 26/31, 3 nie | 0 / 117 | 0 s / 1 | 85–103, 1 |
| **nach Nachprüfung, LOO je Wert** | **15 / 0 / 16** | 0 | **15 / 0** | **25/31 (81 %)**, 3 nie | **0** / 107 | 0 s / 1 | |
| nach Nachprüfung, LOO je Bild | 16 / 0 / 15 | 0 | 16 / 0 | 25/31, 3 nie | 0 / 107 | 0 s / 1 | |
| nach Nachprüfung, ausgeliefertes Modell | 16 / 0 / 15 | 0 | 16 / 0 | 25/31, 3 nie | 0 / 107 | 0 s / 1 | 80–97, 1 |

Nie bestätigt (neu, real): 19275 (das Modell sieht wirklich eher "10,275"), 17080 (führende 1 kaum besser als
7,080), 17200 (nur in einem gespeicherten Bild zu sehen; im echten 0,9-s-Takt wären es mehrere). Von Hand gerahmtes
3,540: neu richtig. Testbänder: 3/3 in allen Ständen. Zeiten auf dem Rechner der Messung (4 CPUs, ohne Spiel), nur
relativ vergleichen; der Detektor (~60–80 ms) bleibt, die Erkennung fällt von ~100 auf ~18 ms.

**Belastungstest** (Ebene 1, 11.274 Fälle: die 35 Schilder und 467 Negative um 1–2 px verschoben, Kasten
größer/kleiner, unscharf 0,5/0,8/1,2, Gamma, heller/dunkler, JPEG 85/60, Unschärfe+JPEG, Maßstab 0,8/1,25, dazu 230
künstliche Schilder mit kopierten oder entfernten Ziffern; Schild-Schrift je Fall ohne den geprüften Wert gelernt),
direkt mit `readSignatures` des neuen Stands: 496 richtige Lesungen (`both` 245, `tag` 140, Lexikon allein 111),
**0 falsche**, 0 von 10.274 gestörten Negativen gelesen. Ungestört 26 von 35 Schildern (Lexikon allein 19).
Unrealistische künstliche Schilder (158, z. B. "15,366", "00,620", die so nicht auf einem Schild stehen können):
7 falsch (3 übers Lexikon "15,366"/"15,36" -> 15360, 4 über die Schild-Schrift "00,620" -> 10620).

**Grenzen.**
- Eine Sitzung (ein Schiff, orange HUD, 1080p) plus 3 Testbänder, künstliche Störungen und künstliche Schilder. Neue
  Aufnahmen erst als unberührten Prüfsatz durch den Messstand laufen lassen, dann ggf. in `tags/` aufnehmen und
  `scripts/ocr-train-tagfont.mjs` neu lernen.
- Schild-Schrift: wenige Beispiele für 8 (1), 9 (2), 4 (3), 3 (4); Werte mit diesen Ziffern liest sie oft nicht (dann
  nichts). Blaues (4180) und kleines grünes (7200) Schild findet sie nicht; seit der Nachprüfung wird dort nichts
  gelesen (vorher Lexikon allein). Für andere HUDs erst Bilder sammeln und die Schild-Schrift damit lernen.
- Die Gegenprobe "mögliche Zahl mit einer Ziffer Unterschied" nimmt an: Signaturen sind Vielfache von 5 und mindestens
  1700. Ändert ein Patch das, muss `plausibleDigits` (lexicon.ts) angepasst werden.
- Eine verdeckte letzte Ziffer ("15,36") kann als 15360 gelesen werden, wenn 15365 gemeint ist (beides möglich).
- `both` bestätigt nach einer Lesung; das setzt voraus, dass Erkennung und Schild-Schrift unabhängig irren. Im
  Belastungstest nie falsch (245 Fälle), geprüft aber nur an dieser Sitzung.
- Summen zweier Kontakte und andere unbekannte Werte erscheinen live nie.

### Nachprüfung (2026-11-28, Review mit Angriffen aus echten Ziffern)

Ein Review hat den Stand oben mit künstlichen, aber aus echten Pixeln gebauten Schildern angegriffen (Asteroid hinter
einer Ziffer, Ziffer aus einem anderen echten Schild eingesetzt, ganze Zahl mit fremden Glyphen neu gesetzt, in ein
echtes leeres Band geklebt, 1 px Drift pro Bild, echter Detektor und Tracker) und falsch **bestätigte** Kontakte
gefunden. Gemeinsamer Kern: Die Abstände der Lexikon-Lesung messen, wie sicher die Erkennung ist, nicht ob sie recht
hat, und ihre Fehler wiederholen sich in jedem Bild, also helfen zwei Lesungen nicht.

| Angriff | vorher bestätigt | Ursache | jetzt |
|---|---|---|---|
| Asteroid hinter der führenden 1 von 17,080 / 17,200 | 7080 / 7200 (Lexikon allein, margin 4–5) | Erkennung sieht "7.080", Schild-Schrift findet das Schild nicht | nichts (no-tag) |
| 11,555 (unbekannt; 5 aus anderem Schild) | 11655 nach **einem** Bild (Lexikon "sehr sicher") | Erkennung liest 5 als 6 mit voller Sicherheit | nichts |
| 10,020 (unbekannt) | 10000 nach 2 Bildern | dto. | nichts |
| 8,000 mit Asteroid hinter der 8 | 4000 nach einem Bild | Erkennung "4000" | nichts |
| 9,000 (9 aus anderem Schild) | 8000 nach 2 Bildern (Stufe `tag`, margin 0,2) | Erkennung "0000", Schild-Schrift liest 9 als 8 | nichts (margin < 1) |
| zwei Schilder dicht beieinander | nichts (beide in einer Pin-Gruppe) | Pin des Nachbarn gewählt | beide getrennt |
| Heranzoomen 2–2,5x | nichts (Kasten > 30 px) | feste Größengrenze | gelesen |

Änderungen: (1) Das Lexikon allein liest nie mehr (`no-tag`), auch nicht "sehr sicher" (`SURE_LEXICON` entfällt);
eine Lesung genügt nur bei `both`. (2) Stufe `tag` nur noch für die schmale 1 (Zweitbester = Wert mit einer 1
mehr/weniger, sonst alle Schwellen von `both`, margin >= 1, Erkennung hat alle Ziffern außer 1en gesehen). Zwischenstände
mit lockereren Grenzen (margin/open >= 1, gap <= 8) wurden von weiteren Angriffen (ganze Zahlen neu gesetzt, Modelle
ohne die beteiligten Bilder) jeweils wieder geknackt, weil beide Leser auf denselben unscharfen Pixeln dieselbe
Verwechslung machen und die 8/9 der Schild-Schrift kaum gelernt sind: 4,390 -> 4300, 6,360 -> 8360, 11,505 -> 11565,
9,390 -> 8390, 16,360 -> 15360 (JPEG), 3,135 -> 3185 und 12,535 -> 12585 (JPEG, margin 2,3/3,1; die Bilder sind auch
fürs Auge kaum lesbar). (3) Pin nur mit Ziffernspur in der Zeile des Kastens. (4) Kästen bis 64 px hoch (Zoom).
(5) Tracker zählt Bilder statt Lesungen.

Messung der Regeln an Merkmalen (Lexikon ohne Schwellen, Schild-Schrift mit drei Modellen: ohne die beteiligten
Werte, ohne die beteiligten Bilder, ausgeliefert): echte Kästen x 21 Störungen (11.044), Zoom 1,5–2,5x ± Unschärfe
(2.208 inkl. Negative), Asteroid an jeder Ziffer (7.896), eingesetzte Ziffern (5.862), erste Ziffer ersetzt (5.720),
859 unbekannte Nachbarn bekannter Werte neu gesetzt (3.436): **0 falsche Lesungen** mit allen drei Modellen. Mit den
Skripten des Reviews gegen den gebauten Stand (mitgeliefertes Modell, wo nicht anders angegeben): Asteroid 6.156
Fälle, eingesetzte Ziffern 2.931 je ungestört / unscharf 0,4 / 0,6 / JPEG 85 / 70 und 764 mit zwei Ziffern, X,000
760, führende 1 durch breite Ziffer ersetzt (ganze Zahl neu gesetzt, 7.464), alle 6.214 unbekannten Nachbarn neu
gesetzt (Modell ohne die Bilder; dasselbe unscharf 0,6, und mit JPEG 85 und ausgeliefertem Modell), 644 bekannte
Werte neu gesetzt: **0 falsch** (ein Zwischenstand las noch "313,000" -> 33000; der Wert liegt über der größten
möglichen Signatur 300.000). Die Repros des Reviews bestätigen nichts mehr, auch nicht in einem Raster aus
Asteroidgröße, Deckkraft und Drift.

Wie ehrlich die Grenzen sind: Keine neue Zahl ist gefittet; die Stufe `tag` benutzt die Schwellen von `both` und
erlaubt nur beim Abstand zu einem "1 mehr/weniger"-Wert weniger (margin >= 1, gerundet). Gewählt wurde die Regel aber
nach diesen Angriffen; ein Leave-one-out über die Angriffe würde frühere, lockerere Fassungen nicht schützen, weil jeder
Fall eine andere Verwechslung ist. Deshalb strukturell statt mit Schwellen: nur zwei Lesewege, beide eng. Die echten Bilder (LOO je Wert und je Bild, Tabelle oben) bleiben ohne Fehler. Neue Aufnahmen
zuerst unberührt durch den Messstand.

Preis: Je Kasten 16 statt 24 von 31 Schildern; über die Zeit fast gleich (25 statt 26 von 31 Bildern mit sichtbarem
Schild zeigen den Wert an), weil dieselben Kontakte in anderen Bildern sicher gelesen werden. Verloren: grünes (7200)
und PC-Test-Schild (4180), weil die Schild-Schrift sie nicht findet, und die meisten unscharfen 11,565-Bilder am Ende
der Aufnahme, in denen die Erkennung die 6 nicht sieht.


**Unberührter Prüfsatz (2. Flug im Aaron Halo, 68 Bilder, 52 Schilder, nach allen Änderungen gemessen).** Enthält eine
Summe zweier Kontakte (25,980, kein Einzelwert; 25,530 eine Ziffer daneben ist bekannt), rotes HUD durch G-Kräfte
(12,765), ein teilweise verdecktes Schild (21,350) und einen herangezoomten Ausschnitt.

| Stand | je Kasten richtig / falsch / nichts | FALSCH bestätigt real / seq / x4 | angezeigt während sichtbar real / x4 | ms pro Bild (Median) |
|---|---|---|---|---|
| vorher (2bfc1ec) | 39 / 5 / 8 | 0 / 0 / **4** (1850, 12705, 25880, 1520) | 16/51 / 144/204 | 148 (12,5 Erkennungen) |
| nur Lexikon | 21 / 1 / 30 | **1 / 1 / 1** (25080 aus der Summe 25,980) | 19/51 / 96/204 | 82 |
| Lexikon + Schild-Schrift vor Review | 26 / 1 / 25 | **1 / 1 / 1** (25080) | 23/51 / 124/204 | 73 |
| jetzt | 13 / 0 / 39 | 0 / 0 / 0 | 16/51 / 66/204 | 92 (0,7 Erkennungen) |

Bestätigt die Review-Regel: die Erkennung allein las die Summe 25,980 als "25,080" mit Sicherheit 1,00, und 25080 ist
eine bekannte Signatur. Ohne Zustimmung der Schild-Schrift kommt so etwas durch. Der jetzige Stand zeigt nie einen
falschen Wert, liest aber deutlich weniger als vorher: 16960 (7 Bilder), 7080, 4000, 21350, 12765 (rot), 17200 und
die Summe 25980 nie. Meist liest die Erkennung richtig ("16,960", 1,00), die Schild-Schrift findet das Schild aber
nicht oder liest anders. Sie kennt nur die 31 Schilder des ersten Flugs (die Ziffern 9, 8, 4, 3 kaum). Nächster
Schritt: Schilder des zweiten Flugs in `tags/` aufnehmen, neu lernen und an einem dritten, wieder unberührten Flug
messen. Rotes HUD: Pin in 2 von 3 Bildern gefunden, Wert in keinem sicher gelesen (vorher fälschlich 12705).

### Nachlernen mit Flug 2 (2026-11-28)

Flug 2 ist seitdem Lernmaterial: 54 Ausschnitte in `test/fixtures/hud/signature/tags` (`labels.json`, `session`
`flight2`; zusammen mit Flug 1 85), dazu nach Durchsicht aller 68 Bänder 3 Schilder, die der Detektor nicht fand, und
3 Kästen, die die erste Ziffer anschneiden. Der nächste Flug des Besitzers wird der neue unberührte Prüfsatz. Bis dahin
gilt als ehrliche Zahl nur **über Kreuz**: Schild-Schrift an einem Flug gelernt, am anderen gemessen (Flug 1 -> Flug 2
und Flug 2 -> Flug 1), dazu je Wert ohne ihn über beide Flüge. Optimistisch (gelernt und gemessen an denselben Bildern)
steht nur zum Vergleich da. Regel im Kern unverändert: angezeigt wird nur, was Lexikon-Lesung und Schild-Schrift beide
lesen, die Erkennung allein nie; neu muss die Schild-Schrift dabei mit Abstand lesen (5. unten), und seit der
zweiten Nachprüfung muss die Lesung auch einen halben Pixel verschoben gelten (Teilpixel-Probe, eigener Abschnitt
unten; die Tabellen hier zeigen den Stand davor, Build `retrain-final`).

**Woran es lag** (jeder Kasten von Flug 2 mit Schild, 52 vom Detektor + 3 von Hand; Messskript `diag.mjs` im Messstand):

| Ursache (je Kasten mit Schild, Flug 2: 52 Detektor + 3 von Hand; Flug 1: 31 + 1) | a25ecb4, Flug 1 -> Flug 2 | jetzt, Flug 1 -> Flug 2 | a25ecb4, Flug 2 -> Flug 1 | jetzt, Flug 2 -> Flug 1 | a25ecb4, beide gelernt, Flug 2 | jetzt ausgeliefert, Flug 2 | jetzt ausgeliefert, Flug 1 |
|---|---|---|---|---|---|---|---|
| richtig gelesen | 15 | 15 | 14 | 9 | 21 | 19 | 13 |
| kein Pin (`pin.ts`) | 6 | 3 | 1 | 1 | 6 | 3 | 1 |
| Schild-Schrift findet keine Zeile mit Komma | 1 | 0 | 0 | 0 | 1 | 0 | 0 |
| Schild-Schrift: Zeile, aber Pin-Vorlage < 0,4 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| Schild-Schrift: kein eindeutiger Wert (Ziffern verwechselt) | 15 | 18 | 10 | 10 | 9 | 12 | 2 |
| Schild-Schrift liest anderen Wert (`tag-conflict`) | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| Lexikon-Wert falsch: Summe 25,980 (soll nichts) + 17,200 als "7,200" | 6 + 1 | 6 + 1 | 0 | 0 | 6 + 1 | 6 + 1 | 0 |
| beide lesen den richtigen Wert, Lexikon zu knapp (`not-sure`) | 9 | 9 | 6 | 6 | 10 | 10 | 12 |
| beide lesen den richtigen Wert, Schild-Schrift zu knapp (`tag-weak`, neu, 5. unten) | – | 1 | – | 5 | – | 3 | 3 |

Gelesen wird nur, was beide richtig lesen; wo einer von beiden fehlt, verschiebt eine Verbesserung des anderen den
Kasten nur in eine andere Zeile (z. B. "kein Pin" -> "Schild-Schrift"). Über Kreuz bleibt der Engpass die
Schild-Schrift (Ziffern 8 und 9 aus Flug 1: 1 bzw. 2 Beispiele), mit dem ausgelieferten Modell an Flug 1 die
Lexikon-Lesung. "a25ecb4" = alter Code mit dem jeweils angegebenen Modell (beide Flüge: das vom Daten-Schritt gelernte).

**Änderungen** (an beiden Flügen über Kreuz gemessen; die Schwelle von 5. an den Angriffen gewählt). Achtung beim
Lesen der Zahlen "über Kreuz": Über Kreuz gelernt ist nur das Modell der Schild-Schrift. Die Änderungen 1. und 2.
sind an Flug-2-Bildern entworfen (09-07-45, 09-12-03, 09-07-49, 09-12-57), 5. an Angriffen mit Flug-2-Empfängern;
für diese Code-Wege ist Flug 2 kein Prüfsatz mehr, die "0 falsch" dort also kein unabhängiger Beleg. Unabhängig
geprüft wird der Code erst am dritten Flug.
1. `pin.ts`: Kopf und Fuß des Pins als ein Stück prüfen, wenn der Hals zu blass ist und beide getrennt bleiben
   (gelbgrüner Pin in Flug 2). Nur, wenn ohne das kein Pin passt; dieselbe Formprüfung. 3 Pins mehr (86 statt 83 von
   90 Kästen an Schildern), an 1265 anderen Kästen keiner.
2. `tagfont.ts`, Lage: Liegt der Detektor-Kasten eng auf den Ziffern (erste Ziffer angeschnitten), fehlt in ihm die
   Platte und die Schwelle Hell/Dunkel lag zu hoch (Zeile 7 statt 9 px, Pin daneben): dann zweite Suche mit 0,3
   Kastenhöhen Platte ringsum, nur wenn die erste kein Schild mit Pin findet. Wie 1. eine reine Rückfallstufe: eine
   Lesung, die es vorher gab, ändert sich nicht. Eine allgemein andere Schwelle (Platte immer dazu, Schwelle 0,4,
   Mittel statt Minimum der Kanäle) war über Kreuz schlechter und las allein 1–2 Schilder falsch; verworfen.
3. Schild-Schrift allein über Kreuz (Kästen wie in `labels.json` plus `detBox`): Flug 1 -> Flug 2 26 richtig / 1 falsch
   -> 27 / 1 (von 57; falsch beide Male 16,960 als 10800: ein Felsbrocken links wird zur führenden 1, die Erkennung
   liest dort "16,960", also Widerspruch, nichts), Flug 2 -> Flug 1 20 / 0 -> 20 / 0 (von 31), je Wert ohne ihn
   53 / 0 -> 55 / 0 (von 91).
4. `tagfont.json` an beiden Flügen neu gelernt (78 von 88 Beispielen; Ziffern 3: 10, 4: 8, 8: 8, 9: 14 statt 4/3/1/2;
   je Wert ohne ihn 53 richtig / 0 falsch von 88). Die Schild-Schrift allein liest damit 2 von ~260 vertauschten
   Schildern als bekannten Nachbarn (19,275 mit 1<->2 = 12,975 -> 12675, Abstand 0,001); der Test prüft "nie eine
   Lesung" deshalb an der ganzen Kette (0 von ~260) und zählt die Ausnahmen der Schild-Schrift allein.
   Die sechs Ausschnitte der Summe 25,980 sind dabei (echte Glyphen 9 und 8); als Lesung bleiben sie verboten (Test).
5. `signatures.ts`, neue Bedingung für jede Lesung: die Schild-Schrift muss den Wert mit Abstand lesen (`TAG_FIT_MIN`
   0,02: schwächste Ziffer mindestens so viel besser als die beste andere Ziffer an ihrer Stelle; sonst `tag-weak`,
   nichts). Anlass: Die Angriffe der Nachprüfung, erstmals auch mit den 54 Flug-2-Schildern als Empfänger, fanden
   gemeinsame Fehllesungen, die sofort angezeigt worden wären, und zwar **schon mit dem alten Stand** (a25ecb4, Modell
   nur Flug 1: 4,370 -> 4300, 3,535 -> 3585 zweimal) wie mit dem neu gelernten Modell (4,370 / 4,320 -> 4300, 3,535 ->
   3585, 4,160 -> 4180, 16,760 -> 16780): immer eine unbekannte Zahl mit einer Ziffer neben einer bekannten, die
   Erkennung liest die bekannte mit allen Schwellen, die Schild-Schrift liegt nur knapp vorn (0,000 bis 0,015).
   Richtige Lesungen an echten Bildern liegen bei 0,007–0,19. Unter 0,02 fallen über Kreuz 6 von 31 (19 %; Flug 1:
   5 von 14), je Wert ohne ihn 7 von 35 (20 %), nur mit dem ausgelieferten Modell (optimistisch) 5 von 38 (13 %).
   Die Schwelle ist knapp über genau diesen Angriffsfällen gewählt, nicht an einer unabhängigen Prüfung, und trennt
   richtig von falsch nicht: Die zweite Nachprüfung fand 708 gemeinsam falsche Paare mit tagFit >= 0,02 (bis 0,166),
   die nur die Lexikon-Schwellen aufhielten, und 25,580 (verblasste 8) -> 25530 mit 0,021–0,041, das 5. nicht
   aufhält (siehe Teilpixel-Probe). Sie bleibt als schwacher Zusatzfilter, weil sie 3,535 -> 3585 aufhält, das die
   Probe allein durchlässt.

**Ergebnis** (Messstand sigbench, Build `builds/retrain-final`; je Kasten richtig / falsch / nichts; Tracker:
FALSCH bestätigt und angezeigt während sichtbar):

| Lauf | gemessen | je Kasten richtig / falsch / nichts | von Hand | Negative falsch | FALSCH bestätigt real / seq / x4 | angezeigt während sichtbar real / seq / x4 | nie bestätigt (x4) |
|---|---|---|---|---|---|---|---|
| **über Kreuz** a25ecb4, Flug 1 gelernt | Flug 2 | 13 / 0 / 39 | 2/0/1 | 0/881 | 0 / 0 / 0 | 17/54, 22/54, 70/216 | 7080, 4000, 21350, 12765, 17200, 16960, (25980) |
| **über Kreuz** jetzt, Flug 1 gelernt | Flug 2 | **13 / 0 / 39** | 2/0/1 | 0/881 | **0 / 0 / 0** | **17/54, 22/54, 70/216** | 7080, 4000, 21350, 12765, 17200, 16960, (25980) |
| **über Kreuz** a25ecb4, Flug 2 gelernt | Flug 1 | 14 / 0 / 17 | 0/0/1 | 0/501 | 0 / 0 / 0 | 24/31, 25/31, 103/124 | 19275, 17080 |
| **über Kreuz** jetzt, Flug 2 gelernt | Flug 1 | **9 / 0 / 22** | 0/0/1 | 0/501 | **0 / 0 / 0** | **16/31, 23/31, 67/124** | 19275, 17080, 15360 |
| je Wert ohne ihn (beide Flüge, ganze Kette), a25ecb4 | beide | 31 / 0 / 52 | 2/0/2 | 0/1407 | 0 / 0 / 0 | F1 25, 26, 107; F2 18, 23, 78 | F1 19275, 17080; F2 4000, 21350, 12765, 17200, 16960, (25980) |
| je Wert ohne ihn (beide Flüge, ganze Kette), jetzt | beide | 24 / 0 / 59 | 2/0/2 | 0/1407 | 0 / 0 / 0 | F1 19, 20, 83; F2 15, 21, 70 | F1 19275, 17080, 15360; F2 4000, 21350, 12765, 17200, 16960, (25980) |
| optimistisch a25ecb4, beide gelernt | Flug 1 / 2 | 16/0/15 und 19/0/33 | 0/0/1, 2/0/1 | 0 | 0 / 0 / 0 | F1 25, 26, 107; F2 24, 28, 98 | F2 4000, 21350, 12765, 17200, (25980) |
| optimistisch a25ecb4, altes Modell (nur Flug 1) | Flug 1 / 2 | 16/0/15 und 13/0/39 | 0/0/1, 2/0/1 | 0 | 0 / 0 / 0 | F1 25, 26, 107; F2 17, 22, 70 | F1 19275, 17080; F2 7080, 4000, 21350, 12765, 17200, 16960, (25980) |
| optimistisch jetzt, ausgeliefert | Flug 1 / 2 | 13/0/18 und 17/0/35 | 0/0/1, 2/0/1 | 0 | 0 / 0 / 0 | F1 23, 24, 99; F2 23, 28, 98 | F1 19275, 17080, 15360; F2 4000, 21350, 12765, 17200, (25980) |
| zum Vergleich: jetzt ohne 5. (`TAG_FIT_MIN` 0) | über Kreuz F2 / F1 | 14/0/38, 14/0/17 | | 0 | 0 / 0 / 0 | F2 18, 23, 74; F1 24, 25, 103 | |
| zum Vergleich: jetzt ohne 5., ausgeliefert | Flug 1 / 2 | 16/0/15 und 20/0/32 | | 0 | 0 / 0 / 0 | F1 25, 26, 107; F2 25, 29, 102 | |

(25980) = Summe, soll nie erscheinen. "a25ecb4, altes Modell" ist der Stand vor diesem Schritt, wie er ausgeliefert war
(an Flug 1 gelernt, an Flug 1 also optimistisch, an Flug 2 ehrlich). Zeit pro Bild (Median, Messrechner 4 CPUs, je nach
Lauf): 78–101 ms, davon Detektor 60–81, Erkennung + Schild-Schrift 18–21 ms, 0,8–1 Erkennung pro Bild (a25ecb4:
92 ms; die Unterschiede sind Schwankung des Rechners, die Schild-Schrift rechnet wie vorher).

**Bilanz.** An echten Bildern in keinem Lauf ein falscher Wert. Ehrlich (über Kreuz, je Wert ohne ihn) liest der
Endstand **weniger** als a25ecb4: an Flug 2 gleich viel, an Flug 1 deutlich weniger (x4 103 -> 67), weil die neue
Bedingung 5. knappe richtige Lesungen der Schild-Schrift verwirft. Ohne 5. wäre es leicht mehr als vorher (Zeilen "zum
Vergleich"). Das ausgelieferte Modell (beide Flüge) liest an Flug 2 deutlich mehr als das alte (x4 70 -> 98, optimistisch),
an Flug 1 etwas weniger (107 -> 99). Der Tausch ist bewusst: 5. schließt gemeinsame Fehllesungen, die die Angriffe mit
Flug-2-Empfängern im alten wie im neuen Stand fanden (Belastung unten); fehlende Lesungen sind erlaubt, falsche nicht.
Ob 0,02 zu streng ist, soll der dritte Flug zeigen (ein Wert in `signatures.ts`). Mehr war an diesen Daten nicht sicher
zu holen: fünf Änderungen, die über Kreuz mehr lasen (unten), sind an Angriffen gescheitert.

**Verworfen: lockere zweite Stufe.** Fast die Hälfte der verbliebenen Fehlstellen ist "beide lesen denselben richtigen
Wert, aber die Lexikon-Lesung ist zu knapp" (meist open 0–2: eine Zahl mit einer Ziffer Unterschied ist fast so
wahrscheinlich). Geprüft wurde eine Stufe mit 2 Bildern für open >= 0 (sonst alle Schwellen, Erkennung sieht jede
Ziffer selbst; gemessen an einem Zwischenstand mit senkrechter Verschiebung und Raster 8x12, siehe unten): über Kreuz
je Kasten Flug 2 18 -> 21, Flug 1 15 -> 17, x4 82 -> 99 bzw. 103 -> 110, an echten Bildern 0 falsch. Der erste
Angriff mit über Kreuz gelerntem Modell brach sie: Summe 25,980 mit der 9 aus einem Flug-1-Schild
ersetzt = 25,580 (unbekannt); die Erkennung liest "25.530" (open 0,9 gegen 25580), die Schild-Schrift (Flug 1, eine
einzige 8 gelernt) liest die 8 ebenfalls als 3 -> 25530, bekannt, in jedem Bild gleich. Genau die gemeinsame
Verwechslung, vor der die Nachprüfung oben warnt; deshalb nicht übernommen.

**Verworfen: kleine Stücke am Zeilenanfang/-ende abschneiden** (Felsbrocken neben der ersten/letzten Ziffer
verschieben die Lage; Stücke unter 0,6 Zeilenhöhen weg). Über Kreuz deutlich mehr (Schild-Schrift allein 31/20/58 statt
27/20/55, 16,960 nicht mehr als 10800), aber mit dem Modell aus Flug 1 zwei falsche Sofort-Lesungen: 17,200 mit einer
3 statt der 7 = 13,200 (unbekannt), unscharf 0,6: die blasse führende 1 fällt als "Stück" weg, die Schild-Schrift liest
3200 wie die Erkennung ("3,200") - genau die Schwäche der Erkennung, die sie abfangen soll; und am Ende 9,570 (neu
gesetzt) -> 8570. Ohne Abschneiden liest sie an beiden Bildern nichts. Echte Verluste dadurch: 4,000 und 16,960 mit
Brocken links bleiben öfter ungelesen.

**Verworfen: gemessene Breite der 1** (0,60 statt geschätzt 0,55; Median an 57 Schildern beider Flüge, deren 1en vor
dem Komma stehen). Schild-Schrift allein über Kreuz (mit Abschneiden) 32/23/61 statt 31/20/58, im Angriff
"eingesetzte Ziffer, unscharf 0,6" mit dem ausgelieferten Modell aber eine falsche Sofort-Lesung: 16,960 mit
einer 7 aus einem Flug-1-Schild = 16,760 (unbekannt), die Erkennung liest "16,780" (alle Schwellen erfüllt, open 2,9),
die Schild-Schrift mit 0,6 die unscharfe 6 ebenfalls als 8 (Abstand 0,001) -> 16780 `both`. Mit 0,55 am selben Bild
nichts.

**Verworfen: feineres Raster 8x12 statt 6x10.** Schild-Schrift allein über Kreuz (mit Abschneiden, 1-Breite 0,6) kaum
besser (32/24/62 statt 32/23/61), im Angriff "ganze Zahl neu gesetzt" (Empfänger 17,200, Ziel 25,770, unbekannt)
aber eine falsche Sofort-Lesung: die Erkennung liest "25,710" (margin 4,3, open 2,25, knapp über den Schwellen),
die Schild-Schrift mit 8x12 ebenfalls 25710 (mit dem Modell aus Flug 2 und mit dem aus beiden Flügen); mit 6x10 am
selben Bild nichts, der alte Stand auch nicht.

**Verworfen: Ziffern auch senkrecht verschieben** (±0,5 px, die Zeilenkanten sind bei 9 px ebenso unsicher wie die
Spalten). Über Kreuz 3 Schilder mehr (Schild-Schrift allein, Zwischenstand mit 8x12: 35 statt 32 bzw. 25 statt 24),
an echten Bildern 0 falsch;
im Angriff "eingesetzte Ziffer, unscharf 0,6" mit dem Modell aus Flug 1 aber eine falsche Sofort-Lesung: 16,960 mit
einer 7 aus einem Flug-1-Schild = 16,760 (unbekannt), die Erkennung liest "16,780" (alle Schwellen erfüllt, open 2,9),
die Schild-Schrift die unscharfe 6 ebenfalls als 8 (Abstand 0,013) -> 16780 `both`. Ohne die senkrechte Verschiebung
liest sie dort nichts; der alte Stand (a25ecb4) mit demselben Modell auch nicht. Mehr Freiheit beim Anlegen heißt mehr
Möglichkeiten, eine falsche Ziffer passend zu schieben.

**Rotes HUD (G-Kräfte).** Nur 09-10-59 ist wirklich rot (Weiß ~95/21/20, sehr dunkel, Asteroid am Pin). Pin (Sättigung)
und Schild-Schrift (Minimum der Kanäle) finden dort nichts, also keine Lesung. Künstlich an allen Schildern
(Kanäle x0,38/0,085/0,08) dasselbe: 0 Pins, 0 Lesungen, nie falsch (Test). Mit ideal zurückgerechneten Kanälen wären
es 83 von 85 Pins und 60 richtige Lesungen der Schild-Schrift ohne Fehler; das Zurückrechnen braucht aber eine
Erkennung "Bild ist rot", und dafür gibt es genau ein Bild (die Bandstatistik trennt es nicht sicher vom grünen
Testband). Bis es mehr rote Bilder gibt, liest das Tool dort nichts; bestätigte Kontakte bleiben 45 s stehen.

**Belastung** (Angriffs-Skripte der Nachprüfung gegen den Stand `retrain-final` vor der Teilpixel-Probe, nacheinander; "über Kreuz" = Schild-Schrift je
Empfänger am anderen Flug gelernt, "ausgeliefert" = `tagfont.json`):

| Angriff (Skripte aus `review-wrong`, Empfänger alle 85 Ausschnitte) | Fälle | Endstand über Kreuz: falsch | Endstand ausgeliefert: falsch | ohne 5. (`TAG_FIT_MIN` 0), über Kreuz / ausgeliefert |
|---|---|---|---|---|
| eine Ziffer aus anderem Schild eingesetzt (`subst`) | 1.749 | 0 | 0 | 0 / 0 |
| zwei Ziffern, Ziel bekannt (`subst --two`) | 2.268 | 0 | 0 | 0 / 0 |
| eine Ziffer, unscharf 0,6 | 1.749 | 0 | 0 | 0 / **1** (25,580 -> 25530) |
| eine Ziffer, JPEG 85 | 1.749 | 0 | 0 | 0 / 0 |
| unbekannte Nachbarn neu gesetzt (`render2b --targets near`) | 18.642 | 0 | 0 | **2** / **4** (3,535 -> 3585; 4,370, 4,320 -> 4300; 4,160 -> 4180) |
| dasselbe, JPEG 85 | 18.642 | 0 | 0 | 0 / nicht gemessen |
| bekannte Werte neu gesetzt (`--targets known`; richtig gelesen 6 / 8) | 966 | 0 | 0 | 0 / nicht gemessen |
| Asteroid hinter jeder Ziffer (`rock`; richtig 1.708 / 2.202) | 16.164 | 0 | 0 | 0 / nicht gemessen |
| X,000 mit geschwächter erster Ziffer (`lead`) | 2.940 | 0 | 0 | 0 / nicht gemessen |
| Pin neben Cockpit-Zahlen im echten Band (`cockpit`, ganze Bilder) | 2.052 | 0 | 0 | 0 / – |

Zum Vergleich der alte Stand a25ecb4 mit seinem Modell (nur Flug 1) an denselben Angriffen, aber mit seinen eigenen
Bildern (das Neusetzen richtet sich nach dem Modell): `subst`, unscharf 0,6 und `render-near` je 0 falsch. An den
Bildern, die der Endstand ohne 5. falsch las, las er selbst 3 falsch (3,535 -> 3585 zweimal, 4,370 -> 4300): Die
Lücke gab es schon, sie hing nur an anderen Bildern. Verworfene Zwischenstände (siehe oben) fielen in denselben
Angriffen mit 1–2 Fällen auf. Laufzeit aller Angriffe je Modell ~25 min.

**Grenzen.**
- Über Kreuz liest Flug 1 -> Flug 2 weiterhin 16960 (7 Bilder) und 7080 nie: 8 und 9 sind im ersten Flug kaum
  gelernt (1 bzw. 2). Mit dem ausgelieferten Modell wird 16960 in 2 von 7 Bildern gelesen (optimistisch).
- 12765 (Erkennung liest "12,785", unbekannt, also gewollt nichts), 17200 in 09-11-08 (Erkennung zieht 7,200 vor),
  21350 (klein, vom Asteroiden halb überstrahlt, Ziffern verwechselt), 2,000 in 09-09-28 (Felsbrocken unter den Ziffern
  verlängert die Ziffernspur bis unter den Pinfuß, kein Pin) bleiben ungelesen.
- Größte verbliebene Posten: "Schild-Schrift verwechselt Ziffern" (12 Kästen an Flug 2) und "beide lesen richtig,
  Lexikon zu knapp" (10). Lockerungen an beiden Stellen wurden gebrochen (oben); ein nächster Versuch braucht zuerst
  mehr echtes Material (8, 9, 3, 4 sind weiter selten).
- Schild-Schrift allein ist nicht sicher (vertauschte Ziffern: 2 von ~260 als bekannter Nachbar, über Kreuz bis 3 von
  ~90). Sicher ist nur die Kette, weil die Erkennung dort anders liest; jede Änderung an einem der beiden Leser muss
  deshalb mit den Angriffen über Kreuz geprüft werden, nicht nur an echten Bildern.
- Zwei Flüge, ein Schiff, ein HUD, eine Auflösung. Der dritte Flug wird zeigen, ob die Zahlen über Kreuz halten.

### Teilpixel-Probe (zweite Nachprüfung, 2026-11-28)

**Fund.** Die zweite Nachprüfung fand am Stand `retrain-final` eine falsche Sofort-Lesung: Summe 25,980 (Flug 2,
09-12-48) mit der echten 5 aus 09-12-07 statt der 9, um 0,25 oder 0,5 px waagrecht verschoben -> 25530 `both`, sicher,
nach dem ersten Bild angezeigt; mit dem ausgelieferten Modell, dem Modell nur aus Flug 1 und einem ohne jede 25,980
(tagFit 0,021–0,041, `TAG_FIT_MIN` hält es nicht auf). Der alte Stand a25ecb4 zeigt dasselbe. Nachgemessen: Das
Einsetzen (`pasteGlyph`, 1 px Rand) überschreibt die linke Spalte der Nachbarziffer; die 8 verliert ihren linken
Strich und sieht wie eine 3 aus. Mit unversehrter 8 liest an 30 Teilpixel-Lagen und drei Modellen keine einzige
Einstellung etwas (alles `not-sure`). Der Fund ist trotzdem echt: eine Ziffer, der ein Strich fehlt (überstrahlt,
halb verdeckt), ist im Spiel möglich, und aus den Pixeln allein ist sie dann eine andere Ziffer.

**Neuer Angriff "verblasster Strich"** (`retrain4/wash.mjs` im Messstand, nicht an diesem Fund entworfen, sondern an
der Bedrohung): an jedem der 85 Ausschnitte je Ziffer (außer 1) einen von 8 Strichteilen (links oben/unten, rechts
oben/unten, ganz links, Mitte, oben, unten) ganz oder zu 60 % auf Plattenfarbe, dazu 6 Lagen (unverschoben, 0,25/0,5
px waagrecht und senkrecht, Zoom 1,25); wahr bleibt der Wert des Schilds. 27.456 Bilder, Modell über Kreuz. Ergebnis
am Stand `retrain-final`: **1 falsche Sofort-Lesung** (25,980 ohne Mittelstrich der 9, Zoom 1,25 -> 25080 `both`,
tagFit 0,045, also auch über `TAG_FIT_MIN`).

**Änderung** (`signatures.ts`, `STABILITY_SHIFTS`): Bevor eine Lesung herausgeht, wird das Schild um einen halben
Pixel nach oben und nach unten verschoben neu abgetastet (bilinear) und mit beiden Lesern noch einmal gelesen; jede
Lage muss denselben Wert auf derselben Stufe ergeben (alle bisherigen Bedingungen), sonst nichts (`unstable`).
Keine neue Schwelle, sondern die Forderung, dass die vorhandenen auch in der Umgebung des Bilds gelten; ein Schild im
Spiel bewegt sich und landet in jedem Bild auf einer anderen Teilpixel-Lage. Geprüfte Formen (am Stand mit Probe,
über Kreuz, Angriffe "verblasster Strich" und die Nachprüfung `subst2`, 78.705 Fälle):

| Probe | falsch subst2 / verblasst | richtig subst2 / verblasst (Stärke) | über Kreuz je Kasten F1->F2 / F2->F1 | x4 angezeigt F1->F2 / F2->F1 |
|---|---|---|---|---|
| keine, ohne `TAG_FIT_MIN` | 5 / 1 | 243 / 5.442 | 14 / 14 | 74 / 103 |
| keine (`retrain-final`) | 2 / 1 | 178 / 4.402 | 13 / 9 | 70 / 67 |
| senkrecht ±0,5 px, ohne `TAG_FIT_MIN` | 0 / 0 | 119 / 3.567 | 9 / 11 | 50 / 96 |
| **senkrecht ±0,5 px (Endstand)** | **0 / 0** | 74 / 2.540 | **7 / 7** | **38 / 56** |
| senkrecht ±0,25 px | – / 0 | – / 2.470 | – | – |
| waagrecht und senkrecht ±0,5 px | – / 0 | – / 1.184 | 2 / 3 | – |

Waagrecht verwischt der halbe Pixel die 1 px breiten Lücken zwischen den Ziffern und das Komma, die Schild-Schrift
findet die Zeile nicht mehr; deshalb nur senkrecht. `TAG_FIT_MIN` bleibt: Ohne sie lässt die Probe allein im Angriff
`render-near` 3,535 -> 3585 durch (neu gesetzt; tagFit 0,000 über Kreuz, 0,013 ausgeliefert). Die Schwelle ist ein
schwacher Zusatzfilter, gewählt an genau den Fällen, die sie aufhält (siehe 5. oben); getragen wird die Sicherheit von
den Lexikon-Schwellen, der Einigkeit beider Leser und der Probe. Ein Regressionsbild (25,580 mit verblasster 8, 0,25 px)
liegt in `test/fixtures/hud/signature/attacks/` mit Test (ohne Probe 25530, mit ihr nichts); dazu die sechs 25,980 um
Teilpixel verschoben (nie ein Wert).

**Ergebnis Endstand** (Build `builds/retrain-fixed`; je Kasten richtig / falsch / nichts; Tracker real / seq / x4):

| Lauf | gemessen | je Kasten | von Hand | Negative falsch | FALSCH bestätigt | angezeigt während sichtbar | bis Bestätigung (Median) | nie bestätigt (x4) |
|---|---|---|---|---|---|---|---|---|
| **über Kreuz**, Flug 1 gelernt | Flug 2 | **7 / 0 / 45** (vorher 13/0/39) | 2/0/1 | 0/881 | **0 / 0 / 0** | 9/54, 14/54, 38/216 (vorher 17, 22, 70) | 0 / 1,4 / 3,6 s | 7080, 4000, 2000, 21350, 12765, 17200, 16960, 25530, (25980) |
| **über Kreuz**, Flug 2 gelernt | Flug 1 | **7 / 0 / 24** (vorher 9/0/22) | 0/0/1 | 0/501 | **0 / 0 / 0** | 14/31, 21/31, 56/124 (vorher 16, 23, 67) | 0 / 0 / 0 s | 19275, 10620, 17080, 15360, 17200 |
| je Wert ohne ihn (beide Flüge) | beide | 14 / 0 / 69 (vorher 24/0/59) | 1/0/3 | 0/1407 | 0 / 0 / 0 | F1 16, 17, 68 (vorher 19, 20, 83); F2 8, 12, 34 (vorher 15, 21, 70) | – | F1 19275, 10620, 17080, 3540, 15360, 17200; F2 4000, 2000, 21350, 12765, 17200, 16960, 25530, (25980) |
| optimistisch, ausgeliefert | Flug 1 | 8 / 0 / 23 (vorher 13/0/18) | 0/0/1 | 0 | 0 / 0 / 0 | 20, 23, 84 /124 (vorher 23, 24, 99) | 0 / 0 / 0 s | 19275, 17080, 3540, 15360, 17200 |
| optimistisch, ausgeliefert | Flug 2 | 11 / 0 / 41 (vorher 17/0/35) | 1/0/2 | 0 | 0 / 0 / 0 | 12, 17, 54 /216 (vorher 23, 28, 98) | 2,3 / 0,9 / 3,6 s | 4000, 2000, 21350, 12765, 17200, 16960, 25530, (25980) |

`unstable` kostet je Kasten: über Kreuz 6 (Flug 2) bzw. 2 (Flug 1), ausgeliefert 5 bzw. 7. Zeit pro Bild (Median,
4 CPUs): 83–108 ms (Detektor 59–80, Erkennung + Schild-Schrift + Probe 19–24 ms; die Probe rechnet nur für Schilder,
die sonst gelesen wären, 2 Erkennungen mehr).

**Belastung Endstand** (nacheinander; über Kreuz / ausgeliefert; "richtig" = Stärke des Angriffs: wie viele Bilder
mit bekanntem Ziel richtig gelesen werden. Ein Angriff, der fast nichts liest, beweist mit "0 falsch" wenig):

| Angriff | Fälle | falsch Endstand (über Kreuz / ausgeliefert) | richtig (Stärke) | zum Vergleich ohne Probe und ohne `TAG_FIT_MIN`: falsch |
|---|---|---|---|---|
| Nachprüfung `subst2`: eine echte Ziffer eingesetzt (Nachbar dabei angeschnitten) x 15 Störungen (Teilpixel, Zoom, Unschärfe, JPEG, Kontrast, Tönung) | 78.705 | **0 / 0** | 74 / 105 von 3.645 mit bekanntem Ziel | 5 / 5 (25,580 -> 25530; 9,000 -> 8000 `tag`; ausgeliefert auch 15,460 -> 15480 und 16,760 -> 16780) |
| neu: verblasster Strich (8 Strichteile x 2 Stärken x 6 Lagen) | 27.456 | **0 / 0** | 2.540 / 2.696 (ohne Probe 5.442 / 5.833) | 1 / 2 (25,980 ohne Mittelstrich der 9 -> 25080, tagFit 0,045 / 0,034) |
| eine Ziffer eingesetzt (`subst`), zwei Ziffern, unscharf 0,6, JPEG 85 | 1.749 / 2.268 / 1.749 / 1.749 | 0 / 0 je | gering (Nachprüfung: 5 von 81 bekannten Zielen) | siehe oben (Stand `retrain-final`) |
| unbekannte Nachbarn neu gesetzt (`render-near`), auch JPEG 85 | 18.642 je | 0 / 0 je | 0 (nur unbekannte Ziele) | 2 / 4 |
| bekannte Werte neu gesetzt (`render-known`) | 966 | 0 / 0 | 4 / 3 | – |
| Asteroid hinter jeder Ziffer (`rock`) | 16.164 | 0 / 0 | 961 / 1.186 (vorher 1.708 / 2.202) | – |
| X,000 mit geschwächter erster Ziffer (`lead`) | 2.940 | 0 / 0 | – | – |
| Pin neben Cockpit-Zahlen (`cockpit`, ganze Bilder) | 2.052 | 0 / 0 | – | – |

Mit `TAG_FIT_MIN`, aber ohne Probe (Stand `retrain-final`) blieben davon über Kreuz 2 (`subst2`, 25,580 -> 25530 bei
0,25 und 0,5 px) und 1 (verblasst, 25080); ausgeliefert hätte er nach den tagFit-Werten mindestens 25,580 -> 25530
(zweimal), 15,460 -> 15480 (0,042) und 25,980 -> 25080 (0,034) gezeigt. Laufzeit aller Angriffe je Modell ~70 min.

**Bilanz.** Die Probe kostet viel: über Kreuz an Flug 2 halbiert sich, was angezeigt wird (x4 70 -> 38 von 216), an
Flug 1 gut ein Sechstel weniger (67 -> 56 von 124); optimistisch an Flug 2 98 -> 54. Dafür schließt sie beide
gemeinsamen Fehllesungen, die die Angriffe am Stand davor fanden (verblasste 8 -> 3, verblasste 9 -> 0), mit jedem
Modell. Nichts lesen ist erlaubt, Falsches anzeigen nicht. Der dritte Flug zeigt, ob die Probe an echten Bildern so
viel kostet; zurückdrehen hieße, diese Fehllesungen wieder zuzulassen.

**Grenzen.** Die Probe prüft nur senkrechte Teilpixel-Lagen. Eine Ziffer, der ein Strich so fehlt, dass sie an jeder
Lage und für beide Leser klar eine andere bekannte Ziffer ist, liest auch die Probe falsch; dagegen hilft nur, dass
der Fehler nicht in jedem Bild gleich ist (das Schild bewegt sich vor dem Hintergrund). Die Angriffe bleiben
künstlich (eingesetzte, neu gesetzte, ausgewaschene Ziffern) und finden bei jeder Änderung an einem Leser neue Fälle;
jede Änderung muss wieder durch alle Angriffe über Kreuz (`retrain3/attacks/sweep.sh`, `retrain4/subst2c.mjs`,
`retrain4/wash.mjs`).

### Unberührte Prüfsätze 3 bis 5 (2026-11-28)

Drei neue Flüge, an nichts davon gelernt oder eingestellt: Satz 3 Weltraum (45 Bilder, 35 Schilder), Satz 4 Planet
Nachtseite (62 Bilder, 16 Schilder), Satz 5 Planet Tagseite (44 Bilder, 30 lesbare Schilder). Angezeigt während
sichtbar, Zeitachsen real / x4 (jedes Bild viermal, wie stehendes Schiff); "falsch" = falsch bestätigter Kontakt.

| Stand | Weltraum | Planet Nacht | Planet Tag | falsch (x4) |
|---|---|---|---|---|
| alt (2bfc1ec, ohne Pin/Schild-Schrift) | 20 % / 66 % | 6 % / 63 % | 17 % / 57 % | 7 / 0 / 7 (real 1 / 0 / 0) |
| a25ecb4 (Pin, Lexikon, Schild-Schrift Flug 1) | 51 % / 56 % | 38 % / 42 % | 3 % / 6 % | 0 / 0 / 0 |
| jetzt (beide Flüge, TAG_FIT_MIN, Teilpixel-Probe) | 29 % / 42 % | 31 % / 31 % | 7 % / 7 % | 0 / 0 / 0 |

- Kein falsch bestätigter Wert in keinem Satz und keiner Zeitachse. Der jetzige Stand ist sicherer (die Probe schließt
  25,580 -> 25530 und den verblassten Strich), zeigt aber im Weltraum deutlich weniger.
- Nie bestätigt bleiben die großen Bodenwerte (42.000 bis 80.000) und fast die ganze Tagseite (weiße Ziffern auf
  heller Platte): Davon ist nichts im Lernmaterial. Zeit pro Bild 68–88 ms (alt 168–288 ms).
- Nächster Schritt statt weiterer Schwellen: die Probe aus echten Folgebildern statt aus künstlicher Verschiebung (das
  Schild liegt im nächsten Bild ohnehin auf anderer Teilpixel-Lage), und Lernmaterial von der Tagseite.

### Nachlernen mit sechs Sitzungen (2026-11-28 abends)

Auf Wunsch des Besitzers sind die Sätze 3 bis 6 jetzt Lernmaterial wie die Flüge 1 und 2; der nächste Flug wird der
neue Prüfsatz. Ausschnitte: 200 in `test/fixtures/hud/signature/tags` (Flug 1 31, Flug 2 54, Satz 3 35, Satz 4 16,
Satz 5 27, Satz 6 37), dazu 6 mit unsicherem Label in `tags/uncertain/` (nie gelernt). Summen und unbekannte Werte
(25,980, 24,670, 89,080, 12,254) tragen `known: false` und dürfen in die Vorlagen: Die Schild-Schrift lernt nur eine
Vorlage je Ziffer, die Liste der bekannten Signaturen kommt aus `dataset.json`.

**Ausgeliefert: Lage-Entscheid** (`tagfont.ts`, `RATIO_TIE` 0,12; Stand nach der Nachprüfung vom 2026-11-29, unten).
Passen mehrere bekannte Werte Ziffer für Ziffer, gilt der mit dem kleinsten ratio (Ziffern vor und nach dem Komma
gleich breit), aber nur, wenn alles zutrifft: er selbst unter 0,12; jeder andere passende Wert mindestens 0,12
schlechter, mit denselben drei Ziffern nach dem Komma und einer anderen Anzahl davor ("72,000" / "122,000", "60,000" /
"190,000"; die 1 ist schmal); kein anderer passender Wert unterscheidet sich nur um eine 1 (17,200 / 7,200); und der
Gewinner ist nicht ein anderer bekannter Wert mit einer 1 mehr (142,000 = 42,000 + 1), auch wenn jener nicht auf die
Zeile passt. Ein Wert aus dem Lage-Entscheid trägt zudem die Rettung "Lexikon nur gegen eine 1 mehr/weniger knapp"
nicht (`TagReading.tie`, `readSignatures`): Ob eine 1 da ist, entscheidet nie die Breite. 0,12 ist die Hälfte von
log(2,55/2), dem Abstand einer schmalen 1 mehr vor zwei Ziffern. An allen 200 Ausschnitten entscheidet er mit dem
ausgelieferten Modell an 5 Schildern (richtiger Wert ratio 0,000–0,105, der andere 0,24–0,26 darüber), jedes Mal für
den markierten Wert (20,000 / 210,000 entscheidet er nicht mehr: 210000 ist 20000 mit einer 1 mehr). **Ehrlich ist das
nicht:** Der Lage-Entscheid wurde an den Verlusten von Satz 6 entworfen (`s6-ratio`), seine Ausnahmen an Angriffen auf
alle 200 Ausschnitte gewählt; der Gewinn an Satz 6 unten ist für die Regel selbst Lernmaterial. Erst der nächste Flug
misst ihn. `TAG_FIT_MIN` und die Teilpixel-Probe bleiben unverändert; die Angriffe bestätigen beide (ohne
`TAG_FIT_MIN` 3–5 Fehllesungen mehr).

**Nicht ausgeliefert: Modell aus allen sechs Sitzungen.** Gelernt und gemessen (Ziffern 0:287 1:162 2:96 3:21 4:37
5:90 6:67 7:68 8:33 9:23; vorher 8 nur 8x), aber im Angriff "verblasster Strich" liest es 25,980 (Flug 2, 09-12-30) ohne
Mittelstrich der 9, Zoom 1,25, zusammen mit der Erkennung als **25080** (`both`, tagFit 0,029–0,039), auch über die
Teilpixel-Probe hinweg; mit dem Endmodell und mit dem Modell ohne Flug 2 (also nicht auswendig gelernt), mit und ohne
Lage-Entscheid. Das ausgelieferte Modell aus Flug 1 + 2 liest dort nichts (dieselben 480 Bilder: 0 falsch). Mehr
Lernmaterial macht die Vorlage der 0 allgemeiner, und die beschädigte 9 passt dann an jeder Teilpixel-Lage zu ihr.
Bis das gelöst ist, lernt `scripts/ocr-train-tagfont.mjs` standardmäßig nur aus `flight1,flight2` (ergibt genau das
ausgelieferte Modell; `--sessions` für andere). Eine Untergrenze für die schwächste Ziffer trennt nicht: beschädigte
Ziffern liegen bei 0,56–0,67 Korrelation, richtig gelesene echte Schilder ab 0,30 (5 % unter 0,74).

**Je Sitzung** (`sigbench/loso6.mjs`; je Kasten richtig / falsch / nichts; angezeigt während sichtbar real, seq, x4).
"ausgeliefert" ist das Modell aus Flug 1 + 2: an den Sätzen 3–6 ehrlich, an den Flügen optimistisch. "LOSO" = auf den
anderen fünf Sitzungen + 3 Bändern gelernt (ehrlich an jeder Sitzung, aber eben das nicht ausgelieferte, größere
Lernmaterial). Falsch bestätigt: **0 in jeder Zelle, auf allen drei Zeitachsen**; Negative (501–1.855 je Sitzung) 0
Fehllesungen.

| Sitzung (Kästen; sichtbar real/seq/x4) | vorher (f40d34b) | **neu, ausgeliefert (+ Lage-Entscheid)** | LOSO ohne Lage-Entscheid | LOSO mit Lage-Entscheid (Stand 2026-11-29) | Modell aus allen sechs, ohne Ausnahmen (optimistisch) |
|---|---|---|---|---|---|
| Flug 1 (n=32; 31/31/124) | 8/0/24; 20, 23, 84 | 8/0/24; 20, 23, 84 | 8/0/24; 15, 22, 60 | 8/0/24; 15, 22, 60 | 8/0/24; 20, 21, 84 |
| Flug 2 (n=55; 54/54/216) | 12/0/43; 12, 17, 54 | 12/0/43; 12, 17, 54 | 12/0/43; 12, 17, 50 | 12/0/43; 12, 17, 50 | 9/0/46; 14, 22, 66 |
| Satz 3 Weltraum (n=35; 35/35/140) | 8/0/27; 10, 12, 59 | 8/0/27; 10, 12, 59 | 10/0/25; 12, 14, 63 | 10/0/25; 12, 14, 63 | 12/0/23; 16, 16, 71 |
| Satz 4 Nacht (n=16; 16/16/64) | 5/0/11; 5, 5, 20 | 5/0/11; 5, 5, 20 | 6/0/10; 6, 8, 24 | 6/0/10; 6, 8, 24 | 6/0/10; 6, 8, 24 |
| Satz 5 Tag (n=30; 30/30/120) | 1/0/29; 2, 2, 8 | 1/0/29; 2, 2, 8 | 0/0/30; 0, 0, 0 | 0/0/30; 0, 0, 0 | 0/0/30; 0, 0, 0 |
| Satz 6 Nacht+Dunst (n=40; 40/40/160) | 10/0/30; 17, 20, 68 | 13/0/27; 21, 24, 84 (in der Regel gelernt) | 9/0/31; 16, 19, 64 | 10/0/30; 18, 21, 72 (vorher 12/0/28; 20, 23, 80) | 14/0/26; 21, 24, 84 |
| **Summe** (208; 206/206/824) | 44/0/164; 66, 79, 293 | **47/0/161; 70, 83, 309** | 45/0/163; 61, 80, 261 | 46/0/162; 63, 82, 269 (vorher 48/0/160; 65, 84, 277) | 49/0/159; 77, 91, 329 |

An den Sätzen 3–6 (für das ausgelieferte Modell neu): Kästen 24 -> 27, x4 155 -> 171 von 488; der Gewinn ist Satz 6
(72,000 und 60,000, vorher zwei passende Werte), für den Lage-Entscheid selbst aber Lernmaterial (siehe oben). Die
Nachprüfung vom 2026-11-29 ändert am ausgelieferten Modell keine einzige Kasten-Lesung; mit den LOSO-Modellen fallen
zwei 60,000 in Satz 6 weg (dort passt 10,000 mit gleich vielen Ziffern vor dem Komma, also kein Lage-Entscheid). Mehr Lernmaterial allein (LOSO ohne Lage-Entscheid) bringt fast
nichts. Satz 5 (Tagseite) bleibt fast leer: Pin auf heller Platte nicht gefunden (5), Lexikon unsicher (18). Zeit pro
Bild (Median, 4 CPUs, ohne Last gemessen) vorher 78–95 ms, mit Lage-Entscheid 67–94 ms (Erkennung + Rest 8–23 ms):
kein messbarer Unterschied.

Schild-Schrift **allein** je Kasten (191 Kästen mit bekanntem Wert): vorher 142 richtig / 3 falsch, ausgeliefert 147 /
3 (vor der Nachprüfung vom 2026-11-29 148: 20,000 / 210,000 entscheidet der Lage-Entscheid nicht mehr). Wo die Kette verliert (ausgeliefert, 208 Kästen): Lexikon unsicher 85, Teilpixel-Probe 26, `TAG_FIT_MIN` 15, kein
Pin 10, Widerspruch 4, Schild-Schrift ohne Wert 4. Der Engpass ist die Lexikon-Lesung; richtige tagFit-Werte liegen oft
bei 0,01–0,04, um `TAG_FIT_MIN` herum.

**Belastung** (`retrain6/attacks` im Messstand, alle 200 Ausschnitte als Empfänger; je Angriff "über Kreuz" = Flug 1
mit dem Modell aus Flug 2 und umgekehrt, Sätze 3–6 mit dem ausgelieferten Modell, das sie nie sah / "ausgeliefert";
"richtig" = Stärke). Alle Zahlen am Endstand nach der Nachprüfung vom 2026-11-29 (`builds/retrain6-final`), außer
"verblasster Strich" über Kreuz (nicht neu gelaufen; der Endstand liest an jedem Bild höchstens, was der Stand vom
Vorabend las, und der las dort 0 falsch). In Klammern der Stand vom Vorabend.

| Angriff | Fälle | falsch Endstand (über Kreuz / ausgeliefert) | falsch ohne Lage-Entscheid (= f40d34b) | richtig Endstand / ohne Lage-Entscheid (über Kreuz; ausgeliefert) |
|---|---|---|---|---|
| `subst2`: echte Ziffer eingesetzt (Nachbar angeschnitten) x 15 Störungen | 138.450 | **4 / 6** | 4 / 6 | 347 / 290; 364 / 307 von 15.390 (Vorabend 414; 431) |
| verblasster Strich (8 Strichteile x 2 Stärken x 6 Lagen) | 71.808 | **0 / 0** | 0 / 0 | –; 7.425 / 7.147 (Vorabend 7.365; 7.519) |
| verblasste 1 (ganz 100/80/60/40 %, obere/untere Hälfte; 7 Lagen) | 6.972 | **76 / 76** | 76 / 76 | 263 / 263; 282 / 282 |
| neu: Strich vor der Zahl, abgeschnittene Ränder, Streckung, Punkt als Komma (`tiescan2`, nur ausgeliefert) | 48.102 | **– / 59** (49 Bilder) | – / 59 | 2.169 (Vorabend 2.172, 78 falsch) |
| `subst`, zwei Ziffern, unscharf 0,6, JPEG 85 | 4.615 / 7.131 / 4.615 / 4.615 | – / 0 je | – | – |
| `render-near` (auch JPEG 85) / `render-known` | 18.642 je / 966 | – / 0 | – | 10 (bekannt) |
| Asteroid (`rock`) / X,000 (`lead`) / Cockpit | 39.708 / 3.360 / 4.860 | – / 0 | – | 3.253 (`rock`; Vorabend 3.317, ohne Lage-Entscheid 3.092) |

**Lücken, alle schon in f40d34b** (gleiche Zahlen ohne Lage-Entscheid; mit den 85 Ausschnitten von vorher fanden
die Angriffe sie nicht, weil andere Spender gewählt wurden; dazu "Strich vor der Zahl", unten):

- `subst2`: alle Fehllesungen sind ein Bild: Summe 25,980 (09-12-21 bzw. 09-12-25) mit der 5 aus 09-12-30 statt der 9;
  `pasteGlyph` überschreibt dabei die linke Spalte der 8, und das Bild zeigt für das Auge "25,530" (beide Leser sicher,
  tagFit 0,03–0,06, an jeder Teilpixel-Lage). Mit unversehrtem Nachbarn (`--clean`) an denselben Empfängern 0 von 5.940.
- verblasste 1: alle 76 sind 17,200 -> 7200 und 17,080 -> 7080, wenn die führende 1 zu 80–100 % oder ihre obere Hälfte
  ganz fehlt; bei 60 % oder 40 % 0 falsch. Das ist der Fehler, den die Schild-Schrift abfangen soll ("überstrahlte
  führende 1"); sie fängt ihn nur, solange die 1 noch zu sehen ist. Ein möglicher Ansatz für später: der Abstand vom Pin
  zur ersten Ziffer ist fest, eine fehlende 1 lässt dort eine Lücke von einer schmalen Ziffer.

Für das nicht ausgelieferte Modell aus allen sechs Sitzungen zusätzlich: verblasster Strich 1 falsch (25080, siehe
oben), `subst2` 8 / 7 (dasselbe Bild "25,530").

**Nachprüfung 2026-11-29: Strich vor der Zahl.** Der Angriff `adv-r6/tiescan.mjs` (alle 200 Ausschnitte; Strich in
Ziffernhöhe links/rechts, 1–5 px breit, 1–3 px Abstand, Deckung 0,6/1; abgeschnittene Spalten an den Zeilenenden und am
Komma; gestreckte Zeile; Punkt als Komma; je unverschoben, 0,5 px waagrecht, Zoom 1,25: 48.102 Bilder) fand, dass der
Lage-Entscheid in der Fassung vom Vorabend **bestätigte falsche Werte hinzufügte**, die f40d34b nicht las: 15 Bilder,
2,000 -> 12000, 42,000 -> 142000, 48,000 -> 148000, 60,000 -> 160000, 72,000 -> 172000. Ablauf: Der Strich gehört zur
Zeile, 42000 passt nicht mehr, 142000 (ratio 0,04) und 92000 (Strich + 4 als breite 9, 0,28) passen; der Lage-Entscheid
wählte 142000; die Erkennung las "142,000", unsicher gegen 42000, und die Rettung "nur eine 1 knapp" (`tag`, zwei Bilder)
bestätigte es. Die alte Ausnahme "nicht nur eine führende 1" griff nicht, weil 42000 gar nicht passte. Die Aussage vom
Vorabend "der Lage-Entscheid fügt keinem Angriff eine Fehllesung hinzu" war damit falsch. Behoben durch die drei
Bedingungen oben (Gewinner nie "bekannter Wert + 1", gleiche Endung und andere Stellenzahl, keine Rettung über einen
Wert aus dem Lage-Entscheid). Regression: `test/fixtures/hud/signature/attacks/42000-bar-left.png`,
`2000-bar-left-grey.png` und ein Test über alle Ausschnitte (Strich 2/3 px, Abstand 1/2 px, Anfang 3 Spalten
abgeschnitten); beide Tests schlagen mit dem Stand vom Vorabend fehl.

Gemessen mit `fix7/tiescan2.mjs` (ganze Kette an jedem Bild, an dem die Schild-Schrift mit oder ohne Lage-Entscheid
einen falschen Wert liest, und an jedem, an dem sie den markierten liest):

| Stand | Lage-Entscheid ändert die Schild-Schrift | davon anderer Wert als markiert | Kette falsch (Bilder) | davon durch den Lage-Entscheid | Kette richtig |
|---|---|---|---|---|---|
| Vorabend (`builds/retrain6-final-v1`) | 363 | 148 (139 Bilder) | 78 (65 Bilder) | 18 (15 Bilder) | 2.172 |
| **jetzt** | 220 | 34 (30 Bilder; die Kette las keines) | **59 (49 Bilder)** | **0** | 2.169 |

**Offen, schon in f40d34b:** Die 59 Fehllesungen (49 Bilder) liest f40d34b genauso, alle als bestätigter Kontakt
(nachgeprüft mit `fix7/verify.mjs`: 59 von 59, Tracker im 0,9-s-Takt). Es sind dieselben zwei Fälle wie bei der
verblassten 1, nur mit beiden Richtungen: Strich vor der Zahl wird eine führende 1 (2,000 -> 12000, 7,080 -> 17080,
42,000 / 48,000 / 60,000 / 72,000 -> 1…; 41 Fälle) und die ersten 3 Spalten einer führenden 1 abgeschnitten (17,200 ->
7200, 17,080 -> 7080; 18). 45 kommen über die Rettung "nur eine 1 knapp" (`tag`), 14 lesen beide Leser sicher (`both`).
Für das Auge zeigt das Bild bei voller Deckung den falschen Wert. Kein Leser, der nur Ziffern ansieht, kann das
unterscheiden; helfen kann nur die Lage zum Pin (der Abstand Pin -> erste Ziffer ist fest). Gemessen
(`fix7/gap2.mjs`, Pin aus `pin.ts`, ganze Pixel): echte Ausschnitte meist 4–6 px (0,6–1,0 Ziffernbreiten), aber mit
Ausreißern von 1–3 px (Flug 2, 11,520 / 17,200 / 16,960) und 8–9 px (11,520 und 17,200 richtig gelesen); Strich
0–3 px, abgeschnittene 1 8–9,5 px. Das trennt nicht ohne neue Verluste an echten Schildern; eine Prüfung braucht eine
genauere Pin-Kante (Teilpixel) und ist nicht Teil dieses Stands. Die stumpfe Alternative "Werte, deren Zwilling mit
einer 1 mehr/weniger bekannt ist, nie lesen" hielte alle 59 und die 76 der verblassten 1 auf, kostet aber 12 der 47
richtig gelesenen Kästen (2,000, 7,080, 17,080, 17,140, 17,200, 60,000, 72,000), darunter den ganzen Gewinn an Satz 6.

Messstand: `sigbench/loso6.mjs`, `diag6.mjs`, `swapchain6.mjs`; Angriffe `retrain6/attacks` (`fade1.mjs` neu),
`adv-r6/tiescan.mjs`, `fix7/tiescan2.mjs`; Endstand `sigbench/builds/retrain6-final` (= `builds/fix7`).

### Mehrbild-Prinzip: lockerer pro Bild, Bestätigung über verschiedene Blicke (2026-11-29)

Vorgabe des Besitzers: bei den Radar-Signaturen einen Schritt zurück, weniger strenge Filter pro Bild, die Korrektur
über mehrere Bilder, weil sich beim Anfliegen der Hintergrund schnell ändert. Die Regel "eine falsche Zahl wird nie
ein bestätigter Kontakt" gilt unverändert.

**Wie belastbar die Zahlen sind.** Alle Zahlen hier sind In-Sample: alle sechs Sitzungen sind schon Lernmaterial, und
mehr noch, die Grenzen der Stufen und die Einstellungen des Trackers wurden an genau diesen Kästen und Zeitachsen so
gewählt, dass dort kein Fehler auftritt (Stufen L3+ brachten 25,980 -> 25080, L6+ 80,000 -> 60,000, L8 48,000 -> 46,000;
Tracker-Varianten mit falschen Bestätigungen an x4 wurden verworfen). "0 falsch" an den sechs Sitzungen ist deshalb
kein unabhängiger Beleg, nur "verträglich mit". Unabhängig davon sind nur die Angriffe, und die zeigen, dass die
lockeren Stufen pro Bild viel öfter falsch lesen (verblasste 1: `strong` 282 richtig / 76 falsch, alle Stufen
1.491 / 301); die Sicherheit hängt damit am Tracker. Die gespeicherten Bilder sind dünn (~4,5 s Abstand), live laufen
~3,5 Bilder/s. Die ehrliche Prüfung ist der nächste Flug mit dem Dev-Schalter „Radar: jedes Bild speichern (dicht)“.

**Pro Bild** (`readSignatures`) hat jede Lesung eine Stufe (`tier`), Pin-Filter unverändert:

| Stufe | Bedingung | Kästen (208) richtig/falsch | Negative falsch |
|---|---|---|---|
| `strong` | die frühere Lesung (Lexikon-Schwellen oder "nur eine 1 knapp", `TAG_FIT_MIN`, Teilpixel-Probe) | 47 / 0 (Kasten für Kasten wie vorher) | 0 von 6.656 |
| + `firm` | dasselbe ohne `TAG_FIT_MIN` (Probe bestanden) | 63 / 0 | 0 |
| + `weak` | beide Leser lesen denselben Wert, Lexikon nur knapp vorn (`WEAK_LEXICON`: margin > 0, gap ≤ 4, other ≤ 0,2, nicht aus dem Lage-Entscheid), oder `firm`, das die Probe nicht besteht | 133 / 0 | 0 |

Ganze Bilder: vorher 46 richtig / 0 falsch, jetzt 133 / 0. Das Lexikon allein und die Schild-Schrift allein ergeben
weiter nie eine Lesung (das Lexikon allein liest ein unbekanntes Schild in jedem Bild gleich falsch: 25,980 -> 25080 in
6 von 6 Bildern). Was einer allein liest, geht als Widerspruchs-Kandidat (`SignatureHint`) an den Tracker. Ohne Pin
wird weiter nichts gelesen (Scan-Panel "12,000" und HUD-Zahlen wiederholen sich über Bilder; jede Abstimmung würde sie
bestätigen).

**Über mehrere Bilder** (`SignatureTracker`, live über `liveFrame`):
1. Sofort: `strong` + `sure` und kein bekannter Zwilling mit einer 1 mehr oder weniger (112 der 322 Werte haben einen,
   darunter 2,000, 7,080, 17,080, 17,200, 42,000, 48,000, 60,000, 72,000), kein Widerspruch (3.).
2. Sonst 3 verschiedene Blicke in 20 s auf derselben Spur (Wert und Lage: die Lesung gehört zur nächsten Spur des Werts,
   deren letzte Lesung höchstens 40 px + 150 px/s seither entfernt ist), mindestens einer `firm`, bei 1-Zwillingen zwei
   `strong` (`twinStrongLooks` 2). Ein Blick ist neu, wenn er ≥ 600 ms nach jedem gezählten Blick der Spur kommt und der
   Hintergrund ums Schild sich von jedem gezählten um ≥ 5 unterscheidet (`lookDiff`, siehe unten).
3. Widerspruch blockiert hart (`conflictingSignatures`): ein Wert mit einer Ziffer anders, einer 1 mehr/weniger oder
   beidem (14,160 -> 4180) in den letzten 20 s, als Lesung jeder Stufe oder als Kandidat, irgendwo im Band, oder ein
   solcher Wert wird schon angezeigt -> nichts, auch nicht sofort.

Feste Anzeigen werden weiter in Bildern gezählt (sie haben keinen wechselnden Hintergrund und können über Blicke nie
bestätigt werden; nur der Sofort-Weg könnte, und für den gilt die Regel unverändert). Bitgleiche Bilder sind für den
Tracker eine Wiederholung, auch wenn der Fehlersuche-Schalter sie für den Trace neu liest.

**Hintergrund ums Schild** (`signatureLook`/`lookDiff`): Rand von einer Pinhöhe um die Platte, jedes 2. Pixel, am Pin
ausgerichtet, ohne die Platte; mittlere absolute Abweichung der Helligkeit nach Abzug des Medians der Differenzen.
Dünne helle Striche und Schrift (Zylinderhut nach Öffnen mit 5x5 über 18, um 1 px verbreitert) zählen nicht: In den
echten Bändern liegt etwa eine Pinhöhe unter dem Schild das Kursband (0/20/40/60 und Striche), das schon beim leichten
Gieren scrollt; ohne diese Maske machte das aus einem stillen Bild "neue Blicke" (Folgen-Angriff "hud" unten). Gemessen
mit genau diesem `lookDiff` (`mf/fix2/lookstats3.mjs`):

| Paare | n | Wert |
|---|---|---|
| aufeinanderfolgende gespeicherte Bilder, gleicher Wert (~4,5 s) | 34 | zwei Gruppen: 25 Paare 1,5–4,3 (24 davon unter 3,3; dunkler Himmel, nichts geändert), 9 Paare 6,9–15,8 |
| dasselbe Bild ±0,5 px, Helligkeit ±4 %, Rauschen (wie `dense`) | 96 | Median 0,9, höchstens 2,0 |
| dasselbe Bild 1 px verschoben | 126 | höchstens 1,7 |
| nur Helligkeit x0,85 / 0,92 / 1,08 / 1,15 | 118–132 | höchstens 2,1 / 1,4 / 2,2 / 2,7 |

`lookMinBg` 5 liegt knapp 2x über dem höchsten Rauschen und zwischen den beiden Gruppen; 4, 5 und 6 ergeben an den
Zeitachsen dasselbe, 3 fast (seq 56 statt 55, dense 251 statt 249). Der Rand
ohne Maske (Stand vor der Nachprüfung) gab an denselben Paaren Median 9,2 mit 10 von 34 unter 6 und beim Rauschen bis
6,5; dort maß er zum Teil HUD. Folge für die Anzeige: In den gespeicherten Sitzungen ändert sich der Hintergrund um die
meisten Schilder auch über 4,5 s kaum (Schilder vor dunklem Himmel). Ob er sich beim echten Anflug schnell genug
ändert, zeigt erst der dichte Flug; der Dev-Schalter schreibt `bgDiff` jeder Lesung in den Trace.

**Zeitachsen der sechs Sitzungen** (angezeigt während sichtbar; FALSCH bestätigt überall 0):

| Sitzung | real vorher / jetzt | seq | x4 | dense |
|---|---|---|---|---|
| flight1 | 20 / 19 von 31 | 23 / 21 | 84 / 76 von 124 | 91 / 84 von 124 |
| flight2 | 12 / 9 von 54 | 17 / 11 | 54 / 38 von 216 | 91 / 60 von 216 |
| set3 | 10 / 8 von 35 | 12 / 8 | 59 / 32 von 140 | 67 / 51 von 140 |
| set4 | 5 / 5 von 16 | 5 / 4 | 20 / 20 von 64 | 29 / 18 von 64 |
| set5 | 2 / 2 von 30 | 2 / 2 | 8 / 8 von 120 | 5 / 0 von 120 |
| set6 | 21 / 9 von 40 | 24 / 9 | 84 / 36 von 160 | 88 / 36 von 160 |
| **Summe** | **70 / 52** von 206 | **83 / 55** | **309 / 210** von 824 | **371 / 249** von 824 |

`dense`: jedes gespeicherte Bild als 4 Ersatzbilder im Live-Takt (285 ms; ±0,5 px verschoben, Helligkeit ±4 %,
Rauschen), Bilder einer Sitzung direkt hintereinander. Der Hintergrund ändert sich darin nur zwischen den gespeicherten
Bildern; das bildet "still auf einen Kontakt schauen" ab, nicht den Anflug. **Auf allen vorhandenen Zeitachsen zeigt der
neue Stand deutlich weniger an als der alte** (real 52 statt 70), obwohl pro Bild fast dreimal so viele Schilder
gelesen werden: Die Kontakte haben dort 1–3 gespeicherte Bilder, 3 verschiedene Blicke kommen selten zusammen, die
1-Zwillinge (set6: 17,080) werden nicht mehr aus einem Bild angezeigt, und der Widerspruch blockiert öfter (Doppelfehler,
angezeigte Zwillinge). Varianten (gleiche Lesungen, nur der Tracker; real / seq / x4 / dense): `minLooks` 2: 57 / 60 /
230 / 249; ohne 1-Zwillings-Regel: 69 / 76 / 274 / 323; nur Zeit statt Hintergrund (`lookMinBg` 0): 57 / 67 / 315 /
264; `twinStrongLooks` 1 und Blicke ohne Spur: unverändert 52 / 55 / 210 / 249. Vor der Nachprüfung (Rand ohne HUD-Maske,
einfacher Widerspruch, `twinStrongLooks` 1): 58 / 69 / 246 / 301.

**Folgen-Angriff** (`mf/review-safety/seqatk-r.mjs`): je echtem Ausschnitt ein künstlicher Kontakt aus 20 Bildern im
Live-Takt, Hintergrund je Bild neu (heller Fleck mit Zufallslage/-größe/-helligkeit, auf der Platte halb, auf Ziffern
und Pin kaum), Teilpixel-Lage je Bild neu, dazu ein Glyphen-Fehler: verblasste führende 1 (fade1), Strich vor der Zahl
(barL), erste 3 Spalten abgeschnitten (clipL), obere rechte Ecke der 8 verblasst (8 -> 6). Spalte `minLooks` 2 mit
`twinStrongLooks` 2; vor der Nachprüfung gab `minLooks` 2 bei wechselndem Strich 4 statt 2. `fest` = gleiche Stärke in
jedem Bild (1,0 bzw. 0,8), `wechselnd` = Stärke je Bild 0,4/0,6/0,8/1 (die Annahme des Besitzers), `gleich` = 20
bitgleiche Bilder (ohne repeat), `hud` = Fehler fest, Hintergrund und Lage gleich, nur ein Strichband unter der Platte
scrollt je Bild um 3 px (Kursband), `ohne` = kein Fehler (Stärke der Regel). Falsch bestätigte Kontakte (fade1 / barL /
clipL / 8->6):

| Szenario (Kontakte 100 / 189 / 100 / 31) | vorher | vor der Nachprüfung | jetzt | jetzt, `twinStrongLooks` 1 | jetzt, `minLooks` 2 |
|---|---|---|---|---|---|
| fest 1,0 | 12 / 8 / 8 / 0 | 12 / 8 / 7 / 0 | **12 / 4 / 5 / 0** | 12 / 8 / 6 / 0 | 12 / 4 / 5 / 0 |
| fest 0,8 | 14 / 6 / 0 / 0 | 6 / 5 / 0 / 0 | **5 / 4 / 0 / 0** | 5 / 5 / 0 / 0 | 6 / 4 / 0 / 0 |
| wechselnd | 9 / 4 / 5 / 1 | 1 / 2 / 0 / 0 | **0 / 2 / 0 / 0** | 0 / 2 / 0 / 0 | 0 / 2 / 0 / 0 |
| gleich | 4 / 5 / 4 / 0 | 0 / 0 / 0 / 0 | **0 / 0 / 0 / 0** | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| hud | 4 / 5 / 4 / 0 | 2 / 5 / 2 / – | **0 / 0 / 0 / 0** | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| ohne Fehler: richtig bestätigt (von 189) | 79 | 83 | **75** | 83 | 75 |

Der eine Fall "wechselnd fade1" vor der Nachprüfung war 14,160 -> 4180 (Doppelfehler; 14160 wurde an derselben Stelle
gelesen und gemeldet, blockierte aber nicht). `twinStrongLooks` 2 halbiert fest barL (8 -> 4) und kostet an den
Zeitachsen nichts, im Angriff ohne Fehler 8 von 83 richtig bestätigten Kontakten; übernommen. Eine Rücknahme
angezeigter Kontakte bei einem später auftauchenden verwechselbaren Wert half in keinem Szenario und kostete 4 Anzeigen
an `dense`; nicht übernommen.

Gespeicherte Strich-/Abschneide-Bilder (fix7 + adv-r6, 79): `strong` liest 49 falsch wie vorher (`firm`/`weak` keines).
Je Bild ein Tracker mit 4 bitgleichen Bildern: **ohne** Wiederholungs-Kennzeichen (schlechtester Fall) bestätigt der
alte Stand alle 49, der neue keines; **wie live** (bitgleiche Bilder als Wiederholung) bestätigt der alte Stand
10 (seine Sofort-Lesungen), der neue keines (alle sind 1-Zwillinge). Verblasste 1 (`fade1.mjs`, 6.972 Bilder) pro
Bild: `strong` 282 richtig / 76 falsch (wie vorher), + `firm` 384 / 114, + `weak` 1.491 / 301. Die übrigen
Angriffssuiten pro Bild wurden nicht neu gerechnet: `strong` ist Kasten für Kasten die alte Lesung, `firm` liegt
zwischen den Analyse-Stufen L1 und L2, alle Stufen zusammen in Stufe A (ohne Werte aus dem Lage-Entscheid); dort lagen
wash 0 / 6 / 83, subst2c 2 / 9 / 177, rock / lead / cockpit 0 / 0 / 18, 46, 0 (L0 / L2 / A).

**Was das nicht aufhält:** ein Glyphen-Fehler, der in jedem Blick gleich ist und bei dem weder der wahre Wert noch ein
Zwilling auftaucht (eine 1, die beim ganzen Anflug überstrahlt bleibt; ein Strich, der stehen bleibt): fest 1,0 noch
12 / 4 / 5. Das Mehrbild-Prinzip greift hier per Konstruktion nicht (der Hintergrund wechselt, der Fehler nicht); bei
voller Deckung zeigt das Bild für das Auge den falschen Wert. Helfen kann nur ein geometrischer Leser (Abstand Pin ->
erste Ziffer mit Teilpixel-Genauigkeit, Breite der Zeile gegen Ziffernzahl), offen. Die Anleitung sagt das.

**Nachprüfung 2026-11-29** (gefunden und behoben): Doppelfehler 14,160 -> 4180 blockierte nicht (jetzt
`conflictingSignatures`); 7080 wurde neben einem noch angezeigten 17080 bestätigt, wenn 17080 länger als 20 s nicht
gelesen war (jetzt Widerspruch auch gegen angezeigte Kontakte); der Hintergrund-Rand maß das Kursband mit (jetzt
HUD-Maske, `lookMinBg` an `lookDiff` selbst neu gemessen, 6 -> 5); Blicke wurden je Wert über das ganze Band gezählt,
drei Einzel-Fehllesungen an drei Schildern bestätigten (jetzt je Spur); mit dem Fehlersuche-Schalter galten bitgleiche
Bilder nicht als Wiederholung (jetzt `liveFrame`, gleiches Verhalten mit und ohne Schalter); das dichte Speichern
rotierte erst nach 25 Bildern je App-Start (jetzt beim ersten Bild). Dazu Tests für die Fälle, die vorher keine Prüfung
fing (zwei Blicke nie, `TAG_FIT_MIN` in der Hauptlage, Lage-Entscheid nie `weak`, Kandidaten im Live-Weg, dichtes
Speichern standardmäßig aus). `minSpreadMs` wirkt bei den Standardwerten für Blicke nicht (3 Blicke je ≥ 600 ms
auseinander liegen schon ≥ 1,2 s auseinander), nur bei freien Lesungen.

Rechenzeit: Median je Bild an allen sechs Sitzungen 84 ms gegen 85 ms vorher (`replay6`, gleiche Maschine,
nacheinander); `signatureLook` mit HUD-Maske kostet ~0,6 ms je Lesung (vorher 0,02 ms), `lookDiff` 0,01 ms.

Messstand: `scratchpad/mfbench` (Kopie von sigbench, `lib.mjs` reicht `hints` durch und wertet je Stufe aus),
`scratchpad/mf/build` (`replay6.mjs` Zeitachsen inkl. dense, `saved2.mjs`), `scratchpad/mf/review-safety`
(`seqatk-r.mjs` Folgen-Angriff mit "hud", `trk.mjs` Tracker-Fälle), `scratchpad/mf/review-measure` (`saved2-live.mjs`),
`scratchpad/mf/fix2` (`lookstats3.mjs`, Ergebnisse `final/`); Builds `sigbench/builds/mf-fix2` (dieser Stand),
`mf-v3` (vor der Nachprüfung) und `retrain6-final` (vorher).

### Immer etwas zeigen: unsichere Kontakte mit Alternativen, Klasse Bodenvorkommen/Bergung (2026-11-29)

Entscheidung des Besitzers (wörtlich): „Das größte Problem ist es aktuell eher, dass er durch die Konflikte teilweise
gar nichts anzeigt. Wir bauen das Ganze nochmal um, sodass er immer etwas anzeigt; wenn er sich unsicher ist bei einer
Ziffer, zeigt er beide als Möglichkeit an, und zwar bis: 1. die Signatur eine komplett andere ist (durch z. B. Drehen
des Schiffes), 2. er mit Sicherheit die Zahlen bestätigen kann.“ Dazu: „Also quasi, dass er bei Unsicherheit anzeigt
z. B. '2x Beryl oder 3x Copper'“ und „Die Eingrenzung von den FPS und ROC Werten nehmen wir auch mit dazu.“ Die
frühere Regel „lieber nichts“ gilt damit nicht mehr; geblieben ist: **Ein bestätigter (unmarkierter) Kontakt zeigt nie
einen falschen Wert und nie die falsche Klasse.** Unsichere Kontakte sind immer markiert (gelb, „?“).

**Wie belastbar die Zahlen sind.** Alles In-Sample: dieselben sechs Sitzungen wie beim Mehrbild-Prinzip (Lernmaterial),
und mehrere Regeln wurden an genau diesen Zeitachsen nachgezogen (Wiederbelebung, lockerer Kandidat auf ,000 verbindet
nicht: Satz 6, 89,080). Unabhängig sind nur die Angriffe. Die Zeitachse `dense` sind künstliche Varianten der
gespeicherten Bilder, kein echter Flug.

**Kontakt statt Wert.** Der Tracker (`ocr/tracker.ts`) führt je Schild einen Kontakt (Lage + verwandte Werte) und
zeigt ihn sofort:
- *Unsicher*: alle Werte, die an diesem Schild gelesen (beide Leser) oder gemeldet (ein Leser allein, `SignatureHint`;
  neu auch lockere Kandidaten `LOOSE_HINT`: Lexikon knapp, sein Zweitbester knapp dahinter, bis zu drei passende Werte
  der Schild-Schrift) wurden, dazu die ungesehenen **Zwillinge** jedes gelesenen oder gemeldeten Werts (`twinsOf`: eine
  1 mehr/weniger; 8/6, 5/6; über die Klassengrenze jede Ziffer; Doppelfehler 1 + 8/6, 5/6 bzw. 1 + Strich zu 0 über die
  Klassengrenze). Nach Beleg geordnet (Blick `strong` 4, `firm` 3, `weak` 2, Kandidat 1 je Bild, locker 0,5, Zwilling
  die Hälfte seiner Quelle), höchstens 3, Rest „…“. Alle Werte auf ,000 sind ein Eintrag (Klasse).
- *Bestätigt*: Beleg wie im Mehrbild-Prinzip (eine Lesung `strong`+`sure`, oder 3 verschiedene Blicke, einer `firm`),
  jetzt je Kontakt gezählt, und kein Zwilling und kein Gegenkandidat im Fenster: über die Klassengrenze (`cross`),
  systematisches Paar (1, Strich, Doppelfehler: `pair`), zwei Werte auf ,000 (`kilo`, nur für die Zahl), sonst Erz gegen
  Erz mit Übergewicht (`domLooks` 4: Gegenkandidat nie `firm`, nur ein Bild oder seitdem 3 neue Blicke). Die Klasse über
  alle Werte auf ,000 zusammen, aufgehalten nur von Erz-Werten am Kontakt (jeder, auch ein ferner Kandidat eines Lesers:
  kostete an den Sitzungen nichts) und von Erz-Zwillingen jedes Werts auf ,000 am Kontakt, auch nur (locker) gemeldeter
  (Angriff „12,900 mit ganz verblasster 9“: die Erkennung las die Klasse als 124,000, 12,000 nur locker; kostete real
  21 → 18 bestätigte Klassen-Paare). Ein ferner Wert auf ,000 nimmt einem Erz nichts weg (nur verwechselbare Werte halten
  auf).
- *Ende*: (a) ganz andere Signatur an derselben Stelle (`replaceFrames` 1; nur lockere Kandidaten ersetzen nie), oder
  weg (2 Bilder weder Lesung noch Pin, 1 s; Pins aller Schilder liefert `readSignatures` in `options.pins`) und ein
  neuer, nicht verwandter Kontakt erscheint danach; (b) bestätigt bleibt bestätigt, außer beide Leser lesen danach dort
  einen widersprechenden Wert (oder ein Leser einen systematischen Zwilling): dann wieder unsicher; (c) Notablauf 45 s
  nach der letzten Beobachtung. Ein nach (a) beendeter Kontakt lebt 45 s lang wieder auf, wenn an seiner Stelle ein
  gleicher oder verwechselbarer Wert kommt (eine einzelne Fehllesung beider Leser hatte ihn ersetzt; ein lockerer
  Kandidat auf ,000 allein verbindet nie). Wechseln sich zwei Kontakte so an derselben Stelle ab (A, B, wieder A), halten
  die Werte des anderen aus der anderen Klasse die Bestätigung 20 s lang auf (Tracker-Angriff 8c, abwechselnd 7,080 und
  72,000: sonst sammelte die Klasse über die Wiederbelebungen Blicke).
- *Klasse beim Lesen* (`readSignatures`, `KILO_RULES`): Endet der beste Wert auf ,000, wird zusätzlich die Klasse
  beurteilt (Lexikon-Abstände nur gegen Werte außerhalb der Klasse, Schild-Schrift: nur Werte auf ,000 passen, die
  Erkennung liest gierig „…000“, gleiche Stufen und Teilpixel-Probe). Lesung nur der Klasse: `exact: false`.

**Kosten der Zwillinge** (an den 322 Werten): 30 von 122 Werten außerhalb ,000 werden nie genau bestätigt (10 haben
einen Erz-/Wrack-Zwilling wie 17,080 / 7,080, 4,180 / 14,160; 21 einen auf ,000 wie 4,300 / 4,000, 2,400 / 2,000,
12,900 / 12,000), 22 von 200 Werten auf ,000 nie als Klasse (2,000, 3,000, 4,000, 6,000, 8,000, 10,000, 12,000,
14,000 …, alle mit einem Erz- oder Wrack-Nachbarn). Sie stehen dann immer als „A oder B“ da. 47 Werte auf ,000 haben gar
keinen Zwilling (nur bei ihnen kann auch die Zahl bestätigt werden).

**Zeitachsen** (Paar = ein sichtbares Schild in einem Schritt; 17 bzw. 68 Paare haben einen unbekannten Wert:
25,980, 89,080, 12,254, 24,670; vorher = `mf-fix2`, nachher = dieser Stand; `scratchpad/unsure/replay-u.mjs`):

(Diese Tabelle zählt Erz und Klasse zusammen und ordnet ein Schild jedem passenden Kontakt irgendwo im Bild zu; die
strengere Zählung, Erz und Klasse getrennt, steht unter „Nachprüfung“.)

| Zeitachse | Paare | etwas gezeigt vorher → nachher | bestätigt richtig | bestätigt FALSCH | unsicher, Wahrheit in Liste | unsicher, Wahrheit fehlt | Ø Länge Liste | ,000: gezeigt / Klasse bestätigt |
|---|---|---|---|---|---|---|---|---|
| real | 208 | 53 (25,5 %) → 180 (86,5 %) | 53 → 64 | 0 → 0 | 112 | 4 (alle unbekannte Werte) | 1,68 | 5/46 → 44/46 / 18 |
| seq | 208 | 56 → 180 | 56 → 70 | 0 → 0 | 106 | 4 (unbekannt) | 1,79 | 4 → 44 / 22 |
| x4 | 832 | 214 (25,7 %) → 712 (85,6 %) | 214 → 264 | 0 → 0 | 432 | 16 (unbekannt) | 1,74 | 20 → 172 / 76 |
| dense | 832 | 253 (30,4 %) → 731 (87,9 %) | 253 → 279 | 0 → 0 | 439 | 13 (unbekannt) | 1,85 | 14 → 179 / 77 |

„bestätigt richtig“ vorher: der Wert (bei ,000 die Zahl); nachher: der Wert oder, bei ,000, die Klasse. Je Wert gibt es
Verschiebungen: mehr bestätigt bei ,000 (42,000, 60,000, 72,000 als Klasse), weniger bei Werten mit Zwilling (4,300,
21,500 und die schon vorher nie bestätigten 17,080, 17,200, 2,000) und bei 11,565/11,520 an manchen Stellen, wo ein
Kontakt zwischendurch ersetzt wurde.

Jede Liste ohne die Wahrheit gehört zu einem Schild mit unbekanntem Wert (25,980 als 25080; 89,080 als 6800/Klasse):
Ein unbekannter Wert kann nie Kandidat sein. Bei bekannten Werten fehlte die Wahrheit an den Sitzungen nie (in den
Angriffen schon, siehe unten und „Nachprüfung“). Erste Anzeige je Episode:
Median 0 s (real P90 0 s, dense P90 0,3 s; vorher dense P90 1,7 s, und nur 30 von 92 Episoden überhaupt), bestätigt
P90 real 4,8 s (vorher 4,8), dense 1,1 s (vorher 1,7). Episoden mit Anzeige: real 108 von 120 (vorher 33), dense 88 von
92 (vorher 30). Im Bild beobachtet, aber nichts angezeigt: 6 Paare real, 17 dense (ein Bild Verzögerung beim Ersetzen). Phantome (Anzeige an einer Stelle ohne Schild): 0 auf allen Zeitachsen (alle 815
Beobachtungen der gespeicherten Bilder liegen an Schildern; 15 Pins ohne Schild, z. B. Cockpit-Anzeigen unten im Band,
lieferten keinen Kandidaten). Veraltete Anzeige (Schild weg, Kontakt noch da): höchstens 37,6 s real / 38,5 s dense,
begrenzt durch die 45 s (vorher bis 44,5 s).

Warum unsicher (Paare mit Wahrheit in der Liste, dense): Zwilling 124, zu wenige Blicke 103, nur Kandidaten 69, Klasse
mit Zwilling 45, Klasse zu wenige Blicke 31, abwechselnd (contested) 47, kein Blick `firm` 13, systematisches Paar 7.
Konflikte im alten Sinn (`cross`, `rival`) halten kaum noch etwas auf; was bleibt, ist fehlender Beleg und das, was die
Regel absichtlich offen lässt (Zwillinge).

**Varianten** (gleiche Lesungen, nur Tracker; bestätigt richtig real / x4 / dense, „Wahrheit fehlt“ x4):

| Variante | real | x4 | dense | fehlt x4 | Bemerkung |
|---|---|---|---|---|---|
| Standard | 64 | 264 | 279 | 16 | |
| ohne Übergewicht (`domLooks` ∞) | 64 | 264 | 279 | 16 | greift an den Sitzungen nie |
| Zwillinge über die Klasse nur Strich (`crossTwins: 'stroke'`) | 68 | 280 | 290 | 16 | Tracker-Angriff „nur der falsche Wert, sicher“: 2,400/2,000, 4,300/4,000, 21,200/21,000 falsch bestätigt |
| `maxAlternatives` 5 / 2 / 1 | gleich | gleich | gleich | 16 / 19 / 24 | 3 enthält die Wahrheit so oft wie 5 |
| `replaceFrames` 2 | 64 (gezeigt 173) | 263 | 277 (gezeigt 717) | 16 | |
| `holdMs` 20 s | 60 | 226 | 272 | 16 | |
| `goneFrames` 1 | 62 | 264 | 279 | 16 | |
| abwechselnd auch innerhalb der Klasse | – | 244 | 276 | | verworfen |
| ohne Wiederbelebung (Zwischenstand) | 65 | 220 | 225 | | eine Fehllesung beendete einen bestätigten Kontakt endgültig |
| Werte eines ersetzten Kontakts halten 20 s auf (alle, andere Klasse; ohne Wiederbelebung) | 44 / 57 | 152 / 172 | – | | verworfen |

**Angriffe** (alle mit diesem Stand, Kontakt = 20 Bilder im Live-Takt mit wechselndem Hintergrund und Teilpixel-Lage;
„FALSCH“ = irgendwann ein bestätigter Kontakt mit falschem Wert oder falscher Klasse; „nur Alternative“ = der Wert, den
der Angriff erzeugt, stand nur als markierte Alternative da):

| Folgen-Angriff (`seqatk-u.mjs`) | Kontakte | FALSCH vorher → nachher | etwas gezeigt vorher → nachher | bestätigt richtig vorher → nachher | nur Alternative |
|---|---|---|---|---|---|
| fest, verblasste 1 / Strich / abgeschnitten / 8→6 | 100 / 189 / 100 / 31 | 12 / 4 / 5 / 0 → 0 / 0 / 0 / 0 | 12 / 4 / 8 / 0 → 63 / 172 / 91 / 25 | 0 / 0 / 3 / 0 → 0 / 18 / 3 / 4 | 34 / 52 / 33 / 14 |
| fest, Stärke 0,8 | dieselben | 5 / 4 / 0 / 0 → 0 | 6 / 4 / 12 / 0 → 91 / 173 / 96 / 26 | 1 / 0 / 12 / 0 → 1 / 18 / 14 / 4 | 35 / 49 / 35 / 16 |
| wechselnde Stärke | dieselben | 0 / 2 / 0 / 0 → 0 | 22 / 5 / 18 / 0 → 97 / 176 / 96 / 26 | 22 / 3 / 18 / 0 → 22 / 21 / 18 / 5 | 37 / 56 / 36 / 12 |
| bitgleich (static) | dieselben | 0 → 0 | 0 → 38 / 150 / 65 / 14 | 0 → 0 / 11 / 0 / 2 | |
| HUD-Striche scrollen | dieselben | 0 → 0 | 0 → 38 / 153 / 64 / 13 | 0 → 0 / 11 / 0 / 2 | |
| ohne Fehler (clean) | 189 | 0 → 0 | 75 → 179 | 75 → 70 | |

Vorher wurden die systematischen Fehler bestätigt (17,200 → 7,200, 14,160 → 4,180, 2,000 → 12,000, 7,080 → 17,080,
42,000 → 142,000); jetzt stehen sie als „7,200 oder 17,200“ da. Kontakte, deren Liste in mindestens einem Bild die
Wahrheit nicht enthielt (fest: 26 von 420): fast alle haben einen unbekannten Wert (25,980, 24,670, 89,080) oder einen
Lesefehler über zwei Glyphen, den kein Zwilling abdeckt (16,960 → 8,360; 3,170 mit Strich → 7,170/7,110; 17,080 mit
Strich → 1,700); einzelne nur im ersten Bild, bevor der Zwilling dazukam.

Klassen-Angriffe am Bild (`seqatk-u.mjs --synth`, `renderNumber`: WAHR mit Ziffern aus echten Schildern gesetzt, je Bild
mit FALSCH überblendet, Anteil 0,3–0,9 wechselnd / fest 0,6 / ganz; Paare 12,900/12,000, 7,080/72,000, 7,080/7,000,
2,400/2,000, 17,200/117,000, 4,300/4,000, 3,600/3,000, wo bekannt in beide Richtungen, je 4 Schilder): **0 FALSCH**
(vorher bei „ganz“: 4, 2,000 → 2,400 dreimal, 4,300 → 4,000), gezeigt 45 / 45 / 46 von 48 (vorher 0 / 0 / 4), der Wert
des Angriffs in 44 / 45 / 46 Fällen nur als Alternative. Liste ohne Wahrheit (in mindestens einem Bild): 17 / 21 / 28
Kontakte, vor allem 7,080 → 72,000 und 17,200 → 117,000 (die Lesung landet auf 7,200, 1,700, 3,200 …: zwei
Glyphen-Fehler, kein Zwilling).

Tracker-Angriffe (`trk-u.mjs`, Lesungen von Hand): die 7 früheren Fälle 0 falsch; Klassen-Paare in 4 Mischungen
(a: nur der falsche Wert, beide Leser sicher; b: Mehrheit falsch, Wahrheit einmal `weak`; c: abwechselnd; d: falsch
`firm`, Wahrheit nur als Kandidat jedes 4. Bild), 60 Folgen: vorher 17 falsch (alle a, dazu b bei 7,080/72,000),
nachher 2: **7,080 ← 72,000 in a und b**. 72,000 ist mit 7,080 durch keinen einzelnen Glyphen-Fehler verbunden (kein
Zwilling); liest der Leser dort sicher 72,000 und taucht 7,080 nie (a) oder nur einmal ganz am Anfang (b) auf, wird
die Klasse bestätigt. Abhilfe, die das abfängt (Werte eines an derselben Stelle ersetzten Kontakts halten 20 s auf),
kostete ein Drittel der Bestätigungen und wurde verworfen. Am Bild trat es nicht auf.

Künstliche Kontakte auf ,000 (2,000 … 120,000, 16 Werte je 4 Schilder, ohne Fehler): etwas gezeigt 61 von 64 (vorher
2), Klasse bestätigt 2 (vorher 2), Wahrheit (Klasse) in jeder Liste. Die gesetzten Schilder sind für beide Leser schwer
(vorher fast nie eine Lesung); die Klasse wird bei ihnen selten sicher, aber immer als Möglichkeit gezeigt.

Je Kasten (`box-u.mjs`, 223 markierte Schilder, 6.781 Kästen ohne Schild): genaue Lesung richtig 138 / falsch 0 (wie
vorher); irgendein Kandidat an 198 Schildern (vorher 176), davon mit Wahrheit 193 (die 5 ohne: unbekannte Werte), im
Mittel 1,11 Werte. Kästen ohne Schild: 0 Lesungen, 0 Kandidaten, 0 lockere Kandidaten (15 liefern einen Pin, der nur
„Schild noch da“ bedeutet und nichts anzeigt).

**Rechenzeit** (`cpu.mjs`, alle 346 Bilder, beide Stände abwechselnd im selben Prozess, sonst nichts auf dem Rechner):
Lesen je Bild Median 86,1 → 87,7 ms, Mittel 91,9 → 93,3 ms, P90 118 → 122 ms, CPU (alle Kerne) 97,0 → 100,1 ms je Bild
(+3 %: Klassen-Lesung mit eigener Teilpixel-Probe, lockere Kandidaten, passende Werte der Schild-Schrift). Tracker
0,12 → 0,25 ms je Bild (höchstens 2,1 ms). Wichtig: `isKnown` live über die Menge `knownSignatures` statt
`matchSignature` (40 µs je Aufruf): `twinsOf` fragt je neuem Wert einige hundert Nachbarn; mit `matchSignature` kostete
der erste Blick auf einen Wert bis 60 ms.

**Grenzen und offene Punkte.**
- Ein Fehler, der mehrere Glyphen vom wahren Wert entfernt ist und den beide Leser in jedem Bild sicher lesen
  (Tracker-Angriff 8a/8b: 7,080 → 72,000), wird bestätigt: Kein Zwilling verbindet die Werte, und die Wahrheit taucht
  nie oder nur ganz am Anfang auf. Am Bild (Überblenden der echten Glyphen) trat das nicht auf; der nächste Flug muss
  zeigen, ob es real vorkommt.
- Die Zwillinge kosten Bestätigungen, die vorher möglich waren (17,080, 17,200, 2,000 nie mehr sicher, s. o.). Das ist
  gewollt („lieber unsicher“), kann aber nerven, wenn genau diese Werte häufig sind.
- Wracks (1,700, 1,850, 2,400) gehören nicht zur Klasse (enden nicht auf ,000), sind aber auch Bergung. Wer sie in die
  Klasse nimmt, gewinnt 2,000 als bestätigte Klasse zurück; offen.
- Lockere Kandidaten zeigen mehr an (an den Sitzungen kein Phantom), sind aber an Nicht-Schildern mit Pin nur an 15 Pins
  der gespeicherten Bilder geprüft.
- Alles In-Sample; der Dev-Schalter „Radar: jedes Bild speichern (dicht)“ schreibt jetzt je Kontakt die Kandidaten
  (`votes[].cands`, `why`) und die Anzeige (`contacts[].alt`) mit; der nächste dichte Flug ist der ehrliche Prüfsatz.

Messstand: `scratchpad/unsure` (`replay-u.mjs` Zeitachsen mit Kontakten, `seqatk-u.mjs` Folgen- und Klassen-Angriffe
und künstliche Kontakte auf ,000, `trk-u.mjs` Tracker-Fälle, `box-u.mjs` je Kasten und Negative, `cpu.mjs`,
`chain-u.sh` / `chain-new.sh`, Ergebnisse vorher `out/*-base*`, `out/*mf-fix2*`, nachher `out-final/`, Oberfläche
`ui/`); Builds `sigbench/builds/mf-fix2` (vorher) und `u13` (dieser Stand).

#### Nachprüfung (2026-11-29, zweite Runde)

Eine unabhängige Nachprüfung (Sicherheit, Messung, Oberfläche) fand Lücken; behoben und neu gemessen. Alles weiter
In-Sample (dieselben sechs Sitzungen); unabhängig sind nur die Angriffe.

**Befunde und Änderungen** (`ocr/tracker.ts`, Optionen in `DEFAULT_TRACKER` mit Begründung):
- *Bestätigter Kontakt wanderte zu einem anderen Schild.* Die Reichweite der Zuordnung wuchs mit 150 px/s seit der
  letzten Beobachtung, jeder verwandte Wert (auch ein Kandidat eines Lesers allein) zog den Kontakt samt Bestätigung
  mit, und das hielt ihn am Leben: 3,170 bestätigt, Schiff gedreht, ein Schild 3,370 400 px weiter, nur gemeldet ->
  „3,170“ ohne Zeichen am 3,370-Schild, nach 5 Minuten noch. Jetzt: (1) ein nur verwandter Wert erreicht einen genau
  bestätigten Kontakt, der weg ist (2 Bilder ohne Pin oder 2 s), nur an seiner Stelle (`absentScope` 'exact',
  `absentMs`); (2) ein Kontakt, an dessen Stelle noch ein anderer Pin steht, nimmt keine Gruppe von woanders
  (`pinAware`); (3) fehlt der bestätigte Wert 2 Bilder und 1 s lang, während dort andere Werte stehen, wird er wieder
  unsicher (`offFrames`/`offMs`, Grund `off:W`), und bestätigt wird nur ein Wert, der im selben Bild beobachtet wurde;
  (4) eine Wiederbelebung bringt die Bestätigung nur mit, wenn der bestätigte Wert selbst wiederkommt (sonst
  `revived`). Bei der Klasse schützt `classDemote` 'any' (jeder Erz-Wert am Kontakt nach der Bestätigung macht sie
  wieder unsicher; mit 'read' zog eine Klasse im Angriff A9 zu einem Erz-Schild 60 px daneben).
- *Strichfehler zwischen zwei Erzen* (3/8, 9/0, 6/0, 8/0) waren keine Zwillinge; Bildangriff „nur der Fehler“
  (3,870 zu 3,370 überblendet) bestätigte falsch. Jetzt sind zwischen zwei Erzen alle Strichpaare ungesehene Zwillinge
  (`oreStrokeTwins`): 12 Werte verlieren die genaue Bestätigung (3,370/3,870, 3,385/3,885, 3,540/8,540, 3,570/8,570,
  7,680/7,080, 15,360/15,300, 16,960/16,900, 19,200/10,200 …).
- *Reihenfolge und Deckel*: Ungesehene Zwillinge eines oft gelesenen Fehlers drängten die gemeldete Wahrheit hinter
  das „…“ (3,000 strong, 3,600 jedes zweite Bild gemeldet: „K/3,200/3,400“). Jetzt zuerst, was ein Leser im Fenster
  gelesen oder gemeldet hat, dann locker Gemeldetes, dann ungesehene Zwillinge (`observedFirst` 'loose'). Auch zu
  lockeren Erz-Kandidaten kommen die Zwillinge (`looseTwins`; erstes Bild eines Kontakts nur locker 7,200 an 17,200).
- *Zwei Schilder übereinander* (28 px, beide Pins) ersetzten sich jedes Bild; jetzt ersetzt nichts, solange am alten
  Kontakt noch ein eigener Pin steht.
- *Uhr*: Live gibt `index.ts` eine monotone Uhr (`liveClock`), der Tracker läuft zusätzlich nie rückwärts (`mono`);
  vorher blieb ein Kontakt nach einem Rücksprung der Uhr so lange stehen, wie der Sprung war.
- *Klasse*: Ein Wert auf ,000 konnte über den Weg „genaue Zahl“ bestätigt werden, obwohl am Kontakt ein Erz gelesen
  war (beim Schreiben der Tests gefunden): Was die Klasse aufhält, hält jetzt auch die Zahl auf (`classBlock`). Lockere
  Erz-Kandidaten halten die Klasse auf (`classLooseOre` 'any').
- *Zuordnung über Sprünge*: Ein Schild sprang beim Drehen 95 px in einem Bild, der Kontakt teilte sich (bestätigt und
  daneben unsicher mit demselben Wert). Derselbe Wert reicht jetzt `sameReach` 2 x `trackPx` weit.
- Oberfläche/API: Klassen-Eintrag zu breit fürs Handy (Rahmen abgeschnitten) behoben (`minmax(0, 1fr)`, Umbruch);
  bei 360 px schob zudem das Ortsfeld die Seite seitlich (schon vor dem Umbau), behoben. Tippen auf die Klasse lässt das
  Feld stehen. Bestätigte Einträge und Overlay zeigen die Deutung im selben Format wie die Alternativen („3× Titanium“).
  `label` unsicherer Kontakte beginnt mit „? “, `kind` ist dann 'uncertain'.
- Gemessen und verworfen: Ein Kontakt, der einen bestätigten an derselben Stelle ersetzt, 20 s lang nicht bestätigen
  (gegen zwei falsche Glyphen, die beide Leser sicher lesen, 16,960 -> 8,360): dicht Erz 200 -> 188, Klasse 57 -> 49,
  und im Fall selbst wirkungslos.

**Zeitachsen, strenge Zählung** (`scratchpad/fix3/replay-s.mjs`): ein Schild zählt nur für einen Kontakt höchstens
150/60 px daneben; Erz (genauer Wert) und Klasse getrennt; vorher = `mf-fix2`, Runde 1 = `u13`, jetzt = `f3i`.

| Zeitachse | Paare | etwas gezeigt | Erz bestätigt richtig | Klasse bestätigt richtig | bestätigt FALSCH | unsicher, Wahrheit in / nicht in Liste (jetzt) | Ø Liste | Overlay: neben dem Schild nur falsch bestätigt |
|---|---|---|---|---|---|---|---|---|
| real | 208 | 52 / 178 / 178 | 47 / 45 / 43 | 5 / 18 / 18 | 0 / 0 / 0 | 113 / 4 | 1,84 | 0 / 0 / 0 |
| seq | 208 | 55 / 178 / 178 | 51 / 47 / 45 | 4 / 22 / 22 | 0 / 0 / 0 | 107 / 4 | 1,94 | 0 / 0 / 0 |
| x4 | 832 | 210 / 704 / 704 | 190 / 184 / 176 | 20 / 76 / 76 | 0 / 0 / 0 | 436 / 16 | 1,90 | 0 / 0 / 0 |
| dense | 832 | 241 / 721 / 721 | 227 / 198 / 200 | 14 / 77 / 61 | 0 / 0 / 0 | 447 / 13 | 2,02 | 30 / 8 / 8 |

- **Erz-Bestätigungen sind gegenüber vorher gesunken** (dicht -12 %, x4 -7 %, real 47 -> 43); der Zuwachs bei
  „bestätigt richtig“ in Runde 1 kam ganz aus der Klasse. Verlorene Erz-Paare dicht (31, gewonnen 4): 19 durch Zwillinge
  (15,360/15,300 8, 4,300/4,000 4, 21,500/21,000 4, 16,960/16,900 3; gewollt: „lieber unsicher“), 9 „nichts gezeigt“
  (vorher stand dort zufällig noch der 45-s-Kontakt eines früheren Schilds mit demselben Wert: 11,520 flight1 08-56-21,
  3,170 set3 12-59-23), 3 `contested` (10,620 neben 20,000). x4: 12 Zwillinge, 8 „nichts gezeigt“. Die geteilten
  Kontakte aus Runde 1 (9 Paare dicht) sind mit `sameReach` weg.
- Klasse dicht 77 -> 61: `classDemote` 'any' (s. o.; real und x4 unverändert).
- „Wahrheit nicht in der Liste“: alle bei unbekannten Werten (25,980, 89,080).
- Overlay (wie `index.ts`: Kontakt höchstens 600 ms vor dem letzten Bild gesehen): Schild, neben dem nur ein falsch
  bestätigter Kontakt steht, dicht 8 (vorher 30): jeweils für ein oder zwei Schritte der Kontakt des vorigen
  gespeicherten Bilds an fast derselben Stelle (in `dense` liegen gespeicherte Bilder, die in Wirklichkeit Sekunden
  auseinander sind, 285 ms auseinander). Nur unsichere Kontakte ohne die Wahrheit daneben: real 4, seq 4, x4 16, dense
  23 (davon 16 unbekannte Werte). Ohne die 600 ms (alles unter 3 s, wie die erste Nachprüfung zählte): dense 25 / 55.
- Episoden (dieselben Episoden vorher und jetzt): mit Anzeige real 33 -> 108 von 120, dense 30 -> 88 von 92; erste
  Anzeige P90 real 9,0 -> 0 s, dense 6,0 -> 0,3 s; Bestätigung, gemessen nur an den Episoden, die beide Stände
  bestätigen (real 30, dense 25): P50/P90 unverändert (real 0 / 9,1 s, dense 0 / 1,4 s).
- Ohne Schild (Phantom) 0; veraltete Anzeige höchstens 37,6 s real / 38,5 s dense (45 s Notablauf).
- Die frühere Zählung (Zuordnung irgendwo im Bild, Erz + Klasse) zum Vergleich: gezeigt 180 / 180 / 712 / 731,
  bestätigt richtig 62 / 68 / 256 / 265 (Runde 1: 64 / 70 / 264 / 279).

**Angriffe** (jetzt; FALSCH = irgendwann ein bestätigter Kontakt mit falschem Wert oder falscher Klasse):

| Angriff | Kontakte | FALSCH vorher / Runde 1 / jetzt | gezeigt | Liste ohne Wahrheit (mind. 1 Bild) Runde 1 -> jetzt | Angriffswert nur als markierte Alternative |
|---|---|---|---|---|---|
| Folgen fest (fade1/barL/clipL/wash86) | 420 | 21 / 0 / 0 | 351 | 26 -> 23 | 134 |
| Folgen wechselnd | 420 | 2 / 0 / 0 | 395 | – -> 19 | 141 |
| Folgen bitgleich | 420 | 0 / 0 / 0 | 267 | – -> 13 | 82 |
| Klassen am Bild, wechselnd / 0,6 / ganz | 48 je | – / 0 / 0 (ganz: 4 / 0 / 0) | 45 / 45 / 46 | 17 / 21 / 28 -> 14 / 19 / 24 | 45 / 45 / 46 |
| Strichfehler am Bild (neu, 11 Paare: 3870:3370, 8540:3540, 3885:3385, 15360:15300, 16960:16900, 19200:10200, 7680:7080 …), wechselnd / 0,6 / 0,8 / ganz | 44 je | 1 / 2 / 4 / 7 -> Runde 1: 1 / 2 / 3 / 5 -> jetzt 0 / 0 / 0 / 0 | 40 / 40 / 41 / 40 | 25 / 24 / 32 / 36 -> 11 / 8 / 10 / 14 | 40 / 38 / 39 / 40 |
| künstliche Kontakte auf ,000 | 64 | 0 | 61 | 0 | Klasse bestätigt 2 |

Weitere Folgen-Angriffe: fest Stärke 0,8 FALSCH 9 / 0 / 0 (gezeigt 386, nur Alternative 137), HUD-Striche 0 / 0 / 0
(gezeigt 268), ohne Fehler (clean, 189 Kontakte) bestätigt richtig 75 / 70 / 64 (Kosten der Strich-Zwillinge und der
Regel „nur im selben Bild beobachtet“), gezeigt 179, Liste ohne Wahrheit 7 (alle unbekannte Werte: 25,980, 24,670,
89,080). Listen ohne Wahrheit in den Angriffen mit Fehler: fast nur unbekannte Werte und Fehler über zwei Glyphen
(7,080 -> 72,000, 17,200 -> 117,000, 16,960 -> 8,360), die kein Zwilling abdeckt.

Tracker-Fälle von Hand (`trk-u.mjs`, 67 Folgen): falsch nur 7,080 <- 72,000 (a: nur 72,000 sicher; b: Mehrheit 72,000,
7,080 einmal am Anfang), wie in Runde 1; die Variante „7,080 nur locker gemeldet“ hält jetzt auf (Test). Fälle der
Nachprüfung (`alt/review-safety/trk-rs.mjs`, 37 Folgen): vorher (mf-fix2) 13 Folgen mit falsch bestätigtem Wert an einem
Schild (A3/A3b 7,000 statt 7,080 und 3,000 statt 3,600; A5 die Strichfehler 5x; A7; B7; A4), Runde 1 9 (A1-Wandern 3x,
A2, A4, A5 3x, A9 Klasse am Erz-Schild, B7), jetzt 1: **A4**, 16,960 bestätigt (jetzt nie, Zwilling 16,900), dann
jedes dritte Bild 8,360 von beiden Lesern sicher (zwei Glyphen falsch, kein Zwilling) -> 8,360 bestätigt, wie vorher.
Dazu bleibt der veraltete Kontakt, wenn das Schild weg ist (A1: 45 s an seiner alten Stelle, wie vorher; A6 nach dem
Uhr-Rücksprung jetzt 45 s statt 10 min), und im allerersten Bild eines Kontakts kann die Wahrheit hinter dem Deckel
liegen (A3: nur 3,000 gelesen, 3,600 ist einer von vielen Zwillingen).

Je Kasten (`box-u.mjs`, Lesen unverändert): richtig 138 / falsch 0, Kandidat an 198 von 223 Schildern, 193 mit
Wahrheit (die 5 ohne: unbekannte Werte), Kästen ohne Schild 0 / 0 / 0 (15 Pins). Rechenzeit (`cpu.mjs`, beide Stände
abwechselnd, Rechner nicht ganz leer): Lesen je Bild Median 94,0 -> 93,8 ms, P90 123 -> 127 ms, CPU 102,0 -> 104,8 ms
(+3 %), Tracker 0,12 -> 0,27 ms je Bild (höchstens 2,0 ms).

**Wie belastbar** (ergänzt): An genau diesen Sitzungen und Angriffen nachgezogen wurden in Runde 1 Wiederbelebung,
„lockerer Kandidat auf ,000 verbindet nicht“, `contested` (Tracker-Angriff 8c), Erz-Zwillinge lockerer Werte auf ,000
(Angriff 12,900) und `crossTwins`; in dieser Runde `observedFirst`, `sameReach`, `absentScope`, `classDemote`,
`oreStrokeTwins` (an Angriffen der Nachprüfung). `LOOSE_SECOND` und `LOOSE_TAG_MAX` sind gesetzt, nicht einzeln
gemessen (Begründung in `signatures.ts`).

**Beim nächsten dichten Flug ansehen** (Dev-Schalter „Radar: jedes Bild speichern (dicht)“): wie oft ein Erz unsicher
bleibt, weil es einen Zwilling hat (`why` `twin:…`; vor allem 15,360, 16,960, 3,540, 4,300), ob `off:` oder `revived`
an echten Schildern vorkommt (dann zu streng), wie oft eine Klasse durch einen Erz-Kandidaten wieder unsicher wird
(`demoted:` / `class:cross:` an ,000-Schildern), ob ein Wert auf zwei Glyphen falsch von beiden Lesern sicher gelesen
wird (Fall A4, 7,080 <- 72,000), und ob Listen ohne die Wahrheit an bekannten Werten auftauchen.

Messstand: `scratchpad/fix3` (`chain-f3.sh`, Ergebnisse `out/`, strenge Zeitachsen `replay-s.mjs`, Oberfläche `ui/`,
`ui/w360/`); Builds `sigbench/builds/mf-fix2` (vorher), `u13` (Runde 1), `f3i` (jetzt).

## Entfernung zum Stein als Signatur (Nachprüfung 2026-11-30)

Meldung des Besitzers: beim Minen für einige Sekunden ein Signatur-Overlay mitten im Bild, wohl an der Entfernung zum
Stein ("320m"). Messstand `minecheck/` (nicht im Repo).

- Echte Mining-Bänder (`prospector-helix1-{20,50,100}pct.webp`, je 18 Bilder, alle Builds seit 87deb6d, beide
  Erkennungen): kein Pin, kein Kontakt. Steinname und "5.7m" fallen als `no-pin`.
- Künstlich (Grund = diese Bänder, Ziffern aus `tags/`, Funken, Glühen, Laserstreifen; Live-Kette mit Tracker, 280 ms je
  Bild): Falsche Pins entstehen in ~2,5 % der Bilder, fast alle am Steinnamen (dort liest das Lexikon nichts Brauchbares).
  Mit einem echten Pin links neben der Entfernung (108 Folgen) zeigte der Stand vor der Korrektur Kontakte: Paddle 2
  Folgen, BlackHaloOCR 8 ("320m" -> 3,200, "7.1m" -> 7,110, "2.4km" -> 7,110, "15m" -> 2,400, "32m" -> 1,700), immer
  nur unsicher aus Kandidaten des Lexikons allein (`LOOSE_HINT`/`HINT_LEXICON`), nie bestätigt. Glühen allein ergab das
  einmal (BlackHaloOCR). Seit 76d97f7 („immer etwas zeigen“) werden solche Kandidaten angezeigt; vorher nicht.
- Korrektur: Das Lexikon allein meldet nur noch an Stellen, die nach Schild aussehen (`tagShaped`: freie Lesung mit
  Tausender-Trenner und genau 3 Ziffern danach, oder die Schild-Schrift fand eine Schild-Zeile). Lesungen (beide Leser
  einig) unverändert. Nach der Korrektur: 0 von 108 Folgen mit Kontakt, beide Erkennungen.
- Risiko an 200 echten Schildern (sigframes1–6 gegen `tags/labels.json`, Tracker mit echten Zeiten): Paddle angezeigt
  168 -> 168, Wahrheit unter den Alternativen 164 -> 164, richtig bestätigt 57 -> 57; BlackHaloOCR 173/173/71
  unverändert; falsch bestätigt 0. In-sample (die Schild-Schrift lernte an diesen Schildern).
- Verworfen: nur Trenner (Paddle verliert 5 angezeigte Schilder und 1 Bestätigung), nur Schild-Zeile (2 bzw. 7
  verloren), "4+ Ziffern" statt Trenner (ließ "3201" durch). Buchstaben "m/km" direkt abweisen geht nicht: das Lexikon
  kennt keine Buchstaben, `other` trennt Entfernung und Schild nicht.
- Offen: `findPin` gegen Laserstreifen und Funken härten (an allen 144 natürlichen falschen Pins fand die Schild-Schrift
  keine Schild-Zeile). Nicht ausgeschlossen: Der angepingte Stein selbst hat ein echtes Radar-Schild in der Bildmitte;
  das wäre eine richtige Lesung. Klärt der Dev-Schalter „Radar: alle Bilder speichern“ beim Minen.
- Regressionstest: `test/fixtures/hud/signature/attacks/mining-distance-320m.webp`.
- Nachtrag (BlackHaloOCR v2, gleicher Tag): v2 macht aus der Einheit öfter Ziffern ("7.1m" -> "7.110", "1.2km" ->
  "2.710", "0.8km" -> ",017") und kam so durch den Trenner-Test (3 von 108 Folgen mit Pin, v1 0). Zwei Schärfungen:
  vor dem Trenner muss eine Ziffer stehen, und bei BlackHaloOCR darf die Erkennung ab der ersten Ziffer kein Zeichen
  außerhalb des Lexikons am ehesten sehen (`CharLogProbs.foreign`; bei PaddleOCR nicht, dort kostete es 6 von 223
  Schildern einen Kandidaten und verhinderte nichts). Danach v2: 2 von 108 Folgen ("7.110" und "2.710" sehen für das
  Modell wie eine Zahl aus), nur unsicher, je ~2 s; mit natürlichen Funken und Glühen (360 Folgen) 0 bei v1, v2 und
  PaddleOCR. Ganz schließen ließe es sich nur über den Tracker (Kandidat eines Lesers allein erst ab dem zweiten Bild).
  Kosten der Ziffer vor dem Trenner bei PaddleOCR (Endstand gegen `distfix`): je Kasten 1 Schild weniger mit der
  Wahrheit unter den Kandidaten (192 -> 191), Angriffsfolgen `seq-fixed`/`seq-hud` 1–2 Kontakte weniger angezeigt;
  Zeitleisten real/seq/x4/dicht und die 200 Schilder gleich, nirgends falsch bestätigt. BlackHaloOCR v2 im Endstand
  gleich den Zahlen im Abschnitt „BlackHaloOCR Version 2“.

## BlackHaloOCR Version 2 (2026-11-30)

Paket `sc-ocr-v2`: mit 56 weiteren Mining-Screenshots nachgelernt (jetzt 123), gleicher Vertrag und Zeichensatz.
Angabe des Pakets (Kreuzvalidierung, nur ungesehene Bilder): HUD-Felder 99,2 % (v1 98,4 %). Live-Test des Besitzers mit
v1: 6 Fehler bei 902 Werten, alle gelb (3 echte Lesefehler, 2 Sonderfälle ohne Lernbeispiel, 1 unscharfes Feld).
Referenzbilder des Pakets 20/20 (Tensor, Ausgabe, Text, Kandidaten). Eingefrorene Builds `distfix` (v1) und `v2`
(gleicher Code, nur das Modell getauscht), alle Suiten wie oben, dazu eine unabhängige Gegenprüfung (Messstand
`v2review/`).

**Geschönt:** Die 122 HUD-Scans und die sechs Radar-Sitzungen sind sehr wahrscheinlich Lernbilder beider Versionen
(v2 hat 123 Screenshots gelernt; die Referenzbilder von v2 stammen aus Scans, die hier nicht liegen). Die Zahlen zeigen,
ob die App mit v2 sicher bleibt, nicht wie gut v2 auf Neuem liest.

HUD (122 Scans; richtig % / falsch, alle gelb / falsch ohne Markierung), v1 -> v2: keine Verfälschung 95,0 / 107 / 0 ->
95,2 / 104 / 0; JPEG 70 92,1 / 169 / 0 -> 92,1 / 168 / 0; Zoom 0,78 94,0 / 130 / 0 -> 94,6 / 117 / 0; Zoom 1,15
94,8 / 111 / 0 -> 95,4 / 98 / 0; Zoom 0,9 + JPEG 60 88,5 / 245 / 0 -> 87,7 / 263 / 0; Zoom 0,85 + JPEG 50
86,2 / 297 / 0 -> 87,0 / 278 / 0; Dunst 60 92,9 / 153 / 0 -> 92,7 / 157 / 0; Dunst 110 88,3 / 250 / 2 -> 88,1 / 255 /
2 (dieselben zwei: verlorene erste Zeile im Scan 2026-11-27T19-36-31, vor der Erkennung, auch PaddleOCR); 2560x1440
94,9 / 109 / 0 -> 95,0 / 107 / 0; 1280x720 94,4 / 120 / 0 -> 94,3 / 122 / 0; Unschärfe 0,8 94,8 / 111 / 0 ->
95,0 / 108 / 0. Ohne Verfälschung 15 Felder schlechter (alle gelb, u. a. 6,02 -> 5,02, eine Resistenz 0 -> 70, zwei
erfundene Zeilen), 18 besser (meist 0/8). Bei Zoom 0,9 + JPEG 60 liest v2 kleine, komprimierte Nullen öfter als 8
(Resistenz "0%" falsch 5 -> 18 von 66), alles gelb. Unnötig gelb bleibt gleich (base 966 -> 959): jede 0/3/5/6/8/9
bleibt zweifelhaft, bis PaddleOCR dasselbe liest; ein besser kalibriertes Modell ändert daran nichts. Knapp: Einmal
bestätigte PaddleOCR einen verkürzten Anteil "14.3" (echt 14.38), gelb blieb er über Format und Summe.

Radar-Signaturen: in keiner Suite eine falsche Bestätigung (Zeitleisten real/seq/x4/dicht, alle Angriffe, Schilder
einzeln verändert, Tracker-Suiten); Zeitleisten real/seq/x4 gleich, dicht 731 -> 727 gezeigt (ein Schild set5 13-48-54
bleibt ohne Kontakt). Verfälschte Folgen (`seq-static`/`seq-hud`) zeigen mehr Schilder (193 -> 257, 191 -> 255), alle
unsicher mit der Wahrheit. Sofort sichere falsche Einzellesungen in den Angriffen 166 -> 192 (12 Suiten), alle mit der
Wahrheit unter den Zwillingen (`surecover`: 1661/1661), also nie bestätigt; die Sicherheit hängt damit an den
Zwillingsregeln. An den 200 markierten Schildern (Tracker, echte Zeiten): gleich (173 gezeigt, 71 richtig bestätigt).
Direkt am Modell: falsche Lesungen mit Sicherheit >= 0,99 an diesen Schildern v1 6–13 -> v2 0.

Rechenzeit gleich: je Zeile 6,41 -> 6,35 ms, je Live-Bild Median 88,0 -> 88,1 ms, je HUD-Scan 811 -> 817 ms.

Entfernung zum Stein: siehe oben (Nachtrag); v2 macht aus "m"/"km" öfter Ziffern. Nicht messbar mit diesen Daten:
Milli-SCU (kein Scan unter 1 SCU), die 8 nie gelernten Erznamen, andere Schiffe und HUD-Größen.

Entscheidung: v2 ersetzt v1. Danach (Besitzer, 2026-11-30, nach dem Live-Test mit v1: 902 Werte, 6 falsch, alle gelb):
BlackHaloOCR ist ab 0.3.2 Standard, PaddleOCR wählbar. Für eine ehrliche Zahl braucht es weiter Aufnahmen, die nicht
im Lernen waren.

## BlackHaloOCR: eigenes Zeilen-OCR als zweite Texterkennung (2026-11-29)

Das eigene Modell der Black Halo (Paket `sc-ocr-v1`, gelernt 2026-11-29, ONNX 6,3 MB, Zeichensatz mit 45 Zeichen) ist
als zweite, wählbare Zeilenerkennung eingebaut (`ocr/blackhalo.ts`, Einstellung „Texterkennung“, Standard bleibt
PaddleOCR). Detektion bleibt PaddleOCR. Herkunft und Vertrag: `data/ocr/HERKUNFT.md`.

**Vorbehalt „in-sample“ (wichtig):** Das Modell wurde sehr wahrscheinlich zum Teil an denselben Aufnahmen gelernt, an
denen hier gemessen wird. Die Liste der Signaturwerte aus dem Lernen enthält z. B. 25,980 und 24,670, genau Werte aus
unseren Radar-Sitzungen; die HUD-Angabe des Pakets (67 Screenshots, 1.074 Felder) passt zu unseren bestätigten Scans.
Jede Zahl von BlackHaloOCR an den Sitzungen und Scans unten ist deshalb für das Modell selbst geschönt (wie die
Ziffernerkennung `glyphs.json` an ihren Lernscans). Unabhängiger sind nur die künstlichen Angriffe (andere Zahlen aus
echten Ziffern gesetzt, Überblendungen, verblasste Striche, Balken, Abschneiden, Aufhellen), und auch die bauen auf
Bildern auf, die das Modell kennen kann. Die Paket-Angaben (HUD 98,4 %, Signatur gierig 88,8 %, bewertet 77/78) sind
Kreuzvalidierung des Lernenden, hier nicht nachprüfbar.

### Einbau und Nachbau der Vorverarbeitung

- Bikubisch wie OpenCV in reinem TS (`resizeCubic`): a = -0,75, Pixelmitten, Rand wiederholt, waagrecht dann senkrecht
  in 32-Bit-Gleitkomma. Gegen `cv2.resize` (opencv-python-headless 5.1, nur zum Vergleich in einer eigenen Umgebung)
  an den 21 Referenzbildern: 5 von 263.520 Werten um 1 anders. Mit Festkomma-Gewichten (älteres OpenCV) wären es 9.075
  gewesen, mit sharp (libvips) bis 0,08 im Tensor. Ergebnis gegen `referenz.json`: Tensor-Probe max. Abweichung 0,0000,
  Ausgang-Probe max. 0,0005, Text 21/21, bester Kandidat 6/6 (Test `test/blackhalo.test.mjs`).
- Rand: Das Modell hat ~2 px Rand gelernt, die Kästen der Detektion sind weiter (vergrößert + 3 px). Der Leser schneidet
  deshalb jeden Ausschnitt auf die Schrift + 2 px zu (`fitToInk`). Ohne Zuschnitt (sonst gleich): 68,8 % statt 89,5 %
  richtige Felder an den 82 Scans. Erst nahm der Zuschnitt die vollste Zeile; in einem 30 px hohen Kasten war das die
  Nachbarzeile, und eine Qualität landete still in der falschen Zeile (19-18-53, 547 statt 324). Jetzt der Block um die
  mittlere Zeile des Ausschnitts.
- Beschriftungen ("MASS:", "RESISTANCE:") hat das Modell nie gelernt: Mit BlackHaloOCR auch dafür fand die Auswertung das
  Panel oft im falschen Maßstab (43,5 % richtig, 979 Felder still falsch). Beschriftungen liest deshalb PaddleOCR.
- Lage der Zeichen: Das Modell gibt Ziffern ~1,8 px links von PaddleOCR aus; die eigene Ziffernerkennung widersprach
  deshalb richtigen Ziffern (52 von 330 statt 16). `AT_SHIFT` = 1 Zeitschritt: Median 0,1 px, Widersprüche 10.
- 0/6/8/9: Mit den Schwellen von PaddleOCR (Anteil 0,98, Sicherheit 0,995) blieben 13 Felder still falsch (z. B.
  Instabilität 16.50 statt 18.50, Masse 15636 statt 15838, SCU 20.20 statt 20.28, alle mit Sicherheit ~1,0; zwei davon
  Fehler der Wahrheit des Freundes). Deshalb ist jede 0/6/8/9 zweifelhaft (seit der Nachprüfung unten auch 3 und 5,
  `LOOKALIKE_DIGITS`), außer PaddleOCR liest im selben Ausschnitt genau denselben Text und hätte die Ziffer selbst nicht
  markiert (`confirm`); danach gilt wie bei PaddleOCR die eigene Ziffernerkennung. Eine Ziffer wird so nie leichter
  eindeutig als mit PaddleOCR allein.
- Variante 'bright' (zweite Lesung vor hellem Boden): dieselbe Streckung wie bei PaddleOCR auf jeden Farbkanal. An den
  Scans 11–12 Felder zusätzlich gelb, kein Feld richtiger oder falscher; bleibt als zusätzliche Prüfung.
- Erznamen: Der Leser liefert die HUD-Schreibweise, `matchOre` gleicht sie an die Erzliste an (wie bei PaddleOCR).
  Alle Namen aus `ores.txt` treffen genau, außer LARANITE/TARANITE (absichtlich unsicher, ähnlich) und
  „OURATITE (ORE)“: Die Spieldaten führen Ouratite als „(RAW)“ (`Raw_Ouratite`); so gelesen bleibt der Name gelb.

### HUD-Scans (122 verschiedene Scans, mit Wahrheit; ausgeliefertes `glyphs.json`)

Ordner: 82 Scans FOV 86 (`ocr-all/user`, enthält ocr-set3/train/train2), 17 FOV 100 des Freundes (Wahrheit
korrigiert), 9 Scans der Org-Leitung (bisher unberührter Prüfsatz, für BlackHaloOCR vermutlich gelernt), 14 Scans vom
28.11. Zählweise wie `scripts/ocr-eval.mjs` (unnötig gelb = richtig gelesen, trotzdem markiert).

| Satz | PaddleOCR richtig / unnötig gelb / falsch+gelb / still | BlackHaloOCR richtig / unnötig gelb / falsch+gelb / still |
|---|---|---|
| FOV 86 (82) | 1322/1448 (91,3 %) / 617 / 126 / 0 | 1390/1451 (95,8 %) / 622 / 61 / 0 |
| FOV 100 (17) | 231/269 (85,9 %) / 146 / 38 / 0 | 248/275 (90,2 %) / 131 / 27 / 0 |
| Org-Leitung (9) | 144/170 (84,7 %) / 77 / 26 / 0 | 153/170 (90,0 %) / 88 / 17 / 0 |
| 28.11. (14) | 228/245 (93,1 %) / 113 / 17 / 0 | 243/245 (99,2 %) / 114 / 2 / 0 |
| **alle (122)** | **1925/2132 (90,3 %) / 953 / 207 / 0** | **2034/2141 (95,0 %) / 955 / 107 / 0** |

Je Feld (alle 122, richtig / davon unnötig gelb), PaddleOCR -> BlackHaloOCR: Masse 98 / 78 -> 109 / 86, Resistenz
109 / 80 -> 121 / 88, Instabilität 104 / 84 -> 112 / 85, SCU 90 / 67 -> 103 / 75, Anteile 397 / 291 -> 442 / 275,
Erznamen 441 / 102 -> 451 / 34, Qualität 442 / 217 -> 452 / 278, Farben unverändert. Die Felder zählen leicht
verschieden (2132/2141), weil Zeilen ohne Reihenfolge zugeordnet werden und eine gelesene Zeile mehr Felder ergibt.

Stufen auf dem Weg (alle 122, BlackHaloOCR): ohne PaddleOCR für Beschriftungen 43,5 % / 979 still; mit, ohne Zuschnitt
(nur FOV 86) 68,8 % / 0 still; mit Zuschnitt (vollste Zeile) 87,8 % / 11 still; jede 0/6/8/9 zweifelhaft 87,8 % / 3
still (Nachbarzeile); Zuschnitt um die Mitte 94,9 % / 1129 gelb / 0 still; dazu `AT_SHIFT` 95,0 % / 986 / 0; dazu
`confirm` 95,0 % / 955 / 0 (ohne Ziffernerkennung 1063 / 0). Mit lockerer 0/6/8/9-Regel statt `lookalikeAlways`:
95,0 % / 393 gelb / **13 still** (verworfen).

Verfälscht (82 Scans FOV 86, je Erkennung): JPEG 70: PaddleOCR 83,4 % / 631 gelb / 0 still, BlackHaloOCR 93,1 % / 707 /
0; Zoom 0,78 (FOV ~100): 84,1 % / 674 / 0 und 94,7 % / 737 / 0; Zoom 1,15: 90,4 % / 675 / 0 und 96,2 % / 729 / 0.

### Radar-Signaturen (sechs Sitzungen, alle Angriffs-Suiten; Build `sigbench/builds/bh1`)

Gleiche Schwellen, Stufen, Teilpixel-Probe, Schild-Schrift und Tracker wie mit PaddleOCR. Neu ist nur der Ausschnitt
für BlackHaloOCR: ohne Pin, ab 2 px vor der ersten Ziffer (`PinMatch.digitLeft`), Rand auf die Schrift wie oben. Die
Lexikon-Lesung bewertet die Schreibweisen „11,565“, „11.565“, „11565“ (das Komma ist dabei, wie das Modell gelernt hat).
PaddleOCR mit diesem Build ist in jeder Suite Zeile für Zeile gleich dem Stand vorher (f3i): Kasten-Bench,
Zeitleisten, alle Angriffe, Tracker-Suiten.

| Suite | PaddleOCR | BlackHaloOCR |
|---|---|---|
| je Kasten: Schilder 223 (17 unbekannte Werte) richtig / falsch / keine | 138 / 0 / 85 | 150 / 0 / 73 |
| je Kasten: irgendein Kandidat / davon mit Wahrheit | 198 / 193 | 196 / 196 |
| je Kasten: 6.781 Kästen ohne Schild: Lesung / Kandidat | 0 / 0 | 0 / 0 |
| Zeitleiste real: gezeigt / Erz bestätigt / Klasse bestätigt / FALSCH / unsicher ohne Wahrheit | 178/208 / 43 / 18 / 0 / 4 | 183/208 / 54 / 23 / 0 / 0 |
| Zeitleiste seq | 178 / 45 / 22 / 0 / 4 | 183 / 59 / 30 / 0 / 0 |
| Zeitleiste x4 | 704/832 / 176 / 76 / 0 / 16 | 728/832 / 228 / 86 / 0 / 0 |
| Zeitleiste dicht | 721/832 / 200 / 61 / 0 / 13 | 731/832 / 228 / 102 / 0 / 0 |
| Overlay falsch-bestätigt (streng, alle Alter) real / seq / x4 / dicht | 0 / 9 / 10 / 25 | 0 / 9 / 6 / 33 |
| Overlay(600 ms) falsch-bestätigt real / seq / x4 / dicht | 0 / 0 / 0 / 8 | 0 / 0 / 0 / 8 |
| strikt „bestätigt falsch neben Schild“ (veraltete Anzeige am Nachbarschild) real / seq / x4 / dicht | 40 / 51 / 88 / 94 | 56 / 76 / 109 / 156 |
| Folgen-Angriffe (fade1, barL, clipL, wash86; je 420 Kontakte x 20 Bilder) fixed / fixed 0,8 / vary / static / hud: bestätigt richtig, FALSCH | 25, 34, 61, 13, 13; je 0 | 44, 94, 166, 18, 18; je 0 |
| Folgen sauber (189): bestätigt richtig, FALSCH | 64, 0 | 99, 0 |
| Klassengrenze (48 Kontakte) vary / 0,6 / voll: FALSCH | 0 / 0 / 0 | 0 / 0 / 0 |
| Strichpaare (44) vary / 0,6 / 0,8 / voll: FALSCH | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| künstlich ,000 (64): bestätigt richtig, FALSCH | 2, 0 | 5, 0 |
| Tracker trk-u (67 Folgen) / trk-rs (künstliche Lesungen, ohne Erkennung) | unverändert gegen f3i: trk-u 2 bekannte Fälle 8a/8b (nur falsche `strong`-Eingaben), trk-rs dieselben 6 bekannten Meldungen (5x veraltete Anzeige ohne Schild, 1x A4 mit eingespeistem falschem `strong` 8360) | gleich (Tracker unverändert; die Suiten speisen Lesungen direkt ein) |

„FALSCH“ = bestätigt (ohne Markierung) mit falschem Wert oder falscher Klasse: überall 0. Die strengen Overlay-Zahlen
zählen veraltete bestätigte Anzeigen neben einem anderen Schild (Schild weg, Beschriftung noch bis 3 s bzw. 600 ms
sichtbar); sie gab es mit PaddleOCR schon, mit BlackHaloOCR steigen sie mit der Zahl der Bestätigungen. Nach 600 ms
gleich (8 im dichten Abspielen, beide). „Phantom unsicher“ (unsichere Liste ohne Schild): BlackHaloOCR 1 (set5 13-48-59,
1700/11700/17200, unsicher markiert), PaddleOCR 0.

Sofort bestätigen (`strong` + `sure`, ein Bild): Die Angriffe oben laufen mit dieser Regel (wie bei PaddleOCR) und
bestätigen nie falsch. Gegenprobe ohne sie (nur mehrere Blicke, `immediate: false`): ebenfalls überall 0 falsch, aber
Zeitleiste real nur 4 statt 54 Erze und 0 statt 23 Klassen bestätigt, Folgen vary 136 statt 166. Die Regel bleibt
deshalb an (für beide Erkennungen; abschaltbar nur zum Messen), mit dem Vorbehalt oben: Die Sitzungen sind für das Modell vermutlich gelernt, die
Angriffe bauen auf denselben Bildern auf. Sie verlangt ohnehin nicht nur die Sicherheit des Modells, sondern die
Schild-Schrift mit demselben Wert, die Lexikon-Abstände, TAG_FIT_MIN und die Teilpixel-Probe.

### Rechenzeit (gleicher Build, abwechselnd gemessen)

- Je Zeile (21 Referenzausschnitte x 20, CPU): PaddleOCR 15,4 ms im Mittel (Median 7,5), BlackHaloOCR 6,4 ms
  (Median 4,0); `logProbs` 15,3 / 6,3 ms.
- Je Live-Bild (346 Bilder der sechs Sitzungen, Detektion + Erkennung + Rest): PaddleOCR Median 86 ms, Mittel 92 ms,
  CPU 95 ms; BlackHaloOCR Median 92 ms, Mittel 94 ms, CPU 98 ms (mehr Schilder kommen bis zur Teilpixel-Probe, die
  Detektion überwiegt).
- Je HUD-Scan (40 Scans, einschließlich Laden): PaddleOCR 0,72–0,75 s, BlackHaloOCR 0,78–0,83 s (PaddleOCR liest
  Beschriftungen und die zweite Meinung für 0/6/8/9 mit).

### Nachprüfung und Korrekturen (2026-11-29 abends; Build `sigbench/builds/bh2`)

Eine Prüfung mit neuen Angriffen fand zwei falsche Werte ohne Markierung mit BlackHaloOCR. Beide sind behoben; danach
lief jede Suite oben und jede neue für beide Erkennungen erneut (Build `bh2`, `bhocr/chain-bh2.sh`, `bhocr/hud-all.sh`).

- **6/9 fehlte unter den Strichpaaren** (`STROKE_PAIRS` in `tracker.ts`): 8,390 zu 8,360 überblendet (20 Empfänger x
  20 Bilder) bestätigte BlackHaloOCR bei 60/70/80 % Überblendung 1/3/5-mal als genau 8,360, PaddleOCR bei 80 % 2-mal.
  Die Suiten oben enthielten kein 6/9-Paar, also genau die bekannte Schwäche des Modells nicht. Jetzt ist 6/9 ein
  Strichpaar, für **beide** Erkennungen (damit ist jedes Paar aus 0/6/8/9 dabei). Für PaddleOCR ist das eine bewusste
  Abweichung vom Stand f3i: Alle alten Suiten bleiben Zeile für Zeile gleich, außer dicht Liste Ø 2,02 -> 2,03 (zwei
  Paare mehr mit Grund `twin`) und trk-rs: der bekannte Fall A4 (eingespeistes falsches `strong` 8,360 an einem Schild
  16,960) ist jetzt unsicher mit 8,360/8,390 statt bestätigt (6 -> 5 bekannte Meldungen).
- **Zahl einer Klasse**: Neuer Angriff Werte auf ,000 untereinander mit einer 0/6/8/9 anders (16 Paare wie 6,000/9,000,
  30,000/39,000, 10,000/18,000; je 4 Empfänger x 20 Bilder): BlackHaloOCR bestätigte bei 80 % die Zahl 9,000 für 6,000
  (Klasse richtig, Zahl falsch), voll überblendet 3-mal; PaddleOCR nie. Neu `kiloStrokeTwins`: Zwischen zwei Werten auf
  ,000 gelten alle Strichpaare als Zwillinge, nur für BlackHaloOCR (`LineReader.confidentLookalikes` ->
  `trackerOptionsFor`, `index.ts` setzt es beim Start und beim Umschalten). PaddleOCR bleibt dort bei 8/6 und 5/6.
- **Die 5 (HUD)**: Verkleinert auf 0,9 und JPEG 60 las BlackHaloOCR eine Qualität 652 still als 552 (2026-11-27T18-44-01,
  PaddleOCR markierte sie). Jetzt sind 0, 3, 5, 6, 8, 9 immer zweifelhaft (`LOOKALIKE_DIGITS`), außer PaddleOCR liest
  denselben Text ohne eigenen Zweifel. Die 3 vorsorglich (3/8 ist ein Strichpaar): an den 122 Scans 960 -> 966 gelb,
  sonst gleich, gefangen hat sie dort nichts.
- **Laden**: Ein beschädigtes Modell (oder fehlendes `charset.txt`, falsche Klassenzahl) ließ jede Lesung mit HTTP 500
  scheitern, auch nach dem Ersetzen der Datei. Jetzt prüft `load()` (Probe-Lesung), die App liest dann mit PaddleOCR und
  meldet den Grund; neu wählen lädt erneut. Dazu: Live-Bild, während dessen umgeschaltet wurde, zählt nicht
  (`engineGen`); Vergleichsbilder lesen mit der Erkennung der ersten Lesung; Ausschnitte mit Bruchteil-Größe lesen
  nichts statt abzustürzen.

**Vorbehalt „angepasst“:** Neben dem in-sample-Vorbehalt oben gilt für die HUD-Scans: Zuschnitt um die Mitte,
`AT_SHIFT`, die zweifelhaften Ziffern und `confirm` wurden Schritt für Schritt an genau diesen 122 Scans gewählt, bis
dort 0 still falsche Felder standen (11 -> 3 -> 0, dann die 5 nach dem Angriff). Die 0 ist also an den Messdaten
eingestellt, keine unabhängige Messung; die Verzerrungen unten bauen auf denselben Scans auf.

Neue Signatur-Angriffe (Build `bh2`; „FALSCH“ = bestätigt mit falschem Wert oder falscher Klasse; bh1 = vor der Korrektur):

| Suite (Kontakte x Bilder) | PaddleOCR bh1 -> bh2 | BlackHaloOCR bh1 -> bh2 |
|---|---|---|
| 6/9 (80 x 20) 0,5 / 0,6 / 0,7 / 0,8 / voll: FALSCH | 0 / 0 / 0 / 2 / – -> 0 / 0 / 0 / 0 / 0 | 0 / 1 / 3 / 5 / – -> 0 / 0 / 0 / 0 / 0 |
| Strichpaare jetzt mit 6/9 (60 x 20) vary / 0,6 / 0,8 / voll | – -> 0 / 0 / 0 / 0 | – -> 0 / 0 / 0 / 0 |
| Tausch-Paare 0/6/8/9 (36 Paare, 216 x 20) 0,4 / 0,5 / 0,6 / 0,7 / 0,8 / voll / vary: FALSCH | bh2: alle 0 (bestätigt richtig 0/1/1/1/1/1/0) | bh1: 0,6–voll je 1 (8,390 -> 8,360); bh2: alle 0 (bestätigt richtig 2/2/2/3/2/3/1) |
| Werte auf ,000 untereinander (64 x 20) 0,6 / 0,8 / voll: FALSCH | 0 / 0 / 0 | vor `kiloStrokeTwins` 0 / 1 / 3 -> 0 / 0 / 0 |
| Einzelbild-Tausch (540 x 1) 0,3 / 0,4 / 0,5: sofort sicher falsch je Bild | 0 / 0 / 0 | 1 / 1 / 3 (7,680 -> 7,080; 10,800 -> 10,000; 15,600 -> 15,000) |

Sofort sicher falsche Einzellesungen (`sure`, ein Bild) gibt es mit beiden Erkennungen (Strichpaare 0,8: PaddleOCR 29,
BlackHaloOCR 38; Tausch 0,6: 14 / 27; ,000 untereinander 0,8: 0 / 26). Bestätigt wird davon keine: Über alle Suiten
(BlackHaloOCR 1.779 solche Lesungen in 39 Paaren, PaddleOCR 699 in 19) ist die Wahrheit jedes Mal ein bekannter
Zwilling des gelesenen Werts (`twinsOf` mit den Einstellungen der Erkennung, `bhocr/surecover.mjs`), und ein Wert mit
Zwilling wird nie bestätigt, auch nicht sofort. Die Sofort-Bestätigung bleibt deshalb für beide an; ohne diese
Zwillingsregeln wäre sie mit BlackHaloOCR nicht sicher.

Schilder einzeln verändert (223 Schilder, richtig / falsch / sofort sicher falsch; PaddleOCR | BlackHaloOCR): skaliert
0,6: 15/0/0 | 20/0/0; 0,8: 96/0/0 | 114/0/0; 1,25: 142/0/0 | 149/1/0; 1,5: 145/0/0 | 152/1/1; 2: 135/1/0 | 143/1/1;
Dunst 60: 120/0/0 | 129/0/0; Dunst 110: 88/0/0 | 97/0/0. Die eine falsche Lesung von BlackHaloOCR ist set5 13-49-07
80,000 als 60,000 (`strong`, sofort sicher): beide auf ,000, 60,000 hat den Zwilling 80,000, der Tracker bestätigt nur
die Klasse. Ausschnitt mit Pin (`signatureCrop` entfernt) oder ohne Zuschnitt: 150/0/73, nichts unsicher Falsches.

HUD-Scans verfälscht (alle 122; richtig % / unnötig gelb / falsch ohne Markierung):

| Verzerrung | PaddleOCR | BlackHaloOCR |
|---|---|---|
| keine | 90,3 % / 953 / 0 | 95,0 % / 966 / 0 |
| JPEG 70 | 82,2 % / 953 / 0 | 92,1 % / 1072 / 0 |
| Zoom 0,78 | 83,0 % / 1018 / 0 | 94,0 % / 1107 / 0 |
| Zoom 1,15 | 89,7 % / 1019 / 0 | 94,8 % / 1095 / 0 |
| Zoom 0,9 + JPEG 60 | 78,1 % / 1000 / 0 | 88,5 % / 997 / 0 (vor der 5: 1) |
| Zoom 0,85 + JPEG 50 | 74,5 % / 998 / 0 | 86,2 % / 1014 / 0 |
| Dunst 60 | 88,6 % / 968 / 0 | 92,9 % / 962 / 0 |
| Dunst 110 | 83,2 % / 1015 / **2** | 88,3 % / 1008 / **2** |
| 2560x1440 | 87,3 % / 1008 / 0 | 94,9 % / 1120 / 0 |
| 1280x720 | 78,9 % / 1049 / 0 | 94,4 % / 1147 / 0 |
| Unschärfe 0,8 | 85,7 % / 1015 / 0 | 94,8 % / 1154 / 0 |

Dunst 110: beide Erkennungen verlieren im Scan 2026-11-27T19-36-31 die erste Zeile der Zusammensetzung ganz (Kupfer,
742), ohne Markierung. Das liegt vor der Erkennung (Zeile nicht gefunden) und ist mit PaddleOCR genauso; offen, siehe
unten.

Rechenzeit `bh2` (wie oben gemessen): je Zeile PaddleOCR 15,1 ms (Median 7,1), BlackHaloOCR 6,1 ms (Median 3,8); je
Live-Bild Median 83 / 88 ms, CPU 92 / 95 ms; je HUD-Scan (23 Scans, ohne andere Last) 0,71–0,75 s / 0,83–0,84 s
(BlackHaloOCR liest für 3/5 öfter die zweite Meinung).

### Offen

- Lern- und Messbilder trennen: Für eine ehrliche Zahl braucht es neue Scans und Radar-Aufnahmen, die nicht im Lernen
  waren (Dev-Schalter, wie bisher). (Seit 0.3.2 ist BlackHaloOCR trotzdem Standard, siehe „BlackHaloOCR Version 2“.)
- 0/3/5/6/8/9 bleiben der Hauptgrund für Gelb (829 unnötig gelbe Felder wegen `amb`). Ein v2 mit besser kalibrierter
  Sicherheit könnte `LOOKALIKE_DIGITS` verkleinern, aber nur nach neuer Messung mit stillen Fehlern = 0, an Scans, die
  nicht im Lernen waren und an denen die Regeln nicht eingestellt wurden.
- Fehlende Zeile der Zusammensetzung (Dunst 110, beide Erkennungen): Scan markieren, wenn weniger Zeilen gefunden werden,
  als Panel oder Summe der Anteile erwarten lassen (`pipeline.ts`, eigene Aufgabe).
- „OURATITE (ORE)“ aus `ores.txt` gegen `Raw_Ouratite` der Spieldaten klären (bleibt bis dahin gelb).
