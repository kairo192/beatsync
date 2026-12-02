# Changelog

All notable changes to BeatSync are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/).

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
- Test tooling: ES3 compatibility check, mocked AE DOM + ScriptUI, 78
  automated tests, synthetic amplitude fixture with its generator.
- Docs: README, installation, user guide, in-application test checklist.
