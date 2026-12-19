# Quellen: Telemetrie-Schema (sc.game.telemetry.v1)

Die Dateien in diesem Ordner stammen **unverändert** aus dem offiziellen
Star Citizen SDK von Cloud Imperium Games.

| Angabe | Wert |
|---|---|
| Repository | https://github.com/cig-oss/starcitizen-sdk |
| SDK-Version | Rust crates 0.2.0 (`SDK_VERSION.md`) |
| Spielversion | Star Citizen Alpha 5.0.0 |
| Schema | `sc.game.telemetry.v1` |
| Commit | `4139a4b7754f812ab833d8968d6f5fb5d8c2c277` (Tag `sc-5.0.0`, letzte Änderung der beiden .proto-Dateien) |
| Abgeglichen mit | `6142464dc436238ea2b69ba714de5605272742ea` (`main`, Tag `sc-5.0.4`): Inhalt identisch |
| Abgerufen | 2026-12-18 |

| Datei hier | Datei im SDK |
|---|---|
| `api.proto` | `crates/sc-telemetry-proto/proto/sc/game/telemetry/v1/api.proto` |
| `types.proto` | `crates/sc-telemetry-proto/proto/sc/game/telemetry/v1/types.proto` |
| `LICENSE` | `LICENSES/LicenseRef-StarCitizen-Developer-Terms.txt` (gleich `LICENSE` im SDK) |
| `NOTICE` | `NOTICE` |
| `TRADEMARKS.md` | `TRADEMARKS.md` |

Lizenz: Star Citizen Developer Terms and Licence (`LicenseRef-StarCitizen-Developer-Terms`,
siehe `LICENSE`). Für diese Dateien gilt nicht der Copyright-Hinweis „All rights reserved“
der Repo-`LICENSE`.

Black Halo ist ein unabhängiges, inoffizielles Projekt und wird weder von Roberts Space
Industries noch von Cloud Imperium Games unterstützt oder empfohlen.

Neuere Spielversionen: Liegen im Datenordner unter `data/controls/proto` eigene
`.proto`-Dateien, verwendet das Tool diese statt der mitgelieferten.
