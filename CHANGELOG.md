# Changelog

All notable changes to BeatSync are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/).

## [0.6.0] - Unreleased (development preview)

Workflow improvements. Not yet run in Adobe After Effects.

### Added
- **Convert Audio** button: runs After Effects' own Convert Audio to
  Keyframes command (found by its English menu name) on the active comp,
  inside one undo group. Then it chooses and reads the new Audio Amplitude
  layer, recognised by `Layer.id`, or by name in older versions. If the
  command can't be found (localized AE), creates nothing, or fails, the
  panel points to the menu path.
- **Pulse on** (Animation): every beat, every 2nd, every 4th, or the
  strongest half. Persisted. The status line says how many beats were used.
- Pulses settle smoothly: each release key is eased in (Bezier, zero speed,
  75% influence) while the hit stays sharp. If After Effects rejects the
  easing, the pulses stay linear and the panel warns.

- **Adapt to loudness changes** (on by default): Threshold and
  Sensitivity are measured against the music within 1.5 s of each peak,
  not the whole track. On a synthetic quiet-verse/loud-chorus track, the
  verse went from 0 to 12 of 15 beats found, with no false beats. Strength
  stays relative to the whole track. The local range is floored at 15% of
  the track's range so near-silence isn't stretched into beats. Sliding
  min/max is O(n).
- `tools/detect_file.js --adaptive 0|1`.

### Changed
- **Detect Beats** reads the chosen amplitude layer first when it hasn't
  been read, and keeps any amplitude warnings visible.

## [0.5.0] - Unreleased (development preview)

Stage 6. Not yet run in Adobe After Effects.

### Added
- `npm run package` (`tools/package.js`): builds `dist/BeatSync-<version>/`
  and a zip with a ready-to-copy `ScriptUI Panels` folder, the docs and
  `INSTALL.txt`. Ships only the modules `src/main.jsx` loads. Refuses
  missing modules and non-ASCII sources. No installer.
- `tools/export_amplitude.jsx`: developer script that saves an Audio
  Amplitude layer's Both Channels keyframes as JSON (not packaged).
- `tools/detect_file.js`: runs the real detector on such a file and scores
  it against `expectedBeats`.
- `tests/fixtures/`: real-music fixtures with checked `expectedBeats`
  become regression tests automatically.

### Fixed (error-handling review)
- The panel identifies its composition by id and name. A comp in another
  project that reuses the same item id is no longer mistaken for it.
- Markers and animation check that the Audio Amplitude layer the beats came
  from still exists.
- The amplitude layer is excluded from animation by a freshly resolved
  descriptor (matters in AE versions without `Layer.id`).
- Errors while planning animation say that nothing was changed.
- `animationEngine.schedule` no longer assumes beats are in time order.
- The ES3 check also covers `tools/*.jsx`.

## [0.4.0] - Unreleased (development preview)

Stage 5. Not yet run in Adobe After Effects.

### Added
- `src/animation_engine.jsx`: beat pulses on Scale (all components),
  Opacity (rests lower, flashes up on each beat) and Position (Y lift; uses
  Y Position when dimensions are separated). Pulse size follows Intensity
  and each beat's loudness. Pulses are a 1-frame attack and a release of
  up to 6 frames, always ending before the next beat.
- Two phases: `plan()` reads and computes everything without writing;
  `apply()` writes with `setValuesAtTimes`, one call per property.
- Existing animation is kept: resting values come from the property's own
  animation at each key time. Existing keyframes are never changed: a beat
  whose pulse would touch one is skipped. The panel asks before adding
  keys to properties that already have keyframes.
- Skips locked, audio-only and transform-less layers, and the Audio
  Amplitude layer, with reasons. Keys stay inside the comp and the layer's
  in/out points. New Position keys get straight motion paths.
- Panel: Scale / Opacity / Position, Intensity and Generate Animation are
  enabled. One undo step per click.
- `tests/animation_engine_tests.js` and panel tests (34 new tests, 184
  total).

### Changed
- Properties without keyframes are read once instead of once per key
  (fewer calls into After Effects on long tracks).

## [0.3.0] - Unreleased (development preview)

Stage 4. Not yet run in Adobe After Effects.

### Added
- `src/marker_manager.jsx`: one composition marker per detected beat,
  snapped to the nearest frame, with the comment
  `BeatSync beat <n>/<total> | strength <s>%`. Generated markers are tagged
  with the marker parameter `BeatSync = generated`, with the comment
  pattern as a fallback.
- Panel: **Create Markers** replaces previous BeatSync markers. **Clear
  Generated** removes them. Each is one undo step. User markers are never
  removed or replaced: beats that fall on the same frame as a user marker
  are skipped and reported. Beats outside the comp, or two beats on one
  frame, are skipped too.
- Clear error when the After Effects version doesn't expose composition
  markers to scripts (no fallback to layer markers).
- `tests/marker_manager_tests.js` and panel tests (28 new tests). Mocks gained
  `MarkerValue`, a comp marker property and keyframe writes.

## [0.2.0] - Unreleased (development preview)

Stage 3. Not yet run in Adobe After Effects.

### Added
- `src/beat_detector.jsx`: peak detection on the amplitude envelope with
  configurable threshold, sensitivity (required rise, measured against both
  the loudness range and the peak's own level), minimum spacing (strongest
  peak wins) and smoothing. Beat times are refined to the loudest raw frame
  and taken unchanged from the keyframe times. Approximate tempo from the
  median beat gap.
- Panel: Detect Beats, with detection settings enabled and persisted. Shows
  a beat summary with the full list in its tooltip. Explains empty results
  and invalidates results when settings, layer or comp change.
- `tests/beat_detector_tests.js`: 24 tests on synthetic sample data and
  edge cases (plateaus, noise, flat input, non-uniform times, spacing ties).

### Changed
- The ES3 check flags missing ES5+ methods only when they are called, so
  data properties such as `values` are no longer false positives.

## [0.1.0] - Unreleased (development preview)

Stages 1 and 2. Not yet run in Adobe After Effects.

### Added
- `BeatSync.jsx` launcher for the ScriptUI Panels folder. It also runs from
  the repository via File > Scripts > Run Script File (floating palette).
- `src/main.jsx`: module loader (`$.evalFile`, explicit paths) and host
  environment validation (After Effects host, scripting DOM, ScriptUI).
- `src/ui.jsx`: dockable panel with title/version, composition info, Audio
  Amplitude layer selector (auto-detected list, Use Selected, How to...),
  Read Amplitude, detection controls (sensitivity, threshold, min spacing,
  smoothing), marker buttons, animation targets (scale, opacity, position),
  intensity and a colour-coded status line. Settings persist between
  sessions.
- Controls for stages 3-5 are present but disabled, and say so in their tooltips.
- `src/audio_reader.jsx`: finds the Both Channels slider by name, by
  position for localized After Effects, or as a single slider the user chose
  explicitly. Reads keyframe times/values and drops keys outside the comp or
  with invalid values. Reports statistics and warns about expressions,
  frame-rate mismatches and gaps. Explains how to run Convert Audio to
  Keyframes when no data exists.
- `src/utils.jsx`: ES3 helpers, active-comp lookup, layer descriptors that
  survive reordering, invalid-reference detection, undo-group wrapper,
  preferences.
- Test tooling: ES3 compatibility check, mocked AE DOM + ScriptUI, 87
  automated tests, synthetic amplitude fixture with its generator.
- Docs: README, installation, user guide, in-application test checklist.
