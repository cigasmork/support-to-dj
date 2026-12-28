# Third-party notices

This project is MIT-licensed (see `LICENSE`). Bundled third-party components keep their own licenses:

| Component | Path | License |
| --- | --- | --- |
| Spotify basic-pitch model (`nmp.onnx`) | `src/lib/midi/model/` | Apache-2.0 — full text in `src/lib/midi/model/LICENSE-basic-pitch.txt` |
| coi-serviceworker 0.1.7 (Guido Zuidhof) | `public/coi-serviceworker.js` | MIT — full text in `public/licenses/coi-serviceworker-LICENSE.txt` (modified: adds the app's Content-Security-Policy to worker scripts) |
| Space Grotesk font (via `@fontsource/space-grotesk`) | bundled at build | OFL-1.1 — full text in `public/licenses/space-grotesk-OFL.txt` |
| JetBrains Mono font (via `@fontsource/jetbrains-mono`) | bundled at build | OFL-1.1 — full text in `public/licenses/jetbrains-mono-OFL.txt` |

The Spleeter 4-stems model is not bundled; the app downloads it on request (see `docs/plan/04-audio.md`).
