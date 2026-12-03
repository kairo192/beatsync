# BeatSync

BeatSync is an Adobe After Effects panel that turns the rhythm of a soundtrack
into timeline markers and pulse animation.

It does **not** decode audio files itself. It uses the amplitude data that
After Effects already produces with
**Animation > Keyframe Assistant > Convert Audio to Keyframes**, reads the
*Both Channels* slider keyframes, and analyses those values. If that data is
missing, BeatSync tells you how to create it. It never makes it up.

> **Status: development preview (v0.4.0). Not ready for release.**
> The full workflow is implemented (stages 1-5): amplitude reading, beat
> detection, timeline markers and scale/opacity/position pulse animation.
> BeatSync has **not yet been run in Adobe After Effects**. All testing so far
> uses mocks of the After Effects scripting API (see
> [Testing](#testing)). No After Effects version is claimed as supported.

## Development stages

| Stage | Scope | Status |
|-------|-------|--------|
| 1 | ScriptUI panel, environment validation | Implemented, tested against mocks only |
| 2 | Reading amplitude keyframes | Implemented, tested against mocks only |
| 3 | Beat (peak) detection | Implemented, tested on synthetic data and mocks only |
| 4 | Timeline markers (create / clear generated) | Implemented, tested against mocks only |
| 5 | Scale / opacity / position pulse animation | Implemented, tested against mocks only |
| 6 | Error-handling review, packaging | Not started |

Every stage also needs to be checked inside After Effects using
[docs/TESTING.md](docs/TESTING.md) before it counts as done.

## Requirements

- Adobe After Effects with ExtendScript and ScriptUI panels (Windows or macOS).
  Which versions work is **not known yet**. It will be recorded here once the
  checklist in docs/TESTING.md has been run.
- No third-party plugins or libraries.

## Installation

See [docs/INSTALLATION.md](docs/INSTALLATION.md). In short: copy `BeatSync.jsx`
plus a `BeatSync/src/` folder into After Effects' `Scripts/ScriptUI Panels`
folder, restart After Effects, and open **Window > BeatSync.jsx**.

## Usage

See [docs/USER_GUIDE.md](docs/USER_GUIDE.md).

## Project layout

```
BeatSync.jsx              Launcher: the only file After Effects sees
src/
  main.jsx                Bootstrap: loads modules, checks the environment
  utils.jsx               Shared helpers (ES3 replacements, AE lookups, prefs, undo)
  audio_reader.jsx        Finds Audio Amplitude layers, reads Both Channels keyframes
  beat_detector.jsx       Peak detection (threshold, sensitivity, spacing, smoothing)
  marker_manager.jsx      Creates / clears BeatSync composition markers
  animation_engine.jsx    Plans and writes beat pulse keyframes
  ui.jsx                  ScriptUI panel and controller
tests/
  run_tests.js            Runs everything (npm test)
  es3_check.js            ExtendScript (ES3) syntax/API compatibility check
  utils_tests.js          \
  audio_reader_tests.js    > Tests against a mocked AE DOM + ScriptUI
  beat_detector_tests.js  |
  marker_manager_tests.js |
  animation_engine_tests.js
  ui_tests.js             /
  lib/                    Mocks and the test harness
  sample_amplitude_data.json   Synthetic amplitude fixture (120 BPM)
  tools/generate_sample_data.js
docs/
  INSTALLATION.md  USER_GUIDE.md  TESTING.md
CHANGELOG.md
```

## Testing

Automated checks run in Node.js (18 or newer). They are development tooling
only; nothing from `node_modules` ships with the plugin.

```
npm install     # installs acorn, used only by the ES3 syntax check
npm test
```

`npm test` runs:

1. **ES3 check**: parses every `.jsx` file as ECMAScript 3 and flags APIs
   ExtendScript lacks (`forEach`, `JSON`, `trim`, ...), trailing commas and
   non-ASCII characters.
2. **Mock tests**: load the real `.jsx` sources into a sandbox with a
   mocked After Effects DOM and ScriptUI, then exercise amplitude reading and
   the panel's behaviour, including error paths.

The mocks follow the documented scripting API. They cannot prove how After
Effects actually behaves. The manual checklist in
[docs/TESTING.md](docs/TESTING.md) is required for that.

## Engineering rules

- ExtendScript is ES3: no `let`/`const`, arrow functions, `forEach`, `JSON`,
  `trim`, trailing commas, or reserved words as property names. `npm test`
  enforces this.
- Source files are ASCII-only.
- Every user operation that modifies the project runs inside an undo group
  (`BeatSync.utils.withUndo`).
- The panel never caches AE objects between clicks. Layers are re-resolved
  from descriptors so deleted or reordered layers can't cause crashes.
- Features are never shown as working before they are implemented and tested.

## License

Proprietary. All rights reserved. (Choose a license before any distribution.)
